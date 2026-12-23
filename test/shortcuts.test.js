import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SHORTCUTS, ariaKeys, caps, comboOf, find, show } from '../src/shortcuts.js';

const page = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const app = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
const press = (key, code, mods = {}) => comboOf({ key, code, ...mods });

test('no two shortcuts share a key', () => {
  const all = SHORTCUTS.flatMap((s) => s.keys ?? []);
  assert.equal(new Set(all).size, all.length);
});

test('every tool on the rail has a key', () => {
  const tools = [...page.matchAll(/data-tool="(\w+)"/g)].map((m) => m[1]);
  for (const name of tools) assert.ok(SHORTCUTS.some((s) => s.press === `[data-tool="${name}"]`), name);
});

test('every shortcut leads somewhere', () => {
  for (const { label, press: button, run, tip, how, native } of SHORTCUTS) {
    for (const target of [button, tip]) {
      if (!target) continue;
      const markup = target[0] === '#' ? `id="${target.slice(1)}"` : target.slice(1, -1);
      assert.ok(page.includes(markup), `${label}: ${target}`);
    }
    if (run) assert.match(app, new RegExp(`^  ${run}[(:,]`, 'm'), `${label}: ${run}`);
    assert.ok(button || run || how || native, label);
  }
});

test('key presses are read whatever the keyboard', () => {
  assert.equal(press('z', 'KeyZ', { ctrlKey: true }), 'Mod+Z');
  assert.equal(press('Z', 'KeyZ', { metaKey: true, shiftKey: true }), 'Mod+Shift+Z');
  assert.equal(press('!', 'Digit1', { shiftKey: true }), 'Shift+1');
  assert.equal(press('{', 'BracketLeft', { shiftKey: true }), 'Shift+[');
  assert.equal(press('+', 'Equal', { shiftKey: true }), '+');
  assert.equal(press('?', 'Slash', { shiftKey: true }), '?');
  assert.equal(press('z', 'KeyY', { ctrlKey: true }), 'Mod+Z', 'German');
  assert.equal(press('&', 'Digit1'), '1', 'French');
  assert.equal(press('я', 'KeyZ', { ctrlKey: true }), 'Mod+Z', 'Russian');
  assert.equal(press('Dead', 'KeyN', { altKey: true }), 'Alt+N', 'Mac');
  assert.equal(press('[', 'Digit8', { ctrlKey: true, altKey: true, getModifierState: () => true }), '[', 'AltGr');
  assert.equal(press(' ', 'Space'), 'Space');
});

test('keys are shown the way each system writes them', () => {
  assert.equal(show('Mod+Shift+Z'), 'Ctrl+Shift+Z');
  assert.equal(show('Mod+Shift+Z', true), '⌘⇧Z');
  assert.equal(show('+'), '+');
  assert.deepEqual(caps(find('1')), ['1 … 8']);
  assert.deepEqual(caps(find('Shift+ArrowUp')), ['Shift+← ↑ ↓ →']);
  assert.equal(ariaKeys(['Mod+Y', '+']), 'Control+Y Plus');
});
