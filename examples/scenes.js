/**
 * Three old pictures that contain themselves, redrawn in code.
 *
 * Each scene gives a back and a front canvas and the four corners, in pixels,
 * where its copy belongs (clockwise from the top left). Nothing nested is drawn
 * here: that is the app's job.
 */

const TAU = Math.PI * 2;

function sheet(w, h, scale, ox = 0, oy = 0) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  g.setTransform(scale, 0, 0, scale, -ox * scale, -oy * scale);
  g.lineJoin = 'round';
  g.lineCap = 'round';
  return g;
}

function random(seed) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}

function fill(g, path, color) {
  g.fillStyle = color;
  g.fill(typeof path === 'string' ? new Path2D(path) : path);
}
function line(g, path, color, width) {
  g.strokeStyle = color;
  g.lineWidth = width;
  g.stroke(typeof path === 'string' ? new Path2D(path) : path);
}
function oval(g, x, y, rx, ry, color, turn = 0) {
  g.fillStyle = color;
  g.beginPath();
  g.ellipse(x, y, rx, ry, turn, 0, TAU);
  g.fill();
}
function box(g, x, y, w, h, color) {
  g.fillStyle = color;
  g.fillRect(x, y, w, h);
}
function clipped(g, path, draw) {
  g.save();
  g.clip(typeof path === 'string' ? new Path2D(path) : path);
  draw();
  g.restore();
}
function ramp(g, x0, y0, x1, y1, stops) {
  const r = g.createLinearGradient(x0, y0, x1, y1);
  stops.forEach(([t, c]) => r.addColorStop(t, c));
  return r;
}

const SLAB = '"DejaVu Serif", Rockwell, Georgia, serif';

/** One letter squeezed into a box, with an outline and an optional shadow. */
function letter(g, ch, x, y, w, h, { color, edge, edgeWidth = 1.5, turn = 0, shadow, drop = [0, 0], skew = 0 }) {
  g.save();
  g.translate(x + w / 2, y + h / 2);
  g.rotate(turn);
  g.font = `bold 100px ${SLAB}`;
  g.textAlign = 'left';
  g.textBaseline = 'alphabetic';
  const m = g.measureText(ch);
  const mw = m.actualBoundingBoxLeft + m.actualBoundingBoxRight;
  const mh = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
  const put = (dx, dy, how) => {
    g.save();
    g.translate(dx, dy);
    g.transform(1, 0, skew, 1, 0, 0);
    g.scale(w / mw, h / mh);
    how(m.actualBoundingBoxLeft - mw / 2, m.actualBoundingBoxAscent - mh / 2);
    g.restore();
  };
  g.miterLimit = 2;
  const stroke = (width, c) => (tx, ty) => {
    g.strokeStyle = c;
    g.lineWidth = (width * 100) / h;
    g.strokeText(ch, tx, ty);
  };
  if (shadow) {
    for (let i = 12; i > 0; i--) put((drop[0] * i) / 12, (drop[1] * i) / 12, stroke(edgeWidth * 2, shadow));
  }
  if (edge) put(0, 0, stroke(edgeWidth * 2, edge));
  put(0, 0, (tx, ty) => {
    g.fillStyle = color;
    g.fillText(ch, tx, ty);
  });
  g.restore();
}

// ---- Droste cocoa tin, after Jan Misset, 1904 --------------------------------

export function cocoaTin() {
  const [ox, oy, k] = [30, 215, 1500 / 298];
  const w = 1500;
  const h = Math.round(589 * k);
  const g = sheet(w, h, k, ox, oy);
  const f = sheet(w, h, k, ox, oy);
  const cream = '#f3ecd6';

  // The lid: a red dome with gold swags over a green, inked band.
  const dome = 'M49 262 C52 240 72 229 96 228 L262 228 C288 229 306 240 309 262 Z';
  fill(g, 'M90 230 L98 216 L250 216 L262 230 Z', '#6d7466');
  fill(g, 'M99 228 L105 219 L244 219 L253 228 Z', '#c9b884');
  fill(g, dome, ramp(g, 49, 0, 309, 0, [[0, '#8d1512'], [0.15, '#cf2018'], [0.55, '#e0301f'], [1, '#8d1512']]));
  clipped(g, dome, () => {
    for (let i = 0; i < 9; i++) {
      const x = 52 + i * 32;
      line(g, `M${x} 228 Q${x + 3} 252 ${x + 16} 258 Q${x + 29} 252 ${x + 32} 228`, '#e4c65a', 1.4);
      line(g, `M${x + 6} 228 Q${x + 9} 246 ${x + 16} 250 Q${x + 23} 246 ${x + 26} 228`, '#e4c65a', 0.7);
      oval(g, x + 16, 256, 2.2, 2.2, '#f4e3a0');
    }
    fill(g, 'M160 264 C168 252 176 250 180 232 C184 250 192 252 200 264 Z', '#efe3a4');
    line(g, 'M168 264 C174 256 178 252 180 242 C182 252 186 256 192 264', '#5b7a30', 1.6);
  });
  const band = 'M40 264 Q179 258 318 264 L327 299 Q179 293 31 299 Z';
  fill(g, band, ramp(g, 0, 260, 0, 300, [[0, '#b9c65a'], [0.3, '#7f9a35'], [1, '#54701f']]));
  clipped(g, band, () => {
    for (let i = -1; i < 19; i++) {
      const x = 38 + i * 16;
      line(g, `M${x} 292 C${x + 1} 276 ${x + 12} 268 ${x + 13} 276 C${x + 14} 283 ${x + 5} 284 ${x + 6} 278`, '#1c2a14', 2.3);
      line(g, `M${x + 8} 294 C${x + 7} 286 ${x + 14} 282 ${x + 16} 290`, '#1c2a14', 1.7);
      oval(g, x + 9.500, 270, 1.3, 1.3, '#1c2a14');
    }
    line(g, 'M40 266 Q179 260 318 266', '#e9efad', 1.2);
  });
  fill(g, 'M30 299 Q179 293 328 299 L328 313 Q179 307 30 313 Z', ramp(g, 0, 296, 0, 314, [[0, '#e6dcc0'], [0.35, '#8b7a5c'], [0.7, '#3b3125'], [1, '#a5977a']]));

  // The body, with its bevelled edges.
  box(g, 34, 311, 290, 484, '#2a3327');
  box(g, 34, 311, 5, 484, '#a99f83');
  box(g, 319, 311, 5, 484, '#756b54');
  box(g, 41, 312, 1.2, 480, '#c9b46a');
  box(g, 316, 312, 1.2, 480, '#c9b46a');
  box(g, 45, 313, 269, 478, ramp(g, 45, 0, 314, 0, [[0, '#a80f12'], [0.12, '#c41416'], [0.7, '#c21315'], [1, '#990c10']]));
  fill(g, 'M31 792 L327 792 L325 804 L33 804 Z', ramp(g, 0, 790, 0, 804, [[0, '#cfc3a3'], [0.5, '#6f654e'], [1, '#2d271d']]));

  // Lettering that swells down the left side, as on the original.
  const yellow = { color: '#f7e13c', edge: '#2b1408', edgeWidth: 1.7 };
  for (const [ch, x, y, lw, lh] of [
    ['C', 66, 332, 40, 41], ['A', 109, 338, 35, 34], ['C', 146, 338, 33, 34], ['A', 181, 338, 35, 34], ['O', 218, 337, 36, 36],
    ['R', 111, 397, 42, 56], ['O', 155, 384, 36, 45], ['S', 195, 379, 30, 40], ['T', 228, 378, 35, 38], ['E', 266, 377, 36, 38],
  ]) letter(g, ch, x, y, lw, lh, yellow);
  // The D has a long tail, so it is drawn by hand.
  const d = 'M62 396 L86 398 C108 402 107 424 101 442 C93 470 80 497 63 527 Z M75 409 L73 489 C84 466 92 446 93 428 C94 414 86 409 75 409 Z';
  line(g, d, '#2b1408', 3.4);
  g.fillStyle = yellow.color;
  g.fill(new Path2D(d), 'evenodd');
  g.fillStyle = '#4b0a0a';
  g.textAlign = 'center';
  g.font = 'bold 12px "DejaVu Sans", Arial, sans-serif';
  g.fillText('EN POUDRE', 260, 440);
  g.fillText('SOLUBILISÉ', 270, 457);
  g.font = 'bold 14px "DejaVu Sans", Arial, sans-serif';
  g.fillText('Poids net', 92, 700);
  g.font = 'bold 17px "DejaVu Sans", Arial, sans-serif';
  g.fillText('250 Gr.', 96, 722);

  // The nurse. Dress first, then apron, sleeves, head and coif.
  const black = '#16211f';
  fill(g, 'M166 560 C152 580 143 612 137 640 L136 690 C150 690 156 684 162 676 C158 720 150 760 146 792 L248 792 C247 750 243 715 239 684 C262 694 287 690 291 662 C296 628 287 590 268 566 C256 554 236 548 206 548 C188 548 174 552 166 560 Z', black);
  const apron = 'M188 547 L226 547 C232 575 235 612 232 650 C236 700 230 745 232 792 L157 792 C162 745 168 700 166 652 C163 610 168 572 188 547 Z';
  fill(g, apron, ramp(g, 157, 0, 236, 0, [[0, '#c9cfc7'], [0.25, '#f7f4ea'], [0.7, '#eef0ea'], [1, '#b4beb9']]));
  clipped(g, apron, () => {
    for (const [x, b] of [[176, -7], [186, -3], [198, 1], [209, 3], [220, 5]]) line(g, `M${x} 656 C${x + b} 700 ${x + b} 740 ${x + b * 1.4} 795`, 'rgba(110,130,128,.45)', 1.3);
    line(g, 'M160 655 Q200 662 238 652', '#8f9d99', 1.6);
    line(g, 'M206 552 L205 650', 'rgba(120,135,132,.5)', 1);
    for (let i = 0; i < 5; i++) oval(g, 206, 566 + i * 17, 1.3, 1.3, '#8f9d99');
  });
  for (const p of ['M272 580 C280 610 281 640 270 676', 'M260 600 C268 626 268 650 262 676', 'M155 600 C148 622 146 650 146 676', 'M241 700 C243 730 244 760 244 790']) line(g, p, '#39524c', 1.6);

  // Armband with its cross.
  fill(g, 'M246 606 C260 604 274 601 285 596 L290 624 C276 630 262 633 247 634 Z', cream);
  g.save();
  g.translate(267, 615);
  g.rotate(-0.13);
  box(g, -8, -2.6, 16, 5.2, '#d3131b');
  box(g, -2.6, -8, 5.2, 16, '#d3131b');
  g.restore();

  // Forearms and hands under the tray.
  const skin = '#f0c9a4';
  fill(g, 'M291 660 C288 700 250 706 204 690 C198 676 198 660 206 648 C230 660 262 664 284 648 Z', black);
  line(g, 'M212 655 C208 668 208 678 212 688', '#d9ddd4', 3.2);
  fill(g, 'M208 652 C196 646 184 636 172 632 C164 630 160 634 166 637 L158 638 C154 640 157 644 163 644 C158 647 163 651 170 651 C182 658 196 664 209 664 Z', skin);
  line(g, 'M166 637 L180 641 M163 644 L180 647', '#b98563', 0.9);
  fill(g, 'M140 646 C130 640 118 637 106 639 C100 641 104 645 110 645 C104 648 108 652 116 651 C126 654 134 658 142 660 Z', skin);
  line(g, 'M110 645 L124 646', '#b98563', 0.9);

  // Coif: folded linen with two wings.
  const coif = 'M200 440 C186 448 164 464 154 478 C149 500 146 522 141 541 C154 547 172 547 186 541 L226 541 C240 547 256 548 268 544 C269 520 267 498 262 474 C246 462 218 446 200 440 Z';
  fill(g, coif, ramp(g, 141, 0, 268, 0, [[0, '#dfe5dc'], [0.35, '#fbf9f0'], [0.6, '#f4f3ea'], [1, '#cdd6cf']]));
  for (const p of ['M200 442 C188 458 178 474 174 490 C170 512 170 528 172 543', 'M202 442 C222 458 234 476 236 496 C238 516 238 530 236 543', 'M156 482 C162 500 160 524 156 543', 'M258 476 C252 500 254 524 256 545']) line(g, p, 'rgba(120,138,130,.55)', 1.3);
  fill(g, 'M200 440 C194 454 192 466 194 476 L212 476 C212 462 208 450 200 440 Z', '#c9cfae');

  // Face, turned a little to her right.
  fill(g, 'M192 530 L216 530 L219 549 L190 549 Z', '#e2b48d');
  fill(g, 'M182 492 C180 470 226 468 228 494 C229 514 220 536 205 541 C190 538 183 514 182 492 Z', skin);
  fill(g, 'M181 498 C179 472 190 468 205 468 C222 468 231 474 230 502 C226 494 224 488 216 485 C204 487 190 486 185 488 Z', '#4b2c1d');
  fill(g, 'M178 492 C178 462 232 460 233 492 C222 477 192 476 178 492 Z', '#fbf9f0');
  oval(g, 214, 519, 6, 4, 'rgba(226,110,90,.35)');
  oval(g, 190, 519, 5, 4, 'rgba(226,110,90,.35)');
  for (const x of [194, 211]) {
    oval(g, x, 503, 3.4, 1.9, '#fdfaf2');
    oval(g, x - 0.4, 503, 1.7, 1.8, '#33474d');
    line(g, `M${x - 4} 501.500 Q${x} 498.500 ${x + 4} 501.500`, '#4b2c1d', 0.9);
    line(g, `M${x - 5} 496 Q${x} 492.500 ${x + 5} 495.500`, '#5d3a26', 1.1);
  }
  line(g, 'M201 503 C199 510 198 514 200 517 L204 517.500', '#bd8663', 1);
  fill(g, 'M195 526 Q200 523.500 202 525 Q205 523.500 210 526 Q202 532 195 526 Z', '#c0392f');
  fill(g, 'M188 542 C198 548 212 548 224 541 L226 551 C212 557 198 557 186 551 Z', '#ffffff');

  // Tray, small tin's shaded side and foot, and the steaming cup.
  fill(g, 'M58 632 C90 627 150 626 186 630 C190 632 186 636 178 637 C140 641 96 640 62 636 Z', '#5a2f17');
  fill(g, 'M62 631.500 C92 628 150 627 182 630.500 C150 634 92 634 62 631.500 Z', '#a8652f');
  fill(g, 'M95 580 L108 578 L108 629 L95 632 Z', '#5e0a0c');
  fill(g, 'M95 577 L108 575 L108 580.500 L95 582.500 Z', '#5d7a2c');
  fill(g, 'M97.500 586 L106 585 L106 626 L97.500 628.500 Z', cream);
  for (let i = 0; i < 6; i++) line(g, `M99 ${591 + i * 6} L104.500 ${590 + i * 6}`, '#7b1518', 1.3);
  oval(g, 133, 630, 17, 3.2, '#f4ead2');
  oval(g, 133, 629, 12, 1.8, '#c9b995');
  fill(g, 'M114 606 L152 606 C151 619 144 628 133 628 C122 628 115 619 114 606 Z', ramp(g, 114, 0, 152, 0, [[0, '#ded5bd'], [0.35, '#fffaf0'], [1, '#cfc3a6']]));
  oval(g, 133, 606, 19, 3.6, '#f6eedb');
  oval(g, 133, 606.500, 16, 2.6, '#5a2d18');
  line(g, 'M151 610 C160 608 160 620 148 621', '#efe6cf', 2.4);
  g.font = `bold 7.5px ${SLAB}`;
  g.fillStyle = '#b81518';
  g.fillText('DROSTE', 133, 617.500, 30);
  for (const [x, s] of [[125, 1], [134, -1], [142, 1]]) line(g, `M${x} 601 C${x + 5 * s} 594 ${x - 5 * s} 590 ${x + 1} 582`, 'rgba(255,244,225,.6)', 1.6);

  // In front of the small tin: the lip of the tray.
  fill(f, 'M58 632.500 C76 636 100 636.500 122 636 L122 638.500 C98 639.500 78 638 62 636 Z', '#c07a3c');

  return {
    name: 'droste-tin', title: 'Droste cocoa tin', w, h, back: g.canvas, front: f.canvas,
    corners: [[68, 578], [95, 577], [95, 632.500], [68, 633]].map(([x, y]) => [(x - ox) * k, (y - oy) * k]),
  };
}

// ---- Royal Baking Powder tin --------------------------------------------------

export function bakingPowder() {
  const [ox, oy, k] = [32, 214, 1680 / 326];
  const w = 1680;
  const h = Math.round(580 * k);
  const g = sheet(w, h, k, ox, oy);
  const f = sheet(w, h, k, ox, oy);
  const cream = '#efe3bf';
  const ink = '#1d1a17';
  const [L, R] = [36, 354];

  // The can: straight sides, with the top and foot seen a little from above.
  const body = `M${L} 268 L${L} 762 A159 28 0 0 0 ${R} 762 L${R} 268 Z`;
  fill(g, body, '#c9271f');
  clipped(g, body, () => {
    // A blue border with a yellow rule.
    g.lineWidth = 9;
    g.strokeStyle = '#6fa3ab';
    g.stroke(new Path2D('M46 300 Q195 330 344 300 L344 752 Q195 782 46 752 Z'));
    line(g, 'M53 309 Q195 338 337 309 L337 746 Q195 774 53 746 Z', '#e8b52a', 3);
    line(g, 'M41 294 Q195 324 349 294', ink, 1.4);
    line(g, 'M57 314 Q195 342 333 314 L333 741 Q195 768 57 741 Z', ink, 1.2);

    const ribbon = (sx) => {
      g.save();
      g.translate(195, 0);
      g.scale(sx, 1);
      const blue = '#6fa3ab';
      const dark = '#3f6c75';
      fill(g, 'M-142 322 C-118 326 -104 344 -112 362 C-119 376 -136 372 -134 360 C-132 352 -122 354 -124 360 C-116 352 -124 336 -142 338 Z', blue);
      line(g, 'M-142 322 C-118 326 -104 344 -112 362 C-119 376 -136 372 -134 360', ink, 1.1);
      fill(g, 'M-142 338 C-130 372 -136 420 -142 440 L-142 338 Z', dark);
      fill(g, 'M-94 324 L-62 330 C-64 344 -78 352 -92 348 C-84 342 -84 334 -94 324 Z', blue);
      line(g, 'M-94 324 L-62 330 C-64 344 -78 352 -92 348', ink, 1.1);
      fill(g, 'M-142 700 L-62 716 L-76 728 L-52 742 L-142 732 Z', blue);
      line(g, 'M-142 700 L-62 716 L-76 728 L-52 742 L-142 732', ink, 1.1);
      fill(g, 'M-142 732 L-92 737 L-108 752 L-142 748 Z', dark);
      g.restore();
    };
    ribbon(1);
    ribbon(-1);

    // The medallion: a night sky over a yellow table.
    const [cx, cy, r] = [195, 534, 90];
    oval(g, cx, cy, r + 5, r + 5, ink);
    oval(g, cx, cy, r + 3, r + 3, '#e8b52a');
    oval(g, cx, cy, r - 3, r - 3, ink);
    const disc = new Path2D();
    disc.arc(cx, cy, r - 5, 0, TAU);
    clipped(g, disc, () => {
      box(g, cx - r, cy - r, r * 2, r * 2, '#23201d');
      box(g, cx - r, cy + 18, r * 2, r, '#e8b52a');
      oval(g, cx - 40, cy + 62, 50, 11, 'rgba(40,28,12,.85)', 0.12);
    });

    // Lettering on two arcs.
    const style = { color: cream, edge: ink, edgeWidth: 1.4, shadow: ink };
    const arc = (text, { x, y, radius, from, to, size, up }) => {
      const spots = [...text];
      const widths = spots.map((ch) => ({ I: 0.55, ' ': 0.4, W: 1.35, O: 1.05, G: 1.05, D: 1.05 }[ch] ?? 1));
      const total = widths.reduce((a, b) => a + b, 0);
      let run = 0;
      spots.forEach((ch, i) => {
        const t = from + ((run + widths[i] / 2) / total) * (to - from);
        run += widths[i];
        if (ch === ' ') return;
        const px = x + Math.sin(t) * radius;
        const py = y - Math.cos(t) * radius * (up ? 1 : -1);
        const lw = ((to - from) * radius * widths[i]) / total - 3.5;
        letter(g, ch, px - lw / 2, py - size / 2, lw, size, { ...style, turn: up ? t : -t, drop: [4.5, 4.5] });
      });
    };
    arc('ROYAL', { x: 195, y: 566, radius: 164, from: -0.74, to: 0.74, size: 54, up: true });
    arc('BAKING POWDER', { x: 195, y: 500, radius: 170, from: -0.72, to: 0.72, size: 40, up: false });
    g.fillStyle = ink;
    g.textAlign = 'center';
    g.font = 'bold 10px "DejaVu Sans", Arial, sans-serif';
    g.fillText('NET WEIGHT 12 OZ.', 195, 722);

    // Round the can off with light and shade.
    box(g, L, 260, R - L, 540, ramp(g, L, 0, R, 0, [
      [0, 'rgba(30,5,5,.55)'], [0.1, 'rgba(30,5,5,.12)'], [0.3, 'rgba(255,240,210,.16)'], [0.5, 'rgba(255,240,210,0)'], [0.86, 'rgba(30,5,5,.12)'], [1, 'rgba(30,5,5,.6)'],
    ]));
  });
  line(g, `M${L} 762 A159 28 0 0 0 ${R} 762`, '#5b4d3a', 4);

  // Cream rim, then the lid with its own lettering on top.
  const rim = `M${L - 1} 264 L${L - 1} 284 A160 28 0 0 0 ${R + 1} 284 L${R + 1} 264 Z`;
  fill(g, rim, ramp(g, L, 0, R, 0, [[0, '#8d7d5d'], [0.3, '#fbf3d9'], [0.7, '#e3d6b2'], [1, '#75664a']]));
  const lid = `M${L - 3} 246 L${L - 3} 268 A162 28 0 0 0 ${R + 3} 268 L${R + 3} 246 Z`;
  fill(g, lid, ramp(g, L, 0, R, 0, [[0, '#6f1410'], [0.28, '#e0402f'], [0.6, '#c9271f'], [1, '#5f100d']]));
  oval(g, 195, 246, 162, 31, '#e0402f');
  g.strokeStyle = '#f0a58a';
  g.lineWidth = 1.6;
  g.beginPath();
  g.ellipse(195, 246, 159, 29, 0, 0, TAU);
  g.stroke();
  oval(g, 195, 247, 146, 25, '#c9271f');
  g.save();
  g.translate(195, 246);
  g.scale(1, 0.42);
  const lidText = (text, y, width, size) => [...text].forEach((ch, i, all) => {
    const lw = width / all.length;
    if (ch !== ' ') letter(g, ch, -width / 2 + i * lw + 1, y - Math.cos(((i + 0.5) / all.length - 0.5) * 2) * 10, lw - 2, size, { color: cream, edge: ink, edgeWidth: 1 });
  });
  lidText('ROYAL', -32, 110, 30);
  lidText('BAKING POWDER', 12, 190, 24);
  g.restore();

  return {
    name: 'royal-tin', title: 'Royal Baking Powder tin', w, h, back: g.canvas, front: f.canvas,
    corners: [[149, 452], [241, 452], [241, 615.500], [149, 615.500]].map(([x, y]) => [(x - ox) * k, (y - oy) * k]),
  };
}

// ---- Stefaneschi triptych, after Giotto, about 1330 -----------------------------

export function triptych() {
  const [ox, oy, k] = [49, 255, 4.375];
  const w = 2800;
  const h = 2550;
  const g = sheet(w, h, k, ox, oy);
  const f = sheet(w, h, k, ox, oy);
  const rnd = random(5);
  const wood = (x0, x1) => ramp(g, x0, 0, x1, 0, [[0, '#5e3515'], [0.3, '#a06a35'], [0.7, '#7d4c22'], [1, '#4a290f']]);
  const skin = '#dba876';

  const gold = (path, [x0, y0, x1, y1]) => {
    fill(g, path, ramp(g, x0, y0, x1, y1, [[0, '#a8761f'], [0.35, '#e9c25a'], [0.6, '#d2a03a'], [1, '#93641a']]));
    clipped(g, path, () => {
      for (let i = 0; i < 900; i++) {
        const x = x0 + rnd() * (x1 - x0);
        const y = y0 + rnd() * (y1 - y0);
        oval(g, x, y, 0.35 + rnd() * 0.5, 0.35, rnd() > 0.5 ? 'rgba(255,240,170,.55)' : 'rgba(80,45,8,.35)');
      }
      for (let i = 0; i < 26; i++) {
        const x = x0 + rnd() * (x1 - x0);
        const y = y0 + rnd() * (y1 - y0);
        line(g, `M${x} ${y} l${rnd() * 9 - 4} ${rnd() * 16} l${rnd() * 9 - 4} ${rnd() * 16}`, 'rgba(90,52,12,.28)', 0.35);
      }
    });
  };

  /** A strip of coloured inlay, like the borders of the original. */
  const inlay = (x0, y0, x1, y1, size = 4) => {
    const n = Math.max(1, Math.round(Math.hypot(x1 - x0, y1 - y0) / size));
    line(g, `M${x0} ${y0} L${x1} ${y1}`, '#6b4212', 3);
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      oval(g, x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, 1.15, 1.15, ['#b2321f', '#2f5f58', '#f2df9a'][i % 3]);
    }
  };

  const bust = (x, y, s, robe, hair, halo = true) => {
    g.save();
    g.translate(x, y);
    g.scale(s, s);
    if (halo) {
      oval(g, 0, -5, 11, 11, '#8a5a14');
      oval(g, 0, -5, 10.200, 10.200, '#f1d174');
      line(g, 'M-7 -9 A8.5 8.5 0 0 1 7 -9', '#a87420', 0.8);
    }
    fill(g, 'M-12 20 C-12 8 -7 4 0 4 C7 4 12 8 12 20 Z', robe);
    line(g, 'M-4 6 C-2 12 -4 16 -5 20 M4 6 C5 12 5 16 7 20', 'rgba(20,10,10,.35)', 0.8);
    head(0, -4, 1, hair);
    g.restore();
  };

  function head(x, y, s, hair, beard = true) {
    g.save();
    g.translate(x, y);
    g.scale(s, s);
    oval(g, 0, -1.4, 6, 7, hair);
    oval(g, 0.2, 0.4, 4.4, 5.6, skin);
    if (beard) fill(g, 'M-4.6 1.5 C-4.4 9 -1.5 11 0.4 11.500 C2.6 11 4.8 8 4.8 1.500 C3 4 1.600 3.400 0.2 3.400 C-1.400 3.400 -3 4 -4.600 1.500 Z', hair);
    oval(g, -1.6, -0.4, 0.75, 0.45, '#2a1810');
    oval(g, 2, -0.4, 0.75, 0.45, '#2a1810');
    line(g, 'M-3 -1.800 L-0.700 -1.900 M1.100 -1.900 L3.300 -1.800 M0.300 -0.500 L0.100 2', '#7a4a28', 0.5);
    line(g, 'M-0.900 4 L1.400 4', '#8f3b28', 0.7);
    g.restore();
  }

  /** A standing saint, `y` at the feet. */
  const saint = (x, y, s, { robe, mantle, hair, item, flip = 1 }) => {
    g.save();
    g.translate(x, y);
    g.scale(s * flip, s);
    oval(g, 0, -174, 19, 19, '#8a5a14');
    oval(g, 0, -174, 17.800, 17.800, '#f3d57c');
    g.strokeStyle = '#ad7a22';
    g.lineWidth = 0.9;
    g.beginPath();
    g.arc(0, -174, 14.500, 0, TAU);
    g.stroke();
    fill(g, 'M-22 0 C-26 -50 -25 -110 -20 -140 C-16 -154 -8 -158 0 -158 C9 -158 17 -154 21 -140 C27 -108 26 -48 24 0 C10 4 -10 4 -22 0 Z', robe);
    for (let i = -3; i <= 3; i++) line(g, `M${i * 6} -60 C${i * 6 + 2} -36 ${i * 6 - 1} -18 ${i * 7} 1`, 'rgba(15,8,12,.32)', 1.3);
    fill(g, 'M-20 -140 C-27 -108 -28 -66 -25 -26 C-10 -34 4 -50 14 -74 C20 -62 23 -44 25 -24 C28 -66 27 -112 21 -140 C12 -128 4 -112 -2 -96 C-8 -112 -14 -128 -20 -140 Z', mantle);
    for (const p of ['M-19 -132 C-16 -112 -10 -96 -3 -84', 'M-24 -100 C-18 -82 -8 -72 4 -66', 'M-26 -66 C-18 -56 -10 -52 0 -52', 'M19 -128 C15 -110 12 -96 13 -78', 'M24 -92 C20 -80 18 -72 16 -62']) line(g, p, 'rgba(12,8,16,.4)', 1.5);
    line(g, 'M-25 -26 C-10 -34 4 -50 14 -74 C20 -62 23 -44 25 -24', '#e7c25a', 1.2);
    line(g, 'M-22 0 C-10 4 10 4 24 0', '#e7c25a', 1.6);
    head(0, -175, 1.75, hair);
    if (item === 'staff') {
      line(g, 'M-28 -190 L-20 -60', '#6d451c', 2.4);
      oval(g, -28, -193, 3, 3, '#e7c25a');
    } else if (item === 'sword') {
      line(g, 'M-26 -178 L-20 -84', '#c9ccc6', 2.8);
      line(g, 'M-30 -98 L-12 -100', '#8c6420', 2.2);
    } else {
      g.save();
      g.translate(8, -108);
      g.rotate(-0.2);
      box(g, -9, -13, 20, 26, item === 'red' ? '#b8331f' : '#3f7258');
      g.strokeStyle = '#efd07a';
      g.lineWidth = 1.3;
      g.strokeRect(-7, -11, 16, 22);
      oval(g, 1, 0, 3, 3, '#efd07a');
      g.restore();
    }
    oval(g, item === 'staff' || item === 'sword' ? -21 : 4, item === 'staff' || item === 'sword' ? -114 : -98, 5.400, 3.800, skin, 0.4);
    g.restore();
  };

  // ---- carpentry -----------------------------------------------------------
  const panels = [
    { x0: 50, x1: 258, peak: 153, top: 281, shoulder: 440, in0: 64, in1: 246 },
    { x0: 250, x1: 484, peak: 365, top: 257, shoulder: 440, in0: 264, in1: 470 },
    { x0: 476, x1: 688, peak: 582, top: 278, shoulder: 438, in0: 490, in1: 676 },
  ];
  box(g, 50, 440, 638, 396, '#6e421c');
  for (const p of panels) {
    fill(g, `M${p.x0} ${p.shoulder + 6} L${p.x0 + 14} ${p.shoulder} L${p.peak} ${p.top} L${p.x1 - 14} ${p.shoulder} L${p.x1} ${p.shoulder + 6} L${p.x1} 720 L${p.x0} 720 Z`, wood(p.x0, p.x1));
    line(g, `M${p.x0 + 14} ${p.shoulder} L${p.peak} ${p.top} L${p.x1 - 14} ${p.shoulder}`, '#c48a4c', 1.4);
  }
  for (const [x0, x1] of [[50, 62], [248, 262], [472, 488], [678, 688]]) box(g, x0, 440, x1 - x0, 394, wood(x0, x1));
  box(g, 50, 703, 638, 14, ramp(g, 0, 703, 0, 717, [[0, '#a87340'], [0.5, '#7d4c22'], [1, '#4a290f']]));
  box(g, 50, 826, 638, 11, ramp(g, 0, 826, 0, 837, [[0, '#a87340'], [0.5, '#7d4c22'], [1, '#3d210c']]));

  for (const p of panels) {
    const face = `M${p.in0} 702 L${p.in0} ${p.shoulder + 12} L${p.peak} ${p.top + 28} L${p.in1} ${p.shoulder + 12} L${p.in1} 702 Z`;
    gold(face, [p.in0, p.top + 28, p.in1, 702]);
    inlay(p.in0 + 4, 696, p.in0 + 4, p.shoulder + 16);
    inlay(p.in1 - 4, 696, p.in1 - 4, p.shoulder + 16);
    inlay(p.in0 + 4, p.shoulder + 14, p.peak, p.top + 36);
    inlay(p.in1 - 4, p.shoulder + 14, p.peak, p.top + 36);
    inlay(p.in0 + 4, 696, p.in1 - 4, 696);
  }

  // Side panels: a roundel, a medallion and two saints under paired arches.
  for (const [i, figures] of [
    [0, [{ robe: '#2b4a66', mantle: '#274059', hair: '#4a3022', item: 'staff' }, { robe: '#7c8a4c', mantle: '#b8566a', hair: '#8d7f70', item: 'green' }]],
    [2, [{ robe: '#61805f', mantle: '#3f6b56', hair: '#77695a', item: 'none' }, { robe: '#8a5f72', mantle: '#4b6286', hair: '#6d4630', item: 'red' }]],
  ]) {
    const p = panels[i];
    const mid = p.peak;
    fill(g, `M${mid} 320 L${mid - 22} 372 Q${mid} 350 ${mid + 22} 372 Z`, '#2f5f58');
    oval(g, mid, 353, 15, 15, '#b2321f');
    oval(g, mid, 353, 13, 13, '#e9c25a');
    bust(mid, 354, 0.75, '#5b7b5a', '#7a4d2c', false);
    fill(g, `M${mid} 382 L${mid - 52} 448 Q${mid} 470 ${mid + 52} 448 Z`, '#a83a22');
    for (let q = 0; q < 4; q++) oval(g, mid + Math.cos((q * TAU) / 4) * 15, 428 + Math.sin((q * TAU) / 4) * 15, 17, 17, '#f0cf73');
    oval(g, mid, 428, 23, 23, '#d9ab45');
    bust(mid, 431, 1.25, i ? '#3c5a50' : '#7b2f2a', '#54382a');
    figures.forEach((figure, n) => {
      const x = mid + (n ? 44 : -44);
      const arch = `M${x - 40} 684 L${x - 40} 520 Q${x - 38} 474 ${x} 454 Q${x + 38} 474 ${x + 40} 520 L${x + 40} 684`;
      line(g, arch, '#7a4c14', 4.200);
      line(g, arch, '#f2d583', 2);
      saint(x, 684, 1, { ...figure, flip: n ? -1 : 1 });
    });
    for (const x of [mid - 84, mid, mid + 84]) {
      line(g, `M${x} 684 L${x} 520`, '#7a4c14', 4.500);
      line(g, `M${x} 684 L${x} 520`, '#edd08a', 1.800);
      oval(g, x, 517, 4, 3, '#f2d583');
    }
    box(g, p.in0 + 8, 684, p.in1 - p.in0 - 16, 7, '#8d5f1e');
  }

  // Centre panel: Saint Peter on a white Gothic throne.
  const mid = 365;
  oval(g, mid, 338, 20, 20, '#2f5f58');
  oval(g, mid, 338, 17, 17, '#e9c25a');
  bust(mid, 341, 1, '#b3563c', '#6e4a30');
  const outer = `M272 690 L272 510 Q280 420 ${mid} 372 Q450 420 458 510 L458 690`;
  line(g, outer, '#7a4c14', 5);
  line(g, outer, '#f2d583', 2.200);
  const marble = ramp(g, 318, 0, 412, 0, [[0, '#cfc6ae'], [0.4, '#f4eedc'], [1, '#b9ae92']]);
  fill(g, `M316 640 L316 462 L${mid} 390 L414 462 L414 640 Z`, marble);
  fill(g, `M326 630 L326 470 L${mid} 412 L404 470 L404 630 Z`, '#3c5c58');
  fill(g, `M330 630 L330 474 L${mid} 420 L400 474 L400 630 Z`, ramp(g, 0, 420, 0, 630, [[0, '#c99a3a'], [1, '#8a5c1c']]));
  for (let i = 0; i < 8; i++) {
    const t = (i + 0.5) / 8;
    oval(g, 316 + 49 * t, 458 - 72 * t, 2.8, 2.8, '#f8f2e2');
    oval(g, 414 - 49 * t, 458 - 72 * t, 2.8, 2.8, '#f8f2e2');
  }
  oval(g, mid, 382, 5, 7, '#f8f2e2');
  for (const x of [316, 414]) {
    box(g, x - 5, 452, 10, 190, marble);
    inlay(x, 636, x, 458, 5);
    fill(g, `M${x - 6} 452 L${x} 430 L${x + 6} 452 Z`, '#f4eedc');
  }
  // Steps and patterned floor.
  fill(g, 'M322 628 L408 628 L414 640 L316 640 Z', '#e9e1cb');
  fill(g, 'M316 640 L414 640 L414 652 L316 652 Z', '#bdb295');
  fill(g, 'M308 652 L422 652 L430 664 L300 664 Z', '#efe8d5');
  fill(g, 'M300 664 L430 664 L430 674 L300 674 Z', '#b3a78a');
  inlay(304, 669, 426, 669, 5);
  inlay(320, 646, 410, 646, 5);
  const floor = 'M278 674 L452 674 L460 690 L270 690 Z';
  fill(g, floor, '#e2d2a4');
  clipped(g, floor, () => {
    for (let r = 0; r < 4; r++) for (let c = -14; c < 15; c++) if ((r + c) % 2) box(g, mid + c * (6.500 + r * 0.3), 674 + r * 4, 6.500 + r * 0.3, 4, '#a2452e');
  });

  // Angels beside the throne and saints presenting the donors.
  for (const s of [-1, 1]) {
    g.save();
    g.translate(mid + 63 * s, 530);
    g.scale(s, 1);
    fill(g, 'M8 -22 C22 -14 24 16 14 40 C8 20 4 0 8 -22 Z', '#6d8a86');
    fill(g, 'M-11 60 C-13 20 -13 -8 -8 -18 C0 -26 9 -20 11 -8 C14 20 13 40 12 60 Z', '#b98c8a');
    for (const x of [-5, 1, 7]) line(g, `M${x} 0 C${x + 2} 20 ${x} 40 ${x} 60`, 'rgba(60,20,30,.35)', 1.100);
    g.restore();
    oval(g, mid + 63 * s, 498, 12, 12, '#8a5a14');
    oval(g, mid + 63 * s, 498, 11, 11, '#f3d57c');
    head(mid + 63 * s, 500, 1.150, '#9a6a34', false);
  }
  const attendant = (x, y, robe, mantle, hair) => {
    oval(g, x, y - 82, 14, 14, '#8a5a14');
    oval(g, x, y - 82, 13, 13, '#f3d57c');
    fill(g, `M${x - 17} ${y} C${x - 21} ${y - 40} ${x - 16} ${y - 66} ${x} ${y - 70} C${x + 16} ${y - 66} ${x + 21} ${y - 40} ${x + 17} ${y} Z`, robe);
    fill(g, `M${x - 15} ${y - 60} C${x - 24} ${y - 40} ${x - 21} ${y - 14} ${x - 19} ${y} L${x - 6} ${y} C${x - 8} ${y - 30} ${x - 4} ${y - 50} ${x} ${y - 70} Z`, mantle);
    for (const d of [-10, 0, 9]) line(g, `M${x + d} ${y - 46} L${x + d + 1} ${y - 2}`, 'rgba(20,10,10,.35)', 1.100);
    head(x, y - 82, 1.350, hair);
  };
  attendant(300, 636, '#d8a83c', '#3e6650', '#7a5030');
  attendant(432, 636, '#b98f3e', '#8b6a3c', '#d8d0c0');

  // Peter: red mantle, white dalmatic, keys and a blessing hand.
  oval(g, mid, 463, 21, 21, '#8a5a14');
  oval(g, mid, 463, 19.600, 19.600, '#f3d57c');
  g.strokeStyle = '#ad7a22';
  g.lineWidth = 1;
  g.beginPath();
  g.arc(mid, 463, 16, 0, TAU);
  g.stroke();
  fill(g, `M${mid - 40} 634 C${mid - 46} 590 ${mid - 42} 540 ${mid - 34} 508 C${mid - 28} 488 ${mid - 14} 482 ${mid} 482 C${mid + 14} 482 ${mid + 30} 488 ${mid + 35} 508 C${mid + 42} 540 ${mid + 46} 590 ${mid + 40} 634 C${mid + 14} 642 ${mid - 14} 642 ${mid - 40} 634 Z`, '#c0301f');
  fill(g, `M${mid - 15} 486 C${mid - 22} 520 ${mid - 20} 552 ${mid - 12} 562 C${mid} 570 ${mid + 12} 566 ${mid + 18} 556 C${mid + 24} 530 ${mid + 20} 502 ${mid + 14} 486 Z`, '#ece4d2');
  for (const d of [-9, -2, 5, 12]) line(g, `M${mid + d} 494 C${mid + d - 1} 520 ${mid + d} 540 ${mid + d + 1} 562`, 'rgba(110,90,70,.45)', 1.100);
  fill(g, `M${mid - 38} 560 C${mid - 20} 582 ${mid + 22} 582 ${mid + 40} 556 C${mid + 46} 590 ${mid + 44} 616 ${mid + 40} 632 C${mid + 12} 640 ${mid - 16} 640 ${mid - 40} 632 C${mid - 44} 606 ${mid - 44} 580 ${mid - 38} 560 Z`, '#cf3a22');
  for (const p of [`M${mid - 32} 572 C${mid - 14} 596 ${mid + 6} 606 ${mid + 26} 630`, `M${mid - 36} 594 C${mid - 24} 612 ${mid - 12} 622 ${mid - 4} 634`, `M${mid + 34} 570 C${mid + 24} 590 ${mid + 22} 604 ${mid + 34} 626`, `M${mid - 6} 582 C${mid + 8} 600 ${mid + 12} 612 ${mid + 10} 634`]) line(g, p, 'rgba(70,8,8,.5)', 1.700);
  line(g, `M${mid - 40} 633 C${mid - 14} 641 ${mid + 14} 641 ${mid + 40} 633`, '#e7c25a', 1.800);
  line(g, `M${mid - 14} 486 C${mid - 6} 498 ${mid + 6} 498 ${mid + 14} 486`, '#e7c25a', 2);
  oval(g, mid - 25, 520, 5, 4, skin, -0.700);
  line(g, `M${mid - 26} 518 L${mid - 27} 509 M${mid - 24} 517 L${mid - 23} 508`, skin, 2.200);
  oval(g, mid + 27, 530, 5, 4, skin, 0.500);
  line(g, `M${mid + 27} 532 L${mid + 29} 502 M${mid + 29} 502 l5 1 M${mid + 29} 507 l5 1`, '#f0d27a', 2);
  head(mid, 463, 1.900, '#d9d3c6');

  // The two donors, kneeling: the cardinal in brocade, holding this very altarpiece.
  const donor = (robe, trim) => {
    fill(g, 'M276 682 C274 654 280 632 294 624 C306 620 316 628 322 642 C330 656 334 672 338 682 C318 688 294 688 276 682 Z', robe);
    for (const p of ['M296 640 C292 656 290 670 288 682', 'M306 640 C306 658 308 670 312 683', 'M316 646 C322 660 326 672 329 681']) line(g, p, 'rgba(60,40,20,.4)', 1.300);
    line(g, 'M276 682 C294 688 318 688 338 682', trim, 2);
  };
  donor('#e9dfc4', '#c79a34');
  for (let i = 0; i < 14; i++) oval(g, 284 + rnd() * 42, 640 + rnd() * 38, 1.300, 1.300, i % 2 ? '#a83a22' : '#c79a34');
  g.save();
  g.translate(737, 0);
  g.scale(-1, 1);
  donor('#1f4149', '#c79a34');
  g.restore();
  g.save();
  g.translate(-8, 0);
  fill(g, 'M294 612 C292 602 300 596 309 598 C317 601 317 612 312 619 C306 624 297 622 294 612 Z', skin);
  fill(g, 'M291 614 L292 594 L298 586 L309 596 C303 600 299 606 299 617 Z', '#f0e7cf');
  line(g, 'M292 612 L299 616 M298 587 L308 597', '#a83a22', 1.300);
  fill(g, 'M313 604 L317.500 611 L312 613 Z', skin);
  line(g, 'M306 606 Q309 604.500 312 606', '#5a3a22', 0.9);
  oval(g, 309.500, 608, 1.200, 0.9, '#2a1a10');
  line(g, 'M308 616.500 L313 615.800', '#8a3a2a', 0.9);
  g.restore();
  fill(g, 'M443 612 C445 602 437 596 428 598 C420 601 420 612 425 619 C431 624 440 622 443 612 Z', skin);
  fill(g, 'M445 616 C448 600 442 592 430 593 C426 594 426 597 430 599 C437 601 438 608 437 619 Z', '#6b625a');
  fill(g, 'M424 604 L419.500 611 L425 613 Z', skin);
  line(g, 'M425 606 Q428 604.500 431 606', '#4a3a2a', 0.9);
  oval(g, 427.500, 608, 1.200, 0.9, '#2a1a10');
  line(g, 'M424 616 L429 616.500', '#8a3a2a', 0.9);
  fill(g, 'M414 634 L424 624 L430 630 L418 640 Z', skin);

  // Predella: three busts, and the two boards that have lost their paint.
  gold('M64 722 L246 722 L246 824 L64 824 Z', [64, 722, 246, 824]);
  inlay(68, 727, 242, 727);
  inlay(68, 819, 242, 819);
  [['#3e6650', '#5b3a24'], ['#a83a22', '#7d7267'], ['#7c6a9a', '#4b2f20']].forEach(([robe, hair], i) => bust(95 + i * 60, 776, 2.050, robe, hair));
  for (const [x0, x1] of [[264, 470], [490, 676]]) {
    box(g, x0, 720, x1 - x0, 105, ramp(g, 0, 720, 0, 825, [[0, '#7a5638'], [1, '#5f4029']]));
    for (let i = 0; i < 40; i++) {
      const y = 722 + rnd() * 100;
      line(g, `M${x0 + 2} ${y} Q${(x0 + x1) / 2} ${y + rnd() * 4 - 2} ${x1 - 2} ${y}`, 'rgba(30,14,4,.2)', 0.6);
    }
  }

  // In front of the model: the cloth he holds it with, and his hands.
  fill(f, 'M311 628 C318 633 330 634 342 628 C346 634 345 644 343 651 C338 645 334 643 328 645 C322 648 316 646 311 641 Z', '#eee7d6');
  for (const p of ['M317 632 C318 638 318 642 317 645', 'M326 634 C326 638 327 642 327 645', 'M336 632 C337 638 338 642 340 647']) line(f, p, 'rgba(120,105,80,.6)', 0.800);
  oval(f, 315, 630, 3.200, 2.400, skin, 0.500);
  oval(f, 339, 630, 3.200, 2.400, skin, -0.500);

  return {
    name: 'stefaneschi-triptych', title: 'Stefaneschi triptych', w, h, back: g.canvas, front: f.canvas,
    corners: [[309, 566], [343, 569], [344, 633.500], [310, 629.500]].map(([x, y]) => [(x - ox) * k, (y - oy) * k]),
  };
}

export const SCENES = [cocoaTin, bakingPowder, triptych];
