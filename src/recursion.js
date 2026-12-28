/**
 * Geometry of a self-containing picture.
 *
 * Base coordinates: the picture is a rectangle centred on the origin, one unit
 * tall and `aspect` units wide, y pointing down.
 *
 * The copy of the picture inside the picture is placed by a map H, which takes
 * the rectangle to any four-cornered frame. H has one fixed point c in there:
 * the limit point every zoom falls into. Close to c, H acts as a matrix A.
 *
 * If the frame is a parallelogram that is the whole story. If it is not, H is a
 * perspective map, but there is one more change of coordinates
 *
 *     w = (u - c) / (1 + l . (u - c))
 *
 * in which H is exactly w -> A w. (The line where the denominator vanishes is
 * the one H leaves in place; it never crosses the picture.) So everything below
 * works in w, where layer k of a point is simply A^-k w, and only converts to
 * picture coordinates at the last moment.
 *
 * Without a twist the scene is flat: it is layer 0 itself, and zooming follows
 * the continuous powers of A (see flow.js). If the copy is stretched or in
 * perspective, so is the view on the way from one layer to the next, and it
 * arrives with the edges of the copy exactly where the picture's edges were.
 *
 * With a twist the scene is a complex plane, and w is reached through log
 * space. There "one layer deeper" is a translation by a = rate + i turn, and
 * the Escher twist is a single complex multiplication by
 *
 *     gamma = 1 + m a / (2 pi i)
 *
 * which sends one full turn (2 pi i) to one full turn plus m layers.
 *
 * A copy of another shape is placed in just the same way, by the same frame.
 * Only what the picture is cut to differs: the ellipse that touches its four
 * sides, or any polygon inside it. See outline.js.
 */

import {
  Flow, apply, apply3, det, invert, invert3, mul, mul3, norm, rotation, shift3, slope3, times, toQuad, turnOf, widen,
} from './flow.js';
import { corners, depthIn, heart, inset, isConvex, scatter } from './outline.js';

const TAU = Math.PI * 2;

export const MIN_SCALE = 0.03;
export const MAX_SCALE = 0.97;
/** The copy's mean scale stays below this, or layers would never thin out. */
export const MAX_MEAN = 0.92;
/** The horizon of a frame in perspective stays this clear of the picture. */
const MIN_DIP = 0.001;
/** A polygon has to have room somewhere for a dot this big, in picture heights. */
const MIN_DEPTH = 0.01;
/** How far a picture without its copy zooms either way, as a power of e. */
const MAX_ALONE = 9;
/** Hard limit on layers considered per pixel; matches the shader's loop. */
export const MAX_LAYERS = 64;
const MAX_SLACK = MAX_LAYERS - 7;
/** Corners in the frame's own units, in the order they are listed everywhere. */
const SIGNS = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
export const NO_PULL = [0, 0, 0, 0, 0, 0, 0, 0];

const ring = (n, from, radius) => Array.from({ length: n }, (_, i) => {
  const t = ((i + from) / n) * TAU;
  return [Math.cos(t) * radius, Math.sin(t) * radius];
});
/** A polygon just around the unit circle, and still inside its square. */
const AROUND = ring(48, 0.5, 1 / Math.cos(Math.PI / 48));
/** Points on the circle, close enough together to draw it. */
const ROUND = ring(96, 0, 1);

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

export class Recursion {
  constructor(params = {}) {
    this.aspect = 4 / 3;
    this.fx = 0;
    this.fy = 0;
    this.sx = 0.5;
    this.sy = 0.5;
    this.angle = 0;
    this.pull = NO_PULL; // how far each corner is dragged, x and y, in frame units
    this.twist = 0;
    this.shape = 'rectangle'; // or 'round', or a polygon; see outline.js
    this.set(params);
  }

  /**
   * Change any of aspect, fx, fy, sx, sy, angle, pull, twist, shape and refresh
   * the rest. `scale` sets the width and height of the copy together. Returns
   * false, changing nothing, if the frame would fold over or spill out.
   */
  set({ scale, ...params }) {
    const was = { ...this };
    if (scale !== undefined) {
      this.sx = scale;
      this.sy = scale;
    }
    Object.assign(this, params);
    this.sx = clamp(this.sx, MIN_SCALE, MAX_SCALE);
    this.sy = clamp(this.sy, MIN_SCALE, MAX_SCALE);
    if (this.sx * this.sy > MAX_MEAN ** 2) {
      if (Math.abs(this.sx - this.sy) > 1e-9) this.sy = MAX_MEAN ** 2 / this.sx;
      else this.sx = this.sy = MAX_MEAN;
    }
    this.angle = Math.atan2(Math.sin(this.angle), Math.cos(this.angle));
    this.fx = clamp(this.fx, -this.aspect / 2, this.aspect / 2);
    this.fy = clamp(this.fy, -0.5, 0.5);
    this.pulled = this.pull.some((v) => Math.abs(v) > 1e-9);
    this.shapeUp();

    if (!this.settle()) {
      Object.assign(this, was);
      return false;
    }

    this.ls = this.flow.rate;
    this.turn = this.flow.spin + this.flow.halfTurn;
    // Twist, and the self-similarity ratio of the twisted plane: a / gamma.
    this.gx = 1 + (this.twist * this.turn) / TAU;
    this.gy = (-this.twist * this.ls) / TAU;
    this.g2 = this.gx ** 2 + this.gy ** 2;
    this.lpx = (this.ls * this.gx + this.turn * this.gy) / this.g2;
    this.lpy = (this.turn * this.gx - this.ls * this.gy) / this.g2;

    // From the scene to w, and back.
    const { cx, cy, tilt: [lx, ly] } = this;
    this.toW = this.twist ? shift3(-cx, -cy) : [1, 0, -cx, 0, 1, -cy, lx, ly, 1 - lx * cx - ly * cy];
    this.fromW = invert3(this.toW);
    return true;
  }

  get round() {
    return this.shape === 'round';
  }

  /** Work out the polygon the picture is cut to, if it is one. */
  shapeUp() {
    const key = `${JSON.stringify(this.shape)},${this.aspect}`;
    if (this.shapeKey === key) return;
    this.shapeKey = key;
    this.polygon = corners(this.shape, this.aspect);
    // Whatever has to move into the picture moves toward its heart.
    this.heart = this.polygon ? heart(this.polygon) : [0, 0, 0.5];
    this.convex = !this.polygon || isConvex(this.polygon);
    this.spots = null;
  }

  /**
   * Work out the nesting, moving the copy if need be so that the larger and
   * larger pictures around it cover the whole plane. That takes a limit point
   * inside the picture. It may sit right on an edge only if the copy is
   * upright: then the picture is mirrored there, and carries on. Only a
   * rectangle can do that.
   */
  settle() {
    const w = this.aspect / 2;
    const [hx, hy, deep] = this.heart;
    if (!(deep > MIN_DEPTH)) return false;
    for (let i = 0; i < 40; i++) {
      if (!this.nest()) return false;
      const { a, cx, cy } = this;
      this.upright = this.shape === 'rectangle' && !this.pulled && Math.abs(this.angle) < 1e-9;
      const room = this.upright ? 0 : 0.002;
      let x = clamp(cx, room - w, w - room);
      let y = clamp(cy, room - 0.5, 0.5 - room);
      if (this.round) {
        const k = Math.min(1, (1 - room * 2) / Math.hypot(cx / w, cy * 2));
        x = cx * k;
        y = cy * k;
      } else if (this.polygon) [x, y] = this.drawnIn(cx, cy, Math.min(room, deep / 4));
      if (Math.abs(x - cx) + Math.abs(y - cy) < 1e-9) {
        const at = (v, edge) => (this.upright && Math.abs(Math.abs(v) - edge) < 1e-6 ? Math.sign(v) : 0);
        this.mirror = [at(cx, w), at(cy, 0.5)];
        this.slack = this.findSlack();
        if (this.slack <= MAX_SLACK) return true;
        // So close to an edge that too many layers miss a spot beside it.
        x = hx + (cx - hx) * 0.94;
        y = hy + (cy - hy) * 0.94;
      }
      this.fx += (1 - a[0]) * (x - cx) - a[1] * (y - cy);
      this.fy += (1 - a[3]) * (y - cy) - a[2] * (x - cx);
    }
    this.slack = MAX_SLACK;
    return true;
  }

  /** The nearest place inside the polygon on the way from a point to its heart. */
  drawnIn(x, y, room) {
    const { polygon, heart: [hx, hy] } = this;
    if (depthIn(polygon, x, y) >= room) return [x, y];
    const at = (t) => [x + (hx - x) * t, y + (hy - y) * t];
    const good = (t) => depthIn(polygon, ...at(t)) >= room * 1.5;
    let t = 1 / 64;
    while (t < 1 && !good(t)) t += 1 / 64;
    t = Math.min(t, 1);
    for (let step = 1 / 128; step > 1e-5; step /= 2) if (good(t - step)) t -= step;
    return at(t);
  }

  /** Find the limit point, the matrix A there, and the tilt l. */
  nest() {
    const { sx, sy, angle, fx, fy, aspect, pull } = this;
    const w = aspect / 2;
    const frame = mul(rotation(angle), [sx, 0, 0, sy]);
    if (!this.pulled) {
      this.a = frame;
      [this.cx, this.cy] = apply(invert([1 - frame[0], -frame[1], -frame[2], 1 - frame[3]]), fx, fy);
      this.tilt = [0, 0];
    } else {
      const quad = toQuad(SIGNS.map(([x, y], i) => [x * w + pull[i * 2], y / 2 + pull[i * 2 + 1]]));
      if (!quad) return false;
      const h = mul3(mul3(mul3(shift3(fx, fy), widen(frame)), quad), [1 / aspect, 0, 0.5, 0, 1, 0.5, 0, 0, 1]);
      let c = [fx, fy];
      for (let i = 0; i < 600; i++) {
        const next = apply3(h, ...c);
        const far = Math.hypot(next[0] - c[0], next[1] - c[1]);
        c = next;
        if (!(far > 1e-15)) break;
      }
      [this.cx, this.cy] = c;
      const local = mul3(mul3(shift3(-c[0], -c[1]), h), shift3(...c));
      this.a = [local[0], local[1], local[3], local[4]].map((v) => v / local[8]);
      const { a } = this;
      this.tilt = apply(invert([1 - a[0], -a[2], -a[1], 1 - a[3]]), local[6] / local[8], local[7] / local[8]);
      const sound = SIGNS.every(([x, y]) => this.dip(x * w - c[0], y / 2 - c[1]) > MIN_DIP);
      const size = Math.sqrt(det(a));
      if (!sound || !(size > 0.02 && size <= MAX_MEAN) || norm(a) > 4) return false;
    }
    const { a } = this;
    this.uneven = Math.abs(a[0] - a[3]) + Math.abs(a[1] + a[2]) > 1e-9;
    this.tilted = Math.hypot(...this.tilt) > 1e-9;
    this.flow = new Flow(a, angle);
    const around = this.polygon ?? (this.round ? AROUND : SIGNS).map(([x, y]) => [x * w, y / 2]);
    this.flow.enclose(around.map((p) => this.wrap(...p)));
    return true;
  }

  dip(dx, dy) {
    return 1 + this.tilt[0] * dx + this.tilt[1] * dy;
  }

  /** Picture coordinates to w. */
  wrap(x, y) {
    const dx = x - this.cx;
    const dy = y - this.cy;
    const k = this.dip(dx, dy);
    return [dx / k, dy / k];
  }

  /** w to picture coordinates, or null beyond the horizon. */
  unwrap(x, y) {
    const k = 1 - this.tilt[0] * x - this.tilt[1] * y;
    return k > 1e-6 ? [this.cx + x / k, this.cy + y / k] : null;
  }

  /** Mean scale of the copy. */
  get scale() {
    return Math.sqrt(det(this.a));
  }

  /** How many layers can miss a point before one is guaranteed to show it. */
  findSlack() {
    let most = 0;
    // A shape with bays can lose a point again that it had a moment before, so
    // those are looked at in between layers too.
    const starts = (this.convex ? [0] : [0, 0.25, 0.5, 0.75]).map((s) => mul(this.flow.exp(s), this.flow.circle));
    for (let i = 0; i < 90 * starts.length; i++) {
      const t = (i / 90) * TAU;
      let p = this.reflect(...apply(starts[Math.floor(i / 90)], Math.cos(t), Math.sin(t)));
      for (let j = 0; j <= MAX_SLACK; j++) {
        const u = this.unwrap(...p);
        if (!u || !this.contains(...u)) most = Math.max(most, j + 1);
        p = apply(this.a, ...p);
      }
    }
    return most;
  }

  /** Bring a point beyond a shared edge back into the picture. */
  reflect(x, y) {
    const [mx, my] = this.mirror;
    return [mx * x > 0 ? -x : x, my * y > 0 ? -y : y];
  }

  /** The user-editable values, for saving and undo. */
  params() {
    const { fx, fy, sx, sy, angle, pull, twist, shape } = this;
    return { fx, fy, sx, sy, angle, pull, twist, shape };
  }

  /**
   * The values that keep the copy where it is once the picture is cut down to
   * a part of it, `x`, `y`, `w`, `h`, given as shares of the whole. A copy too
   * big for that part shrinks in proportion.
   */
  cropped({ x, y, w, h }) {
    const { aspect, fx, fy, sx, sy, angle, pull, twist, shape } = this;
    const fit = Math.min(1, 0.85 / Math.max(sx / w, sy / h));
    return {
      aspect: (aspect * w) / h,
      fx: ((fx / aspect + 0.5 - x) / w - 0.5) * ((aspect * w) / h),
      fy: (fy + 0.5 - y) / h - 0.5,
      sx: (sx / w) * fit,
      sy: (sy / h) * fit,
      angle,
      pull: pull.map((v, i) => (i % 2 ? v : (v * w) / h)),
      twist,
      shape,
    };
  }

  /**
   * Describe a pulled frame by the plain rectangle that fits it best, and the
   * corners by how far they are from that. The frame itself stays put.
   */
  level() {
    if (!this.pulled) return;
    const { aspect, pull } = this;
    const w = aspect / 2;
    const frame = mul(rotation(this.angle), [this.sx, 0, 0, this.sy]);
    const corners = SIGNS.map(([x, y], i) => apply(frame, x * w + pull[i * 2], y / 2 + pull[i * 2 + 1]));
    const sum = (signs, axis) => corners.reduce((total, p, i) => total + p[axis] * signs[i], 0);
    const middle = [0, 1].map((axis) => sum([1, 1, 1, 1], axis) / 4);
    const across = [0, 1].map((axis) => sum([-1, 1, 1, -1], axis) / 2);
    const down = [0, 1].map((axis) => sum([-1, -1, 1, 1], axis) / 2);
    let angle = Math.atan2(across[1] - down[0], across[0] + down[1]);
    if (Math.abs(angle) < 1e-9) angle = 0;
    const [c, s] = [Math.cos(angle), Math.sin(angle)];
    const sx = clamp((across[0] * c + across[1] * s) / aspect, MIN_SCALE, MAX_SCALE);
    const sy = clamp(down[1] * c - down[0] * s, MIN_SCALE, MAX_SCALE);
    // Already level: leave every digit alone, so nothing counts as edited.
    const off = [middle[0], middle[1], sx - this.sx, sy - this.sy, Math.sin(angle - this.angle)];
    if (off.every((v) => Math.abs(v) < 1e-9)) return;
    const rest = corners.flatMap(([x, y], i) => {
      const [dx, dy] = [x - middle[0], y - middle[1]];
      return [(dx * c + dy * s) / sx - SIGNS[i][0] * w, (dy * c - dx * s) / sy - SIGNS[i][1] / 2];
    });
    this.set({
      fx: this.fx + middle[0], fy: this.fy + middle[1], sx, sy, angle, pull: rest.some((v) => Math.abs(v) > 1e-9) ? rest : NO_PULL,
    });
  }

  /** Is a point in the picture? A margin grows it, or shrinks it if negative. */
  contains(x, y, mx = 0, my = mx) {
    if (this.polygon) return depthIn(this.polygon, x, y) >= -(mx < 0 ? Math.min : Math.max)(mx, my) - 1e-9;
    if (this.round) {
      const [w, h] = [this.aspect / 2, 0.5];
      const grow = (mx < 0 ? Math.min : Math.max)(mx / w, my / h);
      return Math.hypot(x / w, y / h) <= 1 + grow + 1e-9;
    }
    return Math.abs(x) <= this.aspect / 2 + mx + 1e-9 && Math.abs(y) <= 0.5 + my + 1e-9;
  }

  /**
   * Corners of the copy `depth` layers in, in base coordinates. `tuck` moves
   * the edges inward by that distance.
   */
  frameCorners(depth = 1, tuck = 0) {
    const m = this.nesting(depth);
    const w = this.aspect / 2;
    return SIGNS.map(([x, y]) => {
      const s = tuck ? slope3(m, x * w, y / 2) : null;
      const kx = tuck ? Math.max(0, w - tuck / Math.hypot(s[0], s[2])) : w;
      const ky = tuck ? Math.max(0, 0.5 - tuck / Math.hypot(s[1], s[3])) : 0.5;
      return apply3(m, x * kx, y * ky);
    });
  }

  /** The same for the edge the copy is cut to, whatever its shape. */
  frameOutline(depth = 1, tuck = 0) {
    if (this.shape === 'rectangle') return this.frameCorners(depth, tuck);
    const m = this.nesting(depth);
    if (this.polygon) {
      const edge = this.polygon.map((p) => apply3(m, ...p));
      return tuck ? inset(edge, tuck) : edge;
    }
    return ROUND.map(([x, y]) => {
      const at = [(x * this.aspect) / 2, y / 2];
      const k = tuck ? Math.max(0, 1 - tuck / Math.hypot(...apply(slope3(m, ...at), ...at))) : 1;
      return apply3(m, at[0] * k, at[1] * k);
    });
  }

  /** The map that places the copy `depth` layers in. */
  nesting(depth) {
    const { cx, cy } = this;
    return mul3(mul3(shift3(cx, cy), this.unwrapping()), mul3(widen(this.flow.power(depth)), this.wrapping()));
  }

  /** n by n points spread over the picture, as they lie on a copy. */
  gridOnCopy(depth, n) {
    const m = this.nesting(depth);
    if (this.polygon) {
      if (this.spots?.length !== n * n) this.spots = scatter(this.polygon, n * n);
      return this.spots.map((p) => apply3(m, ...p));
    }
    return Array.from({ length: n * n }, (_, i) => {
      const x = ((i % n) + 0.5) / n - 0.5;
      const y = (Math.floor(i / n) + 0.5) / n - 0.5;
      // Bend the square into the disc.
      const [kx, ky] = this.round ? [Math.sqrt(1 - 2 * y * y), Math.sqrt(1 - 2 * x * x)] : [1, 1];
      return apply3(m, x * kx * this.aspect, y * ky);
    });
  }

  wrapping() {
    const { cx, cy, tilt: [lx, ly] } = this;
    return [1, 0, -cx, 0, 1, -cy, lx, ly, 1 - lx * cx - ly * cy];
  }

  unwrapping() {
    return [1, 0, 0, 0, 1, 0, -this.tilt[0], -this.tilt[1], 1];
  }

  /** Is the point covered by the copy `depth` layers in? */
  inFrame(x, y, depth = 1) {
    const u = this.unwrap(...apply(this.flow.power(-depth), ...this.wrap(x, y)));
    return u !== null && this.contains(...u);
  }

  /** Log-space position of a point given in w. */
  toLog(x, y) {
    const { flow, ls } = this;
    const t = flow.time(x, y);
    const n = apply(mul(flow.uncircle, flow.exp(-t)), x, y);
    return [Math.log(flow.radius) + ls * t, Math.atan2(n[1], n[0]) + flow.spin * t];
  }
}

/**
 * Maps screen pixels (measured from the viewport centre) to the scene, by the
 * projective map `u`. Because the scene repeats from layer to layer, the view
 * is folded back into one period after every change and never runs out of
 * floating-point range. `layer` counts the folds. A picture that `doc` shows
 * without its copy has no next layer to fold onto: it zooms evenly whatever the
 * shape of the copy, and only so far.
 */
export class View {
  constructor(recursion, doc = null) {
    this.r = recursion;
    this.doc = doc;
    this.alone = !!doc?.single; // as of the last `normalize`
    this.w = 800;
    this.h = 600;
    this.layer = 0;
    this.reset();
  }

  /** The picture scales with the window, so the depth stays the same. */
  resize(w, h) {
    const was = this.fitHeight;
    this.w = w;
    this.h = h;
    const k = was / this.fitHeight;
    this.put(mul3(this.u, [k, 0, 0, 0, k, 0, 0, 0, 1]));
    this.normalize();
  }

  /** Smallest on-screen height of the outer picture before the view folds. */
  get fitHeight() {
    return 0.94 * Math.min(this.h, this.w / this.r.aspect);
  }

  reset() {
    const k = 1 / this.fitHeight;
    this.put([k, 0, 0, 0, k, 0, 0, 0, 1]);
    this.layer = 0;
  }

  put(u) {
    const k = 1 / Math.hypot(...u);
    this.u = u.map((v) => v * k);
  }

  /** Screen to w (or, with a twist, to the plane around the limit point). */
  get toW() {
    return mul3(this.r.toW, this.u);
  }

  /** Screen position of the limit point, and scene units per pixel there. */
  get middle() {
    const at = this.fromScene(this.r.cx, this.r.cy);
    return { at, m: slope3(this.u, ...at) };
  }

  /** Undo any stretching of the view, keeping its size and turn. */
  square() {
    const { at, m } = this.middle;
    const even = times(rotation(turnOf(m)), Math.sqrt(det(m)));
    this.put(mul3(mul3(shift3(this.r.cx, this.r.cy), widen(even)), shift3(-at[0], -at[1])));
  }

  /** On-screen height of the outer picture, as measured at the limit point. */
  get height() {
    return 1 / Math.sqrt(det(this.middle.m));
  }

  /** Continuous depth in layers; grows by 1 each time the picture repeats. */
  get depth() {
    return this.layer + Math.log(this.height / this.fitHeight) / -this.r.lpx;
  }

  toScene(qx, qy) {
    return apply3(this.u, qx, qy);
  }

  fromScene(x, y) {
    return apply3(invert3(this.u), x, y);
  }

  pan(dx, dy) {
    this.put(mul3(this.u, shift3(-dx, -dy)));
  }

  /** Apply `m` around the limit point and turn the screen, holding (px, py). */
  move(m, turn, px, py) {
    const { r, u, height } = this;
    const [x, y] = this.fromScene(px, py);
    this.put(mul3(mul3(mul3(r.fromW, widen(m)), this.toW), widen(rotation(turn))));
    const now = this.fromScene(px, py);
    this.pan(x - now[0], y - now[1]);
    this.limit(u, height);
    this.normalize();
  }

  /** Zoom and turn the screen itself, holding (px, py), so nothing is stretched. */
  zoomEvenly(px, py, factor, turn) {
    const { u, height } = this;
    const [x, y] = this.fromScene(px, py);
    this.put(mul3(mul3(mul3(u, shift3(x, y)), widen(times(rotation(turn), 1 / factor))), shift3(-x, -y)));
    this.limit(u, height);
    this.normalize();
  }

  /** Go back to an earlier view if a lone picture is now zoomed too far. */
  limit(u, height) {
    const far = (h) => Math.abs(Math.log(h / this.fitHeight));
    if (this.doc?.single && far(this.height) > Math.max(MAX_ALONE, far(height))) this.u = u;
  }

  /** Scale and optionally rotate about a scene point, which stays put. */
  zoomAbout(px, py, factor, turn = 0) {
    const { r } = this;
    if (this.doc?.single) {
      this.zoomEvenly(px, py, factor, turn);
      return;
    }
    if (r.twist || (!r.uneven && !r.tilted)) {
      this.move([1 / factor, 0, 0, 1 / factor], turn, px, py);
      return;
    }
    // The stretch has to keep pace with the zoom for the edges to meet, but
    // any turning along the way is taken back out.
    const n = Math.log(factor) / -r.ls;
    this.move(r.flow.exp(n), turn - r.flow.spin * n, px, py);
  }

  /** Move along the picture's own symmetry; n = 1 looks identical to n = 0. */
  travel(n) {
    const { cx, cy, lpx, lpy, twist, flow } = this.r;
    if (twist) this.move(times(rotation(n * lpy), Math.exp(n * lpx)), 0, cx, cy);
    else if (this.doc?.single) this.zoomEvenly(cx, cy, Math.exp(-n * lpx), 0);
    else {
      // Turn the screen, but as seen at the limit point: in perspective only
      // that ends on the half turn which `normalize` folds away.
      const { m } = this.middle;
      const turn = mul(mul(m, rotation(flow.halfTurn * n)), invert(m));
      this.move(mul(flow.exp(n), turn), 0, cx, cy);
    }
  }

  centerOnLimit() {
    const [x, y] = this.fromScene(this.r.cx, this.r.cy);
    this.pan(-x, -y);
  }

  normalize() {
    const alone = !!this.doc?.single;
    const changed = alone !== this.alone;
    this.alone = alone;
    if (!alone) this.foldBack();
    // A stretched copy stretches the view on the way in; a lone picture has no use for that, and
    // after an even zoom of one, the layer it comes back to starts square too.
    if (changed) this.square();
  }

  foldBack() {
    const { r } = this;
    // The epsilon keeps a view sitting exactly on the boundary from flapping.
    const n = Math.floor(Math.log(this.height / this.fitHeight) / -r.lpx + 1e-9);
    if (n === 0 || !Number.isFinite(n)) return;
    this.put(mul3(this.fold(n), this.u));
    this.layer += n;
  }

  /** What takes scene points to where they are once the view is n layers in. */
  fold(n) {
    const { r } = this;
    const fold = r.twist ? times(rotation(-n * r.lpy), Math.exp(-n * r.lpx)) : r.flow.power(-n);
    return mul3(mul3(r.fromW, widen(fold)), r.toW);
  }

  /** Note what a screen point shows, for `find` to look up later. */
  mark(qx, qy) {
    return { at: this.toScene(qx, qy), layer: this.layer };
  }

  /** Where a marked point is on screen now. */
  find({ at, layer }) {
    return this.fromScene(...apply3(this.fold(this.layer - layer), ...at));
  }

  /**
   * How far a screen point is from the limit point, in units that shrink by
   * the same factor with every layer whichever way the point lies.
   */
  spread(qx, qy) {
    const { r } = this;
    const [x, y] = apply3(this.toW, qx, qy);
    const d = Math.hypot(x, y);
    if (r.twist || !r.uneven || d < 1e-9) return d;
    return r.flow.radius * Math.exp(r.ls * r.flow.time(x, y));
  }

  /**
   * Address of a screen point: its w on layer `base`, as `rel`, and `m`, which
   * turns small steps on screen into steps there. `near` picks the branch of
   * the angle closest to a previous one, so a stroke can circle the limit point
   * without jumping layers. Returns null on the limit point.
   */
  locate(qx, qy, near = null) {
    const { r } = this;
    const { flow, ls, gx, gy } = r;
    const w = this.toW;
    const [dx, dy] = apply3(w, qx, qy);
    const step = slope3(w, qx, qy);
    const d = Math.hypot(dx, dy);
    if (!(d > 1e-9 && d < Infinity)) return null;
    let arg = Math.atan2(dy, dx);
    if (near !== null) arg += TAU * Math.round((near - arg) / TAU);
    if (!r.twist) {
      const t = r.uneven ? flow.time(dx, dy) : Math.log(d / flow.radius) / ls;
      return { arg, t, base: 0, ...this.folded([dx, dy], step) };
    }
    const lx = Math.log(d);
    const wx = gx * lx - gy * arg;
    const wy = gx * arg + gy * lx;
    // t layers in along the flow, starting at angle phi on the unit ellipse.
    const t = (wx - Math.log(flow.radius)) / ls;
    const base = Math.floor(t);
    const phi = wy - flow.spin * t - flow.halfTurn * base;
    const e = mul(flow.exp(t - base), flow.circle);
    const rel = apply(e, Math.cos(phi), Math.sin(phi));
    const round = apply(e, -Math.sin(phi), Math.cos(phi));
    const along = apply(flow.matrix, ...rel).map((v, i) => (v - flow.spin * round[i]) / ls);
    const m = mul(
      mul([along[0], round[0], along[1], round[1]], [gx, -gy, gy, gx]),
      mul(times([dx, dy, -dy, dx], 1 / (d * d)), step),
    );
    return { arg, t, base, ...this.folded(rel, m) };
  }

  folded(rel, m) {
    const at = this.r.reflect(...rel);
    const fx = at[0] === rel[0] ? 1 : -1;
    const fy = at[1] === rel[1] ? 1 : -1;
    return { rel: at, m: [m[0] * fx, m[1] * fx, m[2] * fy, m[3] * fy] };
  }

  /**
   * Where a located point falls on layer k. `m` maps small steps on screen to
   * steps on the layer; `scale` and `turn` sum it up as a mean scale and a
   * rotation, and `ex`, `ey` are the reach of a round mark one pixel in radius.
   */
  onLayer(loc, k) {
    const { r } = this;
    const step = r.flow.power(loc.base - k);
    const [wx, wy] = apply(step, ...loc.rel);
    const flat = mul(step, loc.m);
    const at = r.unwrap(wx, wy);
    if (!at) return { x: 1e9, y: 1e9, m: flat, scale: Infinity, turn: 0, ex: Infinity, ey: Infinity, solid: 1 };
    const m = r.tilted ? mul(slope3(r.unwrapping(), wx, wy), flat) : flat;
    return {
      x: at[0],
      y: at[1],
      m,
      scale: Math.sqrt(Math.abs(det(m))),
      turn: turnOf(m),
      ex: Math.hypot(m[0], m[1]),
      ey: Math.hypot(m[2], m[3]),
      solid: this.solid(Math.sqrt(Math.abs(det(flat)))),
    };
  }

  /**
   * How solid paint in front of the centre is on a layer seen at this scale.
   * It has to thin out as the view passes through, or the next larger picture
   * would hide everything. The shader does the same sum.
   */
  solid(scale) {
    return 1 - smoothstep(0.35, 1, Math.log(scale * this.fitHeight) / this.r.ls);
  }

  /** Screen position of a point of layer k: the inverse of locate + onLayer. */
  fromLayer(x, y, k) {
    const { r } = this;
    const { cx, cy, gx, gy, g2 } = r;
    const w = r.wrap(x, y);
    if (!r.twist) return apply3(invert3(this.toW), ...apply(r.flow.power(k), ...w));
    if (Math.hypot(...w) < 1e-12) return this.fromScene(cx, cy);
    const [wx, wy] = r.toLog(...w);
    const lx = wx + k * r.ls;
    const ly = wy + k * r.turn;
    const m = Math.exp((lx * gx + ly * gy) / g2);
    const ph = (ly * gx - lx * gy) / g2;
    return this.fromScene(cx + m * Math.cos(ph), cy + m * Math.sin(ph));
  }

  /**
   * Deepest layer whose picture could still touch a mark there. `share` is the
   * mark's radius relative to its distance from the limit point.
   */
  deepest(loc, share = 0) {
    return Math.floor(loc.t - Math.log(1 - Math.min(0.9, share)) / this.r.flow.slowest);
  }

  /** Radius of a round mark relative to its distance from the limit point. */
  share(loc, radius) {
    const { uncircle } = this.r.flow;
    return (radius * norm(mul(uncircle, loc.m))) / Math.hypot(...apply(uncircle, ...loc.rel));
  }

  /**
   * Innermost layer that shows at the point, or null. A copy that hangs over
   * the edge of the picture is cut off there, so all layers around it have to
   * contain the point as well.
   */
  innermost(loc) {
    const last = this.deepest(loc);
    const first = last - Math.min(MAX_LAYERS, this.r.slack + 3);
    let found = null;
    for (let k = last; k > first || (found === null && k > last - MAX_LAYERS); k--) {
      const p = this.onLayer(loc, k);
      if (!this.r.contains(p.x, p.y)) found = null;
      else found ??= k;
    }
    return found;
  }
}
