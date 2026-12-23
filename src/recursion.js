/**
 * Geometry of a self-containing picture.
 *
 * Base coordinates: the picture is a rectangle centred on the origin, one unit
 * tall and `aspect` units wide, y pointing down. Points are complex numbers.
 *
 * The copy of the picture inside the picture is placed by a similarity
 *
 *     T(z) = f + a z,      a = s e^{i theta},  s < 1
 *
 * T has one fixed point, c = f / (1 - a): the limit point every zoom falls
 * into. Layer k is the picture after k applications of T, so a point z of the
 * scene has layer-k coordinates
 *
 *     u_k = c + (z - c) a^{-k}
 *
 * Taking logs about c turns "one layer deeper" into a translation by log a.
 * That makes infinite zoom a matter of wrapping, and it makes the Escher twist
 * a single complex multiplication by
 *
 *     gamma = 1 + m log(a) / (2 pi i)
 *
 * which sends one full turn (2 pi i) to one full turn plus m layers.
 */

const TAU = Math.PI * 2;

export const MIN_SCALE = 0.03;
export const MAX_SCALE = 0.92;
/** Hard limit on layers considered per pixel; matches the shader's loop. */
export const MAX_LAYERS = 48;

export class Recursion {
  constructor(params = {}) {
    this.aspect = 4 / 3;
    this.fx = 0;
    this.fy = 0;
    this.scale = 0.5;
    this.angle = 0;
    this.twist = 0;
    this.set(params);
  }

  /** Change any of aspect, fx, fy, scale, angle, twist and refresh the rest. */
  set(params) {
    Object.assign(this, params);
    this.scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, this.scale));
    this.angle = Math.atan2(Math.sin(this.angle), Math.cos(this.angle));
    this.fx = Math.min(this.aspect / 2, Math.max(-this.aspect / 2, this.fx));
    this.fy = Math.min(0.5, Math.max(-0.5, this.fy));

    const { scale: s, angle: th, fx, fy, aspect } = this;
    this.ar = s * Math.cos(th);
    this.ai = s * Math.sin(th);
    this.iar = Math.cos(th) / s;
    this.iai = -Math.sin(th) / s;
    this.ls = Math.log(s);

    const den = (1 - this.ar) ** 2 + this.ai ** 2;
    this.cx = (fx * (1 - this.ar) - fy * this.ai) / den;
    this.cy = (fx * this.ai + fy * (1 - this.ar)) / den;

    // Twist, and the self-similarity ratio of the twisted plane: log(a)/gamma.
    this.gx = 1 + (this.twist * th) / TAU;
    this.gy = (-this.twist * this.ls) / TAU;
    this.g2 = this.gx ** 2 + this.gy ** 2;
    this.lpx = (this.ls * this.gx + th * this.gy) / this.g2;
    this.lpy = (th * this.gx - this.ls * this.gy) / this.g2;

    // Farthest corner and nearest edge, seen from the limit point.
    this.rMax = Math.hypot(aspect / 2 + Math.abs(this.cx), 0.5 + Math.abs(this.cy));
    const rMin = Math.min(aspect / 2 - Math.abs(this.cx), 0.5 - Math.abs(this.cy));
    // How many layers can contain a point before one is guaranteed to show it.
    this.slack = rMin > 0
      ? Math.min(30, Math.ceil(Math.log(this.rMax / rMin) / -this.ls))
      : 30;
    return this;
  }

  /** The user-editable values, for saving and undo. */
  params() {
    const { fx, fy, scale, angle, twist } = this;
    return { fx, fy, scale, angle, twist };
  }

  contains(x, y, margin = 0) {
    return Math.abs(x) <= this.aspect / 2 + margin && Math.abs(y) <= 0.5 + margin;
  }

  /** Corners of the copy `depth` layers in, in base coordinates. */
  frameCorners(depth = 1) {
    const w = this.aspect / 2;
    let corners = [[-w, -0.5], [w, -0.5], [w, 0.5], [-w, 0.5]];
    for (let i = 0; i < depth; i++) {
      corners = corners.map(([x, y]) => [
        this.fx + x * this.ar - y * this.ai,
        this.fy + x * this.ai + y * this.ar,
      ]);
    }
    return corners;
  }

  /** Is the point covered by the copy `depth` layers in? */
  inFrame(x, y, depth = 1, margin = 0) {
    const { cx, cy, scale, angle } = this;
    const m = scale ** -depth;
    const c = m * Math.cos(-depth * angle);
    const s = m * Math.sin(-depth * angle);
    const dx = x - cx;
    const dy = y - cy;
    return this.contains(cx + dx * c - dy * s, cy + dx * s + dy * c, margin);
  }
}

/**
 * Maps screen pixels (measured from the viewport centre) to the scene plane:
 * p = v0 + v1 q. Because the scene repeats under scaling by exp(lp), the view
 * is folded back into one period after every change and never runs out of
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
    const k = was / this.fitHeight;
    this.v1x *= k;
    this.v1y *= k;
    this.normalize();
  }

  /** Smallest on-screen height of the outer picture before the view folds. */
  get fitHeight() {
    return 0.94 * Math.min(this.h, this.w / this.r.aspect);
  }

  reset() {
    this.v0x = 0;
    this.v0y = 0;
    this.v1x = 1 / this.fitHeight;
    this.v1y = 0;
    this.layer = 0;
  }

  /** Continuous depth in layers; grows by 1 each time the picture repeats. */
  get depth() {
    const height = 1 / Math.hypot(this.v1x, this.v1y);
    return this.layer + Math.log(height / this.fitHeight) / -this.r.lpx;
  }

  toScene(qx, qy) {
    return [
      this.v0x + this.v1x * qx - this.v1y * qy,
      this.v0y + this.v1x * qy + this.v1y * qx,
    ];
  }

  fromScene(x, y) {
    const dx = x - this.v0x;
    const dy = y - this.v0y;
    const m = this.v1x ** 2 + this.v1y ** 2;
    return [(dx * this.v1x + dy * this.v1y) / m, (dy * this.v1x - dx * this.v1y) / m];
  }

  pan(dx, dy) {
    this.v0x -= this.v1x * dx - this.v1y * dy;
    this.v0y -= this.v1x * dy + this.v1y * dx;
  }

  /** Scale and optionally rotate about a scene point, which stays put. */
  zoomAbout(px, py, factor, turn = 0) {
    const fr = Math.cos(turn) / factor;
    const fi = Math.sin(turn) / factor;
    const dx = this.v0x - px;
    const dy = this.v0y - py;
    this.v0x = px + dx * fr - dy * fi;
    this.v0y = py + dx * fi + dy * fr;
    const { v1x, v1y } = this;
    this.v1x = v1x * fr - v1y * fi;
    this.v1y = v1x * fi + v1y * fr;
    this.normalize();
  }

  /** Move along the picture's own symmetry; n = 1 looks identical to n = 0. */
  travel(n) {
    const { cx, cy, lpx, lpy } = this.r;
    this.zoomAbout(cx, cy, Math.exp(-n * lpx), n * lpy);
  }

  centerOnLimit() {
    this.v0x = this.r.cx;
    this.v0y = this.r.cy;
  }

  normalize() {
    const { cx, cy, lpx, lpy } = this.r;
    const height = 1 / Math.hypot(this.v1x, this.v1y);
    // The epsilon keeps a view sitting exactly on the boundary from flapping.
    const n = Math.floor(Math.log(height / this.fitHeight) / -lpx + 1e-9);
    if (n === 0 || !Number.isFinite(n)) return;
    const m = Math.exp(-n * lpx);
    const fr = m * Math.cos(-n * lpy);
    const fi = m * Math.sin(-n * lpy);
    const dx = this.v0x - cx;
    const dy = this.v0y - cy;
    this.v0x = cx + dx * fr - dy * fi;
    this.v0y = cy + dx * fi + dy * fr;
    const { v1x, v1y } = this;
    this.v1x = v1x * fr - v1y * fi;
    this.v1y = v1x * fi + v1y * fr;
    this.layer += n;
  }

  /**
   * Log-space address of a screen point. `near` picks the branch of the angle
   * closest to a previous one, so a stroke can circle the limit point without
   * jumping layers. Returns null exactly on the limit point.
   */
  locate(qx, qy, near = null) {
    const { cx, cy, gx, gy, g2 } = this.r;
    const dx = this.v0x - cx + this.v1x * qx - this.v1y * qy;
    const dy = this.v0y - cy + this.v1x * qy + this.v1y * qx;
    const d = Math.hypot(dx, dy);
    if (!(d > 1e-150)) return null;
    let arg = Math.atan2(dy, dx);
    if (near !== null) arg += TAU * Math.round((near - arg) / TAU);
    const lx = Math.log(d);
    return {
      wx: gx * lx - gy * arg,
      wy: gx * arg + gy * lx,
      arg,
      // Base units per screen pixel, per unit of distance from the limit point.
      unit: (Math.sqrt(g2) * Math.hypot(this.v1x, this.v1y)) / d,
    };
  }

  /**
   * Where a located point falls on layer k. `scale` and `turn` describe how a
   * small mark drawn on screen there must be scaled and rotated to match.
   */
  onLayer(loc, k) {
    const { r } = this;
    const dist = Math.exp(loc.wx - k * r.ls);
    const ph = loc.wy - k * r.angle;
    return {
      x: r.cx + dist * Math.cos(ph),
      y: r.cy + dist * Math.sin(ph),
      dist,
      scale: loc.unit * dist,
      turn: Math.atan2(r.gy, r.gx) + ph - loc.arg + Math.atan2(this.v1y, this.v1x),
    };
  }

  /** Screen position of a point of layer k: the inverse of locate + onLayer. */
  fromLayer(x, y, k) {
    const { cx, cy, ls, angle, gx, gy, g2 } = this.r;
    const lx = Math.log(Math.max(1e-12, Math.hypot(x - cx, y - cy))) + k * ls;
    const ly = Math.atan2(y - cy, x - cx) + k * angle;
    const m = Math.exp((lx * gx + ly * gy) / g2);
    const ph = (ly * gx - lx * gy) / g2;
    return this.fromScene(cx + m * Math.cos(ph), cy + m * Math.sin(ph));
  }

  /** Deepest layer whose picture could still contain the point. */
  deepest(loc, reach = this.r.rMax) {
    return Math.floor((Math.log(reach) - loc.wx) / -this.r.ls);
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
