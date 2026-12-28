/** Moving, scaling and turning the contents of a sheet, or a selected part. */

import { copyCanvas, makeCanvas } from './document.js';
import { opaqueBox } from './pixels.js';

export const KNOB = 11;

export class Transform {
  constructor(doc) {
    this.doc = doc;
    this.box = null; // { x, y, w, h, turn } in base units while active
  }

  get active() {
    return this.box !== null;
  }

  /** Lift the active sheet's contents. Returns false if there are none. */
  begin() {
    const { doc } = this;
    const { active: sheet, surface } = doc;
    if (!surface) return false;
    // A whole sheet brings its mask along; a selected piece does not.
    const surfaces = !doc.selection && sheet.mask && surface === sheet.canvas
      ? [sheet.canvas, sheet.mask] : [surface];
    const picked = doc.picked(surface);
    const rgba = picked.getContext('2d').getImageData(0, 0, doc.w, doc.h).data;
    const found = opaqueBox(rgba, doc.w, doc.h);
    if (!found) return false;
    const rect = { x: found.x0, y: found.y0, w: found.x1 - found.x0, h: found.y1 - found.y0 };
    this.items = surfaces.map((s) => {
      const base = copyCanvas(s);
      const g = base.getContext('2d');
      if (doc.selection) {
        g.globalCompositeOperation = 'destination-out';
        g.drawImage(doc.selection, 0, 0);
      } else {
        g.clearRect(0, 0, doc.w, doc.h);
      }
      return { surface: s, base, source: copyCanvas(s === surface ? picked : s, rect), work: copyCanvas(s) };
    });
    const sx = doc.r.aspect / doc.w;
    this.open({
      x: (rect.x + rect.w / 2) * sx - doc.r.aspect / 2,
      y: (rect.y + rect.h / 2) / doc.h - 0.5,
      w: rect.w * sx,
      h: rect.h / doc.h,
      turn: 0,
    });
    this.area = doc.selection && copyCanvas(doc.selection, rect);
    this.onCancel = null;
    return true;
  }

  /** Put a new image on the (empty) active sheet, ready to be placed. */
  place(image, width, height, onCancel) {
    const { doc } = this;
    const { canvas } = doc.active;
    const { aspect } = doc.r;
    // A cut-out the size of the whole picture was made to line up with it.
    const share = width === doc.w && height === doc.h ? 1 : 0.7;
    const fit = Math.min(share / height, (share * aspect) / width);
    this.items = [{ surface: canvas, base: makeCanvas(doc.w, doc.h), source: image, work: makeCanvas(doc.w, doc.h) }];
    this.open({ x: 0, y: 0, w: width * fit, h: height * fit, turn: 0 });
    this.fresh = true;
    this.area = null;
    this.onCancel = onCancel;
  }

  open(box) {
    this.box = box;
    this.start = { ...box };
    this.fresh = false;
    for (const item of this.items) this.doc.live.set(item.surface, item.work);
    this.update();
  }

  set(box) {
    Object.assign(this.box, box);
    this.update();
  }

  update() {
    const { doc } = this;
    for (const { base, source, work } of this.items) {
      const g = work.getContext('2d');
      g.clearRect(0, 0, doc.w, doc.h);
      g.drawImage(base, 0, 0);
      this.draw(g, source);
    }
    doc.compose();
  }

  /** Draw what was lifted from the starting box where the box is now. */
  draw(g, source) {
    const { doc, box } = this;
    g.save();
    g.imageSmoothingQuality = 'high';
    g.translate(...doc.toPixel(box.x, box.y));
    g.rotate(box.turn);
    g.scale(Math.sign(box.w) || 1, Math.sign(box.h) || 1);
    const w = (Math.abs(box.w) * doc.w) / doc.r.aspect;
    const h = Math.abs(box.h) * doc.h;
    g.drawImage(source, -w / 2, -h / 2, w, h);
    g.restore();
  }

  /** The selection, moved along with the piece. Null once none of it is left. */
  movedArea() {
    const { doc, area } = this;
    if (!area) return null;
    const c = makeCanvas(doc.w, doc.h);
    const g = c.getContext('2d');
    this.draw(g, area);
    return opaqueBox(g.getImageData(0, 0, doc.w, doc.h).data, doc.w, doc.h) && c;
  }

  close() {
    for (const { surface } of this.items) this.doc.live.delete(surface);
    const { items } = this;
    this.items = null;
    this.box = null;
    return items;
  }

  commit() {
    if (!this.active) return;
    const { doc } = this;
    const same = !this.fresh && Object.keys(this.start).every((k) => this.start[k] === this.box[k]);
    const area = same ? null : this.movedArea();
    const items = this.close();
    if (same) {
      doc.compose();
      return;
    }
    doc.history.group(() => {
      for (const { surface, work } of items) doc.replace(surface, work, doc.all);
      doc.select(area);
    });
  }

  cancel() {
    if (!this.active) return;
    this.close();
    this.doc.compose();
    this.onCancel?.();
  }

  // ---- handles -----------------------------------------------------------

  corner(sx, sy, box = this.box) {
    const c = Math.cos(box.turn);
    const s = Math.sin(box.turn);
    const x = (sx * box.w) / 2;
    const y = (sy * box.h) / 2;
    return [box.x + x * c - y * s, box.y + x * s + y * c];
  }

  corners(view) {
    return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => view.fromScene(...this.corner(sx, sy)));
  }

  /** The turning knob floats a fixed distance off the top edge. */
  knob(view) {
    const top = view.fromScene(...this.corner(0, -1));
    const mid = view.fromScene(this.box.x, this.box.y);
    const d = Math.hypot(top[0] - mid[0], top[1] - mid[1]) || 1;
    return [top[0] + ((top[0] - mid[0]) / d) * 28, top[1] + ((top[1] - mid[1]) / d) * 28];
  }

  grab(view, q) {
    const near = (p) => Math.hypot(p[0] - q[0], p[1] - q[1]) < KNOB + 4;
    const from = { ...this.box };
    const at = view.toScene(...q);
    if (near(this.knob(view))) return { how: 'turn', from, at };
    const i = this.corners(view).findIndex(near);
    if (i >= 0) return { how: 'size', from, at, sign: [[-1, -1], [1, -1], [1, 1], [-1, 1]][i] };
    const c = Math.cos(-from.turn);
    const s = Math.sin(-from.turn);
    const dx = at[0] - from.x;
    const dy = at[1] - from.y;
    const inside = Math.abs(dx * c - dy * s) <= Math.abs(from.w) / 2 && Math.abs(dx * s + dy * c) <= Math.abs(from.h) / 2;
    return inside ? { how: 'move', from, at } : null;
  }

  drag(grip, z, { free, centred }) {
    const { from, at } = grip;
    if (grip.how === 'move') {
      this.set({ x: from.x + z[0] - at[0], y: from.y + z[1] - at[1] });
      return;
    }
    if (grip.how === 'turn') {
      let turn = from.turn + Math.atan2(z[1] - from.y, z[0] - from.x) - Math.atan2(at[1] - from.y, at[0] - from.x);
      if (free) turn = Math.round(turn / (Math.PI / 12)) * (Math.PI / 12);
      this.set({ turn });
      return;
    }
    const [sx, sy] = grip.sign;
    const anchor = centred ? [from.x, from.y] : this.corner(-sx, -sy, from);
    const share = centred ? 0.5 : 1;
    const c = Math.cos(from.turn);
    const s = Math.sin(from.turn);
    const dx = z[0] - anchor[0];
    const dy = z[1] - anchor[1];
    let w = ((dx * c + dy * s) * sx) / share;
    let h = ((dy * c - dx * s) * sy) / share;
    if (!free) {
      const f = (w * from.w + h * from.h) / (from.w ** 2 + from.h ** 2);
      w = from.w * f;
      h = from.h * f;
    }
    const least = 2 / this.doc.h;
    if (Math.abs(w) < least || Math.abs(h) < least) return;
    const mx = centred ? 0 : (sx * w) / 2;
    const my = centred ? 0 : (sy * h) / 2;
    this.set({ w, h, x: anchor[0] + mx * c - my * s, y: anchor[1] + mx * s + my * c });
  }
}
