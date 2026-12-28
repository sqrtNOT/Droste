/**
 * Writes animated GIFs: one palette of 256 colours for the whole loop, a light
 * ordered dither that stays still while the picture moves, and LZW.
 */

import { join, little, text, ticks } from './bytes.js';

/** Counts colours, in cells of 8 levels a side, over a few sample frames. */
export class Colors {
  constructor() {
    this.count = new Float64Array(32768);
    this.sum = new Float64Array(32768 * 3);
  }

  add(rgba, step = 1) {
    for (let i = 0; i < rgba.length; i += 4 * step) {
      const cell = ((rgba[i] >> 3) << 10) | ((rgba[i + 1] >> 3) << 5) | (rgba[i + 2] >> 3);
      this.count[cell]++;
      for (let c = 0; c < 3; c++) this.sum[cell * 3 + c] += rgba[i + c];
    }
  }

  /** The `size` colours that serve best, as [r, g, b, r, g, b, ...]. */
  palette(size = 256) {
    const points = [];
    this.count.forEach((n, cell) => {
      if (n) points.push({ n, c: [0, 1, 2].map((i) => this.sum[cell * 3 + i] / n) });
    });
    // Keep splitting the group whose colours stray furthest from their mean.
    const groups = [measure(points)];
    while (groups.length < size) {
      let worst = 0;
      groups.forEach((g, i) => { if (g.spread > groups[worst].spread) worst = i; });
      const { spread, axis, mean, points: all } = groups[worst];
      if (!(spread > 0)) break;
      groups.splice(worst, 1, measure(all.filter((p) => p.c[axis] <= mean[axis])), measure(all.filter((p) => p.c[axis] > mean[axis])));
    }
    // Then let the colours settle in the middle of what they stand for.
    let colors = groups.map((g) => g.mean);
    for (let round = 0; round < 4; round++) {
      const total = colors.map(() => [0, 0, 0, 0]);
      for (const { n, c } of points) {
        const t = total[nearest(colors, c[0], c[1], c[2])];
        t[0] += c[0] * n;
        t[1] += c[1] * n;
        t[2] += c[2] * n;
        t[3] += n;
      }
      colors = colors.map((c, i) => (total[i][3] ? total[i].slice(0, 3).map((v) => v / total[i][3]) : c));
    }
    return colors.map((c) => c.map(Math.round));
  }
}

function measure(points) {
  const mean = [0, 0, 0];
  const square = [0, 0, 0];
  let n = 0;
  for (const p of points) {
    n += p.n;
    for (let i = 0; i < 3; i++) {
      mean[i] += p.c[i] * p.n;
      square[i] += p.c[i] ** 2 * p.n;
    }
  }
  const off = mean.map((m, i) => square[i] - (m * m) / n);
  const axis = off.indexOf(Math.max(...off));
  return { points, axis, mean: mean.map((m) => m / n), spread: points.length > 1 ? off[axis] : 0 };
}

function nearest(colors, r, g, b) {
  let best = 0;
  let least = Infinity;
  for (let i = 0; i < colors.length; i++) {
    const c = colors[i];
    const d = 2 * (c[0] - r) ** 2 + 4 * (c[1] - g) ** 2 + (c[2] - b) ** 2;
    if (d < least) {
      least = d;
      best = i;
    }
  }
  return best;
}

/** Thresholds from an 8 by 8 Bayer matrix, spread evenly around zero. */
const DITHER = Float32Array.from({ length: 64 }, (_, i) => {
  const x = i & 7;
  const y = i >> 3;
  let v = 0;
  for (let bit = 0; bit < 3; bit++) v = (v << 2) | ((((x ^ y) >> bit) & 1) << 1) | ((y >> bit) & 1);
  return ((v + 0.5) / 64 - 0.5) * 14;
});

export class GifWriter {
  /** `perFrame` is in hundredths of a second and need not be whole. */
  constructor({ width, height, count, perFrame, palette }) {
    this.width = width;
    this.height = height;
    this.palette = palette;
    this.delays = ticks(count, perFrame);
    this.known = new Int16Array(1 << 18).fill(-1); // nearest colour, found once
    this.index = new Uint8Array(width * height);
    this.lzw = new Lzw();
    const table = new Uint8Array(768);
    palette.forEach((c, i) => table.set(c, i * 3));
    this.parts = [
      text('GIF89a'), little(width, 2), little(height, 2), Uint8Array.of(0xf7, 0, 0), table,
      // Play for ever.
      Uint8Array.of(0x21, 0xff, 11), text('NETSCAPE2.0'), Uint8Array.of(3, 1, 0, 0, 0),
    ];
    this.frames = 0;
  }

  /** Add a frame of RGBA pixels, listed from the top row down or the bottom up. */
  add(rgba, upsideDown = false) {
    const { width: w, height: h, known, index, palette } = this;
    for (let y = 0; y < h; y++) {
      let i = (upsideDown ? h - 1 - y : y) * w * 4;
      for (let x = 0; x < w; x++, i += 4) {
        const d = DITHER[((y & 7) << 3) | (x & 7)];
        const r = Math.min(63, Math.max(0, (rgba[i] + d) >> 2));
        const g = Math.min(63, Math.max(0, (rgba[i + 1] + d) >> 2));
        const b = Math.min(63, Math.max(0, (rgba[i + 2] + d) >> 2));
        const cell = (r << 12) | (g << 6) | b;
        if (known[cell] < 0) known[cell] = nearest(palette, r * 4.05, g * 4.05, b * 4.05);
        index[y * w + x] = known[cell];
      }
    }
    this.parts.push(
      Uint8Array.of(0x21, 0xf9, 4, 4), little(this.delays[this.frames++], 2), Uint8Array.of(0, 0),
      Uint8Array.of(0x2c, 0, 0, 0, 0), little(w, 2), little(h, 2), Uint8Array.of(0),
      this.lzw.pack(index),
    );
  }

  finish() {
    return new Blob([...this.parts, Uint8Array.of(0x3b)], { type: 'image/gif' });
  }
}

const SLOTS = 1 << 14;

export class Lzw {
  constructor() {
    this.keys = new Int32Array(SLOTS);
    this.codes = new Uint16Array(SLOTS);
  }

  /** 8-bit pixels to GIF image data: code size, blocks of 255, and an end. */
  pack(pixels) {
    const { keys, codes } = this;
    let out = new Uint8Array(Math.max(1024, pixels.length));
    let at = 1; // out[start] holds the length of the block being filled
    let start = 0;
    let bits = 0;
    let held = 0;
    let size = 9;
    let next = 258;
    const byte = (v) => {
      if (at - start === 256) {
        out[start] = 255;
        start = at++;
      }
      if (at + 2 > out.length) {
        const more = new Uint8Array(out.length * 2);
        more.set(out);
        out = more;
      }
      out[at++] = v;
    };
    const put = (code) => {
      bits |= code << held;
      held += size;
      while (held >= 8) {
        byte(bits & 255);
        bits >>>= 8;
        held -= 8;
      }
    };
    const clear = () => {
      put(256);
      keys.fill(-1);
      size = 9;
      next = 258;
    };
    clear();
    let run = pixels[0];
    for (let i = 1; i < pixels.length; i++) {
      const key = (run << 8) | pixels[i];
      let slot = (Math.imul(key, 0x9e3779b1) >>> 18) & (SLOTS - 1);
      while (keys[slot] !== -1 && keys[slot] !== key) slot = (slot + 1) & (SLOTS - 1);
      if (keys[slot] === key) {
        run = codes[slot];
        continue;
      }
      put(run);
      if (next < 4096) {
        if (next === 1 << size) size++;
        keys[slot] = key;
        codes[slot] = next++;
      } else {
        clear();
      }
      run = pixels[i];
    }
    put(run);
    if (next === 1 << size && size < 12) size++;
    put(257);
    if (held > 0) byte(bits & 255);
    out[start] = at - start - 1;
    return join([Uint8Array.of(8), out.subarray(0, at), Uint8Array.of(0)]);
  }
}
