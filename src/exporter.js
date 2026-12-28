/**
 * The export window: a live preview, and one layer of travel written out frame
 * by frame. One layer in looks the same as where it began, so any whole layer
 * is a perfect loop. Frames are drawn to order rather than recorded as they
 * play, so a slow computer takes longer but never drops one.
 */

import { Colors, GifWriter } from './gif.js';
import { animate } from './webp.js';
import { canEncodeVideo, encodeVideo } from './video.js';
import { Renderer } from './renderer.js';
import { View } from './recursion.js';
import { saveFile } from './files.js';

const $ = (id) => document.getElementById(id);

/**
 * What each format is good for decides its sizes; the second is the default.
 * `heft` is roughly how many bytes a pixel of a frame takes up.
 */
const FORMATS = {
  video: { sides: [720, 1080, 1440, 2160], rates: [30, 60], heft: 0.026, help: 'Smallest and smoothest. For social posts, slides and video editors.' },
  gif: { sides: [320, 480, 640, 800], rates: [20, 25, 15], heft: 0.55, help: 'Plays and repeats everywhere, in 256 colours. Large files, so keep it small.' },
  webp: { sides: [480, 720, 1080], rates: [30, 20], heft: 0.17, help: 'An animated picture for web pages, in full colour. Works in an ordinary image tag.' },
};

/** Let the page draw and answer clicks. Not a timer, which slows when hidden. */
const breathe = () => new Promise((done) => {
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = () => { port1.close(); done(); };
  port2.postMessage(0);
});

const megabytes = (n) => (n < 1e5 ? `${Math.max(1, Math.round(n / 1e3))} KB` : `${(n / 1e6).toFixed(1)} MB`);

/** Width and height, both even as video needs, for a long side and a shape. */
export function frameSize(side, aspect) {
  const even = (v) => Math.max(2, Math.round(v / 2) * 2);
  return aspect >= 1 ? [even(side), even(side / aspect)] : [even(side * aspect), even(side)];
}

/** Draws the loop on a canvas of its own, leaving the workspace alone. */
class LoopCamera {
  constructor(canvas, { view, doc, look }) {
    Object.assign(this, { canvas, doc, look });
    this.renderer = new Renderer(canvas);
    this.from = view;
    this.view = new View(view.r, doc);
  }

  /**
   * Same place and depth as on screen, in a frame of w by h pixels. `follow`
   * moves the view if need be, so that what it zooms toward is not cropped off.
   */
  size(w, h, follow = false) {
    const { canvas, view, from } = this;
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    Object.assign(view, { w: from.w, h: from.h, u: from.u, layer: from.layer, alone: from.alone });
    view.resize(w, h);
    if (follow) {
      const { at: [x, y] } = view.middle;
      const inside = (v, most) => Math.min(most, Math.max(-most, v));
      view.pan(inside(x, w * 0.25) - x, inside(y, h * 0.25) - y);
    }
    this.start = { u: view.u, layer: view.layer };
  }

  draw(layers) {
    const { doc, view } = this;
    Object.assign(view, this.start);
    view.travel(layers);
    // The workspace still has to send these changes to its own renderer.
    const { stale, selectionStale } = doc;
    this.renderer.draw(view, doc, this.look);
    Object.assign(doc, { stale, selectionStale });
  }

  read() {
    const { canvas: { width, height }, renderer: { gl } } = this;
    if (this.pixels?.length !== width * height * 4) this.pixels = new Uint8Array(width * height * 4);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, this.pixels);
    return this.pixels;
  }

  close() {
    this.renderer.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}

/** One layer of travel as a file. `step(done, all)` may throw to call it off. */
export async function renderLoop(camera, { format, width, height, follow, fps, seconds, direction, times }, step) {
  const count = Math.max(2, Math.round(seconds * fps));
  const { canvas } = camera;
  camera.size(width, height, follow);
  const draw = (i) => camera.draw((direction * i) / count);

  if (format === 'video') return encodeVideo(canvas, { count, fps, times, draw, step: (i) => step(i, count) });

  if (format === 'gif') {
    const colors = new Colors();
    const samples = Math.min(10, count);
    for (let i = 0; i < samples; i++) {
      draw((i * count) / samples);
      colors.add(camera.read(), Math.max(1, Math.round((width * height) / 40000)));
      await step(0, count);
    }
    const gif = new GifWriter({ width, height, count, perFrame: 100 / fps, palette: colors.palette() });
    for (let i = 0; i < count; i++) {
      draw(i);
      gif.add(camera.read(), true);
      await step(i + 1, count);
    }
    return { blob: gif.finish(), extension: 'gif' };
  }

  const stills = [];
  for (let i = 0; i < count; i++) {
    draw(i);
    const still = await new Promise((done) => canvas.toBlob(done, 'image/webp', 0.86));
    if (still?.type !== 'image/webp') throw new Error('This browser cannot write WebP. Choose GIF or video instead.');
    stills.push(new Uint8Array(await still.arrayBuffer()));
    await step(i + 1, count);
  }
  return { blob: animate(stills, { width, height, perFrame: 1000 / fps }), extension: 'webp' };
}

/** `scene()` gives the view, document, look and speed as they are now. */
export function setUpExport(scene) {
  const dialog = $('export-dialog');
  const form = { format: canEncodeVideo() ? 'video' : 'gif', direction: 1 };
  let camera = null;
  let running = null; // { stop } during an export
  let paced = false; // has the length been set by hand?
  let request = 0;
  const still = window.matchMedia('(prefers-reduced-motion: reduce)');

  const options = () => {
    const { view } = scene();
    const shape = $('export-shape').value;
    const aspect = { screen: view.w / view.h, picture: view.r.aspect }[shape] ?? Number(shape);
    const [width, height] = frameSize(Number($('export-size').value), aspect);
    return {
      ...form, width, height, follow: shape !== 'screen',
      fps: Number($('export-fps').value),
      seconds: Number($('export-seconds').value),
      times: form.format === 'video' ? Number($('export-times').value) : 1,
    };
  };

  const fill = (id, values, label, chosen) => {
    $(id).replaceChildren(...values.map((v) => new Option(label(v), v, v === chosen, v === chosen)));
  };

  const say = (text) => { $('export-status').textContent = text; };

  function describe() {
    const { width, height, fps, seconds, times, format } = options();
    $('export-seconds').nextElementSibling.textContent = `${seconds.toFixed(1)} s`;
    const length = times > 1 ? `${(seconds * times).toFixed(0)} seconds in all` : `${Math.round(seconds * fps)} frames`;
    const heavy = width * height * seconds * fps * FORMATS[format].heft;
    say(`${width} × ${height}, ${length}, about ${megabytes(Number(heavy.toPrecision(2)))}.`);
  }

  function choose(name, value) {
    form[name] = value;
    for (const b of dialog.querySelectorAll(`[data-export-${name}]`)) {
      b.setAttribute('aria-pressed', String(b.getAttribute(`data-export-${name}`) === String(value)));
    }
    if (name === 'format') {
      const { sides, rates, help } = FORMATS[value];
      fill('export-size', sides, (v) => `${v} pixels`, sides[1]);
      fill('export-fps', [...rates].sort((a, b) => a - b), (v) => `${v} a second`, rates[0]);
      $('export-help').textContent = help;
      $('export-times').closest('label').hidden = value !== 'video';
    }
    fit();
  }

  /** Give the preview the shape of the export, as large as its place allows. */
  function fit() {
    if (!camera || running) return;
    const { width, height, follow } = options();
    const place = $('export-stage');
    const k = Math.min(place.clientWidth / width, place.clientHeight / height);
    const sharp = Math.min(2, window.devicePixelRatio || 1);
    const [w, h] = [width * k, height * k].map((v) => Math.max(2, Math.round(v)));
    Object.assign(camera.canvas.style, { width: `${w}px`, height: `${h}px` });
    camera.size(Math.round(w * sharp), Math.round(h * sharp), follow);
    camera.draw(0);
    describe();
  }

  let turn = 0;
  let last = 0;
  function play(now) {
    if (!camera) return;
    request = requestAnimationFrame(play);
    const { seconds, direction } = options();
    if (!running && !still.matches) {
      turn = (turn + Math.min(0.1, (now - last) / 1000) / seconds) % 1;
      camera.draw(turn * direction);
    }
    last = now;
  }

  async function run() {
    let stopped = false;
    running = { stop() { stopped = true; } };
    const bar = $('export-progress');
    const go = $('export-go');
    bar.value = 0;
    bar.hidden = false;
    go.textContent = 'Stop';
    $('export-options').disabled = true;
    try {
      const { blob, extension } = await renderLoop(camera, options(), async (done, all) => {
        bar.value = done / all;
        say(`Drawing frame ${Math.min(all, done + 1)} of ${all}`);
        await breathe();
        if (stopped) throw new DOMException('Stopped', 'AbortError');
      });
      const saved = await saveFile(`droste-loop.${extension}`, blob);
      finish(saved ? `Saved droste-loop.${extension}, ${megabytes(blob.size)}.` : 'Not saved.');
    } catch (error) {
      finish(error.name === 'AbortError' ? 'Stopped. Nothing was saved.' : error.message);
    }
  }

  function finish(message) {
    running = null;
    $('export-progress').hidden = true;
    $('export-go').textContent = 'Export';
    $('export-options').disabled = false;
    if (dialog.open) {
      fit();
      say(message);
    } else {
      close();
    }
  }

  function close() {
    if (running) {
      running.stop(); // finish() comes back here once the frame is done
      return;
    }
    cancelAnimationFrame(request);
    camera?.close();
    camera?.canvas.remove();
    camera = null;
  }

  $('export-video').disabled = !canEncodeVideo();
  for (const name of ['format', 'direction']) {
    for (const b of dialog.querySelectorAll(`[data-export-${name}]`)) {
      const value = b.getAttribute(`data-export-${name}`);
      b.addEventListener('click', () => choose(name, name === 'direction' ? Number(value) : value));
    }
  }
  for (const id of ['export-size', 'export-shape', 'export-fps', 'export-times', 'export-seconds']) $(id).addEventListener('input', fit);
  $('export-seconds').addEventListener('input', () => { paced = true; });
  $('export-go').addEventListener('click', () => (running ? running.stop() : run()));
  $('export-close').addEventListener('click', () => dialog.close());
  // The event can come late, when the window is already open again.
  dialog.addEventListener('close', () => { if (!dialog.open) close(); });
  window.addEventListener('resize', fit);
  choose('format', form.format);

  return function open() {
    if (dialog.open || running) return;
    close();
    const { view, doc, look, speed } = scene();
    if (!paced) $('export-seconds').value = Math.abs(speed) < 0.05 ? 2.5 : 1 / Math.abs(speed);
    const canvas = document.createElement('canvas');
    dialog.showModal();
    $('export-stage').replaceChildren(canvas);
    camera = new LoopCamera(canvas, { view, doc, look });
    turn = 0;
    choose('direction', speed < 0 ? -1 : 1);
    request = requestAnimationFrame(play);
  };
}
