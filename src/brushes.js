/** Brush presets, and the small images ("tips") that strokes are made of. */

import { StrokePath, random } from './stroke.js';

const base = {
  tip: 'round', size: 40, hardness: 0.8, opacity: 1, flow: 1, spacing: 0.08, smoothing: 0.25,
  roundness: 1, angle: 0, follow: false, scatter: 0, sizeJitter: 0, angleJitter: 0, toneJitter: 0,
  pressureSize: false, pressureFlow: false,
};

export const PRESETS = [
  { ...base, name: 'Round', pressureSize: true },
  { ...base, name: 'Soft', size: 120, hardness: 0, flow: 0.35, spacing: 0.06, pressureFlow: true },
  { ...base, name: 'Ink', size: 18, hardness: 0.95, smoothing: 0.6, spacing: 0.04, pressureSize: true },
  { ...base, name: 'Pencil', tip: 'grain', size: 9, hardness: 0.6, flow: 0.7, spacing: 0.18, angleJitter: 1, pressureSize: true, pressureFlow: true },
  { ...base, name: 'Bristle', tip: 'bristle', size: 70, flow: 0.55, spacing: 0.03, follow: true, pressureFlow: true },
  { ...base, name: 'Marker', size: 34, hardness: 0.95, opacity: 0.6, spacing: 0.04, roundness: 0.28, angle: -0.7 },
  { ...base, name: 'Spray', tip: 'spray', size: 110, flow: 0.6, spacing: 0.16, angleJitter: 1, sizeJitter: 0.2 },
  { ...base, name: 'Leaves', tip: 'leaf', size: 30, spacing: 0.55, scatter: 1.1, sizeJitter: 0.6, angleJitter: 1, toneJitter: 0.35, smoothing: 0 },
];

/** Settings a preset provides, as opposed to things like its name. */
export const BRUSH_KEYS = Object.keys(base);

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const smooth = (v) => v * v * (3 - 2 * v);

/** Coverage of a tip at (x, y), both from -1 to 1. */
const SHAPES = {
  round: () => () => 1,
  grain: () => {
    const rnd = random(77);
    const n = 24;
    const cells = Array.from({ length: n * n }, () => rnd());
    return (x, y) => {
      const at = (i, j) => cells[((i + n) % n) * n + ((j + n) % n)];
      const u = (x + 1) * 0.5 * n;
      const v = (y + 1) * 0.5 * n;
      const i = Math.floor(u);
      const j = Math.floor(v);
      const mix = (a, b, t) => a + (b - a) * t;
      const value = mix(mix(at(i, j), at(i + 1, j), u - i), mix(at(i, j + 1), at(i + 1, j + 1), u - i), v - j);
      return clamp01((value - 0.38) * 5);
    };
  },
  bristle: () => {
    const rnd = random(5);
    const hairs = Array.from({ length: 34 }, () => ({
      y: rnd() * 1.9 - 0.95, r: 0.012 + rnd() * 0.035, a: 0.25 + rnd() * 0.75, x: (rnd() - 0.5) * 0.3,
    }));
    return (x, y) => {
      let sum = 0;
      for (const h of hairs) {
        const d = Math.hypot((x - h.x) * 0.35, y - h.y) / h.r;
        if (d < 1.6) sum += h.a * clamp01(1.6 - d);
      }
      return clamp01(sum);
    };
  },
  spray: () => {
    const rnd = random(31);
    const drops = Array.from({ length: 70 }, () => {
      const t = rnd() * Math.PI * 2;
      const d = Math.pow(rnd(), 0.7) * 0.92;
      return { x: Math.cos(t) * d, y: Math.sin(t) * d, r: 0.015 + rnd() * 0.03 };
    });
    return (x, y) => {
      for (const d of drops) if (Math.hypot(x - d.x, y - d.y) < d.r) return 1;
      return 0;
    };
  },
  leaf: () => (x, y) => {
    const half = 0.42 * (1 - x * x) * (1 - 0.35 * x);
    if (Math.abs(y) > half) return 0;
    return Math.abs(y) < 0.03 && x < 0.7 ? 0.35 : 1;
  },
};

const cache = new Map();

function remember(key, make) {
  let value = cache.get(key);
  if (value) cache.delete(key); // move to the recent end
  else value = make();
  cache.set(key, value);
  if (cache.size > 80) cache.delete(cache.keys().next().value);
  return value;
}

function drawTip(brush, n) {
  const c = document.createElement('canvas');
  c.width = n;
  c.height = n;
  const g = c.getContext('2d');
  const image = g.createImageData(n, n);
  const shape = SHAPES[brush.tip]();
  const usesEdge = brush.tip !== 'leaf';
  const soft = Math.max(1 - brush.hardness, 2.5 / n);
  const samples = brush.tip === 'round' ? 1 : 2;
  for (let py = 0; py < n; py++) {
    for (let px = 0; px < n; px++) {
      let sum = 0;
      for (let s = 0; s < samples * samples; s++) {
        const x = ((px + ((s % samples) + 0.5) / samples) / n) * 2 - 1;
        const y = (((py + (Math.floor(s / samples) + 0.5) / samples) / n) * 2 - 1) / brush.roundness;
        const d = Math.hypot(x, y);
        if (d >= 1 && usesEdge) continue;
        sum += shape(x, y) * (usesEdge ? smooth(clamp01((1 - d) / soft)) : 1);
      }
      const o = (py * n + px) * 4;
      image.data[o] = image.data[o + 1] = image.data[o + 2] = 255;
      image.data[o + 3] = Math.round((sum / (samples * samples)) * 255);
    }
  }
  g.putImageData(image, 0, 0);
  return c;
}

/** A tip at least as large as `size` pixels, tinted with `color`. */
export function getTip(brush, size, color = '#ffffff', tone = 0) {
  let n = 8;
  while (n < size && n < 512) n *= 2;
  const shapeKey = [brush.tip, brush.hardness, brush.roundness, n].join('|');
  const step = Math.round(tone * 6);
  return remember(`${shapeKey}|${color}|${step}`, () => {
    const plain = remember(shapeKey, () => drawTip(brush, n));
    const c = document.createElement('canvas');
    c.width = n;
    c.height = n;
    const g = c.getContext('2d');
    g.drawImage(plain, 0, 0);
    g.globalCompositeOperation = 'source-in';
    g.fillStyle = color;
    g.fillRect(0, 0, n, n);
    if (step) {
      g.globalCompositeOperation = 'source-atop';
      g.globalAlpha = Math.abs(step) / 6;
      g.fillStyle = step > 0 ? '#ffffff' : '#000000';
      g.fillRect(0, 0, n, n);
    }
    return c;
  });
}

/** Stamp one dab. `size` is the diameter in the target's pixels. */
export function drawDab(g, brush, x, y, size, angle, alpha, color, tone) {
  // Dabs under a pixel fade out instead of shrinking away.
  const shown = Math.max(1.2, size);
  g.save();
  g.globalAlpha *= alpha * Math.min(1, (size / shown) ** 2);
  g.translate(x, y);
  g.rotate(angle);
  g.drawImage(getTip(brush, shown, color, tone), -shown / 2, -shown / 2, shown, shown);
  g.restore();
}

/** Draw a sample stroke for the brush picker. */
export function previewBrush(canvas, preset, color) {
  const g = canvas.getContext('2d');
  const { width: w, height: h } = canvas;
  g.clearRect(0, 0, w, h);
  const size = Math.min(h * 0.62, Math.max(h * 0.16, preset.size * h * 0.011));
  const brush = { ...preset, size, smoothing: 0 };
  const path = new StrokePath(brush, { seed: 9 });
  const at = (t) => [w * (0.12 + 0.76 * t), h * (0.5 + 0.2 * Math.sin(t * Math.PI * 2))];
  const dabs = path.start(...at(0), 0.1, 0);
  for (let i = 1; i <= 40; i++) dabs.push(...path.move(...at(i / 40), Math.sin((i / 40) * Math.PI) * 0.95 + 0.05, i));
  dabs.push(...path.end());
  g.globalAlpha = brush.opacity;
  for (const d of dabs) drawDab(g, brush, d.x, d.y, d.size, d.angle, d.alpha, color, d.tone);
}
