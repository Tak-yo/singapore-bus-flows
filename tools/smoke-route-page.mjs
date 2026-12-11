// Runs the actual inline page scripts with a recording canvas and a minimal DOM.
// This checks loading, selection, rendering and month changes; it is not a visual browser test.
import fs from 'node:fs/promises';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const html = await fs.readFile(new URL('../index.html', import.meta.url), 'utf8');
const scripts = [...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)];
const elements = new Map(), frames = [], strokes = [];
const canvas = { strokeStyle: '', lineWidth: 0, dash: [], setLineDash(dash) { this.dash = dash; }, stroke() { strokes.push({ color: this.strokeStyle, dash: this.dash }); } };
for (const method of ['beginPath', 'moveTo', 'lineTo', 'arc', 'fill', 'save', 'restore', 'setTransform', 'clearRect']) canvas[method] = () => {};
function element(key) {
  if (!elements.has(key)) elements.set(key, {
    textContent: '', innerHTML: '', dataset: {}, hidden: false, clientWidth: 900, clientHeight: 650,
    listeners: {}, addEventListener(name, callback) { this.listeners[name] = callback; },
    setAttribute() {}, replaceChildren() {}, scrollIntoView() {}, focus() {},
    append(child) { child.parentElement = this; },
    querySelector: key => element(key), querySelectorAll: () => [], getContext: () => canvas,
  });
  return elements.get(key);
}
for (const [, attributes, content] of scripts) {
  const id = attributes.match(/id="([^"]+)"/)?.[1];
  if (id) element('#' + id).textContent = content;
}
const buttons = ['2026-08', '2026-09', '2026-10'].map(m => { const e = element(m); e.dataset.month = m; return e; });
const context = vm.createContext({ console, Blob, Response, DecompressionStream, atob, Uint8Array, DataView,
  setTimeout, clearTimeout, window: { devicePixelRatio: 1 }, matchMedia: () => ({ matches: true }),
  ResizeObserver: class { observe() {} }, requestAnimationFrame: fn => frames.push(fn),
  document: { querySelector: element, querySelectorAll: () => buttons, addEventListener() {} } });
for (const [, attributes, content] of scripts) {
  if (/type=/.test(attributes)) continue;
  const code = attributes.includes('route-repair-engine') ? content : content.replace(/\}\)\(\);\s*$/, 'globalThis.__page={map,loadRouteRepairs,loadRouteGeometry};})();');
  vm.runInContext(code, context);
}
async function settle() {
  for (let i = 0; i < 500; i++) {
    await new Promise(resolve => setTimeout(resolve, 10));
    if (!element('#trip-summary').textContent.startsWith('Loading')) break;
  }
  while (frames.length) frames.shift()();
  assert.doesNotMatch(element('#trip-summary').textContent, /Loading|could not load/);
}
context.__page.map.focus('01012', true); await settle();
assert.match(element('#route-status').textContent, /direct candidates.*estimates.*missing/);
assert.ok(strokes.some(s => s.color === '#0f766e' && !s.dash.length), 'Render direct candidates');
assert.ok(strokes.some(s => s.color === '#b45309' && s.dash.length), 'Render estimates distinctly');
assert.ok(strokes.some(s => s.color === '#64748b' && s.dash.length), 'Render schematic gaps distinctly');
assert.ok(strokes.some(s => s.color === '#3b82f6'), 'Preserve existing routes');
console.log('October 01012:', element('#trip-summary').textContent, '/', element('#route-status').textContent);
context.__page.map.focus('14519', true); await settle();
assert.ok(strokes.some(s => s.color === '#9333ea'), 'Render Sentosa partial path');
for (const b of buttons.slice(0, 2)) { b.listeners.click(); await settle(); assert.match(element('#route-status').textContent, /1 partial/); }
console.log('Selections, rendering, partial Sentosa paths and month switching passed.');
