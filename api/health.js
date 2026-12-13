// Vercel serverless function: GET /api/health
import { handle } from '../src/core/api.js';

export default async function handler(req, res) {
  const result = await handle({ method: req.method, path: '/api/health', body: null });
  res.status(result.status).json(result.body);
}
