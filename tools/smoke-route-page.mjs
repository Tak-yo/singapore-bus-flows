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

// The default October view must keep its original routes and fallbacks.
context.__page.map.focus('01012', true); await settle();
assert.ok(strokes.some(s => s.color === '#3b82f6' && s.dash.join() === '6,5'));
assert.ok(!strokes.some(s => ['#0f766e','#b45309','#9333ea'].includes(s.color)));
assert.match(element('#route-status').textContent, /August route repair/);
buttons[0].listeners.click(); await settle(); strokes.length=0;
context.__page.map.focus('04329', true); await settle();
assert.match(element('#route-status').textContent, /direct candidates.*estimates.*missing/);
console.log('August selected:',element('#route-status').textContent);
assert.ok(strokes.some(s => s.color === '#0f766e' && !s.dash.length), 'Render August direct candidates');
assert.ok(strokes.some(s => s.color === '#b45309' && s.dash.length), 'Render August estimates distinctly');
assert.ok(strokes.some(s => s.color === '#64748b' && s.dash.length), 'Render August schematic gaps distinctly');
assert.ok(strokes.some(s => s.color === '#3b82f6'), 'Preserve existing routes');
console.log('August 04329:', element('#trip-summary').textContent, '/', element('#route-status').textContent);
strokes.length=0; context.__page.map.focus('14519', true); await settle();
assert.ok(strokes.some(s => s.color === '#9333ea'), 'Render August Sentosa partial path');
assert.match(element('#route-status').textContent, /1 partial/);
for (const b of buttons.slice(1)) {
  strokes.length=0; b.listeners.click(); await settle();
  assert.ok(!strokes.some(s => ['#0f766e','#b45309','#9333ea'].includes(s.color)), 'No September/October repair');
  assert.match(element('#route-status').textContent, /August route repair/);
}
console.log('August route rendering, Sentosa partial path, and unchanged September/October routing passed.');
