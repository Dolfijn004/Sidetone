// The board carries every control of the deck once: a key, a plain side key and
// a dial press each get their own tile, named the way the deck layer names them,
// so a click on any of them edits that same control.
import assert from 'node:assert/strict';
import test from 'node:test';

/** Just enough DOM for the Deck page: elements, no canvas and no layout. */
function makeElement(tag) {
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
    classList: { add() {}, remove() {}, toggle() {} },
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

globalThis.document = { createElement: makeElement, getElementById: () => null };
globalThis.window = {
  api: {
    getDeck: async () => null,
    setDeckEnabled: async () => null,
    setDeckControl: async () => null,
    selectDeckSlot: async () => null,
    setDeckImages: async () => {},
    copyDeckReport: async () => '',
    importStreamDockBoard: async () => ({ ok: true, sounds: 0, pages: 0, missing: [] }),
    undoDeck: async () => null,
    redoDeck: async () => null,
    onDeckState: () => {},
    onDeckAction: () => {},
  },
  setInterval: (callback, ms) => setInterval(callback, ms),
  clearInterval: (timer) => clearInterval(timer),
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (timer) => clearTimeout(timer),
  addEventListener() {},
};

const { mountDeck } = await import('../dist/renderer/deck.js');

const SOUNDS = Array.from({ length: 20 }, (_, index) => ({
  id: `s${index + 1}`,
  name: `Sound ${index + 1}`,
  emoji: '🔊',
  color: '#7c5cff',
}));

const AJAZZ = {
  id: 'ajazz-akp03e',
  name: 'Ajazz Stream Dock AKP03E',
  keys: 9,
  displays: 6,
  side: 3,
  encoders: 3,
  cols: 3,
  rows: 2,
  image: { width: 64, rotation: 90, format: 'jpeg' },
};

const FIFTEEN = {
  id: 'mirabox-293',
  name: 'Mirabox Stream Dock 293',
  keys: 15,
  displays: 15,
  side: 0,
  encoders: 0,
  cols: 5,
  rows: 3,
  image: { width: 100, rotation: 180, format: 'jpeg' },
};

function snapshot(model, slots) {
  return {
    enabled: true,
    status: 'connected',
    message: 'ready',
    device: { name: model.name, serial: 'C771C7782A27' },
    model,
    slots,
    side: ['', '', ''],
    encoders: ['', '', ''],
    selected: 0,
    repeatMs: 150,
  };
}

/** The tiles of one mounted page, by the name of the control they stand for. */
function tiles(root) {
  const found = [];
  const walk = (element) => {
    const names = String(element.className || '').split(/\s+/);
    if (names.includes('deckTile') && element.dataset.control) found.push(element.dataset.control);
    for (const child of element.children) walk(child);
  };
  walk(root);
  return found;
}

/** Opens the page with no deck, then hands it the deck the user plugged in. */
async function open(model, slots) {
  const root = makeElement('div');
  const off = { ...snapshot(model, slots), enabled: false, status: 'off', device: null, model: null };
  window.api.getDeck = async () => off;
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
  await Promise.resolve();
  panel.applyState(snapshot(model, slots));
  return tiles(root);
}

test('a deck with fifteen keys draws fifteen keys', async () => {
  const slots = Array.from({ length: 36 }, (_, index) => (index < 6 ? `s${index + 1}` : ''));
  const found = await open(FIFTEEN, slots);

  assert.equal(found.length, 15, 'every key of the deck has a tile');
  assert.deepEqual(
    found,
    Array.from({ length: 15 }, (_, index) => `key-${index}`),
    'the tiles are keys 1 to 15, in order',
  );
});

test('the Ajazz draws its six screen keys, three side keys and three dial presses', async () => {
  const found = await open(AJAZZ, Array.from({ length: 36 }, () => ''));

  assert.equal(found.length, 12);
  assert.deepEqual(found, [
    'key-0',
    'key-1',
    'key-2',
    'key-3',
    'key-4',
    'key-5',
    'side-0',
    'side-1',
    'side-2',
    'encoder-0',
    'encoder-1',
    'encoder-2',
  ]);
});

test('a deck plugged in after the page opened still gets its tiles', async () => {
  const found = await open(AJAZZ, Array.from({ length: 36 }, () => ''));

  assert.equal(found.filter((control) => control.startsWith('key-')).length, 6);
  assert.equal(found.filter((control) => control.startsWith('side-')).length, 3);
  assert.equal(found.filter((control) => control.startsWith('encoder-')).length, 3);
  assert.equal(new Set(found).size, found.length, 'no control is drawn twice');
});
