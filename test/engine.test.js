import test from 'node:test';
import assert from 'node:assert/strict';
import { Recursion, View } from '../src/recursion.js';
import { REACH_ALL, addresses, outlineOnLayers } from '../src/reach.js';
import { StrokePath } from '../src/stroke.js';
import { matchArea, opaqueBox } from '../src/pixels.js';
import { History } from '../src/history.js';

const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);

function setup(params = {}) {
  const r = new Recursion({ aspect: 4 / 3, fx: 0.12, fy: -0.05, scale: 0.45, angle: 0.2, ...params });
  const view = new View(r);
  view.resize(1000, 750);
  view.reset();
  return { r, view };
}

/** The part of the picture shown at a screen point. */
function look(view, qx, qy) {
  const loc = view.locate(qx, qy);
  return view.onLayer(loc, view.innermost(loc));
}

test('the limit point is fixed by the nesting transform', () => {
  const { r } = setup();
  close(r.fx + r.ar * r.cx - r.ai * r.cy, r.cx);
  close(r.fy + r.ai * r.cx + r.ar * r.cy, r.cy);
});

for (const twist of [0, 1, -2]) {
  test(`travelling one layer shows the same picture (twist ${twist})`, () => {
    const { view } = setup({ twist });
    const points = [[-210, 130], [300, -200], [40, 25], [-5, -90]];
    const before = points.map(([x, y]) => look(view, x, y));
    const { depth } = view;
    view.travel(1);
    close(view.depth, depth + 1);
    points.forEach(([x, y], i) => {
      const after = look(view, x, y);
      close(after.x, before[i].x);
      close(after.y, before[i].y);
    });
  });

  test(`thousands of layers of zoom stay finite and reversible (twist ${twist})`, () => {
    const { view } = setup({ twist });
    const before = look(view, 120, 80);
    for (let i = 0; i < 5000; i++) view.travel(0.7);
    assert.ok(view.depth > 3400);
    for (let i = 0; i < 5000; i++) view.travel(-0.7);
    const after = look(view, 120, 80);
    close(after.x, before.x, 1e-4);
    close(after.y, before.y, 1e-4);
  });

  test(`scale and turn match the actual mapping (twist ${twist})`, () => {
    const { view } = setup({ twist });
    view.zoomAbout(0.1, 0.1, 1.3, 0.5);
    const loc = view.locate(-140, 90);
    const p = view.onLayer(loc, 0);
    const h = 0.01;
    const q = view.onLayer(view.locate(-140 + h, 90, loc.arg), 0);
    close(Math.hypot(q.x - p.x, q.y - p.y) / h, p.scale, 1e-6);
    const turn = Math.atan2(q.y - p.y, q.x - p.x) - p.turn;
    close(Math.cos(turn), 1, 1e-6);
  });
}

test('a layer point maps back to where it was seen', () => {
  const { view } = setup();
  const loc = view.locate(-120, 60);
  const p = view.onLayer(loc, 2);
  const [qx, qy] = view.fromLayer(p.x, p.y, 2);
  close(qx, -120);
  close(qy, 60);
});

test('the twist joins up across the angle branch cut', () => {
  const { r, view } = setup({ twist: 1 });
  const [qx, qy] = view.fromScene(r.cx - 0.31, r.cy);
  const above = look(view, qx, qy - 0.001);
  const below = look(view, qx, qy + 0.001);
  close(above.x, below.x, 1e-3);
  close(above.y, below.y, 1e-3);
});

test('resizing the window keeps the depth', () => {
  const { view } = setup();
  view.travel(2.3);
  view.resize(390, 280);
  close(view.depth, 2.3);
});

test('inFrame agrees with the corners of the nested copies', () => {
  const { r } = setup();
  for (const depth of [1, 2, 3]) {
    const c = r.frameCorners(depth);
    const mid = [(c[0][0] + c[2][0]) / 2, (c[0][1] + c[2][1]) / 2];
    assert.ok(r.inFrame(...mid, depth));
    const out = [c[0][0] + (c[0][0] - mid[0]) * 0.02, c[0][1] + (c[0][1] - mid[1]) * 0.02];
    assert.ok(!r.inFrame(...out, depth));
  }
});

// ---- reaching across layers -------------------------------------------------

const texel = 1 / 1200;

/** Base points that an across mark really changes, after the copy's clip. */
const landed = (r, marks, reach) => marks.filter(
  (p) => r.contains(p.x, p.y) && (reach >= REACH_ALL || !r.inFrame(p.x, p.y, reach)),
);

test('an across mark lands on exactly the innermost layer', () => {
  const { r, view } = setup();
  for (const q of [[-300, 200], [100, -30], [130, -40], [148, -20]]) {
    const loc = view.locate(...q);
    const hit = landed(r, addresses(view, loc, { aim: 'across', reach: 1, radius: 3, texel }), 1);
    assert.deepEqual(hit.map((p) => p.k), [view.innermost(loc)]);
  }
});

test('reach counts outward through the layers underneath', () => {
  const { r, view } = setup();
  const loc = view.locate(100, -30);
  const inner = view.innermost(loc);
  const hit = landed(r, addresses(view, loc, { aim: 'across', reach: 2, radius: 6, texel }), 2);
  assert.deepEqual(hit.map((p) => p.k), [inner, inner - 1]);
  const all = addresses(view, loc, { aim: 'across', reach: REACH_ALL, radius: 6, texel });
  assert.ok(all.length > 3);
});

test('a mark near the edge of the copy also reaches the layer beside it', () => {
  const { r, view } = setup();
  const c = r.frameCorners();
  const q = view.fromScene((c[0][0] + c[3][0]) / 2, (c[0][1] + c[3][1]) / 2);
  const marks = addresses(view, view.locate(q[0] + 5, q[1]), { aim: 'across', reach: 1, radius: 20, texel });
  assert.deepEqual(marks.map((p) => p.k).slice(0, 2), [1, 0]);
});

test('a one-layer mark stays on its layer', () => {
  const { view } = setup();
  const marks = addresses(view, view.locate(100, -30), { aim: 'big', layer: 0, radius: 20, texel });
  assert.deepEqual(marks.map((p) => p.k), [0]);
});

test('an across outline leaves out layers it would swallow whole', () => {
  const { r, view } = setup();
  const [x, y] = view.fromScene(r.fx, r.fy);
  const box = (w, h) => [[x - w, y - h], [x + w, y - h], [x + w, y + h], [x - w, y + h]];
  const big = outlineOnLayers(view, box(300, 225), { aim: 'across', texel });
  const small = outlineOnLayers(view, box(40, 30), { aim: 'across', texel });
  assert.ok(small.length > big.length);
  assert.equal(outlineOnLayers(view, box(40, 30), { aim: 'big', layer: 0, texel }).length, 1);
});

// ---- strokes ----------------------------------------------------------------

const brush = { size: 20, spacing: 0.25, flow: 1 };

test('dabs are evenly spaced however the pointer samples arrive', () => {
  const run = (step) => {
    const s = new StrokePath(brush);
    const dabs = s.start(0, 0, 1, 0);
    for (let x = step; x <= 200; x += step) dabs.push(...s.move(x, 0, 1, x));
    return dabs.concat(s.end());
  };
  for (const dabs of [run(2), run(40)]) {
    assert.ok(Math.abs(dabs.length - 41) <= 1, `${dabs.length} dabs`);
    for (let i = 1; i < dabs.length; i++) close(dabs[i].x - dabs[i - 1].x, 5, 0.05);
  }
});

test('a click leaves one dab, and a smoothed stroke still reaches the pointer', () => {
  const click = new StrokePath(brush);
  click.start(5, 6, 1, 0);
  assert.equal(click.end().length, 1);

  const s = new StrokePath({ ...brush, smoothing: 1 });
  s.start(0, 0, 1, 0);
  const early = s.move(100, 0, 1, 8);
  assert.ok(early.every((d) => d.x < 30), 'should lag behind');
  const dabs = early.concat(s.end());
  assert.ok(dabs[dabs.length - 1].x > 94);
});

test('a tapering stroke keeps its dabs overlapping however small it gets', () => {
  const brush = { size: 26, spacing: 0.12, smoothing: 0 };
  const path = new StrokePath(brush, { scaleAt: (x) => Math.max(0.01, x / 300) });
  path.start(300, 0, 1, 0);
  const dabs = [];
  for (let i = 1; i <= 60; i++) dabs.push(...path.move(300 - i * 5, 0, 1, i * 10));
  dabs.push(...path.end());
  assert.ok(dabs.at(-1).size < 0.5 && dabs.length < 5000);
  for (let i = 1; i < dabs.length; i++) {
    assert.ok(dabs[i - 1].x - dabs[i].x <= dabs[i - 1].size * 0.5 + 1e-6);
  }
});

test('pressure drives size and flow', () => {
  const s = new StrokePath({ ...brush, pressureSize: true, pressureFlow: true });
  const dabs = s.start(0, 0, 0.1, 0);
  for (let i = 1; i <= 20; i++) dabs.push(...s.move(i * 10, 0, i / 20, i));
  const [first, last] = [dabs[0], dabs[dabs.length - 1]];
  assert.ok(last.size > first.size * 2);
  assert.ok(last.alpha > first.alpha * 2);
});

// ---- pixels and history -----------------------------------------------------

test('matching area follows connected colour and can jump gaps', () => {
  const w = 20, h = 10;
  const px = new Uint8ClampedArray(w * h * 4).fill(255);
  for (let y = 0; y < h; y++) for (const x of [9, 10, 11]) px[(y * w + x) * 4] = 0;
  const count = (a) => a.reduce((n, v) => n + (v ? 1 : 0), 0);
  assert.equal(count(matchArea(px, w, h, 2, 2, 10)), 10 * h); // 9 columns, grown by 1
  assert.equal(count(matchArea(px, w, h, 2, 2, 10, false)), 19 * h);
});

test('the opaque box ignores transparent margins', () => {
  const px = new Uint8ClampedArray(10 * 10 * 4);
  px[(3 * 10 + 4) * 4 + 3] = 9;
  px[(7 * 10 + 6) * 4 + 3] = 255;
  assert.deepEqual(opaqueBox(px, 10, 10), { x0: 4, y0: 3, x1: 7, y1: 8 });
  assert.equal(opaqueBox(new Uint8ClampedArray(400), 10, 10), null);
});

test('grouped edits undo as one step', () => {
  const log = [];
  const h = new History();
  const add = (n) => h.push({ undo: () => log.push(-n), redo: () => log.push(n) });
  h.group(() => { add(1); add(2); });
  h.undo();
  h.redo();
  assert.deepEqual(log, [-2, -1, 1, 2]);
  assert.equal(h.past.length, 1);
});

test('history steps both ways and forgets the oldest when full', () => {
  let v = 0;
  const h = new History(100);
  const add = (n) => {
    v += n;
    h.push({ bytes: 40, undo: () => { v -= n; }, redo: () => { v += n; } });
  };
  add(1);
  add(10);
  h.undo();
  assert.equal(v, 1);
  h.redo();
  assert.equal(v, 11);
  add(100);
  while (h.undo());
  assert.equal(v, 1);
});
