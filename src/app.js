import { MAX_LAYERS, MAX_MEAN, MAX_SCALE, MIN_SCALE, NO_PULL, Recursion, View } from './recursion.js';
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
import { matchArea, opaqueBox } from './pixels.js';
import { MAX_SIDES, fitInto, readShape, simplify, trace } from './outline.js';
import { DEMO_FRAME, paintDemo } from './demo.js';
import { SHORTCUTS, ariaKeys, caps, comboOf, find, show } from './shortcuts.js';
import { setUpExport } from './exporter.js';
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
    corners: 'size', // what dragging a corner of the copy does: 'size', 'free' or 'points'
    speed: 0.4,
    aimCursor: false,
    feather: 0,
    tint: false,
    outline: false,
    limit: false,
    background: '#131c23',
  },
  playing: false,
  cloneSource: null,
  recursion: new Recursion({ aspect: 4 / 3, ...DEMO_FRAME }),
};
const { state, recursion } = app;
const history = new History();
const doc = new Doc(recursion, history);
const view = new View(recursion, doc);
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
  let text = `Depth ${(Math.round(view.depth * 100) / 100 + 0).toFixed(2)}`;
  if (tools.hover) {
    const loc = view.locate(...tools.hover);
    const k = loc && innermost(loc);
    text += k === null ? ' · off the picture' : ` · over layer ${k + view.layer}`;
  }
  $('readout').textContent = text;
}

function resize() {
  const { clientWidth: w, clientHeight: h } = $('stage');
  if (!w || !h) return;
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

/** Is this on the picture? A round one has its corners back when it is alone. */
const onPicture = ({ x, y }) => (doc.single
  ? Math.abs(x) <= recursion.aspect / 2 && Math.abs(y) <= 0.5 : recursion.contains(x, y));

/** Innermost layer under a point. With the copy hidden there is only one. */
function innermost(loc) {
  if (!doc.single) return view.innermost(loc);
  return onPicture(view.onLayer(loc, 0)) ? 0 : null;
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
    const last = doc.single ? 0 : inner - Math.min(MAX_LAYERS, recursion.slack + 5);
    for (let k = last; k < inner; k++) {
      const p = view.onLayer(loc, k);
      if (doc.crowding * (1 - p.solid) > 0.5) continue;
      if (doc.alphaAt(doc.front, ...doc.toPixel(p.x, p.y)) > 40) return k;
    }
  }
  // A brush much bigger than a tiny copy is meant for something larger.
  let k = inner;
  while (k > (doc.single ? 0 : -Infinity) && view.onLayer(loc, k).scale * radius > 0.5) k -= 1;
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
  view.normalize(); // the nested copy may be back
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
  if (!onPicture(p)) return;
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

/** Keep only the box around the selection. The nested copy stays where it is. */
function cropToSelection() {
  if (!doc.selection) {
    app.notify('Select the part of the picture to keep first.');
    return;
  }
  const { data } = doc.selection.getContext('2d').getImageData(0, 0, doc.w, doc.h);
  const { x0, y0, x1, y1 } = opaqueBox(data, doc.w, doc.h);
  const [w, h] = [x1 - x0, y1 - y0];
  if (Math.min(w, h) < 16) {
    app.notify('That is too small to crop to.');
    return;
  }
  if (w === doc.w && h === doc.h) return;
  const was = { aspect: recursion.aspect, ...recursion.params() };
  const width = recursion.sx * doc.w;
  const now = recursion.cropped({ x: x0 / doc.w, y: y0 / doc.h, w: w / doc.w, h: h / doc.h });
  doc.crop({ x: x0, y: y0, w, h }, (isCut) => {
    const { twist, ...frame } = isCut ? now : was;
    recursion.set({ aspect: frame.aspect, pull: NO_PULL, shape: 'rectangle' });
    // A copy bigger than what is left of the picture cannot stay.
    if (!recursion.set(frame)) recursion.set({ ...frame, ...NEW_FRAME, pull: NO_PULL });
    app.cloneSource = null;
    tools.lastEnd = null;
    view.reset();
    syncFrame();
  });
  const moved = Math.hypot(recursion.fx - now.fx, recursion.fy - now.fy) * h > 1;
  if (moved || width - recursion.sx * w > 1) {
    app.notify('The nested copy did not fit in what is left, so it was moved or made smaller.');
  }
  app.edited();
}

/** The selection's outline in picture coordinates, or null if it is too small. */
function selectionOutline() {
  const all = doc.selection.getContext('2d').getImageData(0, 0, doc.w, doc.h);
  const edges = opaqueBox(all.data, doc.w, doc.h);
  if (!edges) return null;
  const { x0, y0 } = edges;
  const [w, h] = [edges.x1 - x0, edges.y1 - y0];
  // Finer than this makes no difference, and takes long on a big picture.
  const k = Math.min(1, 1500 / Math.max(w, h));
  const small = makeCanvas(Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)));
  const g = small.getContext('2d');
  g.drawImage(doc.selection, x0, y0, w, h, 0, 0, small.width, small.height);
  const { data } = g.getImageData(0, 0, small.width, small.height);
  const path = trace(Uint8Array.from({ length: data.length / 4 }, (_, i) => data[i * 4 + 3]), small.width, small.height);
  if (!path || path.length < 24) return null;
  return simplify(path).map(([x, y]) => [
    ((x0 + (x * w) / small.width) / doc.w - 0.5) * recursion.aspect, (y0 + (y * h) / small.height) / doc.h - 0.5,
  ]);
}

/** Put the copy exactly where the selection is, cut to its shape. */
function fitToSelection() {
  if (!doc.selection) {
    app.notify('Select where the copy should go first, with the Lasso for example.');
    return;
  }
  const hole = selectionOutline();
  const now = hole && fitInto(hole, recursion.aspect, MIN_SCALE, 0.9);
  if (!now) {
    app.notify(hole ? 'That is too big. The copy has to be smaller than the picture.' : 'That is too small to hold a copy.');
    return;
  }
  const before = recursion.params();
  if (!recursion.set({ ...now, pull: NO_PULL })) {
    app.notify('That is too thin to hold a copy.');
    return;
  }
  const moved = Math.hypot(recursion.fx - now.fx, recursion.fy - now.fy) * doc.h > 1;
  setTool('frame');
  app.frameEdited(before);
  refreshControls();
  if (moved) app.notify('The copy had to move a little, so that the larger pictures around it leave no gaps.');
}

// The clipboard keeps the pixels here, and only a note in the system's, so that
// pasting puts them back exactly where they were.
const CLIP_NOTE = 'Part of a picture from Droste Studio';
let clip = null;

/** True if the keyboard is meant for the picture rather than some text. */
const forPicture = (e) => !e.target.closest?.('input[type="text"], textarea, dialog[open]')
  && !document.querySelector('dialog[open]') && !tools.gesture;

function copyPicked(e) {
  if (!forPicture(e) || !doc.surface) return false;
  settle();
  clip = doc.picked(doc.surface);
  e.clipboardData.setData('text/plain', CLIP_NOTE);
  e.preventDefault();
  app.notify(doc.selection ? 'Selection copied.' : 'Sheet copied.', 2);
  resume();
  return true;
}

function pasteClip() {
  if (clip.width !== doc.w || clip.height !== doc.h) {
    placePicture(copyCanvas(clip), 'Pasted');
    return;
  }
  settle();
  doc.insert(makeSheet(doc.w, doc.h, { name: 'Pasted', canvas: copyCanvas(clip) }));
  app.edited();
  resume();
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

/** With the Transform tool still chosen, pick up whatever is there now. */
function resume() {
  if (state.tool !== 'transform' || transform.active) return;
  if (doc.active.kind === 'paint' && doc.active.visible) transform.begin();
  refreshControls();
  app.invalidate();
}

function startTransform() {
  if (transform.active || !editable()) return;
  if (!transform.begin()) app.notify('There is nothing on this sheet to transform yet.');
  app.invalidate();
}

function placePicture(canvas, name) {
  settle();
  const sheet = makeSheet(doc.w, doc.h, { name });
  history.group(() => {
    doc.insert(sheet);
    doc.select(null);
  });
  const added = history.past.at(-1);
  transform.place(canvas, canvas.width, canvas.height, () => {
    history.withdraw(added);
    app.edited();
  });
  app.edited();
  setTool('transform');
  refreshDocument();
  app.notify('Drag the picture into place, then press Enter.', 6);
}

// ---- undo -----------------------------------------------------------------

app.frameEdited = (before) => {
  recursion.level();
  syncFrame();
  const after = recursion.params();
  const put = ({ twist, ...frame }) => {
    recursion.set(frame);
    settleView();
    syncFrame();
  };
  settleView();
  if (JSON.stringify(before) === JSON.stringify(after)) return;
  doc.record(0, () => put(before), () => put(after));
  app.edited();
};

/** Tidy the view after the nesting changed under it. */
function settleView() {
  if (!recursion.uneven && !recursion.tilted) view.square();
  view.normalize();
}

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
const SHAPE_HELP = {
  rectangle: 'The whole picture, corners and all.',
  round: 'For a lens, a mirror or a plate. It is a true circle when the picture is square, which Crop the picture can make it.',
  polygon: 'From a triangle up, or a star. Move its corners by hand for any other shape.',
};
const CORNERS_HELP = {
  size: 'Drag inside the copy to move it.',
  free: 'Moves one corner at a time, to fit a wall, a screen or a page seen at an angle.',
  points: 'Changes the shape itself. Drag a small dot to add a corner, and Alt-click a corner to remove it.',
};
const AIM_HELP = {
  start: 'Stays on the layer where you start, even over the nested copy.',
  across: 'Works on whichever layer is under each part of the stroke.',
  big: 'Always works on the big picture, never the copies inside it.',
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
    app.notify(`Drag inside to move the copy, a corner to resize it. To move one corner on its own, hold Ctrl or choose Slants.${state.twist ? ' The spiral is paused while you do.' : ''}`, 7);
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

/** Frames and transforms are edited flat, so the spiral steps aside for them. */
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
const bindState = (id, key, format) => bind(id, () => state[key], (v) => {
  state[key] = v;
  if (SAVED.includes(key)) settingEdited();
}, format);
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
let lastTwist = 1;

function setTwist(twist) {
  state.twist = Math.max(-3, Math.min(3, twist));
  if (state.twist) lastTwist = state.twist;
  if (state.tool === 'frame' || state.tool === 'transform') setTool('pan');
  applyTwist();
  refreshControls();
  settingEdited();
  app.invalidate();
}

const toggleTwist = () => setTwist(state.twist ? 0 : lastTwist);

/** Set one side of the copy, taking the other along if they are linked. */
function sizeCopy(side, other, value) {
  if (state.keepShape) {
    // Both stop where either has to, or the proportions would be lost.
    const k = recursion[other] / recursion[side];
    const most = Math.min(MAX_SCALE / k, MAX_MEAN / Math.sqrt(k));
    const size = Math.max(MIN_SCALE / k, Math.min(value, most));
    recursion.set({ [side]: size, [other]: size * k });
  } else {
    recursion.set({ [side]: value });
  }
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

/** The regular polygon to start from. One with corners moved by hand starts over. */
const regularShape = () => {
  const { shape } = recursion;
  if (shape.points) return { sides: Math.min(MAX_SIDES, shape.points.length), star: 0, turn: 0 };
  return shape.sides ? shape : { sides: 6, star: 0, turn: 0 };
};
const reshape = (part) => {
  recursion.set({ shape: { ...regularShape(), ...part } });
  syncFrame();
};
const shapeControls = [
  bind('sides', () => regularShape().sides, (sides) => reshape({ sides }), (v) => v.toFixed(0)),
  bind('star', () => regularShape().star, (star) => reshape({ star }), percent),
  bind('shape-turn', () => regularShape().turn, (turn) => reshape({ turn }), (v) => `${v.toFixed(0)}°`),
];
const syncFrame = () => {
  frameControls.forEach((show) => show());
  shapeControls.forEach((show) => show());
  $('straighten').disabled = !recursion.pulled;
};
app.syncFrame = syncFrame;

function straighten() {
  const before = recursion.params();
  recursion.set({ pull: NO_PULL });
  syncFrame();
  app.frameEdited(before);
}

const SHAPES = ['rectangle', 'round', 'polygon'];
const shapeName = () => (recursion.polygon ? 'polygon' : recursion.shape);
let lastPolygon = null;

function setShape(name) {
  if (name === shapeName()) return;
  const before = recursion.params();
  if (recursion.polygon) lastPolygon = recursion.shape;
  recursion.set({ shape: name === 'polygon' ? lastPolygon ?? regularShape() : name });
  app.frameEdited(before);
  refreshControls();
}

function setCorners(how) {
  state.corners = how;
  if (state.tool !== 'frame') setTool('frame');
  refreshControls();
}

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
for (const id of ['wide', 'tall', 'angle', 'fx', 'fy', 'sides', 'star', 'shape-turn']) asOneStep(id, () => recursion.params(), app.frameEdited);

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
  if (doc.active.kind !== 'paint') return;
  doc.setProp(doc.active, 'lockAlpha', e.target.checked);
  app.edited();
});

function refreshControls() {
  controls.forEach((show) => show());
  // Undo also cancels a transform, which is not in the history yet.
  $('undo').disabled = history.past.length === 0 && !transform.active;
  $('redo').disabled = history.future.length === 0;
  const aim = state.aims[aimKey()];
  press('aim', aim);
  press('combine', state.combine);
  if (state.corners === 'points' && !recursion.polygon) state.corners = 'size';
  press('corners', state.corners);
  press('shape', shapeName());
  document.querySelectorAll('.polygon-only').forEach((el) => { el.hidden = !recursion.polygon; });
  $('shape-help').textContent = SHAPE_HELP[shapeName()];
  $('corners-help').textContent = CORNERS_HELP[state.corners];
  press('twist', String(state.twist));
  $('spiral').setAttribute('aria-pressed', state.twist !== 0);
  $('straighten').disabled = !recursion.pulled;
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
  settingEdited();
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
    settle();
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
  resume();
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
edit('sheet-merge', () => {
  const at = doc.sheets.indexOf(doc.active);
  const hidden = doc.sheets.slice(at - 1, at + 1).find((s) => !s.visible);
  if (hidden) {
    app.notify(`"${hidden.name}" is hidden. Show it before merging.`);
    return false;
  }
  return doc.mergeDown(doc.active);
});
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
onData('corners', setCorners);
onData('shape', setShape);
on('fit-selection', fitToSelection);
onData('twist', (n) => setTwist(Number(n)));
on('spiral', toggleTwist);
on('straighten', straighten);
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
on('selection-crop', cropToSelection);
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

// ---- keyboard -------------------------------------------------------------

const isMac = /mac|iphone|ipad/i.test(navigator.userAgentData?.platform ?? navigator.platform);
const within01 = (v, least = 0) => Math.min(1, Math.max(least, Math.round(v * 100) / 100));

/** What the shortcuts that are not simply buttons do; see shortcuts.js. */
const ACTIONS = {
  preset: (_, key) => setPreset(Number(key) - 1),
  size(way) {
    const slide = (id, by, most) => { state[id] = Math.min(most, Math.max(0, state[id] + by * way)); };
    if (app.brush) {
      const size = app.brush.size * 1.15 ** way;
      // Small sizes move by at least the half pixel they are rounded to.
      const next = size < 10 ? Math.round(app.brush.size * 2 + Math.sign(way) * Math.max(1, app.brush.size * 0.3)) / 2 : Math.round(size);
      app.brush.size = Math.min(MAX_BRUSH, Math.max(1, next));
    } else if (state.tool === 'fill') slide('tolerance', 8, 160);
    else if (aimKey() === 'select') slide('soften', 2, 60);
    refreshControls();
  },
  hardness(by) {
    if (app.brush) app.brush.hardness = within01(app.brush.hardness + by);
    refreshControls();
  },
  opacity(_, key) {
    if (app.brush) app.brush.opacity = Number(key) / 10 || 1;
    refreshControls();
  },
  aim() {
    const key = aimKey();
    if (!state.aims[key]) return;
    const order = ['start', 'across', 'big'];
    state.aims[key] = order[(order.indexOf(state.aims[key]) + 1) % 3];
    refreshControls();
    app.notify(AIM_HELP[state.aims[key]], 3);
  },
  reach() {
    state.reach = (state.reach % REACH_ALL) + 1;
    refreshControls();
  },
  lift() {
    if (doc.selection) liftSelection();
    else $('sheet-copy').click();
  },
  sheet(way) {
    const next = doc.sheets[doc.sheets.indexOf(doc.active) + way];
    if (next) sheetsPanel.handlers.select(next, false);
  },
  rename() {
    // The name is typed in the list, so that has to be in view.
    if (document.body.classList.contains('no-panel')) $('toggle-panel').click();
    setTab('paint');
    sheetsPanel.renameActive();
  },
  visible: () => sheetsPanel.handlers.toggle(doc.active),
  mask() {
    if (doc.active.mask) sheetsPanel.handlers.select(doc.active, !doc.editMask);
    else app.notify('This sheet has no mask yet.', 3);
  },
  fade(by) {
    const opacity = within01(doc.active.opacity + by);
    doc.setProp(doc.active, 'opacity', opacity);
    app.edited();
  },
  blend() {
    if (doc.active.kind !== 'paint') return;
    const i = BLENDS.findIndex(([value]) => value === doc.active.blend);
    const [value, name] = BLENDS[(i + 1) % BLENDS.length];
    doc.setProp(doc.active, 'blend', value);
    app.edited();
    app.notify(`Blend: ${name}`, 2);
  },
  zoom: (factor) => app.zoom(factor, state.aimCursor ? tools.hover : null),
  travel: (n) => view.travel(n),
  speed(by) {
    state.speed = Math.min(2, Math.max(-2, Math.round((state.speed + by) * 20) / 20));
    settingEdited();
    refreshControls();
    app.notify(`Speed: ${signed(state.speed, 2)} layers a second`, 2);
  },
  tab: () => setTab(state.tab === 'paint' ? 'nesting' : 'paint'),
  twist: (by) => setTwist(state.twist + by),
  shape: () => setShape(SHAPES[(SHAPES.indexOf(shapeName()) + 1) % SHAPES.length]),
  corners() {
    const ways = recursion.polygon ? ['size', 'free', 'points'] : ['size', 'free'];
    setCorners(ways[(ways.indexOf(state.corners) + 1) % ways.length]);
  },
  arrow(_, key, e) {
    const [dx, dy] = { Left: [-1, 0], Right: [1, 0], Up: [0, -1], Down: [0, 1] }[key.slice(5)];
    const far = e.shiftKey ? 10 : 1;
    const by = far / doc.h; // pixels of the picture
    if (transform.active) transform.set({ x: transform.box.x + dx * by, y: transform.box.y + dy * by });
    else if (state.tool === 'frame') {
      const before = recursion.params();
      recursion.set({ fx: before.fx + dx * by, fy: before.fy + dy * by });
      syncFrame();
      app.frameEdited(before);
    } else view.pan(-40 * far * dx, -40 * far * dy);
  },
  apply() {
    if (transform.active) setTool('pan');
  },
  cancel() {
    if (tools.gesture) tools.abandon();
    else if (transform.active) {
      transform.cancel();
      setTool('pan');
    } else if (doc.selection) selectNone();
  },
};

function runShortcut(shortcut, e) {
  if (shortcut.settles) settle();
  if (shortcut.press) document.querySelector(shortcut.press).click();
  else ACTIONS[shortcut.run](shortcut.with, comboOf(e).split('+').at(-1), e);
  if (shortcut.settles) resume();
  app.invalidate();
}

/** Keys that a focused control needs for itself. */
function ownKey(el, combo) {
  if (el.matches('input[type="text"], textarea')) return true;
  if (el.matches('select')) return !combo.startsWith('Mod+');
  if (el.matches('input[type="range"]') && /^(Shift\+)?(Arrow|Page)/.test(combo)) return true;
  // Once someone tabs through the page, Space and Enter work its controls.
  return document.body.classList.contains('tabbing') && /^(Space|Enter)$/.test(combo)
    && Boolean(el.closest('button, input, summary'));
}

window.addEventListener('pointerdown', () => document.body.classList.remove('tabbing'), true);
window.addEventListener('keydown', (e) => {
  if (e.key === 'Tab') document.body.classList.add('tabbing');
  if (!e.key || e.defaultPrevented || document.querySelector('dialog[open]')) return;
  const combo = comboOf(e);
  if (ownKey(e.target, combo)) return;
  if (combo === 'Space') {
    e.preventDefault();
    tools.spaceHeld = true;
    app.invalidate();
    return;
  }
  const shortcut = find(combo);
  if (!shortcut || shortcut.native) return;
  e.preventDefault();
  if ((e.repeat && !shortcut.repeats) || (tools.gesture && shortcut.run !== 'cancel')) return;
  runShortcut(shortcut, e);
});
window.addEventListener('keyup', (e) => {
  if (e.key === ' ' && tools.spaceHeld) {
    tools.spaceHeld = false;
    e.preventDefault(); // or the button clicked last would be pressed again
  }
  if (e.key === 'Alt') e.preventDefault(); // keeps Windows and Linux menus shut
  app.invalidate();
});
// Menus and boxes hand the keyboard back once they have been used.
$('sheet-blend').addEventListener('change', () => {
  if (!document.body.classList.contains('tabbing')) $('sheet-blend').blur();
});
$('color-hex').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === 'Escape') $('color-hex').blur();
});

/** Mention the keys in tooltips, and list them all in the help sheet. */
function describeShortcuts() {
  const hints = new Map();
  for (const { keys, press: button, tip } of SHORTCUTS) {
    const el = keys && document.querySelector(tip ?? button);
    if (el) hints.set(el, [...(hints.get(el) ?? []), ...(keys.length > 2 ? [keys[0]] : keys)]);
  }
  for (const [el, keys] of hints) {
    const holder = el.closest('label') ?? el;
    const text = holder.title || (el.closest('.tools') ? el.textContent.trim() : '');
    const shown = keys.map((k) => show(k, isMac)).join(' or ');
    holder.title = text ? `${text} (${shown})` : shown;
    el.setAttribute('aria-keyshortcuts', ariaKeys(keys, isMac));
  }
  const groups = Map.groupBy(SHORTCUTS, (s) => s.group);
  $('help-keys').append(...[...groups].map(([name, list]) => {
    const section = document.createElement('section');
    const title = document.createElement('h3');
    title.textContent = name;
    const table = document.createElement('dl');
    for (const shortcut of list) {
      const term = document.createElement('dt');
      term.textContent = shortcut.label;
      const keys = document.createElement('dd');
      for (const text of caps(shortcut, isMac)) {
        const cap = document.createElement('kbd');
        cap.textContent = text;
        keys.append(cap);
      }
      const row = document.createElement('div');
      row.append(term, keys);
      table.append(row);
    }
    section.append(title, table);
    return section;
  }));
}
describeShortcuts();
on('help', () => $('help-dialog').showModal());
$('help-dialog').addEventListener('click', (e) => {
  if (e.target === $('help-dialog')) $('help-dialog').close(); // the backdrop
});

window.addEventListener('blur', () => { tools.spaceHeld = false; });

// ---- documents ------------------------------------------------------------

function openDocument(width, height, sheets, frameParams, isNew = true) {
  if (transform.active) transform.close();
  app.pause();
  app.cloneSource = null;
  tools.lastEnd = null;
  recursion.set({ aspect: width / height, pull: NO_PULL, shape: 'rectangle' });
  recursion.set({ pull: NO_PULL, ...frameParams, twist: state.twist });
  recursion.level();
  doc.load(width, height, sheets);
  changed = !isNew;
  view.reset();
  // These two pause the spiral, and a spiral should be seen when it opens.
  setTool(state.tool === 'transform' || (state.tool === 'frame' && state.twist) ? 'pan' : state.tool);
  refreshDocument();
  app.invalidate();
}

function openDemo() {
  state.twist = 0;
  state.outline = false;
  recursion.set({ aspect: 4 / 3, pull: NO_PULL, shape: 'rectangle', ...DEMO_FRAME });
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
  frame: { ...Object.fromEntries(FRAME.map((k) => [k, recursion[k]])), pull: recursion.pull, shape: recursion.shape },
  settings: Object.fromEntries(SAVED.map((k) => [k, state[k]])),
});

/** Unpacking takes a while, so `wanted` is asked again before anything is replaced. */
async function openPacked(project, wanted = () => true) {
  // Copies could not be stretched at first, and had a single scale.
  const { scale, ...f } = { sx: project?.frame?.scale, sy: project?.frame?.scale, ...project?.frame };
  const { width, height, sheets } = await files.unpack(project, () => {
    const flat = new Recursion({ aspect: 4 / 3, ...DEMO_FRAME });
    const { scene, front } = paintDemo(flat);
    scene.getContext('2d').drawImage(front, 0, 0);
    return scene;
  });
  if (!wanted()) return false;
  if (!FRAME.every((k) => Number.isFinite(f[k]))) {
    throw new Error('This project is damaged and cannot be opened.');
  }
  for (const key of SAVED) {
    const value = project.settings?.[key];
    if (typeof value !== typeof state[key]) continue;
    if (typeof value === 'string' && !/^#[0-9a-f]{6}$/i.test(value)) continue;
    state[key] = value;
  }
  const pull = Array.isArray(f.pull) && f.pull.length === 8 && f.pull.every(Number.isFinite) ? f.pull : NO_PULL;
  // The first round copies were saved without a name for their shape.
  const shape = readShape(f.shape ?? (f.round === true ? 'round' : null));
  setColor(state.color); // before the document opens, so it is not taken for an edit
  openDocument(width, height, sheets, { ...Object.fromEntries(FRAME.map((k) => [k, f[k]])), pull, shape }, false);
  return true;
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

/** Settings are saved with the picture, but the untouched example is not kept. */
function settingEdited() {
  if (changed || saveTimer) scheduleAutosave();
}

const PNG_SIDE = 3200;

async function savePng() {
  settle();
  // The same view as on screen, drawn afresh with far more pixels.
  const canvas = $('view');
  const k = Math.max(1, PNG_SIDE / Math.max(canvas.width, canvas.height));
  canvas.width = Math.round(canvas.width * k);
  canvas.height = Math.round(canvas.height * k);
  renderer.draw(view, doc, { ...look(), tint: false, ants: false });
  const picture = new Promise((done) => canvas.toBlob(done, 'image/png'));
  resize(); // toBlob has already taken its copy
  const blob = await picture;
  if (await files.saveFile('droste.png', blob)) app.notify('PNG saved.');
}

const openExport = setUpExport(() => ({
  view, doc, look: { ...look(), tint: false, ants: false }, speed: state.speed,
}));

function exportLoop() {
  settle();
  // These two hold the spiral back, and it belongs in the film.
  if (state.twist && !recursion.twist) setTool('pan');
  app.pause();
  openExport();
}

on('new', attempt(newDocument));
on('open', () => $('file-open').click());
on('place', () => $('file-place').click());
on('save-project', attempt(saveProject));
on('save-png', attempt(savePng));
on('save-loop', attempt(exportLoop));
for (const [id, use] of [['file-open', openFile], ['file-place', addFile]]) {
  $(id).addEventListener('change', attempt(async (e) => {
    const [file] = e.target.files;
    e.target.value = '';
    await use(file);
  }));
}
window.addEventListener('copy', copyPicked);
window.addEventListener('cut', (e) => {
  if (!forPicture(e) || !editable()) return;
  if (!doc.selection) {
    app.notify('Select an area to cut first.');
    return;
  }
  if (copyPicked(e)) {
    settle(); // copying may have picked the piece up again
    eraseSelection();
    resume();
  }
});
window.addEventListener('paste', attempt(async (e) => {
  if (!forPicture(e)) return;
  const [file] = e.clipboardData?.files ?? [];
  if (file) await addFile(file);
  else if (clip && e.clipboardData?.getData('text/plain') === CLIP_NOTE) pasteClip();
}));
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

  const [shown] = doc.sheets;
  const kept = await files.loadAutosave().catch(() => null);
  // Someone who has already drawn or opened something keeps that.
  const untouched = () => !changed && !tools.gesture && doc.sheets[0] === shown;
  if (kept && untouched()) {
    try {
      if (await openPacked(kept, untouched)) app.notify('Your last picture is back. Choose New to start over.', 6);
      return;
    } catch {
      // An unreadable autosave is not worth interrupting anyone for.
    }
  }
  app.notify('Paint anywhere, even on the picture inside the picture. Scroll to fall in, or press ? for every shortcut.', 7);
}

start().catch((error) => {
  app.notify(`${error.message}. Droste Studio needs a browser with WebGL 2 turned on.`, 3600);
});

if (new URLSearchParams(window.location.search).has('debug')) window.droste = app;
