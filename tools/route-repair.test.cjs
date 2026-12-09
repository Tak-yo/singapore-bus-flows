const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createRouteRepair } = require('./route-repair.js');
function encode(points) {
  let lat = 0, lon = 0, text = '';
  for (const p of points) {
    const next = p.map(v => Math.round(v * 1e5));
    for (let d of [next[0] - lat, next[1] - lon]) { d = d < 0 ? ~(d << 1) : d << 1; while (d >= 32) { text += String.fromCharCode((32 | (d & 31)) + 63); d >>>= 5; } text += String.fromCharCode(d + 63); }
    [lat, lon] = next;
  }
  return text;
}
const A = '00001', B = '00002', C = '00003', D = '00004';
const points = [[1.3, 103.8], [1.3, 103.81], [1.3, 103.82], [1.3, 103.83]];
const anchor = (code, sequence, segment, fraction, distance, offset = 5) => [code, sequence, segment, fraction, distance, offset];
function engine(patterns, seeds = {}, shape = points) {
  return createRouteRepair({ archivedDirectMatching: { shapePool: { line: encode(shape) }, byMonth: { m: { patterns, repositoryCommit: 'test' } } },
    seedRoutes: { earlierDirectCandidatesByMonth: { m: {} }, zipFollowUpByMonth: { m: seeds } } }, [A, B, C, D].map((c, i) => [c, '', '', ...points[i]]));
}
test('clips fractional anchors, preserves road vertices and respects direction', () => {
  const p = ['1', 1, 'line', false, [A, B], [anchor(A, 0, 0, .5, 0), anchor(B, 1, 2, .5, 2200)]];
  const e = engine([p]), match = e.directCandidates('m', A).get(B);
  assert.deepEqual(e.directRoute('m', match).segments[0].points, [[1.3, 103.805], points[1], points[2], [1.3, 103.82499999999999]]);
  assert.equal(e.directCandidates('m', B).has(A), false);
});
test('reverses shapes before using anchor indexes', () => {
  const p = ['1', 1, 'line', true, [A, B], [anchor(A, 0, 0, 0, 0), anchor(B, 1, 2, 1, 3000)]];
  const e = engine([p]);
  assert.deepEqual(e.directRoute('m', e.directCandidates('m', A).get(B)).segments[0].points, [...points].reverse());
});
test('rejects large offsets and poor alignment coverage', () => {
  const p = ['1', 1, 'line', false, [A, C, D, B], [anchor(A, 0, 0, 0, 0), anchor(B, 3, 2, 1, 3000)]];
  assert.equal(engine([p]).directCandidates('m', A).has(B), false);
  p[5][1] = anchor(B, 1, 2, 1, 3000, 91);
  assert.equal(engine([p]).directCandidates('m', A).has(B), false);
});
test('uses the shortest qualifying forward occurrence of a repeated stop', () => {
  const p = ['1', 1, 'line', false, [A, C, A, B], [anchor(A, 0, 0, 0, 0), anchor(C, 1, 0, 1, 1000), anchor(A, 2, 1, 1, 2000), anchor(B, 3, 2, 1, 3000)]];
  assert.equal(engine([p]).directCandidates('m', A).get(B).length, 1000);
});
test('network paths preserve transfer legs and cannot wrap a service to a new run', () => {
  const p = ['1', 1, 'line', false, [A, B], [anchor(A, 0, 0, 0, 0), anchor(B, 1, 0, 1, 1000)]];
  const q = ['2', 1, 'line', false, [B, C], [anchor(B, 0, 1, 0, 0), anchor(C, 1, 1, 1, 1000)]];
  const e = engine([p, q]), r = e.resolveOrigin('m', A, [C]).get(C);
  assert.equal(r.status, 'estimate'); assert.equal(r.segments.length, 2); assert.deepEqual(r.services, ['1/1', '2/1']);
  assert.equal(e.resolveOrigin('m', C, [A]).size, 0);
  q[0] = '1';
  assert.equal(engine([p, q]).resolveOrigin('m', A, [C]).size, 0);
});
test('partial and terminal-reboarding seeds retain their evidence and separate segments', () => {
  const seed = { evidence: 'Direct service confirmed · partial shape', services: ['123/1'], segments: [{ kind: 'bus', coordinates: [[103.8, 1.3], [103.81, 1.3]] }] };
  const e = engine([], { [A + '-' + B]: seed });
  assert.equal(e.resolveOrigin('m', A, [B]).get(B).status, 'partial');
  seed.evidence = 'Two-run alternative · reboard at terminal'; seed.segments.push(seed.segments[0]);
  const r = e.resolveOrigin('m', A, [B]).get(B);
  assert.equal(r.status, 'estimate'); assert.equal(r.segments.length, 2); assert.match(r.evidence, /reboard/);
});
test('rejects a network estimate whose detour exceeds the distance bound', () => {
  const p = ['1', 1, 'line', false, [A, B], [anchor(A, 0, 0, 0, 0), anchor(B, 1, 0, 1, 25000)]];
  const q = ['2', 1, 'line', false, [B, C], [anchor(B, 0, 1, 0, 0), anchor(C, 1, 1, 1, 25000)]];
  assert.equal(engine([p, q]).resolveOrigin('m', A, [C]).size, 0);
});
test('an archived direct match takes precedence over an estimated seed', () => {
  const p = ['1', 1, 'line', false, [A, B], [anchor(A, 0, 0, 0, 0), anchor(B, 1, 0, 1, 1000)]];
  const seed = { evidence: 'Network estimate with access links', services: ['2/1'], segments: [{ kind: 'bus', coordinates: [[103.8, 1.3], [103.81, 1.3]] }] };
  const r = engine([p], { [A + '-' + B]: seed }).resolveOrigin('m', A, [B]).get(B);
  assert.equal(r.status, 'direct'); assert.deepEqual(r.services, ['1/1']);
});

test('unsupported months do not receive route repairs', () => {
  assert.equal(engine([]).resolveOrigin('2026-09', A, [B]).size, 0);
});
