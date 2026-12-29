/*
 * A small stand-in for the Waze Map Editor, for the tests only.
 * It follows the shapes in the editor's own SDK pages, but it is not the editor:
 * a test that passes here still has to be tried in practice mode.
 */
(function (root, make) {
  if (typeof module !== 'undefined' && module.exports) module.exports = make();
  else root.mockEditor = make();
})(typeof self !== 'undefined' ? self : this, function () {
  const LON = 104.92;
  const LAT = 11.55;
  const M_LAT = 1 / 110574;
  const M_LON = 1 / (111320 * Math.cos((LAT * Math.PI) / 180));
  /** Metres east and north of the middle of the map, as [lon, lat]. */
  const at = (x, y) => [LON + x * M_LON, LAT + y * M_LAT];

  function sampleTown() {
    const streets = [
      { id: 1, cityId: 10, name: '', isEmpty: true },
      { id: 2, cityId: 10, name: 'Street 271', isEmpty: false },
      { id: 3, cityId: 10, name: 'ផ្លូវលេខ ២៧១', isEmpty: false },
      { id: 4, cityId: 10, name: 'Preah Norodom Blvd', isEmpty: false },
      { id: 5, cityId: 10, name: 'Street 63 ផ្លូវ ៦៣', isEmpty: false },
      { id: 6, cityId: 10, name: 'ផ្លូវ ៥១', isEmpty: false },
    ];
    const nodes = [];
    const segments = [];
    const node = (id, x, y) => nodes.push({ id, geometry: { type: 'Point', coordinates: at(x, y) }, connectedSegmentIds: [] });
    const road = (id, from, to, points, extra = {}) => {
      segments.push({ id, fromNodeId: from, toNodeId: to, geometry: { type: 'LineString', coordinates: points.map(([x, y]) => at(x, y)) }, primaryStreetId: 2, alternateStreetIds: [3], isAtoB: false, isBtoA: false, isTwoWay: true, isDrivable: true, elevationLevel: 0, fwdSpeedLimit: 40, revSpeedLimit: 40, flagAttributes: { unpaved: false }, junctionId: null, lockRank: null, rank: 0, roadType: 1, hasClosures: false, hasHouseNumbers: false, hasRestrictions: false, modificationData: { createdBy: 'first_editor', createdOn: 1700000000000, updatedBy: null, updatedOn: null }, ...extra });
      for (const n of new Set([from, to])) nodes.find((k) => k.id === n)?.connectedSegmentIds.push(id);
    };
    node(101, -200, 0); node(102, 0, 0); node(103, 200, 0); node(104, 0, 150); node(105, 0, -150); node(106, 100, 8); node(107, 100, 120); node(108, -100, 150);
    road(1, 101, 102, [[-200, 0], [0, 0]]);
    road(2, 102, 103, [[0, 0], [200, 0]]);
    road(3, 102, 104, [[0, 0], [0, 150]], { primaryStreetId: 4, alternateStreetIds: [], roadType: 7, lockRank: 3, fwdSpeedLimit: 60, revSpeedLimit: 60 });
    road(4, 105, 102, [[0, -150], [0, 0]], { primaryStreetId: 5, alternateStreetIds: [], fwdSpeedLimit: null, revSpeedLimit: null });
    road(5, 106, 107, [[100, 8], [100, 120]], { primaryStreetId: null, alternateStreetIds: [], fwdSpeedLimit: null, revSpeedLimit: null }); // 8 m from road 2, not joined
    road(6, 104, 108, [[0, 150], [-100, 150]], { primaryStreetId: 6, alternateStreetIds: [], flagAttributes: { unpaved: true }, fwdSpeedLimit: 110, revSpeedLimit: 110 });
    return { streets, nodes, segments };
  }

  /**
   * @param options {town, rank, practice, imperial, userName, denied: ids that can't be edited}
   * Things that go wrong, which a test can switch on at any time:
   * noCount: the number of unsaved edits can't be read. stuck: Undo does nothing. refuse: the name of a call that fails.
   * loseTurns: a cut closes the old turns. changeMore: a cut also changes the speed. point: where the person clicks to cut.
   */
  function create(options = {}) {
    let db = { ...(options.town || sampleTown()), blocked: [...(options.blocked || [])] };
    const cities = [{ id: 10, name: 'Phnom Penh', isEmpty: false }];
    const past = [];
    const handlers = {};
    const calls = [];
    const layers = {};
    const shortcuts = {};
    let nextId = -1;
    let selection = null;
    let metric = !options.imperial;
    let zoom = 18;
    let middle = null; // with options.follow the view moves with the map
    const boxes = {};
    const tracked = [];
    const copy = (x) => JSON.parse(JSON.stringify(x));
    const fire = (name, payload) => (handlers[name] || []).forEach((f) => f(payload));
    const segment = (id) => {
      const s = db.segments.find((x) => x.id === id);
      if (!s) throw new Error(`DataModelNotFoundError: segment ${id}`);
      return s;
    };
    const nodeOf = (id) => {
      const n = db.nodes.find((x) => x.id === id);
      if (!n) throw new Error(`DataModelNotFoundError: node ${id}`);
      return n;
    };
    const edit = (ids, action) => {
      if (ids.some((id) => (options.denied || []).includes(id))) throw new Error('InvalidStateError: no permission');
      past.push(copy(db));
      if (options.refuse && String(action).includes(`'${options.refuse}'`)) { past.pop(); throw new Error('the editor said no'); }
      let result;
      try {
        result = action();
      } catch (error) {
        past.pop();
        throw error;
      }
      setTimeout(() => fire('wme-after-edit', { affectedObjects: (result?.ids || ids).map((objectId) => ({ objectId, objectType: 'segment' })) }), 0);
      return result;
    };
    /** Metres between two points. */
    const far = (a, b) => Math.hypot((a[0] - b[0]) / M_LON, (a[1] - b[1]) / M_LAT);
    const turnsAt = (nodeId) => {
      const ids = nodeOf(nodeId).connectedSegmentIds;
      return ids.flatMap((a) => ids.map((b) => ({ id: `${a}>${b}@${nodeId}`, fromSegmentId: a, toSegmentId: b, nodeId, fromSegmentFwd: segment(a).toNodeId === nodeId, toSegmentFwd: segment(b).fromNodeId === nodeId, isUTurn: a === b, isAllowed: a !== b && !db.blocked.includes(`${a}>${b}@${nodeId}`), restrictions: [] })));
    };

    const sdk = {
      Settings: { getUserSettings: () => ({ isImperial: !metric }), setUserSettings: (x) => { metric = !x.isImperial; }, getRegionCode: () => 'row' },
      State: { getUserInfo: () => (options.rank === null ? null : { rank: options.rank ?? 0, userName: options.userName || 'tester', isAreaManager: false }) },
      Editing: {
        getUnsavedChangesCount: () => { if (options.noCount) throw new Error('no count'); return past.length; },
        isEditingAllowed: () => true,
        isPracticeModeOn: () => options.practice === true,
        getSelection: () => selection,
        setSelection: ({ selection: next }) => { selection = next; setTimeout(() => fire('wme-selection-changed'), 0); },
        undo: () => { calls.push('undo'); if (!past.length || options.stuck) return; db = past.pop(); fire('wme-after-undo'); if (!past.length) fire('wme-no-edits'); },
        save: () => { calls.push('save'); },
      },
      DataModel: {
        Venues: { getAll: () => copy(options.venues || []) },
        PermanentHazards: { getAll: () => copy(options.hazards || []) },
        Segments: {
          getAll: () => copy(db.segments),
          getById: ({ segmentId }) => copy(segment(segmentId)),
          hasPermissions: ({ segmentId }) => !(options.denied || []).includes(segmentId),
          getRoadTypes: () => [[1, 'Street'], [2, 'Primary Street'], [7, 'Minor Highway'], [22, 'Narrow Street'], [17, 'Private Road'], [20, 'Parking Lot Road'], [8, 'Off-road']].map(([id, localizedName]) => ({ id, name: localizedName, localizedName })),
          getAddress: ({ segmentId }) => {
            const s = segment(segmentId);
            const street = (id) => db.streets.find((x) => x.id === id) || null;
            const main = street(s.primaryStreetId);
            return copy({ street: main, city: main && cities.find((c) => c.id === main.cityId), country: { id: 40, name: 'Cambodia' }, isEmpty: !main, altStreets: s.alternateStreetIds.map((id) => ({ street: street(id), city: cities[0] })) });
          },
          updateAddress: ({ segmentId, addressData }) => edit([segmentId], () => {
            calls.push(['updateAddress', segmentId]);
            for (const id of [addressData.primaryStreetId, ...(addressData.alternateStreetIds || [])]) if (id != null && !db.streets.some((x) => x.id === id)) throw new Error('DataModelNotFoundError: street');
            Object.assign(segment(segmentId), addressData);
          }),
          updateSegment: ({ segmentId, ...change }) => edit([segmentId], () => {
            const s = segment(segmentId);
            calls.push(['updateSegment', segmentId]);
            const { direction, flagAttributes, ...rest } = change;
            if (direction) Object.assign(s, { isAtoB: direction === 'A_TO_B', isBtoA: direction === 'B_TO_A', isTwoWay: direction === 'TWO_WAY' });
            if (flagAttributes) Object.assign(s.flagAttributes, flagAttributes);
            Object.assign(s, rest);
            // An end that moved away from its junction is no longer joined to it
            if (rest.geometry) for (const [key, point] of [['fromNodeId', rest.geometry.coordinates[0]], ['toNodeId', rest.geometry.coordinates.at(-1)]]) {
              if (s[key] != null && far(nodeOf(s[key]).geometry.coordinates, point) < 0.01) continue;
              if (s[key] != null) nodeOf(s[key]).connectedSegmentIds = nodeOf(s[key]).connectedSegmentIds.filter((x) => x !== segmentId);
              s[key] = nextId--;
              db.nodes.push({ id: s[key], geometry: { type: 'Point', coordinates: point }, connectedSegmentIds: [segmentId] });
            }
          }),
          splitSegment: ({ segmentId, splitPoint }) => edit([segmentId], () => {
            calls.push(['splitSegment', segmentId]);
            const s = segment(segmentId);
            const line = s.geometry.coordinates;
            const p = splitPoint.coordinates;
            let best = 1;
            let least = Infinity;
            for (let i = 1; i < line.length; i++) {
              const d = Math.hypot(line[i - 1][0] - p[0], line[i - 1][1] - p[1]) + Math.hypot(line[i][0] - p[0], line[i][1] - p[1]) - Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]);
              if (d < least) [least, best] = [d, i];
            }
            const [a, b, n] = [nextId--, nextId--, nextId--];
            const make = (id, from, to, coordinates) => ({ ...copy(s), id, fromNodeId: from, toNodeId: to, geometry: { type: 'LineString', coordinates } });
            db.segments = db.segments.filter((x) => x !== s);
            db.segments.push(make(a, s.fromNodeId, n, [...line.slice(0, best), p]), make(b, n, s.toNodeId, [p, ...line.slice(best)]));
            db.nodes.push({ id: n, geometry: { type: 'Point', coordinates: p }, connectedSegmentIds: [a, b] });
            const swap = (nodeId, id) => { const k = nodeOf(nodeId); k.connectedSegmentIds = [...k.connectedSegmentIds.filter((x) => x !== segmentId), id]; };
            if (s.fromNodeId != null) swap(s.fromNodeId, a);
            if (s.toNodeId != null) nodeOf(s.toNodeId).connectedSegmentIds = [...nodeOf(s.toNodeId).connectedSegmentIds.filter((x) => x !== segmentId), b];
            const [from, to] = [s.fromNodeId, s.toNodeId];
            db.blocked = db.blocked.map((x) => { const [, i, j, k] = x.match(/^(-?\d+)>(-?\d+)@(-?\d+)$/).map(Number); const part = k === from ? a : k === to ? b : null; return part == null ? x : `${i === segmentId ? part : i}>${j === segmentId ? part : j}@${k}`; });
            db.blocked.push(`${a}>${b}@${n}`, `${b}>${a}@${n}`); // turns at a new junction start closed
            if (options.loseTurns) for (const [k, part] of [[from, a], [to, b]]) for (const id of nodeOf(k).connectedSegmentIds) if (id !== part) db.blocked.push(`${id}>${part}@${k}`);
            if (options.changeMore) segment(a).fwdSpeedLimit = 90;
            const out = [a, b];
            out.ids = [a, b];
            return out;
          }),
          connectSegments: ({ segmentIds, point }) => edit(segmentIds, () => {
            calls.push(['connectSegments', ...segmentIds]);
            const here = db.nodes.filter((x) => far(x.geometry.coordinates, point.coordinates) < 0.01).sort((x, y) => y.connectedSegmentIds.length - x.connectedSegmentIds.length);
            if (!here.length) throw new Error('no junction there');
            for (const id of segmentIds) for (const key of ['fromNodeId', 'toNodeId']) if (here.some((x) => x.id === segment(id)[key])) {
              const old = nodeOf(segment(id)[key]);
              old.connectedSegmentIds = old.connectedSegmentIds.filter((x) => x !== id);
              segment(id)[key] = here[0].id;
              here[0].connectedSegmentIds.push(id);
            }
            db.nodes = db.nodes.filter((x) => x.connectedSegmentIds.length || !here.includes(x));
          }),
          deleteSegment: () => { calls.push('delete'); },
        },
        Nodes: { getAll: () => copy(db.nodes), getById: ({ nodeId }) => copy(nodeOf(nodeId)), canEditTurns: () => true, allowNodeTurns: ({ nodeId }) => { calls.push(['allowNodeTurns', nodeId]); edit([], () => { db.blocked = db.blocked.filter((x) => !x.endsWith(`@${nodeId}`)); }); return true; } },
        Turns: { getAll: () => db.nodes.flatMap((n) => turnsAt(n.id)), getTurnsThroughNode: ({ nodeId }) => turnsAt(nodeId), updateTurn: ({ turnId, isAllowed }) => { edit([], () => { calls.push(['updateTurn', turnId]); db.blocked = isAllowed ? db.blocked.filter((x) => x !== turnId) : [...db.blocked, turnId]; }); } },
        Streets: {
          getAll: () => copy(db.streets),
          getById: ({ streetId }) => db.streets.find((x) => x.id === streetId) || null,
          getStreet: ({ streetName, cityId }) => db.streets.find((x) => x.name === streetName && x.cityId === cityId) || null,
          addStreet: ({ streetName, cityId }) => { const x = { id: nextId--, cityId, name: streetName, isEmpty: !streetName }; db.streets.push(x); return x; },
        },
        Cities: { getTopCity: () => cities[0] },
        Countries: { getTopCountry: () => ({ id: 40, name: 'Cambodia', isLeftHandTraffic: false }) },
        Users: { getUserProfileLink: ({ userName }) => `https://www.waze.com/user/editor/${encodeURIComponent(userName)}` },
        SegmentSuggestions: { getAll: () => [] },
        EditSuggestions: { getAll: () => options.suggestions || [] },
      },
      Map: {
        addLayer: ({ layerName }) => { layers[layerName] = []; },
        removeAllFeaturesFromLayer: ({ layerName }) => { layers[layerName] = []; },
        addFeaturesToLayer: ({ layerName, features }) => { layers[layerName].push(...features); },
        getMapExtent: () => options.extent || (middle ? [middle.lon - 0.004, middle.lat - 0.003, middle.lon + 0.004, middle.lat + 0.003] : [...at(-400, -300), ...at(400, 300)]),
        getZoomLevel: () => zoom,
        setMapCenter: (x) => { if (options.follow) middle = x.lonLat; zoom = x.zoomLevel; calls.push(['setMapCenter', x.lonLat]); },
        zoomToExtent: () => {},
        drawPoint: () => { const p = options.point; options.point = null; return p ? Promise.resolve({ type: 'Point', coordinates: p }) : Promise.reject(new Error('cancelled')); },
      },
      StreetView: { open: () => { throw new Error('no panorama'); } },
      Shortcuts: { areShortcutKeysInUse: ({ shortcutKeys }) => (options.takenKeys || []).includes(shortcutKeys), createShortcut: (x) => { shortcuts[x.shortcutId] = x; }, getAllShortcuts: () => Object.values(shortcuts).map(({ callback, ...x }) => x) },
      LayerSwitcher: { addLayerCheckbox: ({ name, isChecked }) => { boxes[name] = isChecked; }, setLayerCheckboxChecked: ({ name, isChecked }) => { boxes[name] = isChecked; } },
      Events: { trackLayerEvents: ({ layerName }) => { tracked.push(layerName); }, on: ({ eventName, eventHandler }) => { (handlers[eventName] ||= []).push(eventHandler); } },
      Sidebar: { registerScriptTab: () => new Promise(() => {}) },
    };
    // The real one answers with promises
    const later = (group) => Object.fromEntries(Object.entries(group).map(([k, v]) => [k, typeof v === 'function' ? async (...a) => v(...a) : later(v)]));
    const wrapped = later(sdk);
    wrapped.Events = sdk.Events;
    return {
      sdk: wrapped, calls, layers, boxes, tracked, shortcuts, fire,
      db: () => db,
      select: (...ids) => { selection = ids.length ? { ids, objectType: 'segment' } : null; fire('wme-selection-changed'); },
      saveFailed: () => fire('wme-save-finished', { success: false }),
      saved: () => { past.length = 0; fire('wme-no-edits'); fire('wme-save-finished', { success: true }); },
      addRoad: (s, nodes = []) => edit([s.id], () => { db.nodes.push(...nodes); db.segments.push({ ...copy(db.segments[0]), alternateStreetIds: [], primaryStreetId: null, ...s }); for (const n of [s.fromNodeId, s.toNodeId]) db.nodes.find((k) => k.id === n)?.connectedSegmentIds.push(s.id); }),
    };
  }
  return { create, sampleTown, at };
});
