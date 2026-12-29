// Safe mode: startup flags, Escape detection, Dark fallback, read-only theme
// IPC, byte-for-byte profile preservation and relaunch arguments.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import test, { after } from 'node:test';

const require = createRequire(import.meta.url);
const { THEMES } = require('../dist/src/shared/themes.js');
const { defaultSettings } = require('../dist/src/shared/helpers.js');
const {
  DISABLE_THEME_CSS_FLAG,
  RESET_THEME_FLAG,
  SAFE_MODE_FLAG,
  SAFE_MODE_NOTICE,
  SAFE_MODE_THEME_BLOCK_MESSAGE,
  SAFE_MODE_CSS_BLOCK_MESSAGE,
  THEME_CSS_DISABLED_MESSAGE,
  sessionModeFromArgv,
} = require('../dist/src/shared/safe-mode.js');
const {
  createStartupEscapeWatcher,
  isEscapeInput,
  loadStartupWindow,
  relaunchArgs,
  STARTUP_GATE_HTML,
} = require('../dist/electron/safe-mode.js');

const BUILTIN_IDS = THEMES.map((theme) => theme.id);
const roots = [];
let userData = '';
let documents = '';
let downloads = '';
const handlers = new Map();
const invoked = [];
const exposed = {};
const fakeWindow = { id: 'main-window' };
let preloadMode = { safeMode: true, themeCssDisabled: true };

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
    sendSync(channel) {
      if (channel === 'safe-mode:state') return preloadMode;
      if (channel === 'theme:initial') return { id: 'dark', css: ':root {}' };
      return undefined;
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
    async showOpenDialog() {
      return { canceled: true, filePaths: [] };
    },
    async showSaveDialog() {
      return { canceled: true, filePath: '' };
    },
  },
  shell: {
    async trashItem() {},
    async openPath() {
      return '';
    },
    showItemInFolder() {},
    async openExternal() {},
  },
  clipboard: { writeText() {} },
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
const { createThemeCssStore } = require('../dist/electron/theme-css.js');
const { registerThemeIpc } = require('../dist/electron/ipc-themes.js');
const {
  activeThemeBackground,
  activeThemePayload,
  listThemeSummaries,
} = require('../dist/electron/theme-selection.js');
const { getLibrary, loadLibrary, setLibrary } = require('../dist/electron/ipc-library-store.js');
const { registerLibraryIpc } = require('../dist/electron/ipc-library.js');
const { registerSafeModeIpc } = require('../dist/electron/ipc-safe-mode.js');
require('../dist/electron/preload.js');

after(async () => {
  for (const root of roots) await fsp.rm(root, { recursive: true, force: true });
});

const CORE = Object.fromEntries(
  [
    '--bg',
    '--sidebar',
    '--surface',
    '--surface-2',
    '--surface-3',
    '--text',
    '--muted',
    '--line',
    '--accent',
    '--accent-soft',
    '--accent-text',
    '--danger',
    '--danger-soft',
    '--ok',
    '--ok-soft',
    '--warn',
  ].map((token) => [token, THEMES[0].tokens[token]]),
);

const HARBOR_CSS = '/* HARBOR_THEME_CSS */\n:root {\n  --bg: #101820;\n}\n';
const GLOW_CSS = ':root {\n  --accent: #ff0055;\n}\n';
const GLOW_FILE = `/* sidetone-snippet {"name":"Harbor Glow","theme":"user-harbor","enabled":true} */\n${GLOW_CSS}`;

function tempRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sidetone-safe-mode-'));
  roots.push(root);
  return root;
}

function snapshotProfile(dir) {
  const result = new Map();
  const walk = (current, prefix) => {
    if (!fs.existsSync(current)) return;
    for (const entry of fs.readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(current, entry.name);
      const name = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(full, name);
      else if (entry.name !== 'sidetone.log') result.set(name, fs.readFileSync(full, 'utf8'));
    }
  };
  for (const name of ['library.json', 'library.json.bak']) {
    const full = path.join(dir, name);
    if (fs.existsSync(full)) result.set(name, fs.readFileSync(full, 'utf8'));
  }
  walk(path.join(dir, 'themes'), 'themes');
  return result;
}

async function setupProfile() {
  const root = tempRoot();
  userData = path.join(root, 'userData');
  documents = path.join(root, 'documents');
  downloads = path.join(root, 'downloads');
  const themesDir = path.join(userData, 'themes');
  const harborDir = path.join(themesDir, 'user-harbor');
  await fsp.mkdir(harborDir, { recursive: true });
  await fsp.mkdir(documents, { recursive: true });
  await fsp.writeFile(
    path.join(harborDir, 'theme.json'),
    JSON.stringify(
      {
        format: 'sidetone-theme',
        version: 2,
        name: 'Harbor',
        description: 'Harbor test theme.',
        base: 'dark',
        tokens: { ...CORE, '--bg': '#101418', '--accent': '#d97757' },
      },
      null,
      2,
    ),
    'utf8',
  );
  await fsp.writeFile(path.join(harborDir, 'theme.css'), HARBOR_CSS, 'utf8');
  await fsp.writeFile(path.join(themesDir, 'harbor-glow.css'), GLOW_FILE, 'utf8');
  const library = {
    version: 1,
    sounds: [],
    scenes: [],
    collectionColors: {},
    tags: [],
    settings: { ...defaultSettings(), themeId: 'user-harbor', masterVolume: 0.42, closeToTray: false },
  };
  await fsp.writeFile(path.join(userData, 'library.json'), JSON.stringify(library, null, 2), 'utf8');
  // Keep the pre-safe-mode library so loadLibrary can read the test profile.
  const before = snapshotProfile(userData);
  return { root, themesDir, library, before };
}

function activeHandler(channel, eventArgs = {}) {
  const handler = handlers.get(channel);
  assert.ok(handler, `handler registered: ${channel}`);
  return handler;
}

async function invoke(channel, ...args) {
  return await activeHandler(channel)({ sender: {} }, ...args);
}

function initialPayload() {
  const event = {};
  activeHandler('theme:initial')(event);
  return event.returnValue;
}

function attachThemeIpc({ service, library, sessionMode }) {
  handlers.clear();
  const persistCalls = [];
  const windowThemes = [];
  const logs = [];
  registerThemeIpc({
    service,
    getLibrary: () => library,
    persist: async (register = false) => {
      persistCalls.push(register);
      return [];
    },
    setWindowTheme: (themeId) => windowThemes.push(themeId),
    log: (line) => logs.push(line),
    getWin: () => fakeWindow,
    userData,
    sessionMode,
  });
  return { persistCalls, windowThemes, logs };
}

test('safe mode starts from --safe-mode and --disable-theme-css is a CSS-only skip', () => {
  assert.deepEqual(sessionModeFromArgv([]), { safeMode: false, themeCssDisabled: false });
  assert.deepEqual(sessionModeFromArgv([SAFE_MODE_FLAG]), { safeMode: true, themeCssDisabled: true });
  assert.deepEqual(sessionModeFromArgv([DISABLE_THEME_CSS_FLAG]), {
    safeMode: false,
    themeCssDisabled: true,
  });
  assert.deepEqual(sessionModeFromArgv([RESET_THEME_FLAG]), { safeMode: false, themeCssDisabled: false });
  assert.match(SAFE_MODE_NOTICE, /^Safe mode is on\. Your theme and custom CSS are skipped this session\.$/);
  assert.match(STARTUP_GATE_HTML, /Hold Esc to start in safe mode/);
  assert.match(STARTUP_GATE_HTML, /Starting/);
});

test('holding Escape during startup triggers safe mode, even when the window loads fast', () => {
  let now = 1000;
  const watcher = createStartupEscapeWatcher({ minimumMs: 450, now: () => now });
  assert.equal(isEscapeInput({ type: 'keyDown', key: 'Escape' }), true);
  assert.equal(isEscapeInput({ type: 'keyDown', key: 'Escape', isAutoRepeat: true }), true);
  assert.equal(isEscapeInput({ type: 'keyDown', code: 'Escape' }), true);
  assert.equal(isEscapeInput({ type: 'keyUp', key: 'Escape' }), false);
  assert.equal(isEscapeInput({ type: 'keyDown', key: 'a' }), false);
  assert.equal(watcher.handleInput({ type: 'keyUp', key: 'Escape' }), false);
  assert.equal(watcher.handleInput({ type: 'keyDown', key: 'Escape', isAutoRepeat: true }), true);
  assert.equal(watcher.triggered, true);
  assert.equal(watcher.remainingMs(), 450, 'a fast window load still waits for the key window');
  now = 1450;
  assert.equal(watcher.remainingMs(), 0);
});

function fakeLoadWindow() {
  const winListeners = new Map();
  const webContentsListeners = new Map();
  let destroyed = false;
  const window = {
    isDestroyed: () => destroyed,
    once(event, listener) {
      winListeners.set(event, listener);
      return window;
    },
    removeListener(event, listener) {
      if (winListeners.get(event) === listener) winListeners.delete(event);
      return window;
    },
    emit(event) {
      const listener = winListeners.get(event);
      if (listener) {
        winListeners.delete(event);
        listener();
      }
    },
    webContents: {
      once(event, listener) {
        webContentsListeners.set(event, listener);
        return window.webContents;
      },
      removeListener(event, listener) {
        if (webContentsListeners.get(event) === listener) webContentsListeners.delete(event);
        return window.webContents;
      },
      emit(event) {
        const listener = webContentsListeners.get(event);
        if (listener) {
          webContentsListeners.delete(event);
          listener();
        }
      },
      reload() {
        window.reloads += 1;
      },
    },
    reloads: 0,
    close() {
      destroyed = true;
      window.emit('closed');
    },
  };
  return window;
}

test('Escape held during a fast startup reloads the hidden window once and shows it only after that reload', async () => {
  let now = 0;
  const watcher = createStartupEscapeWatcher({ minimumMs: 450, now: () => now });
  const win = fakeLoadWindow();
  let safe = false;
  const waits = [];
  let settled = false;
  const flow = loadStartupWindow(win, {
    watcher,
    isSafeMode: () => safe,
    wait: async (ms) => {
      waits.push(ms);
      // The user still holds Escape while the startup gate enforces its minimum time.
      watcher.handleInput({ type: 'keyDown', key: 'Escape', isAutoRepeat: true });
      safe = true;
      now += ms;
    },
  });
  flow.then(() => {
    settled = true;
  });
  await Promise.resolve();
  assert.equal(win.reloads, 0);
  // The initial window load finishes immediately, faster than the minimum gate time.
  win.webContents.emit('did-finish-load');
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(waits, [450], 'fast load still waits for the key window');
  assert.equal(win.reloads, 1, 'Escape during the gate reloads the hidden window in safe mode');
  assert.equal(settled, false, 'the window must not be shown while the safe-mode reload is still loading');
  win.webContents.emit('did-finish-load');
  await flow;
  assert.equal(settled, true);
});

test('a normal fast startup waits for the key window and does not reload', async () => {
  let now = 0;
  const watcher = createStartupEscapeWatcher({ minimumMs: 450, now: () => now });
  const win = fakeLoadWindow();
  const waits = [];
  const flow = loadStartupWindow(win, {
    watcher,
    isSafeMode: () => false,
    wait: async (ms) => {
      waits.push(ms);
      now += ms;
    },
  });
  await Promise.resolve();
  win.webContents.emit('did-finish-load');
  await flow;
  assert.deepEqual(waits, [450]);
  assert.equal(win.reloads, 0);
});

test('normal relaunch clears session flags while a safe relaunch adds --safe-mode', () => {
  const base = ['electron.exe', '.', '--test-extensions', SAFE_MODE_FLAG, DISABLE_THEME_CSS_FLAG, '--reset-theme'];
  const normal = relaunchArgs(base, false);
  assert.deepEqual(normal, ['.', '--test-extensions']);
  assert.deepEqual(sessionModeFromArgv(normal), { safeMode: false, themeCssDisabled: false });
  const safe = relaunchArgs(base, true);
  assert.deepEqual(safe, ['.', '--test-extensions', SAFE_MODE_FLAG]);
  assert.deepEqual(sessionModeFromArgv(safe), { safeMode: true, themeCssDisabled: true });
});

test('safe-mode profile load keeps the saved theme id and leaves library and theme bytes unchanged', async () => {
  const { library, before } = await setupProfile();
  loadLibrary({ isThemeAvailable: (id) => id === 'user-harbor', preserveThemeId: true });
  assert.equal(getLibrary().settings.themeId, 'user-harbor', 'the saved active theme id is kept in memory');
  assert.equal(getLibrary().settings.masterVolume, 0.42);
  assert.deepEqual(snapshotProfile(userData), before, 'safe-mode startup does not rewrite profile files');
  assert.ok(library.settings.themeId === 'user-harbor');
});

test('safe mode uses Dark without own themes or CSS, blocks all theme/CSS writes and keeps files byte-for-byte', async () => {
  const { library, before } = await setupProfile();
  const service = createThemeService({ userData, log: () => undefined });
  await service.start();
  const cssStore = createThemeCssStore({ userData, log: () => undefined });
  let mode = { safeMode: true, themeCssDisabled: true };
  const ipc = attachThemeIpc({ service, library, sessionMode: () => mode });

  assert.deepEqual(
    (await invoke('themes:list')).map((theme) => theme.id),
    BUILTIN_IDS,
    'custom themes are skipped from the list',
  );
  const active = await invoke('themes:getActive');
  assert.equal(active.id, 'dark');
  assert.match(active.css, /--bg: #0b0d12;/);
  assert.doesNotMatch(active.css, /HARBOR_THEME_CSS|--bg: #101820/);
  assert.deepEqual(active, initialPayload());
  const accent = await invoke('themes:getAccent');
  assert.equal(accent.themeId, 'dark');
  assert.equal(accent.accentLocked, false);
  assert.deepEqual(await invoke('themes:cssList', 'user-harbor'), {
    themeId: 'user-harbor',
    snippets: [],
    activeFile: null,
  });

  const blocked = [
    ['themes:setActive', 'user-harbor'],
    ['themes:setAccent', '#ff0000'],
    ['themes:resetAccent'],
    ['themes:delete', 'user-harbor'],
    ['themes:duplicate', 'dark'],
    ['themes:import'],
    ['themes:export', 'user-harbor'],
    ['themes:getEditor', 'user-harbor'],
    ['themes:saveEditor', { themeId: 'user-harbor', tokens: CORE, changedTokens: [] }],
    ['themes:cssLoad', 'user-harbor', 'harbor-glow.css'],
    ['themes:cssSave', { themeId: 'user-harbor', name: 'Neon', css: ':root { --accent: #ff0000; }' }],
    ['themes:cssRename', { themeId: 'user-harbor', file: 'harbor-glow.css', name: 'Other' }],
    ['themes:cssSetEnabled', { themeId: 'user-harbor', file: 'harbor-glow.css', enabled: false }],
    ['themes:cssDelete', { themeId: 'user-harbor', file: 'harbor-glow.css' }],
  ];
  for (const [channel, ...args] of blocked) {
    await assert.rejects(
      invoke(channel, ...args),
      (err) => {
        const message = String(err?.message ?? err);
        assert.match(message, /safe mode/i, `${channel} explains safe mode`);
        return true;
      },
      `${channel} is blocked in safe mode`,
    );
  }
  assert.equal(ipc.persistCalls.length, 0, 'no theme selection or edit is persisted');
  assert.equal(ipc.windowThemes.length, 0);
  assert.deepEqual(snapshotProfile(userData), before, 'saved active theme, themes, snippets and settings stay byte-for-byte equal');

  // A normal start with the same handlers (after relaunch) sees the saved theme,
  // its theme.css and snippets again.
  mode = { safeMode: false, themeCssDisabled: false };
  const restored = await invoke('themes:getActive');
  assert.equal(restored.id, 'user-harbor');
  assert.match(restored.css, /HARBOR_THEME_CSS/);
  assert.deepEqual((await invoke('themes:list')).filter((theme) => theme.source === 'user').map((theme) => theme.id), ['user-harbor']);
  assert.deepEqual(
    (await invoke('themes:cssList', 'user-harbor')).snippets.map((snippet) => snippet.file),
    ['harbor-glow.css'],
  );
  const loadedSnippet = await invoke('themes:cssLoad', 'user-harbor', 'harbor-glow.css');
  assert.equal(loadedSnippet.css, GLOW_CSS);
  assert.ok(cssStore);
  assert.deepEqual(snapshotProfile(userData), before, 'reading in normal mode does not rewrite files either');
});

test('--disable-theme-css skips theme.css and snippets but keeps the selected theme', async () => {
  const { library, before } = await setupProfile();
  const service = createThemeService({ userData, log: () => undefined });
  await service.start();
  let mode = { safeMode: false, themeCssDisabled: true };
  attachThemeIpc({ service, library, sessionMode: () => mode });

  const harborCard = (await invoke('themes:list')).find((theme) => theme.id === 'user-harbor');
  assert.equal(harborCard.swatches['--bg'], '#101418', 'card swatches do not use theme.css while CSS is skipped');
  const active = await invoke('themes:getActive');
  assert.equal(active.id, 'user-harbor');
  assert.doesNotMatch(active.css, /HARBOR_THEME_CSS|--bg: #101820/);
  assert.match(active.css, /--bg: #101418;/);
  assert.deepEqual(await invoke('themes:cssList', 'user-harbor'), {
    themeId: 'user-harbor',
    snippets: [],
    activeFile: null,
  });
  await assert.rejects(
    invoke('themes:cssLoad', 'user-harbor', 'harbor-glow.css'),
    (err) => String(err?.message ?? err).includes(THEME_CSS_DISABLED_MESSAGE),
  );
  await assert.rejects(
    invoke('themes:cssSave', { themeId: 'user-harbor', name: 'Neon', css: ':root { --accent: #ff0000; }' }),
    (err) => String(err?.message ?? err).includes(THEME_CSS_DISABLED_MESSAGE),
  );
  assert.equal(
    activeThemeBackground(service, 'user-harbor', undefined, { disableThemeCss: true }),
    '#101418',
  );
  assert.equal(activeThemeBackground(service, 'user-harbor'), '#101820');
  assert.equal(activeThemePayload(service, 'user-harbor', undefined, { disableThemeCss: true }).id, 'user-harbor');
  assert.deepEqual(listThemeSummaries(service, { safeMode: true }).map((theme) => theme.id), BUILTIN_IDS);
  assert.deepEqual(snapshotProfile(userData), before);

  mode = { safeMode: false, themeCssDisabled: false };
  assert.match((await invoke('themes:getActive')).css, /HARBOR_THEME_CSS/);
  const normalHarborCard = (await invoke('themes:list')).find((theme) => theme.id === 'user-harbor');
  assert.equal(normalHarborCard.swatches['--bg'], '#101820', 'theme.css swatches return on a normal start');
});

test('--disable-theme-css keeps skipped CSS out of accent lock, previews, edits and resets', async () => {
  const { library, before } = await setupProfile();
  const service = createThemeService({ userData, log: () => undefined });
  await service.start();
  let mode = { safeMode: false, themeCssDisabled: true };
  const ipc = attachThemeIpc({ service, library, sessionMode: () => mode });

  const info = await invoke('themes:getAccent');
  assert.equal(info.accentLocked, false, 'theme.css and snippets do not lock the accent while CSS is off');
  assert.equal(info.accent, '#d97757');
  const preview = await invoke('themes:getAccent', ':root { --accent: #00ff00; }');
  assert.equal(preview.accentLocked, false, 'skipped preview CSS cannot lock or tint the accent');
  assert.equal(preview.accent, '#d97757');
  const selected = await invoke('themes:setActive', 'user-harbor');
  assert.match(selected.css, /--bg: #101418;/);
  assert.doesNotMatch(
    selected.css,
    /HARBOR_THEME_CSS|--accent: #ff0055;/,
    'selecting a theme card skips theme.css and snippets while CSS is off',
  );

  const payload = await invoke('themes:setAccent', '#00a86b');
  assert.match(payload.css, /--accent: #00a86b;/);
  assert.doesNotMatch(payload.css, /HARBOR_THEME_CSS/, 'an accent payload skips theme.css while CSS is off');
  const copyId = library.settings.themeId;
  assert.notEqual(copyId, 'user-harbor');
  assert.equal(service.getTheme(copyId).themeCss, undefined, 'the accent copy does not take the skipped theme.css');
  assert.equal(ipc.persistCalls.length, 1);

  const reset = await invoke('themes:resetAccent');
  assert.match(reset.css, /--accent: #d97757;/);
  assert.doesNotMatch(reset.css, /HARBOR_THEME_CSS/, 'a reset payload skips theme.css while CSS is off');
  assert.equal(service.getTheme(copyId).tokens['--accent'], '#d97757');
  const duplicated = await invoke('themes:duplicate', 'user-harbor');
  assert.doesNotMatch(
    duplicated.active.css,
    /HARBOR_THEME_CSS/,
    'a duplicate payload skips theme.css while CSS is off',
  );

  // The skipped CSS is read again on a normal start and still locks the source theme.
  library.settings.themeId = 'user-harbor';
  mode = { safeMode: false, themeCssDisabled: false };
  const locked = await invoke('themes:getAccent');
  assert.equal(locked.accentLocked, true, 'snippet overrides lock the accent when CSS is on');
  assert.equal(locked.accent, '#ff0055');
  assert.equal(locked.accentLockSource, 'snippet');
  await assert.rejects(
    invoke('themes:setAccent', '#00a86b'),
    (err) => /custom CSS snippet/.test(String(err?.message ?? err)),
  );
  assert.deepEqual(snapshotProfile(userData).get('themes/harbor-glow.css'), before.get('themes/harbor-glow.css'));
  await service.stop();
});

test('library settings and unload flush are no-ops in safe mode', async () => {
  const { before } = await setupProfile();
  loadLibrary({ isThemeAvailable: (id) => id === 'user-harbor', preserveThemeId: true });
  assert.equal(getLibrary().settings.themeId, 'user-harbor');
  handlers.clear();
  const persistCalls = [];
  const session = { safeMode: true, themeCssDisabled: true };
  registerLibraryIpc({
    persist: async () => {
      persistCalls.push('persist');
      return [];
    },
    applyLoginItem() {},
    updateTrayMenu() {},
    showWindow() {},
    ensureLinuxSink: async () => '',
    linuxFuseReport: async () => ({ present: true, hint: '' }),
    diagnosticsReport: () => '',
    scanSoundsFolder: async () => [],
    isThemeAvailable: (id) => id === 'user-harbor',
    themeBackground: () => '#0b0d12',
    getThemeService: () => null,
    getThemeCssStore: () => null,
    enqueueTheme: (task) => Promise.resolve().then(task),
    sessionMode: () => session,
  });

  await invoke('library:patchSettings', {
    ...defaultSettings(),
    themeId: 'light',
    masterVolume: 0.1,
  });
  assert.equal(getLibrary().settings.themeId, 'user-harbor');
  assert.equal(getLibrary().settings.masterVolume, 0.42);
  const event = { returnValue: null };
  activeHandler('library:flushSync')(event, {
    sounds: [],
    deletedIds: [],
    settings: { ...defaultSettings(), themeId: 'light', masterVolume: 0.1 },
    scenes: [],
  });
  assert.equal(event.returnValue, true);
  assert.deepEqual(persistCalls, []);
  assert.deepEqual(snapshotProfile(userData), before);
});

test('safe-mode profile load never rewrites a malformed saved theme id', async () => {
  const root = tempRoot();
  userData = path.join(root, 'userData');
  documents = path.join(root, 'documents');
  downloads = path.join(root, 'downloads');
  await fsp.mkdir(userData, { recursive: true });
  await fsp.mkdir(documents, { recursive: true });
  await fsp.mkdir(downloads, { recursive: true });
  await fsp.writeFile(
    path.join(userData, 'library.json'),
    JSON.stringify({
      version: 1,
      sounds: [],
      scenes: [],
      collectionColors: {},
      tags: [],
      settings: { ...defaultSettings(), themeId: 42 },
    }),
    'utf8',
  );
  const before = snapshotProfile(userData);
  loadLibrary({ preserveThemeId: true, isThemeAvailable: () => false });
  assert.equal(getLibrary().settings.themeId, 'dark');
  assert.deepEqual(snapshotProfile(userData), before, 'safe mode does not write a theme fallback on load');
});

test('safe-mode IPC reports session state and restart outcomes through one channel', () => {
  handlers.clear();
  let restarts = 0;
  let relaunchOk = true;
  const session = { safeMode: true, themeCssDisabled: true };
  registerSafeModeIpc({
    getSessionMode: () => session,
    restartNormally: () => {
      restarts += 1;
      return relaunchOk;
    },
  });
  const event = {};
  activeHandler('safe-mode:state')(event);
  assert.deepEqual(event.returnValue, session);
  assert.equal(activeHandler('safe-mode:restart-normally')({ sender: {} }), true);
  relaunchOk = false;
  assert.equal(activeHandler('safe-mode:restart-normally')({ sender: {} }), false);
  assert.equal(restarts, 2);
});


test('preload exposes safeMode, themeCssDisabled and restartNormally', async () => {
  assert.equal(exposed.api.safeMode, true);
  assert.equal(exposed.api.themeCssDisabled, true);
  invoked.length = 0;
  await exposed.api.restartNormally();
  assert.deepEqual(invoked, [['safe-mode:restart-normally']]);
});

// Keep the block message assertion in the test file so wording changes are caught.
test('safe-mode block messages are English and mention restarting normally', () => {
  assert.match(SAFE_MODE_THEME_BLOCK_MESSAGE, /Safe mode is on\./);
  assert.match(SAFE_MODE_THEME_BLOCK_MESSAGE, /Restart normally/);
  assert.match(SAFE_MODE_CSS_BLOCK_MESSAGE, /Safe mode is on\./);
  assert.match(SAFE_MODE_CSS_BLOCK_MESSAGE, /Restart normally/);
});
