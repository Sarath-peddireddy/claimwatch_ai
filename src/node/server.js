// Local server: `npm start` then open http://localhost:3000
// Serves the one-screen UI and the same handlers the serverless functions use.
// Zero dependencies.
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { handle } from '../core/api.js';
import { isConfigured, modelName } from '../core/gemini.js';
import { corpusStats } from '../core/corpus.js';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const PORT = Number(process.env.PORT || 3000);

// Minimal .env loader so `npm start` works without extra packages.
async function loadEnv() {
  try {
    const raw = await fs.readFile(path.join(ROOT, '.env'), 'utf8');
    for (const line of raw.split('\n')) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
      if (!m) continue;
      const [, key, value] = m;
      if (process.env[key] === undefined) {
        process.env[key] = value.replace(/^["']|["']$/g, '');
      }
    }
  } catch {
    // no .env file: fine, the key may come from the shell
  }
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (!chunks.length) return null;
  const text = Buffer.concat(chunks).toString('utf8');
  if (!text.trim()) return null;
  try {
    return JSON.parse(text);
  } catch {
    return { __parseError: true };
  }
}

async function serveStatic(res, urlPath) {
  const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  const file = path.join(ROOT, rel);
  if (!file.startsWith(ROOT)) return false;
  try {
    const data = await fs.readFile(file);
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
    return true;
  } catch {
    return false;
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  if (url.pathname.startsWith('/api/')) {
    const body = req.method === 'POST' ? await readBody(req) : null;
    if (body?.__parseError) {
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: false, status: 'bad_request', message: 'Body is not valid JSON.' }));
      return;
    }
    const result = await handle({ method: req.method, path: url.pathname, body });
    res.writeHead(result.status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(result.body, null, 2));
    return;
  }
  if (await serveStatic(res, url.pathname)) return;
  res.writeHead(404, { 'content-type': 'text/plain' });
  res.end('Not found');
});

await loadEnv();
server.listen(PORT, () => {
  const stats = corpusStats();
  console.log(`guidance-drift on http://localhost:${PORT}`);
  console.log(`corpus: ${stats.companies} companies, ${stats.documents} documents, ${stats.sentences} citable sentences`);
  console.log(`gemini: ${isConfigured() ? `key found, model ${modelName()}` : 'GEMINI_API_KEY not set — add it to .env to enable answers'}`);
});
