/* The checks on their own, with no page and no editor. Run: node --test tests/checks.test.cjs */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { RoadCheckCore: C, ROAD_CHECK_TEXT: TEXT, ROAD_CHECK_SCHOOLS: NONE, ROAD_CHECK_PHNOM_PENH: NOT_FIVE } = require('../road-check.user.js');
// The lists of schools wait outside the script, and are tested so that they can come back
const withSchools = require('../waiting/put-schools-back.cjs').merge(fs.readFileSync(require.resolve('../road-check.user.js'), 'utf8'));
const back = { exports: {} };
new Function('module', withSchools)(back);
const { ROAD_CHECK_SCHOOLS, ROAD_CHECK_PHNOM_PENH: FIVE } = back.exports;
const { at } = require('./mock-editor.cjs');

/** Builds roads from short lines such as {id, from, to, line: [[x, y], ...]}, in metres. Junctions follow from the roads. */
function map(roads, extra = {}) {
  const joins = new Map();
  const segments = roads.map(({ id, from, to, line, ...rest }) => {
    for (const n of new Set([from, to])) if (n != null) joins.set(n, [...(joins.get(n) || []), id]);
    return { id, fromNodeId: from, toNodeId: to, geometry: { type: 'LineString', coordinates: line.map(([x, y]) => at(x, y)) }, primaryStreetId: 1, alternateStreetIds: [], isAtoB: false, isBtoA: false, isTwoWay: true, isDrivable: true, elevationLevel: 0, fwdSpeedLimit: 40, revSpeedLimit: 40, flagAttributes: {}, junctionId: null, roadType: 1, ...rest };
  });
  const streets = [{ id: 1, name: 'Street 1' }];
  return { segments, nodes: [...joins].map(([id, connectedSegmentIds]) => ({ id, connectedSegmentIds })), turns: [], streets, ...extra };
}
const types = (data, options) => C.check(data, options).map((f) => f.type);
const only = (data, type) => C.check(data).filter((f) => f.type === type);
/** Two roads that meet, so that a third one can be tried against a healthy pair. */
const cross = [
  { id: 1, from: 11, to: 12, line: [[-100, 0], [0, 0]], roadType: 2 },
  { id: 2, from: 12, to: 13, line: [[0, 0], [100, 0]] },
  { id: 3, from: 12, to: 14, line: [[0, 0], [0, 100]] },
];

test('healthy roads give no findings, and an empty map is fine', () => {
  assert.deepEqual(types(map(cross)), []);
  assert.deepEqual(C.check({}), []);
  assert.deepEqual(C.check({ segments: [null, { id: 1 }] }), []);
});

test('gap: an end close to a road it does not join, listed once', () => {
  const near = (y, more = {}) => map([...cross, { id: 4, from: 21, to: 22, line: [[50, y], [50, 90]], ...more }]);
  const [gap] = only(near(8), 'gap');
  assert.deepEqual(gap.ids, [4, 2]);
  assert.ok(Math.abs(gap.metres - 8) < 0.1);
  assert.ok(gap.high);
  assert.equal(only(near(16), 'gap').length, 0);
  assert.equal(only(near(8, { elevationLevel: 1 }), 'gap').length, 0, 'a bridge above is not a gap');
  const facing = map([{ id: 1, from: 1, to: 2, line: [[0, 0], [100, 0]] }, { id: 2, from: 3, to: 4, line: [[104, 0], [200, 0]] }]);
  assert.equal(only(facing, 'gap').length, 1);
  const beside = map([{ id: 1, from: 1, to: 2, line: [[0, 0], [100, 0]] }, { id: 2, from: 3, to: 4, line: [[-50, 9], [150, 9]] }]);
  assert.equal(only(beside, 'gap').length, 0, 'a road alongside is not a gap');
});

test('gap: a waiting suggestion that closes it is not listed again', () => {
  const data = map([...cross, { id: 4, from: 21, to: 22, line: [[50, 8], [50, 90]] }], { pending: [[at(50, 8), at(50, 0)]] });
  assert.equal(only(data, 'gap').length, 0);
  const boxed = map([...cross, { id: 4, from: 21, to: 22, line: [[50, 8], [50, 90]] }], { waitingBoxes: [[...at(40, -5), ...at(60, 20)]] });
  assert.equal(only(boxed, 'gap')[0].waiting, true);
});

test('isolated: a road that joins nothing at all', () => {
  assert.deepEqual(types(map([{ id: 1, from: 1, to: 2, line: [[0, 0], [90, 0]] }])), ['isolated']);
});

test('street: no address, while a chosen "None" passes', () => {
  assert.deepEqual(types(map([...cross.slice(0, 2), { ...cross[2], primaryStreetId: null }])), ['street']);
  assert.deepEqual(types(map([...cross.slice(0, 2), { ...cross[2], primaryStreetId: 9 }], { streets: [{ id: 1, name: 'Street 1' }, { id: 9, name: '', isEmpty: true }] })), []);
});

test('turns: every turn at a junction is off', () => {
  const turn = (from, to, isAllowed) => ({ fromSegmentId: from, toSegmentId: to, fromSegmentFwd: from !== 3, toSegmentFwd: true, isAllowed });
  const on = map(cross, { turns: [turn(1, 2, true), turn(1, 3, true)] });
  assert.equal(only(on, 'turns').length, 0);
  const off = map(cross, { turns: [turn(1, 2, true), turn(1, 3, false)] });
  const [f] = only(off, 'turns');
  assert.deepEqual([f.ids, f.nodeId], [[3], 12]);
});

test('trap: a one-way road with no way on', () => {
  const data = map([...cross, { id: 4, from: 13, to: 31, line: [[100, 0], [200, 0]], isAtoB: true, isTwoWay: false }]);
  assert.equal(only(data, 'trap').length, 1);
  const fine = map([...cross, { id: 4, from: 13, to: 14, line: [[100, 0], [100, 100], [0, 100]], isAtoB: true, isTwoWay: false }]);
  assert.equal(only(fine, 'trap').length, 0);
});

test('direction: nobody set which way cars go', () => {
  assert.equal(only(map([...cross.slice(0, 2), { ...cross[2], isTwoWay: false }]), 'direction').length, 1);
});

test('cross: two roads cross with no junction, unless one is above the other', () => {
  const over = (level) => map([...cross, { id: 4, from: 41, to: 42, line: [[50, -60], [50, 60]], elevationLevel: level }]);
  assert.equal(only(over(0), 'cross').length, 1);
  assert.equal(only(over(1), 'cross').length, 0);
});

test('overlap, bend, short, height', () => {
  assert.equal(only(map([...cross, { id: 4, from: 12, to: 41, line: [[0, 0], [60, 0.3], [90, 60]] }]), 'overlap').length, 1);
  assert.equal(only(map([...cross.slice(0, 2), { ...cross[2], line: [[0, 0], [0, 60], [1, 20], [40, 90]] }]), 'bend').length, 1);
  assert.equal(only(map([...cross.slice(0, 2), { ...cross[2], line: [[0, 0], [0, 4]] }]), 'short').length, 1);
  assert.equal(only(map([...cross.slice(0, 2), { ...cross[2], elevationLevel: 6 }]), 'height')[0].value, 6);
});

test('loop: one road, or two roads, between the same junctions', () => {
  assert.equal(only(map([...cross, { id: 4, from: 13, to: 13, line: [[100, 0], [150, 0], [150, 50], [100, 0]] }]), 'loop').length, 1);
  assert.equal(only(map([...cross, { id: 4, from: 12, to: 13, line: [[0, 0], [50, 40], [100, 0]] }]), 'loop').length, 1);
});

test('node: a junction no other road needs, but not where settings change', () => {
  const pair = (more = {}) => map([{ id: 1, from: 1, to: 2, line: [[0, 0], [100, 0]] }, { id: 2, from: 2, to: 3, line: [[100, 0], [200, 0]], ...more }]);
  assert.equal(only(pair(), 'node').length, 1);
  for (const more of [{ fwdSpeedLimit: 60 }, { primaryStreetId: 5 }, { roadType: 2 }, { hasHouseNumbers: true }, { flagAttributes: { unpaved: true } }, { lockRank: 2 }]) assert.equal(only(pair(more), 'node').length, 0, JSON.stringify(more));
});

test('speeds: odd numbers, one side only, and faster than Cambodia allows', () => {
  const with3 = (more) => map([...cross.slice(0, 2), { ...cross[2], ...more }]);
  assert.deepEqual(types(with3({ fwdSpeedLimit: 48, revSpeedLimit: 48 })), ['speed']);
  assert.deepEqual(types(with3({ revSpeedLimit: null })), ['halfSpeed']);
  assert.deepEqual(types(with3({ revSpeedLimit: null, isAtoB: true, isTwoWay: false })).filter((x) => x === 'halfSpeed'), [], 'one way needs one speed');
  assert.deepEqual(types(with3({ fwdSpeedLimit: 90, revSpeedLimit: 90 })), []);
  assert.deepEqual(types(with3({ fwdSpeedLimit: 100, revSpeedLimit: 100 })), ['fast']);
  assert.deepEqual(types(with3({ fwdSpeedLimit: 120, revSpeedLimit: 120, roadType: 3 })), [], 'an expressway may have 120');
  assert.deepEqual(types(with3({ fwdSpeedLimit: 130, revSpeedLimit: 130, roadType: 3 })), ['fast']);
});

test('names: each mistake has its own finding, once for a street', () => {
  const named = (name, id = 1) => map(cross.map((r) => ({ ...r, primaryStreetId: id })), { streets: [{ id, name }] });
  for (const [name, type] of [['Street 63 ផ្លូវ ៦៣', 'nameMixed'], ['ផ្លូវលេខ ៦៣', 'nameKhmer'], ['Norodom Blvd', 'nameShort'], ['Street  63', 'name'], ['Street 63 ', 'name']]) {
    const found = C.check(named(name));
    assert.deepEqual(found.map((f) => f.type), [type], name);
    assert.equal(found[0].parts, 3);
    assert.equal(found[0].key, `${type}:street:1`);
  }
  for (const name of ['Street 63', 'National Road 6A', 'St Paul Road', 'Preah Sihanouk Boulevard', '2004']) assert.deepEqual(types(named(name)), [], name);
});

test('own roads come first, are kept when off screen, and say so', () => {
  const data = map([...cross.slice(0, 2), { ...cross[2], primaryStreetId: null }, { id: 9, from: 91, to: 92, line: [[900, 0], [990, 0]] }]);
  const viewBox = [...at(-200, -200), ...at(200, 200)];
  assert.deepEqual(C.check({ ...data, viewBox }).map((f) => f.ids[0]), [3]);
  const mine = C.check({ ...data, viewBox, ownIds: [9] });
  assert.deepEqual(mine.map((f) => [f.type, f.own, f.inside]), [['isolated', true, false], ['street', false, true]]);
  assert.deepEqual(C.check({ ...data, targetIds: [1] }), []);
});

test('the order is the same as the list of kinds, and each kind has its texts', () => {
  assert.deepEqual(Object.keys(TEXT.en.findings).sort(), [...C.ORDER].sort());
  assert.deepEqual(Object.keys(TEXT.km.findings).sort(), [...C.ORDER].sort());
});

test('numbered roads are written in both languages', () => {
  for (const [en, km] of [['Street 271', 'ផ្លូវលេខ ២៧១'], ['St 271', 'ផ្លូវលេខ ២៧១'], ['St.271', 'ផ្លូវលេខ ២៧១'], ['National Road 4', 'ផ្លូវជាតិលេខ ៤'], ['NR4', 'ផ្លូវជាតិលេខ ៤'], ['National Highway 6A', 'ផ្លូវជាតិលេខ ៦A'], ['Preah Norodom Boulevard', ''], ['Street of Joy', '']]) assert.equal(C.khmerFor(en), km, en);
  for (const [km, en] of [['ផ្លូវលេខ ២៧១', 'Street 271'], ['ផ្លូវ ២៧១', 'Street 271'], ['ផ្លូវជាតិលេខ៤', 'National Road 4'], ['មហាវិថីព្រះនរោត្តម', '']]) assert.equal(C.englishFor(km), en, km);
});

test('short forms are written in full, and saints are left alone', () => {
  for (const [a, b] of [['Preah Norodom Blvd', 'Preah Norodom Boulevard'], ['Russian Blvd.', 'Russian Boulevard'], ['Veng Sreng Rd', 'Veng Sreng Road'], ['N.R. 4', 'National Road 4'], ['RN 3', 'National Road 3'], ['East St', 'East Street'], ['St Paul', 'St Paul'], ['Street 5', 'Street 5'], ['Hun Sen Ave', 'Hun Sen Avenue']]) assert.equal(C.writeInFull(a), b);
});

test('mixed names are taken apart', () => {
  assert.deepEqual(C.splitName('Street 63 ផ្លូវ ៦៣'), { en: 'Street 63', km: 'ផ្លូវ ៦៣' });
  assert.deepEqual(C.splitName('ផ្លូវលេខ ៦៣ (Street 63)'), { en: 'Street 63', km: 'ផ្លូវលេខ ៦៣' });
  assert.deepEqual(C.splitName('Street 63'), { en: 'Street 63', km: '' });
  assert.equal(C.tidyName('  Street\u200b\u00a0 63 '), 'Street 63');
  assert.equal(C.tidyName(null), '');
});

test('colors pick the right roads', () => {
  const data = map([...cross, { id: 4, from: 14, to: 15, line: [[0, 100], [0, 200]], primaryStreetId: null, fwdSpeedLimit: null, lockRank: 3, flagAttributes: { unpaved: true } }], { streets: [{ id: 1, name: 'Street 1' }, { id: 2, name: 'ផ្លូវលេខ ១' }] });
  data.segments[0].alternateStreetIds = [2];
  const ids = (mode, extra) => C.pick(mode, { ...data, ...extra }).map((s) => s.id);
  assert.deepEqual(ids('noName'), [4]);
  assert.deepEqual(ids('noKhmer'), [2, 3]);
  assert.deepEqual(ids('noSpeed'), [4]);
  assert.deepEqual(ids('unpaved'), [4]);
  assert.deepEqual(ids('deadEnd'), [1, 2, 4]);
  assert.deepEqual(ids('locked', { rank: 2 }), [4]);
  assert.deepEqual(ids('locked', { rank: 3 }), []);
  assert.deepEqual(ids('locked'), [], 'signed out: nothing to compare with');
  assert.deepEqual(ids('off'), []);
});

test('suggestions sent today are counted for this user only', () => {
  const day = new Date(2026, 11, 25).getTime();
  const row = (createdBy, ...times) => ({ modificationData: { createdBy }, suggestions: times.map((createdOn, i) => ({ id: `${createdBy}${i}`, createdOn })) });
  assert.deepEqual(C.sentToday([row('me', day + 5, day - 5), row('you', day + 5)], 'me', day), ['me0']);
  assert.deepEqual(C.sentToday([row('me', day + 5)], '', day), []);
});

test('dividing a road gives two lines with the right gap, on the right sides', () => {
  const line = [at(0, 0), at(200, 0)];
  const proj = C.projector(...at(0, 0));
  const { forward, back } = C.carriageways(line, 12, { join: false });
  assert.ok(Math.abs(proj.to(forward[0])[1] + 6) < 0.2, 'driving on the right, the way out lies to the right');
  assert.ok(Math.abs(proj.to(back[0])[1] - 6) < 0.2);
  assert.equal(C.carriageways([at(0, 0), at(20, 0)], 12), null, 'too short');
  assert.ok(Math.abs(C.metresOf(line) - 200) < 1);
});

test('a cut falls on the nearest road', () => {
  const { segments } = map(cross);
  const cut = C.cutAt(segments, at(40, 3));
  assert.equal(cut.id, 2);
  assert.ok(Math.abs(cut.toEnd - 40) < 0.5);
  assert.equal(C.cutAt(segments, at(400, 400)), null);
});

test('a very full screen, almost 4,000 roads, is checked quickly', () => {
  const roads = [];
  const N = 44;
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const n = (a, b) => a * 100 + b + 1;
    if (i < N - 1) roads.push({ id: roads.length + 1, from: n(i, j), to: n(i + 1, j), line: [[i * 50, j * 50], [i * 50 + 25, j * 50 + 2], [i * 50 + 50, j * 50]] });
    if (j < N - 1) roads.push({ id: roads.length + 1, from: n(i, j), to: n(i, j + 1), line: [[i * 50, j * 50], [i * 50 + 2, j * 50 + 25], [i * 50, j * 50 + 50]] });
  }
  const data = map(roads);
  const start = performance.now();
  const found = C.check({ ...data, ownIds: [1, 2, 3] });
  const ms = performance.now() - start;
  console.log(`${roads.length} roads in ${Math.round(ms)} ms`);
  assert.deepEqual(found.map((f) => f.type), ['node', 'node', 'node', 'node'], 'only the four corners');
  assert.ok(ms < 1500, `took ${Math.round(ms)} ms`);
});

const SCHOOLS = C.schoolsOf(ROAD_CHECK_SCHOOLS);

test('schools: the script itself carries no list until its source is accepted', () => {
  assert.deepEqual([NONE, NOT_FIVE], [{ provinces: {}, rows: [] }, []]);
  assert.deepEqual(C.schoolsOf(NONE), []);
});

test('schools: the list is whole, and says where it comes from', () => {
  assert.equal(SCHOOLS.length, 242);
  assert.equal(new Set(SCHOOLS.map((x) => x.key)).size, 242);
  for (const x of SCHOOLS) {
    assert.match(x.key, /^\d{11}$/);
    assert.match(x.km, /[\u1780-\u17ff]/);
    assert.ok(x.en && x.where.km && x.where.en && x.levels.every((l) => TEXT.en.scLevels[l]), x.key);
    assert.ok(x.lat > 9.8 && x.lat < 14.8 && x.lon > 102.2 && x.lon < 107.8, x.key);
  }
  assert.match(withSchools, /© OpenStreetMap contributors,\s*\n?.*Open Database License/);
});

test('schools: what was recorded decides the status', () => {
  const s = C.schoolStatus;
  assert.deepEqual([s(undefined), s({ sign: 'n' }), s({ sign: 'y' }), s({ sign: 'y', speed: 30 }), s({ sign: 'y', speed: 0, spot: [1, 2] }), s({ sign: 'y', speed: 30, spot: [1, 2], done: true }), s({ sign: '', note: 'x' }), s({ sign: '', note: '' })],
    ['', 'none', 'part', 'part', 'sign', 'done', 'part', '']);
});

test('schools: by road, by province, by words in either language, unchecked only, nearest first', () => {
  const road = C.pickSchools(SCHOOLS, { road: '21A' });
  assert.ok(road.length && road.every((x) => x.road === '21A'));
  assert.ok(C.pickSchools(SCHOOLS, { province: 'srp' }).every((x) => x.where.en.endsWith('Siem Reap')));
  assert.ok(C.pickSchools(SCHOOLS, { query: 'puok high' }).some((x) => x.key === '17071002901'));
  assert.ok(C.pickSchools(SCHOOLS, { query: 'បឹងត្របែក' }).some((x) => x.key === '12010816901'));
  const left = C.pickSchools(SCHOOLS, { todo: true, answers: { [SCHOOLS[0].key]: { sign: 'n' }, [SCHOOLS[1].key]: { sign: 'y' } } });
  assert.equal(left.length, 241);
  assert.equal(left[0], SCHOOLS[1], 'a started one stays');
  const near = C.pickSchools(SCHOOLS, { from: SCHOOLS[50] });
  assert.equal(near[0], SCHOOLS[50]);
  for (let i = 1; i < near.length; i++) assert.ok(C.metresApart(SCHOOLS[50], near[i - 1]) <= C.metresApart(SCHOOLS[50], near[i]));
});

test('schools: finds the school places and school zones near one, and nothing else', () => {
  const x = SCHOOLS[0];
  const at = (metres) => [x.lon, x.lat + metres / 111320];
  const point = (metres) => ({ type: 'Point', coordinates: at(metres) });
  const { places, zones } = C.aroundSchool(x, [
    { name: 'Far', categories: ['SCHOOL'], geometry: point(400) }, { name: 'B', categories: ['SCHOOL'], geometry: point(200) }, { name: 'A', categories: ['SCHOOL'], geometry: point(50) },
    { name: 'Shop', categories: ['MARKET'], geometry: point(10) }, { name: 'Broken', categories: ['SCHOOL'], geometry: null },
  ], [{ type: 'SCHOOL_ZONE', name: null, speedLimit: 30, geometry: { type: 'Polygon', coordinates: [[at(100), at(160), [x.lon + 0.001, x.lat + 0.001], at(100)]] } }, { type: 'SPEED_BUMP', geometry: point(5) }]);
  assert.deepEqual(places.map((p) => p.name), ['A', 'B']);
  assert.equal(zones.length, 1);
  assert.equal(zones[0].speed, 30);
  assert.ok(Math.abs(zones[0].metres - 100) < 2);
});

test('schools: the copy for a spreadsheet has one line for every school, in list order', () => {
  const [a, b, c] = SCHOOLS;
  const lines = C.schoolSheet(SCHOOLS, { [a.key]: { sign: 'y', speed: 30, done: true, note: 'by\tthe\ngate' }, [b.key]: { sign: 'n', note: '=1+1' }, [c.key]: { sign: 'y', speed: 0 } }).split('\n');
  assert.equal(lines.length, 242);
  assert.ok(lines.every((l) => l.split('\t').length === 3));
  assert.deepEqual(lines.slice(0, 4), ['Sign, 30 km/h\tYes\tby the gate', "No sign\t\t'=1+1", 'Sign, no speed\t\t', '\t\t']);
});

const NOW = new Date(2026, 11, 28, 12);
const seen = { ev: 's', day: '2026-12-28', proof: 'photo 12', sign: 'y', speed: 30, hours: '6:00-8:00 school days', start: [104.9365, 11.511], end: 'x' };

test('Phnom Penh: five schools, every claim with a kind, a page and both languages', () => {
  assert.deepEqual(FIVE.map((g) => g.key), ['angre', 'thmey', 'prekleap', 'viet', 'pochen']);
  for (const g of FIVE) {
    assert.ok(g.near.page && g.dirs.length === 2 && g.claims.some(([kind]) => kind === 'gap'));
    for (const [kind, page, km, en] of g.claims) assert.ok(TEXT.en.zpKind[kind] && TEXT.km.zpKind[kind] && page <= 36 && /[\u1780-\u17ff]/.test(km) && en.length > 10);
  }
});

test('Phnom Penh: a direction is complete only with evidence, a real day and every answer', () => {
  const without = (k, v = null) => C.nextStep({ ...seen, [k]: v }, NOW);
  assert.equal(C.nextStep(seen, NOW), null);
  assert.deepEqual([without('ev'), without('day', '2026-02-30'), without('day', '2026-12-30'), without('sign'), without('speed'), without('hours'), without('hours', '  '), without('start'), without('end')],
    ['ev', 'day', 'day', 'sign', 'speed', 'hours', 'hours', 'start', 'end']);
  assert.equal(C.nextStep({ ...seen, hours: '', speed: 0 }, NOW), null, 'no hours and no speed on the sign are answers');
  assert.deepEqual([C.legState(null, NOW), C.legState({ ev: 's' }, NOW), C.legState({ ...seen, ev: 'p' }, NOW), C.legState(seen, NOW), C.legState({ ev: 's', day: '2026-12-28', sign: 'n' }, NOW)], ['', 'part', 'pic', 'y', 'n']);
  const g = FIVE[0];
  const none = { ev: 's', day: '2026-12-28', sign: 'n' };
  assert.deepEqual([undefined, { a: seen }, { a: seen, b: none }, { a: none, b: none }, { a: seen, b: { ...seen, ev: 'p' } }, { a: seen, b: seen, done: true }].map((r) => C.guideStatus(g, r, NOW)), ['', 'part', 'sign', 'none', 'part', 'done']);
});

test('Phnom Penh: the request gives only what was seen on site, and the sheet shows how complete each line is', () => {
  const g = FIVE[0];
  const link = ([lon, lat]) => `L${lat},${lon}`;
  const text = C.guideRequest(g, { a: seen, b: { ...seen, ev: 'p', hours: 'PICTURE HOURS' } }, link, NOW);
  assert.match(text, /Going north: seen on site 2026-12-28\.\n- Speed on the sign: 30 km\/h\n- Hours on the sign: 6:00-8:00 school days\n- Start: L11\.511,104\.9365\n- End: no end sign seen\n- Evidence: photo 12/);
  assert.match(text, /Going south: not checked on site yet\./);
  assert.doesNotMatch(text, /PICTURE HOURS/);
  assert.ok(!text.includes(String(g.near.lat)), 'never the rough point');
  const lines = C.guideSheet(FIVE, { angre: { a: { ...seen, proof: '=1+1\tx' }, note: 'n' } }, NOW).split('\n').map((l) => l.split('\t'));
  assert.equal(lines.length, 11);
  assert.ok(lines.every((l) => l.length === 13));
  assert.deepEqual(lines[1], ['Hun Sen Chak Angre School', 'Going north', 'Seen on site', 'On site', '2026-12-28', "'=1+1 x", 'Yes', '30', '6:00-8:00 school days', '11.511, 104.9365', 'No end sign seen', '', 'n']);
  assert.equal(lines[2][2], 'Not checked');
});

/* ---- lists that a person imports. Every place and text here is made up ---- */
const zlib = require('node:zlib');
/** A small zip, as Excel makes it. */
function zip(files) {
  const parts = [], list = [];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const n = Buffer.from(name), raw = Buffer.from(text), data = zlib.deflateRawSync(raw);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(8, 8); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(8, 10); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42);
    parts.push(h, n, data); list.push(c, n); at += 30 + n.length + data.length;
  }
  const dir = Buffer.concat(list), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(list.length / 2, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(at, 16);
  return new Uint8Array(Buffer.concat([...parts, dir, end]));
}
const inflate = async (part, most) => new Uint8Array(zlib.inflateRawSync(part, { maxOutputLength: most }));
const NS = 'xmlns:r="x"';
const book = (sheet) => ({
  'xl/workbook.xml': `<workbook><sheets><sheet ${NS} name="Notes" sheetId="1" r:id="rId1"/><sheet name="Signs &amp; more" sheetId="2" r:id="rId2"/></sheets></workbook>`,
  'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Target="/xl/worksheets/sheet2.xml" Id="rId2"/></Relationships>',
  'xl/sharedStrings.xml': '<sst><si><t>Latitude</t></si><si><r><t>Long</t></r><r><t>itude</t></r></si></sst>',
  'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Read me</t></is></c></row></sheetData></worksheet>',
  'xl/worksheets/sheet2.xml': sheet,
});

test('an Excel file: sheets with places, links, both kinds of text, and results in the order of the rows', async () => {
  const s = (ref, x) => `<c r="${ref}" t="inlineStr"><is><t>${x}</t></is></c>`;
  const items = await C.itemsFromXlsx(zip(book(`<worksheet><sheetData><row r="1">${s('A1', 'A title')}</row>
    <row r="3">${s('A3', 'Road')}${s('B3', 'Sign')}<c r="C3" t="s"><v>0</v></c><c r="D3" t="s"><v>1</v></c>${s('E3', 'Waze editor')}${s('F3', 'Paper')}${s('G3', 'My notes')}</row>
    <row r="4">${s('A4', 'R1')}${s('B4', 'STOP &lt;b&gt;')}<c r="C4"><v>11.5</v></c><c r="D4"><v>104.5</v></c>${s('E4', 'Open')}${s('F4', 'Page 2')}${s('G4', 'old')}</row>
    <row r="5"><c r="A5" s="1"/></row>
    <row r="6">${s('A6', 'R2')}${s('B6', 'Speed limit 40')}${s('E6', 'Open')}</row></sheetData>
    <hyperlinks><hyperlink ref="E6" ${NS} r:id="rId9"/></hyperlinks></worksheet>`)), inflate).catch((e) => e);
  assert.ok(Array.isArray(items), String(items));
  assert.equal(items.length, 1, 'a link without its address is no place');
  assert.deepEqual([items[0].group, items[0].road, items[0].title, items[0].lat, items[0].lon, items[0].facts], ['Signs & more', 'R1', 'STOP <b>', 11.5, 104.5, [['Paper', 'Page 2']]]);
  const linked = await C.itemsFromXlsx(zip({ ...book(`<worksheet><sheetData><row r="1">${s('A1', 'Issue')}${s('B1', 'Map')}</row><row r="2">${s('A2', 'No road')}${s('B2', 'Open')}</row></sheetData><hyperlinks><hyperlink ref="B2" r:id="rId9"/></hyperlinks></worksheet>`), 'xl/worksheets/_rels/sheet2.xml.rels': '<Relationships><Relationship Id="rId9" Target="https://www.waze.com/editor?env=row&amp;lat=11.6&amp;lon=104.6&amp;segments=5,6"/></Relationships>' }), inflate);
  assert.deepEqual(linked.map((x) => [x.title, x.lat, x.lon, x.ids]), [['No road', 11.6, 104.6, [5, 6]]]);
  await assert.rejects(C.itemsFromXlsx(new Uint8Array(40), inflate));
  await assert.rejects(C.itemsFromXlsx(zip({ 'xl/workbook.xml': ' '.repeat(61000000) }), inflate), 'a small file that unpacks to a huge one');
});

test('text: the bot\'s file, CSV, links and plain positions', () => {
  const bot = C.itemsFromText(JSON.stringify({ type: 'FeatureCollection', source: 'waze-kh-help', features: [
    { id: 'n1', geometry: { type: 'Point', coordinates: [104.9, 11.5] }, properties: { id: 'n1', type: 'speed', title: 'Speed 40', note: 'By the shop', done: true, noted_at: '2026-12-28T01:00:00Z', photos: [{ name: 'N001-1.jpg' }] } },
    { geometry: { type: 'LineString', coordinates: [[1, 2]] } }, null] }));
  assert.equal(bot.length, 1);
  assert.deepEqual([bot[0].title, bot[0].done, bot[0].facts], ['Speed 40', true, [['Note', 'By the shop'], ['Noted', '2026-12-28'], ['Pictures', 'N001-1.jpg']]]);
  assert.deepEqual(C.itemsFromText('\ufeffname;lat;lon\n"A; ""b""";11.5;104.5\nbad;x;y\n').map((x) => [x.title, x.row]), [['A; "b"', 1]]);
  const lines = C.itemsFromText('Turn: https://www.waze.com/editor?env=row&lat=11.51&lon=104.91&segments=7\n១១.៥២០, ១០៤.៩២០ school sign\nhttps://waze.com/ul?ll=11.53,104.93\nhttps://evil.example/?lat=1&lon=2\nhello');
  assert.deepEqual(lines.map((x) => [x.title, x.lat, x.ids]), [['Turn', 11.51, [7]], ['school sign', 11.52, []], ['11.53000, 104.93000', 11.53, []]]);
  assert.deepEqual(C.itemsFromText('{broken'), []);
});

test('a list can be filtered, sorted, copied back and read back', () => {
  const items = C.itemsFromText('Road,Sign,Latitude,Longitude\nR1,A,11.5,104.5\nR1,A,11.5,104.5\n,,,\nR2,B,11.6,104.6');
  assert.equal(new Set(items.map((x) => x.id)).size, 3, 'two equal rows are two places');
  const list = { name: 'x', items, marks: { [items[0].id]: { seen: true, done: true, ask: false, note: '=1\t2' }, [items[2].id]: { seen: false, done: false, ask: true, note: '' } } };
  assert.equal(C.listSheet(list, ''), "Yes\tYes\t'=1 2\n\t\t\n\t\t\n\tAsked\t");
  assert.deepEqual(C.pickItems(list, { todo: true }), [items[1]]);
  assert.deepEqual(C.pickItems(list, { from: { lat: 11.6, lon: 104.6 } })[0], items[2]);
  assert.deepEqual(C.pickItems(list, { query: 'r2' }), [items[2]]);
  assert.deepEqual(C.listFrom(JSON.parse(JSON.stringify(list))).marks, list.marks);
  assert.equal(C.listFrom({ items: [{ id: 'a', lat: 'x', lon: 1 }] }), null);
  assert.equal(C.roadNear({ lat: 0.0001, lon: 100 }, [{ id: 1, geometry: { coordinates: [[99.999, 0], [100.001, 0]] } }]).road.id, 1);
  assert.equal(C.roadNear({ lat: 0.001, lon: 100 }, [{ id: 1, geometry: { coordinates: [[99.999, 0], [100.001, 0]] } }]), null);
});

test('bridge: finds the roads that cross with no junction, and not those that meet at an end', () => {
  const road = (id, line, extra = {}) => ({ id, geometry: { type: 'LineString', coordinates: line.map(([x, y]) => at(x, y)) }, ...extra });
  const bridge = road(1, [[0, 0], [300, 0]]);
  const found = C.crossingsOf(bridge, [
    bridge,
    road(2, [[50, -40], [50, 40]], { primaryStreetId: 7 }),
    road(3, [[200, -40], [200, 40]], { elevationLevel: 1 }),
    road(4, [[300, 0], [300, 90]]), // joined at the end
    road(5, [[100, 0], [100, 60]]), // stops on the bridge
    road(6, [[120, -40], [120, 40]], { isDrivable: false }),
    road(7, [[50, 200], [90, 200]]),
  ]);
  assert.deepEqual(found, [{ id: 2, level: 0, streetId: 7 }, { id: 3, level: 1, streetId: null }]);
});

test('bridge: one step above the roads at the same height, or a person decides', () => {
  const over = (...levels) => levels.map((level) => ({ level }));
  assert.deepEqual(C.bridgeLevel(0, over(0, 0)), { to: 1 });
  assert.deepEqual(C.bridgeLevel(1, over(1, 0)), { to: 2 });
  assert.deepEqual(C.bridgeLevel(0, []), { to: 1 });
  assert.deepEqual(C.bridgeLevel(1, []), { why: 'done' });
  assert.deepEqual(C.bridgeLevel(1, over(0, 0)), { why: 'done' });
  assert.deepEqual(C.bridgeLevel(0, over(1)), { why: 'done' }, 'a road under a bridge is not raised');
  assert.deepEqual(C.bridgeLevel(0, over(0, 1)), { why: 'byHand' }, 'a road above would end up level with it');
  assert.deepEqual(C.bridgeLevel(5, over(5)), { why: 'byHand' });
  assert.deepEqual(C.bridgeLevel(-1, over(-1)), { why: 'byHand' });
});

test('colors: bridges and tunnels', () => {
  const s = (id, elevationLevel) => ({ id, elevationLevel, geometry: {} });
  assert.deepEqual(C.pick('raised', { segments: [s(1, 0), s(2, 1), s(3, -1), s(4)] }).map((x) => x.id), [2, 3]);
});
