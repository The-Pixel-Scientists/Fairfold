// Drives Firefox with real key presses while NVDA listens. What NVDA spoke is read from its log.
const { firefox } = require('@playwright/test');
const { spawn } = require('child_process');
const fs = require('fs');
const LOG = process.env.NVDA_LOG;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const size = () => fs.statSync(LOG).size;
function speech(from) {
  const out = [];
  for (const l of fs.readFileSync(LOG).subarray(from).toString('utf8').split('\n')) {
    if (!l.startsWith('Speaking')) continue;
    const said = l.replace(/\w+\s?\((?:[^()]|\([^()]*\))*\)/g, '');
    const words = [...said.matchAll(/'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"/g)].map((m) => (m[1] ?? m[2]).trim()).filter(Boolean);
    if (words.length) out.push(words.join(' | '));
  }
  return out;
}
const py = spawn('python', [__dirname + '/keys.py'], { stdio: ['pipe', 'pipe', 'inherit'] });
let waiting = null;
require('readline').createInterface({ input: py.stdout }).on('line', (l) => { waiting?.(l); waiting = null; });
const X = (k) => new Promise((r) => { waiting = r; py.stdin.write(k + '\n'); }).then((l) => { if (!l.startsWith('ok')) console.log('   !! ' + l); return l; });
exports.sleep = sleep;
exports.end = () => py.stdin.end();
exports.kit = (page, say, key) => {
  page.setDefaultTimeout(8000);
  const state = async () => console.log('   >> ' + (await page.title()) + ' | focus: ' + (await page.evaluate(() => { const a = document.activeElement; return a.tagName + ' ' + (a.getAttribute('aria-label') || a.textContent || a.value || '').trim().replace(/\s+/g, ' ').slice(0, 70); })));
  const foc = (l, w) => say('focus ' + String(l).slice(0, 90), () => l.focus(), w ?? 900);
  const enter = async (l, w) => { if (l) await foc(l); await key('Return', w ?? 2800); await state(); };
  const space = async (l, w) => { if (l) await foc(l); await key('space', w ?? 900); };
  const signin = async (name, url) => { await page.goto(url); await page.getByRole('button', { name: 'Sign in as ' + name }).click(); await page.waitForURL(/hollinsea/); console.log('front: ' + (await X('front'))); await say('landed as ' + name, () => {}, 4000); await state(); };
  const type = (l, t) => say('type ' + t.slice(0, 20), async () => { if (l) await l.focus(); await page.keyboard.type(t); }, 1200);
  return { state, foc, enter, space, signin, type };
};
exports.start = async () => {
  const ctx = await firefox.launchPersistentContext(process.env.RUNNER_TEMP + '\\prof' + Date.now(), { headless: false, viewport: null });
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  const say = async (label, fn, wait = 1500) => {
    const at = size(); await fn(); await sleep(wait);
    let last = -1; for (let i = 0; i < 20; i++) { const s = size(); if (s === last) break; last = s; await sleep(400); }
    const s = speech(at); console.log('## ' + label); const M = +(process.env.MAX || 18);
    for (const x of s.slice(0, M)) console.log('   "' + x.slice(0, 260) + '"'); if (s.length > M) console.log('   … ' + (s.length - M) + ' more'); return s;
  };
  const key = (k, w) => say('key ' + k, () => X(k), w ?? 1100);
  return { ctx, page, say, key, X };
};
