/** Colour picker: a saturation and brightness field, a hue strip, a hex box. */

export function toHsv(hex) {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255].map((v) => v / 255);
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  let h = 0;
  if (d) {
    if (max === r) h = ((g - b) / d + 6) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
  }
  return { h: h / 6, s: max ? d / max : 0, v: max };
}

export function toHex({ h, s, v }) {
  const part = (n) => {
    const k = (n + h * 6) % 6;
    return Math.round((v - v * s * Math.max(0, Math.min(k, 4 - k, 1))) * 255).toString(16).padStart(2, '0');
  };
  return `#${part(5)}${part(3)}${part(1)}`;
}

export class ColorPicker {
  constructor({ field, hue, hex }, onChange) {
    this.field = field;
    this.hue = hue;
    this.hex = hex;
    this.onChange = onChange;
    this.hsv = { h: 0, s: 0, v: 0 };

    const pick = (e) => {
      const b = field.getBoundingClientRect();
      const unit = (v) => Math.min(1, Math.max(0, v));
      this.edit({ s: unit((e.clientX - b.left) / b.width), v: 1 - unit((e.clientY - b.top) / b.height) });
    };
    field.addEventListener('pointerdown', (e) => {
      field.setPointerCapture(e.pointerId);
      pick(e);
    });
    field.addEventListener('pointermove', (e) => {
      if (field.hasPointerCapture(e.pointerId)) pick(e);
    });
    field.addEventListener('keydown', (e) => {
      const step = { ArrowLeft: [-0.02, 0], ArrowRight: [0.02, 0], ArrowUp: [0, 0.02], ArrowDown: [0, -0.02] }[e.key];
      if (!step) return;
      e.preventDefault();
      e.stopPropagation();
      const unit = (v) => Math.min(1, Math.max(0, v));
      this.edit({ s: unit(this.hsv.s + step[0]), v: unit(this.hsv.v + step[1]) });
    });
    hue.addEventListener('input', () => this.edit({ h: Number(hue.value) / 360 }));
    hex.addEventListener('change', () => {
      const m = /^#?([0-9a-f]{6})$/i.exec(hex.value.trim());
      if (m) onChange(`#${m[1].toLowerCase()}`);
      this.draw();
    });
  }

  edit(change) {
    Object.assign(this.hsv, change);
    this.shown = toHex(this.hsv);
    this.onChange(this.shown);
    this.draw();
  }

  set(hex) {
    // Greys carry no hue, so keep the one that was showing.
    if (hex !== this.shown) {
      const next = toHsv(hex);
      if (next.s === 0 || next.v === 0) next.h = this.hsv.h;
      this.hsv = next;
      this.shown = hex;
    }
    this.draw();
  }

  draw() {
    const { field, hsv } = this;
    const g = field.getContext('2d');
    const { width: w, height: h } = field;
    g.fillStyle = toHex({ h: hsv.h, s: 1, v: 1 });
    g.fillRect(0, 0, w, h);
    for (const [color, x, y] of [['255,255,255', w, 0], ['0,0,0', 0, h]]) {
      const ramp = color[0] === '2' ? g.createLinearGradient(0, 0, x, y) : g.createLinearGradient(0, h, 0, 0);
      ramp.addColorStop(0, `rgba(${color},1)`);
      ramp.addColorStop(1, `rgba(${color},0)`);
      g.fillStyle = ramp;
      g.fillRect(0, 0, w, h);
    }
    g.beginPath();
    g.arc(hsv.s * w, (1 - hsv.v) * h, 9, 0, 7);
    g.lineWidth = 5;
    g.strokeStyle = '#131c23';
    g.stroke();
    g.lineWidth = 2.5;
    g.strokeStyle = '#efe8d9';
    g.stroke();
    this.hue.value = Math.round(hsv.h * 360);
    if (document.activeElement !== this.hex) this.hex.value = this.shown;
  }
}
