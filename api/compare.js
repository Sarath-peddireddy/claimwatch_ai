// Vercel serverless function: POST /api/compare  { ticker }
import { handle } from '../src/core/api.js';

export const maxDuration = 60; // model calls can take a while
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, status: 'method_not_allowed' });
    return;
  }
  const body = typeof req.body === 'string' ? safeParse(req.body) : req.body;
  if (!body || !body.ticker) {
    res.status(400).json({ ok: false, status: 'bad_request', message: 'Send {"ticker": "AMD"}.' });
    return;
  }
  const result = await handle({ method: 'POST', path: '/api/compare', body });
  res.status(result.status).json(result.body);
}

function safeParse(raw) {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}
