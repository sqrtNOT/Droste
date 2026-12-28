/**
 * The picture being made: a stack of sheets with the nested copy among them.
 *
 * Sheets below the copy form the back, sheets above it the front. The renderer
 * needs only those two composites, so every edit ends in `compose`, which
 * redraws them inside the rectangle that changed.
 *
 * While a stroke or transform is in progress its result lives in a separate
 * canvas, registered in `live` in place of the surface it will replace.
 */

export const BLENDS = [
  ['source-over', 'Normal'],
  ['multiply', 'Multiply'],
  ['screen', 'Screen'],
  ['overlay', 'Overlay'],
  ['soft-light', 'Soft light'],
  ['darken', 'Darken'],
  ['lighten', 'Lighten'],
  ['color-dodge', 'Dodge'],
  ['color-burn', 'Burn'],
  ['hue', 'Hue'],
  ['color', 'Colour'],
  ['luminosity', 'Luminosity'],
];

export function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

export function copyCanvas(source, rect = { x: 0, y: 0, w: source.width, h: source.height }) {
  const c = makeCanvas(rect.w, rect.h);
  c.getContext('2d').drawImage(source, -rect.x, -rect.y);
  return c;
}

export function union(a, b) {
  if (!a) return b;
  if (!b) return a;
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    w: Math.max(a.x + a.w, b.x + b.w) - x,
    h: Math.max(a.y + a.h, b.y + b.h) - y,
  };
}

/** Run drawing code that can only affect one rectangle, from a clean state. */
export function within(g, rect, draw) {
  g.save();
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalCompositeOperation = 'source-over';
  g.globalAlpha = 1;
  g.beginPath();
  g.rect(rect.x, rect.y, rect.w, rect.h);
  g.clip();
  draw(g);
  g.restore();
}

/** Sizes used in looking for paint that hides the copy; see `crowding`. */
const GRID = 24;
const TILE = 32;
const DEPTHS = 8;

let nextId = 1;

export function makeSheet(w, h, props = {}) {
  return {
    id: nextId++,
    kind: 'paint',
    name: 'Sheet',
    canvas: makeCanvas(w, h),
    mask: null,
    opacity: 1,
    blend: 'source-over',
    visible: true,
    lockAlpha: false,
    ...props,
  };
}

export function makeCopySheet(props = {}) {
  return { id: nextId++, kind: 'copy', name: 'Nested copy', opacity: 1, visible: true, ...props };
}

export class Doc {
  constructor(recursion, history) {
    this.r = recursion;
    this.history = history;
    this.live = new Map();
    this.load(4, 3, [makeCopySheet()]);
  }

  /** Replace the whole document. Sheets are listed from the bottom up. */
  load(w, h, sheets) {
    const active = [...sheets].reverse().find((s) => s.kind === 'paint') ?? sheets[0];
    this.history.clear();
    this.become({ w, h, sheets, active, editMask: false, selection: null });
  }

  /** Take on other sheets, of another size. */
  become(state) {
    Object.assign(this, state);
    const { w, h } = this;
    this.live.clear();
    this.selectionStale = true;
    this.back = makeCanvas(w, h);
    this.front = makeCanvas(w, h);
    this.scratch = makeCanvas(w, h);
    this.stale = null;
    this.compose();
  }

  get all() {
    return { x: 0, y: 0, w: this.w, h: this.h };
  }

  get copy() {
    return this.sheets.find((s) => s.kind === 'copy');
  }

  isFront(sheet) {
    return this.sheets.indexOf(sheet) > this.sheets.indexOf(this.copy);
  }

  /** The canvas that painting currently goes to, or null. */
  get surface() {
    if (this.active.kind !== 'paint') return null;
    return this.editMask && this.active.mask ? this.active.mask : this.active.canvas;
  }

  /** Base coordinates to picture pixels. */
  toPixel(x, y) {
    return [(x / this.r.aspect + 0.5) * this.w, (y + 0.5) * this.h];
  }

  /**
   * Limit drawing to the part of the picture the copy leaves uncovered. The
   * limit sits two pixels under the copy, so its soft edge never shows.
   */
  clipToOutside(g, depth = 1) {
    g.beginPath();
    g.rect(0, 0, this.w, this.h);
    this.r.frameOutline(depth, 2 / this.h).forEach((p, i) => {
      if (i) g.lineTo(...this.toPixel(...p));
      else g.moveTo(...this.toPixel(...p));
    });
    g.closePath();
    g.clip('evenodd');
  }

  /** Clip a rectangle to whole pixels inside the picture, or null. */
  clipRect(r) {
    const x = Math.max(0, Math.floor(r.x));
    const y = Math.max(0, Math.floor(r.y));
    const w = Math.min(this.w, Math.ceil(r.x + r.w)) - x;
    const h = Math.min(this.h, Math.ceil(r.y + r.h)) - y;
    return w > 0 && h > 0 ? { x, y, w, h } : null;
  }

  // ---- compositing -------------------------------------------------------

  /** A sheet's pixels with its mask applied, valid inside `rect`. */
  flatten(sheet, rect) {
    const pixels = this.live.get(sheet.canvas) ?? sheet.canvas;
    if (!sheet.mask) return pixels;
    const mask = this.live.get(sheet.mask) ?? sheet.mask;
    within(this.scratch.getContext('2d'), rect, (g) => {
      g.clearRect(rect.x, rect.y, rect.w, rect.h);
      g.drawImage(pixels, 0, 0);
      g.globalCompositeOperation = 'destination-in';
      g.drawImage(mask, 0, 0);
    });
    return this.scratch;
  }

  drawSheets(g, sheets, rect) {
    for (const sheet of sheets) {
      if (sheet.kind !== 'paint' || !sheet.visible) continue;
      const pixels = this.flatten(sheet, rect);
      g.globalAlpha = sheet.opacity;
      g.globalCompositeOperation = sheet.blend;
      const { x, y, w, h } = rect;
      g.drawImage(pixels, x, y, w, h, x, y, w, h);
    }
  }

  compose(rect = this.all) {
    const at = this.sheets.indexOf(this.copy);
    for (const [name, sheets] of [
      ['back', this.sheets.slice(0, at)],
      ['front', this.sheets.slice(at + 1)],
    ]) {
      within(this[name].getContext('2d'), rect, (g) => {
        g.clearRect(rect.x, rect.y, rect.w, rect.h);
        this.drawSheets(g, sheets, rect);
      });
    }
    this.stale = union(this.stale, rect);
    this.frontChanged = true;
  }

  /** Everything flattened into one new canvas, without the nested copy. */
  merged() {
    const c = copyCanvas(this.back);
    c.getContext('2d').drawImage(this.front, 0, 0);
    return c;
  }

  /** True when nesting stops at the current picture: the copy is hidden. */
  get single() {
    return !this.copy.visible;
  }

  /** The pixel holding the limit point. */
  get centre() {
    const [x, y] = this.toPixel(this.r.cx, this.r.cy);
    const inside = (v, size) => Math.min(size - 1, Math.max(0, Math.floor(v)));
    return [inside(x, this.w), inside(y, this.h)];
  }

  /**
   * How far paint in front has to give way as the view passes through it, from
   * 0 to 1. The larger pictures stack theirs in front of this one, and if that
   * would hide much of it they flood the view. A thing or two hanging over the
   * edge of the copy can stay as it is, and so can all of it if there are no
   * larger pictures.
   */
  get crowding() {
    if (this.single) return 0;
    const { r } = this;
    const key = `${this.w},${this.h},${r.cx},${r.cy},${r.a},${r.tilt},${r.shapeKey}`;
    const moved = this.copyKey !== key;
    if (moved) {
      this.copyKey = key;
      this.markCopies();
    }
    if (moved || this.frontChanged) {
      this.frontChanged = false;
      const t = Math.min(1, Math.max(0, (this.hiddenShare() - 0.15) / 0.25));
      this.crowdingCache = this.alphaAt(this.front, ...this.centre) > 2 ? 1 : t * t * (3 - 2 * t);
    }
    return this.crowdingCache;
  }

  /**
   * What a picture j layers further out puts in front of this one is its paint
   * over the copy j layers in. So take a grid of points on the picture and find
   * where each lies on those copies. A small canvas has one tile per copy.
   */
  markCopies() {
    const { r } = this;
    this.small ??= makeCanvas(TILE, TILE * DEPTHS);
    const stride = Math.max(1, Math.round(0.45 / -r.ls));
    this.copies = Array.from({ length: DEPTHS }, (_, i) => {
      const points = r.gridOnCopy(1 + i * stride, GRID).map(([x, y]) => this.toPixel(x, y));
      const [x0, y0] = [0, 1].map((a) => Math.min(...points.map((p) => p[a])));
      const w = Math.max(...points.map((p) => p[0])) - x0;
      const h = Math.max(...points.map((p) => p[1])) - y0;
      const spot = (v, from, size) => Math.min(TILE - 1, Math.floor(((v - from) / size) * TILE));
      return {
        rect: [x0, y0, w, h],
        at: points.map(([x, y]) => ((i * TILE + spot(y, y0, h)) * TILE + spot(x, x0, w)) * 4 + 3),
      };
    }).filter(({ rect }) => Math.min(rect[2], rect[3]) > 0.5);
  }

  /** Share of the picture hidden behind the paint of all the larger ones. */
  hiddenShare() {
    const g = this.small.getContext('2d', { willReadFrequently: true });
    g.clearRect(0, 0, TILE, TILE * DEPTHS);
    this.copies.forEach(({ rect }, i) => g.drawImage(this.front, ...rect, 0, i * TILE, TILE, TILE));
    const { data } = g.getImageData(0, 0, TILE, TILE * DEPTHS);
    let seen = 0;
    for (let n = 0; n < GRID * GRID; n++) {
      seen += this.copies.reduce((left, { at }) => left * (1 - data[at[n]] / 255), 1);
    }
    return 1 - seen / GRID ** 2;
  }

  alphaAt(canvas, x, y) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return 0;
    return canvas.getContext('2d').getImageData(Math.floor(x), Math.floor(y), 1, 1).data[3];
  }

  // ---- edits -------------------------------------------------------------

  /** Copy `result` into `surface` inside `rect`, as one undo step. */
  replace(surface, result, rect) {
    const before = copyCanvas(surface, rect);
    const after = copyCanvas(result, rect);
    const put = (patch) => {
      within(surface.getContext('2d'), rect, (g) => {
        g.clearRect(rect.x, rect.y, rect.w, rect.h);
        g.drawImage(patch, rect.x, rect.y);
      });
      surface.revision = (surface.revision || 0) + 1;
      this.compose(rect);
    };
    this.record(rect.w * rect.h * 8, () => put(before), () => put(after));
  }

  /** Do something undoable, now. */
  record(bytes, undo, redo) {
    redo();
    this.history.push({ bytes, undo, redo });
  }

  /** Change the list of sheets. */
  arrange(sheets, active = this.active, bytes = 0) {
    const was = { sheets: this.sheets, active: this.active, editMask: this.editMask };
    const now = { sheets, active, editMask: active === this.active && this.editMask };
    const put = (state) => {
      Object.assign(this, state);
      this.compose();
    };
    this.record(bytes, () => put(was), () => put(now));
  }

  /** Change one property of a sheet. `from` is its value before any preview. */
  setProp(sheet, key, value, from = sheet[key]) {
    if (from === value) return;
    const put = (v) => {
      sheet[key] = v;
      if (key === 'mask' && !v) this.editMask = false;
      this.compose();
    };
    this.record(key === 'mask' ? this.w * this.h * 4 : 0, () => put(from), () => put(value));
  }

  select(selection) {
    const was = this.selection;
    if (was === selection) return;
    const put = (s) => {
      this.selection = s;
      this.selectionStale = true;
    };
    this.record(selection ? this.w * this.h * 4 : 0, () => put(was), () => put(selection));
  }

  /**
   * Cut every sheet down to a rectangle of whole pixels. `then` is told, now
   * and whenever this is undone or redone, whether the picture is the cut one.
   */
  crop(rect, then) {
    const { w, h, sheets, active, editMask, selection } = this;
    const was = { w, h, sheets, active, editMask, selection };
    const cut = sheets.map((s) => (s.kind === 'copy' ? s : makeSheet(rect.w, rect.h, {
      name: s.name,
      canvas: copyCanvas(s.canvas, rect),
      mask: s.mask && copyCanvas(s.mask, rect),
      opacity: s.opacity,
      blend: s.blend,
      visible: s.visible,
      lockAlpha: s.lockAlpha,
    })));
    const now = { w: rect.w, h: rect.h, sheets: cut, active: cut[sheets.indexOf(active)], editMask, selection: null };
    const put = (state, isCut) => {
      then(isCut);
      this.become(state);
    };
    const bytes = (w * h + rect.w * rect.h) * 4 * sheets.length;
    this.record(bytes, () => put(was, false), () => put(now, true));
  }

  /** Bake a sheet and the one under it into a single sheet. */
  mergeDown(sheet) {
    const i = this.sheets.indexOf(sheet);
    const under = this.sheets[i - 1];
    if (!under || under.kind !== 'paint' || sheet.kind !== 'paint') return false;
    const result = makeSheet(this.w, this.h, { name: under.name, blend: under.blend });
    const g = result.canvas.getContext('2d');
    g.globalAlpha = under.opacity;
    g.drawImage(this.flatten(under, this.all), 0, 0);
    g.globalAlpha = sheet.opacity;
    g.globalCompositeOperation = sheet.blend;
    g.drawImage(this.flatten(sheet, this.all), 0, 0);
    this.arrange(this.sheets.toSpliced(i - 1, 2, result), result, this.w * this.h * 4);
    return true;
  }

  duplicate(sheet) {
    const twin = makeSheet(this.w, this.h, {
      name: `${sheet.name} copy`,
      canvas: copyCanvas(sheet.canvas),
      mask: sheet.mask && copyCanvas(sheet.mask),
      opacity: sheet.opacity,
      blend: sheet.blend,
      visible: sheet.visible,
    });
    this.insert(twin, sheet);
  }

  insert(sheet, above = this.active) {
    const at = this.sheets.indexOf(above) + 1;
    this.arrange(this.sheets.toSpliced(at, 0, sheet), sheet, this.w * this.h * 4);
  }

  // ---- working on the selected area --------------------------------------

  /** `source` cut down to the selection, or a plain copy without one. */
  picked(source) {
    const c = copyCanvas(source);
    if (this.selection) {
      const g = c.getContext('2d');
      g.globalCompositeOperation = 'destination-in';
      g.drawImage(this.selection, 0, 0);
      g.globalCompositeOperation = 'source-over';
    }
    return c;
  }

  fill(color) {
    const paint = makeCanvas(this.w, this.h);
    const g = paint.getContext('2d');
    g.fillStyle = color;
    g.fillRect(0, 0, this.w, this.h);
    this.stampOnSurface(this.picked(paint));
  }

  /** Draw a full-size canvas onto the active surface. */
  stampOnSurface(paint) {
    const { surface } = this;
    const result = copyCanvas(surface);
    const g = result.getContext('2d');
    if (surface === this.active.canvas && this.active.lockAlpha) g.globalCompositeOperation = 'source-atop';
    g.drawImage(paint, 0, 0);
    this.replace(surface, result, this.all);
  }

  erasePicked() {
    const { surface } = this;
    const result = copyCanvas(surface);
    const g = result.getContext('2d');
    if (this.selection) {
      g.globalCompositeOperation = 'destination-out';
      g.drawImage(this.selection, 0, 0);
    } else {
      g.clearRect(0, 0, this.w, this.h);
    }
    this.replace(surface, result, this.all);
  }
}
