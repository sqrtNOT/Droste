/**
 * The mask shared by every layer, and the tools that cut it.
 *
 * Each picture pixel has two bytes:
 *   cut   removes the pixel, so the next layer shows through
 *   keep  protects the pixel from the automatic hole where the copy sits
 *
 * All layers are the same picture, so there is only one mask. What differs is
 * where a layer lands on screen. A tool gesture is therefore projected onto
 * each layer separately, and every touched pixel asks "is this layer the one
 * you can see here?" before it changes. That is what lets one stroke run from
 * the outer picture into the copy and cut both correctly.
 */

import { MAX_LAYERS } from './recursion.js';

const OUTSIDE = 0;
const HOLE = 1;
const SOLID = 2;
const HISTORY_BYTES = 160 * 1024 * 1024;
/** A brush wider than this share of a layer leaves that layer alone. */
const MAX_BRUSH_SHARE = 0.35;

export class LayerMask {
  constructor(recursion, width, height) {
    this.r = recursion;
    this.autoCut = true;
    this.sealed = false;
    this.resize(width, height);
  }

  resize(width, height) {
    this.w = width;
    this.h = height;
    this.data = new Uint8Array(width * height * 2);
    this.before = new Uint8Array(width * height * 2);
    this.pixels = null;
    this.undoStack = [];
    this.redoStack = [];
    this.dirty = null; // since the current edit began
    this.stale = { x0: 0, y0: 0, x1: width - 1, y1: height - 1 }; // not on the GPU yet
  }

  /** RGBA of the picture at mask resolution; used for alpha and the wand. */
  setPixels(rgba) {
    this.pixels = rgba;
  }

  // ---- reading -----------------------------------------------------------

  inFrame(x, y, margin = 0) {
    const { cx, cy, iar, iai } = this.r;
    const dx = x - cx;
    const dy = y - cy;
    return this.r.contains(cx + dx * iar - dy * iai, cy + dx * iai + dy * iar, margin);
  }

  /** State of a base-coordinate point; by default, as the edit began. */
  stateAt(x, y, source = this.before) {
    if (!this.r.contains(x, y)) return OUTSIDE;
    const px = Math.min(this.w - 1, Math.floor((x / this.r.aspect + 0.5) * this.w));
    const py = Math.min(this.h - 1, Math.floor((y + 0.5) * this.h));
    const i = py * this.w + px;
    if (this.pixels && this.pixels[i * 4 + 3] < 24) return HOLE;
    if (source[i * 2] > 127) return HOLE;
    if (this.autoCut && source[i * 2 + 1] < 128 && this.inFrame(x, y)) return HOLE;
    return SOLID;
  }

  /**
   * With no opening at the limit point, the endless larger layers would cover
   * the whole view. A sealed picture therefore starts at layer 0 instead.
   */
  isSealed(source = this.data) {
    return this.stateAt(this.r.cx, this.r.cy, source) === SOLID;
  }

  /** First solid layer under a located screen point, scanning front to back. */
  visibleLayer(view, loc) {
    const last = view.deepest(loc);
    const first = last - MAX_LAYERS + 1;
    let deepestInside = null;
    for (let k = this.isSealed(this.before) ? Math.max(0, first) : first; k <= last; k++) {
      const p = view.onLayer(loc, k);
      const state = this.stateAt(p.x, p.y);
      if (state === OUTSIDE) continue;
      deepestInside = k;
      if (state === SOLID) return { visible: k, deepestInside };
    }
    return { visible: null, deepestInside };
  }

  /** The layer a gesture starting here should act on. */
  targetLayer(view, loc, mode) {
    const { visible, deepestInside } = this.visibleLayer(view, loc);
    if (mode === 'cut') return visible;
    return visible === null ? deepestInside : visible - 1;
  }

  /**
   * Should this pixel of some layer change, given what is in front of it and
   * behind it? Independent of the view: neighbours are one step of T away.
   * `outer` is how many layers exist in front of this one.
   */
  isReachable(x, y, mode, through, outer = Infinity) {
    const { cx, cy, ar, ai, iar, iai, ls } = this.r;
    const outward = Math.min(24, Math.ceil(Math.log(0.02) / ls), outer);
    const allowed = mode === 'cut' ? through : 1;
    let dx = x - cx;
    let dy = y - cy;
    let solid = 0;
    for (let j = 0; j < outward; j++) {
      const t = dx * ar - dy * ai;
      dy = dx * ai + dy * ar;
      dx = t;
      if (this.stateAt(cx + dx, cy + dy) === SOLID && ++solid >= allowed) return false;
    }
    if (mode === 'cut') return true;

    dx = x - cx;
    dy = y - cy;
    for (let j = 0; j < through; j++) {
      const t = dx * iar - dy * iai;
      dy = dx * iai + dy * iar;
      dx = t;
      if (this.stateAt(cx + dx, cy + dy) !== HOLE) return true;
    }
    return false;
  }

  // ---- writing -----------------------------------------------------------

  begin() {
    this.before.set(this.data);
    this.sealed = this.isSealed(this.before);
    this.dirty = null;
  }

  /** Close the edit and return whether it changed anything. */
  commit() {
    const d = this.dirty;
    this.dirty = null;
    if (!d) return false;
    this.push({
      type: 'mask',
      rect: d,
      before: this.copyRect(this.before, d),
      after: this.copyRect(this.data, d),
    });
    this.before.set(this.data);
    return true;
  }

  /** Throw the current edit away. */
  cancel() {
    if (this.dirty) this.pasteRect(this.copyRect(this.before, this.dirty), this.dirty);
    this.dirty = null;
  }

  push(entry) {
    this.undoStack.push(entry);
    this.redoStack.length = 0;
    const size = (e) => (e.before.byteLength || 0) * 2;
    let total = this.undoStack.reduce((n, e) => n + size(e), 0);
    while (total > HISTORY_BYTES && this.undoStack.length > 1) {
      total -= size(this.undoStack.shift());
    }
  }

  /** Step history. Entries of other types are handed back to the caller. */
  step(direction) {
    const [from, to, side] = direction < 0
      ? [this.undoStack, this.redoStack, 'before']
      : [this.redoStack, this.undoStack, 'after'];
    const entry = from.pop();
    if (!entry) return null;
    to.push(entry);
    if (entry.type === 'mask') this.pasteRect(entry[side], entry.rect);
    return { type: entry.type, value: entry[side] };
  }

  clear() {
    this.begin();
    this.data.fill(0);
    this.touch(0, 0, this.w - 1, this.h - 1);
    return this.commit();
  }

  write(px, py, x, y, value, mode) {
    const i = (py * this.w + px) * 2;
    const d = this.data;
    const margin = 3 / (this.h * this.r.scale);
    if (mode === 'cut') {
      // Leave the automatic hole alone, so moving the frame later stays clean.
      // Its rim does get cut, or the hole's soft edge would leave a hairline.
      if (this.autoCut && this.before[i + 1] === 0 && this.inFrame(x, y, -margin)) return;
      if (value > d[i]) d[i] = value;
      if (255 - value < d[i + 1]) d[i + 1] = 255 - value;
    } else {
      if (255 - value < d[i]) d[i] = 255 - value;
      if (value > d[i + 1] && this.inFrame(x, y, margin)) d[i + 1] = value;
    }
  }

  /** Soft round brush, `radius` in screen pixels. */
  dab(view, qx, qy, radius, stroke) {
    const loc = view.locate(qx, qy, stroke.arg);
    if (!loc) return;
    stroke.arg = loc.arg;

    if (stroke.layer !== null) {
      const away = stroke.mode === 'cut' ? 1 : -1;
      const count = Math.min(stroke.through, MAX_LAYERS);
      for (let j = 0; j < count; j++) {
        const p = view.onLayer(loc, stroke.layer + j * away);
        this.stamp(p.x, p.y, radius * loc.unit * p.dist, stroke);
      }
      return;
    }

    const share = radius * loc.unit; // brush radius relative to |u - c|
    const reach = share < 0.9 ? this.r.rMax / (1 - share) : Infinity;
    let k = view.deepest(loc, Math.min(reach, MAX_BRUSH_SHARE / share));
    const ranked = Number.isFinite(stroke.through);
    for (let n = 0; n < MAX_LAYERS && !(this.sealed && k < 0); n++, k--) {
      const p = view.onLayer(loc, k);
      const r = share * p.dist;
      if (r * this.h < 0.35) break;
      this.stamp(p.x, p.y, r, stroke, ranked, this.sealed ? k : Infinity);
    }
  }

  stamp(ux, uy, radius, stroke, ranked = false, outer = Infinity) {
    const { aspect } = this.r;
    const sx = this.w / aspect;
    const sy = this.h;
    const mx = (ux + aspect / 2) * sx;
    const my = (uy + 0.5) * sy;
    const r = Math.max(0.6, radius * sy);
    const x0 = Math.max(0, Math.floor(mx - r));
    const x1 = Math.min(this.w - 1, Math.ceil(mx + r));
    const y0 = Math.max(0, Math.floor(my - r));
    const y1 = Math.min(this.h - 1, Math.ceil(my + r));
    if (x0 > x1 || y0 > y1) return;
    const hard = Math.min(0.98, stroke.hardness);
    for (let py = y0; py <= y1; py++) {
      const dy = py + 0.5 - my;
      for (let px = x0; px <= x1; px++) {
        const t = Math.hypot(px + 0.5 - mx, dy) / r;
        if (t >= 1) continue;
        const f = t <= hard ? 1 : (1 - t) / (1 - hard);
        const value = Math.round(255 * f * f * (3 - 2 * f));
        if (value === 0) continue;
        const x = (px + 0.5) / sx - aspect / 2;
        const y = (py + 0.5) / sy - 0.5;
        if (ranked && !this.isReachable(x, y, stroke.mode, stroke.through, outer)) continue;
        this.write(px, py, x, y, value, stroke.mode);
      }
    }
    this.touch(x0, y0, x1, y1);
  }

  /**
   * Apply a screen-space shape, given as coverage bytes over a pixel box.
   * Layers small enough to sit wholly inside the shape are skipped: cutting
   * all of one layer would cut all of every layer.
   */
  fill(view, shape, stroke) {
    const { cx, cy, ls, angle, gx, gy, g2, aspect } = this.r;
    const v2 = view.v1x ** 2 + view.v1y ** 2;
    const minHeight = Math.min(shape.h, shape.w / aspect);
    const boxes = new Map();

    // Sample the shape to learn which part of the mask each layer needs.
    const steps = 40;
    for (let sy = 0; sy <= steps; sy++) {
      for (let sx = 0; sx <= steps; sx++) {
        const ix = Math.min(shape.w - 1, Math.floor((sx / steps) * shape.w));
        const iy = Math.min(shape.h - 1, Math.floor((sy / steps) * shape.h));
        const loc = view.locate(shape.x + ix + 0.5, shape.y + iy + 0.5);
        if (!loc) continue;
        let k = view.deepest(loc, this.r.rMax * 1.5);
        for (let n = 0; n < MAX_LAYERS; n++, k--) {
          const p = view.onLayer(loc, k);
          const height = 1 / (loc.unit * p.dist);
          if (height < minHeight * 0.8) continue;
          if ((Math.max(shape.w, shape.h) / height) * this.h < 0.5) break;
          const id = view.canonicalLayer(loc, k);
          const mx = (p.x / aspect + 0.5) * this.w;
          const my = (p.y + 0.5) * this.h;
          const b = boxes.get(id);
          if (!b) boxes.set(id, { x0: mx, y0: my, x1: mx, y1: my });
          else {
            b.x0 = Math.min(b.x0, mx);
            b.y0 = Math.min(b.y0, my);
            b.x1 = Math.max(b.x1, mx);
            b.y1 = Math.max(b.y1, my);
          }
        }
      }
    }

    const ranked = stroke.layer === null && Number.isFinite(stroke.through);
    for (const [id, b] of boxes) {
      if (this.sealed && id < 0) continue;
      const outer = this.sealed ? id : Infinity;
      if (stroke.layer !== null) {
        const n = stroke.mode === 'cut' ? id - stroke.layer : stroke.layer - id;
        if (n < 0 || n >= stroke.through) continue;
      }
      const pad = 4 + (4 * Math.max(b.x1 - b.x0, b.y1 - b.y0)) / steps;
      const x0 = Math.max(0, Math.floor(b.x0 - pad));
      const y0 = Math.max(0, Math.floor(b.y0 - pad));
      const x1 = Math.min(this.w - 1, Math.ceil(b.x1 + pad));
      const y1 = Math.min(this.h - 1, Math.ceil(b.y1 + pad));
      if (x0 > x1 || y0 > y1) continue;

      for (let py = y0; py <= y1; py++) {
        const y = (py + 0.5) / this.h - 0.5;
        for (let px = x0; px <= x1; px++) {
          const x = ((px + 0.5) / this.w - 0.5) * aspect;
          // Back to the screen: w = (log(u - c) + k log a) / gamma.
          const dist = Math.hypot(x - cx, y - cy);
          if (dist < 1e-9) continue;
          const lx = Math.log(dist) + id * ls;
          const ly = Math.atan2(y - cy, x - cx) + id * angle;
          const m = Math.exp((lx * gx + ly * gy) / g2);
          const ph = (ly * gx - lx * gy) / g2;
          const dx = m * Math.cos(ph) - (view.v0x - cx);
          const dy = m * Math.sin(ph) - (view.v0y - cy);
          const qx = Math.floor((dx * view.v1x + dy * view.v1y) / v2 - shape.x);
          const qy = Math.floor((dy * view.v1x - dx * view.v1y) / v2 - shape.y);
          if (qx < 0 || qy < 0 || qx >= shape.w || qy >= shape.h) continue;
          const value = shape.data[qy * shape.w + qx];
          if (value === 0) continue;
          if (m / (Math.sqrt(g2) * dist * Math.sqrt(v2)) < minHeight) continue;
          if (ranked && !this.isReachable(x, y, stroke.mode, stroke.through, outer)) continue;
          this.write(px, py, x, y, value, stroke.mode);
        }
      }
      this.touch(x0, y0, x1, y1);
    }
  }

  /** Flood-select similar neighbouring colours on one layer, then apply. */
  wand(ux, uy, tolerance, mode) {
    if (!this.pixels || !this.r.contains(ux, uy)) return;
    const { w, h, pixels } = this;
    const sx = Math.min(w - 1, Math.floor((ux / this.r.aspect + 0.5) * w));
    const sy = Math.min(h - 1, Math.floor((uy + 0.5) * h));
    const seed = (sy * w + sx) * 4;
    const [r, g, b, a] = pixels.subarray(seed, seed + 4);
    const seen = new Uint8Array(w * h);
    const stack = [sy * w + sx];
    seen[stack[0]] = 1;
    let x0 = w, y0 = h, x1 = 0, y1 = 0;
    const visit = (i) => {
      if (seen[i]) return;
      seen[i] = 1;
      const o = i * 4;
      if (
        Math.abs(pixels[o] - r) <= tolerance &&
        Math.abs(pixels[o + 1] - g) <= tolerance &&
        Math.abs(pixels[o + 2] - b) <= tolerance &&
        Math.abs(pixels[o + 3] - a) <= tolerance
      ) stack.push(i);
    };
    while (stack.length) {
      const i = stack.pop();
      const px = i % w;
      const py = (i - px) / w;
      this.write(px, py, ((px + 0.5) / w - 0.5) * this.r.aspect, (py + 0.5) / h - 0.5, 255, mode);
      if (px < x0) x0 = px;
      if (px > x1) x1 = px;
      if (py < y0) y0 = py;
      if (py > y1) y1 = py;
      if (px > 0) visit(i - 1);
      if (px < w - 1) visit(i + 1);
      if (py > 0) visit(i - w);
      if (py < h - 1) visit(i + w);
    }
    this.touch(x0, y0, x1, y1);
  }

  // ---- bookkeeping -------------------------------------------------------

  touch(x0, y0, x1, y1) {
    this.dirty = union(this.dirty, x0, y0, x1, y1);
    this.stale = union(this.stale, x0, y0, x1, y1);
  }

  copyRect(source, { x0, y0, x1, y1 }) {
    const row = (x1 - x0 + 1) * 2;
    const out = new Uint8Array(row * (y1 - y0 + 1));
    for (let y = y0; y <= y1; y++) {
      const at = (y * this.w + x0) * 2;
      out.set(source.subarray(at, at + row), (y - y0) * row);
    }
    return out;
  }

  pasteRect(bytes, { x0, y0, x1, y1 }) {
    const row = (x1 - x0 + 1) * 2;
    for (let y = y0; y <= y1; y++) {
      const line = bytes.subarray((y - y0) * row, (y - y0 + 1) * row);
      this.data.set(line, (y * this.w + x0) * 2);
      this.before.set(line, (y * this.w + x0) * 2);
    }
    this.stale = union(this.stale, x0, y0, x1, y1);
  }
}

function union(r, x0, y0, x1, y1) {
  if (!r) return { x0, y0, x1, y1 };
  return {
    x0: Math.min(r.x0, x0),
    y0: Math.min(r.y0, y0),
    x1: Math.max(r.x1, x1),
    y1: Math.max(r.y1, y1),
  };
}
