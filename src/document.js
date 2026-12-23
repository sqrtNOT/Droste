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
    this.revision = 0;
    this.load(4, 3, [makeCopySheet()]);
  }

  /** Replace the whole document. Sheets are listed from the bottom up. */
  load(w, h, sheets) {
    this.w = w;
    this.h = h;
    this.sheets = sheets;
    this.live.clear();
    this.active = [...sheets].reverse().find((s) => s.kind === 'paint') ?? sheets[0];
    this.editMask = false;
    this.selection = null;
    this.selectionStale = true;
    this.back = makeCanvas(w, h);
    this.front = makeCanvas(w, h);
    this.scratch = makeCanvas(w, h);
    this.history.clear();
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
    const corners = this.r.frameCorners(depth).map(([x, y]) => this.toPixel(x, y));
    const mx = (corners[0][0] + corners[2][0]) / 2;
    const my = (corners[0][1] + corners[2][1]) / 2;
    const side = Math.min(this.w, this.h) * this.r.scale ** depth;
    const k = Math.max(0, 1 - 4 / side);
    g.beginPath();
    g.rect(0, 0, this.w, this.h);
    corners.forEach(([x, y], i) => {
      const p = [mx + (x - mx) * k, my + (y - my) * k];
      if (i) g.lineTo(...p);
      else g.moveTo(...p);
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
    if (this.live.size === 0) this.revision += 1;
  }

  /** Everything flattened into one new canvas, without the nested copy. */
  merged() {
    const c = copyCanvas(this.back);
    c.getContext('2d').drawImage(this.front, 0, 0);
    return c;
  }

  /**
   * True when nesting has to stop at the current picture: the copy is hidden,
   * or something in front covers the limit point, so the endless larger
   * pictures would hide everything else.
   */
  get closed() {
    // Reading a pixel back is slow, so a stroke in progress keeps the old answer.
    const key = `${this.r.cx},${this.r.cy},${this.copy.visible},${this.revision}`;
    if (this.closedKey !== key) {
      this.closedKey = key;
      const [x, y] = this.toPixel(this.r.cx, this.r.cy);
      this.closedCache = !this.copy.visible
        || !this.r.contains(this.r.cx, this.r.cy)
        || this.alphaAt(this.front, x, y) > 140;
    }
    return this.closedCache;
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

  /** Bake a sheet and the one under it into a single sheet. */
  mergeDown(sheet) {
    const i = this.sheets.indexOf(sheet);
    const under = this.sheets[i - 1];
    if (!under || under.kind !== 'paint' || sheet.kind !== 'paint') return false;
    const result = makeSheet(this.w, this.h, {
      name: under.name, opacity: under.opacity, blend: under.blend,
    });
    const g = result.canvas.getContext('2d');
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
