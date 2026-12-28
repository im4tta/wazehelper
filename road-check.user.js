// ==UserScript==
// @name         Road Check for Waze Map Editor (ពិនិត្យផ្លូវ)
// @name:km      ពិនិត្យផ្លូវ សម្រាប់ Waze Map Editor
// @namespace    https://github.com/im4tta
// @version      4.3.0
// @description  Helps Khmer map editors find road mistakes, fix one road at a time, write road names in English and Khmer, and learn step by step. Khmer and English. It never saves or sends for you. Unofficial.
// @description:km  ជួយអ្នកកែផែនទីខ្មែររកកំហុសលើផ្លូវ កែម្ដងមួយផ្លូវ ដាក់ឈ្មោះផ្លូវជាអង់គ្លេស និងខ្មែរ ហើយរៀនម្ដងមួយជំហាន។ មានភាសាខ្មែរ និងអង់គ្លេស។ មិនរក្សាទុក និងមិនផ្ញើជំនួសអ្នកឡើយ។ មិនមែនជាកម្មវិធីផ្លូវការរបស់ Waze ទេ។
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
 *   - colors the roads with a problem, or with no name, no Khmer name, no speed limit and so on
 *   - teaches: first steps, short lessons, editor words and Cambodian rules, in Khmer and English
 *   - gives you one last look before you save, and writes a note for the reviewer that you can copy
 *   - lists the suggestions that wait for review in the area you have open
 *   - lists public schools beside national roads to look at, and what Waze already has near each one.
 *     The list is inside this file. It never says that a school zone exists, and it can't add one
 *   - goes one by one through a list of places that you import from a file or paste. The list stays in this browser
 *
 * What it changes, and only when you press a button
 *   - one road at a time: its names, Street to None, road type, speed limit, unpaved
 *   - one junction at a time: allow all turns
 *   - cuts one road at the place you click, or a loop into 3 parts
 *   - splits one two-way road into two one-way roads side by side
 *   - your own editor setting for units (miles or metric)
 *   Each change waits in the editor as an unsaved edit, and Undo takes it back.
 *
 * What it never does
 *   - it never saves or sends, and never deletes a road
 *   - it never works through several roads with one press
 *   - it makes no network request. A link to a forum opens only when you press it,
 *     and moving the map or opening Street View is done by the editor itself
 *   - it keeps its notes (settings, quick buttons, what you marked, your steps and counts) only in this browser
 *
 * Thanks to the authors of Waze Parallel Segments (J0N4S13, kid4rm90s), WME Segment Scissors
 * (Christopher Wilkinson) and WME Validator (berestovskyy) for the ideas behind the split,
 * the cut and the map check, and to Sovichet Tep (WME Cambodia Open Data) for the idea of open data
 * beside the map. This script is written from scratch and holds none of their code.
 */

/* ------------------------------------------------------------------ */
/* 1. Checks: plain functions with no editor in them, so they can be tested */
/* ------------------------------------------------------------------ */
const RoadCheckCore = (() => {
  'use strict';

  const METRES_PER_DEGREE = 111320;
  const DEFAULTS = { gapMetres: 15, minLength: 5 };
  /** Every check, the most serious first. */
  const ORDER = ['gap', 'isolated', 'trap', 'turns', 'direction', 'cross', 'overlap', 'street', 'loop', 'bend', 'short', 'speed', 'fast', 'halfSpeed', 'height', 'nameMixed', 'nameKhmer', 'nameShort', 'name', 'node'];
  const HIGH = new Set(['gap', 'isolated', 'trap', 'street', 'turns', 'direction', 'cross', 'overlap']);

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

  const lengthOf = (line) => line.reduce((sum, p, i) => (i ? sum + distance(p, line[i - 1]) : 0), 0);

  /** The part of a line between two distances from its start, in metres. */
  function slice(line, from, to) {
    const out = [];
    let run = 0;
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1];
      const b = line[i];
      const len = distance(a, b);
      if (!len) continue;
      const at = (m) => [a[0] + ((b[0] - a[0]) * (m - run)) / len, a[1] + ((b[1] - a[1]) * (m - run)) / len];
      if (!out.length && from <= run + len) out.push(at(Math.max(from, run)));
      if (out.length) {
        if (to <= run + len) {
          out.push(at(to));
          break;
        }
        out.push(b);
      }
      run += len;
    }
    return out.filter((p, i) => !i || distance(p, out[i - 1]) > 0.05);
  }
  const pointAt = (line, metres) => slice(line, 0, Math.max(0.01, metres)).pop();

  /** Moves a line sideways. A positive distance goes to the right of its direction. */
  function offset(line, metres) {
    const right = (a, b) => {
      const len = distance(a, b) || 1;
      return [(b[1] - a[1]) / len, -(b[0] - a[0]) / len];
    };
    return line.map((p, i) => {
      const n1 = i ? right(line[i - 1], p) : right(p, line[1]);
      const n2 = i < line.length - 1 ? right(p, line[i + 1]) : n1;
      const sum = [n1[0] + n2[0], n1[1] + n2[1]];
      const size = Math.hypot(...sum);
      if (size < 0.2) return [p[0] + n1[0] * metres, p[1] + n1[1] * metres]; // a hairpin
      const unit = [sum[0] / size, sum[1] / size];
      const stretch = Math.min(2, 1 / Math.max(0.1, unit[0] * n1[0] + unit[1] * n1[1])); // keeps the gap even in a bend
      return [p[0] + unit[0] * metres * stretch, p[1] + unit[1] * metres * stretch];
    });
  }

  const onMap = (line, work) => {
    const proj = projector(line[0][0], line[0][1]);
    return work(line.map(proj.to), proj);
  };

  /**
   * Two lines side by side in place of one road. Both run from A to B, as the road does.
   * @param {boolean} rightHand cars keep to the right
   * @param {boolean} join both lines start and end at the road's own ends
   * @returns {{forward, back}|null} null when the road is too short for this gap
   */
  function carriageways(line, metres, { rightHand = true, join = true } = {}) {
    return onMap(line, (flat, proj) => {
      const total = lengthOf(flat);
      if (total < Math.max(30, metres * 3)) return null;
      const taper = Math.min(Math.max(metres, 8), total / 4);
      const middle = join ? slice(flat, taper, total - taper) : flat;
      const side = (rightHand ? metres : -metres) / 2;
      const build = (d) => {
        const moved = offset(middle, d).map(proj.from);
        return join ? [line[0], ...moved, line[line.length - 1]] : moved;
      };
      return { forward: build(side), back: build(-side) };
    });
  }

  /** The point at a share of the road's length, such as 0.5 for the middle. */
  const pointAlong = (line, share) => onMap(line, (flat, proj) => proj.from(pointAt(flat, lengthOf(flat) * share)));
  const metresOf = (line) => onMap(line, (flat) => lengthOf(flat));

  /**
   * The road nearest to a place on the map, and where a cut there would fall.
   * @returns {{id, point, toEnd, across}|null} toEnd: metres to the nearer end. across: a short line to show the cut
   */
  function cutAt(segments, lonLat, reach = 15) {
    const proj = projector(lonLat[0], lonLat[1]);
    let best = null;
    for (const s of segments) {
      if (!s.geometry || s.geometry.coordinates.length < 2) continue;
      const line = s.geometry.coordinates.map(proj.to);
      const box = bboxOf(line);
      if (box[0] > reach || box[1] > reach || box[2] < -reach || box[3] < -reach) continue;
      const hit = nearestOnLine([0, 0], line);
      if (hit.d <= reach && (!best || hit.d < best.d)) best = { ...hit, s, line };
    }
    if (!best) return null;
    const { line, point } = best;
    let run = 0;
    let before = 0;
    let part = [line[0], line[1]];
    let close = Infinity;
    for (let i = 1; i < line.length; i++) {
      const hit = nearestOnLine(point, [line[i - 1], line[i]]);
      if (hit.d < close - 1e-6) {
        close = hit.d;
        before = run + distance(line[i - 1], point);
        part = [line[i - 1], line[i]];
      }
      run += distance(line[i - 1], line[i]);
    }
    const len = distance(...part) || 1;
    const n = [(-(part[1][1] - part[0][1]) / len) * 8, ((part[1][0] - part[0][0]) / len) * 8];
    return { id: best.s.id, point: proj.from(point), toEnd: Math.min(before, run - before), across: [proj.from([point[0] - n[0], point[1] - n[1]]), proj.from([point[0] + n[0], point[1] + n[1]])] };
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

  /* ---- names: English and Khmer ---- */
  const KHMER = /[\u1780-\u17ff]/;
  const LATIN = /[A-Za-z]/;
  /** Characters nobody can see. Khmer text copied from the web often carries them. */
  const UNSEEN = /[\u200b\u200e\u200f\u2060\ufeff\u00ad]/g;
  const SPACES = /[\s\u00a0]+/g;
  const tidyName = (text) => String(text ?? '').normalize('NFC').replace(UNSEEN, '').replace(SPACES, ' ').trim();
  const isTidy = (text) => !/^\s|\s$|\s{2,}|[\u00a0\u200b\u200e\u200f\u2060\ufeff\u00ad]/.test(text);
  /** 'km', 'en', 'both', or '' for a name with no letters. Khmer digits count as Khmer. */
  const scriptOf = (text) => (KHMER.test(text) ? (LATIN.test(text) ? 'both' : 'km') : LATIN.test(text) ? 'en' : '');

  const KHMER_DIGITS = '០១២៣៤៥៦៧៨៩';
  const toKhmerDigits = (text) => text.replace(/[0-9]/g, (d) => KHMER_DIGITS[d]);
  const toLatinDigits = (text) => text.replace(/[០-៩]/g, (d) => String(KHMER_DIGITS.indexOf(d)));

  /** Short forms that the local guide asks to write in full. */
  const SHORT_FORMS = [
    [/\b(?:NR|RN|N\.R\.?|R\.N\.?)\s*\.?\s*(?=\d)/gi, 'National Road '],
    [/\bStr?\b\.?\s*(?=\d)|\bSt(?=\d)/gi, 'Street '],
    [/\bStr?\b\.?(?=$|\s*[,(])/gi, 'Street'], // not before a word: that can be a saint
    [/\bRd\b\.?/gi, 'Road'],
    [/\b(?:Blvd|Bvd|Blv)\b\.?/gi, 'Boulevard'],
    [/\bAve\b\.?/gi, 'Avenue'],
    [/\bHwy\b\.?/gi, 'Highway'],
  ];
  const writeInFull = (text) => tidyName(SHORT_FORMS.reduce((out, [form, full]) => out.replace(form, full), tidyName(text)));

  const NUMBERED = [
    ['National Road', 'ផ្លូវជាតិលេខ', /^(?:National Road|National Highway)\s*(?:No\.?\s*)?(\d{1,4}[A-Za-z]{0,2})$/i, /^ផ្លូវជាតិ\s*(?:លេខ)?\s*(\d{1,4})$/],
    ['Street', 'ផ្លូវលេខ', /^Street\s*(?:No\.?\s*)?(\d{1,5}[A-Za-z]{0,2})$/i, /^ផ្លូវ\s*(?:លេខ)?\s*(\d{1,5})$/],
  ];
  /** The Khmer name of a numbered road, such as Street 271. Other names give ''. */
  function khmerFor(name) {
    const text = writeInFull(name);
    for (const [, khmer, pattern] of NUMBERED) {
      const hit = text.match(pattern);
      if (hit) return `${khmer} ${toKhmerDigits(hit[1].toUpperCase())}`;
    }
    return '';
  }
  /** The English name of a road that has only a number in Khmer. Other names give ''. */
  function englishFor(name) {
    const text = toLatinDigits(tidyName(name));
    for (const [english, , , pattern] of NUMBERED) {
      const hit = text.match(pattern);
      if (hit) return `${english} ${hit[1]}`;
    }
    return '';
  }
  /** Takes a name in two scripts apart: {en, km}. */
  function splitName(name) {
    const text = tidyName(name);
    const kind = scriptOf(text);
    if (kind !== 'both') return { en: kind === 'km' ? '' : text, km: kind === 'km' ? text : '' };
    const k = text.search(KHMER);
    const l = text.search(LATIN);
    const trim = (x) => tidyName(x.replace(/^[\s()[\]/|,;:–-]+|[\s()[\]/|,;:–-]+$/g, ''));
    const [head, tail] = [text.slice(0, Math.max(k, l)), text.slice(Math.max(k, l))];
    const [en, km] = k < l ? [tail, head] : [head, tail];
    if (!KHMER.test(en) && !LATIN.test(km)) return { en: trim(en), km: trim(km) };
    return { en: trim(text.replace(/[\u1780-\u17ff]+/g, ' ')), km: trim(text.replace(/[A-Za-z]+/g, ' ')) };
  }

  /** The level a road needs, counted from 0 as the editor does: 0 is Level 1. */
  const lockOf = (s) => s.lockRank ?? s.rank ?? 0;

  /**
   * @param {object} data
   *   segments: roads as the Waze script kit returns them
   *   nodes: junctions, turns: turn list, both from the same kit
   *   pending: lines of suggestions that still wait for review
   *   waitingBoxes: areas [west, south, east, north] where a suggested new road still waits
   *   targetIds: ids to check, or null for every road given
   *   ownIds: roads this person edited. They are checked first, and their findings carry own: true
   *   viewBox: [west, south, east, north] to keep findings inside, or null. Findings on own roads stay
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
    const mine = new Set(data.ownIds || []);
    const asked = wanted ? roads.filter((r) => wanted.has(r.s.id)) : roads;
    const targets = mine.size ? [...asked.filter((r) => mine.has(r.s.id)), ...asked.filter((r) => !mine.has(r.s.id))] : asked;

    const streets = new Map((data.streets || []).map((x) => [x.id, x]));
    const out = [];
    const seenKeys = new Set();
    let own = false; // is the road being checked one of this person's own?
    const add = (type, ids, at, extra = {}) => {
      const [lon, lat] = proj.from(at);
      const inside = !data.viewBox || (lon >= data.viewBox[0] && lat >= data.viewBox[1] && lon <= data.viewBox[2] && lat <= data.viewBox[3]);
      if (!inside && !own) return;
      const place = `${type}:${lon.toFixed(5)},${lat.toFixed(5)}`;
      const key = extra.key || place;
      if (seenKeys.has(key)) return;
      seenKeys.add(key);
      out.push({ type, ids, lon, lat, high: HIGH.has(type), own, inside, was: place, ...extra, key });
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

    // Can a car drive away from this junction on this road, or arrive at it?
    const leaves = (o, nodeId) => (!o.isAtoB && !o.isBtoA) || (o.isAtoB && o.fromNodeId === nodeId) || (o.isBtoA && o.toNodeId === nodeId);
    const arrives = (o, nodeId) => (!o.isAtoB && !o.isBtoA) || (o.isAtoB && o.toNodeId === nodeId) || (o.isBtoA && o.fromNodeId === nodeId);
    /** The other roads at a junction, or null while the editor has not loaded them all. */
    const joinedTo = (nodeId, ownId) => {
      const node = nodeId == null ? null : nodes.get(nodeId);
      if (!node) return null;
      const list = (node.connectedSegmentIds || []).filter((id) => id !== ownId).map((id) => byId.get(id));
      return list.every(Boolean) ? list.filter((o) => o.isDrivable !== false) : null;
    };
    const lineById = new Map(roads.map((x) => [x.s.id, x.line]));
    const blockedAt = new Set((data.turns || []).filter((x) => !x.isUTurn && !x.isAllowed).flatMap((x) => [`${x.fromSegmentId}>${x.toSegmentId}`]));

    /** Two parts that could be one road: same settings on both sides, and nothing else joins here. */
    const couldBeOne = (a, b, nodeId) => {
      if (a.id === b.id || a.junctionId || b.junctionId) return false;
      for (const x of [a, b]) if (x.hasClosures || x.hasRestrictions || x.hasHouseNumbers || x.fromNodeId === x.toNodeId) return false;
      const view = (x, ahead) => ({
        with: ahead ? x.fwdSpeedLimit ?? null : x.revSpeedLimit ?? null,
        against: ahead ? x.revSpeedLimit ?? null : x.fwdSpeedLimit ?? null,
        goes: ahead ? !x.isBtoA : !x.isAtoB,
        returns: ahead ? !x.isAtoB : !x.isBtoA,
        same: JSON.stringify([x.roadType, x.primaryStreetId, x.alternateStreetIds || [], x.elevationLevel || 0, x.flagAttributes?.unpaved === true, x.lockRank ?? null]),
      });
      if (JSON.stringify(view(a, a.toNodeId === nodeId)) !== JSON.stringify(view(b, b.fromNodeId === nodeId))) return false;
      if (blockedAt.has(`${a.id}>${b.id}`) && blockedAt.has(`${b.id}>${a.id}`)) return false;
      const x = a.toNodeId === nodeId ? a.fromNodeId : a.toNodeId;
      const y = b.toNodeId === nodeId ? b.fromNodeId : b.toNodeId;
      if (x == null || y == null || x === y) return false;
      // One road here would make a loop with too few parts
      const beside = joinedTo(x, a.id);
      return beside != null && !beside.some((o) => o.fromNodeId === y || o.toNodeId === y);
    };

    // How many loaded roads carry each street, so that a name note can say whether it is only this one
    const partsOf = new Map();
    for (const { s } of roads) if (s.primaryStreetId != null) partsOf.set(s.primaryStreetId, (partsOf.get(s.primaryStreetId) || 0) + 1);

    for (const road of targets) {
      const { s, line, box, level } = road;
      own = mine.has(s.id);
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

      // A one-way road that cars can enter but not leave, or leave but not enter
      if (s.isAtoB !== s.isBtoA && !s.junctionId && !isLoop) {
        const [entry, exit] = s.isAtoB ? ends : [ends[1], ends[0]];
        const after = joinedTo(exit.nodeId, s.id);
        const prior = joinedTo(entry.nodeId, s.id);
        const listed = (end) => out.some((f) => f.type === 'gap' && f.ids.includes(s.id) && distance(proj.to([f.lon, f.lat]), end.p) < 2);
        if (after && !after.some((o) => leaves(o, exit.nodeId)) && !listed(exit)) add('trap', [s.id], exit.p);
        else if (prior && !prior.some((o) => arrives(o, entry.nodeId)) && !listed(entry)) add('trap', [s.id], entry.p);
      }

      // Nobody set which way cars go
      if (s.isTwoWay === false && !s.isAtoB && !s.isBtoA) add('direction', [s.id], middle);

      for (const end of ends) {
        const beside = joinedTo(end.nodeId, s.id);
        if (!beside) continue;
        // Two roads that leave a junction on top of each other
        const outward = (l, atStart) => (atStart ? l : [...l].reverse());
        const ours = outward(line, end === ends[0]);
        for (const o of beside) {
          const theirs = lineById.get(o.id);
          if (!theirs || o.fromNodeId === o.toNodeId || isLoop || (o.elevationLevel || 0) !== level) continue;
          const other = outward(theirs, o.fromNodeId === end.nodeId);
          // The two sides of a divided road often part slowly, so look farther along them
          const divided = s.isAtoB !== s.isBtoA && o.isAtoB !== o.isBtoA;
          const reach = Math.min(divided ? 40 : 10, lengthOf(ours) * 0.8, lengthOf(other) * 0.8);
          if (reach > 3 && distance(pointAt(ours, reach), pointAt(other, reach)) < reach * 0.05) add('overlap', [s.id, o.id], pointAt(ours, reach));
        }
        // A junction that joins two equal parts of one road. New ones may be a cut in progress.
        if (beside.length === 1 && end.nodeId > 0 && nodes.get(end.nodeId).connectedSegmentIds.length === 2 && couldBeOne(s, beside[0], end.nodeId)) add('node', [s.id, beside[0].id], end.p);
      }

      // The line doubles back on itself
      for (let i = 1; i < line.length - 1; i++) {
        const u = [line[i - 1][0] - line[i][0], line[i - 1][1] - line[i][1]];
        const v = [line[i + 1][0] - line[i][0], line[i + 1][1] - line[i][1]];
        const size = Math.hypot(...u) * Math.hypot(...v);
        if (Math.hypot(...u) > 1 && Math.hypot(...v) > 1 && (u[0] * v[0] + u[1] * v[1]) / size > 0.94) {
          add('bend', [s.id], line[i]);
          break;
        }
      }

      if (Math.abs(level) > 5) add('height', [s.id], middle, { value: level });
      if (!s.isAtoB && !s.isBtoA && (s.fwdSpeedLimit == null) !== (s.revSpeedLimit == null)) add('halfSpeed', [s.id], middle);

      // Names. One card for a street, however many parts it has
      const street = streets.get(s.primaryStreetId);
      if (street && street.name) {
        const about = (type) => add(type, [s.id], middle, { name: street.name, streetId: street.id, parts: partsOf.get(street.id) || 1, ...(street.id > 0 ? { key: `${type}:street:${street.id}` } : {}) });
        const kind = scriptOf(street.name);
        if (!isTidy(street.name)) about('name');
        if (kind === 'both') about('nameMixed');
        else if (kind === 'km') about('nameKhmer');
        else if (writeInFull(street.name) !== tidyName(street.name)) about('nameShort');
      }

      // Too short
      const metres = lengthOf(line);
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

      // Faster than Cambodian roads allow: 90 at most, and 120 only on an expressway
      const top = Math.max(s.fwdSpeedLimit || 0, s.revSpeedLimit || 0);
      if (top > (s.roadType === 3 || s.roadType === 4 ? 120 : 90)) add('fast', [s.id], middle, { value: Math.round(top) });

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

    return out.sort((a, b) => ORDER.indexOf(a.type) - ORDER.indexOf(b.type));
  }

  /** Roads to color on the map, for one question at a time. */
  function pick(mode, { segments = [], nodes = [], streets = [], rank = null }) {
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
      // Only roads that already have a main name: one with no name at all is in noName
      noKhmer: (s) => !!streetById.get(s.primaryStreetId)?.name && ![s.primaryStreetId, ...(s.alternateStreetIds || [])].some((id) => KHMER.test(streetById.get(id)?.name || '')),
      locked: (s) => rank != null && lockOf(s) > rank,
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

  /**
   * What someone saved with the script on, from counts kept per day.
   * @param {object} days such as {'2026-12-25': 4}
   * @returns {{today, week, streak}} streak: days in a row, up to today or yesterday
   */
  function workOf(days, now = new Date()) {
    const at = (back) => days[dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - back))] || 0;
    let week = 0;
    for (let i = 0; i < 7; i++) week += at(i);
    let streak = 0;
    for (let i = at(0) ? 0 : 1; at(i); i++) streak++;
    return { today: at(0), week, streak };
  }
  const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  /* ---- schools: a list of places to look at ---- */
  /** The rows of ROAD_CHECK_SCHOOLS as objects. The order of the list is kept in `no`. */
  const schoolsOf = ({ provinces, rows }) => rows.map(([key, road, km, en, levels, province, district, lat, lon, unsure], i) => ({
    key, road, km, en, levels: [...levels], province, district, lat, lon, unsure: unsure === 1, no: i + 1, where: { km: `${district}, ${provinces[province][0]}`, en: `${district}, ${provinces[province][1]}` },
  }));

  const metresApart = (a, b) => Math.hypot(...projector(a.lon, a.lat).to([b.lon, b.lat]));

  /** What someone recorded about a school: '' nothing, 'part', 'sign', 'none' (no sign) or 'done' (in Waze now). */
  function schoolStatus(answer) {
    if (!answer) return '';
    if (answer.done) return 'done';
    if (answer.sign === 'n') return 'none';
    return answer.sign === 'y' && answer.speed != null && answer.spot ? 'sign' : answer.sign || answer.spot || answer.note ? 'part' : '';
  }

  /** @param {object} want {road, province, todo, query, answers, from: {lon, lat} puts the nearest first} */
  function pickSchools(schools, { road = '', province = '', todo = false, query = '', answers = {}, from = null } = {}) {
    const wanted = tidyName(query).toLowerCase().split(' ').filter(Boolean);
    const list = schools.filter((x) => (!road || x.road === road) && (!province || x.province === province)
      && (!todo || ['', 'part'].includes(schoolStatus(answers[x.key])))
      && wanted.every((w) => `${x.km} ${x.en} ${x.where.km} ${x.where.en}`.toLowerCase().includes(w)));
    if (!from) return list;
    return list.map((x) => [metresApart(from, x), x]).sort((a, b) => a[0] - b[0]).map(([, x]) => x);
  }

  /** School places and school zones that the editor has loaded near a school, nearest first. */
  function aroundSchool(school, venues, hazards) {
    const near = (x) => {
      const g = x?.geometry;
      const points = g?.type === 'Point' ? [g.coordinates] : g?.type === 'Polygon' ? g.coordinates[0] : [];
      if (!points.length) return Infinity;
      const middle = [0, 1].map((k) => points.reduce((sum, q) => sum + q[k], 0) / points.length);
      return Math.min(...[...points, middle].map(([lon, lat]) => metresApart(school, { lon, lat })));
    };
    const within = (list, metres) => list.map((x) => ({ name: x.name || '', speed: x.speedLimit ?? null, metres: near(x) })).filter((x) => x.metres <= metres).sort((a, b) => a.metres - b.metres);
    return { places: within(venues.filter((v) => (v?.categories || []).includes('SCHOOL')), 300), zones: within(hazards.filter((h) => h?.type === 'SCHOOL_ZONE'), 500) };
  }

  /** Three columns for every school in list order, to paste beside the list in a spreadsheet: sign, in Waze, notes. */
  function schoolSheet(schools, answers) {
    return schools.map(({ key }) => {
      const a = answers[key];
      if (!a) return '\t\t';
      const sign = a.sign === 'n' ? 'No sign' : a.sign === 'y' ? `Sign${a.speed ? `, ${a.speed} km/h` : a.speed === 0 ? ', no speed' : ''}` : '';
      // A spreadsheet would read a note that starts with one of these as a formula
      return [sign, a.done ? 'Yes' : '', String(a.note || '').replace(/\s+/g, ' ').trim().replace(/^[=+@-]/, "'$&")].join('\t');
    }).join('\n');
  }

  /* ---- lists that the person brings: from a file or pasted ---- */
  const MAX_ITEMS = 5000;
  const oneLine = (x, max = 400) => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
  const goodPoint = (lat, lon) => Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 85 && Math.abs(lon) <= 180 && (lat !== 0 || lon !== 0);

  /** The place and roads in a link to the Waze editor or app, or null. */
  function placeInLink(text) {
    const m = /https:\/\/(?:www\.|beta\.)?waze\.com\/[^\s"'<>]+/i.exec(text || '');
    if (!m) return null;
    let q;
    try { q = new URL(m[0].replace(/&amp;/g, '&')).searchParams; } catch { return null; }
    const [lat, lon] = q.get('ll') ? q.get('ll').split(',').map(Number) : [q.get('lat'), q.get('lon')].map((x) => (x ? Number(x) : NaN));
    return goodPoint(lat, lon) ? { lat, lon, ids: (q.get('segments') || '').split(',').filter((x) => /^\d{1,15}$/.test(x)).map(Number).slice(0, 50) } : null;
  }

  // What the first line of an item says, the best column first
  const TITLES = [/^(title|issue|problem)$/i, /^sign$/i, /^(type|kind|what)$/i, /^limit\b|^speed( limit)?$/i, /^surface$/i, /^(name|note)$/i];
  const MINE = /^(seen on site|done in waze|my notes)$/i;

  /** Rows of a table become items. links: `${row}` -> the links in that row. */
  function itemsFromRows(rows, sheet = '', links = {}) {
    const find = (names) => (row) => (row || []).findIndex((x) => names.test(oneLine(x)));
    const latOf = find(/^(lat|latitude|y)$/i), lonOf = find(/^(lon|lng|long|longitude|x)$/i);
    const rowLink = (i) => [...(links[i] || []), ...(rows[i] || [])].map((x) => placeInLink(String(x ?? ''))).find(Boolean);
    let head = rows.findIndex((r, i) => i < 30 && latOf(r) >= 0 && lonOf(r) >= 0);
    const byLink = head < 0;
    if (byLink) head = rows.findIndex((r, i) => rowLink(i)) - 1;
    if (byLink && head < -1) return [];
    const names = (rows[head] || []).map((x) => oneLine(x, 80));
    const [la, lo] = byLink ? [-1, -1] : [latOf(names), lonOf(names)];
    const col = (rx) => names.findIndex((x) => rx.test(x));
    const items = [], seen = new Map();
    for (let i = head + 1; i < rows.length && items.length < MAX_ITEMS; i++) {
      const r = rows[i] || [];
      const cell = (k) => (k < 0 ? '' : oneLine(r[k]));
      const own = byLink || cell(la) === '' || cell(lo) === '' ? null : { lat: Number(cell(la)), lon: Number(cell(lo)) };
      const link = rowLink(i);
      const at = own && goodPoint(own.lat, own.lon) ? own : link;
      if (!at) continue;
      const best = TITLES.map(col).find((k) => k >= 0 && cell(k));
      const word = best === undefined ? names.map((_, k) => k).find((k) => k !== la && k !== lo && cell(k) && !placeInLink(cell(k))) : best;
      const title = word === undefined ? '' : /^[\d.]+$/.test(cell(word)) ? `${names[word]}: ${cell(word)}` : cell(word);
      const under = [/^road$/i, /^name$/i, /^(at|about|from)$/i, /^to$/i].map(col).filter((k) => k !== word);
      const sub = under.map(cell).filter(Boolean).join(' · ');
      const facts = names.map((n, k) => [n, cell(k)]).filter(([n, v], k) => n && v && k !== la && k !== lo && k !== word && !under.includes(k) && !MINE.test(n) && !/^open\b|^google street|^waze editor$/i.test(n) && !placeInLink(v));
      const base = [sheet, title, sub, at.lat.toFixed(5), at.lon.toFixed(5)].join('|');
      const again = (seen.get(base) || 0) + 1;
      seen.set(base, again);
      items.push({ id: again > 1 ? `${base}|${again}` : base, row: i, group: sheet, road: cell(col(/^road$/i)).slice(0, 40), title, sub, facts, lat: at.lat, lon: at.lon, ids: link?.ids || [] });
    }
    return items;
  }

  /** Text with tabs, commas or semicolons between the columns, with quotes as in a CSV file. */
  function rowsFromText(text) {
    const first = text.slice(0, 4000).split('\n').find((x) => /lat/i.test(x)) || text.split('\n', 1)[0];
    const by = ['\t', ';', ','].map((c) => [first.split(c).length, c]).sort((a, b) => b[0] - a[0])[0][1];
    const rows = [[]];
    let cell = '', quoted = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quoted) { if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
      else if (c === '"' && !cell) quoted = true;
      else if (c === by || c === '\n') { rows.at(-1).push(cell); cell = ''; if (c === '\n') rows.push([]); }
      else if (c !== '\r') cell += c;
    }
    rows.at(-1).push(cell);
    return rows;
  }

  function itemsFromJson(j) {
    if (j?.type !== 'FeatureCollection' || !Array.isArray(j.features)) return [];
    const bot = j.source === 'waze-kh-help';
    const text = (x) => (x === null || x === undefined || typeof x === 'object' ? '' : oneLine(x));
    return j.features.slice(0, MAX_ITEMS).flatMap((f, i) => {
      const [lon, lat] = f?.geometry?.type === 'Point' ? f.geometry.coordinates || [] : [];
      if (!goodPoint(lat, lon)) return [];
      const p = f.properties && typeof f.properties === 'object' ? f.properties : {};
      const title = text(p.title) || text(p.name) || text(p.type) || `#${i + 1}`;
      const photos = (Array.isArray(p.photos) ? p.photos : []).map((x) => text(x?.name)).filter(Boolean).join(', ');
      const facts = bot
        ? [['Note', text(p.note)], ['Noted', text(p.noted_at).slice(0, 10)], ['Accuracy', p.accuracy_m ? `±${text(p.accuracy_m)} m` : ''], ['Pictures', oneLine(photos)]].filter(([, v]) => v)
        : Object.entries(p).map(([k, v]) => [oneLine(k, 80), text(v)]).filter(([k, v]) => v && v !== title && !placeInLink(v) && k !== 'id').slice(0, 30);
      return [{ id: `${text(p.id) || text(f.id) || i}|${bot ? text(p.noted_at) : [lat, lon].map((x) => x.toFixed(5))}`, row: i, group: '', road: '', title, sub: '', facts, lat, lon, ids: placeInLink(text(p.link))?.ids || [], done: p.done === true }];
    });
  }

  /** Anything that is text: GeoJSON, a table, or one link or "lat, lon" a line. */
  function itemsFromText(text) {
    text = String(text).replace(/^\ufeff/, '');
    if (/^\s*\{/.test(text)) { try { return itemsFromJson(JSON.parse(text)); } catch { return []; } }
    const rows = rowsFromText(text);
    if (rows.slice(0, 30).some((r) => r.some((x) => /^(lat|latitude)$/i.test(x.trim())))) return itemsFromRows(rows);
    return text.split(/\r?\n/).slice(0, MAX_ITEMS).flatMap((line, i) => {
      const link = placeInLink(line);
      const m = link ? null : /(-?\d{1,2}\.\d{3,})\s*[,;\s]\s*(-?\d{1,3}\.\d{3,})/.exec(toLatinDigits(line));
      const at = link || (m && goodPoint(Number(m[1]), Number(m[2])) ? { lat: Number(m[1]), lon: Number(m[2]), ids: [] } : null);
      if (!at) return [];
      const title = oneLine((link ? line.replace(/https?:\/\/\S+/g, ' ') : toLatinDigits(line).replace(m[0], ' ')).replace(/^[\s,;:-]+|[\s,;:-]+$/g, ''), 200);
      return [{ id: `${at.lat.toFixed(5)}|${at.lon.toFixed(5)}|${at.ids.join()}|${title}`, row: i, group: '', road: '', title: title || (at.ids.length ? `#${at.ids.join(', #')}` : `${at.lat.toFixed(5)}, ${at.lon.toFixed(5)}`), sub: '', facts: [], lat: at.lat, lon: at.lon, ids: at.ids }];
    });
  }

  const unescapeXml = (s) => s.replace(/&(?:#x([\da-f]{1,6})|#(\d{1,7})|(\w+));/gi, (all, hex, dec, name) => {
    if (name) return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[name] ?? all;
    const code = hex ? parseInt(hex, 16) : Number(dec);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
  });
  const attr = (tag, name) => { const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*"([^"]*)"`).exec(tag); return m ? unescapeXml(m[1]) : ''; };
  const textIn = (xml) => [...xml.replace(/<rPh[\s>][\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => unescapeXml(m[1])).join('');
  const columnOf = (ref) => [...ref.replace(/\d+$/, '')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

  /** The files inside a zip. inflate: compressed bytes and the most bytes to give back -> bytes. */
  async function unzip(bytes, inflate, wanted) {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let end = bytes.length - 22;
    while (end >= 0 && end > bytes.length - 66000 && v.getUint32(end, true) !== 0x06054b50) end--;
    if (end < 0 || v.getUint32(end, true) !== 0x06054b50) throw new Error('not a zip file');
    const out = {};
    let left = 60000000; // in all, so that a small file can't fill the memory
    for (let i = 0, at = v.getUint32(end + 16, true); i < v.getUint16(end + 10, true) && v.getUint32(at, true) === 0x02014b50; i++) {
      const [how, size, nameLength, extra, comment, start] = [v.getUint16(at + 10, true), v.getUint32(at + 20, true), v.getUint16(at + 28, true), v.getUint16(at + 30, true), v.getUint16(at + 32, true), v.getUint32(at + 42, true)];
      const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
      if (wanted.test(name)) {
        const from = start + 30 + v.getUint16(start + 26, true) + v.getUint16(start + 28, true);
        const part = bytes.subarray(from, from + size);
        const data = how === 0 ? part : how === 8 ? await inflate(part, left) : null;
        if (!data || data.length > left) throw new Error('a part that cannot be read');
        left -= data.length;
        out[name] = new TextDecoder().decode(data);
      }
      at += 46 + nameLength + extra + comment;
    }
    return out;
  }

  /** An Excel file: every sheet whose rows have a place. */
  async function itemsFromXlsx(bytes, inflate) {
    const files = await unzip(bytes, inflate, /^xl\/(workbook\.xml|sharedStrings\.xml|_rels\/workbook\.xml\.rels|worksheets\/[^/]+\.xml|worksheets\/_rels\/[^/]+\.rels)$/);
    const relations = (xml) => Object.fromEntries([...(xml || '').matchAll(/<Relationship\s([^>]*)>/g)].map((m) => [attr(m[1], 'Id'), attr(m[1], 'Target')]));
    const shared = [...(files['xl/sharedStrings.xml'] || '').matchAll(/<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/g)].map((m) => textIn(m[1]));
    const targets = relations(files['xl/_rels/workbook.xml.rels']);
    const items = [];
    for (const [, tag] of (files['xl/workbook.xml'] || '').matchAll(/<sheet\s([^>]*)>/g)) {
      const path = (targets[attr(tag, 'r:id')] || '').replace(/^\/?(xl\/)?/, 'xl/');
      const xml = files[path];
      if (!xml || /hidden/i.test(attr(tag, 'state'))) continue;
      const rows = [], links = {};
      for (const [, open, inside] of xml.matchAll(/<row\s([^>]*)>([\s\S]*?)<\/row>/g)) {
        const i = Number(attr(open, 'r')) - 1;
        if (!(i >= 0 && i < 100000)) continue;
        const row = rows[i] = [];
        for (const [, c, value] of inside.matchAll(/<c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
          const k = columnOf(attr(c, 'r'));
          if (!value || !(k >= 0 && k < 200)) continue;
          const type = attr(c, 't');
          const v = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(value)?.[1] ?? '';
          row[k] = type === 's' ? shared[Number(v)] ?? '' : type === 'inlineStr' ? textIn(value) : unescapeXml(v);
        }
      }
      const to = relations(files[path.replace('worksheets/', 'worksheets/_rels/') + '.rels']);
      for (const [, h] of xml.matchAll(/<hyperlink\s([^>]*)>/g)) {
        const i = Number(/\d+/.exec(attr(h, 'ref'))?.[0]) - 1;
        const url = to[attr(h, 'r:id')];
        if (url && i >= 0) (links[i] ||= []).push(url);
      }
      items.push(...itemsFromRows(Array.from(rows, (r) => Array.from(r || [], (x) => x ?? '')), attr(tag, 'name').slice(0, 60), links));
      if (items.length >= MAX_ITEMS) break;
    }
    return items.slice(0, MAX_ITEMS);
  }

  /** What is stored, read back carefully. */
  function listFrom(x) {
    if (!x || typeof x !== 'object' || !Array.isArray(x.items)) return null;
    const s = (v, max = 400) => (typeof v === 'string' ? v.slice(0, max) : '');
    const items = x.items.filter((i) => i && typeof i === 'object' && typeof i.id === 'string' && goodPoint(i.lat, i.lon)).slice(0, MAX_ITEMS).map((i) => ({
      id: i.id, row: Number.isInteger(i.row) ? i.row : 0, group: s(i.group, 60), road: s(i.road, 40), title: s(i.title), sub: s(i.sub, 900), lat: i.lat, lon: i.lon,
      facts: (Array.isArray(i.facts) ? i.facts : []).filter((f) => Array.isArray(f)).map(([a, b]) => [s(a, 80), s(b)]), ids: (Array.isArray(i.ids) ? i.ids : []).filter(Number.isSafeInteger),
    }));
    const marks = Object.fromEntries(items.map(({ id }) => [id, x.marks?.[id]]).filter(([, m]) => m && typeof m === 'object').map(([id, m]) => [id, { seen: m.seen === true, done: m.done === true, ask: m.ask === true, note: s(m.note, 200) }]));
    return items.length ? { name: s(x.name, 120), items, marks } : null;
  }

  /** The items to show, in the order of the list or nearest first. */
  function pickItems({ items, marks }, { group = '', road = '', todo = false, query = '', from = null } = {}) {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const list = items.filter((i) => (!group || i.group === group) && (!road || i.road === road) && !(todo && (marks[i.id]?.done || marks[i.id]?.ask))
      && words.every((w) => `${i.title} ${i.sub} ${i.road} ${i.facts.map((f) => f[1]).join(' ')}`.toLowerCase().includes(w)));
    return from ? list.map((i) => [metresApart(from, i), i]).sort((a, b) => a[0] - b[0]).map((x) => x[1]) : list;
  }

  /** Three columns to paste back beside one sheet: seen on site, done in Waze, my notes. A row without a place stays empty. */
  function listSheet({ items, marks }, group) {
    const of = new Map(items.filter((i) => i.group === group).map((i) => [i.row, marks[i.id]]));
    const rows = [...of.keys()];
    if (!rows.length) return '';
    const from = Math.min(...rows);
    return Array.from({ length: Math.max(...rows) - from + 1 }, (_, k) => {
      const m = of.get(from + k);
      return m ? [m.seen ? 'Yes' : '', m.done ? 'Yes' : m.ask ? 'Asked' : '', oneLine(m.note).replace(/^[=+@-]/, "'$&")].join('\t') : '\t\t';
    }).join('\n');
  }

  /** The road nearest to a point, among those the editor has loaded. */
  function roadNear(point, segments, reach = 60) {
    const { to } = projector(point.lon, point.lat);
    let best = null;
    for (const s of segments) {
      const line = s?.geometry?.coordinates;
      if (!(line?.length > 1)) continue;
      const flat = line.map(to);
      for (let i = 1; i < flat.length; i++) {
        const [a, b] = [flat[i - 1], flat[i]];
        const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
        const k = Math.max(0, Math.min(1, -(a[0] * dx + a[1] * dy) / (dx * dx + dy * dy || 1)));
        const metres = Math.hypot(a[0] + k * dx, a[1] + k * dy);
        if (metres <= reach && (!best || metres < best.metres)) best = { road: s, metres };
      }
    }
    return best;
  }

  /* ---- a school checked one direction at a time ---- */
  /** A real day, not after today. */
  const validDay = (day, now = new Date()) => /^\d{4}-\d\d-\d\d$/.test(day || '') && !Number.isNaN(Date.parse(day)) && new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) === day && day <= dayKey(now);

  /** What is still missing for one direction, or null. ev: 's' seen on site, 'p' from a picture. */
  function nextStep(leg, now) {
    const l = leg || {};
    if (!l.ev) return 'ev';
    if (!validDay(l.day, now)) return 'day';
    if (!l.sign) return 'sign';
    if (l.sign === 'n') return null;
    return l.speed == null ? 'speed' : l.hours == null || (l.hours && !l.hours.trim()) ? 'hours' : !l.start ? 'start' : !l.end ? 'end' : null;
  }
  /** '' nothing, 'part', 'pic' complete but only from a picture, 'y' or 'n' a sign or no sign, seen on site. */
  const legState = (leg, now) => (!leg ? '' : nextStep(leg, now) ? 'part' : leg.ev === 'p' ? 'pic' : leg.sign);

  /** The same words as schoolStatus, for a school with directions. */
  function guideStatus(guide, record, now) {
    if (!record) return '';
    const states = guide.dirs.map(([d]) => legState(record[d], now));
    if (!states.every((x) => x === 'y' || x === 'n')) return states.some(Boolean) || record.note ? 'part' : '';
    return record.done && states.includes('y') ? 'done' : states.includes('y') ? 'sign' : 'none';
  }

  /** For the forum, in English. Only what was seen on site is given as a fact. */
  function guideRequest(guide, record, linkOf, now) {
    const flat = (x) => String(x).replace(/\s+/g, ' ').trim();
    return [`School Zone request: ${guide.en}${guide.also ? ` (also called ${guide.also[1]})` : ''}, ${guide.where.en}`, ...guide.dirs.map(([d, , name]) => {
      const l = record?.[d];
      const state = legState(l, now);
      const proof = l?.proof?.trim() ? `\n- Evidence: ${flat(l.proof)}` : '';
      if (state === 'n') return `${name}: seen on site ${l.day}, no school zone sign.${proof}`;
      if (state !== 'y') return `${name}: not checked on site yet.`;
      return `${name}: seen on site ${l.day}.\n- Speed on the sign: ${l.speed ? `${l.speed} km/h` : 'none shown'}\n- Hours on the sign: ${flat(l.hours) || 'none written'}\n- Start: ${linkOf(l.start)}\n- End: ${l.end === 'x' ? 'no end sign seen' : linkOf(l.end)}${proof}`;
    })].join('\n\n');
  }

  /** One line for each direction, with everything that was recorded and how complete it is. */
  function guideSheet(guides, records, now) {
    const cell = (x) => String(x ?? '').replace(/\s+/g, ' ').trim().replace(/^[=+@-]/, "'$&");
    const point = (x) => (Array.isArray(x) ? `${x[1]}, ${x[0]}` : x === 'x' ? 'No end sign seen' : '');
    const states = { '': 'Not checked', part: 'Not complete', pic: 'From a picture, needs a visit', y: 'Seen on site', n: 'Seen on site' };
    return [['School', 'Direction', 'State', 'Evidence', 'Day', 'Evidence note', 'Sign', 'Speed', 'Hours', 'Start', 'End', 'In Waze', 'Notes'],
      ...guides.flatMap((g) => g.dirs.map(([d, , name]) => {
        const r = records[g.key];
        const l = r?.[d] || {};
        return [g.en, name, states[legState(r?.[d], now)], { s: 'On site', p: 'Picture' }[l.ev], l.day, l.proof, { y: 'Yes', n: 'No' }[l.sign], l.speed === 0 ? 'None shown' : l.speed, l.hours === '' ? 'None written' : l.hours, point(l.start), point(l.end), r?.done ? 'Yes' : '', r?.note];
      }))].map((row) => row.map(cell).join('\t')).join('\n');
  }

  return { placeInLink, itemsFromRows, itemsFromText, itemsFromXlsx, listFrom, pickItems, listSheet, roadNear, validDay, nextStep, legState, guideStatus, guideRequest, guideSheet, schoolsOf, metresApart, schoolStatus, pickSchools, aroundSchool, schoolSheet, tidyName, scriptOf, writeInFull, khmerFor, englishFor, splitName, toKhmerDigits, lockOf, workOf, dayKey, check, pick, sentToday, carriageways, pointAlong, metresOf, cutAt, projector, nearestOnLine, segmentIntersection, DEFAULTS, ORDER };
})();

/* SCHOOLS START */
// Public schools beside Cambodia's national roads: where to look, not what to draw.
// Names, districts and codes: Ministry of Education school list (EMIS), 2025-2026.
// Points on the road: made with OpenStreetMap data, © OpenStreetMap contributors,
// Open Database License (ODbL) 1.0. This list is offered under the same license.
// It does not say that a school zone or a speed limit exists. Don't copy the points
// into Waze. Generated by tools/make_road_schools.py in im4tta/wazekhbot.
const ROAD_CHECK_SCHOOLS = {
  provinces: {"srp": ["ខេត្តសៀមរាប", "Siem Reap"], "pnh": ["រាជធានីភ្នំពេញ", "Phnom Penh"], "tko": ["ខេត្តតាកែវ", "Takeo"], "kcm": ["ខេត្តកំពង់ចាម", "Kampong Cham"], "kth": ["ខេត្តកំពង់ធំ", "Kampong Thom"], "svr": ["ខេត្តស្វាយរៀង", "Svay Rieng"], "shv": ["ខេត្តព្រះសីហនុ", "Preah Sihanouk"], "pvg": ["ខេត្តព្រៃវែង", "Prey Veng"], "kdl": ["ខេត្តកណ្ដាល", "Kandal"], "btb": ["ខេត្តបាត់ដំបង", "Battambang"], "tbk": ["ខេត្តត្បូងឃ្មុំ", "Tboung Khmum"], "kch": ["ខេត្តកំពង់ឆ្នាំង", "Kampong Chhnang"], "kpt": ["ខេត្តកំពត", "Kampot"], "ksp": ["ខេត្តកំពង់ស្ពឺ", "Kampong Speu"], "pst": ["ខេត្តពោធិ៍សាត់", "Pursat"], "omc": ["ខេត្តឧត្ដរមានជ័យ", "Oddar Meanchey"], "bmc": ["ខេត្តបន្ទាយមានជ័យ", "Banteay Meanchey"], "kkg": ["ខេត្តកោះកុង", "Koh Kong"], "pvh": ["ខេត្តព្រះវិហារ", "Preah Vihear"], "rtk": ["ខេត្តរតនគិរី", "Ratanakiri"]},
  // [Ministry code, national road, Khmer, English, levels (Primary, Secondary, High), province, district, lat, lon, make sure which school it is]
  // The best ones to visit come first.
  rows: [
    ["17071002901", "6", "វិទ្យាល័យ ចំណេះទូទៅ និងបច្ចេកទេសពួក", "Puok High School", "H", "srp", "Puok", 13.4356, 103.7398, 0],
    ["12010816901", "1", "វិទ្យាល័យ បឹងត្របែក", "Boeung Trabek High School", "H", "pnh", "Chamkar Morn", 11.5338, 104.924, 0],
    ["21090121004", "3", "សាលាបឋមសិក្សា អង្គតាសោម + វិទ្យាល័យ សម្តេចអគ្គមហាសេនាបតីតេជោ ហ៊ុន សែន អង្គតាសោម", "Ang Ta Som Primary School + Samdech Techo Hun Sen Ang Ta Som High School", "PH", "tko", "Tramkak", 11.0063, 104.6709, 0],
    ["03030804901", "6", "វិទ្យាល័យ ហ៊ុន សែន ស្គន់", "Hun Sen Skun High School", "H", "kcm", "Cheung Prey", 12.0541, 105.0603, 0],
    ["21021102029", "3", "សាលាបឋមសិក្សា ត្រាំខ្នារ + វិទ្យាល័យ សុខអាន ត្រាំខ្នារ", "Tram Khnar Primary School + Sok An Tram Khnar High School", "PH", "tko", "Bati", 11.2958, 104.7064, 0],
    ["12020704019", "3", "សាលាបឋមសិក្សា ពងទឹក + វិទ្យាល័យ ពងទឹក", "Porng Teuk Primary School + Porng Teuk High School", "PH", "pnh", "Dangkor", 11.4664, 104.814, 1],
    ["06010212902", "6", "វិទ្យាល័យ ជា ស៊ីម កំពង់ថ្ម", "Chea Sim Kampong Thmar High School", "H", "kth", "Baray", 12.4875, 105.1211, 0],
    ["21070515704", "3", "អនុវិទ្យាល័យ អង្គជុំ", "Ang Chum Secondary School", "S", "tko", "Samrong", 11.196, 104.6912, 0],
    ["20080203902", "1", "វិទ្យាល័យ ចំណេះទូទៅនិងបច្ចេកទេសបាវិត", "Bavet General and Technical High School", "H", "svr", "Bavet", 11.065, 106.1401, 0],
    ["03060913901", "7", "វិទ្យាល័យ សម្តេចជួនណាត", "Samdech Chuon Nat High School", "H", "kcm", "Kampong Siem", 12.0302, 105.4083, 0],
    ["17101002902", "6", "វិទ្យាល័យ សម្ដេចឳ", "Samdech Euv High School", "H", "srp", "Siemreap", 13.3885, 103.815, 0],
    ["18021402023", "4", "សាលាបឋមសិក្សា ហ៊ុនសែន វាលរេញ + វិទ្យាល័យ ហ៊ុនសែន វាលរេញ", "Hun Sen Veal Renh Primary School + Hun Sen Veal Renh High School", "PH", "shv", "Prey Nup", 10.7128, 103.8172, 0],
    ["12031005904", "5", "វិទ្យាល័យ ហ៊ុន សែន ប៊ុន រ៉ានី វត្តភ្នំ", "Hun Sen Bun Rany Wat Phnom High School", "H", "pnh", "Daun Penh", 11.5855, 104.9179, 0],
    ["03030804029", "6", "សាលាបឋមសិក្សា ស្គន់", "Skun Primary School", "P", "kcm", "Cheung Prey", 12.0544, 105.0623, 0],
    ["14020407702", "8", "អនុវិទ្យាល័យ សម្ដេចឪ", "Samdech Euv Secondary School", "S", "pvg", "Kamchay Mear", 11.6255, 105.7583, 0],
    ["14020604023", "8", "សាលាបឋមសិក្សា ស្មោង + អនុវិទ្យាល័យ ស្មោង", "Smaung Primary School + Smong Secondary School", "PS", "pvg", "Kamchay Mear", 11.5529, 105.6209, 0],
    ["17090608022", "6", "សាលាបឋមសិក្សា ស្វាយធំ + វិទ្យាល័យ ហ៊ុន សែន ស្វាយធំ", "Svay Thom Primary School + Hun Sen Svay Thom High School", "PH", "srp", "Prasat Bakorng", 13.3537, 103.9197, 0],
    ["12101303027", "6", "សាលាបឋមសិក្សា ចំបក់មាស + អនុវិទ្យាល័យ ចំបក់មាស", "Chambak Meas Primary School + Chambak Meas Secondary School", "PS", "pnh", "Chroy Changvar", 11.7086, 104.9458, 0],
    ["08020603019", "1", "សាលាបឋមសិក្សា ហ៊ុន សែន ស្លាកែត", "Hun Sen Slaket Primary School", "P", "kdl", "Kean Svay", 11.5045, 105.0626, 0],
    ["03060102713", "7", "អនុវិទ្យាល័យ អង្គរ", "Angkor Secondary School", "S", "kcm", "Kampong Siem", 12.0015, 105.4428, 0],
    ["08011602902", "2", "វិទ្យាល័យ ព្រែកស្លែង", "Prek Sleng High School", "H", "kdl", "Kandal Stung", 11.3771, 104.8641, 0],
    ["08012201703", "2", "អនុវិទ្យាល័យ សៀមរាប", "Siemreap Secondary School", "S", "kdl", "Kandal Stung", 11.3996, 104.8638, 0],
    ["02060306031", "5", "សាលាបឋមសិក្សា កាឡោមភ្លុក + វិទ្យាល័យ កាឡោមភ្លុក", "Kalom Phlouk Primary School + Kalom Phlouk High School", "PH", "btb", "Maung Russey", 12.7127, 103.5496, 0],
    ["18021203025", "3", "សាលាបឋមសិក្សា ព្រែកសង្កែ", "Prek Sangke Primary School", "P", "shv", "Prey Nup", 10.6446, 103.9134, 0],
    ["03030609019", "6", "សាលាបឋមសិក្សា ហ៊ុន សែន សំពងជ័យ + វិទ្យាល័យ ហ៊ុន សែន សំពងជ័យ", "Hun Sen Samporng Chey Primary School + Hun Sen Samporng Chey High School", "PH", "kcm", "Cheung Prey", 12.1871, 105.1265, 0],
    ["21080206007", "2", "សាលាបឋមសិក្សា អង្គមេត្រី + អនុវិទ្យាល័យ អង្គមេត្រី", "Ang Metrei Primary School + Ang Metrei Secondary School", "PS", "tko", "Daunkeo", 11.0373, 104.7604, 0],
    ["12130201903", "1", "វិទ្យាល័យ ព្រះយុគន្ធរ", "Preah Yukunthor High School", "H", "pnh", "Boeng Keng Kang", 11.5553, 104.9206, 0],
    ["20070306010", "1", "សាលាបឋមសិក្សា ម៉ឹង សំផន", "Moeung Samphan Primary School", "P", "svr", "Svay Teap", 11.036, 105.9355, 0],
    ["20060105901", "1", "វិទ្យាល័យ ស្វាយរៀង", "Svay Rieng High School", "H", "svr", "Svay Rieng", 11.0883, 105.8037, 0],
    ["06030902901", "6", "វិទ្យាល័យ កំពង់ធំ", "Kampong Thom High School", "H", "kth", "Stung Sen", 12.73, 104.8919, 0],
    ["25100805901", "7", "វិទ្យាល័យ ប៊ុន រ៉ានី ហ៊ុន សែន មេមត់", "Bun Rany Hun Sen Memot High School", "H", "tbk", "Memot", 11.829, 106.1726, 0],
    ["02060107701", "5", "អនុវិទ្យាល័យ មោងឫស្សី + វិទ្យាល័យ មោងឫស្សី", "Maung Russey Secondary School + Maung Russey High School", "SH", "btb", "Maung Russey", 12.7827, 103.4426, 0],
    ["06010801705", "6", "អនុវិទ្យាល័យ ហ៊ុនសែន ទួលដំណាក់", "Hun Sen Tuol Damnak Secondary School", "S", "kth", "Baray", 12.4494, 105.1063, 0],
    ["21100601018", "2", "សាលាបឋមសិក្សា ព្រៃសណ្ដែក", "Prey Sandek Primary School", "P", "tko", "Traing", 10.8988, 104.784, 0],
    ["08020302901", "1", "វិទ្យាល័យ ជ័យវរ្ម័នទី៧", "Jayavarman 7 High School", "H", "kdl", "Kean Svay", 11.4987, 105.0848, 0],
    ["14030701053", "1", "សាលាបឋមសិក្សា ទួលរកា + វិទ្យាល័យ ប៊ុន រ៉ានី ហ៊ុន សែន កំពង់ត្របែក", "Tuol Roka Primary School + Bun Rany Hun Sen Kampong Trabek High School", "PH", "pvg", "Kampong Trabek", 11.1467, 105.4702, 0],
    ["03130317905", "7", "វិទ្យាល័យ ហ៊ុន សែន ព្រៃទទឹង", "Hun Sen Prey Toteung High School", "H", "kcm", "Prey Chhor", 12.058, 105.2515, 0],
    ["14080102902", "8", "វិទ្យាល័យ ហ៊ុន សែន កំពង់ពពិល", "Hun Sen Kampong Popil High School", "H", "pvg", "Pearaing", 11.6561, 105.1391, 0],
    ["21020104901", "2", "វិទ្យាល័យ ប៊ុនរ៉ានីហ៊ុនសែនបាទី", "Bun Rany Hun Sen Bati High School", "H", "tko", "Bati", 11.2354, 104.8092, 0],
    ["04050601903", "5", "វិទ្យាល័យ ចំណេះទូទៅ និងបច្ចេកទេសព្រះបាទសម្ដេចព្រះបរមនាថ នរោត្ដម សីហមុនី", "Preah Bat Samdech Preah Boromneath Norodom Sihamoni General and Technical High School", "H", "kch", "Kampong Tralach", 11.9424, 104.7153, 0],
    ["04061104029", "53", "សាលាបឋមសិក្សា គីរីសុវណ្ណវង្ស + អនុវិទ្យាល័យ គិរីសុវណ្ណវង្ស", "Kiri Sovann Vong Primary School + Kiri Sovann Vong Secondary School", "PS", "kch", "Rolea Pa-ir", 12.2301, 104.6423, 0],
    ["14020601901", "8", "វិទ្យាល័យ ហ៊ុន សែន កំចាយមារ", "Kamchay Mear High School", "H", "pvg", "Kamchay Mear", 11.5696, 105.6558, 0],
    ["03130820901", "7", "វិទ្យាល័យ នរណឫទ្ធិ គន្ធបុប្ផា", "Norodom Ranariddh Kunthakbopha High School", "H", "kcm", "Prey Chhor", 12.0551, 105.2789, 0],
    ["14090501018", "1", "សាលាបឋមសិក្សា ព្រះជីវ៍ធំ", "Preah Chi Thom Primary School", "P", "pvg", "Preah Sdech", 11.2186, 105.346, 0],
    ["08021103036", "1", "សាលាបឋមសិក្សា សំរោងធំ + វិទ្យាល័យ សាន់នីវូសំរោងធំ", "Samrong Thom Primary School + Sun Niwu Samrong Thom High School", "PH", "kdl", "Kean Svay", 11.4178, 105.2162, 0],
    ["03010102901", "6", "វិទ្យាល័យ ហ៊ុន សែន បាធាយ", "Hun Sen Batheay High School", "H", "kcm", "Batheay", 11.9866, 104.9417, 0],
    ["14020407016", "8", "សាលាបឋមសិក្សា ក្របៅចាស់", "Krabao Chas Primary School", "P", "pvg", "Kamchay Mear", 11.6254, 105.7584, 0],
    ["06091409903", "6", "វិទ្យាល័យ ហ៊ុន សែន តាំងគោក", "Hun Sen Taing Kauk High School", "H", "kth", "Taing Kauk", 12.2347, 105.124, 0],
    ["21100309902", "2", "វិទ្យាល័យ វីទ្យាល័យ សុខ អាន ថ្នល់បំបែក", "Sok An Thnal Bambek High School", "H", "tko", "Traing", 10.8101, 104.8072, 0],
    ["17040312901", "6", "វិទ្យាល័យ កំពង់ក្តី", "Kampong Kdei High School", "H", "srp", "Chi Kreng", 13.1059, 104.3602, 0],
    ["08091003905", "5", "វិទ្យាល័យ ហ៊ុន សែន ព្រែកតាទែន", "Hun Sen Prek Ta Ten High School", "H", "kdl", "Ponhea Leu", 11.7387, 104.8289, 0],
    ["14100204005", "8", "សាលាបឋមសិក្សា ស្វាយបូព្រឹក្ស", "Svay Bo Preuk Primary School", "P", "pvg", "Svay Antor", 11.5867, 105.4697, 0],
    ["17070512014", "6", "សាលាបឋមសិក្សា សម្តេចក្រុមព្រះនរោត្តមរណឫទ្ធិ", "Samdech Krom Preah Norodom Ranariddh Primary School", "P", "srp", "Puok", 13.4299, 103.749, 0],
    ["08020102706", "1", "អនុវិទ្យាល័យ បន្ទាយដែក", "Banteay Dek Secondary School", "S", "kdl", "Kean Svay", 11.4674, 105.145, 0],
    ["12090523040", "4", "សាលាបឋមសិក្សា អូដឹម", "O Deum Primary School", "P", "pnh", "Po Senchey", 11.5298, 104.8032, 0],
    ["08120902018", "21B", "សាលាបឋមសិក្សា ព្រែកជ្រៃ + អនុវិទ្យាល័យ ព្រែកជ្រៃ", "Prek Chrey Primary School + Prek Chrey Secondary School", "PS", "kdl", "Sampeuv Poun", 10.967, 105.1042, 0],
    ["17101202045", "6", "សាលាបឋមសិក្សា សៀងណាំសណ្តាន់", "Sieng Nam Sandann Primary School", "P", "srp", "Siemreap", 13.397, 103.8012, 0],
    ["18020404006", "4", "សាលាបឋមសិក្សា ហ៊ុន សែន ត្រពាំងគា", "Hun Sen Trapaing Kea Primary School", "P", "shv", "Prey Nup", 10.7819, 103.807, 0],
    ["17100209008", "6", "សាលាបឋមសិក្សា គោកប៉ាទ្រី", "Kauk Patry Primary School", "P", "srp", "Siemreap", 13.378, 103.8321, 0],
    ["08070304901", "6", "វិទ្យាល័យ សម្តេចអគ្គមហាធម្មពោធិសាល ជា ស៊ីម ព្រែកអញ្ចាញ", "Chea Sim Prek Anhchanh High School", "H", "kdl", "Muk Kampoul", 11.7386, 104.9786, 0],
    ["21070722023", "2", "សាលាបឋមសិក្សា ប៊ុនរ៉ានី ហ៊ុនសែន នាងខ្មៅ", "Bun Rany Hun Sen Neang Khmao Primary School", "P", "tko", "Samrong", 11.1944, 104.7845, 0],
    ["17101203046", "6", "សាលាបឋមសិក្សា ជ័យ", "Chey Primary School", "P", "srp", "Siemreap", 13.4082, 103.783, 0],
    ["17070501011", "6", "សាលាបឋមសិក្សា ខ្នាត + អនុវិទ្យាល័យ ខ្នាត", "Khnat Primary School + Khnat Secondary School", "PS", "srp", "Puok", 13.4184, 103.7677, 0],
    ["21040202005", "2", "សាលាបឋមសិក្សា សុខ អាន ទន្លាប់", "Sok An Tunloap Primary School", "P", "tko", "Kirivong", 10.6458, 104.874, 0],
    ["04050503024", "5", "សាលាបឋមសិក្សា ផ្សារត្រាច", "Phsar Trach Primary School", "P", "kch", "Kampong Tralach", 11.8453, 104.7232, 0],
    ["12120504703", "5", "អនុវិទ្យាល័យ ព្រែកព្នៅ", "Prek Pneuv Secondary School", "S", "pnh", "Prek Pnov", 11.6599, 104.8629, 0],
    ["12111001023", "1", "សាលាបឋមសិក្សា ព្រែកឯង", "Prek Eng Primary School", "P", "pnh", "Chbar Ampov", 11.5331, 104.9842, 0],
    ["25160601021", "7", "សាលាបឋមសិក្សា ទួលវិហារ", "Tuol Vihear Primary School", "P", "tbk", "Tbaung Khmum", 11.9568, 105.5314, 0],
    ["17100209708", "6", "អនុវិទ្យាល័យ សម្តេចតេជោ ហ៊ុន សែន គ្រួស", "Hun Sen Kruos Secondary School", "S", "srp", "Siemreap", 13.3728, 103.8405, 0],
    ["18060303003", "4", "សាលាបឋមសិក្សា មិត្តភាពព្រះសីហនុ ជាំង ស៊ូ + អនុវិទ្យាល័យ បិតត្រាងមិត្តភាពព្រះសីហនុជាំងស៊ូ", "Bet Trang Primary School + Bet Trang Secondary School", "PS", "shv", "Kampong Sorm", 10.6019, 103.6232, 0],
    ["08031305034", "8", "សាលាបឋមសិក្សា ព្រៃធំ", "Prey Thom Primary School", "P", "kdl", "Khsach Kandal", 11.6677, 105.08, 0],
    ["07080401007", "3", "សាលាបឋមសិក្សា ហ៊ុន សែន១មករា", "Hun Sen 1 Makara Primary School", "P", "kpt", "Kampot", 10.612, 104.1719, 0],
    ["12061203002", "5", "សាលាបឋមសិក្សា តេជោហ៊ុនសែនច្រាំងចម្រេះ", "Techo Hun Sen Chraing Chamres Primary School", "P", "pnh", "Russey Keo", 11.6339, 104.8975, 0],
    ["12080309903", "4", "វិទ្យាល័យ ហ៊ុនសែនបូរី១០០ខ្នង", "Hun Sen Borey 100 Khnang High School", "H", "pnh", "Sen Sok", 11.5629, 104.8679, 0],
    ["12031002007", "5", "សាលាបឋមសិក្សា កូលាបទី១", "Kolap 1 Primary School", "P", "pnh", "Daun Penh", 11.5858, 104.919, 1],
    ["08110202002", "2", "សាលាបឋមសិក្សា ហ៊ុន សែន ព្រែកឬស្សី", "Samdech Hun Sen Prek Russey Primary School", "P", "kdl", "Takhmao", 11.469, 104.936, 0],
    ["02060806038", "5", "សាលាបឋមសិក្សា ស្ទឹងចក", "Stung Chak Primary School", "P", "btb", "Maung Russey", 12.8537, 103.3902, 0],
    ["08031401038", "8", "សាលាបឋមសិក្សា សាកាម៉ូតុព្រៃបាំង", "Prey Baing Primary School", "P", "kdl", "Khsach Kandal", 11.6732, 105.1125, 0],
    ["17101002034", "6", "សាលាបឋមសិក្សា ភូមិថ្នល់", "Phoum Thnal Primary School", "P", "srp", "Siemreap", 13.3869, 103.8175, 1],
    ["12020710020", "3", "សាលាបឋមសិក្សា ត្រពាំងសាលា + អនុវិទ្យាល័យ ត្រពាំងសាលា", "Trapaing Sala Primary School + Trapaing Sala Secondary School", "PS", "pnh", "Dangkor", 11.4953, 104.8359, 0],
    ["12120504012", "5", "សាលាបឋមសិក្សា ព្រែកព្នៅ", "Prek Phnov Primary School", "P", "pnh", "Prek Pnov", 11.6585, 104.8638, 0],
    ["12110501008", "1", "សាលាបឋមសិក្សា ច្បារអំពៅ១", "Chbar Ampeuv 1 Primary School", "P", "pnh", "Chbar Ampov", 11.5318, 104.9374, 0],
    ["12120601014", "5", "សាលាបឋមសិក្សា វត្តគ្រួស", "Wat Kruos Primary School", "P", "pnh", "Prek Pneuv", 11.7024, 104.8391, 0],
    ["08110401902", "2", "វិទ្យាល័យ ហ៊ុន សែន សេរីភាព", "Hun Sen Serei Pheap High School", "H", "kdl", "Takhmao", 11.4814, 104.9465, 0],
    ["17070102039", "6", "សាលាបឋមសិក្សា សសរស្ដម្ភ", "Sasarsdam Primary School", "P", "srp", "Puok", 13.5027, 103.6128, 0],
    ["05020311009", "4", "សាលាបឋមសិក្សា រកាធំ", "Roka Thom Primary School", "P", "ksp", "Chbar Morn", 11.4677, 104.5326, 1],
    ["15040102902", "55", "វិទ្យាល័យ ហ៊ុន សែន បាក់ចិញ្ចៀន", "Hun Sen Bak Chenhchean High School", "H", "pst", "Phnom Kravanh", 12.4594, 103.785, 0],
    ["14130304902", "11", "វិទ្យាល័យ ហ៊ុនសែន កំពង់លាវ", "Hun Sen Kampong Leav High School", "H", "pvg", "Prey Veng", 11.4971, 105.3392, 0],
    ["15030311902", "5", "វិទ្យាល័យ ហ៊ុនសែន ១០មករាបឹងកន្ទួត", "Hun Sen 10 Makara Bengkhon Thuot High School", "H", "pst", "Krakor", 12.5277, 104.0807, 0],
    ["12090520901", "4", "វិទ្យាល័យ ចំណេះទូទៅនិងបច្ចេកទេសហ៊ុនសែនជម្ពូវ័ន", "Hun Sen Chumpou Voan High School", "H", "pnh", "Po Senchey", 11.533, 104.8206, 1],
    ["21090707902", "3", "វិទ្យាល័យ សុខអាន១ឧសភា", "1 Ousaphea High School", "H", "tko", "Tramkak", 11.0284, 104.675, 0],
    ["24020411058", "58", "សាលាបឋមសិក្សា តាមន្តសែនជ័យ", "Ta Mun Sen Chey Primary School", "P", "omc", "Banteay Ampil", 14.327, 103.2664, 0],
    ["14070501901", "11", "វិទ្យាល័យ ហ៊ុន សែន ពាមរក៍", "Hun Sen Peam Ro High School", "H", "pvg", "Peam Ror", 11.3092, 105.2813, 0],
    ["01080706027", "56", "សាលាបឋមសិក្សា ទ្រាស + អនុវិទ្យាល័យ ហ៊ុនសែនទ្រាស", "Treas Primary School + Hun Sen Treas Secondary School", "PS", "bmc", "Svay Chek", 13.8518, 102.9966, 0],
    ["05051017904", "44", "វិទ្យាល័យ វាលពង់", "Veal Pong High School", "H", "ksp", "Oudong Mea Chey", 11.7764, 104.6605, 0],
    ["08110403901", "21", "វិទ្យាល័យ ហ៊ុន សែន តាខ្មៅ", "Hun Sen Takhmao High School", "H", "kdl", "Takhmao", 11.4668, 104.9527, 0],
    ["08100802901", "21", "វិទ្យាល័យ ហ៊ុន សែន ស្អាង", "Hun Sen Sa-ang High School", "H", "kdl", "Sa-ang", 11.3578, 105.0077, 0],
    ["21040202901", "2", "វិទ្យាល័យ សុខ អាន ទន្លាប់", "SOK AN Tunloap High School", "H", "tko", "Kirivong", 10.6418, 104.8766, 1],
    ["15010505902", "5", "វិទ្យាល័យ អូរតាប៉ោង", "O Ta Pong High School", "H", "pst", "Bakan", 12.6575, 103.6771, 0],
    ["14090701901", "1", "វិទ្យាល័យ ហ៊ុន សែន តាគោក", "Hun Sen Ta Kauk High School", "H", "pvg", "Preah Sdech", 11.1839, 105.3888, 0],
    ["20060702902", "1", "វិទ្យាល័យ ហ៊ុន សែន ចេក", "Hun Sen Chek High School", "H", "svr", "Svay Rieng", 11.0954, 105.779, 0],
    ["24020202014", "56", "សាលាបឋមសិក្សា ទទឹងថ្ងៃ", "Toteung Thgnai Primary School", "P", "omc", "Banteay Ampil", 14.1374, 103.3297, 0],
    ["01050202004", "5", "សាលាបឋមសិក្សា វាំងមួង", "Vaing Muong Primary School", "P", "bmc", "O Chreuv", 13.6077, 102.7757, 0],
    ["24020115026", "56", "សាលាបឋមសិក្សា គោកឪឡោក + អនុវិទ្យាល័យ គោកឪឡោក", "Kauk Euvloak Primary School + Kauk Euvloak Secondary School", "PS", "omc", "Banteay Ampil", 14.1326, 103.1583, 0],
    ["01100107006", "5", "សាលាបឋមសិក្សា ស្រះត្រាច", "Sras Trach Primary School", "P", "bmc", "Poipet", 13.6145, 102.7481, 0],
    ["01100106005", "5", "សាលាបឋមសិក្សា និមិត្ត២", "Nimith 2 Primary School", "P", "bmc", "Poipet", 13.6114, 102.7609, 0],
    ["01060401017", "56", "សាលាបឋមសិក្សា ម្កាក់", "Makak Primary School", "P", "bmc", "Serei Sophoan", 13.6683, 102.9597, 0],
    ["12090520005", "4", "សាលាបឋមសិក្សា ជម្ពូវ័ន", "Chumpou Voan Primary School", "P", "pnh", "Po Senchey", 11.5324, 104.817, 1],
    ["05071502043", "4", "សាលាបឋមសិក្សា វល្លិស", "Vor Sar Primary School", "P", "ksp", "Samrong Torng", 11.4754, 104.5807, 0],
    ["08121002903", "21", "វិទ្យាល័យ ហ៊ុន សែនព្រែកស្ដី", "Prek Sdei High School", "H", "kdl", "Sampeuv Poun", 11.0987, 105.0564, 0],
    ["06030902025", "6", "សាលាបឋមសិក្សា អនុវត្ត ហ៊ុន សែន អាចារ្យលាក់", "Aknouwat Hun Sen Achar Leak Primary School", "P", "kth", "Stung Sen", 12.7299, 104.8918, 1],
    ["08041111024", "21", "សាលាបឋមសិក្សា វេឡុវ័ន", "Velovoan Primary School", "P", "kdl", "Koh Thom", 11.1125, 105.0565, 0],
    ["08041108901", "21", "វិទ្យាល័យ ហ៊ុន សែន កោះធំ", "Hun Sen Koh Thom High School", "H", "kdl", "Koh Thom", 11.1291, 105.0568, 0],
    ["05071501042", "4", "សាលាបឋមសិក្សា ចំបក់", "Chambak Primary School", "P", "ksp", "Samrong Torng", 11.4754, 104.5613, 0],
    ["09040101001", "48", "សាលាបឋមសិក្សា ទីរួមខេត្ត", "Tiruom Khet Primary School", "P", "kkg", "Khemrak Phoumin", 11.616, 102.9803, 0],
    ["03010901027", "6", "សាលាបឋមសិក្សា ភ្នំដិល", "Phnom Del Primary School", "P", "kcm", "Batheay", 11.8857, 104.9348, 1],
    ["01060505020", "6", "សាលាបឋមសិក្សា អូរអំបិល", "O Ambel Primary School", "P", "bmc", "Serei Sophoan", 13.5867, 102.9548, 1],
    ["01100110007", "5", "សាលាបឋមសិក្សា និមិត្តថ្មី + វិទ្យាល័យ និមិត្ដ", "Nimith Thmey Primary School + Nimith High School", "PH", "bmc", "Poipet", 13.6224, 102.7054, 0],
    ["08070403709", "6", "អនុវិទ្យាល័យ វត្តចាស់", "Wat Chas Secondary School", "S", "kdl", "Muk Kampoul", 11.8204, 104.9765, 0],
    ["02010605023", "57", "សាលាបឋមសិក្សា សម្តេចឳ សម្តេចម៉ែ ភ្នំសំពៅ + អនុវិទ្យាល័យ សម្តេចឪសម្តេចម៉ែភ្នំសំពៅ", "Samdech Euv-Me Phnom Sampeuv Primary School + Samdech Euv Samdech Me Phnom Sampov Secondary School", "PS", "btb", "Banan", 13.0294, 103.1016, 0],
    ["08110802904", "21A", "វិទ្យាល័យ សិត្បូ", "Setbo High School", "H", "kdl", "Takhmao", 11.4468, 105.0375, 0],
    ["05020312010", "4", "សាលាបឋមសិក្សា សន្តិភាព", "Santepheap Primary School", "P", "ksp", "Chbar Morn", 11.4699, 104.5386, 0],
    ["08041101902", "21", "វិទ្យាល័យ ប៊ុន រ់ានី ហ៊ុន សែន ព្រែកតាដួង", "Bun Rany Hun Sen Prek Ta Duong High School", "H", "kdl", "Koh Thom", 11.1714, 105.0599, 0],
    ["08020401902", "21B", "វិទ្យាល័យ ហ៊ុន សែន សិរីដីដុះ", "Hun Sen Serei Dei Dos High School", "H", "kdl", "Kean Svay", 11.4453, 105.0575, 0],
    ["25120617029", "7", "សាលាបឋមសិក្សា អំពុក", "Ampuk Primary School", "P", "tbk", "Ponhea Krek", 11.787, 105.9815, 0],
    ["25120618705", "7", "អនុវិទ្យាល័យ ជីពាំង", "Chipeang Secondary School", "S", "tbk", "Ponhea Krek", 11.7851, 106.0054, 0],
    ["12141912051", "4", "សាលាបឋមសិក្សា កន្ទោក", "Kantauk Primary School", "P", "pnh", "Kambol", 11.523, 104.7872, 0],
    ["05020110003", "4", "សាលាបឋមសិក្សា សំបួរ + អនុវិទ្យាល័យ ឆាយឆុប", "Sambour Primary School + Chhay Chhob Secondary School", "PS", "ksp", "Chbar Morn", 11.4592, 104.5075, 1],
    ["20070908024", "1", "សាលាបឋមសិក្សា សាមគ្គីរង្សី", "Samaki Raingsei Primary School", "P", "svr", "Svay Teap", 11.0538, 105.8863, 0],
    ["24040406008", "56", "សាលាបឋមសិក្សា ដូនកែនភ្នៀត", "Don Ken Phneat Primary School", "P", "omc", "Samrong", 14.1703, 103.5053, 0],
    ["08041101009", "21", "សាលាបឋមសិក្សា ហ៊ុន សែន ព្រែកតាដួង", "Hun Sen Prek Ta Duong Primary School", "P", "kdl", "Koh Thom", 11.172, 105.0599, 0],
    ["03150504006", "71C", "សាលាបឋមសិក្សា មេសរជ្រៃ", "Mesor Chrey Primary School", "P", "kcm", "Stung Trang", 12.2995, 105.4196, 0],
    ["06010212009", "6", "សាលាបឋមសិក្សា ត្រពាំងស្វាយ", "Trapaing Svay Primary School", "P", "kth", "Baray", 12.4862, 105.121, 0],
    ["12101005006", "6", "សាលាបឋមសិក្សា វត្តមង្គលសិរីគៀនឃ្លាំង", "Kean Khlaing Primary School", "P", "pnh", "Chroy Changvar", 11.6017, 104.9306, 0],
    ["08070903706", "6", "អនុវិទ្យាល័យ ប្ញស្សីជ្រោយ", "Russey Chroy Secondary School", "S", "kdl", "Muk Kampoul", 11.7851, 105.0049, 0],
    ["12100803015", "6", "សាលាបឋមសិក្សា អ្នកឩកញ៉ាមហាភក្តីហ៊ុន នាងបាក់ខែង", "Hun Neang Bak Kheng Primary School", "P", "pnh", "Chroy Changvar", 11.6709, 104.915, 0],
    ["03010102001", "6", "សាលាបឋមសិក្សា បាធាយ", "Batheay Primary School", "P", "kcm", "Batheay", 11.9912, 104.9428, 0],
    ["08091001030", "5", "សាលាបឋមសិក្សា ពោធិ័មង្គល", "Po Mongkol Primary School", "P", "kdl", "Ponhea Leu", 11.7203, 104.8362, 0],
    ["20080201005", "1", "សាលាបឋមសិក្សា ហ៊ុន សែនបាវិត", "Hun Sen Bavet Primary School", "P", "svr", "Bavet", 11.0612, 106.1252, 0],
    ["08091408047", "5", "សាលាបឋមសិក្សា ហ៊ុន សែន ចេតិយថ្មី", "Hun Sen Chedei Tmey Primary School", "P", "kdl", "Ponhea Leu", 11.8279, 104.7779, 0],
    ["18010101001", "4", "សាលាបឋមសិក្សា ចំការកៅស៊ូ", "Chamkar Caosou Primary School", "P", "shv", "Preah Sihanouk", 10.6247, 103.5569, 0],
    ["08091003012", "5", "សាលាបឋមសិក្សា ព្រែកតាទែន", "Prek Taten Primary School", "P", "kdl", "Ponhea Leu", 11.7382, 104.8292, 0],
    ["08090702009", "5", "សាលាបឋមសិក្សា ខាវ៉ាហ្គឹជិម៉ាសាហ៊ីរ៉ូ", "Kava Guichima Saro Primary School", "P", "kdl", "Ponhea Leu", 11.7755, 104.8245, 0],
    ["08070306009", "6", "សាលាបឋមសិក្សា កោះរកា", "Koh Roka Primary School", "P", "kdl", "Muk Kampoul", 11.7616, 105.0025, 0],
    ["14081003051", "8", "សាលាបឋមសិក្សា វៃវេទ + អនុវិទ្យាល័យ រាប", "Vey Vet Primary School + Reap Secondary School", "PS", "pvg", "Pearaing", 11.6628, 105.1913, 1],
    ["12120501013", "5", "សាលាបឋមសិក្សា ភូមិឌួង", "Phoum Duong Primary School", "P", "pnh", "Prek Pnov", 11.6751, 104.853, 0],
    ["08110703014", "21A", "សាលាបឋមសិក្សា ហ៊ុនសែន ស្វាយរលំ + អនុវិទ្យាល័យ ស្វាយរលំ", "Hun Sen Svay Rolum Primary School + Svay Rolum Secondary School", "PS", "kdl", "Takhmao", 11.4557, 104.9898, 0],
    ["12111203029", "1", "សាលាបឋមសិក្សា វាលស្បូវ", "Veal Sbov Primary School", "P", "pnh", "Chbar Ampov", 11.5344, 104.9763, 0],
    ["08090703027", "5", "សាលាបឋមសិក្សា ពាមសត្ថា", "peam satha Primary School", "P", "kdl", "Ponhea Leu", 11.7639, 104.8264, 0],
    ["03060102002", "7", "សាលាបឋមសិក្សា អង្គរ", "Angkor Primary School", "P", "kcm", "Kampong Siem", 12.0012, 105.4432, 0],
    ["24020403901", "56", "វិទ្យាល័យ បន្ទាយអំពិល", "Banteay Ampil High School", "H", "omc", "Banteay Ampil", 14.1615, 103.2825, 0],
    ["03020301008", "71C", "សាលាបឋមសិក្សា ស្ពឺ (ក)", "Speu A Primary School", "P", "kcm", "Chamkar Leu", 12.3276, 105.3327, 1],
    ["24030204004", "68", "សាលាបឋមសិក្សា ហ៊ុនសែនព្រៃធំ", "Hun Sen Prey Thom Primary School", "P", "omc", "Chong Kal", 13.9405, 103.5675, 0],
    ["01080302709", "56", "អនុវិទ្យាល័យ កកោះ", "Kakoh Secondary School", "S", "bmc", "Svay Chek", 13.7436, 102.9624, 0],
    ["15060201003", "10", "សាលាបឋមសិក្សា ហ៊ុនសែនប្រម៉ោយ", "Pramoy Primary School", "P", "pst", "Veal Veng", 12.3041, 103.1018, 0],
    ["01080305031", "56", "សាលាបឋមសិក្សា ខ្លែងពណ៌", "Khleng Por Primary School", "P", "bmc", "Svay Chek", 13.7124, 102.9611, 0],
    ["20080509012", "1", "សាលាបឋមសិក្សា ជីភូ", "Chi Phou Primary School", "P", "svr", "Bavet", 11.0382, 106.0077, 0],
    ["08121205025", "21", "សាលាបឋមសិក្សា កំពង់ថ្កុល", "Kampong Thkol Primary School", "P", "kdl", "Sampeuv Poun", 10.9924, 105.0555, 0],
    ["13080201902", "62", "វិទ្យាល័យ ហ៊ុន សែន ហ្មសែត", "Hun Sen Morset High School", "H", "pvh", "Preah Vihear", 13.7415, 104.9781, 0],
    ["08070405702", "6", "អនុវិទ្យាល័យ ព្រែកដំបង", "Samdech Krom Preah Prek Dam Secondary School", "S", "kdl", "Muk Kampoul", 11.7936, 104.984, 0],
    ["16050107006", "76", "សាលាបឋមសិក្សា ជយ័ឧត្តម", "Chey Oudom Primary School", "P", "rtk", "Lumphat", 13.4892, 106.981, 0],
    ["08020401042", "21B", "សាលាបឋមសិក្សា ហេងសំរិន សិរីដីដុះ", "Heng Samrin Serey Dey Dos Primary School", "P", "kdl", "Kean Svay", 11.4361, 105.0613, 0],
    ["08110901020", "21A", "សាលាបឋមសិក្សា វឌ្ឍនៈឈូងលាភ + សាលាបឋមសិក្សា កោះរំដួល + វិទ្យាល័យ វឌ្ឍនៈឈូងលាភ", "Vathanak Chhoung Leap Primary School + Kosh Romdoul Primary School + Vattanac Chhoungleap High School", "PH", "kdl", "Takhmao", 11.4017, 105.0076, 1],
    ["17140309020", "67", "សាលាបឋមសិក្សា ខ្នារផ្ទោល", "Khnar Phtaul Primary School", "P", "srp", "Varin", 13.7598, 104.0371, 0],
    ["03060905019", "7", "សាលាបឋមសិក្សា អង្គួញដី", "Angkuonh Dei Primary School", "P", "kcm", "Kampong Siem", 12.0427, 105.3908, 0],
    ["03020507031", "71C", "សាលាបឋមសិក្សា ស្ពឺ", "Speu Primary School", "P", "kcm", "Chamkar Leu", 12.3276, 105.3327, 1],
    ["24020419060", "58", "សាលាបឋមសិក្សា ហនុមាន", "Hanuman Primary School", "P", "omc", "Banteay Ampil", 14.34, 103.3161, 0],
    ["08041104022", "21", "សាលាបឋមសិក្សា ហ៊ុនសែនកំពង់សំបួរ", "Hun Sen Kompong Sambour Primary School", "P", "kdl", "Koh Thom", 11.1535, 105.0621, 0],
    ["08020802025", "1", "សាលាបឋមសិក្សា រស្មីសាមគ្គីភូមិធំ", "Rasmey Samaki Phoum Thom Primary School", "P", "kdl", "Kean Svay", 11.5111, 105.0375, 0],
    ["05050703024", "44", "សាលាបឋមសិក្សា ព្រះស្រែ", "Preah Sre Primary School", "P", "ksp", "Oudong Mea Chey", 11.8072, 104.7267, 0],
    ["25160602022", "7", "សាលាបឋមសិក្សា អង្គនារាម", "Ang Naram Primary School", "P", "tbk", "Tbaung Khmum", 11.9424, 105.5478, 0],
    ["02060208016", "5", "សាលាបឋមសិក្សា គារ", "Kear Primary School", "P", "btb", "Maung Russey", 12.772, 103.4507, 1],
    ["12110802901", "1", "វិទ្យាល័យ សម្ដេច ហ៊ុន សែន ប៊ុន រ៉ានី ច្បារអំពៅ", "Samdech Hun Sen Bun Rany Chbar Ampeuv High School", "H", "pnh", "Chbar Ampeuv", 11.5311, 104.9479, 1],
    ["08121009019", "21", "សាលាបឋមសិក្សា ពោធិរាម្មា", "Po Reamea Primary School", "P", "kdl", "Sampeuv Poun", 11.0462, 105.064, 0],
    ["08101506040", "21B", "សាលាបឋមសិក្សា ហ៊ុន សែន ស្លាកេតុ + វិទ្យាល័យ សម្ដេចតេជោ ហ៊ុន សែន ត្រើយស្លា", "Hun Sen Slaket Primary School + Samdech Techo Hun Sen Treuy Sla High School", "PH", "kdl", "Sa-ang", 11.3317, 105.0542, 1],
    ["09050107008", "48", "សាលាបឋមសិក្សា ហ៊ុន សែន ចាំយាម + វិទ្យាល័យ ហ៊ុន សែន ចាំយាម", "Hun Sen Cham Yeam Primary School + Cham Yeam High School", "PH", "kkg", "Mondul Seima", 11.6436, 102.9236, 0],
    ["08120108001", "21B", "សាលាបឋមសិក្សា សំរោងអណ្ដែត", "Samrong Andet Primary School", "P", "kdl", "Sampeuv Poun", 10.9851, 105.0666, 0],
    ["08101402035", "21B", "សាលាបឋមសិក្សា តាលុន + អនុវិទ្យាល័យ តាលន់", "Ta Lun Primary School + Ta Lun Secondary School", "PS", "kdl", "Sa-ang", 11.2902, 105.0461, 0],
    ["01060403018", "56", "សាលាបឋមសិក្សា តាម៉ា", "Ta Mar Primary School", "P", "bmc", "Serei Sophoan", 13.685, 102.9614, 0],
    ["08110802017", "21A", "សាលាបឋមសិក្សា ហ៊ុនសែន សិត្បូ", "Hun Sen Setbo Primary School", "P", "kdl", "Takhmao", 11.4476, 105.037, 0],
    ["08020103003", "1", "សាលាបឋមសិក្សា ពោធិព្រឹក្ស", "Po Preuk Primary School", "P", "kdl", "Kean Svay", 11.4574, 105.1593, 0],
    ["08100805022", "21", "សាលាបឋមសិក្សា ហ៊ុន សែន ស្វាយតានី", "Hun Sen Svay Ta Ny Primary School", "P", "kdl", "Sa-ang", 11.3473, 105.0175, 0],
    ["08020201047", "21B", "សាលាបឋមសិក្សា បឋមប្ញស្សីស្រុក + អនុវិទ្យាល័យ ឫស្សីស្រុក", "Russey Srok Primary School + Russey Srok Secondary School", "PS", "kdl", "Kean Svay", 11.4686, 105.03, 0],
    ["08091315017", "51", "សាលាបឋមសិក្សា ដំណាកើព្រីង + អនុវិទ្យាល័យ ដំណាក់ព្រីង", "Damnak Pring Primary School + Damnak Pring Secondary School", "PS", "kdl", "Ponhea Leu", 11.764, 104.7382, 0],
    ["08071104025", "6", "សាលាបឋមសិក្សា កំពង់ប្រាសាទ + អនុវិទ្យាល័យ កំពង់ប្រាសាទ", "Kampong Prasat Primary School + Kampong Brasat Secondary School", "PS", "kdl", "Muk Kampoul", 11.8571, 104.9619, 0],
    ["24020322063", "58", "សាលាបឋមសិក្សា សែនមនោរម្យ 1 និង 2", "Senmonorom 1 + 2 Primary School", "P", "omc", "Banteay Ampil", 14.3381, 103.3689, 0],
    ["08110801016", "21A", "សាលាបឋមសិក្សា ហ៊ុន សែន ព្រែកតាព្រីង", "Hun Sen Prek Ta Pring Primary School", "P", "kdl", "Takhmao", 11.4579, 105.0238, 0],
    ["07061401029", "33", "សាលាបឋមសិក្សា ភូមិថ្កូវ", "Thkov Primary School", "P", "kpt", "Kampong Trach", 10.4319, 104.4498, 0],
    ["12110902017", "1", "សាលាបឋមសិក្សា យកបាត្រ", "Yok Bat Primary School", "P", "pnh", "Chbar Ampov", 11.5214, 105.0226, 0],
    ["08101508039", "21B", "សាលាបឋមសិក្សា ហ៊ុនសែន ប៊ុនរ៉ានី កេតុឧត្ដម", "Hun Sen Bun Rany Ket Oudom Primary School", "P", "kdl", "Sa-ang", 11.319, 105.0623, 0],
    ["12100804016", "6", "សាលាបឋមសិក្សា ខ្ទរ", "Khtor Primary School", "P", "pnh", "Chroy Changvar", 11.6431, 104.9175, 0],
    ["08110702013", "21A", "សាលាបឋមសិក្សា តាម៉ាកុរស្មីសាមគ្គី", "Rasmey Samaki Primary School", "P", "kdl", "Takhmao", 11.4591, 104.9807, 0],
    ["01070604032", "56", "សាលាបឋមសិក្សា ហ៊ុនសែនឯកភាព", "Samdech Hun Sen Ekapheap Primary School", "P", "bmc", "Thmar Puok", 13.9312, 103.0482, 1],
    ["05070618015", "41", "សាលាបឋមសិក្សា អង្គមេត្រី", "Ang Metrei Primary School", "P", "ksp", "Samrong Torng", 11.427, 104.654, 1],
    ["24040311021", "68", "សាលាបឋមសិក្សា ចំប៉ាសុខ", "Champa Sok Primary School", "P", "omc", "Samrong", 14.2777, 103.6039, 0],
    ["08100708903", "21", "វិទ្យាល័យ សម្តេចតេជោ ហ៊ុន សែន ព្រែកអំបិល", "Samdech Techo Hun Sen Prek Ambel High School", "H", "kdl", "Sa-ang", 11.2409, 105.0246, 0],
    ["01070512047", "58", "សាលាបឋមសិក្សា ថ្មរមៀល", "Thmar Romeal Primary School", "P", "bmc", "Thmar Puok", 14.1977, 102.9937, 0],
    ["24040303003", "68", "សាលាបឋមសិក្សា ថ្នល់បត់", "Thnal Bat Primary School", "P", "omc", "Samrong", 14.2354, 103.5647, 0],
    ["17120103001", "68", "សាលាបឋមសិក្សា ត្រុំ", "Trom Primary School", "P", "srp", "Srey Snam", 13.8592, 103.5234, 0],
    ["02070102901", "57", "វិទ្យាល័យ ស្តៅសន្តិភាព", "Sdao Santepheap High School", "H", "btb", "Ratanak Mondul", 12.904, 102.9835, 0],
    ["24040308015", "68", "សាលាបឋមសិក្សា គីរីវ័ន្ត", "Kiri Voan Primary School", "P", "omc", "Samrong", 14.2993, 103.6233, 0],
    ["13030602902", "62", "វិទ្យាល័យ ស្រអែម", "Sra-em High School", "H", "pvh", "Choam Ksan", 14.239, 104.7434, 0],
    ["01080504703", "56", "អនុវិទ្យាល័យ ហ៊ុនសែន តាបែន", "Hun Sen Ta Ben Secondary School", "S", "bmc", "Svay Chek", 13.7622, 102.959, 0],
    ["01060204011", "56", "សាលាបឋមសិក្សា ពង្រ", "Pongror Primary School", "P", "bmc", "Serei Sophoan", 13.6212, 102.9629, 0],
    ["02010709030", "57", "សាលាបឋមសិក្សា រំជៃ", "Rumchey Primary School", "P", "btb", "Banan", 12.9319, 103.0143, 0],
    ["08080813012", "41", "សាលាបឋមសិក្សា ព្រៃទទឺង", "Prey Totung Primary School", "P", "kdl", "Ang Snuol", 11.4787, 104.6621, 0],
    ["14130403022", "11", "សាលាបឋមសិក្សា តាកោ", "Ta Koa Primary School", "P", "pvg", "Prey Veng", 11.5233, 105.3604, 0],
    ["08100702015", "21", "សាលាបឋមសិក្សា ព្រែកអំបិល", "Prek Ambel Primary School", "P", "kdl", "Sa-ang", 11.2397, 105.0252, 0],
    ["01070215028", "58", "សាលាបឋមសិក្សា សាមគ្គីភ្នំឆ័ត្រ", "Samaki Phnom Chhat Primary School", "P", "bmc", "Thmar Puok", 13.9525, 102.8307, 0],
    ["08101201030", "21B", "សាលាបឋមសិក្សា ហ៊ុន សែន ឫស្សីជ្រោយ", "Hun Sen Russey Chroy Primary School", "P", "kdl", "Sa-ang", 11.4094, 105.036, 0],
    ["24020117028", "56", "សាលាបឋមសិក្សា ត្បែង", "Tbeng Primary School", "P", "omc", "Banteay Ampil", 14.1064, 103.149, 0],
    ["08101605043", "21", "សាលាបឋមសិក្សា ហ៊ុន សែន មង្គលវ័ន្ត", "Hun Sen Mongkol Voan Primary School", "P", "kdl", "Sa-ang", 11.3056, 105.0349, 0],
    ["08100801021", "21", "សាលាបឋមសិក្សា ហ៊ុន សែន ព្រែកគយ", "Hun Sen Prek Koy Primary School", "P", "kdl", "Sa-ang", 11.3654, 105.0046, 0],
    ["08100103701", "21B", "អនុវិទ្យាល័យ ខ្ពប", "Khporb Secondary School", "S", "kdl", "Sa-ang", 11.258, 105.0348, 0],
    ["21070201004", "3", "សាលាបឋមសិក្សា អង្គគោល", "Angkaul Primary School", "P", "tko", "Samrong", 11.0923, 104.6852, 1],
    ["14070101002", "11", "សាលាបឋមសិក្សា ពន្លៃ", "Ponley Primary School", "P", "pvg", "Peam Ror", 11.359, 105.3218, 0],
    ["14070602017", "11", "សាលាបឋមសិក្សា ប៊ុនរ៉ានីហ៊ុនសែនឧត្តមសមាគម", "Bun Rany Hun Sen Oudom Sakmakum Primary School", "P", "pvg", "Peam Ror", 11.2667, 105.2846, 0],
    ["24040404902", "68", "វិទ្យាល័យ តេជោសែន សំរោង", "Decho Sen Samrong High School", "H", "omc", "Samrong", 14.1887, 103.5214, 0],
    ["08121201034", "21", "សាលាបឋមសិក្សា ក្បាលកោះ", "Kbal Koh Primary School", "P", "kdl", "Sampeuv Poun", 11.0309, 105.0594, 0],
    ["08101207031", "21B", "សាលាបឋមសិក្សា ហ៊ុន សែន បារ៉ែនលើ", "Hun Sen Baren Leu Primary School", "P", "kdl", "Sa-ang", 11.3803, 105.007, 0],
    ["08091303044", "51", "សាលាបឋមសិក្សា ប៊ូយ៉ុងស្ពានទំលាប់", "Booyoung Spean Tom Lorb Primary School", "P", "kdl", "Ponhea Leu", 11.6997, 104.7102, 0],
    ["08020402007", "21B", "សាលាបឋមសិក្សា កំពង់ស្វាយ", "Kampong Svay Primary School", "P", "kdl", "Kean Svay", 11.424, 105.0544, 0],
    ["08100301008", "21", "សាលាបឋមសិក្សា ហ៊ុន សែន ចុងកោះ", "Hun Sen Chong Koh Primary School", "P", "kdl", "Sa-ang", 11.2916, 105.0362, 0],
    ["08100703016", "21", "សាលាបឋមសិក្សា សំប៉ានលើ", "Sampan Leu Primary School", "P", "kdl", "Sa-ang", 11.2203, 105.0324, 0],
    ["08020203010", "21B", "សាលាបឋមសិក្សា ព្រែកស្វាយ", "Prek Svay Primary School", "P", "kdl", "Kean Svay", 11.4502, 105.0535, 0],
    ["08101204053", "21B", "សាលាបឋមសិក្សា ព្រែកតាសៅ", "Prek Ta Sao Primary School", "P", "kdl", "Sa-ang", 11.3965, 105.0177, 0],
    ["08120203003", "21B", "សាលាបឋមសិក្សា ជ្រោយតាកែវ", "Chroy Takeo Primary School", "P", "kdl", "Sampeuv Poun", 11.0987, 105.0657, 0],
    ["08120208004", "21B", "សាលាបឋមសិក្សា ដើមពោធិ៍", "Deum Po Primary School", "P", "kdl", "Sampeuv Poun", 11.0704, 105.0749, 0],
    ["08121002020", "21", "សាលាបឋមសិក្សា ព្រែកស្ដី", "Prek Sdei Primary School", "P", "kdl", "Sampeuv Poun", 11.0978, 105.0564, 0],
    ["01080805901", "56", "វិទ្យាល័យ ស្វាយចេក", "Svay Chek High School", "H", "bmc", "Svay Chek", 13.7985, 102.963, 1],
    ["05070801020", "51", "សាលាបឋមសិក្សា អង្គតាឡឹក", "Ang Ta Leuk Primary School", "P", "ksp", "Samrong Torng", 11.5457, 104.6753, 1],
    ["24020403029", "56", "សាលាបឋមសិក្សា គោកមន", "Kauk Morn Primary School", "P", "omc", "Banteay Ampil", 14.1625, 103.2938, 0],
    ["24040409007", "68", "សាលាបឋមសិក្សា អភិវឌ្ឍន៍", "Akphewat Primary School", "P", "omc", "Samrong", 14.2134, 103.5387, 0],
    ["17140306902", "67", "វិទ្យាល័យ ស្រែណូយ", "Sre Noy High School", "H", "srp", "Varin", 13.8054, 104.0352, 0],
    ["15010712038", "55", "សាលាបឋមសិក្សា ឃ្លាំងមឿង", "Khlaing Moeung Primary School", "P", "pst", "Bakan", 12.5511, 103.8728, 1],
    ["24040407010", "68", "សាលាបឋមសិក្សា គោកគ", "Kouk Kor Primary School", "P", "omc", "Samrong", 14.1856, 103.5206, 0],
    ["08110905023", "21", "សាលាបឋមសិក្សា អ៊ីរ៉ូហា", "Iroha Primary School", "P", "kdl", "Takhmao", 11.4199, 104.9843, 0],
    ["25160806027", "11", "សាលាបឋមសិក្សា ស្លាបក្តោង", "Slab Kdoang Primary School", "P", "tbk", "Tbaung Khmum", 11.9162, 105.5705, 1],
    ["17120403008", "68", "សាលាបឋមសិក្សា ខ្វែក", "Khvek Primary School", "P", "srp", "Srey Snam", 13.7905, 103.5298, 1],
    ["08120203708", "21B", "អនុវិទ្យាល័យ ជ្រោយតាកែវ", "Chroy Takeo Secondary School", "S", "kdl", "Sampeuv Poun", 11.0985, 105.0657, 0],
    ["05050708025", "51", "សាលាបឋមសិក្សា ក្បាលអូរ", "Kbal O Primary School", "P", "ksp", "Oudong Mea Chey", 11.7692, 104.7399, 1],
    ["14070501016", "11", "សាលាបឋមសិក្សា ពាមរក៍", "Peam Ror Primary School", "P", "pvg", "Peam Ror", 11.3202, 105.2819, 0],
  ],
};
/* SCHOOLS END */

/* PHNOM PENH START */
// Five Phnom Penh schools to check in detail, one direction of the road at a time.
//
// From "Satellite report, 9 schools in the Map Help list", 26 December 2026 (page
// numbers are its pages). Its authors did not visit the schools, so nothing here is
// a checked fact. Each claim says what kind it is:
//   says   a published source says it
//   photo  the report saw it in a photo from the date given
//   gap    unknown, unclear, or sources disagree
// `near` is an approximate point that only helps to find the school. It was made with
// OpenStreetMap data, © OpenStreetMap contributors (ODbL 1.0) and Overture Maps.
// It is never a sign, a start or an end, and must not be copied into Waze.
// A copy of tgcloud/lib/phnompenh.js in im4tta/wazekhbot. Change it there.

const ROAD_CHECK_PHNOM_PENH = [
  {
    key: 'angre', km: 'សាលា ហ៊ុន សែន ចាក់អង្រែ', en: 'Hun Sen Chak Angre School', road: '2', source: true,
    where: ['ផ្លូវជាតិលេខ 2, ចាក់អង្រែក្រោម, ខណ្ឌមានជ័យ, ភ្នំពេញ', 'National Road 2, Chak Angre Krom, Mean Chey, Phnom Penh'],
    near: { lat: 11.5128, lon: 104.9359, page: 18 },
    dirs: [['a', 'ទៅខាងជើង', 'Going north'], ['b', 'ទៅខាងត្បូង', 'Going south']],
    claims: [
      ['says', 19, 'ការងារធ្វើពី 7 កុម្ភៈ ដល់ 5 មីនា 2026 (Fresh News)។', 'Work was done from 7 February to 5 March 2026 (Fresh News).'],
      ['photo', 20, 'រូបថត 6 មេសា 2026៖ ស្លាក 30 ម៉ោង 6:00-8:00, 11:00-13:00, 16:30-18:00 ថ្ងៃសិក្សា។', 'Photo, 6 April 2026: a 30 sign for 6:00-8:00, 11:00-13:00 and 16:30-18:00 on school days.'],
      ['photo', 20, 'គំនូសឆ្លងកាត់ 2 និងលេខ 30 លើផ្លូវ។', 'Two crossings, and 30 painted on the road.'],
      ['gap', 20, 'មិនដឹងកន្លែងចាប់ផ្ដើម និងបញ្ចប់ ឬថាទិសទាំងពីរមានស្លាកឬទេ។', 'Not known: where it starts and ends, and whether both directions have the sign.'],
      ['gap', 18, 'កុំច្រឡំជាមួយសាលាបឋមសិក្សាចាក់អង្រែលើ ប្រហែល 1.2 គ.ម ខាងជើង។', 'Don’t confuse it with Chak Angre Leu Primary School, about 1.2 km north.'],
    ],
    links: [['Fresh News', 'https://m-english.freshnews.com.kh/localnews/69517-2026-04-06-07-05-52.html']],
  },
  {
    key: 'thmey', km: 'សាលាបឋមសិក្សា ភ្នំពេញថ្មី', en: 'Phnom Penh Thmey Primary School', road: '1019', source: true,
    where: ['ផ្លូវហាណូយ (1019), ខណ្ឌសែនសុខ, ភ្នំពេញ', 'Hanoi Road (1019), Sen Sok, Phnom Penh'],
    near: { lat: 11.5761, lon: 104.8706, page: 21 },
    dirs: [['a', 'ទៅខាងជើង', 'Going north'], ['b', 'ទៅខាងត្បូង', 'Going south']],
    claims: [
      ['says', 22, 'AKP ថ្ងៃ 18 ធ្នូ 2026៖ តំបន់មានគំនូស កន្លែងចត និងស្លាក ល្បឿនអតិបរមា 30។', 'AKP, 18 December 2026: the zone has markings, parking and signs, with a limit of 30.'],
      ['photo', 23, 'រូបថត 18 ធ្នូ 2026៖ ស្លាក 30 ម៉ោង 6:00-8:00, 11:00-13:00, 16:30-18:00 ថ្ងៃសិក្សា។', 'Photo, 18 December 2026: a 30 sign for 6:00-8:00, 11:00-13:00 and 16:30-18:00 on school days.'],
      ['photo', 23, 'គំនូសឆ្លងកាត់ក្រហម 2 និងកន្លែងដាក់សិស្ស។', 'Two red crossings and a place to drop off students.'],
      ['gap', 23, 'មិនឃើញស្លាកបញ្ចប់ ហើយមិនដឹងចម្ងាយពីមាត់ទ្វារ។', 'No end sign was seen, and its distance from the gate isn’t known.'],
      ['gap', 23, 'មិនដឹងថាផ្លូវ 1015 និងសាលា Hermann Gmeiner នៅក្នុងតំបន់ឬទេ។', 'Not known: whether Street 1015 and the Hermann Gmeiner school are in the zone.'],
      ['gap', 22, 'គំនូរដេញថ្លៃខុសពីអ្វីដែលបានសាងសង់។ កុំប្រើចម្ងាយក្នុងគំនូរ។', 'The tender drawing differs from what was built. Don’t use its distances.'],
    ],
    links: [['AKP', 'https://akp.gov.kh/kh/post/detail/389985'], ['Sen Sok', 'https://www.facebook.com/sensokdistrict/posts/1521051060204352/']],
  },
  {
    key: 'prekleap', km: 'វិទ្យាល័យ ព្រែកលៀប', en: 'Prek Leap High School', road: '6A', source: true,
    where: ['ផ្លូវជាតិលេខ 6អា, ខណ្ឌជ្រោយចង្វារ, ភ្នំពេញ', 'National Road 6A, Chroy Changvar, Phnom Penh'],
    near: { lat: 11.6303, lon: 104.9228, page: 24 },
    dirs: [['a', 'ទៅខាងជើង', 'Going north'], ['b', 'ទៅខាងត្បូង', 'Going south']],
    claims: [
      ['says', 25, 'ក្រសួងសាធារណការថារួចរាល់។ របាយការណ៍អានបានតែចំណងជើង និងសេចក្ដីសង្ខេប។', 'The Ministry of Public Works says it is finished. The report could read only the title and summary.'],
      ['photo', 26, 'រូបថត 20 ធ្នូ 2026៖ លេខ 30 លើផ្លូវ និងគំនូសឆ្លងកាត់ក្រហម។', 'Photo, 20 December 2026: 30 painted on the road, and a red crossing.'],
      ['gap', 26, 'មិនឃើញស្លាក 30 ឬម៉ោង។ លេខលើផ្លូវមិនមែនជាស្លាកទេ។', 'No 30 sign and no hours were seen. Paint on the road isn’t a sign.'],
      ['gap', 26, 'មិនដឹងថាតំបន់គ្របសាលាបឋមសិក្សាព្រែកលៀបដែលនៅជាប់គ្នាឬទេ។', 'Not known: whether the zone covers Prek Leap Primary School next door.'],
    ],
    links: [['MPWT', 'https://www.mpwt.gov.kh/kh/press/52622']],
  },
  {
    key: 'viet', km: 'សាលាមិត្តភាពកម្ពុជា-វៀតណាម', en: 'Cambodia-Vietnam Friendship School', road: '217', source: true,
    also: ['សម្ដេចតេជោ ហ៊ុន សែន ដង្កោ', 'Samdech Techo Hun Sen Dangkor'],
    where: ['ផ្លូវចំការដូង (217), ខណ្ឌដង្កោ, ភ្នំពេញ', 'Chamkar Doung Road (217), Dangkor, Phnom Penh'],
    near: { lat: 11.5102, lon: 104.8909, page: 15 },
    dirs: [['a', 'ទៅខាងជើង', 'Going north'], ['b', 'ទៅខាងត្បូង', 'Going south']],
    claims: [
      ['says', 16, 'ការងារធ្វើពី 7 កុម្ភៈ ដល់ 5 មីនា 2026 រួមមានស្លាកល្បឿន (Fresh News)។', 'Work was done from 7 February to 5 March 2026, with speed signs (Fresh News).'],
      ['photo', 17, 'រូបថត 6 មេសា 2026៖ គំនូសឆ្លងកាត់ 2 និងកោះឈប់ក្រហម។', 'Photo, 6 April 2026: two crossings and red waiting islands.'],
      ['gap', 17, 'មិនឃើញស្លាក 30 ឬម៉ោង ទោះតារាងទំព័រ 3 សរសេរ 30។', 'No 30 sign and no hours were seen, although the table on page 3 says 30.'],
      ['gap', 15, 'ក្លោងទ្វារអាចសរសេរឈ្មោះថ្មី។ សូមអានឈ្មោះនៅទីនោះ។', 'The gate may show a newer name. Read it there.'],
      ['gap', 16, 'ការសាងសង់ឡើងវិញចាប់ផ្ដើម 5 តុលា 2026។ មាត់ទ្វារអាចផ្លាស់ទី។', 'Rebuilding began on 5 October 2026. The gate may move.'],
    ],
    links: [['Fresh News', 'https://m-english.freshnews.com.kh/localnews/69517-2026-04-06-07-05-52.html'], ['Viet Nam News', 'https://vietnamnews.vn/society/1765412']],
  },
  {
    key: 'pochen', km: 'សាលា ហ៊ុន សែន ពោធិ៍ចិនតុង', en: 'Hun Sen Pochentong School', road: '', source: false,
    where: ['មហាវិថីសហព័ន្ធរុស្ស៊ី, សង្កាត់កាកាបទី 1, ភ្នំពេញ', 'Russian Federation Boulevard, Kakab 1, Phnom Penh'],
    near: { lat: 11.5631, lon: 104.8591, page: 30 },
    dirs: [['a', 'ទៅខាងកើត', 'Going east'], ['b', 'ទៅខាងលិច', 'Going west']],
    claims: [
      ['gap', 31, 'រកមិនឃើញគម្រោង កាលបរិច្ឆេទ ឬល្បឿនទេ។ មានតែអ្នកកែក្នុងស្រុកម្នាក់ប្រាប់។', 'No project, date or speed was found. Only a local editor named it.'],
      ['photo', 32, 'គំនូសឆ្លងកាត់ធម្មតាមួយ (4 មេសា 2026)។ វាមិនមែនជាភស្តុតាងនៃតំបន់សាលាទេ។', 'One ordinary crossing (4 April 2026). It isn’t proof of a school zone.'],
      ['gap', 33, 'ជំហានទី 2 របស់រាជធានី (តុលា 2026 ដល់មេសា 2027) មានសាលា 4 ទៀត តែមិនទាន់មានឈ្មោះ។', 'The city’s phase 2 (October 2026 to April 2027) has 4 more schools, not named yet.'],
    ],
    links: [],
  },
];
/* PHNOM PENH END */

/* ------------------------------------------------------------------ */
/* 2. Words: edit the Khmer here, no other part needs to change         */
/* ------------------------------------------------------------------ */
const ROAD_CHECK_TEXT = {
  km: {
    name: 'ពិនិត្យផ្លូវ',
    unofficial: 'មិនមែនជាកម្មវិធីផ្លូវការរបស់ Waze ទេ',
    tabCheck: 'បញ្ហា',
    tabGuide: 'រៀន',
    tabSettings: 'ការកំណត់',
    tabRoad: 'កែផ្លូវ',
    tabColors: 'ពណ៌',
    tabReview: 'សំណើ',
    tabSchools: 'សាលា',
    tabList: 'បញ្ជី',
    liIntro: 'នាំចូលបញ្ជីកន្លែង ហើយពិនិត្យម្ដងមួយ៖ ឯកសារពី Telegram bot (.geojson), Excel (.xlsx) ដែលមាន Latitude និង Longitude, CSV ឬតំណ Waze។',
    liFile: 'នាំចូលឯកសារ', liPasteOpen: 'បិទភ្ជាប់អត្ថបទ ឬតំណ', liPasteHint: 'មួយបន្ទាត់ មួយកន្លែង៖ តំណ Waze ឬ 11.55000, 104.92000 កំណត់ចំណាំ', liPasteGo: 'បន្ថែម', liPasted: 'អត្ថបទដែលបានបិទភ្ជាប់',
    liBotName: 'កំណត់ត្រាទីវាល (Telegram bot)', liAdded: 'បាននាំចូល {n} កន្លែង។', liNothing: 'រកមិនឃើញកន្លែងក្នុងនោះទេ។ ត្រូវមាន Latitude និង Longitude ឬតំណ Waze។', liBad: 'អានឯកសារនេះមិនបានទេ។', liTooBig: 'ឯកសារធំពេក (លើសពី 15 MB)។', liNoRoom: 'បាននាំចូល {n} កន្លែង ប៉ុន្តែ browser គ្មានកន្លែងរក្សាទុកទេ។ វានឹងបាត់ពេលបិទទំព័រ។',
    liCare: 'បញ្ជីប្រាប់ថាគួរមើលនៅទីណា មិនមែនជាភស្តុតាងទេ។ សូមពិនិត្យនៅកន្លែងផ្ទាល់មុនកែ ហើយកុំចម្លងទិន្នន័យពីប្រភពដែល Waze មិនអនុញ្ញាត។',
    liAllGroups: 'គ្រប់សន្លឹក', liAllRoads: 'គ្រប់ផ្លូវ', liSearch: 'ស្វែងរកក្នុងបញ្ជី', liTodo: 'តែកន្លែងដែលមិនទាន់រួច', liNearest: 'ជិតផែនទីនេះមុន', liCount: 'កន្លែង៖ {n} · រួច៖ {d}', liNone: 'រកមិនឃើញ។ សូមប្ដូរសន្លឹក ផ្លូវ ឬពាក្យស្វែងរក។', liMore: 'កំពុងបង្ហាញ {a} ដល់ {b}។',
    liRoadHere: 'ផ្លូវក្នុង Waze នៅទីនេះ', liNoRoad: 'មិនឃើញផ្លូវក្នុងចម្ងាយ 60 ម៉ែត្រទេ។ ចុច “បង្ហាញលើផែនទី” ឬផ្លូវនេះអាចនៅខ្វះ។', liLocked: 'ផ្លូវចាក់សោកម្រិត {a} ខ្ពស់ជាងកម្រិតអ្នក ({b})។ សូមចម្លងសំណើទៅវេទិកា។', liCanEdit: 'សោកម្រិត {a} · កម្រិតអ្នក {b}', liEdit: 'កែផ្លូវនេះ',
    liMark: 'លទ្ធផល', liMark_seen: 'បានឃើញផ្ទាល់', liMark_done: 'រួចក្នុង Waze', liMark_ask: 'បានសុំជំនួយ',
    liAsk: 'ចម្លងសំណើសុំជំនួយ', liAskTitle: 'សំណើកែផែនទី', liAskSeen: 'បានឃើញនៅកន្លែងផ្ទាល់។', liAskNot: 'មិនទាន់ពិនិត្យនៅកន្លែងផ្ទាល់ទេ។',
    liSheet: 'ចម្លងលទ្ធផលសម្រាប់ Excel', liSheetHint: 'បិទភ្ជាប់ក្នុងជួរ Seen on site, Done in Waze និង My notes ចាប់ពីជួរដេកទិន្នន័យទីមួយ។ វាជំនួសអ្វីដែលមានក្នុងជួរទាំងនោះ។',
    liDrop: 'ដកបញ្ជីនេះចេញ', liDropSure: 'ចុចម្ដងទៀត ដើម្បីលុបបញ្ជី និងលទ្ធផល', liStay: 'បញ្ជីនៅតែក្នុង browser នេះ។ វាមិនត្រូវបានផ្ញើទៅណាទេ។',
    scIntro: 'សាលារដ្ឋជាប់ផ្លូវជាតិ ដែលគួរពិនិត្យ។ បញ្ជីនេះមិនបញ្ជាក់ថាមានតំបន់សាលា ឬល្បឿន 30 ទេ។ សូមរកមើលស្លាក។',
    scRoad: 'ផ្លូវជាតិ', scAllRoads: 'គ្រប់ផ្លូវជាតិ', scRoadN: 'ផ្លូវជាតិលេខ {r} ({n})',
    scProvince: 'ខេត្ត', scAllProvinces: 'គ្រប់ខេត្ត',
    scSearch: 'ស្វែងរកសាលា ឬស្រុក',
    scTodo: 'បង្ហាញតែសាលាដែលមិនទាន់ពិនិត្យ',
    scBest: 'គួរពិនិត្យមុន', scNear: 'ជិតផែនទីនេះ', scNearAgain: 'គិតចម្ងាយឡើងវិញ ពីកណ្ដាលផែនទី',
    scCount: 'សាលា {n} · បានពិនិត្យ {d}',
    scNone: 'រកមិនឃើញសាលាទេ។ សូមប្ដូរផ្លូវ ខេត្ត ឬពាក្យស្វែងរក។',
    scMore: 'បង្ហាញតែ {n} ដំបូង។',
    scMap: 'បង្ហាញសាលាទាំងអស់លើផែនទី',
    scLayer: 'សាលាតាមផ្លូវជាតិ (Road Check)',
    scLevels: { P: 'បឋមសិក្សា', S: 'អនុវិទ្យាល័យ', H: 'វិទ្យាល័យ' },
    scUnsure: 'សូមផ្ទៀងផ្ទាត់ឈ្មោះសាលាសិន។ ប្រភពមិនស៊ីគ្នាល្អទេ។',
    scFar: '{d} គ.ម.',
    scCopyKm: 'ចម្លងឈ្មោះខ្មែរ', scCopyEn: 'ចម្លងឈ្មោះអង់គ្លេស',
    scWaze: 'អ្វីដែល Waze មាននៅទីនេះ',
    scWazeShow: 'ចុច «បង្ហាញលើផែនទី» ដើម្បីមើលអ្វីដែល Waze មានរួចហើយ។',
    scPlace: 'សាលាលើផែនទី៖ {name} ({d} ម៉ែត្រ)', scPlaceNone: 'មិនឃើញទីកន្លែងប្រភេទសាលា ក្នុង 300 ម៉ែត្រទេ។',
    scZone: 'មានតំបន់សាលាហើយ៖ {v} ({d} ម៉ែត្រ)', scZoneNone: 'មិនឃើញតំបន់សាលា ក្នុង 500 ម៉ែត្រទេ។',
    scNoName: 'គ្មានឈ្មោះ',
    scWazeNote: 'មើលឃើញតែអ្វីដែលកម្មវិធីបានផ្ទុក។ សូមពិនិត្យលើផែនទីម្ដងទៀត។',
    scSign: 'មានស្លាកតំបន់សាលាទេ?', scYes: 'មានស្លាក', scNo: 'គ្មានស្លាក',
    scSpeed: 'ល្បឿនលើស្លាក', scNoSpeed: 'គ្មានល្បឿន',
    scSpot: 'ទីតាំងស្លាក', scSpotHint: 'រំកិលផែនទី ឱ្យស្លាកនៅចំកណ្ដាល រួចចុច។',
    scSpotGo: 'ប្រើកណ្ដាលផែនទី', scSpotOk: 'បានកត់ទីតាំងហើយ', scSpotFar: 'កណ្ដាលផែនទីឆ្ងាយពីសាលានេះពេក។ សូមរំកិលទៅជិតសាលាសិន។', scSpotSame: 'សូមរំកិលផែនទីទៅចំស្លាកសិន។ ទីតាំងក្នុងបញ្ជីគ្រាន់តែប្រហាក់ប្រហែល។',
    scNote: 'កំណត់ចំណាំរបស់ខ្ញុំ',
    scReady: 'រួចរាល់! ចម្លងសារនេះដាក់ក្នុងវេទិកា ដើម្បីឱ្យអ្នកកែកម្រិតខ្ពស់ពិនិត្យ និងដាក់ School Zone។',
    scNoSign: 'អរគុណ! បើគ្មានស្លាក សូមកុំស្នើ School Zone នៅឡើយ។',
    scAsk: 'ចម្លងសារសុំ School Zone',
    scAskTitle: 'សំណើដាក់ School Zone', scAskSign: 'ស្លាកតំបន់សាលា៖ ឃើញហើយ', scAskSpeed: 'ល្បឿនលើស្លាក៖ {v}', scAskPlace: 'ទីតាំងស្លាក៖ {url}',
    scHasZone: 'Waze មានតំបន់សាលានៅជិតនេះហើយ។ សូមពិនិត្យវាសិន មុនស្នើ។',
    scDone: 'មានក្នុង Waze ហើយ', scAgain: 'ចាប់ផ្ដើមឡើងវិញ', scBot: 'បើកក្នុង Telegram Bot',
    zpTab: 'ភ្នំពេញ (5)', zpIntro: 'សាលា 5 នៅភ្នំពេញ ពិនិត្យម្ដងមួយទិស។ អ្វីដែលប្រភពនិយាយ មិនទាន់ជាការពិតដែលបានផ្ទៀងផ្ទាត់ទេ។',
    zpSource: 'មានប្រភពផ្សាយថារួច។ អ្នកត្រូវពិនិត្យខ្លួនឯង។', zpNoSource: 'មិនច្បាស់៖ រកមិនឃើញប្រភពថាមានតំបន់សាលា។', zpAlso: 'ឈ្មោះមួយទៀត៖ {name}',
    zpClaims: 'អ្វីដែលប្រភពនិយាយ (មិនទាន់ផ្ទៀងផ្ទាត់)', zpKind: { says: 'ប្រភពនិយាយ', photo: 'ឃើញក្នុងរូបថត', gap: 'មិនច្បាស់' }, zpPage: 'ទំព័រ {n}', zpReport: 'លេខទំព័រ៖ របាយការណ៍ផ្កាយរណប 26 ធ្នូ 2026។ ទីតាំងប្រហាក់ប្រហែលសម្រាប់រកសាលាប៉ុណ្ណោះ៖ © OpenStreetMap contributors (ODbL)។ កុំចម្លងទៅក្នុង Waze។',
    zpMine: 'អ្វីដែលខ្ញុំបានពិនិត្យ', zpProof: 'អ្នកដឹងដោយរបៀបណា?', zpSite: 'ឃើញនៅទីនោះ', zpPicture: 'ពីរូបភាព', zpAgain: 'ពេលប្ដូរពីរូបភាព ទៅឃើញនៅទីនោះ ចម្លើយត្រូវដាក់ម្ដងទៀត។',
    zpDay: 'ថ្ងៃដែលឃើញ ឬថ្ងៃថតរូប (ឆ្នាំ-ខែ-ថ្ងៃ)', zpNote: 'ភស្តុតាង៖ ឈ្មោះរូបថត តំណ ឬអ្វីដែលឃើញ', zpSign: 'ទិសនេះមានស្លាកតំបន់សាលាទេ?', zpHours: 'ម៉ោង និងថ្ងៃ ដូចលើស្លាក', zpNoHours: 'គ្មានម៉ោងលើស្លាក',
    zpStart: 'កន្លែងចាប់ផ្ដើម', zpEnd: 'កន្លែងបញ្ចប់', zpNoEnd: 'មិនឃើញស្លាកបញ្ចប់', zpSame: 'កន្លែងចាប់ផ្ដើម និងបញ្ចប់ដូចគ្នា។ សូមរំកិលផែនទី។',
    zpState: { '': 'មិនទាន់ពិនិត្យ', part: 'មិនទាន់គ្រប់', pic: 'ពីរូបភាព', y: 'មានស្លាក', n: 'គ្មានស្លាក' }, zpNext: { ev: 'សូមជ្រើសរើសភស្តុតាង។', day: 'សូមដាក់ថ្ងៃឱ្យត្រឹមត្រូវ។', sign: 'សូមឆ្លើយអំពីស្លាក។', speed: 'សូមជ្រើសរើសល្បឿនលើស្លាក។', hours: 'សូមដាក់ម៉ោង ឬចុច «គ្មានម៉ោងលើស្លាក»។', start: 'សូមដាក់កន្លែងចាប់ផ្ដើម។', end: 'សូមដាក់កន្លែងបញ្ចប់។' },
    zpVisit: 'បានកត់ពីរូបភាព។ សូមទៅមើលផ្ទាល់ មុនស្នើ School Zone។', zpOk: 'ទិសនេះរួចរាល់។', zpAsk: 'ចម្លងសារសុំ School Zone', zpAskHint: 'សារមានតែអ្វីដែលឃើញនៅទីនោះ។ Script មិនផ្ញើវាទេ។', zpClear: 'លុបទិសនេះ', zpSheet: 'ចម្លងកំណត់ត្រាទាំង 5 សម្រាប់ Excel',
    scStatus: { '': 'មិនទាន់ពិនិត្យ', part: 'កំពុងពិនិត្យ', sign: 'មានស្លាក', none: 'គ្មានស្លាក', done: 'មានក្នុង Waze' },
    scSheet: 'ចម្លងចម្លើយសម្រាប់ Excel', scSheetHint: 'បិទភ្ជាប់ក្នុងជួរឈរ 3 ចុងក្រោយនៃសន្លឹក «All schools» ចាប់ពីសាលាទី 1។ វាជំនួសអ្វីដែលមានក្នុងជួរឈរទាំងនោះ។',
    scData: 'ឈ្មោះ៖ បញ្ជីសាលារបស់ក្រសួងអប់រំ 2025-2026។ ទីតាំងប្រហាក់ប្រហែល៖ © OpenStreetMap contributors (ODbL) សម្រាប់រកកន្លែងប៉ុណ្ណោះ។ កុំចម្លងទីតាំងទៅក្នុង Waze។ ចម្លើយរបស់អ្នកនៅក្នុងកម្មវិធីរុករកនេះ។',
    fixStreet: 'ដាក់ None',
    fixTurns: 'បើកការបត់ទាំងអស់',
    fixLoop: 'កាត់ជា 3 កំណាត់',
    didLoop: 'កាត់ផ្លូវវិលជុំជា 3 កំណាត់',
    cutTitle: 'កាត់ផ្លូវ',
    cutHint: 'ចុចប៊ូតុង រួចចុចលើផ្លូវ ត្រង់កន្លែងដែលចង់កាត់។ មិនបាច់លុប ហើយគូរឡើងវិញទេ។',
    cutStart: 'កាត់ផ្លូវលើផែនទី',
    cutNow: 'ចុចលើផ្លូវ ត្រង់កន្លែងដែលចង់កាត់។ ចុច Esc ដើម្បីឈប់។',
    cutStay: 'បន្តកាត់ រហូតដល់ចុច Esc',
    cutNear: 'ជិតចុងផ្លូវពេក។ សូមកាត់ឱ្យឆ្ងាយពីចុងផ្លូវយ៉ាងតិច 5 ម៉ែត្រ។',
    cutMiss: 'រកមិនឃើញផ្លូវនៅកន្លែងនោះទេ។',
    didCut: 'កាត់ផ្លូវជា 2 កំណាត់',
    splitTitle: 'បំបែកជាផ្លូវឯកទិសពីរ',
    splitHint: 'សម្រាប់ផ្លូវទ្វេទិសមួយ ដែលមានខណ្ឌកណ្ដាលធំជាង 5 ម៉ែត្រ។',
    splitGap: 'ចន្លោះរវាងផ្លូវទាំងពីរ',
    splitEnds: 'ចុងផ្លូវ',
    endsJoin: 'ភ្ជាប់នៅចំណុចប្រសព្វ',
    endsFree: 'ទុកចំហ',
    splitGo: 'បំបែកផ្លូវនេះ',
    splitTwoWay: 'ផ្លូវនេះមិនមែនជាផ្លូវទ្វេទិសទេ។',
    splitShort: 'ផ្លូវនេះខ្លីពេកសម្រាប់ចន្លោះនេះ។',
    splitBusy: 'ផ្លូវនេះមានលេខផ្ទះ ការហាមឃាត់ ឬការបិទផ្លូវ។ សូមបំបែកវាដោយដៃ។',
    splitLoad: 'សូមរំកិល ឬបង្រួមផែនទី ដើម្បីឱ្យផ្លូវនេះ និងផ្លូវដែលភ្ជាប់វា បង្ហាញទាំងអស់។',
    splitLoop: 'ផ្លូវវិលជុំមិនអាចបំបែកបែបនេះបានទេ។',
    didSplit: 'បំបែកជាផ្លូវឯកទិសពីរ។ សូមពិនិត្យទីតាំង និងការបត់នៅចុងទាំងពីរ',
    setupTitle: 'កំណត់ផ្លូវរហ័ស',
    copyList: 'ចម្លងបញ្ជីបញ្ហា',
    keyCut: 'កាត់ផ្លូវ',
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
    colors: { off: 'បិទពណ៌', problems: 'ផ្លូវដែលមានបញ្ហា', noName: 'គ្មានឈ្មោះ', noKhmer: 'គ្មានឈ្មោះខ្មែរ', noSpeed: 'គ្មានល្បឿនកំណត់', deadEnd: 'ផ្លូវទាល់', unpaved: 'ផ្លូវដី', locked: 'សោខ្ពស់ជាងកម្រិតខ្ញុំ' },
    colorsCount: 'ផ្លូវលើអេក្រង់៖ {n}',
    colorsKey: 'ទឹកក្រូចគឺបញ្ហាធំ។ ខៀវគឺបញ្ហាតូច។ មើលព័ត៌មានលម្អិតក្នុងផ្ទាំង «បញ្ហា»។',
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
    // Problems
    allKinds: 'គ្រប់ប្រភេទ ({n})',
    kindOf: '{title} ({n})',
    filterLabel: 'បង្ហាញតែ',
    position: '{i} ក្នុង {n}',
    pressNext: 'ចុច «បន្ទាប់» ដើម្បីមើលម្ដងមួយ',
    goBack: 'មុន',
    edit: 'កែផ្លូវនេះ',
    street3d: 'Street View',
    noPhoto: 'គ្មានរូបថត Street View នៅជិតនេះទេ។',
    askHelp: 'ចម្លងសារសុំជំនួយ',
    helpTitle: 'សុំជំនួយលើផ្លូវនេះ',
    manyParts: 'Street នេះមាន {n} កំណាត់លើផែនទី។ កុំប្ដូរតែមួយកំណាត់។ សូមជ្រើសរើសមួយកំណាត់ ចុច Ctrl + A ដើម្បីជ្រើសរើសផ្លូវទាំងមូល រួចប្ដូរក្នុង Address។',
    copyName: 'ចម្លងឈ្មោះពេញ',
    startTitle: 'ទើបចាប់ផ្ដើមមែនទេ?',
    startWords: 'រៀនម្ដងមួយជំហាន ហើយ Script គូសចំណាំឱ្យអ្នក។ បានធ្វើ {n} ក្នុង {m}។',
    startGo: 'បើកជំហានដំបូង',
    startHide: 'មិនបាច់ទេ',
    newsTitle: 'មានអ្វីថ្មីក្នុងកំណែ 4.2',
    news: 'ផ្ទាំងថ្មី “បញ្ជី”៖ នាំចូលកំណត់ត្រាពី Telegram bot, Excel ឬតំណ Waze ហើយពិនិត្យម្ដងមួយកន្លែង។ សាលា 5 នៅភ្នំពេញ អាចពិនិត្យម្ដងមួយទិស៖ ភស្តុតាង ស្លាក ល្បឿន ម៉ោង កន្លែងចាប់ផ្ដើម និងបញ្ចប់។ ផ្ទាំង «សាលា» មានសាលា 242 កន្លែងជាប់ផ្លូវជាតិ។ មើលម្ដងមួយ កត់ត្រាស្លាក និងល្បឿន រួចចម្លងសារសុំ School Zone។ ពីកំណែ 4៖ ដាក់ឈ្មោះជាអង់គ្លេស និងខ្មែរ មើលបញ្ហាម្ដងមួយដោយ Alt + J ពិនិត្យមុនផ្ញើ រៀនម្ដងមួយជំហាន និងស្វែងរកន័យពាក្យក្នុងកម្មវិធី។ ការកំណត់ចាស់របស់អ្នកនៅដដែល។',
    newsOk: 'យល់ហើយ',
    practiceOn: 'Practice mode៖ អ្វីៗនៅទីនេះមិនត្រូវបានរក្សាទុកទេ។ សាកល្បងដោយសេរី។',
    // Edit
    thisRoad: 'ផ្លូវដែលបានជ្រើសរើស',
    noName: 'គ្មានឈ្មោះ',
    levelNow: 'កម្រិត {n}',
    lockedNote: 'ផ្លូវនេះចាក់សោកម្រិត {n} ហើយអ្នកជាកម្រិត {m}។ អ្នកមិនអាចកែវាដោយខ្លួនឯងបានទេ។ សូមសុំឱ្យគេបើកសោ។',
    copyUnlock: 'ចម្លងសារសុំបើកសោ',
    unlockPage: 'កន្លែងសុំបើកសោ',
    nameTitle: 'ឈ្មោះផ្លូវ',
    nameHint: 'ដាក់ឈ្មោះអង់គ្លេសជាឈ្មោះចម្បង និងឈ្មោះខ្មែរជាឈ្មោះទីពីរ។ សរសេរពាក្យពេញ។ បើមិនដឹងច្បាស់ កុំស្មាន។',
    nameEn: 'ឈ្មោះអង់គ្លេស (ឈ្មោះចម្បង)',
    nameKm: 'ឈ្មោះខ្មែរ (ឈ្មោះទីពីរ)',
    nameIdeas: 'អាចដាក់៖',
    nameNear: 'ផ្លូវដែលភ្ជាប់៖',
    nameSplit: 'បំបែកជាពីរប្រអប់',
    nameApply: 'ដាក់ឈ្មោះលើផ្លូវនេះ',
    nameNeedEn: 'សូមបញ្ចូលឈ្មោះអង់គ្លេសជាមុនសិន។ ឈ្មោះខ្មែរជាឈ្មោះទីពីរ។',
    nameWrongEn: 'ប្រអប់អង់គ្លេសមានអក្សរខ្មែរ។ សូមដាក់អក្សរខ្មែរក្នុងប្រអប់ខាងក្រោម។',
    nameWrongKm: 'ប្រអប់ខ្មែរមិនទាន់មានអក្សរខ្មែរទេ។',
    nameNoCity: 'រកមិនឃើញទីក្រុងសម្រាប់ផ្លូវនេះទេ។ សូមបំពេញ Address ក្នុង Waze ជាមុនសិន។',
    didName: 'ឈ្មោះ {name}',
    lawHint: 'បើគ្មានស្លាក ច្បាប់កម្ពុជាកំណត់រថយន្ត 40 ក្នុងទីក្រុង និង 80 ក្រៅទីក្រុង។',
    // Before you save
    beforeTitle: 'មុនរក្សាទុក',
    beforeNone: 'អ្នកមិនទាន់មានការកែដែលមិនទាន់រក្សាទុកទេ។',
    beforeEdits: 'ការកែមិនទាន់រក្សាទុក៖ {n}',
    beforeHigh: 'បញ្ហាធំលើផ្លូវដែលអ្នកកែ៖ {n}',
    beforeHighNone: 'គ្មានបញ្ហាធំលើផ្លូវដែលអ្នកកែទេ',
    beforeLow: 'បញ្ហាតូច៖ {n}។ សូមមើលម្ដង',
    beforeMetric: 'ល្បឿនបង្ហាញជា km/h',
    beforeImperial: 'ល្បឿននៅបង្ហាញជា mph',
    beforeLeft: 'សំណើនៅសល់ថ្ងៃនេះ៖ ប្រហែល {n}',
    beforeReady: 'មើលទៅរួចរាល់ហើយ។ សូមមើលផែនទីម្ដងទៀត រួចរក្សាទុកដោយខ្លួនឯង។',
    look: 'មើល',
    noteTitle: 'សារប្រាប់អ្នកពិនិត្យ',
    noteHint: 'អ្នកពិនិត្យងាយយល់ព្រម ពេលដឹងថាអ្នកដឹងតាមណា។ ជ្រើសរើស ចម្លង រួចបិទភ្ជាប់ ពេល Waze សួរមូលហេតុក្រោយចុច Send for review។',
    noteSources: { sign: 'ឃើញស្លាកផ្ទាល់', drive: 'ធ្លាប់បើកបរទីនេះ', photo: 'រូបផ្កាយរណប', view: 'Street View', local: 'អ្នកស្រុកប្រាប់' },
    noteNew: 'គូរផ្លូវថ្មី {n}',
    noteChanged: 'កែផ្លូវ {n}',
    noteSource: 'ប្រភព៖ {list}',
    noteEmpty: 'កែផ្លូវមួយសិន រួចសារនឹងបង្ហាញនៅទីនេះ។',
    noteCopy: 'ចម្លងសារ',
    waitingTitle: 'សំណើរង់ចាំការពិនិត្យនៅតំបន់នេះ',
    // Learn
    search: 'ស្វែងរកមេរៀន ឬពាក្យ',
    searchNone: 'រកមិនឃើញទេ។ សាកពាក្យខ្លីជាងនេះ ជាខ្មែរ ឬអង់គ្លេស។',
    parts: { path: 'ជំហានដំបូង', lessons: 'មេរៀន', words: 'ពាក្យ', local: 'ច្បាប់កម្ពុជា', keys: 'គ្រាប់ចុច' },
    pathIntro: 'ធ្វើម្ដងមួយជំហាន។ Script គូសចំណាំឱ្យ ពេលអ្នកធ្វើរួច។ អ្នកក៏អាចគូសដោយខ្លួនឯងបានដែរ។',
    pathDone: 'អស្ចារ្យ! អ្នកបានធ្វើគ្រប់ជំហានហើយ។ ឥឡូវជួយអ្នកថ្មីម្នាក់ទៀត។',
    pathCount: '{n} ក្នុង {m} ជំហាន',
    path: {
      units: ['ប្ដូរទៅ km/h', 'កម្ពុជាប្រើ km/h។ បើកម្មវិធីបង្ហាញ mph ប៊ូតុងប្ដូរនឹងបង្ហាញក្នុងផ្ទាំង «បញ្ហា»។'],
      practice: ['សាកល្បងក្នុង Practice mode', 'ចេញពីគណនី Waze រួចចុច Try practice mode នៅខាងលើស្ដាំ។ បើឃើញសារ switch now សូមចុចវា ដើម្បីមើលផែនទីកម្ពុជា។ នៅទីនោះ គ្មានអ្វីត្រូវបានរក្សាទុកទេ ដូច្នេះអ្នកមិនអាចធ្វើឱ្យខូចផែនទីពិតបានទេ។'],
      show: ['មើលបញ្ហាមួយលើផែនទី', 'ក្នុងផ្ទាំង «បញ្ហា» ជ្រើសរើស «ទាំងអស់លើអេក្រង់» រួចចុច «បន្ទាប់»។ អាន «ហេតុអ្វី?» ដើម្បីយល់។'],
      select: ['ជ្រើសរើសផ្លូវមួយ', 'ចុចលើផ្លូវមួយលើផែនទី រួចបើកផ្ទាំង «កែផ្លូវ» ដើម្បីមើលឈ្មោះ ប្រភេទ និងកម្រិតសោ។'],
      draw: ['គូរ និងភ្ជាប់ផ្លូវមួយ', 'ចុចគ្រាប់ចុច I។ ចុចលើផ្លូវចាស់ដើម្បីចាប់ផ្ដើម ចុចតាមផ្លូវ រួចចុចពីរដងដើម្បីបញ្ចប់។ ត្រូវឃើញចំណុចមូលត្រង់កន្លែងភ្ជាប់។'],
      name: ['ដាក់ឈ្មោះផ្លូវ ឬ None', 'ជ្រើសរើសផ្លូវ រួចប្រើ «ឈ្មោះផ្លូវ» ក្នុងផ្ទាំង «កែផ្លូវ»។ បើមិនស្គាល់ឈ្មោះ សូមដាក់ None។'],
      before: ['ពិនិត្យមុនរក្សាទុក', 'បើកផ្ទាំង «សំណើ» ហើយមើល «មុនរក្សាទុក»។ កែបញ្ហាធំៗឱ្យអស់។'],
      save: ['រក្សាទុកការងារដំបូង', 'ចូលគណនី កែផ្លូវតូចមួយនៅជិតផ្ទះអ្នក ដែលអ្នកស្គាល់ច្បាស់ រួចចុច Save ដោយខ្លួនឯង។'],
      hello: ['ជម្រាបសួរសហគមន៍', 'បើកវេទិកា Waze កម្ពុជា ហើយសរសេរសួស្ដី។ អ្នកកែចាស់ៗអាចជួយ និងបើកសោផ្លូវឱ្យអ្នក។'],
    },
    openForum: 'បើកវេទិកាកម្ពុជា',
    workTitle: 'ការងាររបស់ខ្ញុំ',
    workToday: 'ថ្ងៃនេះ',
    workWeek: '7 ថ្ងៃ',
    workTotal: 'សរុប',
    workStreak: 'ថ្ងៃជាប់គ្នា',
    workNote: 'ផ្លូវដែលអ្នកបានរក្សាទុកពេលបើក Script ក្នុងកម្មវិធីរុករកនេះ។ វាមិនមែនជាចំនួនកែផ្លូវការរបស់ Waze ទេ។',
    workGoal: 'គោលដៅបន្ទាប់៖ {n} ផ្លូវ',
    workNone: 'រក្សាទុកផ្លូវដំបូង ហើយលេខនឹងបង្ហាញនៅទីនេះ។',
    profile: 'ទំព័ររបស់ខ្ញុំលើ Waze',
    localIntro: 'ស្លាកសញ្ញាមកមុនជានិច្ច។ លេខទាំងនេះប្រើពេលគ្មានស្លាក។',
    local: [
      ['ល្បឿនពេលគ្មានស្លាក', [['ក្នុងទីក្រុង និងទីប្រជុំជន', '40 km/h'], ['ម៉ូតូ និងកង់បី ក្នុងទីក្រុង', '30 km/h'], ['ក្រៅទីក្រុង', '80 km/h'], ['ក្រៅទីក្រុង ផ្លូវមានខណ្ឌ និង 4 គន្លងឡើងទៅ', '90 km/h'], ['មុខសាលារៀន', '30 km/h'], ['ផ្លូវល្បឿនលឿន ភ្នំពេញ ព្រះសីហនុ', '120 km/h']], 'អនុក្រឹត្យស្ដីពីល្បឿនយានយន្ត ឆ្នាំ 2015 មាត្រា 5។ លេខសម្រាប់មុខសាលារៀន និងផ្លូវល្បឿនលឿន មកពីព័ត៌មានផ្លូវការដទៃ។ សូមពិនិត្យស្លាកសញ្ញាជានិច្ច។'],
      ['កម្រិតសោដែលគេប្រើ', [['Street', 'កម្រិត 1'], ['Primary Street', 'កម្រិត 2 ទៅ 3'], ['Minor Highway', 'កម្រិត 4'], ['Major Highway, Freeway', 'កម្រិត 5']], 'តាមការពិភាក្សារបស់សហគមន៍កម្ពុជា ឆ្នាំ 2019។ មិនមែនជាច្បាប់ផ្លូវការទេ។'],
      ['ឈ្មោះផ្លូវ', [['ឈ្មោះចម្បង', 'Street 271'], ['ឈ្មោះទីពីរ', 'ផ្លូវលេខ ២៧១'], ['កុំសរសេរ', 'St. 271 ផ្លូវ ២៧១']], 'តាមសំណើរបស់អ្នកកែកម្ពុជា ក្នុងវេទិកា Waze ខែតុលា 2026។ មិនមែនជាច្បាប់ផ្លូវការទេ។'],
      ['កម្រិតអ្នកកែ', [['កម្រិត 1', '10 សំណើក្នុងមួយថ្ងៃ'], ['កម្រិត 2', '3,000 ការកែ'], ['កម្រិត 3', '25,000 ការកែ'], ['កម្រិត 4 ឡើងទៅ', 'ត្រូវមានការយល់ព្រម']], 'តាមទំព័រជំនួយរបស់ Waze។'],
    ],
    linksTitle: 'កន្លែងសួរ និងរៀនបន្ថែម',
    links: { forum: 'វេទិកា Waze កម្ពុជា', unlock: 'សុំបើកសោផ្លូវ', wiki: 'មគ្គុទេសក៍កែផែនទីរបស់ Waze (អង់គ្លេស)', training: 'Wazer to Wazer៖ វគ្គរៀន (អង់គ្លេស)', script: 'រាយការណ៍បញ្ហា Script', odc: 'WME Cambodia Open Data៖ ស្រទាប់ទិន្នន័យបើកចំហ (Script របស់ Sovichet)' },
    textSize: 'ទំហំអក្សរ',
    sizes: { 1: 'ធម្មតា', 1.15: 'ធំ', 1.3: 'ធំណាស់' },
    keyNext: 'បញ្ហាបន្ទាប់',
    keyBack: 'បញ្ហាមុន',
    stepDone: 'ធ្វើរួចហើយ',
    workThanks: 'រក្សាទុក {n} ផ្លូវហើយ។ អរគុណដែលជួយផែនទីកម្ពុជា!',
    namePlace: 'ឧទាហរណ៍៖ {name}',
    newTab: 'បើកក្នុងផ្ទាំងថ្មី',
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
      trap: {
        title: 'ផ្លូវឯកទិស គ្មានច្រកចូល ឬចេញ',
        detail: 'រថយន្តចូលហើយចេញមិនបាន ឬចូលមិនបាន ត្រង់ចុងផ្លូវនេះ។',
        why: 'ពិនិត្យទិសដៅផ្លូវនេះ និងផ្លូវដែលភ្ជាប់វា។ បើគេបើកបានទាំងពីរទិស សូមប្ដូរវាទៅជាផ្លូវទ្វេទិស។',
      },
      direction: {
        title: 'មិនទាន់កំណត់ទិសដៅ',
        detail: 'ផ្លូវនេះមិនប្រាប់ថាបើកទៅទិសណាទេ។',
        why: 'ជ្រើសរើសផ្លូវ រួចកំណត់ថាវាជាផ្លូវទ្វេទិស ឬឯកទិស។ បើមិនកំណត់ Waze មិនអាចប្រើផ្លូវនេះបានទេ។',
      },
      overlap: {
        title: 'ផ្លូវពីរត្រួតលើគ្នា',
        detail: 'ផ្លូវពីរចេញពីចំណុចតែមួយ ហើយនៅលើគ្នា។',
        why: 'ប្រហែលជាមានគេគូរផ្លូវដដែលពីរដង។ ទុកផ្លូវចាស់ ហើយកែផ្លូវថ្មី ឬអូសវាចេញពីគ្នា។',
      },
      bend: {
        title: 'ផ្លូវបត់ត្រឡប់មកវិញ',
        detail: 'ត្រង់ចំណុចនេះ ខ្សែផ្លូវបត់ត្រឡប់ស្រួចពេក។',
        why: 'ប្រហែលជាមានចំណុចមួយដាក់ខុសកន្លែង។ ពង្រីកផែនទី រួចអូស ឬលុបចំណុចនោះ។ បើផ្លូវពិតជាបត់បែបនេះ សូមចុច «ត្រឹមត្រូវហើយ»។',
      },
      halfSpeed: {
        title: 'មានល្បឿនតែម្ខាង',
        detail: 'ផ្លូវទ្វេទិសនេះមានល្បឿនកំណត់តែមួយទិស។',
        why: 'មើលស្លាកសញ្ញានៅទិសម្ខាងទៀត រួចបញ្ចូលល្បឿន បើអ្នកដឹងច្បាស់។',
      },
      height: {
        title: 'កម្ពស់ផ្លូវមិនធម្មតា',
        detail: 'Elevation នៃផ្លូវនេះគឺ {v}។',
        why: 'ផ្លូវធម្មតាប្រើ Ground។ ស្ពានមួយជាន់ប្រើ 1។ លេខធំប្រហែលជាចុចខុស។',
      },
      fast: {
        title: 'ល្បឿនលឿនពេក',
        detail: 'ល្បឿន {v} km/h លើសច្បាប់កម្ពុជាសម្រាប់ផ្លូវប្រភេទនេះ។',
        why: 'តាមច្បាប់ ល្បឿនខ្ពស់បំផុតគឺ 90 ក្រៅទីក្រុង និង 120 លើផ្លូវល្បឿនលឿន។ មើលស្លាកសញ្ញាម្ដងទៀត។ បើស្លាកពិតជាសរសេរបែបនេះ សូមចុច «ត្រឹមត្រូវហើយ»។',
      },
      nameMixed: {
        title: 'ខ្មែរ និងអង់គ្លេសនៅក្នុងឈ្មោះតែមួយ',
        detail: 'ឈ្មោះបច្ចុប្បន្ន៖ {name}',
        why: 'សំឡេងណែនាំផ្លូវអាចអានឈ្មោះលាយគ្នាមិនត្រូវ។ ដាក់អង់គ្លេសជាឈ្មោះចម្បង និងខ្មែរជាឈ្មោះទីពីរ (alternate)។',
      },
      nameKhmer: {
        title: 'ឈ្មោះចម្បងមានតែអក្សរខ្មែរ',
        detail: 'ឈ្មោះបច្ចុប្បន្ន៖ {name}',
        why: 'អ្នកកែកម្ពុជាស្នើឱ្យដាក់ឈ្មោះអង់គ្លេសជាឈ្មោះចម្បង ដើម្បីឱ្យគ្រប់គ្នាស្វែងរកឃើញ ហើយដាក់ឈ្មោះខ្មែរជាឈ្មោះទីពីរ (alternate)។',
      },
      nameShort: {
        title: 'ឈ្មោះផ្លូវសរសេរកាត់',
        detail: '{name} គួរសរសេរពេញថា {full}។',
        why: 'អ្នកកែកម្ពុជាស្នើឱ្យសរសេរពាក្យពេញ ដើម្បីឱ្យសំឡេងអានត្រឹមត្រូវ។ សម្រាប់ផ្លូវធំៗ សូមសួរអ្នកកែកម្រិតខ្ពស់មុនប្ដូរ។',
      },
      name: {
        title: 'ឈ្មោះផ្លូវមានដកឃ្លា ឬតួអក្សរលាក់',
        detail: 'មានដកឃ្លាលើស ឬតួអក្សរដែលមើលមិនឃើញក្នុងឈ្មោះ {name}។',
        why: 'Waze អាចរាប់វាជាផ្លូវពីរផ្សេងគ្នា។ ដាក់ឈ្មោះឡើងវិញក្នុង «ឈ្មោះផ្លូវ» ហើយ Script នឹងសម្អាតវាឱ្យ។',
      },
      node: {
        title: 'ចំណុចប្រសព្វប្រហែលជាមិនចាំបាច់',
        detail: 'ផ្លូវពីរកំណាត់នេះមានព័ត៌មានដូចគ្នា ហើយគ្មានផ្លូវផ្សេងភ្ជាប់ទេ។',
        why: 'អាចបញ្ចូលវាជាផ្លូវតែមួយ៖ ជ្រើសរើសចំណុចនោះ រួចលុបវា។ បើអ្នកទុកវាដោយមានហេតុផល សូមចុច «ត្រឹមត្រូវហើយ»។',
      },
    },
    guideIntro: 'សង្ខេបពី Wazeopedia និងការពិភាក្សារបស់អ្នកកែកម្ពុជា។ ចុចលើមេរៀនមួយ ដើម្បីអាន។',
    /* Each lesson: title, the idea, then the steps */
    guide: [
      ['គូរផ្លូវថ្មី', 'គូរតែផ្លូវដែលអ្នកដឹងថាមានពិត និងឡានអាចបើកបាន។ មើលជាមុនសិនថាផ្លូវនោះមានរួចហើយឬនៅ។', ['ពង្រីកផែនទី ដើម្បីឃើញផ្លូវច្បាស់លើរូបផ្កាយរណប។', 'ចុចគ្រាប់ចុច I រួចចុចលើផ្លូវចាស់ ត្រង់កន្លែងដែលផ្លូវថ្មីចេញ។', 'ចុចតាមកណ្ដាលផ្លូវ។ ដាក់ចំណុចតែត្រង់កន្លែងដែលផ្លូវបត់។', 'ចុចពីរដងដើម្បីបញ្ចប់ រួចកំណត់ឈ្មោះ ប្រភេទ និងទិសដៅ។']],
      ['ភ្ជាប់ផ្លូវ', 'ចុងផ្លូវត្រូវនៅលើផ្លូវមួយទៀត។ ចំណុចមូលមានន័យថាភ្ជាប់ហើយ។ ផ្លូវដែលប៉ះគ្នាតែមើលឃើញ មិនប្រាកដថាភ្ជាប់ទេ។', ['ជ្រើសរើសផ្លូវ រួចអូសចុងវាទៅលើផ្លូវមួយទៀត។', 'លែងពេលឃើញចំណុចមូល។', 'បើមានជញ្ជាំង ឬប្រឡាយខណ្ឌ កុំភ្ជាប់។']],
      ['ឈ្មោះផ្លូវ', 'ផ្លូវនីមួយៗត្រូវកំណត់ Street។ អង់គ្លេសជាឈ្មោះចម្បង និងខ្មែរជាឈ្មោះទីពីរ។ កុំដាក់ភាសាពីរក្នុងប្រអប់តែមួយ។', ['ជ្រើសរើសផ្លូវ រួចបើក «ឈ្មោះផ្លូវ» ក្នុងផ្ទាំង «កែផ្លូវ»។', 'សរសេរពាក្យពេញ៖ Street 271 មិនមែន St. 271 ទេ។', 'បើមិនស្គាល់ឈ្មោះ សូមដាក់ None។ កុំស្មាន។']],
      ['ការបត់', 'ព្រួញបៃតងមានន័យថាបត់បាន។ ព្រួញក្រហមមានន័យថាហាមបត់។ បើព្រួញខុស Waze នាំអ្នកបើកបរខុសផ្លូវ។', ['ក្រោយភ្ជាប់ផ្លូវ សូមចុចលើចំណុចប្រសព្វ ដើម្បីមើលព្រួញ។', 'ចុច W ដើម្បីបើកទាំងអស់។', 'បិទតែការបត់ដែលមានស្លាកហាម ឬដែលបត់មិនបានពិតប្រាកដ។']],
      ['ទិសដៅផ្លូវ', 'ផ្លូវថ្មីត្រូវកំណត់ថាជាផ្លូវទ្វេទិស ឬឯកទិស។', ['ជ្រើសរើសផ្លូវ រួចចុច R ដើម្បីប្ដូរទិសដៅ។', 'មើលព្រួញលើផ្លូវ ឱ្យត្រូវនឹងស្លាកសញ្ញា។', 'បើមិនប្រាកដ សូមមើល Street View ឬសួរអ្នកស្រុក។']],
      ['ប្រភេទផ្លូវ', 'ប្រភេទផ្លូវប្រាប់ Waze ថាផ្លូវណាសំខាន់។ ផ្លូវភាគច្រើនក្នុងភូមិ និងបុរី ជាប្រភេទ Street។', ['Street៖ ផ្លូវធម្មតាក្នុងភូមិ និងក្រុង។', 'Parking Lot Road៖ ផ្លូវក្នុងចំណត។', 'Private Road៖ ផ្លូវឯកជន ដែលមិនមែនអ្នកណាក៏ចូលបាន។', 'ច្រកតូច ឬផ្លូវធំ៖ សូមសួរអ្នកកែកម្រិតខ្ពស់មុនប្ដូរ។']],
      ['ល្បឿនកំណត់', 'ប្ដូរទៅ km/h មុនសិន។ ដាក់ល្បឿនតាមស្លាកសញ្ញា ហើយពិនិត្យទិសទាំងពីរ។', ['មើលស្លាកដោយផ្ទាល់ ឬក្នុង Street View។ មើលកាលបរិច្ឆេទរូបថតផង។', 'កាត់ផ្លូវត្រង់កន្លែងដែលល្បឿនប្ដូរ។', 'បើគ្មានស្លាក សូមអាន «ច្បាប់កម្ពុជា» ហើយកុំស្មាន។']],
      ['គូរឱ្យសាមញ្ញ', 'ចំណុចតិច ធ្វើឱ្យផ្លូវស្អាត និងងាយកែ។ មិនបាច់គូរតាមគ្រប់កោងតូចៗទេ។', ['លុបចំណុចដែលមិនចាំបាច់៖ ដាក់កណ្ដុរលើវា រួចចុច D។', 'កុំបំបែកផ្លូវជាពីរ បើចន្លោះកណ្ដាលតូចជាង 5 ម៉ែត្រ។']],
      ['កាត់ និងបំបែកផ្លូវ', 'កាត់ផ្លូវពេលឈ្មោះ ប្រភេទ ឬល្បឿនប្ដូរនៅពាក់កណ្ដាលផ្លូវ។ បំបែកជាផ្លូវឯកទិសពីរ តែពេលមានខណ្ឌកណ្ដាលពិតប្រាកដ។', ['ចុច Alt + C រួចចុចលើផ្លូវត្រង់កន្លែងកាត់។', 'ក្រោយបំបែក សូមពិនិត្យការបត់នៅចុងទាំងពីរ។']],
      ['ស្ពាន', 'ផ្លូវដែលឆ្លងពីលើគ្នា មិនត្រូវមានចំណុចប្រសព្វទេ។', ['ជ្រើសរើសផ្លូវលើស្ពាន រួចដាក់ Elevation ជា 1។', 'ផ្លូវខាងក្រោមនៅ Ground។']],
      ['ផ្លូវវិលជុំ និងរង្វង់មូល', 'ផ្លូវវិលជុំត្រូវមានយ៉ាងតិច 3 កំណាត់។ កំណាត់នីមួយៗយ៉ាងតិច 5 ម៉ែត្រ។', ['សម្រាប់រង្វង់មូលពិត សូមចុច O រួចគូររង្វង់មូលរបស់ Waze។', 'សម្រាប់ផ្លូវវិលជុំក្នុងបុរី សូមបន្ថែមចំណុចប្រសព្វ ឱ្យបាន 3 កំណាត់។']],
      ['កុំលុបផ្លូវចាស់', 'ការលុបផ្លូវធ្វើឱ្យបាត់ទិន្នន័យល្បឿនរបស់វា។ បើអាច សូមកែផ្លូវចាស់ ជំនួសការគូរថ្មី។', ['អូសផ្លូវចាស់ទៅទីតាំងត្រឹមត្រូវ។', 'កែឈ្មោះ និងទិសដៅ។', 'លុបតែពេលផ្លូវនោះពិតជាគ្មាន។']],
      ['ផ្លូវចាក់សោ', 'ផ្លូវធំៗត្រូវចាក់សោ ដើម្បីការពារកំហុស។ បើសោខ្ពស់ជាងកម្រិតអ្នក អ្នកអាចសុំឱ្យគេបើក។', ['ជ្រើសរើសផ្លូវ រួចមើលកម្រិតសោក្នុងផ្ទាំង «កែផ្លូវ»។', 'ចុច «ចម្លងសារសុំបើកសោ» រួចសរសេរហេតុផល។', 'បិទភ្ជាប់សារក្នុងវេទិកា Waze កម្ពុជា។']],
      ['មុនផ្ញើ', 'អ្នកកែកម្រិត 1 ផ្ញើសំណើបាន 10 ក្នុងមួយថ្ងៃ ហើយសំណើមួយមានការកែបានដល់ 10។ សូមធ្វើឱ្យសំណើនីមួយៗល្អ។', ['បើកផ្ទាំង «សំណើ» រួចមើល «មុនរក្សាទុក»។', 'កែបញ្ហាធំៗឱ្យអស់។', 'ចម្លងសារប្រាប់អ្នកពិនិត្យថា អ្នកដឹងតាមណា។']],
    ],
    /* Words in the editor, which has no Khmer of its own */
    words: [
      ['Segment', 'ផ្លូវមួយកំណាត់ ពីចំណុចប្រសព្វមួយ ទៅចំណុចប្រសព្វមួយទៀត។'],
      ['Node, Junction', 'ចំណុចមូលត្រង់កន្លែងផ្លូវភ្ជាប់គ្នា ឬចុងផ្លូវ។'],
      ['Geometry point', 'ចំណុចតូចលើខ្សែផ្លូវ សម្រាប់ធ្វើឱ្យខ្សែបត់តាមផ្លូវពិត។'],
      ['Address', 'ប្រទេស ទីក្រុង និងឈ្មោះផ្លូវ។'],
      ['Street name', 'ឈ្មោះចម្បងរបស់ផ្លូវ ដែលបង្ហាញលើផែនទី។'],
      ['Alternate name', 'ឈ្មោះទីពីររបស់ផ្លូវ។ ដាក់ឈ្មោះខ្មែរនៅទីនេះ។'],
      ['None', 'ប្រាប់ថាផ្លូវគ្មានឈ្មោះ ឬមិនស្គាល់ឈ្មោះ។'],
      ['Direction', 'ទិសដៅដែលឡានបើកបាន។'],
      ['Two-way', 'ផ្លូវទ្វេទិស បើកបានទាំងទៅ ទាំងមក។'],
      ['One-way', 'ផ្លូវឯកទិស បើកបានតែម្ខាង។'],
      ['Turn', 'ការបត់ពីផ្លូវមួយទៅផ្លូវមួយទៀត។ បៃតងគឺបត់បាន ក្រហមគឺហាម។'],
      ['U-turn', 'បត់ត្រឡប់ក្រោយលើផ្លូវដដែល។'],
      ['Speed limit', 'ល្បឿនកំណត់អតិបរមា តាមស្លាកសញ្ញា។'],
      ['Elevation', 'កម្ពស់ផ្លូវ។ Ground គឺលើដី លេខ 1 គឺស្ពានមួយជាន់ លេខ -1 គឺក្រោមដី។'],
      ['Lock', 'សោការពារផ្លូវ។ លេខ 1 ដល់ 6 ប្រាប់កម្រិតដែលអាចកែបាន។'],
      ['Level, Rank', 'កម្រិតអ្នកកែ ពី 1 ដល់ 6។'],
      ['Permalink', 'តំណទៅកន្លែងនេះលើផែនទី សម្រាប់ផ្ញើឱ្យអ្នកកែផ្សេង។'],
      ['Street', 'ផ្លូវធម្មតាក្នុងភូមិ បុរី និងក្រុង។'],
      ['Primary Street', 'ផ្លូវសំខាន់ក្នុងក្រុង ដែលឡានច្រើនឆ្លងកាត់។'],
      ['Minor Highway', 'ផ្លូវធំបន្ទាប់បន្សំ ភ្ជាប់ទីក្រុង និងស្រុក។'],
      ['Major Highway', 'ផ្លូវធំសំខាន់ ដូចជាផ្លូវជាតិ។'],
      ['Freeway', 'ផ្លូវល្បឿនលឿន គ្មានភ្លើងស្តុប។'],
      ['Ramp', 'ផ្លូវឡើង ឬចុះពីផ្លូវល្បឿនលឿន ឬស្ពានអាកាស។'],
      ['Private Road', 'ផ្លូវឯកជន។ Waze មិននាំអ្នកដទៃឆ្លងកាត់ទេ។'],
      ['Parking Lot Road', 'ផ្លូវក្នុងចំណតរថយន្ត។'],
      ['Off-road', 'ផ្លូវលំ ពិបាកបើក។ Waze ចៀសវាងវា បើអាច។'],
      ['Unpaved', 'ផ្លូវដី ឬក្រួស មិនទាន់ចាក់កៅស៊ូ ឬបេតុង។'],
      ['Roundabout', 'រង្វង់មូល។'],
      ['Junction box', 'ប្រអប់សម្រាប់ផ្លូវប្រសព្វស្មុគស្មាញ។ សម្រាប់អ្នកកែកម្រិតខ្ពស់។'],
      ['Restriction', 'ការហាមតាមម៉ោង ឬតាមប្រភេទយានយន្ត។'],
      ['Closure', 'ផ្លូវបិទបណ្ដោះអាសន្ន។'],
      ['House number', 'លេខផ្ទះ។'],
      ['Place', 'ទីកន្លែង ដូចជាហាង សាលា ឬចំណតរថយន្ត។'],
      ['Speed camera', 'កាមេរ៉ាចាប់ល្បឿន។'],
      ['GPS points', 'ចំណុចពណ៌ដែលបង្ហាញកន្លែងអ្នកបើកបរ Waze បានឆ្លងកាត់។'],
      ['Satellite imagery', 'រូបថតពីផ្កាយរណប។ វាអាចចាស់ជាងផ្លូវពិត។'],
      ['Update request (UR)', 'អ្នកបើកបររាយការណ៍ថា ផែនទីមានបញ្ហា។'],
      ['Map problem (MP)', 'បញ្ហាដែលប្រព័ន្ធ Waze រកឃើញដោយខ្លួនឯង។'],
      ['Edit suggestion', 'ការកែដែលរង់ចាំអ្នកកម្រិតខ្ពស់យល់ព្រម។'],
      ['Area Manager (AM)', 'អ្នកកែដែលមើលខុសត្រូវតំបន់មួយ។'],
      ['Tile build', 'ពេលដែល Waze ធ្វើបច្ចុប្បន្នភាពផែនទី។ ការកែបង្ហាញក្នុងកម្មវិធីទូរស័ព្ទ ក្រោយពេលនេះ។'],
      ['Practice mode', 'កន្លែងហាត់កែ ដោយមិនប៉ះផែនទីពិត។'],
      ['Wazeopedia', 'សៀវភៅណែនាំផ្លូវការរបស់សហគមន៍ Waze។'],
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
      ['E', 'បើក Address របស់ផ្លូវ'],
      ['Ctrl + A', 'ជ្រើសរើសផ្លូវទាំងមូល'],
      ['Shift + D', 'បង្ហាញផ្លូវគ្មានឈ្មោះ'],
      ['Shift + G', 'បង្ហាញចំណុច GPS'],
      ['Alt + P', 'ចម្លងតំណ Permalink'],
      ['Alt + K', 'បើក ឬបិទ ពិនិត្យផ្លូវ'],
      ['Alt + J', 'បញ្ហាបន្ទាប់'],
      ['Alt + Shift + J', 'បញ្ហាមុន'],
      ['Alt + N', 'ដាក់ None លើផ្លូវដែលបានជ្រើសរើស'],
      ['Alt + C', 'កាត់ផ្លូវ'],
    ],
  },

  en: {
    name: 'Road Check',
    unofficial: 'Unofficial, not made by Waze',
    tabCheck: 'Problems',
    tabGuide: 'Learn',
    tabSettings: 'Settings',
    tabRoad: 'Edit',
    tabColors: 'Colors',
    tabReview: 'Review',
    tabSchools: 'Schools',
    tabList: 'List',
    liIntro: 'Bring a list of places and check them one by one: the file from the Telegram bot (.geojson), Excel (.xlsx) with Latitude and Longitude, CSV, or Waze links.',
    liFile: 'Import a file', liPasteOpen: 'Paste text or links', liPasteHint: 'One place a line: a Waze link, or 11.55000, 104.92000 and a note', liPasteGo: 'Add', liPasted: 'Pasted text',
    liBotName: 'Field notes (Telegram bot)', liAdded: '{n} places imported.', liNothing: 'No places found in it. It needs Latitude and Longitude, or Waze links.', liBad: 'This file can’t be read.', liTooBig: 'The file is too big (over 15 MB).', liNoRoom: '{n} places imported, but this browser has no room to keep them. They go when you close the page.',
    liCare: 'A list says where to look. It isn’t proof. Check on site before you edit, and don’t copy data from sources Waze doesn’t allow.',
    liAllGroups: 'All sheets', liAllRoads: 'All roads', liSearch: 'Search in the list', liTodo: 'Only places that aren’t finished', liNearest: 'Nearest to this map first', liCount: 'Places: {n} · done: {d}', liNone: 'Nothing found. Change the sheet, road or search.', liMore: 'Showing {a} to {b}.',
    liRoadHere: 'The road in Waze here', liNoRoad: 'No road seen within 60 m. Press “Show on map”, or the road may be missing.', liLocked: 'This road is locked at level {a}, above yours ({b}). Copy a request for the forum.', liCanEdit: 'Lock level {a} · your level {b}', liEdit: 'Edit this road',
    liMark: 'Result', liMark_seen: 'Seen on site', liMark_done: 'Done in Waze', liMark_ask: 'Asked for help',
    liAsk: 'Copy a request for help', liAskTitle: 'Map edit request', liAskSeen: 'Seen on site.', liAskNot: 'Not checked on site yet.',
    liSheet: 'Copy my results for Excel', liSheetHint: 'Paste into the columns Seen on site, Done in Waze and My notes, starting at the first row of data. It replaces what is in those columns.',
    liDrop: 'Remove this list', liDropSure: 'Press again to delete the list and its results', liStay: 'The list stays in this browser. It isn’t sent anywhere.',
    scIntro: 'Public schools beside national roads that are worth checking. This list doesn’t say there is a school zone or a 30 limit. Look for the sign.',
    scRoad: 'National road', scAllRoads: 'All national roads', scRoadN: 'National Road {r} ({n})',
    scProvince: 'Province', scAllProvinces: 'All provinces',
    scSearch: 'Search for a school or district',
    scTodo: 'Only schools I haven’t checked',
    scBest: 'Best first', scNear: 'Near this map', scNearAgain: 'Measure again from the middle of the map',
    scCount: 'Schools: {n} · checked: {d}',
    scNone: 'No school found. Change the road, province or search.',
    scMore: 'Only the first {n} are shown.',
    scMap: 'Show all the schools on the map',
    scLayer: 'Schools by national roads (Road Check)',
    scLevels: { P: 'Primary', S: 'Lower secondary', H: 'High school' },
    scUnsure: 'Make sure of the school’s name first. The sources don’t agree well.',
    scFar: '{d} km',
    scCopyKm: 'Copy Khmer name', scCopyEn: 'Copy English name',
    scWaze: 'What Waze has here',
    scWazeShow: 'Press “Show on map” to see what Waze already has.',
    scPlace: 'School on the map: {name} ({d} m)', scPlaceNone: 'No school place seen within 300 m.',
    scZone: 'There is a school zone already: {v} ({d} m)', scZoneNone: 'No school zone seen within 500 m.',
    scNoName: 'no name',
    scWazeNote: 'It sees only what the editor has loaded. Look at the map as well.',
    scSign: 'Is there a school zone sign?', scYes: 'There is a sign', scNo: 'No sign',
    scSpeed: 'Speed on the sign', scNoSpeed: 'No speed',
    scSpot: 'Where the sign is', scSpotHint: 'Move the map until the sign is in the middle, then press.',
    scSpotGo: 'Use the middle of the map', scSpotOk: 'Place saved', scSpotFar: 'The middle of the map is too far from this school. Move closer first.', scSpotSame: 'Move the map onto the sign first. The list’s own point is only rough.',
    scNote: 'My notes',
    scReady: 'Ready! Copy this message and post it on the forum, so a senior editor can check it and add the School Zone.',
    scNoSign: 'Thank you! Without a sign, don’t ask for a School Zone yet.',
    scAsk: 'Copy the School Zone request',
    scAskTitle: 'School Zone request', scAskSign: 'School zone sign: seen', scAskSpeed: 'Speed on the sign: {v}', scAskPlace: 'Place of the sign: {url}',
    scHasZone: 'Waze already has a school zone near here. Check it before you ask.',
    scDone: 'It’s in Waze now', scAgain: 'Start again', scBot: 'Open in the Telegram bot',
    zpTab: 'Phnom Penh (5)', zpIntro: 'Five schools in Phnom Penh, checked one direction at a time. What sources say isn’t a verified fact yet.',
    zpSource: 'A published source says it is in place. You still have to check it.', zpNoSource: 'Uncertain: no source was found for a school zone.', zpAlso: 'Also called: {name}',
    zpClaims: 'What sources say (not verified)', zpKind: { says: 'Source says', photo: 'Seen in a photo', gap: 'Unclear' }, zpPage: 'p. {n}', zpReport: 'Page numbers: satellite report of 26 December 2026. The rough point is only for finding the school: © OpenStreetMap contributors (ODbL). Don’t copy it into Waze.',
    zpMine: 'What I checked', zpProof: 'How do you know?', zpSite: 'Seen on site', zpPicture: 'From a picture', zpAgain: 'When you change from a picture to a visit, answer again from what you see there.',
    zpDay: 'Day you saw it, or date of the picture (year-month-day)', zpNote: 'Evidence: photo name, link or what you saw', zpSign: 'Is there a school zone sign in this direction?', zpHours: 'Hours and days, as on the sign', zpNoHours: 'No hours on the sign',
    zpStart: 'Where it starts', zpEnd: 'Where it ends', zpNoEnd: 'No end sign seen', zpSame: 'The start and the end are the same place. Move the map first.',
    zpState: { '': 'Not checked', part: 'Not complete', pic: 'From a picture', y: 'Has a sign', n: 'No sign' }, zpNext: { ev: 'Choose the evidence.', day: 'Enter a correct day.', sign: 'Answer about the sign.', speed: 'Choose the speed on the sign.', hours: 'Type the hours, or press “No hours on the sign”.', start: 'Add where it starts.', end: 'Add where it ends.' },
    zpVisit: 'Recorded from a picture. Go and look before asking for a School Zone.', zpOk: 'This direction is complete.', zpAsk: 'Copy the School Zone request', zpAskHint: 'It holds only what was seen on site. The script doesn’t send it.', zpClear: 'Clear this direction', zpSheet: 'Copy all 5 records for Excel',
    scStatus: { '': 'Not checked', part: 'Started', sign: 'Has a sign', none: 'No sign', done: 'In Waze' },
    scSheet: 'Copy my answers for Excel', scSheetHint: 'Paste into the last 3 columns of the “All schools” sheet, starting at school no. 1. It replaces what is in those columns.',
    scData: 'Names: Ministry of Education school list, 2025-2026. Rough positions: © OpenStreetMap contributors (ODbL), only for finding the place. Don’t copy them into Waze. Your answers stay in this browser.',
    fixStreet: 'Set None',
    fixTurns: 'Allow all turns',
    fixLoop: 'Cut into 3 parts',
    didLoop: 'the loop now has 3 parts',
    cutTitle: 'Cut a road',
    cutHint: 'Press the button, then click the road where you want the cut. No need to delete and draw again.',
    cutStart: 'Cut a road on the map',
    cutNow: 'Click the road where you want the cut. Press Esc to stop.',
    cutStay: 'Keep cutting until I press Esc',
    cutNear: 'Too close to the end of the road. Cut at least 5 m away from it.',
    cutMiss: 'No road found at that place.',
    didCut: 'the road is now 2 parts',
    splitTitle: 'Split into two one-way roads',
    splitHint: 'For one two-way road with a middle strip wider than 5 m.',
    splitGap: 'Space between the two roads',
    splitEnds: 'Ends',
    endsJoin: 'Join at the junctions',
    endsFree: 'Leave open',
    splitGo: 'Split this road',
    splitTwoWay: 'This road isn’t two-way.',
    splitShort: 'This road is too short for that space.',
    splitBusy: 'This road has house numbers, restrictions or closures. Split it by hand.',
    splitLoad: 'Move or zoom out until this road and the roads joined to it are all loaded.',
    splitLoop: 'A loop can’t be split this way.',
    didSplit: 'split into two one-way roads. Check their position and the turns at both ends',
    setupTitle: 'Quick setup',
    copyList: 'Copy the list',
    keyCut: 'Cut a road',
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
    colors: { off: 'Colors off', problems: 'Roads with a problem', noName: 'No name', noKhmer: 'No Khmer name', noSpeed: 'No speed limit', deadEnd: 'Dead end', unpaved: 'Unpaved', locked: 'Locked above my level' },
    colorsCount: 'Roads on screen: {n}',
    colorsKey: 'Orange is serious, blue is minor. The Problems tab has the details.',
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
    // Problems
    allKinds: 'All kinds ({n})',
    kindOf: '{title} ({n})',
    filterLabel: 'Show only',
    position: '{i} of {n}',
    pressNext: 'Press Next to go one by one',
    goBack: 'Previous',
    edit: 'Edit this road',
    street3d: 'Street View',
    noPhoto: 'No Street View photo near here.',
    askHelp: 'Copy a help request',
    helpTitle: 'Please help with this road',
    manyParts: 'This street has {n} parts on the map, so don’t rename only one. Select one part, press Ctrl + A to select the whole street, then change it in Address.',
    copyName: 'Copy the full name',
    startTitle: 'New to map editing?',
    startWords: 'Learn one step at a time. The script ticks each one for you. Done: {n} of {m}.',
    startGo: 'Open the first steps',
    startHide: 'No thanks',
    newsTitle: 'New in version 4.2',
    news: 'New List tab: import field notes from the Telegram bot, an Excel file or Waze links, and check the places one by one. Five Phnom Penh schools can be checked one direction at a time: evidence, sign, speed, hours, start and end. The Schools tab lists 242 school grounds beside national roads. Go through them one by one, record the sign and speed, and copy a School Zone request. From version 4: name roads in English and Khmer, go through problems one by one with Alt + J, check before you send, learn step by step, and look up editor words. Your old settings are still here.',
    newsOk: 'Got it',
    practiceOn: 'Practice mode: nothing here is saved, so try anything.',
    // Edit
    thisRoad: 'Selected road',
    noName: 'No name',
    levelNow: 'Level {n}',
    lockedNote: 'This road is locked at level {n} and you are level {m}, so you can’t edit it yourself. Ask for it to be unlocked.',
    copyUnlock: 'Copy an unlock request',
    unlockPage: 'Where to ask',
    nameTitle: 'Road name',
    nameHint: 'English is the main name and Khmer is the alternate name. Write words in full. If you aren’t sure, don’t guess.',
    nameEn: 'English name (main)',
    nameKm: 'Khmer name (alternate)',
    nameIdeas: 'You could use:',
    nameNear: 'Joined roads:',
    nameSplit: 'Move into two boxes',
    nameApply: 'Name this road',
    nameNeedEn: 'Enter the English name first. Khmer goes in as the alternate name.',
    nameWrongEn: 'The English box has Khmer letters. Put them in the box below.',
    nameWrongKm: 'The Khmer box has no Khmer letters yet.',
    nameNoCity: 'No city found for this road. Fill in its Address in Waze first.',
    didName: 'name is {name}',
    lawHint: 'With no sign, Cambodian law sets 40 for cars in town and 80 outside town.',
    // Before you save
    beforeTitle: 'Before you save',
    beforeNone: 'You have no unsaved edits yet.',
    beforeEdits: 'Unsaved edits: {n}',
    beforeHigh: 'Serious problems on roads you edited: {n}',
    beforeHighNone: 'No serious problems on roads you edited',
    beforeLow: 'Minor notes: {n}. Take a look',
    beforeMetric: 'Speeds are shown in km/h',
    beforeImperial: 'Speeds are still shown in mph',
    beforeLeft: 'Suggestions left today: about {n}',
    beforeReady: 'This looks ready. Look at the map once more, then save it yourself.',
    look: 'Look',
    noteTitle: 'Note for the reviewer',
    noteHint: 'Reviewers approve sooner when they know how you know. Choose, copy, then paste it when Waze asks for the reason, after you press Send for review.',
    noteSources: { sign: 'saw the sign', drive: 'I drive here', photo: 'satellite image', view: 'Street View', local: 'people who live here' },
    noteNew: 'New roads: {n}',
    noteChanged: 'Changed roads: {n}',
    noteSource: 'Source: {list}',
    noteEmpty: 'Edit a road first, and the note appears here.',
    noteCopy: 'Copy the note',
    waitingTitle: 'Suggestions waiting for review here',
    // Learn
    search: 'Search lessons and words',
    searchNone: 'Nothing found. Try a shorter word, in Khmer or English.',
    parts: { path: 'Start', lessons: 'Lessons', words: 'Words', local: 'Cambodia', keys: 'Keys' },
    pathIntro: 'Take one step at a time. The script ticks a step when you do it. You can also tick it yourself.',
    pathDone: 'Well done! You finished every step. Now help one more new editor.',
    pathCount: '{n} of {m} steps',
    path: {
      units: ['Switch to km/h', 'Cambodia uses km/h. If the editor shows mph, a button to switch appears in the Problems tab.'],
      practice: ['Try practice mode', 'Sign out of Waze, then press Try practice mode at the top right. If you see switch now, press it to load the map of Cambodia. Nothing is saved there, so you can’t break the real map.'],
      show: ['Look at one problem on the map', 'In the Problems tab choose “All on screen”, then press Next. Read “Why?” to understand it.'],
      select: ['Select a road', 'Click a road on the map, then open the Edit tab to see its name, type and lock level.'],
      draw: ['Draw a road and join it', 'Press I. Click on an old road to start, click along the way, and double-click to finish. A round dot shows where they join.'],
      name: ['Name a road, or set None', 'Select the road and use “Road name” in the Edit tab. If you don’t know the name, set None.'],
      before: ['Check before you save', 'Open the Review tab and look at “Before you save”. Fix the serious problems first.'],
      save: ['Save your first work', 'Sign in, fix one small road near your home that you know well, then press Save yourself.'],
      hello: ['Say hello to the community', 'Open the Waze Cambodia forum and say hello. Senior editors there can help you and unlock roads.'],
    },
    openForum: 'Open the Cambodia forum',
    workTitle: 'My work',
    workToday: 'Today',
    workWeek: '7 days',
    workTotal: 'Total',
    workStreak: 'Days in a row',
    workNote: 'Roads you saved with this script on, in this browser. It isn’t Waze’s official edit count.',
    workGoal: 'Next goal: {n} roads',
    workNone: 'Save your first road and your numbers appear here.',
    profile: 'My page on Waze',
    localIntro: 'Signs always come first. These numbers are for when there is no sign.',
    local: [
      ['Speed with no sign', [['In town', '40 km/h'], ['Motorbikes and tricycles in town', '30 km/h'], ['Outside town', '80 km/h'], ['Outside town, divided road with 4 or more lanes', '90 km/h'], ['By a school', '30 km/h'], ['Phnom Penh to Sihanoukville expressway', '120 km/h']], 'Sub-decree on vehicle speeds, 2015, Article 5. The school and expressway numbers come from other public guidance. Always check the signs.'],
      ['Lock levels people use', [['Street', 'Level 1'], ['Primary Street', 'Level 2 to 3'], ['Minor Highway', 'Level 4'], ['Major Highway, Freeway', 'Level 5']], 'From a Cambodia community discussion in 2019. Not an official rule.'],
      ['Road names', [['Main name', 'Street 271'], ['Alternate name', 'ផ្លូវលេខ ២៧១'], ['Don’t write', 'St. 271 ផ្លូវ ២៧១']], 'From a Cambodian editor’s proposal on the Waze forum, October 2026. Not an official rule.'],
      ['Editor levels', [['Level 1', '10 suggestions a day'], ['Level 2', '3,000 edits'], ['Level 3', '25,000 edits'], ['Level 4 and up', 'needs approval']], 'From Waze’s help pages.'],
    ],
    linksTitle: 'Where to ask and learn more',
    links: { forum: 'Waze Cambodia forum', unlock: 'Ask to unlock a road', wiki: 'Waze map editing guides (English)', training: 'Wazer to Wazer: training (English)', script: 'Report a problem with this script', odc: 'WME Cambodia Open Data: open data layers (a script by Sovichet)' },
    textSize: 'Text size',
    sizes: { 1: 'Normal', 1.15: 'Large', 1.3: 'Very large' },
    keyNext: 'Next problem',
    keyBack: 'Previous problem',
    stepDone: 'I did this',
    workThanks: 'Roads saved: {n}. Thank you for helping the map of Cambodia!',
    namePlace: 'Example: {name}',
    newTab: 'opens in a new tab',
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
      trap: {
        title: 'One-way road with no way in or out',
        detail: 'At this end cars can get in but not out, or can’t get in at all.',
        why: 'Check the direction of this road and of the roads joined to it. If cars may drive both ways, make it two-way.',
      },
      direction: {
        title: 'Direction isn’t set',
        detail: 'This road doesn’t say which way cars go.',
        why: 'Select the road and set it to two-way or one-way. Without a direction, Waze can’t use it.',
      },
      overlap: {
        title: 'Two roads lie on each other',
        detail: 'Two roads leave the same junction and cover each other.',
        why: 'Someone may have drawn the same road twice. Keep the older one and fix the newer one, or drag them apart.',
      },
      bend: {
        title: 'Road folds back on itself',
        detail: 'The line turns back very sharply at this point.',
        why: 'One point may be in the wrong place. Zoom in, then drag or remove it. If the road really bends like this, press “It’s right”.',
      },
      halfSpeed: {
        title: 'Speed limit on one side only',
        detail: 'This two-way road has a speed limit in one direction only.',
        why: 'Look for the sign in the other direction and add the speed if you are sure of it.',
      },
      height: {
        title: 'Unusual elevation',
        detail: 'This road’s elevation is {v}.',
        why: 'A normal road is Ground and a simple bridge is 1. A large number may be a slip.',
      },
      fast: {
        title: 'Speed limit is very high',
        detail: '{v} km/h is above Cambodian law for this type of road.',
        why: 'The law allows 90 at most outside town, and 120 on an expressway. Check the sign again. If the sign really says so, press “It’s right”.',
      },
      nameMixed: {
        title: 'Khmer and English in one name',
        detail: 'Name now: {name}',
        why: 'The voice guidance can read a mixed name wrongly. Put English as the main name and Khmer as the alternate name.',
      },
      nameKhmer: {
        title: 'Main name is only in Khmer',
        detail: 'Name now: {name}',
        why: 'A proposal on the Waze Cambodia forum is English as the main name, so everyone can find it, and Khmer as the alternate name.',
      },
      nameShort: {
        title: 'Street name is shortened',
        detail: 'Write {name} in full: {full}.',
        why: 'A proposal on the Waze Cambodia forum is to write full words, so the voice reads them well. For main roads, ask a senior editor first.',
      },
      name: {
        title: 'Extra space or hidden character in the name',
        detail: 'There is an extra space, or a character you can’t see, in {name}.',
        why: 'Waze may treat it as a different street. Enter the name again under “Road name” and the script cleans it.',
      },
      node: {
        title: 'Junction may not be needed',
        detail: 'These two parts have the same details, and no other road joins here.',
        why: 'They can be one road: select the junction and delete it. If you keep it for a reason, press “It’s right”.',
      },
    },
    guideIntro: 'A summary of Wazeopedia and of what Cambodian editors discuss. Press a lesson to read it.',
    guide: [
      ['Draw a new road', 'Draw only roads you know are real and that cars can use. Look first whether the road is already there.', ['Zoom in until you see the road clearly on the satellite image.', 'Press I, then click the old road where the new one starts.', 'Click along the middle of the road. Add a point only where it bends.', 'Double-click to finish, then set its name, type and direction.']],
      ['Join roads', 'A road’s end has to sit on the other road. A round dot means they’re joined. Roads that only look like they touch may not be.', ['Select the road and drag its end onto the other road.', 'Let go when you see the round dot.', 'If a wall or canal separates them, leave them apart.']],
      ['Street names', 'Every road needs its Street set. English is the main name and Khmer the alternate name. Never put both in one box.', ['Select the road and open “Road name” in the Edit tab.', 'Write words in full: Street 271, not St. 271.', 'If you don’t know the name, set None. Don’t guess.']],
      ['Turns', 'A green arrow means drivers may turn. A red arrow means they may not. A wrong arrow sends drivers the wrong way.', ['After joining roads, click the junction to see its arrows.', 'Press W to allow all of them.', 'Block only the turns that a sign forbids or that really can’t be made.']],
      ['Direction', 'A new road has to be set as two-way or one-way.', ['Select the road and press R to change its direction.', 'Compare the arrows on the road with the signs.', 'If you aren’t sure, look at Street View or ask someone who lives there.']],
      ['Road types', 'The type tells Waze how important a road is. Most roads in a village or borey are Street.', ['Street: a normal road in a village or city.', 'Parking Lot Road: a road inside a car park.', 'Private Road: a road that not everyone may enter.', 'Narrow alleys and main roads: ask a senior editor before you change them.']],
      ['Speed limits', 'Switch to km/h first. Use the speed on the sign, and check both directions.', ['See the sign yourself or in Street View. Check the date of the photo too.', 'Cut the road where the speed changes.', 'If there is no sign, read “Cambodia” and don’t guess.']],
      ['Keep it simple', 'Fewer points make a clean road that is easy to fix. You don’t need to follow every small bend.', ['Remove a point you don’t need: hold the mouse over it and press D.', 'Don’t split a road in two if the middle strip is under 5 m wide.']],
      ['Cut and split', 'Cut a road where its name, type or speed changes part way. Split it into two one-way roads only when a real strip divides it.', ['Press Alt + C, then click the road where you want the cut.', 'After a split, check the turns at both ends.']],
      ['Bridges', 'Roads that pass over each other need no junction.', ['Select the road on the bridge and set Elevation to 1.', 'Leave the road below at Ground.']],
      ['Loops and roundabouts', 'A loop needs at least 3 parts, each at least 5 m long.', ['For a real roundabout, press O and draw Waze’s own roundabout.', 'For a loop road in a borey, add junctions until it has 3 parts.']],
      ['Keep old roads', 'Deleting a road loses its speed history. Where you can, fix the old road instead of drawing a new one.', ['Drag the old road to the right place.', 'Fix its name and direction.', 'Delete it only when no road is there in real life.']],
      ['Locked roads', 'Main roads are locked to protect them from mistakes. If the lock is above your level, you can ask for it to be opened.', ['Select the road and see its lock level in the Edit tab.', 'Press “Copy an unlock request” and write your reason.', 'Paste it into the Waze Cambodia forum.']],
      ['Before you send', 'Level 1 editors can send 10 suggestions a day, with up to 10 changes in each. Make each one good.', ['Open the Review tab and look at “Before you save”.', 'Fix the serious problems first.', 'Copy the note that tells the reviewer how you know.']],
    ],
    words: [
      ['Segment', 'One piece of road, from one junction to the next.'],
      ['Node, Junction', 'The round dot where roads join, or the end of a road.'],
      ['Geometry point', 'A small point on the line that bends it along the real road.'],
      ['Address', 'The country, city and street name.'],
      ['Street name', 'The road’s main name, shown on the map.'],
      ['Alternate name', 'A second name for the road. The Khmer name goes here.'],
      ['None', 'Says that the road has no name, or that nobody knows it.'],
      ['Direction', 'Which way cars may drive.'],
      ['Two-way', 'Cars may drive both ways.'],
      ['One-way', 'Cars may drive one way only.'],
      ['Turn', 'Going from one road onto another. Green is allowed, red is not.'],
      ['U-turn', 'Turning back on the same road.'],
      ['Speed limit', 'The highest speed allowed, from the sign.'],
      ['Elevation', 'The height of a road. Ground is normal, 1 is a bridge, -1 is a tunnel.'],
      ['Lock', 'Protects a road. The number, 1 to 6, is the level needed to edit it.'],
      ['Level, Rank', 'An editor’s level, from 1 to 6.'],
      ['Permalink', 'A link to this place on the map, to share with other editors.'],
      ['Street', 'A normal road in a village, borey or city.'],
      ['Primary Street', 'An important city road that many cars use.'],
      ['Minor Highway', 'A smaller main road between towns and districts.'],
      ['Major Highway', 'A main road, such as a national road.'],
      ['Freeway', 'A fast road with no traffic lights.'],
      ['Ramp', 'A road on or off a freeway or flyover.'],
      ['Private Road', 'A private road. Waze doesn’t send other drivers through it.'],
      ['Parking Lot Road', 'A road inside a car park.'],
      ['Off-road', 'A rough track that is hard to drive. Waze avoids it where it can.'],
      ['Unpaved', 'Dirt or gravel, with no asphalt or concrete.'],
      ['Roundabout', 'A circle that cars drive around.'],
      ['Junction box', 'A box for a complicated junction. For senior editors.'],
      ['Restriction', 'A ban at certain hours or for certain vehicles.'],
      ['Closure', 'A road that is closed for a while.'],
      ['House number', 'The number of a house.'],
      ['Place', 'A shop, school, car park or other spot.'],
      ['Speed camera', 'A camera that catches speeding cars.'],
      ['GPS points', 'Colored dots that show where Waze drivers have driven.'],
      ['Satellite imagery', 'Photos from space. They can be older than the real road.'],
      ['Update request (UR)', 'A driver’s report that something on the map is wrong.'],
      ['Map problem (MP)', 'A problem that Waze’s own system found.'],
      ['Edit suggestion', 'An edit that waits for a senior editor to approve it.'],
      ['Area Manager (AM)', 'An editor who looks after one area.'],
      ['Tile build', 'When Waze refreshes the map. Your edits show in the phone app after it.'],
      ['Practice mode', 'A place to try editing without touching the real map.'],
      ['Wazeopedia', 'The Waze community’s official guide.'],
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
      ['E', 'Edit the road’s Address'],
      ['Ctrl + A', 'Select the whole street'],
      ['Shift + D', 'Show roads with no name'],
      ['Shift + G', 'Show GPS points'],
      ['Alt + P', 'Copy a permalink'],
      ['Alt + K', 'Open or close Road Check'],
      ['Alt + J', 'Next problem'],
      ['Alt + Shift + J', 'Previous problem'],
      ['Alt + N', 'Set None on the selected road'],
      ['Alt + C', 'Cut a road'],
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
  const CUT_LAYER = 'Road Check cut';
  const GAPS = [5, 6, 8, 10, 12, 15, 20, 25, 30];
  const COLORS = { high: '#e8710a', low: '#0a66c2', noName: '#8e24aa', noKhmer: '#3949ab', noSpeed: '#d81b60', deadEnd: '#00838f', unpaved: '#8d5524', locked: '#c62828' };
  const ROAD_TYPES = [1, 2, 22, 17, 20, 8]; // streets only: bigger roads need a senior editor
  const SPEEDS = [20, 30, 40, 50, 60, 70, 80, 90, 100];
  const ALL_CHECKS = RoadCheckCore.ORDER;
  const COLOR_MODES = ['off', 'problems', 'noName', 'noKhmer', 'noSpeed', 'deadEnd', 'unpaved', 'locked'];
  const NEWS = 4.3; // raise this when a version has news to show
  const SIZES = [1, 1.15, 1.3];
  const STEPS = Object.keys(ROAD_CHECK_TEXT.en.path);
  const GOALS = [1, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000];
  // Opened only when someone presses them
  const LINKS = {
    forum: 'https://www.waze.com/discuss/c/editors/cambodia/4161',
    unlock: 'https://www.waze.com/discuss/c/editors/cambodia/unlock-requests/4162',
    wiki: 'https://www.waze.com/discuss/c/wazeopedia/communityhub-wazeopedia/map-editing-guides/5261',
    training: 'https://sites.google.com/view/wazertowazer/home',
    script: 'https://github.com/im4tta/wazehelper/issues',
    odc: 'https://greasyfork.org/scripts/612920',
  };
  const SCHOOLS = RoadCheckCore.schoolsOf(ROAD_CHECK_SCHOOLS);
  // Five schools with more detail. Their point only helps to find them, the same as in the long list
  const FIVE = ROAD_CHECK_PHNOM_PENH.map((g) => ({ ...g, five: true, lat: g.near.lat, lon: g.near.lon, where: { km: g.where[0], en: g.where[1] } }));
  const PLACES = [...SCHOOLS, ...FIVE];
  const SCHOOL_LAYER = 'Road Check schools';
  const LIST_LAYER = 'Road Check list';
  const LIST_STORE = `${STORE}:lists`;
  const MARK_STORE = `${STORE}:marks`;
  const SIGN_SPEEDS = [20, 30, 40, 0]; // 0: the sign shows no speed
  const log = (...args) => console.info('[Road Check]', ...args);

  const saved = (() => {
    try {
      return JSON.parse(localStorage.getItem(STORE)) || {};
    } catch {
      return {};
    }
  })();
  const plain = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? x : {});
  const savedLists = () => {
    try {
      const marks = plain(JSON.parse(localStorage.getItem(MARK_STORE)));
      const lists = JSON.parse(localStorage.getItem(LIST_STORE));
      return (Array.isArray(lists) ? lists : []).slice(0, 6).map((x) => RoadCheckCore.listFrom({ ...plain(x), marks: plain(marks[x?.name]) })).filter(Boolean);
    } catch {
      return [];
    }
  };
  /** Answers about schools, read back carefully: only known schools, only known values. */
  const answersFrom = (list) => Object.fromEntries(SCHOOLS.filter(({ key }) => plain(plain(list)[key]) === plain(list)[key]).map(({ key }) => {
    const a = list[key];
    const spot = Array.isArray(a.spot) && a.spot.length === 2 && a.spot.every(Number.isFinite) ? a.spot : null;
    return [key, { sign: ['y', 'n'].includes(a.sign) ? a.sign : '', speed: SIGN_SPEEDS.includes(a.speed) ? a.speed : null, spot, done: a.done === true, note: typeof a.note === 'string' ? a.note.slice(0, 200) : '' }];
  }));
  /** Records of the five, read back carefully in the same way. */
  const spotFrom = (x) => (Array.isArray(x) && x.length === 2 && x.every(Number.isFinite) ? x : null);
  const legFrom = (l) => ({ ev: l.ev, day: typeof l.day === 'string' ? l.day.slice(0, 10) : '', proof: typeof l.proof === 'string' ? l.proof.slice(0, 200) : '', sign: ['y', 'n'].includes(l.sign) ? l.sign : '', speed: SIGN_SPEEDS.includes(l.speed) ? l.speed : null, hours: typeof l.hours === 'string' ? l.hours.slice(0, 120) : null, start: spotFrom(l.start), end: l.end === 'x' ? 'x' : spotFrom(l.end) });
  const zonesFrom = (list) => Object.fromEntries(FIVE.filter(({ key }) => Object.keys(plain(plain(list)[key])).length).map(({ key, dirs }) => {
    const r = list[key];
    const legs = dirs.map(([d]) => d).filter((d) => ['s', 'p'].includes(plain(r[d]).ev)).map((d) => [d, legFrom(r[d])]);
    return [key, { ...Object.fromEntries(legs), done: r.done === true, note: typeof r.note === 'string' ? r.note.slice(0, 200) : '' }];
  }));
  const settings = {
    zones: zonesFrom(saved.zones),
    schools: answersFrom(saved.schools),
    scRoad: SCHOOLS.some((x) => x.road === saved.scRoad) ? saved.scRoad : '',
    scProvince: SCHOOLS.some((x) => x.province === saved.scProvince) ? saved.scProvince : '',
    scTodo: saved.scTodo === true,
    scMap: saved.scMap === true,
    ...Object.fromEntries(['liName', 'liGroup', 'liRoad'].map((k) => [k, typeof saved[k] === 'string' ? saved[k] : ''])),
    liTodo: saved.liTodo === true,
    lang: saved.lang === 'en' ? 'en' : 'km',
    scope: saved.scope === 'all' ? 'all' : 'mine',
    gap: [5, 10, 15, 20, 30].includes(saved.gap) ? saved.gap : 15,
    rings: saved.rings !== false,
    color: COLOR_MODES.includes(saved.color) ? saved.color : 'problems',
    space: GAPS.includes(saved.space) ? saved.space : 10,
    joinEnds: saved.joinEnds !== false,
    stay: saved.stay === true,
    off: Array.isArray(saved.off) ? saved.off.filter((c) => ALL_CHECKS.includes(c)) : [],
    right: Array.isArray(saved.right) ? saved.right.slice(-500) : [],
    presets: Array.isArray(saved.presets) ? saved.presets.slice(0, 6) : [],
    seen: Array.isArray(saved.seen) ? saved.seen.slice(-300) : [],
    sent: saved.sent && typeof saved.sent === 'object' && Array.isArray(saved.sent.ids) ? saved.sent : { day: '', user: '', ids: [] },
    pos: saved.pos && Number.isFinite(saved.pos.x) && Number.isFinite(saved.pos.y) ? saved.pos : null,
    size: SIZES.includes(saved.size) ? saved.size : 1,
    path: Object.fromEntries(STEPS.filter((x) => plain(saved.path)[x] === true).map((x) => [x, true])),
    startHide: saved.startHide === true,
    news: Object.keys(saved).length ? Number(saved.news) || 0 : NEWS, // a new user has no old version to compare with
    work: { days: Object.fromEntries(Object.entries(plain(plain(saved.work).days)).filter(([, n]) => Number.isFinite(n) && n > 0).sort().slice(-60)), total: Math.max(0, Number(plain(saved.work).total) || 0) },
  };
  const persist = () => {
    try {
      localStorage.setItem(STORE, JSON.stringify(settings));
    } catch {
      /* private window: settings last until the page closes */
    }
  };

  const state = { sdk: null, findings: [], open: false, tab: 'check', why: null, active: null, imperial: false, status: 'wait', layer: false, cutLayer: false, cutting: false, segments: [], colorLayer: false, colorCount: 0, selected: [], road: null, draft: {}, types: [], reviews: [], user: null, toast: null,
    all: [], own: [], kind: '', at: 0, practice: false, unsaved: null, pending: 0, address: null, form: null, near: [], sources: new Set(), part: 'path', query: '', lesson: null, step: null, profile: null,
    school: null, scAt: 0, scFrom: null, scQuery: '', scWaze: null, scFive: false, scDir: 'a', scLayer: false, scDrawn: '', scBox: null,
    lists: savedLists(), liAt: null, liPlace: 0, liFrom: null, liQuery: '', liNear: null, liPaste: false, liText: '', liDrop: false, liLayer: false, liDrawn: '' };
  const edited = new Set(); // roads this person edited, and the roads joined to a junction they edited
  const touched = new Set(); // only the roads this person edited

  const words = () => ROAD_CHECK_TEXT[settings.lang];
  const fill = (text, vars) => String(text).replace(/\{(\w+)\}/g, (all, key) => (key in vars ? String(vars[key]) : all));
  const t = (key, vars = {}) => fill(words()[key] ?? ROAD_CHECK_TEXT.en[key] ?? key, vars);
  const fText = (f, part, lang = settings.lang) => {
    const metres = f.metres == null ? '' : f.metres < 1 ? '1' : String(Math.round(f.metres));
    return fill(ROAD_CHECK_TEXT[lang].findings[f.type][part], { d: metres, v: f.value ?? '', name: RoadCheckCore.tidyName(f.name), full: RoadCheckCore.writeInFull(f.name) });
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
      else if (key === 'value') node.value = value; // set again after the options are in, for a select
      else if (value === true) node.setAttribute(key, '');
      else if (value !== false && value != null) node.setAttribute(key, value);
    }
    for (const child of children.flat(Infinity)) if (child != null && child !== false && child !== '') node.append(child);
    if (tag === 'select' && 'value' in props) node.value = props.value;
    return node;
  }

  /** A link that opens in a new tab, and only when someone presses it. */
  const link = (href, label, onclick) => el('a', { href, target: '_blank', rel: 'noopener noreferrer', title: t('newTab'), onclick: onclick || (() => {}) }, label);
  const button = (label, onclick, props = {}) => el('button', { type: 'button', ...props, class: `btn ${props.class || ''}`.trim(), onclick }, label);

  const CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; }
    .root { position: fixed; z-index: 9000; width: max-content; color: #1f2933; font: 14px/1.6 "Noto Sans Khmer", "Kantumruy Pro", "Khmer OS Siemreap", "Khmer OS", "Leelawadee UI", "Khmer UI", "Segoe UI", Roboto, sans-serif; }
    button { font: inherit; color: inherit; cursor: pointer; }
    button:focus-visible, input:focus-visible, select:focus-visible, a:focus-visible { outline: 2px solid #0a66c2; outline-offset: 2px; }
    .pill { display: flex; align-items: center; gap: 8px; height: 40px; padding: 0 14px; border: 1px solid #d5dbe1; border-radius: 20px; background: #fff; box-shadow: 0 2px 8px rgba(0,0,0,.18); font-weight: 600; }
    .dot { min-width: 24px; height: 24px; padding: 0 7px; border-radius: 12px; background: #e6f4ea; color: #1b6e35; font-size: 13px; line-height: 24px; text-align: center; }
    .dot.bad { background: #ffe3c2; color: #7a3d00; }
    .panel { width: 384px; max-width: calc((100vw - 24px) / var(--size, 1)); max-height: min(660px, calc(var(--room, 100vh) / var(--size, 1))); zoom: var(--size, 1); display: flex; flex-direction: column; border: 1px solid #d5dbe1; border-radius: 12px; background: #fff; box-shadow: 0 6px 24px rgba(0,0,0,.22); overflow: hidden; }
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
    .chips button { min-height: 32px; min-width: 40px; padding: 2px 9px; border: 1px solid #c5ced6; border-radius: 16px; background: #fff; font-size: 13px; }
    .chips button[aria-pressed="true"] { border-color: #0a66c2; background: #e8f1fb; font-weight: 600; }
    .tool { margin: 0 0 12px; padding: 0 0 12px; border-bottom: 1px solid #e3e8ec; }
    .tool h3 { margin-top: 0; }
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
    a { color: #0a5aad; }
    input[type="text"], input[type="search"] { width: 100%; height: 36px; padding: 0 10px; border: 1px solid #c5ced6; border-radius: 8px; background: #fff; color: inherit; font: inherit; }
    .flow { position: sticky; top: -12px; z-index: 1; display: flex; align-items: center; gap: 6px; margin: 0 -14px 8px; padding: 8px 14px; background: #fff; border-bottom: 1px solid #e3e8ec; }
    .flow span { flex: 1; font-size: 13px; }
    .pickone { width: 100%; margin-bottom: 8px; }
    input[type=file] { display: block; width: 100%; height: auto; margin: 0; }
    textarea { box-sizing: border-box; margin-bottom: 6px; padding: 8px; border: 1px solid #c5ced6; border-radius: 8px; font: inherit; }
    .about { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 3fr); gap: 3px 10px; margin: 8px 0; font-size: 13px; overflow-wrap: anywhere; }
    .about dt { color: #52606d; }
    .about dd { margin: 0; }
    .now b { display: block; font-size: 14.5px; }
    .fieldtext { display: block; padding: 0; margin: 0 0 10px; }
    .fieldtext > span { display: block; margin-bottom: 4px; font-weight: 600; font-size: 13.5px; }
    .warnline { margin: 0 0 8px; color: #8a3b00; font-size: 13px; }
    .list2 { margin: 0 0 10px; padding: 0; list-style: none; }
    .list2 li { display: flex; align-items: center; gap: 8px; min-height: 34px; padding: 3px 0; border-bottom: 1px solid #eef1f4; }
    .list2 li > span { flex: 1; }
    .mark { flex: none; width: 22px; height: 22px; border-radius: 11px; background: #e6f4ea; color: #1b6e35; font-weight: 700; line-height: 22px; text-align: center; }
    .mark.bad { background: #ffe3c2; color: #7a3d00; }
    .fold { margin-bottom: 6px; border: 1px solid #dde3e8; border-radius: 8px; }
    .fold > button { display: flex; align-items: center; gap: 10px; width: 100%; min-height: 40px; padding: 6px 12px; border: 0; border-radius: 8px; background: transparent; text-align: left; font-weight: 600; }
    .fold > button:hover { background: #f3f6f8; }
    .fold > div { padding: 0 12px 10px; }
    .fold p { margin: 0 0 8px; }
    .fold ol { margin: 0; padding-left: 22px; }
    .fold li { margin-bottom: 4px; }
    .fold .mark.todo { background: #eef1f4; color: #52606d; }
    .tabs2 { display: flex; flex-wrap: wrap; gap: 6px; margin: 10px 0; }
    .tabs2 button { min-height: 32px; padding: 2px 11px; border: 1px solid #c5ced6; border-radius: 16px; background: #fff; font-size: 13px; }
    .tabs2 button[aria-pressed="true"] { border-color: #0a66c2; background: #e8f1fb; font-weight: 600; }
    .words dt { font-weight: 600; margin-top: 8px; }
    .words { display: block; }
    .stats { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; margin: 6px 0; }
    .stats div { padding: 8px 4px; border-radius: 8px; background: #f3f6f8; text-align: center; font-size: 12px; line-height: 1.4; }
    .stats b { display: block; font-size: 18px; line-height: 1.5; }
    .facts { width: 100%; border-collapse: collapse; font-size: 13px; }
    .facts td { padding: 5px 0; border-bottom: 1px solid #eef1f4; vertical-align: top; }
    .facts td:last-child { padding-left: 10px; font-weight: 600; text-align: right; white-space: nowrap; }
    .quote { margin: 0 0 8px; padding: 8px 10px; border-radius: 6px; background: #f3f6f8; white-space: pre-wrap; font-size: 13px; }
    .list button.one { display: flex; align-items: center; gap: 8px; }
    .list button.one > span:first-child { flex: 1; }
    .list .tag, .card .tag { flex: none; }
    .card .sub { margin: 0 0 6px; color: #52606d; font-size: 13px; }
    .card .field { margin: 10px 0 0; }
    .tag.sign { background: #e6f4ea; color: #1b6e35; }
    .tag.none { background: #eef1f4; color: #45525e; }
    .tag.part { background: #fff1de; color: #7a3d00; }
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
    // An open panel needs some height, so a low button moves up while the panel is open
    const least = state.open ? Math.min(420, window.innerHeight - 16) : 52;
    const y = Math.max(8, Math.min(pos.y, window.innerHeight - least - 8));
    root.style.left = `${x}px`;
    root.style.top = `${y}px`;
    root.style.setProperty('--room', `${window.innerHeight - y - 8}px`);
    root.style.setProperty('--size', String(settings.size));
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

  /* ---- keep the keyboard's place when the panel is drawn again ---- */
  const nameOf = (node) => `${node.tagName}|${node.dataset.k || node.getAttribute('aria-label') || node.textContent}`;
  const FOCUSABLE = 'button, input, select, a';
  function rememberFocus() {
    const node = shadow.activeElement;
    if (!node) return null;
    const name = nameOf(node);
    const index = [...root.querySelectorAll(FOCUSABLE)].filter((x) => nameOf(x) === name).indexOf(node);
    const typed = node.tagName === 'INPUT' && /text|search/.test(node.type) ? [node.selectionStart, node.selectionEnd] : null;
    return { name, index, typed };
  }
  function restoreFocus(was) {
    if (!was) return;
    const same = [...root.querySelectorAll(FOCUSABLE)].filter((x) => nameOf(x) === was.name);
    const node = same[Math.min(was.index, same.length - 1)] || root.querySelector('main');
    node?.focus({ preventScroll: true });
    if (was.typed && node?.setSelectionRange) node.setSelectionRange(...was.typed);
  }

  /** Words typed in the panel must not work the editor's one-letter keys, such as W for all turns. */
  function guardKeys(event) {
    const [at] = event.composedPath();
    if (!at || !root.contains(at)) return;
    const typing = at.tagName === 'SELECT' || at.tagName === 'TEXTAREA' || (at.tagName === 'INPUT' && /text|search/.test(at.type));
    const own = (at.matches?.('button, a, input') && /^(Enter| |Tab)$/.test(event.key)) || (at.getAttribute?.('role') === 'tab' && /^(Arrow(Left|Right)|Home|End)$/.test(event.key));
    if (typing && event.altKey && !event.ctrlKey && /^Key[KJ]$/.test(event.code || '')) return; // open, next problem
    if (typing || own) event.stopImmediatePropagation();
    if (event.type !== 'keydown') return;
    if (typing && event.key === 'Escape') at.blur();
    if (typing && event.key === 'Enter' && !event.isComposing && at.dataset.k?.startsWith('name-')) root.querySelector('[data-k="name-go"]')?.click();
    if (at.getAttribute?.('role') === 'tab' && own && !/^(Enter| |Tab)$/.test(event.key)) {
      event.preventDefault();
      const tabs = [...root.querySelectorAll('nav [role="tab"]')];
      const i = tabs.indexOf(at);
      const next = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: tabs.length - 1 }[event.key];
      const go = tabs[(next + tabs.length) % tabs.length];
      go.click();
      root.querySelector(`nav [data-k="${go.dataset.k}"]`)?.focus();
    }
  }

  let composing = false;
  root.addEventListener('compositionstart', () => { composing = true; });
  root.addEventListener('compositionend', () => { composing = false; });

  function openTab(id) {
    state.open = true;
    state.tab = id;
    if (id === 'review' && state.pending) tick('before');
    render();
    if (id === 'schools') lookAround();
    if (id === 'list') lookNear();
  }

  let shownTab = null;
  function render() {
    drawSchools();
    drawList();
    if (composing) return void setTimeout(render, 400); // someone is in the middle of a letter
    const main = root.querySelector('main');
    const where = `${state.tab}${state.part}`;
    const scroll = shownTab === where ? main?.scrollTop || 0 : 0;
    const focus = rememberFocus();
    shownTab = where;
    root.replaceChildren();
    root.lang = settings.lang;
    const n = state.findings.length;
    if (!state.open) {
      root.append(
        el(
          'button',
          { class: 'pill', type: 'button', 'data-k': 'pill', title: `${t('open')} ${t('name')} (Alt + K)`, onclick: () => { state.open = true; render(); schedule(0); } },
          t('name'),
          el('span', { class: `dot ${n ? 'bad' : ''}` }, state.status === 'paused' ? '!' : state.status === 'ok' ? (n ? String(n) : '✓') : '…'),
        ),
      );
      place();
      if (focus) root.querySelector('.pill').focus({ preventScroll: true });
      return;
    }
    const tab = (id, label) =>
      el('button', { type: 'button', role: 'tab', 'data-k': `tab-${id}`, tabindex: state.tab === id || (state.tab === 'settings' && id === 'check') ? 0 : -1, 'aria-selected': String(state.tab === id), onclick: () => openTab(id) }, label);
    const body = el('main', { role: 'tabpanel', tabindex: -1 });
    const pages = { guide: renderGuide, road: renderRoad, colors: renderColors, review: renderReview, schools: renderSchools, list: renderList, settings: renderSettings, check: renderCheck };
    pages[state.tab](body);
    root.append(
      el(
        'section',
        { class: 'panel', role: 'dialog', 'aria-label': t('name') },
        el('header', { onpointerdown: startDrag }, el('h1', {}, t('name')), langSwitch(), el('button', { class: 'x', type: 'button', title: t('tabSettings'), 'aria-label': t('tabSettings'), 'aria-pressed': String(state.tab === 'settings'), onclick: () => openTab(state.tab === 'settings' ? 'check' : 'settings') }, '⚙'), el('button', { class: 'x', type: 'button', title: t('close'), 'aria-label': t('close'), onclick: () => { state.open = false; render(); } }, '×')),
        el('nav', { role: 'tablist' }, tab('check', t('tabCheck')), tab('road', t('tabRoad')), tab('list', t('tabList')), tab('schools', t('tabSchools')), tab('colors', t('tabColors')), tab('review', t('tabReview')), tab('guide', t('tabGuide'))),
        body,
        state.toast && el('div', { class: 'toast', role: 'status' }, el('span', {}, state.toast.message), state.toast.canUndo && el('button', { type: 'button', onclick: undoLast }, t('undo'))),
        el('footer', {}, t('footer')),
      ),
    );
    place();
    body.scrollTop = scroll;
    if (focus) restoreFocus(focus);
  }

  /* ---- Problems tab ---- */
  const inKind = () => (state.kind ? state.findings.filter((f) => f.type === state.kind) : state.findings);

  function renderCheck(body) {
    const scope = (id, label) =>
      el('button', { type: 'button', 'aria-pressed': String(settings.scope === id), onclick: () => { settings.scope = id; state.kind = ''; persist(); render(); schedule(0); } }, label);
    const done = STEPS.filter((x) => settings.path[x]).length;
    if (settings.news < NEWS) {
      body.append(el('div', { class: 'note' }, el('strong', {}, t('newsTitle')), el('div', {}, t('news')), button(t('newsOk'), () => { settings.news = NEWS; persist(); render(); }, { class: 'main' })));
    } else if (!settings.startHide && done < STEPS.length && (state.user?.rank ?? 0) <= 1) {
      body.append(
        el('div', { class: 'note' }, el('strong', {}, t('startTitle')), el('div', {}, t('startWords', { n: done, m: STEPS.length })),
          el('div', { class: 'btns', style: 'align-items:end' }, button(t('startGo'), () => { state.part = 'path'; openTab('guide'); }, { class: 'main' }), button(t('startHide'), () => { settings.startHide = true; persist(); render(); }))),
      );
    }
    if (state.practice) body.append(el('div', { class: 'note' }, t('practiceOn')));
    body.append(el('div', { class: 'seg' }, scope('mine', t('scopeMine')), scope('all', t('scopeAll'))));

    if (state.imperial) {
      body.append(el('div', { class: 'note warn' }, t('mph'), button(t('toMetric'), toMetric, { class: 'main' })));
    }
    if (state.status === 'paused') {
      body.append(el('div', { class: 'note warn', role: 'status' }, t('paused')));
      return;
    }
    const total = state.findings.length;
    body.append(
      el('div', { class: 'bar' }, el('strong', { role: 'status' }, total ? t('count', { n: total }) : ''), el('button', { class: 'link', type: 'button', onclick: () => schedule(0) }, t('recheck'))),
    );
    if (!total) {
      const text = state.status === 'zoom' ? t('zoom') : settings.scope === 'mine' && !edited.size ? t('noEdits') : t('none');
      body.append(el('div', { class: 'note' }, text, state.pending ? button(t('beforeTitle'), () => openTab('review'), { class: 'main' }) : ''));
      return;
    }
    const kinds = ALL_CHECKS.map((type) => [type, state.findings.filter((f) => f.type === type).length]).filter(([, count]) => count);
    if (kinds.length > 1 || state.kind) {
      body.append(
        el('select', { class: 'pickone', 'aria-label': t('filterLabel'), 'data-k': 'kind', value: state.kind, onchange: (e) => { state.kind = e.target.value; state.at = 0; state.active = null; render(); draw(); } },
          el('option', { value: '' }, t('allKinds', { n: total })), kinds.map(([type, count]) => el('option', { value: type }, t('kindOf', { title: words().findings[type].title, n: count })))),
      );
    }
    const list = inKind();
    const n = list.length;
    const i = list.findIndex((f) => f.key === state.active);
    body.append(
      el('div', { class: 'flow' }, el('span', { role: 'status' }, i < 0 ? t('pressNext') : t('position', { i: i + 1, n })),
        button(t('goBack'), () => step(-1), { title: 'Alt + Shift + J', 'data-k': 'flow-back' }), button(t('goNext'), () => step(1), { class: 'main', title: 'Alt + J', 'data-k': 'flow-next' })),
    );
    // Long lists come in pages, and the page with the current problem is the one that shows
    const from = Math.floor(Math.max(0, i) / MAX_SHOWN) * MAX_SHOWN;
    for (const f of list.slice(from, from + MAX_SHOWN)) body.append(card(f));
    if (n > MAX_SHOWN && !from) body.append(el('p', { class: 'small' }, t('more', { n: MAX_SHOWN })));
    const listButton = button(t('copyList'), () => copyText(list.slice(from, from + MAX_SHOWN).map((f, k) => `${from + k + 1}. ${fText(f, 'title')}: ${fText(f, 'detail')}\n${linkFor(f)}`).join('\n\n'), listButton, 'copyList'), { class: 'wide' });
    body.append(listButton);
  }

  /** Goes to the next or the previous problem, from the list or with Alt + J. */
  function step(by) {
    const list = inKind();
    if (!list.length) return void openTab('check');
    let i = list.findIndex((f) => f.key === state.active);
    // A problem that is fixed leaves the list, and the next one takes its place
    if (i < 0) i = state.active == null ? (by > 0 ? 0 : list.length - 1) : by > 0 ? state.at : state.at - 1;
    else i += by;
    i = (i + list.length) % list.length;
    state.at = i;
    state.open = true;
    state.tab = 'check';
    showOnMap(list[i]);
  }

  function toCard() {
    const main = root.querySelector('main');
    const active = main?.querySelector('.card.active');
    if (active) main.scrollTop = Math.max(0, active.offsetTop - main.offsetTop - 60);
  }

  const NAMES = ['name', 'nameMixed', 'nameKhmer', 'nameShort'];
  function card(f) {
    const openWhy = state.why === f.key;
    const named = NAMES.includes(f.type);
    const many = named && f.parts > 1;
    const copyButton = button(t('copy'), () => copyLink(f, copyButton), { 'data-k': `copy-${f.key}` });
    const helpButton = button(t('askHelp'), () => copyText(helpText(f), helpButton, 'askHelp'), { 'data-k': `help-${f.key}` });
    const nameButton = button(t('copyName'), () => copyText(RoadCheckCore.writeInFull(f.name), nameButton, 'copyName'), { class: 'fix' });
    return el(
      'article',
      { class: `card ${f.high ? 'high' : ''} ${state.active === f.key ? 'active' : ''}` },
      el('h2', {}, fText(f, 'title')),
      el('p', {}, fText(f, 'detail')),
      f.waiting && el('p', { class: 'small' }, t('waiting')),
      openWhy && el('p', { class: 'why' }, fText(f, 'why')),
      openWhy && many && el('p', { class: 'why' }, t('manyParts', { n: f.parts })),
      el(
        'div',
        { class: 'btns' },
        button(t('show'), () => { state.at = Math.max(0, inKind().indexOf(f)); showOnMap(f); }, { class: 'main', 'data-k': `show-${f.key}` }),
        f.type === 'street' && button(t('fixStreet'), () => fixStreet(f.ids[0]), { class: 'fix' }),
        f.type === 'loop' && button(t('fixLoop'), () => fixLoop(f.ids), { class: 'fix' }),
        f.type === 'turns' && button(t('fixTurns'), () => fixTurns(f.nodeId), { class: 'fix' }),
        many && (f.type === 'nameShort' || f.type === 'name') && nameButton,
        button(t('edit'), () => editRoad(f), { class: named && !many ? 'fix' : '', 'data-k': `edit-${f.key}` }),
        button(openWhy ? t('hideWhy') : t('why'), () => { state.why = openWhy ? null : f.key; render(); }, { 'aria-expanded': String(openWhy), 'data-k': `why-${f.key}` }),
        button(t('right'), () => markRight(f)),
        openWhy && [button(t('street3d'), () => streetView(f)), copyButton, helpButton],
      ),
    );
  }

  /** Both languages, because a senior editor who can help may not read Khmer. */
  const helpText = (f) =>
    ['km', 'en'].map((lang) => `${ROAD_CHECK_TEXT[lang].helpTitle}\n${fText(f, 'title', lang)}: ${fText(f, 'detail', lang)}`).join('\n\n') + `\n\n${linkFor(f)}`;

  async function streetView(f) {
    try {
      await state.sdk.StreetView.open({ lonLat: { lon: f.lon, lat: f.lat } });
    } catch (error) {
      log('no Street View here', error);
      toast(t('noPhoto'));
    }
  }

  /** Selects the first road of a problem and opens the Edit tab. Changes nothing. */
  async function editRoad(f) {
    showOnMap(f);
    await quietly(() => state.sdk.Editing.setSelection({ selection: { ids: [f.ids[0]], objectType: 'segment' } }), null);
    await readSelection();
    if (NAMES.includes(f.type) && state.form) {
      const { en, km } = RoadCheckCore.splitName(f.name);
      state.form.en = RoadCheckCore.writeInFull(en) || RoadCheckCore.englishFor(km);
      if (km) state.form.km = km;
      else state.form.km ||= RoadCheckCore.khmerFor(en);
    }
    openTab('road');
  }

  /* ---- Schools tab: a list of places to look at, one at a time ---- */
  const nowSchool = () => PLACES.find((x) => x.key === state.school) || null;
  const statusOf = (x) => (x.five ? RoadCheckCore.guideStatus(x, settings.zones[x.key]) : RoadCheckCore.schoolStatus(settings.schools[x.key]));
  const schoolList = () => (state.scFive ? FIVE : RoadCheckCore.pickSchools(SCHOOLS, { road: settings.scRoad, province: settings.scProvince, todo: settings.scTodo, query: state.scQuery, answers: settings.schools, from: state.scFrom }));
  const kmFar = (x) => { const d = RoadCheckCore.metresApart(state.scFrom, x) / 1000; return t('scFar', { d: d < 10 ? d.toFixed(1) : Math.round(d) }); };
  const signSpeed = (v, lang = settings.lang) => (v ? `${v} km/h` : ROAD_CHECK_TEXT[lang].scNoSpeed);

  const mapMiddle = async () => {
    const [w, s, e, n] = await state.sdk.Map.getMapExtent();
    return { lon: (w + e) / 2, lat: (s + n) / 2 };
  };

  /** Moves the map to a school. The point is beside the road, only for finding the place. */
  async function showSchool(x) {
    state.scFive = x.five === true;
    if (state.school !== x.key) state.scDir = 'a';
    state.school = x.key;
    state.scAt = Math.max(0, schoolList().indexOf(x));
    state.scWaze = null;
    state.open = true;
    state.tab = 'schools';
    render();
    const main = root.querySelector('main');
    const box = main?.querySelector('.flow');
    if (box) main.scrollTop = Math.max(0, box.offsetTop - main.offsetTop - 12);
    try {
      await state.sdk.Map.setMapCenter({ lonLat: { lon: x.lon, lat: x.lat }, zoomLevel: 18 });
    } catch (error) {
      log('could not move the map', error);
    }
    lookAround();
  }

  function stepSchool(by) {
    const list = schoolList();
    if (!list.length) return;
    let i = list.findIndex((x) => x.key === state.school);
    // A checked school can leave the list, and the next one takes its place
    if (i < 0) i = state.school == null ? (by > 0 ? 0 : list.length - 1) : by > 0 ? state.scAt : state.scAt - 1;
    else i += by;
    showSchool(list[(i + list.length) % list.length]);
  }

  /** Reads, and only reads, the school places and school zones that the editor has loaded near the open school. */
  async function lookAround() {
    const x = nowSchool();
    if (!x || !state.sdk || !state.open || state.tab !== 'schools') return;
    const { sdk } = state;
    const [w, s, e, n] = await quietly(() => sdk.Map.getMapExtent(), [0, 0, 0, 0]);
    const zoom = await quietly(() => sdk.Map.getZoomLevel(), 0);
    let found = null;
    if (zoom >= 16 && x.lon > w && x.lon < e && x.lat > s && x.lat < n) {
      const [venues, hazards] = await Promise.all([quietly(() => sdk.DataModel.Venues.getAll(), null), quietly(() => sdk.DataModel.PermanentHazards.getAll(), null)]);
      const { places, zones } = RoadCheckCore.aroundSchool(x, venues || [], hazards || []);
      found = { places: venues && places.slice(0, 3), zones: hazards && zones.slice(0, 2) }; // null: this part could not be read
    }
    if (state.school !== x.key || JSON.stringify(found) === JSON.stringify(state.scWaze)) return;
    state.scWaze = found;
    render();
  }

  function answer(x, change) {
    settings.schools[x.key] = { sign: '', speed: null, spot: null, done: false, note: '', ...settings.schools[x.key], ...change };
    persist();
    render();
  }

  async function useMiddle(x) {
    const at = await quietly(mapMiddle, null);
    if (!at || RoadCheckCore.metresApart(at, x) > 1500) return void toast(t('scSpotFar'));
    // Still exactly where the list put the map: that point is from another map, so it must not go into a request
    if (RoadCheckCore.metresApart(at, x) < 2) return void toast(t('scSpotSame'));
    answer(x, { spot: [Number(at.lon.toFixed(5)), Number(at.lat.toFixed(5))] });
  }

  /** Both languages, with the place the person chose on Waze's own map, never the point in the list. */
  function zoneRequest(x, a) {
    const url = linkFor({ ids: [], lon: a.spot[0], lat: a.spot[1] });
    return ['km', 'en'].map((lang) => {
      const w = ROAD_CHECK_TEXT[lang];
      return `${w.scAskTitle}: ${x[lang]}, ${x.where[lang]}\n${w.scAskSign}\n${fill(w.scAskSpeed, { v: signSpeed(a.speed, lang) })}\n${fill(w.scAskPlace, { url })}`;
    }).join('\n\n');
  }

  function wazeHas(x) {
    const found = state.scWaze;
    if (!found) return el('p', { class: 'small' }, t('scWazeShow'));
    return [
      el('ul', { class: 'list2' },
        found.zones && (found.zones.length ? found.zones.map((z) => el('li', {}, el('b', { class: 'mark' }, '✓'), el('span', {}, t('scZone', { v: signSpeed(z.speed), d: Math.round(z.metres) })))) : el('li', {}, el('span', {}, t('scZoneNone')))),
        found.places && (found.places.length ? found.places.map((v) => el('li', {}, el('b', { class: 'mark' }, '✓'), el('span', {}, t('scPlace', { name: v.name || t('scNoName'), d: Math.round(v.metres) })))) : el('li', {}, el('span', {}, t('scPlaceNone'))))),
      el('p', { class: 'small' }, t('scWazeNote')),
    ];
  }

  /* One of the five: what sources say on one side, what this person recorded for each direction on the other */
  function changeLeg(x, d, change) {
    const r = { done: false, note: '', ...settings.zones[x.key] };
    if (change) r[d] = { day: '', proof: '', sign: '', speed: null, hours: null, start: null, end: null, ...r[d], ...change };
    else delete r[d];
    r.done = false; // a changed record has to be compared with Waze again
    settings.zones[x.key] = r;
    if (!r.note && !x.dirs.some(([k]) => r[k])) delete settings.zones[x.key];
    persist();
    render();
  }

  async function useMiddleFor(x, d, part) {
    const at = await quietly(mapMiddle, null);
    const l = settings.zones[x.key]?.[d];
    if (!l) return;
    if (!at || RoadCheckCore.metresApart(at, x) > 1500) return void toast(t('scSpotFar'));
    if (RoadCheckCore.metresApart(at, x) < 2) return void toast(t('scSpotSame'));
    const other = l[part === 'start' ? 'end' : 'start'];
    if (Array.isArray(other) && RoadCheckCore.metresApart(at, { lon: other[0], lat: other[1] }) < 2) return void toast(t('zpSame'));
    changeLeg(x, d, { [part]: [Number(at.lon.toFixed(5)), Number(at.lat.toFixed(5))] });
  }

  function guideCard(x) {
    const n = settings.lang === 'km' ? 0 : 1;
    const other = settings.lang === 'km' ? 'en' : 'km';
    const r = settings.zones[x.key] || {};
    const d = state.scDir;
    const l = r[d] || {};
    const states = x.dirs.map(([k]) => RoadCheckCore.legState(r[k]));
    const step = RoadCheckCore.nextStep(r[d]);
    const status = statusOf(x);
    const chip = (label, on, change, k) => el('button', { type: 'button', 'data-k': `zp-${k}`, 'aria-pressed': String(on), onclick: () => changeLeg(x, d, change) }, label);
    const field = (label, ...inside) => el('div', { class: 'field' }, el('span', {}, label), inside);
    const typed = (key, label, value, change, props = {}) => el('label', { class: 'fieldtext', style: 'margin:10px 0 0' }, el('span', {}, label), el('input', { type: 'text', 'data-k': `zp-${key}`, value, ...props, oninput: (e) => change(e.target.value) }));
    const kmButton = button(t('scCopyKm'), () => copyText(x.km, kmButton, 'scCopyKm'), { 'data-k': 'sc-km' });
    const enButton = button(t('scCopyEn'), () => copyText(x.en, enButton, 'scCopyEn'), { 'data-k': 'sc-en' });
    const askButton = button(t('zpAsk'), () => copyText(RoadCheckCore.guideRequest(x, r, ([lon, lat]) => linkFor({ ids: [], lon, lat })), askButton, 'zpAsk'), { class: 'fix', 'data-k': 'zp-ask' });
    const spot = (part, label) => field(label, el('div', { class: 'btns' }, button(t('scSpotGo'), () => useMiddleFor(x, d, part), { 'data-k': `zp-${part}` }),
      part === 'end' && el('div', { class: 'chips' }, chip(t('zpNoEnd'), l.end === 'x', { end: 'x' }, 'noend'))),
    el('p', { class: 'small', style: 'margin:4px 0 0' }, Array.isArray(l[part]) ? `✓ ${t('scSpotOk')}: ${l[part][1]}, ${l[part][0]}` : t('scSpotHint')));
    return el('article', { class: 'card active' },
      el('h2', {}, x[settings.lang]),
      el('p', { class: 'sub', lang: other }, x[other]),
      el('p', { class: 'sub' }, x.where[settings.lang]),
      x.also && el('p', { class: 'sub' }, t('zpAlso', { name: x.also[n] })),
      el('p', { class: x.source ? 'sub' : 'warnline' }, t(x.source ? 'zpSource' : 'zpNoSource')),
      el('div', { class: 'btns' }, button(t('show'), () => showSchool(x), { class: 'main', 'data-k': 'sc-show' }), button(t('street3d'), () => streetView(x), { 'data-k': 'sc-street' }), kmButton, enButton),
      el('h3', {}, t('zpClaims')),
      el('ul', { class: 'list2' }, x.claims.map(([kind, page, ...text]) => el('li', {}, el('span', {}, el('strong', {}, words().zpKind[kind]), ` (${t('zpPage', { n: page })}): ${text[n]}`)))),
      el('p', { class: 'small' }, x.links.map(([name, url]) => [link(url, name), ' · ']), t('zpReport')),
      el('h3', {}, t('scWaze')), wazeHas(x),
      el('h3', {}, t('zpMine')),
      el('div', { class: 'seg', style: 'margin-top:6px' }, x.dirs.map((dir, i) => el('button', { type: 'button', 'data-k': `zp-dir-${dir[0]}`, 'aria-pressed': String(dir[0] === d), onclick: () => { state.scDir = dir[0]; render(); } }, dir[n + 1], el('span', { class: 'small', style: 'display:block' }, words().zpState[states[i]])))),
      field(t('zpProof'), el('div', { class: 'chips' }, chip(t('zpSite'), l.ev === 's', l.ev === 's' ? {} : { ev: 's', day: RoadCheckCore.dayKey(new Date()), proof: '', sign: '', speed: null, hours: null, start: null, end: null }, 'site'), chip(t('zpPicture'), l.ev === 'p', l.ev === 'p' ? {} : { ev: 'p', day: '', proof: '' }, 'picture')), l.ev === 'p' && el('p', { class: 'small', style: 'margin:4px 0 0' }, t('zpAgain'))),
      l.ev && [
        typed('day', t('zpDay'), l.day, (v) => changeLeg(x, d, { day: v.trim() }), { maxlength: 10, placeholder: RoadCheckCore.dayKey(new Date()) }),
        typed('proof', t('zpNote'), l.proof, (v) => changeLeg(x, d, { proof: v }), { maxlength: 200 }),
        field(t('zpSign'), el('div', { class: 'chips' }, chip(t('scYes'), l.sign === 'y', { sign: 'y' }, 'yes'), chip(t('scNo'), l.sign === 'n', { sign: 'n', speed: null, hours: null, start: null, end: null }, 'no'))),
      ],
      l.sign === 'y' && [
        field(t('scSpeed'), el('div', { class: 'chips' }, SIGN_SPEEDS.map((v) => chip(v ? String(v) : t('scNoSpeed'), l.speed === v, { speed: v }, `speed-${v}`)))),
        typed('hours', t('zpHours'), l.hours || '', (v) => changeLeg(x, d, { hours: v || null }), { maxlength: 120 }),
        el('div', { class: 'chips', style: 'margin-top:6px' }, chip(t('zpNoHours'), l.hours === '', { hours: '' }, 'nohours')),
        spot('start', t('zpStart')), spot('end', t('zpEnd')),
      ],
      l.ev && el('div', { class: 'note', role: 'status' }, step ? words().zpNext[step] : l.ev === 'p' ? t('zpVisit') : l.sign === 'n' ? t('scNoSign') : t('zpOk')),
      l.ev && button(t('zpClear'), () => changeLeg(x, d, null), { 'data-k': 'zp-clear' }),
      states.includes('y') && el('div', { class: 'note' }, state.scWaze?.zones?.length ? el('strong', {}, t('scHasZone')) : null, el('div', {}, t('zpAskHint')), el('div', { class: 'btns' }, askButton, status === 'sign' && button(t('scDone'), () => { settings.zones[x.key].done = true; persist(); render(); }, { 'data-k': 'zp-done' }))),
      typed('note', t('scNote'), r.note || '', (v) => {
        settings.zones[x.key] = { done: false, ...settings.zones[x.key], note: v };
        if (!v && !x.dirs.some(([k]) => settings.zones[x.key][k])) delete settings.zones[x.key];
        persist();
      }, { maxlength: 200 }),
      el('p', { class: 'small', style: 'margin:8px 0 0' }, link(LINKS.forum, t('openForum')), ' · ', link(`https://t.me/wazekhbot?start=sc_${x.key}`, t('scBot'))),
    );
  }

  function schoolCard(x) {
    if (x.five) return guideCard(x);
    const a = settings.schools[x.key] || {};
    const status = statusOf(x);
    const other = settings.lang === 'km' ? 'en' : 'km';
    const kmButton = button(t('scCopyKm'), () => copyText(x.km, kmButton, 'scCopyKm'), { 'data-k': 'sc-km' });
    const enButton = button(t('scCopyEn'), () => copyText(x.en, enButton, 'scCopyEn'), { 'data-k': 'sc-en' });
    const askButton = button(t('scAsk'), () => copyText(zoneRequest(x, a), askButton, 'scAsk'), { class: 'fix', 'data-k': 'sc-ask' });
    const chip = (label, on, change, k) => el('button', { type: 'button', 'data-k': `sc-${k}`, 'aria-pressed': String(on), onclick: () => answer(x, change) }, label);
    return el('article', { class: 'card active' },
      el('h2', {}, x[settings.lang]),
      el('p', { class: 'sub', lang: other }, x[other]),
      el('p', { class: 'sub' }, `${t('scRoad')} ${x.road} · ${x.where[settings.lang]} · ${x.levels.map((l) => words().scLevels[l]).join(', ')}`),
      x.unsure && el('p', { class: 'warnline' }, t('scUnsure')),
      el('div', { class: 'btns' }, button(t('show'), () => showSchool(x), { class: 'main', 'data-k': 'sc-show' }), button(t('street3d'), () => streetView(x), { 'data-k': 'sc-street' }), kmButton, enButton),
      el('h3', {}, t('scWaze')), wazeHas(x),
      el('div', { class: 'field' }, el('span', {}, t('scSign')), el('div', { class: 'chips' },
        chip(t('scYes'), a.sign === 'y', { sign: 'y' }, 'yes'), chip(t('scNo'), a.sign === 'n', { sign: 'n', speed: null, spot: null, done: false }, 'no'))),
      a.sign === 'y' && [
        el('div', { class: 'field' }, el('span', {}, t('scSpeed')), el('div', { class: 'chips' }, SIGN_SPEEDS.map((v) => chip(v ? String(v) : t('scNoSpeed'), a.speed === v, { speed: v }, `speed-${v}`)))),
        el('div', { class: 'field' }, el('span', {}, t('scSpot')), el('p', { class: 'small', style: 'margin:0 0 6px' }, a.spot ? `✓ ${t('scSpotOk')}` : t('scSpotHint')), button(t('scSpotGo'), () => useMiddle(x), { 'data-k': 'sc-spot' })),
      ],
      el('label', { class: 'fieldtext', style: 'margin:10px 0' }, el('span', {}, t('scNote')),
        el('input', { type: 'text', 'data-k': 'sc-note', maxlength: 200, value: a.note || '', oninput: (e) => { settings.schools[x.key] = { sign: '', speed: null, spot: null, done: false, ...settings.schools[x.key], note: e.target.value }; persist(); } })),
      status === 'none' && el('div', { class: 'note' }, t('scNoSign')),
      status === 'sign' && el('div', { class: 'note', role: 'status' }, state.scWaze?.zones?.length ? el('strong', {}, t('scHasZone')) : t('scReady'), el('div', { class: 'btns' }, askButton)),
      el('div', { class: 'btns' },
        status === 'sign' && button(t('scDone'), () => answer(x, { done: true }), { 'data-k': 'sc-done' }),
        status && button(t('scAgain'), () => { delete settings.schools[x.key]; persist(); render(); }, { 'data-k': 'sc-again' })),
      el('p', { class: 'small', style: 'margin:8px 0 0' }, status === 'sign' && [link(LINKS.forum, t('openForum')), ' · '], link(`https://t.me/wazekhbot?start=sc_${x.key}`, t('scBot'))),
    );
  }

  function fillSchools(box) {
    const list = schoolList();
    const x = nowSchool();
    const i = list.indexOf(x);
    box.replaceChildren(el('div', { class: 'bar' }, el('strong', { role: 'status' }, t('scCount', { n: list.length, d: (state.scFive ? FIVE : SCHOOLS).filter((y) => !['', 'part'].includes(statusOf(y))).length }))));
    if (!list.length) box.append(el('div', { class: 'note' }, t('scNone')));
    else {
      box.append(el('div', { class: 'flow' }, el('span', { role: 'status' }, i < 0 ? t('pressNext') : t('position', { i: i + 1, n: list.length })),
        button(t('goBack'), () => stepSchool(-1), { 'data-k': 'sc-back' }), button(t('goNext'), () => stepSchool(1), { class: 'main', 'data-k': 'sc-next' })));
    }
    if (x) box.append(schoolCard(x));
    const from = Math.floor(Math.max(0, i) / 20) * 20;
    box.append(el('div', { class: 'list' }, list.slice(from, from + 20).filter((y) => y !== x).map((y) =>
      el('button', { type: 'button', class: 'one', 'data-k': `sc-${y.key}`, onclick: () => showSchool(y) },
        el('span', {}, y[settings.lang], el('span', { class: 'small', style: 'display:block' }, `${y.five ? '' : `${t('scRoad')} ${y.road} · `}${y.where[settings.lang]}${state.scFrom && !y.five ? ` · ${kmFar(y)}` : ''}`)),
        statusOf(y) && el('span', { class: `tag ${statusOf(y)}` }, words().scStatus[statusOf(y)])))));
    if (list.length > 20 && !from) box.append(el('p', { class: 'small' }, t('scMore', { n: 20 })));
  }

  function renderSchools(body) {
    const box = el('div', {});
    const change = (what) => (e) => { settings[what] = e.target.value; state.school = null; persist(); render(); };
    const count = (what, value) => SCHOOLS.filter((x) => x[what] === value).length;
    const roads = [...new Set(SCHOOLS.map((x) => x.road))].sort((a, b) => parseInt(a, 10) - parseInt(b, 10) || a.localeCompare(b));
    const lang = settings.lang === 'km' ? 0 : 1;
    const provinces = Object.entries(ROAD_CHECK_SCHOOLS.provinces).sort((a, b) => a[1][lang].localeCompare(b[1][lang], settings.lang));
    const near = async () => { state.scFrom = await quietly(mapMiddle, null); state.scFive = false; state.school = null; render(); };
    const fiveButton = button(t('zpSheet'), () => copyText(RoadCheckCore.guideSheet(FIVE, settings.zones), fiveButton, 'zpSheet'), { class: 'wide', 'data-k': 'zp-sheet' });
    const sheetButton = button(t('scSheet'), () => copyText(RoadCheckCore.schoolSheet(SCHOOLS, settings.schools), sheetButton, 'scSheet'), { class: 'wide', 'data-k': 'sc-sheet' });
    body.append(...[
      el('p', { class: 'small', style: 'margin:0 0 8px' }, t(state.scFive ? 'zpIntro' : 'scIntro')),
      el('div', { class: 'seg' },
        el('button', { type: 'button', 'data-k': 'sc-best', 'aria-pressed': String(!state.scFrom && !state.scFive), onclick: () => { state.scFrom = null; state.scFive = false; state.school = null; render(); } }, t('scBest')),
        el('button', { type: 'button', 'data-k': 'sc-near', title: t('scNearAgain'), 'aria-pressed': String(!!state.scFrom && !state.scFive), onclick: near }, t('scNear')),
        el('button', { type: 'button', 'data-k': 'sc-five', 'aria-pressed': String(state.scFive), onclick: () => { state.scFive = true; state.school = null; render(); } }, t('zpTab'))),
      !state.scFive && [
      el('select', { class: 'pickone', 'data-k': 'sc-road', 'aria-label': t('scRoad'), value: settings.scRoad, onchange: change('scRoad') }, el('option', { value: '' }, t('scAllRoads')), roads.map((r) => el('option', { value: r }, t('scRoadN', { r, n: count('road', r) })))),
      el('select', { class: 'pickone', 'data-k': 'sc-province', 'aria-label': t('scProvince'), value: settings.scProvince, onchange: change('scProvince') }, el('option', { value: '' }, t('scAllProvinces')), provinces.map(([id, names]) => el('option', { value: id }, `${names[lang]} (${count('province', id)})`))),
      el('input', { type: 'search', 'data-k': 'sc-search', 'aria-label': t('scSearch'), placeholder: t('scSearch'), value: state.scQuery, oninput: (e) => { state.scQuery = e.target.value; state.school = null; fillSchools(box); drawSchools(); } }),
      el('label', {}, el('input', { type: 'checkbox', 'data-k': 'sc-todo', checked: settings.scTodo, onchange: (e) => { settings.scTodo = e.target.checked; persist(); render(); } }), el('span', {}, t('scTodo'))),
      ],
      el('label', {}, el('input', { type: 'checkbox', 'data-k': 'sc-map', checked: settings.scMap, onchange: (e) => showAllSchools(e.target.checked) }), el('span', {}, t('scMap'))),
      box,
      el('div', { style: 'margin-top:12px' }, state.scFive ? fiveButton : [sheetButton, el('p', { class: 'small' }, t('scSheetHint')), el('p', { class: 'small' }, t('scData'))]),
    ].flat().filter(Boolean));
    fillSchools(box);
  }

  async function showAllSchools(on, fromSwitch = false) {
    if (settings.scMap === on) return;
    settings.scMap = on;
    persist();
    render();
    if (!fromSwitch && state.scBox) await quietly(() => state.sdk.LayerSwitcher.setLayerCheckboxChecked({ name: state.scBox, isChecked: on }), null);
  }

  /** The schools as dots with names. The open one always shows while its tab is open. */
  async function drawSchools() {
    const { sdk } = state;
    if (!sdk) return;
    const now = state.open && state.tab === 'schools' ? state.school : null;
    const shown = PLACES.filter((x) => (settings.scMap && !!x.five === state.scFive) || x.key === now);
    const key = JSON.stringify([settings.lang, now, shown.map((x) => x.key + statusOf(x))]);
    if (key === state.scDrawn || (!shown.length && !state.scLayer)) return;
    state.scDrawn = key;
    try {
      if (!state.scLayer) {
        state.scLayer = true;
        await sdk.Map.addLayer({
          layerName: SCHOOL_LAYER,
          styleContext: { getLabel: ({ feature, zoomLevel }) => (zoomLevel >= 14 || feature?.properties?.active ? feature?.properties?.label || '' : '') },
          styleRules: [
            { style: { pointRadius: 8, strokeColor: '#fff', strokeWidth: 2, strokeOpacity: 1, fillColor: '#0a66c2', fillOpacity: 0.9, label: '${getLabel}', fontColor: '#1f2933', fontSize: '13px', fontWeight: 'bold', labelOutlineColor: '#fff', labelOutlineWidth: 4, labelYOffset: 20 } },
            { predicate: (p) => p.status === 'sign' || p.status === 'done', style: { fillColor: '#1b6e35' } },
            { predicate: (p) => p.status === 'none', style: { fillColor: '#7b8794' } },
            { predicate: (p) => p.status === 'part', style: { fillColor: '#e8710a' } },
            { predicate: (p) => p.active === true, style: { pointRadius: 13, strokeColor: '#e8710a', strokeWidth: 4 } },
          ],
        });
        await quietly(() => sdk.Events.trackLayerEvents({ layerName: SCHOOL_LAYER }), null);
      }
      await sdk.Map.removeAllFeaturesFromLayer({ layerName: SCHOOL_LAYER });
      if (key !== state.scDrawn || !shown.length) return; // something newer is being drawn
      // Schools almost on one spot share one label, so the names don't cover each other
      const labels = new Map();
      for (const x of shown) {
        const first = [...labels.keys()].find((y) => RoadCheckCore.metresApart(x, y) < 40);
        if (first) labels.get(first).push(x[settings.lang]);
        else labels.set(x, [x[settings.lang]]);
      }
      await sdk.Map.addFeaturesToLayer({
        layerName: SCHOOL_LAYER,
        features: shown.map((x) => ({ type: 'Feature', id: `school-${x.key}`, geometry: { type: 'Point', coordinates: [x.lon, x.lat] }, properties: { label: (labels.get(x) || []).join('\n'), status: statusOf(x), active: x.key === now } })),
      });
    } catch (error) {
      log('could not draw the schools', error);
    }
  }

  /** A box in the editor's own list of layers, the same as the one in the tab. */
  async function addSchoolBox() {
    const name = t('scLayer');
    if (await quietly(async () => { await state.sdk.LayerSwitcher.addLayerCheckbox({ name, isChecked: settings.scMap }); return true; }, false)) state.scBox = name;
  }

  /* ---- List tab: places from a file or pasted text, one at a time. Nothing in it changes the map ---- */
  const nowList = () => state.lists.find((x) => x.name === settings.liName) || state.lists[0] || null;
  const nowItem = () => nowList()?.items.find((x) => x.id === state.liAt) || null;
  const itemsShown = () => { const l = nowList(); return l ? RoadCheckCore.pickItems(l, { group: settings.liGroup, road: settings.liRoad, todo: settings.liTodo, query: state.liQuery, from: state.liFrom }) : []; };

  function keepLists() {
    try {
      localStorage.setItem(LIST_STORE, JSON.stringify(state.lists.map(({ name, items }) => ({ name, items }))));
      keepMarks();
      return true;
    } catch (error) {
      log('no room for the list', error);
      return false;
    }
  }
  function keepMarks() {
    try {
      localStorage.setItem(MARK_STORE, JSON.stringify(Object.fromEntries(state.lists.map(({ name, marks }) => [name, marks]))));
    } catch (error) {
      log('could not keep the marks', error);
    }
  }

  /** Unpacks one part of an Excel file, and stops when it grows too big. */
  async function inflate(part, most) {
    const reader = new Blob([part]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    const parts = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > most) { reader.cancel(); throw new Error('the file is too big'); }
      parts.push(value);
    }
    const all = new Uint8Array(size);
    let at = 0;
    for (const x of parts) { all.set(x, at); at += x.length; }
    return all;
  }

  /** The same list again keeps what was marked on it. */
  function addList(name, items) {
    if (!items.length) return void toast(t('liNothing'));
    const old = state.lists.find((x) => x.name === name);
    const marks = {};
    for (const i of items) {
      const mark = old?.marks[i.id] || (i.done ? { seen: false, done: true, ask: false, note: '' } : null);
      if (mark) marks[i.id] = mark;
      delete i.done;
    }
    state.lists = [{ name, items, marks }, ...state.lists.filter((x) => x !== old)].slice(0, 6);
    Object.assign(settings, { liName: name, liGroup: '', liRoad: '', liTodo: false });
    Object.assign(state, { liAt: null, liQuery: '', liFrom: null, liPaste: false });
    persist();
    toast(t(keepLists() ? 'liAdded' : 'liNoRoom', { n: items.length }));
  }

  async function importFile(file) {
    if (!file) return;
    if (file.size > 15000000) return void toast(t('liTooBig'));
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const zip = bytes[0] === 0x50 && bytes[1] === 0x4b;
      const text = zip ? '' : new TextDecoder().decode(bytes);
      const items = zip ? await RoadCheckCore.itemsFromXlsx(bytes, inflate) : RoadCheckCore.itemsFromText(text);
      // The bot puts the day in the name of its file, but it is the same list each time
      addList(/"source":\s*"waze-kh-help"/.test(text.slice(0, 500)) ? t('liBotName') : file.name.slice(0, 120), items);
    } catch (error) {
      log('could not read the file', error);
      toast(t('liBad'));
    }
  }

  async function showItem(x) {
    state.liAt = x.id;
    state.liPlace = Math.max(0, itemsShown().indexOf(x));
    state.liNear = null;
    state.open = true;
    state.tab = 'list';
    render();
    const main = root.querySelector('main');
    const box = main?.querySelector('.flow');
    if (box) main.scrollTop = Math.max(0, box.offsetTop - main.offsetTop - 12);
    try {
      await state.sdk.Map.setMapCenter({ lonLat: { lon: x.lon, lat: x.lat }, zoomLevel: 18 });
    } catch (error) {
      log('could not move the map', error);
    }
    lookNear();
  }

  function stepItem(by) {
    const list = itemsShown();
    if (!list.length) return;
    let i = list.findIndex((x) => x.id === state.liAt);
    if (i < 0) i = state.liAt == null ? (by > 0 ? 0 : list.length - 1) : by > 0 ? state.liPlace : state.liPlace - 1;
    else i += by;
    showItem(list[(i + list.length) % list.length]);
  }

  /** Reads what the editor has loaded for the road at the open place. */
  async function lookNear() {
    const x = nowItem();
    if (!x || !state.sdk || !state.open || state.tab !== 'list') return;
    const { Segments } = state.sdk.DataModel;
    const all = await quietly(() => Segments.getAll(), []);
    const known = x.ids.length ? all.find((s) => x.ids.includes(s.id)) : null;
    const near = known ? { road: known, metres: 0 } : RoadCheckCore.roadNear(x, all);
    let found = null;
    if (near) {
      const address = await quietly(() => Segments.getAddress({ segmentId: near.road.id }), null);
      found = { id: near.road.id, metres: Math.round(near.metres), name: address?.street?.name || '', fwd: near.road.fwdSpeedLimit ?? null, rev: near.road.revSpeedLimit ?? null, unpaved: near.road.flagAttributes?.unpaved === true, lock: RoadCheckCore.lockOf(near.road) };
    }
    if (state.liAt !== x.id || JSON.stringify(found) === JSON.stringify(state.liNear)) return;
    state.liNear = found;
    render();
  }

  function mark(x, change) {
    const { marks } = nowList();
    marks[x.id] = { seen: false, done: false, ask: false, note: '', ...marks[x.id], ...change };
    keepMarks();
  }

  /** For the forum. Only the title, the person's own note and the place: other columns can come from papers that aren't public. */
  function itemRequest(x) {
    const m = nowList().marks[x.id] || {};
    return ['km', 'en'].map((lang) => {
      const w = ROAD_CHECK_TEXT[lang];
      return [`${w.liAskTitle}: ${x.title}`, m.seen ? w.liAskSeen : w.liAskNot, m.note, `Permalink: ${linkFor({ ids: x.ids, lon: x.lon, lat: x.lat })}`].filter(Boolean).join('\n');
    }).join('\n\n');
  }

  function itemCard(x) {
    const m = nowList().marks[x.id] || {};
    const near = state.liNear;
    const mine = state.user?.rank ?? 0;
    const askButton = button(t('liAsk'), () => copyText(itemRequest(x), askButton, 'liAsk'), { 'data-k': 'li-ask' });
    const chip = (key) => el('button', { type: 'button', 'data-k': `li-${key}`, 'aria-pressed': String(m[key] === true), onclick: () => { mark(x, { [key]: !m[key] }); render(); } }, t(`liMark_${key}`));
    return el('article', { class: 'card active' },
      el('h2', {}, x.title),
      x.sub && el('p', { class: 'sub' }, x.sub),
      x.facts.length > 0 && el('dl', { class: 'about' }, x.facts.flatMap(([a, b]) => [el('dt', {}, a), el('dd', {}, b)])),
      el('div', { class: 'btns' }, button(t('show'), () => showItem(x), { class: 'main', 'data-k': 'li-show' }), button(t('street3d'), () => streetView(x), { 'data-k': 'li-street' })),
      el('h3', {}, t('liRoadHere')),
      near ? [
        el('p', { style: 'margin:0' }, `${near.name || t('scNoName')}${near.metres ? ` (${near.metres} m)` : ''} · ${near.fwd === near.rev ? speedText(near.fwd) : `${speedText(near.fwd)} / ${speedText(near.rev)}`}${near.unpaved ? ` · ${t('unpaved')}` : ''}`),
        state.user && el('p', { class: near.lock > mine ? 'warnline' : 'small' }, t(near.lock > mine ? 'liLocked' : 'liCanEdit', { a: near.lock + 1, b: mine + 1 })),
        el('div', { class: 'btns' }, button(t('liEdit'), () => editRoad({ key: null, type: '', ids: [near.id], lon: x.lon, lat: x.lat, name: near.name }), { 'data-k': 'li-edit' })),
      ] : el('p', { class: 'small' }, t('liNoRoad')),
      el('div', { class: 'field' }, el('span', {}, t('liMark')), el('div', { class: 'chips' }, chip('seen'), chip('done'), chip('ask'))),
      el('label', { class: 'fieldtext', style: 'margin:10px 0' }, el('span', {}, t('scNote')),
        el('input', { type: 'text', 'data-k': 'li-note', maxlength: 200, value: m.note || '', oninput: (e) => mark(x, { note: e.target.value }) })),
      el('div', { class: 'btns' }, askButton),
      el('p', { class: 'small', style: 'margin:8px 0 0' }, link(LINKS.forum, t('openForum'))),
    );
  }

  function fillList(box) {
    const l = nowList();
    const list = itemsShown();
    const x = nowItem();
    const i = list.indexOf(x);
    const status = (y) => { const m = l.marks[y.id]; return m?.done ? 'done' : m?.ask ? 'ask' : m?.seen ? 'seen' : ''; };
    box.replaceChildren(el('div', { class: 'bar' }, el('strong', { role: 'status' }, t('liCount', { n: list.length, d: list.filter((y) => status(y) === 'done').length }))));
    if (!list.length) box.append(el('div', { class: 'note' }, t('liNone')));
    else {
      box.append(el('div', { class: 'flow' }, el('span', { role: 'status' }, i < 0 ? t('pressNext') : t('position', { i: i + 1, n: list.length })),
        button(t('goBack'), () => stepItem(-1), { 'data-k': 'li-back' }), button(t('goNext'), () => stepItem(1), { class: 'main', 'data-k': 'li-next' })));
    }
    if (x) box.append(itemCard(x));
    const from = Math.floor(Math.max(0, i) / 20) * 20;
    box.append(el('div', { class: 'list' }, list.slice(from, from + 20).filter((y) => y !== x).map((y) =>
      el('button', { type: 'button', class: 'one', onclick: () => showItem(y) },
        el('span', {}, y.title, y.sub && el('span', { class: 'small', style: 'display:block' }, y.sub)),
        status(y) && el('span', { class: `tag ${status(y) === 'done' ? 'done' : 'part'}` }, t(`liMark_${status(y)}`))))));
    if (list.length > 20) box.append(el('p', { class: 'small' }, t('liMore', { a: from + 1, b: Math.min(from + 20, list.length) })));
  }

  function renderList(body) {
    const l = nowList();
    const picker = el('input', { type: 'file', 'data-k': 'li-file', accept: '.xlsx,.geojson,.json,.csv,.tsv,.txt', 'aria-label': t('liFile'), onchange: (e) => importFile(e.target.files[0]) });
    const box = el('div', {});
    const change = (what) => (e) => { settings[what] = e.target.value; if (what === 'liName') Object.assign(settings, { liGroup: '', liRoad: '' }); if (what === 'liGroup') settings.liRoad = ''; state.liAt = null; persist(); render(); };
    const values = (key, items) => [...new Set(items.map((x) => x[key]).filter(Boolean))];
    const groups = l ? values('group', l.items) : [];
    const roads = l ? values('road', l.items.filter((x) => !settings.liGroup || x.group === settings.liGroup)) : [];
    const count = (key, value) => l.items.filter((x) => x[key] === value && (key === 'group' || !settings.liGroup || x.group === settings.liGroup)).length;
    const select = (what, k, first, list, key) => list.length > 1 && el('select', { class: 'pickone', 'data-k': k, 'aria-label': first, value: settings[what], onchange: change(what) }, el('option', { value: '' }, first), list.map((v) => el('option', { value: v }, `${v} (${count(key, v)})`)));
    const sheet = settings.liGroup || (groups.length < 2 ? groups[0] || '' : null);
    const sheetButton = button(t('liSheet'), () => copyText(RoadCheckCore.listSheet(l, sheet), sheetButton, 'liSheet'), { class: 'wide', 'data-k': 'li-sheet' });
    body.append(...[
      el('p', { class: 'small', style: 'margin:0 0 8px' }, t('liIntro')),
      el('label', { class: 'fieldtext' }, el('span', {}, t('liFile')), picker),
      button(t('liPasteOpen'), () => { state.liPaste = !state.liPaste; render(); }, { 'data-k': 'li-paste', 'aria-expanded': String(state.liPaste) }),
      state.liPaste && el('div', { style: 'margin-top:8px' },
        el('textarea', { 'data-k': 'li-text', rows: 4, style: 'width:100%', 'aria-label': t('liPasteOpen'), placeholder: t('liPasteHint'), value: state.liText, oninput: (e) => { state.liText = e.target.value; } }),
        button(t('liPasteGo'), () => { const { liText } = state; state.liText = ''; addList(t('liPasted'), RoadCheckCore.itemsFromText(liText)); }, { class: 'main', 'data-k': 'li-go' })),
      l && [
        el('div', { class: 'note warn', style: 'margin-top:10px' }, t('liCare')),
        state.lists.length > 1 && el('select', { class: 'pickone', 'data-k': 'li-name', 'aria-label': t('tabList'), value: l.name, onchange: change('liName') }, state.lists.map((x) => el('option', { value: x.name }, `${x.name} (${x.items.length})`))),
        state.lists.length === 1 && el('p', { style: 'margin:0 0 8px;font-weight:600' }, l.name),
        select('liGroup', 'li-group', t('liAllGroups'), groups, 'group'),
        select('liRoad', 'li-road', t('liAllRoads'), roads, 'road'),
        el('input', { type: 'search', 'data-k': 'li-search', 'aria-label': t('liSearch'), placeholder: t('liSearch'), value: state.liQuery, oninput: (e) => { state.liQuery = e.target.value; state.liAt = null; fillList(box); drawList(); } }),
        el('label', {}, el('input', { type: 'checkbox', 'data-k': 'li-todo', checked: settings.liTodo, onchange: (e) => { settings.liTodo = e.target.checked; persist(); render(); } }), el('span', {}, t('liTodo'))),
        el('label', {}, el('input', { type: 'checkbox', 'data-k': 'li-near', checked: !!state.liFrom, onchange: async (e) => { state.liFrom = e.target.checked ? await quietly(mapMiddle, null) : null; state.liAt = null; render(); } }), el('span', {}, t('liNearest'))),
        box,
        el('div', { style: 'margin-top:12px' },
          sheet !== null && [sheetButton, el('p', { class: 'small' }, t('liSheetHint'))],
          button(t(state.liDrop ? 'liDropSure' : 'liDrop'), () => {
            if (!state.liDrop) { state.liDrop = true; render(); return; }
            state.lists = state.lists.filter((x) => x !== l);
            Object.assign(state, { liDrop: false, liAt: null });
            Object.assign(settings, { liName: '', liGroup: '', liRoad: '' });
            persist(); keepLists(); render();
          }, { class: 'wide', 'data-k': 'li-drop' }),
          el('p', { class: 'small' }, t('liStay'))),
      ],
    ].flat().filter(Boolean));
    if (l) fillList(box);
  }

  /** The places as dots, only while the tab is open. */
  async function drawList() {
    const { sdk } = state;
    if (!sdk) return;
    const on = state.open && state.tab === 'list' && nowList();
    if (!on && !state.liDrawn) return;
    const marks = on ? on.marks : {};
    const list = on ? itemsShown() : [];
    const active = nowItem();
    const shown = list.slice(0, 500);
    if (on && active && !shown.includes(active)) shown.push(active);
    const features = shown.map((x) => ({ type: 'Feature', id: `item-${on.items.indexOf(x)}`, geometry: { type: 'Point', coordinates: [x.lon, x.lat] }, properties: { label: x.title.slice(0, 40), done: marks[x.id]?.done === true, active: x === active } }));
    const key = features.length ? JSON.stringify([on.name, features.map((f) => [f.id, f.properties.done, f.properties.active])]) : '';
    if (key === state.liDrawn) return;
    state.liDrawn = key;
    try {
      if (!state.liLayer) {
        state.liLayer = true;
        await sdk.Map.addLayer({
          layerName: LIST_LAYER,
          styleContext: { getLabel: ({ feature, zoomLevel }) => (zoomLevel >= 17 || feature?.properties?.active ? feature?.properties?.label || '' : '') },
          styleRules: [
            { style: { pointRadius: 7, strokeColor: '#fff', strokeWidth: 2, strokeOpacity: 1, fillColor: '#8a3ffc', fillOpacity: 0.9, label: '${getLabel}', fontColor: '#1f2933', fontSize: '13px', fontWeight: 'bold', labelOutlineColor: '#fff', labelOutlineWidth: 4, labelYOffset: 20 } },
            { predicate: (p) => p.done === true, style: { fillColor: '#1b6e35' } },
            { predicate: (p) => p.active === true, style: { pointRadius: 13, strokeColor: '#e8710a', strokeWidth: 4 } },
          ],
        });
        await quietly(() => sdk.Events.trackLayerEvents({ layerName: LIST_LAYER }), null);
      }
      await sdk.Map.removeAllFeaturesFromLayer({ layerName: LIST_LAYER });
      if (key === state.liDrawn && features.length) await sdk.Map.addFeaturesToLayer({ layerName: LIST_LAYER, features });
    } catch (error) {
      log('could not draw the list', error);
    }
  }

  /* ---- Learn tab ---- */
  function tick(id) {
    if (settings.path[id]) return;
    settings.path[id] = true;
    if (state.step === id) state.step = null;
    persist();
  }

  const fold = (key, isOpen, title, onclick, inside, mark) =>
    el('div', { class: 'fold' }, el('button', { type: 'button', 'data-k': key, 'aria-expanded': String(isOpen), onclick }, mark, el('span', {}, title)), isOpen && el('div', {}, inside));

  const lesson = ([title, idea, steps], i, isOpen) =>
    fold(`lesson-${i}`, isOpen, title, () => { state.lesson = isOpen ? null : i; render(); }, [el('p', {}, idea), el('ol', {}, steps.map((x) => el('li', {}, x)))]);
  const keyList = (keys) => el('dl', {}, keys.map(([key, meaning]) => [el('dt', {}, el('kbd', {}, key)), el('dd', {}, meaning)]));
  const wordList = (list) => el('dl', { class: 'words' }, list.map(([word, meaning]) => [el('dt', { lang: 'en' }, word), el('dd', {}, meaning)]));
  const factTable = ([title, rows, source]) => [el('h3', {}, title), el('table', { class: 'facts' }, el('tbody', {}, rows.map(([a, b]) => el('tr', {}, el('td', {}, a), el('td', {}, b))))), el('p', { class: 'small', style: 'margin:4px 0 12px' }, source)];

  const LEARN = {
    path(box) {
      const text = words();
      const done = STEPS.filter((x) => settings.path[x]).length;
      const openStep = state.step === null ? STEPS.find((x) => !settings.path[x]) : state.step;
      box.append(
        el('div', { class: 'bar', style: 'margin:0' }, el('strong', { role: 'status' }, t('pathCount', { n: done, m: STEPS.length }))),
        el('div', { class: 'meter' }, el('i', { style: `width:${(done / STEPS.length) * 100}%` })),
        el('p', { class: 'small', style: 'margin:6px 0 10px' }, done === STEPS.length ? t('pathDone') : t('pathIntro')),
      );
      STEPS.forEach((id, i) => {
        const [title, how] = text.path[id];
        const ok = settings.path[id] === true;
        const isOpen = openStep === id;
        const inside = [
          el('p', {}, how),
          id === 'hello' && el('p', {}, link(LINKS.forum, t('openForum'), () => { tick('hello'); setTimeout(render, 0); })),
          el('label', {}, el('input', { type: 'checkbox', 'data-k': `did-${id}`, checked: ok, onchange: (e) => { if (e.target.checked) tick(id); else { delete settings.path[id]; persist(); } render(); } }), el('span', {}, t('stepDone'))),
        ];
        box.append(fold(`step-${id}`, isOpen, title, () => { state.step = isOpen ? '' : id; render(); }, inside, el('span', { class: `mark ${ok ? '' : 'todo'}` }, ok ? '✓' : String(i + 1))));
      });
      renderWork(box);
    },
    lessons(box) {
      box.append(el('p', { class: 'small', style: 'margin:0 0 10px' }, t('guideIntro')), ...words().guide.map((x, i) => lesson(x, i, state.lesson === i)));
    },
    words(box) {
      box.append(wordList(words().words));
    },
    local(box) {
      box.append(el('p', { class: 'small', style: 'margin:0 0 4px' }, t('localIntro')), ...words().local.flatMap(factTable), el('h3', {}, t('linksTitle')), el('ul', { class: 'list2' }, Object.entries(LINKS).map(([id, href]) => el('li', {}, link(href, words().links[id], id === 'forum' ? () => tick('hello') : null)))));
    },
    keys(box) {
      box.append(el('h3', { style: 'margin-top:0' }, t('keysTitle')), keyList(words().keys));
    },
  };

  /** One search over lessons, words, keys and Cambodian rules. It looks in both languages. */
  function found(query) {
    const flat = (x) => (Array.isArray(x) ? x.map(flat).join(' ') : String(x));
    const wanted = RoadCheckCore.tidyName(query).toLowerCase().split(' ').filter(Boolean);
    const search = (part) => words()[part].map((x, i) => [x, i]).filter(([, i]) => {
      const text = ['km', 'en'].map((lang) => flat(ROAD_CHECK_TEXT[lang][part][i] || '')).join(' ').toLowerCase();
      return wanted.every((w) => text.includes(w));
    });
    return { words: search('words'), guide: search('guide'), local: search('local'), keys: search('keys') };
  }

  function fillLearn(box) {
    box.replaceChildren();
    if (!state.query.trim()) return void LEARN[state.part](box);
    const hit = found(state.query);
    if (!Object.values(hit).some((x) => x.length)) box.append(el('div', { class: 'note', role: 'status' }, t('searchNone')));
    if (hit.words.length) box.append(wordList(hit.words.map(([x]) => x)), el('div', { style: 'height:10px' }));
    box.append(...hit.guide.map(([x, i]) => lesson(x, i, state.lesson === i || hit.guide.length === 1)), ...hit.local.flatMap(([x]) => factTable(x)));
    if (hit.keys.length) box.append(keyList(hit.keys.map(([x]) => x)));
  }

  function renderGuide(body) {
    const box = el('div', { class: 'learn' });
    const parts = el('div', { class: 'tabs2', role: 'group', 'aria-label': t('tabGuide') }, Object.keys(LEARN).map((id) => el('button', { type: 'button', 'data-k': `part-${id}`, 'aria-pressed': String(state.part === id), onclick: () => { state.part = id; state.query = ''; render(); } }, words().parts[id])));
    parts.hidden = !!state.query.trim();
    body.append(
      el('input', { type: 'search', 'data-k': 'search', 'aria-label': t('search'), placeholder: t('search'), value: state.query, oninput: (e) => { state.query = e.target.value; parts.hidden = !!state.query.trim(); fillLearn(box); } }),
      parts,
      box,
    );
    if (parts.hidden) box.style.marginTop = '10px';
    fillLearn(box);
  }

  /* ---- My work: counts kept in this browser only ---- */
  function renderWork(box) {
    const { today: day, week, streak } = RoadCheckCore.workOf(settings.work.days);
    const { total } = settings.work;
    box.append(el('h3', { style: 'margin-top:16px' }, t('workTitle')));
    if (!total) box.append(el('p', { class: 'small', style: 'margin:0' }, t('workNone')));
    else {
      const stat = (label, value) => el('div', {}, el('b', {}, String(value)), label);
      const goal = GOALS.find((x) => x > total);
      box.append(el('div', { class: 'stats' }, stat(t('workToday'), day), stat(t('workWeek'), week), stat(t('workStreak'), streak), stat(t('workTotal'), total)));
      if (goal) box.append(el('div', { class: 'meter' }, el('i', { style: `width:${Math.round((total / goal) * 100)}%` })), el('p', { class: 'small', style: 'margin:0' }, t('workGoal', { n: goal })));
      box.append(el('p', { class: 'small', style: 'margin:4px 0' }, t('workNote')));
    }
    if (state.profile) box.append(el('p', { style: 'margin:6px 0 0' }, link(state.profile, t('profile'))));
  }

  function countSaved() {
    const n = Math.min(touched.size, state.pending || touched.size);
    touched.clear();
    if (!n || state.practice) return;
    const day = RoadCheckCore.dayKey(new Date());
    settings.work.days[day] = (settings.work.days[day] || 0) + n;
    settings.work.total += n;
    tick('save');
    persist();
    toast(t('workThanks', { n }));
  }

  function renderSettings(body) {
    const toggle = (checked, label, onchange) => el('label', {}, el('input', { type: 'checkbox', checked, onchange }), el('span', {}, label));
    const select = el(
      'select',
      { onchange: (e) => { settings.gap = Number(e.target.value); persist(); schedule(0); } },
      [5, 10, 15, 20, 30].map((m) => el('option', { value: m, selected: settings.gap === m }, t('metres', { n: m }))),
    );
    body.append(
      el('label', { class: 'row' }, el('span', {}, t('textSize')), el('select', { 'data-k': 'size', value: String(settings.size), onchange: (e) => { settings.size = Number(e.target.value); persist(); render(); } }, SIZES.map((x) => el('option', { value: String(x) }, words().sizes[x])))),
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
    if (!road) body.append(el('div', { class: 'note' }, state.selected.length > 1 ? t('roadOne') : t('roadPick')));
    else {
      renderNow(body, road);
      renderName(body, road);
    }
    renderSetup(body, road);
    renderCut(body, road);
  }

  function renderNow(body, road) {
    const speeds = road.fwdSpeedLimit === road.revSpeedLimit || road.isAtoB ? speedText(road.fwdSpeedLimit) : road.isBtoA ? speedText(road.revSpeedLimit) : `${speedText(road.fwdSpeedLimit)} / ${speedText(road.revSpeedLimit)}`;
    const lock = RoadCheckCore.lockOf(road);
    const rank = state.user?.rank;
    const names = [state.address?.main, ...(state.address?.alts || []).map((x) => x.name)].filter(Boolean);
    body.append(
      el('div', { class: 'now' }, el('span', { class: 'small' }, t('thisRoad')), el('b', {}, names.join(' · ') || t('noName')),
        [state.address?.city, typeName(road.roadType), speeds, road.flagAttributes?.unpaved ? t('unpaved') : t('paved'), t('levelNow', { n: lock + 1 })].filter(Boolean).join(' · ')),
    );
    if (road.primaryStreetId == null) {
      body.append(el('div', { class: 'note warn' }, words().findings.street.detail, button(t('fixStreet'), () => fixStreet(road.id), { class: 'fix' })));
    }
    if (rank != null && lock > rank) {
      const copyButton = button(t('copyUnlock'), () => copyText(unlockText(road), copyButton, 'copyUnlock'), { class: 'main', 'data-k': 'unlock' });
      body.append(el('div', { class: 'note warn' }, t('lockedNote', { n: lock + 1, m: rank + 1 }), copyButton, el('div', { style: 'margin-top:8px' }, link(LINKS.unlock, t('unlockPage')))));
    }
  }

  /** In the shape that the forum for Cambodia asks for: place, lock level, reason, permalink. */
  function unlockText(road) {
    const middle = RoadCheckCore.pointAlong(road.geometry.coordinates, 0.5);
    return [
      'Unlock request / សុំបើកសោផ្លូវ',
      `Location: ${[state.address?.main, state.address?.city, 'Cambodia'].filter(Boolean).join(', ')}`,
      `Lock level: ${RoadCheckCore.lockOf(road) + 1} (my level: ${(state.user?.rank ?? 0) + 1})`,
      'Reason / ហេតុផល: ',
      `Permalink: ${linkFor({ ids: [road.id], lon: middle[0], lat: middle[1] })}`,
    ].join('\n');
  }

  /* ---- names: English as the main name, Khmer as the alternate name ---- */
  function renderName(body, road) {
    const { form } = state;
    if (!form) return;
    const live = el('div'); // drawn again on each letter, while the boxes stay as they are
    const box = (key, label, example) =>
      el('label', { class: 'fieldtext' }, el('span', {}, label), el('input', { type: 'text', lang: key, 'data-k': `name-${key}`, autocomplete: 'off', spellcheck: 'false', placeholder: t('namePlace', { name: example }), value: form[key], oninput: (e) => { form[key] = e.target.value; hints(); } }));
    const idea = (key, value, label) => value && value !== RoadCheckCore.tidyName(form[key]) && button(label || value, () => { form[key] = value; render(); }, { lang: key });
    function hints() {
      const en = RoadCheckCore.tidyName(form.en);
      const km = RoadCheckCore.tidyName(form.km);
      const enKind = RoadCheckCore.scriptOf(en);
      const kmKind = RoadCheckCore.scriptOf(km);
      const parts = state.all.filter((x) => road.primaryStreetId != null && x.primaryStreetId === road.primaryStreetId).length;
      const full = RoadCheckCore.writeInFull(en);
      const both = enKind === 'both' ? RoadCheckCore.splitName(en) : null;
      const ideas = [
        !both && enKind !== 'km' && full !== en && idea('en', full),
        !en && idea('en', RoadCheckCore.englishFor(km)),
        enKind !== 'km' && (!km || kmKind !== 'km' || /^ផ្លូវ(ជាតិ)?(លេខ)?\s*[0-9០-៩]/.test(km)) && idea('km', RoadCheckCore.khmerFor(en)),
      ].filter(Boolean);
      const near = state.near.filter((x) => x.en !== en || (x.km && x.km !== km)).slice(0, 4);
      live.replaceChildren(
        ...[
          (enKind === 'km' || both) && el('p', { class: 'warnline', role: 'status' }, t('nameWrongEn')),
          both && button(t('nameSplit'), () => { form.en = both.en; form.km = both.km || km; render(); }, { class: 'fix', style: 'margin-bottom:8px' }),
          enKind === 'km' && !km && button(t('nameSplit'), () => { form.km = en; form.en = RoadCheckCore.englishFor(en); render(); }, { class: 'fix', style: 'margin-bottom:8px' }),
          km && kmKind !== 'km' && kmKind !== 'both' && el('p', { class: 'warnline', role: 'status' }, t('nameWrongKm')),
          ideas.length && el('div', { class: 'field' }, el('span', {}, t('nameIdeas')), el('div', { class: 'btns' }, ideas)),
          near.length && el('div', { class: 'field' }, el('span', {}, t('nameNear')), el('div', { class: 'btns' }, near.map((x) => button([x.en, x.km].filter(Boolean).join(' · '), () => { form.en = x.en; form.km = x.km || form.km; render(); })))),
          parts > 1 && state.address?.main && en !== state.address.main && el('p', { class: 'warnline' }, t('manyParts', { n: parts })),
        ].filter(Boolean),
      );
    }
    hints();
    body.append(
      el('section', { class: 'tool' }, el('h3', {}, t('nameTitle')), el('p', { class: 'small', style: 'margin:0 0 6px' }, t('nameHint')),
        box('en', t('nameEn'), 'Street 271'), box('km', t('nameKm'), 'ផ្លូវលេខ ២៧១'), live,
        button(t('nameApply'), () => nameRoad(road.id), { class: 'main wide', 'data-k': 'name-go' })),
    );
  }

  /** Puts the two names on one road. Other alternate names stay. */
  function nameRoad(segmentId) {
    const en = RoadCheckCore.tidyName(state.form.en);
    const km = RoadCheckCore.tidyName(state.form.km);
    const { oldKm } = state.form;
    return change('', async () => {
      if (!en && !km) throw new Error('chooseFirst');
      if (/km|both/.test(RoadCheckCore.scriptOf(en))) throw new Error('nameWrongEn');
      if (km && !/km|both/.test(RoadCheckCore.scriptOf(km))) throw new Error('nameWrongKm');
      if (!en) throw new Error('nameNeedEn');
      await mayEdit(segmentId);
      const { DataModel: dm } = state.sdk;
      const road = await dm.Segments.getById({ segmentId });
      const city = await cityFor(segmentId);
      if (!city) throw new Error('nameNoCity');
      const streetId = async (streetName) => ((await quietly(() => dm.Streets.getStreet({ cityId: city.id, streetName }), null)) || (await dm.Streets.addStreet({ cityId: city.id, streetName }))).id;
      const before = road.alternateStreetIds || [];
      const main = await streetId(en);
      const alts = before.filter((id) => id !== main && !(km && id === oldKm));
      if (km) {
        const id = await streetId(km);
        if (!alts.includes(id)) alts.push(id);
      }
      if (main === road.primaryStreetId && alts.length === before.length && alts.every((id) => before.includes(id))) throw new Error('same');
      await dm.Segments.updateAddress({ segmentId, addressData: { primaryStreetId: main, alternateStreetIds: alts } });
      // Look again: a name that did not arrive, or one that went missing, takes the whole change back
      const now = await dm.Segments.getById({ segmentId });
      if (now.primaryStreetId !== main || !alts.every((id) => (now.alternateStreetIds || []).includes(id))) throw new Error('the names did not stay');
      tick('name');
      return t('didName', { name: [en, km].filter(Boolean).join(' · ') });
    });
  }

  function renderCut(body, road) {
    const pickOne = (key, value, label) =>
      el('button', { type: 'button', 'aria-pressed': String(settings[key] === value), onclick: () => { settings[key] = value; persist(); render(); } }, label);
    body.append(
      el('section', { class: 'tool', style: 'margin-top:16px' },
        el('h3', {}, t('cutTitle')),
        el('p', { class: 'small', style: 'margin:0 0 6px' }, t('cutHint')),
        state.cutting ? el('div', { class: 'note warn', role: 'status', style: 'margin:0' }, t('cutNow')) : button(t('cutStart'), startCutting, { class: 'main wide' }),
        el('label', {}, el('input', { type: 'checkbox', 'data-k': 'stay', checked: settings.stay, onchange: (e) => { settings.stay = e.target.checked; persist(); } }), el('span', {}, t('cutStay')))),
      el('section', { class: 'tool', style: 'border:0;margin:0;padding:0' },
        el('h3', {}, t('splitTitle')),
        el('p', { class: 'small', style: 'margin:0 0 6px' }, t('splitHint')),
        el('div', { class: 'field', role: 'group', 'aria-label': t('splitGap') }, el('span', {}, t('splitGap')), el('div', { class: 'chips' }, GAPS.map((m) => pickOne('space', m, t('metres', { n: m }))))),
        el('div', { class: 'field', role: 'group', 'aria-label': t('splitEnds') }, el('span', {}, t('splitEnds')), el('div', { class: 'chips' }, pickOne('joinEnds', true, t('endsJoin')), pickOne('joinEnds', false, t('endsFree')))),
        button(t('splitGo'), () => splitRoad(road.id), { class: 'main wide', disabled: !road })),
    );
  }

  function renderSetup(body, road) {
    body.append(el('h3', {}, t('setupTitle')));
    if (settings.presets.length) {
      body.append(el('p', { class: 'small', style: 'margin:0' }, `${t('presets')}. ${t('presetsHint')}`));
      settings.presets.forEach((d, i) =>
        body.append(
          el(
            'div',
            { class: 'row2' },
            button(draftLabel(d), () => applyDraft(d), { disabled: !road }),
            button(t('remove'), () => { settings.presets.splice(i, 1); persist(); render(); }, { 'aria-label': `${t('remove')}: ${draftLabel(d)}` }),
          ),
        ),
      );
      body.append(el('div', { style: 'height:12px' }));
    }
    const d = state.draft;
    const chip = (key, value, label) =>
      el('button', { type: 'button', 'data-k': `chip-${key}-${value}`, 'aria-pressed': String((d[key] ?? null) === value), onclick: () => { d[key] = value; render(); } }, label);
    const field = (label, hint, ...chips) => el('div', { class: 'field', role: 'group', 'aria-label': label }, el('span', {}, label), el('div', { class: 'chips' }, ...chips), hint && el('p', { class: 'small', style: 'margin:4px 0 0' }, hint));
    body.append(
      field(t('roadType'), t('typeHint'), chip('type', null, t('keep')), ...ROAD_TYPES.filter((id) => state.types.some((x) => x.id === id)).map((id) => chip('type', id, typeName(id)))),
      field(`${t('speed')} (km/h)`, `${t('speedHint')} ${t('lawHint')}`, chip('speed', null, t('keep')), ...SPEEDS.map((v) => chip('speed', v, String(v))), chip('speed', 'none', t('noSpeed'))),
      field(t('surface'), null, chip('unpaved', null, t('keep')), chip('unpaved', true, t('unpaved')), chip('unpaved', false, t('paved'))),
      button(t('apply'), () => applyDraft(d), { class: 'main wide', disabled: !road }),
      button(t('savePreset'), savePreset, { class: 'wide', style: 'margin-top:6px' }),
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
      el('button', { type: 'button', 'aria-pressed': String(settings.color === mode), onclick: () => { settings.color = mode; persist(); render(); schedule(0); } }, mode !== 'off' && el('span', { class: 'swatch', style: `background:${COLORS[mode === 'problems' ? 'high' : mode]}` }), names[mode]);
    body.append(el('p', { class: 'small', style: 'margin:0 0 10px' }, t('colorsIntro')), el('div', { class: 'list' }, COLOR_MODES.map(option)));
    if (settings.color !== 'off') {
      body.append(el('div', { class: 'note', role: 'status' }, state.colorCount > MAX_COLORED ? t('colorsMany') : t('colorsCount', { n: state.colorCount })), settings.color === 'noName' && el('p', { class: 'small' }, t('colorsNote')) || '', settings.color === 'problems' && el('p', { class: 'small' }, t('colorsKey')) || '');
    }
  }

  async function drawColors(data, extent) {
    const { sdk } = state;
    state.colorCount = 0;
    if (settings.color === 'off' && !state.colorLayer) return;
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
      if (settings.color === 'off') return;
      const inView = (s) => s.geometry.coordinates.some(([x, y]) => x >= extent[0] && x <= extent[2] && y >= extent[1] && y <= extent[3]);
      const problems = settings.color === 'problems';
      const roads = (problems ? data.segments.filter((s) => data.marks.has(s.id)) : RoadCheckCore.pick(settings.color, data)).filter(inView);
      state.colorCount = roads.length;
      if (roads.length && roads.length <= MAX_COLORED) {
        await sdk.Map.addFeaturesToLayer({ layerName: COLOR_LAYER, features: roads.map((s) => ({ type: 'Feature', id: `c-${s.id}`, geometry: s.geometry, properties: { mode: problems ? data.marks.get(s.id) : settings.color } })) });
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

  const sentCount = () => (state.user && settings.sent.user === state.user.userName && settings.sent.day === today().toDateString() ? settings.sent.ids.length : 0);

  /** One last look at your own edits. Saving stays with the person. */
  function renderBefore(body) {
    body.append(el('h3', { style: 'margin-top:0' }, t('beforeTitle')));
    if (!state.pending) {
      body.append(el('div', { class: 'note' }, t('beforeNone')));
      return;
    }
    const high = state.own.filter((f) => f.high).length;
    const low = state.own.length - high;
    const left = state.user?.rank === 0 ? Math.max(0, 10 - sentCount()) : null;
    const look = () => { settings.scope = 'mine'; state.kind = ''; state.active = null; persist(); openTab('check'); schedule(0); };
    const line = (ok, text, action) => el('li', {}, el('span', { class: `mark ${ok ? '' : 'bad'}`, style: 'flex:none' }, ok ? '✓' : '!'), el('span', {}, text), action);
    body.append(
      el('ul', { class: 'list2' },
        line(true, t('beforeEdits', { n: state.pending })),
        line(!high, high ? t('beforeHigh', { n: high }) : t('beforeHighNone'), high > 0 && button(t('look'), look, { class: 'main' })),
        low > 0 && line(true, t('beforeLow', { n: low }), !high && button(t('look'), look)),
        line(!state.imperial, state.imperial ? t('beforeImperial') : t('beforeMetric'), state.imperial && button(t('toMetric'), toMetric)),
        left != null && line(left > 0, t('beforeLeft', { n: left }))),
      !high && !state.imperial && left !== 0 ? el('p', { class: 'small' }, t('beforeReady')) : '',
    );
    renderNote(body);
  }

  function noteText() {
    const made = [...touched].filter((id) => id < 0).length;
    const changed = touched.size - made;
    return ['en', 'km'].map((lang) => {
      const text = ROAD_CHECK_TEXT[lang];
      const list = [...state.sources].map((x) => text.noteSources[x]).join(', ');
      return [made && fill(text.noteNew, { n: made }), changed && fill(text.noteChanged, { n: changed }), list && fill(text.noteSource, { list })].filter(Boolean).join(lang === 'km' ? '។ ' : '. ');
    }).join('\n');
  }

  function renderNote(body) {
    body.append(el('h3', {}, t('noteTitle')));
    if (!touched.size) {
      body.append(el('p', { class: 'small', style: 'margin:0 0 14px' }, t('noteEmpty')));
      return;
    }
    const chip = (id) => el('button', { type: 'button', 'data-k': `source-${id}`, 'aria-pressed': String(state.sources.has(id)), onclick: () => { if (!state.sources.delete(id)) state.sources.add(id); render(); } }, words().noteSources[id]);
    const copyButton = button(t('noteCopy'), () => copyText(noteText(), copyButton, 'noteCopy'), { class: 'main', 'data-k': 'note' });
    body.append(el('p', { class: 'small', style: 'margin:0 0 6px' }, t('noteHint')), el('div', { class: 'chips', style: 'margin-bottom:8px' }, Object.keys(words().noteSources).map(chip)), el('p', { class: 'quote' }, noteText()), copyButton, el('div', { style: 'height:14px' }));
  }

  function renderReview(body) {
    renderBefore(body);
    body.append(el('h3', { style: 'margin-top:14px;padding-top:12px;border-top:1px solid #e3e8ec' }, t('waitingTitle')));
    if (state.user) {
      const n = sentCount();
      const limited = state.user.rank === 0; // the editor counts Level 1 as 0
      body.append(
        el('div', { class: 'bar', style: 'margin:0' }, el('span', {}, t('sentToday')), el('strong', {}, limited ? t('sentOf', { n }) : String(n))),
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
    state.before = await quietly(() => state.sdk.Editing.getUnsavedChangesCount(), 0);
    let ok = false;
    try {
      const label = await action();
      ok = true;
      state.unsaved = await quietly(() => state.sdk.Editing.getUnsavedChangesCount(), null);
      toast(t('done', { what: label || what }), true);
    } catch (error) {
      log('could not change the road', error);
      // A change can take several steps. If one fails, take back the ones already made.
      await backTo(state.before);
      toast(t(REASONS.includes(error?.message) ? error.message : 'cannot'));
    } finally {
      changing = false;
    }
    schedule(200);
    return ok;
  }

  const REASONS = ['chooseFirst', 'nameWrongEn', 'nameWrongKm', 'nameNeedEn', 'nameNoCity', 'same', 'cutNear', 'cutMiss', 'splitTwoWay', 'splitShort', 'splitBusy', 'splitLoad', 'splitLoop'];
  async function backTo(count) {
    const { Editing } = state.sdk;
    for (let i = 0; i < 40 && (await quietly(() => Editing.getUnsavedChangesCount(), count)) > count; i++) await quietly(() => Editing.undo(), null);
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
      tick('name');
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

  /* ---- cutting ---- */
  const geoPoint = (coordinates) => ({ type: 'Point', coordinates });

  /** Cuts one road, and makes sure that cars can still drive straight on. */
  async function cut(segmentId, point) {
    const { DataModel: dm } = state.sdk;
    const parts = await dm.Segments.splitSegment({ segmentId, splitPoint: geoPoint(point) });
    const [a, b] = await Promise.all(parts.map((id) => dm.Segments.getById({ segmentId: id })));
    const nodeId = [a.fromNodeId, a.toNodeId].find((id) => id != null && id < 0 && (id === b.fromNodeId || id === b.toNodeId));
    if (nodeId != null) {
      const turns = await quietly(() => dm.Turns.getTurnsThroughNode({ nodeId }), []);
      const open = turns.filter((x) => !x.isUTurn && x.isAllowed).length;
      if (turns.length && open < (a.isAtoB || a.isBtoA ? 1 : 2)) await quietly(() => dm.Nodes.allowNodeTurns({ nodeId, allow: true }), null);
    }
    return parts;
  }

  let lastPreview = 0;
  async function previewCut(place) {
    if (!state.cutting || Date.now() - lastPreview < 50) return;
    lastPreview = Date.now();
    const hit = place && RoadCheckCore.cutAt(state.segments, [place.lon, place.lat]);
    const { sdk } = state;
    try {
      if (!state.cutLayer) {
        await sdk.Map.addLayer({
          layerName: CUT_LAYER,
          styleRules: [{ style: { strokeColor: '#d81b60', strokeWidth: 4, strokeOpacity: 1, strokeDashstyle: 'dash' } }, { predicate: (p) => p.near === true, style: { strokeColor: '#7b8794' } }],
        });
        state.cutLayer = true;
      }
      await sdk.Map.removeAllFeaturesFromLayer({ layerName: CUT_LAYER });
      if (hit && state.cutting) await sdk.Map.addFeaturesToLayer({ layerName: CUT_LAYER, features: [{ type: 'Feature', id: 'cut', geometry: { type: 'LineString', coordinates: hit.across }, properties: { near: hit.toEnd < 5 } }] });
    } catch (error) {
      log('could not show the cut', error);
    }
  }

  async function startCutting() {
    if (state.cutting) return;
    const { sdk } = state;
    state.cutting = true;
    state.open = true;
    state.tab = 'road';
    render();
    let more = true;
    while (more) {
      state.segments = await quietly(() => sdk.DataModel.Segments.getAll(), []);
      // Ends with an error when the person presses Esc
      const point = await quietly(() => sdk.Map.drawPoint({ snapTo: 'segment' }), null);
      if (!point) break;
      const done = await change('', async () => {
        const hit = RoadCheckCore.cutAt(await sdk.DataModel.Segments.getAll(), point.coordinates);
        if (!hit) throw new Error('cutMiss');
        if (hit.toEnd < 5) throw new Error('cutNear');
        await mayEdit(hit.id);
        await cut(hit.id, hit.point);
        return t('didCut');
      });
      more = settings.stay && done;
    }
    state.cutting = false;
    if (state.cutLayer) await quietly(() => sdk.Map.removeAllFeaturesFromLayer({ layerName: CUT_LAYER }), null);
    render();
  }

  /** A loop needs 3 parts: one road gets two cuts, a pair of roads gets one. */
  function fixLoop(ids) {
    return change('', async () => {
      const { DataModel: dm } = state.sdk;
      const roads = await Promise.all(ids.map((segmentId) => dm.Segments.getById({ segmentId })));
      const long = roads.reduce((a, b) => (RoadCheckCore.metresOf(a.geometry.coordinates) >= RoadCheckCore.metresOf(b.geometry.coordinates) ? a : b));
      const line = long.geometry.coordinates;
      await mayEdit(long.id);
      if (RoadCheckCore.metresOf(line) < (ids.length === 1 ? 15 : 10)) throw new Error('cutNear');
      if (ids.length === 1) {
        const second = RoadCheckCore.pointAlong(line, 2 / 3);
        const parts = await cut(long.id, RoadCheckCore.pointAlong(line, 1 / 3));
        const rest = await Promise.all(parts.map((segmentId) => dm.Segments.getById({ segmentId })));
        await cut(RoadCheckCore.cutAt(rest, second).id, second);
      } else await cut(long.id, RoadCheckCore.pointAlong(line, 0.5));
      return t('didLoop');
    });
  }

  /* ---- one two-way road into two one-way roads ---- */
  function splitRoad(segmentId) {
    return change('', async () => {
      const { DataModel: dm } = state.sdk;
      await mayEdit(segmentId);
      const road = await dm.Segments.getById({ segmentId });
      if (road.isAtoB || road.isBtoA || road.isTwoWay === false) throw new Error('splitTwoWay');
      if (road.junctionId || road.fromNodeId === road.toNodeId) throw new Error('splitLoop');
      if (road.hasClosures || road.hasRestrictions || road.hasHouseNumbers) throw new Error('splitBusy');
      const country = await quietly(() => dm.Countries.getTopCountry(), null);
      const line = road.geometry.coordinates;
      const pair = RoadCheckCore.carriageways(line, settings.space, { rightHand: country?.isLeftHandTraffic !== true, join: settings.joinEnds });
      if (!pair) throw new Error('splitShort');

      // Remember the roads and turns at both ends, to put the turns back afterwards
      const A = { nodeId: road.fromNodeId, point: line[0] };
      const B = { nodeId: road.toNodeId, point: line[line.length - 1] };
      if (settings.joinEnds) {
        for (const end of [A, B]) {
          const node = await quietly(() => dm.Nodes.getById({ nodeId: end.nodeId }), null);
          const near = node && (await Promise.all(node.connectedSegmentIds.map((id) => quietly(() => dm.Segments.getById({ segmentId: id }), null))));
          const turns = near && near.every(Boolean) ? await quietly(() => dm.Turns.getTurnsThroughNode({ nodeId: end.nodeId }), null) : null;
          if (!turns) throw new Error('splitLoad');
          if (turns.some((x) => (x.fromSegmentId === segmentId || x.toSegmentId === segmentId) && x.restrictions?.length)) throw new Error('splitBusy');
          end.others = node.connectedSegmentIds.filter((id) => id !== segmentId);
          end.turns = turns;
        }
      }

      // Cut the road in the middle, then stretch each half over the full length on its own side.
      // The road's name, type and speeds stay on both.
      const halves = await dm.Segments.splitSegment({ segmentId, splitPoint: geoPoint(RoadCheckCore.pointAlong(line, 0.5)) });
      const first = await dm.Segments.getById({ segmentId: halves[0] });
      const [there, back] = first.fromNodeId === A.nodeId ? halves : [halves[1], halves[0]];
      await dm.Segments.updateSegment({ segmentId: there, geometry: { type: 'LineString', coordinates: pair.forward }, direction: 'A_TO_B' });
      await dm.Segments.updateSegment({ segmentId: back, geometry: { type: 'LineString', coordinates: pair.back }, direction: 'B_TO_A' });
      if (!settings.joinEnds) return t('didSplit');

      await dm.Segments.connectSegments({ segmentIds: [there, B.others[0] ?? back], point: geoPoint(B.point) });
      await dm.Segments.connectSegments({ segmentIds: [back, A.others[0] ?? there], point: geoPoint(A.point) });
      // Two roads between the same two junctions confuse Waze, so the second one gets a junction in its middle
      const parts = await cut(back, RoadCheckCore.pointAlong(pair.back, 0.5));
      const nearA = await dm.Segments.getById({ segmentId: parts[0] });
      const touchesA = (nearA.fromNodeId === A.nodeId || nearA.toNodeId === A.nodeId);
      const [backAtA, backAtB] = touchesA ? parts : [parts[1], parts[0]];

      // Turns as they were: cars arrive on one road now and leave on the other
      for (const [end, arrive, leave] of [[A, backAtA, there], [B, there, backAtB]]) {
        const now = await dm.Turns.getTurnsThroughNode({ nodeId: end.nodeId });
        for (const old of end.turns) {
          if (old.isPathTurn || old.isJunctionBoxTurn || (old.fromSegmentId !== segmentId && old.toSegmentId !== segmentId)) continue;
          const from = old.fromSegmentId === segmentId ? arrive : old.fromSegmentId;
          const to = old.toSegmentId === segmentId ? leave : old.toSegmentId;
          const turn = now.find((x) => x.fromSegmentId === from && x.toSegmentId === to && !x.isPathTurn && !x.isJunctionBoxTurn);
          if (turn && turn.isAllowed !== old.isAllowed) await dm.Turns.updateTurn({ turnId: turn.id, isAllowed: old.isAllowed });
        }
      }
      return t('didSplit');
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
      await backTo(state.before);
      toast(t('undone'));
    } catch (error) {
      log('could not undo', error);
    }
    schedule(200);
  }

  async function readSelection() {
    const { sdk } = state;
    const { DataModel: dm } = sdk;
    const selection = await quietly(() => sdk.Editing.getSelection(), null);
    const ids = selection?.objectType === 'segment' ? selection.ids : [];
    const road = ids.length === 1 ? await quietly(() => dm.Segments.getById({ segmentId: ids[0] }), null) : null;
    const namesOf = async (segmentId) => {
      const address = await quietly(() => dm.Segments.getAddress({ segmentId }), null);
      return address && { main: address.street?.name || '', city: address.city?.name || '', alts: (address.altStreets || []).map((x) => x.street || x).filter((x) => x?.name).map((x) => ({ id: x.id, name: x.name })) };
    };
    const address = road && (await namesOf(road.id));
    // The boxes start from the names on the road, and keep what someone is typing
    const now = road && `${road.id}|${address?.main}|${(address?.alts || []).map((x) => x.name)}`;
    let { form, near } = state;
    if (!road) [form, near] = [null, []];
    else if (form?.now !== now) {
      const { en, km } = RoadCheckCore.splitName(address?.main);
      const khmer = (address?.alts || []).find((x) => RoadCheckCore.scriptOf(x.name) === 'km');
      form = { now, en, km: km || khmer?.name || '', oldKm: khmer?.id };
      near = [];
      for (const nodeId of [road.fromNodeId, road.toNodeId]) {
        const node = nodeId == null ? null : await quietly(() => dm.Nodes.getById({ nodeId }), null);
        for (const id of (node?.connectedSegmentIds || []).slice(0, 6)) {
          const other = id !== road.id && (await namesOf(id));
          const main = other && other.main;
          if (main && RoadCheckCore.scriptOf(main) !== 'km' && !near.some((x) => x.en === main)) near.push({ en: main, km: other.alts.find((x) => RoadCheckCore.scriptOf(x.name) === 'km')?.name || '' });
        }
      }
    }
    Object.assign(state, { selected: ids, road, address, form, near });
    if (road && !settings.path.select) tick('select');
    if (state.open && state.tab === 'road') render();
  }

  /* ---- actions ---- */
  function markRight(f) {
    settings.right = [...settings.right.filter((k) => k !== f.key), f.key].slice(-500);
    persist();
    state.at = Math.max(0, inKind().indexOf(f));
    for (const list of ['findings', 'own']) state[list] = state[list].filter((x) => x.key !== f.key);
    render();
    draw();
  }

  async function showOnMap(f) {
    state.active = f.key;
    tick('show');
    render();
    if (state.open && state.tab === 'check') toCard();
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

  async function copyText(text, button, label = 'copy') {
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch (error) {
      log('could not copy', error);
    }
    button.textContent = t(ok ? 'copied' : 'copyFailed');
    setTimeout(() => { button.textContent = t(label); }, 1800);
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
      const list = inKind();
      const from = Math.floor(Math.max(0, list.findIndex((f) => f.key === state.active)) / MAX_SHOWN) * MAX_SHOWN;
      list.slice(from, from + MAX_SHOWN).forEach((f, i) => {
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

      state.all = segments;
      state.practice = (await quietly(() => sdk.Editing.isPracticeModeOn(), false)) === true;
      state.pending = await quietly(() => sdk.Editing.getUnsavedChangesCount(), 0);
      if (state.practice) tick('practice');
      if (!state.imperial) tick('units');
      if (state.user?.userName !== state.profileOf) {
        state.profileOf = state.user?.userName;
        const page = state.profileOf ? await quietly(() => dm.Users.getUserProfileLink({ userName: state.profileOf }), null) : null;
        state.profile = /^https:\/\/([\w-]+\.)*waze\.com\//.test(page || '') ? page : null;
      }

      // One check gives three answers: the list, your own edits before you save, and the colors on the map
      const ownIds = segments.filter((s) => s.id < 0 || edited.has(s.id)).map((s) => s.id);
      const everything = settings.scope === 'all' || settings.color === 'problems';
      const streets = await quietly(() => dm.Streets.getAll(), []);
      const input = { segments, nodes, turns, streets, pending, waitingBoxes, ownIds, targetIds: everything ? null : ownIds, viewBox: extent };
      const hidden = new Set(settings.right);
      const all = (everything || ownIds.length ? RoadCheckCore.check(input, { gapMetres: settings.gap }) : []).filter((f) => !settings.off.includes(f.type) && !hidden.has(f.key) && !hidden.has(f.was));
      // A road that only joins one you edited is checked for how they meet, not for its own name or speed
      const yours = new Set([...touched, ...segments.filter((s) => s.id < 0).map((s) => s.id)]);
      const yourStreets = new Set(segments.filter((s) => yours.has(s.id)).map((s) => s.primaryStreetId));
      const about = [...NAMES, 'speed', 'halfSpeed', 'fast', 'height', 'bend'];
      state.own = all.filter((f) => f.own && (!about.includes(f.type) || f.ids.some((id) => yours.has(id)) || (f.streetId != null && yourStreets.has(f.streetId))));
      state.findings = settings.scope === 'mine' ? state.own : all.filter((f) => f.inside);
      if (state.kind && !state.findings.some((f) => f.type === state.kind)) state.kind = '';
      state.status = !segments.length ? 'zoom' : 'ok';
      state.reviews = b.filter((e) => e && e.status === 'OPEN' && e.bbox).map(toReview).sort((x, y) => (x.on || 0) - (y.on || 0));
      countSent(b);
      await readSelection();
      const marks = new Map();
      if (settings.color === 'problems') for (const f of all) for (const id of f.type === 'gap' ? f.ids.slice(0, 1) : f.ids) if (marks.get(id) !== 'high') marks.set(id, f.high ? 'high' : 'low');
      await drawColors({ segments, nodes, streets, marks, rank: state.user?.rank ?? null }, extent);
    } catch (error) {
      log('check failed', error);
      state.findings = [];
      state.own = [];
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
        if (item.objectType === 'segment') {
          edited.add(item.objectId);
          touched.add(item.objectId);
          if (item.objectId < 0 && !changing) tick('draw'); // not one of this script's own cuts
        }
        if (item.objectType === 'node') {
          const node = await quietly(() => sdk.DataModel.Nodes.getById({ nodeId: item.objectId }), null);
          (node?.connectedSegmentIds || []).forEach((id) => edited.add(id));
        }
      }
      schedule();
    });
    on('wme-after-undo', () => schedule());
    on('wme-no-edits', () => {
      // The editor also says this after a save, so leave a moment for the count
      setTimeout(async () => {
        if (await quietly(() => sdk.Editing.getUnsavedChangesCount(), 0)) return;
        edited.clear();
        touched.clear();
        schedule();
      }, 400);
    });
    on('wme-save-finished', (payload) => {
      if (payload?.success) {
        countSaved();
        edited.clear();
        state.sources.clear();
      }
      schedule(800);
    });
    on('wme-map-data-loaded', () => schedule());
    on('wme-map-move-end', () => { if (settings.scope === 'all' || settings.color !== 'off') schedule(); });
    on('wme-selection-changed', () => readSelection());
    for (const name of ['wme-map-move-end', 'wme-map-data-loaded']) on(name, () => { lookAround(); lookNear(); });
    on('wme-layer-checkbox-toggled', (x) => { if (x?.name && x.name === state.scBox) showAllSchools(x.checked === true, true); });
    on('wme-layer-feature-clicked', (x) => {
      const item = x?.layerName === LIST_LAYER && nowList()?.items[Number(String(x.featureId).slice(5))];
      if (item) return void showItem(item);
      const school = x?.layerName === SCHOOL_LAYER && PLACES.find((y) => `school-${y.key}` === x.featureId);
      if (!school) return;
      state.scQuery = '';
      Object.assign(settings, { scRoad: '', scProvince: '' });
      showSchool(school);
    });
    on('wme-map-mouse-move', previewCut);
    for (const name of ['wme-logged-in', 'wme-logged-out', 'wme-user-settings-changed']) on(name, () => schedule());
  }

  /* ---- keyboard: Alt+K, Alt+J, Alt+C and Alt+N, listed in the editor's own shortcut window ---- */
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
    await add('road-check-next', 'A+j', `Road Check: ${t('keyNext')}`, () => step(1));
    await add('road-check-back', 'AS+j', `Road Check: ${t('keyBack')}`, () => step(-1));
    await add('road-check-cut', 'A+c', `Road Check: ${t('keyCut')}`, startCutting);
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
    for (const name of ['keydown', 'keypress', 'keyup']) window.addEventListener(name, guardKeys, true);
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
    addSchoolBox();
    drawSchools();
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

if (typeof module !== 'undefined' && module.exports) module.exports = { RoadCheckCore, ROAD_CHECK_TEXT, ROAD_CHECK_SCHOOLS, ROAD_CHECK_PHNOM_PENH };
else if (!document.getElementById('road-check-host')) startRoadCheck();
