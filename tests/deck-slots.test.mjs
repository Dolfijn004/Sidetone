// A deck with more keys than the Ajazz must get a sound menu on every key, also
// on the keys that had no sound yet. Only a picker that already has its list may
// be left alone.
import assert from 'node:assert/strict';
import test from 'node:test';

/** Just enough DOM for the Deck page: elements, a select with options, no canvas. */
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

globalThis.document = { createElement: makeElement, getElementById: () => null };
globalThis.window = {
  api: {
    getDeck: async () => null,
    setDeckEnabled: async () => null,
    setDeckControl: async () => null,
    selectDeckSlot: async () => null,
    setDeckImages: async () => {},
    copyDeckReport: async () => '',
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

/** The pickers of one mounted page: which control, and how many sounds it offers. */
function pickers(root) {
  const found = [];
  const walk = (element) => {
    if (element.className === 'deckSlotPick') found.push(element);
    for (const child of element.children) walk(child);
  };
  walk(root);
  return found.map((pick) => ({ control: pick.dataset.control, options: pick.options.length }));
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
  return pickers(root);
}

test('a deck with fifteen keys offers every sound on every key', async () => {
  const slots = Array.from({ length: 36 }, (_, index) => (index < 6 ? `s${index + 1}` : ''));
  const rows = await open(FIFTEEN, slots);

  assert.equal(rows.length, 15, 'every key of the deck has a row');
  assert.deepEqual(
    rows.map((row) => row.control),
    Array.from({ length: 15 }, (_, index) => `key-${index}`),
    'the rows name keys 1 to 15',
  );
  assert.deepEqual(
    rows.filter((row) => row.options !== SOUNDS.length + 1),
    [],
    'every row, with a sound or without, offers the whole library',
  );
});

test('the Ajazz keeps its six screen keys, three side keys and three encoders', async () => {
  const rows = await open(AJAZZ, Array.from({ length: 36 }, () => ''));

  assert.equal(rows.length, 12);
  assert.deepEqual(
    rows.filter((row) => row.options !== SOUNDS.length + 1),
    [],
    'all twelve controls offer the whole library',
  );
});
