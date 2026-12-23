import { Recursion, View } from './recursion.js';
import { LayerMask } from './mask.js';
import { Renderer } from './renderer.js';
import { Ruler } from './ruler.js';
import { Tools } from './tools.js';
import { DEMO_FRAME, paintDemo } from './demo.js';
import * as files from './files.js';

const $ = (id) => document.getElementById(id);
const DEG = 180 / Math.PI;

const app = {
  state: {
    tool: 'pan',
    mode: 'cut',
    target: 'surface',
    size: 60,
    hardness: 0.85,
    tolerance: 28,
    through: 1,
    twist: 0,
    speed: 0.4,
    aimCursor: false,
    feather: 0,
    layers: 10,
    underlay: true,
    tint: false,
    marks: false,
    limit: false,
    background: '#131c23',
  },
  playing: false,
  recording: false,
  pictureUrl: null, // null while showing the example
  recursion: new Recursion({ aspect: 4 / 3, ...DEMO_FRAME }),
};
const { state, recursion } = app;
app.view = new View(recursion);
app.mask = new LayerMask(recursion, 4, 3);
const { view, mask } = app;

let renderer;
let pending = false;
let lastTime = 0;

// ---- drawing --------------------------------------------------------------

app.invalidate = () => {
  if (pending) return;
  pending = true;
  requestAnimationFrame(frame);
};

function look() {
  const n = parseInt(state.background.slice(1), 16);
  return { ...state, background: [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255] };
}

function frame(now) {
  pending = false;
  const dt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;
  if (app.recording) return;
  if (app.playing) {
    view.travel(state.speed * dt);
    app.invalidate();
  }
  renderer.draw(view, mask, look());
  const dpr = window.devicePixelRatio || 1;
  tools.draw(dpr);
  ruler.draw(dpr);
  readout();
}

function readout() {
  $('depth-value').textContent = `Depth ${view.depth.toFixed(2)} layers`;
  let text = '';
  if (tools.hover && !tools.gesture?.painting) {
    const loc = view.locate(...tools.hover);
    const seen = loc && mask.visibleLayer(view, loc).visible;
    if (loc) text = seen === null ? 'Pointer on a cut' : `Pointer on layer ${seen + view.layer}`;
  }
  $('pointer-layer').textContent = text;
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

function warnIfSealed() {
  if (mask.isSealed()) {
    app.notify('The centre is closed, so the nesting stops here. Cut an opening over the limit point to continue it.', 8);
  }
}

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

// ---- editing --------------------------------------------------------------

app.edited = (changed) => {
  if (changed) warnIfSealed();
  syncHistory();
  app.invalidate();
};

app.frameEdited = (before) => {
  const after = recursion.params();
  if (JSON.stringify(before) !== JSON.stringify(after)) {
    mask.push({ type: 'frame', before, after });
  }
  view.normalize();
  syncHistory();
  syncFrame();
  app.invalidate();
};

function step(direction) {
  if (tools.gesture) return;
  const change = mask.step(direction);
  if (change?.type === 'frame') {
    const { fx, fy, scale, angle } = change.value;
    recursion.set({ fx, fy, scale, angle });
    view.normalize();
    syncFrame();
  }
  syncHistory();
  app.invalidate();
}

function syncHistory() {
  $('undo').disabled = mask.undoStack.length === 0;
  $('redo').disabled = mask.redoStack.length === 0;
}

// ---- controls -------------------------------------------------------------

const TOOL_NAMES = { brush: 'Brush', slice: 'Slice', lasso: 'Lasso', box: 'Box', ellipse: 'Ellipse', wand: 'Wand' };

function press(selector, key, value) {
  document.querySelectorAll(selector).forEach((b) => b.setAttribute('aria-pressed', b.dataset[key] === value));
}

function setTool(tool) {
  if (tools.gesture) return;
  state.tool = tool;
  press('[data-tool]', 'tool', tool);
  document.querySelectorAll('[data-for]').forEach((el) => {
    el.hidden = !el.dataset.for.split(' ').includes(tool);
  });
  $('tool-title').textContent = TOOL_NAMES[tool] ?? '';
  applyTwist();
  if (tool === 'frame') {
    app.notify(state.twist
      ? 'Drag inside the frame to move it, or a corner to resize and turn it. The twist is paused while you do.'
      : 'Drag inside the frame to move it, or a corner to resize and turn it. Shift keeps the angle.', 6);
  }
  app.invalidate();
}

/** The frame is edited flat, so the twist steps aside for that tool. */
function applyTwist() {
  const twist = state.tool === 'frame' ? 0 : state.twist;
  if (recursion.twist !== twist) {
    recursion.set({ twist });
    view.normalize();
  }
}

function setMode(mode) {
  state.mode = mode;
  tools.hoverMode = mode;
  press('[data-mode]', 'mode', mode);
  $('mode-help').textContent = mode === 'cut'
    ? 'Removes what you see, so the layer behind it shows.'
    : 'Brings back the layer in front, even over the nested copy.';
  app.invalidate();
}

function setTarget(target) {
  state.target = target;
  press('[data-target]', 'target', target);
}

const controls = [];

/** Tie an input to a value. `format` fills the readout beside it. */
function bind(id, get, set, format = String) {
  const input = $(id);
  const output = document.querySelector(`output[for="${id}"]`);
  const isCheck = input.type === 'checkbox';
  const show = () => {
    if (isCheck) input.checked = get();
    else input.value = get();
    if (output) output.textContent = format(get());
  };
  input.addEventListener('input', () => {
    set(isCheck ? input.checked : input.type === 'color' ? input.value : Number(input.value));
    if (output) output.textContent = format(get());
    app.invalidate();
  });
  controls.push(show);
  return show;
}

const bindState = (id, key, format) => bind(id, () => state[key], (v) => { state[key] = v; }, format);
const percent = (v) => `${Math.round(v * 100)}%`;
const signed = (v, digits = 0) => `${v > 0 ? '+' : ''}${v.toFixed(digits)}`;

bindState('size', 'size', (v) => `${v} px`);
bindState('hardness', 'hardness', percent);
bindState('tolerance', 'tolerance');
bindState('through', 'through', (v) => (v > 6 ? 'All' : String(v)));
bindState('speed', 'speed', (v) => signed(v, 2));
bindState('aim-cursor', 'aimCursor');
bindState('feather', 'feather', percent);
bindState('layers', 'layers');
bindState('underlay', 'underlay');
bindState('tint', 'tint');
bindState('marks', 'marks');
bindState('limit', 'limit');
bindState('background', 'background');
bind('auto-cut', () => mask.autoCut, (v) => {
  mask.autoCut = v;
  warnIfSealed();
});
bind('twist', () => state.twist, (v) => {
  state.twist = v;
  if (state.tool === 'frame') setTool('pan');
  applyTwist();
}, (v) => (v === 0 ? 'Off' : signed(v)));

const frameControls = [
  bind('scale', () => recursion.scale * 100, (v) => recursion.set({ scale: v / 100 }), (v) => `${v.toFixed(0)}%`),
  bind('angle', () => recursion.angle * DEG, (v) => recursion.set({ angle: v / DEG }), (v) => `${v.toFixed(1)}°`),
  bind('fx', () => (recursion.fx / recursion.aspect) * 100, (v) => recursion.set({ fx: (v / 100) * recursion.aspect }), (v) => `${signed(v)}%`),
  bind('fy', () => recursion.fy * 100, (v) => recursion.set({ fy: v / 100 }), (v) => `${signed(v)}%`),
];
const syncFrame = () => frameControls.forEach((show) => show());
app.syncFrame = syncFrame;

// One slider drag is one undo step.
for (const id of ['scale', 'angle', 'fx', 'fy']) {
  let before = null;
  $(id).addEventListener('input', () => { before ??= lastFrame; });
  $(id).addEventListener('change', () => {
    if (before) app.frameEdited(before);
    before = null;
    lastFrame = recursion.params();
  });
  $(id).addEventListener('pointerdown', () => { lastFrame = recursion.params(); });
  $(id).addEventListener('focus', () => { lastFrame = recursion.params(); });
}
let lastFrame = recursion.params();

const on = (id, task) => $(id).addEventListener('click', task);
document.querySelectorAll('[data-tool]').forEach((b) => b.addEventListener('click', () => setTool(b.dataset.tool)));
document.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
document.querySelectorAll('[data-target]').forEach((b) => b.addEventListener('click', () => setTarget(b.dataset.target)));
on('undo', () => step(-1));
on('redo', () => step(1));
on('fit', fit);
on('centre', centre);
on('play', () => setPlaying(!app.playing));
on('clear-mask', () => {
  app.edited(mask.clear());
  app.notify('All cuts and restores removed. Undo brings them back.');
});
on('toggle-panel', () => {
  const hidden = document.body.classList.toggle('no-panel');
  $('toggle-panel').setAttribute('aria-expanded', !hidden);
});

const TOOL_KEYS = { h: 'pan', v: 'pan', f: 'frame', b: 'brush', k: 'slice', l: 'lasso', m: 'box', o: 'ellipse', w: 'wand' };

window.addEventListener('pointerdown', () => document.body.classList.remove('tabbing'), true);
window.addEventListener('keydown', (e) => {
  if (e.key === 'Tab') document.body.classList.add('tabbing');
  const key = e.key.toLowerCase();
  if (e.ctrlKey || e.metaKey) {
    if (key === 'z' || key === 'y') {
      e.preventDefault();
      step(key === 'y' || e.shiftKey ? 1 : -1);
    }
    return;
  }
  const el = e.target;
  if (key === ' ') {
    if (el.closest('button, input')) return;
    e.preventDefault();
    tools.spaceHeld = true;
  } else if (key.startsWith('arrow')) {
    if (el.closest('input')) return;
    e.preventDefault();
    view.pan(...{ arrowleft: [40, 0], arrowright: [-40, 0], arrowup: [0, 40], arrowdown: [0, -40] }[key]);
  } else if (TOOL_KEYS[key]) setTool(TOOL_KEYS[key]);
  else if (key === 'x') setMode(state.mode === 'cut' ? 'restore' : 'cut');
  else if (key === 'p') setPlaying(!app.playing);
  else if (key === 'c') centre();
  else if (key === '0') fit();
  else if (key === '+' || key === '=') app.zoom(1.15, null);
  else if (key === '-') app.zoom(1 / 1.15, null);
  else if (key === '[' || key === ']') {
    state.size = Math.round(Math.min(300, Math.max(3, state.size * (key === ']' ? 1.15 : 1 / 1.15))));
    controls.forEach((show) => show());
  } else return;
  app.invalidate();
});
window.addEventListener('keyup', (e) => {
  if (e.key === ' ') tools.spaceHeld = false;
  app.invalidate();
});
window.addEventListener('blur', () => { tools.spaceHeld = false; });

// ---- pictures and projects ------------------------------------------------

function usePicture(source, frameParams) {
  const p = files.preparePicture(source, renderer.maxTexture);
  recursion.set({ aspect: p.aspect });
  recursion.set({ ...frameParams, twist: state.tool === 'frame' ? 0 : state.twist });
  mask.resize(p.width, p.height);
  mask.setPixels(p.rgba);
  app.texture = p.texture;
  renderer.setPicture(p.texture);
  view.reset();
}

function refresh() {
  controls.forEach((show) => show());
  syncHistory();
  app.invalidate();
}

function openDemo() {
  const { picture, front } = paintDemo(recursion);
  app.pictureUrl = null;
  usePicture(picture, DEMO_FRAME);
  const alpha = front.getContext('2d').getImageData(0, 0, mask.w, mask.h).data;
  for (let i = 0; i < mask.w * mask.h; i++) mask.data[i * 2 + 1] = alpha[i * 4 + 3];
  mask.begin();
  refresh();
}

async function openPicture(file) {
  const url = await files.readDataUrl(file);
  const image = await files.readImage(url);
  app.pause();
  state.twist = 0;
  usePicture(image, { fx: 0, fy: 0, scale: 0.4, angle: 0 });
  app.pictureUrl = url;
  mask.autoCut = true;
  mask.begin();
  refresh();
  setTool('frame');
  app.notify('Drag the frame onto the part of the picture that should hold the copy.', 8);
}

const SAVED = ['twist', 'speed', 'feather', 'layers', 'underlay', 'background'];

async function saveProject() {
  const project = {
    format: 'droste-studio',
    version: 1,
    picture: app.pictureUrl,
    mask: files.maskToUrl(mask),
    autoCut: mask.autoCut,
    frame: { fx: recursion.fx, fy: recursion.fy, scale: recursion.scale, angle: recursion.angle },
    settings: Object.fromEntries(SAVED.map((k) => [k, state[k]])),
  };
  const blob = new Blob([JSON.stringify(project)], { type: 'application/json' });
  if (await files.saveFile('droste-project.json', blob)) app.notify('Project saved.');
}

async function openProject(file) {
  let project;
  try {
    project = JSON.parse(await file.text());
  } catch {
    project = null;
  }
  const f = project?.frame;
  if (project?.format !== 'droste-studio' || !f || ![f.fx, f.fy, f.scale, f.angle].every(Number.isFinite)) {
    throw new Error('This is not a Droste Studio project. Choose a .json file saved from here.');
  }
  const isData = (url) => typeof url === 'string' && url.startsWith('data:image/');
  const image = isData(project.picture) ? await files.readImage(project.picture) : null;
  app.pause();
  for (const key of SAVED) {
    const value = project.settings?.[key];
    if (typeof value !== typeof state[key]) continue;
    if (key === 'background' && !/^#[0-9a-f]{6}$/i.test(value)) continue;
    state[key] = value;
  }
  if (image) {
    usePicture(image, f);
    app.pictureUrl = project.picture;
  } else {
    recursion.set({ aspect: 4 / 3, ...DEMO_FRAME });
    openDemo();
    recursion.set({ fx: f.fx, fy: f.fy, scale: f.scale, angle: f.angle, twist: state.twist });
  }
  mask.autoCut = project.autoCut !== false;
  if (isData(project.mask)) await files.urlToMask(project.mask, mask);
  mask.begin();
  mask.stale = { x0: 0, y0: 0, x1: mask.w - 1, y1: mask.h - 1 };
  setTool('pan');
  refresh();
  app.notify('Project opened.');
}

function openFile(file) {
  if (!file) return undefined;
  return file.name?.toLowerCase().endsWith('.json') ? openProject(file) : openPicture(file);
}

async function savePng() {
  renderer.draw(view, mask, { ...look(), tint: state.tint, marks: false });
  const blob = await new Promise((done) => $('view').toBlob(done, 'image/png'));
  app.invalidate();
  if (await files.saveFile('droste.png', blob)) app.notify('PNG saved.');
}

async function saveLoop() {
  if (app.recording) return;
  const speed = Math.abs(state.speed) < 0.05 ? 0.4 : state.speed;
  const seconds = 1 / Math.abs(speed);
  const button = $('save-loop');
  const was = { v0x: view.v0x, v0y: view.v0y, v1x: view.v1x, v1y: view.v1y, layer: view.layer };
  app.pause();
  app.recording = true;
  button.setAttribute('aria-busy', 'true');
  button.textContent = 'Recording';
  try {
    const video = await files.recordCanvas($('view'), seconds, (progress) => {
      Object.assign(view, was);
      view.travel(progress * Math.sign(speed));
      renderer.draw(view, mask, { ...look(), marks: false });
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

on('open-picture', () => $('file-picture').click());
on('open-project', () => $('file-project').click());
on('save-project', attempt(saveProject));
on('save-png', attempt(savePng));
on('save-loop', attempt(saveLoop));
for (const id of ['file-picture', 'file-project']) {
  $(id).addEventListener('change', attempt(async (e) => {
    const [file] = e.target.files;
    e.target.value = '';
    await openFile(file);
  }));
}
window.addEventListener('paste', attempt((e) => openFile(e.clipboardData?.files[0])));
window.addEventListener('dragover', (e) => {
  e.preventDefault();
  $('drop').hidden = false;
});
window.addEventListener('dragleave', (e) => {
  if (!e.relatedTarget) $('drop').hidden = true;
});
window.addEventListener('drop', attempt((e) => {
  e.preventDefault();
  $('drop').hidden = true;
  return openFile(e.dataTransfer.files[0]);
}));

// ---- start ----------------------------------------------------------------

const tools = new Tools(app, $('view'), $('overlay'));
const ruler = new Ruler($('ruler'), {
  getDepth: () => view.depth,
  onTravel: (n) => {
    app.pause();
    view.travel(n);
    app.invalidate();
  },
});

try {
  renderer = new Renderer($('view'));
  $('view').addEventListener('webglcontextlost', (e) => e.preventDefault());
  $('view').addEventListener('webglcontextrestored', () => {
    renderer.build();
    renderer.setPicture(app.texture);
    app.invalidate();
  });
  openDemo();
  setMode('cut');
  setTarget('surface');
  setTool('pan');
  resize();
  view.reset();
  new ResizeObserver(resize).observe($('stage'));
  app.notify('Scroll to fall in or climb out. The picture never ends either way.', 7);
} catch (error) {
  app.notify(`${error.message}. Droste Studio needs a browser with WebGL 2 turned on.`, 3600);
}

if (new URLSearchParams(window.location.search).has('debug')) window.droste = app;
