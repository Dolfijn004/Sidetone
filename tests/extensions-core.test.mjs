// Step-2 extension core: index, download, hash check, safe unpack, install state,
// host lifecycle, toggle and restart. All network calls are mocked.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { createZip } = require('../dist/electron/library-pack.js');
const {
  EXTENSION_INDEX_URL,
  downloadExtensionAsset,
  extensionAssetUrl,
  fetchExtensionIndex,
} = require('../dist/electron/extensions-index.js');
const {
  releaseTagMatchesVersion,
  verifyExtensionSha256,
} = require('../dist/electron/extensions-package.js');
const { createExtensionHost } = require('../dist/electron/extensions-host.js');
const { createExtensionsManager } = require('../dist/electron/extensions.js');
const {
  extensionsDir,
  extensionsFilePath,
  normalizeExtensionsFile,
  readExtensionsFile,
  writeExtensionsFile,
} = require('../dist/electron/extensions-store.js');
const {
  validateExtensionError,
  validateExtensionManifest,
  validateSoundPlaySignal,
} = require('../dist/src/shared/extensions.js');

const fixtures = new URL('./fixtures/extensions/', import.meta.url);
const extensionDir = new URL('./sidetone-test-extension/', fixtures);
const fixtureFile = (name) => fs.readFileSync(new URL(name, fixtures));
const fixtureExtensionFile = (name) => fs.readFileSync(new URL(name, extensionDir));
const fixtureManifest = JSON.parse(fixtureExtensionFile('sidetone-extension.json').toString('utf8'));
const fixtureMain = fixtureExtensionFile('main.mjs');
const fixtureIcon = fixtureExtensionFile('icon.png');
const fixtureZip = fixtureFile('sidetone-test-extension-0.1.0.zip');
const testIndex = JSON.parse(fixtureFile('test-index.json').toString('utf8'));
const testEntry = testIndex.extensions[0];
const testId = testEntry.id;
const testReleaseUrl = extensionAssetUrl(testEntry);

const validSignal = {
  type: 'sound.play',
  soundId: 'abc123',
  name: 'Flashbang',
  tags: ['meme'],
  volume: 0.8,
  source: 'deck',
  timestamp: 1766172000000,
};

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'sidetone-ext-'));
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function jsonResponse(value, status = 200) {
  return new Response(typeof value === 'string' ? value : JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function fetchFor({ index = testIndex, zip = fixtureZip, indexStatus = 200, assetStatus = 200 } = {}) {
  const calls = [];
  const impl = async (url, init) => {
    const target = String(url);
    calls.push({ url: target, init });
    if (target === EXTENSION_INDEX_URL) {
      if (indexStatus !== 200) return new Response('missing', { status: indexStatus });
      return jsonResponse(index, indexStatus);
    }
    const entries = index && typeof index === 'object' && Array.isArray(index.extensions) ? index.extensions : [];
    for (const entry of entries) {
      if (target === extensionAssetUrl(entry)) {
        if (assetStatus !== 200) return new Response('missing', { status: assetStatus });
        return new Response(zip, { status: 200 });
      }
    }
    return new Response('not found', { status: 404 });
  };
  impl.calls = calls;
  return impl;
}

function offlineFetch() {
  const calls = [];
  const impl = async (url) => {
    calls.push(String(url));
    throw new Error('network is offline');
  };
  impl.calls = calls;
  return impl;
}

function indexForZip(zip, entryOverrides = {}) {
  return {
    schemaVersion: 1,
    extensions: [
      {
        ...testEntry,
        ...entryOverrides,
        sha256: entryOverrides.sha256 ?? sha256(zip),
      },
    ],
  };
}

function buildPackage({
  manifestOverrides = {},
  main,
  includeManifest = true,
  includeEntry = true,
  includeIcon = true,
  extraFiles = [],
  icon = fixtureIcon,
} = {}) {
  const manifest = { ...fixtureManifest, ...manifestOverrides };
  const entries = [];
  if (includeManifest) {
    entries.push({
      name: 'sidetone-extension.json',
      data: Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'),
    });
  }
  if (includeEntry) {
    entries.push({
      name: manifest.entry,
      data: Buffer.from(main ?? fixtureMain),
    });
  }
  if (includeIcon) entries.push({ name: manifest.icon, data: icon });
  entries.push(...extraFiles);
  return createZip(entries);
}

function traversalPackage(fromText = 'aa/evil.txt', toText = '../evil.txt') {
  const zip = buildPackage({ extraFiles: [{ name: fromText, data: Buffer.from('escaped') }] });
  const from = Buffer.from(fromText);
  const to = Buffer.from(toText);
  assert.equal(from.length, to.length, 'the zip name keeps the same byte length');
  const patched = Buffer.from(zip);
  let count = 0;
  let at = patched.indexOf(from);
  while (at >= 0) {
    to.copy(patched, at);
    count += 1;
    at = patched.indexOf(from, at + to.length);
  }
  assert.ok(count >= 2, 'the local and central zip names are replaced');
  return patched;
}

function managerFor(root, fetchImpl, logs = []) {
  return createExtensionsManager({
    userData: root,
    fetchImpl,
    log: (line) => logs.push(line),
  });
}

async function captureLogs(fn) {
  const logs = [];
  const original = console.log;
  console.log = (...args) => {
    logs.push(args.map(String).join(' '));
  };
  try {
    const result = await fn(logs);
    return { result, logs };
  } finally {
    console.log = original;
  }
}

function readDiskState(root) {
  return JSON.parse(fs.readFileSync(extensionsFilePath(root), 'utf8'));
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function expectInstallFailure({ zip = fixtureZip, entryOverrides = {}, fetchImpl, code, message }) {
  const root = tempDir();
  try {
    const index = indexForZip(zip, entryOverrides);
    const manager = managerFor(root, fetchImpl ?? fetchFor({ index, zip }));
    await manager.start();
    const result = await manager.install(testId);
    assert.equal(result.ok, false, `install should fail for ${code}`);
    assert.equal(result.error.state, 'error');
    assert.equal(result.error.code, code);
    assert.match(result.error.message, message);
    assert.equal(validateExtensionError(result.error).ok, true, 'the error object uses the shared shape');
    assert.deepEqual(manager.listInstalled(), []);
    const dir = extensionsDir(root);
    if (fs.existsSync(dir)) {
      assert.deepEqual(fs.readdirSync(dir), [], 'no partial install or staging folder is left');
    }
    assert.equal(fs.existsSync(path.join(root, 'evil.txt')), false, 'no file escapes the extensions folder');
    await manager.shutdown();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test('the index URL, release URL and tag rules use one fixed place', () => {
  assert.equal(
    EXTENSION_INDEX_URL,
    'https://raw.githubusercontent.com/Dolfijn004/Sidetone/main/extensions/index.json',
  );
  assert.equal(
    testReleaseUrl,
    'https://github.com/example/sidetone-test-extension/releases/download/v0.1.0/sidetone-test-extension-0.1.0.zip',
  );
  assert.equal(releaseTagMatchesVersion('v0.1.0', '0.1.0'), true);
  assert.equal(releaseTagMatchesVersion('0.1.0', '0.1.0'), true);
  assert.equal(releaseTagMatchesVersion('v0.2.0', '0.1.0'), false);
  assert.equal(
    verifyExtensionSha256(fixtureZip, sha256(fixtureZip)),
    true,
    'the exact zip bytes match the index hash',
  );
  assert.equal(verifyExtensionSha256(fixtureZip, sha256(Buffer.concat([fixtureZip, Buffer.from('x')]))), false);
});

test('the index accepts an empty list and returns clear errors for broken or offline indexes', async () => {
  const empty = await fetchExtensionIndex(fetchFor({ index: { schemaVersion: 1, extensions: [] } }));
  assert.deepEqual(empty, { ok: true, extensions: [] });

  const valid = await fetchExtensionIndex(fetchFor());
  assert.equal(valid.ok, true);
  assert.deepEqual(valid.extensions, [testEntry]);

  const invalidJson = await fetchExtensionIndex(fetchFor({ index: '{not json' }));
  assert.equal(invalidJson.ok, false);
  assert.equal(invalidJson.error.code, 'INDEX_UNAVAILABLE');
  assert.match(invalidJson.error.message, /not valid JSON/);
  assert.equal(validateExtensionError(invalidJson.error).ok, true);

  const badSchema = await fetchExtensionIndex(fetchFor({ index: { ...testIndex, schemaVersion: 2 } }));
  assert.equal(badSchema.ok, false);
  assert.equal(badSchema.error.code, 'INDEX_UNAVAILABLE');
  assert.match(badSchema.error.message, /schemaVersion must be 1/);

  const badEntry = await fetchExtensionIndex(
    fetchFor({ index: { ...testIndex, extensions: [{ ...testEntry, sha256: 'abc' }] } }),
  );
  assert.equal(badEntry.ok, false);
  assert.equal(badEntry.error.code, 'INDEX_UNAVAILABLE');
  assert.match(badEntry.error.message, /sha256 must be 64 lowercase hex/);

  const offline = await fetchExtensionIndex(offlineFetch());
  assert.equal(offline.ok, false);
  assert.equal(offline.error.code, 'INDEX_UNAVAILABLE');
  assert.match(offline.error.message, /network is offline/);

  const httpError = await fetchExtensionIndex(fetchFor({ indexStatus: 500 }));
  assert.equal(httpError.ok, false);
  assert.equal(httpError.error.code, 'INDEX_UNAVAILABLE');
  assert.match(httpError.error.message, /HTTP 500/);
});

test('the release asset is downloaded from the GitHub release URL and download errors are clear', async () => {
  const fetch = fetchFor();
  const downloaded = await downloadExtensionAsset(testEntry, fetch);
  assert.equal(downloaded.ok, true);
  assert.deepEqual(downloaded.bytes, fixtureZip);
  assert.equal(fetch.calls.length, 1);
  assert.equal(fetch.calls[0].url, testReleaseUrl);
  assert.equal(fetch.calls[0].init.headers, undefined, 'no GitHub token or auth header is used');

  const missing = await downloadExtensionAsset(testEntry, fetchFor({ assetStatus: 404 }));
  assert.equal(missing.ok, false);
  assert.equal(missing.error.code, 'DOWNLOAD_FAILED');
  assert.match(missing.error.message, /HTTP 404/);
  assert.equal(validateExtensionError(missing.error).ok, true);

  const offline = await downloadExtensionAsset(testEntry, offlineFetch());
  assert.equal(offline.ok, false);
  assert.equal(offline.error.code, 'DOWNLOAD_FAILED');
  assert.match(offline.error.message, /network is offline/);
});

test('install downloads, verifies and stores the test extension under extensions/<id>', async () => {
  const root = tempDir();
  const logs = [];
  const fetch = fetchFor();
  const manager = managerFor(root, fetch, logs);
  try {
    await manager.start();
    assert.deepEqual(manager.listInstalled(), []);

    const available = await manager.listAvailable();
    assert.equal(available.ok, true);
    assert.deepEqual(available.extensions, [testEntry]);
    assert.equal(fetch.calls.at(-1).url, EXTENSION_INDEX_URL);
    fetch.calls.length = 0;

    const result = await manager.install(testId);
    assert.equal(result.ok, true, result.ok ? '' : result.error.message);
    const { extension } = result;
    assert.equal(extension.id, testId);
    assert.equal(extension.name, fixtureManifest.name);
    assert.equal(extension.description, fixtureManifest.description);
    assert.equal(extension.version, '0.1.0');
    assert.equal(extension.enabled, false);
    assert.equal(extension.status, 'off');
    assert.equal('error' in extension, false);
    assert.deepEqual(extension.choices, {});
    assert.deepEqual(extension.source, {
      repo: testEntry.repo,
      releaseTag: testEntry.releaseTag,
      asset: testEntry.asset,
      sha256: testEntry.sha256,
    });
    assert.equal(Number.isNaN(Date.parse(extension.installedAt)), false);

    assert.deepEqual(
      fetch.calls.map((call) => call.url),
      [EXTENSION_INDEX_URL, testReleaseUrl],
      'the index and the release asset from the index are fetched',
    );
    const installDir = path.join(extensionsDir(root), testId);
    assert.deepEqual(fs.readdirSync(extensionsDir(root)), [testId], 'no staging folder is left');
    assert.deepEqual(fs.readFileSync(path.join(installDir, 'sidetone-extension.json')), fixtureExtensionFile('sidetone-extension.json'));
    assert.deepEqual(fs.readFileSync(path.join(installDir, 'main.mjs')), fixtureMain);
    assert.deepEqual(fs.readFileSync(path.join(installDir, 'icon.png')), fixtureIcon);

    const onDisk = readDiskState(root);
    assert.deepEqual(onDisk, { version: 1, extensions: [extension] });
    assert.deepEqual(readExtensionsFile(extensionsFilePath(root)), { version: 1, extensions: [extension] });
    assert.deepEqual(manager.listInstalled(), [extension]);
    assert.equal(logs.some((line) => line.includes(`installed ${testId} 0.1.0`)), true);
  } finally {
    await manager.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('bad hash, bad packages and unsafe paths fail without installing anything', async () => {
  await expectInstallFailure({
    entryOverrides: { sha256: '0'.repeat(64) },
    code: 'HASH_MISMATCH',
    message: /did not match its SHA-256 hash/,
  });
  await expectInstallFailure({
    zip: buildPackage({ includeManifest: false }),
    code: 'INVALID_PACKAGE',
    message: /no sidetone-extension\.json in its root/,
  });
  await expectInstallFailure({
    zip: buildPackage({ manifestOverrides: { id: 'sidetone-other' } }),
    code: 'INVALID_PACKAGE',
    message: /does not match the index id/,
  });
  await expectInstallFailure({
    zip: buildPackage({ manifestOverrides: { version: '0.2.0' } }),
    code: 'INVALID_PACKAGE',
    message: /does not match the release tag/,
  });
  await expectInstallFailure({
    zip: buildPackage({ includeEntry: false }),
    code: 'INVALID_PACKAGE',
    message: /entry file "main\.mjs" is missing/,
  });
  await expectInstallFailure({
    zip: buildPackage({ includeIcon: false }),
    code: 'INVALID_PACKAGE',
    message: /icon file "icon\.png" is missing/,
  });
  await expectInstallFailure({
    zip: buildPackage({ manifestOverrides: { permissions: 'obs' } }),
    code: 'INVALID_PACKAGE',
    message: /manifest for "sidetone-test-extension" is invalid/,
  });
  await expectInstallFailure({
    zip: buildPackage({ icon: Buffer.from('not a png') }),
    code: 'INVALID_PACKAGE',
    message: /not a PNG image/,
  });
  await expectInstallFailure({
    zip: Buffer.from('this is not a zip'),
    code: 'INVALID_PACKAGE',
    message: /is invalid/,
  });
  await expectInstallFailure({
    zip: traversalPackage(),
    code: 'INVALID_PACKAGE',
    message: /Unsafe path in extension package: \.\.\/evil\.txt/,
  });
  await expectInstallFailure({
    zip: traversalPackage('aaa/evil.txt', '.. /evil.txt'),
    code: 'INVALID_PACKAGE',
    message: /Unsafe path in extension package: \.\. \/evil\.txt/,
  });
  await expectInstallFailure({
    zip: traversalPackage('aaaa/evil.txt', 'foo./evil.txt'),
    code: 'INVALID_PACKAGE',
    message: /Unsafe path in extension package: foo\.\/evil\.txt/,
  });
  await expectInstallFailure({
    zip: buildPackage({ extraFiles: [{ name: 'CON.txt', data: Buffer.from('device') }] }),
    code: 'INVALID_PACKAGE',
    message: /Unsafe path in extension package: CON\.txt/,
  });
  await expectInstallFailure({
    fetchImpl: fetchFor({ index: testIndex, assetStatus: 404 }),
    code: 'DOWNLOAD_FAILED',
    message: /HTTP 404/,
  });
  await expectInstallFailure({
    fetchImpl: offlineFetch(),
    code: 'INDEX_UNAVAILABLE',
    message: /network is offline/,
  });
});

test('installing an id that is not in the index fails before any asset download', async () => {
  const root = tempDir();
  const fetch = fetchFor();
  const manager = managerFor(root, fetch);
  try {
    await manager.start();
    const result = await manager.install('sidetone-missing-extension');
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'EXTENSION_NOT_FOUND');
    assert.match(result.error.message, /not in the index/);
    assert.equal(validateExtensionError(result.error).ok, true);
    assert.deepEqual(fetch.calls.map((call) => call.url), [EXTENSION_INDEX_URL]);
    assert.equal(fs.existsSync(extensionsDir(root)), false);
  } finally {
    await manager.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a broken index or offline network leaves the app and installed list working', async () => {
  const root = tempDir();
  const offline = offlineFetch();
  const manager = managerFor(root, offline);
  try {
    await manager.start();
    assert.deepEqual(manager.listInstalled(), []);

    const available = await manager.listAvailable();
    assert.equal(available.ok, false);
    assert.equal(available.error.code, 'INDEX_UNAVAILABLE');
    assert.deepEqual(available.extensions, []);
    assert.equal(validateExtensionError(available.error).ok, true);

    const install = await manager.install(testId);
    assert.equal(install.ok, false);
    assert.equal(install.error.code, 'INDEX_UNAVAILABLE');
    assert.deepEqual(manager.listInstalled(), []);

    const empty = managerFor(root, fetchFor({ index: { schemaVersion: 1, extensions: [] } }));
    assert.deepEqual(await empty.listAvailable(), { ok: true, extensions: [] });
    await empty.shutdown();

    const broken = managerFor(root, fetchFor({ index: '{broken' }));
    const brokenAvailable = await broken.listAvailable();
    assert.equal(brokenAvailable.ok, false);
    assert.equal(brokenAvailable.error.code, 'INDEX_UNAVAILABLE');
    const brokenInstall = await broken.install(testId);
    assert.equal(brokenInstall.ok, false);
    assert.equal(brokenInstall.error.code, 'INDEX_UNAVAILABLE');
    assert.deepEqual(broken.listInstalled(), []);
    await broken.shutdown();
  } finally {
    await manager.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('extensions.json tolerates old, partial and corrupt state files', async () => {
  const root = tempDir();
  try {
    const good = {
      id: testId,
      name: 'Test extension',
      description: 'Test',
      version: '0.1.0',
      enabled: false,
      installedAt: '2026-12-19T00:00:00.000Z',
      source: {
        repo: 'example/sidetone-test-extension',
        releaseTag: 'v0.1.0',
        asset: 'sidetone-test-extension-0.1.0.zip',
        sha256: 'a'.repeat(64),
      },
      status: 'ready',
      choices: { 'sound-1': { scene: 'Main' } },
      extra: 'dropped',
    };
    const normalized = normalizeExtensionsFile({
      version: 99,
      extensions: [good, { id: 'Bad Id' }, { id: testId }, null],
    });
    assert.equal(normalized.version, 1);
    assert.deepEqual(normalized.extensions.map((entry) => entry.id), [testId]);
    assert.equal(normalized.extensions[0].status, 'off', 'a disabled record with ready status becomes off');
    assert.deepEqual(normalized.extensions[0].choices, { 'sound-1': { scene: 'Main' } });
    assert.equal('extra' in normalized.extensions[0], false);

    const badError = normalizeExtensionsFile({
      extensions: [{ ...good, status: 'error', error: { state: 'error', code: 'NOPE', message: '', recoverable: true } }],
    });
    assert.equal(badError.extensions[0].status, 'off', 'an error status needs a valid error object');

    fs.mkdirSync(root, { recursive: true });
    fs.writeFileSync(extensionsFilePath(root), '{broken', 'utf8');
    const offline = offlineFetch();
    const manager = managerFor(root, offline);
    await manager.start();
    assert.deepEqual(manager.listInstalled(), []);
    await manager.shutdown();
    assert.deepEqual(offline.calls, [], 'startup never calls the network');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('per-sound choices have a slot and are kept across a reinstall', async () => {
  const root = tempDir();
  const logs = [];
  const manager = managerFor(root, fetchFor(), logs);
  try {
    await manager.start();
    const first = await manager.install(testId);
    assert.equal(first.ok, true);
    assert.deepEqual(first.extension.choices, {});

    const state = readExtensionsFile(extensionsFilePath(root));
    state.extensions[0].choices = { 'sound-1': { action: 'flash', scene: 'Main' } };
    await writeExtensionsFile(extensionsFilePath(root), state);

    const second = managerFor(root, fetchFor(), logs);
    await second.start();
    assert.deepEqual(second.listInstalled()[0].choices, { 'sound-1': { action: 'flash', scene: 'Main' } });

    const reinstalled = await second.install(testId);
    assert.equal(reinstalled.ok, true);
    assert.deepEqual(reinstalled.extension.choices, { 'sound-1': { action: 'flash', scene: 'Main' } });
    assert.deepEqual(
      readExtensionsFile(extensionsFilePath(root)).extensions[0].choices,
      { 'sound-1': { action: 'flash', scene: 'Main' } },
    );
    await second.shutdown();
  } finally {
    await manager.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('toggle off, enable and restart keep state and load the extension without network', async () => {
  const root = tempDir();
  const logs = [];
  const first = managerFor(root, fetchFor(), logs);
  try {
    await first.start();
    assert.equal((await first.install(testId)).ok, true);

    const enabled = await captureLogs(async (consoleLines) => {
      const result = await first.enable(testId);
      assert.equal(result.ok, true, result.ok ? '' : result.error.message);
      assert.equal(result.extension.enabled, true);
      assert.equal(result.extension.status, 'ready');
      assert.equal('error' in result.extension, false);
      const line = consoleLines.find((entry) => entry.includes('] onEnable '));
      assert.ok(line, 'onEnable was called');
      const context = JSON.parse(line.slice(line.indexOf('onEnable ') + 'onEnable '.length));
      assert.equal(context.id, testId);
      assert.equal(context.version, '0.1.0');
      assert.equal(context.directory, path.join(extensionsDir(root), testId));
      return result;
    });
    assert.equal(enabled.logs.filter((entry) => entry.includes('] onEnable ')).length, 1);

    const again = await captureLogs(async () => first.enable(testId));
    assert.equal(again.result.ok, true);
    assert.equal(
      again.logs.filter((entry) => entry.includes('] onEnable ')).length,
      0,
      'enabling an active extension again does not load it twice',
    );

    const disk = readDiskState(root);
    assert.equal(disk.extensions[0].enabled, true);
    assert.equal(disk.extensions[0].status, 'ready');
    assert.equal('error' in disk.extensions[0], false);

    await captureLogs(async (consoleLines) => {
      await first.shutdown();
      assert.equal(consoleLines.some((entry) => entry.includes('] onDisable')), true);
    });
    assert.equal(readDiskState(root).extensions[0].enabled, true, 'shutdown keeps the saved on choice');

    const offline = offlineFetch();
    const second = managerFor(root, offline);
    try {
      const restarted = await captureLogs(async (consoleLines) => {
        await second.start();
        assert.equal(consoleLines.some((entry) => entry.includes('] onEnable ')), true, 'restart loads the extension again');
      });
      assert.equal(restarted.logs.filter((entry) => entry.includes('] onEnable ')).length, 1);
      assert.deepEqual(offline.calls, [], 'restart needs no network');
      const installed = second.listInstalled();
      assert.equal(installed[0].enabled, true);
      assert.equal(installed[0].status, 'ready');

      const disabled = await captureLogs(async (consoleLines) => {
        const result = await second.disable(testId);
        assert.equal(result.ok, true);
        assert.equal(result.extension.enabled, false);
        assert.equal(result.extension.status, 'off');
        assert.equal('error' in result.extension, false);
        assert.equal(consoleLines.some((entry) => entry.includes('] onDisable')), true);
        return result;
      });
      assert.equal(disabled.logs.filter((entry) => entry.includes('] onDisable')).length, 1);
      const offDisk = readDiskState(root);
      assert.equal(offDisk.extensions[0].enabled, false);
      assert.equal(offDisk.extensions[0].status, 'off');
      assert.equal('error' in offDisk.extensions[0], false);
      await second.shutdown();

      const third = managerFor(root, offlineFetch());
      await captureLogs(async (consoleLines) => {
        await third.start();
        assert.equal(consoleLines.some((entry) => entry.includes('] onEnable ')), false, 'a disabled extension stays off');
      });
      const thirdInstalled = third.listInstalled();
      assert.equal(thirdInstalled[0].enabled, false);
      assert.equal(thirdInstalled[0].status, 'off');
      await third.shutdown();
    } finally {
      await second.shutdown();
    }
  } finally {
    await first.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('turning an extension off stops its host module and clears its timer', async () => {
  const root = tempDir();
  const timerMain = `
let timer = null;
export async function onEnable() {
  console.log('[timer-ext] onEnable');
  timer = setInterval(() => console.log('[timer-ext] tick'), 25);
  timer.unref?.();
}
export async function onDisable() {
  console.log('[timer-ext] onDisable');
  if (timer) clearInterval(timer);
  timer = null;
}
`;
  const zip = buildPackage({ main: timerMain });
  const manager = managerFor(root, fetchFor({ index: indexForZip(zip), zip }));
  try {
    await manager.start();
    assert.equal((await manager.install(testId)).ok, true);
    await captureLogs(async (consoleLines) => {
      const enabled = await manager.enable(testId);
      assert.equal(enabled.ok, true);
      assert.equal(enabled.extension.status, 'ready');
      await delay(80);
      assert.ok(
        consoleLines.filter((entry) => entry.includes('[timer-ext] tick')).length >= 1,
        'the extension timer runs while enabled',
      );
      const disabled = await manager.disable(testId);
      assert.equal(disabled.ok, true);
      assert.equal(disabled.extension.status, 'off');
      assert.ok(consoleLines.some((entry) => entry.includes('[timer-ext] onDisable')));
      const ticksAtDisable = consoleLines.filter((entry) => entry.includes('[timer-ext] tick')).length;
      await delay(90);
      assert.equal(
        consoleLines.filter((entry) => entry.includes('[timer-ext] tick')).length,
        ticksAtDisable,
        'no timer keeps running after disable',
      );
    });
  } finally {
    await manager.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('enable errors become the error status and disable resets it', async () => {
  const root = tempDir();
  const failMain = `
export async function onEnable() {
  throw new Error('setup exploded');
}
`;
  const zip = buildPackage({ main: failMain });
  const manager = managerFor(root, fetchFor({ index: indexForZip(zip), zip }));
  try {
    await manager.start();
    assert.equal((await manager.install(testId)).ok, true);
    const enabled = await manager.enable(testId);
    assert.equal(enabled.ok, false);
    assert.equal(enabled.error.code, 'LOAD_FAILED');
    assert.match(enabled.error.message, /setup exploded/);
    assert.equal(validateExtensionError(enabled.error).ok, true);
    assert.equal(enabled.extension.enabled, true);
    assert.equal(enabled.extension.status, 'error');
    assert.deepEqual(enabled.extension.error, enabled.error);

    const disk = readDiskState(root);
    assert.equal(disk.extensions[0].status, 'error');
    assert.deepEqual(disk.extensions[0].error, enabled.error);

    const disabled = await manager.disable(testId);
    assert.equal(disabled.ok, true);
    assert.equal(disabled.extension.enabled, false);
    assert.equal(disabled.extension.status, 'off');
    assert.equal('error' in disabled.extension, false);
    const offDisk = readDiskState(root);
    assert.equal(offDisk.extensions[0].enabled, false);
    assert.equal(offDisk.extensions[0].status, 'off');
    assert.equal('error' in offDisk.extensions[0], false);
  } finally {
    await manager.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('an extension without host functions is valid, and a non-function export is rejected', async () => {
  const root = tempDir();
  const quietZip = buildPackage({ main: 'export const answer = 42;\n' });
  const manager = managerFor(root, fetchFor({ index: indexForZip(quietZip), zip: quietZip }));
  try {
    await manager.start();
    assert.equal((await manager.install(testId)).ok, true);
    const enabled = await manager.enable(testId);
    assert.equal(enabled.ok, true, enabled.ok ? '' : enabled.error.message);
    assert.equal(enabled.extension.status, 'ready');
    assert.equal((await manager.disable(testId)).ok, true);
    await manager.shutdown();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }

  const badRoot = tempDir();
  const badZip = buildPackage({ main: 'export const onEnable = 42;\n' });
  const badManager = managerFor(badRoot, fetchFor({ index: indexForZip(badZip), zip: badZip }));
  try {
    await badManager.start();
    assert.equal((await badManager.install(testId)).ok, true);
    const enabled = await badManager.enable(testId);
    assert.equal(enabled.ok, false);
    assert.equal(enabled.error.code, 'LOAD_FAILED');
    assert.match(enabled.error.message, /must be a function/);
    assert.equal(enabled.extension.status, 'error');
    assert.equal((await badManager.disable(testId)).ok, true);
    await badManager.shutdown();
  } finally {
    fs.rmSync(badRoot, { recursive: true, force: true });
  }
});

test('the host calls onEnable, optional onSignal and onDisable and rejects entries outside the folder', async () => {
  assert.equal(validateExtensionManifest(fixtureManifest).ok, true);
  const directory = fileURLToPath(extensionDir);
  const entryPath = path.join(directory, fixtureManifest.entry);
  const host = createExtensionHost();
  await captureLogs(async (consoleLines) => {
    const enabled = await host.enable({ manifest: fixtureManifest, directory, entryPath });
    assert.equal(enabled.ok, true);
    assert.equal(host.isActive(testId), true);
    assert.equal(consoleLines.some((entry) => entry.includes('] onEnable ')), true);

    assert.equal(validateSoundPlaySignal(validSignal).ok, true);
    assert.equal(host.emitSignal(testId, validSignal), true);
    const signalLine = consoleLines.find((entry) => entry.includes('] sound.play '));
    assert.ok(signalLine);
    assert.match(signalLine, /"name":"Flashbang"/);
    assert.match(signalLine, /"source":"deck"/);

    const disabled = await host.disable(testId);
    assert.equal(disabled.ok, true);
    assert.equal(host.isActive(testId), false);
    assert.equal(host.emitSignal(testId, validSignal), false, 'a stopped module receives no signals');
    assert.equal(consoleLines.some((entry) => entry.includes('] onDisable')), true);
  });

  const outside = await host.enable({
    manifest: fixtureManifest,
    directory,
    entryPath: path.join(tempDir(), 'main.mjs'),
  });
  assert.equal(outside.ok, false);
  assert.equal(outside.error.code, 'INVALID_PACKAGE');
  assert.equal(host.isActive(testId), false);
});

test('a hanging onEnable or onDisable becomes a LOAD_FAILED error', async () => {
  const root = tempDir();
  const entryPath = path.join(root, 'main.mjs');
  try {
    fs.writeFileSync(entryPath, 'export function onEnable() { return new Promise(() => {}); }\n');
    const host = createExtensionHost({ enableTimeoutMs: 30, disableTimeoutMs: 30 });
    const started = Date.now();
    const enabled = await host.enable({ manifest: fixtureManifest, directory: root, entryPath });
    assert.equal(enabled.ok, false);
    assert.equal(enabled.error.code, 'LOAD_FAILED');
    assert.match(enabled.error.message, /timed out after 30 ms/);
    assert.equal(host.isActive(testId), false);
    assert.equal(Date.now() - started < 2000, true, 'enable fails after the short timeout');

    fs.writeFileSync(entryPath, 'export async function onDisable() { return new Promise(() => {}); }\n');
    const host2 = createExtensionHost({ disableTimeoutMs: 30 });
    const enabled2 = await host2.enable({ manifest: fixtureManifest, directory: root, entryPath });
    assert.equal(enabled2.ok, true, enabled2.ok ? '' : enabled2.error.message);
    const disabled = await host2.disable(testId);
    assert.equal(disabled.ok, false);
    assert.equal(disabled.error.code, 'LOAD_FAILED');
    assert.match(disabled.error.message, /timed out after 30 ms/);
    assert.equal(host2.isActive(testId), false);
    await host2.stopAll();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
