// A small fake DOM for mounting the Deck page under node:test.
// Elements record their listeners and can be clicked, typed into or sent keys.

function makeClassList(classes) {
  return {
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
  };
}

const drawCalls = [];
const canvasContext = {
  font: '',
  fillStyle: '',
  strokeStyle: '',
  lineWidth: 1,
  textAlign: '',
  textBaseline: '',
  globalAlpha: 1,
  setTransform() {},
  clearRect() {},
  translate() {},
  rotate() {},
  scale() {},
  fillRect() {},
  strokeRect() {},
  setLineDash() {},
  fillText(text) {
    drawCalls.push(String(text));
  },
  drawImage() {
    drawCalls.push('DRAWIMAGE');
  },
  measureText(text) {
    return { width: String(text).length * 5 };
  },
  createLinearGradient() {
    return { addColorStop() {} };
  },
  getImageData(x, y, width, height) {
    return { data: new Uint8ClampedArray(width * height * 4) };
  },
};

export function makeElement(tag) {
  const classes = new Set();
  const listeners = new Map();
  const element = {
    tagName: tag.toUpperCase(),
    hidden: false,
    disabled: false,
    checked: false,
    value: '',
    text: '',
    tabIndex: 0,
    dataset: {},
    style: {},
    attributes: {},
    children: [],
    parentNode: null,
    listeners,
    classList: makeClassList(classes),
    setAttribute(name, value) {
      element.attributes[name] = String(value);
    },
    getAttribute(name) {
      return element.attributes[name] ?? null;
    },
    removeAttribute(name) {
      delete element.attributes[name];
    },
    addEventListener(type, handler) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(handler);
    },
    removeEventListener(type, handler) {
      const list = listeners.get(type);
      if (!list) return;
      const at = list.indexOf(handler);
      if (at >= 0) list.splice(at, 1);
    },
    append(...items) {
      for (const item of items) {
        if (item && typeof item === 'object') item.parentNode = element;
        element.children.push(item);
      }
    },
    contains(node) {
      let at = node;
      while (at) {
        if (at === element) return true;
        at = at.parentNode;
      }
      return false;
    },
    remove() {
      if (!element.parentNode) return;
      const at = element.parentNode.children.indexOf(element);
      if (at >= 0) element.parentNode.children.splice(at, 1);
      element.parentNode = null;
    },
    focus() {
      if (globalThis.document) globalThis.document.activeElement = element;
    },
    select() {},
    scrollIntoView() {},
    click() {
      return element.dispatch('click');
    },
    dispatch(type, init = {}) {
      const event = {
        type,
        target: element,
        currentTarget: element,
        defaultPrevented: false,
        stopped: false,
        preventDefault() {
          event.defaultPrevented = true;
        },
        stopPropagation() {
          event.stopped = true;
        },
        ...init,
      };
      for (const handler of [...(listeners.get(type) ?? [])]) handler(event);
      return event;
    },
    get firstChild() {
      return element.children[0] ?? null;
    },
    get offsetWidth() {
      return 0;
    },
    get options() {
      return element.children.filter((child) => child.tagName === 'OPTION');
    },
    getContext() {
      return canvasContext;
    },
    toDataURL() {
      return 'data:image/jpeg;base64,AAAA';
    },
  };
  Object.defineProperty(element, 'className', {
    get: () => [...classes].join(' '),
    set(value) {
      classes.clear();
      for (const name of String(value).split(/\s+/)) if (name) classes.add(name);
    },
  });
  Object.defineProperty(element, 'textContent', {
    get: () => element.text,
    set(value) {
      element.text = String(value);
      element.children.length = 0;
    },
  });
  Object.defineProperty(element, 'id', {
    get: () => element.attributes.id ?? '',
    set(value) {
      element.attributes.id = String(value);
    },
  });
  return element;
}

export function walk(root, visit) {
  visit(root);
  for (const child of root.children) {
    if (child && typeof child === 'object') walk(child, visit);
  }
}

export function findAll(root, check) {
  const found = [];
  walk(root, (node) => {
    if (check(node)) found.push(node);
  });
  return found;
}

export function findOne(root, check) {
  return findAll(root, check)[0] ?? null;
}

export function byClass(root, name) {
  return findAll(root, (node) => node.classList?.contains(name));
}

export function byClassOne(root, name) {
  return byClass(root, name)[0] ?? null;
}

/** Installs the fake document and window on globalThis. */
export function installDom({ api = {} } = {}) {
  const docListeners = new Map();
  const winListeners = new Map();
  const timers = [];

  const listen = (store, type, handler) => {
    if (!store.has(type)) store.set(type, []);
    store.get(type).push(handler);
  };
  const unlisten = (store, type, handler) => {
    const list = store.get(type);
    if (!list) return;
    const at = list.indexOf(handler);
    if (at >= 0) list.splice(at, 1);
  };
  const dispatchTo = (store, type, init) => {
    const event = {
      type,
      defaultPrevented: false,
      preventDefault() {
        event.defaultPrevented = true;
      },
      stopPropagation() {},
      ...init,
    };
    for (const handler of [...(store.get(type) ?? [])]) handler(event);
    return event;
  };

  const document = {
    body: makeElement('body'),
    activeElement: null,
    createElement: makeElement,
    getElementById: () => null,
    addEventListener: (type, handler) => listen(docListeners, type, handler),
    removeEventListener: (type, handler) => unlisten(docListeners, type, handler),
    dispatch: (type, init) => dispatchTo(docListeners, type, init),
  };
  const window = {
    api,
    innerWidth: 1200,
    innerHeight: 800,
    timers,
    addEventListener: (type, handler) => listen(winListeners, type, handler),
    removeEventListener: (type, handler) => unlisten(winListeners, type, handler),
    dispatch: (type, init) => dispatchTo(winListeners, type, init),
    setInterval: (callback, ms) => setInterval(callback, ms),
    clearInterval: (timer) => clearInterval(timer),
    setTimeout(callback, ms) {
      timers.push({ callback, ms });
      return timers.length;
    },
    clearTimeout() {},
  };

  globalThis.document = document;
  globalThis.window = window;
  return { document, window, timers, drawCalls };
}

let cachedMount = null;

/** A few sounds and two deck boards shared by the page tests. */
export const SOUNDS = [
  { id: 's1', name: 'Air horn', emoji: '📣', color: '#7c5cff' },
  { id: 's2', name: 'Bruh', emoji: '😐', color: '#7c5cff' },
  { id: 's3', name: 'Yay', emoji: '🎉', color: '#22c55e' },
];

export const MINI = {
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

export const AJAZZ = {
  ...MINI,
  device: { name: 'Ajazz Stream Dock AKP03E', serial: 'AJAZZ1' },
  model: {
    id: 'ajazz-akp03e',
    name: 'Ajazz Stream Dock AKP03E',
    keys: 9,
    displays: 6,
    side: 3,
    encoders: 3,
    cols: 3,
    rows: 2,
    image: { width: 64, rotation: 90, format: 'jpeg' },
  },
  nav: [
    { job: 'prev', kind: 'side', index: 0 },
    { job: 'back', kind: 'side', index: 1 },
    { job: 'next', kind: 'side', index: 2 },
  ],
  side: ['', '', ''],
  encoders: ['', '', ''],
};

/** Mounts the Deck page on a fresh root with a recorded window.api. */
export async function openDeck({
  board,
  sounds = [],
  playing = () => false,
  api = {},
  context = {},
} = {}) {
  drawCalls.length = 0;
  const calls = {};
  const toasts = [];
  const baseApi = {
    getDeck: () => board,
    setDeckEnabled: () => board,
    setDeckControl: () => board,
    selectDeckSlot: () => board,
    setDeckPage: () => board,
    setDeckFolder: () => board,
    setDeckImages: async () => ({}),
    copyDeckReport: async () => '',
    importStreamDockBoard: async () => ({ ok: true, sounds: 0, pages: 0, missing: [] }),
    undoDeck: () => board,
    redoDeck: () => board,
    onDeckState: () => {},
    onDeckAction: () => {},
  };
  const full = {};
  for (const key of new Set([...Object.keys(baseApi), ...Object.keys(api)])) {
    const impl = api[key] ?? baseApi[key];
    if (key === 'onDeckState' || key === 'onDeckAction') {
      full[key] = impl;
      continue;
    }
    full[key] = (...args) => {
      (calls[key] ??= []).push(args);
      try {
        return Promise.resolve(impl(...args));
      } catch (error) {
        return Promise.reject(error);
      }
    };
  }
  const dom = installDom({ api: full });
  if (!cachedMount) cachedMount = await import('../../dist/renderer/deck.js');
  const root = makeElement('div');
  root.className = 'deckPage';
  const panel = cachedMount.mountDeck(root, {
    sounds: () => sounds,
    isPlaying: (id) => playing(id),
    repeat: () => {},
    stop: () => {},
    stopAll: () => {},
    volume: () => 1,
    setVolume: () => {},
    toast: (message, bad) => toasts.push({ message, bad }),
    ...context,
  });
  panel.applyState(board);
  await Promise.resolve();
  return { root, panel, calls, toasts, dom, document: dom.document, window: dom.window };
}
