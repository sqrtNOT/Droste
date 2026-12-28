import test from 'node:test';
import assert from 'node:assert/strict';
import { Recursion } from '../src/recursion.js';
import {
  MAX_CORNERS, area2, box, corners, depthIn, fitInto, heart, inset, isConvex, loosened, readShape, regular, scatter, simplify, trace,
} from '../src/outline.js';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);
const paint = (w, h, inside) => Uint8Array.from({ length: w * h }, (_, i) => (inside((i % w) + 0.5, Math.floor(i / w) + 0.5) ? 255 : 0));

test('a regular polygon has equal sides and fills the picture one way', () => {
  for (const sides of [3, 4, 5, 6, 11, 24]) {
    for (const aspect of [0.6, 1, 16 / 9]) {
      const points = corners({ sides, star: 0, turn: 10 }, aspect);
      const lengths = points.map((p, i) => Math.hypot(p[0] - points.at(i - 1)[0], p[1] - points.at(i - 1)[1]));
      lengths.forEach((l) => close(l, lengths[0]));
      const { x0, y0, x1, y1 } = box(points);
      close(Math.max((x1 - x0) / aspect, y1 - y0), 1);
      assert.ok(isConvex(points));
    }
  }
});

test('a star has two corners for each point, and is not convex', () => {
  const star = regular({ sides: 5, star: 0.5 });
  assert.equal(star.length, 10);
  assert.ok(!isConvex(star));
  assert.ok(regular({ sides: 24, star: 0.8 }).length <= MAX_CORNERS);
});

test('loosening the corners does not move them', () => {
  const shape = { sides: 7, star: 0.3, turn: 12 };
  corners(loosened(shape, 1.5), 1.5).forEach(([x, y], i) => {
    close(x, corners(shape, 1.5)[i][0]);
    close(y, corners(shape, 1.5)[i][1]);
  });
});

test('depth, heart and inset of a square', () => {
  for (const square of [[[0, 0], [4, 0], [4, 4], [0, 4]], [[0, 4], [4, 4], [4, 0], [0, 0]]]) {
    close(depthIn(square, 1, 2), 1);
    close(depthIn(square, 6, 2), -2);
    close(depthIn(square, 7, 8), -5);
    heart(square).forEach((v) => close(v, 2, 1e-3));
    close(Math.abs(area2(inset(square, 1))), 8);
  }
});

test('scattered points all lie inside', () => {
  const star = corners({ sides: 5, star: 0.6, turn: 0 }, 1);
  const points = scatter(star, 500);
  assert.equal(points.length, 500);
  points.forEach((p) => assert.ok(depthIn(star, ...p) > 0));
});

test('tracing follows the largest area and ignores holes and specks', () => {
  const ring = paint(200, 150, (x, y) => {
    const d = Math.hypot(x - 90, y - 70);
    return (d < 50 && d > 15) || (x > 180 && y > 140);
  });
  const path = simplify(trace(ring, 200, 150));
  assert.ok(path.length >= 16 && path.length <= MAX_CORNERS);
  path.forEach(([x, y]) => close(Math.hypot(x - 90, y - 70), 50, 1));
  assert.equal(trace(new Uint8Array(100), 10, 10), null);
});

test('tracing ends even where areas meet at a corner or touch the border', () => {
  const chequered = paint(40, 40, (x, y) => (Math.floor(x / 5) + Math.floor(y / 5)) % 2 === 0);
  close(area2(trace(chequered, 40, 40)) / 2, 25, 1);
  close(area2(trace(paint(30, 20, () => true), 30, 20)) / 2, 600, 1);
});

test('a ragged edge is thinned out to what the shader can take', () => {
  const ragged = Array.from({ length: 4000 }, (_, i) => {
    const [t, r] = [(i / 4000) * Math.PI * 2, 300 + 40 * Math.sin(i * 1.7) + 30 * Math.sin(i / 9)];
    return [Math.cos(t) * r, Math.sin(t) * r];
  });
  const thin = simplify(ragged);
  assert.ok(thin.length >= 3 && thin.length <= MAX_CORNERS);
});

test('a copy fitted into a hole covers exactly that hole', () => {
  const aspect = 1.6;
  const holes = {
    window: [[0.3, -0.3], [0.6, -0.3], [0.6, 0.35], [0.3, 0.35]],
    'near a corner': [[-0.77, -0.47], [-0.5, -0.47], [-0.6, -0.2]],
    'near one side': [[0.5, -0.1], [0.78, -0.1], [0.78, 0.2], [0.6, 0.1]],
    'with a bay': [[-0.3, -0.2], [0, -0.05], [0.3, -0.2], [0.25, 0.2], [-0.25, 0.2]],
    tiny: [[0.7, 0.4], [0.71, 0.4], [0.71, 0.42], [0.7, 0.41]],
  };
  for (const [name, hole] of Object.entries(holes)) {
    const frame = fitInto(hole, aspect, 0.03, 0.9);
    frame.shape.points.flat().forEach((v) => assert.ok(Math.abs(v) <= 1, name));
    const r = new Recursion({ aspect });
    assert.ok(r.set(frame), name);
    r.frameOutline().forEach(([x, y], i) => {
      close(x, hole[i][0]);
      close(y, hole[i][1]);
    });
  }
  // Against the rim the limit point would be on the edge, so the copy gives a little.
  const flush = [[[0.5, -0.1], [0.8, -0.1], [0.8, 0.2], [0.6, 0.1]], [[-0.8, -0.5], [-0.5, -0.5], [-0.6, -0.2]]];
  for (const hole of flush) {
    const r = new Recursion({ aspect });
    assert.ok(r.set(fitInto(hole, aspect, 0.03, 0.9)));
    r.frameOutline().forEach(([x, y], i) => assert.ok(Math.hypot(x - hole[i][0], y - hole[i][1]) < 0.02));
  }
  assert.equal(fitInto([[-0.8, -0.5], [0.8, -0.5], [0.8, 0.5]], aspect, 0.03, 0.9), null);
});

test('shapes from a file are checked', () => {
  assert.equal(readShape('round'), 'round');
  assert.deepEqual(readShape({ sides: 5, star: 0.2, turn: 9 }), { sides: 5, star: 0.2, turn: 9 });
  assert.deepEqual(readShape({ points: [[0, 0], [1, 0], [0, 1]] }), { points: [[0, 0], [1, 0], [0, 1]] });
  const odd = [
    null, undefined, 'blob', 7, {}, { sides: 2 }, { sides: 5.5 }, { sides: 1e9 }, { sides: 5, star: 1 }, { points: [] },
    { points: [[0, 0], [1, 0]] }, { points: [[0, 0], [1, 0], [0, NaN]] }, { points: [[0, 0], [9, 0], [0, 1]] },
    { points: Array(500).fill([0, 0]) }, { points: 'abc' },
  ];
  odd.forEach((value) => assert.equal(readShape(value), 'rectangle'));
});
