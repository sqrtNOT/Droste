/** Pictures, projects and recordings: reading, writing and autosave. */

import { copyCanvas, makeCanvas, makeCopySheet, makeSheet } from './document.js';

const SIDE_LIMIT = 3072;

export function readImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('This file could not be read as a picture. Try a PNG, JPEG or WebP.'));
    img.src = url;
  });
}

function readDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('This file could not be read.'));
    reader.readAsDataURL(blob);
  });
}

/** Load an image file onto a canvas no larger than the working limit. */
export async function readPicture(file) {
  const img = await readImage(await readDataUrl(file));
  const { naturalWidth: w, naturalHeight: h } = img;
  if (!w || !h) throw new Error('This picture has no size. Try exporting it as PNG first.');
  const k = Math.min(1, SIDE_LIMIT / Math.max(w, h));
  const c = makeCanvas(w * k, h * k);
  const g = c.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, 0, 0, c.width, c.height);
  return c;
}

// ---- projects ---------------------------------------------------------------

const toBlob = (canvas) => new Promise((done) => canvas.toBlob(done, 'image/png'));
const encoded = new WeakMap();

/** PNG of a canvas, reused until the canvas is edited again. */
async function pngOf(canvas) {
  const revision = canvas.revision || 0;
  const known = encoded.get(canvas);
  if (known?.revision === revision) return known.blob;
  const blob = await toBlob(canvas);
  encoded.set(canvas, { revision, blob });
  return blob;
}

/** A plain description of the document. Images are Blobs. */
export async function pack(doc, extras) {
  const sheets = [];
  for (const s of [...doc.sheets]) {
    const { kind, name, opacity, visible } = s;
    if (kind === 'copy') sheets.push({ kind, name, opacity, visible });
    else {
      sheets.push({
        kind, name, opacity, visible, blend: s.blend, lockAlpha: s.lockAlpha,
        image: await pngOf(s.canvas), mask: s.mask && await pngOf(s.mask),
      });
    }
  }
  return { format: 'droste-studio', version: 2, width: doc.w, height: doc.h, sheets, ...extras };
}

/** The same description as one JSON file, with images as data URLs. */
export async function toFile(project) {
  const sheets = [];
  for (const s of project.sheets) {
    sheets.push({
      ...s,
      ...(s.image && { image: await readDataUrl(s.image) }),
      ...(s.mask && { mask: await readDataUrl(s.mask) }),
    });
  }
  return new Blob([JSON.stringify({ ...project, sheets })], { type: 'application/json' });
}

async function loadImage(source) {
  if (source instanceof Blob) return readImage(await readDataUrl(source));
  if (typeof source === 'string' && source.startsWith('data:image/')) return readImage(source);
  throw new Error('This project is damaged: one of its pictures is missing.');
}

const unit = (v, fallback = 1) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : fallback);

/** Rebuild { width, height, sheets } from a packed project. */
export async function unpack(project, demo) {
  if (project?.format !== 'droste-studio') {
    throw new Error('This is not a Droste Studio project. Choose a .json file saved from here.');
  }
  if (project.version === 1) return unpackFirstVersion(project, demo);
  const { width, height } = project;
  const sizes = [width, height];
  if (!sizes.every((n) => Number.isInteger(n) && n > 0 && n <= 8192) || !Array.isArray(project.sheets)) {
    throw new Error('This project is damaged and cannot be opened.');
  }
  const draw = async (source) => {
    const c = makeCanvas(width, height);
    c.getContext('2d').drawImage(await loadImage(source), 0, 0);
    return c;
  };
  const sheets = [];
  for (const s of project.sheets) {
    const common = { name: String(s.name ?? 'Sheet').slice(0, 80), opacity: unit(s.opacity), visible: s.visible !== false };
    if (s.kind === 'copy') sheets.push(makeCopySheet(common));
    else {
      sheets.push(makeSheet(width, height, {
        ...common,
        blend: typeof s.blend === 'string' ? s.blend : 'source-over',
        lockAlpha: s.lockAlpha === true,
        canvas: await draw(s.image),
        mask: s.mask ? await draw(s.mask) : null,
      }));
    }
  }
  if (sheets.filter((s) => s.kind === 'copy').length !== 1) throw new Error('This project is damaged and cannot be opened.');
  return { width, height, sheets };
}

/**
 * Version 1 had one picture and a mask with a cut and a keep channel. Kept
 * parts become a sheet in front of the copy, and cuts become a sheet mask.
 */
async function unpackFirstVersion(project, demo) {
  const source = project.picture ? await loadImage(project.picture) : demo();
  const w = source.naturalWidth || source.width;
  const h = source.naturalHeight || source.height;
  const k = Math.min(1, SIDE_LIMIT / Math.max(w, h));
  const width = Math.round(w * k);
  const height = Math.round(h * k);
  const picture = makeCanvas(width, height);
  picture.getContext('2d').drawImage(source, 0, 0, width, height);
  const marks = makeCanvas(width, height);
  marks.getContext('2d').drawImage(await loadImage(project.mask), 0, 0, width, height);
  const { data } = marks.getContext('2d').getImageData(0, 0, width, height);
  const channel = (value) => {
    const c = makeCanvas(width, height);
    const g = c.getContext('2d');
    const image = g.createImageData(width, height);
    for (let i = 0; i < data.length; i += 4) image.data[i + 3] = value(data[i], data[i + 1]);
    g.putImageData(image, 0, 0);
    return c;
  };
  return {
    width,
    height,
    sheets: [
      makeSheet(width, height, { name: 'Picture', canvas: picture, mask: channel((cut) => 255 - cut) }),
      makeCopySheet(),
      makeSheet(width, height, {
        name: 'In front', canvas: copyCanvas(picture), mask: channel((cut, keep) => (keep * (255 - cut)) / 255),
      }),
    ],
  };
}

// ---- autosave ---------------------------------------------------------------

const KEY = 'current';

function store(mode, run) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('droste-studio', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('work');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const task = db.transaction('work', mode);
      const request = run(task.objectStore('work'));
      task.oncomplete = () => {
        db.close();
        resolve(request.result);
      };
      task.onerror = () => reject(task.error);
      task.onabort = () => reject(task.error);
    };
  });
}

export const autosave = (project) => store('readwrite', (s) => s.put(project, KEY));
export const loadAutosave = () => store('readonly', (s) => s.get(KEY));

// ---- saving and recording ---------------------------------------------------

// When published as a claude.ai artifact, saving goes through the host page.
const hosted = window.claude?.use ? window.claude.use('downloads').catch(() => null) : null;

/** Resolves false if the person declined the save. */
export async function saveFile(filename, blob) {
  if (hosted) {
    const downloads = await hosted;
    if (!downloads) throw new Error('Saving is not available in this view.');
    try {
      await downloads.save({ filename, data: blob });
      return true;
    } catch (error) {
      if (error.code === 'declined') return false;
      throw new Error('The file could not be saved. Try again in a moment.');
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  return true;
}

/** Record the canvas while `step(progress)` draws each frame from 0 to 1. */
export function recordCanvas(canvas, seconds, step) {
  const type = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4']
    .find((t) => window.MediaRecorder?.isTypeSupported(t));
  if (!type || !canvas.captureStream) {
    return Promise.reject(new Error('This browser cannot record video. Try Chrome or Firefox.'));
  }
  return new Promise((resolve, reject) => {
    const stream = canvas.captureStream(60);
    const recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 24_000_000 });
    const chunks = [];
    recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    recorder.onerror = () => reject(new Error('Recording stopped unexpectedly. Try again.'));
    recorder.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      resolve({ blob: new Blob(chunks, { type }), extension: type.includes('mp4') ? 'mp4' : 'webm' });
    };
    step(0);
    recorder.start();
    let start = null;
    const tick = (now) => {
      start ??= now;
      const progress = (now - start) / 1000 / seconds;
      if (progress >= 1) return recorder.stop();
      step(progress);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}
