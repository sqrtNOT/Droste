/**
 * The edge a picture, and so its copy, is cut to when it is a polygon.
 *
 * A shape is one of
 *
 *     'rectangle'               the whole picture
 *     'round'                   the ellipse inside it
 *     { sides, star, turn }     a regular polygon, or a star if `star` is above 0
 *     { points }                any polygon, as corners from -1 to 1 each way
 *
 * Everything here is plain geometry on lists of [x, y].
 */

const TAU = Math.PI * 2;

/** Most corners a shape can have; matches the shader's array. */
export const MAX_CORNERS = 96;
export const MIN_SIDES = 3;
export const MAX_SIDES = 24;
export const MAX_STAR = 0.8;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** Corners around the unit circle, the first at the top. `turn` is in degrees. */
export function regular({ sides, star = 0, turn = 0 }) {
  const n = star > 0 ? sides * 2 : sides;
  return Array.from({ length: n }, (_, i) => {
    const t = (i / n) * TAU - TAU / 4 + (turn * TAU) / 360;
    // A side's middle is already closer in than a corner, so start from there.
    const far = star > 0 && i % 2 ? Math.cos(Math.PI / sides) * (1 - star) : 1;
    return [Math.cos(t) * far, Math.sin(t) * far];
  });
}

export function box(points) {
  const [xs, ys] = [0, 1].map((axis) => points.map((p) => p[axis]));
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

/** Corners in picture coordinates, or null for a shape that is not a polygon. */
export function corners(shape, aspect) {
  if (typeof shape === 'string') return null;
  if (shape.points) return shape.points.map(([x, y]) => [(x * aspect) / 2, y / 2]);
  // As large as fits, without stretching it.
  const points = regular(shape);
  const { x0, y0, x1, y1 } = box(points);
  const k = Math.min(aspect / (x1 - x0), 1 / (y1 - y0));
  return points.map(([x, y]) => [(x - (x0 + x1) / 2) * k, (y - (y0 + y1) / 2) * k]);
}

/** The same polygon described by its corners, ready to be moved one by one. */
export const loosened = (shape, aspect) => ({
  points: corners(shape, aspect).map(([x, y]) => [clamp((x * 2) / aspect, -1, 1), clamp(y * 2, -1, 1)]),
});

/** Distance from the edge of a polygon, positive inside it. */
export function depthIn(points, x, y) {
  let best = Infinity;
  let inside = false;
  let [ax, ay] = points[points.length - 1];
  for (const [bx, by] of points) {
    const [ex, ey] = [bx - ax, by - ay];
    const t = clamp(((x - ax) * ex + (y - ay) * ey) / (ex * ex + ey * ey || 1), 0, 1);
    best = Math.min(best, Math.hypot(x - ax - ex * t, y - ay - ey * t));
    if ((ay > y) !== (by > y) && x < ax + ((y - ay) / ey) * ex) inside = !inside;
    [ax, ay] = [bx, by];
  }
  return inside ? best : -best;
}

/** Twice the area, positive if the corners run clockwise as seen on screen. */
export const area2 = (points) => points.reduce((sum, [x, y], i) => {
  const [nx, ny] = points[(i + 1) % points.length];
  return sum + x * ny - nx * y;
}, 0);

/** Is every corner turned the same way? */
export function isConvex(points) {
  const way = Math.sign(area2(points));
  return points.every(([x, y], i) => {
    const b = points[(i + 1) % points.length];
    const c = points[(i + 2) % points.length];
    return ((b[0] - x) * (c[1] - b[1]) - (b[1] - y) * (c[0] - b[0])) * way >= -1e-12;
  });
}

/** The point furthest from the edge, and how far that is: [x, y, depth]. */
export function heart(points) {
  const { x0, y0, x1, y1 } = box(points);
  const n = 20;
  let best = [(x0 + x1) / 2, (y0 + y1) / 2];
  best.push(depthIn(points, ...best));
  let [w, h] = [x1 - x0, y1 - y0];
  // A coarse look at everything, then closer and closer around the best spot.
  for (let round = 0; round < 7; round++) {
    const [mx, my] = round ? best : [(x0 + x1) / 2, (y0 + y1) / 2];
    for (let i = 0; i < n * n; i++) {
      const x = mx + (((i % n) + 0.5) / n - 0.5) * w;
      const y = my + ((Math.floor(i / n) + 0.5) / n - 0.5) * h;
      const depth = depthIn(points, x, y);
      if (depth > best[2] + 1e-12) best = [x, y, depth];
    }
    [w, h] = [w / 4, h / 4];
  }
  return best;
}

/** `count` points spread evenly over the inside. */
export function scatter(points, count) {
  const { x0, y0, x1, y1 } = box(points);
  const at = (i, base) => {
    let [v, f] = [0, 1];
    for (let n = i; n > 0; n = Math.floor(n / base)) v += (n % base) * (f /= base);
    return v;
  };
  const out = [];
  for (let i = 1; out.length < count && i < count * 60; i++) {
    const p = [x0 + at(i, 2) * (x1 - x0), y0 + at(i, 3) * (y1 - y0)];
    if (depthIn(points, ...p) > 0) out.push(p);
  }
  const spare = out.length ? out : [heart(points).slice(0, 2)];
  for (let i = 0; out.length < count; i++) out.push(spare[i % spare.length]);
  return out;
}

/** Move every edge inward by `by`, keeping the corners sharp. */
export function inset(points, by) {
  const way = Math.sign(area2(points)) || 1;
  const normal = (a, b) => {
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [(-(b[1] - a[1]) / d) * way, ((b[0] - a[0]) / d) * way];
  };
  const n = points.length;
  return points.map((p, i) => {
    const before = normal(points[(i + n - 1) % n], p);
    const after = normal(p, points[(i + 1) % n]);
    const [x, y] = [before[0] + after[0], before[1] + after[1]];
    // The sharper the corner, the further its tip moves, up to a point.
    const k = by / Math.max(0.15, (x * x + y * y) / 2);
    return [p[0] + x * k, p[1] + y * k];
  });
}

/**
 * Trace the largest solid area of a mask, one byte per pixel, as a polygon
 * in pixels. Null if there is nothing there.
 */
export function trace(mask, w, h) {
  const solid = (x, y) => x >= 0 && y >= 0 && x < w && y < h && mask[y * w + x] > 127;
  const seen = new Uint8Array(w * h);
  const STEPS = [[1, 0], [0, 1], [-1, 0], [0, -1]];
  let best = null;
  let most = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // Start on a top edge that no earlier walk went along.
      if (!solid(x, y) || solid(x, y - 1) || seen[y * w + x]) continue;
      const path = [];
      let [px, py, way] = [x, y, 0];
      do {
        const [dx, dy] = STEPS[way];
        if (way === 0) seen[py * w + px] = 1;
        // The middle of each step, which takes the staircase out of slopes.
        path.push([px + dx / 2, py + dy / 2]);
        px += dx;
        py += dy;
        // The two pixels ahead decide the turn: the one on the left, and the one on the right.
        const [rx, ry] = STEPS[(way + 1) % 4];
        const ahead = (side) => solid(
          px + (dx + rx * side - 1) / 2,
          py + (dy + ry * side - 1) / 2,
        );
        if (ahead(-1) && ahead(1)) way = (way + 3) % 4;
        else if (!ahead(1)) way = (way + 1) % 4;
      } while (px !== x || py !== y || way !== 0);
      const size = area2(path);
      if (size > most) [best, most] = [path, size];
    }
  }
  return best;
}

/** Leave out corners that matter little, until at most `most` are left. */
export function simplify(points, most = MAX_CORNERS, tolerance = 0.75) {
  // Split the loop at two corners far apart, and thin out each half.
  const far = (from) => points.reduce((top, p, i) => {
    const d = Math.hypot(p[0] - points[from][0], p[1] - points[from][1]);
    return d > top[1] ? [i, d] : top;
  }, [from, -1])[0];
  const a = far(0);
  const b = far(a);
  const loop = [...points.slice(a), ...points.slice(0, a)];
  const cut = (b - a + points.length) % points.length;
  for (let tol = tolerance; ; tol *= 1.3) {
    const keep = new Set([0, cut]);
    const todo = [[0, cut], [cut, loop.length]];
    while (todo.length) {
      const [i, j] = todo.pop();
      const p = loop[i];
      const q = loop[j % loop.length];
      const [ex, ey] = [q[0] - p[0], q[1] - p[1]];
      const long = ex * ex + ey * ey || 1;
      let [at, d] = [-1, tol];
      for (let k = i + 1; k < j; k++) {
        const t = clamp(((loop[k][0] - p[0]) * ex + (loop[k][1] - p[1]) * ey) / long, 0, 1);
        const off = Math.hypot(loop[k][0] - p[0] - ex * t, loop[k][1] - p[1] - ey * t);
        if (off > d) [at, d] = [k, off];
      }
      if (at < 0) continue;
      keep.add(at);
      todo.push([i, at], [at, j]);
    }
    if (keep.size <= most) return [...keep].sort((i, j) => i - j).map((i) => loop[i]);
  }
}

/**
 * Nest the picture into a hole: a polygon in picture coordinates. The copy
 * lands exactly on it, and shows as much of the picture as has the hole's
 * shape. Returns the frame and shape for that, or null if there is no room.
 */
export function fitInto(hole, aspect, least, most) {
  const { x0, y0, x1, y1 } = box(hole);
  const share = Math.max((x1 - x0) / aspect, y1 - y0);
  if (!(x1 > x0 && y1 > y0) || share > most) return null;
  const [hx, hy] = heart(hole);
  const place = (scale) => {
    // Blown up around its own middle, the hole is sure to stay inside the shape
    // it grows into. It may have to slide a little to stay on the picture.
    const slide = (from, to, about, half) => {
      const [lo, hi] = [about + (from - about) / scale, about + (to - about) / scale];
      return hi - lo > half * 2 - 1e-9 ? -(lo + hi) / 2 : clamp(0, -half - lo, half - hi);
    };
    const ox = hx - hx / scale + slide(x0, x1, hx, aspect / 2);
    const oy = hy - hy / scale + slide(y0, y1, hy, 0.5);
    return { scale, ox, oy, grown: hole.map(([x, y]) => [x / scale + ox, y / scale + oy]) };
  };
  const first = place(clamp(share, least, most));
  let best = first;
  // Sliding moves the limit point, which has to stay inside. Where it does not,
  // as with a small hole near the rim, show a smaller part of the picture.
  const sound = ({ scale, ox, oy, grown }) => depthIn(grown, (ox * scale) / (scale - 1), (oy * scale) / (scale - 1)) > 0.004;
  while (!sound(best) && best.scale < most) best = place(Math.min(most, best.scale * 1.05));
  const { scale, ox, oy, grown } = sound(best) ? best : first;
  return {
    fx: -ox * scale,
    fy: -oy * scale,
    sx: scale,
    sy: scale,
    angle: 0,
    shape: { points: grown.map(([x, y]) => [clamp((x * 2) / aspect, -1, 1), clamp(y * 2, -1, 1)]) },
  };
}

/** Check a shape read from a file. Anything odd becomes a rectangle. */
export function readShape(value) {
  if (value === 'round') return 'round';
  const number = (v, lo, hi) => Number.isFinite(v) && v >= lo && v <= hi;
  if (Array.isArray(value?.points)) {
    const { points } = value;
    const good = points.length >= 3 && points.length <= MAX_CORNERS
      && points.every((p) => Array.isArray(p) && p.length === 2 && p.every((v) => number(v, -1, 1)));
    return good ? { points: points.map(([x, y]) => [x, y]) } : 'rectangle';
  }
  const { sides, star = 0, turn = 0 } = value ?? {};
  const good = Number.isInteger(sides) && number(sides, MIN_SIDES, MAX_SIDES) && number(star, 0, MAX_STAR) && number(turn, -360, 360);
  return good ? { sides, star, turn } : 'rectangle';
}
