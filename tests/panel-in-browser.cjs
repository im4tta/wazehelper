/* Runs panel.test.cjs in a real Chromium, for a computer that has Playwright but not jsdom.
   Run: node tests/panel-in-browser.cjs [words in a test's name]
   Every page is answered from here. Nothing is loaded from Waze or anywhere else. */
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const read = (name) => fs.readFileSync(path.join(__dirname, name), 'utf8');
const files = { script: read('../road-check.user.js'), mock: read('mock-editor.cjs'), tests: read('panel.test.cjs') };
files.withSchools = require('../waiting/put-schools-back.cjs').merge(files.script);

/* In the page: small stand-ins for node:test, node:assert and jsdom. Each "JSDOM" is a frame. */
async function inPage({ files, only }) {
  const tests = [];
  const same = (a, b) => {
    if (Object.is(a, b)) return true;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
    const [x, y] = [Object.keys(a), Object.keys(b)];
    return x.length === y.length && x.every((k) => Object.hasOwn(b, k) && same(a[k], b[k]));
  };
  const must = (ok, message) => { if (!ok) throw new Error(message); };
  const show = (x) => (x instanceof RegExp ? String(x) : JSON.stringify(x))?.slice(0, 600);
  const assert = {
    ok: (x, m) => must(x, m || 'not true'),
    equal: (a, b, m) => must(Object.is(a, b), `${m || ''} got ${show(a)}, wanted ${show(b)}`),
    deepEqual: (a, b, m) => must(same(a, b), `${m || ''} got ${show(a)}, wanted ${show(b)}`),
    match: (a, r, m) => must(r.test(a), `${m || ''} no ${r} in ${show(a)}`),
    doesNotMatch: (a, r, m) => must(!r.test(a), `${m || ''} found ${r} in ${show(a)}`),
  };
  let frame = null;
  const fresh = async () => {
    const next = document.createElement('iframe');
    next.style.cssText = 'width:1200px;height:800px;border:0';
    next.src = '/editor?frame';
    await new Promise((done) => { next.onload = done; document.body.append(next); });
    return next;
  };
  class JSDOM {
    constructor() {
      // A test can open the panel more than once, so the next frame is already waiting
      frame?.remove();
      frame = ready.shift();
      if (!frame) throw new Error('no frame left');
      localStorage.clear();
      this.window = frame.contentWindow;
    }
  }
  const ready = [];
  const load = (code, require, dirname) => {
    const module = { exports: {} };
    new Function('module', 'exports', 'require', '__dirname', 'self', code)(module, module.exports, require, dirname, undefined);
    return module.exports;
  };
  const script = load(files.script, null);
  const mock = load(files.mock, null);
  load(files.tests, (name) => ({
    'node:test': (title, run) => tests.push({ title, run }), 'node:assert/strict': assert, 'node:fs': { readFileSync: () => files.script },
    'node:path': { join: (...x) => x.join('/') }, jsdom: { JSDOM }, './mock-editor.cjs': mock, '../road-check.user.js': script, '../waiting/put-schools-back.cjs': { merge: () => files.withSchools },
  })[name], '');
  const results = [];
  for (const { title, run } of tests.filter((x) => x.title.includes(only))) {
    while (ready.length < 4) ready.push(await fresh());
    try {
      await run();
      results.push({ title, ok: true });
    } catch (error) {
      results.push({ title, ok: false, why: error.stack });
    }
  }
  return results;
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.route('**/*', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' }));
  await page.goto('https://www.waze.com/editor');
  const results = await page.evaluate(inPage, { files, only: process.argv[2] || '' });
  await browser.close();
  for (const r of results) console.log(`${r.ok ? 'ok' : 'not ok'} - ${r.title}${r.ok ? '' : `\n${r.why}`}`);
  const bad = results.filter((r) => !r.ok).length;
  console.log(`# pass ${results.length - bad}\n# fail ${bad}`);
  process.exitCode = bad || !results.length ? 1 : 0;
})();
