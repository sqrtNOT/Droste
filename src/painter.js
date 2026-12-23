/**
 * Applies a stroke to the active surface of the document.
 *
 * Dabs collect in a buffer first, and the buffer is laid over the surface at
 * the brush's opacity. That way a stroke that crosses itself does not get
 * darker than its opacity, while flow still builds up within it. Smudging is
 * the exception: it reads what it has just written, so it works in place.
 */

import { copyCanvas, makeCanvas, union, within } from './document.js';
import { drawDab, getTip } from './brushes.js';
import { REACH_ALL, addresses } from './reach.js';
import { norm, times } from './flow.js';

/** Brush tips are square images, so a turned one reaches past its radius. */
const CORNER = Math.SQRT2;

export class Painter {
  constructor(doc) {
    this.doc = doc;
    this.job = null;
    this.patch = makeCanvas(64, 64);
  }

  /**
   * kind: 'paint', 'erase', 'clone' or 'smudge'.
   * aim, layer, reach: see reach.js.
   * source: for cloning, { canvas, x, y } in picture pixels.
   */
  begin(options) {
    const { doc } = this;
    const { surface } = doc;
    if (!this.buffer || this.buffer.width !== doc.w || this.buffer.height !== doc.h) {
      this.buffer = makeCanvas(doc.w, doc.h);
      this.masked = makeCanvas(doc.w, doc.h);
    }
    this.buffer.getContext('2d').clearRect(0, 0, doc.w, doc.h);
    const work = copyCanvas(surface);
    doc.live.set(surface, work);
    this.job = { ...options, surface, work, touched: null, fresh: null, arg: null, trail: new Map() };
    this.target = (options.kind === 'smudge' ? work : this.buffer).getContext('2d');
    this.target.save();
    if (options.aim === 'across' && options.reach < REACH_ALL) doc.clipToOutside(this.target, options.reach);
  }

  /** Lay down dabs given in screen coordinates. */
  add(view, dabs) {
    const { doc, job } = this;
    for (const dab of dabs) {
      const loc = view.locate(dab.x, dab.y, job.aim === 'across' ? null : job.arg);
      if (!loc) continue;
      job.arg = loc.arg;
      const marks = addresses(view, loc, { ...job, radius: dab.size / 2, texel: 1 / doc.h });
      for (const mark of marks) {
        const [x, y] = doc.toPixel(mark.x, mark.y);
        const size = dab.size * mark.scale * doc.h;
        const rx = (dab.size / 2) * mark.ex * doc.h * CORNER + 2;
        const ry = (dab.size / 2) * mark.ey * doc.h * CORNER + 2;
        const rect = doc.clipRect({ x: x - rx, y: y - ry, w: rx * 2, h: ry * 2 });
        if (!rect && job.kind !== 'smudge') continue;
        // A round brush on screen is an ellipse on a stretched layer.
        this.draw(x, y, size, times(mark.m, 1 / mark.scale), dab, mark.k);
        if (rect) job.fresh = union(job.fresh, rect);
      }
    }
  }

  /** `shape` turns and stretches the dab without changing its area. */
  draw(x, y, size, shape, dab, layer) {
    const { job, target: g } = this;
    if (job.kind === 'smudge') {
      const from = job.trail.get(layer);
      job.trail.set(layer, { x, y });
      if (!from) return;
      const patch = this.lift(job.work, from.x, from.y, x, y, size, shape, dab, true);
      g.globalAlpha = Math.min(0.98, job.brush.opacity * dab.alpha);
      g.drawImage(patch, 0, 0, patch.side, patch.side, x - patch.side / 2, y - patch.side / 2, patch.side, patch.side);
      g.globalAlpha = 1;
    } else if (job.kind === 'clone') {
      job.offset ??= { x: job.source.x - x, y: job.source.y - y };
      const patch = this.lift(job.source.canvas, x + job.offset.x, y + job.offset.y, x, y, size, shape, dab, false);
      g.globalAlpha = dab.alpha;
      g.drawImage(patch, 0, 0, patch.side, patch.side, x - patch.side / 2, y - patch.side / 2, patch.side, patch.side);
      g.globalAlpha = 1;
    } else {
      g.setTransform(shape[0], shape[2], shape[1], shape[3], x, y);
      drawDab(g, job.brush, 0, 0, size, dab.angle, dab.alpha, job.color, dab.tone);
      g.resetTransform();
    }
  }

  /** Pick up a tip-shaped piece of `source` centred on (sx, sy). */
  lift(source, sx, sy, x, y, size, shape, dab, respectSelection) {
    const side = Math.ceil(size * CORNER * norm(shape)) + 4;
    let n = this.patch.width;
    while (n < side) n *= 2;
    if (n !== this.patch.width) this.patch = makeCanvas(n, n);
    const g = this.patch.getContext('2d');
    g.save();
    g.clearRect(0, 0, side, side);
    g.beginPath();
    g.rect(0, 0, side, side);
    g.clip();
    g.drawImage(source, side / 2 - sx, side / 2 - sy);
    g.globalCompositeOperation = 'destination-in';
    if (respectSelection && this.doc.selection) g.drawImage(this.doc.selection, side / 2 - x, side / 2 - y);
    g.transform(shape[0], shape[2], shape[1], shape[3], side / 2, side / 2);
    g.rotate(dab.angle);
    g.drawImage(getTip(this.job.brush, size), -size / 2, -size / 2, size, size);
    g.restore();
    this.patch.side = side;
    return this.patch;
  }

  /** Bring the preview up to date with the dabs added since last time. */
  flush() {
    const { doc, job } = this;
    const rect = job?.fresh;
    if (!rect) return;
    job.fresh = null;
    job.touched = union(job.touched, rect);
    if (job.kind !== 'smudge') {
      let ink = this.buffer;
      if (doc.selection) {
        within(this.masked.getContext('2d'), rect, (g) => {
          g.clearRect(rect.x, rect.y, rect.w, rect.h);
          g.drawImage(this.buffer, 0, 0);
          g.globalCompositeOperation = 'destination-in';
          g.drawImage(doc.selection, 0, 0);
        });
        ink = this.masked;
      }
      within(job.work.getContext('2d'), rect, (g) => {
        g.clearRect(rect.x, rect.y, rect.w, rect.h);
        g.drawImage(job.surface, 0, 0);
        g.globalAlpha = job.brush.opacity;
        if (job.kind === 'erase') g.globalCompositeOperation = 'destination-out';
        else if (job.lockAlpha) g.globalCompositeOperation = 'source-atop';
        g.drawImage(ink, 0, 0);
      });
    }
    doc.compose(rect);
  }

  end() {
    const { doc, job } = this;
    this.flush();
    this.target.restore();
    this.job = null;
    doc.live.delete(job.surface);
    if (job.touched) doc.replace(job.surface, job.work, job.touched);
    return Boolean(job.touched);
  }

  cancel() {
    const { doc, job } = this;
    if (!job) return;
    this.target.restore();
    this.job = null;
    doc.live.delete(job.surface);
    doc.compose();
  }
}
