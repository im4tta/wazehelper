// ==UserScript==
// @name         Road Check for Waze Map Editor (ពិនិត្យផ្លូវ)
// @name:km      ពិនិត្យផ្លូវ សម្រាប់ Waze Map Editor
// @namespace    https://github.com/im4tta
// @version      2.0.2
// @description  Checks your roads before you save or send them: roads not joined, street not set, blocked turns and more. One-press fixes for one road at a time, map colors and a review list. Khmer and English. It never saves or sends for you. Unofficial.
// @description:km  ពិនិត្យផ្លូវរបស់អ្នក មុនពេលរក្សាទុក ឬផ្ញើ៖ ផ្លូវមិនទាន់ភ្ជាប់ មិនទាន់កំណត់ Street ការបត់ត្រូវបានបិទ និងបញ្ហាផ្សេងទៀត។ មានប៊ូតុងកែម្ដងមួយផ្លូវ ពណ៌លើផែនទី និងបញ្ជីសំណើ។ មានភាសាខ្មែរ និងអង់គ្លេស។ មិនរក្សាទុក និងមិនផ្ញើជំនួសអ្នកឡើយ។ មិនមែនជាកម្មវិធីផ្លូវការរបស់ Waze ទេ។
// @author       Meta (Neural Collective)
// @license      MIT
// @homepageURL  https://github.com/im4tta/wazehelper
// @supportURL   https://github.com/im4tta/wazehelper/issues
// @match        https://www.waze.com/editor*
// @match        https://www.waze.com/*/editor*
// @match        https://beta.waze.com/editor*
// @match        https://beta.waze.com/*/editor*
// @exclude      https://www.waze.com/user/editor*
// @exclude      https://www.waze.com/*/user/editor*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

/*
 * What this script does
 *   - reads the roads that your own editor has already loaded
 *   - lists likely mistakes, with a ring on the map for each one
 *   - colors roads with no name, no speed limit, a dead end or an unpaved surface
 *   - lists the suggestions that wait for review in the area you have open
 *
 * What it changes, and only when you press a button
 *   - one road at a time: Street to None, road type, speed limit, unpaved
 *   - one junction at a time: allow all turns
 *   - your own editor setting for units (miles or metric)
 *   Each change waits in the editor as an unsaved edit, and Undo takes it back.
 *
 * What it never does
 *   - it never saves or sends, and never draws or deletes a road
 *   - it never changes several roads with one press
 *   - it makes no network request
 *   - it keeps its notes (settings, presets, what you marked, today's count) only in this browser
 */

/* ------------------------------------------------------------------ */
/* 1. Checks: plain functions with no editor in them, so they can be tested */
/* ------------------------------------------------------------------ */
const RoadCheckCore = (() => {
  'use strict';

  const METRES_PER_DEGREE = 111320;
  const DEFAULTS = { gapMetres: 15, minLength: 5 };
  const HIGH = new Set(['gap', 'isolated', 'street', 'turns', 'cross']);

  /** Turns lon/lat into metres around one point. Accurate enough for a screen of map. */
  function projector(lon0, lat0) {
    const kx = METRES_PER_DEGREE * Math.cos((lat0 * Math.PI) / 180);
    const ky = METRES_PER_DEGREE;
    return {
      to: ([lon, lat]) => [(lon - lon0) * kx, (lat - lat0) * ky],
      from: ([x, y]) => [x / kx + lon0, y / ky + lat0],
    };
  }

  const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

  function nearestOnLine(p, line) {
    let best = { d: Infinity, point: null };
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1];
      const b = line[i];
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const len2 = dx * dx + dy * dy;
      const t = len2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2)) : 0;
      const q = [a[0] + t * dx, a[1] + t * dy];
      const d = distance(p, q);
      if (d < best.d) best = { d, point: q };
    }
    return best;
  }

  function segmentIntersection(a, b, c, d) {
    const r = [b[0] - a[0], b[1] - a[1]];
    const s = [d[0] - c[0], d[1] - c[1]];
    const den = r[0] * s[1] - r[1] * s[0];
    if (Math.abs(den) < 1e-9) return null;
    const t = ((c[0] - a[0]) * s[1] - (c[1] - a[1]) * s[0]) / den;
    const u = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / den;
    if (t < 0 || t > 1 || u < 0 || u > 1) return null;
    return [a[0] + t * r[0], a[1] + t * r[1]];
  }

  function bboxOf(line) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of line) {
      if (x < x0) x0 = x;
      if (y < y0) y0 = y;
      if (x > x1) x1 = x;
      if (y > y1) y1 = y;
    }
    return [x0, y0, x1, y1];
  }

  /** Buckets roads into 100 m squares, so each road is compared only with its neighbours. */
  function gridOf(items, cell = 100) {
    const map = new Map();
    const visit = (box, pad, fn) => {
      for (let i = Math.floor((box[0] - pad) / cell); i <= Math.floor((box[2] + pad) / cell); i++) {
        for (let j = Math.floor((box[1] - pad) / cell); j <= Math.floor((box[3] + pad) / cell); j++) fn(`${i},${j}`);
      }
    };
    for (const item of items) {
      visit(item.box, 0, (key) => {
        if (!map.has(key)) map.set(key, []);
        map.get(key).push(item);
      });
    }
    return {
      near(box, pad) {
        const found = new Set();
        visit(box, pad, (key) => (map.get(key) || []).forEach((item) => found.add(item)));
        return found;
      },
    };
  }

  /**
   * @param {object} data
   *   segments: roads as the Waze script kit returns them
   *   nodes: junctions, turns: turn list, both from the same kit
   *   pending: lines of suggestions that still wait for review
   *   waitingBoxes: areas [west, south, east, north] where a suggested new road still waits
   *   targetIds: ids to check, or null for every road given
   *   viewBox: [west, south, east, north] to keep findings inside, or null
   * @returns {Array} findings, the most serious first
   */
  function check(data, options = {}) {
    const opt = { ...DEFAULTS, ...options };
    const segments = (data.segments || []).filter((s) => s && s.geometry && s.geometry.coordinates && s.geometry.coordinates.length > 1);
    if (!segments.length) return [];

    const first = segments[0].geometry.coordinates[0];
    const proj = projector(first[0], first[1]);
    const nodes = new Map((data.nodes || []).map((n) => [n.id, n]));
    const pending = (data.pending || []).filter((l) => l && l.length > 1).map((l) => l.map(proj.to));

    const roads = segments
      .filter((s) => s.isDrivable !== false)
      .map((s) => {
        const line = s.geometry.coordinates.map(proj.to);
        return { s, line, box: bboxOf(line), level: s.elevationLevel || 0 };
      });
    const grid = gridOf(roads);
    const wanted = data.targetIds ? new Set(data.targetIds) : null;
    const targets = wanted ? roads.filter((r) => wanted.has(r.s.id)) : roads;

    const out = [];
    const add = (type, ids, at, extra = {}) => {
      const [lon, lat] = proj.from(at);
      if (data.viewBox && (lon < data.viewBox[0] || lat < data.viewBox[1] || lon > data.viewBox[2] || lat > data.viewBox[3])) return;
      const key = `${type}:${lon.toFixed(5)},${lat.toFixed(5)}`;
      if (out.some((f) => f.key === key)) return;
      out.push({ type, key, ids, lon, lat, high: HIGH.has(type), ...extra });
    };

    const othersAt = (nodeId, ownId) => {
      const node = nodeId == null ? null : nodes.get(nodeId);
      if (!node) return nodeId == null ? 0 : null; // null: the editor hasn't loaded this junction
      return (node.connectedSegmentIds || []).filter((id) => id !== ownId).length;
    };

    // Turns grouped by the road and junction they belong to
    const byId = new Map(segments.map((s) => [s.id, s]));
    const turnsAt = new Map();
    const pushTurn = (segId, nodeId, turn) => {
      const key = `${segId}@${nodeId}`;
      if (!turnsAt.has(key)) turnsAt.set(key, []);
      turnsAt.get(key).push(turn);
    };
    for (const turn of data.turns || []) {
      if (turn.isUTurn || turn.isPathTurn || turn.isJunctionBoxTurn) continue;
      const from = byId.get(turn.fromSegmentId);
      const to = byId.get(turn.toSegmentId);
      if (from) pushTurn(from.id, turn.fromSegmentFwd ? from.toNodeId : from.fromNodeId, turn);
      if (to) pushTurn(to.id, turn.toSegmentFwd ? to.fromNodeId : to.toNodeId, turn);
    }

    for (const road of targets) {
      const { s, line, box, level } = road;
      const middle = line[Math.floor(line.length / 2)];

      // Street never set. "None" is a real choice and has a street id, so it passes.
      if (s.primaryStreetId == null) add('street', [s.id], line.length === 2 ? [(line[0][0] + line[1][0]) / 2, (line[0][1] + line[1][1]) / 2] : middle);

      // Road ends
      const ends = [
        { nodeId: s.fromNodeId, p: line[0], before: line[1] },
        { nodeId: s.toNodeId, p: line[line.length - 1], before: line[line.length - 2] },
      ];
      const isLoop = s.fromNodeId != null && s.fromNodeId === s.toNodeId;
      let free = 0;
      let gaps = 0;
      if (!isLoop) {
        for (const end of ends) {
          const others = othersAt(end.nodeId, s.id);
          if (others !== 0) continue;
          free++;
          let best = null;
          for (const other of grid.near([end.p[0], end.p[1], end.p[0], end.p[1]], opt.gapMetres)) {
            if (other.s.id === s.id || other.level !== level) continue;
            const hit = nearestOnLine(end.p, other.line);
            if (hit.d > opt.gapMetres) continue;
            // Farther than 5 m, only count a road that lies ahead, not one running alongside
            if (hit.d > 5) {
              const ahead = [end.p[0] - end.before[0], end.p[1] - end.before[1]];
              const to = [hit.point[0] - end.p[0], hit.point[1] - end.p[1]];
              const cos = (ahead[0] * to[0] + ahead[1] * to[1]) / ((Math.hypot(...ahead) || 1) * (Math.hypot(...to) || 1));
              if (cos < 0.26) continue;
            }
            if (!best || hit.d < best.d) best = { ...hit, other };
          }
          if (!best) continue;
          gaps++;
          const closing = pending.some((l) => nearestOnLine(end.p, l).d < 2 && nearestOnLine(best.point, l).d < 2);
          if (closing) continue;
          // Two ends that face each other are one gap, so list it once
          const facing = out.some((f) => f.type === 'gap' && f.ids.includes(s.id) && f.ids.includes(best.other.s.id) && distance(proj.to(f.to), end.p) < 2);
          if (!facing) add('gap', [s.id, best.other.s.id], end.p, { metres: best.d, to: proj.from(best.point) });
        }
      }
      if (free === 2 && gaps === 0) {
        const joinedByPending = pending.some((l) => ends.some((e) => nearestOnLine(e.p, l).d < 2));
        if (!joinedByPending) add('isolated', [s.id], middle);
      }

      // Every turn at a junction is off
      for (const end of ends) {
        const list = turnsAt.get(`${s.id}@${end.nodeId}`);
        if (list && list.length && !list.some((t) => t.isAllowed)) add('turns', [s.id], end.p, { nodeId: end.nodeId });
      }

      // Too short
      const metres = line.reduce((sum, p, i) => (i ? sum + distance(p, line[i - 1]) : 0), 0);
      if (metres < opt.minLength && !s.junctionId) add('short', [s.id], middle, { metres });

      // Loops
      if (isLoop) add('loop', [s.id], middle);

      // Speeds that look like a mix-up with mph
      for (const value of [s.fwdSpeedLimit, s.revSpeedLimit]) {
        if (value && value % 5 !== 0) {
          add('speed', [s.id], middle, { value: Math.round(value) });
          break;
        }
      }

      for (const other of grid.near(box, 0)) {
        if (other.s.id === s.id) continue;
        const o = other.s;
        // Two roads between the same two junctions
        if (!isLoop && s.fromNodeId != null && s.toNodeId != null && !s.junctionId && !o.junctionId) {
          const same = (s.fromNodeId === o.fromNodeId && s.toNodeId === o.toNodeId) || (s.fromNodeId === o.toNodeId && s.toNodeId === o.fromNodeId);
          if (same) add('loop', [s.id, o.id].sort((a, b) => a - b), s.id < o.id ? middle : other.line[Math.floor(other.line.length / 2)]);
        }
        // Crossing at the same height with no junction
        if (other.level !== level) continue;
        if (other.box[0] > box[2] || other.box[2] < box[0] || other.box[1] > box[3] || other.box[3] < box[1]) continue;
        for (let i = 1; i < line.length; i++) {
          for (let j = 1; j < other.line.length; j++) {
            const p = segmentIntersection(line[i - 1], line[i], other.line[j - 1], other.line[j]);
            if (!p) continue;
            const nearEnd = [line[0], line[line.length - 1], other.line[0], other.line[other.line.length - 1]].some((e) => distance(e, p) < 1.5);
            if (!nearEnd) add('cross', [s.id, o.id], p);
          }
        }
      }
    }

    // The kit gives no shape for a suggested new road, only its area. So keep the finding and say so.
    for (const f of out) {
      if (f.type !== 'gap' && f.type !== 'isolated') continue;
      f.waiting = (data.waitingBoxes || []).some((b) => f.lon >= b[0] && f.lat >= b[1] && f.lon <= b[2] && f.lat <= b[3]);
    }

    const order = ['gap', 'isolated', 'turns', 'cross', 'street', 'loop', 'short', 'speed'];
    return out.sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type));
  }

  /** Roads to color on the map, for one question at a time. */
  function pick(mode, { segments = [], nodes = [], streets = [] }) {
    const nodeById = new Map(nodes.map((n) => [n.id, n]));
    const streetById = new Map(streets.map((x) => [x.id, x]));
    const alone = (nodeId) => nodeId != null && nodeById.has(nodeId) && nodeById.get(nodeId).connectedSegmentIds.length === 1;
    const tests = {
      noName: (s) => {
        const street = s.primaryStreetId == null ? null : streetById.get(s.primaryStreetId);
        return s.primaryStreetId == null || (street != null && (street.isEmpty || !street.name));
      },
      noSpeed: (s) => (!s.isBtoA && s.fwdSpeedLimit == null) || (!s.isAtoB && s.revSpeedLimit == null),
      deadEnd: (s) => s.fromNodeId !== s.toNodeId && (alone(s.fromNodeId) || alone(s.toNodeId)),
      unpaved: (s) => s.flagAttributes?.unpaved === true,
    };
    return tests[mode] ? segments.filter((s) => s.isDrivable !== false && s.geometry && tests[mode](s)) : [];
  }

  /** Ids of the suggestions this user sent on the given day, from what the editor has loaded. */
  function sentToday(suggestions, userName, dayStart) {
    if (!userName) return [];
    return suggestions
      .filter((e) => e?.modificationData?.createdBy === userName)
      .flatMap((e) => e.suggestions || [])
      .filter((x) => x.createdOn >= dayStart && x.createdOn < dayStart + 864e5)
      .map((x) => x.id);
  }

  return { check, pick, sentToday, projector, nearestOnLine, segmentIntersection, DEFAULTS };
})();

/* ------------------------------------------------------------------ */
/* 2. Words: edit the Khmer here, no other part needs to change         */
/* ------------------------------------------------------------------ */
const ROAD_CHECK_TEXT = {
  km: {
    name: 'ពិនិត្យផ្លូវ',
    unofficial: 'មិនមែនជាកម្មវិធីផ្លូវការរបស់ Waze ទេ',
    tabCheck: 'បញ្ហា',
    tabGuide: 'មេរៀន',
    tabSettings: 'ការកំណត់',
    tabRoad: 'កែផ្លូវ',
    tabColors: 'ពណ៌',
    tabReview: 'សំណើ',
    fixStreet: 'ដាក់ None',
    fixTurns: 'បើកការបត់ទាំងអស់',
    undo: 'ត្រឡប់វិញ',
    done: 'បានកែ៖ {what}។ វាមិនទាន់រក្សាទុកទេ។',
    undone: 'បានត្រឡប់វិញ។',
    undoOther: 'អ្នកបានកែអ្វីផ្សេងទៀតហើយ។ សូមប្រើ Ctrl + Z។',
    same: 'ផ្លូវនេះមានតម្លៃនេះរួចហើយ។',
    cannot: 'កែមិនបានទេ។ ផ្លូវនេះប្រហែលជាត្រូវបានចាក់សោ ឬនៅក្រៅតំបន់របស់អ្នក។',
    didNone: 'Street ជា None{city}',
    didTurns: 'បើកការបត់ទាំងអស់នៅចំណុចនេះ',
    cannotNone: 'ផ្លូវនេះបានកំណត់ Street រួចហើយ។',
    roadPick: 'ជ្រើសរើសផ្លូវមួយលើផែនទី ដើម្បីកែវា។',
    roadOne: 'សូមជ្រើសរើសតែផ្លូវមួយ។ Script នេះកែម្ដងមួយផ្លូវប៉ុណ្ណោះ។',
    roadNow: 'ឥឡូវនេះ',
    roadType: 'ប្រភេទផ្លូវ',
    speed: 'ល្បឿនកំណត់',
    surface: 'ផ្ទៃផ្លូវ',
    keep: 'មិនប្ដូរ',
    unpaved: 'ផ្លូវដី',
    paved: 'ផ្លូវកៅស៊ូ ឬបេតុង',
    noSpeed: 'គ្មានល្បឿន',
    speedHint: 'ដាក់តែល្បឿនដែលឃើញលើស្លាកសញ្ញា។',
    apply: 'ដាក់លើផ្លូវនេះ',
    chooseFirst: 'សូមជ្រើសរើសអ្វីមួយដើម្បីប្ដូរ។',
    savePreset: 'រក្សាទុកជាប៊ូតុងរហ័ស',
    presets: 'ប៊ូតុងរហ័សរបស់ខ្ញុំ',
    presetsHint: 'ចុចមួយដង ដើម្បីដាក់លើផ្លូវដែលបានជ្រើសរើស។',
    remove: 'លុប',
    typeHint: 'សម្រាប់ច្រកតូច ឬផ្លូវធំ សូមសួរអ្នកកែកម្រិតខ្ពស់មុន។',
    colorsIntro: 'ដាក់ពណ៌ផ្លូវលើអេក្រង់ ដើម្បីឃើញអ្វីដែលនៅខ្វះ។',
    colors: { off: 'បិទពណ៌', noName: 'គ្មានឈ្មោះ', noSpeed: 'គ្មានល្បឿនកំណត់', deadEnd: 'ផ្លូវទាល់', unpaved: 'ផ្លូវដី' },
    colorsCount: 'ផ្លូវលើអេក្រង់៖ {n}',
    colorsMany: 'មានផ្លូវច្រើនពេក។ សូមពង្រីកផែនទី។',
    colorsNote: 'None ក៏រាប់ជាគ្មានឈ្មោះដែរ។ វាមិនមែនសុទ្ធតែជាកំហុសទេ។',
    sentToday: 'ផ្ញើថ្ងៃនេះ',
    sentOf: '{n} ក្នុង 10',
    sentNote: 'រាប់តែសំណើដែលអ្នកបានបើកមើលក្នុងកម្មវិធីរុករកនេះ។',
    sentSignIn: 'ចូលគណនី Waze ដើម្បីរាប់សំណើថ្ងៃនេះ។',
    reviewNone: 'គ្មានសំណើរង់ចាំនៅតំបន់នេះទេ។ រំកិល ឬបង្រួមផែនទី ដើម្បីរកមើលកន្លែងផ្សេង។',
    reviewCount: 'សំណើរង់ចាំ {n}',
    reviewAdd: 'ផ្លូវថ្មី {n}',
    reviewChange: 'ប្ដូរ {n}',
    reviewDelete: 'លុប {n}',
    mine: 'របស់ខ្ញុំ',
    seen: 'បានមើល',
    unseen: 'មិនទាន់មើល',
    goNext: 'បន្ទាប់',
    reviewHint: 'ការយល់ព្រម ឬបដិសេធ ត្រូវធ្វើក្នុង Waze ដោយអ្នកដែលមានសិទ្ធិ។',
    keyOpen: 'បើក ឬបិទ ពិនិត្យផ្លូវ',
    keyNone: 'ដាក់ Street ជា None លើផ្លូវដែលបានជ្រើសរើស',
    scopeMine: 'ផ្លូវដែលខ្ញុំកែ',
    scopeAll: 'ទាំងអស់លើអេក្រង់',
    recheck: 'ពិនិត្យម្ដងទៀត',
    close: 'បិទ',
    open: 'បើក',
    show: 'បង្ហាញលើផែនទី',
    right: 'ត្រឹមត្រូវហើយ',
    why: 'ហេតុអ្វី?',
    hideWhy: 'លាក់',
    copy: 'ចម្លងតំណ',
    copied: 'បានចម្លង',
    copyFailed: 'ចម្លងមិនបាន',
    none: 'រកមិនឃើញបញ្ហាទេ។ សូមមើលម្ដងទៀត មុនរក្សាទុក។',
    noEdits: 'អ្នកមិនទាន់បានកែផ្លូវណាទេ។ គូរ ឬកែផ្លូវមួយ ឬជ្រើសរើស «ទាំងអស់លើអេក្រង់»។',
    zoom: 'សូមពង្រីកផែនទីបន្តិច ដើម្បីឱ្យផ្លូវបង្ហាញ។',
    count: 'បញ្ហា {n}',
    more: 'បង្ហាញតែ {n} ដំបូង។ សូមពង្រីកផែនទី ដើម្បីមើលម្ដងមួយកន្លែង។',
    mph: 'កម្មវិធីកំពុងបង្ហាញល្បឿនជា mph។ កម្ពុជាប្រើ km/h។',
    toMetric: 'ប្ដូរទៅ km/h',
    waiting: 'មានសំណើកំពុងរង់ចាំការពិនិត្យនៅតំបន់នេះ។ ប្រហែលជាវាភ្ជាប់ផ្លូវនេះរួចហើយ សូមមើលវាសិន។',
    paused: 'ផ្អាកការពិនិត្យ។ Waze ប្រហែលជាបានផ្លាស់ប្ដូរកម្មវិធី។ សូមផ្ទុកទំព័រឡើងវិញ ឬរង់ចាំកំណែថ្មី។',
    footer: 'អ្នករក្សាទុក ឬផ្ញើដោយខ្លួនឯង។ Script មិនធ្វើជំនួសទេ។',
    setGap: 'ចម្ងាយដែលរាប់ថាមិនទាន់ភ្ជាប់',
    metres: '{n} ម៉ែត្រ',
    setChecks: 'អ្វីដែលត្រូវពិនិត្យ',
    setRings: 'បង្ហាញរង្វង់លើផែនទី',
    clearRight: 'បង្ហាញឡើងវិញនូវអ្វីដែលខ្ញុំបានចុច «ត្រឹមត្រូវហើយ» ({n})',
    scriptsTab: 'ប្រើប៊ូតុង «ពិនិត្យផ្លូវ» នៅខាងលើផែនទី។',
    openPanel: 'បើកផ្ទាំងពិនិត្យ',
    findings: {
      gap: {
        title: 'ផ្លូវមិនទាន់ភ្ជាប់',
        detail: 'ចុងផ្លូវនេះនៅចម្ងាយ {d} ម៉ែត្រ ពីផ្លូវមួយទៀត។',
        why: 'Waze មិនអាចនាំផ្លូវឆ្លងចន្លោះនេះបានទេ។ អូសចុងផ្លូវទៅលើផ្លូវនោះ រហូតឃើញចំណុចមូល។ បើមានជញ្ជាំង ឬប្រឡាយខណ្ឌ សូមចុច «ត្រឹមត្រូវហើយ»។',
      },
      isolated: {
        title: 'ផ្លូវនៅដាច់តែឯង',
        detail: 'ចុងទាំងពីរមិនភ្ជាប់នឹងផ្លូវណាទេ។',
        why: 'អ្នកបើកបរមិនអាចចូលផ្លូវនេះបានទេ។ ភ្ជាប់ចុងម្ខាង ឬទាំងពីរ ទៅផ្លូវដែលមានស្រាប់។',
      },
      turns: {
        title: 'ការបត់ត្រូវបានបិទទាំងអស់',
        detail: 'នៅចំណុចនេះ គេមិនអាចចូល ឬចេញពីផ្លូវនេះបានទេ។',
        why: 'ចុចលើចំណុចប្រសព្វ រួចចុចគ្រាប់ចុច W ដើម្បីបើកការបត់ទាំងអស់។ បន្ទាប់មក បិទតែការបត់ដែលហាមឃាត់។',
      },
      cross: {
        title: 'ផ្លូវខ្វែងគ្នា តែគ្មានចំណុចប្រសព្វ',
        detail: 'ផ្លូវពីរនេះខ្វែងគ្នានៅកម្ពស់ដូចគ្នា។',
        why: 'បើអាចបត់ពីផ្លូវមួយទៅផ្លូវមួយទៀត សូមជ្រើសរើសផ្លូវទាំងពីរ រួចភ្ជាប់វា។ បើជាស្ពាន សូមប្ដូរ Elevation ឱ្យខុសគ្នា។',
      },
      street: {
        title: 'មិនទាន់កំណត់ Street',
        detail: 'ផ្លូវនេះមិនទាន់មានឈ្មោះ ហើយក៏មិនទាន់ជ្រើសរើស None ដែរ។',
        why: 'ជ្រើសរើសផ្លូវ រួចចុច Address។ បើស្គាល់ឈ្មោះ សូមបញ្ចូល។ បើមិនស្គាល់ សូមជ្រើសរើស None ហើយកុំស្មាន។ បើ Country នៅទទេ សូមបំពេញវាមុន។',
      },
      loop: {
        title: 'ផ្លូវវិលជុំ មានកំណាត់តិចពេក',
        detail: 'ផ្លូវមួយវិលមកចំណុចដដែល ឬផ្លូវពីរភ្ជាប់ចំណុចពីរដូចគ្នា។',
        why: 'Wazeopedia ណែនាំឱ្យមានយ៉ាងតិច 3 កំណាត់ក្នុងផ្លូវវិលជុំមួយ ដើម្បីឱ្យ Waze ដឹងថាត្រូវទៅផ្លូវណា។ បន្ថែមចំណុចប្រសព្វមួយនៅលើផ្លូវនោះ។',
      },
      short: {
        title: 'ផ្លូវខ្លីពេក',
        detail: 'ផ្លូវនេះវែងតែ {d} ម៉ែត្រ។',
        why: 'Wazeopedia ណែនាំយ៉ាងតិច 5 ម៉ែត្រ ព្រោះ GPS អាចរំលងផ្លូវខ្លី។ បើចំណុចប្រសព្វពីរនៅជិតគ្នាពេក សូមបញ្ចូលវាជាចំណុចតែមួយ។',
      },
      speed: {
        title: 'ល្បឿនកំណត់មើលទៅមិនប្រក្រតី',
        detail: 'ល្បឿន {v} km/h មិនដូចលេខលើស្លាកសញ្ញាទេ។',
        why: 'ប្រហែលជាបានបញ្ចូលពេលកម្មវិធីបង្ហាញ mph។ សូមដាក់តែល្បឿនដែលឃើញលើស្លាកសញ្ញា។',
      },
    },
    guideIntro: 'សង្ខេបពី Wazeopedia។ ច្បាប់ក្នុងស្រុក សូមសួរអ្នកកែកម្រិតខ្ពស់។',
    guide: [
      ['ភ្ជាប់ផ្លូវ', 'ចុងផ្លូវត្រូវនៅលើផ្លូវមួយទៀត។ ចំណុចមូលមានន័យថាភ្ជាប់ហើយ។ ផ្លូវដែលប៉ះគ្នាតែមើលឃើញ មិនប្រាកដថាភ្ជាប់ទេ។'],
      ['ឈ្មោះផ្លូវ', 'ផ្លូវថ្មីនីមួយៗត្រូវកំណត់ Street។ បើមិនស្គាល់ឈ្មោះ សូមជ្រើសរើស None។ កុំស្មានឈ្មោះ។'],
      ['ការបត់', 'ក្រោយភ្ជាប់ផ្លូវ សូមពិនិត្យព្រួញនៅចំណុចប្រសព្វ។ ចុច W ដើម្បីបើកទាំងអស់ រួចបិទតែការបត់ដែលហាមឃាត់។'],
      ['គូរឱ្យសាមញ្ញ', 'មិនបាច់គូរតាមគ្រប់កោងតូចៗទេ។ កុំបំបែកផ្លូវជាពីរ បើចន្លោះកណ្ដាលតូចជាង 5 ម៉ែត្រ។'],
      ['ស្ពាន', 'ផ្លូវដែលឆ្លងពីលើគ្នា មិនត្រូវមានចំណុចប្រសព្វទេ។ សូមដាក់ Elevation ឱ្យខុសគ្នា។'],
      ['ផ្លូវវិលជុំ', 'ផ្លូវវិលជុំត្រូវមានយ៉ាងតិច 3 កំណាត់។ កំណាត់នីមួយៗយ៉ាងតិច 5 ម៉ែត្រ។'],
      ['កុំលុបផ្លូវចាស់', 'ការលុបផ្លូវធ្វើឱ្យបាត់ទិន្នន័យល្បឿនរបស់វា។ បើអាច សូមកែផ្លូវចាស់ ជំនួសការគូរថ្មី។'],
      ['ល្បឿនកំណត់', 'ប្ដូរទៅ km/h មុនសិន។ ដាក់ល្បឿនតាមស្លាកសញ្ញា ហើយពិនិត្យទិសទាំងពីរ។'],
      ['ច្រកតូច', 'ប្រភេទផ្លូវសម្រាប់ច្រកតូចៗ មិនទាន់មានច្បាប់ក្នុងស្រុកច្បាស់លាស់ទេ។ សូមសួរអ្នកកែកម្រិតខ្ពស់មុនប្ដូរ។'],
      ['មុនផ្ញើ', 'អ្នកកែកម្រិត 1 ផ្ញើសំណើបាន 10 ក្នុងមួយថ្ងៃ។ សូមពិនិត្យឱ្យហើយ មុនផ្ញើ។'],
    ],
    keysTitle: 'គ្រាប់ចុចងាយៗ',
    keys: [
      ['I', 'គូរផ្លូវថ្មី'],
      ['W', 'បើកការបត់ទាំងអស់ នៅចំណុចប្រសព្វ'],
      ['Q', 'បិទការបត់ទាំងអស់ នៅចំណុចប្រសព្វ'],
      ['Shift + Z', 'បង្ហាញការបត់ដែលបានបិទ'],
      ['R', 'ប្ដូរទិសដៅផ្លូវ'],
      ['Ctrl + Z', 'ត្រឡប់ក្រោយ'],
      ['Ctrl + S', 'រក្សាទុក'],
      ['Alt + K', 'បើក ឬបិទ ពិនិត្យផ្លូវ'],
      ['Alt + N', 'ដាក់ None លើផ្លូវដែលបានជ្រើសរើស'],
    ],
  },

  en: {
    name: 'Road Check',
    unofficial: 'Unofficial, not made by Waze',
    tabCheck: 'Problems',
    tabGuide: 'Guide',
    tabSettings: 'Settings',
    tabRoad: 'Edit',
    tabColors: 'Colors',
    tabReview: 'Review',
    fixStreet: 'Set None',
    fixTurns: 'Allow all turns',
    undo: 'Undo',
    done: 'Changed: {what}. It isn’t saved yet.',
    undone: 'Change undone.',
    undoOther: 'You have made another edit since. Use Ctrl + Z.',
    same: 'This road already has these values.',
    cannot: 'Couldn’t change it. This road may be locked or outside your area.',
    didNone: 'Street is None{city}',
    didTurns: 'all turns allowed at this junction',
    cannotNone: 'This road already has its Street set.',
    roadPick: 'Select one road on the map to edit it.',
    roadOne: 'Select only one road. This script edits one road at a time.',
    roadNow: 'Now',
    roadType: 'Road type',
    speed: 'Speed limit',
    surface: 'Surface',
    keep: 'Don’t change',
    unpaved: 'Unpaved',
    paved: 'Paved',
    noSpeed: 'No speed limit',
    speedHint: 'Enter only the speed you see on a sign.',
    apply: 'Apply to this road',
    chooseFirst: 'Choose something to change first.',
    savePreset: 'Save as a quick button',
    presets: 'My quick buttons',
    presetsHint: 'One press applies it to the selected road.',
    remove: 'Remove',
    typeHint: 'For a narrow alley or a main road, ask a senior editor first.',
    colorsIntro: 'Color the roads on screen to see what is missing.',
    colors: { off: 'Colors off', noName: 'No name', noSpeed: 'No speed limit', deadEnd: 'Dead end', unpaved: 'Unpaved' },
    colorsCount: 'Roads on screen: {n}',
    colorsMany: 'Too many roads. Zoom in.',
    colorsNote: 'None counts as no name too. A colored road isn’t always a mistake.',
    sentToday: 'Sent today',
    sentOf: '{n} of 10',
    sentNote: 'Counts only suggestions you have had open in this browser.',
    sentSignIn: 'Sign in to Waze to count today’s suggestions.',
    reviewNone: 'No suggestions are waiting in this area. Move or zoom out to look elsewhere.',
    reviewCount: '{n} waiting',
    reviewAdd: '{n} new',
    reviewChange: '{n} changed',
    reviewDelete: '{n} deleted',
    mine: 'Mine',
    seen: 'Looked at',
    unseen: 'Not looked at',
    goNext: 'Next',
    reviewHint: 'Approve or reject in Waze itself, if you have the rights.',
    keyOpen: 'Open or close Road Check',
    keyNone: 'Set Street to None on the selected road',
    scopeMine: 'Roads I edited',
    scopeAll: 'All on screen',
    recheck: 'Check again',
    close: 'Close',
    open: 'Open',
    show: 'Show on map',
    right: 'It’s right',
    why: 'Why?',
    hideWhy: 'Hide',
    copy: 'Copy link',
    copied: 'Copied',
    copyFailed: 'Couldn’t copy',
    none: 'No problems found. Take one more look before you save.',
    noEdits: 'You haven’t edited a road yet. Draw or change one, or choose “All on screen”.',
    zoom: 'Zoom in a little so the roads load.',
    count: '{n} to check',
    more: 'Showing the first {n}. Zoom in to go place by place.',
    mph: 'The editor is showing speeds in mph. Cambodia uses km/h.',
    toMetric: 'Switch to km/h',
    waiting: 'A suggestion is waiting for review in this area. It may already join this road, so look at it first.',
    paused: 'Checking is paused. Waze may have changed the editor. Reload the page or wait for an update.',
    footer: 'You save or send yourself. This script never does it for you.',
    setGap: 'Distance that counts as not joined',
    metres: '{n} m',
    setChecks: 'What to check',
    setRings: 'Show rings on the map',
    clearRight: 'Show again what I marked as right ({n})',
    scriptsTab: 'Use the “Road Check” button above the map.',
    openPanel: 'Open the panel',
    findings: {
      gap: {
        title: 'Road isn’t joined',
        detail: 'This road stops {d} m from another road.',
        why: 'Waze can’t route across the gap. Drag the end onto the other road until you see a round dot. If a wall or canal separates them, press “It’s right”.',
      },
      isolated: {
        title: 'Road stands alone',
        detail: 'Neither end is joined to another road.',
        why: 'Drivers can’t reach this road. Join one or both ends to a road that is already there.',
      },
      turns: {
        title: 'All turns are blocked',
        detail: 'Nobody can enter or leave this road at this junction.',
        why: 'Click the junction and press W to allow all turns. Then block only the turns that aren’t allowed.',
      },
      cross: {
        title: 'Roads cross without a junction',
        detail: 'These two roads cross at the same height.',
        why: 'If drivers can turn from one to the other, select both roads and join them. If it’s a bridge, give the roads different elevations.',
      },
      street: {
        title: 'Street isn’t set',
        detail: 'This road has no name, and None isn’t chosen either.',
        why: 'Select the road and click Address. Enter the name if you know it. If you don’t, choose None and never guess. If Country is empty, fill it in first.',
      },
      loop: {
        title: 'Loop has too few parts',
        detail: 'A road returns to its own start, or two roads link the same two junctions.',
        why: 'Wazeopedia asks for at least 3 parts in a loop, so Waze knows which way to go. Add a junction along the road.',
      },
      short: {
        title: 'Road is too short',
        detail: 'This road is only {d} m long.',
        why: 'Wazeopedia asks for at least 5 m, because GPS can skip a shorter road. If two junctions are that close, merge them into one.',
      },
      speed: {
        title: 'Speed limit looks odd',
        detail: '{v} km/h doesn’t look like a number from a sign.',
        why: 'It may have been typed while the editor showed mph. Enter only the speed you see on a sign.',
      },
    },
    guideIntro: 'A summary of Wazeopedia. For local rules, ask a senior editor.',
    guide: [
      ['Join roads', 'A road’s end has to sit on the other road. A round dot means they’re joined. Roads that only look like they touch may not be.'],
      ['Street names', 'Every new road needs its Street set. If you don’t know the name, choose None. Don’t guess.'],
      ['Turns', 'After joining roads, check the arrows at the junction. Press W to allow all, then block only the turns that aren’t allowed.'],
      ['Keep it simple', 'You don’t need to follow every small bend. Don’t split a road in two if the middle strip is under 5 m wide.'],
      ['Bridges', 'Roads that pass over each other need no junction. Give them different elevations.'],
      ['Loops', 'A loop needs at least 3 parts, each at least 5 m long.'],
      ['Keep old roads', 'Deleting a road loses its speed history. Where you can, fix the old road instead of drawing a new one.'],
      ['Speed limits', 'Switch to km/h first. Use the speed on the sign, and check both directions.'],
      ['Narrow alleys', 'I found no clear local rule on the road type for small alleys. Ask a senior editor before you change one.'],
      ['Before you send', 'Level 1 editors can send 10 suggestions a day. Check first, then send.'],
    ],
    keysTitle: 'Handy keys',
    keys: [
      ['I', 'Draw a new road'],
      ['W', 'Allow all turns at a junction'],
      ['Q', 'Block all turns at a junction'],
      ['Shift + Z', 'Show blocked turns'],
      ['R', 'Change the road’s direction'],
      ['Ctrl + Z', 'Undo'],
      ['Ctrl + S', 'Save'],
      ['Alt + K', 'Open or close Road Check'],
      ['Alt + N', 'Set None on the selected road'],
    ],
  },
};

/* ------------------------------------------------------------------ */
/* 3. The panel, and the link to the editor                            */
/* ------------------------------------------------------------------ */
function startRoadCheck() {
  'use strict';

  const SCRIPT_ID = 'road-check-km';
  const STORE = 'road-check-km:v1';
  const LAYER = 'Road Check';
  const MAX_SHOWN = 60;
  const COLOR_LAYER = 'Road Check colors';
  const MAX_COLORED = 1500;
  const COLORS = { noName: '#8e24aa', noSpeed: '#d81b60', deadEnd: '#00838f', unpaved: '#8d5524' };
  const ROAD_TYPES = [1, 2, 22, 17, 20, 8]; // streets only: bigger roads need a senior editor
  const SPEEDS = [20, 30, 40, 50, 60, 70, 80, 90, 100];
  const ALL_CHECKS = ['gap', 'isolated', 'turns', 'cross', 'street', 'loop', 'short', 'speed'];
  const log = (...args) => console.info('[Road Check]', ...args);

  const saved = (() => {
    try {
      return JSON.parse(localStorage.getItem(STORE)) || {};
    } catch {
      return {};
    }
  })();
  const settings = {
    lang: saved.lang === 'en' ? 'en' : 'km',
    scope: saved.scope === 'all' ? 'all' : 'mine',
    gap: [5, 10, 15, 20, 30].includes(saved.gap) ? saved.gap : 15,
    rings: saved.rings !== false,
    off: Array.isArray(saved.off) ? saved.off.filter((c) => ALL_CHECKS.includes(c)) : [],
    right: Array.isArray(saved.right) ? saved.right.slice(-500) : [],
    presets: Array.isArray(saved.presets) ? saved.presets.slice(0, 6) : [],
    seen: Array.isArray(saved.seen) ? saved.seen.slice(-300) : [],
    sent: saved.sent && typeof saved.sent === 'object' && Array.isArray(saved.sent.ids) ? saved.sent : { day: '', user: '', ids: [] },
    pos: saved.pos && Number.isFinite(saved.pos.x) && Number.isFinite(saved.pos.y) ? saved.pos : null,
  };
  const persist = () => {
    try {
      localStorage.setItem(STORE, JSON.stringify(settings));
    } catch {
      /* private window: settings last until the page closes */
    }
  };

  const state = { sdk: null, findings: [], open: false, tab: 'check', why: null, active: null, imperial: false, status: 'wait', layer: false, color: 'off', colorLayer: false, colorCount: 0, selected: [], road: null, draft: {}, types: [], reviews: [], user: null, toast: null };
  const edited = new Set();

  const t = (key, vars = {}) => {
    let text = ROAD_CHECK_TEXT[settings.lang][key];
    for (const [k, v] of Object.entries(vars)) text = text.replace(`{${k}}`, v);
    return text;
  };
  const fText = (f, part) => {
    const metres = f.metres == null ? '' : f.metres < 1 ? '1' : String(Math.round(f.metres));
    return ROAD_CHECK_TEXT[settings.lang].findings[f.type][part].replace('{d}', metres).replace('{v}', f.value ?? '');
  };

  let toastTimer = null;
  function toast(message, canUndo = false) {
    state.toast = { message, canUndo };
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { state.toast = null; render(); }, 9000);
    render();
  }

  /* ---- small DOM helper: text only, never HTML ---- */
  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (key === 'class') node.className = value;
      else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
      else if (key === 'value') node.value = value;
      else if (value === true) node.setAttribute(key, '');
      else if (value !== false && value != null) node.setAttribute(key, value);
    }
    for (const child of children.flat(Infinity)) if (child != null && child !== false) node.append(child);
    return node;
  }

  const CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; }
    .root { position: fixed; z-index: 9000; width: max-content; color: #1f2933; font: 14px/1.6 "Noto Sans Khmer", "Kantumruy Pro", "Khmer OS Siemreap", "Khmer OS", "Leelawadee UI", "Khmer UI", "Segoe UI", Roboto, sans-serif; }
    button { font: inherit; color: inherit; cursor: pointer; }
    button:focus-visible, input:focus-visible, select:focus-visible { outline: 2px solid #0a66c2; outline-offset: 2px; }
    .pill { display: flex; align-items: center; gap: 8px; height: 40px; padding: 0 14px; border: 1px solid #d5dbe1; border-radius: 20px; background: #fff; box-shadow: 0 2px 8px rgba(0,0,0,.18); font-weight: 600; }
    .dot { min-width: 24px; height: 24px; padding: 0 7px; border-radius: 12px; background: #e6f4ea; color: #1b6e35; font-size: 13px; line-height: 24px; text-align: center; }
    .dot.bad { background: #ffe3c2; color: #7a3d00; }
    .panel { width: 384px; max-width: calc(100vw - 24px); max-height: min(620px, calc(100vh - 150px)); display: flex; flex-direction: column; border: 1px solid #d5dbe1; border-radius: 12px; background: #fff; box-shadow: 0 6px 24px rgba(0,0,0,.22); overflow: hidden; }
    header { display: flex; align-items: center; gap: 8px; padding: 10px 10px 8px 14px; cursor: move; user-select: none; touch-action: none; }
    h1 { flex: 1; margin: 0; font-size: 17px; line-height: 1.5; font-weight: 700; }
    .lang { display: flex; border: 1px solid #c5ced6; border-radius: 16px; overflow: hidden; }
    .lang button { min-width: 44px; height: 30px; padding: 0 10px; border: 0; background: #fff; font-size: 13px; line-height: 1; }
    .lang button[aria-pressed="true"] { background: #0a66c2; color: #fff; font-weight: 600; }
    .x { width: 32px; height: 32px; border: 0; border-radius: 16px; background: transparent; font-size: 20px; line-height: 1; }
    .x:hover { background: #eef1f4; }
    nav { display: flex; padding: 0 6px; border-bottom: 1px solid #e3e8ec; }
    nav button { flex: 1 0 auto; height: 38px; padding: 0 6px; font-size: 13.5px; border: 0; border-bottom: 3px solid transparent; background: transparent; }
    nav button[aria-selected="true"] { border-color: #0a66c2; font-weight: 600; }
    main { flex: 1; min-height: 90px; overflow: auto; padding: 12px 14px; }
    footer { padding: 8px 14px; border-top: 1px solid #e3e8ec; color: #52606d; font-size: 12.5px; }
    .seg { display: flex; gap: 6px; margin-bottom: 10px; }
    .seg button { flex: 1; min-height: 34px; padding: 2px 8px; border: 1px solid #c5ced6; border-radius: 8px; background: #fff; font-size: 13px; }
    .seg button[aria-pressed="true"] { border-color: #0a66c2; background: #e8f1fb; font-weight: 600; }
    .bar { display: flex; align-items: center; justify-content: space-between; margin-bottom: 6px; }
    .bar strong { font-size: 14px; }
    .link { border: 0; background: transparent; color: #0a5aad; padding: 4px; font-size: 13px; }
    .note { margin: 6px 0 10px; padding: 10px 12px; border-radius: 8px; background: #f3f6f8; }
    .note.warn { background: #fff1de; }
    .note button { display: block; margin-top: 8px; }
    .card { margin-bottom: 8px; padding: 10px 12px; border: 1px solid #dde3e8; border-left: 4px solid #0a66c2; border-radius: 8px; }
    .card.high { border-left-color: #e8710a; }
    .card.active { background: #fff8ee; }
    .card h2 { margin: 0; font-size: 14.5px; line-height: 1.55; font-weight: 600; }
    .card p { margin: 0 0 8px; color: #45525e; }
    .card p.why { padding: 8px 10px; border-radius: 6px; background: #f3f6f8; color: #1f2933; }
    .btns { display: flex; flex-wrap: wrap; gap: 6px; }
    .btn { min-height: 32px; padding: 3px 10px; border: 1px solid #c5ced6; border-radius: 8px; background: #fff; font-size: 13px; }
    .btn:hover { background: #f3f6f8; }
    .btn:disabled { opacity: .5; cursor: default; }
    .btn.main { border-color: #0a66c2; background: #0a66c2; color: #fff; }
    .btn.main:hover { background: #08529c; }
    .guide h2 { margin: 0; font-size: 14.5px; line-height: 1.55; }
    .guide p { margin: 0 0 12px; }
    .guide .small, .small { color: #52606d; font-size: 12.5px; }
    dl { display: grid; grid-template-columns: max-content 1fr; gap: 6px 12px; margin: 6px 0 0; }
    dt kbd { display: inline-block; padding: 0 7px; border: 1px solid #c5ced6; border-bottom-width: 2px; border-radius: 5px; background: #f7f9fa; font: 12.5px/1.7 Consolas, monospace; }
    dd { margin: 0; }
    label { display: flex; align-items: flex-start; gap: 8px; padding: 5px 0; }
    label input { width: 17px; height: 17px; margin: 3px 0 0; accent-color: #0a66c2; }
    label.row { align-items: center; justify-content: space-between; }
    select { font: inherit; height: 34px; border: 1px solid #c5ced6; border-radius: 8px; background: #fff; padding: 0 6px; }
    h3 { margin: 10px 0 2px; font-size: 14px; }
    .x[aria-pressed="true"] { background: #e8f1fb; color: #0a66c2; }
    .toast { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin: 0; padding: 8px 14px; background: #1f2933; color: #fff; font-size: 13px; }
    .toast button { flex: none; border: 1px solid #fff; border-radius: 8px; background: transparent; color: #fff; padding: 3px 10px; }
    .btn.fix { border-color: #1b6e35; background: #1b6e35; color: #fff; }
    .btn.fix:hover { background: #14552a; }
    .field { margin: 0 0 12px; }
    .field > span { display: block; margin-bottom: 4px; font-weight: 600; font-size: 13.5px; }
    .chips { display: flex; flex-wrap: wrap; gap: 6px; }
    .chips button { min-height: 32px; min-width: 40px; padding: 2px 10px; border: 1px solid #c5ced6; border-radius: 16px; background: #fff; font-size: 13px; }
    .chips button[aria-pressed="true"] { border-color: #0a66c2; background: #e8f1fb; font-weight: 600; }
    .now { margin: 0 0 12px; padding: 8px 12px; border-radius: 8px; background: #f3f6f8; font-size: 13px; }
    .wide { width: 100%; min-height: 38px; margin-top: 2px; }
    .row2 { display: flex; gap: 6px; align-items: center; margin-top: 6px; }
    .row2 .btn:first-child { flex: 1; text-align: left; }
    .swatch { display: inline-block; width: 22px; height: 6px; margin-right: 8px; border-radius: 3px; vertical-align: middle; }
    .list { display: grid; gap: 6px; }
    .list button { min-height: 38px; padding: 4px 12px; border: 1px solid #c5ced6; border-radius: 8px; background: #fff; text-align: left; }
    .list button[aria-pressed="true"] { border-color: #0a66c2; background: #e8f1fb; font-weight: 600; }
    .meter { height: 8px; margin: 4px 0; border-radius: 4px; background: #e3e8ec; overflow: hidden; }
    .meter i { display: block; height: 100%; background: #0a66c2; }
    .meter i.full { background: #e8710a; }
    .tag { display: inline-block; margin-left: 6px; padding: 0 8px; border-radius: 10px; background: #e8f1fb; color: #0a4f96; font-size: 12px; font-weight: 400; }
  `;

  const host = el('div', { id: 'road-check-host' });
  const shadow = host.attachShadow({ mode: 'open' });
  const root = el('div', { class: 'root' });
  shadow.append(el('style', {}, CSS), root);

  function place() {
    const width = root.offsetWidth || 180;
    const pos = settings.pos || { x: window.innerWidth - width - 84, y: 108 };
    const x = Math.max(8, Math.min(pos.x, window.innerWidth - width - 8));
    const y = Math.max(8, Math.min(pos.y, window.innerHeight - 60));
    root.style.left = `${x}px`;
    root.style.top = `${y}px`;
  }

  function startDrag(event) {
    if (event.button !== 0 || event.target.closest('button')) return;
    const box = root.getBoundingClientRect();
    const dx = event.clientX - box.left;
    const dy = event.clientY - box.top;
    const move = (e) => {
      settings.pos = { x: e.clientX - dx, y: e.clientY - dy };
      place();
    };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      persist();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop, { once: true });
    event.preventDefault();
  }

  const setLang = (lang) => {
    settings.lang = lang;
    persist();
    render();
    renderScriptsTab();
  };

  function langSwitch() {
    const make = (lang, label, title) =>
      el('button', { type: 'button', lang, title, 'aria-label': title, 'aria-pressed': String(settings.lang === lang), onclick: () => setLang(lang) }, label);
    return el('div', { class: 'lang', role: 'group', 'aria-label': 'ភាសា / Language' }, make('km', 'ខ្មែរ', 'ភាសាខ្មែរ'), make('en', 'EN', 'English'));
  }

  let shownTab = null;
  function render() {
    const scroll = shownTab === state.tab ? root.querySelector('main')?.scrollTop || 0 : 0;
    shownTab = state.tab;
    root.replaceChildren();
    root.lang = settings.lang;
    const n = state.findings.length;
    if (!state.open) {
      root.append(
        el(
          'button',
          { class: 'pill', type: 'button', title: `${t('open')} ${t('name')}`, onclick: () => { state.open = true; render(); schedule(0); } },
          t('name'),
          el('span', { class: `dot ${n ? 'bad' : ''}` }, state.status === 'paused' ? '!' : state.status === 'ok' ? (n ? String(n) : '✓') : '…'),
        ),
      );
      place();
      return;
    }
    const tab = (id, label) =>
      el('button', { type: 'button', role: 'tab', 'aria-selected': String(state.tab === id), onclick: () => { state.tab = id; render(); } }, label);
    const body = el('main', { role: 'tabpanel' });
    if (state.tab === 'guide') renderGuide(body);
    else if (state.tab === 'road') renderRoad(body);
    else if (state.tab === 'colors') renderColors(body);
    else if (state.tab === 'review') renderReview(body);
    else if (state.tab === 'settings') renderSettings(body);
    else renderCheck(body);
    root.append(
      el(
        'section',
        { class: 'panel', role: 'dialog', 'aria-label': t('name') },
        el('header', { onpointerdown: startDrag }, el('h1', {}, t('name')), langSwitch(), el('button', { class: 'x', type: 'button', title: t('tabSettings'), 'aria-label': t('tabSettings'), 'aria-pressed': String(state.tab === 'settings'), onclick: () => { state.tab = state.tab === 'settings' ? 'check' : 'settings'; render(); } }, '⚙'), el('button', { class: 'x', type: 'button', title: t('close'), 'aria-label': t('close'), onclick: () => { state.open = false; render(); } }, '×')),
        el('nav', { role: 'tablist' }, tab('check', t('tabCheck')), tab('road', t('tabRoad')), tab('colors', t('tabColors')), tab('review', t('tabReview')), tab('guide', t('tabGuide'))),
        body,
        state.toast && el('div', { class: 'toast', role: 'status' }, el('span', {}, state.toast.message), state.toast.canUndo && el('button', { type: 'button', onclick: undoLast }, t('undo'))),
        el('footer', {}, t('footer')),
      ),
    );
    body.scrollTop = scroll;
    place();
  }

  function renderCheck(body) {
    const scope = (id, label) =>
      el('button', { type: 'button', 'aria-pressed': String(settings.scope === id), onclick: () => { settings.scope = id; persist(); render(); schedule(0); } }, label);
    body.append(el('div', { class: 'seg' }, scope('mine', t('scopeMine')), scope('all', t('scopeAll'))));

    if (state.imperial) {
      body.append(el('div', { class: 'note warn' }, t('mph'), el('button', { class: 'btn main', type: 'button', onclick: toMetric }, t('toMetric'))));
    }
    if (state.status === 'paused') {
      body.append(el('div', { class: 'note warn', role: 'status' }, t('paused')));
      return;
    }
    const n = state.findings.length;
    body.append(
      el('div', { class: 'bar' }, el('strong', { role: 'status' }, n ? t('count', { n }) : ''), el('button', { class: 'link', type: 'button', onclick: () => schedule(0) }, t('recheck'))),
    );
    if (!n) {
      const text = state.status === 'zoom' ? t('zoom') : settings.scope === 'mine' && !edited.size ? t('noEdits') : t('none');
      body.append(el('div', { class: 'note' }, text));
      return;
    }
    for (const f of state.findings.slice(0, MAX_SHOWN)) body.append(card(f));
    if (n > MAX_SHOWN) body.append(el('p', { class: 'small' }, t('more', { n: MAX_SHOWN })));
  }

  function card(f) {
    const openWhy = state.why === f.key;
    const copyButton = el('button', { class: 'btn', type: 'button', onclick: () => copyLink(f, copyButton) }, t('copy'));
    return el(
      'article',
      { class: `card ${f.high ? 'high' : ''} ${state.active === f.key ? 'active' : ''}` },
      el('h2', {}, fText(f, 'title')),
      el('p', {}, fText(f, 'detail')),
      f.waiting && el('p', { class: 'small' }, t('waiting')),
      openWhy && el('p', { class: 'why' }, fText(f, 'why')),
      el(
        'div',
        { class: 'btns' },
        el('button', { class: 'btn main', type: 'button', onclick: () => showOnMap(f) }, t('show')),
        f.type === 'street' && el('button', { class: 'btn fix', type: 'button', onclick: () => fixStreet(f.ids[0]) }, t('fixStreet')),
        f.type === 'turns' && el('button', { class: 'btn fix', type: 'button', onclick: () => fixTurns(f.nodeId) }, t('fixTurns')),
        el('button', { class: 'btn', type: 'button', 'aria-expanded': String(openWhy), onclick: () => { state.why = openWhy ? null : f.key; render(); } }, openWhy ? t('hideWhy') : t('why')),
        el('button', { class: 'btn', type: 'button', onclick: () => markRight(f) }, t('right')),
        copyButton,
      ),
    );
  }

  function renderGuide(body) {
    const text = ROAD_CHECK_TEXT[settings.lang];
    const box = el('div', { class: 'guide' }, el('p', { class: 'small' }, text.guideIntro));
    for (const [title, words] of text.guide) box.append(el('h2', {}, title), el('p', {}, words));
    box.append(el('h2', {}, text.keysTitle));
    box.append(el('dl', {}, text.keys.map(([key, words]) => [el('dt', {}, el('kbd', {}, key)), el('dd', {}, words)])));
    body.append(box);
  }

  function renderSettings(body) {
    const toggle = (checked, label, onchange) => el('label', {}, el('input', { type: 'checkbox', checked, onchange }), el('span', {}, label));
    const select = el(
      'select',
      { onchange: (e) => { settings.gap = Number(e.target.value); persist(); schedule(0); } },
      [5, 10, 15, 20, 30].map((m) => el('option', { value: m, selected: settings.gap === m }, t('metres', { n: m }))),
    );
    body.append(
      el('label', { class: 'row' }, el('span', {}, t('setGap')), select),
      toggle(settings.rings, t('setRings'), (e) => { settings.rings = e.target.checked; persist(); draw(); }),
      el('h3', {}, t('setChecks')),
      ...ALL_CHECKS.map((c) =>
        toggle(!settings.off.includes(c), ROAD_CHECK_TEXT[settings.lang].findings[c].title, (e) => {
          settings.off = e.target.checked ? settings.off.filter((x) => x !== c) : [...settings.off, c];
          persist();
          schedule(0);
        }),
      ),
    );
    if (settings.right.length) {
      body.append(el('button', { class: 'btn', type: 'button', onclick: () => { settings.right = []; persist(); schedule(0); render(); } }, t('clearRight', { n: settings.right.length })));
    }
    body.append(el('p', { class: 'small' }, t('unofficial')));
  }

  /* ---- Edit tab: one selected road ---- */
  const typeName = (id) => state.types.find((x) => x.id === id)?.localizedName || `#${id}`;
  const speedText = (v) => (v == null ? t('noSpeed') : `${v} km/h`);
  function draftLabel(d) {
    const parts = [];
    if (d.type) parts.push(typeName(d.type));
    if (d.speed) parts.push(d.speed === 'none' ? t('noSpeed') : `${d.speed} km/h`);
    if (d.unpaved != null) parts.push(d.unpaved ? t('unpaved') : t('paved'));
    return parts.join(' · ');
  }

  function renderRoad(body) {
    const road = state.selected.length === 1 ? state.road : null;
    if (!road) {
      body.append(el('div', { class: 'note' }, state.selected.length > 1 ? t('roadOne') : t('roadPick')));
    } else {
      const speeds = road.fwdSpeedLimit === road.revSpeedLimit || road.isAtoB ? speedText(road.fwdSpeedLimit) : road.isBtoA ? speedText(road.revSpeedLimit) : `${speedText(road.fwdSpeedLimit)} / ${speedText(road.revSpeedLimit)}`;
      body.append(el('p', { class: 'now' }, `${t('roadNow')}: ${typeName(road.roadType)} · ${speeds} · ${road.flagAttributes?.unpaved ? t('unpaved') : t('paved')}`));
      if (road.primaryStreetId == null) {
        body.append(el('div', { class: 'note warn' }, ROAD_CHECK_TEXT[settings.lang].findings.street.detail, el('button', { class: 'btn fix', type: 'button', onclick: () => fixStreet(road.id) }, t('fixStreet'))));
      }
    }
    if (settings.presets.length) {
      body.append(el('h3', {}, t('presets')), el('p', { class: 'small', style: 'margin:0' }, t('presetsHint')));
      settings.presets.forEach((d, i) =>
        body.append(
          el(
            'div',
            { class: 'row2' },
            el('button', { class: 'btn', type: 'button', disabled: !road, onclick: () => applyDraft(d) }, draftLabel(d)),
            el('button', { class: 'btn', type: 'button', 'aria-label': `${t('remove')}: ${draftLabel(d)}`, onclick: () => { settings.presets.splice(i, 1); persist(); render(); } }, t('remove')),
          ),
        ),
      );
      body.append(el('div', { style: 'height:12px' }));
    }
    const d = state.draft;
    const chip = (key, value, label) =>
      el('button', { type: 'button', 'aria-pressed': String((d[key] ?? null) === value), onclick: () => { d[key] = value; render(); } }, label);
    const field = (label, hint, ...chips) => el('div', { class: 'field', role: 'group', 'aria-label': label }, el('span', {}, label), el('div', { class: 'chips' }, ...chips), hint && el('p', { class: 'small', style: 'margin:4px 0 0' }, hint));
    body.append(
      field(t('roadType'), t('typeHint'), chip('type', null, t('keep')), ...ROAD_TYPES.filter((id) => state.types.some((x) => x.id === id)).map((id) => chip('type', id, typeName(id)))),
      field(`${t('speed')} (km/h)`, t('speedHint'), chip('speed', null, t('keep')), ...SPEEDS.map((v) => chip('speed', v, String(v))), chip('speed', 'none', t('noSpeed'))),
      field(t('surface'), null, chip('unpaved', null, t('keep')), chip('unpaved', true, t('unpaved')), chip('unpaved', false, t('paved'))),
      el('button', { class: 'btn main wide', type: 'button', disabled: !road, onclick: () => applyDraft(d) }, t('apply')),
      el('button', { class: 'btn wide', type: 'button', style: 'margin-top:6px', onclick: savePreset }, t('savePreset')),
    );
  }

  function savePreset() {
    const d = { type: state.draft.type ?? null, speed: state.draft.speed ?? null, unpaved: state.draft.unpaved ?? null };
    if (!draftLabel(d)) {
      toast(t('chooseFirst'));
      return;
    }
    if (!settings.presets.some((x) => draftLabel(x) === draftLabel(d))) settings.presets = [...settings.presets, d].slice(-6);
    persist();
    render();
  }

  /* ---- Colors tab ---- */
  function renderColors(body) {
    const names = ROAD_CHECK_TEXT[settings.lang].colors;
    const option = (mode) =>
      el('button', { type: 'button', 'aria-pressed': String(state.color === mode), onclick: () => { state.color = mode; render(); schedule(0); } }, mode !== 'off' && el('span', { class: 'swatch', style: `background:${COLORS[mode]}` }), names[mode]);
    body.append(el('p', { class: 'small', style: 'margin:0 0 10px' }, t('colorsIntro')), el('div', { class: 'list' }, ['off', 'noName', 'noSpeed', 'deadEnd', 'unpaved'].map(option)));
    if (state.color !== 'off') {
      body.append(el('div', { class: 'note', role: 'status' }, state.colorCount > MAX_COLORED ? t('colorsMany') : t('colorsCount', { n: state.colorCount })), state.color === 'noName' && el('p', { class: 'small' }, t('colorsNote')) || '');
    }
  }

  async function drawColors(data, extent) {
    const { sdk } = state;
    if (state.color === 'off' && !state.colorLayer) return;
    try {
      if (!state.colorLayer) {
        await sdk.Map.addLayer({
          layerName: COLOR_LAYER,
          styleRules: [
            { style: { strokeWidth: 9, strokeOpacity: 0.6, strokeColor: COLORS.noName, fillOpacity: 0 } },
            ...Object.entries(COLORS).map(([mode, color]) => ({ predicate: (p) => p.mode === mode, style: { strokeColor: color } })),
          ],
        });
        state.colorLayer = true;
      }
      await sdk.Map.removeAllFeaturesFromLayer({ layerName: COLOR_LAYER });
      if (state.color === 'off') return;
      const inView = (s) => s.geometry.coordinates.some(([x, y]) => x >= extent[0] && x <= extent[2] && y >= extent[1] && y <= extent[3]);
      const roads = RoadCheckCore.pick(state.color, data).filter(inView);
      state.colorCount = roads.length;
      if (roads.length && roads.length <= MAX_COLORED) {
        await sdk.Map.addFeaturesToLayer({ layerName: COLOR_LAYER, features: roads.map((s) => ({ type: 'Feature', id: `c-${s.id}`, geometry: s.geometry, properties: { mode: state.color } })) });
      }
    } catch (error) {
      log('could not color the roads', error);
    }
  }

  /* ---- Review tab ---- */
  const today = () => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d;
  };

  function countSent(suggestions) {
    const name = state.user?.userName;
    if (!name) return;
    const day = today().toDateString();
    if (settings.sent.day !== day || settings.sent.user !== name) settings.sent = { day, user: name, ids: [] };
    const ids = new Set([...settings.sent.ids, ...RoadCheckCore.sentToday(suggestions, name, today().getTime())]);
    if (ids.size !== settings.sent.ids.length) {
      settings.sent.ids = [...ids];
      persist();
    }
  }

  function renderReview(body) {
    if (state.user) {
      const n = settings.sent.user === state.user.userName && settings.sent.day === today().toDateString() ? settings.sent.ids.length : 0;
      const limited = state.user.rank === 0; // the editor counts Level 1 as 0
      body.append(
        el('div', { class: 'bar', style: 'margin:0' }, el('strong', {}, t('sentToday')), el('strong', {}, limited ? t('sentOf', { n }) : String(n))),
        limited && el('div', { class: 'meter' }, el('i', { class: n >= 10 ? 'full' : '', style: `width:${Math.min(100, n * 10)}%` })) || '',
        el('p', { class: 'small', style: 'margin:0 0 12px' }, t('sentNote')),
      );
    } else {
      body.append(el('p', { class: 'small', style: 'margin:0 0 12px' }, t('sentSignIn')));
    }
    const list = state.reviews;
    if (!list.length) {
      body.append(el('div', { class: 'note' }, t('reviewNone')));
      return;
    }
    const next = list.find((r) => !settings.seen.includes(r.id));
    body.append(el('div', { class: 'bar' }, el('strong', { role: 'status' }, t('reviewCount', { n: list.length })), el('button', { class: 'btn main', type: 'button', disabled: !next, onclick: () => next && showReview(next) }, t('goNext'))));
    for (const r of list.slice(0, MAX_SHOWN)) {
      const seen = settings.seen.includes(r.id);
      const counts = [r.added && t('reviewAdd', { n: r.added }), r.changed && t('reviewChange', { n: r.changed }), r.deleted && t('reviewDelete', { n: r.deleted })].filter(Boolean).join(' · ');
      const date = r.on ? new Date(r.on).toLocaleDateString(settings.lang === 'km' ? 'km-KH-u-nu-latn' : 'en-GB', { day: 'numeric', month: 'short' }) : '';
      const copyButton = el('button', { class: 'btn', type: 'button', onclick: () => copyText(reviewLink(r), copyButton) }, t('copy'));
      body.append(
        el(
          'article',
          { class: `card ${seen ? '' : 'high'} ${state.active === r.id ? 'active' : ''}` },
          el('h2', {}, counts || '…', r.mine && el('span', { class: 'tag' }, t('mine'))),
          el('p', {}, [date, seen ? t('seen') : t('unseen')].filter(Boolean).join(' · ')),
          el('div', { class: 'btns' }, el('button', { class: 'btn main', type: 'button', onclick: () => showReview(r) }, t('show')), copyButton),
        ),
      );
    }
    body.append(el('p', { class: 'small' }, t('reviewHint')));
  }

  function toReview(e) {
    const edits = (e.suggestions || []).flatMap((x) => x.edits || []).filter((x) => x.objectType === 'segment');
    // One road can appear in several edits, so count each road once, by its most telling action
    const byRoad = new Map();
    for (const x of edits) {
      const old = byRoad.get(x.objectId);
      if (!old || x.actionType === 'DELETE' || (x.actionType === 'ADD' && old !== 'DELETE')) byRoad.set(x.objectId, x.actionType);
    }
    const count = (...types) => [...byRoad.values()].filter((a) => types.includes(a)).length;
    return { id: e.id, bbox: e.bbox, on: e.modificationData?.createdOn, mine: !!state.user && e.modificationData?.createdBy === state.user.userName, added: count('ADD'), changed: count('UPDATE', 'SPLIT'), deleted: count('DELETE') };
  }

  async function showReview(r) {
    state.active = r.id;
    settings.seen = [...settings.seen.filter((x) => x !== r.id), r.id].slice(-300);
    persist();
    render();
    try {
      await state.sdk.Map.zoomToExtent({ bbox: r.bbox });
    } catch (error) {
      log('could not move the map', error);
    }
  }

  function reviewLink(r) {
    const url = new URL('/editor', location.origin);
    url.searchParams.set('env', state.region);
    url.searchParams.set('lat', ((r.bbox[1] + r.bbox[3]) / 2).toFixed(5));
    url.searchParams.set('lon', ((r.bbox[0] + r.bbox[2]) / 2).toFixed(5));
    url.searchParams.set('zoomLevel', '17');
    url.searchParams.set('editSuggestions', r.id);
    return `${url}`;
  }

  /* ---- changes: each one needs a press, and touches one road or one junction ---- */
  let changing = false;
  async function change(what, action) {
    if (changing) return;
    changing = true;
    try {
      const label = await action();
      state.unsaved = await quietly(() => state.sdk.Editing.getUnsavedChangesCount(), null);
      toast(t('done', { what: label || what }), true);
    } catch (error) {
      log('could not change the road', error);
      toast(t(error?.message === 'same' ? 'same' : 'cannot'));
    } finally {
      changing = false;
    }
    schedule(200);
  }

  async function mayEdit(segmentId) {
    const { sdk } = state;
    if (!(await sdk.Editing.isEditingAllowed()) || !(await sdk.DataModel.Segments.hasPermissions({ segmentId }))) throw new Error('not allowed');
  }

  /** The city for a road with no address yet: its own, then a joined road's, then the area's. */
  async function cityFor(segmentId) {
    const { DataModel: dm } = state.sdk;
    const own = await quietly(() => dm.Segments.getAddress({ segmentId }), null);
    if (own?.city) return own.city;
    const road = await dm.Segments.getById({ segmentId });
    for (const nodeId of [road.fromNodeId, road.toNodeId]) {
      const node = nodeId == null ? null : await quietly(() => dm.Nodes.getById({ nodeId }), null);
      for (const id of node?.connectedSegmentIds || []) {
        if (id === segmentId) continue;
        const near = await quietly(() => dm.Segments.getAddress({ segmentId: id }), null);
        if (near?.city) return near.city;
      }
    }
    return quietly(() => dm.Cities.getTopCity(), null);
  }

  function fixStreet(segmentId) {
    return change('', async () => {
      await mayEdit(segmentId);
      const { DataModel: dm } = state.sdk;
      const road = await dm.Segments.getById({ segmentId });
      if (road.primaryStreetId != null) throw new Error('this road already has a street');
      const city = await cityFor(segmentId);
      if (!city) throw new Error('no city found');
      const street = (await dm.Streets.getStreet({ cityId: city.id, streetName: '' })) || (await dm.Streets.addStreet({ cityId: city.id, streetName: '' }));
      await dm.Segments.updateAddress({ segmentId, addressData: { primaryStreetId: street.id } });
      return t('didNone', { city: city.name ? `, ${city.name}` : '' });
    });
  }

  function fixTurns(nodeId) {
    return change('', async () => {
      const { sdk } = state;
      if (!(await sdk.Editing.isEditingAllowed()) || !(await sdk.DataModel.Nodes.canEditTurns({ nodeId }))) throw new Error('not allowed');
      if (!(await sdk.DataModel.Nodes.allowNodeTurns({ nodeId, allow: true }))) throw new Error('nothing changed');
      return t('didTurns');
    });
  }

  function applyDraft(d) {
    const label = draftLabel(d);
    if (!label) {
      toast(t('chooseFirst'));
      return null;
    }
    return change(label, async () => {
      const segmentId = state.selected.length === 1 ? state.selected[0] : null;
      if (segmentId == null) throw new Error('select one road');
      await mayEdit(segmentId);
      const road = await state.sdk.DataModel.Segments.getById({ segmentId });
      // The editor refuses an update that changes nothing, so send only what differs
      const update = {};
      if (d.type && d.type !== road.roadType) update.roadType = d.type;
      if (d.unpaved != null && d.unpaved !== (road.flagAttributes?.unpaved === true)) update.flagAttributes = { unpaved: d.unpaved };
      if (d.speed) {
        const value = d.speed === 'none' ? null : d.speed;
        if (!road.isBtoA && (road.fwdSpeedLimit ?? null) !== value) update.fwdSpeedLimit = value;
        if (!road.isAtoB && (road.revSpeedLimit ?? null) !== value) update.revSpeedLimit = value;
      }
      if (!Object.keys(update).length) throw new Error('same');
      await state.sdk.DataModel.Segments.updateSegment({ segmentId, ...update });
    });
  }

  async function undoLast() {
    try {
      // Undo only this script's own change: if you edited something since, use Ctrl+Z instead
      if ((await state.sdk.Editing.getUnsavedChangesCount()) !== state.unsaved) {
        toast(t('undoOther'));
        return;
      }
      await state.sdk.Editing.undo();
      toast(t('undone'));
    } catch (error) {
      log('could not undo', error);
    }
    schedule(200);
  }

  async function readSelection() {
    const { sdk } = state;
    const selection = await quietly(() => sdk.Editing.getSelection(), null);
    state.selected = selection?.objectType === 'segment' ? selection.ids : [];
    state.road = state.selected.length === 1 ? await quietly(() => sdk.DataModel.Segments.getById({ segmentId: state.selected[0] }), null) : null;
    if (state.open && state.tab === 'road') render();
  }

  /* ---- actions ---- */
  function markRight(f) {
    settings.right = [...settings.right.filter((k) => k !== f.key), f.key].slice(-500);
    persist();
    state.findings = state.findings.filter((x) => x.key !== f.key);
    render();
    draw();
  }

  async function showOnMap(f) {
    state.active = f.key;
    render();
    draw();
    try {
      const zoom = await state.sdk.Map.getZoomLevel();
      await state.sdk.Map.setMapCenter({ lonLat: { lon: f.lon, lat: f.lat }, zoomLevel: Math.max(zoom, 19) });
    } catch (error) {
      log('could not move the map', error);
    }
  }

  function linkFor(f) {
    const ids = f.ids.filter((id) => id > 0);
    const url = new URL('/editor', location.origin);
    url.searchParams.set('env', state.region);
    url.searchParams.set('lat', f.lat.toFixed(5));
    url.searchParams.set('lon', f.lon.toFixed(5));
    url.searchParams.set('zoomLevel', '19');
    if (ids.length) url.searchParams.set('segments', ids.join(','));
    return url.toString();
  }

  const copyLink = (f, button) => copyText(`${linkFor(f)}\n${fText(f, 'title')}: ${fText(f, 'detail')}`, button);

  async function copyText(text, button) {
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch (error) {
      log('could not copy', error);
    }
    button.textContent = t(ok ? 'copied' : 'copyFailed');
    setTimeout(() => { button.textContent = t('copy'); }, 1800);
  }

  async function toMetric() {
    try {
      await state.sdk.Settings.setUserSettings({ isImperial: false });
      state.imperial = false;
    } catch (error) {
      log('could not change the units', error);
    }
    render();
    schedule(300);
  }

  /* ---- rings on the map ---- */
  async function draw() {
    const { sdk } = state;
    if (!sdk) return;
    try {
      if (!state.layer) {
        await sdk.Map.addLayer({
          layerName: LAYER,
          styleRules: [
            { style: { strokeColor: '#e8710a', strokeWidth: 3, strokeOpacity: 1, fillColor: '#e8710a', fillOpacity: 0.12, pointRadius: 16 } },
            { predicate: (p) => p.kind === 'gap', style: { strokeDashstyle: 'dash', strokeWidth: 4 } },
            { predicate: (p) => p.kind === 'low', style: { strokeColor: '#0a66c2', fillColor: '#0a66c2' } },
            { predicate: (p) => p.active === true, style: { strokeWidth: 6, pointRadius: 24, fillOpacity: 0.22 } },
          ],
        });
        state.layer = true;
      }
      await sdk.Map.removeAllFeaturesFromLayer({ layerName: LAYER });
      if (!settings.rings) return;
      const features = [];
      state.findings.slice(0, MAX_SHOWN).forEach((f, i) => {
        const active = f.key === state.active;
        features.push({ type: 'Feature', id: `ring-${i}`, geometry: { type: 'Point', coordinates: [f.lon, f.lat] }, properties: { kind: f.high ? 'high' : 'low', active } });
        if (f.to) features.push({ type: 'Feature', id: `gap-${i}`, geometry: { type: 'LineString', coordinates: [[f.lon, f.lat], f.to] }, properties: { kind: 'gap', active: false } });
      });
      if (features.length) await sdk.Map.addFeaturesToLayer({ layerName: LAYER, features });
    } catch (error) {
      log('could not draw the rings', error);
    }
  }

  /* ---- reading the editor ---- */
  const quietly = async (fn, fallback) => {
    try {
      return (await fn()) ?? fallback;
    } catch {
      return fallback;
    }
  };

  let timer = null;
  let running = false;
  let again = false;
  function schedule(delay = 500) {
    clearTimeout(timer);
    timer = setTimeout(run, delay);
  }

  async function run() {
    const { sdk } = state;
    if (!sdk) return;
    if (running) {
      again = true;
      return;
    }
    running = true;
    try {
      const dm = sdk.DataModel;
      state.user = await quietly(() => sdk.State.getUserInfo(), null);
      const [segments, nodes, turns, extent, user] = await Promise.all([dm.Segments.getAll(), dm.Nodes.getAll(), dm.Turns.getAll(), sdk.Map.getMapExtent(), sdk.Settings.getUserSettings()]);
      const [a, b] = await Promise.all([quietly(() => dm.SegmentSuggestions.getAll(), []), quietly(() => dm.EditSuggestions.getAll(), [])]);
      const pending = [...a, ...b].map((s) => s && s.geometry).filter((g) => g && g.type === 'LineString').map((g) => g.coordinates);
      const waitingBoxes = b.filter((s) => s && s.status === 'OPEN' && s.bbox && (s.suggestions || []).some((x) => (x.edits || []).some((e) => e.actionType === 'ADD' && e.objectType === 'segment'))).map((s) => s.bbox);
      state.imperial = user.isImperial === true;

      const targetIds = settings.scope === 'mine' ? segments.filter((s) => s.id < 0 || edited.has(s.id)).map((s) => s.id) : null;
      const found = targetIds && !targetIds.length ? [] : RoadCheckCore.check({ segments, nodes, turns, pending, waitingBoxes, targetIds, viewBox: targetIds ? null : extent }, { gapMetres: settings.gap });
      const hidden = new Set(settings.right);
      state.findings = found.filter((f) => !settings.off.includes(f.type) && !hidden.has(f.key));
      state.status = !segments.length ? 'zoom' : 'ok';
      state.reviews = b.filter((e) => e && e.status === 'OPEN' && e.bbox).map(toReview).sort((x, y) => (x.on || 0) - (y.on || 0));
      countSent(b);
      await readSelection();
      const streets = state.color === 'noName' ? await dm.Streets.getAll() : [];
      await drawColors({ segments, nodes, streets }, extent);
    } catch (error) {
      log('check failed', error);
      state.findings = [];
      state.status = 'paused';
    } finally {
      running = false;
    }
    render();
    await draw();
    if (again) {
      again = false;
      schedule(100);
    }
  }

  function listen() {
    const { sdk } = state;
    const on = (eventName, eventHandler) => {
      try {
        sdk.Events.on({ eventName, eventHandler });
      } catch (error) {
        log(`no event ${eventName}`, error);
      }
    };
    on('wme-after-edit', async (payload) => {
      for (const item of payload?.affectedObjects || []) {
        if (item.objectType === 'segment') edited.add(item.objectId);
        if (item.objectType === 'node') {
          const node = await quietly(() => sdk.DataModel.Nodes.getById({ nodeId: item.objectId }), null);
          (node?.connectedSegmentIds || []).forEach((id) => edited.add(id));
        }
      }
      schedule();
    });
    on('wme-after-undo', () => schedule());
    on('wme-no-edits', () => { edited.clear(); schedule(); });
    on('wme-save-finished', (payload) => {
      if (payload?.success) edited.clear();
      schedule(800);
    });
    on('wme-map-data-loaded', () => schedule());
    on('wme-map-move-end', () => { if (settings.scope === 'all' || state.color !== 'off') schedule(); });
    on('wme-selection-changed', () => readSelection());
  }

  /* ---- keyboard: Alt+K and Alt+N, listed in the editor's own shortcut window ---- */
  async function addKeys() {
    const { Shortcuts } = state.sdk;
    const add = async (shortcutId, keys, description, callback) => {
      try {
        const taken = await Shortcuts.areShortcutKeysInUse({ shortcutKeys: keys });
        await Shortcuts.createShortcut({ shortcutId, shortcutKeys: taken ? null : keys, description, callback });
      } catch (error) {
        log(`no shortcut ${keys}`, error);
      }
    };
    await add('road-check-open', 'A+k', `Road Check: ${t('keyOpen')}`, () => { state.open = !state.open; render(); });
    await add('road-check-none', 'A+n', `Road Check: ${t('keyNone')}`, async () => {
      await readSelection();
      state.open = true;
      if (state.road && state.road.primaryStreetId == null) fixStreet(state.road.id);
      else toast(state.road ? t('cannotNone') : t('roadPick'));
    });
  }

  /* ---- the editor's own Scripts tab: a short pointer to the panel ---- */
  let scriptsPane = null;
  let scriptsLabel = null;
  function renderScriptsTab() {
    if (!scriptsPane) return;
    scriptsLabel.textContent = t('name');
    scriptsPane.replaceChildren(
      el('div', { lang: settings.lang, style: 'padding:12px;font-size:14px;line-height:1.7' }, el('p', { style: 'margin:0 0 10px' }, t('scriptsTab')), el('button', { type: 'button', style: 'font:inherit;padding:6px 12px;border:1px solid #0a66c2;border-radius:8px;background:#0a66c2;color:#fff;cursor:pointer', onclick: () => { state.open = true; render(); schedule(0); } }, t('openPanel'))),
    );
  }

  async function boot() {
    document.body.append(host);
    render();
    window.addEventListener('resize', place);
    const started = Date.now();
    while (!window.SDK_INITIALIZED) {
      if (Date.now() - started > 90000) {
        state.status = 'paused';
        render();
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    await window.SDK_INITIALIZED;
    state.sdk = window.getWmeSdk({ scriptId: SCRIPT_ID, scriptName: 'Road Check', mode: 'async' });
    state.region = (await quietly(() => state.sdk.Settings.getRegionCode(), 'row')) || 'row';
    state.types = await quietly(() => state.sdk.DataModel.Segments.getRoadTypes(), []);
    listen();
    addKeys();
    schedule(0);
    // Resolves only when the editor shows its Scripts tab, so nothing waits for it
    state.sdk.Sidebar.registerScriptTab()
      .then(({ tabLabel, tabPane }) => {
        scriptsLabel = tabLabel;
        scriptsPane = tabPane;
        renderScriptsTab();
      })
      .catch((error) => log('no Scripts tab', error));
    log('ready');
  }

  boot().catch((error) => {
    log('could not start', error);
    state.status = 'paused';
    render();
  });
}

if (typeof module !== 'undefined' && module.exports) module.exports = { RoadCheckCore, ROAD_CHECK_TEXT };
else if (!document.getElementById('road-check-host')) startRoadCheck();
