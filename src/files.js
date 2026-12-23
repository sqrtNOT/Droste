/** Reading and writing pictures, projects and recordings. */

const MASK_LIMIT = 2048;

function fitted(source, width, height, limit) {
  const k = Math.min(1, limit / Math.max(width, height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(width * k));
  c.height = Math.max(1, Math.round(height * k));
  const g = c.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingQuality = 'high';
  g.drawImage(source, 0, 0, c.width, c.height);
  return c;
}

export function readImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('This file could not be read as a picture. Try a PNG, JPEG or WebP.'));
    img.src = url;
  });
}

export function readDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('This file could not be read.'));
    reader.readAsDataURL(blob);
  });
}

/** Scale a picture for the GPU, and again for the mask. */
export function preparePicture(source, textureLimit) {
  const w = source.naturalWidth || source.width;
  const h = source.naturalHeight || source.height;
  if (!w || !h) throw new Error('This picture has no size. Try exporting it as PNG first.');
  const texture = fitted(source, w, h, textureLimit);
  const small = fitted(source, w, h, MASK_LIMIT);
  const rgba = small.getContext('2d').getImageData(0, 0, small.width, small.height).data;
  return { texture, aspect: w / h, width: small.width, height: small.height, rgba };
}

/** Pack the mask into a PNG: red is cut, green is keep. */
export function maskToUrl(mask) {
  const c = document.createElement('canvas');
  c.width = mask.w;
  c.height = mask.h;
  const g = c.getContext('2d');
  const image = g.createImageData(mask.w, mask.h);
  for (let i = 0; i < mask.w * mask.h; i++) {
    image.data[i * 4] = mask.data[i * 2];
    image.data[i * 4 + 1] = mask.data[i * 2 + 1];
    image.data[i * 4 + 3] = 255;
  }
  g.putImageData(image, 0, 0);
  return c.toDataURL('image/png');
}

export async function urlToMask(url, mask) {
  const img = await readImage(url);
  const c = document.createElement('canvas');
  c.width = mask.w;
  c.height = mask.h;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0, mask.w, mask.h);
  const { data } = g.getImageData(0, 0, mask.w, mask.h);
  for (let i = 0; i < mask.w * mask.h; i++) {
    mask.data[i * 2] = data[i * 4];
    mask.data[i * 2 + 1] = data[i * 4 + 1];
  }
}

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
