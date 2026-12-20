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

function trustedEvent() {
  return {
    sender: { isDestroyed: () => true, send() {} },
    senderFrame: { url: 'app://soundboard/index.html', parent: null },
  };
}

async function invoke(channel, ...args) {
  const handler = handlers.get(channel);
  assert.ok(handler, `handler registered: ${channel}`);
  return handler(trustedEvent(), ...args);
}

test('extension IPC registers list, install, enable and disable handlers', async () => {
  const calls = [];
  const error = { state: 'error', code: 'EXTENSION_NOT_FOUND', message: 'missing', recoverable: true };
  let releaseReady;
  const readyPromise = new Promise((resolve) => {
    releaseReady = resolve;
  });
  let readyDone = false;
  const manager = {
    ready() {
      return readyPromise.then(() => {
        readyDone = true;
      });
    },
    async listAvailable() {
      calls.push(['listAvailable']);
      return { ok: true, extensions: [] };
    },
    listInstalled() {
      calls.push(['listInstalled']);
      return [];
    },
    storeWarning() {
      calls.push(['storeWarning']);
      return null;
    },
    async getDetails(id) {
      calls.push(['getDetails', id]);
      return { ok: false, error };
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
    async saveSettings(id, settings) {
      calls.push(['saveSettings', id, settings]);
      return { ok: false, error };
    },
    async removeExtension(id) {
      calls.push(['removeExtension', id]);
      return { ok: false, error };
    },
    async saveChoice(id, soundId, choice) {
      calls.push(['saveChoice', id, soundId, choice]);
      return { ok: false, error };
    },
    async emitSignal(signal) {
      calls.push(['emitSignal', signal]);
      return { ok: true, delivered: 0 };
    },
    async testSignal(id) {
      calls.push(['testSignal', id]);
      return { ok: false, error };
    },
  };

  registerExtensionsIpc(manager);
  assert.deepEqual(
    [...handlers.keys()].sort(),
    [
      'extensions:details',
      'extensions:disable',
      'extensions:enable',
      'extensions:install',
      'extensions:listAvailable',
      'extensions:listInstalled',
      'extensions:remove',
      'extensions:saveChoice',
      'extensions:saveSettings',
      'extensions:signal',
      'extensions:storeWarning',
      'extensions:testSignal',
    ],
  );

  assert.deepEqual(await invoke('extensions:listAvailable'), { ok: true, extensions: [] });
  const pendingInstalled = invoke('extensions:listInstalled');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(readyDone, false);
  assert.deepEqual(calls, [['listAvailable']], 'listInstalled waits for startup activation');
  releaseReady();
  assert.deepEqual(await pendingInstalled, []);
  assert.equal(readyDone, true);
  assert.equal(await invoke('extensions:storeWarning'), null);
  assert.equal((await invoke('extensions:details', 'sidetone-test-extension')).ok, false);
  assert.equal((await invoke('extensions:install', 'sidetone-test-extension')).ok, false);
  assert.equal((await invoke('extensions:enable', 'sidetone-test-extension')).ok, false);
  assert.equal((await invoke('extensions:disable', 'sidetone-test-extension')).ok, false);
  assert.equal(
    (await invoke('extensions:saveSettings', 'sidetone-test-extension', { label: 'Hi' })).ok,
    false,
  );
  assert.equal((await invoke('extensions:remove', 'sidetone-test-extension')).ok, false);
  assert.equal(
    (await invoke('extensions:saveChoice', 'sidetone-test-extension', 'sound-1', { label: 'Hi' })).ok,
    false,
  );
  const signal = { type: 'sound.play', soundId: 'test', name: 'Test', tags: [], volume: 0.8, source: 'ui', timestamp: 1 };
  assert.deepEqual(await invoke('extensions:signal', signal), { ok: true, delivered: 0 });
  assert.equal((await invoke('extensions:testSignal', 'sidetone-test-extension')).ok, false);
  assert.deepEqual(calls, [
    ['listAvailable'],
    ['listInstalled'],
    ['storeWarning'],
    ['getDetails', 'sidetone-test-extension'],
    ['install', 'sidetone-test-extension'],
    ['enable', 'sidetone-test-extension'],
    ['disable', 'sidetone-test-extension'],
    ['saveSettings', 'sidetone-test-extension', { label: 'Hi' }],
    ['removeExtension', 'sidetone-test-extension'],
    ['saveChoice', 'sidetone-test-extension', 'sound-1', { label: 'Hi' }],
    ['emitSignal', signal],
    ['testSignal', 'sidetone-test-extension'],
  ]);

  calls.length = 0;
  await invoke('extensions:details', 42);
  await invoke('extensions:install', 42);
  await invoke('extensions:enable', null);
  await invoke('extensions:disable', { id: 'x' });
  await invoke('extensions:saveSettings', null, { label: 'x' });
  await invoke('extensions:remove', 42);
  await invoke('extensions:saveChoice', 42, 7, { label: 'x' });
  await invoke('extensions:testSignal', 42);
  await invoke('extensions:signal', { type: 'bad' });
  assert.deepEqual(calls, [
    ['getDetails', ''],
    ['install', ''],
    ['enable', ''],
    ['disable', ''],
    ['saveSettings', '', { label: 'x' }],
    ['removeExtension', ''],
    ['saveChoice', '', 7, { label: 'x' }],
    ['testSignal', ''],
    ['emitSignal', { type: 'bad' }],
  ]);
});

test('extension IPC rejects calls from an untrusted page or a subframe', async () => {
  const untrustedEvents = [
    {
      sender: { isDestroyed: () => true, send() {} },
      senderFrame: { url: 'https://evil.example/', parent: null },
    },
    {
      sender: { isDestroyed: () => true, send() {} },
      senderFrame: { url: 'app://soundboard/index.html', parent: {} },
    },
    {
      sender: { isDestroyed: () => true, send() {} },
      senderFrame: { url: 'not a url', parent: null },
    },
    { sender: { isDestroyed: () => true, send() {} }, senderFrame: null },
  ];
  for (const event of untrustedEvents) {
    for (const [channel, handler] of handlers) {
      let result;
      try {
        result = handler(event, 'sidetone-test-extension', null, null);
      } catch (err) {
        assert.match(String(err?.message), /not allowed/, channel);
        continue;
      }
      await assert.rejects(Promise.resolve(result), /not allowed/, channel);
    }
  }
});

test('the preload API exposes the extension methods and invokes the right channels', async () => {
  const api = exposed.api;
  assert.ok(api, 'the preload exposes the api object');
  for (const name of [
    'listAvailableExtensions',
    'listInstalledExtensions',
    'getExtensionStoreWarning',
    'getExtensionDetails',
    'installExtension',
    'enableExtension',
    'disableExtension',
    'saveExtensionSettings',
    'saveExtensionChoice',
    'removeExtension',
    'emitExtensionSignal',
    'testExtensionSignal',
  ]) {
    assert.equal(typeof api[name], 'function', name);
  }

  const signal = { type: 'sound.play', soundId: 'test', name: 'Test', tags: [], volume: 0.8, source: 'ui', timestamp: 1 };
  invoked.length = 0;
  await api.listAvailableExtensions();
  await api.listInstalledExtensions();
  await api.getExtensionStoreWarning();
  await api.getExtensionDetails('sidetone-test-extension');
  await api.installExtension('sidetone-test-extension');
  await api.enableExtension('sidetone-test-extension');
  await api.disableExtension('sidetone-test-extension');
  await api.saveExtensionSettings('sidetone-test-extension', { label: 'Hi' });
  await api.saveExtensionChoice('sidetone-test-extension', 'sound-1', { label: 'Hi' });
  await api.removeExtension('sidetone-test-extension');
  await api.saveExtensionChoice('sidetone-test-extension', 'sound-1', null);
  await api.emitExtensionSignal(signal);
  await api.testExtensionSignal('sidetone-test-extension');
  assert.deepEqual(invoked, [
    ['extensions:listAvailable'],
    ['extensions:listInstalled'],
    ['extensions:storeWarning'],
    ['extensions:details', 'sidetone-test-extension'],
    ['extensions:install', 'sidetone-test-extension'],
    ['extensions:enable', 'sidetone-test-extension'],
    ['extensions:disable', 'sidetone-test-extension'],
    ['extensions:saveSettings', 'sidetone-test-extension', { label: 'Hi' }],
    ['extensions:saveChoice', 'sidetone-test-extension', 'sound-1', { label: 'Hi' }],
    ['extensions:remove', 'sidetone-test-extension'],
    ['extensions:saveChoice', 'sidetone-test-extension', 'sound-1', null],
    ['extensions:signal', signal],
    ['extensions:testSignal', 'sidetone-test-extension'],
  ]);
});
