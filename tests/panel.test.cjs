/* The panel, opened in a stand-in browser page with a stand-in editor. Run: npm i jsdom, then node --test tests/panel.test.cjs
   With Playwright and its Chromium instead: node tests/panel-in-browser.cjs */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const mock = require('./mock-editor.cjs');

const code = fs.readFileSync(path.join(__dirname, '..', 'road-check.user.js'), 'utf8');
const { ROAD_CHECK_TEXT: TEXT } = require('../road-check.user.js');
const STORE = 'road-check-km:v1';
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function open(options = {}) {
  const dom = new JSDOM('<!doctype html><body></body>', { url: 'https://www.waze.com/editor', runScripts: 'outside-only', pretendToBeVisual: true });
  const { window } = dom;
  const editor = mock.create(options);
  if (options.saved) window.localStorage.setItem(STORE, JSON.stringify(options.saved));
  const copied = [];
  Object.defineProperty(window.navigator, 'clipboard', { value: { writeText: async (x) => { copied.push(x); } } });
  const requests = [];
  window.fetch = (...a) => { requests.push(a); throw new Error('no network'); };
  window.XMLHttpRequest = class { constructor() { requests.push('xhr'); } };
  window.open = (...a) => { requests.push(a); };
  const errors = [];
  window.console.info = (...a) => { if (a[2] instanceof Error || String(a[1]).startsWith('could not') || String(a[1]).startsWith('check failed')) errors.push(a.slice(1).join(' ')); };
  window.SDK_INITIALIZED = Promise.resolve();
  window.getWmeSdk = () => editor.sdk;
  window.eval(code);
  const root = window.document.querySelector('#road-check-host').shadowRoot.querySelector('.root');
  const ui = {
    dom, window, editor, root, copied, requests, errors,
    store: () => JSON.parse(window.localStorage.getItem(STORE) || '{}'),
    text: () => root.textContent,
    all: (sel) => [...root.querySelectorAll(sel)],
    button: (label) => ui.all('button').find((b) => b.textContent.trim() === label),
    press: async (label, ms = 40) => {
      const b = typeof label === 'string' ? ui.button(label) : label;
      assert.ok(b, `no button "${label}" in: ${root.textContent.slice(0, 400)}`);
      assert.ok(!b.disabled, `button "${label}" is off`);
      b.click();
      await wait(ms);
    },
    tab: (id) => ui.press(root.querySelector(`[data-k="tab-${id}"]`)),
    type: async (key, value) => {
      const input = root.querySelector(`[data-k="${key}"]`);
      input.value = value;
      input.dispatchEvent(new window.Event('input', { bubbles: true }));
      await wait(10);
    },
    key: (node, key, extra = {}) => {
      const event = new window.KeyboardEvent('keydown', { key, bubbles: true, composed: true, cancelable: true, ...extra });
      node.dispatchEvent(event);
      return event;
    },
  };
  await wait(60);
  if (options.panel !== false) {
    root.querySelector('.pill').click();
    await wait(80);
  }
  return ui;
}
const en = (more = {}) => ({ lang: 'en', scope: 'all', news: 4.3, startHide: true, ...more });
const E = TEXT.en;

test('every text, button name and lesson exists in both languages', () => {
  const shape = (x) => (Array.isArray(x) ? x.map(shape) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, shape(v)])) : typeof x);
  assert.deepEqual(shape(TEXT.km), shape(TEXT.en));
  const holes = (x) => (typeof x === 'string' ? [...new Set(x.match(/\{\w+\}/g) || [])].sort() : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, holes(v)])) : []);
  assert.deepEqual(holes(TEXT.km), holes(TEXT.en));
  for (const [, meaning] of TEXT.km.words) assert.match(meaning, /[\u1780-\u17ff]/);
});

test('it starts in Khmer, and a first-time user sees the first steps', async () => {
  const ui = await open();
  assert.match(ui.text(), new RegExp(TEXT.km.startTitle.replace('?', '\\?')));
  assert.equal(ui.root.lang, 'km');
  await ui.press(TEXT.km.startGo);
  assert.match(ui.text(), /ក្នុង 9 ជំហាន/);
  assert.deepEqual(ui.errors, []);
});

test('no page shows a missing text, in either language', async () => {
  for (const lang of ['km', 'en']) {
    const ui = await open({ saved: en({ lang }), rank: 1 });
    ui.editor.select(3);
    await wait(40);
    for (const id of ['check', 'road', 'list', 'schools', 'colors', 'review', 'guide']) {
      await ui.tab(id);
      assert.doesNotMatch(ui.text(), /undefined|\[object|\{\w+\}|NaN/, `${lang} ${id}`);
    }
    for (const part of Object.keys(TEXT.en.parts)) {
      await ui.press(ui.root.querySelector(`[data-k="part-${part}"]`));
      assert.doesNotMatch(ui.text(), /undefined|\[object|\{\w+\}|NaN/, `${lang} ${part}`);
    }
    await ui.press(ui.all('.x')[0]);
    assert.doesNotMatch(ui.text(), /undefined|\[object|\{\w+\}|NaN/, `${lang} settings`);
    assert.deepEqual(ui.errors, []);
  }
});

test('settings from version 2.0.2 and 3.0.0 carry over, with a short note on what is new', async () => {
  const old = { lang: 'en', scope: 'all', gap: 20, rings: false, color: 'noSpeed', space: 12, off: ['node', 'bend'], right: ['gap:1,2'], presets: [{ type: 1, speed: 40, unpaved: true }], seen: ['a'], sent: { day: '', user: '', ids: [] }, pos: { x: 10, y: 20 } };
  const ui = await open({ saved: old });
  assert.match(ui.text(), /New in version 4/);
  await ui.press(E.newsOk);
  const now = ui.store();
  for (const [k, v] of Object.entries(old)) if (k !== 'sent') assert.deepEqual(now[k], v, k);
  assert.equal(now.news, 4.3);
  assert.doesNotMatch(ui.text(), /New in version 4/);
});

test('broken settings do not stop it', async () => {
  const ui = await open({ saved: { lang: 5, path: 'x', work: [], off: 'no', presets: 3, sent: 'x', pos: { x: 'a' }, size: 9, color: 'zzz' } });
  assert.ok(ui.root.querySelector('.panel'));
  assert.deepEqual(ui.errors, []);
});

test('the list finds the planted mistakes, and Next goes through them one by one', async () => {
  const ui = await open({ saved: en() });
  for (const type of ['gap', 'street', 'fast', 'nameMixed', 'nameKhmer', 'nameShort']) assert.match(ui.text(), new RegExp(E.findings[type].title), type);
  const total = ui.all('.card').length;
  await ui.press(E.goNext);
  assert.match(ui.text(), new RegExp(`1 of ${total}`));
  assert.equal(ui.all('.card.active').length, 1);
  ui.editor.shortcuts['road-check-next'].callback();
  await wait(40);
  assert.match(ui.text(), new RegExp(`2 of ${total}`));
  ui.editor.shortcuts['road-check-back'].callback();
  await wait(20);
  ui.editor.shortcuts['road-check-back'].callback();
  await wait(40);
  assert.match(ui.text(), new RegExp(`${total} of ${total}`));
  assert.ok(ui.editor.calls.filter(([c]) => c === 'setMapCenter').length >= 4);
});

test('a problem marked as right leaves the list, stays away, and Next takes the one after it', async () => {
  const ui = await open({ saved: en() });
  const total = ui.all('.card').length;
  await ui.press(E.goNext);
  const second = ui.all('.card h2')[1].textContent;
  await ui.press(ui.root.querySelector('.card.active').querySelectorAll('button')[3]?.textContent === E.right ? ui.root.querySelector('.card.active').querySelectorAll('button')[3] : [...ui.root.querySelectorAll('.card.active button')].find((b) => b.textContent === E.right));
  assert.equal(ui.all('.card').length, total - 1);
  await ui.press(E.goNext);
  assert.equal(ui.root.querySelector('.card.active h2').textContent, second);
  await ui.press(E.recheck, 80);
  assert.equal(ui.all('.card').length, total - 1);
});

test('the kind list shows one kind only', async () => {
  const ui = await open({ saved: en() });
  const select = ui.root.querySelector('[data-k="kind"]');
  select.value = 'nameShort';
  select.dispatchEvent(new ui.window.Event('change'));
  await wait(20);
  assert.equal(ui.all('.card').length, 1);
  assert.match(ui.text(), /Write Preah Norodom Blvd in full: Preah Norodom Boulevard\./);
});

test('naming one road: English as the main name, Khmer as the alternate, other alternates stay', async () => {
  const ui = await open({ saved: en(), rank: 5 });
  ui.editor.select(4); // "Street 63 ផ្លូវ ៦៣" in one name
  await ui.tab('road');
  await wait(40);
  assert.equal(ui.root.querySelector('[data-k="name-en"]').value, 'Street 63');
  assert.equal(ui.root.querySelector('[data-k="name-km"]').value, 'ផ្លូវ ៦៣');
  await ui.press('ផ្លូវលេខ ៦៣');
  await ui.press(E.nameApply, 80);
  const { segments, streets } = ui.editor.db();
  const road = segments.find((s) => s.id === 4);
  const name = (id) => streets.find((x) => x.id === id).name;
  assert.equal(name(road.primaryStreetId), 'Street 63');
  assert.deepEqual(road.alternateStreetIds.map(name), ['ផ្លូវលេខ ៦៣']);
  assert.equal(ui.editor.calls.filter(([c]) => c === 'updateAddress').length, 1);
  assert.match(ui.text(), /isn’t saved yet/);
  await ui.press(E.undo, 80);
  assert.equal(ui.editor.db().segments.find((s) => s.id === 4).primaryStreetId, 5);
});

test('naming keeps an alternate name in another language, and reuses a street that exists', async () => {
  const town = mock.sampleTown();
  town.streets.push({ id: 7, cityId: 10, name: 'Rue 271', isEmpty: false });
  town.segments[4].alternateStreetIds = [7];
  const ui = await open({ saved: en(), town, rank: 5 });
  ui.editor.select(5);
  await ui.tab('road');
  await wait(40);
  await ui.type('name-en', '  Street   271 ');
  await ui.type('name-km', 'ផ្លូវលេខ\u200b ២៧១');
  await ui.press(E.nameApply, 80);
  const road = ui.editor.db().segments.find((s) => s.id === 5);
  assert.equal(road.primaryStreetId, 2);
  assert.deepEqual(road.alternateStreetIds, [7, 3]);
});

test('naming refuses a wrong box, an empty main name, and a road that may not be edited', async () => {
  const ui = await open({ saved: en(), denied: [3], rank: 1 });
  ui.editor.select(5);
  await ui.tab('road');
  await wait(40);
  await ui.type('name-km', 'ផ្លូវលេខ ៥');
  await ui.press(E.nameApply, 60);
  assert.match(ui.text(), new RegExp(E.nameNeedEn));
  await ui.type('name-en', 'ផ្លូវ');
  assert.match(ui.text(), new RegExp(E.nameWrongEn));
  await ui.press(E.nameApply, 60);
  assert.equal(ui.editor.calls.length, 0);
  ui.editor.select(3);
  await wait(60);
  await ui.type('name-en', 'Preah Norodom Boulevard');
  await ui.press(E.nameApply, 60);
  assert.match(ui.text(), /Couldn’t change it/);
  assert.equal(ui.editor.calls.filter(([c]) => c === 'updateAddress').length, 0);
});

test('typing survives a new check, and letters never reach the editor', async () => {
  const ui = await open({ saved: en(), rank: 5 });
  ui.editor.select(5);
  await ui.tab('road');
  await wait(40);
  const box = () => ui.root.querySelector('[data-k="name-en"]');
  box().focus();
  await ui.type('name-en', 'Street 4');
  ui.editor.fire('wme-map-data-loaded');
  await wait(650);
  assert.equal(box().value, 'Street 4');
  assert.equal(ui.root.getRootNode().activeElement, box());
  let heard = 0;
  ui.window.document.addEventListener('keydown', () => heard++);
  ui.key(box(), 'w');
  assert.equal(heard, 0);
  ui.key(ui.root.querySelector('main'), 'w');
  assert.equal(heard, 1, 'other keys still work the editor');
});

test('arrow keys move between the tabs', async () => {
  const ui = await open({ saved: en() });
  const first = ui.root.querySelector('[data-k="tab-check"]');
  first.focus();
  ui.key(first, 'ArrowRight');
  await wait(20);
  const now = ui.root.getRootNode().activeElement;
  assert.equal(now.dataset.k, 'tab-road');
  ui.key(now, 'End');
  await wait(20);
  assert.equal(ui.root.getRootNode().activeElement.dataset.k, 'tab-guide');
});

test('a locked road offers a request with the lock level and a link', async () => {
  const ui = await open({ saved: en(), rank: 0 });
  ui.editor.select(3);
  await ui.tab('road');
  await wait(40);
  assert.match(ui.text(), /locked at level 4 and you are level 1/);
  await ui.press(E.copyUnlock);
  assert.match(ui.copied[0], /Lock level: 4 \(my level: 1\)/);
  assert.match(ui.copied[0], /https:\/\/www\.waze\.com\/editor\?env=row&lat=.*segments=3/);
});

test('the help request is in both languages, with a link', async () => {
  const ui = await open({ saved: en() });
  await ui.press(ui.all('.card button').find((b) => b.textContent === E.why));
  await ui.press(E.askHelp);
  assert.ok(ui.copied[0].includes(TEXT.km.helpTitle) && ui.copied[0].includes(E.helpTitle) && ui.copied[0].includes('/editor?'));
});

test('before you save: counts your own edits, and writes a note for the reviewer', async () => {
  const ui = await open({ saved: en({ scope: 'mine' }), rank: 0 });
  await ui.tab('review');
  assert.match(ui.text(), new RegExp(E.beforeNone));
  ui.editor.addRoad({ id: -50, fromNodeId: -51, toNodeId: -52, geometry: { type: 'LineString', coordinates: [mock.at(-100, 9), mock.at(-100, 90)] } }, [{ id: -51, geometry: {}, connectedSegmentIds: [] }, { id: -52, geometry: {}, connectedSegmentIds: [] }]);
  await wait(700);
  assert.match(ui.text(), /Unsaved edits: 1/);
  assert.match(ui.text(), /Serious problems on roads you edited: 2/); // joins nothing, and has no address
  assert.match(ui.text(), /Suggestions left today: about 10/);
  await ui.press(E.noteSources.sign);
  await ui.press(E.noteCopy);
  assert.match(ui.copied[0], /New roads: 1\. Source: saw the sign/);
  assert.match(ui.copied[0], /គូរផ្លូវថ្មី 1/);
  await ui.press(E.look, 80);
  assert.match(ui.text(), new RegExp(E.findings.gap.title));
});

test('my work counts what you saved, and nothing from practice mode', async () => {
  for (const practice of [false, true]) {
    const ui = await open({ saved: en(), rank: 5, practice });
    ui.editor.select(5);
    await ui.tab('road');
    await wait(40);
    await ui.type('name-en', 'Street 9');
    await ui.press(E.nameApply, 700);
    ui.editor.saved();
    await wait(30);
    assert.equal(ui.store().work?.total || 0, practice ? 0 : 1);
    assert.equal(ui.store().path.save === true, !practice);
    assert.equal(ui.store().path.practice === true, practice);
    await ui.tab('guide');
    assert.match(ui.text(), practice ? new RegExp(E.workNone) : /1Total/);
  }
});

test('search finds a word from either language', async () => {
  const ui = await open({ saved: en({ lang: 'km' }) });
  await ui.tab('guide');
  await ui.type('search', 'elevation');
  assert.match(ui.text(), /កម្ពស់ផ្លូវ/);
  await ui.type('search', 'ស្ពាន');
  assert.match(ui.text(), /Elevation/);
  await ui.type('search', 'zzzz');
  assert.match(ui.text(), new RegExp(TEXT.km.searchNone.slice(0, 12)));
});

test('colors: each question colors its own roads', async () => {
  const ui = await open({ saved: en({ color: 'noKhmer' }), rank: 0 });
  const colored = () => ui.editor.layers['Road Check colors'].map((f) => f.id).sort();
  assert.deepEqual(colored(), ['c-3']);
  await ui.tab('colors');
  await ui.press(E.colors.locked, 80);
  assert.deepEqual(colored(), ['c-3']);
  await ui.press(E.colors.noName, 80);
  assert.deepEqual(colored(), ['c-5']);
  await ui.press(E.colors.off, 80);
  assert.deepEqual(colored(), []);
});

test('the list keeps only your own roads, while the colors still show the others', async () => {
  const ui = await open({ saved: en({ scope: 'mine' }) });
  assert.equal(ui.all('.card').length, 0);
  assert.ok(ui.editor.layers['Road Check colors'].length >= 4);
});

test('cut, split and loop still work, each on one road, and undo takes them back', async () => {
  const ui = await open({ saved: en({ joinEnds: false }), rank: 5 });
  ui.editor.select(1);
  await ui.tab('road');
  await wait(40);
  await ui.press(E.splitGo, 100);
  assert.match(ui.text(), /split into two one-way roads/);
  assert.equal(ui.editor.db().segments.length, 7);
  await ui.press(E.undo, 100);
  assert.equal(ui.editor.db().segments.length, 6);
});

test('text size and language are kept', async () => {
  const ui = await open({ saved: en() });
  await ui.press(ui.all('.x')[0]);
  const size = ui.root.querySelector('[data-k="size"]');
  size.value = '1.3';
  size.dispatchEvent(new ui.window.Event('change'));
  await wait(20);
  assert.equal(ui.store().size, 1.3);
  assert.equal(ui.root.style.getPropertyValue('--size'), '1.3');
  await ui.press('ខ្មែរ');
  assert.equal(ui.store().lang, 'km');
});

test('the promises: no saving, no deleting, no network, no change without a press', async () => {
  const ui = await open({ saved: en(), rank: 5 });
  ui.editor.select(4);
  for (const id of ['road', 'schools', 'colors', 'review', 'guide', 'check']) await ui.tab(id);
  for (let i = 0; i < 4; i++) await ui.press(E.goNext);
  assert.equal(ui.editor.calls.filter(([c]) => c !== 'setMapCenter').length, 0);
  assert.deepEqual(ui.requests, []);
  // The code itself holds none of these calls
  assert.doesNotMatch(code, /Editing\.save|deleteSegment|\bfetch\(|XMLHttpRequest|GM_|sendBeacon|WebSocket|innerHTML|\beval\(|window\.open/);
  assert.match(code, /@grant\s+none/);
});

test('it pauses politely when the editor changes', async () => {
  const ui = await open({ saved: en(), panel: false });
  ui.editor.sdk.DataModel.Segments.getAll = async () => { throw new Error('gone'); };
  ui.root.querySelector('.pill').click();
  await wait(100);
  assert.match(ui.text(), new RegExp(E.paused.slice(0, 20)));
});

const FIRST = '17071002901'; // Puok High School, the first one in the list
const place = (lon, lat, extra) => ({ geometry: { type: 'Point', coordinates: [lon, lat] }, ...extra });

test('schools: one at a time, with what Waze already has, and only reading', async () => {
  const ui = await open({ saved: en(), follow: true, venues: [place(103.7399, 13.4357, { name: 'Puok School', categories: ['SCHOOL'] })], hazards: [place(103.74, 13.4358, { type: 'SCHOOL_ZONE', speedLimit: 30 })] });
  await ui.tab('schools');
  assert.match(ui.text(), /doesn’t say there is a school zone/);
  assert.match(ui.text(), /OpenStreetMap contributors/);
  await ui.press(ui.root.querySelector('[data-k="sc-next"]'), 80);
  assert.match(ui.text(), /1 of 242/);
  assert.match(ui.text(), /Puok High School/);
  assert.match(ui.text(), /School on the map: Puok School \(\d+ m\)/);
  assert.match(ui.text(), /There is a school zone already: 30 km\/h/);
  await ui.press(ui.root.querySelector('[data-k="sc-next"]'), 80);
  assert.match(ui.text(), /2 of 242/);
  assert.match(ui.text(), new RegExp(E.scZoneNone));
  await ui.press(ui.root.querySelector('[data-k="sc-back"]'), 80);
  await ui.press(E.scCopyKm);
  assert.match(ui.copied[0], /វិទ្យាល័យ/);
  assert.deepEqual(ui.store().schools, {}, 'looking records nothing');
  assert.equal(ui.editor.calls.filter(([c]) => c !== 'setMapCenter').length, 0);
  assert.deepEqual([ui.errors, ui.requests], [[], []]);
});

test('schools: a request needs a sign, its speed and a place chosen on the map', async () => {
  const ui = await open({ saved: en(), follow: true });
  const k = (id) => ui.root.querySelector(`[data-k="sc-${id}"]`);
  await ui.tab('schools');
  await ui.press(k('next'), 80);
  await ui.press(k('no'));
  assert.match(ui.text(), new RegExp(E.scNoSign));
  assert.equal(k('ask'), null);
  await ui.press(k('yes'));
  await ui.press(k('speed-30'));
  assert.equal(k('ask'), null, 'no place yet');
  await ui.press(k('spot'));
  assert.match(ui.text(), new RegExp(E.scSpotSame));
  assert.equal(k('ask'), null, 'the point in the list is never used');
  await ui.editor.sdk.Map.setMapCenter({ lonLat: { lon: 104.9, lat: 11.5 }, zoomLevel: 18 });
  await ui.press(k('spot'));
  assert.match(ui.text(), new RegExp(E.scSpotFar));
  assert.equal(k('ask'), null, 'a place far away is refused');
  await ui.editor.sdk.Map.setMapCenter({ lonLat: { lon: 103.74123, lat: 13.43654 }, zoomLevel: 18 });
  await ui.press(k('spot'));
  await ui.press(k('ask'));
  assert.match(ui.copied[0], /School Zone request: Puok High School, Puok, Siem Reap\nSchool zone sign: seen\nSpeed on the sign: 30 km\/h\nPlace of the sign: \S+lat=13\.43654&lon=103\.74123/);
  assert.match(ui.copied[0], /សំណើដាក់ School Zone/);
  await ui.type('sc-note', 'By the gate');
  await ui.press(k('done'));
  assert.deepEqual(ui.store().schools[FIRST], { sign: 'y', speed: 30, spot: [103.74123, 13.43654], done: true, note: 'By the gate' });
  await ui.press(k('sheet'));
  assert.equal(ui.copied[1].split('\n')[0], 'Sign, 30 km/h\tYes\tBy the gate');
  assert.equal(ui.editor.calls.filter(([c]) => c !== 'setMapCenter').length, 0, 'nothing in Waze was changed');
  await ui.press(k('again'));
  assert.deepEqual(ui.store().schools, {});
});

test('schools: filters, search and nearest first; a checked one leaves the unchecked list', async () => {
  const ui = await open({ saved: en(), follow: true });
  const k = (id) => ui.root.querySelector(`[data-k="sc-${id}"]`);
  await ui.tab('schools');
  k('road').value = '21A';
  k('road').dispatchEvent(new ui.window.Event('change'));
  await wait(20);
  const n = Number(/Schools: (\d+)/.exec(ui.text())[1]);
  assert.ok(n > 0 && n < 242);
  assert.equal(ui.store().scRoad, '21A');
  k('road').value = '';
  k('road').dispatchEvent(new ui.window.Event('change'));
  await ui.type('sc-search', 'puok high');
  assert.match(ui.text(), /Puok High School/);
  await ui.type('sc-search', 'zzzz');
  assert.match(ui.text(), new RegExp(E.scNone));
  await ui.type('sc-search', '');
  await ui.editor.sdk.Map.setMapCenter({ lonLat: { lon: 104.924, lat: 11.5338 }, zoomLevel: 18 });
  await ui.press(k('near'));
  assert.match(ui.all('.list .one')[0].textContent, /Boeung Trabek High School.*0\.0 km/);
  await ui.press(k('best'));
  k('todo').click();
  await wait(20);
  await ui.press(k('next'), 80);
  await ui.press(k('no'));
  assert.match(ui.text(), /Schools: 241 · checked: 1/);
  await ui.press(k('next'), 80);
  assert.match(ui.text(), /1 of 241/);
  assert.match(ui.root.querySelector('.card.active h2').textContent, /Boeung Trabek/);
});

test('schools: the map shows them only when asked, and a dot opens its card', async () => {
  const ui = await open({ saved: en(), follow: true, panel: false });
  const dots = () => ui.editor.layers['Road Check schools'] || [];
  assert.equal(dots().length, 0);
  assert.deepEqual(ui.editor.boxes, { [E.scLayer]: false });
  ui.editor.fire('wme-layer-checkbox-toggled', { name: E.scLayer, checked: true });
  await wait(60);
  assert.equal(dots().length, 242);
  assert.equal(ui.store().scMap, true);
  assert.deepEqual(ui.editor.tracked, ['Road Check schools']);
  ui.editor.fire('wme-layer-feature-clicked', { layerName: 'Road Check schools', featureId: `school-${FIRST}` });
  await wait(80);
  assert.match(ui.root.querySelector('.card.active h2').textContent, /Puok High School/);
  assert.equal(dots().filter((f) => f.properties.active).length, 1);
  ui.root.querySelector('[data-k="sc-map"]').click();
  await wait(60);
  assert.equal(dots().length, 1, 'only the open one');
  assert.equal(ui.editor.boxes[E.scLayer], false);
});

test('schools: broken answers from storage are dropped, good ones stay', async () => {
  const good = { sign: 'y', speed: 30, spot: [103.7, 13.4], done: false, note: 'ok' };
  const ui = await open({ saved: en({ schools: { [FIRST]: good, nosuch: good, 12010816901: 'x', 21090121004: { sign: 'q', speed: 999, spot: ['a', 1], done: 1, note: 5 } }, scRoad: 'zz', scProvince: 7 }) });
  await ui.tab('schools');
  ui.root.querySelector('[data-k="sc-todo"]').click();
  await wait(20);
  const { schools, scRoad } = ui.store();
  assert.deepEqual(schools[FIRST], good);
  assert.deepEqual([schools.nosuch, schools['12010816901'], scRoad], [undefined, undefined, '']);
  assert.deepEqual(schools['21090121004'], { sign: '', speed: null, spot: null, done: false, note: '' });
  assert.deepEqual(ui.errors, []);
});

test('Phnom Penh: claims stay apart, each direction has its own record, and a picture is never a request', async () => {
  const ui = await open({ saved: en(), follow: true });
  const k = (id) => ui.root.querySelector(`[data-k="${id}"]`);
  const go = (lon, lat) => ui.editor.sdk.Map.setMapCenter({ lonLat: { lon, lat }, zoomLevel: 18 });
  await ui.tab('schools');
  await ui.press(k('sc-five'));
  assert.match(ui.text(), /Schools: 5 · checked: 0/);
  assert.equal(k('sc-road'), null, 'the filters belong to the long list');
  await ui.press(k('sc-next'), 80);
  assert.match(ui.text(), /Hun Sen Chak Angre School/);
  assert.match(ui.text(), /What sources say \(not verified\).*Seen in a photo \(p\. 20\).*6:00-8:00/);
  assert.match(ui.text(), /only for finding the school/);
  assert.deepEqual(ui.store().zones || {}, {}, 'looking records nothing');
  await ui.press(k('zp-picture'));
  await ui.type('zp-day', '2026-04-06');
  await ui.press(k('zp-no'));
  assert.match(ui.text(), /Go and look before asking/);
  assert.equal(k('zp-ask'), null);
  await ui.press(k('zp-site'));
  assert.equal(ui.store().zones.angre.a.sign, '', 'a visit starts from nothing');
  await ui.press(k('zp-yes'));
  await ui.press(k('zp-speed-30'));
  await ui.type('zp-hours', '6:00-8:00, 11:00-13:00 school days');
  await ui.press(k('zp-start'));
  assert.match(ui.text(), new RegExp(E.scSpotSame));
  await go(104.95, 11.55);
  await ui.press(k('zp-start'));
  assert.match(ui.text(), new RegExp(E.scSpotFar));
  await go(104.93651, 11.51101);
  await ui.press(k('zp-start'));
  assert.equal(k('zp-ask'), null, 'the end is missing');
  await ui.press(k('zp-end'));
  assert.match(ui.text(), new RegExp(E.zpSame));
  await go(104.93553, 11.51402);
  await ui.press(k('zp-end'));
  assert.equal(k('zp-done'), null, 'the other direction is open');
  await ui.press(k('zp-ask'));
  assert.match(ui.copied[0], /Going north: seen on site \d{4}-\d\d-\d\d\.\n- Speed on the sign: 30 km\/h\n- Hours on the sign: 6:00-8:00, 11:00-13:00 school days\n- Start: \S+lat=11\.51101&lon=104\.93651\S*\n- End: \S+lat=11\.51402/);
  assert.match(ui.copied[0], /Going south: not checked on site yet/);
  await ui.press(k('zp-dir-b'));
  await ui.press(k('zp-site'));
  await ui.press(k('zp-no'));
  await ui.press(k('zp-done'));
  assert.equal(ui.store().zones.angre.done, true);
  assert.match(ui.text(), /checked: 1/);
  await ui.press(k('zp-sheet'));
  assert.equal(ui.copied[1].split('\n').length, 11);
  assert.deepEqual(ui.store().schools, {}, 'the long list is untouched');
  assert.equal(ui.editor.calls.filter(([c]) => c !== 'setMapCenter').length, 0, 'nothing in Waze was changed');
  assert.deepEqual([ui.errors, ui.requests], [[], []]);
  await ui.press(k('sc-best'));
  assert.match(ui.text(), /Schools: 242/);
});

test('Phnom Penh: broken records are dropped, good ones stay, and all five show in both languages', async () => {
  const good = { ev: 's', day: '2026-12-28', proof: '', sign: 'y', speed: 30, hours: '', start: [104.93, 11.51], end: 'x' };
  for (const lang of ['km', 'en']) {
    const ui = await open({ saved: en({ lang, zones: { angre: { a: good, b: { ev: 'zz' }, note: 5 }, nosuch: { a: good }, viet: 'x' } }), follow: true });
    await ui.tab('schools');
    await ui.press(ui.root.querySelector('[data-k="sc-five"]'));
    for (let i = 0; i < 5; i++) {
      await ui.press(ui.root.querySelector('[data-k="sc-next"]'), 60);
      assert.doesNotMatch(ui.text(), /undefined|\[object|\{\w+\}|NaN|null/, `${lang} ${i}`);
    }
    assert.match(ui.text(), lang === 'en' ? /Uncertain: no source was found/ : /មិនច្បាស់៖ រកមិនឃើញប្រភព/);
    await ui.press(ui.root.querySelector('[data-k="zp-site"]'));
    const { zones } = ui.store();
    assert.deepEqual(Object.keys(zones).sort(), ['angre', 'pochen']);
    assert.deepEqual(zones.angre, { a: good, done: false, note: '' });
    assert.deepEqual(ui.errors, []);
  }
});

test('a pasted list is checked one by one, is kept in the browser, and changes nothing on the map', async () => {
  const E = TEXT.en;
  const ui = await open({ saved: en(), rank: 0 });
  const road = ui.editor.db().segments[0];
  const [lon, lat] = road.geometry.coordinates[0];
  await ui.tab('list');
  await ui.press(E.liPasteOpen);
  const box = ui.root.querySelector('[data-k="li-text"]');
  let reached = false;
  ui.window.document.addEventListener('keydown', () => { reached = true; });
  ui.key(box, 'q');
  assert.ok(!reached, 'typing in the box does not press the editor\'s keys');
  await ui.type('li-text', 'nothing here');
  await ui.press(E.liPasteGo);
  assert.match(ui.text(), new RegExp(E.liNothing.slice(0, 20)));
  await ui.type('li-text', `${lat.toFixed(7)}, ${lon.toFixed(7)} Wrong speed\n20.00000, 100.00000 No road`);
  await ui.press(E.liPasteGo);
  assert.match(ui.text(), /Places: 2 · done: 0/);
  await ui.press(E.goNext, 80);
  assert.match(ui.text(), /Wrong speed/);
  assert.ok(ui.editor.calls.some(([m, x]) => m === 'setMapCenter' && Math.abs(x.lat - lat) < 1e-6));
  assert.ok(ui.root.querySelector('[data-k="li-edit"]'), 'the road at the place is found');
  assert.equal(ui.editor.layers['Road Check list'].length, 2);
  await ui.press(ui.root.querySelector('[data-k="li-seen"]'));
  await ui.press(ui.root.querySelector('[data-k="li-done"]'));
  await ui.type('li-note', 'Sign says 40');
  await ui.press(E.liAsk);
  assert.match(ui.copied.at(-1), /Map edit request: Wrong speed\nSeen on site\.\nSign says 40\nPermalink: https:/);
  await ui.press(E.liSheet);
  assert.equal(ui.copied.at(-1), 'Yes\tYes\tSign says 40\n\t\t');
  await ui.press(E.goNext, 80);
  assert.match(ui.text(), new RegExp(E.liNoRoad.slice(0, 20)));
  const kept = JSON.parse(ui.window.localStorage.getItem(`${STORE}:marks`));
  assert.equal(Object.values(kept[E.liPasted])[0].note, 'Sign says 40');
  assert.equal(JSON.parse(ui.window.localStorage.getItem(`${STORE}:lists`))[0].items.length, 2);
  await ui.press(E.liDrop);
  await ui.press(E.liDropSure);
  assert.equal(ui.window.localStorage.getItem(`${STORE}:lists`), '[]');
  assert.ok(ui.editor.calls.every(([m]) => !/^(update|add|delete)/.test(m)), 'no edits');
  assert.deepEqual(ui.requests, []);
  assert.deepEqual(ui.errors, []);
});
