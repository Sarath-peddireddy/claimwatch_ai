// Vercel serverless function: GET /api/companies
import { handle } from '../src/core/api.js';

export default async function handler(req, res) {
  const result = await handle({ method: req.method, path: '/api/companies', body: null });
  res.status(result.status).json(result.body);
}
