/** Strings still WebP pictures together into one that plays for ever. */

import { join, little, text, ticks } from './bytes.js';

const chunk = (name, ...parts) => {
  const body = join(parts);
  return join([text(name), little(body.length, 4), body, new Uint8Array(body.length % 2)]);
};

/** The picture data of a WebP file, without its wrapping. */
export function imageData(file) {
  const view = new DataView(file.buffer, file.byteOffset, file.length);
  const parts = [];
  for (let at = 12; at + 8 <= file.length;) {
    const name = String.fromCharCode(...file.subarray(at, at + 4));
    const size = view.getUint32(at + 4, true);
    const end = at + 8 + size + (size % 2);
    if (['ALPH', 'VP8 ', 'VP8L'].includes(name)) parts.push(file.subarray(at, end));
    at = end;
  }
  if (!parts.length) throw new Error('This browser cannot write WebP. Choose GIF or video instead.');
  return join(parts);
}

/** `perFrame` is in thousandths of a second and need not be whole. */
export function animate(files, { width, height, perFrame }) {
  const size = [little(width - 1, 3), little(height - 1, 3)];
  const times = ticks(files.length, perFrame);
  const body = [
    text('WEBP'),
    chunk('VP8X', Uint8Array.of(2, 0, 0, 0), ...size), // animated
    chunk('ANIM', new Uint8Array(4), little(0, 2)), // repeat without end
    // Each frame covers the whole picture and blends with nothing.
    ...files.map((file, i) => chunk('ANMF', new Uint8Array(6), ...size, little(times[i], 3), Uint8Array.of(2), imageData(file))),
  ];
  const length = body.reduce((n, p) => n + p.length, 0);
  return new Blob([text('RIFF'), little(length, 4), ...body], { type: 'image/webp' });
}
