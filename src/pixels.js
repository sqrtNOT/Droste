/** Work on raw pixels that Canvas 2D has no operation for. */

/**
 * Coverage of the area whose colour matches the pixel at (sx, sy). The result
 * grows by one pixel so it tucks under antialiased edges.
 */
export function matchArea(rgba, w, h, sx, sy, tolerance, connected = true) {
  const seed = (sy * w + sx) * 4;
  const sa = rgba[seed + 3];
  const alike = (i) => {
    const o = i * 4;
    const a = rgba[o + 3];
    if (Math.abs(a - sa) > tolerance) return false;
    if (a === 0 && sa === 0) return true;
    return Math.abs(rgba[o] - rgba[seed]) <= tolerance
      && Math.abs(rgba[o + 1] - rgba[seed + 1]) <= tolerance
      && Math.abs(rgba[o + 2] - rgba[seed + 2]) <= tolerance;
  };
  const area = new Uint8Array(w * h);
  if (!connected) {
    for (let i = 0; i < area.length; i++) if (alike(i)) area[i] = 255;
  } else {
    // Fill whole runs at a time, then look for new runs above and below.
    const stack = [sy * w + sx];
    while (stack.length) {
      const i = stack.pop();
      if (area[i]) continue;
      const y = Math.floor(i / w);
      let left = i;
      let right = i;
      while (left > y * w && !area[left - 1] && alike(left - 1)) left--;
      while (right < (y + 1) * w - 1 && !area[right + 1] && alike(right + 1)) right++;
      area.fill(255, left, right + 1);
      for (const step of [-w, w]) {
        if (y + step / w < 0 || y + step / w >= h) continue;
        let inRun = false;
        for (let j = left + step; j <= right + step; j++) {
          const open = !area[j] && alike(j);
          if (open && !inRun) stack.push(j);
          inRun = open;
        }
      }
    }
  }
  const out = area.slice();
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (area[i]) continue;
      if ((x > 0 && area[i - 1]) || (x < w - 1 && area[i + 1])
        || (y > 0 && area[i - w]) || (y < h - 1 && area[i + w])) out[i] = 255;
    }
  }
  return out;
}

/** Smallest box holding every pixel that is not fully transparent. */
export function opaqueBox(rgba, w, h) {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (rgba[(y * w + x) * 4 + 3] === 0) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      y1 = y;
    }
  }
  return x1 < 0 ? null : { x0, y0, x1: x1 + 1, y1: y1 + 1 };
}
