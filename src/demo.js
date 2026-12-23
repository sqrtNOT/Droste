/**
 * The example picture, painted in code: an easel in a field, holding a
 * painting of the same field. The balloon and the flowers stand in front of
 * the painting, so they come with a ready-made "keep" mask.
 */

export const DEMO_FRAME = { fx: 0.16, fy: 0.045, scale: 0.44, angle: -0.07, twist: 0 };

const W = 1600;
const H = 1200;

function canvas() {
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  return [c, c.getContext('2d')];
}

/** Small repeatable random source, so the picture is always the same. */
function random(seed) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}

function blob(g, x, y, rx, ry, color) {
  g.fillStyle = color;
  g.beginPath();
  g.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  g.fill();
}

function cloud(g, x, y, w, color) {
  g.fillStyle = color;
  for (const [dx, dy, s] of [[0, 0, 1], [0.18, -20, 0.55], [-0.14, 20, 0.7]]) {
    g.beginPath();
    g.roundRect(x + dx * w - (w * s) / 2, y + dy, w * s, 20, 10);
    g.fill();
  }
}

function hill(g, base, height, phase, color) {
  g.fillStyle = color;
  g.beginPath();
  g.moveTo(0, H);
  for (let x = 0; x <= W; x += 10) {
    const y = base - height * (Math.sin(x / 260 + phase) + 0.5 * Math.sin(x / 117 + phase * 2.3));
    g.lineTo(x, y);
  }
  g.lineTo(W, H);
  g.fill();
}

function paintField(g) {
  const sky = g.createLinearGradient(0, 0, 0, 760);
  sky.addColorStop(0, '#1f4e6b');
  sky.addColorStop(0.45, '#5f97a0');
  sky.addColorStop(0.8, '#f0c48a');
  sky.addColorStop(1, '#f3a467');
  g.fillStyle = sky;
  g.fillRect(0, 0, W, H);

  blob(g, 300, 560, 150, 150, 'rgba(255,232,180,.35)');
  blob(g, 300, 560, 96, 96, '#ffe9b8');
  cloud(g, 1240, 150, 420, 'rgba(255,240,214,.75)');
  cloud(g, 620, 90, 300, 'rgba(255,240,214,.45)');
  cloud(g, 150, 330, 300, 'rgba(255,240,214,.6)');
  cloud(g, 1450, 370, 260, 'rgba(255,232,196,.6)');

  hill(g, 690, 42, 0.4, '#6d8f8c');
  hill(g, 745, 36, 2.1, '#467268');
  hill(g, 815, 26, 4.0, '#2f5b4d');

  // Ploughed rows, converging on the horizon.
  g.save();
  g.beginPath();
  g.moveTo(0, 850);
  g.quadraticCurveTo(W / 2, 800, W, 860);
  g.lineTo(W, H);
  g.lineTo(0, H);
  g.clip();
  for (let i = -26; i < 26; i++) {
    g.fillStyle = i % 2 ? '#c98d3c' : '#dba64c';
    g.beginPath();
    g.moveTo(560 + i * 24, 800);
    g.lineTo(560 + (i + 1) * 24, 800);
    g.lineTo(560 + (i + 1) * 150, H);
    g.lineTo(560 + i * 150, H);
    g.fill();
  }
  g.restore();

  // A row of poplars and a small house.
  for (const [x, s] of [[90, 1.1], [150, 1.35], [215, 1], [1480, 1.2], [1540, 1.5]]) {
    blob(g, x, 800 - 70 * s, 22 * s, 85 * s, '#1f4438');
  }
  g.fillStyle = '#f1e3c6';
  g.fillRect(372, 775, 92, 58);
  g.fillStyle = '#a8412f';
  g.beginPath();
  g.moveTo(358, 778);
  g.lineTo(418, 730);
  g.lineTo(478, 778);
  g.fill();
  g.fillStyle = '#2d3f48';
  g.fillRect(408, 797, 20, 36);
}

/** Bare canvas with a pencil sketch: what a cut in the painting uncovers. */
function paintSketch(g, w, h) {
  g.save();
  g.translate(-w / 2, -h / 2);
  g.scale(w / W, h / H);
  g.beginPath();
  g.rect(0, 0, W, H);
  g.fillStyle = '#e9dfc8';
  g.fill();
  g.clip();
  g.strokeStyle = 'rgba(110,98,84,.28)';
  g.lineWidth = 2;
  g.beginPath();
  for (let i = -H; i < W; i += 34) {
    g.moveTo(i, 0);
    g.lineTo(i + H, H);
  }
  g.stroke();
  g.strokeStyle = '#6f675d';
  g.lineWidth = 7;
  g.beginPath();
  for (const [base, height, phase] of [[690, 42, 0.4], [745, 36, 2.1], [815, 26, 4]]) {
    for (let x = 0; x <= W; x += 10) {
      const y = base - height * (Math.sin(x / 260 + phase) + 0.5 * Math.sin(x / 117 + phase * 2.3));
      if (x) g.lineTo(x, y);
      else g.moveTo(x, y);
    }
  }
  g.moveTo(396, 560);
  g.arc(300, 560, 96, 0, Math.PI * 2);
  for (let i = -6; i < 14; i++) {
    g.moveTo(560 + i * 48, 830);
    g.lineTo(560 + i * 300, H);
  }
  g.stroke();
  g.strokeRect(372, 775, 92, 58);
  g.restore();
}

function paintEasel(g, r) {
  const at = (x, y) => [(x / r.aspect + 0.5) * W, (y + 0.5) * H];
  const [fx, fy] = at(r.fx, r.fy);
  const w = W * r.scale;
  const h = H * r.scale;
  g.save();
  g.translate(fx, fy);
  g.rotate(r.angle);

  g.strokeStyle = '#4a2c1c';
  g.lineCap = 'round';
  g.lineWidth = 24;
  g.beginPath();
  g.moveTo(-30, -h / 2 - 95);
  g.lineTo(-w * 0.42, h / 2 + 330);
  g.moveTo(30, -h / 2 - 95);
  g.lineTo(w * 0.42, h / 2 + 330);
  g.stroke();
  g.strokeStyle = '#6b4027';
  g.beginPath();
  g.moveTo(0, -h / 2 - 120);
  g.lineTo(0, h / 2 + 250);
  g.stroke();

  g.shadowColor = 'rgba(20,20,30,.45)';
  g.shadowBlur = 36;
  g.shadowOffsetY = 18;
  g.fillStyle = '#8c5530';
  g.fillRect(-w / 2 - 26, -h / 2 - 26, w + 52, h + 52);
  g.shadowColor = 'transparent';
  g.strokeStyle = '#c98a4b';
  g.lineWidth = 5;
  g.strokeRect(-w / 2 - 17, -h / 2 - 17, w + 34, h + 34);
  g.fillStyle = '#5b341f';
  g.fillRect(-w / 2 - 6, -h / 2 - 6, w + 12, h + 12);
  paintSketch(g, w, h);
  g.fillStyle = '#6b4027';
  g.beginPath();
  g.roundRect(-w / 2 - 60, h / 2 + 26, w + 120, 30, 6);
  g.fill();
  g.restore();
}

function paintForeground(g) {
  // Balloon, drifting across the corner of the painting.
  const bx = 640;
  const by = 330;
  g.save();
  g.beginPath();
  g.moveTo(bx - 38, by + 158);
  g.bezierCurveTo(bx - 70, by + 100, bx - 135, by + 60, bx - 135, by - 15);
  g.bezierCurveTo(bx - 135, by - 175, bx + 135, by - 175, bx + 135, by - 15);
  g.bezierCurveTo(bx + 135, by + 60, bx + 70, by + 100, bx + 38, by + 158);
  g.closePath();
  g.fillStyle = '#c8442f';
  g.fill();
  g.clip();
  for (const [rx, color] of [[96, '#f2dfb4'], [52, '#c8442f'], [17, '#f2dfb4']]) {
    blob(g, bx, by - 10, rx, 190, color);
  }
  const shade = g.createLinearGradient(bx - 135, 0, bx + 135, 0);
  shade.addColorStop(0, 'rgba(255,230,180,.22)');
  shade.addColorStop(0.5, 'rgba(0,0,0,0)');
  shade.addColorStop(1, 'rgba(30,10,40,.4)');
  g.fillStyle = shade;
  g.fillRect(bx - 140, by - 180, 280, 360);
  g.restore();
  g.strokeStyle = '#3b2a20';
  g.lineWidth = 4;
  g.beginPath();
  g.moveTo(bx - 35, by + 157);
  g.lineTo(bx - 22, by + 198);
  g.moveTo(bx + 35, by + 157);
  g.lineTo(bx + 22, by + 198);
  g.stroke();
  g.fillStyle = '#7a4a2a';
  g.beginPath();
  g.roundRect(bx - 26, by + 196, 52, 38, 6);
  g.fill();

  // Tall flowers along the bottom, some reaching over the frame.
  const rnd = random(11);
  for (let i = 0; i < 46; i++) {
    const x = 620 + rnd() * 980;
    const top = 860 + rnd() * 230;
    const lean = (rnd() - 0.5) * 70;
    g.strokeStyle = rnd() > 0.5 ? '#2c5a3c' : '#3d7046';
    g.lineWidth = 6;
    g.beginPath();
    g.moveTo(x, H + 10);
    g.quadraticCurveTo(x, (H + top) / 2, x + lean, top);
    g.stroke();
    const color = ['#e8573a', '#f6e4b8', '#e39a2d'][Math.floor(rnd() * 3)];
    const size = 13 + rnd() * 9;
    for (let p = 0; p < 6; p++) {
      const t = (p / 6) * Math.PI * 2 + rnd();
      blob(g, x + lean + Math.cos(t) * size, top + Math.sin(t) * size, size * 0.72, size * 0.72, color);
    }
    blob(g, x + lean, top, size * 0.6, size * 0.6, '#5a3320');
  }
}

/** Returns the picture and the alpha of what stands in front of the frame. */
export function paintDemo(recursion) {
  const [picture, g] = canvas();
  const [front, f] = canvas();
  paintField(g);
  paintEasel(g, recursion);
  paintForeground(f);
  g.drawImage(front, 0, 0);
  return { picture, front };
}
