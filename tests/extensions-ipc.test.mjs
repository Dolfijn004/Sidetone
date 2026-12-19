// The step-2 extension IPC channels and preload API are wired to the manager.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const handlers = new Map();
const invoked = [];
const exposed = {};

const electronMock = {
  ipcMain: {
    handle(channel, handler) {
      if (handlers.has(channel)) throw new Error(`duplicate handler: ${channel}`);
      handlers.set(channel, handler);
    },
  },
  ipcRenderer: {
    invoke(channel, ...args) {
      invoked.push([channel, ...args]);
      return Promise.resolve({ channel, args });
    },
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

const { registerExtensionsIpc } = require('../dist/electron/ipc-extensions.js');
require('../dist/electron/preload.js');

async function invoke(channel, ...args) {
  const handler = handlers.get(channel);
  assert.ok(handler, `handler registered: ${channel}`);
  return handler({ sender: { isDestroyed: () => true, send() {} } }, ...args);
}

test('extension IPC registers list, install, enable and disable handlers', async () => {
  const calls = [];
  const error = { state: 'error', code: 'EXTENSION_NOT_FOUND', message: 'missing', recoverable: true };
  const manager = {
    async listAvailable() {
      calls.push(['listAvailable']);
      return { ok: true, extensions: [] };
    },
    listInstalled() {
      calls.push(['listInstalled']);
      return [];
    },
    async install(id) {
      calls.push(['install', id]);
      return { ok: false, error };
    },
    async enable(id) {
      calls.push(['enable', id]);
      return { ok: false, error };
    },
    async disable(id) {
      calls.push(['disable', id]);
      return { ok: false, error };
    },
  };

  registerExtensionsIpc(manager);
  assert.deepEqual(
    [...handlers.keys()].sort(),
    [
      'extensions:disable',
      'extensions:enable',
      'extensions:install',
      'extensions:listAvailable',
      'extensions:listInstalled',
    ],
  );

  assert.deepEqual(await invoke('extensions:listAvailable'), { ok: true, extensions: [] });
  assert.deepEqual(await invoke('extensions:listInstalled'), []);
  assert.equal((await invoke('extensions:install', 'sidetone-test-extension')).ok, false);
  assert.equal((await invoke('extensions:enable', 'sidetone-test-extension')).ok, false);
  assert.equal((await invoke('extensions:disable', 'sidetone-test-extension')).ok, false);
  assert.deepEqual(calls, [
    ['listAvailable'],
    ['listInstalled'],
    ['install', 'sidetone-test-extension'],
    ['enable', 'sidetone-test-extension'],
    ['disable', 'sidetone-test-extension'],
  ]);

  calls.length = 0;
  await invoke('extensions:install', 42);
  await invoke('extensions:enable', null);
  await invoke('extensions:disable', { id: 'x' });
  assert.deepEqual(calls, [
    ['install', ''],
    ['enable', ''],
    ['disable', ''],
  ]);
});

test('the preload API exposes the extension methods and invokes the right channels', async () => {
  const api = exposed.api;
  assert.ok(api, 'the preload exposes the api object');
  for (const name of [
    'listAvailableExtensions',
    'listInstalledExtensions',
    'installExtension',
    'enableExtension',
    'disableExtension',
  ]) {
    assert.equal(typeof api[name], 'function', name);
  }

  invoked.length = 0;
  await api.listAvailableExtensions();
  await api.listInstalledExtensions();
  await api.installExtension('sidetone-test-extension');
  await api.enableExtension('sidetone-test-extension');
  await api.disableExtension('sidetone-test-extension');
  assert.deepEqual(invoked, [
    ['extensions:listAvailable'],
    ['extensions:listInstalled'],
    ['extensions:install', 'sidetone-test-extension'],
    ['extensions:enable', 'sidetone-test-extension'],
    ['extensions:disable', 'sidetone-test-extension'],
  ]);
});
