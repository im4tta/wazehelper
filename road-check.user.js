// ==UserScript==
// @name         Road Check for Waze Map Editor (ពិនិត្យផ្លូវ)
// @name:km      ពិនិត្យផ្លូវ សម្រាប់ Waze Map Editor
// @namespace    https://github.com/im4tta
// @version      4.5.0
// @description  Helps Khmer map editors find road mistakes, fix one road at a time with a look before each change, write road names in English and Khmer, and learn step by step. Khmer and English. It never saves or sends for you. Unofficial.
// @description:km  ជួយអ្នកកែផែនទីខ្មែររកកំហុសលើផ្លូវ កែម្ដងមួយផ្លូវ ដោយមើលមុនកែ ដាក់ឈ្មោះផ្លូវជាអង់គ្លេស និងខ្មែរ ហើយរៀនម្ដងមួយជំហាន។ មានភាសាខ្មែរ និងអង់គ្លេស។ មិនរក្សាទុក និងមិនផ្ញើជំនួសអ្នកឡើយ។ មិនមែនជាកម្មវិធីផ្លូវការរបស់ Waze ទេ។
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
 *   - reminds you to save after a few edits, and tells you when a save did not work
 *   - gives you one last look before you save, and writes a note for the reviewer that you can copy
 *   - writes a message for your team when you find a mistake of your own, so that it can be fixed soon
 *   - lists the suggestions that wait for review in the area you have open
 *   - goes one by one through a list of places that you import from a file or paste. The list stays in this browser
 *
 * What it changes, and only after you press twice
 *   The first press shows the change: which road, what it is now and what it will be. The second press makes it.
 *   - one road at a time: its names, Street to None, road type, speed limit, unpaved, and the height and name of a bridge
 *   - one road at one junction: allows its turns there, when all of them are off
 *   - cuts one road at the place you click, or a loop into 3 parts
 *   - splits one two-way road into two one-way roads side by side
 *   - your own editor setting for units (miles or metric)
 *   Each change waits in the editor as an unsaved edit, and Undo takes it back. The script reads the road again
 *   afterwards. If the result isn't what it showed, it undoes its own steps and says so.
 *   With 10 unsaved edits its buttons wait until you have saved. (The units setting is the one thing that changes at once.)
 *
 * What it never does
 *   - it never saves or sends, and never deletes a road
 *   - it never works through several roads with one press
 *   - it can't tell whether a name, a speed or a turn is true. That stays with you
 *   - it makes no network request. A link to a forum opens only when you press it,
 *     and moving the map or opening Street View is done by the editor itself
 *   - it keeps its notes (settings, quick buttons, what you marked, your steps, your counts and your last 30 changes) only in this browser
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

  /**
   * The roads that pass over or under this one, with no junction between them.
   * A place within 1.5 m of an end is left out: there the roads meet.
   * @returns {{id, level, streetId}[]} level: the height of the other road, 0 is the ground
   */
  function crossingsOf(road, segments) {
    const proj = projector(...road.geometry.coordinates[0]);
    const line = road.geometry.coordinates.map(proj.to);
    const box = bboxOf(line);
    const out = [];
    for (const s of segments) {
      if (s.id === road.id || s.isDrivable === false || !(s.geometry?.coordinates?.length > 1)) continue;
      const other = s.geometry.coordinates.map(proj.to);
      const b = bboxOf(other);
      if (b[0] > box[2] || b[2] < box[0] || b[1] > box[3] || b[3] < box[1]) continue;
      const ends = [line[0], line[line.length - 1], other[0], other[other.length - 1]];
      const meets = line.some((_, i) => i && other.some((__, j) => {
        const p = j && segmentIntersection(line[i - 1], line[i], other[j - 1], other[j]);
        return p && !ends.some((e) => distance(e, p) < 1.5);
      }));
      if (meets) out.push({ id: s.id, level: s.elevationLevel || 0, streetId: s.primaryStreetId ?? null });
    }
    return out;
  }

  /**
   * What "set as bridge" would do: one step above the roads at the same height, as Waze's guide says.
   * @returns {{to}|{why}} why: 'done' when the heights already differ, 'byHand' when a person has to work it out
   */
  function bridgeLevel(level, crossings) {
    const to = level + 1;
    if (level < 0) return { why: 'byHand' }; // a tunnel
    if (crossings.length ? crossings.every((x) => x.level !== level) : level > 0) return { why: 'done' };
    if (to > 5 || crossings.some((x) => x.level === to)) return { why: 'byHand' }; // a road that is above now would no longer be
    return { to };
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
      raised: (s) => !!s.elevationLevel,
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

  return { placeInLink, itemsFromRows, itemsFromText, itemsFromXlsx, listFrom, pickItems, listSheet, roadNear, validDay, nextStep, legState, guideStatus, guideRequest, guideSheet, schoolsOf, metresApart, schoolStatus, pickSchools, aroundSchool, schoolSheet, tidyName, scriptOf, writeInFull, khmerFor, englishFor, splitName, toKhmerDigits, lockOf, dayKey, check, pick, sentToday, carriageways, pointAlong, metresOf, cutAt, crossingsOf, bridgeLevel, projector, nearestOnLine, segmentIntersection, DEFAULTS, ORDER };
})();

/* SCHOOLS START */
// Empty on purpose. The list of school grounds waits in the folder "waiting" until its source is accepted for Waze
const ROAD_CHECK_SCHOOLS = { provinces: {}, rows: [] };
/* SCHOOLS END */

/* PHNOM PENH START */
const ROAD_CHECK_PHNOM_PENH = [];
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
    fixTurns: 'បើកការបត់របស់ផ្លូវនេះ',
    fixLoop: 'កាត់ជា 3 កំណាត់',
    didLoop: 'កាត់ផ្លូវវិលជុំជា 3 កំណាត់',
    cutTitle: 'កាត់ផ្លូវ',
    cutHint: 'ចុចប៊ូតុង រួចចុចលើផ្លូវ ត្រង់កន្លែងដែលចង់កាត់។ អ្នកនឹងឃើញកន្លែងកាត់មុន រួចទើបបញ្ជាក់។ មិនបាច់លុប ហើយគូរឡើងវិញទេ។',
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
    splitGo: 'មើលមុនបំបែក',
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
    undoOther: 'មានការកែផ្សេងទៀតក្រោយមក។ សូមប្រើ Ctrl + Z។',
    same: 'ផ្លូវនេះមានតម្លៃនេះរួចហើយ។',
    cannot: 'កែមិនបានទេ។ ផ្លូវនេះប្រហែលជាត្រូវបានចាក់សោ ឬនៅក្រៅតំបន់របស់អ្នក។',
    didNone: 'Street ជា None{city}',
    didTurns: 'បើកការបត់របស់ផ្លូវនេះ នៅចំណុចនេះ',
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
    apply: 'មើលការប្ដូរនេះ',
    chooseFirst: 'សូមជ្រើសរើសអ្វីមួយដើម្បីប្ដូរ។',
    savePreset: 'រក្សាទុកជាប៊ូតុងរហ័ស',
    presets: 'ប៊ូតុងរហ័សរបស់ខ្ញុំ',
    presetsHint: 'ចុចមួយ ដើម្បីមើលការប្ដូរលើផ្លូវដែលបានជ្រើសរើស រួចបញ្ជាក់។',
    remove: 'លុប',
    typeHint: 'សម្រាប់ច្រកតូច ឬផ្លូវធំ សូមសួរអ្នកកែកម្រិតខ្ពស់មុន។',
    colorsIntro: 'ដាក់ពណ៌ផ្លូវលើអេក្រង់ ដើម្បីឃើញអ្វីដែលនៅខ្វះ។',
    colors: { off: 'បិទពណ៌', problems: 'ផ្លូវដែលមានបញ្ហា', noName: 'គ្មានឈ្មោះ', noKhmer: 'គ្មានឈ្មោះខ្មែរ', noSpeed: 'គ្មានល្បឿនកំណត់', deadEnd: 'ផ្លូវទាល់', unpaved: 'ផ្លូវដី', raised: 'ស្ពាន និងផ្លូវក្រោមដី', locked: 'សោខ្ពស់ជាងកម្រិតខ្ញុំ' },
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
    // Before a change, saving, self-check and reporting a mistake
    askGo: 'កែដូចនេះ',
    askNo: 'បោះបង់',
    askHint: 'មិនទាន់មានអ្វីប្ដូរទេ។ សូមមើលបន្ទាត់ពណ៌ផ្កាឈូកលើផែនទី ហើយប្រៀបធៀបជាមួយរូបផ្កាយរណប។',
    noneTitle: 'ដាក់ Street ជា None?',
    turnsTitle: 'បើកការបត់ទាំងនេះ?',
    cutAsk: 'កាត់ផ្លូវនេះជា 2 កំណាត់?',
    loopTitle: 'កាត់ផ្លូវវិលជុំនេះ?',
    nameAsk: 'ប្ដូរឈ្មោះផ្លូវនេះ?',
    setupAsk: 'ប្ដូរផ្លូវនេះ?',
    rowStreet: 'Street',
    rowCity: 'ទីក្រុង',
    notSet: 'មិនទាន់កំណត់',
    turnOff: 'បិទ',
    turnOn: 'បើក',
    rowLength: 'ប្រវែង',
    rowDirection: 'ទិសដៅ',
    twoWay: 'ទ្វេទិស',
    oneWays: 'ផ្លូវឯកទិសពីរ',
    lastEdit: 'កែចុងក្រោយដោយ {who} · {date}',
    warnRecent: '{who} ទើបកែផ្លូវនេះនៅ {date}។ បើអ្នកមិនយល់ស្រប សូមសួរគាត់មុន។',
    warnBig: 'នេះជាផ្លូវធំ។ កំហុសនៅទីនេះប៉ះពាល់អ្នកបើកបរច្រើន។ បើមិនច្បាស់ សូមសួរអ្នកកែកម្រិតខ្ពស់មុន។',
    warnNone: 'ប្រើ None តែពេលផ្លូវគ្មានឈ្មោះ ឬអ្នកមិនស្គាល់ឈ្មោះ។ សូមមើលស្លាកសិន។',
    warnCity: 'ទីក្រុង «{city}» យកពីផ្លូវជិតនេះ។ សូមពិនិត្យថាត្រឹមត្រូវ។',
    warnTurns: 'បើមានស្លាកហាមបត់ត្រង់នេះ សូមបោះបង់ ហើយបើកតែការបត់ដែលអាចធ្វើបានក្នុង Waze។',
    warnCut: 'កាត់តែត្រង់កន្លែងដែលឈ្មោះ ប្រភេទ ឬល្បឿនប្ដូរពិត។',
    warnSplit: 'បំបែកតែពេលមានខណ្ឌកណ្ដាលពិត ធំជាង 5 ម៉ែត្រ។ មើលរូបផ្កាយរណបឱ្យច្បាស់។ ក្រោយបំបែក សូមពិនិត្យការបត់នៅចុងទាំងពីរ។',
    warnEnds: 'ចុងផ្លូវនឹងមិនភ្ជាប់ទេ។ អ្នកត្រូវភ្ជាប់វាដោយដៃ មុនរក្សាទុក បើមិនដូច្នេះ Waze មិនអាចនាំផ្លូវកាត់ទីនេះបានទេ។',
    warnSpeed: 'ដាក់តែល្បឿនដែលអ្នកឃើញលើស្លាក។',
    warnRename: 'ផ្លូវនេះមានឈ្មោះ «{old}» រួចហើយ។ ប្ដូរតែពេលអ្នកដឹងច្បាស់ថាឈ្មោះចាស់ខុស។',
    warnParts: 'Street នេះមាន {n} កំណាត់លើផែនទី ហើយប៊ូតុងនេះប្ដូរតែមួយកំណាត់។ កំណាត់ផ្សេងនៅឈ្មោះចាស់។',
    cutBusy: 'ផ្លូវនេះមានលេខផ្ទះ ការហាមឃាត់ ឬការបិទផ្លូវ។ សូមកាត់វាដោយដៃក្នុង Waze។',
    bigRoad: 'Script នេះមិនប្ដូរប្រភេទផ្លូវធំ ឬប្រភេទពិសេសទេ។ សូមសួរអ្នកកែកម្រិតខ្ពស់។',
    noCount: 'Waze មិនប្រាប់ចំនួនការកែដែលមិនទាន់រក្សាទុកទេ ដូច្នេះ Script មិនអាចត្រឡប់វិញដោយសុវត្ថិភាព។ គ្មានអ្វីប្ដូរទេ។',
    saveSoon: 'អ្នកមានការកែ {n} មិនទាន់រក្សាទុក។ Server អាចដាច់បាន។ សូមពិនិត្យ រួចរក្សាទុកឥឡូវ មុនកែបន្ត។',
    saveFirst: 'អ្នកមានការកែច្រើនដែលមិនទាន់រក្សាទុក។ សូមពិនិត្យ ហើយរក្សាទុកសិន រួចប៊ូតុងកែរបស់ Script នឹងដំណើរការវិញ។',
    saveFailed: 'Waze រក្សាទុកមិនបានទេ។ ការកែរបស់អ្នកនៅតែក្នុងកម្មវិធីរុករកនេះប៉ុណ្ណោះ។ កុំបិទទំព័រ កុំកែបន្ថែម។ អានសាររបស់ Waze រួចចុច Save ម្ដងទៀតបន្តិចក្រោយ។',
    broken: 'ការប្ដូរមួយឈប់ពាក់កណ្ដាល ហើយ Script មិនអាចត្រឡប់វិញទាំងស្រុងបានទេ។ កុំរក្សាទុក។ ចុច Ctrl + Z រហូតដល់ផ្លូវដូចដើម ឬផ្ទុកទំព័រឡើងវិញដោយមិនរក្សាទុក។',
    changedSince: 'ផ្លូវនេះបានប្ដូរ បន្ទាប់ពីអ្នកមើលវា។ គ្មានអ្វីត្រូវបានកែទេ។ សូមសាកម្ដងទៀត។',
    notRight: 'លទ្ធផលមិនដូចដែលបានបង្ហាញទេ ដូច្នេះ Script បានត្រឡប់វាវិញ។',
    keysMac: 'គ្រាប់ចុចសម្រាប់ Mac។ ⌘ Cmd ហៅថា Command ហើយ ⌥ Option នៅលើក្ដារចុចខ្លះសរសេរថា alt។',
    keysWin: 'គ្រាប់ចុចសម្រាប់ Windows។ បើបើកលើ Mac បញ្ជីនេះបង្ហាញគ្រាប់ចុចរបស់ Mac។',
    keysTaken: 'គ្រាប់ចុចនេះមានអ្វីផ្សេងប្រើរួចហើយ៖ {list}។ អ្នកអាចជ្រើសរើសគ្រាប់ចុចផ្សេងក្នុងបញ្ជីគ្រាប់ចុចរបស់ Waze។',
    checksTitle: 'ពិនិត្យខ្លួនឯង',
    checksHint: 'អ្នកកែកម្រិតខ្ពស់ជួយណែនាំ តែមិនអាចពិនិត្យជំនួសអ្នករាល់ថ្ងៃទេ។ គូសតែអ្វីដែលអ្នកបានធ្វើពិត។',
    beforeNot: 'បើនៅមានអ្វីមិនទាន់គូស ឬនៅមានសញ្ញា ! សូមកុំទាន់រក្សាទុក។',
    ofAll: '{n} ក្នុង {m}',
    workChecked: 'រក្សាទុកក្រោយពិនិត្យខ្លួនឯង',
    workReports: 'កំហុសដែលបានប្រាប់ក្រុម',
    workRoads: 'ផ្លូវដែលបានរក្សាទុកពេលបើក Script៖ {n}។',
    reportTitle: 'ធ្វើខុសមែនទេ? ប្រាប់ក្រុមឱ្យឆាប់',
    reportHint: 'កំហុសអាចកើតលើអ្នកណាក៏បាន។ បើមិនទាន់រក្សាទុក ចុច Ctrl + Z។ បើរក្សាទុករួច សូមចម្លងសារនេះផ្ញើទៅក្រុមភ្លាម ដើម្បីឱ្យគេជួយកែ។',
    reportPick: 'ជ្រើសរើសផ្លូវដែលខុសលើផែនទី ហើយសារនឹងបង្ហាញនៅទីនេះ។',
    reportWhich: 'កំហុសនៅត្រង់ណា',
    reportWrong: 'អ្វីដែលខុស៖',
    reportExample: 'ឧទាហរណ៍៖ ឈ្មោះខុស',
    reportCopy: 'ចម្លងសារប្រាប់ក្រុម',
    reportHello: 'សួស្ដី! ខ្ញុំបានធ្វើខុសលើផែនទី ហើយចង់ឱ្យវាត្រូវបានកែឱ្យឆាប់។',
    reportChange: 'អ្វីដែលខ្ញុំបានកែ៖ {what} ({when})',
    reportRoad: 'ផ្លូវ៖ {name}',
    checks: { layers: 'ខ្ញុំបានមើលរូបផ្កាយរណប ហើយមើល GPS points និង Street View បើមាន', look: 'ខ្ញុំបានមើលឈ្មោះ ទិសដៅ និងការបត់ម្ដងទៀត លើផ្លូវនីមួយៗដែលខ្ញុំកែ', know: 'ខ្ញុំដឹងរឿងនេះពីស្លាក ឬបានឃើញផ្ទាល់ មិនមែនស្មានទេ', few: 'ខ្ញុំបានកែតែអ្វីដែលខ្ញុំដឹង ហើយគ្មានអ្វីប្ដូរដោយចៃដន្យ' },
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
    newsTitle: 'មានអ្វីថ្មីក្នុងកំណែ 4.5',
    news: 'ផ្ទាំង «កែផ្លូវ» មានផ្នែកស្ពាន។ វាបង្ហាញកម្ពស់ផ្លូវ និងផ្លូវដែលឆ្លងកាត់ ហើយអាចដំឡើងផ្លូវខាងលើមួយកម្រិត និងដាក់ឈ្មោះស្ពាន ក្រោយពេលអ្នកពិនិត្យ និងបញ្ជាក់។ ផ្ទាំង «ពណ៌» អាចបង្ហាញស្ពាន និងផ្លូវក្រោមដី។ ការកំណត់ និងចម្លើយចាស់របស់អ្នកនៅដដែល។',
    newsOk: 'យល់ហើយ',
    practiceOn: 'Practice mode៖ អ្វីៗនៅទីនេះមិនត្រូវបានរក្សាទុកទេ។ សាកល្បងដោយសេរី។',
    // Edit
    thisRoad: 'ផ្លូវដែលបានជ្រើសរើស',
    noName: 'គ្មានឈ្មោះ',
    levelNow: 'កម្រិត {n}',
    ground: 'លើដី (Ground)',
    raised: 'ខ្ពស់ជាងដី (កម្រិត {n})',
    under: 'ក្រោមដី (កម្រិត -{n})',
    rowHeight: 'កម្ពស់ (Elevation)',
    rowCross: 'ឆ្លងកាត់',
    bridgeTitle: 'ស្ពាន',
    bridgeOpen: 'ផ្លូវនេះនៅលើស្ពាន',
    bridgeHeight: 'កម្ពស់ឥឡូវ៖ {level}',
    bridgeCross: 'ផ្លូវដែលឆ្លងកាត់ ដោយគ្មានចំណុចប្រសព្វ៖',
    crossSame: '{name}៖ កម្ពស់ដូចគ្នា',
    crossBelow: '{name}៖ នៅក្រោមផ្លូវនេះ',
    crossAbove: '{name}៖ នៅលើផ្លូវនេះ',
    bridgeSame: 'ផ្លូវឆ្លងកាត់គ្នាត្រូវមានកម្ពស់ខុសគ្នា។ ដំឡើងតែផ្លូវដែលនៅខាងលើ។',
    bridgeDone: 'កម្ពស់ខុសគ្នារួចហើយ។ សូមមើលថាផ្លូវណានៅខាងលើពិត។',
    bridgeByHand: 'មានផ្លូវច្រើនកម្រិតនៅទីនេះ។ សូមកំណត់ Elevation ដោយខ្លួនឯងក្នុង Waze ឬសួរអ្នកកែជាន់ខ្ពស់។',
    bridgeNone: 'មិនឃើញផ្លូវផ្សេងឆ្លងកាត់ទេ ក្នុងផ្នែកផែនទីដែលបានផ្ទុក។ បើស្ពានឆ្លងតែទឹក សូមសួរសហគមន៍ ថាត្រូវប្ដូរកម្ពស់ឬទេ។',
    bridgeEnds: 'ចុងផ្លូវភ្ជាប់ជាមួយ៖ {names}។ បើរថយន្តមិនអាចបត់ចូលផ្លូវណាមួយបានពិតទេ ការភ្ជាប់នោះខុស។ សូមសួរអ្នកកែជាន់ខ្ពស់។',
    bridgeGo: 'មើលកម្ពស់ថ្មី មុនដាក់',
    bridgeAsk: 'ដាក់ផ្លូវនេះជាស្ពាន?',
    didBridge: 'កម្ពស់ផ្លូវ៖ {level}',
    warnBridge: 'បញ្ជាក់តែពេលផ្លូវនេះនៅខាងលើពិត។ ផ្លូវខាងក្រោមមិនប្ដូរទេ។',
    warnBridgeAll: 'កំណាត់ផ្លូវទាំងមូលទទួលកម្ពស់នេះ។ នេះជារឿងធម្មតា។ កុំកាត់ផ្លូវ គ្រាន់តែដើម្បីប្ដូរកម្ពស់។',
    warnBridgeCut: 'ផ្លូវនេះជាស្ពាន។ កុំកាត់ គ្រាន់តែដើម្បីប្ដូរកម្ពស់។',
    warnBridgeSplit: 'ផ្លូវនេះជាស្ពាន។ បំបែកតែពេលមានរបាំង ឬខណ្ឌកណ្ដាលពិត ឬមានស្ពានពីរដាច់គ្នា។',
    bridgeName: 'ឈ្មោះផ្លូវការរបស់ស្ពាន',
    bridgeNameHint: 'បើផ្លូវមានឈ្មោះហើយ ឈ្មោះផ្លូវនៅជាឈ្មោះចម្បង ហើយឈ្មោះស្ពានក្លាយជាឈ្មោះទីពីរ។ បើផ្លូវគ្មានឈ្មោះ ឈ្មោះស្ពានក្លាយជាឈ្មោះចម្បង។ Waze មិនទាន់មានច្បាប់ផ្លូវការសម្រាប់ស្ពាននៅកម្ពុជា ដែលយើងរកឃើញទេ។',
    bridgeEn: 'ឈ្មោះស្ពានជាអង់គ្លេស',
    bridgeKm: 'ឈ្មោះស្ពានជាខ្មែរ',
    bridgeNameGo: 'មើលឈ្មោះស្ពាន មុនដាក់',
    bridgeNameAsk: 'ដាក់ឈ្មោះស្ពាន?',
    rowAlso: 'ឈ្មោះទីពីរ',
    didBridgeName: 'ឈ្មោះស្ពាន {name}',
    warnBridgeName: 'ប្រើតែឈ្មោះដែលអ្នកបានឃើញលើស្លាកនៅស្ពាន ឬដឹងច្បាស់។ កុំចម្លងពី Google Maps ឬផែនទីផ្សេង។',
    warnBridgeWord: 'ឈ្មោះអង់គ្លេសគ្មានពាក្យ Bridge ឬឈ្មោះខ្មែរគ្មានពាក្យ ស្ពាន។ សូមពិនិត្យម្ដងទៀត។',
    warnBridgeKeep: 'ឈ្មោះផ្លូវ «{old}» នៅជាឈ្មោះចម្បងដដែល។',
    warnBridgeMain: 'បើផ្លូវនេះមានឈ្មោះ ឬលេខផ្ទាល់ខ្លួន សូមបោះបង់ ហើយដាក់ឈ្មោះផ្លូវជាមុនសិន។',
    bridgeGuide: 'មគ្គុទ្ទេសក៍ស្ពានរបស់ Waze',
    bridgePlace: 'ទីកន្លែងប្រភេទស្ពាន',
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
    nameApply: 'មើលឈ្មោះថ្មី មុនដាក់',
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
    beforeReady: 'អ្នកបានពិនិត្យខ្លួនឯងរួចហើយ។ ឥឡូវអ្នកអាចរក្សាទុកដោយខ្លួនឯង រួចរង់ចាំឱ្យ Waze បញ្ជាក់ថាបានរក្សាទុក។',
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
    workNote: 'រាប់តែក្នុងកម្មវិធីរុករកនេះ។ កែតិច តែត្រឹមត្រូវ ល្អជាងកែច្រើន តែខុស។',
    workNone: 'រក្សាទុកផ្លូវដំបូង ហើយការងាររបស់អ្នកនឹងបង្ហាញនៅទីនេះ។',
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
    workThanks: 'ផ្លូវដែលបានរក្សាទុក៖ {n}។ អរគុណ! បើឃើញកំហុសក្រោយនេះ សូមប្រាប់ក្រុមឱ្យបានឆាប់ ក្នុងផ្ទាំង «សំណើ»។',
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
      ['ប្រើស្រទាប់ផែនទី (Layers)', 'មើលច្រើនជាងមួយស្រទាប់ មុនកែផ្លូវ។ ស្រទាប់នីមួយៗបង្ហាញអ្វីដែលស្រទាប់ផ្សេងមិនបង្ហាញ។', ['បើកបញ្ជី Layers របស់ Waze។', 'រូបផ្កាយរណប៖ បង្ហាញរាងផ្លូវ តែអាចចាស់ជាងផ្លូវពិត។', 'GPS points៖ បង្ហាញកន្លែងដែលអ្នកបើកបរធ្លាប់បើកពិត។', 'Street View៖ បង្ហាញស្លាក និងឈ្មោះ។ សូមមើលកាលបរិច្ឆេទរូបថតផង។', 'ផ្ទាំង «ពណ៌» របស់ Script៖ បង្ហាញផ្លូវដែលខ្វះឈ្មោះ ឬល្បឿន។']],
      ['គូរផ្លូវថ្មី', 'គូរតែផ្លូវដែលអ្នកដឹងថាមានពិត និងឡានអាចបើកបាន។ មើលជាមុនសិនថាផ្លូវនោះមានរួចហើយឬនៅ។', ['ពង្រីកផែនទី ដើម្បីឃើញផ្លូវច្បាស់លើរូបផ្កាយរណប។', 'ចុចគ្រាប់ចុច I រួចចុចលើផ្លូវចាស់ ត្រង់កន្លែងដែលផ្លូវថ្មីចេញ។', 'ចុចតាមកណ្ដាលផ្លូវ។ ដាក់ចំណុចតែត្រង់កន្លែងដែលផ្លូវបត់។', 'ចុចពីរដងដើម្បីបញ្ចប់ រួចកំណត់ឈ្មោះ ប្រភេទ និងទិសដៅ។']],
      ['ភ្ជាប់ផ្លូវ', 'ចុងផ្លូវត្រូវនៅលើផ្លូវមួយទៀត។ ចំណុចមូលមានន័យថាភ្ជាប់ហើយ។ ផ្លូវដែលប៉ះគ្នាតែមើលឃើញ មិនប្រាកដថាភ្ជាប់ទេ។', ['ជ្រើសរើសផ្លូវ រួចអូសចុងវាទៅលើផ្លូវមួយទៀត។', 'លែងពេលឃើញចំណុចមូល។', 'បើមានជញ្ជាំង ឬប្រឡាយខណ្ឌ កុំភ្ជាប់។']],
      ['ឈ្មោះផ្លូវ', 'ផ្លូវនីមួយៗត្រូវកំណត់ Street។ អង់គ្លេសជាឈ្មោះចម្បង និងខ្មែរជាឈ្មោះទីពីរ។ កុំដាក់ភាសាពីរក្នុងប្រអប់តែមួយ។', ['ជ្រើសរើសផ្លូវ រួចបើក «ឈ្មោះផ្លូវ» ក្នុងផ្ទាំង «កែផ្លូវ»។', 'សរសេរពាក្យពេញ៖ Street 271 មិនមែន St. 271 ទេ។', 'បើមិនស្គាល់ឈ្មោះ សូមដាក់ None។ កុំស្មាន។']],
      ['ការបត់', 'ព្រួញបៃតងមានន័យថាបត់បាន។ ព្រួញក្រហមមានន័យថាហាមបត់។ បើព្រួញខុស Waze នាំអ្នកបើកបរខុសផ្លូវ។', ['ក្រោយភ្ជាប់ផ្លូវ សូមចុចលើចំណុចប្រសព្វ ដើម្បីមើលព្រួញ។', 'បើកតែការបត់ដែលអ្នកបើកបរអាចធ្វើបានពិតនៅទីនោះ។', 'គ្រាប់ចុច W បើកទាំងអស់ម្ដង ដូច្នេះសូមមើលព្រួញនីមួយៗឡើងវិញ។']],
      ['ទិសដៅផ្លូវ', 'ផ្លូវថ្មីត្រូវកំណត់ថាជាផ្លូវទ្វេទិស ឬឯកទិស។', ['ជ្រើសរើសផ្លូវ រួចចុច R ដើម្បីប្ដូរទិសដៅ។', 'មើលព្រួញលើផ្លូវ ឱ្យត្រូវនឹងស្លាកសញ្ញា។', 'បើមិនប្រាកដ សូមមើល Street View ឬសួរអ្នកស្រុក។']],
      ['ប្រភេទផ្លូវ', 'ប្រភេទផ្លូវប្រាប់ Waze ថាផ្លូវណាសំខាន់។ ផ្លូវភាគច្រើនក្នុងភូមិ និងបុរី ជាប្រភេទ Street។', ['Street៖ ផ្លូវធម្មតាក្នុងភូមិ និងក្រុង។', 'Parking Lot Road៖ ផ្លូវក្នុងចំណត។', 'Private Road៖ ផ្លូវឯកជន ដែលមិនមែនអ្នកណាក៏ចូលបាន។', 'ច្រកតូច ឬផ្លូវធំ៖ សូមសួរអ្នកកែកម្រិតខ្ពស់មុនប្ដូរ។']],
      ['ល្បឿនកំណត់', 'ប្ដូរទៅ km/h មុនសិន។ ដាក់ល្បឿនតាមស្លាកសញ្ញា ហើយពិនិត្យទិសទាំងពីរ។', ['មើលស្លាកដោយផ្ទាល់ ឬក្នុង Street View។ មើលកាលបរិច្ឆេទរូបថតផង។', 'កាត់ផ្លូវត្រង់កន្លែងដែលល្បឿនប្ដូរ។', 'បើគ្មានស្លាក សូមអាន «ច្បាប់កម្ពុជា» ហើយកុំស្មាន។']],
      ['គូរឱ្យសាមញ្ញ', 'ចំណុចតិច ធ្វើឱ្យផ្លូវស្អាត និងងាយកែ។ មិនបាច់គូរតាមគ្រប់កោងតូចៗទេ។', ['លុបចំណុចដែលមិនចាំបាច់៖ ដាក់កណ្ដុរលើវា រួចចុច D។', 'កុំបំបែកផ្លូវជាពីរ បើចន្លោះកណ្ដាលតូចជាង 5 ម៉ែត្រ។']],
      ['កាត់ និងបំបែកផ្លូវ', 'កាត់ផ្លូវពេលឈ្មោះ ប្រភេទ ឬល្បឿនប្ដូរនៅពាក់កណ្ដាលផ្លូវ។ បំបែកជាផ្លូវឯកទិសពីរ តែពេលមានខណ្ឌកណ្ដាលពិតប្រាកដ។', ['ចុច Alt + C រួចចុចលើផ្លូវត្រង់កន្លែងកាត់។', 'ក្រោយបំបែក សូមពិនិត្យការបត់នៅចុងទាំងពីរ។']],
      ['ស្ពាន', 'ផ្លូវដែលឆ្លងពីលើគ្នា មិនត្រូវមានចំណុចប្រសព្វទេ។', ['ជ្រើសរើសផ្លូវលើស្ពាន រួចបើកផ្ទាំង «កែផ្លូវ» ហើយមើលផ្នែក «ស្ពាន»។', 'ផ្លូវខាងលើត្រូវខ្ពស់ជាងមួយកម្រិត។ បើផ្លូវខាងក្រោមនៅ Ground ផ្លូវលើស្ពានប្រើ 1។', 'កុំកាត់ផ្លូវ គ្រាន់តែដើម្បីប្ដូរកម្ពស់។', 'ដាក់ឈ្មោះស្ពានតែពេលអ្នកដឹងច្បាស់។ ឈ្មោះផ្លូវនៅជាឈ្មោះចម្បង។', 'ស្ពានល្បីដែលមានឈ្មោះ ក៏អាចបន្ថែមជាទីកន្លែង (Place) ប្រភេទ Bridge ដែរ។']],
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
    fixTurns: 'Allow this road’s turns',
    fixLoop: 'Cut into 3 parts',
    didLoop: 'the loop now has 3 parts',
    cutTitle: 'Cut a road',
    cutHint: 'Press the button, then click the road where you want the cut. You see the cut first, then confirm it. No need to delete and draw again.',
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
    splitGo: 'Review the split',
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
    undoOther: 'Something else was edited since. Use Ctrl + Z.',
    same: 'This road already has these values.',
    cannot: 'Couldn’t change it. This road may be locked or outside your area.',
    didNone: 'Street is None{city}',
    didTurns: 'this road’s turns are allowed at this junction',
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
    apply: 'Review this change',
    chooseFirst: 'Choose something to change first.',
    savePreset: 'Save as a quick button',
    presets: 'My quick buttons',
    presetsHint: 'Press one to see the change on the selected road, then confirm it.',
    remove: 'Remove',
    typeHint: 'For a narrow alley or a main road, ask a senior editor first.',
    colorsIntro: 'Color the roads on screen to see what is missing.',
    colors: { off: 'Colors off', problems: 'Roads with a problem', noName: 'No name', noKhmer: 'No Khmer name', noSpeed: 'No speed limit', deadEnd: 'Dead end', unpaved: 'Unpaved', raised: 'Bridges and tunnels', locked: 'Locked above my level' },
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
    // Before a change, saving, self-check and reporting a mistake
    askGo: 'Make this change',
    askNo: 'Cancel',
    askHint: 'Nothing has changed yet. Look at the pink line on the map and compare it with the satellite image.',
    noneTitle: 'Set Street to None?',
    turnsTitle: 'Allow these turns?',
    cutAsk: 'Cut this road into 2 parts?',
    loopTitle: 'Cut this loop?',
    nameAsk: 'Change this road’s name?',
    setupAsk: 'Change this road?',
    rowStreet: 'Street',
    rowCity: 'City',
    notSet: 'not set',
    turnOff: 'off',
    turnOn: 'allowed',
    rowLength: 'Length',
    rowDirection: 'Direction',
    twoWay: 'two-way',
    oneWays: 'two one-way roads',
    lastEdit: 'Last edited by {who} · {date}',
    warnRecent: '{who} edited this road on {date}. If you see it differently, ask them first.',
    warnBig: 'This is a main road, so a mistake here reaches many drivers. If you aren’t sure, ask a senior editor first.',
    warnNone: 'Use None only when the road has no name or you don’t know it. Look for a sign first.',
    warnCity: 'The city “{city}” comes from the roads nearby. Check that it is right.',
    warnTurns: 'If a sign forbids one of these turns, cancel, and allow only the real ones in Waze itself.',
    warnCut: 'Cut only where the name, type or speed really changes.',
    warnSplit: 'Split only where a real middle strip wider than 5 m divides the road. Look closely at the satellite image. Afterwards, check the turns at both ends.',
    warnEnds: 'The ends will not be joined. You must join them by hand before you save, or Waze can’t send anyone through here.',
    warnSpeed: 'Use only a speed you have seen on a sign.',
    warnRename: 'This road already has the name “{old}”. Change it only if you know that name is wrong.',
    warnParts: 'This street has {n} parts on the map, and this button changes only one. The others keep the old name.',
    cutBusy: 'This road has house numbers, restrictions or closures. Cut it by hand in Waze.',
    bigRoad: 'This script doesn’t change the type of a main road or a special road. Ask a senior editor.',
    noCount: 'Waze didn’t say how many edits are unsaved, so a change could not be taken back safely. Nothing was changed.',
    saveSoon: 'You have {n} unsaved edits. The server can go down, so check them and save now, before you go on.',
    saveFirst: 'You have many unsaved edits. Check and save them first. This script’s edit buttons wait until then.',
    saveFailed: 'Waze could not save. Your edits are only in this browser. Don’t close the page and don’t edit more. Read Waze’s own message, then press Save again in a moment.',
    broken: 'A change stopped half way and the script could not take all of it back. Don’t save. Press Ctrl + Z until the road is as it was, or reload the page without saving.',
    changedSince: 'The road changed after it was shown to you, so nothing was done. Please try again.',
    notRight: 'The result was not what it should be, so the script took it back.',
    keysMac: 'Keys for your Mac. ⌘ Cmd is the Command key. ⌥ Option is marked alt on some keyboards.',
    keysWin: 'Keys for Windows. On a Mac this list shows the Mac keys.',
    keysTaken: 'Something else already uses: {list}. You can choose other keys in Waze’s own list of keyboard shortcuts.',
    checksTitle: 'Check your own work',
    checksHint: 'Senior editors are there to guide you, not to check your work every day. Tick only what you have really done.',
    beforeNot: 'If something isn’t ticked yet, or still has a !, don’t save yet.',
    ofAll: '{n} of {m}',
    workChecked: 'Saves you checked first',
    workReports: 'Mistakes you reported',
    workRoads: 'Roads saved with this script on: {n}.',
    reportTitle: 'Made a mistake? Tell the team soon',
    reportHint: 'It can happen to anyone. If it isn’t saved yet, press Ctrl + Z. If it is saved, copy this message and send it to the team now, so that it can be fixed.',
    reportPick: 'Select the road with the mistake on the map, and the message appears here.',
    reportWhich: 'Where the mistake is',
    reportWrong: 'What is wrong:',
    reportExample: 'Example: the name is wrong',
    reportCopy: 'Copy the message',
    reportHello: 'Hello, I made a mistake on the map and would like it fixed soon.',
    reportChange: 'What I changed: {what} ({when})',
    reportRoad: 'Road: {name}',
    checks: { layers: 'I looked at the satellite image, and at GPS points and Street View where there are any', look: 'I looked again at the name, direction and turns of each road I edited', know: 'I know this from a sign or from being there, not from a guess', few: 'I changed only what I know, and nothing moved by accident' },
    askHelp: 'Copy a help request',
    helpTitle: 'Please help with this road',
    manyParts: 'This street has {n} parts on the map, so don’t rename only one. Select one part, press Ctrl + A to select the whole street, then change it in Address.',
    copyName: 'Copy the full name',
    startTitle: 'New to map editing?',
    startWords: 'Learn one step at a time. The script ticks each one for you. Done: {n} of {m}.',
    startGo: 'Open the first steps',
    startHide: 'No thanks',
    newsTitle: 'New in version 4.5',
    news: 'The Edit tab has a Bridge part. It shows the height of a road and the roads that cross it. After you check and confirm, it can raise the road on top by one level and add the bridge’s name. The Colors tab can show bridges and tunnels. Your settings and old answers are kept.',
    newsOk: 'Got it',
    practiceOn: 'Practice mode: nothing here is saved, so try anything.',
    // Edit
    thisRoad: 'Selected road',
    noName: 'No name',
    levelNow: 'Level {n}',
    ground: 'Ground',
    raised: 'Above ground (level {n})',
    under: 'Below ground (level -{n})',
    rowHeight: 'Height (Elevation)',
    rowCross: 'Crosses',
    bridgeTitle: 'Bridge',
    bridgeOpen: 'This road is on a bridge',
    bridgeHeight: 'Height now: {level}',
    bridgeCross: 'Roads that cross it with no junction:',
    crossSame: '{name}: same height',
    crossBelow: '{name}: below this road',
    crossAbove: '{name}: above this road',
    bridgeSame: 'Roads that cross need different heights. Raise only the road that is on top.',
    bridgeDone: 'The heights already differ. Check that the right road is on top.',
    bridgeByHand: 'Roads on several levels meet here. Set Elevation yourself in Waze, or ask a senior editor.',
    bridgeNone: 'No other road crosses it in the part of the map that is loaded. If the bridge crosses only water, ask your community whether to change the height.',
    bridgeEnds: 'Its ends are joined to: {names}. If a car can’t really turn into one of them, that join is wrong. Ask a senior editor.',
    bridgeGo: 'Review the new height',
    bridgeAsk: 'Set this road as a bridge?',
    didBridge: 'height is {level}',
    warnBridge: 'Confirm only if this road is really the one on top. The roads below don’t change.',
    warnBridgeAll: 'The whole road part gets this height. That is normal. Don’t cut a road only to change its height.',
    warnBridgeCut: 'This road is a bridge. Don’t cut it only to change the height.',
    warnBridgeSplit: 'This road is a bridge. Split it only if it has a real barrier or middle strip, or is two separate bridges.',
    bridgeName: 'Official name of the bridge',
    bridgeNameHint: 'If the road has a name, that stays the main name and the bridge’s name becomes an alternate name. If it has none, the bridge’s name becomes the main name. We found no official Waze rule for bridge names in Cambodia.',
    bridgeEn: 'Bridge name in English',
    bridgeKm: 'Bridge name in Khmer',
    bridgeNameGo: 'Review the bridge name',
    bridgeNameAsk: 'Add the bridge’s name?',
    rowAlso: 'Alternate name',
    didBridgeName: 'bridge name is {name}',
    warnBridgeName: 'Use only a name you have seen on a sign at the bridge or know for sure. Don’t copy it from Google Maps or another map.',
    warnBridgeWord: 'The English name has no “Bridge”, or the Khmer name has no “ស្ពាន”. Please check it again.',
    warnBridgeKeep: 'The road name “{old}” stays the main name.',
    warnBridgeMain: 'If this road has its own name or number, cancel and add the road’s name first.',
    bridgeGuide: 'Waze’s guide to bridges',
    bridgePlace: 'Bridge as a place',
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
    nameApply: 'Review the new name',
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
    beforeReady: 'You have checked your own work. Now save it yourself, and wait until Waze says it is saved.',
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
    workNote: 'Counted in this browser only. A few careful edits help more than many quick ones.',
    workNone: 'Save your first road and your work appears here.',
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
    workThanks: 'Roads saved: {n}. Thank you! If you notice a mistake later, tell the team soon, from the Review tab.',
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
      ['Use the layers', 'Look at more than one layer before you change a road. Each one shows something the others miss.', ['Open Waze’s own Layers menu.', 'Satellite imagery: shows the shape of the road, but can be older than the real road.', 'GPS points: show where drivers have really driven.', 'Street View: shows signs and names. Check the date of the photo.', 'This script’s Colors tab: shows roads with no name or no speed.']],
      ['Draw a new road', 'Draw only roads you know are real and that cars can use. Look first whether the road is already there.', ['Zoom in until you see the road clearly on the satellite image.', 'Press I, then click the old road where the new one starts.', 'Click along the middle of the road. Add a point only where it bends.', 'Double-click to finish, then set its name, type and direction.']],
      ['Join roads', 'A road’s end has to sit on the other road. A round dot means they’re joined. Roads that only look like they touch may not be.', ['Select the road and drag its end onto the other road.', 'Let go when you see the round dot.', 'If a wall or canal separates them, leave them apart.']],
      ['Street names', 'Every road needs its Street set. English is the main name and Khmer the alternate name. Never put both in one box.', ['Select the road and open “Road name” in the Edit tab.', 'Write words in full: Street 271, not St. 271.', 'If you don’t know the name, set None. Don’t guess.']],
      ['Turns', 'A green arrow means drivers may turn. A red arrow means they may not. A wrong arrow sends drivers the wrong way.', ['After joining roads, click the junction to see its arrows.', 'Allow only the turns that a driver may really make there.', 'W allows all of them at once, so look at each arrow again after you use it.']],
      ['Direction', 'A new road has to be set as two-way or one-way.', ['Select the road and press R to change its direction.', 'Compare the arrows on the road with the signs.', 'If you aren’t sure, look at Street View or ask someone who lives there.']],
      ['Road types', 'The type tells Waze how important a road is. Most roads in a village or borey are Street.', ['Street: a normal road in a village or city.', 'Parking Lot Road: a road inside a car park.', 'Private Road: a road that not everyone may enter.', 'Narrow alleys and main roads: ask a senior editor before you change them.']],
      ['Speed limits', 'Switch to km/h first. Use the speed on the sign, and check both directions.', ['See the sign yourself or in Street View. Check the date of the photo too.', 'Cut the road where the speed changes.', 'If there is no sign, read “Cambodia” and don’t guess.']],
      ['Keep it simple', 'Fewer points make a clean road that is easy to fix. You don’t need to follow every small bend.', ['Remove a point you don’t need: hold the mouse over it and press D.', 'Don’t split a road in two if the middle strip is under 5 m wide.']],
      ['Cut and split', 'Cut a road where its name, type or speed changes part way. Split it into two one-way roads only when a real strip divides it.', ['Press Alt + C, then click the road where you want the cut.', 'After a split, check the turns at both ends.']],
      ['Bridges', 'Roads that pass over each other need no junction.', ['Select the road on the bridge, open the Edit tab and look at the Bridge part.', 'The road on top needs to be one level higher. If the road below is at Ground, the bridge is 1.', 'Don’t cut a road only to change its height.', 'Add the bridge’s name only if you are sure of it. The road’s own name stays the main name.', 'A well-known bridge with a name can also be added as a Place, category Bridge.']],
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

  /* Texts name the keys that are on this computer. A Mac has Option for Alt, and Command for most of Ctrl */
  const IS_MAC = /mac/i.test(navigator.userAgentData?.platform || navigator.platform || '');
  const keysFor = (text) => text.replace(/Ctrl \+ A(?![a-z])/g, 'Control + A').replace(/Ctrl \+ /g, '⌘ Cmd + ').replace(/Alt \+ /g, '⌥ Option + ');
  const forMac = (x) => (typeof x === 'string' ? keysFor(x) : Array.isArray(x) ? x.map(forMac) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, forMac(v)])) : x);
  const TEXTS = IS_MAC ? forMac(ROAD_CHECK_TEXT) : ROAD_CHECK_TEXT;
  const keyName = (keys) => (IS_MAC ? keysFor(keys) : keys);

  const SCRIPT_ID = 'road-check-km';
  const STORE = 'road-check-km:v1';
  const LAYER = 'Road Check';
  const MAX_SHOWN = 60;
  const COLOR_LAYER = 'Road Check colors';
  const MAX_COLORED = 1500;
  const CUT_LAYER = 'Road Check cut';
  const GAPS = [5, 6, 8, 10, 12, 15, 20, 25, 30];
  const COLORS = { high: '#e8710a', low: '#0a66c2', noName: '#8e24aa', noKhmer: '#3949ab', noSpeed: '#d81b60', deadEnd: '#00838f', unpaved: '#8d5524', raised: '#00695c', locked: '#c62828' };
  const ROAD_TYPES = [1, 2, 22, 17, 20, 8]; // streets only: bigger roads need a senior editor
  const SPEEDS = [20, 30, 40, 50, 60, 70, 80, 90, 100];
  const ALL_CHECKS = RoadCheckCore.ORDER;
  const COLOR_MODES = ['off', 'problems', 'noName', 'noKhmer', 'noSpeed', 'deadEnd', 'unpaved', 'raised', 'locked'];
  const NEWS = 4.5; // raise this when a version has news to show
  const SIZES = [1, 1.15, 1.3];
  const STEPS = Object.keys(TEXTS.en.path);
  const CHECKS = Object.keys(TEXTS.en.checks);
  // Opened only when someone presses them
  const LINKS = {
    forum: 'https://www.waze.com/discuss/c/editors/cambodia/4161',
    unlock: 'https://www.waze.com/discuss/c/editors/cambodia/unlock-requests/4162',
    wiki: 'https://www.waze.com/discuss/c/wazeopedia/communityhub-wazeopedia/map-editing-guides/5261',
    bridge: 'https://www.waze.com/discuss/t/overpasses-underpasses-and-bridges/378600',
    bridgePlace: 'https://www.waze.com/discuss/t/bridge-places/378636',
    training: 'https://sites.google.com/view/wazertowazer/home',
    script: 'https://github.com/im4tta/wazehelper/issues',
    odc: 'https://greasyfork.org/scripts/612920',
  };
  const SCHOOLS = RoadCheckCore.schoolsOf(ROAD_CHECK_SCHOOLS);
  // Five schools with more detail. Their point only helps to find them, the same as in the long list
  const FIVE = ROAD_CHECK_PHNOM_PENH.map((g) => ({ ...g, five: true, lat: g.near.lat, lon: g.near.lon, where: { km: g.where[0], en: g.where[1] } }));
  const PLACES = [...SCHOOLS, ...FIVE];
  const SCHOOL_LAYER = 'Road Check schools';
  const NO_PLACES = !PLACES.length; // then there is no Schools tab, and old answers stay stored as they are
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
    zones: NO_PLACES ? plain(saved.zones) : zonesFrom(saved.zones),
    schools: NO_PLACES ? plain(saved.schools) : answersFrom(saved.schools),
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
    work: { ...plain(saved.work), ...Object.fromEntries(['total', 'saves', 'checked', 'reports'].map((k) => [k, Math.max(0, Number(plain(saved.work)[k]) || 0)])) },
    log: (Array.isArray(saved.log) ? saved.log : []).filter((x) => [x?.at, x?.lon, x?.lat].every(Number.isFinite) && typeof x.km === 'string' && typeof x.en === 'string').slice(-30).map((x) => ({ at: x.at, lon: x.lon, lat: x.lat, ids: (Array.isArray(x.ids) ? x.ids : []).filter(Number.isFinite).slice(0, 5), km: x.km.slice(0, 600), en: x.en.slice(0, 600) })),
  };
  const persist = () => {
    try {
      localStorage.setItem(STORE, JSON.stringify(settings));
    } catch {
      /* private window: settings last until the page closes */
    }
  };

  const state = { sdk: null, findings: [], open: false, tab: 'check', why: null, active: null, imperial: false, status: 'wait', layer: false, cutLayer: false, cutting: false, segments: [], colorLayer: false, colorCount: 0, selected: [], road: null, draft: {}, types: [], reviews: [], user: null, toast: null,
    all: [], own: [], kind: '', at: 0, practice: false, unsaved: null, pending: 0, address: null, form: null, near: [], bridge: null, sources: new Set(), part: 'path', query: '', lesson: null, step: null, profile: null,
    ask: null, before: null, foreign: false, broken: false, saveFailed: false, made: [], lastRoad: null, checks: new Set(), taken: [], reportOf: '', reportWords: '', reported: new Set(),
    school: null, scAt: 0, scFrom: null, scQuery: '', scWaze: null, scFive: false, scDir: 'a', scLayer: false, scDrawn: '', scBox: null,
    lists: savedLists(), liAt: null, liPlace: 0, liFrom: null, liQuery: '', liNear: null, liPaste: false, liText: '', liDrop: false, liLayer: false, liDrawn: '' };
  const edited = new Set(); // roads this person edited, and the roads joined to a junction they edited
  const touched = new Set(); // only the roads this person edited

  const words = () => TEXTS[settings.lang];
  const fill = (text, vars) => String(text).replace(/\{(\w+)\}/g, (all, key) => (key in vars ? String(vars[key]) : all));
  const t = (key, vars = {}) => fill(words()[key] ?? TEXTS.en[key] ?? key, vars);
  const fText = (f, part, lang = settings.lang) => {
    const metres = f.metres == null ? '' : f.metres < 1 ? '1' : String(Math.round(f.metres));
    return fill(TEXTS[lang].findings[f.type][part], { d: metres, v: f.value ?? '', name: RoadCheckCore.tidyName(f.name), full: RoadCheckCore.writeInFull(f.name) });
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
    .ask { margin: 0 0 12px; padding: 10px 12px; border: 2px solid #d81b60; border-radius: 8px; background: #fff; }
    .ask h3 { margin: 0 0 4px; }
    .cross { margin: 2px 0 6px; padding-left: 18px; }
    .ask ul { margin: 6px 0; padding: 0; list-style: none; }
    .ask li { padding: 4px 0; border-top: 1px solid #eef1f4; overflow-wrap: anywhere; }
    .ask li span { display: block; font-size: 12.5px; color: #52606d; }
    .ask s { color: #52606d; text-decoration: none; }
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
    .stats.two { grid-template-columns: repeat(2, 1fr); }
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
          { class: 'pill', type: 'button', 'data-k': 'pill', title: `${t('open')} ${t('name')} (${keyName('Alt + K')})`, onclick: () => { state.open = true; render(); schedule(0); } },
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
    renderTop(body);
    pages[state.tab](body);
    root.append(
      el(
        'section',
        { class: 'panel', role: 'dialog', 'aria-label': t('name') },
        el('header', { onpointerdown: startDrag }, el('h1', {}, t('name')), langSwitch(), el('button', { class: 'x', type: 'button', title: t('tabSettings'), 'aria-label': t('tabSettings'), 'aria-pressed': String(state.tab === 'settings'), onclick: () => openTab(state.tab === 'settings' ? 'check' : 'settings') }, '⚙'), el('button', { class: 'x', type: 'button', title: t('close'), 'aria-label': t('close'), onclick: () => { state.open = false; render(); } }, '×')),
        el('nav', { role: 'tablist' }, tab('check', t('tabCheck')), tab('road', t('tabRoad')), tab('list', t('tabList')), !NO_PLACES && tab('schools', t('tabSchools')), tab('colors', t('tabColors')), tab('review', t('tabReview')), tab('guide', t('tabGuide'))),
        body,
        state.toast && el('div', { class: 'toast', role: 'status' }, el('span', {}, state.toast.message), state.toast.canUndo && el('button', { type: 'button', onclick: undoLast }, t('undo'))),
        el('footer', {}, t('footer')),
      ),
    );
    place();
    body.scrollTop = scroll;
    if (focus) restoreFocus(focus);
  }

  /* ---- the top of every tab: a change that waits for a yes, and what must not wait ---- */
  function renderTop(body) {
    const { ask, pending } = state;
    const warn = (key, ...more) => body.append(el('div', { class: 'note warn', role: 'alert' }, t(key, { n: pending }), ...more));
    if (state.broken) warn('broken');
    if (state.saveFailed) warn('saveFailed');
    if (ask) {
      body.append(
        el('section', { class: 'ask', 'aria-label': say(ask.title) },
          el('h3', { role: 'status' }, say(ask.title)),
          el('p', { class: 'small', style: 'margin:0' }, ask.header.map((x) => say(x)).join(' · ')),
          el('ul', {}, ask.rows.map(([label, old, now]) => el('li', {}, el('span', {}, say(label)), say(old) && [el('s', {}, say(old)), ' → '], el('b', {}, say(now))))),
          ask.warn.map((x) => el('p', { class: 'warnline' }, say(x))),
          el('p', { class: 'small', style: 'margin:0 0 8px' }, t('askHint')),
          el('div', { class: 'btns' }, button(t('askGo'), ask.go, { class: 'fix', 'data-k': 'ask-go' }), button(t('askNo'), ask.close, { 'data-k': 'ask-no' }))),
      );
    } else if (pending >= SAVE_SOON && !state.practice && !state.saveFailed && !state.broken) {
      warn(pending >= SAVE_NOW ? 'saveFirst' : 'saveSoon', state.tab !== 'review' && button(t('beforeTitle'), () => openTab('review'), { class: 'main' }));
    }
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
        button(t('goBack'), () => step(-1), { title: keyName('Alt + Shift + J'), 'data-k': 'flow-back' }), button(t('goNext'), () => step(1), { class: 'main', title: keyName('Alt + J'), 'data-k': 'flow-next' })),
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
        f.type === 'turns' && button(t('fixTurns'), () => fixTurns(f.nodeId, f.ids[0]), { class: 'fix' }),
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
    ['km', 'en'].map((lang) => `${TEXTS[lang].helpTitle}\n${fText(f, 'title', lang)}: ${fText(f, 'detail', lang)}`).join('\n\n') + `\n\n${linkFor(f)}`;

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
  const signSpeed = (v, lang = settings.lang) => (v ? `${v} km/h` : TEXTS[lang].scNoSpeed);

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
      const w = TEXTS[lang];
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
    if (!sdk || NO_PLACES) return;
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
    if (NO_PLACES) return;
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
      const w = TEXTS[lang];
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
      box.append(el('h3', { style: 'margin-top:0' }, t('keysTitle')), el('p', { class: 'small', style: 'margin:0 0 8px' }, t(IS_MAC ? 'keysMac' : 'keysWin')), keyList(words().keys), state.taken.length ? el('div', { class: 'note warn' }, t('keysTaken', { list: state.taken.map(keyName).join(', ') })) : '');
    },
  };

  /** One search over lessons, words, keys and Cambodian rules. It looks in both languages. */
  function found(query) {
    const flat = (x) => (Array.isArray(x) ? x.map(flat).join(' ') : String(x));
    const wanted = RoadCheckCore.tidyName(query).toLowerCase().split(' ').filter(Boolean);
    const search = (part) => words()[part].map((x, i) => [x, i]).filter(([, i]) => {
      const text = ['km', 'en'].map((lang) => flat(TEXTS[lang][part][i] || '')).join(' ').toLowerCase();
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

  /* ---- My work: care first, then how much. Kept in this browser only ---- */
  function renderWork(box) {
    const { total, saves, checked, reports } = settings.work;
    box.append(el('h3', { style: 'margin-top:16px' }, t('workTitle')));
    if (!total) box.append(el('p', { class: 'small', style: 'margin:0' }, t('workNone')));
    else {
      const stat = (label, value) => el('div', {}, el('b', {}, value), label);
      box.append(el('div', { class: 'stats two' }, stat(t('workChecked'), saves ? t('ofAll', { n: checked, m: saves }) : '–'), stat(t('workReports'), String(reports))), el('p', { class: 'small', style: 'margin:4px 0' }, `${t('workRoads', { n: total })} ${t('workNote')}`));
    }
    if (state.profile) box.append(el('p', { style: 'margin:6px 0 0' }, link(state.profile, t('profile'))));
  }

  function countSaved() {
    const n = Math.min(touched.size, state.pending || touched.size);
    touched.clear();
    const { made } = state;
    state.made = [];
    if (state.practice) return;
    settings.log = [...settings.log, ...made.map(logged)].slice(-30);
    if (n) {
      settings.work.total += n;
      settings.work.saves += 1;
      if (CHECKS.every((x) => state.checks.has(x))) settings.work.checked += 1;
      tick('save');
      toast(t('workThanks', { n }));
    }
    persist();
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
        toggle(!settings.off.includes(c), TEXTS[settings.lang].findings[c].title, (e) => {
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
      renderBridge(body, road);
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
        [state.address?.city, typeName(road.roadType), speeds, road.flagAttributes?.unpaved ? t('unpaved') : t('paved'), road.elevationLevel && say(heightOf(road.elevationLevel)), t('levelNow', { n: lock + 1 })].filter(Boolean).join(' · ')),
    );
    const last = lastEdit(road);
    if (last) body.append(el('p', { class: 'small', style: 'margin:-6px 0 10px' }, t('lastEdit', { who: last.who, date: dayOf(last.at) })));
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

  /* ---- a bridge: its height, the roads it crosses, its name ---- */
  const heightOf = (level) => (level ? [level > 0 ? 'raised' : 'under', { n: Math.abs(level) }] : ['ground']);

  function renderBridge(body, road) {
    const { bridge } = state;
    if (!bridge) return;
    const level = road.elevationLevel || 0;
    const box = el('section', { class: 'tool' }, el('h3', {}, t('bridgeTitle')));
    body.append(box);
    if (!bridge.open && !level && !bridge.crossings.length) {
      box.append(button(t('bridgeOpen'), () => { bridge.open = true; render(); }, { class: 'wide', 'data-k': 'bridge-open' }));
      return;
    }
    const { to, why } = RoadCheckCore.bridgeLevel(level, bridge.crossings);
    const line = (x) => el('li', {}, t(x.level === level ? 'crossSame' : x.level < level ? 'crossBelow' : 'crossAbove', { name: x.name || t('noName') }));
    const field = (key, label, example) =>
      el('label', { class: 'fieldtext' }, el('span', {}, label), el('input', { type: 'text', lang: key, 'data-k': `bridge-${key}`, autocomplete: 'off', spellcheck: 'false', placeholder: t('namePlace', { name: example }), value: bridge[key], oninput: (e) => { bridge[key] = e.target.value; } }));
    box.append(
      ...[
        el('p', { style: 'margin:0 0 6px' }, t('bridgeHeight', { level: say(heightOf(level)) })),
        bridge.crossings.length && el('p', { class: 'small', style: 'margin:0' }, t('bridgeCross')),
        bridge.crossings.length && el('ul', { class: 'cross' }, bridge.crossings.slice(0, 8).map(line)),
        el('p', { class: to && bridge.crossings.length ? 'warnline' : 'small', style: 'margin:0 0 8px' }, t(why === 'byHand' ? 'bridgeByHand' : !bridge.crossings.length ? 'bridgeNone' : why ? 'bridgeDone' : 'bridgeSame')),
        to && button(t('bridgeGo'), () => setBridge(road.id), { class: 'main wide', 'data-k': 'bridge-go' }),
        bridge.ends.length && el('p', { class: 'small', style: 'margin:8px 0 0' }, t('bridgeEnds', { names: bridge.ends.join(', ') })),
        el('h3', { style: 'margin-top:12px' }, t('bridgeName')),
        el('p', { class: 'small', style: 'margin:0 0 6px' }, t('bridgeNameHint')),
        field('en', t('bridgeEn'), 'Chroy Changvar Bridge'), field('km', t('bridgeKm'), 'ស្ពានជ្រោយចង្វារ'),
        button(t('bridgeNameGo'), () => nameBridge(road.id), { class: 'main wide', 'data-k': 'bridge-name-go' }),
        el('p', { class: 'small', style: 'margin:8px 0 0' }, link(LINKS.bridge, t('bridgeGuide')), ' · ', link(LINKS.bridgePlace, t('bridgePlace'))),
      ].filter(Boolean),
    );
  }

  /** The roads that cross this one, with their names, as they are at this moment. */
  async function crossingsNow(road) {
    const { Segments } = state.sdk.DataModel;
    const list = RoadCheckCore.crossingsOf(road, await Segments.getAll());
    return Promise.all(list.map(async (x) => ({ ...x, name: (await quietly(() => Segments.getAddress({ segmentId: x.id }), null))?.street?.name || '' })));
  }

  /** One step above the roads at the same height. The roads below stay as they are. */
  function setBridge(segmentId) {
    const { Segments } = state.sdk.DataModel;
    return propose(
      async () => {
        const now = await roadNow(segmentId);
        const level = now.road.elevationLevel || 0;
        const crossings = await crossingsNow(now.road);
        const { to, why } = RoadCheckCore.bridgeLevel(level, crossings);
        if (!to) stop(why === 'done' ? 'bridgeDone' : 'bridgeByHand');
        const names = [...new Set(crossings.map((x) => x.name))].map((x) => x || ['noName']);
        return {
          ...now, ids: [segmentId], to, title: ['bridgeAsk'], done: ['didBridge', { level: to }],
          rows: [[['rowHeight'], heightOf(level), heightOf(to)], names.length && [['rowCross'], '', { both: names }]].filter(Boolean),
          warn: [...now.warn, ['warnBridge'], !crossings.length && ['bridgeNone'], ['warnBridgeAll']].filter(Boolean),
          seen: [now.seen, crossings],
        };
      },
      async ({ road, to }) => {
        await Segments.updateSegment({ segmentId, elevationLevel: to });
        const now = await Segments.getById({ segmentId });
        if (now.elevationLevel !== to || !sameRoad(now, road, KEPT.filter((k) => k !== 'elevationLevel'))) stop('notRight');
      },
    );
  }

  /** A road that has a name keeps it as the main name, and the bridge's names become alternate names. */
  function nameBridge(segmentId) {
    return propose(
      async () => {
        const [en, km] = [state.bridge?.en, state.bridge?.km].map(RoadCheckCore.tidyName);
        if (!en && !km) stop('chooseFirst');
        if (/km|both/.test(RoadCheckCore.scriptOf(en))) stop('nameWrongEn');
        if (km && !/km|both/.test(RoadCheckCore.scriptOf(km))) stop('nameWrongKm');
        if (!en) stop('nameNeedEn');
        const now = await roadNow(segmentId);
        const { city, guess } = await cityFor(segmentId);
        if (!city) stop('nameNoCity');
        const old = now.address?.street?.name || '';
        const has = [old, ...(now.address?.altStreets || []).map((x) => (x.street || x)?.name)];
        const add = [old && en, km].filter((x) => x && !has.includes(x));
        if (old && !add.length) stop('same');
        return {
          ...now, ids: [segmentId], city, main: old ? null : en, add, title: ['bridgeNameAsk'], done: ['didBridgeName', { name: [en, km].filter(Boolean).join(' · ') }],
          rows: [!old && [['nameEn'], ['noName'], en], ...add.map((x) => [['rowAlso'], '', x]), guess && city.name && [['rowCity'], ['notSet'], city.name]].filter(Boolean),
          warn: [...now.warn, ['warnBridgeName'], old ? ['warnBridgeKeep', { old }] : ['warnBridgeMain'], (!/bridge/i.test(en) || (km && !km.includes('ស្ពាន'))) && ['warnBridgeWord'], guess && city.name && ['warnCity', { city: city.name }]].filter(Boolean),
          seen: [now.seen, en, km, city.id],
        };
      },
      (plan) => putNames(segmentId, plan),
    );
  }

  /** Writes names on one road. main: null keeps the main name. drop: an alternate name that a new one replaces. */
  async function putNames(segmentId, { road, city, main, add, drop = null }) {
    const { DataModel: dm } = state.sdk;
    const streetId = async (streetName) => ((await quietly(() => dm.Streets.getStreet({ cityId: city.id, streetName }), null)) || (await dm.Streets.addStreet({ cityId: city.id, streetName }))).id;
    const before = road.alternateStreetIds || [];
    const first = main == null ? road.primaryStreetId : await streetId(main);
    const alts = before.filter((id) => id !== first && id !== drop);
    for (const name of add) {
      const id = await streetId(name);
      if (id !== first && !alts.includes(id)) alts.push(id);
    }
    if (first === road.primaryStreetId && alts.length === before.length && alts.every((id) => before.includes(id))) stop('same');
    await dm.Segments.updateAddress({ segmentId, addressData: { primaryStreetId: first, alternateStreetIds: alts } });
    // Look again: a name that did not arrive, or one that went missing, takes the whole change back
    const now = await dm.Segments.getById({ segmentId });
    if (now.primaryStreetId !== first || !alts.every((id) => (now.alternateStreetIds || []).includes(id))) stop('notRight');
    tick('name');
  }

  /** Puts the two names on one road. Other alternate names stay. */
  function nameRoad(segmentId) {
    return propose(
      async () => {
        const en = RoadCheckCore.tidyName(state.form?.en);
        const km = RoadCheckCore.tidyName(state.form?.km);
        if (!en && !km) stop('chooseFirst');
        if (/km|both/.test(RoadCheckCore.scriptOf(en))) stop('nameWrongEn');
        if (km && !/km|both/.test(RoadCheckCore.scriptOf(km))) stop('nameWrongKm');
        if (!en) stop('nameNeedEn');
        const now = await roadNow(segmentId);
        const { city, guess } = await cityFor(segmentId);
        if (!city) stop('nameNoCity');
        const { oldKm } = state.form;
        const old = now.address?.street?.name || '';
        const oldKhmer = (now.address?.altStreets || []).map((x) => x.street || x).find((x) => x?.id === oldKm)?.name || '';
        if (en === old && (!km || km === oldKhmer)) stop('same');
        const parts = now.road.primaryStreetId == null ? 0 : state.all.filter((x) => x.primaryStreetId === now.road.primaryStreetId).length;
        return {
          ...now, ids: [segmentId], en, km, city, oldKm, title: ['nameAsk'], done: ['didName', { name: [en, km].filter(Boolean).join(' · ') }],
          rows: [en !== old && [['nameEn'], old || ['noName'], en], km && km !== oldKhmer && [['nameKm'], oldKhmer || ['noName'], km], guess && city.name && [['rowCity'], ['notSet'], city.name]].filter(Boolean),
          warn: [...now.warn, old && en !== old && ['warnRename', { old }], old && en !== old && parts > 1 && ['warnParts', { n: parts }], guess && city.name && ['warnCity', { city: city.name }]].filter(Boolean),
          seen: [now.seen, en, km, city.id],
        };
      },
      ({ road, en, km, city, oldKm }) => putNames(segmentId, { road, city, main: en, add: km ? [km] : [], drop: km ? oldKm : null }),
    );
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
    const names = TEXTS[settings.lang].colors;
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
    );
    const mark = (id) => el('label', {}, el('input', { type: 'checkbox', 'data-k': `check-${id}`, checked: state.checks.has(id), onchange: (e) => { state.checks[e.target.checked ? 'add' : 'delete'](id); render(); } }), el('span', {}, words().checks[id]));
    const ready = !high && !state.imperial && left !== 0 && CHECKS.every((x) => state.checks.has(x));
    body.append(el('h3', {}, t('checksTitle')), el('p', { class: 'small', style: 'margin:0 0 4px' }, t('checksHint')), ...CHECKS.map(mark), el('p', { class: ready ? 'note' : 'small', role: 'status' }, t(ready ? 'beforeReady' : 'beforeNot')));
    renderNote(body);
  }

  function noteText() {
    const made = [...touched].filter((id) => id < 0).length;
    const changed = touched.size - made;
    return ['en', 'km'].map((lang) => {
      const text = TEXTS[lang];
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

  /* ---- a mistake of your own: tell the team soon ---- */
  /** One change in plain words, in both languages. */
  const logged = (x) => ({
    at: x.at, lon: x.lon, lat: x.lat, ids: x.ids.filter((id) => id > 0),
    ...Object.fromEntries(['km', 'en'].map((lang) => [lang, `${say(x.title, lang)} (${say(x.road, lang)}): ${x.rows.map(([label, old, now]) => `${say(label, lang)}: ${[say(old, lang), say(now, lang)].filter(Boolean).join(' → ')}`).join('; ')}`])),
  });
  const timeOf = (at, lang = settings.lang) => dateText(at, lang, { hour: '2-digit', minute: '2-digit' });

  /** Both languages, because the person who can fix it may not read Khmer. */
  function reportText(x) {
    const wrong = RoadCheckCore.tidyName(state.reportWords);
    const part = (lang) => [
      TEXTS[lang].reportHello,
      x.at ? fill(TEXTS[lang].reportChange, { what: x[lang], when: timeOf(x.at, lang) }) : fill(TEXTS[lang].reportRoad, { name: x[lang] || TEXTS[lang].noName }),
      `${TEXTS[lang].reportWrong} ${wrong || '…'}`,
    ].join('\n');
    return `${part('en')}\n\n${part('km')}\n\n${linkFor(x)}`;
  }

  function renderReport(body) {
    body.append(el('h3', { style: 'margin-top:14px;padding-top:12px;border-top:1px solid #e3e8ec' }, t('reportTitle')), el('p', { class: 'small', style: 'margin:0 0 6px' }, t('reportHint')));
    const { road } = state;
    const list = [...state.made.map(logged).reverse(), ...[...settings.log].reverse()].slice(0, 30).map((x) => [String(x.at), x]);
    if (road && state.selected.length === 1) {
      const [lon, lat] = RoadCheckCore.pointAlong(road.geometry.coordinates, 0.5);
      list.unshift(['road', { lon, lat, ids: [road.id], km: state.address?.main, en: state.address?.main }]);
    }
    if (!list.length) return void body.append(el('div', { class: 'note' }, t('reportPick')));
    const [key, item] = list.find(([k]) => k === state.reportOf) || list[0];
    const preview = el('p', { class: 'quote' }, reportText(item));
    const copyButton = button(t('reportCopy'), () => {
      copyText(reportText(item), copyButton, 'reportCopy');
      const once = key === 'road' ? `road-${road.id}` : key;
      if (state.practice || state.reported.has(once)) return;
      state.reported.add(once);
      settings.work.reports += 1;
      persist();
    }, { class: 'main', 'data-k': 'report-copy' });
    body.append(
      el('select', { class: 'pickone', 'aria-label': t('reportWhich'), 'data-k': 'report-of', value: key, onchange: (e) => { state.reportOf = e.target.value; render(); } },
        list.map(([k, x]) => el('option', { value: k }, k === 'road' ? `${t('thisRoad')}: ${x[settings.lang] || t('noName')}` : `${timeOf(x.at)} · ${x[settings.lang]}`))),
      el('label', { class: 'fieldtext' }, el('span', {}, t('reportWrong')), el('input', { type: 'text', 'data-k': 'report-words', maxlength: 200, autocomplete: 'off', placeholder: t('reportExample'), value: state.reportWords, oninput: (e) => { state.reportWords = e.target.value; preview.textContent = reportText(item); } })),
      preview,
      el('div', { class: 'btns', style: 'align-items:center;margin-bottom:14px' }, copyButton, link(LINKS.forum, t('openForum'))),
    );
  }

  function renderReview(body) {
    renderBefore(body);
    renderReport(body);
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
      const date = r.on ? dateText(r.on) : '';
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

  /* ---- changes: each one is shown first, waits for a second press, and touches one road or one junction ---- */
  const SAVE_SOON = 5; // unsaved edits before the panel reminds you to save
  const SAVE_NOW = 10; // unsaved edits before its buttons wait until you have saved
  const REASONS = ['bridgeDone', 'bridgeByHand', 'chooseFirst', 'nameWrongEn', 'nameWrongKm', 'nameNeedEn', 'nameNoCity', 'cannotNone', 'same', 'cutNear', 'cutMiss', 'cutBusy', 'splitTwoWay', 'splitShort', 'splitBusy', 'splitLoad', 'splitLoop', 'bigRoad', 'noCount', 'saveFirst', 'saveFailed', 'broken', 'changedSince', 'notRight'];
  const stop = (reason) => { throw new Error(reason); };
  const refuse = (error) => toast(t(REASONS.includes(error?.message) ? error.message : 'cannot'));
  let changing = false;
  let changedAt = 0;
  let asked = 0;

  /** A text from the table, a plain value, or two of them. Kept like this so that a report can be written in both languages. */
  function say(x, lang = settings.lang) {
    if (Array.isArray(x)) return fill(TEXTS[lang][x[0]], x[1] || {});
    if (x && typeof x === 'object') return (x.arrow || x.both || []).map((y) => say(y, lang)).join(x.arrow ? ' → ' : ' / ');
    return x == null ? '' : String(x);
  }
  const metres = (n) => ['metres', { n: Math.round(n) }];

  const unsavedNow = async () => {
    const n = await quietly(() => state.sdk.Editing.getUnsavedChangesCount(), null);
    return Number.isFinite(n) ? n : null;
  };

  /** The number of unsaved edits. Without it a change could not be taken back safely, so then there is no change. */
  async function mayStart() {
    if (state.broken) stop('broken');
    if (state.saveFailed) stop('saveFailed');
    const n = await unsavedNow();
    if (n == null) stop('noCount');
    if (n >= SAVE_NOW && (await quietly(() => state.sdk.Editing.isPracticeModeOn(), false)) !== true) stop('saveFirst');
    return n;
  }

  /**
   * Shows one change before it is made. The map stays as it is until the person presses the second button.
   * @param look reads the road and returns {ids, title, done, header, rows, warn, seen, at, marks}. It throws a reason to refuse.
   * @param action makes the change with what `look` returned, and may return the ids of the new roads
   * @returns {Promise<boolean>} true when the change was made
   */
  async function propose(look, action) {
    if (changing) return false;
    state.ask?.close();
    const mine = ++asked;
    let plan;
    try {
      await mayStart();
      plan = await look();
    } catch (error) {
      log('this change was not offered', error?.message);
      refuse(error);
      return false;
    }
    if (mine !== asked) return false;
    return new Promise((resolve) => {
      const ask = { ...plan };
      const end = () => { if (state.ask === ask) state.ask = null; markMap([]); };
      ask.close = () => { end(); resolve(false); render(); };
      ask.go = async () => {
        if (state.ask !== ask) return;
        end();
        resolve(await change(look, ask, action));
      };
      Object.assign(state, { ask, open: true, toast: null });
      render();
      root.querySelector('main').scrollTop = 0;
      markMap(ask.marks || []);
    });
  }

  async function change(look, plan, action) {
    if (changing) return false;
    changing = true;
    let before = null;
    let began = false;
    let ok = false;
    try {
      before = await mayStart();
      const now = await look();
      if (JSON.stringify(now.seen) !== JSON.stringify(plan.seen)) stop('changedSince');
      began = true;
      const ids = (await action(now)) || plan.ids;
      const after = await unsavedNow();
      Object.assign(state, { before, unsaved: after, foreign: false, pending: after ?? state.pending });
      state.made.push({ count: after, at: Date.now(), title: plan.title, road: plan.header[0], rows: plan.rows, ids: [...ids], lon: plan.at[0], lat: plan.at[1] });
      ok = true;
      toast(t('done', { what: say(plan.done) }), after != null && after > before);
    } catch (error) {
      log('could not change the road', error);
      // A change can take several steps. If one fails, take back the ones already made, and look whether that worked
      if (began && !((await backTo(before)) && (await looksLike(look, plan)))) state.broken = true;
      if (state.broken) { state.toast = null; render(); } else refuse(error);
    } finally {
      changing = false;
      changedAt = Date.now();
    }
    schedule(200);
    return ok;
  }

  const looksLike = async (look, plan) => JSON.stringify((await quietly(look, null))?.seen) === JSON.stringify(plan.seen);

  /** Undoes until the count is back. Stops when an undo changes nothing, so it can never eat older work. */
  async function backTo(count) {
    const { Editing } = state.sdk;
    for (let i = 0; i < 40; i++) {
      const now = await unsavedNow();
      if (now == null || now < count) return false;
      if (now === count) return true;
      await quietly(() => Editing.undo(), null);
      let next = await unsavedNow();
      for (let j = 0; j < 5 && next === now; j++) {
        await new Promise((resolve) => setTimeout(resolve, 40));
        next = await unsavedNow();
      }
      if (next == null || next >= now) return false;
    }
    return false;
  }

  /** Takes back this script's own last change, and only that. */
  async function undoLast() {
    if (changing) return;
    const now = await unsavedNow();
    if (now == null || now !== state.unsaved || state.foreign || !(state.before < now)) {
      toast(t('undoOther'));
      return;
    }
    changing = true;
    if (await backTo(state.before)) toast(t('undone'));
    else { state.broken = true; state.toast = null; render(); }
    changing = false;
    changedAt = Date.now();
    state.unsaved = null;
    await dropUndone();
    schedule(200);
  }

  /** Changes that were taken back leave the list of changes. */
  async function dropUndone() {
    const now = await unsavedNow();
    if (now != null) state.made = state.made.filter((x) => x.count == null || x.count <= now);
  }

  async function mayEdit(segmentId) {
    const { sdk } = state;
    if (!(await sdk.Editing.isEditingAllowed()) || !(await sdk.DataModel.Segments.hasPermissions({ segmentId }))) stop('not allowed');
  }

  const lengthOf = (road) => RoadCheckCore.metresOf(road.geometry.coordinates);
  const BIG = [3, 4, 6, 7]; // freeway, ramp, major and minor highway
  const KM_MONTHS = ['មករា', 'កុម្ភៈ', 'មីនា', 'មេសា', 'ឧសភា', 'មិថុនា', 'កក្កដា', 'សីហា', 'កញ្ញា', 'តុលា', 'វិច្ឆិកា', 'ធ្នូ'];
  /** Not every browser knows Khmer dates, and then it writes an English one. So the Khmer date is made here. */
  function dateText(at, lang = settings.lang, more = {}) {
    const d = new Date(at);
    if (lang !== 'km') return d.toLocaleString('en-GB', { day: 'numeric', month: 'short', ...more });
    const two = (n) => String(n).padStart(2, '0');
    return [d.getDate(), KM_MONTHS[d.getMonth()], more.year && d.getFullYear(), more.hour && `${two(d.getHours())}:${two(d.getMinutes())}`].filter(Boolean).join(' ');
  }
  const dayOf = (at, lang = settings.lang) => dateText(at, lang, { year: 'numeric' });

  /** Who touched this road last, as far as the editor says. */
  function lastEdit(road) {
    const m = road.modificationData || {};
    const [who, on] = m.updatedOn ? [m.updatedBy, m.updatedOn] : [m.createdBy, m.createdOn];
    const at = Number(on) || Date.parse(on);
    return who && at > 0 ? { who: String(who), at } : null;
  }

  /** The road as it is at this moment, with what a person should know before changing it. */
  async function roadNow(segmentId) {
    const { DataModel: dm } = state.sdk;
    await mayEdit(segmentId);
    const road = await dm.Segments.getById({ segmentId });
    const address = await quietly(() => dm.Segments.getAddress({ segmentId }), null);
    const names = [address?.street?.name, ...(address?.altStreets || []).map((x) => (x.street || x)?.name)].filter(Boolean);
    const last = lastEdit(road);
    const recent = last && last.who !== state.user?.userName && Date.now() - last.at < 7 * 86400000;
    return {
      road, address,
      header: [names.join(' · ') || ['noName'], address?.city?.name, typeName(road.roadType), ['levelNow', { n: RoadCheckCore.lockOf(road) + 1 }], last && ['lastEdit', { who: last.who, date: dayOf(last.at) }]].filter(Boolean),
      warn: [recent && ['warnRecent', { who: last.who, date: dayOf(last.at) }], BIG.includes(road.roadType) && ['warnBig']].filter(Boolean),
      seen: ['id', 'geometry', 'fromNodeId', 'toNodeId', 'primaryStreetId', 'alternateStreetIds', 'roadType', 'fwdSpeedLimit', 'revSpeedLimit', 'isAtoB', 'isBtoA', 'isTwoWay', 'lockRank', 'elevationLevel', 'hasClosures', 'hasRestrictions', 'hasHouseNumbers'].map((k) => road[k] ?? null).concat(road.flagAttributes?.unpaved === true),
      at: RoadCheckCore.pointAlong(road.geometry.coordinates, 0.5),
      marks: [{ type: 'Feature', id: 'road', geometry: road.geometry, properties: {} }],
    };
  }

  /** The city for a road with no address yet: its own, then a joined road's, then the area's. The last two are guesses. */
  async function cityFor(segmentId) {
    const { DataModel: dm } = state.sdk;
    const own = await quietly(() => dm.Segments.getAddress({ segmentId }), null);
    if (own?.city) return { city: own.city, guess: false };
    const road = await dm.Segments.getById({ segmentId });
    for (const nodeId of [road.fromNodeId, road.toNodeId]) {
      const node = nodeId == null ? null : await quietly(() => dm.Nodes.getById({ nodeId }), null);
      for (const id of node?.connectedSegmentIds || []) {
        if (id === segmentId) continue;
        const near = await quietly(() => dm.Segments.getAddress({ segmentId: id }), null);
        if (near?.city) return { city: near.city, guess: true };
      }
    }
    return { city: await quietly(() => dm.Cities.getTopCity(), null), guess: true };
  }

  function fixStreet(segmentId) {
    const { DataModel: dm } = state.sdk;
    return propose(
      async () => {
        const now = await roadNow(segmentId);
        if (now.road.primaryStreetId != null) stop('cannotNone');
        const { city, guess } = await cityFor(segmentId);
        if (!city) stop('nameNoCity');
        return {
          ...now, ids: [segmentId], city, title: ['noneTitle'], done: ['didNone', { city: city.name ? `, ${city.name}` : '' }],
          rows: [[['rowStreet'], ['notSet'], 'None'], city.name && [['rowCity'], ['notSet'], city.name]].filter(Boolean),
          warn: [...now.warn, ['warnNone'], guess && city.name && ['warnCity', { city: city.name }]].filter(Boolean), seen: [now.seen, city.id],
        };
      },
      async ({ city }) => {
        const street = (await quietly(() => dm.Streets.getStreet({ cityId: city.id, streetName: '' }), null)) || (await dm.Streets.addStreet({ cityId: city.id, streetName: '' }));
        await dm.Segments.updateAddress({ segmentId, addressData: { primaryStreetId: street.id } });
        if ((await dm.Segments.getById({ segmentId })).primaryStreetId !== street.id) stop('notRight');
        tick('name');
      },
    );
  }

  /* ---- turns ---- */
  const plainTurn = (x) => !x.isPathTurn && !x.isJunctionBoxTurn && !x.isUTurn && x.fromSegmentId !== x.toSegmentId;
  /** Can a car reach this junction along the road, and leave it along the road? */
  const arrives = (r, n) => (r.toNodeId === n && !r.isBtoA) || (r.fromNodeId === n && !r.isAtoB);
  const leaves = (r, n) => (r.fromNodeId === n && !r.isBtoA) || (r.toNodeId === n && !r.isAtoB);
  const turnsAt = (nodeId) => state.sdk.DataModel.Turns.getTurnsThroughNode({ nodeId });

  /** Opens the turns between one road and one junction, when all of them are off. The other roads there stay as they are. */
  function fixTurns(nodeId, segmentId) {
    const { DataModel: dm } = state.sdk;
    return propose(
      async () => {
        const now = await roadNow(segmentId);
        if (!(await dm.Nodes.canEditTurns({ nodeId }))) stop('not allowed');
        const mine = (await turnsAt(nodeId)).filter((x) => plainTurn(x) && (x.fromSegmentId === segmentId || x.toSegmentId === segmentId));
        const ids = [...new Set(mine.flatMap((x) => [x.fromSegmentId, x.toSegmentId]))];
        const roads = new Map(await Promise.all(ids.map(async (id) => [id, await dm.Segments.getById({ segmentId: id })])));
        const real = mine.filter((x) => arrives(roads.get(x.fromSegmentId), nodeId) && leaves(roads.get(x.toSegmentId), nodeId));
        if (!real.length || real.some((x) => x.isAllowed)) stop('same');
        const names = new Map(await Promise.all(ids.map(async (id) => [id, (await quietly(() => dm.Segments.getAddress({ segmentId: id }), null))?.street?.name || ['noName']])));
        const node = await quietly(() => dm.Nodes.getById({ nodeId }), null);
        return {
          ...now, ids: [segmentId], turns: real, title: ['turnsTitle'], done: ['didTurns'], at: node?.geometry?.coordinates || now.at,
          rows: real.map((x) => [{ arrow: [names.get(x.fromSegmentId), names.get(x.toSegmentId)] }, ['turnOff'], ['turnOn']]),
          warn: [...now.warn, ['warnTurns']], seen: [now.seen, real.map((x) => x.id)],
        };
      },
      async ({ turns }) => {
        for (const x of turns) await dm.Turns.updateTurn({ turnId: x.id, isAllowed: true });
        const now = await turnsAt(nodeId);
        if (turns.some((x) => !now.find((y) => y.id === x.id)?.isAllowed)) stop('notRight');
      },
    );
  }

  /* ---- cutting ---- */
  const geoPoint = (coordinates) => ({ type: 'Point', coordinates });
  const busy = (road) => road.hasClosures || road.hasRestrictions || road.hasHouseNumbers;
  const KEPT = ['primaryStreetId', 'alternateStreetIds', 'roadType', 'fwdSpeedLimit', 'revSpeedLimit', 'isAtoB', 'isBtoA', 'isTwoWay', 'lockRank', 'elevationLevel'];

  const plainOf = (v) => JSON.stringify(Array.isArray(v) ? [...v].sort() : v ?? null);
  const sameRoad = (a, b, keys) => keys.every((k) => plainOf(a[k]) === plainOf(b[k]));
  /** The editor can take a moment to work out new turns, so look a few times before giving up. */
  async function settled(isRight) {
    for (let i = 0; i < 6; i++) {
      if (await isRight()) return true;
      await new Promise((resolve) => setTimeout(resolve, 60));
    }
    return false;
  }

  /** The turns between a road and one of its ends, as text to compare. `ids`: the road, or the parts it became. */
  const turnsOf = async (nodeId, ids) =>
    (await turnsAt(nodeId)).filter((x) => plainTurn(x) && ids.includes(x.fromSegmentId) !== ids.includes(x.toSegmentId))
      .map((x) => `${ids.includes(x.fromSegmentId) ? '*' : x.fromSegmentId}>${ids.includes(x.toSegmentId) ? '*' : x.toSegmentId}:${x.isAllowed}:${x.restrictions?.length || 0}`).sort().join();

  /** Cuts one road, then checks the result: two joined parts, nothing lost, straight on still open, old turns as they were. */
  async function cut(road, point) {
    const { DataModel: dm } = state.sdk;
    const ends = road.fromNodeId === road.toNodeId ? [] : [road.fromNodeId, road.toNodeId].filter((x) => x != null);
    const was = await Promise.all(ends.map((n) => turnsOf(n, [road.id])));
    const ids = [...(await dm.Segments.splitSegment({ segmentId: road.id, splitPoint: geoPoint(point) }))];
    if (ids.length !== 2) stop('notRight');
    const parts = await Promise.all(ids.map((segmentId) => dm.Segments.getById({ segmentId })));
    const [a, b] = parts;
    const nodeId = [a.fromNodeId, a.toNodeId].find((id) => id != null && id !== road.fromNodeId && id !== road.toNodeId && (id === b.fromNodeId || id === b.toNodeId));
    const long = lengthOf(road);
    if (nodeId == null || Math.abs(lengthOf(a) + lengthOf(b) - long) > Math.max(1, long / 100)) stop('notRight');
    if (parts.some((x) => !sameRoad(x, road, KEPT))) stop('notRight');
    // Only straight on, from one part to the other. U-turns and every other turn stay as the editor made them
    const straight = async () => (await turnsAt(nodeId)).filter((x) => plainTurn(x) && ids.includes(x.fromSegmentId) && ids.includes(x.toSegmentId) && arrives(parts[ids.indexOf(x.fromSegmentId)], nodeId) && leaves(parts[ids.indexOf(x.toSegmentId)], nodeId));
    const wanted = road.isAtoB || road.isBtoA ? 1 : 2;
    if (!(await settled(async () => (await straight()).length >= wanted))) stop('notRight');
    for (const x of await straight()) if (!x.isAllowed) await dm.Turns.updateTurn({ turnId: x.id, isAllowed: true });
    if (!(await settled(async () => (await straight()).filter((x) => x.isAllowed).length === wanted))) stop('notRight');
    if (!(await settled(async () => (await Promise.all(ends.map((n) => turnsOf(n, ids)))).join('|') === was.join('|')))) stop('notRight');
    return ids;
  }

  /** Draws the road or the cut that a question is about, in pink. */
  async function markMap(features) {
    const { sdk } = state;
    if (!state.cutLayer && !features.length) return;
    try {
      if (!state.cutLayer) {
        await sdk.Map.addLayer({
          layerName: CUT_LAYER,
          styleRules: [{ style: { strokeColor: '#d81b60', strokeWidth: 4, strokeOpacity: 1, strokeDashstyle: 'dash' } }, { predicate: (p) => p.near === true, style: { strokeColor: '#7b8794' } }],
        });
        state.cutLayer = true;
      }
      await sdk.Map.removeAllFeaturesFromLayer({ layerName: CUT_LAYER });
      if (features.length) await sdk.Map.addFeaturesToLayer({ layerName: CUT_LAYER, features });
    } catch (error) {
      log('could not show it on the map', error);
    }
  }
  const cutLine = (hit) => ({ type: 'Feature', id: 'cut', geometry: { type: 'LineString', coordinates: hit.across }, properties: { near: hit.toEnd < 5 } });

  let lastPreview = 0;
  function previewCut(place) {
    if (!state.cutting || state.ask || changing || Date.now() - lastPreview < 50) return;
    lastPreview = Date.now();
    const hit = place && RoadCheckCore.cutAt(state.segments, [place.lon, place.lat]);
    markMap(hit ? [cutLine(hit)] : []);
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
      const done = await propose(
        async () => {
          const hit = RoadCheckCore.cutAt(await sdk.DataModel.Segments.getAll(), point.coordinates);
          if (!hit) stop('cutMiss');
          if (hit.toEnd < 5) stop('cutNear');
          const now = await roadNow(hit.id);
          if (busy(now.road)) stop('cutBusy');
          const long = lengthOf(now.road);
          return { ...now, ids: [hit.id], hit, title: ['cutAsk'], done: ['didCut'], rows: [[['rowLength'], metres(long), { both: [metres(hit.toEnd), metres(long - hit.toEnd)] }]], warn: [...now.warn, ['warnCut'], now.road.elevationLevel > 0 && ['warnBridgeCut']].filter(Boolean), seen: [now.seen, hit.point], at: hit.point, marks: [cutLine(hit)] };
        },
        ({ road, hit }) => cut(road, hit.point),
      );
      more = settings.stay && done;
    }
    state.cutting = false;
    if (!state.ask) markMap([]);
    render();
  }

  /** A loop needs 3 parts: one road gets two cuts, a pair of roads gets one. */
  function fixLoop(ids) {
    const { DataModel: dm } = state.sdk;
    return propose(
      async () => {
        const roads = await Promise.all(ids.map((segmentId) => dm.Segments.getById({ segmentId })));
        const now = await roadNow(roads.reduce((a, b) => (lengthOf(a) >= lengthOf(b) ? a : b)).id);
        const long = lengthOf(now.road);
        const n = ids.length === 1 ? 3 : 2;
        if (busy(now.road)) stop('cutBusy');
        if (long < n * 5) stop('cutNear');
        return { ...now, ids: [now.road.id], title: ['loopTitle'], done: ['didLoop'], rows: [[['rowLength'], metres(long), { both: Array(n).fill(metres(long / n)) }]], seen: [now.seen, roads.map((x) => x.geometry)] };
      },
      async ({ road }) => {
        const line = road.geometry.coordinates;
        if (ids.length !== 1) return cut(road, RoadCheckCore.pointAlong(line, 0.5));
        const second = RoadCheckCore.pointAlong(line, 2 / 3);
        const parts = await cut(road, RoadCheckCore.pointAlong(line, 1 / 3));
        const rest = await Promise.all(parts.map((segmentId) => dm.Segments.getById({ segmentId })));
        const hit = RoadCheckCore.cutAt(rest, second);
        const made = await cut(rest.find((x) => x.id === hit.id), second);
        return [...parts.filter((id) => id !== hit.id), ...made];
      },
    );
  }

  /* ---- one two-way road into two one-way roads ---- */
  function splitRoad(segmentId) {
    const { DataModel: dm } = state.sdk;
    const { space, joinEnds } = settings; // as they were when the person pressed the button
    return propose(
      async () => {
        const now = await roadNow(segmentId);
        const { road } = now;
        if (road.isAtoB || road.isBtoA || road.isTwoWay === false) stop('splitTwoWay');
        if (road.junctionId || road.fromNodeId === road.toNodeId) stop('splitLoop');
        if (busy(road)) stop('splitBusy');
        const country = await quietly(() => dm.Countries.getTopCountry(), null);
        const line = road.geometry.coordinates;
        const pair = RoadCheckCore.carriageways(line, space, { rightHand: country?.isLeftHandTraffic !== true, join: joinEnds });
        if (!pair) stop('splitShort');

        // Remember the roads and turns at both ends, to put the turns back afterwards
        const ends = [{ nodeId: road.fromNodeId, point: line[0] }, { nodeId: road.toNodeId, point: line[line.length - 1] }];
        if (joinEnds) {
          for (const end of ends) {
            const node = await quietly(() => dm.Nodes.getById({ nodeId: end.nodeId }), null);
            const near = node && (await Promise.all(node.connectedSegmentIds.map((id) => quietly(() => dm.Segments.getById({ segmentId: id }), null))));
            const turns = near && near.every(Boolean) ? await quietly(() => turnsAt(end.nodeId), null) : null;
            if (!turns) stop('splitLoad');
            if (turns.some((x) => (x.fromSegmentId === segmentId || x.toSegmentId === segmentId) && x.restrictions?.length)) stop('splitBusy');
            end.others = node.connectedSegmentIds.filter((id) => id !== segmentId);
            // Only turns that a car can make: the road is two-way, so the other road decides
            const other = new Map(near.map((x) => [x.id, x]));
            end.turns = turns.filter((x) => !x.isPathTurn && !x.isJunctionBoxTurn && (x.fromSegmentId === segmentId || x.toSegmentId === segmentId) && arrives(other.get(x.fromSegmentId) || {}, end.nodeId) && leaves(other.get(x.toSegmentId) || {}, end.nodeId));
          }
        }
        return {
          ...now, ids: [segmentId], pair, ends, title: ['splitTitle'], done: ['didSplit'],
          rows: [[['rowDirection'], ['twoWay'], ['oneWays']], [['splitGap'], '', metres(space)], [['splitEnds'], '', [joinEnds ? 'endsJoin' : 'endsFree']]],
          warn: [...now.warn, ['warnSplit'], road.elevationLevel > 0 && ['warnBridgeSplit'], !joinEnds && ['warnEnds']].filter(Boolean),
          seen: [now.seen, ends.map((x) => (x.turns || []).map((y) => `${y.id}:${y.isAllowed}`))],
          marks: [pair.forward, pair.back].map((coordinates, i) => ({ type: 'Feature', id: `split-${i}`, geometry: { type: 'LineString', coordinates }, properties: {} })),
        };
      },
      async ({ road, pair, ends: [A, B] }) => {
        // Cut the road in the middle, then stretch each half over the full length on its own side.
        // The road's name, type and speeds stay on both.
        const halves = await dm.Segments.splitSegment({ segmentId, splitPoint: geoPoint(RoadCheckCore.pointAlong(road.geometry.coordinates, 0.5)) });
        const first = await dm.Segments.getById({ segmentId: halves[0] });
        const [there, back] = first.fromNodeId === A.nodeId ? halves : [halves[1], halves[0]];
        await dm.Segments.updateSegment({ segmentId: there, geometry: { type: 'LineString', coordinates: pair.forward }, direction: 'A_TO_B' });
        await dm.Segments.updateSegment({ segmentId: back, geometry: { type: 'LineString', coordinates: pair.back }, direction: 'B_TO_A' });
        const oneWay = async (id, key) => {
          const x = await dm.Segments.getById({ segmentId: id });
          if (x[key] !== true || !sameRoad(x, road, KEPT.slice(0, 3))) stop('notRight');
          return x;
        };
        if (!joinEnds) {
          await oneWay(there, 'isAtoB');
          await oneWay(back, 'isBtoA');
          return [there, back];
        }

        await dm.Segments.connectSegments({ segmentIds: [there, B.others[0] ?? back], point: geoPoint(B.point) });
        await dm.Segments.connectSegments({ segmentIds: [back, A.others[0] ?? there], point: geoPoint(A.point) });
        // Two roads between the same two junctions confuse Waze, so the second one gets a junction in its middle
        const parts = await cut(await dm.Segments.getById({ segmentId: back }), RoadCheckCore.pointAlong(pair.back, 0.5));
        const nearA = await dm.Segments.getById({ segmentId: parts[0] });
        const touchesA = nearA.fromNodeId === A.nodeId || nearA.toNodeId === A.nodeId;
        const [backAtA, backAtB] = touchesA ? parts : [parts[1], parts[0]];

        // Turns as they were: cars arrive on one road now and leave on the other
        const wanted = [];
        for (const [end, arrive, leave] of [[A, backAtA, there], [B, there, backAtB]]) {
          const now = await turnsAt(end.nodeId);
          for (const old of end.turns) {
            const from = old.fromSegmentId === segmentId ? arrive : old.fromSegmentId;
            const to = old.toSegmentId === segmentId ? leave : old.toSegmentId;
            const turn = now.find((x) => x.fromSegmentId === from && x.toSegmentId === to && !x.isPathTurn && !x.isJunctionBoxTurn);
            if (!turn && old.isAllowed) stop('notRight');
            if (!turn) continue;
            wanted.push([end.nodeId, turn.id, old.isAllowed]);
            if (turn.isAllowed !== old.isAllowed) await dm.Turns.updateTurn({ turnId: turn.id, isAllowed: old.isAllowed });
          }
        }
        // Look at the result: right directions, joined at both ends, turns as before
        const [one, two, three] = [await oneWay(there, 'isAtoB'), await oneWay(backAtA, 'isBtoA'), await oneWay(backAtB, 'isBtoA')];
        if (one.fromNodeId !== A.nodeId || one.toNodeId !== B.nodeId || ![two.fromNodeId, two.toNodeId].includes(A.nodeId) || ![three.fromNodeId, three.toNodeId].includes(B.nodeId)) stop('notRight');
        const all = [...(await turnsAt(A.nodeId)), ...(await turnsAt(B.nodeId))];
        if (wanted.some(([, id, isAllowed]) => all.find((x) => x.id === id)?.isAllowed !== isAllowed)) stop('notRight');
        return [there, backAtA, backAtB];
      },
    );
  }

  /** The speed of a road, for one direction or both. */
  const speedOf = (road) => {
    const one = (v) => (v == null ? ['noSpeed'] : `${v} km/h`);
    if (road.isAtoB) return one(road.fwdSpeedLimit);
    if (road.isBtoA) return one(road.revSpeedLimit);
    return (road.fwdSpeedLimit ?? null) === (road.revSpeedLimit ?? null) ? one(road.fwdSpeedLimit) : { both: [one(road.fwdSpeedLimit), one(road.revSpeedLimit)] };
  };

  function applyDraft(draft) {
    const d = { ...draft };
    const label = draftLabel(d);
    if (!label) {
      toast(t('chooseFirst'));
      return null;
    }
    const segmentId = state.selected.length === 1 ? state.selected[0] : null;
    const { Segments } = state.sdk.DataModel;
    return propose(
      async () => {
        if (segmentId == null) stop('select one road');
        const now = await roadNow(segmentId);
        const { road } = now;
        // The editor refuses an update that changes nothing, so send only what differs
        const update = {};
        if (d.type && d.type !== road.roadType) update.roadType = d.type;
        if (update.roadType && !ROAD_TYPES.includes(road.roadType)) stop('bigRoad');
        const unpaved = road.flagAttributes?.unpaved === true;
        if (d.unpaved != null && d.unpaved !== unpaved) update.flagAttributes = { unpaved: d.unpaved };
        if (d.speed) {
          const value = d.speed === 'none' ? null : d.speed;
          if (!road.isBtoA && (road.fwdSpeedLimit ?? null) !== value) update.fwdSpeedLimit = value;
          if (!road.isAtoB && (road.revSpeedLimit ?? null) !== value) update.revSpeedLimit = value;
        }
        if (!Object.keys(update).length) stop('same');
        const speeds = 'fwdSpeedLimit' in update || 'revSpeedLimit' in update;
        return {
          ...now, ids: [segmentId], update, title: ['setupAsk'], done: label,
          rows: [update.roadType && [['roadType'], typeName(road.roadType), typeName(update.roadType)], speeds && [['speed'], speedOf(road), speedOf({ ...road, ...update })], update.flagAttributes && [['surface'], [unpaved ? 'unpaved' : 'paved'], [d.unpaved ? 'unpaved' : 'paved']]].filter(Boolean),
          warn: [...now.warn, speeds && ['warnSpeed']].filter(Boolean),
        };
      },
      async ({ update }) => {
        await Segments.updateSegment({ segmentId, ...update });
        const now = await Segments.getById({ segmentId });
        const { flagAttributes, ...rest } = update;
        if (Object.entries(rest).some(([k, v]) => (now[k] ?? null) !== v) || (flagAttributes && (now.flagAttributes?.unpaved === true) !== flagAttributes.unpaved)) stop('notRight');
      },
    );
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
    let { form, near, bridge } = state;
    if (!road) [form, near, bridge] = [null, [], null];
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
    if (road) {
      const ends = [];
      for (const nodeId of [road.fromNodeId, road.toNodeId]) {
        const node = nodeId == null ? null : await quietly(() => dm.Nodes.getById({ nodeId }), null);
        for (const id of (node?.connectedSegmentIds || []).slice(0, 6)) if (id !== road.id) ends.push((await namesOf(id))?.main || t('noName'));
      }
      const crossings = await quietly(() => crossingsNow(road), []);
      // The same object stays while the road does, so letters typed in the meantime are kept
      if (state.bridge?.id === road.id) bridge = state.bridge;
      else bridge = { id: road.id, open: false, en: '', km: '' };
      Object.assign(bridge, { crossings, ends: [...new Set(ends)] });
    }
    // What was chosen or asked for one road must not land on another
    if (road && state.lastRoad !== null && state.lastRoad !== road.id) state.draft = {};
    if (road) state.lastRoad = road.id;
    Object.assign(state, { selected: ids, road, address, form, near, bridge });
    if (ids.length && state.ask && !ids.some((id) => state.ask.ids.includes(id))) state.ask.close();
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
      state.pending = (await unsavedNow()) ?? 0;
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
      state.checks.clear(); // a new edit needs a new look
      if (!changing && Date.now() - changedAt > 400) state.foreign = true;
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
    on('wme-after-undo', () => {
      state.checks.clear();
      if (!changing) dropUndone();
      schedule();
    });
    on('wme-no-edits', () => {
      // The editor also says this after a save, so leave a moment for the count
      setTimeout(async () => {
        if ((await unsavedNow()) !== 0) return;
        edited.clear();
        touched.clear();
        Object.assign(state, { broken: false, saveFailed: false, unsaved: null, pending: 0 });
        render();
        schedule();
      }, 400);
    });
    on('wme-save-finished', (payload) => {
      state.ask?.close();
      if (payload?.success) {
        countSaved();
        edited.clear();
        state.sources.clear();
        Object.assign(state, { unsaved: null, saveFailed: false, pending: 0 });
      } else Object.assign(state, { saveFailed: true, open: true, toast: null });
      state.checks.clear();
      render();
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

  /* ---- keyboard: Alt+K, Alt+J, Alt+C and Alt+N, listed in the editor's own shortcut window. Alt is Option on a Mac ---- */
  const KEYS = [];
  async function addKeys() {
    const { Shortcuts } = state.sdk;
    const add = async (shortcutId, shown, letter, shift, description, run) => {
      const keys = `A${shift ? 'S' : ''}+${letter}`;
      const key = { shortcutId, keys, letter, shift, run, ours: false, firedAt: 0, madeUpAt: 0 };
      try {
        key.ours = !(await Shortcuts.areShortcutKeysInUse({ shortcutKeys: keys }));
        await Shortcuts.createShortcut({
          shortcutId, shortcutKeys: key.ours ? keys : null, description,
          callback: () => {
            key.firedAt = Date.now();
            if (Date.now() - key.madeUpAt > 700) run(); // not a second time for the same press
          },
        });
        if (!key.ours) state.taken.push(shown);
        KEYS.push(key);
      } catch (error) {
        log(`no shortcut ${keys}`, error);
        state.taken.push(shown);
      }
    };
    await add('road-check-open', 'Alt + K', 'k', false, `Road Check: ${t('keyOpen')}`, () => { state.open = !state.open; render(); });
    await add('road-check-next', 'Alt + J', 'j', false, `Road Check: ${t('keyNext')}`, () => step(1));
    await add('road-check-back', 'Alt + Shift + J', 'j', true, `Road Check: ${t('keyBack')}`, () => step(-1));
    await add('road-check-cut', 'Alt + C', 'c', false, `Road Check: ${t('keyCut')}`, startCutting);
    await add('road-check-none', 'Alt + N', 'n', false, `Road Check: ${t('keyNone')}`, async () => {
      await readSelection();
      state.open = true;
      if (state.road && state.road.primaryStreetId == null) fixStreet(state.road.id);
      else toast(state.road ? t('cannotNone') : t('roadPick'));
    });
    if (IS_MAC) window.addEventListener('keydown', macKey, true);
  }

  /**
   * On a Mac, Option + K types a sign such as "˚" instead of "k", so the editor may not know the key.
   * This listens for the place of the key. When the editor has already answered, it does nothing.
   */
  function macKey(event) {
    if (!event.altKey || event.ctrlKey || event.metaKey || event.repeat) return;
    const key = KEYS.find((x) => x.ours && event.code === `Key${x.letter.toUpperCase()}` && event.shiftKey === x.shift);
    if (!key) return;
    const [at] = event.composedPath();
    const typing = at?.isContentEditable || /^(SELECT|TEXTAREA)$/.test(at?.tagName) || (at?.tagName === 'INPUT' && !/checkbox|radio|button/.test(at.type));
    if (typing && !(root.contains(at) && /[kj]/.test(key.letter))) return;
    if (typing) event.preventDefault(); // no "˚" in the box
    const pressed = Date.now();
    setTimeout(async () => {
      if (key.firedAt >= pressed) return;
      // Someone who chose other keys in the editor's shortcut window means those
      const now = (await quietly(() => state.sdk.Shortcuts.getAllShortcuts(), [])).find((x) => x?.shortcutId === key.shortcutId);
      const known = [key.keys, `${key.shift ? 6 : 4},${key.letter.toUpperCase().charCodeAt(0)}`].map((x) => x.toLowerCase());
      if (now && !known.includes(String(now.shortcutKeys).toLowerCase())) return;
      if (key.firedAt >= pressed) return;
      key.madeUpAt = Date.now();
      key.run();
    }, 80);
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
