// Dev-only preview: serves the UI and answers /api/* from responses recorded
// against the deployed app, so the interface can be reviewed without a key and
// without spending model quota.
//
//   node scripts/preview-recorded.mjs          # http://localhost:3112
//   PREVIEW_DELAY_MS=8000 node scripts/preview-recorded.mjs
//
// This is not the product. It replays JSON that a real run produced, including
// a real rate-limit error, so the loading, answered, refused and error states
// can all be seen. `npm start` runs the real handlers.
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const FIXTURES = path.join(import.meta.dirname, 'fixtures');
const PORT = Number(process.env.PORT || 3112);
const DELAY_MS = Number(process.env.PREVIEW_DELAY_MS || 1500);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// A missing fixture must not take the server down mid-review.
const fixture = async (name) => {
  try {
    return JSON.parse(await fs.readFile(path.join(FIXTURES, name), 'utf8'));
  } catch {
    return { ok: false, status: 'preview_fixture_missing', message: `No recorded response at scripts/fixtures/${name}.` };
  }
};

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

function send(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body, null, 2));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);

  if (url.pathname === '/api/health') {
    send(res, 200, await fixture('health.json'));
    return;
  }

  if (url.pathname === '/api/companies') {
    send(res, 200, await fixture('companies.json'));
    return;
  }

  if (url.pathname === '/api/compare' && req.method === 'POST') {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    let body = {};
    try {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    } catch {
      send(res, 400, { ok: false, status: 'bad_request', message: 'Body is not valid JSON.' });
      return;
    }

    await sleep(DELAY_MS);

    if (String(body.ticker || '').toUpperCase() === 'MSFT') {
      // Recorded verbatim from the deployed app when the free-tier quota ran out.
      send(res, 429, await fixture('compare-msft.json'));
      return;
    }

    send(res, 200, await fixture('compare-amd.json'));
    return;
  }

  if (url.pathname === '/api/ask' && req.method === 'POST') {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    let body = {};
    try {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    } catch {
      send(res, 400, { ok: false, status: 'bad_request', message: 'Body is not valid JSON.' });
      return;
    }

    await sleep(DELAY_MS);
    const question = String(body.question || '');

    // Each recorded refusal is replayed only for the question that produced it,
    // so the reason never contradicts what was asked.
    if (/zimbabwe/i.test(question)) {
      send(res, 200, await fixture('ask-no-hits.json'));
      return;
    }
    if (/microsoft|msft/i.test(question) && /free cash flow/i.test(question)) {
      send(res, 200, await fixture('ask-refuse.json'));
      return;
    }
    send(res, 200, await fixture('ask-amd.json'));
    return;
  }

  if (await serveStatic(res, url.pathname)) return;

  res.writeHead(404, { 'content-type': 'text/plain' });
  res.end('Not found');
});

server.listen(PORT, () => {
  console.log(`preview (recorded responses) on http://localhost:${PORT}`);
  console.log(`model calls are replayed from scripts/fixtures, ${DELAY_MS}ms each. No key needed.`);
});
