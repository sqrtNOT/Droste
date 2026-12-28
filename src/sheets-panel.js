/** The list of sheets, topmost first, with the nested copy as one of them. */

import { makeCanvas } from './document.js';

const EYE = '<svg viewBox="0 0 24 24"><path d="M2 12c4-7 16-7 20 0-4 7-16 7-20 0z"/><circle cx="12" cy="12" r="3"/></svg>';
const THUMB = 34;

export class SheetsPanel {
  /** handlers: select, toggle, rename, move, mask */
  constructor(list, doc, handlers) {
    this.list = list;
    this.doc = doc;
    this.handlers = handlers;
  }

  render() {
    const { list, doc } = this;
    const focused = document.activeElement?.closest?.('li')?.dataset.id;
    list.replaceChildren(...[...doc.sheets].reverse().map((s) => this.row(s)));
    if (focused) list.querySelector(`li[data-id="${focused}"] .pick`)?.focus();
  }

  row(sheet) {
    const { doc, handlers } = this;
    const li = document.createElement('li');
    li.dataset.id = sheet.id;
    li.className = sheet.kind;
    li.classList.toggle('active', sheet === doc.active);
    li.classList.toggle('off', !sheet.visible);
    li.draggable = true;

    const eye = document.createElement('button');
    eye.type = 'button';
    eye.className = 'eye';
    eye.innerHTML = EYE;
    eye.setAttribute('aria-pressed', sheet.visible);
    eye.setAttribute('aria-label', `Show ${sheet.name}`);
    eye.onclick = () => handlers.toggle(sheet);
    li.append(eye);

    if (sheet.kind === 'paint') {
      li.append(this.thumb(sheet, sheet.canvas, false));
      if (sheet.mask) li.append(this.thumb(sheet, sheet.mask, true));
    } else {
      const mark = document.createElement('span');
      mark.className = 'thumb nest';
      li.append(mark);
    }

    const pick = document.createElement('button');
    pick.type = 'button';
    pick.className = 'pick';
    pick.textContent = sheet.name;
    pick.title = sheet.kind === 'copy' ? 'Sheets above this sit in front of the nested copy' : 'Double-click to rename';
    pick.setAttribute('aria-pressed', sheet === doc.active);
    // The first click draws the list anew, so no button gets a dblclick event.
    pick.onclick = (e) => {
      if (e.detail === 2 && sheet.kind === 'paint') this.rename(li, pick, sheet);
      else handlers.select(sheet, false);
    };
    li.append(pick);

    li.ondragstart = (e) => {
      this.dragged = sheet;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', sheet.name);
    };
    li.ondragover = (e) => {
      if (!this.dragged) return;
      e.preventDefault();
      e.stopPropagation();
      const b = li.getBoundingClientRect();
      li.dataset.drop = e.clientY < b.top + b.height / 2 ? 'above' : 'below';
    };
    li.ondragleave = () => delete li.dataset.drop;
    li.ondragend = () => { this.dragged = null; };
    li.ondrop = (e) => {
      if (!this.dragged) return;
      e.preventDefault();
      e.stopPropagation();
      const above = li.dataset.drop === 'above';
      delete li.dataset.drop;
      const rest = doc.sheets.filter((s) => s !== this.dragged);
      const at = rest.indexOf(sheet);
      const moved = this.dragged;
      this.dragged = null;
      if (at >= 0) handlers.move(moved, at + (above ? 1 : 0));
    };
    return li;
  }

  thumb(sheet, source, isMask) {
    const { doc, handlers } = this;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'thumb';
    const chosen = sheet === doc.active && doc.editMask === isMask;
    button.setAttribute('aria-pressed', chosen);
    button.setAttribute('aria-label', isMask ? `Paint on the mask of ${sheet.name}` : `Paint on ${sheet.name}`);
    button.title = isMask ? 'Paint on the mask' : 'Paint on the picture';
    const k = Math.min(THUMB / doc.w, THUMB / doc.h) * 2;
    const c = makeCanvas(doc.w * k, doc.h * k);
    const g = c.getContext('2d');
    if (isMask) {
      g.fillStyle = '#000';
      g.fillRect(0, 0, c.width, c.height);
    }
    g.imageSmoothingQuality = 'high';
    g.drawImage(source, 0, 0, c.width, c.height);
    button.append(c);
    button.onclick = () => handlers.select(sheet, isMask);
    return button;
  }

  renameActive() {
    const { active } = this.doc;
    const li = this.list.querySelector(`li[data-id="${active.id}"]`);
    if (active.kind === 'paint') this.rename(li, li.querySelector('.pick'), active);
  }

  rename(li, pick, sheet) {
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'pick';
    input.value = sheet.name;
    input.setAttribute('aria-label', 'Sheet name');
    let done = false;
    const finish = (keep) => {
      if (done) return;
      done = true;
      const name = input.value.trim();
      if (keep && name) this.handlers.rename(sheet, name);
      else this.render();
    };
    input.onblur = () => finish(true);
    input.onkeydown = (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') finish(true);
      if (e.key === 'Escape') finish(false);
    };
    li.draggable = false;
    pick.replaceWith(input);
    input.select();
  }
}
