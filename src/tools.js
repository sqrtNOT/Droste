/** Pointer gestures on the stage, and the guides drawn above the picture. */

import { StrokePath } from './stroke.js';
import { KNOB } from './transform.js';
import { MAX_SCALE } from './recursion.js';
import { apply3, invert3 } from './flow.js';
import { MAX_CORNERS, box, loosened } from './outline.js';

export const STROKES = ['brush', 'eraser', 'clone', 'smudge', 'slice'];
export const OUTLINES = ['lasso', 'box', 'ellipse'];
const INK = '#ef7d3a';
const CORNERS = [[-1, -1], [1, -1], [1, 1], [-1, 1]];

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
    else if (tool === 'frame') this.gesture = this.grabFrame(q, e) ?? { kind: 'pan', last: q };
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
    // Shift continues in a straight line from the end of the last stroke,
    // unless the view has left it so far behind that the line would never end.
    const from = e.shiftKey && this.lastEnd && app.view.find(this.lastEnd);
    if (from && Math.hypot(...from) < 60_000) {
      path.start(...from, 1, e.timeStamp);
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
    } else if (g.kind === 'frame') {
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
      this.lastEnd = app.view.mark(...g.last);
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

  /** The box that the frame's handles sit on, in picture coordinates. */
  hold() {
    const { recursion: r, state } = this.app;
    // Slanting moves the corners of the whole picture. Otherwise it is handier
    // to have hold of the shape itself, which can be much smaller.
    if (r.polygon && state.corners !== 'free') return box(r.polygon);
    return { x0: -r.aspect / 2, y0: -0.5, x1: r.aspect / 2, y1: 0.5 };
  }

  corners() {
    const { recursion, view } = this.app;
    const { x0, y0, x1, y1 } = this.hold();
    const place = recursion.nesting(1);
    return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map((p) => view.fromScene(...apply3(place, ...p)));
  }

  /** The copy's edge on the big picture, following any spiral. */
  drawOutline(g) {
    const { recursion, view } = this.app;
    const edge = recursion.frameOutline();
    const steps = Math.ceil(96 / edge.length);
    const path = new Path2D();
    let last = null;
    for (let i = 0; i < edge.length; i++) {
      const [a, b] = [edge[i], edge[(i + 1) % edge.length]];
      for (let j = 0; j <= steps; j++) {
        const t = j / steps;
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

  /** Frame handles on screen: corners, sides and the turning knob. */
  frameGrips() {
    const corners = this.corners();
    const mid = (i, j) => [(corners[i][0] + corners[j][0]) / 2, (corners[i][1] + corners[j][1]) / 2];
    const top = mid(0, 1);
    const middle = mid(0, 2);
    const d = Math.hypot(top[0] - middle[0], top[1] - middle[1]) || 1;
    const knob = [0, 1].map((i) => top[i] + ((top[i] - middle[i]) / d) * 28);
    // A small frame keeps to its corners, and leaves its middle to move it by.
    const room = Math.min(...corners.map((p, i) => Math.hypot(p[0] - corners[(i + 1) % 4][0], p[1] - corners[(i + 1) % 4][1])));
    const sides = room > KNOB * 5 ? [top, mid(1, 2), mid(2, 3), mid(3, 0)] : [];
    return { corners, sides, top, knob, reach: Math.max(5, Math.min(KNOB + 4, room / 3)) };
  }

  /**
   * Handles for the corners of a polygon, and one halfway along each side that
   * is long enough, to pull a new corner out of. Null unless they are in use.
   */
  pointGrips() {
    const { recursion: r, state, view } = this.app;
    if (state.corners !== 'points' || !r.polygon) return null;
    const points = r.frameOutline().map((p) => view.fromScene(...p));
    const between = points.map((p, i) => {
      const next = points[(i + 1) % points.length];
      const long = Math.hypot(next[0] - p[0], next[1] - p[1]) > KNOB * 4;
      return long && points.length < MAX_CORNERS ? [(p[0] + next[0]) / 2, (p[1] + next[1]) / 2] : null;
    });
    return { points, between };
  }

  /** Are corners being pulled one at a time, rather than resizing? */
  pulling(e) {
    return Boolean(e?.ctrlKey || e?.metaKey) !== (this.app.state.corners === 'free');
  }

  frameHit(q) {
    const grips = this.pointGrips();
    if (grips) {
      const nearest = (list) => list.reduce((best, p, i) => {
        const d = p ? Math.hypot(p[0] - q[0], p[1] - q[1]) : Infinity;
        return d < best[1] ? [i, d] : best;
      }, [-1, KNOB + 4])[0];
      const index = nearest(grips.points);
      if (index >= 0) return { how: 'point', index };
      const after = nearest(grips.between);
      if (after >= 0) return { how: 'point', index: after, add: true };
      return this.app.recursion.inFrame(...this.app.view.toScene(...q)) ? { how: 'move' } : null;
    }
    const { corners, sides, knob, reach } = this.frameGrips();
    const near = (p) => Math.hypot(p[0] - q[0], p[1] - q[1]) < reach;
    if (near(knob)) return { how: 'turn' };
    const corner = corners.findIndex(near);
    if (corner >= 0) return { how: 'size', sign: CORNERS[corner] };
    const side = sides.findIndex(near);
    if (side >= 0) return { how: 'size', sign: [[0, -1], [1, 0], [0, 1], [-1, 0]][side] };
    return this.app.recursion.inFrame(...this.app.view.toScene(...q)) ? { how: 'move' } : null;
  }

  grabFrame(q, e) {
    const hit = this.frameHit(q);
    if (!hit) return null;
    this.app.pause();
    if (hit.how === 'point') return this.grabPoint(hit, q, e);
    const pull = hit.how === 'size' && this.pulling(e);
    return {
      kind: 'frame', ...hit, how: pull ? 'pull' : hit.how, before: this.app.recursion.params(), grab: this.app.view.toScene(...q), hold: this.hold(),
    };
  }

  /** Take hold of a corner of the shape, or of a new one; Alt removes it. */
  grabPoint({ index, add }, q, e) {
    const { recursion: r, view } = this.app;
    const before = r.params();
    const { points } = loosened(r.shape, r.aspect);
    const toPicture = invert3(r.nesting(1));
    const g = { kind: 'frame', how: 'point', index, before, points, toPicture, grab: apply3(toPicture, ...view.toScene(...q)) };
    if (add) {
      const [a, b] = [points[index], points[(index + 1) % points.length]];
      points.splice(index + 1, 0, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
      g.index += 1;
    } else if (e.altKey) {
      g.how = 'done';
      if (points.length <= 3) this.app.notify('A shape needs at least three corners.', 3);
      else this.reshape(g, points.filter((_, i) => i !== index));
    }
    return g;
  }

  /** From where it was when the drag began, so nothing it did adds up. */
  reshape(g, points) {
    if (this.app.recursion.set({ ...g.before, shape: { points } })) return;
    this.app.notify('That would leave too little of the shape.', 3);
  }

  /** Move one corner, or both ends of a side, and leave the others alone. */
  pullFrame(from, sign, dx, dy) {
    const { recursion: r } = this.app;
    const c = Math.cos(from.angle);
    const s = Math.sin(from.angle);
    const x = (dx * c + dy * s) / from.sx;
    const y = (dy * c - dx * s) / from.sy;
    const goal = from.pull.map((v, i) => {
      const [cx, cy] = CORNERS[i >> 1];
      const moves = (sign[0] === 0 || sign[0] === cx) && (sign[1] === 0 || sign[1] === cy);
      return moves ? v + (i % 2 ? y : x) : v;
    });
    if (r.set({ pull: goal })) return;
    // A frame that would fold over goes as far that way as it can.
    const start = r.pull;
    const part = (t) => r.set({ pull: start.map((v, i) => v + (goal[i] - v) * t) });
    let reached = 0;
    for (let i = 1, step = 0.5; i <= 9; i++, step /= 2) if (part(reached + step)) reached += step;
    this.app.notify('That is as far as this can go with the other corners where they are.', 3);
  }

  dragFrame(g, q, e) {
    const { app } = this;
    const r = app.recursion;
    const { before: from, grab } = g;
    if (g.how === 'done') return;
    if (g.how === 'point') {
      const [x, y] = apply3(g.toPicture, ...app.view.toScene(...q));
      const within = (v) => Math.max(-1, Math.min(1, v));
      const [px, py] = g.points[g.index];
      this.reshape(g, g.points.with(g.index, [within(px + ((x - grab[0]) * 2) / r.aspect), within(py + (y - grab[1]) * 2)]));
      app.syncFrame();
      return;
    }
    let [zx, zy] = app.view.toScene(...q);
    // An upright copy catches on the picture's edges, so the two can meet.
    const reach = Math.abs(from.angle) < 0.002 && !r.pulled && r.shape === 'rectangle' ? 8 / app.view.height : 0;
    const snap = (v, edge) => (Math.abs(Math.abs(v) - edge) < reach ? Math.sign(v) * edge : v);

    if (g.how === 'move') {
      const place = (f, half, edge) => {
        for (const side of [-half, half]) {
          const at = snap(f + side, edge);
          if (at !== f + side) return at - side;
        }
        return f;
      };
      r.set({
        fx: place(from.fx + zx - grab[0], (r.aspect * from.sx) / 2, r.aspect / 2),
        fy: place(from.fy + zy - grab[1], from.sy / 2, 0.5),
      });
    } else if (g.how === 'turn') {
      let angle = from.angle + Math.atan2(zy - from.fy, zx - from.fx) - Math.atan2(grab[1] - from.fy, grab[0] - from.fx);
      if (e.shiftKey) angle = Math.round(angle / (Math.PI / 12)) * (Math.PI / 12);
      r.set({ angle });
    } else if (g.how === 'pull') {
      r.set(from);
      this.pullFrame(from, g.sign, zx - grab[0], zy - grab[1]);
    } else {
      // The opposite corner or side holds still, or the middle with Alt.
      const [ax, ay] = g.sign;
      const c = Math.cos(from.angle);
      const s = Math.sin(from.angle);
      const { x0: left, y0: top, x1: right, y1: bottom } = g.hold;
      const [wide, tall] = [right - left, bottom - top];
      const was = [wide * from.sx, tall * from.sy];
      // From the middle of the picture to the middle of what is held.
      const off = (sx, sy) => {
        const [mx, my] = [((left + right) / 2) * sx, ((top + bottom) / 2) * sy];
        return [mx * c - my * s, mx * s + my * c];
      };
      const [ox, oy] = off(from.sx, from.sy);
      const [midX, midY] = [from.fx + ox, from.fy + oy];
      // Follow the corner of the plain rectangle, wherever it has been pulled.
      zx += midX + (ax * was[0] * c - ay * was[1] * s) / 2 - grab[0];
      zy += midY + (ax * was[0] * s + ay * was[1] * c) / 2 - grab[1];
      const hold = e.altKey ? 0 : 1;
      const x0 = midX - (hold * (ax * was[0] * c - ay * was[1] * s)) / 2;
      const y0 = midY - (hold * (ax * was[0] * s + ay * was[1] * c)) / 2;
      const free = ax === 0 || ay === 0 || e.shiftKey || !app.state.keepShape;
      const dx = (free ? snap(zx, r.aspect / 2) : zx) - x0;
      const dy = (free ? snap(zy, 0.5) : zy) - y0;
      let w = ax ? (dx * c + dy * s) * ax * (2 - hold) : was[0];
      let h = ay ? (dy * c - dx * s) * ay * (2 - hold) : was[1];
      if (!free) {
        const k = Math.max(0, (w * was[0] + h * was[1]) / (was[0] ** 2 + was[1] ** 2));
        const most = Math.min(MAX_SCALE / from.sx, MAX_SCALE / from.sy);
        w = was[0] * Math.min(k, most);
        h = was[1] * Math.min(k, most);
      }
      r.set({ sx: w / wide, sy: h / tall });
      const mx = (hold * ax * r.sx * wide) / 2;
      const my = (hold * ay * r.sy * tall) / 2;
      const [nx, ny] = off(r.sx, r.sy);
      r.set({ fx: x0 + mx * c - my * s - nx, fy: y0 + mx * s + my * c - ny });
    }
    app.syncFrame();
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
    if (state.tool === 'frame') {
      const { corners, sides, top, knob } = this.frameGrips();
      const grips = this.pointGrips();
      if (recursion.shape !== 'rectangle') {
        const edge = new Path2D();
        recursion.frameOutline().forEach((p, i) => {
          const at = view.fromScene(...p);
          if (i) edge.lineTo(...at);
          else edge.moveTo(...at);
        });
        edge.closePath();
        outlined(g, edge, INK);
      }
      if (grips) {
        dots(g, grips.between.filter(Boolean), '#efe8d9', 3.5);
        // A shape with many corners gets small ones, to leave its edge in sight.
        const { points } = grips;
        const length = points.reduce((sum, p, i) => sum + Math.hypot(p[0] - points.at(i - 1)[0], p[1] - points.at(i - 1)[1]), 0);
        dots(g, points, INK, length / points.length > KNOB * 2.5 ? undefined : 3.5);
      } else {
        const stem = new Path2D();
        stem.moveTo(...top);
        stem.lineTo(...knob);
        outlined(g, stem, INK);
        handles(g, corners, [...sides, knob], state.corners === 'free');
      }
    } else if (state.outline && app.doc.copy.visible) this.drawOutline(g);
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
      return !hit ? 'grab' : hit.how === 'move' ? 'move' : 'crosshair';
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

function handles(g, corners, extra = [], free = false) {
  const box = new Path2D();
  corners.forEach((p, i) => (i ? box.lineTo(...p) : box.moveTo(...p)));
  box.closePath();
  outlined(g, box, INK);
  // Corners that move on their own are drawn solid.
  dots(g, corners, free ? INK : '#efe8d9');
  dots(g, extra, '#efe8d9');
}

function dots(g, points, color, size = KNOB / 2 + 1) {
  g.fillStyle = color;
  g.strokeStyle = '#131c23';
  g.lineWidth = 1.5;
  for (const [x, y] of points) {
    g.beginPath();
    g.arc(x, y, size, 0, 7);
    g.fill();
    g.stroke();
  }
}
