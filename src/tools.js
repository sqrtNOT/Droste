/** Pointer gestures on the stage, and the guides drawn above the picture. */

export const SHAPES = ['lasso', 'box', 'ellipse'];
const HANDLE = 11;

export class Tools {
  constructor(app, view, overlay) {
    this.app = app;
    this.canvas = view;
    this.overlay = overlay;
    this.pointers = new Map();
    this.gesture = null;
    this.hover = null;
    this.spaceHeld = false;

    view.addEventListener('pointerdown', (e) => this.down(e));
    view.addEventListener('pointermove', (e) => this.move(e));
    view.addEventListener('pointerup', (e) => this.up(e));
    view.addEventListener('pointercancel', (e) => this.up(e, true));
    view.addEventListener('pointerleave', () => {
      this.hover = null;
      app.invalidate();
    });
    view.addEventListener('contextmenu', (e) => e.preventDefault());
    view.addEventListener('wheel', (e) => this.wheel(e), { passive: false });
  }

  /** Event position in pixels from the centre of the stage. */
  at(e) {
    const b = this.canvas.getBoundingClientRect();
    return [e.clientX - b.left - b.width / 2, e.clientY - b.top - b.height / 2];
  }

  modeFor(e) {
    const { mode } = this.app.state;
    if (!e.altKey) return mode;
    return mode === 'cut' ? 'restore' : 'cut';
  }

  wheel(e) {
    e.preventDefault();
    if (this.gesture) return;
    const unit = e.deltaMode === 1 ? 18 : e.deltaMode === 2 ? 300 : 1;
    const delta = Math.max(-240, Math.min(240, (e.deltaY || e.deltaX) * unit));
    // Trackpad pinches arrive as ctrl + wheel and always follow the pointer.
    const factor = Math.exp(-delta * (e.ctrlKey ? 0.01 : 0.0016));
    this.app.zoom(factor, this.app.state.aimCursor || e.ctrlKey ? this.at(e) : null);
  }

  down(e) {
    this.canvas.focus({ preventScroll: true });
    this.canvas.setPointerCapture(e.pointerId);
    const q = this.at(e);
    this.pointers.set(e.pointerId, q);
    if (this.pointers.size === 2) {
      if (this.gesture?.painting) this.app.mask.cancel();
      this.gesture = { kind: 'pinch' };
      return;
    }
    if (this.gesture) return;

    const { state, view, mask } = this.app;
    if (e.button !== 0 || this.spaceHeld || state.tool === 'pan') {
      this.gesture = { kind: 'pan', last: q };
    } else if (state.tool === 'frame') {
      this.gesture = this.grabFrame(q) ?? { kind: 'pan', last: q };
    } else {
      this.app.pause();
      mask.begin();
      const mode = this.modeFor(e);
      const loc = view.locate(...q);
      if (!loc) return;
      const layer = mask.targetLayer(view, loc, mode);
      const needsLayer = state.tool === 'wand' || state.target === 'lock';
      if (layer === null && needsLayer) {
        this.app.notify('This spot is already cut. Start on a part of the picture that is still there.');
        return;
      }
      if (state.tool === 'wand') {
        const p = view.onLayer(loc, layer);
        mask.wand(p.x, p.y, state.tolerance, mode);
        this.app.edited(mask.commit());
        return;
      }
      const locked = state.target === 'lock';
      const isShape = SHAPES.includes(state.tool);
      const stroke = {
        mode,
        hardness: state.hardness,
        through: state.through > 6 ? Infinity : state.through,
        layer: locked ? (isShape ? view.canonicalLayer(loc, layer) : layer) : null,
        arg: loc.arg,
      };
      this.gesture = { kind: state.tool, start: q, last: q, points: [q], stroke, painting: true };
      if (state.tool === 'brush') mask.dab(view, ...q, state.size / 2, stroke);
    }
    this.app.invalidate();
  }

  move(e) {
    const q = this.at(e);
    this.hover = q;
    this.hoverMode = this.modeFor(e);
    const previous = this.pointers.get(e.pointerId);
    const g = this.gesture;
    const { app } = this;
    app.invalidate();
    if (!previous || !g) return;

    if (g.kind === 'pinch') {
      const other = [...this.pointers].find(([id]) => id !== e.pointerId)?.[1];
      if (other) {
        const was = Math.hypot(previous[0] - other[0], previous[1] - other[1]);
        const now = Math.hypot(q[0] - other[0], q[1] - other[1]);
        app.view.pan((q[0] - previous[0]) / 2, (q[1] - previous[1]) / 2);
        if (was > 10 && now > 10) {
          app.zoom(now / was, [(q[0] + other[0]) / 2, (q[1] + other[1]) / 2]);
        }
      }
    } else if (g.kind === 'pan') {
      app.view.pan(q[0] - g.last[0], q[1] - g.last[1]);
    } else if (g.kind === 'move-frame' || g.kind === 'turn-frame') {
      this.dragFrame(g, q, e);
    } else if (g.kind === 'brush') {
      this.line(g.last, q, g.stroke);
    } else if (g.kind === 'lasso') {
      const [lx, ly] = g.points[g.points.length - 1];
      if (Math.hypot(q[0] - lx, q[1] - ly) > 2) g.points.push(q);
    } else if (e.shiftKey && g.kind !== 'slice') {
      // Shift keeps a box square and an ellipse round.
      const side = Math.max(Math.abs(q[0] - g.start[0]), Math.abs(q[1] - g.start[1]));
      g.last = [
        g.start[0] + side * Math.sign(q[0] - g.start[0]),
        g.start[1] + side * Math.sign(q[1] - g.start[1]),
      ];
      this.pointers.set(e.pointerId, q);
      return;
    }
    g.last = q;
    this.pointers.set(e.pointerId, q);
  }

  up(e, cancelled = false) {
    this.pointers.delete(e.pointerId);
    const g = this.gesture;
    if (!g || (g.kind === 'pinch' && this.pointers.size > 0)) return;
    this.gesture = null;
    const { app } = this;
    if (cancelled && g.painting) {
      app.mask.cancel();
    } else if (g.painting) {
      if (g.kind === 'slice') {
        g.stroke.arg = null;
        const loc = app.view.locate(...g.start);
        if (loc) g.stroke.arg = loc.arg;
        this.line(g.start, g.last, g.stroke);
      } else if (g.kind !== 'brush') {
        const shape = rasterize(this.outline(g), app.view);
        if (shape) app.mask.fill(app.view, shape, g.stroke);
      }
      app.edited(app.mask.commit());
    } else if (g.before) {
      app.frameEdited(g.before);
    }
    app.invalidate();
  }

  line(a, b, stroke) {
    const radius = this.app.state.size / 2;
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / Math.max(1, radius * 0.25)));
    for (let i = 1; i <= n; i++) {
      this.app.mask.dab(
        this.app.view,
        a[0] + ((b[0] - a[0]) * i) / n,
        a[1] + ((b[1] - a[1]) * i) / n,
        radius,
        stroke,
      );
    }
  }

  outline(g) {
    if (g.kind === 'lasso') return g.points;
    const [ax, ay] = g.start;
    const [bx, by] = g.last;
    if (g.kind === 'box') return [[ax, ay], [bx, ay], [bx, by], [ax, by]];
    return Array.from({ length: 96 }, (_, i) => {
      const t = (i / 96) * Math.PI * 2;
      return [
        (ax + bx) / 2 + (Math.cos(t) * (bx - ax)) / 2,
        (ay + by) / 2 + (Math.sin(t) * (by - ay)) / 2,
      ];
    });
  }

  // ---- the nested copy's frame -------------------------------------------

  corners() {
    return this.app.recursion.frameCorners().map((p) => this.app.view.fromScene(...p));
  }

  frameHit(q) {
    const corners = this.corners();
    const corner = corners.findIndex((c) => Math.hypot(c[0] - q[0], c[1] - q[1]) < HANDLE + 4);
    if (corner >= 0) return { corner };
    const z = this.app.view.toScene(...q);
    return this.app.mask.inFrame(...z) ? { corner: -1 } : null;
  }

  grabFrame(q) {
    const hit = this.frameHit(q);
    if (!hit) return null;
    this.app.pause();
    const r = this.app.recursion;
    const before = r.params();
    if (hit.corner < 0) {
      return { kind: 'move-frame', last: q, before, grab: this.app.view.toScene(...q) };
    }
    const w = r.aspect / 2;
    return { kind: 'turn-frame', last: q, before, local: [[-w, -0.5], [w, -0.5], [w, 0.5], [-w, 0.5]][hit.corner] };
  }

  dragFrame(g, q, e) {
    const [zx, zy] = this.app.view.toScene(...q);
    const r = this.app.recursion;
    if (g.kind === 'move-frame') {
      r.set({ fx: g.before.fx + zx - g.grab[0], fy: g.before.fy + zy - g.grab[1] });
    } else {
      const dx = zx - r.fx;
      const dy = zy - r.fy;
      const scale = Math.hypot(dx, dy) / Math.hypot(...g.local);
      const angle = Math.atan2(dy, dx) - Math.atan2(g.local[1], g.local[0]);
      r.set({ scale, angle: e.shiftKey ? g.before.angle : angle });
    }
    this.app.syncFrame();
  }

  // ---- guides ------------------------------------------------------------

  draw(dpr) {
    const { app, overlay } = this;
    const { state, view, recursion } = app;
    const g = overlay.getContext('2d');
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, overlay.width, overlay.height);
    g.setTransform(dpr, 0, 0, dpr, overlay.width / 2, overlay.height / 2);
    const mode = this.gesture?.stroke?.mode ?? this.hoverMode ?? state.mode;
    const color = mode === 'cut' ? '#ff6f5e' : '#45c9a1';

    if (state.limit || state.tool === 'frame') {
      const [x, y] = view.fromScene(recursion.cx, recursion.cy);
      const cross = new Path2D();
      for (const [a, b] of [[4, 14], [-4, -14]]) {
        cross.moveTo(x + a, y);
        cross.lineTo(x + b, y);
        cross.moveTo(x, y + a);
        cross.lineTo(x, y + b);
      }
      outlined(g, cross, '#ef7d3a');
    }

    if (state.tool === 'frame') {
      const c = this.corners();
      const box = new Path2D();
      c.forEach((p, i) => (i ? box.lineTo(...p) : box.moveTo(...p)));
      box.closePath();
      outlined(g, box, '#ef7d3a');
      for (const [x, y] of c) {
        g.fillStyle = '#efe8d9';
        g.strokeStyle = '#131c23';
        g.lineWidth = 1.5;
        g.beginPath();
        g.arc(x, y, HANDLE / 2 + 1, 0, 7);
        g.fill();
        g.stroke();
      }
    }

    const s = this.gesture;
    if (s?.painting && s.kind === 'slice') {
      const line = new Path2D();
      line.moveTo(...s.start);
      line.lineTo(...s.last);
      g.globalAlpha = 0.45;
      g.strokeStyle = color;
      g.lineWidth = state.size;
      g.lineCap = 'round';
      g.stroke(line);
      g.globalAlpha = 1;
      outlined(g, line, color);
    } else if (s?.painting && SHAPES.includes(s.kind)) {
      const path = new Path2D();
      this.outline(s).forEach((p, i) => (i ? path.lineTo(...p) : path.moveTo(...p)));
      path.closePath();
      g.globalAlpha = 0.25;
      g.fillStyle = color;
      g.fill(path);
      g.globalAlpha = 1;
      outlined(g, path, color);
    }

    const brushing = (state.tool === 'brush' || state.tool === 'slice') && !this.spaceHeld;
    if (brushing && this.hover && s?.kind !== 'pan') {
      const ring = new Path2D();
      ring.arc(...this.hover, state.size / 2, 0, 7);
      outlined(g, ring, color);
    }
    this.canvas.style.cursor = this.cursor(brushing);
  }

  cursor(brushing) {
    if (this.gesture?.kind === 'pan') return 'grabbing';
    if (brushing) return 'none';
    const { tool } = this.app.state;
    if (this.spaceHeld || tool === 'pan') return 'grab';
    if (tool === 'frame') {
      const hit = this.hover && this.frameHit(this.hover);
      return !hit ? 'grab' : hit.corner < 0 ? 'move' : 'crosshair';
    }
    return 'crosshair';
  }
}

function outlined(g, path, color) {
  g.lineCap = 'round';
  g.strokeStyle = 'rgba(19,28,35,.75)';
  g.lineWidth = 3.5;
  g.stroke(path);
  g.strokeStyle = color;
  g.lineWidth = 1.5;
  g.stroke(path);
}

/** Turn an outline into antialiased coverage bytes, clipped to the view. */
function rasterize(points, view) {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const x = Math.floor(Math.max(-view.w / 2, Math.min(...xs)));
  const y = Math.floor(Math.max(-view.h / 2, Math.min(...ys)));
  const w = Math.ceil(Math.min(view.w / 2, Math.max(...xs))) - x;
  const h = Math.ceil(Math.min(view.h / 2, Math.max(...ys))) - y;
  if (points.length < 3 || w < 2 || h < 2) return null;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.translate(-x, -y);
  g.beginPath();
  points.forEach((p, i) => (i ? g.lineTo(...p) : g.moveTo(...p)));
  g.fill();
  const rgba = g.getImageData(0, 0, w, h).data;
  const data = new Uint8Array(w * h);
  for (let i = 0; i < data.length; i++) data[i] = rgba[i * 4 + 3];
  return { x, y, w, h, data };
}
