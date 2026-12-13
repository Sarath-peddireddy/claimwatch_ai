// Scoring primitives for the eval. No dependencies.

// Wilson score interval for a proportion. Every rate in the results carries one,
// because 6 out of 7 is not "86%" with any confidence at this sample size.
export function wilson(k, n, z = 1.96) {
  if (!n) return { k: 0, n: 0, pct: null, low: null, high: null };
  const p = k / n;
  const denom = 1 + (z * z) / n;
  const centre = (p + (z * z) / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denom;
  return {
    k,
    n,
    pct: Number((p * 100).toFixed(1)),
    low: Number((Math.max(0, centre - half) * 100).toFixed(1)),
    high: Number((Math.min(1, centre + half) * 100).toFixed(1)),
  };
}

export const fmt = (m) =>
  m && m.n ? `${m.k}/${m.n} (${m.pct}%, 95% CI ${m.low}-${m.high}%)` : 'no data';

export const ratio = (k, n) => (n ? Number(((100 * k) / n).toFixed(1)) : null);

export function median(xs) {
  const a = xs.filter((x) => Number.isFinite(x)).sort((x, y) => x - y);
  if (!a.length) return null;
  const mid = Math.floor(a.length / 2);
  return a.length % 2 ? a[mid] : Math.round((a[mid - 1] + a[mid]) / 2);
}

export function p95(xs) {
  const a = xs.filter((x) => Number.isFinite(x)).sort((x, y) => x - y);
  if (!a.length) return null;
  return a[Math.min(a.length - 1, Math.ceil(0.95 * a.length) - 1)];
}

export const matchesAny = (patterns, text) =>
  (patterns || []).some((p) => new RegExp(p, 'i').test(text || ''));

export const matchesAll = (patterns, text) =>
  (patterns || []).every((p) => new RegExp(p, 'i').test(text || ''));

// Token overlap used only by the offline stub, never for scoring.
export function overlapScore(question, text) {
  const words = new Set(String(question).toLowerCase().match(/[a-z0-9$.%]+/g) || []);
  const body = String(text).toLowerCase();
  let hit = 0;
  for (const w of words) if (w.length > 2 && body.includes(w)) hit += 1;
  return hit;
}
