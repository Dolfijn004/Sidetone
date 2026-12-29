// A small fake DOM for driving the Sounds page modules under node:test.
// Elements keep their attributes, children and listeners, and support the
// simple selectors the page code uses.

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

function matchesPart(element, part) {
  let rest = part;
  const tag = /^[a-zA-Z][a-zA-Z0-9-]*/.exec(rest);
  if (tag) {
    if (element.tagName !== tag[0].toUpperCase()) return false;
    rest = rest.slice(tag[0].length);
  }
  while (rest.length) {
    if (rest[0] === '.') {
      const match = /^\.([A-Za-z0-9_-]+)/.exec(rest);
      if (!match || !element.classList.contains(match[1])) return false;
      rest = rest.slice(match[0].length);
    } else if (rest[0] === '#') {
      const match = /^#([A-Za-z0-9_-]+)/.exec(rest);
      if (!match || element.id !== match[1]) return false;
      rest = rest.slice(match[0].length);
    } else if (rest[0] === '[') {
      const match = /^\[([A-Za-z0-9_-]+)(?:=["']?([^\]"']*)["']?)?\]/.exec(rest);
      if (!match) return false;
      rest = rest.slice(match[0].length);
      const value = element.getAttribute(match[1]);
      if (match[2] !== undefined) {
        if (value !== match[2]) return false;
      } else if (value === null) return false;
    } else {
      return false;
    }
  }
  return true;
}

function matchesSelector(element, selector) {
  for (const raw of selector.split(',')) {
    const parts = raw.trim().split(/\s+/).filter(Boolean);
    if (!parts.length) continue;
    if (!matchesPart(element, parts[parts.length - 1])) continue;
    let ancestor = element.parentNode;
    let ok = true;
    for (let index = parts.length - 2; index >= 0; index -= 1) {
      let found = false;
      while (ancestor) {
        if (ancestor.classList && matchesPart(ancestor, parts[index])) {
          found = true;
          ancestor = ancestor.parentNode;
          break;
        }
        ancestor = ancestor.parentNode;
      }
      if (!found) {
        ok = false;
        break;
      }
    }
    if (ok) return true;
  }
  return false;
}

export function makeElement(tag = 'div') {
  const classes = new Set();
  const listeners = new Map();
  const attributes = {};
  const element = {
    tagName: tag.toUpperCase(),
    isFragment: tag === '#fragment',
    hidden: false,
    disabled: false,
    checked: false,
    value: '',
    open: false,
    inert: false,
    scrollTop: 0,
    scrollWidth: 0,
    clientWidth: 0,
    offsetHeight: 0,
    selectedOptions: [],
    dataset: {},
    style: {},
    attributes,
    children: [],
    parentNode: null,
    classList: makeClassList(classes),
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
    click() {
      return element.dispatch('click');
    },
    setAttribute(name, value) {
      attributes[name] = String(value);
    },
    getAttribute(name) {
      return name in attributes ? attributes[name] : null;
    },
    removeAttribute(name) {
      delete attributes[name];
    },
    hasAttribute(name) {
      return name in attributes;
    },
    append(...items) {
      for (const item of items) {
        if (!item || typeof item !== 'object') continue;
        if (item.isFragment) {
          for (const child of [...item.children]) element.appendNode(child);
          item.children.length = 0;
        } else {
          element.appendNode(item);
        }
      }
    },
    appendNode(item) {
      if (item.parentNode) {
        const siblings = item.parentNode.children;
        const at = siblings.indexOf(item);
        if (at >= 0) siblings.splice(at, 1);
      }
      item.parentNode = element;
      element.children.push(item);
    },
    insertBefore(item, reference) {
      if (item.parentNode) {
        const siblings = item.parentNode.children;
        const at = siblings.indexOf(item);
        if (at >= 0) siblings.splice(at, 1);
      }
      const at = reference ? element.children.indexOf(reference) : -1;
      if (at < 0) {
        item.parentNode = element;
        element.children.push(item);
        return item;
      }
      item.parentNode = element;
      element.children.splice(at, 0, item);
      return item;
    },
    replaceChildren(...items) {
      for (const child of element.children) child.parentNode = null;
      element.children.length = 0;
      element.append(...items);
    },
    replaceWith(...items) {
      const parent = element.parentNode;
      if (!parent) return;
      const at = parent.children.indexOf(element);
      if (at < 0) return;
      parent.children.splice(at, 1, ...items);
      for (const item of items) item.parentNode = parent;
      element.parentNode = null;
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
    matches(selector) {
      return matchesSelector(element, selector);
    },
    closest(selector) {
      let at = element;
      while (at) {
        if (at.classList && matchesSelector(at, selector)) return at;
        at = at.parentNode;
      }
      return null;
    },
    querySelector(selector) {
      return element.querySelectorAll(selector)[0] ?? null;
    },
    querySelectorAll(selector) {
      const found = [];
      const walk = (node) => {
        for (const child of node.children ?? []) {
          if (child.classList && matchesSelector(child, selector)) found.push(child);
          walk(child);
        }
      };
      walk(element);
      return found;
    },
    focus() {
      if (globalThis.document) globalThis.document.activeElement = element;
    },
    blur() {
      if (globalThis.document && globalThis.document.activeElement === element) {
        globalThis.document.activeElement = null;
      }
    },
    select() {},
    showModal() {
      element.open = true;
    },
    close() {
      element.open = false;
    },
    getBoundingClientRect() {
      return { left: 760, top: 30, right: 946, bottom: 64, width: 186, height: 34 };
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
  Object.defineProperty(element, 'id', {
    get: () => attributes.id ?? '',
    set(value) {
      attributes.id = String(value);
    },
  });
  Object.defineProperty(element, 'title', {
    get: () => attributes.title ?? '',
    set(value) {
      attributes.title = String(value);
    },
  });
  Object.defineProperty(element, 'textContent', {
    get() {
      if (element.children.length) return element.children.map((child) => child.textContent ?? '').join('');
      return element._text ?? '';
    },
    set(value) {
      element._text = String(value);
      for (const child of element.children) child.parentNode = null;
      element.children.length = 0;
    },
  });
  return element;
}

/** Installs fake window/document globals; boot stays waiting on getLibrary. */
export function installAppDom({ api = {} } = {}) {
  const elements = new Map();
  const docListeners = new Map();
  const winListeners = new Map();
  const appShell = makeElement('div');
  appShell.className = 'appShell';
  const body = makeElement('body');
  const head = makeElement('head');
  const documentElement = makeElement('html');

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
      target: init.target ?? body,
      currentTarget: init.target ?? body,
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
    for (const handler of [...(store.get(type) ?? [])]) handler(event);
    return event;
  };

  const documentMock = {
    body,
    head,
    documentElement,
    activeElement: null,
    hasFocus: () => true,
    createElement: (tag) => makeElement(tag),
    createDocumentFragment: () => makeElement('#fragment'),
    getElementById(id) {
      if (!elements.has(id)) {
        const element = makeElement('div');
        element.id = id;
        elements.set(id, element);
      }
      return elements.get(id);
    },
    querySelector(selector) {
      if (selector === '.appShell') return appShell;
      return body.querySelector(selector);
    },
    querySelectorAll(selector) {
      return body.querySelectorAll(selector);
    },
    addEventListener: (type, handler) => listen(docListeners, type, handler),
    removeEventListener: (type, handler) => unlisten(docListeners, type, handler),
    dispatch: (type, init) => dispatchTo(docListeners, type, init),
  };

  const baseApi = {
    platform: 'win32',
    getLibrary: () => new Promise(() => {}),
    readCover: async () => '',
    onStopAll() {},
    onUpdateState() {},
    onTrigger() {},
    onRecordToggle() {},
    onLinkStatus() {},
    onCableState() {},
    onFolderImport() {},
    onSoundsImported() {},
    onSettingsChanged() {},
    windowMinimize: async () => {},
    windowToggleMaximize: async () => false,
    windowClose: async () => {},
    isWindowMaximized: async () => false,
    onWindowMaximized() {},
    emitExtensionSignal: async () => ({ ok: true, delivered: 0 }),
    saveExtensionChoice: async () => ({
      ok: false,
      error: {
        state: 'error',
        code: 'EXTENSION_NOT_FOUND',
        message: 'Extension is not installed.',
        recoverable: true,
      },
    }),
    testExtensionSignal: async () => ({
      ok: false,
      error: {
        state: 'error',
        code: 'EXTENSION_NOT_FOUND',
        message: 'No extension.',
        recoverable: true,
      },
    }),
  };
  const fullApi = { ...baseApi, ...api };

  const storage = new Map();
  const localStorageMock = {
    getItem(key) {
      return storage.has(String(key)) ? storage.get(String(key)) : null;
    },
    setItem(key, value) {
      storage.set(String(key), String(value));
    },
    removeItem(key) {
      storage.delete(String(key));
    },
    clear() {
      storage.clear();
    },
    key(index) {
      return [...storage.keys()][index] ?? null;
    },
    get length() {
      return storage.size;
    },
  };

  const windowMock = {
    api: fullApi,
    localStorage: localStorageMock,
    innerWidth: 1200,
    innerHeight: 800,
    addEventListener(type, handler) {
      listen(winListeners, type, handler);
    },
    removeEventListener(type, handler) {
      unlisten(winListeners, type, handler);
    },
    dispatch(type, init = {}) {
      return dispatchTo(winListeners, type, init);
    },
    setTimeout: () => 0,
    clearTimeout() {},
    setInterval: () => 0,
    clearInterval() {},
    requestAnimationFrame: () => 0,
    cancelAnimationFrame() {},
  };

  const previous = new Map();
  for (const [name, value] of [
    ['window', windowMock],
    ['document', documentMock],
    [
      'navigator',
      {
        mediaDevices: {
          enumerateDevices: async () => [],
          addEventListener() {},
          removeEventListener() {},
        },
      },
    ],
  ]) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  }

  return {
    document: documentMock,
    window: windowMock,
    api: fullApi,
    body,
    elements,
    localStorage: localStorageMock,
    get: (id) => documentMock.getElementById(id),
  };
}
