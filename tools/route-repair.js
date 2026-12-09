/* Archived route candidates. OD counts do not identify the service actually used. */
function createRouteRepair(payload, mapStops) {
  const monthIndexes = new Map(), shapeCache = new Map();
  const stops = mapStops instanceof Map ? mapStops : new Map(mapStops.map(s => [s[0], s]));
  function decode(encoded) {
    let i = 0, lat = 0, lon = 0;
    const points = [];
    function delta() {
      let value = 0, shift = 0, c;
      do {
        if (i >= encoded.length || shift > 30) throw new Error('Invalid route polyline');
        c = encoded.charCodeAt(i++) - 63;
        if (c < 0 || c > 63) throw new Error('Invalid route polyline');
        value |= (c & 31) << shift;
        shift += 5;
      } while (c >= 32);
      return value & 1 ? ~(value >> 1) : value >> 1;
    }
    while (i < encoded.length) {
      lat += delta(); lon += delta();
      points.push([lat / 1e5, lon / 1e5]);
    }
    return points;
  }
  function shape(pattern) {
    const key = pattern[2] + '/' + Number(pattern[3]);
    if (!shapeCache.has(key)) {
      const points = decode(payload.archivedDirectMatching.shapePool[pattern[2]]);
      shapeCache.set(key, pattern[3] ? points.reverse() : points);
    }
    return shapeCache.get(key);
  }
  function clip(pattern, from, to) {
    const points = shape(pattern);
    function at(a) {
      const p = points[a[2]], q = points[a[2] + 1];
      if (!p || !q || a[3] < 0 || a[3] > 1) throw new Error('Invalid route anchor');
      return [p[0] + (q[0] - p[0]) * a[3], p[1] + (q[1] - p[1]) * a[3]];
    }
    if (to[2] + to[3] <= from[2] + from[3]) return [];
    const result = [at(from)];
    for (let i = from[2] + 1; i <= to[2]; i++) result.push(points[i]);
    result.push(at(to));
    return result.filter((p, i) => !i || p[0] !== result[i - 1][0] || p[1] !== result[i - 1][1]);
  }
  function index(month) {
    if (monthIndexes.has(month)) return monthIndexes.get(month);
    const source = payload.archivedDirectMatching.byMonth[month];
    const patterns = source.patterns, origins = new Map(), nodes = [], atStop = new Map();
    for (let pi = 0; pi < patterns.length; pi++) {
      const p = patterns[pi], anchors = p[5], ids = [];
      for (let ai = 0; ai < anchors.length; ai++) {
        const a = anchors[ai];
        if (!origins.has(a[0])) origins.set(a[0], []);
        origins.get(a[0]).push([pi, ai]);
        if (a[5] > 90) { ids.push(-1); continue; }
        const id = nodes.length;
        ids.push(id); nodes.push({ pi, ai, code: a[0], service: p[0] + '/' + p[1], next: -1 });
        if (!atStop.has(a[0])) atStop.set(a[0], []);
        atStop.get(a[0]).push(id);
      }
      for (let ai = 0; ai + 1 < anchors.length; ai++) {
        const a = anchors[ai], b = anchors[ai + 1];
        if (ids[ai] >= 0 && ids[ai + 1] >= 0 && b[1] === a[1] + 1 && b[4] - a[4] >= 5 && b[2] + b[3] > a[2] + a[3]) {
          nodes[ids[ai]].next = ids[ai + 1];
          nodes[ids[ai]].distance = b[4] - a[4];
        }
      }
    }
    const value = { source, patterns, origins, nodes, atStop };
    monthIndexes.set(month, value);
    return value;
  }
  function directCandidates(month, origin) {
    const idx = index(month), best = new Map();
    for (const [pi, ai] of idx.origins.get(origin) || []) {
      const p = idx.patterns[pi], anchors = p[5], a = anchors[ai];
      if (a[5] > 90) continue;
      for (let bi = ai + 1; bi < anchors.length; bi++) {
        const b = anchors[bi], length = b[4] - a[4];
        if (b[0] === origin || b[5] > 90 || length < 5 || b[1] <= a[1] || b[2] + b[3] <= a[2] + a[3]) continue;
        if ((bi - ai + 1) / (b[1] - a[1] + 1) < .8) continue;
        if (!best.has(b[0]) || best.get(b[0]).length > length) best.set(b[0], { pi, ai, bi, length });
      }
    }
    return best;
  }
  function directRoute(month, match) {
    const idx = index(month), p = idx.patterns[match.pi];
    const points = clip(p, p[5][match.ai], p[5][match.bi]);
    return { status: 'direct', evidence: 'Archived direct-service candidate', services: [p[0] + '/' + p[1]],
      snapshot: idx.source.repositoryCommit, segments: [{ kind: 'bus', points }] };
  }
  function seedRoute(month, pair) {
    const seed = payload.seedRoutes.earlierDirectCandidatesByMonth[month]?.[pair] || payload.seedRoutes.zipFollowUpByMonth[month]?.[pair];
    if (!seed) return null;
    const status = /partial/i.test(seed.evidence) ? 'partial' : /direct/i.test(seed.evidence) ? 'direct' : 'estimate';
    const segments = seed.segments.map(s => ({ kind: s.kind, points: s.coordinates.map(([lon, lat]) => [lat, lon]) }))
      .filter(s => s.points.length >= 2 && s.points.every(p => Number.isFinite(p[0]) && Number.isFinite(p[1]) && p[0] > 0 && p[0] < 3 && p[1] > 100 && p[1] < 106));
    return segments.length ? { status, evidence: seed.evidence, services: seed.services || [seed.serviceDirection],
      snapshot: index(month).source.repositoryCommit, segments } : null;
  }
  function meters(a, b) {
    const rad = Math.PI / 180, lat = (b[0] - a[0]) * rad, lon = (b[1] - a[1]) * rad;
    const h = Math.sin(lat / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(lon / 2) ** 2;
    return 12742000 * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  // State includes the occurrence on a service, so repeated stops cannot wrap to a new run.
  // Transfers use exactly the same stop code, at most twice; no invented walking edges.
  function networkCandidates(month, origin, destinations) {
    const idx = index(month), { nodes, atStop } = idx, count = nodes.length;
    const dist = new Float64Array(count * 3).fill(Infinity), prev = new Int32Array(count * 3).fill(-1);
    const heap = [], found = new Map(), pending = new Set(destinations);
    function push(item) {
      let i = heap.length; heap.push(item);
      while (i) { const p = (i - 1) >> 1; if (heap[p][0] <= item[0]) break; heap[i] = heap[p]; i = p; } heap[i] = item;
    }
    function pop() {
      const first = heap[0], last = heap.pop();
      if (heap.length) { let i = 0; while (2 * i + 1 < heap.length) { let j = 2 * i + 1; if (j + 1 < heap.length && heap[j + 1][0] < heap[j][0]) j++; if (last[0] <= heap[j][0]) break; heap[i] = heap[j]; i = j; } heap[i] = last; } return first;
    }
    function offer(state, distance, parent) {
      if (distance >= dist[state] || distance > 60000) return;
      dist[state] = distance; prev[state] = parent;
      push([Math.floor(state / count) * 1000000 + distance, state]);
    }
    for (const id of atStop.get(origin) || []) offer(id, 0, -1);
    const expanded = new Map(), start = stops.get(origin);
    while (heap.length && pending.size) {
      const [cost, state] = pop(), t = Math.floor(state / count), id = state % count, n = nodes[id], distance = dist[state];
      if (cost !== t * 1000000 + distance) continue;
      if (pending.has(n.code) && distance >= 5) {
        const end = stops.get(n.code), bound = start && end ? Math.min(60000, 4 * meters(start.slice(3, 5), end.slice(3, 5)) + 2000) : 0;
        if (distance <= bound) { found.set(n.code, state); pending.delete(n.code); }
      }
      if (n.next >= 0) offer(t * count + n.next, distance + n.distance, state);
      if (t >= 2) continue;
      const transferKey = n.code + '/' + t + '/' + n.service;
      if ((expanded.get(transferKey) ?? Infinity) <= distance) continue;
      expanded.set(transferKey, distance);
      for (const other of atStop.get(n.code) || []) {
        if (nodes[other].service !== n.service && nodes[other].next >= 0) offer((t + 1) * count + other, distance, state);
      }
    }
    return { found, prev, count, idx };
  }
  function networkRoute(search, destination) {
    let state = search.found.get(destination);
    if (state === undefined) return null;
    const chain = [], { idx, count, prev } = search;
    while (state >= 0) { chain.push(idx.nodes[state % count]); state = prev[state]; }
    chain.reverse();
    const legs = [];
    for (let i = 0; i + 1 < chain.length; i++) {
      const a = chain[i], b = chain[i + 1];
      if (a.pi !== b.pi || a.ai + 1 !== b.ai) continue;
      const last = legs[legs.length - 1];
      if (last && last.pi === a.pi && last.bi === a.ai) last.bi = b.ai;
      else legs.push({ pi: a.pi, ai: a.ai, bi: b.ai });
    }
    const segments = legs.map(l => { const p = idx.patterns[l.pi]; return { kind: 'bus', points: clip(p, p[5][l.ai], p[5][l.bi]) }; });
    return segments.length ? { status: 'estimate', evidence: 'Inferred archived network path; up to two transfers',
      services: legs.map(l => idx.patterns[l.pi][0] + '/' + idx.patterns[l.pi][1]), snapshot: idx.source.repositoryCommit, segments } : null;
  }
  function resolveOrigin(month, origin, destinations) {
    if (!payload.archivedDirectMatching.byMonth[month]) return new Map();
    const direct = directCandidates(month, origin), routes = new Map(), remaining = [];
    for (const destination of destinations) {
      const match = direct.get(destination), seed = seedRoute(month, origin + '-' + destination);
      const route = match ? directRoute(month, match) : seed;
      if (route) routes.set(destination, route); else remaining.push(destination);
    }
    if (remaining.length) {
      const search = networkCandidates(month, origin, remaining);
      for (const destination of remaining) { const route = networkRoute(search, destination); if (route) routes.set(destination, route); }
    }
    return routes;
  }
  return { resolveOrigin, directCandidates, directRoute, seedRoute, networkCandidates, networkRoute, decode, clip };
}
if (typeof module !== 'undefined') module.exports = { createRouteRepair };
