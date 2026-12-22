// Updater install guard and failure recovery, with Electron and electron-updater mocked.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import test, { after } from 'node:test';

const require = createRequire(import.meta.url);
const handlers = new Map();
const windows = [];

// updateMode() needs an installed app, AppImage or package; a Linux source run is 'none'.
const originalAppImage = process.env.APPIMAGE;
const originalDisableUpdates = process.env.SOUNDBOARD_DISABLE_UPDATES;
if (process.platform !== 'win32') process.env.APPIMAGE = '/tmp/Sidetone.AppImage';
delete process.env.SOUNDBOARD_DISABLE_UPDATES;
after(() => {
  if (originalAppImage === undefined) delete process.env.APPIMAGE;
  else process.env.APPIMAGE = originalAppImage;
  if (originalDisableUpdates === undefined) delete process.env.SOUNDBOARD_DISABLE_UPDATES;
  else process.env.SOUNDBOARD_DISABLE_UPDATES = originalDisableUpdates;
});

const electronMock = {
  app: { isPackaged: true, getVersion: () => '1.2.3' },
  BrowserWindow: { getAllWindows: () => windows },
  clipboard: { writeText() {} },
  ipcMain: {
    handle(channel, handler) {
      handlers.set(channel, handler);
    },
  },
  shell: { openExternal: async () => undefined },
};

const updaterModuleMock = { autoUpdater: null };

function stubModule(name, exports) {
  const entry = require.resolve(name);
  require.cache[entry] = {
    id: entry,
    filename: entry,
    loaded: true,
    children: [],
    paths: [],
    exports,
  };
}

stubModule('electron', electronMock);
stubModule('electron-updater', updaterModuleMock);

const { createUpdater } = require('../dist/electron/updater.js');

function fakeAutoUpdater() {
  const fake = new EventEmitter();
  fake.logger = null;
  fake.autoDownload = false;
  fake.autoInstallOnAppQuit = false;
  fake.allowPrerelease = false;
  fake.disableWebInstaller = false;
  fake.checkForUpdates = async () => null;
  fake.downloadUpdate = async () => undefined;
  fake.setFeedURL = () => undefined;
  fake.quitAndInstall = () => undefined;
  updaterModuleMock.autoUpdater = fake;
  return fake;
}

function readyUpdater(updater, fake, version = '1.3.0') {
  fake.emit('update-downloaded', { version });
  assert.equal(updater.getState().status, 'ready');
}

function makeUpdater(options) {
  const logs = [];
  const updater = createUpdater({ log: (message) => logs.push(message), ...options });
  updater.registerIpc();
  return { updater, logs };
}

test('a second install click while extensions shut down does not quit twice', async () => {
  const fake = fakeAutoUpdater();
  let quitCalls = 0;
  fake.quitAndInstall = () => {
    quitCalls += 1;
  };
  let beforeCalls = 0;
  let releaseShutdown;
  const shutdownGate = new Promise((resolve) => {
    releaseShutdown = resolve;
  });
  const { updater } = makeUpdater({
    beforeInstall: async () => {
      beforeCalls += 1;
      await shutdownGate;
    },
  });
  readyUpdater(updater, fake);
  const install = handlers.get('updates:install');
  const first = install();
  const second = install();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(beforeCalls, 1, 'only one install waits on shutdown');
  assert.equal(quitCalls, 0, 'quitAndInstall waits for shutdown');
  releaseShutdown();
  await Promise.all([first, second]);
  assert.equal(beforeCalls, 1);
  assert.equal(quitCalls, 1, 'quitAndInstall is called once');
  assert.equal(updater.getState().status, 'ready');
});

test('a failed installer start calls installFailed, shows the error and can be retried', async () => {
  const fake = fakeAutoUpdater();
  let attempts = 0;
  fake.quitAndInstall = () => {
    attempts += 1;
    throw new Error('installer failed to start');
  };
  let failedCalls = 0;
  const { updater } = makeUpdater({
    beforeInstall: async () => undefined,
    installFailed: () => {
      failedCalls += 1;
    },
  });
  readyUpdater(updater, fake);
  await handlers.get('updates:install')();
  assert.equal(attempts, 1);
  assert.equal(failedCalls, 1);
  assert.equal(updater.getState().status, 'error');
  assert.match(updater.getState().error, /installer failed to start/);

  readyUpdater(updater, fake);
  await handlers.get('updates:install')();
  assert.equal(attempts, 2, 'the in-flight guard resets after a failed install');
  assert.equal(failedCalls, 2);
});

test('a silent quitAndInstall return releases the install guard for a retry', async () => {
  const fake = fakeAutoUpdater();
  let quitCalls = 0;
  let beforeCalls = 0;
  fake.quitAndInstall = () => {
    quitCalls += 1;
  };
  const { updater } = makeUpdater({
    beforeInstall: async () => {
      beforeCalls += 1;
    },
  });
  readyUpdater(updater, fake);
  await handlers.get('updates:install')();
  await handlers.get('updates:install')();
  assert.equal(beforeCalls, 2);
  assert.equal(quitCalls, 2, 'the guard is not stuck after quitAndInstall returns');
  assert.equal(updater.getState().status, 'ready');
});

test('a failed extension shutdown calls installFailed and does not quit', async () => {
  const fake = fakeAutoUpdater();
  let quitCalls = 0;
  fake.quitAndInstall = () => {
    quitCalls += 1;
  };
  let failedCalls = 0;
  const { updater } = makeUpdater({
    beforeInstall: async () => {
      throw new Error('shutdown failed');
    },
    installFailed: () => {
      failedCalls += 1;
    },
  });
  readyUpdater(updater, fake);
  await handlers.get('updates:install')();
  assert.equal(quitCalls, 0);
  assert.equal(failedCalls, 1);
  assert.equal(updater.getState().status, 'error');
  assert.match(updater.getState().error, /shutdown failed/);
});
