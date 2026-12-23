/**
 * Turns raw pointer samples into evenly spaced brush dabs.
 *
 * The pointer pulls a smoothed point along behind it, the smoothed points are
 * joined with quadratic curves through their midpoints, and dabs are laid along
 * the curve at a spacing tied to the current dab size.
 */

/** Small repeatable random source. */
export function random(seed) {
  let s = seed % 2147483647 || 1;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}

const lerp = (a, b, t) => a + (b - a) * t;

export class StrokePath {
  /** `scaleAt(x, y)` lets the brush change size from place to place. */
  constructor(brush, { fakePressure = false, seed = 1, scaleAt = () => 1 } = {}) {
    this.brush = brush;
    this.scaleAt = scaleAt;
    this.fakePressure = fakePressure;
    this.rnd = random(seed);
    this.last = null;
  }

  start(x, y, pressure, time) {
    const p = this.fakePressure ? 0.45 : pressure;
    this.target = { x, y, p };
    this.at = { x, y, p };
    this.last = { x, y, p };
    this.mid = { x, y, p };
    this.time = time;
    this.moved = time;
    this.gap = 0;
    this.direction = null;
    return [];
  }

  /** Feed a pointer sample; returns the dabs it completes. */
  move(x, y, pressure, time) {
    if (this.fakePressure) {
      // A mouse has no pressure, so a quick stroke is a light one.
      const speed = Math.hypot(x - this.target.x, y - this.target.y) / Math.max(1, time - this.moved);
      const wanted = Math.min(1, Math.max(0.3, 1.1 - speed * 0.3));
      pressure = lerp(this.target.p, wanted, 0.18);
    }
    this.moved = time;
    this.target = { x, y, p: pressure };
    return this.tick(time);
  }

  /** Let the smoothed point catch up; call once a frame while drawing. */
  tick(time) {
    const lag = (this.brush.smoothing || 0) * 140;
    const t = lag > 0 ? 1 - Math.exp(-Math.max(0, time - this.time) / lag) : 1;
    this.time = time;
    const next = {
      x: lerp(this.at.x, this.target.x, t),
      y: lerp(this.at.y, this.target.y, t),
      p: lerp(this.at.p, this.target.p, t),
    };
    if (Math.hypot(next.x - this.last.x, next.y - this.last.y) < 0.4) {
      this.at = next;
      return [];
    }
    return this.curveTo(next);
  }

  /** Finish at the pointer. A stroke that never moved leaves one dab. */
  end() {
    const dabs = this.curveTo(this.target);
    dabs.push(...this.walk(this.mid, this.mid, this.target));
    if (this.direction === null) {
      const p = this.fakePressure ? 1 : this.target.p;
      return [this.dab({ ...this.target, p }, 0)];
    }
    return dabs;
  }

  curveTo(next) {
    const middle = {
      x: (this.last.x + next.x) / 2,
      y: (this.last.y + next.y) / 2,
      p: (this.last.p + next.p) / 2,
    };
    const dabs = this.walk(this.mid, this.last, middle);
    this.mid = middle;
    this.last = next;
    this.at = next;
    return dabs;
  }

  walk(a, b, c) {
    const length = Math.hypot(b.x - a.x, b.y - a.y) + Math.hypot(c.x - b.x, c.y - b.y);
    if (length < 1e-6) return [];
    const steps = Math.max(1, Math.ceil(length / 1.5));
    const dabs = [];
    let from = a;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const mix = (key) => lerp(lerp(a[key], b[key], t), lerp(b[key], c[key], t), t);
      const to = { x: mix('x'), y: mix('y'), p: mix('p') };
      const d = Math.hypot(to.x - from.x, to.y - from.y);
      if (d > 1e-9) this.direction = Math.atan2(to.y - from.y, to.x - from.x);
      let done = 0;
      while (this.gap <= d - done) {
        done += this.gap;
        const s = d > 0 ? done / d : 1;
        const at = { x: lerp(from.x, to.x, s), y: lerp(from.y, to.y, s), p: lerp(from.p, to.p, s) };
        dabs.push(this.dab(at, this.direction ?? 0));
        this.gap = Math.max(0.6 * this.scaleAt(at.x, at.y), this.brush.spacing * this.sizeAt(at));
      }
      this.gap -= d - done;
      from = to;
    }
    return dabs;
  }

  sizeAt({ x, y, p }) {
    return this.brush.size * this.scaleAt(x, y) * (this.brush.pressureSize ? 0.12 + 0.88 * p : 1);
  }

  dab({ x, y, p }, direction) {
    const b = this.brush;
    const { rnd } = this;
    const spread = (b.scatter || 0) * b.size * this.scaleAt(x, y);
    const turn = rnd() * Math.PI * 2;
    const far = Math.sqrt(rnd()) * spread;
    return {
      x: x + Math.cos(turn) * far,
      y: y + Math.sin(turn) * far,
      size: Math.max(0.5 * this.scaleAt(x, y), this.sizeAt({ x, y, p }) * (1 - (b.sizeJitter || 0) * rnd())),
      alpha: (b.flow ?? 1) * (b.pressureFlow ? 0.08 + 0.92 * p * p : 1),
      angle: (b.follow ? direction : (b.angle || 0)) + (b.angleJitter || 0) * (rnd() - 0.5) * Math.PI * 2,
      tone: (rnd() - 0.5) * 2 * (b.toneJitter || 0),
    };
  }
}
