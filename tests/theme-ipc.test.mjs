// Theme IPC and preload: list, active selection, choosing and fallback.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import test, { after } from 'node:test';

const require = createRequire(import.meta.url);

const CORE = {
  '--bg': '#101418',
  '--sidebar': '#151a20',
  '--surface': '#1b222a',
  '--surface-2': '#242c36',
  '--surface-3': '#303a47',
  '--text': '#eef2f7',
  '--muted': '#9aa7b8',
  '--line': '#3a4655',
  '--accent': '#d97757',
  '--accent-soft': '#35201a',
  '--accent-text': '#ffb199',
  '--danger': '#ff6b81',
  '--danger-soft': '#331820',
  '--ok': '#4fd1a5',
  '--ok-soft': '#122b24',
  '--warn': '#ffc453',
};

function themeDoc(overrides = {}) {
  const { tokens, ...rest } = overrides;
  return {
    format: 'sidetone-theme',
    version: 1,
    name: 'Sunset',
    description: 'Warm dark colours.',
    base: 'dark',
    ...rest,
    tokens: { ...CORE, ...(tokens ?? {}) },
  };
}

const OCEAN = themeDoc({
  name: 'Ocean Breeze',
  description: 'Cool light colours.',
  base: 'light',
  tokens: {
    '--bg': '#e8f4ff',
    '--surface': '#ffffff',
    '--accent': '#0077cc',
    '--ok': '#0f7045',
    '--text': '#142033',
  },
});

const SUNSET = themeDoc({
  name: 'Sunset',
  description: 'Warm dark colours.',
  base: 'dark',
  tokens: {
    '--bg': 'rgb(16, 20, 24)',
    '--surface': '#1b222a',
    '--accent': '#d97757',
    '--ok': '#4fd1a5',
    '--text': '#eef2f7',
  },
});

const roots = [];
let userData = '';
let documents = '';
const handlers = new Map();
const invoked = [];
const exposed = {};

const electronMock = {
  app: {
    getPath(name) {
      if (name === 'userData') return userData;
      if (name === 'documents') return documents;
      if (name === 'temp') return os.tmpdir();
      return userData;
    },
    getVersion: () => '1.3.0',
    getAppPath: () => process.cwd(),
    isPackaged: false,
  },
  ipcMain: {
    handle(channel, handler) {
      if (handlers.has(channel)) throw new Error(`duplicate handler: ${channel}`);
      handlers.set(channel, handler);
    },
    on(channel, handler) {
      if (handlers.has(channel)) throw new Error(`duplicate handler: ${channel}`);
      handlers.set(channel, handler);
    },
  },
  ipcRenderer: {
    invoke(channel, ...args) {
      invoked.push([channel, ...args]);
      return Promise.resolve({ channel, args });
    },
    sendSync() {
      return { id: 'dark', css: ':root {}' };
    },
    on() {},
    removeListener() {},
  },
  contextBridge: {
    exposeInMainWorld(name, api) {
      exposed[name] = api;
    },
  },
  webUtils: { getPathForFile: () => '' },
};

const electronEntry = require.resolve('electron');
require.cache[electronEntry] = {
  id: electronEntry,
  filename: electronEntry,
  loaded: true,
  children: [],
  paths: [],
  exports: electronMock,
};

const { createThemeService } = require('../dist/electron/theme-service.js');
const { registerThemeIpc } = require('../dist/electron/ipc-themes.js');
const { isThemeAvailable, activeThemeBackground } = require('../dist/electron/theme-selection.js');
const { normalizeLibrary } = require('../dist/electron/library-state.js');
const { defaultSettings } = require('../dist/src/shared/helpers.js');
const { getLibrary, loadLibrary, logPath, setLibrary } = require('../dist/electron/ipc-library-store.js');
require('../dist/electron/preload.js');

after(() => {
  for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
});

function tempRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sidetone-theme-ipc-'));
  roots.push(root);
  return root;
}

async function writeThemeFile(dir, id, doc) {
  await fsp.mkdir(dir, { recursive: true });
  await fsp.writeFile(path.join(dir, `${id}.sbtheme`), JSON.stringify(doc), 'utf8');
}

async function setup({ themes = [['user-ocean', OCEAN], ['user-sunset', SUNSET]], settings = {} } = {}) {
  const root = tempRoot();
  userData = path.join(root, 'userData');
  documents = path.join(root, 'documents');
  await fsp.mkdir(path.join(userData, 'themes'), { recursive: true });
  for (const [id, doc] of themes) await writeThemeFile(path.join(userData, 'themes'), id, doc);
  const logs = [];
  const service = createThemeService({ userData, log: (line) => logs.push(line) });
  await service.start();
  const library = {
    version: 1,
    sounds: [],
    scenes: [],
    tags: [],
    settings: { ...defaultSettings(), ...settings },
  };
  return { root, userData, documents, logs, service, library };
}

function attach({ service, library, logs }, { persistError = null } = {}) {
  handlers.clear();
  const persistCalls = [];
  const windowThemes = [];
  registerThemeIpc({
    service,
    getLibrary: () => library,
    persist: async (register = false) => {
      persistCalls.push(register);
      if (persistError) throw persistError;
      return [];
    },
    setWindowTheme: (themeId) => windowThemes.push(themeId),
    log: (message) => logs.push(message),
  });
  return {
    persistCalls,
    windowThemes,
    invoke(channel, ...args) {
      const handler = handlers.get(channel);
      assert.ok(handler, `handler registered: ${channel}`);
      return Promise.resolve(handler({ sender: {} }, ...args));
    },
    initial() {
      const handler = handlers.get('theme:initial');
      assert.ok(handler, 'theme:initial handler registered');
      const event = {};
      handler(event);
      return event.returnValue;
    },
  };
}

test('themes:list returns Dark, Light and the loaded custom themes with card data', async () => {
  const { invoke } = attach(await setup());
  const list = await invoke('themes:list');
  assert.deepEqual(
    list.map((theme) => theme.id),
    ['dark', 'light', 'user-ocean', 'user-sunset'],
  );
  assert.deepEqual(
    list.map((theme) => theme.source),
    ['built-in', 'built-in', 'user', 'user'],
  );
  const ocean = list[2];
  assert.equal(ocean.name, 'Ocean Breeze');
  assert.equal(ocean.description, 'Cool light colours.');
  assert.equal(ocean.base, 'light');
  assert.deepEqual(Object.keys(ocean).sort(), ['base', 'description', 'id', 'name', 'source', 'swatches']);
  assert.deepEqual(ocean.swatches, {
    '--bg': '#e8f4ff',
    '--surface': '#ffffff',
    '--accent': '#0077cc',
    '--ok': '#0f7045',
    '--text': '#142033',
  });
  assert.equal(ocean.tokens, undefined, 'the card list stays small and has no full token set');
  const sunset = list[3];
  assert.equal(sunset.name, 'Sunset');
  assert.equal(sunset.description, 'Warm dark colours.');
  assert.equal(sunset.swatches['--bg'], 'rgb(16, 20, 24)');
  assert.equal(list[0].name, 'Dark');
  assert.equal(list[1].name, 'Light');
});

test('themes:list has only Dark and Light when there are no custom themes', async () => {
  const { invoke } = attach(await setup({ themes: [] }));
  const list = await invoke('themes:list');
  assert.deepEqual(list.map((theme) => theme.id), ['dark', 'light']);
});

test('getActive and theme:initial use the custom theme payload; setActive saves and applies it', async () => {
  const env = await setup();
  const ipc = attach(env);
  const initialDark = await ipc.invoke('themes:getActive');
  assert.equal(initialDark.id, 'dark');
  assert.match(initialDark.css, /color-scheme: dark;/);
  assert.match(initialDark.css, /--bg: #0b0d12;/);
  assert.deepEqual(ipc.initial(), initialDark);

  const ocean = await ipc.invoke('themes:setActive', 'user-ocean');
  assert.equal(ocean.id, 'user-ocean');
  assert.match(ocean.css, /color-scheme: light;/);
  assert.match(ocean.css, /--bg: #e8f4ff;/);
  assert.match(ocean.css, /--accent: #0077cc;/);
  assert.match(ocean.css, /--deck-panel: #f7f9fd;/, 'missing tokens inherit from the Light base');
  assert.match(ocean.css, /--font-ui:/);
  assert.equal(env.library.settings.themeId, 'user-ocean');
  assert.deepEqual(ipc.persistCalls, [false]);
  assert.deepEqual(ipc.windowThemes, ['user-ocean']);
  assert.deepEqual(ipc.initial(), ocean);
  assert.deepEqual(await ipc.invoke('themes:getActive'), ocean);

  const again = await ipc.invoke('themes:setActive', 'user-ocean');
  assert.equal(again.id, 'user-ocean');
  assert.deepEqual(ipc.persistCalls, [false], 'choosing the same theme does not write again');

  const sunset = await ipc.invoke('themes:setActive', 'user-sunset');
  assert.equal(sunset.id, 'user-sunset');
  assert.match(sunset.css, /--bg: rgb\(16, 20, 24\);/);
  assert.equal(env.library.settings.themeId, 'user-sunset');
  assert.equal(ipc.persistCalls.length, 2);
  assert.equal(ipc.windowThemes.at(-1), 'user-sunset');
  assert.equal(activeThemeBackground(env.service, 'user-sunset'), '#101418', 'rgb backgrounds become hex');
  assert.equal(activeThemeBackground(env.service, 'user-ocean'), '#e8f4ff');
  assert.equal(activeThemeBackground(env.service, 'light'), '#f3f5fa');

  const light = await ipc.invoke('themes:setActive', 'light');
  assert.equal(light.id, 'light');
  assert.match(light.css, /color-scheme: light;/);
  assert.match(light.css, /--bg: #f3f5fa;/);
  assert.equal(ipc.persistCalls.length, 3);
});

test('an unknown or gone custom theme falls back to Default with a log line on read and set', async () => {
  const env = await setup({ settings: { themeId: 'user-gone' } });
  const ipc = attach(env);
  const active = await ipc.invoke('themes:getActive');
  assert.equal(active.id, 'dark');
  assert.match(active.css, /color-scheme: dark;/);
  assert.match(active.css, /--bg: #0b0d12;/);
  assert.match(env.logs.at(-1), /\[theme\] unknown theme id "user-gone" in settings; using Default \(dark\)/);

  const initial = ipc.initial();
  assert.equal(initial.id, 'dark');
  assert.match(env.logs.at(-1), /unknown theme id "user-gone"/);

  const set = await ipc.invoke('themes:setActive', 'user-gone');
  assert.equal(set.id, 'dark');
  assert.equal(env.library.settings.themeId, 'dark');
  assert.deepEqual(ipc.persistCalls, [false]);
  assert.deepEqual(ipc.windowThemes, ['dark']);
  assert.match(env.logs.at(-1), /unknown theme id "user-gone"/);
  assert.deepEqual(ipc.initial(), set);

  const bad = await ipc.invoke('themes:setActive', 7);
  assert.equal(bad.id, 'dark');
  assert.match(env.logs.at(-1), /unknown theme id 7/);
  assert.equal(ipc.persistCalls.length, 1, 'Default to Default needs no extra save');
});

test('setActive rolls back the selection and window when the library write fails', async () => {
  const env = await setup();
  const ipc = attach(env, { persistError: new Error('disk full') });
  await assert.rejects(ipc.invoke('themes:setActive', 'user-ocean'), /disk full/);
  assert.equal(env.library.settings.themeId, 'dark');
  assert.deepEqual(ipc.windowThemes, [], 'the window keeps the old theme on a failed write');
  assert.deepEqual(ipc.persistCalls, [false]);
  assert.equal((await ipc.invoke('themes:getActive')).id, 'dark');
  assert.equal(ipc.initial().id, 'dark');
});

test('a stopped theme service still resolves lookups for the window close flush', async () => {
  const env = await setup();
  await env.service.stop();
  assert.equal(isThemeAvailable(env.service, 'user-ocean'), true);
  env.library.settings.themeId = 'user-ocean';
  const ipc = attach(env);
  assert.equal(ipc.initial().id, 'user-ocean');
  assert.equal((await ipc.invoke('themes:getActive')).id, 'user-ocean');
});

test('startup keeps a present custom theme and falls back when its file disappeared', async () => {
  const root = tempRoot();
  userData = path.join(root, 'userData');
  documents = path.join(root, 'documents');
  await writeThemeFile(path.join(userData, 'themes'), 'user-ocean', OCEAN);
  const first = createThemeService({ userData });
  await first.start();
  assert.equal(isThemeAvailable(first, 'user-ocean'), true);
  await fsp.writeFile(
    path.join(userData, 'library.json'),
    JSON.stringify({ version: 1, sounds: [], scenes: [], tags: [], settings: { ...defaultSettings(), themeId: 'user-ocean' } }),
    'utf8',
  );
  setLibrary(normalizeLibrary({}));
  loadLibrary({ isThemeAvailable: (id) => isThemeAvailable(first, id) });
  assert.equal(getLibrary().settings.themeId, 'user-ocean', 'a loaded custom theme stays active');
  await first.stop();

  await fsp.rm(path.join(userData, 'themes', 'user-ocean.sbtheme'), { force: true });
  const second = createThemeService({ userData });
  await second.start();
  await fsp.writeFile(
    path.join(userData, 'library.json'),
    JSON.stringify({ version: 1, sounds: [], scenes: [], tags: [], settings: { ...defaultSettings(), themeId: 'user-ocean' } }),
    'utf8',
  );
  loadLibrary({ isThemeAvailable: (id) => isThemeAvailable(second, id) });
  assert.equal(getLibrary().settings.themeId, 'dark', 'a disappeared custom theme falls back to Default');
  const saved = JSON.parse(await fsp.readFile(path.join(userData, 'library.json'), 'utf8'));
  assert.equal(saved.settings.themeId, 'dark', 'the startup fallback is saved once to library.json');
  const logText = await fsp.readFile(logPath(), 'utf8');
  assert.match(logText, /\[theme\] unknown theme id "user-ocean" in settings; using Default \(dark\)/);
  const ipc = attach({ service: second, library: getLibrary(), logs: [] });
  assert.equal(ipc.initial().id, 'dark');
});

test('preload exposes the small theme API on the expected IPC channels', async () => {
  assert.equal(typeof exposed.api.listThemes, 'function');
  assert.equal(typeof exposed.api.getActiveTheme, 'function');
  assert.equal(typeof exposed.api.setActiveTheme, 'function');
  assert.deepEqual(exposed.api.initialTheme, { id: 'dark', css: ':root {}' });
  await exposed.api.listThemes();
  await exposed.api.getActiveTheme();
  await exposed.api.setActiveTheme('user-ocean');
  assert.deepEqual(
    invoked.slice(-3),
    [['themes:list'], ['themes:getActive'], ['themes:setActive', 'user-ocean']],
  );
});
