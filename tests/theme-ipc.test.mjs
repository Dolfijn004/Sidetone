// Theme IPC and preload: list, active selection, choosing and fallback.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import test, { after } from 'node:test';

const require = createRequire(import.meta.url);
const { THEMES } = require('../dist/src/shared/themes.js');
const BUILTIN_IDS = THEMES.map((theme) => theme.id);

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
let downloads = '';
const handlers = new Map();
const invoked = [];
const exposed = {};
const fakeWindow = { id: 'main-window' };
const dialogCalls = [];
let openDialogResult = { canceled: true, filePaths: [] };
let saveDialogResult = { canceled: true, filePath: '' };

const electronMock = {
  app: {
    getPath(name) {
      if (name === 'userData') return userData;
      if (name === 'documents') return documents;
      if (name === 'downloads') return downloads;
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
  dialog: {
    async showOpenDialog(win, options) {
      dialogCalls.push({ kind: 'open', win, options });
      return openDialogResult;
    },
    async showSaveDialog(win, options) {
      dialogCalls.push({ kind: 'save', win, options });
      return saveDialogResult;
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
const { ACCENT_DERIVED_TOKENS } = require('../dist/src/shared/theme-accent.js');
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

async function setup({ themes = [['user-ocean', OCEAN], ['user-sunset', SUNSET]], folders = [], settings = {} } = {}) {
  openDialogResult = { canceled: true, filePaths: [] };
  saveDialogResult = { canceled: true, filePath: '' };
  dialogCalls.length = 0;
  const root = tempRoot();
  userData = path.join(root, 'userData');
  documents = path.join(root, 'documents');
  downloads = path.join(root, 'downloads');
  await fsp.mkdir(downloads, { recursive: true });
  await fsp.mkdir(path.join(userData, 'themes'), { recursive: true });
  for (const [id, doc] of themes) await writeThemeFile(path.join(userData, 'themes'), id, doc);
  for (const [id, folder] of folders) {
    const themeDir = path.join(userData, 'themes', id);
    await fsp.mkdir(themeDir, { recursive: true });
    await fsp.writeFile(path.join(themeDir, 'theme.json'), JSON.stringify(folder.doc), 'utf8');
    if (folder.css !== undefined) await fsp.writeFile(path.join(themeDir, 'theme.css'), folder.css, 'utf8');
  }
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
  return { root, userData, documents, downloads, logs, service, library };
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
    getWin: () => fakeWindow,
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

test('themes:list returns the built-ins and the loaded custom themes with card data', async () => {
  const { invoke } = attach(await setup());
  const list = await invoke('themes:list');
  assert.deepEqual(
    list.map((theme) => theme.id),
    [...BUILTIN_IDS, 'user-ocean', 'user-sunset'],
  );
  assert.deepEqual(
    list.map((theme) => theme.source),
    [...BUILTIN_IDS.map(() => 'built-in'), 'user', 'user'],
  );
  const ocean = list.find((theme) => theme.id === 'user-ocean');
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
  const sunset = list.find((theme) => theme.id === 'user-sunset');
  assert.equal(sunset.name, 'Sunset');
  assert.equal(sunset.description, 'Warm dark colours.');
  assert.equal(sunset.swatches['--bg'], 'rgb(16, 20, 24)');
  const dark = list.find((theme) => theme.id === 'dark');
  const light = list.find((theme) => theme.id === 'light');
  assert.equal(dark.name, 'Dark');
  assert.equal(light.name, 'Light');
  for (const id of ['midnight', 'amber', 'paper', 'sky']) {
    const extra = list.find((theme) => theme.id === id);
    assert.ok(extra, `${id} is a built-in card`);
    assert.equal(extra.source, 'built-in');
    assert.equal(typeof extra.description, 'string');
    assert.ok(extra.description.length > 0);
  }
});

test('themes:list has all built-in cards when there are no custom themes', async () => {
  const { invoke } = attach(await setup({ themes: [] }));
  const list = await invoke('themes:list');
  assert.deepEqual(list.map((theme) => theme.id), BUILTIN_IDS);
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

test('themes:getEditor and themes:saveEditor expose editor data and save built-in copies through the queue', async () => {
  const env = await setup({ themes: [] });
  const ipc = attach(env);
  const light = THEMES.find((theme) => theme.id === 'light');
  const editor = await ipc.invoke('themes:getEditor', 'light');
  assert.equal(editor.source, 'built-in');
  assert.equal(editor.base, 'light');
  assert.equal(editor.baseName, 'Light');
  assert.equal(editor.values['--bg'], light.tokens['--bg']);
  assert.equal(editor.baseValues['--bg'], light.tokens['--bg']);
  assert.equal(editor.copyName, 'Light custom');

  const saved = await ipc.invoke('themes:saveEditor', {
    themeId: 'light',
    tokens: { ...editor.values, '--bg': '#f0f4f0' },
  });
  assert.equal(saved.created, true);
  assert.equal(saved.id, 'user-light-custom');
  assert.equal(saved.name, 'Light custom');
  assert.equal(saved.active.id, 'user-light-custom');
  assert.match(saved.active.css, /color-scheme: light;/);
  assert.match(saved.active.css, /--bg: #f0f4f0;/);
  assert.equal(env.library.settings.themeId, 'user-light-custom');
  assert.deepEqual(ipc.persistCalls, [false]);
  assert.deepEqual(ipc.windowThemes, ['user-light-custom']);

  const edited = await ipc.invoke('themes:saveEditor', {
    themeId: 'user-light-custom',
    name: 'Soft Light',
    description: 'Edited light copy.',
    tokens: { ...editor.values, '--bg': '#eef2ee' },
  });
  assert.equal(edited.created, false);
  assert.equal(edited.id, 'user-light-custom');
  assert.equal(edited.name, 'Soft Light');
  assert.equal(edited.description, 'Edited light copy.');
  assert.match(edited.active.css, /--bg: #eef2ee;/);
  assert.deepEqual(ipc.persistCalls, [false], 'editing the active theme keeps the same selection');
  assert.deepEqual(ipc.windowThemes, ['user-light-custom', 'user-light-custom']);

  await assert.rejects(ipc.invoke('themes:getEditor', 'user-gone'), /no longer exists/);
  await assert.rejects(
    ipc.invoke('themes:saveEditor', { themeId: 'light', tokens: { '--bg': '#ffffff' } }),
    /needs all 16 core colours/,
  );
  assert.equal(typeof exposed.api.getThemeEditor, 'function');
  assert.equal(typeof exposed.api.saveThemeEditor, 'function');
  await exposed.api.getThemeEditor('light');
  await exposed.api.saveThemeEditor({ themeId: 'light', tokens: editor.values });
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
  downloads = path.join(root, 'downloads');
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
  assert.equal(typeof exposed.api.getThemeAccent, 'function');
  assert.equal(typeof exposed.api.setThemeAccent, 'function');
  assert.equal(typeof exposed.api.resetThemeAccent, 'function');
  assert.deepEqual(exposed.api.initialTheme, { id: 'dark', css: ':root {}' });
  await exposed.api.listThemes();
  await exposed.api.getActiveTheme();
  await exposed.api.setActiveTheme('user-ocean');
  await exposed.api.getThemeAccent();
  await exposed.api.setThemeAccent('#00a86b');
  await exposed.api.resetThemeAccent();
  assert.deepEqual(
    invoked.slice(-6),
    [
      ['themes:list'],
      ['themes:getActive'],
      ['themes:setActive', 'user-ocean'],
      ['themes:getAccent'],
      ['themes:setAccent', '#00a86b'],
      ['themes:resetAccent'],
    ],
  );
});

test('setAccent on Dark creates a saved Dark custom copy and leaves Dark untouched', async () => {
  const env = await setup({ themes: [] });
  const ipc = attach(env);
  const before = await ipc.invoke('themes:getAccent');
  assert.deepEqual(before, {
    themeId: 'dark',
    themeName: 'Dark',
    accent: '#6f4bf0',
    accentHex: '#6f4bf0',
    originalAccent: null,
    originalAccentHex: null,
    sourceName: null,
    canReset: false,
    accentLocked: false,
  });

  const payload = await ipc.invoke('themes:setAccent', '#00A86B');
  assert.equal(payload.id, 'user-dark-custom');
  assert.match(payload.css, /--accent: #00a86b;/);
  assert.match(payload.css, /color-scheme: dark;/);
  assert.match(payload.css, /--on-accent: #000000;/, 'light accent gets dark text on accent');
  assert.match(payload.css, /--focus-ring: #/, 'focus ring is derived from the accent');
  assert.equal(env.library.settings.themeId, 'user-dark-custom');
  assert.deepEqual(ipc.persistCalls, [false]);
  assert.deepEqual(ipc.windowThemes, ['user-dark-custom']);
  assert.equal(env.service.getTheme('dark').tokens['--accent'], '#6f4bf0', 'Dark itself stays untouched');

  const copy = env.service.getTheme('user-dark-custom');
  assert.equal(copy.name, 'Dark custom');
  assert.equal(copy.description, 'Custom accent copy of Dark.');
  assert.equal(copy.base, 'dark');
  assert.deepEqual(copy.accentFrom, { themeId: 'dark', accent: '#6f4bf0' });
  assert.equal(copy.tokens['--accent'], '#00a86b');
  assert.notEqual(copy.tokens['--accent-text'], env.service.getTheme('dark').tokens['--accent-text']);
  const file = path.join(env.userData, 'themes', 'user-dark-custom.sbtheme');
  assert.equal(fs.existsSync(file), true);
  const stored = JSON.parse(await fsp.readFile(file, 'utf8'));
  assert.equal(stored.name, 'Dark custom');
  assert.deepEqual(stored.accentFrom, { themeId: 'dark', accent: '#6f4bf0' });
  assert.equal(stored.tokens['--accent'], '#00a86b');
  assert.equal(stored.tokens['--font-ui'], undefined, 'theme files store colours only');
  assert.ok(env.logs.some((line) => line.includes('created user-dark-custom from dark with accent #00a86b')));

  const after = await ipc.invoke('themes:getAccent');
  assert.equal(after.themeId, 'user-dark-custom');
  assert.equal(after.themeName, 'Dark custom');
  assert.equal(after.accent, '#00a86b');
  assert.equal(after.originalAccent, '#6f4bf0');
  assert.equal(after.sourceName, 'Dark');
  assert.equal(after.canReset, true);
  assert.equal(ipc.initial().id, 'user-dark-custom');
  assert.equal((await ipc.invoke('themes:getActive')).id, 'user-dark-custom');
  const list = await ipc.invoke('themes:list');
  assert.deepEqual(list.map((theme) => theme.id), [...BUILTIN_IDS, 'user-dark-custom']);
});

test('changing the accent again edits the same copy; Light and a custom theme get their own copies', async () => {
  const darkEnv = await setup({ themes: [] });
  const darkIpc = attach(darkEnv);
  await darkIpc.invoke('themes:setAccent', '#00a86b');
  const second = await darkIpc.invoke('themes:setAccent', '#ff8800');
  assert.equal(second.id, 'user-dark-custom');
  assert.match(second.css, /--accent: #ff8800;/);
  assert.equal(
    darkEnv.service.listThemes().filter((theme) => theme.source === 'user').length,
    1,
    'the same copy is updated, not duplicated',
  );
  assert.equal(darkEnv.service.getTheme('user-dark-custom').name, 'Dark custom');
  assert.deepEqual(darkEnv.service.getTheme('user-dark-custom').accentFrom, {
    themeId: 'dark',
    accent: '#6f4bf0',
  });
  assert.equal(darkIpc.persistCalls.length, 1, 'only the first choice creates and saves a new selection');
  assert.ok(darkEnv.logs.some((line) => line.includes('accent #ff8800 saved in user-dark-custom')));

  // Choosing Dark again and picking another accent makes a second, clearly named copy.
  await darkIpc.invoke('themes:setActive', 'dark');
  const extra = await darkIpc.invoke('themes:setAccent', '#1122cc');
  assert.equal(extra.id, 'user-dark-custom-2');
  assert.equal(darkEnv.service.getTheme('user-dark-custom-2').name, 'Dark custom 2');
  assert.equal(darkEnv.service.getTheme('dark').tokens['--accent'], '#6f4bf0');

  const lightEnv = await setup({ themes: [], settings: { themeId: 'light' } });
  const lightIpc = attach(lightEnv);
  const light = await lightIpc.invoke('themes:setAccent', '#ff3366');
  assert.equal(light.id, 'user-light-custom');
  assert.match(light.css, /--accent: #ff3366;/);
  assert.match(light.css, /color-scheme: light;/);
  assert.equal(lightEnv.service.getTheme('user-light-custom').name, 'Light custom');
  assert.deepEqual(lightEnv.service.getTheme('user-light-custom').accentFrom, {
    themeId: 'light',
    accent: '#5b3bd6',
  });
  assert.equal(lightEnv.service.getTheme('light').tokens['--accent'], '#5b3bd6', 'Light stays untouched');
  const lightInfo = await lightIpc.invoke('themes:getAccent');
  assert.equal(lightInfo.originalAccent, '#5b3bd6');
  assert.equal(lightInfo.sourceName, 'Light');

  const customEnv = await setup({ themes: [['user-sunset', SUNSET]], settings: { themeId: 'user-sunset' } });
  const customIpc = attach(customEnv);
  const customBefore = { ...customEnv.service.getTheme('user-sunset').tokens };
  const custom = await customIpc.invoke('themes:setAccent', '#22aa88');
  assert.equal(custom.id, 'user-sunset-custom');
  assert.match(custom.css, /--accent: #22aa88;/);
  assert.equal(customEnv.service.getTheme('user-sunset-custom').name, 'Sunset custom');
  assert.deepEqual(customEnv.service.getTheme('user-sunset-custom').accentFrom, {
    themeId: 'user-sunset',
    accent: '#d97757',
  });
  assert.deepEqual(customEnv.service.getTheme('user-sunset').tokens, customBefore, 'the custom original stays untouched');
  assert.equal(customEnv.service.getTheme('user-sunset').tokens['--accent'], '#d97757', 'the custom original keeps its accent');
  const customInfo = await customIpc.invoke('themes:getAccent');
  assert.equal(customInfo.originalAccent, '#d97757');
  assert.equal(customInfo.sourceName, 'Sunset');
  assert.equal(customInfo.canReset, true);
});

test('an accent copy keeps its accent and provenance after the theme service restarts', async () => {
  const env = await setup({ themes: [] });
  const ipc = attach(env);
  await ipc.invoke('themes:setAccent', '#00a86b');
  await env.service.stop();

  const logs = [];
  const restarted = createThemeService({ userData: env.userData, log: (line) => logs.push(line) });
  await restarted.start();
  try {
    const copy = restarted.getTheme('user-dark-custom');
    assert.ok(copy, 'the copy survives a restart');
    assert.equal(copy.name, 'Dark custom');
    assert.equal(copy.tokens['--accent'], '#00a86b');
    assert.deepEqual(copy.accentFrom, { themeId: 'dark', accent: '#6f4bf0' });
    const nextIpc = attach({ ...env, service: restarted, logs });
    const payload = await nextIpc.invoke('themes:getActive');
    assert.equal(payload.id, 'user-dark-custom');
    assert.match(payload.css, /--accent: #00a86b;/);
    const info = await nextIpc.invoke('themes:getAccent');
    assert.equal(info.originalAccent, '#6f4bf0');
    assert.equal(info.sourceName, 'Dark');
    assert.equal(info.canReset, true);
    assert.deepEqual(
      (await nextIpc.invoke('themes:list')).map((theme) => theme.id),
      [...BUILTIN_IDS, 'user-dark-custom'],
    );
  } finally {
    await restarted.stop();
  }
});

test('resetAccent restores the original accent of the source theme and its derived tokens', async () => {
  const env = await setup({ themes: [] });
  const ipc = attach(env);
  await ipc.invoke('themes:setAccent', '#00a86b');
  const reset = await ipc.invoke('themes:resetAccent');
  assert.equal(reset.id, 'user-dark-custom');
  assert.match(reset.css, /--accent: #6f4bf0;/);
  const copy = env.service.getTheme('user-dark-custom');
  const dark = env.service.getTheme('dark');
  for (const token of ACCENT_DERIVED_TOKENS) {
    assert.equal(copy.tokens[token], dark.tokens[token], `${token} matches the original Dark accent`);
  }
  assert.equal(env.library.settings.themeId, 'user-dark-custom', 'the copy stays selected');
  assert.equal(env.service.getTheme('user-dark-custom').name, 'Dark custom');
  const info = await ipc.invoke('themes:getAccent');
  assert.equal(info.accent, '#6f4bf0');
  assert.equal(info.originalAccent, '#6f4bf0');
  assert.equal(info.canReset, false);
  assert.ok(env.logs.some((line) => line.includes('restored the original accent in user-dark-custom')));

  // Reset restores a custom theme's own accent values, not the Dark defaults.
  const customEnv = await setup({ themes: [['user-sunset', SUNSET]], settings: { themeId: 'user-sunset' } });
  const customIpc = attach(customEnv);
  const sourceBefore = { ...customEnv.service.getTheme('user-sunset').tokens };
  await customIpc.invoke('themes:setAccent', '#22aa88');
  const customReset = await customIpc.invoke('themes:resetAccent');
  assert.equal(customReset.id, 'user-sunset-custom');
  const restored = customEnv.service.getTheme('user-sunset-custom');
  for (const token of ACCENT_DERIVED_TOKENS) {
    assert.equal(restored.tokens[token], sourceBefore[token], `${token} matches the original Sunset accent`);
  }

  // If the custom source theme is gone, the stored original accent still works.
  await customIpc.invoke('themes:setAccent', '#22aa88');
  await customEnv.service.deleteTheme('user-sunset');
  const fallbackReset = await customIpc.invoke('themes:resetAccent');
  assert.equal(fallbackReset.id, 'user-sunset-custom');
  assert.match(fallbackReset.css, /--accent: #d97757;/);
  const fallbackInfo = await customIpc.invoke('themes:getAccent');
  assert.equal(fallbackInfo.originalAccent, '#d97757');
  assert.equal(fallbackInfo.canReset, false);

  await assert.rejects(ipc.invoke('themes:setActive', 'dark').then(() => ipc.invoke('themes:resetAccent')), /not a custom accent copy/i);
});

test('invalid, transparent or unreadable accents reject with clear messages and write nothing', async () => {
  const env = await setup({ themes: [] });
  const ipc = attach(env);
  await assert.rejects(ipc.invoke('themes:setAccent', 'red'), /Accent must be a colour such as #6f4bf0\./);
  await assert.rejects(ipc.invoke('themes:setAccent', 'rgba(0, 0, 0, 0.5)'), /fully opaque/i);
  await assert.rejects(ipc.invoke('themes:setAccent', 7), /Choose an accent colour such as #6f4bf0\./);
  assert.equal(env.library.settings.themeId, 'dark');
  assert.deepEqual(ipc.persistCalls, []);
  assert.deepEqual(env.service.listThemes().map((theme) => theme.id), BUILTIN_IDS);
  assert.deepEqual(fs.readdirSync(path.join(env.userData, 'themes')), []);

  const broken = themeDoc({
    name: 'Broken surfaces',
    tokens: { '--bg': '#ffffff', '--surface': '#000000', '--surface-2': '#ffffff', '--surface-3': '#ffffff' },
  });
  const brokenEnv = await setup({ themes: [['user-broken', broken]], settings: { themeId: 'user-broken' } });
  const brokenIpc = attach(brokenEnv);
  await assert.rejects(brokenIpc.invoke('themes:setAccent', '#00a86b'), /cannot carry readable text|cannot stay readable/i);
  assert.equal(brokenEnv.service.getTheme('user-broken-custom'), null);
  assert.equal(brokenEnv.library.settings.themeId, 'user-broken');
  assert.deepEqual(brokenIpc.persistCalls, []);
});

test('theme selection and accent edits share one queue so a card click cannot win the race', async () => {
  const env = await setup({ themes: [] });
  const ipc = attach(env);
  const [accent] = await Promise.all([
    ipc.invoke('themes:setAccent', '#00a86b'),
    ipc.invoke('themes:setActive', 'light'),
  ]);
  assert.equal(accent.id, 'user-dark-custom');
  assert.equal(env.library.settings.themeId, 'light', 'the later card click stays selected');
  assert.equal(ipc.windowThemes.at(-1), 'light');
  assert.equal(env.service.getTheme('user-dark-custom').tokens['--accent'], '#00a86b');

  const [selectedDark, extraCopy] = await Promise.all([
    ipc.invoke('themes:setActive', 'dark'),
    ipc.invoke('themes:setAccent', '#1122cc'),
  ]);
  assert.equal(selectedDark.id, 'dark');
  assert.equal(extraCopy.id, 'user-dark-custom-2', 'the accent edit runs after the card click on Dark');
  assert.equal(env.library.settings.themeId, 'user-dark-custom-2');
});

test('setAccent rolls the selection back and removes a new copy when the library write fails', async () => {
  const env = await setup({ themes: [] });
  const ipc = attach(env, { persistError: new Error('disk full') });
  await assert.rejects(ipc.invoke('themes:setAccent', '#00a86b'), /disk full/);
  assert.equal(env.library.settings.themeId, 'dark');
  assert.deepEqual(ipc.persistCalls, [false]);
  assert.deepEqual(ipc.windowThemes, [], 'the window keeps the old theme');
  assert.deepEqual(env.service.listThemes().map((theme) => theme.id), BUILTIN_IDS);
  assert.equal(fs.existsSync(path.join(env.userData, 'themes', 'user-dark-custom.sbtheme')), false);
  const info = await ipc.invoke('themes:getAccent');
  assert.equal(info.themeId, 'dark');
  assert.equal(info.originalAccent, null);
});

test('preload exposes import, export and delete on the expected IPC channels', async () => {
  assert.equal(typeof exposed.api.importTheme, 'function');
  assert.equal(typeof exposed.api.exportTheme, 'function');
  assert.equal(typeof exposed.api.deleteTheme, 'function');
  await exposed.api.cancelThemeImport();
  await exposed.api.importTheme();
  await exposed.api.exportTheme('user-ocean');
  await exposed.api.deleteTheme('user-sunset');
  assert.deepEqual(invoked.slice(-4), [
    ['themes:importCancel'],
    ['themes:import'],
    ['themes:export', 'user-ocean'],
    ['themes:delete', 'user-sunset'],
  ]);
});

test('themes:import picks a file, imports fresh files and asks replace or copy on a clash', async () => {
  const env = await setup({ themes: [] });
  const ipc = attach(env);
  const sources = path.join(env.root, 'sources');
  await fsp.mkdir(sources, { recursive: true });
  const source = path.join(sources, 'sunset.sbtheme');
  await fsp.writeFile(source, JSON.stringify(SUNSET), 'utf8');

  openDialogResult = { canceled: true, filePaths: [] };
  assert.equal(await ipc.invoke('themes:import'), null, 'a cancelled picker imports nothing');
  assert.equal(dialogCalls.length, 1);
  assert.equal(dialogCalls[0].win, fakeWindow);
  assert.equal(dialogCalls[0].options.title, 'Import theme');
  assert.deepEqual(dialogCalls[0].options.filters, [{ name: 'Sidetone theme', extensions: ['sbtheme'] }]);
  assert.deepEqual(dialogCalls[0].options.properties, ['openFile']);

  openDialogResult = { canceled: false, filePaths: [source] };
  const imported = await ipc.invoke('themes:import');
  assert.deepEqual(imported, {
    id: 'user-sunset',
    name: 'Sunset',
    description: 'Warm dark colours.',
    base: 'dark',
    snippetCount: 0,
    resolution: 'added',
  });
  const storedFile = path.join(env.userData, 'themes', 'user-sunset.sbtheme');
  const original = await fsp.readFile(storedFile, 'utf8');
  assert.equal(JSON.parse(original).tokens['--accent'], '#d97757');
  assert.ok(env.logs.some((line) => line.includes('imported "Sunset"')));

  openDialogResult = { canceled: false, filePaths: [source] };
  const conflict = await ipc.invoke('themes:import');
  assert.equal(conflict.conflict.existingId, 'user-sunset');
  assert.equal(conflict.conflict.existingName, 'Sunset');
  assert.equal(conflict.conflict.importedName, 'Sunset');
  assert.equal(conflict.conflict.idConflict, false, 'version 1 file has no source id');
  assert.equal(conflict.conflict.nameConflict, true);
  assert.equal(conflict.conflict.suggestedName, 'Sunset (2)');
  assert.equal(conflict.conflict.snippetCount, 0);
  assert.equal(await fsp.readFile(storedFile, 'utf8'), original, 'asking keeps the existing theme untouched');

  await ipc.invoke('themes:importCancel');
  await assert.rejects(ipc.invoke('themes:import', 'copy'), /No theme import is waiting/);
  assert.equal(await fsp.readFile(storedFile, 'utf8'), original, 'a cancelled choice keeps the existing theme untouched');
  openDialogResult = { canceled: false, filePaths: [source] };
  const conflictAgain = await ipc.invoke('themes:import');
  assert.equal(conflictAgain.conflict.existingId, 'user-sunset');

  const copied = await ipc.invoke('themes:import', 'copy');
  assert.equal(copied.id, 'user-sunset-2');
  assert.equal(copied.name, 'Sunset (2)');
  assert.equal(copied.snippetCount, 0);
  assert.equal(copied.resolution, 'copied');
  assert.equal(await fsp.readFile(storedFile, 'utf8'), original, 'the existing theme stays untouched');
  assert.equal(fs.readdirSync(path.join(env.userData, 'themes')).filter((name) => name.endsWith('.sbtheme')).length, 2);
  await assert.rejects(ipc.invoke('themes:import', 'replace'), /No theme import is waiting/);

  const bad = path.join(sources, 'bad.sbtheme');
  await fsp.writeFile(bad, '{ nope', 'utf8');
  openDialogResult = { canceled: false, filePaths: [bad] };
  await assert.rejects(ipc.invoke('themes:import'), /not valid JSON/);
  assert.deepEqual((await ipc.invoke('themes:list')).map((theme) => theme.id), [
    ...BUILTIN_IDS,
    'user-sunset',
    'user-sunset-2',
  ]);
});

test('themes:export opens a save dialog and writes built-ins and custom themes as .sbtheme', async () => {
  const env = await setup();
  const ipc = attach(env);
  const exportsDir = path.join(env.root, 'exports');

  saveDialogResult = { canceled: true, filePath: '' };
  assert.equal(await ipc.invoke('themes:export', 'dark'), null, 'a cancelled save dialog exports nothing');
  assert.equal(dialogCalls.length, 1);
  assert.equal(dialogCalls[0].win, fakeWindow);
  assert.equal(dialogCalls[0].options.title, 'Export theme');
  assert.equal(dialogCalls[0].options.defaultPath, path.join(env.downloads, 'Dark.sbtheme'));
  assert.deepEqual(dialogCalls[0].options.filters, [{ name: 'Sidetone theme', extensions: ['sbtheme'] }]);

  const darkTarget = path.join(exportsDir, 'dark-copy');
  saveDialogResult = { canceled: false, filePath: darkTarget };
  const dark = await ipc.invoke('themes:export', 'dark');
  assert.deepEqual(dark, { path: `${darkTarget}.sbtheme`, id: 'dark', name: 'Dark' });
  const darkDoc = JSON.parse(await fsp.readFile(dark.path, 'utf8'));
  assert.equal(darkDoc.format, 'sidetone-theme');
  assert.equal(darkDoc.version, 2);
  assert.equal(darkDoc.id, 'dark');
  assert.equal(darkDoc.name, 'Dark');
  assert.equal(darkDoc.tokens['--bg'], '#0b0d12');
  assert.equal(darkDoc.tokens['--accent'], '#6f4bf0');
  assert.equal(darkDoc.tokens['--font-ui'], undefined);

  const customTarget = path.join(exportsDir, 'Ocean Breeze.sbtheme');
  saveDialogResult = { canceled: false, filePath: customTarget };
  const custom = await ipc.invoke('themes:export', 'user-ocean');
  assert.equal(custom.id, 'user-ocean');
  assert.equal(custom.name, 'Ocean Breeze');
  assert.equal(dialogCalls.at(-1).options.defaultPath, path.join(env.downloads, 'Ocean Breeze.sbtheme'));
  const customDoc = JSON.parse(await fsp.readFile(custom.path, 'utf8'));
  assert.equal(customDoc.name, 'Ocean Breeze');
  assert.equal(customDoc.base, 'light');
  assert.equal(customDoc.tokens['--bg'], '#e8f4ff');
  assert.ok(env.logs.some((line) => line.includes('exported "Ocean Breeze" (user-ocean)')));

  saveDialogResult = { canceled: false, filePath: path.join(exportsDir, 'never.sbtheme') };
  await assert.rejects(ipc.invoke('themes:export', 'user-gone'), /This theme no longer exists/);
  assert.equal(fs.existsSync(path.join(exportsDir, 'never.sbtheme')), false);
});

test('themes:delete protects built-ins, falls back to Dark from an active theme and persists it', async () => {
  const env = await setup({
    themes: [['user-ocean', OCEAN], ['user-sunset', SUNSET]],
    settings: { themeId: 'user-ocean' },
  });
  const ipc = attach(env);

  for (const id of BUILTIN_IDS) {
    await assert.rejects(
      ipc.invoke('themes:delete', id),
      (err) => /Built-in themes cannot be deleted/.test(err.message),
    );
  }
  assert.equal(fs.existsSync(path.join(env.userData, 'themes', 'user-ocean.sbtheme')), true);

  const inactive = await ipc.invoke('themes:delete', 'user-sunset');
  assert.equal(inactive.deletedId, 'user-sunset');
  assert.equal(inactive.deletedName, 'Sunset');
  assert.equal(inactive.fellBack, false);
  assert.equal(inactive.activeId, 'user-ocean');
  assert.deepEqual(ipc.persistCalls, []);
  assert.deepEqual(ipc.windowThemes, []);
  assert.equal(fs.existsSync(path.join(env.userData, 'themes', 'user-sunset.sbtheme')), false);

  const active = await ipc.invoke('themes:delete', 'user-ocean');
  assert.equal(active.fellBack, true);
  assert.equal(active.activeId, 'dark');
  assert.equal(active.active.id, 'dark');
  assert.equal(env.library.settings.themeId, 'dark');
  assert.deepEqual(ipc.persistCalls, [false]);
  assert.deepEqual(ipc.windowThemes, ['dark']);
  assert.equal(fs.existsSync(path.join(env.userData, 'themes', 'user-ocean.sbtheme')), false);
  assert.deepEqual((await ipc.invoke('themes:list')).map((theme) => theme.id), BUILTIN_IDS);
  assert.equal(ipc.initial().id, 'dark');

  await assert.rejects(ipc.invoke('themes:delete', 'user-ocean'), /This theme no longer exists/);
});

test('deleting the source of an active accent copy keeps the copy and reset still works', async () => {
  const env = await setup({ themes: [['user-sunset', SUNSET]], settings: { themeId: 'user-sunset' } });
  const ipc = attach(env);
  const copyPayload = await ipc.invoke('themes:setAccent', '#00a86b');
  assert.equal(copyPayload.id, 'user-sunset-custom');
  const copyFile = path.join(env.userData, 'themes', 'user-sunset-custom.sbtheme');
  assert.equal(fs.existsSync(copyFile), true);

  const removed = await ipc.invoke('themes:delete', 'user-sunset');
  assert.equal(removed.deletedId, 'user-sunset');
  assert.equal(removed.fellBack, false);
  assert.equal(removed.activeId, 'user-sunset-custom');
  assert.equal(removed.active.id, 'user-sunset-custom');
  assert.match(removed.active.css, /--accent: #00a86b;/);
  assert.equal(env.library.settings.themeId, 'user-sunset-custom', 'the active copy stays selected');
  assert.equal(fs.existsSync(copyFile), true, 'the active copy file is not deleted');
  assert.equal(fs.existsSync(path.join(env.userData, 'themes', 'user-sunset.sbtheme')), false);

  const info = await ipc.invoke('themes:getAccent');
  assert.equal(info.themeId, 'user-sunset-custom');
  assert.equal(info.sourceName, 'user-sunset', 'a missing source falls back to its stored id');
  assert.equal(info.canReset, true);

  const reset = await ipc.invoke('themes:resetAccent');
  assert.equal(reset.id, 'user-sunset-custom');
  const restoredDoc = JSON.parse(await fsp.readFile(copyFile, 'utf8'));
  assert.equal(restoredDoc.tokens['--accent'], '#d97757', 'reset uses the stored original accent');
  assert.deepEqual(restoredDoc.accentFrom, { themeId: 'user-sunset', accent: '#d97757' });
  assert.equal(fs.existsSync(copyFile), true);

  const activeCopyRemoved = await ipc.invoke('themes:delete', 'user-sunset-custom');
  assert.equal(activeCopyRemoved.fellBack, true);
  assert.equal(activeCopyRemoved.activeId, 'dark');
  assert.equal(env.library.settings.themeId, 'dark');
});

test('themes:delete keeps the active theme and selection when the library save fails', async () => {
  const env = await setup({ themes: [['user-sunset', SUNSET]], settings: { themeId: 'user-sunset' } });
  const ipc = attach(env, { persistError: new Error('disk full') });
  await assert.rejects(ipc.invoke('themes:delete', 'user-sunset'), /theme selection could not be saved/);
  assert.equal(env.library.settings.themeId, 'user-sunset');
  assert.equal(fs.existsSync(path.join(env.userData, 'themes', 'user-sunset.sbtheme')), true);
  assert.deepEqual(ipc.persistCalls, [false]);
  assert.deepEqual(ipc.windowThemes, []);
  assert.deepEqual((await ipc.invoke('themes:list')).map((theme) => theme.id), [...BUILTIN_IDS, 'user-sunset']);
});

test('themes:export avoids Windows reserved device names in the default file name', async () => {
  const env = await setup({ themes: [['user-con', themeDoc({ name: 'CON' })]] });
  const ipc = attach(env);
  saveDialogResult = { canceled: true, filePath: '' };
  assert.equal(await ipc.invoke('themes:export', 'user-con'), null);
  assert.equal(dialogCalls.at(-1).options.defaultPath, path.join(env.downloads, 'CON-theme.sbtheme'));
});

test('folder theme.css drives the accent picker and window background and locks accent changes', async () => {
  const css = ':root {\n  --accent: #ff0055;\n  --bg: #101820;\n}\n';
  const env = await setup({
    themes: [],
    folders: [['user-folder', { doc: themeDoc({ version: 2, name: 'Folder' }), css }]],
    settings: { themeId: 'user-folder' },
  });
  const ipc = attach(env);
  const info = await ipc.invoke('themes:getAccent');
  assert.equal(info.themeId, 'user-folder');
  assert.equal(info.accent, '#ff0055', 'the picker shows the accent theme.css applies');
  assert.equal(info.accentHex, '#ff0055');
  assert.equal(info.accentLocked, true);
  assert.equal(info.canReset, false);
  const list = await ipc.invoke('themes:list');
  const card = list.find((theme) => theme.id === 'user-folder');
  assert.equal(card.swatches['--accent'], '#ff0055');
  assert.equal(card.swatches['--bg'], '#101820');
  assert.equal(activeThemeBackground(env.service, 'user-folder'), '#101820', 'window background uses theme.css');

  await assert.rejects(
    ipc.invoke('themes:setAccent', '#00a86b'),
    (err) => err.code === 'ACCENT_LOCKED_BY_CSS' && /sets its accent in theme\.css/.test(err.message),
  );
  assert.equal(env.library.settings.themeId, 'user-folder', 'selection stays unchanged');
  assert.deepEqual(ipc.persistCalls, []);
  assert.deepEqual((await ipc.invoke('themes:list')).map((theme) => theme.id), [...BUILTIN_IDS, 'user-folder']);
  assert.equal(env.service.getTheme('user-folder').tokens['--accent'], '#d97757', 'theme.json is untouched');
});

test('theme card swatches show the colours an active custom CSS snippet applies on screen', async () => {
  const env = await setup({ themes: [['user-ocean', OCEAN]], settings: { themeId: 'user-ocean' } });
  const ipc = attach(env);
  await ipc.invoke('themes:cssSave', {
    themeId: 'user-ocean',
    name: 'Harbor Glow',
    css: ':root { --accent: #00aa88; --bg: #010203; --surface: #111213; }',
  });
  let list = await ipc.invoke('themes:list');
  let card = list.find((theme) => theme.id === 'user-ocean');
  assert.equal(card.swatches['--accent'], '#00aa88', 'swatch shows the active snippet colour');
  assert.equal(card.swatches['--bg'], '#010203');
  assert.equal(card.swatches['--surface'], '#111213');

  // Turning the snippet off restores the Edit theme / theme.css colours on the card.
  await ipc.invoke('themes:cssSetEnabled', { themeId: 'user-ocean', file: 'harbor-glow.css', enabled: false });
  list = await ipc.invoke('themes:list');
  card = list.find((theme) => theme.id === 'user-ocean');
  assert.equal(card.swatches['--accent'], '#0077cc');
  assert.notEqual(card.swatches['--bg'], '#010203');

  // Built-in cards use the same snippet-aware swatches.
  await ipc.invoke('themes:cssSave', {
    themeId: 'dark',
    name: 'Violet',
    css: ':root { --accent: #aa00ff; }',
  });
  list = await ipc.invoke('themes:list');
  card = list.find((theme) => theme.id === 'dark');
  assert.equal(card.swatches['--accent'], '#aa00ff');
});

test('folder theme without accent overrides copies theme.css on accent change and reset refuses locked copies', async () => {
  const css = ':root {\n  --bg: #101820;\n}\n';
  const env = await setup({
    themes: [],
    folders: [['user-folder', { doc: themeDoc({ version: 2, name: 'Folder' }), css }]],
    settings: { themeId: 'user-folder' },
  });
  const ipc = attach(env);
  const info = await ipc.invoke('themes:getAccent');
  assert.equal(info.accent, '#d97757');
  assert.equal(info.accentLocked, false, 'theme.css without accent tokens keeps the picker usable');
  const copy = await ipc.invoke('themes:setAccent', '#00a86b');
  assert.equal(copy.id, 'user-folder-custom');
  assert.match(copy.css, /--accent: #00a86b;/);
  assert.match(copy.css, /--bg: #101820;/, 'theme.css is carried into the copy');
  assert.equal(env.service.getTheme('user-folder-custom').formatVersion, 2);
  assert.equal(env.service.getTheme('user-folder-custom').themeCss, css);

  // A copy whose own CSS now overrides the accent cannot silently reset.
  const lockedCss = ':root {\n  --accent: #ff0055;\n}\n';
  const lockedEnv = await setup({
    themes: [],
    folders: [
      [
        'user-locked-copy',
        {
          doc: themeDoc({
            version: 2,
            name: 'Locked copy',
            accentFrom: { themeId: 'dark', accent: '#6f4bf0' },
            tokens: { '--accent': '#00a86b' },
          }),
          css: lockedCss,
        },
      ],
    ],
    settings: { themeId: 'user-locked-copy' },
  });
  const lockedIpc = attach(lockedEnv);
  const lockedInfo = await lockedIpc.invoke('themes:getAccent');
  assert.equal(lockedInfo.accent, '#ff0055');
  assert.equal(lockedInfo.accentLocked, true);
  assert.equal(lockedInfo.canReset, false);
  await assert.rejects(
    lockedIpc.invoke('themes:resetAccent'),
    (err) => err.code === 'ACCENT_LOCKED_BY_CSS' && /cannot be restored here/.test(err.message),
  );
  assert.deepEqual(lockedIpc.persistCalls, []);
  assert.equal(lockedEnv.service.getTheme('user-locked-copy').tokens['--accent'], '#00a86b', 'stored tokens stay unchanged');
});

test('built-ins do not warn for their own colours, but user CSS overrides and custom copies do', async () => {
  const env = await setup({ themes: [] });
  const ipc = attach(env);
  const pristine = await ipc.invoke('themes:getAccent');
  assert.equal('contrastWarning' in pristine, false, 'a built-in design never sends the contrast warning');
  const lowCss = ':root { --accent: #bbbbbb; --on-accent: #ffffff; }';
  const saved = await ipc.invoke('themes:cssSave', {
    themeId: 'dark',
    name: 'Low contrast',
    css: lowCss,
  });
  assert.equal(saved.file, 'low-contrast.css');
  const overridden = await ipc.invoke('themes:getAccent');
  assert.equal(overridden.accent, '#bbbbbb');
  assert.match(
    overridden.contrastWarning,
    /^Contrast warning: text on the accent colour has 1\.9[0-9]:1 contrast\./,
    'a user CSS override on a built-in warns below 2:1',
  );

  await ipc.invoke('themes:cssSetEnabled', {
    themeId: 'dark',
    file: saved.file,
    enabled: false,
  });
  const copy = await ipc.invoke('themes:setAccent', '#6f4bf0');
  assert.equal(copy.id, 'user-dark-custom');
  await ipc.invoke('themes:cssSave', {
    themeId: copy.id,
    name: 'Low contrast copy',
    css: lowCss,
  });
  const custom = await ipc.invoke('themes:getAccent');
  assert.equal(custom.accent, '#bbbbbb');
  assert.match(
    custom.contrastWarning,
    /^Contrast warning: text on the accent colour has 1\.9[0-9]:1 contrast\. Aim for at least 2:1\. You can still save\.$/,
    'a custom copy warns below 2:1',
  );
});

test('a custom CSS snippet drives the accent picker and locks accent changes while it is on', async () => {
  const env = await setup({ themes: [] });
  const ipc = attach(env);
  const saved = await ipc.invoke('themes:cssSave', {
    themeId: 'dark',
    name: 'Dark Amber',
    css: ':root { --accent: #e0a84f; }',
  });
  assert.equal(saved.file, 'dark-amber.css');

  const locked = await ipc.invoke('themes:getAccent');
  assert.equal(locked.accent, '#e0a84f', 'the picker shows the accent the snippet applies');
  assert.equal(locked.accentHex, '#e0a84f');
  assert.equal(locked.accentLocked, true);
  assert.equal(locked.accentLockSource, 'snippet');
  assert.equal(locked.canReset, false);
  assert.equal('contrastWarning' in locked, false, 'built-in themes never send the contrast warning');
  await assert.rejects(
    ipc.invoke('themes:setAccent', '#00a86b'),
    (err) =>
      err.code === 'ACCENT_LOCKED_BY_CSS' &&
      /sets its accent in a custom CSS snippet/.test(err.message),
  );
  assert.equal(env.library.settings.themeId, 'dark');
  assert.deepEqual(ipc.persistCalls, [], 'a locked accent writes nothing');

  await ipc.invoke('themes:cssSetEnabled', {
    themeId: 'dark',
    file: saved.file,
    enabled: false,
  });
  const unlocked = await ipc.invoke('themes:getAccent');
  assert.equal(unlocked.accent, '#6f4bf0', 'an off snippet no longer changes the picker');
  assert.equal(unlocked.accentLocked, false);
  assert.equal('accentLockSource' in unlocked, false);
  assert.equal('contrastWarning' in unlocked, false, 'a readable accent sends no contrast warning');

  const payload = await ipc.invoke('themes:setAccent', '#00a86b');
  assert.equal(payload.id, 'user-dark-custom', 'the accent can be changed again while the snippet is off');
  assert.equal(payload.css.includes('--accent: #00a86b;'), true);
  await ipc.invoke('themes:cssSave', {
    themeId: 'user-dark-custom',
    name: 'Amber Copy',
    css: ':root { --accent: #e0a84f; }',
  });
  const copyLocked = await ipc.invoke('themes:getAccent');
  assert.equal(copyLocked.accent, '#e0a84f');
  assert.equal(copyLocked.accentLockSource, 'snippet');
  await assert.rejects(
    ipc.invoke('themes:resetAccent'),
    (err) =>
      err.code === 'ACCENT_LOCKED_BY_CSS' &&
      /sets its accent in a custom CSS snippet/.test(err.message),
  );

  const preview = await ipc.invoke('themes:getAccent', ':root { --accent: #bbbbbb; --on-accent: #ffffff; }');
  assert.equal(preview.accent, '#bbbbbb', 'a valid live preview accent reaches the picker');
  assert.equal(preview.accentLocked, true);
  assert.equal(preview.accentLockSource, 'snippet');
  assert.match(preview.contrastWarning, /^Contrast warning: text on the accent colour has 1\.9[0-9]:1 contrast\. Aim for at least 2:1\./, 'live preview updates the contrast warning for a custom theme');
  const previewFree = await ipc.invoke('themes:getAccent', ':root { --bg: #101820; }');
  assert.equal(previewFree.accent, '#00a86b', 'preview CSS without an accent falls back to the theme token');
  assert.equal(previewFree.accentLocked, false, 'preview CSS without an accent unlocks the picker');
  assert.equal('contrastWarning' in previewFree, false, 'a readable preview accent sends no contrast warning');
  const savedAgain = await ipc.invoke('themes:getAccent');
  assert.equal(savedAgain.accent, '#e0a84f', 'without a preview the saved snippet still drives the picker');
  assert.equal(savedAgain.accentLocked, true);
});
