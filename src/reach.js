/**
 * Decides which copies of the picture a mark lands on.
 *
 * Every layer shows the same sheets, so a mark on screen has one address per
 * layer. The three ways of aiming are:
 *
 *   start   the layer where the stroke began, for its whole length
 *   big     the large picture filling the view, even over the nested copy
 *   across  under each part of the stroke, the innermost layer there
 *
 * "Innermost" is purely geometric: a point of the picture is innermost unless
 * the nested copy covers it. So an across stroke needs no per-pixel search. It
 * is drawn at every address and clipped to the region outside the copy.
 */

import { MAX_LAYERS } from './recursion.js';

/** Reach values above this mean "every layer". */
export const REACH_ALL = 7;

/** A mark wider than this share of a layer leaves that layer alone. */
const MAX_SHARE = 0.4;

/**
 * Addresses for a round mark of `radius` screen pixels. `texel` is the height
 * of one picture pixel; marks much smaller than that are dropped.
 */
export function addresses(view, loc, { aim, layer, reach = 1, radius, texel }) {
  const out = [];
  if (aim !== 'across') {
    const count = reach >= REACH_ALL ? MAX_LAYERS : reach;
    for (let j = 0; j < count; j++) {
      const p = view.onLayer(loc, layer - j);
      if (j > 0 && p.scale * radius < texel * 0.3) break;
      if (!(p.scale * radius < 50)) continue; // at or beyond the horizon
      out.push({ k: layer - j, ...p });
    }
    return out;
  }

  const { r } = view;
  let k = view.deepest(loc, view.share(loc, radius));
  for (let n = 0; n < MAX_LAYERS * 2; n++, k--) {
    const p = view.onLayer(loc, k);
    if (p.scale * radius < texel * 0.3) break;
    if (Math.max(p.ex, p.ey) * radius > MAX_SHARE) continue;
    if (reach < REACH_ALL) {
      // Once the copy hides a whole mark, it does so on all larger layers too,
      // unless its edge has bays that the mark may come out in again.
      const inner = view.onLayer(loc, k + reach);
      if (r.contains(inner.x, inner.y, -inner.ex * radius, -inner.ey * radius)) {
        if (r.convex) break;
        continue;
      }
    }
    if (r.contains(p.x, p.y, p.ex * radius, p.ey * radius)) out.push({ k, ...p });
  }
  return out;
}

/**
 * Addresses for an outline drawn on screen. Returns one polygon per layer, in
 * base coordinates. Layers small enough to sit wholly inside the outline are
 * left out of an across selection.
 */
export function outlineOnLayers(view, points, { aim, layer, texel }) {
  const dense = [];
  points.forEach((a, i) => {
    const b = points[(i + 1) % points.length];
    const steps = view.r.twist ? Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 10) || 1 : 1;
    for (let j = 0; j < steps; j++) {
      dense.push([a[0] + ((b[0] - a[0]) * j) / steps, a[1] + ((b[1] - a[1]) * j) / steps]);
    }
  });
  const locs = [];
  let near = null;
  for (const q of dense) {
    const loc = view.locate(q[0], q[1], near);
    if (!loc) continue;
    near = loc.arg;
    locs.push(loc);
  }
  if (locs.length < 3) return [];
  const on = (k) => locs.map((loc) => view.onLayer(loc, k))
    .filter((p) => p.scale < Infinity)
    .map((p) => [p.x, p.y]);
  if (aim !== 'across') return [on(layer)];

  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const w = Math.max(...xs) - Math.min(...xs);
  const h = Math.max(...ys) - Math.min(...ys);
  const out = [];
  let k = Math.max(...locs.map((loc) => view.deepest(loc)));
  for (let n = 0; n < MAX_LAYERS; n++, k--) {
    const { scale } = view.onLayer(locs[0], k);
    if (1 / scale < Math.min(h, w / view.r.aspect)) continue;
    if (Math.max(w, h) * scale < texel) break;
    out.push(on(k));
  }
  return out;
}
