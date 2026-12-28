/**
 * Every keyboard shortcut, in one table. The key handler, the tooltips and the
 * help sheet are all made from it, so they cannot disagree.
 *
 *   keys     combinations, e.g. 'Mod+Shift+Z'. Mod is Ctrl, or Command on a Mac.
 *   press    the button to click, as a selector
 *   run      otherwise, the name of an action given to `find`'s caller
 *   with     an argument for that action
 *   tip      control whose tooltip should mention the keys, if not the button
 *   repeats  holding the key down goes on doing it
 *   settles  finish a transform first, as it changes the document
 *   how      for the help sheet only: something done with the pointer
 */

const tool = (key, name, label) => ({
  group: 'Tools', label, keys: [key], press: `[data-tool="${name}"]`,
});

export const SHORTCUTS = [
  tool('H', 'pan', 'Move'),
  tool('F', 'frame', 'Frame'),
  tool('B', 'brush', 'Brush'),
  tool('E', 'eraser', 'Eraser'),
  tool('S', 'clone', 'Clone'),
  tool('R', 'smudge', 'Smudge'),
  tool('G', 'fill', 'Fill'),
  tool('I', 'pick', 'Pick a colour'),
  tool('L', 'lasso', 'Lasso'),
  tool('M', 'box', 'Box'),
  tool('O', 'ellipse', 'Ellipse'),
  tool('W', 'wand', 'Wand'),
  tool('V', 'transform', 'Transform'),
  tool('K', 'slice', 'Slice'),

  { group: 'Edit', label: 'Undo', keys: ['Mod+Z'], press: '#undo', repeats: true },
  { group: 'Edit', label: 'Redo', keys: ['Mod+Shift+Z', 'Mod+Y'], press: '#redo', repeats: true },
  // The browser turns these three into clipboard events, which do the work.
  { group: 'Edit', label: 'Cut', keys: ['Mod+X'], native: true },
  { group: 'Edit', label: 'Copy', keys: ['Mod+C'], native: true },
  { group: 'Edit', label: 'Paste as a new sheet', keys: ['Mod+V'], native: true },
  { group: 'Edit', label: 'Select all', keys: ['Mod+A'], press: '#select-all', settles: true },
  { group: 'Edit', label: 'Select nothing', keys: ['Mod+D'], press: '#select-none', settles: true },
  { group: 'Edit', label: 'Invert the selection', keys: ['Shift+I', 'Mod+Shift+I'], press: '#select-invert', settles: true },
  { group: 'Edit', label: 'Fill with the colour', keys: ['Shift+G', 'Alt+Backspace'], press: '#selection-fill', settles: true },
  { group: 'Edit', label: 'Erase the selection', keys: ['Delete', 'Backspace'], press: '#selection-erase', settles: true },
  { group: 'Edit', label: 'Selection to a new sheet', keys: ['Mod+J'], run: 'lift', tip: '#selection-lift', settles: true },
  { group: 'Edit', label: 'Crop to the selection', keys: ['Shift+T'], press: '#selection-crop', settles: true },

  { group: 'Brush', label: 'Brushes 1 to 8', keys: ['1', '2', '3', '4', '5', '6', '7', '8'], run: 'preset', span: true },
  { group: 'Brush', label: 'Smaller', keys: ['['], run: 'size', with: -1, repeats: true, tip: '#size' },
  { group: 'Brush', label: 'Larger', keys: [']'], run: 'size', with: 1, repeats: true, tip: '#size' },
  { group: 'Brush', label: 'Softer', keys: ['Shift+['], run: 'hardness', with: -0.1, repeats: true, tip: '#hardness' },
  { group: 'Brush', label: 'Harder', keys: ['Shift+]'], run: 'hardness', with: 0.1, repeats: true, tip: '#hardness' },
  {
    group: 'Brush',
    label: 'Opacity, 10% to 100%',
    keys: ['Shift+1', 'Shift+2', 'Shift+3', 'Shift+4', 'Shift+5', 'Shift+6', 'Shift+7', 'Shift+8', 'Shift+9', 'Shift+0'],
    run: 'opacity',
    tip: '#opacity',
    span: true,
  },
  { group: 'Brush', label: 'Swap colours', keys: ['X'], press: '#swap' },
  { group: 'Brush', label: 'One layer, across, big picture', keys: ['Q'], run: 'aim' },
  { group: 'Brush', label: 'Layers deep', keys: ['Shift+Q'], run: 'reach', tip: '#reach' },

  { group: 'Sheets', label: 'Add', keys: ['Shift+N'], press: '#sheet-add', settles: true },
  { group: 'Sheets', label: 'Merge down', keys: ['Mod+E'], press: '#sheet-merge', settles: true },
  { group: 'Sheets', label: 'Delete', keys: ['Shift+Delete', 'Shift+Backspace'], press: '#sheet-delete', settles: true },
  { group: 'Sheets', label: 'Raise', keys: ['Mod+]'], press: '#sheet-up', settles: true },
  { group: 'Sheets', label: 'Lower', keys: ['Mod+['], press: '#sheet-down', settles: true },
  { group: 'Sheets', label: 'Choose the one above', keys: ['Alt+]'], run: 'sheet', with: 1, repeats: true },
  { group: 'Sheets', label: 'Choose the one below', keys: ['Alt+['], run: 'sheet', with: -1, repeats: true },
  { group: 'Sheets', label: 'Rename', keys: ['F2'], run: 'rename' },
  { group: 'Sheets', label: 'Show or hide', keys: ['Shift+V'], run: 'visible' },
  { group: 'Sheets', label: 'Add or remove a mask', keys: ['Shift+M'], press: '#mask-toggle', settles: true },
  { group: 'Sheets', label: 'Paint on the picture or mask', keys: ['Shift+K'], run: 'mask', settles: true },
  { group: 'Sheets', label: 'Paint only on what is there', keys: ['Shift+L'], press: '#sheet-lock', settles: true },
  { group: 'Sheets', label: 'Less opaque', keys: [';'], run: 'fade', with: -0.1, repeats: true, tip: '#sheet-opacity', settles: true },
  { group: 'Sheets', label: 'More opaque', keys: ["'"], run: 'fade', with: 0.1, repeats: true, tip: '#sheet-opacity', settles: true },
  { group: 'Sheets', label: 'Next blend mode', keys: ['Shift+B'], run: 'blend', tip: '#sheet-blend', settles: true },

  { group: 'View', label: 'Zoom in', keys: ['+'], run: 'zoom', with: 1.15, repeats: true },
  { group: 'View', label: 'Zoom out', keys: ['-'], run: 'zoom', with: 1 / 1.15, repeats: true },
  { group: 'View', label: 'One layer in', keys: ['PageUp'], run: 'travel', with: 1, repeats: true },
  { group: 'View', label: 'One layer out', keys: ['PageDown'], run: 'travel', with: -1, repeats: true },
  { group: 'View', label: 'Fit the picture', keys: ['0'], press: '#fit' },
  { group: 'View', label: 'Centre on the limit point', keys: ['C'], press: '#centre' },
  { group: 'View', label: 'Play or pause', keys: ['P'], press: '#play' },
  { group: 'View', label: 'Slower, or backward', keys: ['Shift+,'], run: 'speed', with: -0.1, repeats: true, tip: '#speed' },
  { group: 'View', label: 'Faster', keys: ['Shift+.'], run: 'speed', with: 0.1, repeats: true, tip: '#speed' },
  { group: 'View', label: 'Colour each layer', keys: ['Shift+C'], press: '#tint' },
  { group: 'View', label: 'Outline the copy', keys: ['Shift+O'], press: '#outline' },
  { group: 'View', label: 'Show the limit point', keys: ['Shift+P'], press: '#limit' },
  { group: 'View', label: 'Scroll toward the pointer', keys: ['Shift+Z'], press: '#aim-cursor' },
  { group: 'View', label: 'Paint or Nesting settings', keys: ['N'], run: 'tab' },
  { group: 'View', label: 'Show or hide the panel', keys: ['\\'], press: '#toggle-panel' },
  { group: 'View', label: 'These shortcuts', keys: ['?'], press: '#help' },

  { group: 'Nesting', label: 'Spiral on or off', keys: ['T'], press: '#spiral' },
  { group: 'Nesting', label: 'Unwind the spiral a turn', keys: [','], run: 'twist', with: -1 },
  { group: 'Nesting', label: 'Wind the spiral a turn', keys: ['.'], run: 'twist', with: 1 },
  { group: 'Nesting', label: 'Next shape for the copy', keys: ['D'], run: 'shape' },
  { group: 'Nesting', label: 'Fit the copy to the selection', keys: ['Shift+D'], press: '#fit-selection', settles: true },
  { group: 'Nesting', label: 'What corners do', keys: ['U'], run: 'corners' },
  { group: 'Nesting', label: 'Straighten the frame', keys: ['Shift+U'], press: '#straighten' },

  { group: 'Move and transform', label: 'Move the view, copy or sheet', keys: ['ArrowLeft', 'ArrowUp', 'ArrowDown', 'ArrowRight'], run: 'arrow', repeats: true, all: true },
  { group: 'Move and transform', label: 'The same, ten times as far', keys: ['Shift+ArrowLeft', 'Shift+ArrowUp', 'Shift+ArrowDown', 'Shift+ArrowRight'], run: 'arrow', repeats: true, all: true },
  { group: 'Move and transform', label: 'Apply a transform', keys: ['Enter'], run: 'apply', tip: '#transform-apply' },
  { group: 'Move and transform', label: 'Cancel, or select nothing', keys: ['Escape'], run: 'cancel', tip: '#transform-cancel' },
  { group: 'Move and transform', label: 'Flip across', keys: ['Shift+X'], press: '#flip-h' },
  { group: 'Move and transform', label: 'Flip down', keys: ['Shift+Y'], press: '#flip-v' },
  { group: 'Move and transform', label: 'Undo the move', keys: ['Shift+R'], press: '#transform-reset' },

  { group: 'File', label: 'New', keys: ['Alt+N'], press: '#new' },
  { group: 'File', label: 'Open', keys: ['Mod+O'], press: '#open' },
  { group: 'File', label: 'Add a picture', keys: ['Mod+Shift+O'], press: '#place' },
  { group: 'File', label: 'Save the project', keys: ['Mod+S'], press: '#save-project' },
  { group: 'File', label: 'Save a PNG', keys: ['Mod+Shift+S'], press: '#save-png' },
  { group: 'File', label: 'Export an endless zoom', keys: ['Mod+Shift+E'], press: '#save-loop' },

  { group: 'With the pointer', label: 'Zoom', how: ['Scroll'] },
  { group: 'With the pointer', label: 'Move the view', how: ['Space', 'drag'] },
  { group: 'With the pointer', label: 'Pick a colour while painting', how: ['Alt', 'click'] },
  { group: 'With the pointer', label: 'Straight line from the last stroke', how: ['Shift', 'click'] },
  { group: 'With the pointer', label: 'Set what Clone copies', how: ['Alt', 'click'] },
  { group: 'With the pointer', label: 'Add to the selection', how: ['Shift', 'drag'] },
  { group: 'With the pointer', label: 'Take from the selection', how: ['Alt', 'drag'] },
  { group: 'With the pointer', label: 'Move one frame corner on its own', how: ['Mod', 'drag'] },
  { group: 'With the pointer', label: 'Remove a corner of a polygon', how: ['Alt', 'click'] },
  { group: 'With the pointer', label: 'Resize around the middle', how: ['Alt', 'drag'] },
];

// ---- reading key presses ----------------------------------------------------

const PUNCTUATION = {
  BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'", Comma: ',', Period: '.',
  Backslash: '\\', IntlBackslash: '\\', Minus: '-', Equal: '+', NumpadAdd: '+', NumpadSubtract: '-',
};

/** Shift is only needed to type these on some keyboards, so it is ignored. */
const LOOSE = '?+-';

/**
 * Name the key that was pressed. The character it types comes first, so letters
 * follow the keyboard's own layout. Its position decides when the character is
 * no help: Shift+1 types "!", and other alphabets have no Latin letters.
 */
function keyName({ key, code = '' }) {
  if (key === ' ') return 'Space';
  if (key.length > 1 && key !== 'Dead' && key !== 'Unidentified') return key;
  if (/^[a-z]$/i.test(key)) return key.toUpperCase();
  if (key === '=') return '+';
  if (key && "?+-[];',.\\".includes(key)) return key;
  return /^(?:Digit|Numpad)(\d)$/.exec(code)?.[1] ?? PUNCTUATION[code] ?? /^Key([A-Z])$/.exec(code)?.[1] ?? key;
}

/** Write a key press the way the table does, e.g. 'Mod+Shift+Z'. */
export function comboOf(e) {
  const key = keyName(e);
  // AltGr types characters, and Windows reports it as Ctrl and Alt together.
  const typing = Boolean(e.getModifierState?.('AltGraph'));
  return [
    !typing && (e.ctrlKey || e.metaKey) && 'Mod',
    !typing && e.altKey && 'Alt',
    e.shiftKey && !LOOSE.includes(key) && 'Shift',
    key,
  ].filter(Boolean).join('+');
}

const byCombo = new Map(SHORTCUTS.flatMap((s) => (s.keys ?? []).map((combo) => [combo, s])));

/** The shortcut for a key press, or undefined. */
export const find = (combo) => byCombo.get(combo);

// ---- showing them -----------------------------------------------------------

const NAMES = {
  ArrowLeft: '←', ArrowUp: '↑', ArrowDown: '↓', ArrowRight: '→', Escape: 'Esc', PageUp: 'Page Up', PageDown: 'Page Down',
};
const MAC = { Mod: '⌘', Alt: '⌥', Shift: '⇧', Enter: '↩', Backspace: '⌫', Delete: '⌦' };
const PC = { Mod: 'Ctrl' };

/** Split a combination into keys. The key itself may be a plus sign. */
const parts = (combo) => combo.match(/[^+]+|\+$/g);

export function show(combo, mac = false) {
  const names = parts(combo).map((k) => (mac ? MAC : PC)[k] ?? NAMES[k] ?? k);
  return names.join(mac ? '' : '+');
}

/** What the help sheet prints for a shortcut: one string per key cap. */
export function caps({ keys, how, span, all }, mac = false) {
  if (how) return [how.map((k) => (mac ? MAC : PC)[k] ?? k).join(' + ')];
  const shown = keys.map((k) => show(k, mac));
  if (span) return [`${shown[0]} … ${shown.at(-1)}`];
  if (all) return [shown.map((s, i) => (i ? s.slice(-1) : s)).join(' ')];
  return shown;
}

/** The same in the form screen readers expect from aria-keyshortcuts. */
export const ariaKeys = (keys, mac = false) => keys
  .map((combo) => parts(combo).map((k) => (k === 'Mod' ? (mac ? 'Meta' : 'Control') : k === '+' ? 'Plus' : k)).join('+'))
  .join(' ');
