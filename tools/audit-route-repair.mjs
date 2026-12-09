import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const require = createRequire(import.meta.url);
const { createRouteRepair } = require('./route-repair.js');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = await fs.readFile(path.join(root, 'index.html'), 'utf8');
const embedded = id => html.match(new RegExp('<script\\b[^>]*\\bid="' + id + '"[^>]*>([\\s\\S]*?)</script>'))[1];
const repair = JSON.parse(gunzipSync(Buffer.from(embedded('trip-route-repairs'), 'base64')));
const geometry = JSON.parse(gunzipSync(Buffer.from(embedded('trip-route-geometry'), 'base64')));
const data = JSON.parse(embedded('bus-data')), stops = new Map(data.stops.map(s => [s[0], s]));
for (const [id, expected] of Object.entries(repair.target.embeddedPayloadSha256))
  assert.equal(createHash('sha256').update(embedded(id)).digest('hex'), expected, id + ' must remain unchanged');
for (const script of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)) {
  if (!/type=/.test(script[0].slice(0, script[0].indexOf('>')))) new Function(script[1]);
}
assert.equal(embedded('route-repair-engine').trim(), (await fs.readFile(path.join(root, 'tools/route-repair.js'), 'utf8')).trim());
function mapped(code, month) {
  const s = stops.get(code);
  return s && Number.isFinite(s[3]) && Number.isFinite(s[4]) && s[3] !== 0 && s[4] !== 0 && !(month === '2026-10' && code === '58999');
}
const engine = createRouteRepair(repair, stops), audit = {}, repairedUnique = new Set(), missingUnique = new Set();
for (const month of Object.keys(repair.coverage.byMonth)) {
  const packed = gunzipSync(Buffer.from(embedded('od-' + month), 'base64'));
  const n = packed.readUInt32LE(0), pairs = packed.readUInt32LE(4), rowsStart = 8 + 12 * n;
  assert.equal(packed.length, rowsStart + 8 * pairs);
  const result = { before: 0, direct: 0, estimate: 0, partial: 0, fallback: 0, generatedNetwork: 0, tripsOnRepairedPairs: 0 };
  for (let i = 0; i < n; i++) {
    const pointer = 8 + 12 * i, origin = String(packed.readUInt32LE(pointer)).padStart(5, '0');
    if (!mapped(origin, month)) continue;
    const offset = packed.readUInt32LE(pointer + 4), size = packed.readUInt32LE(pointer + 8), missing = [], trips = new Map();
    for (let j = 0; j < size; j++) {
      const p = rowsStart + 8 * (offset + j), dest = String(packed.readUInt32LE(p)).padStart(5, '0'), pair = origin + '-' + dest;
      if (origin === dest || !mapped(dest, month) || geometry[month]?.[pair] || geometry.common[pair]) continue;
      missing.push(dest); trips.set(dest, packed.readUInt32LE(p + 4));
    }
    if (!missing.length) continue;
    result.before += missing.length;
    const resolved = engine.resolveOrigin(month, origin, missing);
    for (const dest of missing) {
      const route = resolved.get(dest), pair = origin + '-' + dest;
      if (!route) { result.fallback++; missingUnique.add(pair); continue; }
      result[route.status]++;
      if (route.evidence.startsWith('Inferred archived')) result.generatedNetwork++;
      result.tripsOnRepairedPairs += trips.get(dest); repairedUnique.add(pair);
      assert.ok(route.services.length > 0 && route.services.every(Boolean));
      for (const segment of route.segments) {
        assert.ok(segment.points.length >= 2, month + '/' + pair + ' empty trace');
        for (const [lat, lon] of segment.points) assert.ok(Number.isFinite(lat) && Number.isFinite(lon) && lat > 0 && lat < 3 && lon > 100 && lon < 106, month + '/' + pair + ' invalid coordinates');
      }
    }
    if (i % 500 === 0) console.log(month, i + '/' + n, 'origins checked');
  }
  assert.equal(result.before, repair.coverage.byMonth[month].reportedDotted, 'Reproduce original dotted route count');
  assert.equal(result.direct + result.estimate + result.partial + result.fallback, result.before);
  audit[month] = result;
  console.log(month, JSON.stringify(result));
}
const output = { unit: 'directed pair-month renderings', months: audit, uniqueRepairedPairs: repairedUnique.size, uniqueFallbackPairs: missingUnique.size,
  networkPolicy: 'At most two transfers at identical stop codes, consecutive anchors within 90 m, no same-service run reset; path <=60 km and <=4 times straight-line distance +2 km.' };
await fs.writeFile(path.join(root, 'route-repair-audit.json'), JSON.stringify(output, null, 2) + '\n');
console.log(JSON.stringify(output, null, 2));
