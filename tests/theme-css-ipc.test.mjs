// Custom CSS IPC wiring: handlers, preload channels and cleanup when a custom
// theme is deleted while snippets remain as loose .css files.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import test, { after } from 'node:test';

const require = createRequire(import.meta.url);
const roots = [];
const handlers = new Map();
const invoked = [];
const exposed = {};
const fakeWindow = { id: 'main-window' };
let userData = '';
let documents = '';
let downloads = '';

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
    async showOpenDialog() {
      return { canceled: true, filePaths: [] };
    },
    async showSaveDialog() {
      return { canceled: true, filePath: '' };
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
const { defaultSettings } = require('../dist/src/shared/helpers.js');
const { THEMES } = require('../dist/src/shared/themes.js');
require('../dist/electron/preload.js');

after(async () => {
  for (const root of roots) await fsp.rm(root, { recursive: true, force: true });
});

function themeDoc() {
  return {
    format: 'sidetone-theme',
    version: 1,
    name: 'Sunset',
    description: 'Warm dark colours.',
    base: 'dark',
    tokens: Object.fromEntries(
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
    ),
  };
}

async function setup() {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'sidetone-theme-css-ipc-'));
  roots.push(root);
  userData = path.join(root, 'userData');
  documents = path.join(root, 'documents');
  downloads = path.join(root, 'downloads');
  const dir = path.join(userData, 'themes');
  await fsp.mkdir(dir, { recursive: true });
  await fsp.writeFile(path.join(dir, 'user-sunset.sbtheme'), JSON.stringify(themeDoc()), 'utf8');
  const logs = [];
  const service = createThemeService({ userData, log: (line) => logs.push(line) });
  await service.start();
  const library = {
    version: 1,
    sounds: [],
    scenes: [],
    tags: [],
    settings: { ...defaultSettings(), themeId: 'user-sunset' },
  };
  handlers.clear();
  registerThemeIpc({
    service,
    getLibrary: () => library,
    persist: async () => [],
    setWindowTheme: () => undefined,
    log: (line) => logs.push(line),
    getWin: () => fakeWindow,
    userData,
  });
  return {
    root,
    dir,
    logs,
    library,
    invoke(channel, ...args) {
      const handler = handlers.get(channel);
      assert.ok(handler, `handler registered: ${channel}`);
      return Promise.resolve(handler({ sender: {} }, ...args));
    },
  };
}

test('preload exposes the custom CSS methods on their IPC channels', async () => {
  assert.ok(exposed.api, 'api exposed');
  const list = await exposed.api.listThemeCss('dark');
  assert.equal(list.channel, 'themes:cssList');
  const load = await exposed.api.loadThemeCss('dark', 'neon.css');
  assert.deepEqual(load, { channel: 'themes:cssLoad', args: ['dark', 'neon.css'] });
  const save = await exposed.api.saveThemeCss({ themeId: 'dark', name: 'Neon', css: ':root {}' });
  assert.equal(save.channel, 'themes:cssSave');
  const rename = await exposed.api.renameThemeCss({ themeId: 'dark', file: 'neon.css', name: 'Glow' });
  assert.equal(rename.channel, 'themes:cssRename');
  const toggle = await exposed.api.setThemeCssEnabled({ themeId: 'dark', file: 'neon.css', enabled: false });
  assert.equal(toggle.channel, 'themes:cssSetEnabled');
  const del = await exposed.api.deleteThemeCss({ themeId: 'dark', file: 'neon.css' });
  assert.equal(del.channel, 'themes:cssDelete');
  assert.equal(invoked.length, 6);
  invoked.length = 0;
});

test('CSS IPC lists, saves, loads, renames and deletes loose snippet files', async () => {
  const env = await setup();
  const css = ':root { --accent: #ff0000; }';
  const saved = await env.invoke('themes:cssSave', { themeId: 'user-sunset', name: 'Neon', css });
  assert.equal(saved.file, 'neon.css');
  assert.equal(saved.name, 'Neon');
  assert.equal(fs.existsSync(path.join(env.dir, 'neon.css')), true);
  assert.equal(fs.existsSync(path.join(env.dir, 'user-sunset.sbtheme')), true);

  const listed = await env.invoke('themes:cssList', 'user-sunset');
  assert.deepEqual(listed.snippets, [
    { file: 'neon.css', name: 'Neon', themeId: 'user-sunset', enabled: true },
  ]);
  assert.equal(listed.activeFile, 'neon.css');
  assert.equal((await env.invoke('themes:cssList', 'dark')).snippets.length, 0);
  const loaded = await env.invoke('themes:cssLoad', 'user-sunset', 'neon.css');
  assert.equal(loaded.css, css);
  assert.equal(loaded.name, 'Neon');

  const turnedOff = await env.invoke('themes:cssSetEnabled', {
    themeId: 'user-sunset',
    file: 'neon.css',
    enabled: false,
  });
  assert.equal(turnedOff.enabled, false);
  assert.equal(turnedOff.css, css, 'turning off keeps the CSS text');
  assert.equal((await env.invoke('themes:cssList', 'user-sunset')).snippets[0].enabled, false);
  const turnedOn = await env.invoke('themes:cssSetEnabled', {
    themeId: 'user-sunset',
    file: 'neon.css',
    enabled: true,
  });
  assert.equal(turnedOn.enabled, true);

  const renamed = await env.invoke('themes:cssRename', { themeId: 'user-sunset', file: 'neon.css', name: 'Warm Glow' });
  assert.equal(renamed.file, 'warm-glow.css');
  assert.equal(renamed.name, 'Warm Glow');
  assert.deepEqual(
    (await fsp.readdir(env.dir)).filter((name) => name.endsWith('.css')),
    ['warm-glow.css'],
  );
  const removed = await env.invoke('themes:cssDelete', { themeId: 'user-sunset', file: 'warm-glow.css' });
  assert.equal(removed.deletedFile, 'warm-glow.css');
  assert.equal(removed.activeFile, null);
  assert.deepEqual(
    (await fsp.readdir(env.dir)).filter((name) => name.endsWith('.css')),
    [],
  );
  await assert.rejects(
    () => env.invoke('themes:cssSave', { themeId: 'dark', file: 'neon.css', css: 'body { display: none; }' }),
    (err) => /:root/i.test(err.message),
  );
});

test('deleting a custom theme removes its snippets and keeps snippets of other themes', async () => {
  const env = await setup();
  await env.invoke('themes:cssSave', { themeId: 'user-sunset', name: 'Neon', css: ':root { --accent: #ff0000; }' });
  await env.invoke('themes:cssSave', { themeId: 'user-sunset', name: 'Second', css: ':root { --accent: #00ff00; }' });
  await env.invoke('themes:cssSave', { themeId: 'dark', name: 'Default Glow', css: ':root { --accent: #0000ff; }' });
  const result = await env.invoke('themes:delete', 'user-sunset');
  assert.equal(result.deletedId, 'user-sunset');
  assert.equal(result.fellBack, true);
  assert.equal(env.library.settings.themeId, 'dark');
  assert.equal(fs.existsSync(path.join(env.dir, 'user-sunset.sbtheme')), false);
  assert.deepEqual(
    (await fsp.readdir(env.dir)).filter((name) => name.endsWith('.css')),
    ['default-glow.css'],
  );
  const darkList = await env.invoke('themes:cssList', 'dark');
  assert.deepEqual(darkList.snippets.map((snippet) => snippet.name), ['Default Glow']);
});
