/**
 * Geometry of a self-containing picture.
 *
 * Base coordinates: the picture is a rectangle centred on the origin, one unit
 * tall and `aspect` units wide, y pointing down.
 *
 * The copy of the picture inside the picture is placed by
 *
 *     T(z) = f + A z,      A = rotation(angle) * diag(sx, sy)
 *
 * so it may be stretched as well as shrunk. T has one fixed point c: the limit
 * point every zoom falls into. Layer k is the picture after k applications of
 * T, so a point z of the scene has layer-k coordinates
 *
 *     u_k = c + A^-k (z - c)
 *
 * Without a twist the scene is flat: it is layer 0 itself, and zooming follows
 * the continuous powers of A (see flow.js). If the copy is stretched, so is the
 * view on the way from one layer to the next, and it arrives with the edges of
 * the copy exactly where the edges of the picture were.
 *
 * With a twist the scene is a complex plane, and the picture is reached through
 * log space. There "one layer deeper" is a translation by a = rate + i turn,
 * and the Escher twist is a single complex multiplication by
 *
 *     gamma = 1 + m a / (2 pi i)
 *
 * which sends one full turn (2 pi i) to one full turn plus m layers.
 */

import { Flow, IDENTITY, apply, det, invert, mul, norm, rotation, times, turnOf } from './flow.js';

const TAU = Math.PI * 2;

export const MIN_SCALE = 0.03;
export const MAX_SCALE = 0.97;
/** The copy's mean scale stays below this, or layers would never thin out. */
const MAX_MEAN = 0.92;
/** Hard limit on layers considered per pixel; matches the shader's loop. */
export const MAX_LAYERS = 48;
const MAX_SLACK = MAX_LAYERS - 7;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export class Recursion {
  constructor(params = {}) {
    this.aspect = 4 / 3;
    this.fx = 0;
    this.fy = 0;
    this.sx = 0.5;
    this.sy = 0.5;
    this.angle = 0;
    this.twist = 0;
    this.set(params);
  }

  /**
   * Change any of aspect, fx, fy, sx, sy, angle, twist and refresh the rest.
   * `scale` sets the width and height of the copy together.
   */
  set({ scale, ...params }) {
    if (scale !== undefined) {
      this.sx = scale;
      this.sy = scale;
    }
    Object.assign(this, params);
    this.sx = clamp(this.sx, MIN_SCALE, MAX_SCALE);
    this.sy = clamp(this.sy, MIN_SCALE, MAX_SCALE);
    if (this.sx * this.sy > MAX_MEAN ** 2) {
      if (this.stretched) this.sy = MAX_MEAN ** 2 / this.sx;
      else this.sx = this.sy = MAX_MEAN;
    }
    this.angle = Math.atan2(Math.sin(this.angle), Math.cos(this.angle));
    this.fx = clamp(this.fx, -this.aspect / 2, this.aspect / 2);
    this.fy = clamp(this.fy, -0.5, 0.5);

    const { sx, sy, angle, fx, fy, aspect } = this;
    this.a = mul(rotation(angle), [sx, 0, 0, sy]);
    [this.cx, this.cy] = apply(invert([1 - this.a[0], -this.a[1], -this.a[2], 1 - this.a[3]]), fx, fy);
    this.flow = new Flow(this.a, angle);
    const w = aspect / 2;
    this.flow.enclose([[-w, -0.5], [w, -0.5], [w, 0.5], [-w, 0.5]].map(([x, y]) => [x - this.cx, y - this.cy]));
    this.ls = this.flow.rate;
    this.turn = this.flow.spin + this.flow.halfTurn;

    // Twist, and the self-similarity ratio of the twisted plane: a / gamma.
    this.gx = 1 + (this.twist * this.turn) / TAU;
    this.gy = (-this.twist * this.ls) / TAU;
    this.g2 = this.gx ** 2 + this.gy ** 2;
    this.lpx = (this.ls * this.gx + this.turn * this.gy) / this.g2;
    this.lpy = (this.turn * this.gx - this.ls * this.gy) / this.g2;
    this.slack = this.findSlack();
    return this;
  }

  get stretched() {
    return Math.abs(this.sx - this.sy) > 1e-9;
  }

  /** Mean scale of the copy. */
  get scale() {
    return Math.sqrt(this.sx * this.sy);
  }

  /** How many layers can miss a point before one is guaranteed to show it. */
  findSlack() {
    if (!this.contains(this.cx, this.cy, -1e-4)) return MAX_SLACK;
    let most = 0;
    for (let i = 0; i < 72; i++) {
      const t = (i / 72) * TAU;
      let p = apply(this.flow.circle, Math.cos(t), Math.sin(t));
      for (let j = 0; j < MAX_SLACK; j++) {
        if (!this.contains(this.cx + p[0], this.cy + p[1])) most = Math.max(most, j + 1);
        p = apply(this.a, ...p);
      }
    }
    return most;
  }

  /** The user-editable values, for saving and undo. */
  params() {
    const { fx, fy, sx, sy, angle, twist } = this;
    return { fx, fy, sx, sy, angle, twist };
  }

  contains(x, y, mx = 0, my = mx) {
    return Math.abs(x) <= this.aspect / 2 + mx + 1e-9 && Math.abs(y) <= 0.5 + my + 1e-9;
  }

  /**
   * Corners of the copy `depth` layers in, in base coordinates. `tuck` moves
   * the edges inward by that distance.
   */
  frameCorners(depth = 1, tuck = 0) {
    const m = this.flow.power(depth);
    const w = Math.max(0, this.aspect / 2 - tuck / Math.hypot(m[0], m[2]));
    const h = Math.max(0, 0.5 - tuck / Math.hypot(m[1], m[3]));
    return [[-w, -h], [w, -h], [w, h], [-w, h]].map(([x, y]) => {
      const p = apply(m, x - this.cx, y - this.cy);
      return [this.cx + p[0], this.cy + p[1]];
    });
  }

  /** Is the point covered by the copy `depth` layers in? */
  inFrame(x, y, depth = 1) {
    const p = apply(this.flow.power(-depth), x - this.cx, y - this.cy);
    return this.contains(this.cx + p[0], this.cy + p[1]);
  }

  /** Log-space position of a point given relative to the limit point. */
  toLog(x, y) {
    const { flow, ls } = this;
    const t = flow.time(x, y);
    const n = apply(mul(flow.uncircle, flow.exp(-t)), x, y);
    return [Math.log(flow.radius) + ls * t, Math.atan2(n[1], n[0]) + flow.spin * t];
  }
}

/**
 * Maps screen pixels (measured from the viewport centre) to the scene plane:
 * p = v0 + m q. Because the scene repeats from layer to layer, the view is
 * folded back into one period after every change and never runs out of
 * floating-point range. `layer` counts the folds.
 */
export class View {
  constructor(recursion) {
    this.r = recursion;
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
    this.m = times(this.m, was / this.fitHeight);
    this.normalize();
  }

  /** Smallest on-screen height of the outer picture before the view folds. */
  get fitHeight() {
    return 0.94 * Math.min(this.h, this.w / this.r.aspect);
  }

  reset() {
    this.v0x = 0;
    this.v0y = 0;
    this.m = times(IDENTITY, 1 / this.fitHeight);
    this.layer = 0;
  }

  /** Undo any stretching of the view, keeping its size and turn. */
  square() {
    this.m = times(rotation(turnOf(this.m)), Math.sqrt(det(this.m)));
  }

  /** On-screen height of the outer picture, averaged over both directions. */
  get height() {
    return 1 / Math.sqrt(det(this.m));
  }

  /** Continuous depth in layers; grows by 1 each time the picture repeats. */
  get depth() {
    return this.layer + Math.log(this.height / this.fitHeight) / -this.r.lpx;
  }

  toScene(qx, qy) {
    const [x, y] = apply(this.m, qx, qy);
    return [this.v0x + x, this.v0y + y];
  }

  fromScene(x, y) {
    return apply(invert(this.m), x - this.v0x, y - this.v0y);
  }

  pan(dx, dy) {
    const [x, y] = apply(this.m, dx, dy);
    this.v0x -= x;
    this.v0y -= y;
  }

  /** Change the view's matrix, holding a scene point where it is on screen. */
  pinned(px, py, m) {
    const [x, y] = apply(m, ...this.fromScene(px, py));
    this.v0x = px - x;
    this.v0y = py - y;
    this.m = m;
    this.normalize();
  }

  /** Scale and optionally rotate about a scene point, which stays put. */
  zoomAbout(px, py, factor, turn = 0) {
    const { r } = this;
    if (r.twist || !r.stretched) {
      this.pinned(px, py, times(mul(this.m, rotation(turn)), 1 / factor));
      return;
    }
    // The stretch has to keep pace with the zoom for the edges to meet, but
    // any turning along the way is taken back out.
    const n = Math.log(factor) / -r.ls;
    this.pinned(px, py, mul(mul(r.flow.exp(n), this.m), rotation(turn - r.flow.spin * n)));
  }

  /** Move along the picture's own symmetry; n = 1 looks identical to n = 0. */
  travel(n) {
    const { cx, cy, lpx, lpy, twist, flow } = this.r;
    const m = twist
      ? mul(times(rotation(n * lpy), Math.exp(n * lpx)), this.m)
      : mul(mul(flow.exp(n), this.m), rotation(flow.halfTurn * n));
    this.pinned(cx, cy, m);
  }

  centerOnLimit() {
    this.v0x = this.r.cx;
    this.v0y = this.r.cy;
  }

  normalize() {
    const { cx, cy, lpx, lpy, twist, flow } = this.r;
    // The epsilon keeps a view sitting exactly on the boundary from flapping.
    const n = Math.floor(Math.log(this.height / this.fitHeight) / -lpx + 1e-9);
    if (n === 0 || !Number.isFinite(n)) return;
    const fold = twist ? times(rotation(-n * lpy), Math.exp(-n * lpx)) : flow.power(-n);
    const [x, y] = apply(fold, this.v0x - cx, this.v0y - cy);
    this.v0x = cx + x;
    this.v0y = cy + y;
    this.m = mul(fold, this.m);
    this.layer += n;
  }

  /**
   * How far a screen point is from the limit point, in units that shrink by
   * the same factor with every layer whichever way the point lies.
   */
  spread(qx, qy) {
    const { r } = this;
    const [x, y] = this.toScene(qx, qy);
    const d = Math.hypot(x - r.cx, y - r.cy);
    if (r.twist || !r.stretched || d < 1e-9) return d;
    return r.flow.radius * Math.exp(r.ls * r.flow.time(x - r.cx, y - r.cy));
  }

  /**
   * Address of a screen point: where it falls on layer `base`, and `m`, which
   * turns small steps on screen into steps on that layer. `near` picks the
   * branch of the angle closest to a previous one, so a stroke can circle the
   * limit point without jumping layers. Returns null on the limit point.
   */
  locate(qx, qy, near = null) {
    const { r } = this;
    const { flow, ls, gx, gy } = r;
    const [sx, sy] = this.toScene(qx, qy);
    const dx = sx - r.cx;
    const dy = sy - r.cy;
    const d = Math.hypot(dx, dy);
    if (!(d > 1e-9)) return null;
    let arg = Math.atan2(dy, dx);
    if (near !== null) arg += TAU * Math.round((near - arg) / TAU);
    if (!r.twist) {
      const t = r.stretched ? flow.time(dx, dy) : Math.log(d / flow.radius) / ls;
      return { arg, t, base: 0, rel: [dx, dy], m: this.m };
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
      mul(times([dx, dy, -dy, dx], 1 / (d * d)), this.m),
    );
    return { arg, t, base, rel, m };
  }

  /**
   * Where a located point falls on layer k. `m` maps small steps on screen to
   * steps on the layer; `scale` and `turn` sum it up as a mean scale and a
   * rotation, and `ex`, `ey` are the reach of a round mark one pixel in radius.
   */
  onLayer(loc, k) {
    const { r } = this;
    const step = r.flow.power(loc.base - k);
    const [x, y] = apply(step, ...loc.rel);
    const m = mul(step, loc.m);
    return {
      x: r.cx + x,
      y: r.cy + y,
      m,
      scale: Math.sqrt(det(m)),
      turn: turnOf(m),
      ex: Math.hypot(m[0], m[1]),
      ey: Math.hypot(m[2], m[3]),
    };
  }

  /** Screen position of a point of layer k: the inverse of locate + onLayer. */
  fromLayer(x, y, k) {
    const { r } = this;
    const { cx, cy, gx, gy, g2 } = r;
    if (!r.twist) {
      const p = apply(r.flow.power(k), x - cx, y - cy);
      return this.fromScene(cx + p[0], cy + p[1]);
    }
    if (Math.hypot(x - cx, y - cy) < 1e-12) return this.fromScene(cx, cy);
    const [wx, wy] = r.toLog(x - cx, y - cy);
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

  /** Innermost layer that contains the point, or null. */
  innermost(loc) {
    const last = this.deepest(loc);
    for (let k = last; k > last - MAX_LAYERS; k--) {
      const p = this.onLayer(loc, k);
      if (this.r.contains(p.x, p.y)) return k;
    }
    return null;
  }
}
