import test from 'node:test';
import assert from 'node:assert/strict';
import { Recursion, View } from '../src/recursion.js';
import { LayerMask } from '../src/mask.js';

const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);

function setup(params = {}) {
  const r = new Recursion({ aspect: 4 / 3, fx: 0.12, fy: -0.05, scale: 0.45, angle: 0.2, ...params });
  const view = new View(r);
  view.resize(1000, 750);
  view.reset();
  return { r, view, mask: new LayerMask(r, 400, 300) };
}

const stroke = (over = {}) => ({
  mode: 'cut', hardness: 1, through: 1, layer: null, arg: null, ...over,
});

/** What a screen point shows: the visible layer's position in the picture. */
function look(view, mask, qx, qy) {
  mask.before.set(mask.data);
  const loc = view.locate(qx, qy);
  const { visible } = mask.visibleLayer(view, loc);
  return visible === null ? null : view.onLayer(loc, visible);
}

const cutCount = (mask) => mask.data.reduce((n, v, i) => n + (i % 2 === 0 && v > 127 ? 1 : 0), 0);

test('the limit point is fixed by the nesting transform', () => {
  const { r } = setup();
  close(r.fx + r.ar * r.cx - r.ai * r.cy, r.cx);
  close(r.fy + r.ai * r.cx + r.ar * r.cy, r.cy);
});

for (const twist of [0, 1, -2]) {
  test(`travelling one layer shows the same picture (twist ${twist})`, () => {
    const { view, mask } = setup({ twist });
    const points = [[-210, 130], [300, -200], [40, 25], [-5, -90]];
    const before = points.map(([x, y]) => look(view, mask, x, y));
    const depth = view.depth;
    view.travel(1);
    close(view.depth, depth + 1);
    points.forEach(([x, y], i) => {
      const after = look(view, mask, x, y);
      close(after.x, before[i].x);
      close(after.y, before[i].y);
    });
  });

  test(`thousands of layers of zoom stay finite and reversible (twist ${twist})`, () => {
    const { view, mask } = setup({ twist });
    const before = look(view, mask, 120, 80);
    for (let i = 0; i < 5000; i++) view.travel(0.7);
    assert.ok(view.depth > 3400);
    for (let i = 0; i < 5000; i++) view.travel(-0.7);
    const after = look(view, mask, 120, 80);
    close(after.x, before.x, 1e-4);
    close(after.y, before.y, 1e-4);
  });
}

test('the twist joins up across the angle branch cut', () => {
  const { r, view, mask } = setup({ twist: 1 });
  const [qx, qy] = view.fromScene(r.cx - 0.31, r.cy);
  const above = look(view, mask, qx, qy - 0.001);
  const below = look(view, mask, qx, qy + 0.001);
  close(above.x, below.x, 1e-3);
  close(above.y, below.y, 1e-3);
});

test('resizing the window keeps the depth', () => {
  const { view } = setup();
  view.travel(2.3);
  view.resize(390, 280);
  close(view.depth, 2.3);
});

test('screen and scene coordinates invert each other', () => {
  const { view } = setup();
  view.zoomAbout(0.2, 0.1, 1.7, 0.4);
  const [qx, qy] = view.fromScene(...view.toScene(33, -71));
  close(qx, 33);
  close(qy, -71);
});

test('a cut opens the visible layer and undo closes it', () => {
  const { view, mask } = setup();
  const q = [-330, 200];
  assert.ok(look(view, mask, ...q));
  mask.begin();
  mask.dab(view, ...q, 20, stroke());
  assert.ok(mask.commit());
  assert.equal(look(view, mask, ...q), null);
  mask.step(-1);
  assert.ok(look(view, mask, ...q));
  mask.step(1);
  assert.equal(look(view, mask, ...q), null);
});

test('one stroke cuts whichever layer is visible beneath it', () => {
  const { r, view, mask } = setup();
  // Straddle the left edge of the nested copy.
  const c = r.frameCorners();
  const q = view.fromScene((c[0][0] + c[3][0]) / 2, (c[0][1] + c[3][1]) / 2);
  mask.begin();
  mask.dab(view, ...q, 24, stroke());
  mask.commit();
  for (const dx of [-14, 14]) {
    const loc = view.locate(q[0] + dx, q[1]);
    mask.before.fill(0);
    const { visible } = mask.visibleLayer(view, loc);
    const p = view.onLayer(loc, visible);
    const i = Math.floor((p.y + 0.5) * mask.h) * mask.w + Math.floor((p.x / r.aspect + 0.5) * mask.w);
    assert.ok(mask.data[i * 2] > 127, `side ${dx} should be cut`);
  }
});

test('overlapping dabs in one stroke do not drill deeper', () => {
  const { view, mask } = setup();
  mask.autoCut = false; // the outer picture hides the copy
  const q = [60, -20];
  mask.begin();
  for (let i = 0; i < 6; i++) mask.dab(view, ...q, 12, stroke());
  mask.commit();
  const first = cutCount(mask);
  const shown = look(view, mask, ...q);
  assert.ok(shown, 'the next layer should show, not the background');
  mask.begin();
  mask.dab(view, ...q, 12, stroke());
  mask.commit();
  assert.ok(cutCount(mask) > first, 'a second stroke should reach the next layer');
});

test('cutting by hand over the limit point opens the infinite nesting', () => {
  const { r, view, mask } = setup();
  mask.autoCut = false;
  assert.ok(mask.isSealed());
  const [qx, qy] = view.fromScene(r.cx, r.cy);
  const shape = { x: qx - 40, y: qy - 40, w: 80, h: 80, data: new Uint8Array(6400).fill(255) };
  mask.begin();
  mask.fill(view, shape, stroke());
  mask.commit();
  assert.ok(!mask.isSealed());
});

test('through = 2 cuts two solid layers at once', () => {
  const one = setup();
  const two = setup();
  for (const [s, through] of [[one, 1], [two, 2]]) {
    s.mask.autoCut = false;
    s.mask.begin();
    s.mask.dab(s.view, 60, -20, 12, stroke({ through }));
    s.mask.commit();
  }
  assert.ok(cutCount(two.mask) > cutCount(one.mask) * 2);
});

test('restore brings the outer picture over the nested copy', () => {
  const { r, view, mask } = setup();
  const q = view.fromScene(r.fx + 0.12, r.fy + 0.1);
  const before = view.locate(...q);
  const was = mask.visibleLayer(view, before).visible;
  mask.begin();
  mask.dab(view, ...q, 15, stroke({ mode: 'restore' }));
  mask.commit();
  mask.before.set(mask.data);
  assert.equal(mask.visibleLayer(view, before).visible, was - 1);
});

for (const twist of [0, 1]) {
  test(`filling a shape cuts inside it and not outside (twist ${twist})`, () => {
    const { view, mask } = setup({ twist });
    const shape = { x: -400, y: 180, w: 60, h: 60, data: new Uint8Array(3600).fill(255) };
    assert.ok(look(view, mask, -370, 210));
    mask.begin();
    mask.fill(view, shape, stroke());
    mask.commit();
    assert.ok(cutCount(mask) > 50);
    mask.before.fill(0);
    const hit = (qx, qy) => {
      const loc = view.locate(qx, qy);
      const p = view.onLayer(loc, mask.visibleLayer(view, loc).visible);
      const i = Math.floor((p.y + 0.5) * mask.h) * mask.w
        + Math.floor((p.x / mask.r.aspect + 0.5) * mask.w);
      return mask.data[i * 2] > 127;
    };
    assert.ok(hit(-370, 210), 'inside');
    assert.ok(!hit(-300, 210), 'right of it');
    assert.ok(!hit(-370, 150), 'above it');
  });
}

test('the wand stays within one colour', () => {
  const { mask } = setup();
  const px = new Uint8ClampedArray(mask.w * mask.h * 4).fill(255);
  for (let y = 0; y < mask.h; y++) for (let x = 0; x < 50; x++) px[(y * mask.w + x) * 4] = 0;
  mask.setPixels(px);
  mask.begin();
  mask.wand(-0.65, 0, 10, 'cut');
  mask.commit();
  assert.equal(cutCount(mask), 50 * mask.h);
});
