// The Deck page has to be in the app that is built, not only in the source:
// the sidebar item, the view behind it, and the code that fills the view.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (name) => readFileSync(new URL(`../dist/renderer/${name}`, import.meta.url), 'utf8');

test('the built sidebar carries a Deck item between Sounds and Audio routing', () => {
  const html = read('index.html');
  const sounds = html.indexOf('id="navSounds"');
  const deck = html.indexOf('id="navDeck"');
  const routing = html.indexOf('id="navRouting"');
  assert.ok(sounds > 0, 'Sounds is there');
  assert.ok(deck > sounds && deck < routing, 'Deck sits right after Sounds');
  assert.match(html, /<small class="navSub" id="deckNavState">/, 'the item shows its state');
});

test('the built app has the deck view the item opens', () => {
  const html = read('index.html');
  assert.match(html, /<section class="view deckView" id="deckView" hidden>/);
  assert.match(html, /<div class="deckPage" id="deckPage"><\/div>/, 'the page has a mount point');
  assert.match(html, /id="deckPillText"/, 'the header shows the deck state');
  assert.doesNotMatch(html, /id="deckCard"/, 'the old Settings card is gone');
});

test('the window switches to the deck view and fills it', () => {
  const renderer = read('renderer.js');
  assert.ok(renderer.includes("'deckPage'"), 'the page is mounted on its own element');
  assert.ok(renderer.includes("'navDeck'"), 'the sidebar item is wired');
  assert.ok(renderer.includes("setView('deck')"), 'clicking the item opens the view');
});

test('the deck page lets every control carry a sound', () => {
  const deck = read('deck.js');
  assert.ok(deck.includes('deckMapKeys'), 'the screen keys are drawn in a grid');
  assert.ok(deck.includes('deckMapSide'), 'the plain side keys have their own row');
  assert.ok(deck.includes('deckMapEncoders'), 'the encoder presses have their own row');
  assert.ok(deck.includes('setDeckControl'), 'a pick writes the assignment');
  assert.ok(deck.includes('Remove this assignment'), 'a key can be cleared');
  assert.ok(deck.includes('EMPTY'), 'a key picture is drawn by the app itself');
});

test('the key menu can be searched, and the card says where the deck is', () => {
  const deck = read('deck.js');
  assert.ok(deck.includes('deckMenuSearch'), 'the menu has a find field');
  assert.ok(deck.includes('Find a sound, folder or job'), 'and it says what it does');
  assert.ok(deck.includes('filterMenu'), 'typing narrows the menu');
  assert.ok(deck.includes('deckPath'), 'the card head says which page and folder the deck shows');
  assert.ok(deck.includes('deckFit'), 'a deck with too few keys says so');
  assert.ok(deck.includes('cannot be reached from this deck'), 'in words a user understands');
});

test('the page can copy a deck report for a deck that does not work', () => {
  const deck = read('deck.js');
  assert.ok(deck.includes('Copy deck report'), 'the button is on the page');
  assert.ok(deck.includes('copyDeckReport'), 'and it asks the main process for the report');
  assert.ok(deck.includes('Not supported'), 'an unknown deck gets its own state');
});

test('the page explains the rule for a held control, in Dutch', () => {
  const deck = read('deck.js');
  assert.ok(deck.includes('Vasthouden herhaalt'), 'the rule is on the page');
  assert.ok(deck.includes('ms opnieuw'), 'it names the tempo from deck.json');
  assert.ok(deck.includes('stopt het geluid'), 'it says the second press stops the sound');
});

test('the page turns between the pages of the board', () => {
  const deck = read('deck.js');
  assert.ok(deck.includes('deckPageChips'), 'the page names sit in one bar');
  assert.ok(deck.includes('deckPageChip'), 'one chip per page');
  assert.ok(deck.includes("+ Add page"), 'a page can be added');
  assert.ok(deck.includes('Remove page'), 'a page can be removed');
  assert.ok(deck.includes("'turn'"), 'the bar turns the page');
  assert.ok(deck.includes('delta: -1') || deck.includes('delta: 1'), 'it turns both ways');
  assert.ok(deck.includes("'wheel'"), 'a wheel over the names scrolls through the pages');
  assert.ok(deck.includes('Fixed on the deck'), 'it says the deck has its own navigation');
});

test('the page shows the navigation bar and the folders beside the keys', () => {
  const deck = read('deck.js');
  assert.ok(deck.includes("'Navigation'"), 'the navigation card has a heading');
  assert.ok(deck.includes('deckNavKey'), 'the three presses are buttons');
  assert.ok(deck.includes('setDeckPage({ type: \'nav\''), 'a click sends the same press as the deck');
  assert.ok(deck.includes("'Folders'"), 'the folders have a card');
  assert.ok(deck.includes("'+ New folder'"), 'a folder can be made here');
  assert.ok(deck.includes("'remove'"), 'a folder can be deleted here');
  assert.ok(deck.includes('Its sounds stay in the library'), 'and the page says the sounds stay');
  assert.ok(deck.includes('deckTileNav'), 'the bar is drawn on the deck in front of you');
});

test('the page can bring the Stream Dock board over', () => {
  const deck = read('deck.js');
  assert.ok(deck.includes('Bring over the Stream Dock board'), 'the button is on the page');
  assert.ok(deck.includes('importStreamDockBoard'), 'and it asks the main process');
  assert.ok(deck.includes('No file on this PC'), 'a missing clip is named, not hidden');
});

// ---------------------------------------------------------------- undo line
// The line at the bottom of the window is built by the page, so these tests
// mount the page on a small fake DOM and drive it the way a user does.

/** Just enough DOM for the Deck page: elements, a class list and a key listener. */
function makeElement(tag) {
  const classes = new Set();
  const element = {
    tagName: tag.toUpperCase(),
    className: '',
    hidden: false,
    disabled: false,
    value: '',
    text: '',
    dataset: {},
    style: {},
    attributes: {},
    children: [],
    classList: {
      add(name) {
        classes.add(name);
      },
      remove(name) {
        classes.delete(name);
      },
      toggle(name, on) {
        if (on === undefined ? !classes.has(name) : on) classes.add(name);
        else classes.delete(name);
      },
      contains(name) {
        return classes.has(name);
      },
    },
    setAttribute(name, value) {
      element.attributes[name] = String(value);
    },
    getAttribute(name) {
      return element.attributes[name] ?? null;
    },
    addEventListener() {},
    append(...items) {
      element.children.push(...items);
    },
    focus() {},
    click() {},
    getContext() {
      return null;
    },
    get options() {
      return element.children.filter((child) => child.tagName === 'OPTION');
    },
  };
  Object.defineProperty(element, 'textContent', {
    get: () => element.text,
    set(value) {
      element.text = String(value);
      element.children.length = 0;
    },
  });
  return element;
}

const timers = [];
const keys = [];
const calls = { undo: 0, redo: 0 };

globalThis.document = { createElement: makeElement, getElementById: () => null };
globalThis.window = {
  api: {
    // The board below is handed back once it exists; the page reads it at mount.
    getDeck: async () => BOARD,
    setDeckEnabled: async () => null,
    setDeckControl: async () => null,
    selectDeckSlot: async () => null,
    setDeckPage: async () => null,
    setDeckFolder: async () => null,
    setDeckImages: async () => {},
    copyDeckReport: async () => '',
    importStreamDockBoard: async () => ({ ok: true, sounds: 0, pages: 0, missing: [] }),
    undoDeck: async () => {
      calls.undo += 1;
      return BOARD;
    },
    redoDeck: async () => {
      calls.redo += 1;
      return BOARD;
    },
    onDeckState: () => {},
    onDeckAction: () => {},
  },
  addEventListener(type, handler) {
    if (type === 'keydown') keys.push(handler);
  },
  setInterval: (callback, ms) => setInterval(callback, ms),
  clearInterval: (timer) => clearInterval(timer),
  setTimeout: (callback, ms) => {
    timers.push({ callback, ms });
    return timers.length;
  },
  clearTimeout: () => {},
};

const { mountDeck } = await import('../dist/renderer/deck.js');

const BOARD = {
  enabled: true,
  status: 'connected',
  message: 'ready',
  device: { name: 'Elgato Stream Deck Mini', serial: 'C771C7782A27' },
  model: {
    id: 'elgato-mini',
    name: 'Elgato Stream Deck Mini',
    keys: 6,
    displays: 6,
    side: 0,
    encoders: 0,
    cols: 3,
    rows: 2,
    image: { width: 80, rotation: 0, format: 'jpeg' },
  },
  pages: [{ name: 'Main', keys: ['s1', 's2', '', '', '', ''] }],
  page: 0,
  folders: [],
  openFolder: '',
  slots: ['s1', 's2', '', '', '', ''],
  soundKeys: 6,
  nav: [],
  side: [],
  encoders: [],
  selected: 0,
  repeatMs: 150,
  undo: null,
  redo: null,
  last: null,
};

const SOUNDS = [
  { id: 's1', name: 'Air horn', emoji: '📣', color: '#7c5cff' },
  { id: 's2', name: 'Bruh', emoji: '😐', color: '#7c5cff' },
];

/** Mounts the page and hands it one board. */
function open(last) {
  // Only the page mounted last answers a key, as in the app.
  keys.length = 0;
  const root = makeElement('div');
  root.className = 'deckPage';
  const panel = mountDeck(root, {
    sounds: () => SOUNDS,
    isPlaying: () => false,
    repeat: () => {},
    stop: () => {},
    stopAll: () => {},
    volume: () => 1,
    setVolume: () => {},
    toast: () => {},
  });
  panel.applyState({ ...BOARD, last });
  return { root, panel };
}

/** The undo line of a mounted page. */
function bar(root) {
  const found = [];
  const walk = (element) => {
    if (element.className === 'deckUndoBar') found.push(element);
    for (const child of element.children) walk(child);
  };
  walk(root);
  return found[0];
}

function press(event) {
  for (const handler of keys) handler({ preventDefault() {}, ...event });
}

test('the built page carries the undo line and its styles', () => {
  const deck = read('deck.js');
  assert.ok(deck.includes('deckUndoBar'), 'the line is built');
  assert.ok(deck.includes('deckUndoText'), 'it has one line of text');
  assert.ok(deck.includes('deckUndoClose'), 'it can be closed');
  assert.ok(deck.includes('deckUndoOpen'), 'the page makes room for it');
  assert.ok(deck.includes('undoDeck'), 'it asks the main process for an undo');
  assert.ok(deck.includes('redoDeck'), 'and for a redo');
  const css = read('styles.css');
  assert.ok(css.includes('.deckUndoBar'), 'the line has its own styles');
  assert.ok(css.includes('.deckPage.deckUndoOpen'), 'the page keeps the line off the keys');
});

test('a change shows the line with Undo', () => {
  const { root } = open({ label: "Page 'Taunts' deleted", kind: 'change', seq: 1 });
  const line = bar(root);
  assert.ok(line, 'the line is on the page');
  assert.equal(line.hidden, false, 'it is visible');
  const text = line.children.find((child) => child.className === 'deckUndoText');
  assert.equal(text.textContent, "Page 'Taunts' deleted · Undo");
  const [undoGo, redoGo] = line.children.filter((child) => child.className.includes('deckUndoGo'));
  assert.equal(undoGo.hidden, false, 'Undo is offered');
  assert.equal(redoGo.hidden, true, 'Redo is not');
  assert.ok(root.classList.contains('deckUndoOpen'), 'the page made room for the line');
});

test('an undo shows the line with Redo', () => {
  const { root, panel } = open({ label: "Page 'Taunts' deleted", kind: 'change', seq: 1 });
  panel.applyState({ ...BOARD, last: { label: "Page 'Taunts' deleted", kind: 'undo', seq: 2 } });
  const line = bar(root);
  const text = line.children.find((child) => child.className === 'deckUndoText');
  assert.ok(text.textContent.startsWith('Undone:'), `the line says what came back: ${text.textContent}`);
  const [undoGo, redoGo] = line.children.filter((child) => child.className.includes('deckUndoGo'));
  assert.equal(undoGo.hidden, true, 'Undo is not offered twice');
  assert.equal(redoGo.hidden, false, 'Redo is offered');
});

test('the line goes away by itself after eight seconds', () => {
  const { root } = open({ label: "Page 'Taunts' deleted", kind: 'change', seq: 1 });
  const line = bar(root);
  const hide = timers.filter((timer) => timer.ms === 8000).pop();
  assert.ok(hide, 'the page set a timer for the line');
  hide.callback();
  assert.equal(line.hidden, true, 'the line is gone');
  assert.equal(root.classList.contains('deckUndoOpen'), false, 'and the page has its room back');
});

test('Escape closes the line without undoing', () => {
  const { root } = open({ label: "Page 'Taunts' deleted", kind: 'change', seq: 1 });
  const before = calls.undo;
  press({ key: 'Escape' });
  assert.equal(bar(root).hidden, true, 'the line is gone');
  assert.equal(calls.undo, before, 'nothing was undone');
});

test('Ctrl+Z asks for an undo and Ctrl+Shift+Z for a redo', () => {
  open({ label: "Page 'Taunts' deleted", kind: 'change', seq: 1 });
  const undoBefore = calls.undo;
  const redoBefore = calls.redo;
  press({ key: 'z', ctrlKey: true });
  assert.equal(calls.undo, undoBefore + 1, 'Ctrl+Z undoes');
  press({ key: 'z', ctrlKey: true, shiftKey: true });
  assert.equal(calls.redo, redoBefore + 1, 'Ctrl+Shift+Z redoes');
});

test('Ctrl+Z inside a name field is left to the field', () => {
  open({ label: "Page 'Taunts' deleted", kind: 'change', seq: 1 });
  const before = calls.undo;
  press({ key: 'z', ctrlKey: true, target: { tagName: 'INPUT' } });
  assert.equal(calls.undo, before, 'the field keeps its own undo');
});
