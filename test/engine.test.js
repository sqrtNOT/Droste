import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_LAYERS, Recursion, View } from '../src/recursion.js';
import { Flow, apply, apply3, mul, rotation } from '../src/flow.js';
import { depthIn } from '../src/outline.js';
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
  const [x, y] = apply(r.a, r.cx, r.cy);
  close(r.fx + x, r.cx);
  close(r.fy + y, r.cy);
});

const SHAPES = {
  square: {},
  wide: { sx: 0.7, sy: 0.3 },
  'tall and turned': { sx: 0.25, sy: 0.6, angle: 0.9 },
  'upside down': { sx: 0.5, sy: 0.35, angle: 3.1 },
  slanted: { pull: [0.2, 0, 0.2, 0, -0.1, 0, -0.1, 0] },
  perspective: { sx: 0.55, sy: 0.5, pull: [0, 0.15, 0, 0, 0, 0, 0.1, -0.2] },
  round: { shape: 'round', aspect: 1, scale: 0.2, fx: -0.2, fy: 0.1 },
  'round, stretched and pulled': { shape: 'round', sx: 0.5, sy: 0.35, pull: [0, 0.15, 0, 0, 0, 0, 0.1, -0.1] },
  hexagon: { shape: { sides: 6 }, scale: 0.4 },
  'star, turned': { shape: { sides: 5, star: 0.4, turn: 20 }, scale: 0.3, fx: 0.02, fy: 0.03 },
  'triangle, stretched and pulled': { shape: { sides: 3 }, sx: 0.4, sy: 0.3, pull: [0, 0.15, 0, 0, 0, 0, 0.1, -0.1] },
  'drawn, with a bay': { shape: { points: [[-1, -1], [0, -0.2], [1, -1], [0.8, 1], [-0.9, 0.7]] }, scale: 0.35, fx: 0, fy: 0.1 },
  flush: { sx: 0.6, sy: 0.5, angle: 0, fx: (4 / 3) * 0.2, fy: 0.25 },
};
const CASES = Object.entries(SHAPES).flatMap(([shape, params]) => (
  [0, 1, -2].map((twist) => [`${shape}, twist ${twist}`, { ...params, twist }])
));

for (const [name, params] of CASES) {
  test(`travelling one layer shows the same picture (${name})`, () => {
    const { view } = setup(params);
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

  test(`thousands of layers of zoom stay finite and reversible (${name})`, () => {
    const { view } = setup(params);
    const before = look(view, 120, 80);
    for (let i = 0; i < 5000; i++) view.travel(0.7);
    assert.ok(view.depth > 3400);
    for (let i = 0; i < 5000; i++) view.travel(-0.7);
    const after = look(view, 120, 80);
    close(after.x, before.x, 1e-4);
    close(after.y, before.y, 1e-4);
  });

  test(`the local map of a mark matches the actual mapping (${name})`, () => {
    const { view } = setup(params);
    view.zoomAbout(0.1, 0.1, 1.3, 0.5);
    const loc = view.locate(-140, 90);
    const p = view.onLayer(loc, 1);
    const h = 0.01;
    [[h, 0], [0, h]].forEach(([dx, dy], i) => {
      const a = view.onLayer(view.locate(-140 + dx, 90 + dy, loc.arg), 1);
      const b = view.onLayer(view.locate(-140 - dx, 90 - dy, loc.arg), 1);
      close((a.x - b.x) / (2 * h), p.m[i], 1e-7);
      close((a.y - b.y) / (2 * h), p.m[2 + i], 1e-7);
    });
  });

  test(`a layer point maps back to where it was seen (${name})`, () => {
    const { view } = setup(params);
    const loc = view.locate(-120, 60);
    const k = view.innermost(loc);
    const p = view.onLayer(loc, k);
    const [qx, qy] = view.fromLayer(p.x, p.y, k);
    const there = view.locate(qx, qy);
    // With a twist, the same point is also seen a whole turn away.
    const q = view.onLayer(there, k + (params.twist ? Math.round(there.t - loc.t) : 0));
    close(q.x, p.x, 1e-6);
    close(q.y, p.y, 1e-6);
    if (!params.twist) {
      close(qx, -120);
      close(qy, 60);
    }
  });
}

test('halfway to a stretched copy, the view is stretched halfway', () => {
  const { r, view } = setup({ sx: 0.64, sy: 0.25, angle: 0, fx: 0, fy: 0 });
  const box = (k) => {
    const [a, , c] = r.frameCorners(k).map((p) => view.fromScene(...p));
    return [c[0] - a[0], c[1] - a[1]];
  };
  const [w, h] = box(0);
  view.travel(0.5);
  close(box(0)[0], w / 0.8);
  close(box(0)[1], h / 0.5);
  view.travel(0.5);
  // One layer in, the copy's edges are where the picture's edges were.
  close(box(0)[0], w);
  close(box(0)[1], h);
  close(view.depth, 1);
  view.zoomAbout(0.1, 0.05, 1 / r.scale);
  close(box(0)[0], w);
  close(box(0)[1], h);
});

test('continuous powers meet the matrix they came from', () => {
  for (const [sx, sy, angle] of [[0.5, 0.5, 0], [0.5, 0.5, 2.5], [0.9, 0.1, 0.3], [0.4, 0.6, 1.4], [0.5, 0.45, 3.0], [0.5, 0.3, -3.1], [0.5, 0.5, Math.PI]]) {
    const a = mul(rotation(angle), [sx, 0, 0, sy]);
    const flow = new Flow(a, angle);
    flow.power(1).forEach((v, i) => close(v, a[i], 1e-9));
    mul(flow.power(-3), flow.power(3)).forEach((v, i) => close(v, [1, 0, 0, 1][i], 1e-9));
    const [x, y] = apply(flow.exp(4.3), ...apply(flow.circle, Math.cos(1), Math.sin(1)));
    close(flow.time(x, y), 4.3, 1e-7);
  }
});

for (const [name, params] of CASES) {
  test(`some layer shows every spot, wherever the view goes (${name})`, () => {
    const { view } = setup(params);
    for (const pan of [0, 900, -4000]) {
      view.pan(pan, pan / 3);
      for (let i = 0; i < 7; i++) {
        view.travel(1 / 7);
        for (let x = -500; x <= 500; x += 83) {
          for (let y = -375; y <= 375; y += 71) {
            const loc = view.locate(x, y);
            if (loc) assert.notEqual(view.innermost(loc), null, `${x}, ${y} at depth ${view.depth}`);
          }
        }
      }
    }
  });
}

test('a frame dragged out of the picture is brought back far enough', () => {
  const r = new Recursion({ sx: 0.5, sy: 0.5, angle: 0.3 });
  r.set({ fx: 0.6, fy: 0.5 });
  assert.ok(r.contains(r.cx, r.cy) && r.slack < 58);
});

test('a frame that folds over is refused and changes nothing', () => {
  const r = new Recursion({ sx: 0.5, sy: 0.5 });
  const { cx } = r;
  assert.equal(r.set({ pull: [2, 2, 0, 0, 0, 0, 0, 0] }), false);
  assert.equal(r.cx, cx);
  assert.deepEqual(r.pull, [0, 0, 0, 0, 0, 0, 0, 0]);
});

test('dragged corners land where they are put, with straight sides', () => {
  const pull = [0.1, 0.05, -0.05, 0.1, 0, 0, 0.08, -0.12];
  const r = new Recursion({ aspect: 1.5, sx: 0.5, sy: 0.6, angle: 0, fx: 0.05, fy: 0, pull });
  r.frameCorners().forEach(([x, y], i) => {
    const [sx, sy] = [[-1, -1], [1, -1], [1, 1], [-1, 1]][i];
    close(x, r.fx + 0.5 * (sx * 0.75 + pull[i * 2]), 1e-9);
    close(y, r.fy + 0.6 * (sy * 0.5 + pull[i * 2 + 1]), 1e-9);
  });
});

test('levelling a pulled frame describes the same frame by its true size', () => {
  for (const twist of [0, 2]) {
    const small = [0.6, 0.45, -0.52, 0.45, -0.52, -0.3, 0.6, -0.3];
    const r = new Recursion({ aspect: 4 / 3, sx: 0.4, sy: 0.4, angle: 0.3, pull: small, twist });
    const before = r.frameCorners();
    const { turn, ls } = r;
    r.level();
    r.frameCorners().forEach(([x, y], i) => {
      close(x, before[i][0], 1e-9);
      close(y, before[i][1], 1e-9);
    });
    close(r.turn, turn, 1e-9);
    close(r.ls, ls, 1e-9);
    assert.ok(r.sx < 0.1 && r.sy < 0.15);
    const params = JSON.stringify(r.params());
    r.level();
    assert.equal(JSON.stringify(r.params()), params);
  }
});

test('corners pulled back to a rectangle leave a plain frame', () => {
  const r = new Recursion({ aspect: 1, sx: 0.4, sy: 0.4, pull: [0.2, 0.1, -0.2, 0.1, -0.2, -0.1, 0.2, -0.1] });
  r.level();
  assert.equal(r.pulled, false);
  close(r.sx, 0.24);
  close(r.sy, 0.32);
});

test('a corner can be pulled almost until the frame folds', () => {
  // From a frame someone got stuck on, with its upper right corner coming down.
  const at = (x, y) => [(x - 431) / 535, (y - 402.5) / 535];
  for (const y of [329, 360, 400, 440, 480]) {
    const corners = [at(120, 216), at(664, y), at(695, 525), at(95, 618)];
    const pull = corners.flatMap(([cx, cy], i) => [
      cx / 0.5 - [-1, 1, 1, -1][i] * (2 / 3), cy / 0.5 - [-1, -1, 1, 1][i] / 2,
    ]);
    const r = new Recursion({ aspect: 4 / 3 });
    assert.equal(r.set({ fx: 0, fy: 0, pull }), true);
    r.level();
    r.frameCorners().forEach((p, i) => {
      close(p[0], corners[i][0], 1e-6);
      close(p[1], corners[i][1], 1e-6);
    });
  }
});

test('paint in front of the centre is solid at rest and gone a layer later', () => {
  const { view } = setup();
  const solid = () => view.onLayer(view.locate(200, 100), 0).solid;
  close(solid(), 1);
  view.travel(0.999);
  assert.ok(solid() < 0.001);
});

test('a copy that shares an edge with the picture has its limit on that edge', () => {
  const r = new Recursion({ aspect: 1.5, sx: 0.6, sy: 0.4, angle: 0, fx: -0.3, fy: 0.1 });
  close(r.cx, -0.75);
  assert.ok(r.contains(r.cx, r.cy));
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

test('a round copy is cut to the ellipse inside its frame', () => {
  const { r } = setup({ shape: 'round' });
  assert.ok(r.contains(0.66, 0) && r.contains(0, -0.49));
  assert.ok(!r.contains(0.6, 0.45)); // a corner of the picture
  const [cx, cy] = [r.fx, r.fy];
  for (const [x, y] of r.frameOutline()) {
    assert.ok(r.inFrame(cx + (x - cx) * 0.999, cy + (y - cy) * 0.999));
    assert.ok(!r.inFrame(cx + (x - cx) * 1.001, cy + (y - cy) * 1.001));
  }
  // Tucked in, every point moves toward the middle by the same distance.
  const tucked = r.frameOutline(1, 0.01);
  r.frameOutline().forEach(([x, y], i) => close(Math.hypot(x - tucked[i][0], y - tucked[i][1]), 0.01, 1e-4));
  for (const p of r.gridOnCopy(1, 24)) assert.ok(r.inFrame(...p));
});

test('a round copy at the rim leaves no gap in the larger pictures around it', () => {
  for (const [fx, fy] of [[0.5, 0], [0.4, 0.4], [-0.5, 0.5], [0, -0.5]]) {
    const { r, view } = setup({ shape: 'round', aspect: 1, scale: 0.12, angle: 0, fx, fy });
    assert.ok(Math.hypot(r.cx * 2, r.cy * 2) < 1);
    for (let i = 0; i < 400; i++) {
      const loc = view.locate(((i % 20) - 9.7) * 50, (Math.floor(i / 20) - 9.7) * 37);
      assert.notEqual(view.innermost(loc), null);
    }
  }
});

test('a polygon is cut to its own edge, and shrinks evenly when tucked in', () => {
  for (const shape of [{ sides: 6 }, { sides: 5, star: 0.5, turn: 30 }, SHAPES['drawn, with a bay'].shape]) {
    const { r } = setup({ shape, scale: 0.3, angle: 0.3 });
    const [hx, hy] = apply3(r.nesting(1), ...r.heart);
    assert.ok(r.inFrame(hx, hy));
    const tucked = r.frameOutline(1, 0.004);
    const edge = r.frameOutline();
    for (let i = 0; i < edge.length; i++) {
      const [a, b] = [tucked[i], tucked[(i + 1) % edge.length]];
      const middle = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      assert.ok(r.inFrame(...middle));
      close(depthIn(edge, ...middle), 0.004, 1e-9);
    }
    for (const p of r.gridOnCopy(1, 24)) assert.ok(r.inFrame(...p));
  }
});

test('whatever the shape and wherever the frame, no gap is left', () => {
  const shapes = [{ sides: 3 }, { sides: 7, star: 0.7 }, SHAPES['drawn, with a bay'].shape];
  for (const shape of shapes) {
    for (const [fx, fy] of [[0, 0], [0.6, 0.45], [-0.6, 0.1], [0, -0.5]]) {
      const { r, view } = setup({ shape, scale: 0.15, angle: 0.5, fx, fy });
      assert.ok(r.contains(r.cx, r.cy));
      assert.ok(r.slack < MAX_LAYERS - 7);
      for (let i = 0; i < 400; i++) {
        const loc = view.locate(((i % 20) - 9.7) * 50, (Math.floor(i / 20) - 9.7) * 37);
        assert.notEqual(view.innermost(loc), null);
      }
    }
  }
});

test('a shape with no room inside it is refused, and changes nothing', () => {
  const { r } = setup({ shape: { sides: 4 } });
  const before = JSON.stringify(r);
  assert.equal(r.set({ shape: { points: [[-1, 0], [1, 0], [0, 0.01]] } }), false);
  assert.equal(JSON.stringify(r), before);
});

test('cropping keeps the copy on the same spot of the picture', () => {
  const params = { sx: 0.2, sy: 0.3, angle: 0.4, pull: [0.05, 0, 0, 0.04, 0, 0, 0, 0] };
  const { r } = setup(params);
  const box = { x: 0.2, y: 0.1, w: 0.7, h: 0.8 };
  const { aspect, ...frame } = r.cropped(box);
  const cut = new Recursion({ aspect });
  assert.ok(cut.set(frame));
  const after = cut.frameCorners();
  r.frameCorners().forEach(([x, y], i) => {
    close((x / r.aspect + 0.5 - box.x) / box.w, after[i][0] / aspect + 0.5);
    close((y + 0.5 - box.y) / box.h, after[i][1] + 0.5);
  });
});

test('a copy too big for what is left after cropping keeps its proportions', () => {
  const { r } = setup({ sx: 0.44, sy: 0.4 });
  const box = { x: 0.3, y: 0.2, w: 0.3, h: 0.5 };
  const cut = r.cropped(box);
  assert.ok(Math.max(cut.sx, cut.sy) <= 0.85 + 1e-9);
  close((cut.sx * box.w) / (cut.sy * box.h), r.sx / r.sy);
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
