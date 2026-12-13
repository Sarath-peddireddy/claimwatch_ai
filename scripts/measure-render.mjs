#!/usr/bin/env node
// Measures what a reader actually waits for: a click on a company in the
// sidebar, to findings painted on screen. Headless Chrome over the DevTools
// protocol against a running local server. No model call is made unless the
// page makes one, which is the point of the measurement.
//
//   PORT=3112 node src/node/server.js &
//   node scripts/measure-render.mjs --base http://127.0.0.1:3112 --ticker AMD --runs 5
import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';

const ARGS = process.argv.slice(2);
const argOf = (f, d) => {
  const i = ARGS.indexOf(f);
  return i >= 0 ? ARGS[i + 1] : d;
};
const BASE = argOf('--base', 'http://127.0.0.1:3112');
const TICKER = (argOf('--ticker', 'AMD') || 'AMD').toUpperCase();
const RUNS = Number(argOf('--runs', '5'));
const PORT = Number(argOf('--port', '9333'));
const CHROME = process.env.CHROME_BIN || 'google-chrome';

const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'cw-chrome-'));
const chrome = spawn(CHROME, [
  '--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage',
  '--no-first-run', '--no-default-browser-check', '--disable-extensions',
  `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, 'about:blank',
], { stdio: ['ignore', 'ignore', 'pipe'] });

let stderr = '';
chrome.stderr.on('data', (b) => { stderr += b.toString(); });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForDevtools() {
  for (let i = 0; i < 100; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/version`);
      if (res.ok) return;
    } catch {
      /* not up yet */
    }
    await sleep(100);
  }
  throw new Error(`chrome devtools never came up. stderr:\n${stderr.slice(0, 800)}`);
}

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.events = new Map();
    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
        return;
      }
      if (msg.method) {
        for (const fn of this.events.get(msg.method) || []) fn(msg.params);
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

  once(method) {
    return new Promise((resolve) => {
      const fn = (params) => {
        this.events.get(method).delete(fn);
        resolve(params);
      };
      if (!this.events.has(method)) this.events.set(method, new Set());
      this.events.get(method).add(fn);
    });
  }

  async evaluate(expression) {
    const result = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
      allowUnsafeEvalBlockedByCSP: true,
    });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description || 'evaluate failed');
    }
    return result.result.value;
  }
}

async function openPage(url) {
  const res = await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(url)}`, { method: 'PUT' });
  if (!res.ok) throw new Error(`could not open a tab: HTTP ${res.status}`);
  const target = await res.json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });
  const cdp = new Cdp(ws);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  return { cdp, ws, targetId: target.id };
}

const CLICK = (ticker) => `(async () => {
  const waitFor = (sel, ms) => new Promise((res, rej) => {
    const t0 = performance.now();
    const tick = () => {
      if (document.querySelector(sel)) return res(performance.now() - t0);
      if (performance.now() - t0 > ms) return rej(new Error('timeout waiting for ' + sel));
      setTimeout(tick, 5);
    };
    tick();
  });
  await waitFor('.sidebar__cos a', 20000);
  const link = [...document.querySelectorAll('.sidebar__cos a')]
    .find((a) => a.getAttribute('href') === '#/c/${ticker}/compare');
  if (!link) return { error: 'no sidebar link for ${ticker}' };
  const t0 = performance.now();
  link.click();
  const painted = await waitFor('#findings .finding, .empty__title', 20000);
  return {
    clickToFindingsMs: Math.round(painted),
    sinceNavigationMs: Math.round(performance.now()),
    findings: document.querySelectorAll('#findings .finding').length,
    stamp: (document.querySelector('.statline') || {}).textContent?.replace(/\\s+/g, ' ').trim() || '',
    runLine: (document.querySelector('.docline .run') || {}).textContent?.trim() || '',
    recordedFetches: performance.getEntriesByType('resource')
      .filter((r) => r.name.includes('/recorded/'))
      .map((r) => ({ file: r.name.split('/').pop(), ms: Math.round(r.duration) })),
    liveCalls: performance.getEntriesByType('resource').filter((r) => r.name.includes('/api/compare')).length,
  };
})()`;

const COLD = (ticker) => `(async () => {
  const waitFor = (sel, ms) => new Promise((res, rej) => {
    const t0 = performance.now();
    const tick = () => {
      if (document.querySelector(sel)) return res(performance.now() - t0);
      if (performance.now() - t0 > ms) return rej(new Error('timeout waiting for ' + sel));
      setTimeout(tick, 5);
    };
    tick();
  });
  const painted = await waitFor('#findings .finding, .empty__title', 20000);
  const nav = performance.getEntriesByType('navigation')[0];
  return {
    navigationToFindingsMs: Math.round(nav ? nav.duration + painted - (nav.responseEnd - nav.startTime) : performance.now()),
    domContentLoadedMs: nav ? Math.round(nav.domContentLoadedEventEnd) : null,
    findings: document.querySelectorAll('#findings .finding').length,
    stamp: (document.querySelector('.statline') || {}).textContent?.replace(/\\s+/g, ' ').trim() || '',
    liveCalls: performance.getEntriesByType('resource').filter((r) => r.name.includes('/api/compare')).length,
  };
})()`;

const stats = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return { n: s.length, min: s[0], median: s[Math.floor(s.length / 2)], max: s[s.length - 1] };
};

try {
  await waitForDevtools();

  // Cold: land straight on the compare URL, as a link share would.
  const cold = await openPage(`${BASE}/#/c/${TICKER}/compare`);
  await sleep(1500);
  const coldResult = await cold.cdp.evaluate(COLD(TICKER));
  console.log('cold load (landing on the compare URL)');
  console.log(' ', JSON.stringify(coldResult));
  cold.ws.close();
  await fetch(`http://127.0.0.1:${PORT}/json/close/${cold.targetId}`).catch(() => {});

  // Warm: the demo gesture, a click on the company in the sidebar.
  const page = await openPage(`${BASE}/#/`);
  await sleep(1500);
  const click = [];
  for (let i = 0; i < RUNS; i += 1) {
    const result = await page.cdp.evaluate(CLICK(TICKER));
    if (result.error) throw new Error(result.error);
    click.push(result);
    console.log(`run ${i + 1}: click -> findings ${result.clickToFindingsMs}ms  findings=${result.findings}  liveCalls=${result.liveCalls}`);
    if (i === 0) {
      console.log(`  stamp:   ${result.stamp}`);
      console.log(`  footer:  ${result.runLine}`);
      console.log(`  fetched: ${JSON.stringify(result.recordedFetches)}`);
    }
    // Go back to the welcome screen so the next run is the same gesture.
    await page.cdp.evaluate(`(async () => { location.hash = '#/'; await new Promise(r => setTimeout(r, 250)); })()`);
  }
  console.log('\nclick -> findings (ms):', JSON.stringify(stats(click.map((r) => r.clickToFindingsMs))));
  page.ws.close();
} finally {
  chrome.kill('SIGKILL');
  await fs.rm(profile, { recursive: true, force: true }).catch(() => {});
}
