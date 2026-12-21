#!/usr/bin/env node
// Drives the real UI against a deliberately slow stubbed model and checks what a
// reader is left with: the recorded comparison must still be on screen, with a
// plain notice saying the live re-run did not finish. Saves a screenshot.
//
//   STUB_DELAY_MS=50000 PORT=3113 node scripts/preview-with-stub.mjs &
//   (the delay has to exceed the 44 second model budget, or the live re-run succeeds)
//   node scripts/check-slow-ui.mjs --base http://127.0.0.1:3113 --out /downloads/slow.png
import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';

const ARGS = process.argv.slice(2);
const argOf = (f, d) => {
  const i = ARGS.indexOf(f);
  return i >= 0 ? ARGS[i + 1] : d;
};
const BASE = argOf('--base', 'http://127.0.0.1:3113');
const TICKER = (argOf('--ticker', 'AMD') || 'AMD').toUpperCase();
const OUT = argOf('--out', '');
const PORT = Number(argOf('--port', '9344'));
const CHROME = process.env.CHROME_BIN || 'google-chrome';

const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'cw-chrome-slow-'));
const chrome = spawn(CHROME, [
  '--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage',
  '--no-first-run', '--no-default-browser-check', `--user-data-dir=${profile}`,
  `--remote-debugging-port=${PORT}`, 'about:blank',
], { stdio: ['ignore', 'ignore', 'ignore'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Cdp {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map();
    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message)); else resolve(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = (this.id += 1);
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async evaluate(expression) {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'evaluate failed');
    return r.result.value;
  }
}

try {
  for (let i = 0; i < 100; i += 1) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok) break; } catch { /* wait */ }
    await sleep(100);
  }
  const res = await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(`${BASE}/#/c/${TICKER}/compare`)}`, { method: 'PUT' });
  const target = await res.json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });
  const cdp = new Cdp(ws);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await sleep(2000);

  const before = await cdp.evaluate(`({
    findings: document.querySelectorAll('#findings .finding').length,
    runLine: (document.querySelector('.docline .run')||{}).textContent?.trim() || '',
    button: (document.querySelector('[data-action="compare-run"]')||{}).textContent?.trim() || ''
  })`);
  console.log('recorded state:', JSON.stringify(before));

  await cdp.evaluate(`document.querySelector('[data-action="compare-run"]').click(); true`);
  console.log('clicked Re-run live; waiting for the deadline...');

  const after = await cdp.evaluate(`(async () => {
    const t0 = performance.now();
    while (performance.now() - t0 < 45000) {
      if (document.querySelector('.notice--live b')) break;
      await new Promise(r => setTimeout(r, 250));
    }
    return {
      waitedMs: Math.round(performance.now() - t0),
      notice: (document.querySelector('.notice--live')||{}).textContent?.replace(/\\s+/g,' ').trim() || '',
      staleNotice: Boolean(document.querySelector('.notice--stale')),
      findings: document.querySelectorAll('#findings .finding').length,
      runLine: (document.querySelector('.docline .run')||{}).textContent?.trim() || '',
      errorBox: Boolean(document.querySelector('.errorbox')),
      skeleton: Boolean(document.querySelector('.skeleton')),
      timer: (document.getElementById('compare-timer')||{}).textContent || '',
      button: (document.querySelector('[data-action="compare-run"]')||{}).textContent?.trim() || ''
    };
  })()`);
  console.log('after failed live re-run:', JSON.stringify(after, null, 2));

  if (OUT) {
    const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
    await fs.mkdir(path.dirname(OUT), { recursive: true });
    await fs.writeFile(OUT, Buffer.from(shot.data, 'base64'));
    console.log('screenshot:', OUT);
  }
  ws.close();
} finally {
  chrome.kill('SIGKILL');
  await fs.rm(profile, { recursive: true, force: true }).catch(() => {});
}
