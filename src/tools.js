/** Pointer gestures on the stage, and the guides drawn above the picture. */

import { StrokePath } from './stroke.js';
import { KNOB } from './transform.js';

export const STROKES = ['brush', 'eraser', 'clone', 'smudge', 'slice'];
export const OUTLINES = ['lasso', 'box', 'ellipse'];
const INK = '#ef7d3a';

export class Tools {
  constructor(app, view, overlay) {
    this.app = app;
    this.canvas = view;
    this.overlay = overlay;
    this.pointers = new Map();
    this.gesture = null;
    this.hover = null;
    this.spaceHeld = false;
    this.lastEnd = null;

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

  wheel(e) {
    e.preventDefault();
    if (this.gesture) return;
    const unit = e.deltaMode === 1 ? 18 : e.deltaMode === 2 ? 300 : 1;
    const delta = Math.max(-240, Math.min(240, (e.deltaY || e.deltaX) * unit));
    // Trackpad pinches arrive as ctrl + wheel and always follow the pointer.
    const factor = Math.exp(-delta * (e.ctrlKey ? 0.01 : 0.0016));
    this.app.zoom(factor, this.app.state.aimCursor || e.ctrlKey ? this.at(e) : null);
  }

  /** The tool in effect, allowing for keys held down. */
  toolFor(e) {
    const { tool } = this.app.state;
    if (this.spaceHeld || e.button === 1 || e.button === 2) return 'pan';
    if (e.altKey && (tool === 'brush' || tool === 'fill')) return 'pick';
    return tool;
  }

  down(e) {
    this.canvas.focus({ preventScroll: true });
    this.canvas.setPointerCapture(e.pointerId);
    const q = this.at(e);
    this.hover = q;
    this.pointers.set(e.pointerId, q);
    if (this.pointers.size === 2) {
      this.abandon();
      this.gesture = { kind: 'pinch' };
      return;
    }
    if (this.gesture) return;
    const { app } = this;
    const tool = this.toolFor(e);
    app.invalidate();

    if (tool === 'pan') this.gesture = { kind: 'pan', last: q };
    else if (tool === 'frame') this.gesture = this.grabFrame(q) ?? { kind: 'pan', last: q };
    else if (tool === 'transform') {
      const grip = app.transform.active && app.transform.grab(app.view, q);
      this.gesture = grip ? { kind: 'transform', grip } : { kind: 'pan', last: q };
    } else if (tool === 'pick') {
      this.gesture = { kind: 'pick' };
      app.pickColor(q);
    } else if (tool === 'fill' || tool === 'wand') {
      app.pause();
      app.pickArea(q, tool, e);
    } else if (OUTLINES.includes(tool)) {
      app.pause();
      this.gesture = { kind: tool, start: q, last: q, points: [q], combine: combineFor(e, app.state.combine) };
    } else if (tool === 'clone' && e.altKey) {
      app.setCloneSource(q);
    } else {
      this.startStroke(tool, q, e);
    }
  }

  startStroke(tool, q, e) {
    const { app } = this;
    app.pause();
    const job = app.strokeJob(tool, q);
    if (!job) return;
    if (tool === 'slice') {
      this.gesture = { kind: 'slice', start: q, last: q, job };
      return;
    }
    app.painter.begin(job);
    const pen = e.pointerType === 'pen';
    const path = new StrokePath(job.brush, {
      fakePressure: !pen, seed: Math.floor(e.timeStamp) + 1, scaleAt: job.scaleAt,
    });
    // Shift continues in a straight line from the end of the last stroke.
    if (e.shiftKey && this.lastEnd) {
      path.start(...this.lastEnd, 1, e.timeStamp);
      path.time -= 1e6;
      app.painter.add(app.view, path.move(...q, pen ? e.pressure : 1, e.timeStamp));
    } else {
      path.start(...q, pen ? e.pressure : 1, e.timeStamp);
    }
    this.gesture = { kind: 'stroke', path, pen, last: q, job };
  }

  move(e) {
    const q = this.at(e);
    this.hover = q;
    const previous = this.pointers.get(e.pointerId);
    const g = this.gesture;
    const { app } = this;
    app.invalidate();
    if (!previous || !g) return;
    this.pointers.set(e.pointerId, q);

    if (g.kind === 'stroke') {
      const samples = e.getCoalescedEvents?.() ?? [];
      for (const s of samples.length ? samples : [e]) {
        app.painter.add(app.view, g.path.move(...this.at(s), g.pen ? s.pressure : 1, s.timeStamp));
      }
      g.last = q;
    } else if (g.kind === 'pinch') {
      const other = [...this.pointers].find(([id]) => id !== e.pointerId)?.[1];
      if (!other) return;
      const was = Math.hypot(previous[0] - other[0], previous[1] - other[1]);
      const now = Math.hypot(q[0] - other[0], q[1] - other[1]);
      app.view.pan((q[0] - previous[0]) / 2, (q[1] - previous[1]) / 2);
      if (was > 10 && now > 10) app.zoom(now / was, [(q[0] + other[0]) / 2, (q[1] + other[1]) / 2]);
    } else if (g.kind === 'pan') {
      app.view.pan(q[0] - g.last[0], q[1] - g.last[1]);
      g.last = q;
    } else if (g.kind === 'pick') {
      app.pickColor(q);
    } else if (g.kind === 'transform') {
      app.transform.drag(g.grip, app.view.toScene(...q), { free: e.shiftKey, centred: e.altKey });
    } else if (g.kind === 'move-frame' || g.kind === 'turn-frame') {
      this.dragFrame(g, q, e);
    } else if (g.kind === 'lasso') {
      const [lx, ly] = g.points[g.points.length - 1];
      if (Math.hypot(q[0] - lx, q[1] - ly) > 2) g.points.push(q);
      g.last = q;
    } else {
      g.last = q;
      if (!e.shiftKey) return;
      const dx = q[0] - g.start[0];
      const dy = q[1] - g.start[1];
      if (g.kind === 'slice') {
        // Shift holds a slice to steps of 15 degrees.
        const turn = Math.round(Math.atan2(dy, dx) / (Math.PI / 12)) * (Math.PI / 12);
        const d = Math.hypot(dx, dy);
        g.last = [g.start[0] + Math.cos(turn) * d, g.start[1] + Math.sin(turn) * d];
      } else {
        // Shift keeps a box square and an ellipse round.
        const side = Math.max(Math.abs(dx), Math.abs(dy));
        g.last = [g.start[0] + side * Math.sign(dx), g.start[1] + side * Math.sign(dy)];
      }
    }
  }

  up(e, cancelled = false) {
    this.pointers.delete(e.pointerId);
    const g = this.gesture;
    if (!g || (g.kind === 'pinch' && this.pointers.size > 0)) return;
    const { app } = this;
    app.invalidate();
    if (cancelled) {
      this.abandon();
      return;
    }
    this.gesture = null;
    if (g.kind === 'stroke') {
      app.painter.add(app.view, g.path.end());
      app.painter.end();
      this.lastEnd = g.last;
      app.edited();
    } else if (g.kind === 'slice') {
      if (Math.hypot(g.last[0] - g.start[0], g.last[1] - g.start[1]) < 3) return;
      app.painter.begin(g.job);
      const path = new StrokePath({ ...g.job.brush, pressureSize: false, pressureFlow: false }, { scaleAt: g.job.scaleAt });
      path.start(...g.start, 1, 0);
      app.painter.add(app.view, [...path.move(...g.last, 1, 1), ...path.end()]);
      app.painter.end();
      app.edited();
    } else if (OUTLINES.includes(g.kind)) {
      const small = Math.hypot(g.last[0] - g.start[0], g.last[1] - g.start[1]) < 4 && g.points.length < 6;
      app.selectOutline(small ? null : this.outline(g), g.start, g.combine);
    } else if (g.before) {
      app.frameEdited(g.before);
    }
  }

  /** Drop whatever is in progress without keeping it. */
  abandon() {
    const g = this.gesture;
    this.gesture = null;
    if (g?.kind === 'stroke') this.app.painter.cancel();
    if (g?.before) this.app.recursion.set(g.before);
  }

  /** Called every frame, so a smoothed stroke catches up while held still. */
  tick(now) {
    if (this.gesture?.kind !== 'stroke') return;
    const { app } = this;
    app.painter.add(app.view, this.gesture.path.tick(now));
    app.painter.flush();
    if (this.gesture.path.brush.smoothing > 0) app.invalidate();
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

  /** The copy's edge on the big picture, following any twist. */
  drawOutline(g) {
    const { recursion, view } = this.app;
    const corners = recursion.frameCorners();
    const path = new Path2D();
    let last = null;
    for (let i = 0; i < 4; i++) {
      const [a, b] = [corners[i], corners[(i + 1) % 4]];
      for (let j = 0; j <= 24; j++) {
        const t = j / 24;
        const p = view.fromLayer(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, 0);
        // A twist splits the edge where it passes into the next layer.
        const torn = last && recursion.twist && Math.hypot(p[0] - last[0], p[1] - last[1]) > 80;
        if (last && !torn) path.lineTo(...p);
        else path.moveTo(...p);
        last = p;
      }
    }
    g.save();
    g.setLineDash([7, 6]);
    outlined(g, path, '#45c9a1');
    g.restore();
  }

  /** The width a slice will clear, which may narrow toward the centre. */
  drawCut(g, { start, last, job }) {
    const length = Math.hypot(last[0] - start[0], last[1] - start[1]) || 1;
    const nx = -(last[1] - start[1]) / length;
    const ny = (last[0] - start[0]) / length;
    const sides = [[], []];
    for (let i = 0; i <= 64; i++) {
      const x = start[0] + ((last[0] - start[0]) * i) / 64;
      const y = start[1] + ((last[1] - start[1]) * i) / 64;
      const half = (job.brush.size * (job.scaleAt?.(x, y) ?? 1)) / 2;
      sides[0].push([x + nx * half, y + ny * half]);
      sides[1].unshift([x - nx * half, y - ny * half]);
    }
    const area = new Path2D();
    sides.flat().forEach((p, i) => (i ? area.lineTo(...p) : area.moveTo(...p)));
    g.globalAlpha = 0.4;
    g.fillStyle = INK;
    g.fill(area);
    g.globalAlpha = 1;
  }

  frameHit(q) {
    const corner = this.corners().findIndex((c) => Math.hypot(c[0] - q[0], c[1] - q[1]) < KNOB + 4);
    if (corner >= 0) return { corner };
    const z = this.app.view.toScene(...q);
    return this.app.recursion.inFrame(...z) ? { corner: -1 } : null;
  }

  grabFrame(q) {
    const hit = this.frameHit(q);
    if (!hit) return null;
    this.app.pause();
    const r = this.app.recursion;
    const before = r.params();
    if (hit.corner < 0) return { kind: 'move-frame', before, grab: this.app.view.toScene(...q) };
    const w = r.aspect / 2;
    return { kind: 'turn-frame', before, local: [[-w, -0.5], [w, -0.5], [w, 0.5], [-w, 0.5]][hit.corner] };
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
    const { app, overlay, gesture } = this;
    const { state, view, recursion } = app;
    const g = overlay.getContext('2d');
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, overlay.width, overlay.height);
    g.setTransform(dpr, 0, 0, dpr, overlay.width / 2, overlay.height / 2);

    if (state.limit || state.tool === 'frame') cross(g, view.fromScene(recursion.cx, recursion.cy), INK);
    if (state.tool === 'frame') handles(g, this.corners());
    else if (state.outline && app.doc.copy.visible) this.drawOutline(g);
    if (app.transform.active) {
      const corners = app.transform.corners(view);
      const knob = app.transform.knob(view);
      const stem = new Path2D();
      stem.moveTo((corners[0][0] + corners[1][0]) / 2, (corners[0][1] + corners[1][1]) / 2);
      stem.lineTo(...knob);
      outlined(g, stem, INK);
      handles(g, corners, [knob]);
    }

    const size = (app.brush?.size ?? 0) * (this.hover ? gesture?.job?.scaleAt?.(...this.hover) ?? 1 : 1);
    if (gesture?.kind === 'slice') {
      const line = new Path2D();
      line.moveTo(...gesture.start);
      line.lineTo(...gesture.last);
      this.drawCut(g, gesture);
      outlined(g, line, INK);
    } else if (OUTLINES.includes(gesture?.kind)) {
      const path = new Path2D();
      this.outline(gesture).forEach((p, i) => (i ? path.lineTo(...p) : path.moveTo(...p)));
      path.closePath();
      outlined(g, path, '#efe8d9');
    }

    if (state.tool === 'clone' && app.cloneSource) {
      const { x, y, layer } = app.cloneSource;
      cross(g, view.fromLayer(x, y, layer - view.layer), INK);
    }

    const brushing = STROKES.includes(state.tool) && !this.spaceHeld;
    if (brushing && this.hover && gesture?.kind !== 'pan') {
      const ring = new Path2D();
      ring.arc(...this.hover, Math.max(2, size / 2), 0, 7);
      outlined(g, ring, '#efe8d9');
      if (size > 60) cross(g, this.hover, '#efe8d9', 0, 4);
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
    if (tool === 'transform') {
      const grip = this.hover && this.app.transform.active && this.app.transform.grab(this.app.view, this.hover);
      return !grip ? 'grab' : grip.how === 'move' ? 'move' : 'crosshair';
    }
    return 'crosshair';
  }
}

export function combineFor(e, fallback) {
  if (e.shiftKey && e.altKey) return 'keep';
  if (e.shiftKey) return 'add';
  if (e.altKey) return 'cut';
  return fallback;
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

function cross(g, [x, y], color, from = 4, to = 14) {
  const path = new Path2D();
  for (const [a, b] of [[from, to], [-from, -to]]) {
    path.moveTo(x + a, y);
    path.lineTo(x + b, y);
    path.moveTo(x, y + a);
    path.lineTo(x, y + b);
  }
  outlined(g, path, color);
}

function handles(g, corners, extra = []) {
  const box = new Path2D();
  corners.forEach((p, i) => (i ? box.lineTo(...p) : box.moveTo(...p)));
  box.closePath();
  outlined(g, box, INK);
  for (const [x, y] of [...corners, ...extra]) {
    g.fillStyle = '#efe8d9';
    g.strokeStyle = '#131c23';
    g.lineWidth = 1.5;
    g.beginPath();
    g.arc(x, y, KNOB / 2 + 1, 0, 7);
    g.fill();
    g.stroke();
  }
}
