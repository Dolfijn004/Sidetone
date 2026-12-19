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
};

const clone = (value) => JSON.parse(JSON.stringify(value));

function manifestWithPermissions() {
  return {
    ...fixtureManifest,
    permissions: [
      { name: 'obs', reason: 'Shows and hides OBS sources when a sound plays.' },
      { name: 'local-overlay', reason: 'Serves a small overlay page on this computer.' },
    ],
  };
}

const backend = {
  installed: [],
  available: { ok: true, extensions: [clone(testEntry)] },
  availableThrows: false,
  manifests: new Map([[testId, clone(fixtureManifest)]]),
  icons: new Map([[testId, iconDataUrl]]),
  installCalls: [],
  enableCalls: [],
  disableCalls: [],
  saveCalls: [],
  detailCalls: [],
  removeCalls: [],
  testCalls: [],
  failEnable: new Set(),
  failInstall: new Map(),
  failRemove: new Map(),
  failTest: new Map(),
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

function manifestFor(id) {
  return backend.manifests.get(id) ?? fixtureManifest;
}

const dom = installAppDom({
  api: {
    listInstalledExtensions: async () => clone(backend.installed),
    listAvailableExtensions: async () => {
      if (backend.availableThrows) throw new Error('network is offline');
      return clone(backend.available);
    },
    getExtensionDetails: async (id) => {
      backend.detailCalls.push(id);
      const record = backend.installed.find((entry) => entry.id === id);
      if (!record) {
        return {
          ok: false,
          error: extensionError('EXTENSION_NOT_FOUND', `Extension "${id}" is not installed.`),
        };
      }
      const result = { ok: true, extension: clone(record), manifest: clone(manifestFor(id)) };
      if (backend.icons.has(id)) result.icon = backend.icons.get(id);
      return result;
    },
    installExtension: async (id) => {
      backend.installCalls.push(id);
      const failed = backend.failInstall.get(id);
      if (failed) return { ok: false, error: failed };
      const entry = backend.available.extensions.find((item) => item.id === id) ?? testEntry;
      const manifest = manifestFor(id);
      const record = installedRecord({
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
    testExtensionSignal: async (id) => {
      backend.testCalls.push(id);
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
  backend.manifests = new Map([[testId, clone(fixtureManifest)]]);
  backend.icons = new Map([[testId, iconDataUrl]]);
  backend.installCalls.length = 0;
  backend.enableCalls.length = 0;
  backend.disableCalls.length = 0;
  backend.saveCalls.length = 0;
  backend.detailCalls.length = 0;
  backend.removeCalls.length = 0;
  backend.testCalls.length = 0;
  backend.failEnable = new Set();
  backend.failInstall = new Map();
  backend.failRemove = new Map();
  backend.failTest = new Map();
}

function resetUi() {
  extensions.closeExtensionDetail();
  const state = extensions.extensionsState;
  state.started = false;
  state.loadingInstalled = false;
  state.loadingIndex = false;
  state.indexOk = false;
  state.installed = [];
  state.available = [];
  state.installedError = null;
  state.indexError = null;
  state.details.clear();
  state.detailErrors.clear();
  state.busy.clear();
  state.cardErrors.clear();
  state.selectedId = null;
  state.refreshPromise = null;
  state.generation = 0;
  dom.get('extensionsBody').replaceChildren();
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
  assert.ok(dialogPart('.extensionInstallHint'));
  assert.ok(dialogPart('[data-extension-action="install"]'));
  assert.equal(dialogPart('[data-extension-action="remove-open"]'), null);
  assert.equal(dialogPart('[data-extension-action="test"]'), null);
  assert.equal(dialogPart('.extensionTestSection'), null);
  assert.equal(dialogPart('.extensionForm'), null);
  assert.equal(dialogPart('.extensionPermissions'), null);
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
    `Remove ${fixtureManifest.name}? This deletes the installed files. Your per-sound choices stay.`,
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
  assert.match(dom.get('extensionsSummary').textContent, /0 installed/);
  assert.match(dom.get('extensionsSummary').textContent, /1 available/);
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
  assert.deepEqual(names, ['Connect to OBS', 'Run a local overlay']);
  assert.deepEqual(reasons, [
    'Shows and hides OBS sources when a sound plays.',
    'Serves a small overlay page on this computer.',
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
