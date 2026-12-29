// Extensions page UI: sidebar entry, available and installed cards, install,
// toggle, remove, error state, details, settings form and offline/broken index.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { beforeEach } from 'node:test';
import { installAppDom } from './fixtures/app-dom.mjs';
import { extensionError } from '../dist/renderer/shared/extensions.js';
import {
  extensionSettingsDefaults,
  validateExtensionSettings,
} from '../dist/renderer/shared/extension-settings.js';

const testId = 'sidetone-test-extension';
const testEntry = JSON.parse(
  readFileSync(new URL('./fixtures/extensions/test-index.json', import.meta.url), 'utf8'),
).extensions[0];
const fixtureManifest = JSON.parse(
  readFileSync(
    new URL('./fixtures/extensions/sidetone-test-extension/sidetone-extension.json', import.meta.url),
    'utf8',
  ),
);
const iconDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const plainId = 'plain-extension';
const plainManifest = {
  ...fixtureManifest,
  id: plainId,
  name: 'Plain Extension',
  description: 'A simple extension without settings.',
  permissions: [],
  settings: { type: 'object', properties: {} },
  soundSettings: undefined,
};

const clone = (value) => JSON.parse(JSON.stringify(value));

function makeIndexEntry(id, name, releaseTag) {
  const version = releaseTag.replace(/^v/, '');
  return {
    ...clone(testEntry),
    id,
    name,
    description: `${name} for Update all tests.`,
    repo: `Dolfijn004/${id}`,
    releaseTag,
    asset: `${id}-${version}.zip`,
    sha256: 'b'.repeat(64),
    iconUrl: `https://raw.githubusercontent.com/Dolfijn004/${id}/main/icon.png`,
  };
}

function manifestForVersion(id, name, version) {
  return {
    ...clone(fixtureManifest),
    id,
    name,
    description: `${name} for Update all tests.`,
    version,
  };
}

function manifestWithPermissions() {
  return {
    ...fixtureManifest,
    permissions: [
      { name: 'obs', reason: 'Shows and hides OBS sources when a sound plays.' },
      { name: 'local-overlay', reason: 'Serves a small overlay page on this computer.' },
      { name: 'network', reason: 'Send sound events to your own webhook URL.' },
    ],
  };
}

const backend = {
  installed: [],
  available: { ok: true, extensions: [clone(testEntry)] },
  availableThrows: false,
  storeWarning: null,
  installedCalls: 0,
  availableCalls: 0,
  manifests: new Map([[testId, clone(fixtureManifest)]]),
  icons: new Map([[testId, iconDataUrl]]),
  indexIcons: new Map([[testId, iconDataUrl]]),
  iconCalls: [],
  failIndexIcon: new Set(),
  installCalls: [],
  enableCalls: [],
  disableCalls: [],
  saveCalls: [],
  choiceCalls: [],
  detailCalls: [],
  removeCalls: [],
  testCalls: [],
  testSoundCalls: [],
  panelCalls: [],
  panelListeners: [],
  panelOpenCalls: [],
  panelResponder: null,
  secretSaveCalls: [],
  secretClearCalls: [],
  clearDataCalls: [],
  logCalls: [],
  clearLogCalls: [],
  secretsAvailable: true,
  secretValues: new Map(),
  unreadableSecrets: new Set(),
  logLines: new Map(),
  failEnable: new Set(),
  failInstall: new Map(),
  throwInstall: new Set(),
  beforeInstall: null,
  failRemove: new Map(),
  failTest: new Map(),
  failChoice: new Map(),
  failClearData: new Map(),
  failLog: new Map(),
  failDetails: new Map(),
};

function installedRecord(overrides = {}) {
  return {
    id: testId,
    name: fixtureManifest.name,
    description: fixtureManifest.description,
    version: fixtureManifest.version,
    enabled: false,
    installedAt: '2026-01-01T00:00:00.000Z',
    source: {
      repo: testEntry.repo,
      releaseTag: testEntry.releaseTag,
      asset: testEntry.asset,
      sha256: testEntry.sha256,
    },
    status: 'off',
    settings: extensionSettingsDefaults(fixtureManifest.settings),
    choices: {},
    ...overrides,
  };
}

function putInstalled(record) {
  const at = backend.installed.findIndex((entry) => entry.id === record.id);
  if (at < 0) backend.installed.push(record);
  else backend.installed[at] = record;
}

const cameraId = 'sidetone-camera-fx';

function cameraManifest(overrides = {}) {
  return {
    ...clone(fixtureManifest),
    id: cameraId,
    name: 'Camera FX',
    description: 'Guides you through camera effects and overlays.',
    version: '0.6.0',
    panel: 'panel.html',
    ...overrides,
  };
}

function addCameraFx(overrides = {}, manifestOverrides = {}) {
  const manifest = cameraManifest(manifestOverrides);
  backend.manifests.set(cameraId, manifest);
  backend.icons.set(cameraId, iconDataUrl);
  putInstalled(
    installedRecord({
      id: cameraId,
      name: manifest.name,
      description: manifest.description,
      version: manifest.version,
      enabled: true,
      status: 'ready',
      source: {
        repo: 'GekkeTovie/sidetone-camera-fx',
        releaseTag: 'v0.6.0',
        asset: 'sidetone-camera-fx-0.6.0.zip',
        sha256: 'c'.repeat(64),
      },
      settings: extensionSettingsDefaults(manifest.settings),
      ...overrides,
    }),
  );
  return { id: cameraId, manifest };
}

function manifestFor(id) {
  return backend.manifests.get(id) ?? fixtureManifest;
}

const dom = installAppDom({
  api: {
    listInstalledExtensions: async () => {
      backend.installedCalls += 1;
      return clone(backend.installed);
    },
    listAvailableExtensions: async () => {
      backend.availableCalls += 1;
      if (backend.availableThrows) throw new Error('network is offline');
      return clone(backend.available);
    },
    getExtensionStoreWarning: async () => backend.storeWarning,
    getExtensionDetails: async (id) => {
      backend.detailCalls.push(id);
      const failedDetail = backend.failDetails.get(id);
      if (failedDetail) return { ok: false, error: failedDetail };
      const record = backend.installed.find((entry) => entry.id === id);
      if (!record) {
        return {
          ok: false,
          error: extensionError('EXTENSION_NOT_FOUND', `Extension "${id}" is not installed.`),
        };
      }
      const manifest = manifestFor(id);
      const values = backend.secretValues.get(id) ?? new Map();
      const result = {
        ok: true,
        extension: clone(record),
        manifest: clone(manifest),
        secrets: (manifest.secrets ?? []).map((declaration) => ({
          name: declaration.name,
          title: declaration.title,
          description: declaration.description ?? '',
          configured: values.has(declaration.name),
          unreadable:
            values.has(declaration.name) && backend.unreadableSecrets.has(`${id}:${declaration.name}`),
        })),
        secureStorageAvailable: backend.secretsAvailable,
      };
      if (backend.icons.has(id)) result.icon = backend.icons.get(id);
      return result;
    },
    getExtensionIcon: async (id) => {
      backend.iconCalls.push(id);
      if (backend.failIndexIcon.has(id)) {
        return { ok: false, error: extensionError('DOWNLOAD_FAILED', 'Could not download the icon.') };
      }
      const icon = backend.indexIcons.get(id);
      if (!icon) {
        return { ok: false, error: extensionError('ASSET_MISSING', 'No icon URL in the index.') };
      }
      return { ok: true, icon };
    },
    installExtension: async (id) => {
      backend.installCalls.push(id);
      const entry = backend.available.extensions.find((item) => item.id === id) ?? testEntry;
      const manifest = manifestFor(id);
      if (typeof backend.beforeInstall === 'function') await backend.beforeInstall(id);
      if (backend.throwInstall.has(id)) throw new Error('IPC connection lost');
      const failed = backend.failInstall.get(id);
      if (failed) return { ok: false, error: failed };
      const existing = backend.installed.find((item) => item.id === id);
      let record;
      if (existing) {
        const stayOn = existing.enabled === true;
        record = {
          ...clone(existing),
          name: entry.name,
          description: entry.description,
          version: manifest.version,
          enabled: stayOn,
          status: stayOn ? 'ready' : 'off',
          source: {
            repo: entry.repo,
            releaseTag: entry.releaseTag,
            asset: entry.asset,
            sha256: entry.sha256,
          },
          settings: clone(existing.settings),
          choices: clone(existing.choices),
        };
        delete record.error;
      } else {
        record = installedRecord({
          id,
          name: entry.name,
          description: entry.description,
          version: manifest.version,
          source: {
            repo: entry.repo,
            releaseTag: entry.releaseTag,
            asset: entry.asset,
            sha256: entry.sha256,
          },
          settings: extensionSettingsDefaults(manifest.settings),
        });
      }
      putInstalled(record);
      return { ok: true, extension: clone(record) };
    },
    enableExtension: async (id) => {
      backend.enableCalls.push(id);
      const record = backend.installed.find((entry) => entry.id === id);
      if (!record) return { ok: false, error: extensionError('EXTENSION_NOT_FOUND', 'Missing extension.') };
      if (backend.failEnable.has(id)) {
        const error = extensionError(
          'LOAD_FAILED',
          `Extension "${id}" failed to enable: setup exploded`,
        );
        const failed = { ...record, enabled: false, status: 'error', error };
        putInstalled(failed);
        return { ok: false, extension: clone(failed), error };
      }
      const next = { ...record, enabled: true, status: 'ready' };
      delete next.error;
      putInstalled(next);
      return { ok: true, extension: clone(next) };
    },
    disableExtension: async (id) => {
      backend.disableCalls.push(id);
      const record = backend.installed.find((entry) => entry.id === id);
      if (!record) return { ok: false, error: extensionError('EXTENSION_NOT_FOUND', 'Missing extension.') };
      const next = { ...record, enabled: false, status: 'off' };
      delete next.error;
      putInstalled(next);
      return { ok: true, extension: clone(next) };
    },
    saveExtensionSettings: async (id, settings) => {
      backend.saveCalls.push({ id, settings: clone(settings) });
      const record = backend.installed.find((entry) => entry.id === id);
      if (!record) return { ok: false, error: extensionError('EXTENSION_NOT_FOUND', 'Missing extension.') };
      const checked = validateExtensionSettings(manifestFor(id).settings, settings);
      if (!checked.ok) {
        return {
          ok: false,
          error: extensionError('INVALID_CONFIG', checked.errors.join('; ')),
        };
      }
      const next = { ...record, settings: clone(checked.value) };
      putInstalled(next);
      return { ok: true, extension: clone(next) };
    },
    saveExtensionChoice: async (id, soundId, choice) => {
      backend.choiceCalls.push({ id, soundId, choice: clone(choice) });
      const record = backend.installed.find((entry) => entry.id === id);
      if (!record) return { ok: false, error: extensionError('EXTENSION_NOT_FOUND', 'Missing extension.') };
      const failed = backend.failChoice.get(`${id}:${soundId}`);
      if (failed) return { ok: false, extension: clone(record), error: failed };
      const manifest = manifestFor(id);
      let nextChoice = null;
      if (choice !== null) {
        if (!manifest.soundSettings) {
          if (Object.keys(choice).length > 0) {
            return {
              ok: false,
              error: extensionError('INVALID_CONFIG', 'This extension has no sound settings; the choice must be {}.',),
            };
          }
          nextChoice = {};
        } else {
          const checked = validateExtensionSettings(manifest.soundSettings, choice);
          if (!checked.ok) {
            return {
              ok: false,
              error: extensionError('INVALID_CONFIG', checked.errors.join('; ')),
            };
          }
          nextChoice = checked.value;
        }
      }
      const choices = clone(record.choices);
      if (nextChoice === null) delete choices[soundId];
      else choices[soundId] = nextChoice;
      const next = { ...record, choices };
      putInstalled(next);
      return { ok: true, extension: clone(next) };
    },
    saveExtensionSecret: async (id, name, value) => {
      backend.secretSaveCalls.push({ id, name, value });
      const record = backend.installed.find((entry) => entry.id === id);
      if (!record) {
        return { ok: false, error: extensionError('EXTENSION_NOT_FOUND', 'Missing extension.'), secretChanged: false };
      }
      const declaration = (manifestFor(id).secrets ?? []).find((entry) => entry.name === name);
      if (!declaration) {
        return {
          ok: false,
          extension: clone(record),
          error: extensionError('INVALID_CONFIG', `The secret "${name}" is not declared.`),
          secretChanged: false,
        };
      }
      if (!backend.secretsAvailable) {
        return {
          ok: false,
          extension: clone(record),
          error: extensionError('SECRET_STORE_UNAVAILABLE', 'Secure storage is not available.'),
          secretChanged: false,
        };
      }
      let values = backend.secretValues.get(id);
      if (!values) {
        values = new Map();
        backend.secretValues.set(id, values);
      }
      values.set(name, value);
      return {
        ok: true,
        extension: clone(record),
        secret: {
          name: declaration.name,
          title: declaration.title,
          description: declaration.description ?? '',
          configured: true,
          unreadable: false,
        },
      };
    },
    clearExtensionSecret: async (id, name) => {
      backend.secretClearCalls.push({ id, name });
      const record = backend.installed.find((entry) => entry.id === id);
      if (!record) {
        return { ok: false, error: extensionError('EXTENSION_NOT_FOUND', 'Missing extension.'), secretChanged: false };
      }
      const declaration = (manifestFor(id).secrets ?? []).find((entry) => entry.name === name);
      if (!declaration) {
        return {
          ok: false,
          extension: clone(record),
          error: extensionError('INVALID_CONFIG', `The secret "${name}" is not declared.`),
          secretChanged: false,
        };
      }
      backend.secretValues.get(id)?.delete(name);
      backend.unreadableSecrets.delete(`${id}:${name}`);
      return {
        ok: true,
        extension: clone(record),
        secret: {
          name: declaration.name,
          title: declaration.title,
          description: declaration.description ?? '',
          configured: false,
          unreadable: false,
        },
      };
    },
    clearExtensionData: async (id) => {
      backend.clearDataCalls.push(id);
      const record = backend.installed.find((entry) => entry.id === id);
      if (!record) return { ok: false, error: extensionError('EXTENSION_NOT_FOUND', 'Missing extension.') };
      const failed = backend.failClearData.get(id);
      if (failed) return { ok: false, extension: clone(record), error: failed };
      const next = { ...clone(record), choices: {} };
      delete next.lastActivity;
      putInstalled(next);
      return { ok: true, extension: clone(next) };
    },
    getExtensionLog: async (id) => {
      backend.logCalls.push(id);
      const failed = backend.failLog.get(id);
      if (failed) return { ok: false, error: failed };
      return { ok: true, lines: [...(backend.logLines.get(id) ?? [])] };
    },
    clearExtensionLog: async (id) => {
      backend.clearLogCalls.push(id);
      const failed = backend.failLog.get(id);
      if (failed) return { ok: false, error: failed };
      backend.logLines.set(id, []);
      return { ok: true };
    },
    removeExtension: async (id) => {
      backend.removeCalls.push(id);
      const record = backend.installed.find((entry) => entry.id === id);
      if (!record) return { ok: false, error: extensionError('EXTENSION_NOT_FOUND', 'Missing extension.') };
      const failed = backend.failRemove.get(id);
      if (failed) {
        const failedRecord = { ...record, enabled: false, status: 'error', error: failed };
        putInstalled(failedRecord);
        return { ok: false, extension: clone(failedRecord), error: failed };
      }
      backend.installed = backend.installed.filter((entry) => entry.id !== id);
      return { ok: true, id };
    },
    testExtensionSignal: async (id, soundId) => {
      backend.testCalls.push(id);
      if (soundId !== undefined) backend.testSoundCalls.push(soundId);
      const record = backend.installed.find((entry) => entry.id === id);
      if (!record) {
        return { ok: false, error: extensionError('EXTENSION_NOT_FOUND', 'Missing extension.') };
      }
      const failed = backend.failTest.get(id);
      if (failed) {
        const failedRecord = { ...record, error: failed };
        putInstalled(failedRecord);
        return { ok: false, extension: clone(failedRecord), error: failed };
      }
      if (!record.enabled || record.status !== 'ready') {
        return {
          ok: false,
          extension: clone(record),
          error: extensionError('LOAD_FAILED', `Extension "${id}" is not active and ready.`),
        };
      }
      return { ok: true, extension: clone(record) };
    },
    sendExtensionPanelMessage: async (id, message) => {
      backend.panelCalls.push({ id, message });
      if (typeof backend.panelResponder === 'function') return backend.panelResponder(id, message);
      return { ok: true };
    },
    setExtensionPanelOpen: async (id, open) => {
      backend.panelOpenCalls.push({ id, open });
    },
    onExtensionPanelMessage: (cb) => {
      backend.panelListeners.push(cb);
      return () => {
        const at = backend.panelListeners.indexOf(cb);
        if (at >= 0) backend.panelListeners.splice(at, 1);
      };
    },
  },
});

let stopAllCalls = 0;
const renderer = await import('../dist/renderer/renderer.js');
const core = await import('../dist/renderer/renderer-core.js');
const extensions = await import('../dist/renderer/renderer-extensions.js');

core.engine.stopAll = async () => {
  stopAllCalls += 1;
};
renderer.bindEvents();

function resetBackend() {
  backend.installed = [];
  backend.available = { ok: true, extensions: [clone(testEntry)] };
  backend.availableThrows = false;
  backend.storeWarning = null;
  backend.installedCalls = 0;
  backend.availableCalls = 0;
  backend.manifests = new Map([[testId, clone(fixtureManifest)]]);
  backend.icons = new Map([[testId, iconDataUrl]]);
  backend.indexIcons = new Map([[testId, iconDataUrl]]);
  backend.iconCalls.length = 0;
  backend.failIndexIcon = new Set();
  backend.installCalls.length = 0;
  backend.enableCalls.length = 0;
  backend.disableCalls.length = 0;
  backend.saveCalls.length = 0;
  backend.choiceCalls.length = 0;
  backend.detailCalls.length = 0;
  backend.removeCalls.length = 0;
  backend.testCalls.length = 0;
  backend.testSoundCalls.length = 0;
  backend.panelCalls.length = 0;
  backend.panelListeners.length = 0;
  backend.panelOpenCalls.length = 0;
  backend.panelResponder = null;
  backend.secretSaveCalls.length = 0;
  backend.secretClearCalls.length = 0;
  backend.clearDataCalls.length = 0;
  backend.logCalls.length = 0;
  backend.clearLogCalls.length = 0;
  backend.secretsAvailable = true;
  backend.secretValues = new Map();
  backend.unreadableSecrets = new Set();
  backend.logLines = new Map();
  backend.failEnable = new Set();
  backend.failInstall = new Map();
  backend.throwInstall = new Set();
  backend.beforeInstall = null;
  backend.failRemove = new Map();
  backend.failTest = new Map();
  backend.failChoice = new Map();
  backend.failClearData = new Map();
  backend.failLog = new Map();
  backend.failDetails = new Map();
}

function resetUi() {
  extensions.closeExtensionDetail();
  extensions.closeAllExtensionPanels();
  const state = extensions.extensionsState;
  state.started = false;
  state.loadingInstalled = false;
  state.loadingIndex = false;
  state.indexOk = false;
  state.installed = [];
  state.available = [];
  state.installedError = null;
  state.storeWarning = null;
  state.indexError = null;
  state.details.clear();
  state.detailErrors.clear();
  state.icons.clear();
  state.iconFailures.clear();
  state.iconRequests.clear();
  state.busy.clear();
  state.updateAll = null;
  state.cardErrors.clear();
  state.selectedId = null;
  state.refreshPromise = null;
  state.generation = 0;
  core.state.lib.sounds = [];
  dom.get('extensionsBody').replaceChildren();
  dom.get('appMain').replaceChildren();
  dom.get('navExtensionPanels').replaceChildren();
}

function setLibrarySounds() {
  core.state.lib.sounds = [
    { id: 'sound-1', name: 'Air Horn' },
    { id: 'sound-2', name: 'Drumroll' },
    { id: 'sound-3', name: 'Elsewhere' },
  ];
}

async function waitForChoiceSaved(count) {
  await waitFor(() => backend.choiceCalls.length === count, `choice call ${count}`);
  await waitFor(() => extensions.extensionsState.busy.size === 0, `choice call ${count} to finish`);
  await waitFor(
    () =>
      Array.from(detailDialog()?.querySelectorAll('.extensionChoiceStatus') ?? []).some(
        (status) => status.textContent === 'Saved.',
      ),
    `saved choice ${count}`,
  );
}

beforeEach(() => {
  resetBackend();
  resetUi();
  stopAllCalls = 0;
});

async function waitFor(check, label = 'condition') {
  for (let index = 0; index < 200; index += 1) {
    if (await check()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.fail(`Timed out waiting for ${label}`);
}

async function openExtensionsPage() {
  core.setView('extensions');
  await extensions.refreshExtensions();
}

function body() {
  return dom.get('extensionsBody');
}

function card(id) {
  return body().querySelector(`[data-extension-id="${id}"]`);
}

function detailDialog() {
  return dom.body.querySelector('.extensionDialog');
}

function appMain() {
  return dom.get('appMain');
}

function panelView(id) {
  return appMain().querySelector(`[data-extension-panel-view="${id}"]`);
}

function panelNav(id) {
  return dom.get('navExtensionPanels').querySelector(`[data-extension-panel-id="${id}"]`);
}

function dialogPart(selector) {
  const dialog = detailDialog();
  assert.ok(dialog, 'the detail dialog should be open');
  return dialog.querySelector(selector);
}

test('the sidebar has an Extensions item and the page keeps sounds working', () => {
  const html = readFileSync(new URL('../src/index.html', import.meta.url), 'utf8');
  assert.match(html, /id="navExtensions"[^>]*data-view="extensions"/);
  assert.match(html, /<span>Extensions<\/span>/);
  assert.match(html, /id="extensionsView"/);
  assert.match(html, /id="extensionsBody"/);
  assert.match(html, /id="btnExtensionsRefresh"/);
  assert.match(html, /id="btnExtensionsUpdateAll"[^>]*hidden/);

  core.setView('sounds');
  assert.equal(core.state.view, 'sounds');
  core.setView('extensions');
  assert.equal(core.state.view, 'extensions');
  assert.equal(core.extensionsViewEl.hidden, false);
  assert.equal(core.soundsViewEl.hidden, true);
  assert.equal(core.navExtensionsEl.classList.contains('active'), true);
  assert.equal(core.navExtensionsEl.getAttribute('aria-current'), 'page');
  core.setView('sounds');
  assert.equal(core.extensionsViewEl.hidden, true);
  assert.equal(core.soundsViewEl.hidden, false);
  assert.equal(core.navExtensionsEl.classList.contains('active'), false);
  assert.equal(core.navExtensionsEl.getAttribute('aria-current'), null);
  assert.equal(stopAllCalls, 0);
});

test('an empty index shows a clean empty page', async () => {
  backend.available = { ok: true, extensions: [] };
  await openExtensionsPage();
  assert.equal(dom.get('extensionsSummary').textContent, '0 installed · 0 available');
  assert.equal(body().querySelectorAll('.extensionCard').length, 0);
  const empty = body().querySelector('.extensionEmpty');
  assert.ok(empty);
  assert.match(empty.textContent, /No extensions yet/);
  assert.equal(body().querySelector('.extensionBanner'), null);
});

test('an available extension shows its card with Install and Details and no toggle', async () => {
  await openExtensionsPage();
  const availableCard = card(testId);
  assert.ok(availableCard);
  assert.equal(availableCard.querySelector('.extensionName').textContent, fixtureManifest.name);
  assert.equal(availableCard.querySelector('.extensionDescription').textContent, fixtureManifest.description);
  assert.equal(availableCard.querySelector('.extensionVersion').textContent, 'Version v0.1.0');
  assert.equal(availableCard.querySelector('.extensionStatus').textContent, 'Off');
  assert.ok(availableCard.querySelector('img.extensionIcon'), 'the available card shows the index icon');
  assert.equal(availableCard.querySelector('.extensionIconFallback'), null);
  assert.equal(backend.iconCalls.includes(testId), true);
  assert.ok(availableCard.querySelector('[data-extension-action="install"]'));
  assert.ok(availableCard.querySelector('[data-extension-action="details"]'));
  assert.equal(availableCard.querySelector('[data-extension-action="toggle"]'), null);
  assert.equal(body().querySelectorAll('.extensionCard').length, 1);
  assert.match(dom.get('extensionsSummary').textContent, /0 installed/);
  assert.match(dom.get('extensionsSummary').textContent, /1 available/);
});

test('an uninstalled extension has a detail view with Install', async () => {
  await openExtensionsPage();
  card(testId).querySelector('[data-extension-action="details"]').click();
  await waitFor(() => Boolean(detailDialog()), 'the available detail dialog');
  assert.equal(dialogPart('.extensionDialogTitle').textContent, fixtureManifest.name);
  assert.equal(dialogPart('.extensionVersion').textContent, 'Version v0.1.0');
  assert.equal(dialogPart('.extensionDialogDescription').textContent, fixtureManifest.description);
  assert.equal(dialogPart('.extensionStatus').textContent, 'Off');
  assert.ok(dialogPart('img.extensionIcon'), 'the detail view shows the index icon before install');
  assert.equal(dialogPart('.extensionIconFallback'), null);
  assert.ok(dialogPart('.extensionInstallHint'));
  assert.ok(dialogPart('[data-extension-action="install"]'));
  assert.equal(dialogPart('[data-extension-action="remove-open"]'), null);
  assert.equal(dialogPart('[data-extension-action="test"]'), null);
  assert.equal(dialogPart('.extensionTestSection'), null);
  assert.equal(dialogPart('.extensionForm'), null);
  assert.equal(dialogPart('.extensionPermissions'), null);
});

test('an available extension shows the GitHub owner as by: author on the card and in Details', async () => {
  await openExtensionsPage();
  assert.equal(card(testId).querySelector('.extensionAuthor').textContent, 'by: Dolfijn004');
  await extensions.openExtensionDetail(testId);
  assert.equal(dialogPart('.extensionAuthor').textContent, 'by: Dolfijn004');
});

test('an installed extension shows by: author from its install record on the card and in Details', async () => {
  putInstalled(
    installedRecord({
      enabled: true,
      status: 'ready',
      source: {
        repo: 'GekkeTovie/sidetone-camera-fx',
        releaseTag: 'v0.2.0',
        asset: 'sidetone-camera-fx-0.2.0.zip',
        sha256: 'c'.repeat(64),
      },
    }),
  );
  await openExtensionsPage();
  assert.equal(card(testId).querySelector('.extensionAuthor').textContent, 'by: GekkeTovie');
  await extensions.openExtensionDetail(testId);
  assert.equal(dialogPart('.extensionAuthor').textContent, 'by: GekkeTovie');
});

test('an installed extension with no repo in its record falls back to the index owner', async () => {
  putInstalled(
    installedRecord({
      source: {
        repo: '',
        releaseTag: 'v0.1.0',
        asset: 'sidetone-test-extension-0.1.0.zip',
        sha256: 'b'.repeat(64),
      },
    }),
  );
  await openExtensionsPage();
  assert.equal(card(testId).querySelector('.extensionAuthor').textContent, 'by: Dolfijn004');
  await extensions.openExtensionDetail(testId);
  assert.equal(dialogPart('.extensionAuthor').textContent, 'by: Dolfijn004');
});

test('a missing or invalid repo hides the author line instead of showing by: undefined', async () => {
  putInstalled(
    installedRecord({
      source: {
        repo: 'not-a-repo',
        releaseTag: 'v0.1.0',
        asset: 'sidetone-test-extension-0.1.0.zip',
        sha256: 'b'.repeat(64),
      },
    }),
  );
  backend.available = { ok: true, extensions: [] };
  await openExtensionsPage();
  assert.equal(card(testId).querySelector('.extensionAuthor'), null);
  assert.doesNotMatch(card(testId).textContent, /by:|undefined/);
  await extensions.openExtensionDetail(testId);
  assert.equal(dialogPart('.extensionAuthor'), null);
  assert.doesNotMatch(detailDialog().textContent, /by:\s*undefined/);
});

test('the Remove button in an installed detail asks for confirmation and removes the extension', async () => {
  putInstalled(installedRecord({ enabled: true, status: 'ready' }));
  await openExtensionsPage();
  await extensions.openExtensionDetail(testId);
  const removeBtn = dialogPart('[data-extension-action="remove-open"]');
  assert.ok(removeBtn);
  assert.equal(removeBtn.textContent, 'Remove');
  const confirmPanel = dialogPart('.extensionRemoveConfirm');
  assert.equal(confirmPanel.hidden, true);

  removeBtn.click();
  assert.equal(confirmPanel.hidden, false);
  assert.equal(removeBtn.hidden, true);
  assert.equal(
    dialogPart('.extensionRemoveQuestion').textContent,
    `Remove ${fixtureManifest.name}? This deletes the installed files and saved secrets. Your per-sound choices stay.`,
  );
  assert.equal(backend.removeCalls.length, 0, 'opening the confirmation does not remove yet');

  dialogPart('[data-extension-action="remove-cancel"]').click();
  assert.equal(confirmPanel.hidden, true);
  assert.equal(removeBtn.hidden, false);
  assert.equal(backend.removeCalls.length, 0, 'Cancel keeps the extension');

  removeBtn.click();
  dialogPart('[data-extension-action="remove-confirm"]').click();
  await waitFor(() => backend.removeCalls.length === 1, 'the remove call');
  await waitFor(() => !detailDialog(), 'the closed detail dialog');
  assert.deepEqual(backend.removeCalls, [testId]);
  assert.equal(backend.installed.length, 0);
  assert.equal(extensions.extensionsState.selectedId, null);
  const availableCard = card(testId);
  assert.ok(availableCard);
  assert.ok(availableCard.querySelector('[data-extension-action="install"]'), 'the extension is available again');
  assert.equal(availableCard.querySelector('[data-extension-action="toggle"]'), null);
  assert.ok(availableCard.querySelector('img.extensionIcon'), 'the icon stays after Remove');
  assert.equal(availableCard.querySelector('.extensionIconFallback'), null);
  await extensions.openExtensionDetail(testId);
  assert.ok(dialogPart('img.extensionIcon'), 'the detail view keeps the icon after Remove');
  assert.equal(dialogPart('.extensionIconFallback'), null);
  assert.match(dom.get('extensionsSummary').textContent, /0 installed/);
  assert.match(dom.get('extensionsSummary').textContent, /1 available/);
});

test('an index icon that cannot be loaded falls back to the placeholder on the card and in Details', async () => {
  backend.failIndexIcon.add(testId);
  await openExtensionsPage();
  const availableCard = card(testId);
  assert.equal(availableCard.querySelector('img.extensionIcon'), null);
  assert.ok(availableCard.querySelector('.extensionIconFallback'));
  await extensions.openExtensionDetail(testId);
  assert.equal(dialogPart('img.extensionIcon'), null);
  assert.ok(dialogPart('.extensionIconFallback'));
});

test('Refresh retries an index icon that failed before', async () => {
  backend.failIndexIcon.add(testId);
  await openExtensionsPage();
  assert.equal(card(testId).querySelector('img.extensionIcon'), null);
  assert.ok(card(testId).querySelector('.extensionIconFallback'));
  const callsBefore = backend.iconCalls.length;
  backend.failIndexIcon.delete(testId);
  await extensions.refreshExtensions();
  assert.equal(backend.iconCalls.length, callsBefore + 1, 'Refresh asks for the icon again');
  const availableCard = card(testId);
  assert.ok(availableCard.querySelector('img.extensionIcon'), 'the retried icon is shown');
  assert.equal(availableCard.querySelector('.extensionIconFallback'), null);
  await extensions.openExtensionDetail(testId);
  assert.ok(dialogPart('img.extensionIcon'), 'the retried icon is shown in Details');
  assert.equal(dialogPart('.extensionIconFallback'), null);
});

test('an installed extension without a local icon uses the index icon on the card and in Details', async () => {
  putInstalled(installedRecord({ enabled: true, status: 'ready' }));
  backend.icons.delete(testId);
  await openExtensionsPage();
  const installedCard = card(testId);
  assert.ok(installedCard.querySelector('img.extensionIcon'), 'the card falls back to the index icon');
  assert.equal(installedCard.querySelector('.extensionIconFallback'), null);
  await extensions.openExtensionDetail(testId);
  assert.ok(dialogPart('img.extensionIcon'), 'Details falls back to the index icon');
  assert.equal(dialogPart('.extensionIconFallback'), null);
});

test('a failed remove keeps the extension installed and shows the error', async () => {
  putInstalled(installedRecord({ enabled: true, status: 'ready' }));
  const removeError = extensionError(
    'INSTALL_FAILED',
    'Could not remove extension "sidetone-test-extension": folder is locked',
  );
  backend.failRemove.set(testId, removeError);
  await openExtensionsPage();
  await extensions.openExtensionDetail(testId);
  dialogPart('[data-extension-action="remove-open"]').click();
  dialogPart('[data-extension-action="remove-confirm"]').click();
  await waitFor(() => backend.removeCalls.length === 1, 'the remove attempt');
  await waitFor(
    () => dialogPart('.extensionRemoveError')?.textContent.includes('folder is locked'),
    'the remove error',
  );
  assert.ok(detailDialog(), 'the detail dialog stays open');
  assert.match(dialogPart('.extensionRemoveError').textContent, /folder is locked/);
  assert.equal(dialogPart('.extensionStatus').textContent, 'Error');
  assert.match(dialogPart('.extensionError').textContent, /folder is locked/);
  assert.equal(dialogPart('[data-extension-action="remove-confirm"]').disabled, false);
  assert.equal(backend.installed.length, 1);
  assert.equal(card(testId).querySelector('.extensionStatus').textContent, 'Error');
  assert.equal(card(testId).querySelector('[data-extension-action="toggle"]').checked, false);
  assert.equal(card(testId).querySelector('[data-extension-action="install"]'), null);
});

test('a late remove result does not close another detail view', async () => {
  putInstalled(installedRecord({ id: testId }));
  backend.manifests.set(plainId, clone(plainManifest));
  backend.icons.delete(plainId);
  putInstalled(
    installedRecord({
      id: plainId,
      name: plainManifest.name,
      description: plainManifest.description,
      version: '1.0.0',
      settings: {},
    }),
  );
  backend.available = { ok: true, extensions: [] };
  await openExtensionsPage();
  await extensions.openExtensionDetail(testId);

  const original = dom.api.removeExtension;
  let release;
  let calls = 0;
  dom.api.removeExtension = (id) => {
    calls += 1;
    const pending = original(id);
    return new Promise((resolve) => {
      release = () => resolve(pending);
    });
  };
  try {
    dialogPart('[data-extension-action="remove-open"]').click();
    dialogPart('[data-extension-action="remove-confirm"]').click();
    await waitFor(() => calls === 1, 'the remove call');
    extensions.closeExtensionDetail();
    await extensions.openExtensionDetail(plainId);
    assert.match(dialogPart('.extensionDialogTitle').textContent, /Plain Extension/);

    release();
    await waitFor(() => extensions.extensionsState.busy.size === 0, 'the remove result');
    assert.ok(detailDialog(), 'the other detail dialog stays open');
    assert.match(dialogPart('.extensionDialogTitle').textContent, /Plain Extension/);
    assert.equal(extensions.extensionsState.selectedId, plainId);
    assert.deepEqual(backend.installed.map((entry) => entry.id), [plainId]);
  } finally {
    if (release) release();
    dom.api.removeExtension = original;
  }
});

test('installing an extension stores it with schema defaults and turns its card into an installed card', async () => {
  await openExtensionsPage();
  card(testId).querySelector('[data-extension-action="install"]').click();
  await waitFor(() => backend.installCalls.length === 1, 'the install call');
  await waitFor(
    () => Boolean(card(testId)?.querySelector('[data-extension-action="toggle"]')),
    'the installed card',
  );
  assert.deepEqual(backend.installCalls, [testId]);
  assert.equal(backend.installed.length, 1);
  assert.equal(backend.installed[0].enabled, false);
  assert.deepEqual(backend.installed[0].settings, {
    label: 'Hello',
    volume: 0.5,
    repeat: 1,
    verbose: false,
    mode: 'normal',
  });
  const installedCard = card(testId);
  assert.ok(installedCard);
  assert.equal(installedCard.querySelector('.extensionStatus').textContent, 'Off');
  assert.equal(installedCard.querySelector('[data-extension-action="install"]'), null);
  const toggle = installedCard.querySelector('[data-extension-action="toggle"]');
  assert.ok(toggle);
  assert.equal(toggle.checked, false);
  assert.ok(installedCard.querySelector('img.extensionIcon'), 'the installed card shows the PNG icon');
  assert.ok(body().querySelector('.extensionSectionHead'));
  assert.match(body().querySelector('.extensionSectionHead').textContent, /Installed/);
  assert.equal(body().querySelectorAll('.extensionCard').length, 1);
});

test('a failed install shows the error on the card and leaves it installable again', async () => {
  backend.failInstall.set(testId, extensionError('DOWNLOAD_FAILED', 'The extension download failed.'));
  await openExtensionsPage();
  card(testId).querySelector('[data-extension-action="install"]').click();
  await waitFor(
    () => Boolean(card(testId)?.querySelector('.extensionCardError')),
    'the install error',
  );
  assert.match(card(testId).querySelector('.extensionCardError').textContent, /download failed/);
  assert.equal(backend.installed.length, 0);
  assert.ok(card(testId).querySelector('[data-extension-action="install"]'));
});

test('the toggle enables and disables an installed extension and updates the status', async () => {
  putInstalled(installedRecord());
  await openExtensionsPage();
  const toggle = card(testId).querySelector('[data-extension-action="toggle"]');
  assert.equal(toggle.checked, false);
  assert.equal(card(testId).querySelector('.extensionStatus').textContent, 'Off');

  toggle.checked = true;
  toggle.dispatch('change');
  await waitFor(() => backend.enableCalls.length === 1, 'the enable call');
  await waitFor(
    () => card(testId).querySelector('.extensionStatus')?.textContent === 'Ready',
    'the Ready status',
  );
  assert.deepEqual(backend.enableCalls, [testId]);
  assert.equal(card(testId).querySelector('[data-extension-action="toggle"]').checked, true);

  const offToggle = card(testId).querySelector('[data-extension-action="toggle"]');
  offToggle.checked = false;
  offToggle.dispatch('change');
  await waitFor(() => backend.disableCalls.length === 1, 'the disable call');
  await waitFor(
    () => card(testId).querySelector('.extensionStatus')?.textContent === 'Off',
    'the Off status',
  );
  assert.equal(card(testId).querySelector('[data-extension-action="toggle"]').checked, false);
  assert.equal(backend.installed[0].enabled, false);
});

test('a failed enable turns the toggle back off, keeps the error and is not retried at restart', async () => {
  putInstalled(installedRecord());
  backend.failEnable.add(testId);
  await openExtensionsPage();
  const toggle = card(testId).querySelector('[data-extension-action="toggle"]');
  toggle.checked = true;
  toggle.dispatch('change');
  await waitFor(() => backend.enableCalls.length === 1, 'the enable attempt');
  await waitFor(
    () => card(testId).querySelector('.extensionStatus')?.textContent === 'Error',
    'the Error status',
  );
  const failedCard = card(testId);
  assert.equal(failedCard.querySelector('[data-extension-action="toggle"]').checked, false);
  assert.equal(failedCard.querySelector('.extensionStatus').textContent, 'Error');
  assert.match(failedCard.querySelector('.extensionError').textContent, /setup exploded/);
  assert.equal(backend.installed[0].enabled, false);
  assert.equal(backend.installed[0].status, 'error');

  const errorCard = card(testId);
  errorCard.querySelector('[data-extension-action="details"]').click();
  await waitFor(() => Boolean(detailDialog()), 'the error detail dialog');
  assert.equal(dialogPart('.extensionStatus').textContent, 'Error');
  assert.match(dialogPart('.extensionError').textContent, /setup exploded/);
  dialogPart('.extensionDialogClose').click();
  assert.equal(detailDialog(), null);

  resetUi();
  await openExtensionsPage();
  assert.equal(backend.enableCalls.length, 1, 'a failed enable is not retried at the next start');
  const afterRestart = card(testId);
  assert.equal(afterRestart.querySelector('.extensionStatus').textContent, 'Error');
  assert.match(afterRestart.querySelector('.extensionError').textContent, /setup exploded/);
  assert.equal(afterRestart.querySelector('[data-extension-action="toggle"]').checked, false);
});

test('a stored needs_setup status shows as Needs setup on the card and in the detail view', async () => {
  putInstalled(installedRecord({ enabled: false, status: 'needs_setup' }));
  await openExtensionsPage();
  assert.equal(card(testId).querySelector('.extensionStatus').textContent, 'Needs setup');
  await extensions.openExtensionDetail(testId);
  assert.equal(dialogPart('.extensionStatus').textContent, 'Needs setup');
});

test('the detail view shows icon, version, description, plain-language permissions, reasons and the last error', async () => {
  const manifest = manifestWithPermissions();
  backend.manifests.set(testId, manifest);
  const lastError = extensionError('LOAD_FAILED', 'Extension "sidetone-test-extension" failed to enable: setup exploded');
  putInstalled(installedRecord({ status: 'error', enabled: false, error: lastError }));
  await openExtensionsPage();
  card(testId).querySelector('[data-extension-action="details"]').click();
  await waitFor(() => Boolean(detailDialog()), 'the detail dialog');

  assert.equal(dialogPart('.extensionDialogTitle').textContent, manifest.name);
  assert.equal(dialogPart('.extensionVersion').textContent, 'Version v0.1.0');
  assert.equal(dialogPart('.extensionDialogDescription').textContent, manifest.description);
  assert.ok(dialogPart('img.extensionIcon'), 'the detail view shows the PNG icon');
  assert.equal(dialogPart('.extensionStatus').textContent, 'Error');
  assert.match(dialogPart('.extensionError').textContent, /setup exploded/);

  const names = dialogPart('.extensionPermissionList')
    .querySelectorAll('.extensionPermissionName')
    .map((node) => node.textContent);
  const reasons = dialogPart('.extensionPermissionList')
    .querySelectorAll('.extensionPermissionReason')
    .map((node) => node.textContent);
  assert.deepEqual(names, ['Connect to OBS', 'Run a local overlay', 'Use the network']);
  assert.deepEqual(reasons, [
    'Shows and hides OBS sources when a sound plays.',
    'Serves a small overlay page on this computer.',
    'Send sound events to your own webhook URL.',
  ]);
  assert.ok(dialogPart('.extensionPermissions'));
  assert.ok(dialogPart('.extensionSettingsSection'));
  assert.equal(dialogPart('[data-setting-key="label"]').value, 'Hello');
  assert.equal(dialogPart('[data-setting-key="label"]').getAttribute('type'), 'text');
  assert.equal(dialogPart('[data-setting-key="volume"]').getAttribute('type'), 'number');
  assert.equal(dialogPart('[data-setting-key="volume"]').getAttribute('step'), 'any');
  assert.equal(dialogPart('[data-setting-key="volume"]').getAttribute('min'), '0');
  assert.equal(dialogPart('[data-setting-key="volume"]').getAttribute('max'), '1');
  assert.equal(dialogPart('[data-setting-key="repeat"]').getAttribute('type'), 'number');
  assert.equal(dialogPart('[data-setting-key="repeat"]').getAttribute('step'), '1');
  assert.equal(dialogPart('[data-setting-key="verbose"]').getAttribute('type'), 'checkbox');
  assert.equal(dialogPart('[data-setting-key="verbose"]').checked, false);
  const mode = dialogPart('[data-setting-key="mode"]');
  assert.equal(mode.tagName, 'SELECT');
  const options = mode.querySelectorAll('option').map((node) => [node.value, node.textContent]);
  assert.deepEqual(options, [
    ['0', 'quiet'],
    ['1', 'normal'],
    ['2', 'loud'],
  ]);
  assert.equal(mode.value, '1');
});

test('the detail view says when an extension has no permissions and no settings', async () => {
  const manifest = plainManifest;
  backend.manifests.set(plainId, manifest);
  backend.icons.delete(plainId);
  putInstalled(
    installedRecord({
      id: plainId,
      name: manifest.name,
      description: manifest.description,
      version: '1.0.0',
      enabled: true,
      status: 'ready',
      settings: {},
      source: { repo: 'tovie/plain-extension', releaseTag: 'v1.0.0', asset: 'plain-extension.zip', sha256: 'b'.repeat(64) },
    }),
  );
  backend.available = { ok: true, extensions: [] };
  await openExtensionsPage();
  await extensions.openExtensionDetail(plainId);
  assert.equal(dialogPart('.extensionDialogTitle').textContent, manifest.name);
  assert.match(dialogPart('.extensionNoPermissions').textContent, /needs no special permissions/);
  assert.match(dialogPart('.extensionNoSettings').textContent, /no settings/);
  assert.equal(dialogPart('.extensionForm'), null);
  assert.ok(dialogPart('.extensionIconFallback'));
});

test('the settings form validates, saves to extensions state, and shows the saved values after a restart', async () => {
  putInstalled(installedRecord());
  await openExtensionsPage();
  await extensions.openExtensionDetail(testId);
  const dialog = detailDialog();
  assert.ok(dialog);

  const labelInput = dialogPart('[data-setting-key="label"]');
  const volumeInput = dialogPart('[data-setting-key="volume"]');
  const repeatInput = dialogPart('[data-setting-key="repeat"]');
  const verboseInput = dialogPart('[data-setting-key="verbose"]');
  const modeInput = dialogPart('[data-setting-key="mode"]');
  const form = dialogPart('.extensionForm');
  const status = dialogPart('.extensionFormStatus');

  labelInput.value = '   ';
  volumeInput.value = '2';
  repeatInput.value = '1.5';
  form.dispatch('submit');
  assert.equal(backend.saveCalls.length, 0, 'invalid input never reaches the backend');
  assert.match(status.textContent, /label is required/);
  assert.match(status.textContent, /volume must be at most 1/);
  assert.match(status.textContent, /repeat must be a whole number/);
  assert.match(status.className, /extensionFormStatusBad/);
  assert.deepEqual(backend.installed[0].settings, extensionSettingsDefaults(fixtureManifest.settings));

  labelInput.value = 'Goodbye';
  volumeInput.value = '0.75';
  repeatInput.value = '3';
  verboseInput.checked = true;
  modeInput.value = '2';
  form.dispatch('submit');
  await waitFor(() => backend.saveCalls.length === 1, 'the save call');
  await waitFor(() => status.textContent === 'Saved.', 'the saved status');
  assert.deepEqual(backend.saveCalls[0], {
    id: testId,
    settings: { label: 'Goodbye', volume: 0.75, repeat: 3, verbose: true, mode: 'loud' },
  });
  assert.deepEqual(backend.installed[0].settings, {
    label: 'Goodbye',
    volume: 0.75,
    repeat: 3,
    verbose: true,
    mode: 'loud',
  });
  assert.equal(backend.installed[0].enabled, false, 'saving settings does not enable the extension');
  assert.equal(dialogPart('.extensionStatus').textContent, 'Off');

  dialogPart('.extensionDialogClose').click();
  assert.equal(detailDialog(), null);

  // A fresh app start reads the same extensions.json through the API.
  resetUi();
  await openExtensionsPage();
  await extensions.openExtensionDetail(testId);
  assert.equal(dialogPart('[data-setting-key="label"]').value, 'Goodbye');
  assert.equal(dialogPart('[data-setting-key="volume"]').value, '0.75');
  assert.equal(dialogPart('[data-setting-key="repeat"]').value, '3');
  assert.equal(dialogPart('[data-setting-key="verbose"]').checked, true);
  assert.equal(dialogPart('[data-setting-key="mode"]').value, '2');
});

test('enum fields show custom option labels and a help line for the selected option', async () => {
  const manifest = clone(fixtureManifest);
  manifest.settings.properties.mode.enumLabels = ['Quiet (minimal)', 'Normal (balanced)', 'Loud (full)'];
  manifest.settings.properties.mode.enumDescriptions = ['Level 1 output', 'Level 5 output', 'Level 9 output'];
  manifest.soundSettings.properties.mode.enumLabels = ['Short (summary)', 'Long (full)'];
  manifest.soundSettings.properties.mode.enumDescriptions = ['Summary line', 'Full detail'];
  backend.manifests.set(testId, manifest);
  setLibrarySounds();
  putInstalled(installedRecord({ choices: { 'sound-1': { label: 'Saved', loud: false, mode: 'long' } } }));
  await openExtensionsPage();
  await extensions.openExtensionDetail(testId);

  const globalMode = dialogPart('[data-setting-key="mode"]');
  assert.deepEqual(
    Array.from(globalMode.querySelectorAll('option')).map((option) => option.textContent),
    ['Quiet (minimal)', 'Normal (balanced)', 'Loud (full)'],
  );
  const globalField = dialogPart('.extensionSettingsSection [data-field-key="mode"]');
  const globalHint = globalField.querySelector('.extensionOptionHint');
  assert.ok(globalHint);
  assert.equal(globalHint.getAttribute('data-option-hint'), 'mode');
  assert.equal(globalHint.textContent, 'Level 5 output', 'the default selected option shows its help line');
  assert.equal(globalHint.hidden, false);
  globalMode.value = '2';
  globalMode.dispatch('change');
  assert.equal(globalHint.textContent, 'Level 9 output', 'changing the select updates the help line');
  globalMode.value = '0';
  globalMode.dispatch('change');
  assert.equal(globalHint.textContent, 'Level 1 output');
  assert.equal(backend.saveCalls.length, 0, 'changing an option does not save settings before Save settings');

  const row = dialogPart('.extensionSoundRow[data-sound-id="sound-1"]');
  const rowMode = row.querySelector('[data-choice-key="mode"]');
  assert.deepEqual(
    Array.from(rowMode.querySelectorAll('option')).map((option) => option.textContent),
    ['Short (summary)', 'Long (full)'],
  );
  assert.equal(rowMode.value, '1');
  const rowHint = row.querySelector('[data-field-key="mode"] .extensionOptionHint');
  assert.ok(rowHint);
  assert.equal(rowHint.textContent, 'Full detail', 'the saved per-sound option shows its help line');
  rowMode.value = '0';
  rowMode.dispatch('change');
  assert.equal(rowHint.textContent, 'Summary line');
  await waitForChoiceSaved(1);
  assert.deepEqual(backend.choiceCalls[0], {
    id: testId,
    soundId: 'sound-1',
    choice: { label: 'Saved', loud: false, mode: 'short' },
  });
  assert.equal(backend.installed[0].choices['sound-1'].mode, 'short');

  extensions.closeExtensionDetail();
  resetUi();
  setLibrarySounds();
  backend.manifests.set(testId, clone(fixtureManifest));
  putInstalled(installedRecord());
  await openExtensionsPage();
  await extensions.openExtensionDetail(testId);
  const plainMode = dialogPart('[data-setting-key="mode"]');
  assert.deepEqual(
    Array.from(plainMode.querySelectorAll('option')).map((option) => option.textContent),
    ['quiet', 'normal', 'loud'],
    'an enum without labels still shows the raw values',
  );
  assert.equal(
    dialogPart('.extensionSettingsSection [data-field-key="mode"]').querySelector('.extensionOptionHint'),
    null,
    'an enum without descriptions shows no help line',
  );
  const plainRow = dialogPart('.extensionSoundRow[data-sound-id="sound-1"]');
  assert.equal(plainRow.querySelector('[data-choice-key="mode"]'), null, 'an unused row builds no controls');
  const plainChoiceCount = backend.choiceCalls.length;
  const plainToggle = plainRow.querySelector('[data-extension-action="choice-toggle"]');
  plainToggle.checked = true;
  plainToggle.dispatch('change');
  await waitForChoiceSaved(plainChoiceCount + 1);
  const plainRowMode = plainRow.querySelector('[data-choice-key="mode"]');
  assert.deepEqual(
    Array.from(plainRowMode.querySelectorAll('option')).map((option) => option.textContent),
    ['short', 'long'],
  );
  assert.equal(plainRow.querySelector('[data-field-key="mode"] .extensionOptionHint'), null);
});

test('an optional enum without a default shows no help line for Choose… and links the hint to the select', async () => {
  const manifest = clone(fixtureManifest);
  manifest.settings.properties.mode = {
    type: 'string',
    title: 'Mode',
    enum: ['quiet', 'normal', 'loud'],
    enumLabels: ['Quiet', '', 'Loud', 'ignored'],
    enumDescriptions: ['First help', 'Second help'],
  };
  manifest.soundSettings.properties.mode = {
    type: 'string',
    title: 'Mode',
    enum: ['short', 'long'],
    enumDescriptions: ['', 'Long help'],
  };
  backend.manifests.set(testId, manifest);
  setLibrarySounds();
  putInstalled(
    installedRecord({
      settings: { label: 'Hello', volume: 0.5, repeat: 1, verbose: false },
      choices: { 'sound-1': { label: 'Saved', loud: false } },
    }),
  );
  await openExtensionsPage();
  await extensions.openExtensionDetail(testId);

  const globalMode = dialogPart('[data-setting-key="mode"]');
  assert.deepEqual(
    Array.from(globalMode.querySelectorAll('option')).map((option) => ({ value: option.value, text: option.textContent })),
    [
      { value: '', text: 'Choose…' },
      { value: '0', text: 'Quiet' },
      { value: '1', text: 'normal' },
      { value: '2', text: 'Loud' },
    ],
    'no default starts on Choose…, empty labels fall back to the raw value and extra labels are ignored',
  );
  assert.equal(globalMode.value, '');
  const globalHint = dialogPart('.extensionSettingsSection [data-field-key="mode"] .extensionOptionHint');
  assert.ok(globalHint);
  assert.equal(globalMode.getAttribute('aria-describedby'), globalHint.getAttribute('id'));
  assert.equal(globalHint.hidden, true, 'Choose… must not show the first option help line');
  assert.equal(globalHint.textContent, '');
  globalMode.value = '0';
  globalMode.dispatch('change');
  assert.equal(globalHint.hidden, false);
  assert.equal(globalHint.textContent, 'First help');
  globalMode.value = '1';
  globalMode.dispatch('change');
  assert.equal(globalHint.textContent, 'Second help');
  globalMode.value = '2';
  globalMode.dispatch('change');
  assert.equal(globalHint.hidden, true, 'a missing description hides the help line');
  assert.equal(globalHint.textContent, '');
  globalMode.value = '';
  globalMode.dispatch('change');
  assert.equal(globalHint.hidden, true, 'returning to Choose… never shows the first option help line');
  assert.equal(globalHint.textContent, '');

  const row = dialogPart('.extensionSoundRow[data-sound-id="sound-1"]');
  const rowMode = row.querySelector('[data-choice-key="mode"]');
  assert.deepEqual(
    Array.from(rowMode.querySelectorAll('option')).map((option) => ({ value: option.value, text: option.textContent })),
    [
      { value: '', text: 'Choose…' },
      { value: '0', text: 'short' },
      { value: '1', text: 'long' },
    ],
  );
  assert.equal(rowMode.value, '');
  const rowHint = row.querySelector('[data-field-key="mode"] .extensionOptionHint');
  assert.ok(rowHint);
  assert.equal(rowMode.getAttribute('aria-describedby'), rowHint.getAttribute('id'));
  assert.equal(rowHint.hidden, true, 'a saved choice without mode shows no first-option help');
  rowMode.value = '0';
  rowMode.dispatch('change');
  assert.equal(rowHint.hidden, true, 'an empty entry for the selected option hides the help line');
  await waitForChoiceSaved(1);
  assert.deepEqual(backend.choiceCalls[0], { id: testId, soundId: 'sound-1', choice: { label: 'Saved', loud: false, mode: 'short' } });
  rowMode.value = '1';
  rowMode.dispatch('change');
  assert.equal(rowHint.hidden, false);
  assert.equal(rowHint.textContent, 'Long help');
  await waitForChoiceSaved(2);
  assert.deepEqual(backend.choiceCalls[1], { id: testId, soundId: 'sound-1', choice: { label: 'Saved', loud: false, mode: 'long' } });
});

test('the settings form tells the user when the backend rejects a save', async () => {
  putInstalled(installedRecord());
  await openExtensionsPage();
  await extensions.openExtensionDetail(testId);
  const original = dom.api.saveExtensionSettings;
  dom.api.saveExtensionSettings = async () => ({
    ok: false,
    error: extensionError('INVALID_CONFIG', 'The extension rejected these settings.'),
  });
  try {
    dialogPart('[data-setting-key="label"]').value = 'Nope';
    dialogPart('.extensionForm').dispatch('submit');
    await waitFor(
      () => /rejected these settings/.test(dialogPart('.extensionFormStatus')?.textContent ?? ''),
      'the save error',
    );
    assert.match(dialogPart('.extensionFormStatus').className, /extensionFormStatusBad/);
    assert.equal(
      dialogPart('[data-setting-key="label"]').value,
      'Nope',
      'the form keeps the values so the user can fix them',
    );
  } finally {
    dom.api.saveExtensionSettings = original;
  }
});

function manifestWithSecrets() {
  return {
    ...clone(fixtureManifest),
    secrets: [
      { name: 'obs.password', title: 'OBS WebSocket password', description: 'Used to log in to OBS WebSocket.' },
      { name: 'obs.username', title: 'OBS username' },
    ],
  };
}

test('the Secrets section shows declared fields, masked inputs and configured status without saved values', async () => {
  const manifest = manifestWithSecrets();
  backend.manifests.set(testId, manifest);
  backend.secretValues.set(testId, new Map([['obs.password', 'hunter2']]));
  putInstalled(installedRecord());
  await openExtensionsPage();
  await extensions.openExtensionDetail(testId);

  const section = dialogPart('.extensionSecretsSection');
  assert.ok(section);
  assert.equal(section.querySelector('h3').textContent, 'Secrets');
  assert.equal(section.querySelectorAll('.extensionSecretRow').length, 2);
  const passwordRow = section.querySelector('.extensionSecretRow[data-secret-name="obs.password"]');
  const usernameRow = section.querySelector('.extensionSecretRow[data-secret-name="obs.username"]');
  const passwordInput = passwordRow.querySelector('[data-secret-input="obs.password"]');
  assert.equal(passwordInput.getAttribute('type'), 'password');
  assert.equal(passwordInput.getAttribute('autocomplete'), 'off');
  assert.equal(passwordInput.getAttribute('spellcheck'), 'false');
  assert.equal(passwordInput.value, '', 'a saved secret is never put in the input');
  assert.equal(passwordRow.querySelector('.extensionSecretStatus').textContent, 'Saved');
  assert.equal(usernameRow.querySelector('.extensionSecretStatus').textContent, 'Not set');
  assert.equal(passwordRow.querySelector('[data-extension-action="secret-save"]').disabled, false);
  assert.equal(passwordRow.querySelector('[data-extension-action="secret-clear"]').disabled, false);
  assert.equal(usernameRow.querySelector('[data-extension-action="secret-save"]').disabled, false);
  assert.equal(usernameRow.querySelector('[data-extension-action="secret-clear"]').disabled, true);
  assert.equal(dialogPart('.extensionSecretsUnavailable').hidden, true);
  assert.equal(detailDialog().textContent.includes('hunter2'), false, 'the saved value never reaches the dialog');
});

test('saving and clearing a secret calls IPC, clears the input and updates the status', async () => {
  backend.manifests.set(testId, manifestWithSecrets());
  putInstalled(installedRecord({ enabled: true, status: 'ready' }));
  await openExtensionsPage();
  await extensions.openExtensionDetail(testId);

  const row = dialogPart('.extensionSecretRow[data-secret-name="obs.password"]');
  const input = row.querySelector('[data-secret-input="obs.password"]');
  const saveBtn = row.querySelector('[data-extension-action="secret-save"]');
  const clearBtn = row.querySelector('[data-extension-action="secret-clear"]');
  const status = row.querySelector('.extensionSecretStatus');
  const feedback = row.querySelector('.extensionSecretFeedback');

  input.value = '  s3cret  ';
  saveBtn.click();
  await waitFor(() => backend.secretSaveCalls.length === 1, 'the secret save call');
  await waitFor(() => status.textContent === 'Saved', 'the saved secret status');
  await waitFor(() => extensions.extensionsState.busy.size === 0, 'the secret save to finish');
  assert.deepEqual(backend.secretSaveCalls[0], {
    id: testId,
    name: 'obs.password',
    value: '  s3cret  ',
  });
  assert.equal(input.value, '', 'the input is cleared after saving');
  assert.equal(backend.secretValues.get(testId).get('obs.password'), '  s3cret  ', 'the value is not trimmed');
  assert.equal(clearBtn.disabled, false);
  assert.equal(feedback.hidden, true);
  assert.equal(detailDialog().textContent.includes('s3cret'), false);

  const saveCalls = backend.secretSaveCalls.length;
  input.value = '';
  saveBtn.click();
  assert.equal(backend.secretSaveCalls.length, saveCalls, 'an empty value never reaches the backend');
  assert.match(feedback.textContent, /Enter a value/);
  assert.equal(feedback.hidden, false);
  assert.match(feedback.className, /extensionSecretFeedbackBad/);

  clearBtn.click();
  await waitFor(() => backend.secretClearCalls.length === 1, 'the secret clear call');
  await waitFor(() => status.textContent === 'Not set', 'the cleared secret status');
  await waitFor(() => extensions.extensionsState.busy.size === 0, 'the secret clear to finish');
  assert.deepEqual(backend.secretClearCalls[0], { id: testId, name: 'obs.password' });
  assert.equal(backend.secretValues.get(testId).has('obs.password'), false);
  assert.equal(clearBtn.disabled, true);
});

test('reopening Details after saving or clearing a secret shows the updated status', async () => {
  backend.manifests.set(testId, manifestWithSecrets());
  putInstalled(installedRecord({ enabled: true, status: 'ready' }));
  await openExtensionsPage();
  await extensions.openExtensionDetail(testId);

  const row = () => dialogPart('.extensionSecretRow[data-secret-name="obs.password"]');
  let passwordRow = row();
  passwordRow.querySelector('[data-secret-input="obs.password"]').value = 'one';
  passwordRow.querySelector('[data-extension-action="secret-save"]').click();
  await waitFor(() => backend.secretSaveCalls.length === 1, 'the secret save call');
  await waitFor(() => row().querySelector('.extensionSecretStatus').textContent === 'Saved', 'the saved status');
  await waitFor(() => extensions.extensionsState.busy.size === 0, 'the secret save to finish');

  extensions.closeExtensionDetail();
  await extensions.openExtensionDetail(testId);
  passwordRow = row();
  assert.equal(passwordRow.querySelector('.extensionSecretStatus').textContent, 'Saved');
  assert.equal(passwordRow.querySelector('[data-secret-input="obs.password"]').value, '');
  assert.equal(passwordRow.querySelector('[data-extension-action="secret-clear"]').disabled, false);

  passwordRow.querySelector('[data-extension-action="secret-clear"]').click();
  await waitFor(() => backend.secretClearCalls.length === 1, 'the secret clear call');
  await waitFor(() => row().querySelector('.extensionSecretStatus').textContent === 'Not set', 'the cleared status');
  await waitFor(() => extensions.extensionsState.busy.size === 0, 'the secret clear to finish');
  extensions.closeExtensionDetail();
  await extensions.openExtensionDetail(testId);
  passwordRow = row();
  assert.equal(passwordRow.querySelector('.extensionSecretStatus').textContent, 'Not set');
  assert.equal(passwordRow.querySelector('[data-extension-action="secret-clear"]').disabled, true);
  assert.equal(passwordRow.querySelector('[data-extension-action="secret-save"]').disabled, false);
});

test('secret fields show unreadable state and disable Save when secure storage is unavailable', async () => {
  backend.manifests.set(testId, manifestWithSecrets());
  backend.secretValues.set(testId, new Map([['obs.password', 'hunter2']]));
  backend.unreadableSecrets.add(`${testId}:obs.password`);
  backend.secretsAvailable = false;
  putInstalled(installedRecord());
  await openExtensionsPage();
  await extensions.openExtensionDetail(testId);

  const section = dialogPart('.extensionSecretsSection');
  const passwordRow = section.querySelector('.extensionSecretRow[data-secret-name="obs.password"]');
  const usernameRow = section.querySelector('.extensionSecretRow[data-secret-name="obs.username"]');
  assert.equal(passwordRow.querySelector('.extensionSecretStatus').textContent, 'Saved, but cannot be read');
  assert.equal(usernameRow.querySelector('.extensionSecretStatus').textContent, 'Not set');
  const unavailable = section.querySelector('.extensionSecretsUnavailable');
  assert.equal(unavailable.hidden, false);
  assert.match(unavailable.textContent, /system keyring \(GNOME Keyring or KWallet\)/);
  for (const row of [passwordRow, usernameRow]) {
    assert.equal(row.querySelector('[data-secret-input]').disabled, true);
    assert.equal(row.querySelector('[data-extension-action="secret-save"]').disabled, true);
  }
  assert.equal(passwordRow.querySelector('[data-extension-action="secret-clear"]').disabled, false, 'Clear still works');
  assert.equal(usernameRow.querySelector('[data-extension-action="secret-clear"]').disabled, true);
});

test('a failed secret save keeps the input; a reload failure after saving shows Saved and the extension error', async () => {
  backend.manifests.set(testId, manifestWithSecrets());
  const record = installedRecord({ enabled: true, status: 'ready' });
  putInstalled(record);
  await openExtensionsPage();
  await extensions.openExtensionDetail(testId);

  const row = dialogPart('.extensionSecretRow[data-secret-name="obs.password"]');
  const input = row.querySelector('[data-secret-input="obs.password"]');
  const saveBtn = row.querySelector('[data-extension-action="secret-save"]');
  const status = row.querySelector('.extensionSecretStatus');
  const feedback = row.querySelector('.extensionSecretFeedback');
  const original = dom.api.saveExtensionSecret;
  try {
    dom.api.saveExtensionSecret = async () => ({
      ok: false,
      extension: clone(record),
      error: extensionError('INSTALL_FAILED', 'Could not save the secret.'),
      secretChanged: false,
    });
    input.value = 'pw';
    saveBtn.click();
    await waitFor(() => /Could not save the secret/.test(feedback.textContent), 'the save error');
    await waitFor(() => extensions.extensionsState.busy.size === 0, 'the failed save to finish');
    assert.equal(input.value, 'pw', 'the input stays so the user can retry');
    assert.equal(status.textContent, 'Not set');
    assert.equal(feedback.hidden, false);
    assert.match(feedback.className, /extensionSecretFeedbackBad/);

    const error = extensionError(
      'OBS_AUTH_FAILED',
      `Extension "${testId}" failed to enable: wrong password`,
    );
    const failedRecord = { ...clone(record), enabled: false, status: 'error', error };
    dom.api.saveExtensionSecret = async () => ({
      ok: false,
      extension: clone(failedRecord),
      error,
      secretChanged: true,
      secret: {
        name: 'obs.password',
        title: 'OBS WebSocket password',
        description: 'Used to log in to OBS WebSocket.',
        configured: true,
        unreadable: false,
      },
    });
    saveBtn.click();
    await waitFor(
      () => status.textContent === 'Saved' && /wrong password/.test(feedback.textContent),
      'the reload failure state',
    );
    await waitFor(() => extensions.extensionsState.busy.size === 0, 'the reload failure to finish');
    assert.equal(input.value, '', 'the stored value is not kept in the input after a reload failure');
    assert.match(feedback.textContent, /Saved, but the extension failed: .*wrong password/);
    assert.match(feedback.className, /extensionSecretFeedbackBad/);
    assert.equal(dialogPart('.extensionStatus').textContent, 'Error');
    assert.match(dialogPart('.extensionError').textContent, /wrong password/);
  } finally {
    dom.api.saveExtensionSecret = original;
  }
});

test('a broken or offline index shows a banner but installed extensions keep working', async () => {
  putInstalled(installedRecord({ enabled: true, status: 'ready' }));
  backend.available = {
    ok: false,
    extensions: [],
    error: extensionError('INDEX_UNAVAILABLE', 'The extension index could not be reached.'),
  };
  await openExtensionsPage();
  const banner = body().querySelector('.extensionBanner');
  assert.ok(banner);
  assert.match(banner.textContent, /Could not load the extension index/);
  assert.match(banner.textContent, /could not be reached/);
  const installedCard = card(testId);
  assert.ok(installedCard);
  assert.equal(installedCard.querySelector('.extensionStatus').textContent, 'Ready');
  assert.equal(installedCard.querySelector('[data-extension-action="toggle"]').checked, true);

  resetUi();
  backend.availableThrows = true;
  await openExtensionsPage();
  assert.match(body().querySelector('.extensionBanner').textContent, /network is offline/);
  assert.equal(card(testId).querySelector('.extensionStatus').textContent, 'Ready');
});

test('Escape and the close button dismiss the detail dialog without stopping sounds', async () => {
  putInstalled(installedRecord());
  await openExtensionsPage();
  await extensions.openExtensionDetail(testId);
  assert.ok(detailDialog());
  dom.window.dispatch('keydown', { key: 'Escape' });
  assert.equal(detailDialog(), null);
  assert.equal(stopAllCalls, 0, 'Escape in the extension dialog does not call stopAll');
  assert.equal(extensions.extensionsState.selectedId, null);
});

test('the detail view shows Test only for an active extension and reports a sent test signal', async () => {
  putInstalled(installedRecord({ enabled: true, status: 'ready' }));
  await openExtensionsPage();
  await extensions.openExtensionDetail(testId);
  const testBtn = dialogPart('[data-extension-action="test"]');
  assert.ok(testBtn, 'an active extension has a Test button');
  assert.equal(testBtn.textContent, 'Test');
  assert.equal(dialogPart('.extensionTestSection').hidden, false);
  assert.equal(dialogPart('.extensionTestStatus').textContent, '');

  testBtn.click();
  await waitFor(() => backend.testCalls.length === 1, 'the test signal call');
  await waitFor(
    () => dialogPart('.extensionTestStatus')?.textContent === 'Test signal sent.',
    'the test success status',
  );
  assert.deepEqual(backend.testCalls, [testId]);
  assert.match(dialogPart('.extensionTestStatus').className, /extensionTestStatusOk/);
  assert.equal(dialogPart('[data-extension-action="test"]').textContent, 'Test');
  assert.equal(dialogPart('[data-extension-action="test"]').disabled, false);
  assert.equal(dialogPart('.extensionStatus').textContent, 'Ready');
});

test('a failed test signal shows the error as the last error and keeps the extension ready', async () => {
  putInstalled(installedRecord({ enabled: true, status: 'ready' }));
  const testError = extensionError(
    'LOAD_FAILED',
    'Extension "sidetone-test-extension" onSignal failed: handler exploded',
  );
  backend.failTest.set(testId, testError);
  await openExtensionsPage();
  await extensions.openExtensionDetail(testId);
  dialogPart('[data-extension-action="test"]').click();
  await waitFor(() => backend.testCalls.length === 1, 'the test signal call');
  await waitFor(
    () => /Test failed: .*handler exploded/.test(dialogPart('.extensionTestStatus')?.textContent ?? ''),
    'the test failure status',
  );
  assert.match(dialogPart('.extensionTestStatus').className, /extensionTestStatusBad/);
  assert.equal(dialogPart('.extensionStatus').textContent, 'Ready');
  assert.match(dialogPart('.extensionError').textContent, /Last error: .*handler exploded/);
  assert.equal(dialogPart('[data-extension-action="test"]').disabled, false);
  assert.equal(dialogPart('[data-extension-action="test"]').textContent, 'Test');
  assert.equal(backend.installed[0].enabled, true);
  assert.equal(backend.installed[0].status, 'ready');
  assert.match(backend.installed[0].error.message, /handler exploded/);
  assert.match(card(testId).querySelector('.extensionError').textContent, /Last error: .*handler exploded/);
});

test('an off or error extension has no Test button in its detail view', async () => {
  putInstalled(installedRecord());
  await openExtensionsPage();
  await extensions.openExtensionDetail(testId);
  assert.equal(dialogPart('[data-extension-action="test"]'), null, 'off has no Test button');
  assert.equal(dialogPart('.extensionTestSection'), null);
  extensions.closeExtensionDetail();

  backend.installed = [];
  putInstalled(
    installedRecord({
      status: 'error',
      enabled: false,
      error: extensionError('LOAD_FAILED', 'Extension "sidetone-test-extension" failed to enable: boom'),
    }),
  );
  resetUi();
  await openExtensionsPage();
  await extensions.openExtensionDetail(testId);
  assert.equal(dialogPart('[data-extension-action="test"]'), null, 'error has no Test button');
  assert.equal(dialogPart('.extensionTestSection'), null);
});

test('a late Test result does not bring back an extension removed while the test was pending', async () => {
  putInstalled(installedRecord({ enabled: true, status: 'ready' }));
  await openExtensionsPage();
  await extensions.openExtensionDetail(testId);
  const original = dom.api.testExtensionSignal;
  let release;
  let calls = 0;
  const stale = clone(backend.installed[0]);
  dom.api.testExtensionSignal = (id) => {
    calls += 1;
    assert.equal(id, testId);
    return new Promise((resolve) => {
      release = () => resolve({ ok: true, extension: clone(stale) });
    });
  };
  try {
    dialogPart('[data-extension-action="test"]').click();
    await waitFor(() => calls === 1, 'the pending test call');
    dialogPart('[data-extension-action="remove-open"]').click();
    dialogPart('[data-extension-action="remove-confirm"]').click();
    await waitFor(() => backend.removeCalls.length === 1, 'the remove call');
    await waitFor(() => !detailDialog(), 'the closed detail dialog');
    release();
    await waitFor(() => extensions.extensionsState.busy.size === 0, 'the late test result');
    assert.equal(backend.installed.length, 0);
    assert.equal(extensions.extensionsState.installed.length, 0, 'the removed extension is not added back');
    assert.equal(detailDialog(), null);
    const availableCard = card(testId);
    assert.ok(availableCard);
    assert.ok(availableCard.querySelector('[data-extension-action="install"]'));
    assert.equal(availableCard.querySelector('[data-extension-action="toggle"]'), null);
  } finally {
    dom.api.testExtensionSignal = original;
  }
});

test('the Per sound section lists matching library sounds with a form per row', async () => {
  setLibrarySounds();
  backend.manifests.set(testId, clone({ ...fixtureManifest, sounds: ['sound-1', 'missing-sound'] }));
  putInstalled(
    installedRecord({
      choices: { 'sound-1': { label: 'Saved', loud: true, mode: 'long' } },
    }),
  );
  await openExtensionsPage();
  await extensions.openExtensionDetail(testId);

  assert.ok(dialogPart('.extensionSoundSection'));
  assert.equal(dialogPart('.extensionSoundSection h3').textContent, 'Per sound');
  const rows = dialogPart('.extensionSoundList').querySelectorAll('.extensionSoundRow');
  assert.equal(rows.length, 1, 'only library sounds that match sounds are listed');
  const row = rows[0];
  assert.equal(row.getAttribute('data-sound-id'), 'sound-1');
  assert.equal(row.querySelector('.extensionSoundName').textContent, 'Air Horn');
  assert.match(row.querySelector('.extensionSoundUse').textContent, /Use for this sound/);
  const toggle = row.querySelector('[data-extension-action="choice-toggle"]');
  assert.equal(toggle.checked, true, 'a saved choice checks the row');
  assert.equal(row.querySelector('[data-choice-key="label"]').value, 'Saved');
  assert.equal(row.querySelector('[data-choice-key="loud"]').checked, true);
  assert.equal(row.querySelector('[data-choice-key="mode"]').value, '1');
  assert.equal(row.querySelector('.extensionSoundFields').hidden, false, 'a used row shows its form');
  assert.equal(
    dialogPart('.extensionSoundRow[data-sound-id="sound-2"]'),
    null,
    'sounds outside the manifest list stay hidden',
  );

  extensions.closeExtensionDetail();
  resetUi();
  setLibrarySounds();
  backend.manifests.set(testId, clone(fixtureManifest));
  await openExtensionsPage();
  await extensions.openExtensionDetail(testId);
  const allRows = dialogPart('.extensionSoundList').querySelectorAll('.extensionSoundRow');
  assert.deepEqual(
    allRows.map((entry) => entry.getAttribute('data-sound-id')),
    ['sound-1', 'sound-2', 'sound-3'],
    'sounds "any" lists every library sound',
  );
  const row2 = dialogPart('.extensionSoundRow[data-sound-id="sound-2"]');
  const row2Toggle = row2.querySelector('[data-extension-action="choice-toggle"]');
  assert.equal(row2Toggle.checked, false);
  assert.equal(row2.querySelector('.extensionSoundFields').hidden, true, 'an unused row keeps its form closed');
  assert.equal(row2.querySelector('[data-choice-key]'), null, 'an unused row builds no form controls yet');
  row2Toggle.checked = true;
  row2Toggle.dispatch('change');
  await waitForChoiceSaved(1);
  assert.equal(row2.querySelector('.extensionSoundFields').hidden, false, 'using a row builds and opens its form');
  assert.equal(row2.querySelector('[data-choice-key="label"]').value, 'Hello');
  assert.equal(row2.querySelector('[data-choice-key="loud"]').checked, false);
  assert.equal(row2.querySelector('[data-choice-key="mode"]').value, '0');
  const controlIds = dialogPart('.extensionSoundSection')
    .querySelectorAll('[data-choice-key="label"]')
    .map((input) => input.getAttribute('id'));
  assert.equal(controlIds.length, 2);
  assert.equal(new Set(controlIds).size, controlIds.length, 'every built row has unique control ids');
  assert.equal(
    dialogPart('.extensionSoundRow[data-sound-id="sound-3"] [data-choice-key]'),
    null,
    'rows that stay unused build no form controls',
  );
});

test('an extension without soundSettings shows only an on/off checkbox per sound', async () => {
  setLibrarySounds();
  backend.manifests.set(plainId, clone(plainManifest));
  backend.icons.delete(plainId);
  backend.available = { ok: true, extensions: [] };
  putInstalled(
    installedRecord({
      id: plainId,
      name: plainManifest.name,
      description: plainManifest.description,
      settings: {},
      choices: {},
    }),
  );
  await openExtensionsPage();
  await extensions.openExtensionDetail(plainId);

  const rows = dialogPart('.extensionSoundList').querySelectorAll('.extensionSoundRow');
  assert.equal(rows.length, 3);
  for (const row of rows) {
    assert.ok(row.querySelector('[data-extension-action="choice-toggle"]'));
    assert.match(row.querySelector('.extensionSoundUse').textContent, /Use for this sound/);
    assert.equal(row.querySelector('.extensionSoundFields'), null);
    assert.equal(row.querySelector('[data-choice-key]'), null);
  }

  const row = dialogPart('.extensionSoundRow[data-sound-id="sound-1"]');
  const toggle = row.querySelector('[data-extension-action="choice-toggle"]');
  toggle.checked = true;
  toggle.dispatch('change');
  await waitForChoiceSaved(1);
  assert.deepEqual(backend.choiceCalls[0], { id: plainId, soundId: 'sound-1', choice: {} });
  assert.deepEqual(backend.installed[0].choices, { 'sound-1': {} });

  extensions.closeExtensionDetail();
  resetUi();
  setLibrarySounds();
  await openExtensionsPage();
  await extensions.openExtensionDetail(plainId);
  const reloaded = dialogPart('.extensionSoundRow[data-sound-id="sound-1"]');
  assert.equal(reloaded.querySelector('[data-extension-action="choice-toggle"]').checked, true);
});

test('per-sound choices save automatically, validate, clear and reload from extensions.json', async () => {
  setLibrarySounds();
  putInstalled(installedRecord());
  await openExtensionsPage();
  await extensions.openExtensionDetail(testId);

  const row1 = () => dialogPart('.extensionSoundRow[data-sound-id="sound-1"]');
  const row2 = () => dialogPart('.extensionSoundRow[data-sound-id="sound-2"]');
  assert.equal(row1().querySelector('.extensionSoundFields').hidden, true, 'unused rows start compact');
  const toggle1 = row1().querySelector('[data-extension-action="choice-toggle"]');
  toggle1.checked = true;
  toggle1.dispatch('change');
  await waitForChoiceSaved(1);
  assert.equal(row1().querySelector('.extensionSoundFields').hidden, false, 'using a row opens its form');
  assert.deepEqual(backend.choiceCalls[0], {
    id: testId,
    soundId: 'sound-1',
    choice: { label: 'Hello', loud: false, mode: 'short' },
  });
  assert.deepEqual(backend.installed[0].choices, {
    'sound-1': { label: 'Hello', loud: false, mode: 'short' },
  });

  const label = row1().querySelector('[data-choice-key="label"]');
  const loud = row1().querySelector('[data-choice-key="loud"]');
  const mode = row1().querySelector('[data-choice-key="mode"]');
  label.value = 'Saved label';
  loud.checked = true;
  mode.value = '1';
  mode.dispatch('change');
  await waitForChoiceSaved(2);
  assert.deepEqual(backend.choiceCalls[1], {
    id: testId,
    soundId: 'sound-1',
    choice: { label: 'Saved label', loud: true, mode: 'long' },
  });
  assert.deepEqual(backend.installed[0].choices['sound-1'], {
    label: 'Saved label',
    loud: true,
    mode: 'long',
  });

  label.value = '   ';
  label.dispatch('change');
  assert.equal(backend.choiceCalls.length, 2, 'invalid input never reaches the backend');
  assert.match(dialogPart('.extensionChoiceStatus').textContent, /label is required/);
  assert.match(dialogPart('.extensionChoiceStatus').className, /extensionChoiceStatusBad/);
  assert.equal(toggle1.checked, true, 'the checkbox stays on so the user can fix the values');
  assert.equal(backend.installed[0].choices['sound-1'].label, 'Saved label');

  label.value = 'Fixed';
  label.dispatch('change');
  await waitForChoiceSaved(3);
  assert.deepEqual(backend.installed[0].choices['sound-1'], {
    label: 'Fixed',
    loud: true,
    mode: 'long',
  });

  const toggle2 = row2().querySelector('[data-extension-action="choice-toggle"]');
  toggle2.checked = true;
  toggle2.dispatch('change');
  await waitForChoiceSaved(4);
  assert.deepEqual(backend.choiceCalls[3], {
    id: testId,
    soundId: 'sound-2',
    choice: { label: 'Hello', loud: false, mode: 'short' },
  });
  assert.deepEqual(Object.keys(backend.installed[0].choices).sort(), ['sound-1', 'sound-2']);

  extensions.closeExtensionDetail();
  resetUi();
  setLibrarySounds();
  await openExtensionsPage();
  await extensions.openExtensionDetail(testId);
  assert.equal(row1().querySelector('[data-extension-action="choice-toggle"]').checked, true);
  assert.equal(row1().querySelector('[data-choice-key="label"]').value, 'Fixed');
  assert.equal(row1().querySelector('[data-choice-key="loud"]').checked, true);
  assert.equal(row1().querySelector('[data-choice-key="mode"]').value, '1');
  assert.equal(row2().querySelector('[data-extension-action="choice-toggle"]').checked, true);

  const reloadedToggle1 = row1().querySelector('[data-extension-action="choice-toggle"]');
  reloadedToggle1.checked = false;
  reloadedToggle1.dispatch('change');
  await waitForChoiceSaved(5);
  assert.equal(backend.choiceCalls[4].choice, null, 'unchecking clears the choice');
  assert.equal(row1().querySelector('.extensionSoundFields').hidden, true, 'clearing a choice closes its form');
  assert.deepEqual(backend.installed[0].choices, {
    'sound-2': { label: 'Hello', loud: false, mode: 'short' },
  });

  extensions.closeExtensionDetail();
  resetUi();
  setLibrarySounds();
  await openExtensionsPage();
  await extensions.openExtensionDetail(testId);
  assert.equal(row1().querySelector('[data-extension-action="choice-toggle"]').checked, false);
  assert.equal(row1().querySelector('.extensionSoundFields').hidden, true, 'a cleared row stays compact after reload');
  assert.equal(row1().querySelector('[data-choice-key="label"]'), null, 'a cleared row builds no controls after reload');
  assert.equal(row2().querySelector('[data-extension-action="choice-toggle"]').checked, true);
  assert.equal(row2().querySelector('.extensionSoundFields').hidden, false);
  assert.equal(row2().querySelector('[data-choice-key="label"]').value, 'Hello');

  backend.failChoice.set(`${testId}:sound-2`, extensionError('INSTALL_FAILED', 'backend exploded'));
  const failingToggle = row2().querySelector('[data-extension-action="choice-toggle"]');
  failingToggle.checked = false;
  failingToggle.dispatch('change');
  await waitFor(() => backend.choiceCalls.length === 6, 'the failed choice save');
  await waitFor(() => extensions.extensionsState.busy.size === 0, 'the failed choice save to finish');
  const row2Status = row2().querySelector('.extensionChoiceStatus');
  assert.match(row2Status.textContent, /backend exploded/);
  assert.match(row2Status.className, /extensionChoiceStatusBad/);
  assert.equal(failingToggle.checked, true, 'a failed clear keeps the checkbox on');
  assert.equal(row2().querySelector('.extensionSoundFields').hidden, false, 'a failed clear keeps the form open');
  assert.equal('sound-2' in backend.installed[0].choices, true, 'a failed clear keeps the saved choice');
});

test('an extension with an empty soundSettings schema shows its form area when used', async () => {
  setLibrarySounds();
  backend.manifests.set(
    plainId,
    clone({ ...plainManifest, soundSettings: { type: 'object', properties: {} } }),
  );
  backend.icons.delete(plainId);
  backend.available = { ok: true, extensions: [] };
  putInstalled(
    installedRecord({
      id: plainId,
      name: plainManifest.name,
      description: plainManifest.description,
      settings: {},
      choices: {},
    }),
  );
  await openExtensionsPage();
  await extensions.openExtensionDetail(plainId);
  const row = dialogPart('.extensionSoundRow[data-sound-id="sound-1"]');
  const fields = row.querySelector('.extensionSoundFields');
  assert.ok(fields);
  assert.equal(fields.hidden, true);
  assert.equal(fields.querySelector('.extensionNoSoundSettings'), null, 'an unused row stays empty');
  const toggle = row.querySelector('[data-extension-action="choice-toggle"]');
  toggle.checked = true;
  toggle.dispatch('change');
  await waitForChoiceSaved(1);
  assert.equal(fields.hidden, false);
  assert.match(fields.querySelector('.extensionNoSoundSettings').textContent, /no per-sound settings/);
  assert.deepEqual(backend.choiceCalls[0], { id: plainId, soundId: 'sound-1', choice: {} });
});

test('per-sound rows follow the manifest sounds filter and show a hint when none match', async () => {
  setLibrarySounds();
  backend.manifests.set(testId, clone({ ...fixtureManifest, sounds: ['sound-2', 'not-in-library'] }));
  putInstalled(installedRecord());
  await openExtensionsPage();
  await extensions.openExtensionDetail(testId);
  const rows = dialogPart('.extensionSoundList').querySelectorAll('.extensionSoundRow');
  assert.deepEqual(
    rows.map((entry) => entry.getAttribute('data-sound-id')),
    ['sound-2'],
  );

  extensions.closeExtensionDetail();
  resetUi();
  setLibrarySounds();
  backend.manifests.set(testId, clone({ ...fixtureManifest, sounds: [] }));
  await openExtensionsPage();
  await extensions.openExtensionDetail(testId);
  assert.equal(dialogPart('.extensionSoundRow'), null);
  assert.match(dialogPart('.extensionNoSounds').textContent, /No sounds in the library match this extension/);
});

test('an optional string field with a default can be cleared and saved as empty', async () => {
  const manifest = clone(fixtureManifest);
  manifest.settings.properties.note = { type: 'string', title: 'Note', default: 'Hello' };
  backend.manifests.set(testId, manifest);
  putInstalled(installedRecord({ settings: extensionSettingsDefaults(manifest.settings) }));
  await openExtensionsPage();
  await extensions.openExtensionDetail(testId);
  const note = dialogPart('[data-setting-key="note"]');
  assert.equal(note.value, 'Hello');
  note.value = '';
  dialogPart('.extensionForm').dispatch('submit');
  await waitFor(() => backend.saveCalls.length === 1, 'the save call');
  await waitFor(() => dialogPart('.extensionFormStatus')?.textContent === 'Saved.', 'the saved status');
  assert.equal(backend.saveCalls[0].settings.note, '');
  assert.equal(backend.installed[0].settings.note, '');

  extensions.closeExtensionDetail();
  resetUi();
  await openExtensionsPage();
  await extensions.openExtensionDetail(testId);
  assert.equal(dialogPart('[data-setting-key="note"]').value, '', 'the cleared value stays empty after reopening');
});

test('reopening the Extensions view reloads installed state while keeping the cached index', async () => {
  putInstalled(installedRecord({ enabled: true, status: 'ready' }));
  await openExtensionsPage();
  assert.equal(card(testId).querySelector('.extensionError'), null);
  const installedCalls = backend.installedCalls;
  const availableCalls = backend.availableCalls;
  backend.installed[0] = {
    ...backend.installed[0],
    error: extensionError(
      'LOAD_FAILED',
      'Extension "sidetone-test-extension" onSignal failed: webhook timed out',
    ),
  };
  core.setView('sounds');
  core.setView('extensions');
  const pending = extensions.extensionsState.refreshPromise;
  assert.ok(pending, 'opening the view starts a refresh');
  await pending;
  await waitFor(
    () => /webhook timed out/.test(card(testId).querySelector('.extensionError')?.textContent ?? ''),
    'the new last error',
  );
  assert.equal(card(testId).querySelector('.extensionStatus').textContent, 'Ready');
  assert.equal(backend.installedCalls, installedCalls + 1, 'installed state is read again');
  assert.equal(backend.availableCalls, availableCalls, 'the cached index is not fetched again');
});

test('a damaged extensions.json warning is shown as a banner', async () => {
  backend.storeWarning =
    'The saved extensions file has an invalid structure. A copy is kept as extensions.json.corrupt-2026-12-20T10-00-00-000Z. Installed extensions start empty.';
  await openExtensionsPage();
  const banner = body().querySelector('.extensionBanner');
  assert.ok(banner);
  assert.match(banner.textContent, /saved extension state was damaged/i);
  assert.match(banner.textContent, /extensions\.json\.corrupt-/);
  assert.match(dom.get('extensionsSummary').textContent, /0 installed/);
});
test('an update keeps settings, choices, secrets and the on state and removes the notice', async () => {
  const nextManifest = { ...manifestWithSecrets(), version: '0.2.0' };
  backend.manifests.set(testId, nextManifest);
  backend.available = {
    ok: true,
    extensions: [{ ...clone(testEntry), releaseTag: 'v0.2.0', asset: 'sidetone-test-extension-0.2.0.zip' }],
  };
  backend.secretValues.set(testId, new Map([['obs.password', 'hunter2']]));
  const settings = { ...extensionSettingsDefaults(fixtureManifest.settings), label: 'Kept' };
  const choices = { 'sound-1': { label: 'Saved', loud: true, mode: 'long' } };
  putInstalled(
    installedRecord({ version: '0.1.0', enabled: true, status: 'ready', settings, choices }),
  );
  await openExtensionsPage();
  assert.equal(
    card(testId).querySelector('.extensionUpdateAvailable').textContent,
    'Update available: v0.2.0',
  );
  assert.ok(card(testId).querySelector('[data-extension-action="update"]'));
  await extensions.openExtensionDetail(testId);
  assert.equal(dialogPart('.extensionUpdateTitle').textContent, 'Update available');
  assert.match(dialogPart('.extensionUpdateVersion').textContent, /v0\.2\.0/);
  assert.ok(dialogPart('[data-extension-action="update"]'));

  dialogPart('[data-extension-action="update"]').click();
  await waitFor(() => backend.installCalls.length === 1, 'the update call');
  await waitFor(() => extensions.extensionsState.busy.size === 0, 'the update to finish');
  await waitFor(() => !dialogPart('.extensionUpdateTitle'), 'the update notice to disappear');
  assert.deepEqual(backend.installCalls, [testId]);
  const updated = backend.installed[0];
  assert.equal(updated.version, '0.2.0');
  assert.equal(updated.enabled, true, 'the extension stays on after the update');
  assert.equal(updated.status, 'ready');
  assert.deepEqual(updated.settings, settings);
  assert.deepEqual(updated.choices, choices);
  assert.equal(backend.secretValues.get(testId).get('obs.password'), 'hunter2');
  assert.equal(dialogPart('.extensionVersion').textContent, 'Version v0.2.0');
  assert.equal(dialogPart('.extensionStatus').textContent, 'Ready');
  assert.equal(dialogPart('[data-extension-action="update"]'), null);
  assert.equal(card(testId).querySelector('.extensionUpdateAvailable'), null);
  assert.equal(card(testId).querySelector('[data-extension-action="update"]'), null);
  assert.equal(card(testId).querySelector('[data-extension-action="toggle"]').checked, true);
});

test('an update of an extension that was off keeps it off', async () => {
  backend.manifests.set(testId, { ...fixtureManifest, version: '0.2.0' });
  backend.available = {
    ok: true,
    extensions: [{ ...clone(testEntry), releaseTag: 'v0.2.0', asset: 'sidetone-test-extension-0.2.0.zip' }],
  };
  putInstalled(installedRecord({ version: '0.1.0', enabled: false, status: 'off' }));
  await openExtensionsPage();
  card(testId).querySelector('[data-extension-action="update"]').click();
  await waitFor(() => backend.installCalls.length === 1, 'the update call');
  await waitFor(() => extensions.extensionsState.busy.size === 0, 'the update to finish');
  const updated = backend.installed[0];
  assert.equal(updated.version, '0.2.0');
  assert.equal(updated.enabled, false);
  assert.equal(updated.status, 'off');
  assert.equal(card(testId).querySelector('.extensionStatus').textContent, 'Off');
  assert.equal(card(testId).querySelector('[data-extension-action="toggle"]').checked, false);
});

function setUpTwoUpdates() {
  const secondId = 'second-extension';
  const secondName = 'Second Extension';
  const testUpdate = { ...clone(testEntry), releaseTag: 'v0.2.0', asset: 'sidetone-test-extension-0.2.0.zip' };
  const secondUpdate = makeIndexEntry(secondId, secondName, 'v0.2.0');
  backend.manifests.set(testId, { ...manifestWithSecrets(), version: '0.2.0' });
  backend.manifests.set(secondId, manifestForVersion(secondId, secondName, '0.2.0'));
  backend.available = { ok: true, extensions: [testUpdate, secondUpdate] };
  backend.indexIcons.set(secondId, iconDataUrl);
  putInstalled(installedRecord({ version: '0.1.0', enabled: true, status: 'ready' }));
  putInstalled(
    installedRecord({
      id: secondId,
      name: secondName,
      description: `${secondName} for Update all tests.`,
      version: '0.1.0',
      enabled: false,
      status: 'off',
      source: {
        repo: secondUpdate.repo,
        releaseTag: 'v0.1.0',
        asset: 'second-extension-0.1.0.zip',
        sha256: 'c'.repeat(64),
      },
    }),
  );
  return { secondId, secondName, testUpdate, secondUpdate };
}

function deferred() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

test('Update all appears only when at least two installed extensions have an update', async () => {
  const secondId = 'second-extension';
  const secondName = 'Second Extension';
  const testUpdate = { ...clone(testEntry), releaseTag: 'v0.2.0', asset: 'sidetone-test-extension-0.2.0.zip' };
  const secondUpdate = makeIndexEntry(secondId, secondName, 'v0.2.0');
  backend.manifests.set(secondId, manifestForVersion(secondId, secondName, '0.2.0'));
  backend.indexIcons.set(secondId, iconDataUrl);
  await openExtensionsPage();
  const updateAllBtn = dom.get('btnExtensionsUpdateAll');
  assert.equal(updateAllBtn.hidden, true, 'no updates means no Update all');

  backend.available = { ok: true, extensions: [testUpdate] };
  putInstalled(installedRecord({ version: '0.1.0', enabled: true, status: 'ready' }));
  await extensions.refreshExtensions();
  assert.equal(updateAllBtn.hidden, true, 'one update keeps the per-extension button only');
  assert.ok(card(testId).querySelector('[data-extension-action="update"]'));
  updateAllBtn.click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(backend.installCalls, [], 'the hidden button does not start updates');

  backend.available = { ok: true, extensions: [testUpdate, secondUpdate] };
  putInstalled(
    installedRecord({
      id: secondId,
      name: secondName,
      version: '0.2.0',
      enabled: false,
      status: 'off',
      source: {
        repo: secondUpdate.repo,
        releaseTag: 'v0.2.0',
        asset: 'second-extension-0.2.0.zip',
        sha256: 'c'.repeat(64),
      },
    }),
  );
  await extensions.refreshExtensions();
  assert.equal(updateAllBtn.hidden, true, 'one pending update among two installed extensions still hides it');

  backend.installed = backend.installed.map((entry) =>
    entry.id === secondId ? { ...entry, version: '0.1.0' } : entry,
  );
  await extensions.refreshExtensions();
  assert.equal(updateAllBtn.hidden, false);
  assert.equal(updateAllBtn.textContent, 'Update all (2)');
  assert.ok(card(testId).querySelector('[data-extension-action="update"]'));
  assert.ok(card(secondId).querySelector('[data-extension-action="update"]'));
});

test('Update all updates each extension in turn, keeps on/off, and shows progress until the summary', async () => {
  const { secondId, secondName } = setUpTwoUpdates();
  const firstStarted = deferred();
  const secondStarted = deferred();
  const gates = new Map();
  backend.beforeInstall = async (id) => {
    if (id === testId) {
      firstStarted.resolve();
      const gate = deferred();
      gates.set(id, gate);
      await gate.promise;
    } else if (id === secondId) {
      secondStarted.resolve();
      const gate = deferred();
      gates.set(id, gate);
      await gate.promise;
    }
  };
  await openExtensionsPage();
  const updateAllBtn = dom.get('btnExtensionsUpdateAll');
  const refreshBtn = dom.get('btnExtensionsRefresh');
  assert.equal(updateAllBtn.hidden, false);
  assert.equal(updateAllBtn.textContent, 'Update all (2)');
  updateAllBtn.click();
  await firstStarted.promise;
  assert.equal(updateAllBtn.disabled, true);
  assert.equal(updateAllBtn.textContent, 'Updating…');
  assert.equal(refreshBtn.disabled, true, 'Refresh is off while Update all runs');
  assert.equal(card(testId).querySelector('[data-extension-action="update"]').disabled, true);
  assert.equal(card(secondId).querySelector('[data-extension-action="update"]').disabled, true);

  card(testId).querySelector('[data-extension-action="update"]').click();
  updateAllBtn.click();
  assert.deepEqual(backend.installCalls, [testId], 'no second update starts while Update all runs');

  const running = body().querySelector('.extensionUpdateAllBanner');
  assert.ok(running);
  assert.equal(running.getAttribute('data-update-all-state'), 'running');
  assert.equal(
    running.querySelector('.extensionUpdateAllText').textContent,
    `Updating ${fixtureManifest.name} (1 of 2)…`,
  );
  const progress = running.querySelector('progress.extensionUpdateAllProgress');
  assert.ok(progress);
  assert.equal(progress.getAttribute('max'), '2');
  assert.equal(progress.value, '0');

  await extensions.openExtensionDetail(secondId);
  assert.equal(dialogPart('[data-extension-action="update"]').disabled, true, 'the Update button in Details is off too');
  const typing = dialogPart('[data-setting-key="label"]');
  typing.value = 'typing while the update runs';

  gates.get(testId).resolve();
  await secondStarted.promise;
  assert.deepEqual(backend.installCalls, [testId, secondId]);
  const next = body().querySelector('.extensionUpdateAllBanner');
  assert.equal(next.querySelector('.extensionUpdateAllText').textContent, `Updating ${secondName} (2 of 2)…`);
  assert.equal(next.querySelector('progress').value, '1');
  assert.equal(card(secondId).querySelector('[data-extension-action="update"]').disabled, true);
  assert.ok(card(testId).querySelector('.extensionStatus'), 'the first card is rendered while the second runs');

  gates.get(secondId).resolve();
  await waitFor(
    () => extensions.extensionsState.updateAll?.active === false && extensions.extensionsState.busy.size === 0,
    'Update all to finish',
  );
  await waitFor(
    () => body().querySelector('.extensionUpdateAllBanner')?.getAttribute('data-update-all-state') === 'done',
    'the Update all summary',
  );
  const done = body().querySelector('.extensionUpdateAllBanner');
  assert.equal(done.querySelector('.extensionUpdateAllText').textContent, '2 succeeded, 0 failed, 0 skipped.');
  assert.equal(done.querySelector('progress'), null);
  assert.deepEqual(
    done.querySelectorAll('.extensionUpdateAllDetail').map((item) => item.textContent),
    [`Updated ${fixtureManifest.name}`, `Updated ${secondName}`],
  );
  assert.match(dom.get('toasts').textContent, /Update all finished: 2 succeeded, 0 failed, 0 skipped\./);
  assert.deepEqual(backend.installCalls, [testId, secondId]);
  assert.equal(refreshBtn.disabled, false, 'Refresh works again after the run');
  assert.equal(dialogPart('.extensionVersion').textContent, 'Version v0.2.0');
  assert.equal(dialogPart('.extensionStatus').textContent, 'Off');
  assert.equal(dialogPart('.extensionUpdateNotice'), null);
  assert.equal(dialogPart('[data-setting-key="label"]').value, 'typing while the update runs');
  assert.equal(dialogPart('[data-setting-key="label"]'), typing, 'the open Details form is kept in place');

  const first = backend.installed.find((entry) => entry.id === testId);
  const second = backend.installed.find((entry) => entry.id === secondId);
  assert.equal(first.version, '0.2.0');
  assert.equal(first.enabled, true, 'the extension that was on stays on');
  assert.equal(first.status, 'ready');
  assert.equal(second.version, '0.2.0');
  assert.equal(second.enabled, false, 'the extension that was off stays off');
  assert.equal(second.status, 'off');
  assert.equal(card(testId).querySelector('.extensionStatus').textContent, 'Ready');
  assert.equal(card(secondId).querySelector('.extensionStatus').textContent, 'Off');
  assert.equal(card(testId).querySelector('[data-extension-action="toggle"]').checked, true);
  assert.equal(card(secondId).querySelector('[data-extension-action="toggle"]').checked, false);
  assert.equal(updateAllBtn.hidden, true, 'Update all hides when fewer than two updates remain');
});

test('Update all continues after a failed update and keeps the error on the card and in Details', async () => {
  const { secondId } = setUpTwoUpdates();
  backend.failInstall.set(
    testId,
    extensionError('HASH_MISMATCH', 'The extension download does not match the expected SHA-256 hash.'),
  );
  await openExtensionsPage();
  dom.get('btnExtensionsUpdateAll').click();
  await waitFor(
    () => extensions.extensionsState.updateAll?.active === false && extensions.extensionsState.busy.size === 0,
    'Update all to finish',
  );
  await waitFor(
    () => body().querySelector('.extensionUpdateAllBanner')?.getAttribute('data-update-all-state') === 'done',
    'the Update all summary',
  );
  assert.deepEqual(backend.installCalls, [testId, secondId], 'a failure does not stop the next extension');
  assert.equal(
    body().querySelector('.extensionUpdateAllText').textContent,
    '1 succeeded, 1 failed, 0 skipped.',
  );
  assert.match(dom.get('toasts').textContent, /Update all finished: 1 succeeded, 1 failed, 0 skipped\./);
  const details = body().querySelectorAll('.extensionUpdateAllDetail');
  assert.equal(details.length, 2);
  assert.equal(details[0].getAttribute('data-update-all-outcome'), 'failed');
  assert.match(details[0].textContent, /^Failed Sidetone Test Extension: The extension download does not match/);
  assert.equal(details[1].getAttribute('data-update-all-outcome'), 'ok');
  assert.equal(details[1].textContent, 'Updated Second Extension');
  const failed = backend.installed.find((entry) => entry.id === testId);
  assert.equal(failed.version, '0.1.0');
  assert.equal(failed.enabled, true);
  assert.equal(failed.status, 'ready');
  const updated = backend.installed.find((entry) => entry.id === secondId);
  assert.equal(updated.version, '0.2.0');
  assert.equal(updated.enabled, false);
  assert.equal(updated.status, 'off');
  assert.match(
    card(testId).querySelector('.extensionCardError')?.textContent ?? '',
    /expected SHA-256 hash/,
  );
  assert.ok(card(testId).querySelector('.extensionUpdateAvailable'), 'the failed extension still offers its update');
  assert.equal(card(secondId).querySelector('.extensionUpdateAvailable'), null);
  assert.equal(dom.get('btnExtensionsUpdateAll').hidden, true, 'only one update remains, so Update all hides');
  await extensions.openExtensionDetail(testId);
  assert.match(dialogPart('.extensionError').textContent, /expected SHA-256 hash/);
  assert.equal(dialogPart('.extensionStatus').textContent, 'Ready');
  assert.equal(dialogPart('.extensionUpdateTitle').textContent, 'Update available');
});

test('Update all counts an extension as skipped when its update disappears before its turn', async () => {
  const { secondId } = setUpTwoUpdates();
  backend.beforeInstall = async (id) => {
    if (id === testId) {
      extensions.extensionsState.available = extensions.extensionsState.available.filter(
        (entry) => entry.id !== secondId,
      );
    }
  };
  await openExtensionsPage();
  dom.get('btnExtensionsUpdateAll').click();
  await waitFor(
    () => extensions.extensionsState.updateAll?.active === false && extensions.extensionsState.busy.size === 0,
    'Update all to finish',
  );
  await waitFor(
    () => body().querySelector('.extensionUpdateAllBanner')?.getAttribute('data-update-all-state') === 'done',
    'the Update all summary',
  );
  assert.deepEqual(backend.installCalls, [testId], 'the skipped extension is not updated');
  assert.equal(
    body().querySelector('.extensionUpdateAllText').textContent,
    '1 succeeded, 0 failed, 1 skipped.',
  );
  const items = body().querySelectorAll('.extensionUpdateAllDetail');
  assert.equal(items.length, 2);
  assert.equal(items[1].getAttribute('data-update-all-outcome'), 'skipped');
  assert.equal(items[1].textContent, 'Skipped Second Extension: The update is no longer available.');
  const second = backend.installed.find((entry) => entry.id === secondId);
  assert.equal(second.version, '0.1.0');
  assert.equal(second.enabled, false);
  assert.equal(second.status, 'off');
});

test('Update all counts an extension removed before its turn as skipped', async () => {
  const { secondId } = setUpTwoUpdates();
  backend.beforeInstall = async (id) => {
    if (id === testId) {
      extensions.extensionsState.installed = extensions.extensionsState.installed.filter(
        (entry) => entry.id !== secondId,
      );
    }
  };
  await openExtensionsPage();
  dom.get('btnExtensionsUpdateAll').click();
  await waitFor(
    () => extensions.extensionsState.updateAll?.active === false && extensions.extensionsState.busy.size === 0,
    'Update all to finish',
  );
  await waitFor(
    () => body().querySelector('.extensionUpdateAllBanner')?.getAttribute('data-update-all-state') === 'done',
    'the Update all summary',
  );
  assert.deepEqual(backend.installCalls, [testId]);
  assert.equal(
    body().querySelector('.extensionUpdateAllText').textContent,
    '1 succeeded, 0 failed, 1 skipped.',
  );
  const skipped = body().querySelector('.extensionUpdateAllDetail[data-update-all-outcome="skipped"]');
  assert.equal(skipped.textContent, 'Skipped Second Extension: The extension is no longer installed.');
});

test('Update all counts an extension with another action running as skipped', async () => {
  const { secondId } = setUpTwoUpdates();
  backend.beforeInstall = async (id) => {
    if (id === testId) extensions.extensionsState.busy.add(secondId);
  };
  await openExtensionsPage();
  dom.get('btnExtensionsUpdateAll').click();
  await waitFor(
    () => extensions.extensionsState.updateAll?.active === false && !extensions.extensionsState.busy.has(testId),
    'Update all to finish',
  );
  assert.deepEqual(backend.installCalls, [testId]);
  assert.equal(
    body().querySelector('.extensionUpdateAllText').textContent,
    '1 succeeded, 0 failed, 1 skipped.',
  );
  const skipped = body().querySelector('.extensionUpdateAllDetail[data-update-all-outcome="skipped"]');
  assert.equal(
    skipped.textContent,
    'Skipped Second Extension: Another action is already running for this extension.',
  );
  extensions.extensionsState.busy.delete(secondId);
});

test('Update all counts a rejected install call as failed and continues', async () => {
  const { secondId } = setUpTwoUpdates();
  backend.throwInstall.add(testId);
  await openExtensionsPage();
  dom.get('btnExtensionsUpdateAll').click();
  await waitFor(
    () => extensions.extensionsState.updateAll?.active === false && extensions.extensionsState.busy.size === 0,
    'Update all to finish',
  );
  assert.deepEqual(backend.installCalls, [testId, secondId]);
  assert.equal(
    body().querySelector('.extensionUpdateAllText').textContent,
    '1 succeeded, 1 failed, 0 skipped.',
  );
  assert.match(
    card(testId).querySelector('.extensionCardError')?.textContent ?? '',
    /IPC connection lost/,
  );
  const failedDetail = body().querySelector('.extensionUpdateAllDetail[data-update-all-outcome="failed"]');
  assert.equal(failedDetail.textContent, 'Failed Sidetone Test Extension: IPC connection lost');
  const second = backend.installed.find((entry) => entry.id === secondId);
  assert.equal(second.version, '0.2.0');
  assert.equal(second.enabled, false);
  assert.equal(second.status, 'off');
});

test('a failed update shows the error in the card and detail and keeps the old version ready', async () => {
  backend.manifests.set(testId, { ...manifestWithSecrets(), version: '0.2.0' });
  backend.available = {
    ok: true,
    extensions: [{ ...clone(testEntry), releaseTag: 'v0.2.0', asset: 'sidetone-test-extension-0.2.0.zip' }],
  };
  putInstalled(installedRecord({ version: '0.1.0', enabled: true, status: 'ready' }));
  backend.failInstall.set(
    testId,
    extensionError('HASH_MISMATCH', 'The extension download does not match the expected SHA-256 hash.'),
  );
  await openExtensionsPage();
  card(testId).querySelector('[data-extension-action="update"]').click();
  await waitFor(() => backend.installCalls.length === 1, 'the update attempt');
  await waitFor(
    () => /expected SHA-256 hash/.test(card(testId).querySelector('.extensionCardError')?.textContent ?? ''),
    'the update error on the card',
  );
  await waitFor(() => extensions.extensionsState.busy.size === 0, 'the failed update to finish');
  assert.equal(backend.installed[0].version, '0.1.0');
  assert.equal(backend.installed[0].enabled, true);
  assert.equal(backend.installed[0].status, 'ready');
  assert.equal(card(testId).querySelector('.extensionStatus').textContent, 'Ready');
  assert.ok(card(testId).querySelector('.extensionUpdateAvailable'), 'the old version still offers the update');
  await extensions.openExtensionDetail(testId);
  assert.match(dialogPart('.extensionError').textContent, /expected SHA-256 hash/);
  assert.equal(dialogPart('.extensionStatus').textContent, 'Ready');
  assert.equal(dialogPart('.extensionUpdateTitle').textContent, 'Update available');
});
test('Clear data asks for confirmation, clears choices and last activity and keeps settings and secrets', async () => {
  backend.manifests.set(testId, manifestWithSecrets());
  backend.secretValues.set(testId, new Map([['obs.password', 'hunter2']]));
  const settings = { ...extensionSettingsDefaults(fixtureManifest.settings), label: 'Kept' };
  putInstalled(
    installedRecord({
      enabled: true,
      status: 'ready',
      settings,
      choices: { 'sound-1': { label: 'Saved', loud: true, mode: 'long' } },
      lastActivity: { at: '2026-01-02T17:05:00.000Z', ok: true, detail: 'sent, 200' },
    }),
  );
  await openExtensionsPage();
  await extensions.openExtensionDetail(testId);
  const openBtn = dialogPart('[data-extension-action="clear-data-open"]');
  const confirmPanel = dialogPart('.extensionDataConfirm');
  const question = dialogPart('.extensionDataQuestion');
  assert.equal(openBtn.textContent, 'Clear data');
  assert.equal(confirmPanel.hidden, true);
  assert.equal(
    question.textContent,
    `Clear data for ${fixtureManifest.name}? This deletes its extension-data folder and per-sound choices. Settings and saved secrets stay.`,
  );

  openBtn.click();
  assert.equal(confirmPanel.hidden, false);
  assert.equal(openBtn.hidden, true);
  assert.equal(backend.clearDataCalls.length, 0, 'opening the confirmation does not clear yet');
  dialogPart('[data-extension-action="clear-data-cancel"]').click();
  assert.equal(confirmPanel.hidden, true);
  assert.equal(openBtn.hidden, false);
  assert.equal(backend.clearDataCalls.length, 0, 'Cancel keeps the data');

  openBtn.click();
  dialogPart('[data-extension-action="clear-data-confirm"]').click();
  await waitFor(() => backend.clearDataCalls.length === 1, 'the clear data call');
  await waitFor(() => extensions.extensionsState.busy.size === 0, 'the clear data to finish');
  await waitFor(() => detailDialog() && !detailDialog().querySelector('.extensionActivity'), 'the cleared detail');
  assert.deepEqual(backend.clearDataCalls, [testId]);
  const cleared = backend.installed[0];
  assert.deepEqual(cleared.choices, {});
  assert.equal(cleared.lastActivity, undefined);
  assert.deepEqual(cleared.settings, settings);
  assert.equal(backend.secretValues.get(testId).get('obs.password'), 'hunter2');
  assert.equal(dialogPart('.extensionStatus').textContent, 'Ready');
  assert.equal(dialogPart('.extensionActivity'), null);
  assert.equal(dialogPart('.extensionDataConfirm').hidden, true);
});

test('a failed Clear data shows the error and keeps choices and last activity', async () => {
  const lastActivity = { at: '2026-01-02T17:05:00.000Z', ok: true, detail: 'sent, 200' };
  putInstalled(
    installedRecord({
      enabled: true,
      status: 'ready',
      choices: { 'sound-1': { label: 'Saved', loud: true, mode: 'long' } },
      lastActivity,
    }),
  );
  backend.failClearData.set(testId, extensionError('INSTALL_FAILED', 'Could not clear data: folder is locked'));
  await openExtensionsPage();
  await extensions.openExtensionDetail(testId);
  dialogPart('[data-extension-action="clear-data-open"]').click();
  dialogPart('[data-extension-action="clear-data-confirm"]').click();
  await waitFor(() => backend.clearDataCalls.length === 1, 'the clear data attempt');
  await waitFor(
    () => /folder is locked/.test(dialogPart('.extensionDataError')?.textContent ?? ''),
    'the clear data error',
  );
  await waitFor(() => extensions.extensionsState.busy.size === 0, 'the failed clear data to finish');
  assert.match(dialogPart('.extensionDataError').textContent, /folder is locked/);
  assert.equal(dialogPart('[data-extension-action="clear-data-confirm"]').disabled, false);
  assert.equal(dialogPart('.extensionActivity').textContent.includes('sent, 200'), true);
  assert.deepEqual(backend.installed[0].choices, {
    'sound-1': { label: 'Saved', loud: true, mode: 'long' },
  });
  assert.deepEqual(backend.installed[0].lastActivity, lastActivity);
});

test('the detail view shows Last activity with ok, result detail or error code', async () => {
  const at = '2026-01-02T17:05:00.000Z';
  const date = new Date(at);
  const time = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  putInstalled(
    installedRecord({ enabled: true, status: 'ready', lastActivity: { at, ok: true } }),
  );
  await openExtensionsPage();
  await extensions.openExtensionDetail(testId);
  assert.equal(dialogPart('.extensionActivity').textContent, `Last activity: ${time}, ok`);

  extensions.closeExtensionDetail();
  resetUi();
  backend.installed[0] = {
    ...backend.installed[0],
    lastActivity: { at, ok: true, detail: 'sent, 200' },
  };
  await openExtensionsPage();
  await extensions.openExtensionDetail(testId);
  assert.equal(dialogPart('.extensionActivity').textContent, `Last activity: ${time}, sent, 200`);

  extensions.closeExtensionDetail();
  resetUi();
  backend.installed[0] = {
    ...backend.installed[0],
    lastActivity: { at, ok: false, code: 'OBS_AUTH_FAILED' },
  };
  await openExtensionsPage();
  await extensions.openExtensionDetail(testId);
  assert.equal(
    dialogPart('.extensionActivity').textContent,
    `Last activity: ${time}, error (OBS_AUTH_FAILED)`,
  );
});
test('Show log fetches the host ring buffer, Hide log closes it and Clear log empties it', async () => {
  backend.logLines.set(testId, [
    '[sidetone-webhook] sending POST',
    '[sidetone-webhook] POST origin -> 200',
  ]);
  putInstalled(installedRecord({ enabled: true, status: 'ready' }));
  await openExtensionsPage();
  await extensions.openExtensionDetail(testId);
  const output = dialogPart('.extensionLog');
  const empty = dialogPart('.extensionLogEmpty');
  const showBtn = dialogPart('[data-extension-action="log-show"]');
  const clearBtn = dialogPart('[data-extension-action="log-clear"]');
  assert.equal(output.hidden, true);
  assert.equal(empty.hidden, true);
  assert.equal(showBtn.textContent, 'Show log');
  assert.equal(clearBtn.textContent, 'Clear log');

  showBtn.click();
  await waitFor(() => backend.logCalls.length === 1, 'the log fetch');
  await waitFor(() => output.hidden === false, 'the log to show');
  assert.equal(
    output.textContent,
    '[sidetone-webhook] sending POST\n[sidetone-webhook] POST origin -> 200',
  );
  assert.equal(showBtn.textContent, 'Hide log');
  assert.equal(empty.hidden, true);

  showBtn.click();
  assert.equal(output.hidden, true);
  assert.equal(showBtn.textContent, 'Show log');
  assert.equal(backend.logCalls.length, 1, 'hiding does not fetch again');

  clearBtn.click();
  await waitFor(() => backend.clearLogCalls.length === 1, 'the clear log call');
  await waitFor(() => output.textContent === '', 'the empty log');
  await waitFor(() => extensions.extensionsState.busy.size === 0, 'the clear log to finish');
  assert.equal(output.hidden, true);
  assert.equal(empty.hidden, true);
  assert.deepEqual(backend.logLines.get(testId), []);

  showBtn.click();
  await waitFor(() => output.hidden === false, 'the empty log to show');
  assert.equal(output.textContent, '');
  assert.equal(empty.hidden, false);
  assert.equal(empty.textContent, 'No log lines yet.');
});

test('a log fetch error is shown in the log section', async () => {
  putInstalled(installedRecord({ enabled: true, status: 'ready' }));
  backend.failLog.set(testId, extensionError('EXTENSION_NOT_FOUND', 'Log unavailable'));
  await openExtensionsPage();
  await extensions.openExtensionDetail(testId);
  dialogPart('[data-extension-action="log-show"]').click();
  await waitFor(() => backend.logCalls.length === 1, 'the log fetch attempt');
  await waitFor(
    () => dialogPart('.extensionLogStatus')?.textContent === 'Log unavailable',
    'the log error',
  );
  assert.match(dialogPart('.extensionLogStatus').className, /extensionLogStatusBad/);
  assert.equal(dialogPart('.extensionLog').hidden, true);
});

test('the detail view offers Open Camera FX instead of embedding a panel frame', async () => {
  addCameraFx();
  backend.available = { ok: true, extensions: [] };
  await openExtensionsPage();
  await extensions.openExtensionDetail(cameraId);
  const dialog = detailDialog();
  assert.ok(dialog);
  assert.equal(dialog.querySelector('iframe'), null, 'the detail dialog embeds no panel frame');
  assert.equal(backend.panelOpenCalls.length, 0, 'opening Details does not open a panel');
  const openBtn = dialogPart('[data-extension-action="open-panel"]');
  assert.ok(openBtn);
  assert.equal(openBtn.textContent, 'Open Camera FX');

  openBtn.click();
  assert.equal(detailDialog(), null, 'the dialog closes');
  assert.equal(core.state.view, `extension:${cameraId}`);
  const view = panelView(cameraId);
  assert.ok(view);
  assert.equal(view.hidden, false);
  assert.equal(appMain().querySelectorAll('iframe').length, 1, 'one live panel at a time');
  assert.deepEqual(backend.panelOpenCalls, [{ id: cameraId, open: true }]);
  assert.equal(dom.document.activeElement, panelNav(cameraId), 'focus moves to the sidebar item');
});

test('sidebar panel items sit under Deck and show the manifest name and installed icon', async () => {
  const html = readFileSync(new URL('../src/index.html', import.meta.url), 'utf8');
  const deck = html.indexOf('id="navDeck"');
  const panelMount = html.indexOf('id="navExtensionPanels"');
  const routing = html.indexOf('id="navRouting"');
  assert.ok(deck > 0 && panelMount > deck && routing > panelMount, 'the panel items mount after Deck and before Audio routing');
  assert.match(html, /<div class="appMain" id="appMain">/);

  addCameraFx();
  const secondId = 'sidetone-overlay-tools';
  const secondManifest = {
    ...clone(fixtureManifest),
    id: secondId,
    name: 'Overlay Tools',
    description: 'Extra overlay tools.',
    version: '0.2.0',
    panel: 'panel.html',
  };
  backend.manifests.set(secondId, secondManifest);
  backend.icons.set(secondId, iconDataUrl);
  putInstalled(
    installedRecord({
      id: secondId,
      name: secondManifest.name,
      description: secondManifest.description,
      version: secondManifest.version,
      enabled: true,
      status: 'ready',
      settings: extensionSettingsDefaults(secondManifest.settings),
      source: {
        repo: 'GekkeTovie/sidetone-overlay-tools',
        releaseTag: 'v0.2.0',
        asset: 'sidetone-overlay-tools-0.2.0.zip',
        sha256: 'd'.repeat(64),
      },
    }),
  );
  putInstalled(installedRecord({ id: testId, name: 'No Panel Extension' }));
  backend.available = { ok: true, extensions: [] };
  await openExtensionsPage();

  const items = dom.get('navExtensionPanels').children;
  assert.deepEqual(
    items.map((item) => item.getAttribute('data-extension-panel-id')),
    [cameraId, secondId],
    'only installed panel extensions get an item, in installed order',
  );
  assert.deepEqual(
    items.map((item) => item.querySelector('.navLabel').textContent),
    ['Camera FX', 'Overlay Tools'],
  );
  const cameraItem = panelNav(cameraId);
  assert.equal(cameraItem.tagName, 'BUTTON');
  assert.equal(cameraItem.getAttribute('type'), 'button');
  assert.equal(cameraItem.getAttribute('data-view'), `extension:${cameraId}`);
  assert.equal(cameraItem.classList.contains('navItem'), true);
  assert.equal(cameraItem.getAttribute('aria-current'), null);
  const icon = cameraItem.querySelector('img.navIcon');
  assert.ok(icon, 'the item uses the installed extension icon');
  assert.equal(icon.getAttribute('src'), iconDataUrl);
  assert.equal(icon.getAttribute('alt'), '');
  assert.equal(panelNav(testId), null, 'an extension without a panel adds no sidebar item');
});

test('a long panel name stays safe in the sidebar item', async () => {
  const longName = 'Camera Effects and Overlay Tools for Streaming and Recording'; 
  addCameraFx({}, { name: longName });
  backend.available = { ok: true, extensions: [] };
  await openExtensionsPage();
  const item = panelNav(cameraId);
  assert.ok(item);
  const label = item.querySelector('.navLabel');
  assert.ok(label.classList.contains('navLabel'));
  assert.equal(label.textContent, longName);
  assert.equal(item.getAttribute('title'), longName);
});

test('clicking a sidebar item opens the full sandboxed panel view and relays messages', async () => {
  addCameraFx();
  backend.available = { ok: true, extensions: [] };
  await openExtensionsPage();
  const item = panelNav(cameraId);
  item.focus();
  assert.equal(dom.document.activeElement, item, 'the sidebar item can take keyboard focus');
  item.click();

  assert.equal(core.state.view, `extension:${cameraId}`);
  assert.equal(core.extensionsViewEl.hidden, true, 'the Extensions page is hidden');
  assert.equal(item.classList.contains('active'), true);
  assert.equal(item.getAttribute('aria-current'), 'page');
  const view = panelView(cameraId);
  assert.ok(view);
  assert.equal(view.hidden, false);
  const iframe = view.querySelector('iframe.extensionPanelFrame');
  assert.ok(iframe);
  assert.equal(iframe.getAttribute('sandbox'), 'allow-scripts', 'the frame has no same-origin access');
  assert.equal(iframe.getAttribute('referrerpolicy'), 'no-referrer');
  assert.equal(iframe.getAttribute('src'), `sidetone-panel://${cameraId}/panel.html`);
  assert.equal(iframe.getAttribute('title'), 'Camera FX panel');
  assert.equal(iframe.hidden, false);
  assert.equal(appMain().querySelectorAll('iframe').length, 1, 'one live panel at a time');
  assert.deepEqual(backend.panelOpenCalls, [{ id: cameraId, open: true }], 'the panel is open before it sends ready');
  assert.equal(backend.panelListeners.length, 1);

  const posted = [];
  iframe.contentWindow = { postMessage: (message, target) => posted.push({ message, target }) };
  dom.window.dispatch('message', { source: {}, data: { type: 'ignored' } });
  dom.window.dispatch('message', { source: iframe.contentWindow, data: { type: 'bad', extra: 1 } });
  assert.equal(backend.panelCalls.length, 0, 'wrong sources and invalid messages are ignored');
  dom.window.dispatch('message', { source: iframe.contentWindow, data: { type: 'ready' } });
  dom.window.dispatch('message', {
    source: iframe.contentWindow,
    data: { type: 'presets.save', payload: { name: 'Draft', steps: [1, 2] } },
  });
  dom.window.dispatch('message', {
    source: iframe.contentWindow,
    data: { type: 'test.overlay', payload: { step: 'virtual-camera' } },
  });
  await waitFor(() => backend.panelCalls.length === 3, 'the panel relay calls');
  assert.deepEqual(backend.panelCalls, [
    { id: cameraId, message: { type: 'ready' } },
    { id: cameraId, message: { type: 'presets.save', payload: { name: 'Draft', steps: [1, 2] } } },
    { id: cameraId, message: { type: 'test.overlay', payload: { step: 'virtual-camera' } } },
  ]);

  backend.panelListeners[0]({ id: 'other-extension', message: { type: 'nope' } });
  backend.panelListeners[0]({ id: cameraId, message: { type: 'state', payload: { enabled: true, presets: ['Draft'] } } });
  assert.deepEqual(posted, [
    { message: { type: 'state', payload: { enabled: true, presets: ['Draft'] } }, target: '*' },
  ]);
});

test('the panel view stays mounted when the Extensions page refreshes', async () => {
  addCameraFx();
  backend.available = { ok: true, extensions: [] };
  await openExtensionsPage();
  panelNav(cameraId).click();
  const view = panelView(cameraId);
  const iframe = view.querySelector('iframe.extensionPanelFrame');
  iframe.draftPreset = 'kept';

  await extensions.refreshExtensions({ refreshIndex: false });
  assert.equal(panelView(cameraId), view, 'the panel view stays mounted');
  assert.equal(view.querySelector('iframe.extensionPanelFrame'), iframe, 'the iframe is not recreated');
  assert.equal(iframe.draftPreset, 'kept', 'draft state in the frame survives');
  assert.equal(iframe.getAttribute('src'), `sidetone-panel://${cameraId}/panel.html`);
  assert.equal(view.hidden, false);
  assert.equal(core.state.view, `extension:${cameraId}`);
  assert.deepEqual(backend.panelOpenCalls, [{ id: cameraId, open: true }], 'the open state is not reset');
});

test('switching views pauses the panel relay and returning reuses the same frame', async () => {
  addCameraFx();
  backend.available = { ok: true, extensions: [] };
  await openExtensionsPage();
  panelNav(cameraId).click();
  const view = panelView(cameraId);
  const iframe = view.querySelector('iframe.extensionPanelFrame');
  const posted = [];
  iframe.contentWindow = { postMessage: (message, target) => posted.push({ message, target }) };
  assert.deepEqual(backend.panelOpenCalls, [{ id: cameraId, open: true }]);

  core.setView('sounds');
  assert.equal(core.state.view, 'sounds');
  assert.equal(core.soundsViewEl.hidden, false);
  assert.equal(view.hidden, true);
  assert.equal(panelView(cameraId), view, 'the panel view stays mounted');
  assert.equal(panelNav(cameraId).classList.contains('active'), false);
  assert.equal(panelNav(cameraId).getAttribute('aria-current'), null);
  assert.deepEqual(backend.panelOpenCalls, [
    { id: cameraId, open: true },
    { id: cameraId, open: false },
  ]);
  dom.window.dispatch('message', { source: iframe.contentWindow, data: { type: 'presets.save', payload: {} } });
  assert.equal(backend.panelCalls.length, 0, 'a hidden panel sends nothing to the extension');
  backend.panelListeners[0]({ id: cameraId, message: { type: 'state', payload: { hidden: true } } });
  assert.deepEqual(posted, [], 'a hidden panel gets no messages');

  panelNav(cameraId).click();
  assert.equal(core.state.view, `extension:${cameraId}`);
  assert.equal(view.hidden, false);
  assert.equal(panelView(cameraId), view, 'the same panel view returns');
  assert.equal(view.querySelector('iframe.extensionPanelFrame'), iframe, 'the same iframe returns');
  assert.equal(iframe.getAttribute('src'), `sidetone-panel://${cameraId}/panel.html`);
  assert.equal(panelNav(cameraId).getAttribute('aria-current'), 'page');
  assert.deepEqual(backend.panelOpenCalls, [
    { id: cameraId, open: true },
    { id: cameraId, open: false },
    { id: cameraId, open: true },
  ]);
  dom.window.dispatch('message', { source: iframe.contentWindow, data: { type: 'ready' } });
  await waitFor(() => backend.panelCalls.length === 1, 'the relay after returning');
  backend.panelListeners[0]({ id: cameraId, message: { type: 'state', payload: { resumed: true } } });
  assert.deepEqual(posted, [
    { message: { type: 'state', payload: { resumed: true } }, target: '*' },
  ]);
});

test('turning the extension off while its panel is open shows the off notice and turning it on keeps the frame', async () => {
  addCameraFx();
  backend.available = { ok: true, extensions: [] };
  await openExtensionsPage();
  panelNav(cameraId).click();
  const view = panelView(cameraId);
  const iframe = view.querySelector('iframe.extensionPanelFrame');
  const posted = [];
  iframe.contentWindow = { postMessage: (message, target) => posted.push({ message, target }) };

  await extensions.setExtensionEnabled(cameraId, false);
  assert.deepEqual(backend.disableCalls, [cameraId]);
  const notice = view.querySelector('.extensionPanelOff');
  assert.equal(view.hidden, false, 'the view stays open');
  assert.equal(notice.hidden, false);
  assert.equal(notice.querySelector('strong').textContent, 'Camera FX is off');
  assert.match(notice.textContent, /Turn it on in Extensions/);
  const liveRegion = notice.querySelector('[role="status"]');
  assert.ok(liveRegion, 'the off notice has a status region');
  assert.equal(liveRegion.querySelector('button'), null, 'the status region holds text only');
  assert.equal(iframe.hidden, true);
  assert.deepEqual(backend.panelOpenCalls, [
    { id: cameraId, open: true },
    { id: cameraId, open: false },
  ]);
  assert.ok(panelNav(cameraId), 'the installed extension keeps its sidebar item');
  dom.window.dispatch('message', { source: iframe.contentWindow, data: { type: 'test.overlay' } });
  assert.equal(backend.panelCalls.length, 0, 'an off extension gets no panel messages');

  await extensions.setExtensionEnabled(cameraId, true);
  assert.deepEqual(backend.enableCalls, [cameraId]);
  assert.equal(view.querySelector('iframe.extensionPanelFrame'), iframe, 'the panel is not recreated');
  assert.equal(iframe.hidden, false);
  assert.equal(notice.hidden, true);
  assert.deepEqual(backend.panelOpenCalls, [
    { id: cameraId, open: true },
    { id: cameraId, open: false },
    { id: cameraId, open: true },
  ], 'the panel is opened again for the same view');
  dom.window.dispatch('message', { source: iframe.contentWindow, data: { type: 'ready' } });
  await waitFor(() => backend.panelCalls.length === 1, 'the reopened panel relay');
  backend.panelListeners[0]({ id: cameraId, message: { type: 'state', payload: { on: true } } });
  assert.deepEqual(posted, [
    { message: { type: 'state', payload: { on: true } }, target: '*' },
  ]);
});

test('opening the panel view for an off extension shows the off notice without loading the panel', async () => {
  addCameraFx({ enabled: false, status: 'off' });
  backend.available = { ok: true, extensions: [] };
  await openExtensionsPage();
  assert.ok(panelNav(cameraId), 'the installed extension has a sidebar item');
  panelNav(cameraId).click();
  const view = panelView(cameraId);
  assert.ok(view);
  const iframe = view.querySelector('iframe.extensionPanelFrame');
  const notice = view.querySelector('.extensionPanelOff');
  assert.equal(view.hidden, false);
  assert.equal(notice.hidden, false);
  assert.match(notice.textContent, /Camera FX is off/);
  assert.equal(iframe.hidden, true);
  assert.equal(iframe.getAttribute('src'), null, 'the panel is not loaded while the extension is off');
  assert.deepEqual(backend.panelOpenCalls, [], 'no open call while the extension is off');

  await extensions.setExtensionEnabled(cameraId, true);
  assert.equal(iframe.getAttribute('src'), `sidetone-panel://${cameraId}/panel.html`);
  assert.equal(iframe.hidden, false);
  assert.equal(notice.hidden, true);
  assert.deepEqual(backend.panelOpenCalls, [{ id: cameraId, open: true }]);
  assert.equal(backend.panelListeners.length, 1, 'the relay listener stays single');
});

test('installing an extension with a panel adds its sidebar item after install', async () => {
  backend.manifests.set(testId, { ...clone(fixtureManifest), panel: 'panel.html' });
  backend.icons.delete(testId);
  backend.indexIcons.delete(testId);
  await openExtensionsPage();
  assert.equal(dom.get('navExtensionPanels').children.length, 0, 'an available extension adds no sidebar item');
  card(testId).querySelector('[data-extension-action="install"]').click();
  await waitFor(() => Boolean(card(testId)?.querySelector('[data-extension-action="toggle"]')), 'the installed card');
  const item = panelNav(testId);
  assert.ok(item, 'the sidebar item appears after install');
  assert.equal(item.querySelector('.navLabel').textContent, fixtureManifest.name);
  assert.ok(item.querySelector('.navIconFallback'), 'without a readable icon the item shows the placeholder');
});

test('removing an extension removes its sidebar item and closes its panel view', async () => {
  addCameraFx();
  backend.available = { ok: true, extensions: [] };
  await openExtensionsPage();
  panelNav(cameraId).click();
  assert.ok(panelView(cameraId));
  core.setView('extensions');
  await extensions.refreshExtensions();

  await extensions.openExtensionDetail(cameraId);
  dialogPart('[data-extension-action="remove-open"]').click();
  dialogPart('[data-extension-action="remove-confirm"]').click();
  await waitFor(() => backend.removeCalls.length === 1, 'the remove call');
  await waitFor(() => !detailDialog(), 'the closed detail dialog');
  assert.equal(panelNav(cameraId), null, 'the sidebar item is gone');
  assert.equal(panelView(cameraId), null, 'the panel view is unmounted');
  assert.equal(backend.panelListeners.length, 0, 'the panel listener is removed');
  assert.equal(core.state.view, 'extensions');
});

test('removing an extension while its panel view is active closes the view', async () => {
  addCameraFx();
  backend.available = { ok: true, extensions: [] };
  await openExtensionsPage();
  panelNav(cameraId).click();
  assert.equal(core.state.view, `extension:${cameraId}`);
  assert.equal(backend.panelListeners.length, 1);

  backend.installed = backend.installed.filter((entry) => entry.id !== cameraId);
  await extensions.refreshExtensions({ refreshIndex: false });
  assert.equal(core.state.view, 'extensions', 'the view closes back to Extensions');
  assert.equal(panelNav(cameraId), null);
  assert.equal(panelView(cameraId), null);
  assert.equal(backend.panelListeners.length, 0);
  assert.deepEqual(backend.panelOpenCalls, [
    { id: cameraId, open: true },
    { id: cameraId, open: false },
  ]);
});

test('the panel view mounts in the main area above the transport bar', async () => {
  addCameraFx();
  backend.available = { ok: true, extensions: [] };
  await openExtensionsPage();
  const bottomStack = dom.document.createElement('div');
  bottomStack.className = 'bottomStack';
  appMain().append(bottomStack);
  panelNav(cameraId).click();
  const children = appMain().children;
  const panelAt = children.indexOf(panelView(cameraId));
  const bottomAt = children.indexOf(bottomStack);
  assert.ok(panelAt >= 0, 'the panel view is mounted in the main area');
  assert.ok(bottomAt > panelAt, 'the panel view sits before the transport bar');
});

test('a transient detail read error keeps the sidebar item and the mounted panel', async () => {
  addCameraFx();
  backend.available = { ok: true, extensions: [] };
  await openExtensionsPage();
  panelNav(cameraId).click();
  const view = panelView(cameraId);
  const iframe = view.querySelector('iframe.extensionPanelFrame');
  iframe.draftPreset = 'kept';

  backend.failDetails.set(cameraId, extensionError('LOAD_FAILED', 'Could not read the extension files.'));
  await extensions.openExtensionDetail(cameraId);
  assert.ok(detailDialog());
  assert.equal(extensions.extensionsState.details.has(cameraId), false, 'the details cache is dropped on error');
  const item = panelNav(cameraId);
  assert.ok(item, 'the sidebar item stays');
  assert.equal(item.querySelector('.navLabel').textContent, 'Camera FX');
  assert.ok(item.querySelector('img.navIcon'), 'the last known icon stays');
  assert.equal(panelView(cameraId), view, 'the panel view stays mounted');
  assert.equal(view.querySelector('iframe.extensionPanelFrame'), iframe);
  assert.equal(iframe.draftPreset, 'kept');
  assert.equal(iframe.hidden, false);
  assert.equal(core.state.view, `extension:${cameraId}`);
  assert.deepEqual(backend.panelOpenCalls, [{ id: cameraId, open: true }]);
  extensions.closeExtensionDetail();
});

test('switching directly between two panel views pauses the first and opens the second', async () => {
  addCameraFx();
  backend.manifests.set(testId, { ...clone(fixtureManifest), panel: 'panel.html' });
  putInstalled(installedRecord({ enabled: true, status: 'ready' }));
  backend.available = { ok: true, extensions: [] };
  await openExtensionsPage();
  panelNav(cameraId).click();
  const cameraView = panelView(cameraId);
  panelNav(testId).click();
  const testView = panelView(testId);
  assert.equal(core.state.view, `extension:${testId}`);
  assert.equal(cameraView.hidden, true);
  assert.equal(testView.hidden, false);
  assert.equal(cameraView.querySelector('iframe').hidden, true);
  assert.equal(testView.querySelector('iframe').hidden, false);
  assert.equal(panelNav(cameraId).getAttribute('aria-current'), null);
  assert.equal(panelNav(testId).getAttribute('aria-current'), 'page');
  assert.deepEqual(backend.panelOpenCalls, [
    { id: cameraId, open: true },
    { id: testId, open: true },
    { id: cameraId, open: false },
  ]);
});

test('the sidebar navigation scrolls on its own and keeps the brand and footer in view', () => {
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  const html = readFileSync(new URL('../src/index.html', import.meta.url), 'utf8');
  const rule = (selector) => {
    const start = css.indexOf(`${selector} {`);
    assert.ok(start >= 0, `missing CSS rule ${selector}`);
    const open = css.indexOf('{', start);
    const close = css.indexOf('}', open);
    return css.slice(open + 1, close);
  };
  assert.match(rule('.sidebar'), /overflow:\s*hidden/);
  assert.match(rule('.sideBrand'), /flex:\s*none/);
  assert.match(rule('.sideStatus'), /flex:\s*none/);
  assert.match(rule('.sideFooter'), /flex:\s*none/);
  const sideNav = rule('.sideNav');
  assert.match(sideNav, /flex:\s*0 1 auto/);
  assert.match(sideNav, /min-height:\s*0/);
  assert.match(sideNav, /overflow-y:\s*auto/);
  assert.match(sideNav, /overscroll-behavior:\s*contain/);
  assert.doesNotMatch(sideNav, /scrollbar-width/, 'the thin WebKit scrollbar is not overridden by standard rules');
  assert.match(rule('.sideNav::-webkit-scrollbar'), /width:\s*6px/);
  assert.match(rule('.sideNav::-webkit-scrollbar-thumb'), /background:\s*var\(--scrollbar-thumb\)/);
  assert.match(rule('.appMain > .view'), /grid-row:\s*1/);
  assert.match(rule('.bottomStack'), /grid-row:\s*2/);
  assert.match(rule('.sideNavExtensions:empty'), /display:\s*none/);
  assert.match(rule('.navItem'), /flex:\s*none/);
  const navLabel = rule('.navLabel');
  assert.match(navLabel, /min-width:\s*0/);
  assert.match(navLabel, /text-overflow:\s*ellipsis/);
  assert.match(navLabel, /white-space:\s*nowrap/);

  const navStart = html.indexOf('<nav class="sideNav"');
  const navEnd = html.indexOf('</nav>', navStart);
  const brand = html.indexOf('class="sideBrand"');
  const status = html.indexOf('class="sideStatus"');
  const footer = html.indexOf('class="sideFooter"');
  assert.ok(navStart > 0, 'the scrolled navigation exists');
  assert.ok(brand > 0 && brand < navStart, 'the brand sits above the scrolling navigation');
  assert.ok(status > navEnd && footer > status, 'the status and footer sit below the scrolling navigation');
});

test('the Test button sends the saved choice of the chosen sound', async () => {
  setLibrarySounds();
  putInstalled(
    installedRecord({
      enabled: true,
      status: 'ready',
      choices: {
        'sound-1': { label: 'Hello', loud: true, mode: 'short' },
        'sound-2': { label: 'Hi', loud: false, mode: 'long' },
      },
    }),
  );
  await openExtensionsPage();
  await extensions.openExtensionDetail(testId);
  const select = dialogPart('.extensionTestSound');
  assert.ok(select, 'sounds with a saved choice can be picked for the test');
  const options = select.querySelectorAll('option');
  assert.deepEqual(
    options.map((option) => option.value),
    ['', 'sound-1', 'sound-2'],
  );
  select.value = 'sound-2';
  dialogPart('[data-extension-action="test"]').click();
  await waitFor(() => backend.testCalls.length === 1, 'the test signal call');
  assert.deepEqual(backend.testCalls, [testId]);
  assert.deepEqual(backend.testSoundCalls, ['sound-2']);
  await waitFor(
    () => dialogPart('.extensionTestStatus')?.textContent === 'Test signal sent.',
    'the test success status',
  );

  dialogPart('.extensionTestSound').value = '';
  dialogPart('[data-extension-action="test"]').click();
  await waitFor(() => backend.testCalls.length === 2, 'the second test signal call');
  assert.equal(backend.testSoundCalls.length, 1, 'without a sound the test sends no choice');
});

test('a panel can ask the app page to open the Per sound form as a safe fallback', async () => {
  addCameraFx();
  setLibrarySounds();
  backend.available = { ok: true, extensions: [] };
  await openExtensionsPage();
  panelNav(cameraId).click();
  const view = panelView(cameraId);
  const iframe = view.querySelector('iframe.extensionPanelFrame');
  const posted = [];
  iframe.contentWindow = { postMessage: (message, target) => posted.push({ message, target }) };

  dom.window.dispatch('message', {
    source: iframe.contentWindow,
    data: { type: 'sidetone.openChoiceForm', payload: { requestId: 'form-1', soundId: 'sound-2' } },
  });
  await waitFor(() => posted.length === 1, 'the open choice form response');

  assert.equal(core.state.view, 'extensions');
  assert.equal(view.hidden, true, 'the panel view is hidden while the form is open');
  assert.equal(panelView(cameraId), view, 'the panel view stays mounted for a later return');
  assert.equal(view.querySelector('iframe.extensionPanelFrame'), iframe);
  assert.deepEqual(backend.panelOpenCalls, [
    { id: cameraId, open: true },
    { id: cameraId, open: false },
  ]);
  assert.equal(backend.panelCalls.length, 0, 'the fallback is not sent to the extension');
  const dialog = detailDialog();
  assert.ok(dialog, 'the existing details dialog is open');
  const row = Array.from(dialog.querySelectorAll('.extensionSoundRow')).find(
    (candidate) => candidate.getAttribute('data-sound-id') === 'sound-2',
  );
  assert.ok(row, 'the Per sound row exists');
  assert.equal(dom.document.activeElement, row.querySelector('input'), 'focus moves into the sound row');
  assert.deepEqual(posted, [
    {
      message: {
        type: 'sidetone.response',
        payload: {
          requestId: 'form-1',
          ok: true,
          result: { soundId: 'sound-2', opened: true },
        },
      },
      target: '*',
    },
  ]);
});

test('openChoiceForm rejects bad requests and a hidden panel, while other host requests relay to the host', async () => {
  addCameraFx();
  setLibrarySounds();
  backend.available = { ok: true, extensions: [] };
  await openExtensionsPage();
  panelNav(cameraId).click();
  const view = panelView(cameraId);
  const iframe = view.querySelector('iframe.extensionPanelFrame');
  const posted = [];
  iframe.contentWindow = { postMessage: (message, target) => posted.push({ message, target }) };

  dom.window.dispatch('message', {
    source: iframe.contentWindow,
    data: { type: 'sidetone.openChoiceForm', payload: { requestId: 'bad-sound', soundId: 'missing' } },
  });
  await waitFor(() => posted.length === 1, 'the invalid sound response');
  assert.deepEqual(posted[0].message, {
    type: 'sidetone.response',
    payload: {
      requestId: 'bad-sound',
      ok: false,
      error: {
        state: 'error',
        code: 'INVALID_CONFIG',
        message: 'Sound "missing" is not in the sound library.',
        recoverable: true,
      },
    },
  });
  assert.equal(core.state.view, `extension:${cameraId}`, 'an invalid request leaves the panel view open');
  assert.equal(detailDialog(), null);
  assert.equal(backend.panelCalls.length, 0);

  dom.window.dispatch('message', {
    source: iframe.contentWindow,
    data: {
      type: 'sidetone.openChoiceForm',
      payload: { requestId: 'bad-extra', soundId: 'sound-1', extra: true },
    },
  });
  await waitFor(() => posted.length === 2, 'the extra key response');
  assert.equal(posted[1].message.payload.requestId, 'bad-extra');
  assert.equal(posted[1].message.payload.ok, false);
  assert.equal(posted[1].message.payload.error.code, 'INVALID_CONFIG');
  assert.match(posted[1].message.payload.error.message, /extra/);
  assert.equal(core.state.view, `extension:${cameraId}`);

  core.setView('sounds');
  posted.length = 0;
  dom.window.dispatch('message', {
    source: iframe.contentWindow,
    data: { type: 'sidetone.openChoiceForm', payload: { requestId: 'hidden', soundId: 'sound-1' } },
  });
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(posted.length, 0, 'a hidden panel gets no response or form');
  assert.equal(core.state.view, 'sounds');
  assert.equal(detailDialog(), null);

  panelNav(cameraId).click();
  dom.window.dispatch('message', {
    source: iframe.contentWindow,
    data: { type: 'sidetone.getSoundLibrary', payload: { requestId: 'lib-1', offset: 0 } },
  });
  await waitFor(() => backend.panelCalls.length === 1, 'the host request relay');
  assert.deepEqual(backend.panelCalls, [
    {
      id: cameraId,
      message: { type: 'sidetone.getSoundLibrary', payload: { requestId: 'lib-1', offset: 0 } },
    },
  ]);
  backend.panelListeners[0]({
    id: cameraId,
    message: { type: 'sidetone.response', payload: { requestId: 'lib-1', ok: true, result: {} } },
  });
  assert.deepEqual(posted.at(-1), {
    message: { type: 'sidetone.response', payload: { requestId: 'lib-1', ok: true, result: {} } },
    target: '*',
  });
});

test('an invalid or oversized reserved panel request gets a small error response and other sidetone names still relay', async () => {
  addCameraFx();
  setLibrarySounds();
  backend.available = { ok: true, extensions: [] };
  await openExtensionsPage();
  panelNav(cameraId).click();
  const view = panelView(cameraId);
  const iframe = view.querySelector('iframe.extensionPanelFrame');
  const posted = [];
  iframe.contentWindow = { postMessage: (message, target) => posted.push({ message, target }) };

  dom.window.dispatch('message', {
    source: iframe.contentWindow,
    data: {
      type: 'sidetone.saveSettings',
      payload: { requestId: 'too-big', patch: { label: 'x'.repeat(70000) } },
    },
  });
  await waitFor(() => posted.length === 1, 'the oversized error response');
  assert.equal(posted[0].message.type, 'sidetone.response');
  assert.equal(posted[0].message.payload.requestId, 'too-big');
  assert.equal(posted[0].message.payload.ok, false);
  assert.equal(posted[0].message.payload.error.code, 'INVALID_CONFIG');
  assert.ok(Buffer.byteLength(JSON.stringify(posted[0].message), 'utf8') <= 64 * 1024);
  assert.equal(backend.panelCalls.length, 0, 'an oversized request is not relayed');
  assert.equal(core.state.view, `extension:${cameraId}`, 'the panel view stays open');

  dom.window.dispatch('message', {
    source: iframe.contentWindow,
    data: {
      type: 'sidetone.openChoiceForm',
      payload: { requestId: 'bad-envelope', soundId: 'sound-1' },
      extra: true,
    },
  });
  await waitFor(() => posted.length === 2, 'the invalid envelope response');
  assert.equal(posted[1].message.payload.requestId, 'bad-envelope');
  assert.equal(posted[1].message.payload.ok, false);
  assert.equal(posted[1].message.payload.error.code, 'INVALID_CONFIG');
  assert.equal(backend.panelCalls.length, 0);

  dom.window.dispatch('message', {
    source: iframe.contentWindow,
    data: { type: 'sidetone.custom', payload: { value: 1 } },
  });
  await waitFor(() => backend.panelCalls.length === 1, 'the custom sidetone relay');
  assert.deepEqual(backend.panelCalls, [
    { id: cameraId, message: { type: 'sidetone.custom', payload: { value: 1 } } },
  ]);
});

test('a panel settings save that reloads into an error switches the panel view to its off notice', async () => {
  addCameraFx();
  setLibrarySounds();
  backend.available = { ok: true, extensions: [] };
  await openExtensionsPage();
  panelNav(cameraId).click();
  const view = panelView(cameraId);
  const iframe = view.querySelector('iframe.extensionPanelFrame');
  const posted = [];
  iframe.contentWindow = { postMessage: (message, target) => posted.push({ message, target }) };
  backend.panelResponder = async (id, message) => {
    if (message.type !== 'sidetone.saveSettings') return { ok: true };
    const record = backend.installed.find((entry) => entry.id === id);
    const error = extensionError('OBS_NOT_CONNECTED', 'reload failed');
    const next = { ...clone(record), enabled: false, status: 'error', error };
    putInstalled(next);
    for (const listener of backend.panelListeners) {
      listener({
        id,
        message: {
          type: 'sidetone.response',
          payload: { requestId: message.payload.requestId, ok: false, error },
        },
      });
    }
    return { ok: false, error };
  };

  dom.window.dispatch('message', {
    source: iframe.contentWindow,
    data: { type: 'sidetone.saveSettings', payload: { requestId: 'save-error', patch: { label: 'ReloadFail' } } },
  });
  await waitFor(
    () => posted.some((entry) => entry.message.type === 'sidetone.response' && entry.message.payload.requestId === 'save-error'),
    'the settings error response',
  );
  await waitFor(() => view.querySelector('.extensionPanelOff').hidden === false, 'the off notice after refresh');
  assert.equal(core.state.view, `extension:${cameraId}`, 'the active view stays open with its notice');
  assert.match(view.querySelector('.extensionPanelOff strong').textContent, /is off/);
  assert.equal(iframe.hidden, true);
  assert.deepEqual(backend.panelOpenCalls, [
    { id: cameraId, open: true },
    { id: cameraId, open: false },
  ]);
  const callsBefore = backend.panelCalls.length;
  dom.window.dispatch('message', {
    source: iframe.contentWindow,
    data: { type: 'sidetone.getSoundLibrary', payload: { requestId: 'after-error' } },
  });
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(backend.panelCalls.length, callsBefore, 'the hidden view does not relay more host requests');
});

test('a panel settings save that reloads into needs_setup shows the not-ready notice', async () => {
  addCameraFx();
  setLibrarySounds();
  backend.available = { ok: true, extensions: [] };
  await openExtensionsPage();
  panelNav(cameraId).click();
  const view = panelView(cameraId);
  const iframe = view.querySelector('iframe.extensionPanelFrame');
  const posted = [];
  iframe.contentWindow = { postMessage: (message, target) => posted.push({ message, target }) };
  backend.panelResponder = async (id, message) => {
    if (message.type !== 'sidetone.saveSettings') return { ok: true };
    const record = backend.installed.find((entry) => entry.id === id);
    const next = { ...clone(record), enabled: true, status: 'needs_setup' };
    delete next.error;
    putInstalled(next);
    for (const listener of backend.panelListeners) {
      listener({
        id,
        message: {
          type: 'sidetone.response',
          payload: {
            requestId: message.payload.requestId,
            ok: true,
            result: { settings: next.settings, status: 'needs_setup' },
          },
        },
      });
    }
    return { ok: true };
  };

  let releaseOldRefresh;
  extensions.extensionsState.refreshPromise = new Promise((resolve) => {
    releaseOldRefresh = resolve;
  });
  dom.window.dispatch('message', {
    source: iframe.contentWindow,
    data: { type: 'sidetone.saveSettings', payload: { requestId: 'save-needs', patch: { label: 'NeedsSetup' } } },
  });
  await waitFor(
    () => posted.some((entry) => entry.message.type === 'sidetone.response' && entry.message.payload.requestId === 'save-needs'),
    'the needs_setup response',
  );
  await waitFor(() => view.querySelector('.extensionPanelOff').hidden === false, 'the not-ready notice after refresh');
  assert.equal(core.state.view, `extension:${cameraId}`);
  assert.match(view.querySelector('.extensionPanelOff strong').textContent, /is not ready/);
  assert.equal(iframe.hidden, true);
  assert.deepEqual(backend.panelOpenCalls, [
    { id: cameraId, open: true },
    { id: cameraId, open: false },
  ]);
  releaseOldRefresh();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(view.querySelector('.extensionPanelOff').hidden, false, 'the forced refresh does not get undone');
});
