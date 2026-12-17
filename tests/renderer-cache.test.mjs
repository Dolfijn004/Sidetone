// Renderer cache and undo-toast behavior with a small fake DOM and API.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';

function makeElement(tag = 'div') {
  const classes = new Set();
  const listeners = new Map();
  const element = {
    tagName: tag.toUpperCase(),
    hidden: false,
    disabled: false,
    checked: false,
    value: '',
    textContent: '',
    title: '',
    open: false,
    inert: false,
    scrollTop: 0,
    scrollWidth: 0,
    clientWidth: 0,
    selectedOptions: [],
    dataset: {},
    style: {},
    attributes: {},
    children: [],
    parentNode: null,
    classList: {
      add(...names) {
        for (const name of names) classes.add(name);
      },
      remove(...names) {
        for (const name of names) classes.delete(name);
      },
      toggle(name, on) {
        if (on === undefined ? !classes.has(name) : on) classes.add(name);
        else classes.delete(name);
      },
      contains(name) {
        return classes.has(name);
      },
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener() {},
    click() {
      for (const fn of listeners.get('click') ?? []) {
        fn({ target: element, currentTarget: element, preventDefault() {}, stopPropagation() {} });
      }
    },
    setAttribute(name, value) {
      element.attributes[name] = String(value);
    },
    getAttribute(name) {
      return element.attributes[name] ?? null;
    },
    removeAttribute(name) {
      delete element.attributes[name];
    },
    append(...items) {
      for (const item of items) {
        if (item && typeof item === 'object') {
          item.parentNode = element;
          element.children.push(item);
        }
      }
    },
    replaceChildren(...items) {
      for (const child of element.children) child.parentNode = null;
      element.children.length = 0;
      element.append(...items);
    },
    remove() {
      if (!element.parentNode) return;
      const at = element.parentNode.children.indexOf(element);
      if (at >= 0) element.parentNode.children.splice(at, 1);
      element.parentNode = null;
    },
    contains(node) {
      let at = node;
      while (at) {
        if (at === element) return true;
        at = at.parentNode;
      }
      return false;
    },
    querySelector(selector) {
      return element.querySelectorAll(selector)[0] ?? null;
    },
    querySelectorAll(selector) {
      const found = [];
      const matches = (node, part) =>
        part.startsWith('.') &&
        part
          .slice(1)
          .split('.')
          .every((name) => node.classList?.contains(name));
      const selectors = selector.split(',').map((part) => part.trim());
      const walk = (node) => {
        for (const child of node.children ?? []) {
          if (selectors.some((part) => matches(child, part))) found.push(child);
          walk(child);
        }
      };
      walk(element);
      return found;
    },
    closest() {
      return null;
    },
    focus() {},
    blur() {},
    select() {},
    showModal() {
      element.open = true;
    },
    close() {
      element.open = false;
    },
    getBoundingClientRect() {
      return { left: 0, top: 0, width: 0, height: 0 };
    },
    scrollIntoView() {},
    getContext() {
      return null;
    },
    toDataURL() {
      return '';
    },
  };
  Object.defineProperty(element, 'className', {
    get: () => [...classes].join(' '),
    set(value) {
      classes.clear();
      for (const name of String(value).split(/\s+/)) if (name) classes.add(name);
    },
  });
  return element;
}

const elements = new Map();
const appShellEl = makeElement('div');
const documentMock = {
  activeElement: null,
  body: makeElement('body'),
  createElement: (tag) => makeElement(tag),
  createDocumentFragment: () => makeElement('#fragment'),
  getElementById(id) {
    if (!elements.has(id)) elements.set(id, makeElement('div'));
    return elements.get(id);
  },
  querySelector: (selector) => (selector === '.appShell' ? appShellEl : null),
  querySelectorAll: () => [],
  addEventListener() {},
  removeEventListener() {},
};
const windowMock = {
  api: {
    platform: 'win32',
    readCover: async () => '',
    importLibraryPack: async () => ({ created: [], skipped: 0, collections: [] }),
  },
  addEventListener() {},
  removeEventListener() {},
  setTimeout: () => 0,
  clearTimeout() {},
  setInterval: () => 0,
  clearInterval() {},
  requestAnimationFrame: () => 0,
  cancelAnimationFrame() {},
  innerWidth: 1200,
  innerHeight: 800,
};
const previousGlobals = new Map();
for (const [name, value] of [
  ['window', windowMock],
  ['document', documentMock],
  ['navigator', { mediaDevices: { enumerateDevices: async () => [] } }],
]) {
  previousGlobals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
}

after(() => {
  for (const [name, descriptor] of previousGlobals) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else delete globalThis[name];
  }
});

const core = await import('../dist/renderer/renderer-core.js');
const editor = await import('../dist/renderer/renderer-editor.js');
const selection = await import('../dist/renderer/renderer-selection.js');
const sharing = await import('../dist/renderer/renderer-sharing.js');

test('loadCover does not cache a cover that arrives after a cache clear', async () => {
  core.clearLibraryCaches();
  let resolveRead;
  windowMock.api.readCover = (file) =>
    new Promise((resolve) => {
      resolveRead = () => resolve(`data:image/png;base64,old-${file}`);
    });

  const pending = core.loadCover('cover-race.png');
  assert.equal(typeof resolveRead, 'function', 'the cover read is waiting');
  core.clearLibraryCaches();
  resolveRead();
  assert.equal(await pending, 'data:image/png;base64,old-cover-race.png');
  assert.equal(core.coverCache.has('cover-race.png'), false, 'the stale cover stays out of the cache');

  windowMock.api.readCover = async (file) => `data:image/png;base64,fresh-${file}`;
  assert.equal(await core.loadCover('cover-race.png'), 'data:image/png;base64,fresh-cover-race.png');
  assert.equal(core.coverCache.get('cover-race.png'), 'data:image/png;base64,fresh-cover-race.png');
  core.clearLibraryCaches();
});

test('a restore removes old undo toasts', async () => {
  core.toastsEl.replaceChildren();
  core.state.lib.sounds = [];
  core.state.lib.scenes = [];
  core.state.scene = 'all';
  core.state.query = '';
  core.state.editing = null;
  const before = core.undoState.generation;
  core.toast('Deleted “Old horn”', false, { label: 'Undo', run() {} });
  core.toast('Saved');

  assert.equal(core.toastsEl.children.length, 2);
  assert.ok(core.toastsEl.children[0].querySelector('.toastAction'), 'the delete toast has an Undo button');

  await sharing.applyRestoredLibrary({ library: core.state.lib, hotkeyFailures: [] });

  assert.equal(core.undoState.generation, before + 1);
  assert.equal(core.toastsEl.children.length, 1, 'only the undo toast is removed');
  assert.equal(core.toastsEl.children[0].querySelector('.toastAction'), null, 'the plain toast stays');
  assert.equal(core.toastsEl.children[0].children[0].textContent, 'Saved');
});

test('an undo from before a restore cannot run after it', async () => {
  core.toastsEl.replaceChildren();
  core.state.lib.sounds = [];
  core.state.lib.scenes = [];
  core.state.scene = 'all';
  core.state.query = '';
  core.state.editing = null;
  let undoCalls = 0;
  windowMock.api.undoDelete = async () => {
    undoCalls += 1;
    return { restored: [], hotkeyFailures: [] };
  };
  windowMock.api.deleteSound = async () => ({ token: 'old-token', hotkeyFailures: [] });

  await editor.deleteSound({ id: 'old-1', name: 'Old horn' });
  const undoButton = core.toastsEl.children[0]?.querySelector('.toastAction');
  assert.ok(undoButton, 'the delete toast has an Undo button');
  core.invalidateUndoToasts();
  undoButton.click();
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(undoCalls, 0, 'the old undo never reaches the backend');
  assert.match(core.toastsEl.children[0].children[0].textContent, /no longer be undone/);
  core.toastsEl.replaceChildren();
});

test('a bulk undo from before a restore cannot run after it', async () => {
  core.toastsEl.replaceChildren();
  core.state.lib.sounds = [
    { id: 'old-1', name: 'Old horn' },
    { id: 'old-2', name: 'Old bell' },
  ];
  core.state.selected = new Set(['old-1', 'old-2']);
  core.state.selecting = true;
  core.state.editing = null;
  let undoCalls = 0;
  windowMock.api.undoDelete = async () => {
    undoCalls += 1;
    return { restored: [], hotkeyFailures: [] };
  };
  windowMock.api.deleteSounds = async () => ({ token: 'bulk-token', hotkeyFailures: [] });

  await selection.deleteSelected();
  const undoButton = core.toastsEl.children[0]?.querySelector('.toastAction');
  assert.ok(undoButton, 'the bulk delete toast has an Undo button');
  core.invalidateUndoToasts();
  undoButton.click();
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(undoCalls, 0, 'the old bulk undo never reaches the backend');
  assert.match(core.toastsEl.children[0].children[0].textContent, /no longer be undone/);
  core.toastsEl.replaceChildren();
  core.state.selected.clear();
  core.state.selecting = false;
});

test('a pack import clears the cover cache before renderAll', async () => {
  core.clearLibraryCaches();
  core.state.lib.sounds = [];
  core.state.lib.scenes = [];
  core.state.scene = 'all';
  core.state.query = '';
  core.state.editing = null;
  core.state.pack = {
    path: 'C:\\packs\\funny.sbpack',
    name: 'funny.sbpack',
    exportedAt: '2026-12-17T12:00:00.000Z',
    soundCount: 1,
    collections: [],
    bytes: 10,
  };
  const coverName = 'cover-0123456789ab.png';
  core.coverCache.set(coverName, 'data:image/png;base64,old');
  const importCalls = [];
  const readCovers = [];
  windowMock.api.importLibraryPack = async (filePath, target) => {
    importCalls.push({ filePath, target });
    return {
      created: [
        {
          id: 'imported-1',
          name: 'Imported horn',
          emoji: '📣',
          color: '#22b8cf',
          file: 'imported.wav',
          scene: '',
          hotkey: '',
          artist: '',
          album: '',
          cover: coverName,
          duration: 1,
          favorite: false,
          order: 0,
          volume: 1,
          output: 'both',
          playback: 'overlap',
          toggle: true,
          trimStart: 0,
          trimEnd: 1,
          loop: false,
          createdAt: 1700000000000,
          plays: 0,
          speed: 1,
          normalize: false,
          fadeIn: 0,
          fadeOut: 0,
        },
      ],
      skipped: 0,
      collections: [],
    };
  };
  windowMock.api.readCover = async (file) => {
    readCovers.push(file);
    return 'data:image/png;base64,new';
  };

  await sharing.runPackImport();
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(importCalls.length, 1);
  assert.equal(importCalls[0].filePath, 'C:\\packs\\funny.sbpack');
  assert.deepEqual(importCalls[0].target, { mode: 'main' });
  assert.deepEqual(core.state.lib.sounds.map((sound) => sound.id), ['imported-1']);
  assert.ok(readCovers.includes(coverName), 'renderAll loaded the cover from disk again');
  assert.equal(core.coverCache.get(coverName), 'data:image/png;base64,new');
  assert.equal(core.state.pack, null, 'the import panel closed');
  core.toastsEl.replaceChildren();
  core.clearLibraryCaches();
  core.state.lib.sounds = [];
});
