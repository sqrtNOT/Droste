/**
 * Continuous powers of a 2 x 2 matrix.
 *
 * One step of nesting multiplies by a matrix A. To zoom smoothly there has to
 * be something halfway to A, so A is written as
 *
 *     A = sign * exp(L),   sign = 1 or -1
 *
 * and "t layers deeper" is exp(tL). The sign is needed because a stretched
 * picture turned upside down has no real logarithm; the half turn is then
 * made by turning the screen instead.
 *
 * Matrices are [a, b, c, d] for the rows (a b), (c d).
 */

export const IDENTITY = [1, 0, 0, 1];

export const mul = (m, n) => [
  m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3],
  m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3],
];
export const apply = (m, x, y) => [m[0] * x + m[1] * y, m[2] * x + m[3] * y];
export const det = (m) => m[0] * m[3] - m[1] * m[2];
export const invert = (m) => {
  const d = det(m);
  return [m[3] / d, -m[1] / d, -m[2] / d, m[0] / d];
};
export const times = (m, k) => m.map((v) => v * k);
export const rotation = (angle) => {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return [c, -s, s, c];
};
/** Rotation contained in a matrix, ignoring how it stretches. */
export const turnOf = (m) => Math.atan2(m[2] - m[1], m[0] + m[3]);

/** The most a matrix lengthens any vector. */
export function norm(m) {
  const s = (m[0] ** 2 + m[1] ** 2 + m[2] ** 2 + m[3] ** 2) / 2;
  return Math.sqrt(s + Math.sqrt(Math.max(0, s * s - det(m) ** 2)));
}

// ---- projective maps: 3 x 3, listed by rows, acting on (x, y, 1) ------------

export const mul3 = (m, n) => [0, 3, 6].flatMap((r) => [0, 1, 2].map(
  (c) => m[r] * n[c] + m[r + 1] * n[c + 3] + m[r + 2] * n[c + 6],
));
export const shift3 = (x, y) => [1, 0, x, 0, 1, y, 0, 0, 1];
export const widen = (m) => [m[0], m[1], 0, m[2], m[3], 0, 0, 0, 1];
export const apply3 = (m, x, y) => {
  const w = m[6] * x + m[7] * y + m[8];
  return [(m[0] * x + m[1] * y + m[2]) / w, (m[3] * x + m[4] * y + m[5]) / w];
};
export function invert3([a, b, c, d, e, f, g, h, i]) {
  const m = [e * i - f * h, c * h - b * i, b * f - c * e, f * g - d * i, a * i - c * g, c * d - a * f, d * h - e * g, b * g - a * h, a * e - b * d];
  const k = 1 / (a * m[0] + b * m[3] + c * m[6]);
  return m.map((v) => v * k);
}
/** How a projective map stretches things right around a point. */
export function slope3(m, x, y) {
  const w = m[6] * x + m[7] * y + m[8];
  const [u, v] = apply3(m, x, y);
  return [(m[0] - u * m[6]) / w, (m[1] - u * m[7]) / w, (m[3] - v * m[6]) / w, (m[4] - v * m[7]) / w];
}

/** The map taking the unit square to a convex quad, or null if it is not one. */
export function toQuad([[x0, y0], [x1, y1], [x2, y2], [x3, y3]]) {
  const px = x0 - x1 + x2 - x3;
  const py = y0 - y1 + y2 - y3;
  const ax = x1 - x2;
  const ay = y1 - y2;
  const bx = x3 - x2;
  const by = y3 - y2;
  const area = ax * by - bx * ay;
  const g = (px * by - py * bx) / area;
  const h = (ax * py - ay * px) / area;
  if (!(area < -1e-6 && Math.min(1 + g, 1 + h, 1 + g + h) > 0.005)) return null;
  return [x1 - x0 + g * x1, x3 - x0 + h * x3, x0, y1 - y0 + g * y1, y3 - y0 + h * y3, y0, g, h, 1];
}

const MAX_EXPONENT = 600;
const safeExp = (x) => Math.exp(Math.min(MAX_EXPONENT, x));

export class Flow {
  /** Powers of `a` must shrink to nothing. `hint` picks which way half turns go. */
  constructor(a, hint = 1) {
    const half = (a[0] + a[3]) / 2;
    const disc = half * half - det(a);
    this.rate = Math.log(det(a)) / 2; // log of the mean scale per layer
    this.spin = 0; // turning per layer inside exp(L)
    this.halfTurn = 0; // turning per layer made by the sign
    const rest = [a[0] - half, a[1], a[2], a[3] - half];
    if (disc < 0) {
      // Complex eigenvalues: a spiral, possibly along ellipses.
      const q = Math.sqrt(-disc);
      let phi = Math.atan2(q, half);
      const way = rest[2] - rest[1] >= 0 ? 1 : -1;
      if (phi > Math.PI / 2) {
        phi -= Math.PI;
        this.halfTurn = way * Math.PI;
      }
      this.n = times(rest, phi / q);
      this.spin = way * phi;
    } else {
      // Real eigenvalues: separate rates along two axes.
      if (half < 0) this.halfTurn = hint < 0 ? -Math.PI : Math.PI;
      const q = Math.sqrt(disc);
      const m = Math.abs(half);
      const k = q / m > 1e-6 ? Math.log((m + q) / (m - q)) / (2 * q) : 1 / m;
      this.n = times(rest, half < 0 ? -k : k);
    }
    this.sign = this.halfTurn ? -1 : 1;
    this.n2 = -det(this.n); // n squared is this multiple of the identity
    this.matrix = [this.rate + this.n[0], this.n[1], this.n[2], this.rate + this.n[3]];
    this.measure();
  }

  /** exp(tL) */
  exp(t) {
    const { rate, n, n2 } = this;
    let c;
    let s;
    if (n2 > 1e-14) {
      const q = Math.sqrt(n2);
      const up = safeExp((rate + q) * t);
      const down = safeExp((rate - q) * t);
      c = (up + down) / 2;
      s = (up - down) / (2 * q);
    } else {
      const m = safeExp(rate * t);
      const q = Math.sqrt(Math.max(0, -n2));
      c = m * Math.cos(q * t);
      s = q > 1e-7 ? (m * Math.sin(q * t)) / q : m * t;
    }
    return [c + s * n[0], s * n[1], s * n[2], c + s * n[3]];
  }

  /** A to a whole power. */
  power(k) {
    const m = this.exp(k);
    return this.sign < 0 && k % 2 !== 0 ? times(m, -1) : m;
  }

  /**
   * Find a quadratic form g whose level ellipses shrink steadily under the
   * flow: the solution of  L'g + gL = -1. Any point can then be described by
   * how long the flow took to carry it in from the unit ellipse.
   */
  measure() {
    const l = this.matrix;
    const tr = l[0] + l[3];
    const d = det(l);
    const m = [l[0] - tr, l[1], l[2], l[3] - tr];
    const k = -1 / (2 * tr * d);
    this.g = [
      k * (d + m[0] ** 2 + m[2] ** 2), k * (m[0] * m[1] + m[2] * m[3]),
      k * (m[0] * m[1] + m[2] * m[3]), k * (d + m[1] ** 2 + m[3] ** 2),
    ];
    this.loss = 1;
    this.finish();
  }

  /** Rescale the unit ellipse so that it just encloses these points. */
  enclose(points) {
    const far = Math.max(...points.map(([x, y]) => this.size2(x, y)));
    this.g = times(this.g, 1 / far);
    this.loss /= far;
    this.finish();
  }

  finish() {
    // The ellipse is the image of the unit circle under g^(-1/2).
    const inv = invert(this.g);
    const root = Math.sqrt(det(inv));
    const k = 1 / Math.sqrt(inv[0] + inv[3] + 2 * root);
    this.circle = [k * (inv[0] + root), k * inv[1], k * inv[2], k * (inv[3] + root)];
    this.uncircle = invert(this.circle);
    this.radius = Math.sqrt(root); // of the circle with the same area
    // Slowest and fastest that log size can fall per layer.
    const mean = (this.g[0] + this.g[3]) / 2;
    const spread = Math.sqrt(Math.max(0, mean ** 2 - det(this.g)));
    this.slowest = this.loss / (2 * (mean + spread));
    this.fastest = this.loss / (2 * (mean - spread));
  }

  size2(x, y) {
    const { g } = this;
    return g[0] * x * x + 2 * g[1] * x * y + g[3] * y * y;
  }

  /** Layers the flow needs to carry a point in from the unit ellipse. */
  time(x, y) {
    let t = 0;
    const cap = 20 / this.fastest;
    for (let i = 0; i < 200; i++) {
      const [vx, vy] = apply(this.exp(-t), x, y);
      const s = this.size2(vx, vy);
      const step = -Math.log(s) / 2 / ((this.loss * (vx * vx + vy * vy)) / (2 * s));
      t += Math.min(cap, Math.max(-cap, step));
      if (Math.abs(step) < 1e-13 * (1 + Math.abs(t))) break;
    }
    return t;
  }
}
