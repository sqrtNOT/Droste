import { MAX_LAYERS, Recursion, View } from './recursion.js';
import { BLENDS, Doc, copyCanvas, makeCanvas, makeCopySheet, makeSheet } from './document.js';
import { History } from './history.js';
import { Renderer } from './renderer.js';
import { Ruler } from './ruler.js';
import { OUTLINES, STROKES, Tools, combineFor } from './tools.js';
import { Painter } from './painter.js';
import { Transform } from './transform.js';
import { SheetsPanel } from './sheets-panel.js';
import { ColorPicker } from './color.js';
import { PRESETS, previewBrush } from './brushes.js';
import { REACH_ALL, outlineOnLayers } from './reach.js';
import { matchArea } from './pixels.js';
import { DEMO_FRAME, paintDemo } from './demo.js';
import * as files from './files.js';

const $ = (id) => document.getElementById(id);
const DEG = 180 / Math.PI;
const PLAIN = { ...PRESETS[0], smoothing: 0.15 };

const app = {
  state: {
    tool: 'brush',
    tab: 'paint',
    preset: 0,
    // Every stroke tool keeps its own brush, and every tool its own aim.
    brushes: {
      brush: { ...PRESETS[0] },
      eraser: { ...PLAIN, size: 60, pressureSize: false },
      clone: { ...PLAIN, size: 80, hardness: 0.4, pressureSize: false },
      smudge: { ...PLAIN, size: 60, hardness: 0.3, opacity: 0.8, spacing: 0.05, smoothing: 0, pressureSize: false },
      slice: { ...PLAIN, size: 30, hardness: 0.95, pressureSize: false },
    },
    aims: { brush: 'start', eraser: 'start', clone: 'start', smudge: 'start', slice: 'across', select: 'start' },
    reach: 1,
    taper: true, // across strokes shrink toward the limit point
    color: '#c8442f',
    other: '#efe8d9',
    recent: ['#131c23', '#1f4e6b', '#467268', '#dba64c', '#f0c48a', '#efe8d9'],
    combine: 'new',
    soften: 0,
    tolerance: 32,
    connected: true,
    sampleAll: true,
    twist: 0,
    keepShape: true, // resize the nested copy in proportion
    speed: 0.4,
    aimCursor: false,
    feather: 0,
    tint: false,
    outline: false,
    limit: false,
    background: '#131c23',
  },
  playing: false,
  recording: false,
  cloneSource: null,
  recursion: new Recursion({ aspect: 4 / 3, ...DEMO_FRAME }),
};
const { state, recursion } = app;
const history = new History();
const view = new View(recursion);
const doc = new Doc(recursion, history);
const painter = new Painter(doc);
const transform = new Transform(doc);
Object.assign(app, { view, doc, painter, transform, history });

let renderer;
let pending = false;
let lastTime = 0;
let changed = false; // since the document was opened or created

// ---- drawing --------------------------------------------------------------

app.invalidate = () => {
  if (pending) return;
  pending = true;
  requestAnimationFrame(frame);
};

const still = window.matchMedia('(prefers-reduced-motion: reduce)');

function look() {
  const n = parseInt(state.background.slice(1), 16);
  return {
    feather: state.feather,
    tint: state.tint,
    phase: still.matches ? 0 : (performance.now() / 900) % 1,
    background: [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255],
  };
}

let antsTimer = null;

function frame(now) {
  pending = false;
  const dt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;
  if (app.recording) return;
  if (app.playing) {
    view.travel(state.speed * dt);
    app.invalidate();
  }
  tools.tick(now);
  renderer.draw(view, doc, look());
  const dpr = window.devicePixelRatio || 1;
  tools.draw(dpr);
  ruler.draw(dpr);
  readout();
  if (doc.selection && !antsTimer && !still.matches) {
    antsTimer = setTimeout(() => {
      antsTimer = null;
      app.invalidate();
    }, 90);
  }
}

function readout() {
  let text = `Depth ${view.depth.toFixed(2)}`;
  if (tools.hover) {
    const loc = view.locate(...tools.hover);
    const k = loc && innermost(loc);
    text += k === null ? ' · off the picture' : ` · over layer ${k + view.layer}`;
  }
  $('readout').textContent = text;
}

function resize() {
  const { clientWidth: w, clientHeight: h } = $('stage');
  if (!w || !h || app.recording) return;
  const dpr = window.devicePixelRatio || 1;
  for (const c of [$('view'), $('overlay')]) {
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
  }
  view.resize(w, h);
  app.invalidate();
}

// ---- messages -------------------------------------------------------------

let noticeTimer;
app.notify = (text, seconds = 5) => {
  clearTimeout(noticeTimer);
  $('notice').textContent = text;
  $('notice').hidden = false;
  noticeTimer = setTimeout(() => { $('notice').hidden = true; }, seconds * 1000);
};

const attempt = (task) => async (...args) => {
  try {
    await task(...args);
  } catch (error) {
    app.notify(error.message, 8);
  }
};

/** Show a dialog and resolve with the value of the button pressed. */
function ask(id) {
  const dialog = $(id);
  dialog.returnValue = 'cancel';
  dialog.showModal();
  return new Promise((done) => {
    dialog.addEventListener('close', () => done(dialog.returnValue), { once: true });
  });
}

const mayReplace = async () => !changed || await ask('replace-dialog') === 'ok';

// ---- travel ---------------------------------------------------------------

app.zoom = (factor, at) => {
  if (!at) {
    view.zoomAbout(recursion.cx, recursion.cy, factor);
  } else {
    // Off the limit point there is only one picture's worth of detail.
    const d = Math.hypot(...view.fromScene(recursion.cx, recursion.cy));
    if (factor > 1 && d > 60_000) return;
    view.zoomAbout(...view.toScene(...at), factor);
  }
  app.invalidate();
};

app.pause = () => setPlaying(false);

function setPlaying(on) {
  if (app.playing === on) return;
  app.playing = on;
  $('play').textContent = on ? 'Pause' : 'Play';
  $('play').setAttribute('aria-pressed', on);
  lastTime = performance.now();
  app.invalidate();
}

function fit() {
  view.reset();
  app.invalidate();
}

function centre() {
  view.centerOnLimit();
  app.invalidate();
}

// ---- aiming at a layer ----------------------------------------------------

/** Innermost layer under a point, allowing for a hidden or closed copy. */
function innermost(loc) {
  const k = view.innermost(loc);
  if (!doc.closed) return k;
  const p = view.onLayer(loc, 0);
  if (!recursion.contains(p.x, p.y)) return null;
  return doc.copy.visible ? Math.max(0, k) : 0;
}

const aimKey = () => (OUTLINES.includes(state.tool) || state.tool === 'wand' ? 'select' : state.tool);

/**
 * The layer someone means when they start at a screen point: the one whose
 * front sheet they can see there if they are working on it, else the innermost.
 */
function layerAt(loc, radius = 0) {
  const inner = innermost(loc) ?? 0;
  const { active, surface } = doc;
  if (active.kind === 'paint' && doc.isFront(active) && surface === active.canvas) {
    const last = doc.closed ? 0 : inner - Math.min(MAX_LAYERS, recursion.slack + 5);
    for (let k = last; k < inner; k++) {
      const p = view.onLayer(loc, k);
      if (doc.alphaAt(doc.front, ...doc.toPixel(p.x, p.y)) > 40) return k;
    }
  }
  // A brush much bigger than a tiny copy is meant for something larger.
  let k = inner;
  while (k > (doc.closed ? 0 : -Infinity) && view.onLayer(loc, k).scale * radius > 0.5) k -= 1;
  return k;
}

function aimAt(q, radius = 0) {
  const loc = view.locate(...q);
  if (!loc) return null;
  let aim = state.aims[aimKey()] ?? 'start';
  if (aim === 'across' && !doc.copy.visible) aim = 'big';
  return { aim, loc, layer: aim === 'big' ? 0 : layerAt(loc, radius) };
}

// ---- painting -------------------------------------------------------------

/** Check that the active sheet can be edited, and say why if it cannot. */
function editable() {
  if (doc.active.kind === 'copy') {
    app.notify('The nested copy is selected. Choose a sheet to paint on, or add one.');
    return false;
  }
  if (!doc.active.visible) {
    app.notify(`"${doc.active.name}" is hidden. Show it before painting on it.`);
    return false;
  }
  return true;
}

/**
 * Brush size relative to where the stroke began, in step with the distance to
 * the limit point. A stroke then covers the same share of every layer.
 */
function taperFrom(start) {
  const nearest = 12 / view.height; // a start right on the point has no size
  const from = Math.max(nearest, view.spread(...start));
  return (x, y) => Math.min(6, Math.max(0.01, view.spread(x, y) / from));
}

app.strokeJob = (tool, q) => {
  if (!editable()) return null;
  const brush = { ...state.brushes[tool] };
  const target = aimAt(q, brush.size / 2);
  if (!target) return null;
  const { aim, layer } = target;
  const onMask = doc.surface === doc.active.mask;
  const job = {
    kind: { brush: 'paint', slice: 'erase', eraser: 'erase' }[tool] ?? tool,
    brush,
    aim,
    layer,
    reach: tool === 'eraser' || tool === 'slice' ? state.reach : 1,
    color: onMask ? '#ffffff' : state.color,
    lockAlpha: doc.active.lockAlpha && !onMask,
  };
  if (aim === 'across' && state.taper) job.scaleAt = taperFrom(q);
  if (tool === 'clone') {
    if (!app.cloneSource) {
      app.notify('Hold Alt and click the spot to copy from, then paint.');
      return null;
    }
    const [x, y] = doc.toPixel(app.cloneSource.x, app.cloneSource.y);
    job.source = { x, y, canvas: state.sampleAll ? doc.merged() : copyCanvas(doc.surface) };
  }
  if (tool === 'brush' && !onMask) remember(state.color);
  return job;
};

app.setCloneSource = (q) => {
  const loc = view.locate(...q);
  if (!loc) return;
  const k = layerAt(loc);
  const { x, y } = view.onLayer(loc, k);
  app.cloneSource = { x, y, layer: k + view.layer };
  app.notify('Source set. Paint somewhere else to copy it there.', 3);
};

app.edited = () => {
  changed = true;
  refreshDocument();
  scheduleAutosave();
  app.invalidate();
};

app.pickColor = (q) => {
  renderer.draw(view, doc, { ...look(), tint: false, ants: false });
  const dpr = $('view').width / view.w;
  setColor(renderer.pick((q[0] + view.w / 2) * dpr, (q[1] + view.h / 2) * dpr));
  app.invalidate();
};

/** Bucket fill and wand: find the matching area under a point, then use it. */
app.pickArea = (q, tool, e) => {
  if (tool === 'fill' && !editable()) return;
  const target = aimAt(q);
  if (!target) return;
  const p = view.onLayer(target.loc, target.layer);
  if (!recursion.contains(p.x, p.y)) return;
  const source = state.sampleAll || !doc.surface ? doc.merged() : doc.surface;
  const { data } = source.getContext('2d').getImageData(0, 0, doc.w, doc.h);
  const [x, y] = doc.toPixel(p.x, p.y).map(Math.floor);
  const area = matchArea(data, doc.w, doc.h, Math.min(x, doc.w - 1), Math.min(y, doc.h - 1), state.tolerance, state.connected);
  const c = makeCanvas(doc.w, doc.h);
  const g = c.getContext('2d');
  const image = g.createImageData(doc.w, doc.h);
  for (let i = 0; i < area.length; i++) image.data[i * 4 + 3] = area[i];
  g.putImageData(image, 0, 0);
  if (tool === 'wand') {
    combineSelection(soften(c), combineFor(e, state.combine));
    return;
  }
  g.globalCompositeOperation = 'source-in';
  g.fillStyle = doc.surface === doc.active.mask ? '#ffffff' : state.color;
  g.fillRect(0, 0, doc.w, doc.h);
  doc.stampOnSurface(doc.picked(c));
  remember(state.color);
  app.edited();
};

// ---- selections -----------------------------------------------------------

function soften(canvas) {
  if (!state.soften) return canvas;
  const c = makeCanvas(doc.w, doc.h);
  const g = c.getContext('2d');
  g.filter = `blur(${state.soften / 2}px)`;
  g.drawImage(canvas, 0, 0);
  return c;
}

function isEmpty(canvas) {
  // Shrunk copies keep any coverage above a few pixels and are quick to read.
  const small = makeCanvas(Math.min(256, canvas.width), Math.min(256, canvas.height));
  const g = small.getContext('2d');
  g.drawImage(canvas, 0, 0, small.width, small.height);
  const { data } = g.getImageData(0, 0, small.width, small.height);
  for (let i = 3; i < data.length; i += 4) if (data[i]) return false;
  return true;
}

function combineSelection(shape, how) {
  let next = shape;
  if (doc.selection && how !== 'new') {
    next = copyCanvas(doc.selection);
    const g = next.getContext('2d');
    g.globalCompositeOperation = { add: 'source-over', cut: 'destination-out', keep: 'destination-in' }[how];
    g.drawImage(shape, 0, 0);
  } else if (how === 'cut') {
    return;
  }
  doc.select(isEmpty(next) ? null : next);
  app.edited();
}

app.selectOutline = (points, start, how) => {
  if (!points) {
    if (doc.selection && how === 'new') selectNone();
    return;
  }
  const target = aimAt(start);
  if (!target) return;
  const { aim, layer } = target;
  const polygons = outlineOnLayers(view, points, { aim, layer, texel: 1 / doc.h });
  const c = makeCanvas(doc.w, doc.h);
  const g = c.getContext('2d');
  const trace = (polygon) => {
    polygon.forEach(([x, y], i) => {
      if (i) g.lineTo(...doc.toPixel(x, y));
      else g.moveTo(...doc.toPixel(x, y));
    });
    g.closePath();
  };
  if (aim === 'across') doc.clipToOutside(g);
  for (const polygon of polygons) {
    g.beginPath();
    trace(polygon);
    g.fill();
  }
  combineSelection(soften(c), how);
};

function selectAll() {
  const c = makeCanvas(doc.w, doc.h);
  c.getContext('2d').fillRect(0, 0, doc.w, doc.h);
  doc.select(c);
  app.edited();
}

function selectNone() {
  doc.select(null);
  app.edited();
}

function selectInverse() {
  const c = makeCanvas(doc.w, doc.h);
  const g = c.getContext('2d');
  g.fillRect(0, 0, doc.w, doc.h);
  if (doc.selection) {
    g.globalCompositeOperation = 'destination-out';
    g.drawImage(doc.selection, 0, 0);
  }
  doc.select(isEmpty(c) ? null : c);
  app.edited();
}

function fillSelection() {
  if (!editable()) return;
  doc.fill(doc.surface === doc.active.mask ? '#ffffff' : state.color);
  app.edited();
}

function eraseSelection() {
  if (!editable()) return;
  if (!doc.selection) {
    app.notify('Select an area first. To clear a whole sheet, choose All, then Erase.');
    return;
  }
  doc.erasePicked();
  app.edited();
}

/** Copy the selected part of the active sheet onto a sheet of its own. */
function liftSelection() {
  if (!editable()) return;
  const { active } = doc;
  doc.insert(makeSheet(doc.w, doc.h, { name: `${active.name} part`, canvas: doc.picked(active.canvas) }));
  app.edited();
}

// ---- transform ------------------------------------------------------------

/** Finish anything half done before the document changes some other way. */
function settle() {
  if (!transform.active) return;
  transform.commit();
  app.edited();
}

function startTransform() {
  if (transform.active || !editable()) return;
  if (!transform.begin()) app.notify('There is nothing on this sheet to transform yet.');
  app.invalidate();
}

function placePicture(canvas, name) {
  settle();
  const sheet = makeSheet(doc.w, doc.h, { name });
  doc.insert(sheet);
  transform.place(canvas, canvas.width, canvas.height, () => {
    history.undo();
    app.edited();
  });
  if (doc.selection) doc.select(null);
  setTool('transform');
  app.notify('Drag the picture into place, then press Enter.', 6);
}

// ---- undo -----------------------------------------------------------------

app.frameEdited = (before) => {
  const after = recursion.params();
  const put = ({ fx, fy, sx, sy, angle }) => {
    recursion.set({ fx, fy, sx, sy, angle });
    view.normalize();
    syncFrame();
  };
  if (JSON.stringify(before) === JSON.stringify(after)) return;
  doc.record(0, () => put(before), () => put(after));
  app.edited();
};

function step(direction) {
  if (tools.gesture) return;
  if (transform.active) {
    transform.cancel();
    if (state.tool === 'transform') setTool('pan');
  } else if (direction < 0 ? history.undo() : history.redo()) {
    app.edited();
  }
}

// ---- controls -------------------------------------------------------------

const TOOLS = {
  pan: ['Move', ''],
  frame: ['Frame', ''],
  brush: ['Brush', ''],
  eraser: ['Eraser', 'Clears the active sheet, so what is underneath shows.'],
  clone: ['Clone', 'Alt-click a source, then paint to copy it elsewhere.'],
  smudge: ['Smudge', 'Drags paint along with the brush.'],
  fill: ['Fill', 'Click an area to flood it with the current colour.'],
  pick: ['Pick', ''],
  lasso: ['Lasso', ''],
  box: ['Box', ''],
  ellipse: ['Ellipse', ''],
  wand: ['Wand', 'Click an area to select everything of a similar colour.'],
  transform: ['Transform', 'Drag to move, corners to scale, the knob to turn. Shift stretches freely.'],
  slice: ['Slice', 'Drag a straight cut. It erases the active sheet on every layer it crosses.'],
};
const AIM_HELP = {
  start: 'Stays on the layer where you start, even over the nested copy.',
  across: 'Works on whichever layer is under each part of the stroke.',
  big: 'Always works on the big picture, never the copies inside it.',
};
const TOOL_KEYS = {
  h: 'pan', f: 'frame', b: 'brush', e: 'eraser', s: 'clone', r: 'smudge', g: 'fill', i: 'pick',
  l: 'lasso', m: 'box', o: 'ellipse', w: 'wand', v: 'transform', k: 'slice',
};

Object.defineProperty(app, 'brush', { get: () => state.brushes[state.tool] });

function press(attribute, value) {
  document.querySelectorAll(`[data-${attribute}]`).forEach((b) => {
    b.setAttribute('aria-pressed', b.dataset[attribute] === value);
  });
}

function setTool(tool) {
  if (tools.gesture) return;
  if (tool !== 'transform') settle();
  state.tool = tool;
  press('tool', tool);
  document.querySelectorAll('[data-for]').forEach((el) => {
    el.hidden = !el.dataset.for.split(' ').includes(tool);
  });
  const [title, help] = TOOLS[tool];
  $('tool-title').textContent = title;
  $('tool-help').textContent = help;
  $('tool-help').hidden = !help;
  applyTwist();
  if (tool === 'transform') startTransform();
  if (tool === 'frame') {
    setTab('nesting');
    app.notify(`Drag the frame to move the copy, a corner to resize it, a side to stretch it, or the knob to turn it.${state.twist ? ' The twist is paused while you do.' : ''}`, 6);
  } else if (tool !== 'pan') {
    setTab('paint');
  }
  refreshControls();
  app.invalidate();
}

function setTab(tab) {
  state.tab = tab;
  press('tab', tab);
  document.querySelectorAll('[data-page]').forEach((el) => { el.hidden = el.dataset.page !== tab; });
}

/** Frames and transforms are edited flat, so the twist steps aside for them. */
function applyTwist() {
  const flat = state.tool === 'frame' || state.tool === 'transform';
  const twist = flat ? 0 : state.twist;
  if (recursion.twist !== twist) {
    recursion.set({ twist });
    view.square();
    view.normalize();
  }
}

function setPreset(i) {
  const { size } = state.brushes.brush;
  const same = state.preset === i;
  state.preset = i;
  state.brushes.brush = { ...PRESETS[i], ...(same && { size }) };
  if (state.tool !== 'brush') setTool('brush');
  refreshControls();
  app.invalidate();
}

const controls = [];

/** Tie an input to a value. `format` fills the readout beside it. */
function bind(id, get, set, format = String) {
  const input = $(id);
  const output = document.querySelector(`output[for="${id}"]`);
  const isCheck = input.type === 'checkbox';
  const show = () => {
    const value = get();
    if (value === undefined) return;
    if (isCheck) input.checked = value;
    else input.value = value;
    if (output) output.textContent = format(value);
  };
  input.addEventListener('input', () => {
    set(isCheck ? input.checked : ['color', 'text', 'select-one'].includes(input.type) ? input.value : Number(input.value));
    if (output) output.textContent = format(get());
    app.invalidate();
  });
  controls.push(show);
  return show;
}

const percent = (v) => `${Math.round(v * 100)}%`;
const signed = (v, digits = 0) => `${v > 0 ? '+' : ''}${v.toFixed(digits)}`;
const bindState = (id, key, format) => bind(id, () => state[key], (v) => { state[key] = v; }, format);
const bindBrush = (id, key, format) => bind(id, () => app.brush?.[key], (v) => { app.brush[key] = v; }, format);

// The size slider is stretched so that small brushes get most of its length.
const MAX_BRUSH = 800;
bind(
  'size',
  () => app.brush && (Math.log(app.brush.size) / Math.log(MAX_BRUSH)) * 100,
  (v) => {
    const size = MAX_BRUSH ** (v / 100);
    app.brush.size = size < 10 ? Math.round(size * 2) / 2 : Math.round(size);
  },
  () => `${app.brush.size} px`,
);
bindBrush('opacity', 'opacity', percent);
bindBrush('strength', 'opacity', percent);
bindBrush('hardness', 'hardness', percent);
bindBrush('flow', 'flow', percent);
bindBrush('smoothing', 'smoothing', percent);
bindBrush('spacing', 'spacing', percent);
bindBrush('roundness', 'roundness', percent);
bind('tip-angle', () => app.brush && app.brush.angle * DEG, (v) => { app.brush.angle = v / DEG; }, (v) => `${v.toFixed(0)}°`);
bindBrush('scatter', 'scatter', percent);
bindBrush('size-jitter', 'sizeJitter', percent);
bindBrush('angle-jitter', 'angleJitter', percent);
bindBrush('tone-jitter', 'toneJitter', percent);
bindBrush('pressure-size', 'pressureSize');
bindBrush('pressure-flow', 'pressureFlow');
bindState('taper', 'taper');
bindState('reach', 'reach', (v) => (v >= REACH_ALL ? 'All' : String(v)));
bindState('tolerance', 'tolerance');
bindState('connected', 'connected');
bindState('sample-all', 'sampleAll');
bindState('soften', 'soften', (v) => `${v} px`);
bindState('speed', 'speed', (v) => signed(v, 2));
bindState('aim-cursor', 'aimCursor');
bindState('feather', 'feather', percent);
bindState('tint', 'tint');
bindState('outline', 'outline');
bindState('limit', 'limit');
bindState('background', 'background');
bind('twist', () => state.twist, (v) => {
  state.twist = v;
  if (state.tool === 'frame' || state.tool === 'transform') setTool('pan');
  applyTwist();
}, (v) => (v === 0 ? 'Off' : signed(v)));

/** Set one side of the copy, taking the other along if they are linked. */
function sizeCopy(side, other, value) {
  const both = state.keepShape ? { [other]: (recursion[other] * value) / recursion[side] } : null;
  recursion.set({ [side]: value, ...both });
  syncFrame();
}

bindState('keep-shape', 'keepShape');
const frameControls = [
  bind('wide', () => recursion.sx * 100, (v) => sizeCopy('sx', 'sy', v / 100), (v) => `${v.toFixed(0)}%`),
  bind('tall', () => recursion.sy * 100, (v) => sizeCopy('sy', 'sx', v / 100), (v) => `${v.toFixed(0)}%`),
  bind('angle', () => recursion.angle * DEG, (v) => recursion.set({ angle: v / DEG }), (v) => `${v.toFixed(1)}°`),
  bind('fx', () => (recursion.fx / recursion.aspect) * 100, (v) => recursion.set({ fx: (v / 100) * recursion.aspect }), (v) => `${signed(v)}%`),
  bind('fy', () => recursion.fy * 100, (v) => recursion.set({ fy: v / 100 }), (v) => `${signed(v)}%`),
];
const syncFrame = () => frameControls.forEach((show) => show());
app.syncFrame = syncFrame;

/** Make a whole slider drag one undo step, from the value it started at. */
function asOneStep(id, read, record) {
  let from = null;
  // Capturing, so this reads the old value before the slider's own handler.
  $(id).addEventListener('input', () => { from ??= { value: read() }; }, true);
  $(id).addEventListener('change', () => {
    if (from) record(from.value);
    from = null;
  });
}
for (const id of ['wide', 'tall', 'angle', 'fx', 'fy']) asOneStep(id, () => recursion.params(), app.frameEdited);

$('sheet-blend').append(...BLENDS.map(([value, name]) => new Option(name, value)));
bind('sheet-opacity', () => doc.active.opacity, (v) => {
  doc.active.opacity = v;
  doc.compose();
}, percent);
asOneStep('sheet-opacity', () => doc.active.opacity, (from) => {
  doc.setProp(doc.active, 'opacity', doc.active.opacity, from);
  app.edited();
});
$('sheet-blend').addEventListener('change', (e) => {
  doc.setProp(doc.active, 'blend', e.target.value);
  app.edited();
});
$('sheet-lock').addEventListener('change', (e) => {
  doc.setProp(doc.active, 'lockAlpha', e.target.checked);
  app.edited();
});

function refreshControls() {
  controls.forEach((show) => show());
  const aim = state.aims[aimKey()];
  press('aim', aim);
  press('combine', state.combine);
  $('taper-row').hidden = aim !== 'across' || !STROKES.includes(state.tool);
  $('aim-help').textContent = AIM_HELP[aim] ?? '';
  document.querySelectorAll('#brushes button').forEach((b, i) => b.setAttribute('aria-pressed', i === state.preset));
}

/** Update everything that mirrors the document. */
function refreshDocument() {
  const { active, sheets } = doc;
  const at = sheets.indexOf(active);
  const isPaint = active.kind === 'paint';
  sheetsPanel.render();
  $('undo').disabled = history.past.length === 0;
  $('redo').disabled = history.future.length === 0;
  $('sheet-copy').disabled = !isPaint;
  $('sheet-merge').disabled = !isPaint || sheets[at - 1]?.kind !== 'paint';
  $('sheet-delete').disabled = !isPaint;
  $('sheet-up').disabled = at === sheets.length - 1;
  $('sheet-down').disabled = at === 0;
  $('mask-toggle').disabled = !isPaint;
  $('mask-toggle').textContent = active.mask ? 'Remove mask' : 'Add mask';
  document.querySelectorAll('.paint-only').forEach((el) => { el.hidden = !isPaint; });
  $('sheet-blend').value = active.blend ?? 'source-over';
  $('sheet-lock').checked = active.lockAlpha === true;
  refreshControls();
}

// ---- colour ---------------------------------------------------------------

const picker = new ColorPicker({ field: $('color-field'), hue: $('color-hue'), hex: $('color-hex') }, setColor);

function setColor(color) {
  state.color = color;
  picker.set(color);
  $('color-main').style.background = state.color;
  $('color-other').style.background = state.other;
}

function swapColors() {
  [state.color, state.other] = [state.other, state.color];
  setColor(state.color);
}

function remember(color) {
  if (state.recent[0] === color) return;
  state.recent = [color, ...state.recent.filter((c) => c !== color)].slice(0, 12);
  showRecent();
}

function showRecent() {
  $('swatches').replaceChildren(...state.recent.map((color) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.style.background = color;
    b.title = color;
    b.setAttribute('aria-label', `Use ${color}`);
    b.onclick = () => setColor(color);
    return b;
  }));
}

// ---- sheets ---------------------------------------------------------------

const sheetsPanel = new SheetsPanel($('sheets'), doc, {
  select(sheet, onMask) {
    settle();
    doc.active = sheet;
    doc.editMask = onMask;
    if (state.tool === 'transform') {
      if (sheet.kind === 'paint') startTransform();
      else setTool('pan');
    }
    if (onMask) app.notify('Painting on the mask: Brush reveals the sheet, Eraser hides it.', 5);
    refreshDocument();
    app.invalidate();
  },
  toggle(sheet) {
    settle();
    doc.setProp(sheet, 'visible', !sheet.visible);
    app.edited();
  },
  rename(sheet, name) {
    doc.setProp(sheet, 'name', name);
    app.edited();
  },
  move(sheet, index) {
    settle();
    doc.arrange(doc.sheets.filter((s) => s !== sheet).toSpliced(index, 0, sheet));
    app.edited();
  },
});

/** A button that edits the document, after anything half done is settled. */
const edit = (id, task) => $(id).addEventListener('click', () => {
  settle();
  if (task() !== false) app.edited();
});

function nudge(by) {
  const i = doc.sheets.indexOf(doc.active);
  doc.arrange(doc.sheets.toSpliced(i, 1).toSpliced(i + by, 0, doc.active));
}

function addSheet() {
  const n = doc.sheets.filter((s) => s.kind === 'paint').length + 1;
  doc.insert(makeSheet(doc.w, doc.h, { name: `Sheet ${n}` }));
}

edit('sheet-add', addSheet);
edit('sheet-copy', () => doc.duplicate(doc.active));
edit('sheet-merge', () => doc.mergeDown(doc.active));
edit('sheet-delete', () => {
  const i = doc.sheets.indexOf(doc.active);
  const rest = doc.sheets.filter((s) => s !== doc.active);
  const next = rest.slice(0, i).reverse().find((s) => s.kind === 'paint') ?? rest.find((s) => s.kind === 'paint') ?? rest[0];
  doc.arrange(rest, next, doc.w * doc.h * 4);
});
edit('sheet-up', () => nudge(1));
edit('sheet-down', () => nudge(-1));
edit('mask-toggle', () => {
  const { active } = doc;
  if (active.mask) {
    doc.setProp(active, 'mask', null);
    return;
  }
  // A new mask shows the selection, or everything if nothing is selected.
  const mask = makeCanvas(doc.w, doc.h);
  const g = mask.getContext('2d');
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, doc.w, doc.h);
  doc.setProp(active, 'mask', doc.picked(mask));
  doc.editMask = true;
  app.notify('Mask added. Eraser hides parts of the sheet, Brush brings them back.', 6);
});

// ---- buttons and keys -----------------------------------------------------

const on = (id, task) => $(id).addEventListener('click', task);
const onData = (key, task) => document.querySelectorAll(`[data-${key}]`).forEach((b) => {
  b.addEventListener('click', () => {
    task(b.dataset[key]);
    app.invalidate();
  });
});
onData('tool', setTool);
onData('tab', setTab);
onData('aim', (aim) => {
  state.aims[aimKey()] = aim;
  refreshControls();
});
onData('combine', (how) => {
  state.combine = how;
  refreshControls();
});
on('undo', () => step(-1));
on('redo', () => step(1));
on('fit', fit);
on('centre', centre);
on('play', () => setPlaying(!app.playing));
on('swap', swapColors);
on('select-all', selectAll);
on('select-none', selectNone);
on('select-invert', selectInverse);
on('selection-fill', fillSelection);
on('selection-erase', eraseSelection);
on('selection-lift', liftSelection);
on('transform-apply', () => setTool('pan'));
on('transform-cancel', () => {
  transform.cancel();
  setTool('pan');
});
on('transform-reset', () => {
  if (transform.active) transform.set(transform.start);
  app.invalidate();
});
on('flip-h', () => {
  if (transform.active) transform.set({ w: -transform.box.w });
  app.invalidate();
});
on('flip-v', () => {
  if (transform.active) transform.set({ h: -transform.box.h });
  app.invalidate();
});
on('toggle-panel', () => {
  const hidden = document.body.classList.toggle('no-panel');
  $('toggle-panel').setAttribute('aria-expanded', !hidden);
});

function command(key, shift) {
  if (key === 'z') step(shift ? 1 : -1);
  else if (key === 'y') step(1);
  else if (key === 'a') selectAll();
  else if (key === 'd') selectNone();
  else if (key === 'i' && shift) selectInverse();
  else if (key === 'j') {
    settle();
    liftSelection();
  } else if (key === 'e') {
    settle();
    if (doc.mergeDown(doc.active)) app.edited();
  } else if (key === 's') attempt(saveProject)();
  else return false;
  return true;
}

window.addEventListener('pointerdown', () => document.body.classList.remove('tabbing'), true);
window.addEventListener('keydown', (e) => {
  if (e.key === 'Tab') document.body.classList.add('tabbing');
  const el = e.target;
  if (document.querySelector('dialog[open]') || el.matches('input[type="text"], select')) return;
  const key = e.key.toLowerCase();
  if (e.ctrlKey || e.metaKey) {
    if (!tools.gesture && command(key, e.shiftKey)) e.preventDefault();
    return;
  }
  const isRange = el.matches('input[type="range"]');
  if (key === ' ') {
    if (el.closest('button, input, summary')) return;
    e.preventDefault();
    tools.spaceHeld = true;
  } else if (key.startsWith('arrow')) {
    if (isRange) return;
    e.preventDefault();
    const [dx, dy] = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[key];
    if (transform.active) {
      const by = (e.shiftKey ? 10 : 1) / doc.h;
      transform.set({ x: transform.box.x + dx * by, y: transform.box.y + dy * by });
    } else {
      view.pan(-40 * dx, -40 * dy);
    }
  } else if (key === 'enter') {
    if (!transform.active || el.closest('button')) return;
    setTool('pan');
  } else if (key === 'escape') {
    if (tools.gesture) tools.abandon();
    else if (transform.active) {
      transform.cancel();
      setTool('pan');
    } else if (doc.selection) selectNone();
  } else if (key === 'delete' || key === 'backspace') eraseSelection();
  else if (TOOL_KEYS[key]) setTool(TOOL_KEYS[key]);
  else if (key === 'x') swapColors();
  else if (key === 'p') setPlaying(!app.playing);
  else if (key === 'c') centre();
  else if (key === '0') fit();
  else if (key === '+' || key === '=') app.zoom(1.15, null);
  else if (key === '-') app.zoom(1 / 1.15, null);
  else if ((key === '[' || key === ']') && app.brush) {
    const size = app.brush.size * (key === ']' ? 1.15 : 1 / 1.15);
    app.brush.size = Math.min(MAX_BRUSH, Math.max(1, size < 10 ? Math.round(size * 2) / 2 : Math.round(size)));
    refreshControls();
  } else return;
  app.invalidate();
});
window.addEventListener('keyup', (e) => {
  if (e.key === ' ') tools.spaceHeld = false;
  if (e.key === 'Alt') e.preventDefault(); // keeps Windows and Linux menus shut
  app.invalidate();
});
window.addEventListener('blur', () => { tools.spaceHeld = false; });

// ---- documents ------------------------------------------------------------

function openDocument(width, height, sheets, frameParams, isNew = true) {
  if (transform.active) transform.close();
  app.pause();
  app.cloneSource = null;
  recursion.set({ aspect: width / height });
  recursion.set({ ...frameParams, twist: state.twist });
  doc.load(width, height, sheets);
  changed = !isNew;
  view.reset();
  setTool(state.tool === 'transform' ? 'pan' : state.tool);
  refreshDocument();
  app.invalidate();
}

function openDemo() {
  state.twist = 0;
  state.outline = false;
  recursion.set({ aspect: 4 / 3, ...DEMO_FRAME });
  const { scene, front } = paintDemo(recursion);
  const { width: w, height: h } = scene;
  openDocument(w, h, [
    makeSheet(w, h, { name: 'Field and easel', canvas: scene }),
    makeSheet(w, h, { name: 'Paint here' }),
    makeCopySheet(),
    makeSheet(w, h, { name: 'Balloon and flowers', canvas: front }),
  ], DEMO_FRAME);
  [, doc.active] = doc.sheets;
  refreshDocument();
}

const NEW_FRAME = { fx: 0, fy: 0, scale: 0.4, angle: 0 };

function openPicture(canvas) {
  state.twist = 0;
  const { width: w, height: h } = canvas;
  openDocument(w, h, [
    makeSheet(w, h, { name: 'Picture', canvas }),
    makeCopySheet(),
    makeSheet(w, h, { name: 'In front' }),
  ], NEW_FRAME);
  setTool('frame');
  app.notify('Drag the frame onto the part of the picture that should hold the copy.', 8);
  scheduleAutosave();
}

async function newDocument() {
  $('new-warning').hidden = !changed;
  const answer = await ask('new-dialog');
  if (answer === 'demo') {
    openDemo();
    scheduleAutosave();
  }
  if (answer !== 'ok') return;
  const [w, h] = $('new-size').value.split('x').map(Number);
  const paper = makeSheet(w, h, { name: 'Paper' });
  const g = paper.canvas.getContext('2d');
  state.outline = true; // blank paper gives no hint of where the copy is
  g.fillStyle = $('new-color').value;
  g.fillRect(0, 0, w, h);
  state.twist = 0;
  openDocument(w, h, [paper, makeSheet(w, h, { name: 'Sheet 1' }), makeCopySheet(), makeSheet(w, h, { name: 'In front' })], NEW_FRAME);
  [, doc.active] = doc.sheets;
  setTool('brush');
  refreshDocument();
  scheduleAutosave();
}

const FRAME = ['fx', 'fy', 'sx', 'sy', 'angle'];
const SAVED = ['twist', 'speed', 'feather', 'outline', 'background', 'color', 'other'];

const packProject = () => files.pack(doc, {
  frame: Object.fromEntries(FRAME.map((k) => [k, recursion[k]])),
  settings: Object.fromEntries(SAVED.map((k) => [k, state[k]])),
});

async function openPacked(project) {
  // Copies could not be stretched at first, and had a single scale.
  const { scale, ...f } = { sx: project?.frame?.scale, sy: project?.frame?.scale, ...project?.frame };
  const { width, height, sheets } = await files.unpack(project, () => {
    const flat = new Recursion({ aspect: 4 / 3, ...DEMO_FRAME });
    const { scene, front } = paintDemo(flat);
    scene.getContext('2d').drawImage(front, 0, 0);
    return scene;
  });
  if (!FRAME.every((k) => Number.isFinite(f[k]))) {
    throw new Error('This project is damaged and cannot be opened.');
  }
  for (const key of SAVED) {
    const value = project.settings?.[key];
    if (typeof value !== typeof state[key]) continue;
    if (typeof value === 'string' && !/^#[0-9a-f]{6}$/i.test(value)) continue;
    state[key] = value;
  }
  openDocument(width, height, sheets, Object.fromEntries(FRAME.map((k) => [k, f[k]])), false);
  setColor(state.color);
}

async function saveProject() {
  settle();
  const blob = await files.toFile(await packProject());
  if (await files.saveFile('droste-project.json', blob)) app.notify('Project saved.');
}

const isProject = (file) => file.name?.toLowerCase().endsWith('.json');

async function openFile(file) {
  if (!file) return;
  let project = null;
  if (isProject(file)) {
    try {
      project = JSON.parse(await file.text());
    } catch {
      // Reported just below, like any other file that is not a project.
    }
    if (project?.format !== 'droste-studio') {
      throw new Error('This is not a Droste Studio project. Choose a .json file saved from here.');
    }
  }
  const picture = project ? null : await files.readPicture(file);
  if (!await mayReplace()) return;
  if (picture) openPicture(picture);
  else {
    await openPacked(project);
    app.notify('Project opened.');
    scheduleAutosave();
  }
}

async function addFile(file) {
  if (!file) return;
  if (isProject(file)) {
    await openFile(file);
    return;
  }
  placePicture(await files.readPicture(file), (file.name || 'Pasted picture').replace(/\.\w+$/, ''));
}

let saveTimer = null;
let saving = false;

function scheduleAutosave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    if (saving || tools.gesture || transform.active) {
      scheduleAutosave();
      return;
    }
    saving = true;
    try {
      await files.autosave(await packProject());
    } catch {
      // Private windows may refuse storage; saving to a file still works.
    } finally {
      saving = false;
    }
  }, 1500);
}

async function savePng() {
  settle();
  renderer.draw(view, doc, { ...look(), tint: false, ants: false });
  const blob = await new Promise((done) => $('view').toBlob(done, 'image/png'));
  app.invalidate();
  if (await files.saveFile('droste.png', blob)) app.notify('PNG saved.');
}

async function saveLoop() {
  if (app.recording) return;
  settle();
  const speed = Math.abs(state.speed) < 0.05 ? 0.4 : state.speed;
  const seconds = 1 / Math.abs(speed);
  const button = $('save-loop');
  const was = { v0x: view.v0x, v0y: view.v0y, m: view.m, layer: view.layer };
  app.pause();
  app.recording = true;
  button.setAttribute('aria-busy', 'true');
  button.textContent = 'Recording';
  try {
    const video = await files.recordCanvas($('view'), seconds, (progress) => {
      Object.assign(view, was);
      view.travel(progress * Math.sign(speed));
      renderer.draw(view, doc, { ...look(), tint: false, ants: false });
    });
    if (await files.saveFile(`droste-loop.${video.extension}`, video.blob)) {
      app.notify(`Loop saved: ${seconds.toFixed(1)} seconds, one layer deep.`);
    }
  } finally {
    Object.assign(view, was);
    app.recording = false;
    button.removeAttribute('aria-busy');
    button.textContent = 'Record loop';
    resize();
  }
}

on('new', attempt(newDocument));
on('open', () => $('file-open').click());
on('place', () => $('file-place').click());
on('save-project', attempt(saveProject));
on('save-png', attempt(savePng));
on('save-loop', attempt(saveLoop));
for (const [id, use] of [['file-open', openFile], ['file-place', addFile]]) {
  $(id).addEventListener('change', attempt(async (e) => {
    const [file] = e.target.files;
    e.target.value = '';
    await use(file);
  }));
}
window.addEventListener('paste', attempt((e) => addFile(e.clipboardData?.files[0])));
const hasFiles = (e) => e.dataTransfer?.types.includes('Files');
window.addEventListener('dragover', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  $('drop').hidden = false;
});
window.addEventListener('dragleave', (e) => {
  if (!e.relatedTarget) $('drop').hidden = true;
});
window.addEventListener('drop', attempt(async (e) => {
  $('drop').hidden = true;
  if (!hasFiles(e)) return;
  e.preventDefault();
  await addFile(e.dataTransfer.files[0]);
}));

// ---- start ----------------------------------------------------------------

const tools = new Tools(app, $('view'), $('overlay'));
app.tools = tools;
const ruler = new Ruler($('ruler'), {
  getDepth: () => view.depth,
  onTravel: (n) => {
    app.pause();
    view.travel(n);
    app.invalidate();
  },
});

$('brushes').append(...PRESETS.map((preset, i) => {
  const b = document.createElement('button');
  b.type = 'button';
  const c = makeCanvas(116, 52);
  previewBrush(c, preset, '#efe8d9');
  b.append(c, preset.name);
  b.onclick = () => setPreset(i);
  return b;
}));

async function start() {
  renderer = new Renderer($('view'));
  $('view').addEventListener('webglcontextlost', (e) => e.preventDefault());
  $('view').addEventListener('webglcontextrestored', () => {
    renderer.build();
    doc.selectionStale = true;
    app.invalidate();
  });
  setColor(state.color);
  showRecent();
  openDemo();
  resize();
  view.reset();
  new ResizeObserver(resize).observe($('stage'));

  const kept = await files.loadAutosave().catch(() => null);
  // Someone who has already started drawing keeps what they drew.
  if (kept && !changed && !tools.gesture) {
    try {
      await openPacked(kept);
      app.notify('Your last picture is back. Choose New to start over.', 6);
      return;
    } catch {
      // An unreadable autosave is not worth interrupting anyone for.
    }
  }
  app.notify('Paint anywhere, even on the picture inside the picture. Scroll to fall in.', 7);
}

start().catch((error) => {
  app.notify(`${error.message}. Droste Studio needs a browser with WebGL 2 turned on.`, 3600);
});

if (new URLSearchParams(window.location.search).has('debug')) window.droste = app;
