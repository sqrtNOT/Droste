/** The depth ruler: one major tick per layer. Drag it to travel. */
export class Ruler {
  constructor(canvas, { getDepth, onTravel }) {
    this.canvas = canvas;
    this.getDepth = getDepth;
    this.spacing = 90; // pixels per layer
    let last = null;
    canvas.addEventListener('pointerdown', (e) => {
      canvas.setPointerCapture(e.pointerId);
      last = e.clientX;
    });
    canvas.addEventListener('pointermove', (e) => {
      if (last === null) return;
      onTravel((last - e.clientX) / this.spacing);
      last = e.clientX;
    });
    const end = () => { last = null; };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    canvas.addEventListener('keydown', (e) => {
      const n = { ArrowRight: 0.1, ArrowUp: 0.1, ArrowLeft: -0.1, ArrowDown: -0.1, PageUp: 1, PageDown: -1 }[e.key];
      if (!n) return;
      e.preventDefault();
      e.stopPropagation();
      onTravel(n);
    });
  }

  draw(dpr) {
    const { canvas, spacing } = this;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const g = canvas.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const depth = this.getDepth();
    canvas.setAttribute('aria-valuenow', depth.toFixed(1));
    const mid = w / 2;
    const span = mid / spacing;
    g.font = '500 12px "Familjen Grotesk", system-ui, sans-serif';
    g.textAlign = 'center';
    for (let i = Math.ceil((depth - span) * 10); i <= (depth + span) * 10; i++) {
      const x = mid + (i / 10 - depth) * spacing;
      const major = i % 10 === 0;
      g.globalAlpha = 1 - 0.8 * Math.abs(x - mid) / mid;
      g.fillStyle = major ? '#efe8d9' : '#5d707b';
      g.fillRect(x - 0.5, 0, 1, major ? 18 : i % 5 === 0 ? 11 : 7);
      if (major) g.fillText(String(i / 10), x, 33);
    }
    g.globalAlpha = 1;
    g.fillStyle = '#ef7d3a';
    g.fillRect(mid - 1, 0, 2, 22);
  }
}
