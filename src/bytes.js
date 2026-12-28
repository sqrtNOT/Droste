/** Small helpers for writing binary files. */

export function join(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

export const text = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));

/** A whole number in `size` bytes, the largest part first. */
export function big(value, size) {
  const out = new Uint8Array(size);
  for (let i = size - 1, v = value; i >= 0; i--, v = Math.floor(v / 256)) out[i] = v % 256;
  return out;
}

export const little = (value, size) => big(value, size).reverse();

/**
 * How long each of `count` frames lasts, in whole ticks. Rounding is carried
 * over from frame to frame, so the loop as a whole keeps time.
 */
export function ticks(count, perFrame) {
  return Array.from({ length: count }, (_, i) => Math.round((i + 1) * perFrame) - Math.round(i * perFrame));
}
