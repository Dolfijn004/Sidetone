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
  installExtensionPackage,
  releaseTagMatchesVersion,
  verifyExtensionSha256,
} = require('../dist/electron/extensions-package.js');
const { createExtensionHost } = require('../dist/electron/extensions-host.js');
const { createExtensionsManager } = require('../dist/electron/extensions.js');
const {
  createLocalExtensionFetch,
  isExtensionTestMode,
  localExtensionFixturesDir,
} = require('../dist/electron/extensions-dev.js');
const { EXTENSION_SECRET_SCHEME, extensionSecretsFilePath } = require('../dist/electron/extensions-secrets.js');
const {
  extensionPanelResponse,
  EXTENSION_PANEL_CSP,
  isAllowedPanelFrameNavigation,
} = require('../dist/electron/extensions-panel.js');
const { isAllowedAppPermission } = require('../dist/electron/permissions.js');
const {
  extensionDataDir,
  extensionsDir,
  extensionsFilePath,
  normalizeExtensionsFile,
  readExtensionsFile,
  writeExtensionsFile,
} = require('../dist/electron/extensions-store.js');
const {
  EXTENSION_ICON_MAX_BYTES,
  EXTENSION_MANIFEST_MAX_BYTES,
  EXTENSION_PANEL_MESSAGE_MAX_BYTES,
  EXTENSION_PANEL_MAX_BYTES,
  validateExtensionError,
  validateExtensionManifest,
  validateExtensionPanelMessage,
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
const baseTestEntry = (({ iconUrl: _iconUrl, ...rest }) => rest)(testEntry);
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

function managerFor(root, fetchImpl, logs = [], extra = {}) {
  return createExtensionsManager({
    userData: root,
    fetchImpl,
    log: (line) => logs.push(line),
    ...extra,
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

function fakeSecretCipher() {
  let available = true;
  let failDecrypt = false;
  const state = { encryptCalls: 0, decryptCalls: 0 };
  return {
    cipher: {
      isAvailable: () => available,
      encrypt(text) {
        state.encryptCalls += 1;
        return Buffer.from(`fake:${Buffer.from(text, 'utf8').toString('base64')}`, 'utf8');
      },
      decrypt(bytes) {
        state.decryptCalls += 1;
        if (failDecrypt) throw new Error('cannot decrypt');
        const raw = bytes.toString('utf8');
        if (!raw.startsWith('fake:')) throw new Error('wrong format');
        return Buffer.from(raw.slice(5), 'base64').toString('utf8');
      },
    },
    setAvailable(value) {
      available = value;
    },
    setFailDecrypt(value) {
      failDecrypt = value;
    },
    state,
  };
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
    'https://github.com/Dolfijn004/sidetone-test-extension/releases/download/v0.1.0/sidetone-test-extension-0.1.0.zip',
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
    assert.deepEqual(extension.settings, {
      label: 'Hello',
      volume: 0.5,
      repeat: 1,
      verbose: false,
      mode: 'normal',
    });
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
    assert.deepEqual(onDisk, {
      version: 1,
      extensions: [extension],
      choicesByExtensionId: { [testId]: {} },
    });
    assert.deepEqual(readExtensionsFile(extensionsFilePath(root)), {
      version: 1,
      extensions: [extension],
      choicesByExtensionId: { [testId]: {} },
    });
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
    zip: buildPackage({ icon: Buffer.concat([fixtureIcon, Buffer.alloc(EXTENSION_ICON_MAX_BYTES)]) }),
    code: 'INVALID_PACKAGE',
    message: /icon file "icon\.png" is larger than 2 MB/,
  });
  await expectInstallFailure({
    zip: buildPackage({ manifestOverrides: { padding: 'x'.repeat(EXTENSION_MANIFEST_MAX_BYTES) } }),
    code: 'INVALID_PACKAGE',
    message: /larger than 262144 bytes/,
  });
  await expectInstallFailure({
    zip: buildPackage({
      manifestOverrides: {
        settings: {
          type: 'object',
          properties: Object.fromEntries(
            Array.from({ length: 101 }, (_, index) => [`field${index}`, { type: 'string' }]),
          ),
        },
      },
    }),
    code: 'INVALID_PACKAGE',
    message: /manifest for "sidetone-test-extension" is invalid/,
  });
  await expectInstallFailure({
    entryOverrides: { asset: 'payload.zip' },
    code: 'INVALID_PACKAGE',
    message: /release asset "payload\.zip" does not match the required name/,
  });
  await expectInstallFailure({
    zip: buildPackage({ extraFiles: [{ name: 'MAIN.MJS', data: Buffer.from('duplicate') }] }),
    code: 'INVALID_PACKAGE',
    message: /Duplicate path in extension package: MAIN\.MJS/,
  });
  await expectInstallFailure({
    zip: buildPackage({ extraFiles: [{ name: 'CONIN$', data: Buffer.from('device') }] }),
    code: 'INVALID_PACKAGE',
    message: /Unsafe path in extension package: CONIN\$/,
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
      settings: { label: 'Saved' },
      choices: { 'sound-1': { scene: 'Main' } },
      extra: 'dropped',
    };
    const normalized = normalizeExtensionsFile({
      version: 99,
      extensions: [good, { id: 'Bad Id' }, { id: testId }, null],
      choicesByExtensionId: { 'removed-ext': { 'sound-2': { action: 'wave' } } },
    });
    assert.equal(normalized.version, 1);
    assert.deepEqual(normalized.extensions.map((entry) => entry.id), [testId]);
    assert.equal(normalized.extensions[0].status, 'off', 'a disabled record with ready status becomes off');
    assert.deepEqual(normalized.extensions[0].settings, { label: 'Saved' });
    assert.deepEqual(normalized.extensions[0].choices, { 'sound-1': { scene: 'Main' } });
    assert.deepEqual(normalized.choicesByExtensionId, {
      [testId]: { 'sound-1': { scene: 'Main' } },
      'removed-ext': { 'sound-2': { action: 'wave' } },
    });
    assert.equal('extra' in normalized.extensions[0], false);
    const topWins = normalizeExtensionsFile({
      extensions: [good],
      choicesByExtensionId: { [testId]: { 'sound-1': { scene: 'Top' }, 'sound-3': { scene: 'Extra' } } },
    });
    assert.deepEqual(topWins.extensions[0].choices, {
      'sound-1': { scene: 'Top' },
      'sound-3': { scene: 'Extra' },
    });
    const oldRecord = normalizeExtensionsFile({ extensions: [{ ...good, settings: undefined }] });
    assert.deepEqual(oldRecord.extensions[0].settings, {}, 'an old record without settings gets an empty map');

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
    assert.match(manager.storeWarning() ?? '', /not valid JSON.*copy is kept as extensions\.json\.corrupt-/);
    const backups = fs.readdirSync(root).filter((name) => name.startsWith('extensions.json.corrupt-'));
    assert.equal(backups.length, 1, 'the damaged state file is copied aside');
    assert.equal(fs.readFileSync(path.join(root, backups[0]), 'utf8'), '{broken');
    await manager.shutdown();
    assert.deepEqual(offline.calls, [], 'startup never calls the network');

    const replacing = managerFor(root, fetchFor());
    try {
      await replacing.start();
      assert.equal((await replacing.install(testId)).ok, true, 'a new install can still be saved');
      assert.equal(fs.readFileSync(path.join(root, backups[0]), 'utf8'), '{broken', 'the backup survives the next save');
      assert.equal(readDiskState(root).extensions.length, 1);
    } finally {
      await replacing.shutdown();
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a state file with valid JSON but the wrong structure is backed up and reported', async () => {
  for (const [label, raw] of [
    ['root array', '[]'],
    ['root null', 'null'],
    ['extensions not a list', '{"version":1,"extensions":"oops"}'],
    ['choices not an object', '{"version":1,"extensions":[],"choicesByExtensionId":[]}'],
  ]) {
    const root = tempDir();
    try {
      fs.writeFileSync(extensionsFilePath(root), raw, 'utf8');
      const manager = managerFor(root, fetchFor());
      try {
        await manager.start();
        assert.deepEqual(manager.listInstalled(), [], label);
        assert.match(manager.storeWarning() ?? '', /invalid structure.*copy is kept as extensions\.json\.corrupt-/, label);
        const backups = fs.readdirSync(root).filter((name) => name.startsWith('extensions.json.corrupt-'));
        assert.equal(backups.length, 1, label);
        assert.equal(fs.readFileSync(path.join(root, backups[0]), 'utf8'), raw, label);
        assert.equal((await manager.install(testId)).ok, true, label);
        assert.equal(fs.readFileSync(path.join(root, backups[0]), 'utf8'), raw, `${label}: the backup survives the next save`);
        await manager.shutdown();

        const offline = offlineFetch();
        const clean = managerFor(root, offline);
        try {
          await clean.start();
          assert.equal(clean.storeWarning(), null, `${label}: a valid saved state gives no warning`);
          assert.equal(clean.listInstalled().length, 1, label);
          assert.deepEqual(offline.calls, [], label);
        } finally {
          await clean.shutdown();
        }
      } finally {
        await manager.shutdown();
      }
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
});

test('a state file with invalid extension entries is backed up and reported', async () => {
  const validRecord = {
    id: 'good-ext',
    name: 'Good',
    description: 'Good extension',
    version: '0.1.0',
    enabled: false,
    installedAt: '2026-01-01T00:00:00.000Z',
    source: {
      repo: 'Dolfijn004/x',
      releaseTag: 'v0.1.0',
      asset: 'x-0.1.0.zip',
      sha256: 'a'.repeat(64),
    },
    status: 'off',
    settings: {},
    choices: {},
  };
  const cases = [
    [
      'invalid id in extensions',
      { version: 1, extensions: [{ ...validRecord, id: 'Bad Id' }], choicesByExtensionId: {} },
    ],
    [
      'duplicate extension id',
      {
        version: 1,
        extensions: [validRecord, { ...validRecord, name: 'Second copy' }],
        choicesByExtensionId: {},
      },
    ],
    [
      'invalid choices key',
      { version: 1, extensions: [validRecord], choicesByExtensionId: { 'Bad Id': {} } },
    ],
    [
      'invalid choices value',
      { version: 1, extensions: [validRecord], choicesByExtensionId: { 'good-ext': [] } },
    ],
  ];
  for (const [label, state] of cases) {
    const raw = JSON.stringify(state);
    const root = tempDir();
    try {
      fs.writeFileSync(extensionsFilePath(root), raw, 'utf8');
      const manager = managerFor(root, fetchFor());
      try {
        await manager.start();
        assert.deepEqual(manager.listInstalled(), [], label);
        assert.match(
          manager.storeWarning() ?? '',
          /invalid extension data.*copy is kept as extensions\.json\.corrupt-/,
          label,
        );
        const backups = fs.readdirSync(root).filter((name) => name.startsWith('extensions.json.corrupt-'));
        assert.equal(backups.length, 1, label);
        assert.equal(fs.readFileSync(path.join(root, backups[0]), 'utf8'), raw, label);
        assert.equal((await manager.install(testId)).ok, true, label);
        assert.equal(
          fs.readFileSync(path.join(root, backups[0]), 'utf8'),
          raw,
          `${label}: the backup survives the next save`,
        );
      } finally {
        await manager.shutdown();
      }
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
});

test('restart reactivates enabled extensions after a shutdown and keeps off extensions off', async () => {
  const root = tempDir();
  const manager = managerFor(root, fetchFor());
  try {
    await manager.start();
    assert.equal((await manager.install(testId)).ok, true);
    assert.equal((await manager.enable(testId)).ok, true);
    assert.deepEqual(await manager.emitSignal(validSignal), { ok: true, delivered: 1 });
    await manager.shutdown();
    assert.deepEqual(await manager.emitSignal(validSignal), { ok: true, delivered: 0 });

    const restarting = manager.restart();
    await manager.ready();
    await restarting;
    const record = manager.listInstalled().find((entry) => entry.id === testId);
    assert.equal(record.enabled, true);
    assert.equal(record.status, 'ready');
    assert.deepEqual(await manager.emitSignal(validSignal), { ok: true, delivered: 1 });

    assert.equal((await manager.disable(testId)).ok, true);
    await manager.shutdown();
    await manager.restart();
    const offRecord = manager.listInstalled().find((entry) => entry.id === testId);
    assert.equal(offRecord.enabled, false);
    assert.equal(offRecord.status, 'off');
    assert.deepEqual(await manager.emitSignal(validSignal), { ok: true, delivered: 0 });
  } finally {
    await manager.shutdown();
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

    const savedSettings = { label: 'Saved', volume: 0.25, repeat: 3, verbose: true, mode: 'loud' };
    const savedChoices = { 'sound-1': { action: 'flash', scene: 'Main' } };
    const state = readExtensionsFile(extensionsFilePath(root));
    state.extensions[0].choices = savedChoices;
    state.extensions[0].settings = savedSettings;
    await writeExtensionsFile(extensionsFilePath(root), state);

    const second = managerFor(root, fetchFor(), logs);
    await second.start();
    assert.deepEqual(second.listInstalled()[0].choices, savedChoices);
    assert.deepEqual(second.listInstalled()[0].settings, savedSettings);

    const reinstalled = await second.install(testId);
    assert.equal(reinstalled.ok, true);
    assert.deepEqual(reinstalled.extension.choices, savedChoices);
    assert.deepEqual(reinstalled.extension.settings, savedSettings);
    const disk = readExtensionsFile(extensionsFilePath(root));
    assert.deepEqual(disk.extensions[0].choices, savedChoices);
    assert.deepEqual(disk.choicesByExtensionId[testId], savedChoices);
    assert.deepEqual(disk.extensions[0].settings, savedSettings);
    await second.shutdown();
  } finally {
    await manager.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('removeExtension stops the host, deletes the folder and record, and keeps choices in choicesByExtensionId', async () => {
  const root = tempDir();
  const logs = [];
  const manager = managerFor(root, fetchFor(), logs);
  let active;
  let restarted;
  try {
    await manager.start();
    assert.equal((await manager.install(testId)).ok, true);
    assert.equal((await manager.enable(testId)).ok, true);
    const savedChoices = { 'sound-1': { action: 'flash', scene: 'Main' } };
    const state = readExtensionsFile(extensionsFilePath(root));
    state.extensions[0].choices = savedChoices;
    state.choicesByExtensionId[testId] = savedChoices;
    await writeExtensionsFile(extensionsFilePath(root), state);
    await manager.shutdown();

    active = managerFor(root, offlineFetch(), logs);
    await active.start();
    const removed = await captureLogs(async (lines) => {
      const result = await active.removeExtension(testId);
      assert.equal(result.ok, true, result.ok ? '' : result.error.message);
      assert.equal(result.id, testId);
      assert.equal(lines.some((line) => line.includes('] onDisable')), true, 'the host stops first');
      return result;
    });
    assert.equal(removed.result.ok, true);
    assert.deepEqual(active.listInstalled(), []);
    assert.equal(fs.existsSync(path.join(extensionsDir(root), testId)), false);
    const disk = readDiskState(root);
    assert.deepEqual(disk.extensions, []);
    assert.deepEqual(disk.choicesByExtensionId[testId], savedChoices);
    assert.equal('choicesByExtensionId' in disk, true);

    const missing = await active.removeExtension(testId);
    assert.equal(missing.ok, false);
    assert.equal(missing.error.code, 'EXTENSION_NOT_FOUND');

    restarted = managerFor(root, offlineFetch());
    await restarted.start();
    assert.deepEqual(restarted.listInstalled(), []);
    assert.deepEqual(readExtensionsFile(extensionsFilePath(root)).choicesByExtensionId[testId], savedChoices);
  } finally {
    if (restarted) await restarted.shutdown();
    if (active) await active.shutdown();
    await manager.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('reinstalling after remove restores choices saved in choicesByExtensionId', async () => {
  const root = tempDir();
  const logs = [];
  const manager = managerFor(root, fetchFor(), logs);
  let restarted;
  try {
    await manager.start();
    assert.equal((await manager.install(testId)).ok, true);
    const savedChoices = {
      'sound-1': { action: 'flash', scene: 'Main' },
      'sound-2': { action: 'none' },
    };
    const state = readDiskState(root);
    state.choicesByExtensionId[testId] = savedChoices;
    state.extensions[0].choices = savedChoices;
    fs.writeFileSync(extensionsFilePath(root), JSON.stringify(state, null, 2), 'utf8');

    const active = managerFor(root, fetchFor(), logs);
    await active.start();
    assert.deepEqual(active.listInstalled()[0].choices, savedChoices);
    const removed = await active.removeExtension(testId);
    assert.equal(removed.ok, true, removed.ok ? '' : removed.error.message);
    assert.deepEqual(readDiskState(root).extensions, []);
    assert.deepEqual(readDiskState(root).choicesByExtensionId[testId], savedChoices);

    const reinstalled = await active.install(testId);
    assert.equal(reinstalled.ok, true, reinstalled.ok ? '' : reinstalled.error.message);
    assert.equal(reinstalled.extension.id, testId);
    assert.deepEqual(reinstalled.extension.choices, savedChoices);
    assert.deepEqual(readDiskState(root).extensions[0].choices, savedChoices);
    assert.deepEqual(readDiskState(root).choicesByExtensionId[testId], savedChoices);
    assert.equal(fs.existsSync(path.join(extensionsDir(root), testId, 'sidetone-extension.json')), true);
    await active.shutdown();

    const offline = offlineFetch();
    restarted = managerFor(root, offline);
    await restarted.start();
    assert.deepEqual(offline.calls, [], 'restart after reinstall needs no network');
    assert.equal(restarted.listInstalled()[0].id, testId);
    assert.deepEqual(restarted.listInstalled()[0].choices, savedChoices);
  } finally {
    if (restarted) await restarted.shutdown();
    await manager.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a failed folder delete leaves the record, folder and choices and shows a clear error', async () => {
  const root = tempDir();
  const logs = [];
  const manager = managerFor(root, fetchFor(), logs);
  let failing;
  try {
    await manager.start();
    assert.equal((await manager.install(testId)).ok, true);
    const savedChoices = { 'sound-1': { action: 'flash', scene: 'Main' } };
    const state = readExtensionsFile(extensionsFilePath(root));
    state.extensions[0].choices = savedChoices;
    state.choicesByExtensionId[testId] = savedChoices;
    await writeExtensionsFile(extensionsFilePath(root), state);
    await manager.shutdown();

    failing = managerFor(root, offlineFetch(), logs, {
      removeDir: async () => {
        const error = new Error('folder is locked');
        error.code = 'EACCES';
        throw error;
      },
    });
    await failing.start();
    assert.equal((await failing.enable(testId)).ok, true);
    const captured = await captureLogs(async (lines) => {
      const failed = await failing.removeExtension(testId);
      assert.equal(lines.some((line) => line.includes('] onDisable')), true, 'the host stops first');
      return failed;
    });
    const result = captured.result;
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'INSTALL_FAILED');
    assert.equal(validateExtensionError(result.error).ok, true);
    assert.match(result.error.message, /Could not remove extension "sidetone-test-extension": folder is locked/);
    assert.equal(result.extension.enabled, false);
    assert.equal(result.extension.status, 'error');
    assert.deepEqual(result.extension.error, result.error);
    assert.deepEqual(result.extension.choices, savedChoices);

    const installed = failing.listInstalled();
    assert.equal(installed.length, 1);
    assert.equal(installed[0].enabled, false);
    assert.equal(installed[0].status, 'error');
    assert.deepEqual(installed[0].error, result.error);
    assert.deepEqual(installed[0].choices, savedChoices);
    assert.equal(
      fs.existsSync(path.join(extensionsDir(root), testId, 'sidetone-extension.json')),
      true,
      'the extension folder is still there',
    );
    const disk = readDiskState(root);
    assert.equal(disk.extensions.length, 1);
    assert.equal(disk.extensions[0].enabled, false);
    assert.equal(disk.extensions[0].status, 'error');
    assert.deepEqual(disk.extensions[0].error, result.error);
    assert.deepEqual(disk.choicesByExtensionId[testId], savedChoices);
  } finally {
    if (failing) await failing.shutdown();
    await manager.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('when saving extensions.json fails after the folder delete, the record turns Error/off and a retry finishes cleanup', async () => {
  const root = tempDir();
  const logs = [];
  const manager = managerFor(root, fetchFor(), logs);
  let active;
  const tempPath = `${extensionsFilePath(root)}.tmp`;
  try {
    await manager.start();
    assert.equal((await manager.install(testId)).ok, true);
    assert.equal((await manager.enable(testId)).ok, true);
    const savedChoices = { 'sound-1': { action: 'flash', scene: 'Main' } };
    const state = readExtensionsFile(extensionsFilePath(root));
    state.extensions[0].choices = savedChoices;
    state.choicesByExtensionId[testId] = savedChoices;
    await writeExtensionsFile(extensionsFilePath(root), state);
    await manager.shutdown();

    active = managerFor(root, offlineFetch(), logs);
    await active.start();
    fs.mkdirSync(tempPath);
    const captured = await captureLogs(async (lines) => {
      const removed = await active.removeExtension(testId);
      assert.equal(lines.some((line) => line.includes('] onDisable')), true, 'the host stops first');
      return removed;
    });
    const failed = captured.result;
    assert.equal(failed.ok, false);
    assert.equal(failed.error.code, 'INSTALL_FAILED');
    assert.equal(validateExtensionError(failed.error).ok, true);
    assert.match(failed.error.message, /Could not save the extension state/);
    assert.match(failed.error.message, /The files of "sidetone-test-extension" were deleted; try Remove again/);
    assert.equal(failed.extension.enabled, false);
    assert.equal(failed.extension.status, 'error');
    assert.deepEqual(failed.extension.error, failed.error);
    assert.deepEqual(failed.extension.choices, savedChoices);
    assert.equal(fs.existsSync(path.join(extensionsDir(root), testId)), false, 'the folder is already gone');

    const installed = active.listInstalled();
    assert.equal(installed.length, 1);
    assert.equal(installed[0].enabled, false);
    assert.equal(installed[0].status, 'error');
    assert.deepEqual(installed[0].error, failed.error);
    assert.deepEqual(installed[0].choices, savedChoices);
    const staleDisk = readDiskState(root);
    assert.equal(staleDisk.extensions.length, 1, 'the blocked save left the old file in place');
    assert.equal(staleDisk.extensions[0].enabled, true);
  } finally {
    fs.rmSync(tempPath, { recursive: true, force: true });
  }

  try {
    const retry = await active.removeExtension(testId);
    assert.equal(retry.ok, true, retry.ok ? '' : retry.error.message);
    assert.deepEqual(active.listInstalled(), []);
    assert.equal(fs.existsSync(path.join(extensionsDir(root), testId)), false);
    const disk = readDiskState(root);
    assert.deepEqual(disk.extensions, []);
    assert.deepEqual(disk.choicesByExtensionId[testId], { 'sound-1': { action: 'flash', scene: 'Main' } });
  } finally {
    if (active) await active.shutdown();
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
      assert.deepEqual(context.settings, {
        label: 'Hello',
        volume: 0.5,
        repeat: 1,
        verbose: false,
        mode: 'normal',
      });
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

test('the host context exposes declared permissions, a persistent data folder and a bounded log channel', async () => {
  const root = tempDir();
  const logs = [];
  const main = `
import fs from 'node:fs';
import path from 'node:path';
export function onEnable(context) {
  const marker = path.join(context.dataDirectory, 'marker.txt');
  const kept = fs.existsSync(marker) ? fs.readFileSync(marker, 'utf8') : 'none';
  if (!fs.existsSync(marker)) fs.writeFileSync(marker, 'kept');
  console.log('[context-ext] enable ' + JSON.stringify({
    id: context.id,
    version: context.version,
    directory: context.directory,
    dataDirectory: context.dataDirectory,
    permissions: context.permissions.list,
    hasObs: context.permissions.has('obs'),
    hasNetwork: context.permissions.has('network'),
    hasUnknown: context.permissions.has('camera'),
    permissionsFrozen: Object.isFrozen(context.permissions),
    listFrozen: Object.isFrozen(context.permissions.list),
    kept,
    hasLog: typeof context.log === 'function',
  }));
  context.log('line one' + String.fromCharCode(10) + 'line two ' + 'x'.repeat(1200));
  context.log({ event: 'ready', count: 2 });
}
export function onSignal(signal, context) {
  console.log('[context-ext] signal ' + JSON.stringify({
    dataDirectory: context.dataDirectory,
    permissions: context.permissions.list,
    hasObs: context.permissions.has('obs'),
    hasLog: typeof context.log === 'function',
  }));
  context.log('signal log');
  return true;
}
`;
  const permissions = [
    { name: 'obs', reason: 'Connects to OBS to run the action you chose.' },
    { name: 'network', reason: 'Uses the network for the action you chose.' },
  ];
  const zip = buildPackage({ manifestOverrides: { permissions }, main });
  const fetch = fetchFor({ index: indexForZip(zip), zip });
  const manager = managerFor(root, fetch, logs);
  const installedFolder = path.join(extensionsDir(root), testId);
  const dataFolder = path.join(extensionDataDir(root), testId);
  const prefix = `[extensions:${testId}] `;
  try {
    await manager.start();
    assert.equal((await manager.install(testId)).ok, true);
    await captureLogs(async (consoleLines) => {
      const result = await manager.enable(testId);
      assert.equal(result.ok, true, result.ok ? '' : result.error.message);
      assert.equal(result.extension.status, 'ready');
      const line = consoleLines.find((entry) => entry.includes('[context-ext] enable '));
      assert.ok(line);
      const context = JSON.parse(
        line.slice(line.indexOf('[context-ext] enable ') + '[context-ext] enable '.length),
      );
      assert.equal(context.id, testId);
      assert.equal(context.version, '0.1.0');
      assert.equal(context.directory, installedFolder);
      assert.equal(context.dataDirectory, dataFolder);
      assert.deepEqual(context.permissions, ['obs', 'network']);
      assert.equal(context.hasObs, true);
      assert.equal(context.hasNetwork, true);
      assert.equal(context.hasUnknown, false);
      assert.equal(context.permissionsFrozen, true);
      assert.equal(context.listFrozen, true);
      assert.equal(context.kept, 'none');
      assert.equal(context.hasLog, true);
    });
    assert.equal(fs.existsSync(path.join(dataFolder, 'marker.txt')), true);
    const longLine = logs.find((line) => line.startsWith(prefix + 'line one line two '));
    assert.ok(longLine, 'context.log writes through the manager log');
    assert.equal(longLine.includes('\n'), false);
    assert.equal(longLine.length, prefix.length + 1000, 'log text is cut to 1000 characters');
    assert.equal(logs.includes(prefix + '{"event":"ready","count":2}'), true);

    await captureLogs(async (consoleLines) => {
      assert.deepEqual(await manager.emitSignal(validSignal), { ok: true, delivered: 1 });
      const line = consoleLines.find((entry) => entry.includes('[context-ext] signal '));
      assert.ok(line);
      const context = JSON.parse(
        line.slice(line.indexOf('[context-ext] signal ') + '[context-ext] signal '.length),
      );
      assert.equal(context.dataDirectory, dataFolder);
      assert.deepEqual(context.permissions, ['obs', 'network']);
      assert.equal(context.hasObs, true);
      assert.equal(context.hasLog, true);
    });
    assert.equal(logs.includes(prefix + 'signal log'), true);

    const removed = await manager.removeExtension(testId);
    assert.equal(removed.ok, true, removed.ok ? '' : removed.error.message);
    assert.equal(fs.existsSync(installedFolder), false, 'remove deletes the install folder');
    assert.equal(fs.readFileSync(path.join(dataFolder, 'marker.txt'), 'utf8'), 'kept', 'the data folder stays after remove');

    const reinstalled = await manager.install(testId);
    assert.equal(reinstalled.ok, true, reinstalled.ok ? '' : reinstalled.error.message);
    await captureLogs(async (consoleLines) => {
      const again = await manager.enable(testId);
      assert.equal(again.ok, true, again.ok ? '' : again.error.message);
      const line = consoleLines.find((entry) => entry.includes('[context-ext] enable '));
      const context = JSON.parse(
        line.slice(line.indexOf('[context-ext] enable ') + '[context-ext] enable '.length),
      );
      assert.equal(context.dataDirectory, dataFolder);
      assert.equal(context.kept, 'kept', 'the extension finds its file after reinstall');
    });
  } finally {
    await manager.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('an extension can report needs_setup and a known error code', async () => {
  const root = tempDir();
  const packages = [
    {
      id: 'needs-setup-extension',
      name: 'Needs Setup Extension',
      main: `
let attempts = 0;
export function onEnable() {
  attempts += 1;
  console.log('[needs-setup] enable ' + attempts);
  return { status: 'needs_setup' };
}
export function onSignal() {
  console.log('[needs-setup] signal');
  return true;
}
`,
    },
    {
      id: 'coded-enable-extension',
      name: 'Coded Enable Extension',
      main: `
export function onEnable() {
  const error = new Error('OBS is not running.');
  error.code = 'OBS_NOT_CONNECTED';
  error.recoverable = false;
  throw error;
}
`,
    },
    {
      id: 'unknown-code-extension',
      name: 'Unknown Code Extension',
      main: `
export function onEnable() {
  const error = new Error('plain failure');
  error.code = 'NOT_A_REAL_CODE';
  throw error;
}
`,
    },
    {
      id: 'coded-signal-extension',
      name: 'Coded Signal Extension',
      main: `
export function onSignal() {
  const error = new Error('OBS refused the password.');
  error.code = 'OBS_AUTH_FAILED';
  error.recoverable = true;
  throw error;
}
`,
    },
  ];
  const fetch = fetchForPackages(packages);
  const manager = managerFor(root, fetch, []);
  let restarted;
  try {
    await manager.start();
    for (const pkg of packages) assert.equal((await manager.install(pkg.id)).ok, true);

    const needsSetup = await manager.enable('needs-setup-extension');
    assert.equal(needsSetup.ok, true, needsSetup.ok ? '' : needsSetup.error.message);
    assert.equal(needsSetup.extension.enabled, true);
    assert.equal(needsSetup.extension.status, 'needs_setup');
    assert.equal('error' in needsSetup.extension, false);
    const needsDisk = readDiskState(root).extensions.find((entry) => entry.id === 'needs-setup-extension');
    assert.equal(needsDisk.enabled, true);
    assert.equal(needsDisk.status, 'needs_setup');

    const again = await manager.enable('needs-setup-extension');
    assert.equal(again.ok, true);
    assert.equal(again.extension.status, 'needs_setup', 'enabling an active needs_setup extension keeps that status');
    await captureLogs(async (consoleLines) => {
      assert.deepEqual(await manager.emitSignal(validSignal), { ok: true, delivered: 0 }, 'needs_setup gets no signals');
      assert.equal(consoleLines.some((entry) => entry.includes('[needs-setup] signal')), false);
    });
    const needsTest = await manager.testSignal('needs-setup-extension');
    assert.equal(needsTest.ok, false);
    assert.match(needsTest.error.message, /not active and ready/);

    const resaved = await manager.saveSettings('needs-setup-extension', {});
    assert.equal(resaved.ok, true, resaved.ok ? '' : resaved.error.message);
    assert.equal(resaved.extension.enabled, true);
    assert.equal(resaved.extension.status, 'needs_setup', 'a settings reload keeps needs_setup');
    assert.equal('error' in resaved.extension, false);

    const codedEnable = await manager.enable('coded-enable-extension');
    assert.equal(codedEnable.ok, false);
    assert.equal(codedEnable.error.code, 'OBS_NOT_CONNECTED');
    assert.equal(codedEnable.error.recoverable, false);
    assert.match(codedEnable.error.message, /OBS is not running/);
    assert.equal(validateExtensionError(codedEnable.error).ok, true);
    assert.equal(codedEnable.extension.enabled, false);
    assert.equal(codedEnable.extension.status, 'error');
    assert.deepEqual(codedEnable.extension.error, codedEnable.error);

    const unknownCode = await manager.enable('unknown-code-extension');
    assert.equal(unknownCode.ok, false);
    assert.equal(unknownCode.error.code, 'LOAD_FAILED');
    assert.match(unknownCode.error.message, /plain failure/);

    const codedSignalEnable = await manager.enable('coded-signal-extension');
    assert.equal(codedSignalEnable.ok, true, codedSignalEnable.ok ? '' : codedSignalEnable.error.message);
    await captureLogs(async () => {
      assert.deepEqual(await manager.emitSignal(validSignal), { ok: true, delivered: 1 });
    });
    const codedSignal = manager.listInstalled().find((entry) => entry.id === 'coded-signal-extension');
    assert.equal(codedSignal.enabled, true);
    assert.equal(codedSignal.status, 'ready');
    assert.equal(codedSignal.error.code, 'OBS_AUTH_FAILED');
    assert.equal(codedSignal.error.recoverable, true);
    assert.match(codedSignal.error.message, /OBS refused the password/);
    const codedTest = await manager.testSignal('coded-signal-extension');
    assert.equal(codedTest.ok, false);
    assert.equal(codedTest.error.code, 'OBS_AUTH_FAILED');
    assert.equal(codedTest.extension.status, 'ready');

    await manager.shutdown();
    restarted = managerFor(root, fetch, []);
    await restarted.start();
    const persisted = restarted.listInstalled().find((entry) => entry.id === 'needs-setup-extension');
    assert.equal(persisted.enabled, true);
    assert.equal(persisted.status, 'needs_setup');
    assert.equal('error' in persisted, false);
    assert.equal(
      restarted.listInstalled().find((entry) => entry.id === 'coded-enable-extension').error.code,
      'OBS_NOT_CONNECTED',
    );
    const off = await restarted.disable('needs-setup-extension');
    assert.equal(off.ok, true);
    assert.equal(off.extension.status, 'off');
  } finally {
    if (restarted) await restarted.shutdown();
    await manager.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('host error codes work for async onSignal and onDisable, and needs_setup clears a previous last error', async () => {
  const root = tempDir();
  const packages = [
    {
      id: 'coded-async-extension',
      name: 'Coded Async Extension',
      main: `
export async function onSignal() {
  const error = new Error('Overlay port is busy.');
  error.code = 'OVERLAY_PORT_IN_USE';
  error.recoverable = false;
  throw error;
}
`,
    },
    {
      id: 'coded-disable-extension',
      name: 'Coded Disable Extension',
      main: `
export function onDisable() {
  const error = new Error('Asset went missing.');
  error.code = 'ASSET_MISSING';
  error.recoverable = false;
  throw error;
}
`,
    },
    {
      id: 'status-reload-extension',
      name: 'Status Reload Extension',
      manifestOverrides: {
        settings: {
          type: 'object',
          properties: { needsSetup: { type: 'boolean', title: 'Needs setup', default: false } },
          additionalProperties: false,
        },
      },
      main: `
export function onEnable(context) {
  if (context.settings.needsSetup === true) return { status: 'needs_setup' };
  return undefined;
}
export function onSignal() {
  const error = new Error('OBS dropped the connection.');
  error.code = 'OBS_NOT_CONNECTED';
  throw error;
}
`,
    },
  ];
  const manager = managerFor(root, fetchForPackages(packages), []);
  try {
    await manager.start();
    for (const pkg of packages) assert.equal((await manager.install(pkg.id)).ok, true);

    assert.equal((await manager.enable('coded-async-extension')).ok, true);
    const asyncTest = await manager.testSignal('coded-async-extension');
    assert.equal(asyncTest.ok, false);
    assert.equal(asyncTest.error.code, 'OVERLAY_PORT_IN_USE');
    assert.equal(asyncTest.error.recoverable, false);
    assert.match(asyncTest.error.message, /Overlay port is busy/);
    assert.equal(asyncTest.extension.status, 'ready');
    const asyncStored = manager.listInstalled().find((entry) => entry.id === 'coded-async-extension');
    assert.equal(asyncStored.error.code, 'OVERLAY_PORT_IN_USE');

    assert.equal((await manager.enable('coded-disable-extension')).ok, true);
    const disabled = await manager.disable('coded-disable-extension');
    assert.equal(disabled.ok, false);
    assert.equal(disabled.error.code, 'ASSET_MISSING');
    assert.equal(disabled.error.recoverable, false);
    assert.match(disabled.error.message, /Asset went missing/);
    assert.equal(disabled.extension.enabled, false);
    assert.equal(disabled.extension.status, 'error');
    assert.equal(disabled.extension.error.code, 'ASSET_MISSING');

    assert.equal((await manager.enable('status-reload-extension')).ok, true);
    const failed = await manager.testSignal('status-reload-extension');
    assert.equal(failed.ok, false);
    assert.equal(failed.error.code, 'OBS_NOT_CONNECTED');
    assert.equal(failed.extension.status, 'ready');
    assert.equal(failed.extension.error.code, 'OBS_NOT_CONNECTED');
    const saved = await manager.saveSettings('status-reload-extension', { needsSetup: true });
    assert.equal(saved.ok, true, saved.ok ? '' : saved.error.message);
    assert.equal(saved.extension.enabled, true);
    assert.equal(saved.extension.status, 'needs_setup');
    assert.equal('error' in saved.extension, false, 'needs_setup drops the previous ready last-error');
    const disk = readDiskState(root).extensions.find((entry) => entry.id === 'status-reload-extension');
    assert.equal(disk.status, 'needs_setup');
    assert.equal('error' in disk, false);
  } finally {
    await manager.shutdown();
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

test('enable errors turn the toggle off, keep the error and do not retry on restart', async () => {
  const root = tempDir();
  const failMain = `
export async function onEnable() {
  throw new Error('setup exploded');
}
`;
  const zip = buildPackage({ main: failMain });
  const manager = managerFor(root, fetchFor({ index: indexForZip(zip), zip }));
  let restarted;
  try {
    await manager.start();
    assert.equal((await manager.install(testId)).ok, true);
    const enabled = await manager.enable(testId);
    assert.equal(enabled.ok, false);
    assert.equal(enabled.error.code, 'LOAD_FAILED');
    assert.match(enabled.error.message, /setup exploded/);
    assert.equal(validateExtensionError(enabled.error).ok, true);
    assert.equal(enabled.extension.enabled, false, 'a failed enable turns the toggle back off');
    assert.equal(enabled.extension.status, 'error');
    assert.deepEqual(enabled.extension.error, enabled.error);

    const disk = readDiskState(root);
    assert.equal(disk.extensions[0].enabled, false);
    assert.equal(disk.extensions[0].status, 'error');
    assert.deepEqual(disk.extensions[0].error, enabled.error);
    await manager.shutdown();

    restarted = managerFor(root, offlineFetch());
    const restart = await captureLogs(async (consoleLines) => {
      await restarted.start();
      assert.equal(consoleLines.some((entry) => entry.includes('setup exploded')), false);
    });
    assert.equal(
      restart.logs.filter((entry) => entry.includes('] onEnable ')).length,
      0,
      'a failed enable is not retried at the next start',
    );
    const afterStart = restarted.listInstalled()[0];
    assert.equal(afterStart.enabled, false);
    assert.equal(afterStart.status, 'error');
    assert.deepEqual(afterStart.error, enabled.error);

    const disabled = await restarted.disable(testId);
    assert.equal(disabled.ok, true);
    assert.equal(disabled.extension.enabled, false);
    assert.equal(disabled.extension.status, 'off');
    assert.equal('error' in disabled.extension, false);
    const offDisk = readDiskState(root);
    assert.equal(offDisk.extensions[0].enabled, false);
    assert.equal(offDisk.extensions[0].status, 'off');
    assert.equal('error' in offDisk.extensions[0], false);
  } finally {
    if (restarted) await restarted.shutdown();
    await manager.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('settings are validated, saved and passed to onEnable on enable, live restart and app restart', async () => {
  const root = tempDir();
  const logs = [];
  const manager = managerFor(root, fetchFor(), logs);
  let restarted;
  try {
    await manager.start();
    assert.equal((await manager.install(testId)).ok, true);
    const defaults = {
      label: 'Hello',
      volume: 0.5,
      repeat: 1,
      verbose: false,
      mode: 'normal',
    };

    const before = fs.readFileSync(extensionsFilePath(root), 'utf8');
    const bad = await manager.saveSettings(testId, {
      label: '',
      volume: 2,
      repeat: 1.5,
      verbose: 'yes',
      mode: 'other',
      extra: true,
    });
    assert.equal(bad.ok, false);
    assert.equal(bad.error.code, 'INVALID_CONFIG');
    assert.match(bad.error.message, /label is required/);
    assert.match(bad.error.message, /volume must be at most 1/);
    assert.match(bad.error.message, /repeat must be a whole number/);
    assert.match(bad.error.message, /verbose must be true or false/);
    assert.match(bad.error.message, /mode must be one of/);
    assert.match(bad.error.message, /extra is not a setting/);
    assert.deepEqual(bad.extension.settings, defaults);
    assert.equal(fs.readFileSync(extensionsFilePath(root), 'utf8'), before, 'an invalid save writes nothing');

    const savedValues = { label: 'Hi', volume: 0.25, repeat: 3, verbose: true, mode: 'loud' };
    const saved = await manager.saveSettings(testId, savedValues);
    assert.equal(saved.ok, true, saved.ok ? '' : saved.error.message);
    assert.deepEqual(saved.extension.settings, savedValues);
    assert.deepEqual(readDiskState(root).extensions[0].settings, savedValues);
    assert.equal(readDiskState(root).extensions[0].enabled, false, 'saving settings does not enable an extension');

    let contextSettings = null;
    await captureLogs(async (consoleLines) => {
      const enabled = await manager.enable(testId);
      assert.equal(enabled.ok, true, enabled.ok ? '' : enabled.error.message);
      const line = consoleLines.find((entry) => entry.includes('] onEnable '));
      assert.ok(line);
      contextSettings = JSON.parse(line.slice(line.indexOf('onEnable ') + 'onEnable '.length)).settings;
    });
    assert.deepEqual(contextSettings, savedValues, 'onEnable gets the saved settings');

    const nextValues = { label: 'Again', volume: 0.75, repeat: 2, verbose: false, mode: 'quiet' };
    await captureLogs(async (consoleLines) => {
      const live = await manager.saveSettings(testId, nextValues);
      assert.equal(live.ok, true, live.ok ? '' : live.error.message);
      assert.equal(live.extension.enabled, true);
      assert.equal(live.extension.status, 'ready');
      assert.equal(consoleLines.some((entry) => entry.includes('] onDisable')), true, 'an active extension restarts');
      const lines = consoleLines.filter((entry) => entry.includes('] onEnable '));
      assert.equal(lines.length, 1, 'the active extension is loaded once with the new settings');
      const last = lines[lines.length - 1];
      const context = JSON.parse(last.slice(last.indexOf('onEnable ') + 'onEnable '.length));
      assert.deepEqual(context.settings, nextValues, 'the live restart calls onEnable with the new settings');
    });
    assert.deepEqual(readDiskState(root).extensions[0].settings, nextValues);
    await manager.shutdown();

    const offline = offlineFetch();
    restarted = managerFor(root, offline);
    const restart = await captureLogs(async (consoleLines) => {
      await restarted.start();
      const line = consoleLines.find((entry) => entry.includes('] onEnable '));
      assert.ok(line, 'restart loads the enabled extension');
      const context = JSON.parse(line.slice(line.indexOf('onEnable ') + 'onEnable '.length));
      assert.deepEqual(context.settings, nextValues, 'restart passes the saved settings to onEnable');
    });
    assert.deepEqual(offline.calls, [], 'restart needs no network');
    assert.equal(restart.logs.some((entry) => entry.includes('] onEnable ')), true);
  } finally {
    if (restarted) await restarted.shutdown();
    await manager.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('ready() waits for a slow startup enable so the page reads the final error state', async () => {
  const root = tempDir();
  const slowFailMain = `
export async function onEnable() {
  await new Promise((resolve) => setTimeout(resolve, 80));
  throw new Error('slow setup failed');
}
`;
  const zip = buildPackage({ main: slowFailMain });
  const first = managerFor(root, fetchFor({ index: indexForZip(zip), zip }));
  let second;
  try {
    await first.start();
    assert.equal((await first.install(testId)).ok, true);
    const state = readDiskState(root);
    state.extensions[0].enabled = true;
    state.extensions[0].status = 'ready';
    await writeExtensionsFile(extensionsFilePath(root), state);
    await first.shutdown();

    second = managerFor(root, offlineFetch());
    const startPromise = second.start();
    let readyResolved = false;
    const readyPromise = second.ready().then(() => {
      readyResolved = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(readyResolved, false, 'ready waits while onEnable is still running');
    await readyPromise;
    await startPromise;
    const after = second.listInstalled()[0];
    assert.equal(after.enabled, false);
    assert.equal(after.status, 'error');
    assert.match(after.error.message, /slow setup failed/);
    const disk = readDiskState(root);
    assert.equal(disk.extensions[0].enabled, false);
    assert.equal(disk.extensions[0].status, 'error');
    assert.match(disk.extensions[0].error.message, /slow setup failed/);
  } finally {
    if (second) await second.shutdown();
    await first.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a failed restart after saving settings turns the toggle off and keeps the error', async () => {
  const root = tempDir();
  const failSecondMain = `
globalThis.__sidetoneFailSecondCalls = (globalThis.__sidetoneFailSecondCalls ?? 0) + 1;
if (globalThis.__sidetoneFailSecondCalls > 1) throw new Error('new settings failed');
`;
  globalThis.__sidetoneFailSecondCalls = 0;
  const zip = buildPackage({ main: failSecondMain });
  const manager = managerFor(root, fetchFor({ index: indexForZip(zip), zip }));
  let restarted;
  try {
    await manager.start();
    assert.equal((await manager.install(testId)).ok, true);
    assert.equal((await manager.enable(testId)).ok, true);
    const saved = await manager.saveSettings(testId, { label: 'Broken' });
    assert.equal(saved.ok, false);
    assert.equal(saved.error.code, 'LOAD_FAILED');
    assert.match(saved.error.message, /new settings failed/);
    assert.equal(saved.extension.enabled, false);
    assert.equal(saved.extension.status, 'error');
    assert.deepEqual(saved.extension.error, saved.error);
    assert.deepEqual(saved.extension.settings, {
      label: 'Broken',
      volume: 0.5,
      repeat: 1,
      verbose: false,
      mode: 'normal',
    });
    const disk = readDiskState(root);
    assert.equal(disk.extensions[0].enabled, false);
    assert.equal(disk.extensions[0].status, 'error');
    assert.equal(disk.extensions[0].settings.label, 'Broken');
    await manager.shutdown();

    restarted = managerFor(root, offlineFetch());
    const restart = await captureLogs(async (consoleLines) => {
      await restarted.start();
      assert.equal(consoleLines.some((entry) => entry.includes('] onEnable ')), false);
    });
    assert.equal(restart.logs.some((entry) => entry.includes('] onEnable ')), false);
    const after = restarted.listInstalled()[0];
    assert.equal(after.enabled, false);
    assert.equal(after.status, 'error');
  } finally {
    delete globalThis.__sidetoneFailSecondCalls;
    if (restarted) await restarted.shutdown();
    await manager.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('extension details include the manifest, merged settings and the PNG icon as a data URL', async () => {
  const root = tempDir();
  const manager = managerFor(root, fetchFor());
  try {
    await manager.start();
    const missingBefore = await manager.getDetails(testId);
    assert.equal(missingBefore.ok, false);
    assert.equal(missingBefore.error.code, 'EXTENSION_NOT_FOUND');
    const badId = await manager.getDetails('Bad Id');
    assert.equal(badId.ok, false);
    assert.equal(badId.error.code, 'EXTENSION_NOT_FOUND');
    assert.equal((await manager.install(testId)).ok, true);

    const details = await manager.getDetails(testId);
    assert.equal(details.ok, true, details.ok ? '' : details.error.message);
    assert.equal(details.extension.id, testId);
    assert.equal(details.manifest.id, testId);
    assert.deepEqual(details.manifest.permissions, []);
    assert.deepEqual(details.extension.settings, {
      label: 'Hello',
      volume: 0.5,
      repeat: 1,
      verbose: false,
      mode: 'normal',
    });
    assert.match(details.icon, /^data:image\/png;base64,/);
    assert.deepEqual(Buffer.from(details.icon.slice('data:image/png;base64,'.length), 'base64'), fixtureIcon);
  } finally {
    await manager.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('the index icon is downloaded as PNG, cached and missing or bad icons fail clearly', async () => {
  const root = tempDir();
  const iconUrlFor = (mode) =>
    mode === 'ok' || mode === 'no-icon'
      ? testEntry.iconUrl
      : `https://raw.githubusercontent.com/Dolfijn004/sidetone-test-extension/main/icon-${mode}.png`;
  const calls = [];
  let mode = 'ok';
  const fetchImpl = async (url, init) => {
    const target = String(url);
    calls.push({ url: target, init });
    if (target === EXTENSION_INDEX_URL) {
      const entry = mode === 'no-icon' ? baseTestEntry : { ...testEntry, iconUrl: iconUrlFor(mode) };
      return jsonResponse({ schemaVersion: 1, extensions: [entry] });
    }
    if (target === iconUrlFor(mode)) {
      if (mode === '404') return new Response('missing', { status: 404 });
      if (mode === 'not-png') return new Response(Buffer.from('not a png'), { status: 200 });
      if (mode === 'big') {
        return new Response(Buffer.concat([fixtureIcon, Buffer.alloc(EXTENSION_ICON_MAX_BYTES)]), {
          status: 200,
        });
      }
      return new Response(fixtureIcon, { status: 200 });
    }
    return new Response('not found', { status: 404 });
  };
  const logs = [];
  const manager = managerFor(root, fetchImpl, logs);
  try {
    await manager.start();
    const invalid = await manager.getIcon('Bad Id');
    assert.equal(invalid.ok, false);
    assert.equal(invalid.error.code, 'EXTENSION_NOT_FOUND');
    const missing = await manager.getIcon('sidetone-missing-extension');
    assert.equal(missing.ok, false);
    assert.equal(missing.error.code, 'EXTENSION_NOT_FOUND');
    assert.match(missing.error.message, /not in the index/);
    assert.equal(validateExtensionError(missing.error).ok, true);

    assert.equal((await manager.listAvailable()).ok, true);
    calls.length = 0;
    const icon = await manager.getIcon(testId);
    assert.equal(icon.ok, true, icon.ok ? '' : icon.error.message);
    assert.match(icon.icon, /^data:image\/png;base64,/);
    assert.deepEqual(
      Buffer.from(icon.icon.slice('data:image/png;base64,'.length), 'base64'),
      fixtureIcon,
    );
    assert.deepEqual(
      calls.map((call) => call.url),
      [testEntry.iconUrl],
      'the cached index resolves the icon without another index fetch',
    );
    assert.equal(calls[0].init.redirect, 'error', 'the icon download rejects redirects');
    const again = await manager.getIcon(testId);
    assert.equal(again.ok, true);
    assert.equal(again.icon, icon.icon);
    assert.equal(calls.length, 1, 'the icon is cached in memory');

    mode = 'no-icon';
    assert.equal((await manager.listAvailable()).ok, true);
    const noIcon = await manager.getIcon(testId);
    assert.equal(noIcon.ok, false);
    assert.equal(noIcon.error.code, 'ASSET_MISSING');
    assert.match(noIcon.error.message, /no icon URL/);
    assert.equal(validateExtensionError(noIcon.error).ok, true);

    for (const [nextMode, pattern] of [
      ['404', /HTTP 404/],
      ['not-png', /not a PNG image/],
      ['big', /larger than/],
    ]) {
      mode = nextMode;
      assert.equal((await manager.listAvailable()).ok, true);
      const failed = await manager.getIcon(testId);
      assert.equal(failed.ok, false, nextMode);
      assert.equal(failed.error.code, 'DOWNLOAD_FAILED');
      assert.match(failed.error.message, pattern, nextMode);
      assert.equal(validateExtensionError(failed.error).ok, true);
    }
    assert.equal(
      logs.some((line) => line.includes('icon sidetone-test-extension failed')),
      true,
    );
  } finally {
    await manager.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('test mode serves the test index and fixture zip locally without the network', async () => {
  assert.equal(isExtensionTestMode(['electron', '.', '--test-extensions'], {}, false), true);
  assert.equal(isExtensionTestMode(['electron', '.'], { SIDETONE_EXTENSIONS_TEST: '1' }, false), true);
  assert.equal(isExtensionTestMode(['electron', '.', '--test-extensions'], {}, true), false, 'packaged apps ignore test mode');
  assert.equal(isExtensionTestMode(['electron', '.'], {}, false), false);
  assert.equal(
    localExtensionFixturesDir('C:\\repo'),
    path.join('C:\\repo', 'tests', 'fixtures', 'extensions'),
  );

  const fixturesDir = fileURLToPath(fixtures);
  const localFetch = createLocalExtensionFetch(fixturesDir);
  const root = tempDir();
  const manager = managerFor(root, localFetch, []);
  try {
    await manager.start();
    const available = await manager.listAvailable();
    assert.equal(available.ok, true);
    assert.deepEqual(available.extensions, testIndex.extensions);
    const installed = await manager.install(testId);
    assert.equal(installed.ok, true, installed.ok ? '' : installed.error.message);
    assert.equal(installed.extension.id, testId);
    const localIcon = await localFetch(testEntry.iconUrl);
    assert.equal(localIcon.status, 200);
    assert.deepEqual(Buffer.from(await localIcon.arrayBuffer()), fixtureIcon);
    const icon = await manager.getIcon(testId);
    assert.equal(icon.ok, true, icon.ok ? '' : icon.error.message);
    assert.match(icon.icon, /^data:image\/png;base64,/);
    assert.deepEqual(Buffer.from(icon.icon.slice('data:image/png;base64,'.length), 'base64'), fixtureIcon);
    const unknown = await localFetch('https://example.test/not-local.zip');
    assert.equal(unknown.status, 404, 'test mode never calls the real network');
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
    assert.equal(enabled.extension.enabled, false);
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
  const dataRoot = tempDir();
  const dataDirectory = path.join(dataRoot, testId);
  const host = createExtensionHost();
  try {
    await captureLogs(async (consoleLines) => {
    const enabled = await host.enable({
      manifest: fixtureManifest,
      directory,
      entryPath,
      dataDirectory,
      settings: { greeting: 'hi' },
    });
    assert.equal(enabled.ok, true);
    assert.equal(host.isActive(testId), true);
    const enableLine = consoleLines.find((entry) => entry.includes('] onEnable '));
    assert.ok(enableLine);
    assert.match(enableLine, /"settings":\{"greeting":"hi"\}/);

    assert.equal(validateSoundPlaySignal(validSignal).ok, true);
    assert.deepEqual(host.emitSignal(testId, validSignal), { ok: true });
    const signalLine = consoleLines.find((entry) => entry.includes('] sound.play '));
    assert.ok(signalLine);
    assert.match(signalLine, /"name":"Flashbang"/);
    assert.match(signalLine, /"source":"deck"/);
    assert.match(signalLine, / choice null$/);

    assert.deepEqual(host.emitSignal(testId, validSignal, { label: 'Chosen' }), { ok: true });
    const chosenLine = consoleLines.filter((entry) => entry.includes('] sound.play ')).pop();
    assert.match(chosenLine, / choice \{"label":"Chosen"\}$/);

    const disabled = await host.disable(testId);
    assert.equal(disabled.ok, true);
    assert.equal(host.isActive(testId), false);
    const stopped = await host.emitSignal(testId, validSignal);
    assert.equal(stopped.ok, false, 'a stopped module receives no signals');
    assert.equal(consoleLines.some((entry) => entry.includes('] onDisable')), true);
  });

  const outside = await host.enable({
    manifest: fixtureManifest,
    directory,
    entryPath: path.join(tempDir(), 'main.mjs'),
    dataDirectory,
  });
  assert.equal(outside.ok, false);
  assert.equal(outside.error.code, 'INVALID_PACKAGE');
  assert.equal(host.isActive(testId), false);
  } finally {
    fs.rmSync(dataRoot, { recursive: true, force: true });
  }
});

test('a hanging onEnable or onDisable becomes a LOAD_FAILED error', async () => {
  const root = tempDir();
  const dataRoot = tempDir();
  const dataDirectory = path.join(dataRoot, testId);
  const entryPath = path.join(root, 'main.mjs');
  try {
    fs.writeFileSync(entryPath, 'export function onEnable() { return new Promise(() => {}); }\n');
    const host = createExtensionHost({ enableTimeoutMs: 30, disableTimeoutMs: 30 });
    const started = Date.now();
    const enabled = await host.enable({ manifest: fixtureManifest, directory: root, entryPath, dataDirectory });
    assert.equal(enabled.ok, false);
    assert.equal(enabled.error.code, 'LOAD_FAILED');
    assert.match(enabled.error.message, /timed out after 30 ms/);
    assert.equal(host.isActive(testId), false);
    assert.equal(Date.now() - started < 2000, true, 'enable fails after the short timeout');

    fs.writeFileSync(entryPath, 'export async function onDisable() { return new Promise(() => {}); }\n');
    const host2 = createExtensionHost({ disableTimeoutMs: 30 });
    const enabled2 = await host2.enable({ manifest: fixtureManifest, directory: root, entryPath, dataDirectory });
    assert.equal(enabled2.ok, true, enabled2.ok ? '' : enabled2.error.message);
    const disabled = await host2.disable(testId);
    assert.equal(disabled.ok, false);
    assert.equal(disabled.error.code, 'LOAD_FAILED');
    assert.match(disabled.error.message, /timed out after 30 ms/);
    assert.equal(host2.isActive(testId), false);
    await host2.stopAll();

    fs.writeFileSync(entryPath, 'await new Promise(() => {});\n');
    const host3 = createExtensionHost({ enableTimeoutMs: 30, disableTimeoutMs: 30 });
    const importStarted = Date.now();
    const imported = await host3.enable({ manifest: fixtureManifest, directory: root, entryPath, dataDirectory });
    assert.equal(imported.ok, false);
    assert.equal(imported.error.code, 'LOAD_FAILED');
    assert.match(imported.error.message, /timed out after 30 ms/);
    assert.equal(host3.isActive(testId), false);
    assert.equal(Date.now() - importStarted < 2000, true, 'a hanging top-level import fails after the timeout');
    fs.writeFileSync(entryPath, 'export function onEnable() {}\n');
    const recovered = await host3.enable({ manifest: fixtureManifest, directory: root, entryPath, dataDirectory });
    assert.equal(recovered.ok, true, recovered.ok ? '' : recovered.error.message);
    await host3.disable(testId);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(dataRoot, { recursive: true, force: true });
  }
});

function updateFetchFor(packages) {
  const entries = new Map();
  const assets = new Map();
  const current = new Map();
  for (const pkg of packages) {
    const name = pkg.name ?? pkg.id;
    for (const item of pkg.versions) {
      const version = item.version;
      const manifestOverrides = { id: pkg.id, name, version, ...(item.manifestOverrides ?? {}) };
      const zip = buildPackage({ manifestOverrides, main: item.main });
      const asset = `${pkg.id}-${version}.zip`;
      const entry = {
        ...baseTestEntry,
        id: pkg.id,
        name,
        description: fixtureManifest.description,
        releaseTag: `v${version}`,
        asset,
        sha256: sha256(zip),
      };
      entries.set(`${pkg.id}@${version}`, entry);
      assets.set(extensionAssetUrl(entry), zip);
    }
    current.set(pkg.id, pkg.versions[0].version);
  }
  const fetchImpl = async (url) => {
    const target = String(url);
    if (target === EXTENSION_INDEX_URL) {
      return jsonResponse({
        schemaVersion: 1,
        extensions: [...current.entries()].map(([id, version]) => entries.get(`${id}@${version}`)),
      });
    }
    const zip = assets.get(target);
    if (zip) return new Response(zip, { status: 200 });
    return new Response('not found', { status: 404 });
  };
  fetchImpl.setVersion = (id, version) => {
    current.set(id, version);
  };
  return fetchImpl;
}

function fetchForPackages(packages) {
  const entries = [];
  const assets = new Map();
  for (const pkg of packages) {
    const version = pkg.version ?? '0.1.0';
    const name = pkg.name ?? pkg.id;
    const manifestOverrides = { id: pkg.id, name, version, ...(pkg.manifestOverrides ?? {}) };
    const zip = buildPackage({
      manifestOverrides,
      main: pkg.main,
      ...(pkg.extraFiles ? { extraFiles: pkg.extraFiles } : {}),
    });
    const asset = `${pkg.id}-${version}.zip`;
    const entry = {
      ...baseTestEntry,
      id: pkg.id,
      name,
      description: fixtureManifest.description,
      releaseTag: `v${version}`,
      asset,
      sha256: sha256(zip),
    };
    entries.push(entry);
    assets.set(extensionAssetUrl(entry), zip);
  }
  const index = { schemaVersion: 1, extensions: entries };
  return async (url) => {
    const target = String(url);
    if (target === EXTENSION_INDEX_URL) return jsonResponse(index);
    const zip = assets.get(target);
    if (zip) return new Response(zip, { status: 200 });
    return new Response('not found', { status: 404 });
  };
}

function signalLogger(tag) {
  return `export function onSignal(signal) {\n  console.log("[${tag}] signal " + JSON.stringify(signal));\n  return true;\n}\n`;
}

function loggedSignals(consoleLines, tag) {
  const marker = `] signal `;
  return consoleLines
    .filter((line) => line.startsWith(`[${tag}${marker}`))
    .map((line) => JSON.parse(line.slice(line.indexOf(marker) + marker.length)));
}

function choiceLogger(tag) {
  return `export function onSignal(signal, context) {\n  console.log("[${tag}] choice-event " + JSON.stringify({ signal, choice: context ? context.choice : "missing" }));\n  return true;\n}\n`;
}

function loggedChoiceEvents(consoleLines, tag) {
  const marker = `] choice-event `;
  return consoleLines
    .filter((line) => line.startsWith(`[${tag}${marker}`))
    .map((line) => JSON.parse(line.slice(line.indexOf(marker) + marker.length)));
}

async function waitForCondition(check, label, attempts = 100) {
  for (let index = 0; index < attempts; index += 1) {
    if (await check()) return;
    await delay(10);
  }
  assert.fail(`Timed out waiting for ${label}`);
}

test('a sound.play signal goes once to each active ready extension and failures stay local', async () => {
  const root = tempDir();
  const packages = [
    { id: 'good-extension', name: 'Good Extension', main: signalLogger('good') },
    {
      id: 'sync-broken-extension',
      name: 'Sync Broken Extension',
      main: "export function onSignal() { throw new Error('sync boom'); }\n",
    },
    {
      id: 'async-broken-extension',
      name: 'Async Broken Extension',
      main: "export async function onSignal() { throw new Error('async boom'); }\n",
    },
    { id: 'off-extension', name: 'Off Extension', main: signalLogger('off') },
    {
      id: 'error-extension',
      name: 'Error Extension',
      main: "export function onEnable() { throw new Error('enable boom'); }\n" + signalLogger('error'),
    },
    {
      id: 'pending-extension',
      name: 'Pending Extension',
      main: 'export function onSignal() { return new Promise(() => {}); }\n',
    },
  ];
  const fetch = fetchForPackages(packages);
  const logs = [];
  const manager = managerFor(root, fetch, logs);
  try {
    await manager.start();
    for (const id of ['good-extension', 'sync-broken-extension', 'async-broken-extension']) {
      assert.equal((await manager.install(id)).ok, true);
      const enabled = await manager.enable(id);
      assert.equal(enabled.ok, true, enabled.ok ? '' : enabled.error.message);
    }
    assert.equal((await manager.install('off-extension')).ok, true);
    assert.equal((await manager.install('error-extension')).ok, true);
    const failedEnable = await manager.enable('error-extension');
    assert.equal(failedEnable.ok, false);
    assert.equal(failedEnable.extension.status, 'error');
    assert.equal((await manager.install('pending-extension')).ok, true);
    assert.equal((await manager.enable('pending-extension')).ok, true);

    await captureLogs(async (consoleLines) => {
      const sent = await manager.emitSignal(validSignal);
      assert.deepEqual(sent, { ok: true, delivered: 4 });
      await waitForCondition(
        () => Boolean(manager.listInstalled().find((entry) => entry.id === 'async-broken-extension')?.error),
        'the async signal error',
      );
      await delay(20);
      assert.deepEqual(loggedSignals(consoleLines, 'good'), [validSignal], 'one exact signal to the healthy extension');
      assert.deepEqual(loggedSignals(consoleLines, 'off'), [], 'an off extension gets no signal');
      assert.deepEqual(loggedSignals(consoleLines, 'error'), [], 'an extension in error gets no signal');
    });

    const records = manager.listInstalled();
    const byId = (id) => records.find((entry) => entry.id === id);
    for (const id of ['sync-broken-extension', 'async-broken-extension']) {
      const entry = byId(id);
      assert.equal(entry.enabled, true, `${id} stays on`);
      assert.equal(entry.status, 'ready', `${id} stays ready`);
      assert.equal(entry.error.code, 'LOAD_FAILED');
      assert.match(entry.error.message, id.startsWith('sync') ? /sync boom/ : /async boom/);
    }
    assert.equal(byId('good-extension').error, undefined);
    assert.equal(byId('pending-extension').error, undefined, 'a pending handler has no error yet');
    assert.equal(byId('off-extension').status, 'off');

    const disk = readDiskState(root);
    for (const id of ['sync-broken-extension', 'async-broken-extension']) {
      const stored = disk.extensions.find((entry) => entry.id === id);
      assert.equal(stored.enabled, true);
      assert.equal(stored.status, 'ready');
      assert.equal(stored.error.state, 'error');
      assert.equal(validateExtensionError(stored.error).ok, true);
    }

    await manager.shutdown();
    const restartedLogs = [];
    const restarted = managerFor(root, fetch, restartedLogs);
    await restarted.start();
    const afterRestart = restarted.listInstalled();
    for (const id of ['sync-broken-extension', 'async-broken-extension']) {
      const entry = afterRestart.find((item) => item.id === id);
      assert.equal(entry.enabled, true);
      assert.equal(entry.status, 'ready');
      assert.match(entry.error.message, id.startsWith('sync') ? /sync boom/ : /async boom/);
    }
    await captureLogs(async (consoleLines) => {
      const sent = await restarted.emitSignal(validSignal);
      assert.deepEqual(sent, { ok: true, delivered: 4 });
      await waitForCondition(
        () => loggedSignals(consoleLines, 'good').length === 1,
        'the signal after restart',
      );
      await delay(20);
      assert.deepEqual(loggedSignals(consoleLines, 'good'), [validSignal]);
    });

    await restarted.shutdown();
    const idle = await restarted.emitSignal(validSignal);
    assert.deepEqual(idle, { ok: true, delivered: 0 }, 'a stored ready extension that is not loaded gets no signal');
  } finally {
    await manager.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('the Test signal has the fixed payload, waits for the handler and reports errors without turning it off', async () => {
  const root = tempDir();
  const packages = [
    { id: 'good-extension', name: 'Good Extension', main: signalLogger('good') },
    {
      id: 'sync-broken-extension',
      name: 'Sync Broken Extension',
      main: "export function onSignal() { throw new Error('sync boom'); }\n",
    },
    { id: 'off-extension', name: 'Off Extension', main: signalLogger('off') },
    {
      id: 'pending-extension',
      name: 'Pending Extension',
      main: 'export function onSignal() { return new Promise(() => {}); }\n',
    },
  ];
  const fetch = fetchForPackages(packages);
  const logs = [];
  const manager = managerFor(root, fetch, logs, { signalTimeoutMs: 40 });
  try {
    await manager.start();
    for (const id of ['good-extension', 'sync-broken-extension', 'pending-extension']) {
      assert.equal((await manager.install(id)).ok, true);
      const enabled = await manager.enable(id);
      assert.equal(enabled.ok, true, enabled.ok ? '' : enabled.error.message);
    }
    assert.equal((await manager.install('off-extension')).ok, true);

    const startedAt = Date.now();
    const lines = [];
    const original = console.log;
    console.log = (...args) => {
      lines.push(args.map(String).join(' '));
    };
    let goodResult;
    let goodDoneAt = 0;
    let syncResult;
    let offResult;
    let missingResult;
    let pendingResult;
    let pendingMs = 0;
    try {
      goodResult = await manager.testSignal('good-extension');
      goodDoneAt = Date.now();
      syncResult = await manager.testSignal('sync-broken-extension');
      offResult = await manager.testSignal('off-extension');
      missingResult = await manager.testSignal('missing-extension');
      const pendingStart = Date.now();
      pendingResult = await manager.testSignal('pending-extension');
      pendingMs = Date.now() - pendingStart;
    } finally {
      console.log = original;
    }

    assert.equal(goodResult.ok, true);
    assert.equal(goodResult.extension.id, 'good-extension');
    assert.equal(goodResult.extension.status, 'ready');
    assert.equal(goodResult.extension.enabled, true);
    const signals = loggedSignals(lines, 'good');
    assert.equal(signals.length, 1, 'only the tested extension receives the test signal');
    const signal = signals[0];
    assert.deepEqual(Object.keys(signal), ['type', 'soundId', 'name', 'tags', 'volume', 'source', 'timestamp']);
    assert.equal(signal.type, 'sound.play');
    assert.equal(signal.soundId, 'test');
    assert.equal(signal.name, 'Test');
    assert.deepEqual(signal.tags, []);
    assert.equal(signal.volume, 0.8);
    assert.equal(signal.source, 'ui');
    assert.equal(Number.isSafeInteger(signal.timestamp), true);
    assert.equal(signal.timestamp >= startedAt && signal.timestamp <= goodDoneAt, true);
    assert.equal(validateSoundPlaySignal(signal).ok, true);
    assert.deepEqual(loggedSignals(lines, 'off'), [], 'off extensions receive no test signal');

    assert.equal(syncResult.ok, false);
    assert.equal(syncResult.extension.status, 'ready');
    assert.equal(syncResult.extension.enabled, true);
    assert.equal(syncResult.extension.error.code, 'LOAD_FAILED');
    assert.match(syncResult.extension.error.message, /sync boom/);
    const storedSync = manager.listInstalled().find((entry) => entry.id === 'sync-broken-extension');
    assert.equal(storedSync.status, 'ready');
    assert.equal(storedSync.enabled, true);
    assert.match(storedSync.error.message, /sync boom/);

    assert.equal(offResult.ok, false);
    assert.equal(offResult.extension.status, 'off');
    assert.match(offResult.error.message, /not active and ready/);
    assert.equal(missingResult.ok, false);
    assert.equal(missingResult.error.code, 'EXTENSION_NOT_FOUND');

    assert.equal(pendingResult.ok, false);
    assert.equal(pendingResult.extension.status, 'ready');
    assert.equal(pendingResult.extension.enabled, true);
    assert.match(pendingResult.error.message, /timed out after 40 ms/);
    assert.equal(pendingMs >= 25 && pendingMs < 2000, true, `timeout waits briefly (${pendingMs} ms)`);
    const storedPending = manager.listInstalled().find((entry) => entry.id === 'pending-extension');
    assert.equal(storedPending.status, 'ready');
    assert.equal(storedPending.enabled, true);
    assert.match(storedPending.error.message, /timed out after 40 ms/);
    assert.equal(loggedSignals(lines, 'good').length, 1, 'other tests do not signal the good extension');
  } finally {
    await manager.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('per-sound choices filter signals, reach onSignal with schema values and validate input', async () => {
  const root = tempDir();
  const schema = {
    type: 'object',
    properties: {
      label: { type: 'string', title: 'Label', default: 'Hello', maxLength: 20 },
      count: { type: 'integer', title: 'Count', minimum: 1, maximum: 5, default: 1 },
    },
    required: ['label'],
    additionalProperties: false,
  };
  const packages = [
    {
      id: 'choice-extension',
      name: 'Choice Extension',
      main: choiceLogger('choice'),
      manifestOverrides: { sounds: ['sound-1'], soundSettings: schema },
    },
    {
      id: 'onoff-extension',
      name: 'On Off Extension',
      main: choiceLogger('onoff'),
      manifestOverrides: { sounds: 'any', soundSettings: undefined },
    },
  ];
  const logs = [];
  const manager = managerFor(root, fetchForPackages(packages), logs);
  const soundOne = { ...validSignal, soundId: 'sound-1', name: 'Sound One' };
  const soundTwo = { ...validSignal, soundId: 'sound-2', name: 'Sound Two' };
  try {
    await manager.start();
    for (const pkg of packages) {
      assert.equal((await manager.install(pkg.id)).ok, true);
      const enabled = await manager.enable(pkg.id);
      assert.equal(enabled.ok, true, enabled.ok ? '' : enabled.error.message);
    }

    const saved = await manager.saveChoice('choice-extension', 'sound-1', { count: 3 });
    assert.equal(saved.ok, true, saved.ok ? '' : saved.error.message);
    assert.deepEqual(saved.extension.choices, { 'sound-1': { label: 'Hello', count: 3 } });
    assert.deepEqual(readDiskState(root).choicesByExtensionId['choice-extension'], {
      'sound-1': { label: 'Hello', count: 3 },
    });

    const rejectedSound = await manager.saveChoice('choice-extension', 'sound-2', { label: 'Nope' });
    assert.equal(rejectedSound.ok, false);
    assert.equal(rejectedSound.error.code, 'INVALID_CONFIG');
    assert.match(rejectedSound.error.message, /not in the sound list/);
    for (const [soundId, choice, pattern] of [
      ['', {}, /sound id is not valid/],
      [' sound-1', {}, /sound id is not valid/],
      [42, {}, /sound id is not valid/],
      ['sound-1', [], /must be an object or null/],
      ['sound-1', undefined, /must be an object or null/],
      ['sound-1', { label: '' }, /label is required/],
      ['sound-1', { label: 'Hi', count: 9 }, /count must be at most 5/],
      ['sound-1', { label: 'Hi', extra: true }, /extra is not a setting/],
    ]) {
      const result = await manager.saveChoice('choice-extension', soundId, choice);
      assert.equal(result.ok, false, JSON.stringify([soundId, choice]));
      assert.equal(result.error.code, 'INVALID_CONFIG');
      assert.match(result.error.message, pattern);
    }
    assert.deepEqual(readDiskState(root).choicesByExtensionId['choice-extension'], {
      'sound-1': { label: 'Hello', count: 3 },
    }, 'invalid saves change nothing');
    assert.equal((await manager.saveChoice('choice-extension', 'sound-3', {})).ok, false);
    assert.equal((await manager.saveChoice('missing-extension', 'sound-1', {})).error.code, 'EXTENSION_NOT_FOUND');
    assert.equal((await manager.saveChoice('Bad Id', 'sound-1', {})).error.code, 'EXTENSION_NOT_FOUND');

    const noSchemaChoice = await manager.saveChoice('onoff-extension', 'sound-2', { label: 'Nope' });
    assert.equal(noSchemaChoice.ok, false);
    assert.equal(noSchemaChoice.error.code, 'INVALID_CONFIG');
    assert.match(noSchemaChoice.error.message, /has no sound settings/);
    const onoffSaved = await manager.saveChoice('onoff-extension', 'sound-2', {});
    assert.equal(onoffSaved.ok, true);
    assert.deepEqual(onoffSaved.extension.choices, { 'sound-2': {} });

    await captureLogs(async (consoleLines) => {
      const sent = await manager.emitSignal(soundOne);
      assert.deepEqual(sent, { ok: true, delivered: 2 });
      await waitForCondition(
        () =>
          loggedChoiceEvents(consoleLines, 'choice').length === 1 &&
          loggedChoiceEvents(consoleLines, 'onoff').length === 1,
        'the signal with choices',
      );
      const [choiceEvent] = loggedChoiceEvents(consoleLines, 'choice');
      assert.deepEqual(choiceEvent.signal, soundOne);
      assert.deepEqual(choiceEvent.choice, { label: 'Hello', count: 3 });
      assert.deepEqual(loggedChoiceEvents(consoleLines, 'onoff')[0].choice, null, 'no choice arrives as null');
    });

    await captureLogs(async (consoleLines) => {
      const sent = await manager.emitSignal(soundTwo);
      assert.deepEqual(sent, { ok: true, delivered: 1 }, 'an extension gets no signal for a sound outside sounds');
      await waitForCondition(() => loggedChoiceEvents(consoleLines, 'onoff').length === 1, 'the onoff signal');
      await delay(20);
      assert.deepEqual(loggedChoiceEvents(consoleLines, 'choice'), [], 'the filtered sound did not reach onSignal');
      assert.deepEqual(loggedChoiceEvents(consoleLines, 'onoff')[0].choice, {}, 'an on/off choice is an empty object');
    });

    const cleared = await manager.saveChoice('choice-extension', 'sound-1', null);
    assert.equal(cleared.ok, true);
    assert.deepEqual(cleared.extension.choices, {});
    await captureLogs(async (consoleLines) => {
      const sent = await manager.emitSignal(soundOne);
      assert.deepEqual(sent, { ok: true, delivered: 2 });
      await waitForCondition(() => loggedChoiceEvents(consoleLines, 'choice').length === 1, 'the cleared choice signal');
      assert.deepEqual(loggedChoiceEvents(consoleLines, 'choice')[0].choice, null);
    });

    await captureLogs(async (consoleLines) => {
      const tested = await manager.testSignal('choice-extension');
      assert.equal(tested.ok, true, tested.ok ? '' : tested.error.message);
      const events = loggedChoiceEvents(consoleLines, 'choice');
      assert.equal(events.length, 1, 'the test signal bypasses the sounds filter');
      assert.equal(events[0].signal.soundId, 'test');
      assert.equal(events[0].choice, null, 'the test signal always has choice null');
    });
  } finally {
    await manager.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('per-sound choices survive off, restart, remove and reinstall', async () => {
  const root = tempDir();
  const schema = {
    type: 'object',
    properties: {
      label: { type: 'string', title: 'Label', default: 'Hello', maxLength: 20 },
      count: { type: 'integer', title: 'Count', minimum: 1, maximum: 5, default: 1 },
    },
    required: ['label'],
    additionalProperties: false,
  };
  const packages = [
    {
      id: 'choice-extension',
      name: 'Choice Extension',
      main: choiceLogger('persist'),
      manifestOverrides: { sounds: ['sound-1'], soundSettings: schema },
    },
  ];
  const fetch = fetchForPackages(packages);
  const logs = [];
  const manager = managerFor(root, fetch, logs);
  const soundOne = { ...validSignal, soundId: 'sound-1', name: 'Sound One' };
  let restarted;
  let reinstallManager;
  try {
    await manager.start();
    assert.equal((await manager.install('choice-extension')).ok, true);
    assert.equal((await manager.enable('choice-extension')).ok, true);
    const saved = await manager.saveChoice('choice-extension', 'sound-1', { label: 'Kept', count: 2 });
    assert.equal(saved.ok, true);
    assert.deepEqual(saved.extension.choices, { 'sound-1': { label: 'Kept', count: 2 } });

    const disabled = await manager.disable('choice-extension');
    assert.equal(disabled.ok, true);
    assert.deepEqual(disabled.extension.choices, { 'sound-1': { label: 'Kept', count: 2 } });
    const whileOff = await manager.saveChoice('choice-extension', 'sound-1', { label: 'While off', count: 4 });
    assert.equal(whileOff.ok, true, 'choices can be changed while the extension is off');
    assert.deepEqual(whileOff.extension.choices, { 'sound-1': { label: 'While off', count: 4 } });
    assert.equal((await manager.enable('choice-extension')).ok, true);
    await captureLogs(async (consoleLines) => {
      const sent = await manager.emitSignal(soundOne);
      assert.deepEqual(sent, { ok: true, delivered: 1 });
      await waitForCondition(() => loggedChoiceEvents(consoleLines, 'persist').length === 1, 'the choice signal');
      assert.deepEqual(loggedChoiceEvents(consoleLines, 'persist')[0].choice, { label: 'While off', count: 4 });
    });

    await manager.shutdown();
    const offline = offlineFetch();
    restarted = managerFor(root, offline);
    await restarted.start();
    assert.deepEqual(offline.calls, [], 'restart needs no network');
    assert.deepEqual(restarted.listInstalled()[0].choices, {
      'sound-1': { label: 'While off', count: 4 },
    });
    await captureLogs(async (consoleLines) => {
      const sent = await restarted.emitSignal(soundOne);
      assert.deepEqual(sent, { ok: true, delivered: 1 });
      await waitForCondition(() => loggedChoiceEvents(consoleLines, 'persist').length === 1, 'the restarted signal');
      assert.deepEqual(loggedChoiceEvents(consoleLines, 'persist')[0].choice, { label: 'While off', count: 4 });
    });

    const removed = await restarted.removeExtension('choice-extension');
    assert.equal(removed.ok, true, removed.ok ? '' : removed.error.message);
    const afterRemove = readDiskState(root);
    assert.deepEqual(afterRemove.extensions, []);
    assert.deepEqual(afterRemove.choicesByExtensionId['choice-extension'], {
      'sound-1': { label: 'While off', count: 4 },
    });
    await restarted.shutdown();

    reinstallManager = managerFor(root, fetch);
    await reinstallManager.start();
    const reinstalled = await reinstallManager.install('choice-extension');
    assert.equal(reinstalled.ok, true, reinstalled.ok ? '' : reinstalled.error.message);
    assert.deepEqual(reinstalled.extension.choices, {
      'sound-1': { label: 'While off', count: 4 },
    });
    assert.equal((await reinstallManager.enable('choice-extension')).ok, true);
    await captureLogs(async (consoleLines) => {
      const sent = await reinstallManager.emitSignal(soundOne);
      assert.deepEqual(sent, { ok: true, delivered: 1 });
      await waitForCondition(() => loggedChoiceEvents(consoleLines, 'persist').length === 1, 'the reinstalled signal');
      assert.deepEqual(loggedChoiceEvents(consoleLines, 'persist')[0].choice, { label: 'While off', count: 4 });
    });
  } finally {
    if (reinstallManager) await reinstallManager.shutdown();
    if (restarted) await restarted.shutdown();
    await manager.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a failed choice save rolls back the record and top-level choices and keeps the disk state', async () => {
  const root = tempDir();
  const manager = managerFor(root, fetchFor(), []);
  const tempPath = `${extensionsFilePath(root)}.tmp`;
  try {
    await manager.start();
    assert.equal((await manager.install(testId)).ok, true);
    const first = { label: 'Before', loud: false, mode: 'short' };
    assert.equal((await manager.saveChoice(testId, 'sound-1', first)).ok, true);
    const before = readDiskState(root);

    fs.mkdirSync(tempPath);
    const failedSave = await manager.saveChoice(testId, 'sound-1', { label: 'After', loud: true, mode: 'long' });
    assert.equal(failedSave.ok, false);
    assert.equal(failedSave.error.code, 'INSTALL_FAILED');
    assert.equal(validateExtensionError(failedSave.error).ok, true);
    assert.match(failedSave.error.message, /Could not save the extension state/);
    assert.deepEqual(failedSave.extension.choices, { 'sound-1': first });
    assert.deepEqual(manager.listInstalled()[0].choices, { 'sound-1': first });
    assert.deepEqual(readExtensionsFile(extensionsFilePath(root)).choicesByExtensionId[testId], {
      'sound-1': first,
    });
    assert.deepEqual(readDiskState(root), before, 'a failed save leaves the file untouched');

    const failedClear = await manager.saveChoice(testId, 'sound-1', null);
    assert.equal(failedClear.ok, false);
    assert.equal(failedClear.error.code, 'INSTALL_FAILED');
    assert.deepEqual(failedClear.extension.choices, { 'sound-1': first });
    assert.deepEqual(manager.listInstalled()[0].choices, { 'sound-1': first });
    assert.deepEqual(readExtensionsFile(extensionsFilePath(root)).choicesByExtensionId[testId], {
      'sound-1': first,
    });
    assert.deepEqual(readDiskState(root), before);

    fs.rmSync(tempPath, { recursive: true, force: true });
    const retried = await manager.saveChoice(testId, 'sound-1', { label: 'After', loud: true, mode: 'long' });
    assert.equal(retried.ok, true, retried.ok ? '' : retried.error.message);
    assert.deepEqual(retried.extension.choices, {
      'sound-1': { label: 'After', loud: true, mode: 'long' },
    });
    assert.deepEqual(readDiskState(root).choicesByExtensionId[testId], {
      'sound-1': { label: 'After', loud: true, mode: 'long' },
    });
  } finally {
    fs.rmSync(tempPath, { recursive: true, force: true });
    await manager.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a ready extension keeps its valid last error through a state reload', () => {
  const error = {
    state: 'error',
    code: 'LOAD_FAILED',
    message: 'Extension "ready-extension" onSignal failed: boom',
    recoverable: true,
  };
  const file = normalizeExtensionsFile({
    version: 1,
    extensions: [
      { id: 'ready-extension', enabled: true, status: 'ready', error },
      { id: 'bad-last-error', enabled: true, status: 'ready', error: { state: 'error', code: 'LOAD_FAILED' } },
    ],
    choicesByExtensionId: {},
  });
  assert.equal(file.extensions[0].status, 'ready');
  assert.equal(file.extensions[0].enabled, true);
  assert.deepEqual(file.extensions[0].error, error);
  assert.equal(file.extensions[1].status, 'ready');
  assert.equal('error' in file.extensions[1], false);
});

test('a Test result for an extension removed while the test is pending has no stale extension', async () => {
  const root = tempDir();
  const fetch = fetchForPackages([
    {
      id: 'pending-extension',
      name: 'Pending Extension',
      main: 'export function onSignal() { return new Promise(() => {}); }\n',
    },
  ]);
  const manager = managerFor(root, fetch, [], { signalTimeoutMs: 1000 });
  try {
    await manager.start();
    assert.equal((await manager.install('pending-extension')).ok, true);
    const enabled = await manager.enable('pending-extension');
    assert.equal(enabled.ok, true, enabled.ok ? '' : enabled.error.message);

    const pending = manager.testSignal('pending-extension');
    const removed = await manager.removeExtension('pending-extension');
    assert.equal(removed.ok, true, removed.ok ? '' : removed.error.message);
    const late = await pending;
    assert.equal(late.ok, false);
    assert.equal(late.error.code, 'EXTENSION_NOT_FOUND');
    assert.match(late.error.message, /removed before the test finished/);
    assert.equal('extension' in late, false, 'no stale extension record is returned');
    assert.equal(manager.listInstalled().some((entry) => entry.id === 'pending-extension'), false);
  } finally {
    await manager.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('downloads stop early when the body exceeds the limit without Content-Length', async () => {
  let pulls = 0;
  let cancelled = false;
  const chunk = new Uint8Array(64 * 1024).fill(65);
  const stream = new ReadableStream({
    pull(controller) {
      pulls += 1;
      if (pulls > 32) {
        controller.close();
        return;
      }
      controller.enqueue(chunk);
    },
    cancel() {
      cancelled = true;
    },
  });
  const result = await fetchExtensionIndex(async () => new Response(stream, { status: 200 }));
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'INDEX_UNAVAILABLE');
  assert.match(result.error.message, /larger than 524288 bytes/);
  assert.equal(cancelled, true, 'the reader cancels as soon as the limit passes');
  assert.equal(pulls <= 10, true, `only a bounded number of chunks is read (${pulls})`);
});

test('signals require the sound.play trigger and Test carries the host-only test marker', async () => {
  const root = tempDir();
  const contextLogger = `
export function onSignal(signal, context) {
  console.log('[triggered] event ' + JSON.stringify({ signal, choice: context ? context.choice : 'missing', test: context ? context.test : 'missing' }));
  return true;
}
`;
  const packages = [
    { id: 'triggered-extension', name: 'Triggered Extension', main: contextLogger },
    {
      id: 'empty-trigger-extension',
      name: 'Empty Trigger Extension',
      main: "export function onSignal() { console.log('[empty-trigger] called'); return true; }\n",
      manifestOverrides: { triggers: [] },
    },
  ];
  const manager = managerFor(root, fetchForPackages(packages));
  const marker = '[triggered] event ';
  try {
    await manager.start();
    for (const id of ['triggered-extension', 'empty-trigger-extension']) {
      assert.equal((await manager.install(id)).ok, true);
      assert.equal((await manager.enable(id)).ok, true);
    }
    await captureLogs(async (lines) => {
      assert.deepEqual(await manager.emitSignal(validSignal), { ok: true, delivered: 1 });
      assert.equal(lines.some((line) => line.includes('[empty-trigger] called')), false, 'an empty triggers list gets no signal');
      const line = lines.find((entry) => entry.includes(marker));
      assert.ok(line);
      const event = JSON.parse(line.slice(line.indexOf(marker) + marker.length));
      assert.deepEqual(event.signal, validSignal);
      assert.equal(event.choice, null);
      assert.equal(event.test, false);

      const testResult = await manager.testSignal('triggered-extension');
      assert.equal(testResult.ok, true, testResult.ok ? '' : testResult.error.message);
      const testLine = lines.filter((entry) => entry.includes(marker)).pop();
      const testEvent = JSON.parse(testLine.slice(testLine.indexOf(marker) + marker.length));
      assert.equal(testEvent.signal.soundId, 'test');
      assert.equal(testEvent.signal.name, 'Test');
      assert.equal(testEvent.test, true, 'Test carries the host marker');
    });
    const triggered = manager.listInstalled().find((entry) => entry.id === 'triggered-extension');
    assert.equal(triggered.error, undefined);
    const emptyTest = await manager.testSignal('empty-trigger-extension');
    assert.equal(emptyTest.ok, false);
    assert.equal(emptyTest.error.code, 'INVALID_CONFIG');
    assert.match(emptyTest.error.message, /sound\.play trigger/);
    const empty = manager.listInstalled().find((entry) => entry.id === 'empty-trigger-extension');
    assert.equal(empty.status, 'ready');
    assert.equal(empty.error, undefined);
  } finally {
    await manager.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a failed onDisable during settings save turns the extension off and does not start a new instance', async () => {
  const root = tempDir();
  const main = `
globalThis.__sidetoneDisableSaveEnables = (globalThis.__sidetoneDisableSaveEnables ?? 0) + 1;
export function onEnable() {}
export function onDisable() { throw new Error('disable exploded'); }
export function onSignal() { return true; }
`;
  globalThis.__sidetoneDisableSaveEnables = 0;
  const zip = buildPackage({ main });
  const manager = managerFor(root, fetchFor({ index: indexForZip(zip), zip }));
  try {
    await manager.start();
    assert.equal((await manager.install(testId)).ok, true);
    assert.equal((await manager.enable(testId)).ok, true);
    const saved = await manager.saveSettings(testId, { label: 'Changed' });
    assert.equal(saved.ok, false);
    assert.equal(saved.error.code, 'LOAD_FAILED');
    assert.match(saved.error.message, /disable exploded/);
    assert.equal(saved.extension.enabled, false);
    assert.equal(saved.extension.status, 'error');
    assert.deepEqual(saved.extension.error, saved.error);
    assert.equal(saved.extension.settings.label, 'Changed');
    assert.equal(globalThis.__sidetoneDisableSaveEnables, 1, 'no new instance started while onDisable failed');
    const disk = readDiskState(root);
    assert.equal(disk.extensions[0].enabled, false);
    assert.equal(disk.extensions[0].status, 'error');
    assert.equal(disk.extensions[0].settings.label, 'Changed');
    assert.deepEqual(await manager.emitSignal(validSignal), { ok: true, delivered: 0 });
  } finally {
    delete globalThis.__sidetoneDisableSaveEnables;
    await manager.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a failed first install save removes the new folder and record', async () => {
  const root = tempDir();
  const manager = managerFor(root, fetchFor());
  const tempPath = `${extensionsFilePath(root)}.tmp`;
  try {
    await manager.start();
    fs.mkdirSync(tempPath);
    const failed = await manager.install(testId);
    assert.equal(failed.ok, false);
    assert.equal(failed.error.code, 'INSTALL_FAILED');
    assert.match(failed.error.message, /Could not save the extension state/);
    assert.deepEqual(manager.listInstalled(), []);
    const dir = extensionsDir(root);
    if (fs.existsSync(dir)) assert.deepEqual(fs.readdirSync(dir), [], 'the new folder is rolled back');
    fs.rmSync(tempPath, { recursive: true, force: true });
    const retried = await manager.install(testId);
    assert.equal(retried.ok, true, retried.ok ? '' : retried.error.message);
    assert.equal(manager.listInstalled().length, 1);
  } finally {
    fs.rmSync(tempPath, { recursive: true, force: true });
    await manager.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a failed reinstall save restores the old files, record and running host', async () => {
  const root = tempDir();
  const v1Main = "export function onEnable() {}\nexport function onSignal() { console.log('[install-tx] v1 signal'); return true; }\n";
  const v2Main = "export function onEnable() {}\nexport function onSignal() { console.log('[install-tx] v2 signal'); return true; }\n";
  const v1Zip = buildPackage({ main: v1Main });
  const v2Zip = buildPackage({ main: v2Main, manifestOverrides: { version: '0.2.0' } });
  const entryV1 = {
    ...testEntry,
    releaseTag: 'v0.1.0',
    asset: 'sidetone-test-extension-0.1.0.zip',
    sha256: sha256(v1Zip),
  };
  const entryV2 = {
    ...testEntry,
    releaseTag: 'v0.2.0',
    asset: 'sidetone-test-extension-0.2.0.zip',
    sha256: sha256(v2Zip),
  };
  const assets = new Map([
    [extensionAssetUrl(entryV1), v1Zip],
    [extensionAssetUrl(entryV2), v2Zip],
  ]);
  let current = entryV1;
  const fetchImpl = async (url) => {
    const target = String(url);
    if (target === EXTENSION_INDEX_URL) {
      return jsonResponse({ schemaVersion: 1, extensions: [current] });
    }
    const zip = assets.get(target);
    if (zip) return new Response(zip, { status: 200 });
    return new Response('not found', { status: 404 });
  };
  const manager = managerFor(root, fetchImpl);
  const tempPath = `${extensionsFilePath(root)}.tmp`;
  try {
    await manager.start();
    assert.equal((await manager.install(testId)).ok, true);
    assert.equal((await manager.enable(testId)).ok, true);
    assert.equal(fs.readFileSync(path.join(extensionsDir(root), testId, 'main.mjs'), 'utf8'), v1Main);

    current = entryV2;
    fs.mkdirSync(tempPath);
    const before = readDiskState(root);
    const failed = await manager.install(testId);
    assert.equal(failed.ok, false);
    assert.equal(failed.error.code, 'INSTALL_FAILED');
    assert.match(failed.error.message, /Could not save the extension state/);
    assert.equal(
      fs.readFileSync(path.join(extensionsDir(root), testId, 'main.mjs'), 'utf8'),
      v1Main,
      'old files are restored after a failed state save',
    );
    const after = manager.listInstalled();
    assert.deepEqual(after, before.extensions, 'old record is restored');
    assert.equal(after[0].enabled, true);
    assert.equal(after[0].status, 'ready');
    assert.deepEqual(fs.readdirSync(extensionsDir(root)), [testId], 'no backup or staging folder is left');
    assert.deepEqual(readDiskState(root), before, 'the state file is untouched');
    await captureLogs(async (lines) => {
      assert.deepEqual(await manager.emitSignal(validSignal), { ok: true, delivered: 1 });
      await waitForCondition(() => lines.some((line) => line.includes('[install-tx] v1 signal')), 'the old host signal');
    });

    fs.rmSync(tempPath, { recursive: true, force: true });
    const retried = await manager.install(testId);
    assert.equal(retried.ok, true, retried.ok ? '' : retried.error.message);
    assert.equal(retried.extension.version, '0.2.0');
    assert.equal(retried.extension.enabled, true, 'the retry keeps the extension on');
    assert.equal(retried.extension.status, 'ready');
    assert.equal(fs.readFileSync(path.join(extensionsDir(root), testId, 'main.mjs'), 'utf8'), v2Main);
    assert.deepEqual(fs.readdirSync(extensionsDir(root)), [testId], 'no backup folder is left after success');
    await captureLogs(async (lines) => {
      assert.deepEqual(await manager.emitSignal(validSignal), { ok: true, delivered: 1 });
      await waitForCondition(() => lines.some((line) => line.includes('[install-tx] v2 signal')), 'the new host signal');
    });
  } finally {
    fs.rmSync(tempPath, { recursive: true, force: true });
    await manager.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('an in-place update keeps an enabled extension on and runs the new version, while an off extension stays off', async () => {
  const root = tempDir();
  const logs = [];
  const fetchImpl = updateFetchFor([
    {
      id: 'update-on-extension',
      name: 'Update On Extension',
      versions: [
        {
          version: '0.1.0',
          main:
            "export function onEnable() { console.log('[update-on] enable 0.1.0'); }\n" +
            "export function onDisable() { console.log('[update-on] disable 0.1.0'); }\n" +
            "export function onSignal() { return { result: 'old' }; }\n",
        },
        {
          version: '0.2.0',
          main:
            "export function onEnable() { console.log('[update-on] enable 0.2.0'); }\n" +
            "export function onDisable() { console.log('[update-on] disable 0.2.0'); }\n" +
            "export function onSignal() { return { result: 'new' }; }\n",
        },
      ],
    },
    {
      id: 'update-off-extension',
      name: 'Update Off Extension',
      versions: [
        {
          version: '0.1.0',
          main: "export function onEnable() { console.log('[update-off] enable 0.1.0'); }\nexport function onSignal() { return true; }\n",
        },
        {
          version: '0.2.0',
          main: "export function onEnable() { console.log('[update-off] enable 0.2.0'); }\nexport function onSignal() { return true; }\n",
        },
      ],
    },
  ]);
  const manager = managerFor(root, fetchImpl, logs);
  try {
    await manager.start();
    assert.equal((await manager.install('update-on-extension')).ok, true);
    assert.equal((await manager.install('update-off-extension')).ok, true);
    const enabled = await manager.enable('update-on-extension');
    assert.equal(enabled.ok, true);
    const tested = await manager.testSignal('update-on-extension');
    assert.equal(tested.ok, true);
    const lastActivity = manager.listInstalled().find((entry) => entry.id === 'update-on-extension').lastActivity;
    assert.equal(lastActivity.detail, 'old');

    fetchImpl.setVersion('update-on-extension', '0.2.0');
    fetchImpl.setVersion('update-off-extension', '0.2.0');
    const captured = await captureLogs(async (lines) => {
      const [onResult, offResult] = await Promise.all([
        manager.install('update-on-extension'),
        manager.install('update-off-extension'),
      ]);
      return { onResult, offResult, lines };
    });
    const { onResult, offResult } = captured.result;
    assert.equal(onResult.ok, true, onResult.ok ? '' : onResult.error.message);
    assert.equal(onResult.extension.version, '0.2.0');
    assert.equal(onResult.extension.enabled, true);
    assert.equal(onResult.extension.status, 'ready');
    assert.equal('error' in onResult.extension, false);
    assert.deepEqual(onResult.extension.lastActivity, lastActivity);
    assert.equal(offResult.ok, true, offResult.ok ? '' : offResult.error.message);
    assert.equal(offResult.extension.version, '0.2.0');
    assert.equal(offResult.extension.enabled, false);
    assert.equal(offResult.extension.status, 'off');
    const consoleLines = captured.logs;
    const stoppedAt = consoleLines.findIndex((line) => line.includes('[update-on] disable 0.1.0'));
    const startedAt = consoleLines.findIndex((line) => line.includes('[update-on] enable 0.2.0'));
    assert.ok(stoppedAt >= 0, 'the old version is stopped');
    assert.ok(startedAt > stoppedAt, 'the new version starts right after the old one stops');
    assert.equal(
      consoleLines.some((line) => line.includes('[update-off] enable 0.2.0')),
      false,
      'an extension that was off is never started',
    );

    const onRecord = manager.listInstalled().find((entry) => entry.id === 'update-on-extension');
    const offRecord = manager.listInstalled().find((entry) => entry.id === 'update-off-extension');
    assert.equal(onRecord.enabled, true);
    assert.equal(onRecord.status, 'ready');
    assert.equal(offRecord.enabled, false);
    assert.equal(offRecord.status, 'off');
    const disk = readDiskState(root);
    assert.equal(disk.extensions.find((entry) => entry.id === 'update-on-extension').enabled, true);
    assert.equal(disk.extensions.find((entry) => entry.id === 'update-on-extension').version, '0.2.0');
    assert.equal(disk.extensions.find((entry) => entry.id === 'update-off-extension').enabled, false);
    assert.equal(disk.extensions.find((entry) => entry.id === 'update-off-extension').version, '0.2.0');
    assert.deepEqual(
      fs.readdirSync(extensionsDir(root)).sort(),
      ['update-off-extension', 'update-on-extension'],
      'no staging or backup folder is left',
    );

    assert.deepEqual(await manager.emitSignal(validSignal), { ok: true, delivered: 1 });
    const retested = await manager.testSignal('update-on-extension');
    assert.equal(retested.ok, true);
    assert.equal(retested.extension.lastActivity.detail, 'new', 'the new version handles signals');
    const offTest = await manager.testSignal('update-off-extension');
    assert.equal(offTest.ok, false, 'an off extension stays inactive');
  } finally {
    await manager.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('an update whose new version cannot start shows a clear error and restores the old version running', async () => {
  const root = tempDir();
  const id = 'update-rollback-extension';
  const logs = [];
  const shared = {
    settings: {
      type: 'object',
      properties: { note: { type: 'string', default: 'kept' } },
      additionalProperties: false,
    },
    soundSettings: {
      type: 'object',
      properties: { label: { type: 'string', default: 'hello' } },
      additionalProperties: false,
    },
    secrets: [{ name: 'token', title: 'Token' }],
  };
  const fetchImpl = updateFetchFor([
    {
      id,
      name: 'Update Rollback Extension',
      versions: [
        {
          version: '0.1.0',
          main:
            "export function onEnable(context) { context.log('enabled 0.1.0'); }\n" +
            "export function onDisable() { console.log('[rollback] disable 0.1.0'); }\n" +
            "export function onSignal() { return { result: 'old-ok' }; }\n",
          manifestOverrides: shared,
        },
        {
          version: '0.2.0',
          main:
            "export function onEnable() { throw new Error('new version exploded'); }\n" +
            'export function onSignal() { return true; }\n',
          manifestOverrides: shared,
        },
      ],
    },
  ]);
  const fake = fakeSecretCipher();
  const manager = managerFor(root, fetchImpl, logs, { secretCipher: fake.cipher });
  try {
    await manager.start();
    assert.equal((await manager.install(id)).ok, true);
    assert.equal((await manager.saveSettings(id, { note: 'custom' })).ok, true);
    assert.equal((await manager.saveSecret(id, 'token', 'secret-value')).ok, true);
    assert.equal((await manager.saveChoice(id, 'sound-1', { label: 'chosen' })).ok, true);
    const enabled = await manager.enable(id);
    assert.equal(enabled.ok, true);
    const initialTest = await manager.testSignal(id);
    assert.equal(initialTest.ok, true);
    assert.equal(initialTest.extension.lastActivity.detail, 'old-ok');
    const before = manager.listInstalled()[0];

    fetchImpl.setVersion(id, '0.2.0');
    const failed = await manager.install(id);
    assert.equal(failed.ok, false);
    assert.equal(failed.error.code, 'LOAD_FAILED');
    assert.match(failed.error.message, /version 0\.2\.0 could not start after the update/);
    assert.match(failed.error.message, /new version exploded/);
    assert.match(failed.error.message, /rolled back to version 0\.1\.0/);
    assert.match(failed.error.message, /previous version is running again/);
    assert.equal(validateExtensionError(failed.error).ok, true);
    assert.ok(failed.extension);
    assert.equal(failed.extension.version, '0.1.0');
    assert.equal(failed.extension.enabled, true);
    assert.equal(failed.extension.status, 'ready');
    assert.equal('error' in failed.extension, false);
    assert.deepEqual(failed.extension.settings, before.settings);
    assert.deepEqual(failed.extension.choices, before.choices);
    assert.deepEqual(failed.extension.lastActivity, before.lastActivity);

    const installed = manager.listInstalled()[0];
    assert.equal(installed.version, '0.1.0');
    assert.equal(installed.enabled, true);
    assert.equal(installed.status, 'ready');
    assert.deepEqual(installed.settings, { note: 'custom' });
    assert.deepEqual(installed.choices, { 'sound-1': { label: 'chosen' } });
    const manifestOnDisk = JSON.parse(
      fs.readFileSync(path.join(extensionsDir(root), id, 'sidetone-extension.json'), 'utf8'),
    );
    assert.equal(manifestOnDisk.version, '0.1.0');
    assert.deepEqual(fs.readdirSync(extensionsDir(root)), [id], 'no staging or backup folder is left');
    const disk = readDiskState(root);
    assert.equal(disk.extensions[0].version, '0.1.0');
    assert.equal(disk.extensions[0].enabled, true);
    assert.equal(disk.extensions[0].status, 'ready');
    const details = await manager.getDetails(id);
    assert.equal(details.ok, true);
    assert.equal(details.secrets[0].configured, true);
    const stored = JSON.parse(fs.readFileSync(extensionSecretsFilePath(root), 'utf8')).extensions[id].token;
    assert.equal(fake.cipher.decrypt(Buffer.from(stored.value, 'base64')), 'secret-value');
    const retested = await manager.testSignal(id);
    assert.equal(retested.ok, true);
    assert.equal(
      retested.extension.lastActivity.detail,
      'old-ok',
      'the restored old host handles signals again',
    );
    assert.equal(
      logs.some((line) => line.includes('[extensions] enable ' + id + ' failed')),
      true,
    );
  } finally {
    await manager.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('when the old version also cannot start again, the update error names both failures and marks Error/off', async () => {
  const root = tempDir();
  const id = 'update-double-fail-extension';
  const fetchImpl = updateFetchFor([
    {
      id,
      name: 'Update Double Fail Extension',
      versions: [
        {
          version: '0.1.0',
          main:
            "export function onEnable() { if (globalThis.__sidetoneOldUpdateFails) throw new Error('old version also broke'); }\n" +
            'export function onSignal() { return true; }\n',
        },
        {
          version: '0.2.0',
          main:
            "export function onEnable() { throw new Error('new version broke'); }\n" +
            'export function onSignal() { return true; }\n',
        },
      ],
    },
  ]);
  const manager = managerFor(root, fetchImpl);
  try {
    await manager.start();
    assert.equal((await manager.install(id)).ok, true);
    assert.equal((await manager.enable(id)).ok, true);
    fetchImpl.setVersion(id, '0.2.0');
    globalThis.__sidetoneOldUpdateFails = true;
    let failed;
    try {
      failed = await manager.install(id);
    } finally {
      delete globalThis.__sidetoneOldUpdateFails;
    }
    assert.equal(failed.ok, false);
    assert.match(failed.error.message, /version 0\.2\.0 could not start after the update/);
    assert.match(failed.error.message, /new version broke/);
    assert.match(failed.error.message, /rolled back to version 0\.1\.0, but that version could not start again/);
    assert.match(failed.error.message, /old version also broke/);
    assert.equal(validateExtensionError(failed.error).ok, true);
    assert.ok(failed.extension);
    assert.equal(failed.extension.version, '0.1.0');
    assert.equal(failed.extension.enabled, false);
    assert.equal(failed.extension.status, 'error');
    assert.deepEqual(failed.extension.error, failed.error);
    const installed = manager.listInstalled()[0];
    assert.equal(installed.version, '0.1.0');
    assert.equal(installed.enabled, false);
    assert.equal(installed.status, 'error');
    assert.deepEqual(installed.error, failed.error);
    const disk = readDiskState(root);
    assert.equal(disk.extensions[0].version, '0.1.0');
    assert.equal(disk.extensions[0].enabled, false);
    assert.equal(disk.extensions[0].status, 'error');
    assert.deepEqual(disk.extensions[0].error, failed.error);
    assert.deepEqual(await manager.emitSignal(validSignal), { ok: true, delivered: 0 });
  } finally {
    delete globalThis.__sidetoneOldUpdateFails;
    await manager.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('an update whose new version reports needs_setup stays on with Needs setup and gets no signals', async () => {
  const root = tempDir();
  const id = 'update-needs-setup-extension';
  const fetchImpl = updateFetchFor([
    {
      id,
      name: 'Update Needs Setup Extension',
      versions: [
        {
          version: '0.1.0',
          main: "export function onEnable() {}\nexport function onSignal() { return true; }\n",
        },
        {
          version: '0.2.0',
          main:
            "export function onEnable() { return { status: 'needs_setup' }; }\n" +
            "export function onSignal() { return true; }\n",
        },
      ],
    },
  ]);
  const manager = managerFor(root, fetchImpl);
  try {
    await manager.start();
    assert.equal((await manager.install(id)).ok, true);
    assert.equal((await manager.enable(id)).ok, true);
    fetchImpl.setVersion(id, '0.2.0');
    const updated = await manager.install(id);
    assert.equal(updated.ok, true, updated.ok ? '' : updated.error.message);
    assert.equal(updated.extension.version, '0.2.0');
    assert.equal(updated.extension.enabled, true, 'the extension that was on stays on');
    assert.equal(updated.extension.status, 'needs_setup');
    assert.equal('error' in updated.extension, false);
    const record = manager.listInstalled()[0];
    assert.equal(record.version, '0.2.0');
    assert.equal(record.enabled, true);
    assert.equal(record.status, 'needs_setup');
    const disk = readDiskState(root);
    assert.equal(disk.extensions[0].version, '0.2.0');
    assert.equal(disk.extensions[0].enabled, true);
    assert.equal(disk.extensions[0].status, 'needs_setup');
    assert.deepEqual(await manager.emitSignal(validSignal), { ok: true, delivered: 0 });
  } finally {
    await manager.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('an update whose rollback is incomplete keeps the rollback failure detail in the error', async () => {
  const root = tempDir();
  const id = 'update-rollback-incomplete-extension';
  const destination = path.join(extensionsDir(root), id);
  const fetchImpl = updateFetchFor([
    {
      id,
      name: 'Update Rollback Incomplete Extension',
      versions: [
        {
          version: '0.1.0',
          main: "export function onEnable() {}\nexport function onSignal() { return true; }\n",
        },
        {
          version: '0.2.0',
          main:
            "export function onEnable() { throw new Error('new version exploded'); }\n" +
            'export function onSignal() { return true; }\n',
        },
      ],
    },
  ]);
  const manager = managerFor(root, fetchImpl, [], {
    rollbackFs: {
      remove: async (target) => {
        if (target === destination) throw new Error('file is in use');
        await fs.promises.rm(target, { recursive: true, force: true });
      },
    },
  });
  try {
    await manager.start();
    assert.equal((await manager.install(id)).ok, true);
    assert.equal((await manager.enable(id)).ok, true);
    fetchImpl.setVersion(id, '0.2.0');
    const failed = await manager.install(id);
    assert.equal(failed.ok, false);
    assert.match(failed.error.message, /version 0\.2\.0 could not start after the update/);
    assert.match(failed.error.message, /new version exploded/);
    assert.match(
      failed.error.message,
      /Rollback incomplete: could not remove the new files \(file is in use\); the previous files are kept as \.old-/,
    );
    assert.match(failed.error.message, /previous version 0\.1\.0 could not start again/);
    assert.equal(validateExtensionError(failed.error).ok, true);
    assert.ok(failed.extension);
    assert.equal(failed.extension.version, '0.1.0');
    assert.equal(failed.extension.enabled, false);
    assert.equal(failed.extension.status, 'error');
    assert.deepEqual(failed.extension.error, failed.error);
    const disk = readDiskState(root);
    assert.equal(disk.extensions[0].version, '0.1.0');
    assert.equal(disk.extensions[0].enabled, false);
    assert.equal(disk.extensions[0].status, 'error');
    assert.equal(
      fs.readdirSync(extensionsDir(root)).filter((name) => name.startsWith('.old-')).length,
      1,
      'the backup folder stays when the rollback is incomplete',
    );
  } finally {
    await manager.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a rollback failure during reinstall is reported and keeps the old backup', async () => {
  const root = tempDir();
  const extensionsRoot = path.join(root, 'extensions');
  const destination = path.join(extensionsRoot, testId);
  fs.mkdirSync(destination, { recursive: true });
  fs.writeFileSync(path.join(destination, 'old.txt'), 'old');
  const zip = buildPackage({ main: 'export function onEnable() {}\n' });
  const entry = { ...testEntry, sha256: sha256(zip) };
  const commitError = {
    state: 'error',
    code: 'INSTALL_FAILED',
    message: 'Could not save the extension state.',
    recoverable: true,
  };
  try {
    const failedRemove = await installExtensionPackage({
      zip,
      entry,
      extensionsRoot,
      commit: () => commitError,
      rollbackFs: {
        remove: async (target) => {
          if (target === destination) throw new Error('file is in use');
          await fs.promises.rm(target, { recursive: true, force: true });
        },
      },
    });
    assert.equal(failedRemove.ok, false);
    assert.equal(failedRemove.error.code, 'INSTALL_FAILED');
    assert.match(failedRemove.error.message, /Could not save the extension state\./);
    assert.match(
      failedRemove.error.message,
      /Rollback incomplete: could not remove the new files \(file is in use\)/,
    );
    assert.match(failedRemove.error.message, /the previous files are kept as \.old-/);
    assert.equal(fs.existsSync(destination), true, 'the new files remain after a failed remove');
    const keptRemove = fs.readdirSync(extensionsRoot).filter((name) => name.startsWith('.old-'));
    assert.equal(keptRemove.length, 1, 'the old copy is not deleted after a failed rollback');
    assert.equal(fs.readFileSync(path.join(extensionsRoot, keptRemove[0], 'old.txt'), 'utf8'), 'old');
    assert.equal(
      fs.readdirSync(extensionsRoot).some((name) => name.startsWith('.staging-')),
      false,
      'staging is still cleaned',
    );

    fs.rmSync(destination, { recursive: true, force: true });
    fs.renameSync(path.join(extensionsRoot, keptRemove[0]), destination);
    const failedRename = await installExtensionPackage({
      zip,
      entry,
      extensionsRoot,
      commit: () => commitError,
      rollbackFs: {
        rename: async () => {
          throw new Error('restore denied');
        },
      },
    });
    assert.equal(failedRename.ok, false);
    assert.match(
      failedRename.error.message,
      /could not restore the previous files \(restore denied\); the backup is kept as \.old-/,
    );
    assert.equal(fs.existsSync(destination), false, 'the new files were removed before restore failed');
    const keptRename = fs.readdirSync(extensionsRoot).filter((name) => name.startsWith('.old-'));
    assert.equal(keptRename.length, 1);
    assert.equal(fs.readFileSync(path.join(extensionsRoot, keptRename[0], 'old.txt'), 'utf8'), 'old');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('extension secrets use the host store, are read-only, reload active extensions and never leak', async () => {
  const root = tempDir();
  const declarations = [
    { name: 'obs.password', title: 'OBS WebSocket password', description: 'Used to log in to OBS WebSocket.' },
    { name: 'obs.username', title: 'OBS username' },
  ];
  const main = `
const read = async (context) => {
  const api = context.secrets;
  let password;
  let username;
  let undeclared = null;
  let invalid = null;
  try { password = await api.get('obs.password'); } catch (err) { password = 'ERR:' + err.code; }
  try { username = await api.get('obs.username'); } catch (err) { username = 'ERR:' + err.code; }
  try { await api.get('other.secret'); } catch (err) { undeclared = err.code; }
  try { await api.get('Bad_Name'); } catch (err) { invalid = err.code; }
  return { password, username, undeclared, invalid, frozen: Object.isFrozen(api), keys: Object.keys(api).sort() };
};
export async function onEnable(context) {
  const seen = await read(context);
  console.log('[secret-ext] enable ' + JSON.stringify(seen));
  return seen.password === null ? { status: 'needs_setup' } : undefined;
}
export async function onSignal(signal, context) {
  console.log('[secret-ext] signal ' + JSON.stringify({ username: await context.secrets.get('obs.username'), test: context.test }));
  return true;
}
`;
  const packages = [
    { id: 'secret-extension', name: 'Secret Extension', main, manifestOverrides: { secrets: declarations } },
  ];
  const fake = fakeSecretCipher();
  const managerLogs = [];
  const manager = managerFor(root, fetchForPackages(packages), managerLogs, { secretCipher: fake.cipher });
  const errors = [];
  const originalError = console.error;
  console.error = (...args) => errors.push(args.map(String).join(' '));
  try {
    await manager.start();
    assert.equal((await manager.install('secret-extension')).ok, true);
    const initial = await manager.getDetails('secret-extension');
    assert.equal(initial.ok, true);
    assert.equal(initial.secureStorageAvailable, true);
    assert.deepEqual(
      initial.secrets,
      declarations.map((entry) => ({ ...entry, description: entry.description ?? '', configured: false, unreadable: false })),
    );
    assert.equal(JSON.stringify(initial).includes('obs-secret'), false);

    for (const [name, value, pattern] of [
      ['obs.password', '', /must not be empty/],
      ['obs.password', 'x'.repeat(4097), /longer than 4096/],
      ['other.secret', 'x', /not declared/],
    ]) {
      const bad = await manager.saveSecret('secret-extension', name, value);
      assert.equal(bad.ok, false);
      assert.equal(bad.error.code, 'INVALID_CONFIG');
      assert.equal(bad.secretChanged, false);
      assert.match(bad.error.message, pattern);
    }
    assert.equal(fs.existsSync(extensionSecretsFilePath(root)), false, 'a rejected save writes nothing');

    const secret = '  obs-secret, 1  ';
    await captureLogs(async (lines) => {
      const enabled = await manager.enable('secret-extension');
      assert.equal(enabled.ok, true, enabled.ok ? '' : enabled.error.message);
      assert.equal(enabled.extension.status, 'needs_setup');
      const line = lines.find((entry) => entry.startsWith('[secret-ext] enable '));
      const seen = JSON.parse(line.slice('[secret-ext] enable '.length));
      assert.equal(seen.password, null);
      assert.equal(seen.username, null);
      assert.equal(seen.undeclared, 'INVALID_CONFIG');
      assert.equal(seen.invalid, 'INVALID_CONFIG');
      assert.equal(seen.frozen, true);
      assert.deepEqual(seen.keys, ['get']);
    });

    await captureLogs(async (lines) => {
      const saved = await manager.saveSecret('secret-extension', 'obs.password', secret);
      assert.equal(saved.ok, true, saved.ok ? '' : saved.error.message);
      assert.equal(saved.secret.configured, true);
      assert.equal(saved.extension.status, 'ready');
      const line = lines.filter((entry) => entry.startsWith('[secret-ext] enable ')).pop();
      assert.equal(JSON.parse(line.slice('[secret-ext] enable '.length)).password, secret);
    });
    const file = extensionSecretsFilePath(root);
    const fileText = fs.readFileSync(file, 'utf8');
    assert.equal(fileText.includes('obs-secret'), false, 'the secrets file has no plaintext');
    assert.equal(
      JSON.parse(fileText).extensions['secret-extension']['obs.password'].scheme,
      EXTENSION_SECRET_SCHEME,
    );
    assert.equal(JSON.stringify(readDiskState(root)).includes('obs-secret'), false);
    assert.equal(managerLogs.join('\n').includes('obs-secret'), false);
    assert.equal(errors.join('\n').includes('obs-secret'), false);

    await captureLogs(async (lines) => {
      const saved = await manager.saveSecret('secret-extension', 'obs.username', 'obs-user');
      assert.equal(saved.ok, true);
      assert.equal(saved.secret.configured, true);
      const line = lines.filter((entry) => entry.startsWith('[secret-ext] enable ')).pop();
      const seen = JSON.parse(line.slice('[secret-ext] enable '.length));
      assert.equal(seen.password, secret);
      assert.equal(seen.username, 'obs-user');
    });

    await captureLogs(async (lines) => {
      assert.deepEqual(await manager.emitSignal(validSignal), { ok: true, delivered: 1 });
      await waitForCondition(() => lines.some((line) => line.startsWith('[secret-ext] signal ')), 'the secret signal');
      const line = lines.find((entry) => entry.startsWith('[secret-ext] signal '));
      assert.deepEqual(JSON.parse(line.slice('[secret-ext] signal '.length)), {
        username: 'obs-user',
        test: false,
      });
    });

    const afterSave = await manager.getDetails('secret-extension');
    assert.deepEqual(
      afterSave.secrets.map((entry) => [entry.name, entry.configured, entry.unreadable]),
      [
        ['obs.password', true, false],
        ['obs.username', true, false],
      ],
    );
    assert.equal(JSON.stringify(afterSave).includes('obs-secret'), false);
    assert.equal(JSON.stringify(afterSave).includes('obs-user'), false);

    await captureLogs(async (lines) => {
      const cleared = await manager.clearSecret('secret-extension', 'obs.password');
      assert.equal(cleared.ok, true);
      assert.equal(cleared.secret.configured, false);
      assert.equal(cleared.extension.status, 'needs_setup');
      const line = lines.filter((entry) => entry.startsWith('[secret-ext] enable ')).pop();
      assert.equal(JSON.parse(line.slice('[secret-ext] enable '.length)).password, null);
    });
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).extensions['secret-extension']['obs.password'], undefined);

    assert.equal((await manager.disable('secret-extension')).ok, true);
    await captureLogs(async (lines) => {
      const saved = await manager.saveSecret('secret-extension', 'obs.password', 'off-secret');
      assert.equal(saved.ok, true);
      assert.equal(saved.extension.enabled, false);
      assert.equal(lines.some((line) => line.startsWith('[secret-ext] enable ')), false, 'saving while off does not load the module');
    });
    await captureLogs(async (lines) => {
      assert.equal((await manager.enable('secret-extension')).ok, true);
      const line = lines.find((entry) => entry.startsWith('[secret-ext] enable '));
      assert.equal(JSON.parse(line.slice('[secret-ext] enable '.length)).password, 'off-secret');
    });

    assert.equal((await manager.removeExtension('secret-extension')).ok, true);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).extensions['secret-extension'], undefined);
    assert.equal(manager.listInstalled().length, 0);
  } finally {
    console.error = originalError;
    await manager.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('secret storage reports unavailable storage, unreadable entries and recovery after a save', async () => {
  const root = tempDir();
  const declarations = [{ name: 'obs.password', title: 'OBS WebSocket password' }];
  const main = `
export async function onEnable(context) {
  const value = await context.secrets.get('obs.password');
  console.log('[secret-unavailable] enable ' + JSON.stringify(value));
  return value === null ? { status: 'needs_setup' } : undefined;
}
export function onSignal() { return true; }
`;
  const packages = [
    {
      id: 'secret-unavailable-extension',
      name: 'Secret Unavailable Extension',
      main,
      manifestOverrides: { secrets: declarations },
    },
  ];
  const fake = fakeSecretCipher();
  const managerLogs = [];
  const manager = managerFor(root, fetchForPackages(packages), managerLogs, { secretCipher: fake.cipher });
  const file = extensionSecretsFilePath(root);
  try {
    await manager.start();
    assert.equal((await manager.install('secret-unavailable-extension')).ok, true);
    fake.setAvailable(false);
    let details = await manager.getDetails('secret-unavailable-extension');
    assert.equal(details.secureStorageAvailable, false);
    assert.equal(details.secrets[0].configured, false);
    assert.equal(details.secrets[0].unreadable, false);
    let result = await manager.saveSecret('secret-unavailable-extension', 'obs.password', 'pw');
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'SECRET_STORE_UNAVAILABLE');
    assert.equal(result.secretChanged, false);
    assert.equal(fs.existsSync(file), false, 'no plaintext fallback file is created');
    assert.equal((await manager.clearSecret('secret-unavailable-extension', 'obs.password')).ok, true);
    fake.setAvailable(true);

    await captureLogs(async (lines) => {
      const saved = await manager.saveSecret('secret-unavailable-extension', 'obs.password', 'right');
      assert.equal(saved.ok, true);
      const enabled = await manager.enable('secret-unavailable-extension');
      assert.equal(enabled.ok, true);
      assert.equal(enabled.extension.status, 'ready');
      const line = lines.find((entry) => entry.startsWith('[secret-unavailable] enable '));
      assert.equal(line, '[secret-unavailable] enable "right"');
    });

    fake.setFailDecrypt(true);
    assert.equal((await manager.disable('secret-unavailable-extension')).ok, true);
    await captureLogs(async (lines) => {
      const enabled = await manager.enable('secret-unavailable-extension');
      assert.equal(enabled.ok, true);
      assert.equal(enabled.extension.status, 'needs_setup');
      const line = lines.find((entry) => entry.startsWith('[secret-unavailable] enable '));
      assert.equal(line, '[secret-unavailable] enable null');
    });
    details = await manager.getDetails('secret-unavailable-extension');
    assert.equal(details.secrets[0].configured, true);
    assert.equal(details.secrets[0].unreadable, true);
    const decryptCalls = fake.state.decryptCalls;
    await manager.getDetails('secret-unavailable-extension');
    assert.equal(fake.state.decryptCalls, decryptCalls, 'details never decrypts values');
    assert.ok(
      managerLogs.some((line) => line.includes('could not decrypt secret "obs.password"')),
      'the decrypt failure is reported',
    );
    assert.equal(managerLogs.join('\n').includes('right'), false);
    assert.equal(fs.readFileSync(file, 'utf8').includes('right'), false, 'the ciphertext is kept');

    fake.setFailDecrypt(false);
    await captureLogs(async (lines) => {
      const saved = await manager.saveSecret('secret-unavailable-extension', 'obs.password', 'new');
      assert.equal(saved.ok, true, saved.ok ? '' : saved.error.message);
      assert.equal(saved.secret.configured, true);
      assert.equal(saved.secret.unreadable, false);
      assert.equal(saved.extension.status, 'ready');
      const line = lines.find((entry) => entry.startsWith('[secret-unavailable] enable '));
      assert.equal(line, '[secret-unavailable] enable "new"');
    });
    assert.equal((await manager.getDetails('secret-unavailable-extension')).secrets[0].unreadable, false);
  } finally {
    await manager.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('an extension update prunes undeclared secrets, restores them on failure and Remove retries secret cleanup', async () => {
  const root = tempDir();
  const id = 'secret-update-extension';
  const declarations = [
    { name: 'obs.password', title: 'OBS password' },
    { name: 'obs.username', title: 'OBS username' },
  ];
  const main = 'export function onEnable() {}\n';
  const makeZip = (version, secrets) =>
    buildPackage({
      manifestOverrides: { id, name: 'Secret Update Extension', version, secrets },
      main,
    });
  const v1Zip = makeZip('0.1.0', declarations);
  const v2Zip = makeZip('0.2.0', [declarations[0]]);
  const makeEntry = (version, zip) => ({
    ...baseTestEntry,
    id,
    name: 'Secret Update Extension',
    description: fixtureManifest.description,
    releaseTag: `v${version}`,
    asset: `${id}-${version}.zip`,
    sha256: sha256(zip),
  });
  const v1Entry = makeEntry('0.1.0', v1Zip);
  const v2Entry = makeEntry('0.2.0', v2Zip);
  let current = v1Entry;
  const assets = new Map([
    [extensionAssetUrl(v1Entry), v1Zip],
    [extensionAssetUrl(v2Entry), v2Zip],
  ]);
  const fetchImpl = async (url) => {
    const target = String(url);
    if (target === EXTENSION_INDEX_URL) return jsonResponse({ schemaVersion: 1, extensions: [current] });
    const zip = assets.get(target);
    if (zip) return new Response(zip, { status: 200 });
    return new Response('not found', { status: 404 });
  };
  const fake = fakeSecretCipher();
  const manager = managerFor(root, fetchImpl, [], { secretCipher: fake.cipher });
  const file = extensionSecretsFilePath(root);
  const secretsTemp = `${file}.tmp`;
  const stateTemp = `${extensionsFilePath(root)}.tmp`;
  const manifestFile = path.join(extensionsDir(root), id, 'sidetone-extension.json');
  try {
    await manager.start();
    assert.equal((await manager.install(id)).ok, true);
    assert.equal((await manager.saveSecret(id, 'obs.password', 'pw-one')).ok, true);
    assert.equal((await manager.saveSecret(id, 'obs.username', 'user-one')).ok, true);
    let entries = JSON.parse(fs.readFileSync(file, 'utf8')).extensions[id];
    assert.deepEqual(Object.keys(entries).sort(), ['obs.password', 'obs.username']);

    current = v2Entry;
    fs.mkdirSync(secretsTemp);
    let failed = await manager.install(id);
    assert.equal(failed.ok, false);
    assert.equal(failed.error.code, 'INSTALL_FAILED');
    assert.match(failed.error.message, /Could not update the secrets/);
    assert.equal(manager.listInstalled()[0].version, '0.1.0');
    assert.equal(JSON.parse(fs.readFileSync(manifestFile, 'utf8')).version, '0.1.0');
    entries = JSON.parse(fs.readFileSync(file, 'utf8')).extensions[id];
    assert.deepEqual(Object.keys(entries).sort(), ['obs.password', 'obs.username']);
    assert.equal((await manager.getDetails(id)).secrets[1].configured, true);
    fs.rmSync(secretsTemp, { recursive: true, force: true });

    fs.mkdirSync(stateTemp);
    failed = await manager.install(id);
    assert.equal(failed.ok, false);
    assert.equal(failed.error.code, 'INSTALL_FAILED');
    assert.match(failed.error.message, /Could not save the extension state/);
    assert.equal(manager.listInstalled()[0].version, '0.1.0');
    assert.equal(JSON.parse(fs.readFileSync(manifestFile, 'utf8')).version, '0.1.0');
    entries = JSON.parse(fs.readFileSync(file, 'utf8')).extensions[id];
    assert.deepEqual(Object.keys(entries).sort(), ['obs.password', 'obs.username'], 'a failed update restores pruned secrets');
    assert.equal((await manager.getDetails(id)).secrets[1].configured, true);
    fs.rmSync(stateTemp, { recursive: true, force: true });

    const updated = await manager.install(id);
    assert.equal(updated.ok, true, updated.ok ? '' : updated.error.message);
    assert.equal(updated.extension.version, '0.2.0');
    entries = JSON.parse(fs.readFileSync(file, 'utf8')).extensions[id];
    assert.deepEqual(Object.keys(entries), ['obs.password']);
    const details = await manager.getDetails(id);
    assert.deepEqual(details.secrets.map((entry) => [entry.name, entry.configured]), [['obs.password', true]]);

    fs.mkdirSync(secretsTemp);
    failed = await manager.removeExtension(id);
    assert.equal(failed.ok, false);
    assert.equal(failed.error.code, 'INSTALL_FAILED');
    assert.match(failed.error.message, /Could not remove the secrets/);
    assert.equal(fs.existsSync(path.join(extensionsDir(root), id)), false, 'the files are already gone');
    const failedRecord = manager.listInstalled()[0];
    assert.equal(failedRecord.enabled, false);
    assert.equal(failedRecord.status, 'error');
    assert.equal(
      JSON.parse(fs.readFileSync(file, 'utf8')).extensions[id]['obs.password'].scheme,
      EXTENSION_SECRET_SCHEME,
      'the secrets stay until Clear or a Remove retry',
    );
    fs.rmSync(secretsTemp, { recursive: true, force: true });
    const retried = await manager.removeExtension(id);
    assert.equal(retried.ok, true, retried.ok ? '' : retried.error.message);
    assert.equal(manager.listInstalled().length, 0);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).extensions[id], undefined);

    assert.equal((await manager.install(id)).ok, true);
    const fresh = await manager.getDetails(id);
    assert.equal(fresh.secrets[0].configured, false, 'a fresh install after removal starts with no secrets');
  } finally {
    fs.rmSync(secretsTemp, { recursive: true, force: true });
    fs.rmSync(stateTemp, { recursive: true, force: true });
    await manager.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a secret save whose reload fails returns secretChanged and stores the error', async () => {
  const root = tempDir();
  const id = 'secret-reload-fail-extension';
  const main = `
export async function onEnable(context) {
  const value = await context.secrets.get('obs.password');
  if (value === 'wrong') {
    const error = new Error('OBS refused the password.');
    error.code = 'OBS_AUTH_FAILED';
    throw error;
  }
  return value === null ? { status: 'needs_setup' } : undefined;
}
export function onSignal() { return true; }
`;
  const packages = [
    {
      id,
      name: 'Secret Reload Fail Extension',
      main,
      manifestOverrides: { secrets: [{ name: 'obs.password', title: 'OBS password' }] },
    },
  ];
  const fake = fakeSecretCipher();
  const manager = managerFor(root, fetchForPackages(packages), [], { secretCipher: fake.cipher });
  try {
    await manager.start();
    assert.equal((await manager.install(id)).ok, true);
    const enabled = await manager.enable(id);
    assert.equal(enabled.ok, true);
    assert.equal(enabled.extension.status, 'needs_setup');

    const saved = await manager.saveSecret(id, 'obs.password', 'wrong');
    assert.equal(saved.ok, false);
    assert.equal(saved.error.code, 'OBS_AUTH_FAILED');
    assert.match(saved.error.message, /OBS refused the password/);
    assert.equal(saved.secretChanged, true);
    assert.equal(saved.secret.configured, true);
    assert.equal(saved.extension.enabled, false);
    assert.equal(saved.extension.status, 'error');
    assert.equal(saved.extension.error.code, 'OBS_AUTH_FAILED');
    const disk = readDiskState(root);
    assert.equal(disk.extensions[0].enabled, false);
    assert.equal(disk.extensions[0].status, 'error');
    assert.equal(disk.extensions[0].error.code, 'OBS_AUTH_FAILED');
    const details = await manager.getDetails(id);
    assert.equal(details.secrets[0].configured, true);
    assert.equal(details.secrets[0].unreadable, false);
    assert.deepEqual(await manager.emitSignal(validSignal), { ok: true, delivered: 0 });
  } finally {
    await manager.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a damaged secrets file adds one startup warning and keeps the extension usable', async () => {
  const root = tempDir();
  const file = extensionSecretsFilePath(root);
  fs.writeFileSync(file, '{broken', 'utf8');
  const fake = fakeSecretCipher();
  const packages = [
    {
      id: 'secret-damaged-extension',
      name: 'Secret Damaged Extension',
      main: 'export function onEnable() {}\n',
      manifestOverrides: { secrets: [{ name: 'obs.password', title: 'OBS password' }] },
    },
  ];
  const manager = managerFor(root, fetchForPackages(packages), [], { secretCipher: fake.cipher });
  try {
    await manager.start();
    assert.match(
      manager.storeWarning() ?? '',
      /extension secrets file is not valid JSON.*copy is kept as extension-secrets\.json\.corrupt-/,
    );
    const backups = fs.readdirSync(root).filter((name) => name.startsWith('extension-secrets.json.corrupt-'));
    assert.equal(backups.length, 1);
    assert.equal(fs.readFileSync(path.join(root, backups[0]), 'utf8'), '{broken');
    assert.equal((await manager.install('secret-damaged-extension')).ok, true);
    const saved = await manager.saveSecret('secret-damaged-extension', 'obs.password', 'after');
    assert.equal(saved.ok, true, saved.ok ? '' : saved.error.message);
    assert.equal(fs.readFileSync(file, 'utf8').includes('after'), false);
  } finally {
    await manager.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
test('last activity and the context.log ring buffer are saved, shown, cleared by Clear data and removed', async () => {
  const root = tempDir();
  const main = `
export function onEnable(context) {
  context.log('boot ' + context.version);
}
export function onSignal(signal, context) {
  if (signal.soundId === 'skip') return false;
  if (signal.soundId === 'delayed') {
    context.log('delayed start');
    return new Promise((resolve) =>
      setTimeout(() => {
        context.log('delayed done');
        resolve({ result: 'late' });
      }, 400),
    );
  }
  if (signal.soundId === 'boom') throw new Error('boom failed');
  if (signal.soundId === 'spam') {
    for (let i = 0; i < 60; i += 1) context.log('spam ' + i);
    return { result: 'spam done' };
  }
  if (context.test) return { result: 'test ok' };
  context.log('signal ' + signal.soundId);
  return { result: 'sent, 200' };
}
`;
  const packages = [
    {
      id: 'activity-extension',
      name: 'Activity Extension',
      main,
      manifestOverrides: { secrets: [{ name: 'api.token', title: 'API token' }] },
    },
  ];
  const fake = fakeSecretCipher();
  const manager = managerFor(root, fetchForPackages(packages), [], { secretCipher: fake.cipher });
  let second;
  try {
    await manager.start();
    assert.equal((await manager.install('activity-extension')).ok, true);
    assert.equal((await manager.enable('activity-extension')).ok, true);
    assert.deepEqual(manager.getLog('activity-extension'), { ok: true, lines: ['boot 0.1.0'] });

    assert.equal((await manager.saveSettings('activity-extension', { label: 'Kept' })).ok, true);
    assert.equal(
      (await manager.saveChoice('activity-extension', 'abc123', { label: 'Saved', loud: true, mode: 'long' })).ok,
      true,
    );
    assert.equal((await manager.saveSecret('activity-extension', 'api.token', 'api-secret-value')).ok, true);

    assert.deepEqual(manager.clearLog('activity-extension'), { ok: true });
    assert.deepEqual(manager.getLog('activity-extension'), { ok: true, lines: [] });

    const before = Date.now();
    assert.deepEqual(await manager.emitSignal(validSignal), { ok: true, delivered: 1 });
    await waitForCondition(() => manager.listInstalled()[0].lastActivity?.ok === true, 'last activity success');
    const first = manager.listInstalled()[0].lastActivity;
    assert.equal(first.detail, 'sent, 200');
    assert.ok(Date.parse(first.at) >= before && Date.parse(first.at) <= Date.now());
    assert.deepEqual(manager.getLog('activity-extension'), { ok: true, lines: ['signal abc123'] });

    const savedActivity = { ...manager.listInstalled()[0].lastActivity };
    assert.deepEqual(
      await manager.emitSignal({ ...validSignal, soundId: 'skip' }),
      { ok: true, delivered: 1 },
    );
    assert.deepEqual(
      manager.listInstalled()[0].lastActivity,
      savedActivity,
      'returning false keeps the last real activity',
    );

    const tested = await manager.testSignal('activity-extension');
    assert.equal(tested.ok, true);
    assert.equal(tested.extension.lastActivity.detail, 'test ok');

    await manager.emitSignal({ ...validSignal, soundId: 'boom' });
    await waitForCondition(() => manager.listInstalled()[0].lastActivity?.ok === false, 'last activity failure');
    assert.equal(manager.listInstalled()[0].lastActivity.code, 'LOAD_FAILED');
    assert.equal(manager.listInstalled()[0].error.code, 'LOAD_FAILED');
    const disk = readDiskState(root);
    assert.equal(disk.extensions[0].lastActivity.ok, false);
    assert.equal(disk.extensions[0].lastActivity.code, 'LOAD_FAILED');

    assert.equal((await manager.emitSignal({ ...validSignal, soundId: 'spam' })).ok, true);
    await waitForCondition(
      () => manager.getLog('activity-extension').lines.includes('spam 59'),
      'spam log lines',
    );
    const spamLines = manager.getLog('activity-extension').lines;
    assert.equal(spamLines.length, 50);
    assert.equal(spamLines[0], 'spam 10');
    assert.equal(spamLines[spamLines.length - 1], 'spam 59');
    await waitForCondition(() => manager.listInstalled()[0].lastActivity?.detail === 'spam done', 'spam activity');

    await manager.shutdown();
    second = managerFor(root, fetchForPackages(packages), [], { secretCipher: fake.cipher });
    await second.start();
    const restored = second.listInstalled()[0];
    assert.equal(restored.lastActivity.ok, true);
    assert.equal(restored.lastActivity.detail, 'spam done');
    assert.deepEqual(
      second.getLog('activity-extension'),
      { ok: true, lines: ['boot 0.1.0'] },
      'the old log buffer is gone; the fresh enable logs once',
    );

    const dataFolder = path.join(extensionDataDir(root), 'activity-extension');
    fs.writeFileSync(path.join(dataFolder, 'note.txt'), 'bye');
    assert.deepEqual(
      await second.emitSignal({ ...validSignal, soundId: 'delayed' }),
      { ok: true, delivered: 1 },
    );
    await waitForCondition(
      () => second.getLog('activity-extension').lines.includes('delayed start'),
      'delayed signal to start',
    );
    const cleared = await second.clearData('activity-extension');
    assert.equal(cleared.ok, true, cleared.ok ? '' : cleared.error.message);
    assert.equal(cleared.extension.lastActivity, undefined);
    assert.deepEqual(cleared.extension.choices, {});
    assert.equal(cleared.extension.settings.label, 'Kept');
    assert.equal(cleared.extension.enabled, true);
    assert.equal(cleared.extension.status, 'ready');
    assert.equal(fs.existsSync(path.join(dataFolder, 'note.txt')), false);
    assert.equal(fs.readdirSync(dataFolder).length, 0, 'the active extension gets a clean data folder');
    assert.equal(
      Object.prototype.hasOwnProperty.call(readDiskState(root).choicesByExtensionId, 'activity-extension'),
      false,
    );
    const details = await second.getDetails('activity-extension');
    assert.equal(details.secrets[0].configured, true);
    assert.equal(fs.readFileSync(extensionSecretsFilePath(root), 'utf8').includes('api-secret-value'), false);
    await waitForCondition(
      () => second.getLog('activity-extension').lines.includes('delayed done'),
      'the delayed signal to finish',
    );
    await delay(20);
    assert.equal(
      second.listInstalled()[0].lastActivity,
      undefined,
      'a late async signal does not refill the cleared last activity',
    );

    fs.writeFileSync(path.join(dataFolder, 'again.txt'), 'x');
    assert.equal((await second.disable('activity-extension')).ok, true);
    const clearedOff = await second.clearData('activity-extension');
    assert.equal(clearedOff.ok, true);
    assert.equal(clearedOff.extension.enabled, false);
    assert.equal(fs.existsSync(dataFolder), false, 'an inactive extension data folder stays removed');
    assert.equal(readDiskState(root).extensions[0].settings.label, 'Kept');

    assert.equal(second.getLog('activity-extension').ok, true);
    assert.equal((await second.removeExtension('activity-extension')).ok, true);
    const goneLog = second.getLog('activity-extension');
    assert.equal(goneLog.ok, false);
    assert.equal(goneLog.error.code, 'EXTENSION_NOT_FOUND');
    assert.deepEqual(second.listInstalled(), []);
  } finally {
    await manager.shutdown();
    if (second) await second.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
test('an in-place update migrates a setting with migrateFrom into encrypted storage', async () => {
  const root = tempDir();
  const oldSettings = {
    type: 'object',
    properties: {
      headerName: { type: 'string', default: 'X-Auth' },
      headerValue: { type: 'string', default: '' },
    },
    additionalProperties: false,
  };
  const newSettings = {
    type: 'object',
    properties: { headerName: { type: 'string', default: 'X-Auth' } },
    additionalProperties: false,
  };
  const oldMain = 'export function onEnable() {}\nexport function onSignal() { return true; }\n';
  const newMain = `export async function onEnable(context) {
  context.log('token ' + JSON.stringify(await context.secrets.get('header.value')));
}
export function onSignal() { return { result: 'sent, 200' }; }
`;
  const oldZip = buildPackage({
    manifestOverrides: {
      id: 'migrate-extension',
      name: 'Migrate Extension',
      version: '0.1.0',
      settings: oldSettings,
    },
    main: oldMain,
  });
  const newZip = buildPackage({
    manifestOverrides: {
      id: 'migrate-extension',
      name: 'Migrate Extension',
      version: '0.2.0',
      settings: newSettings,
      secrets: [{ name: 'header.value', title: 'Header value', migrateFrom: 'headerValue' }],
    },
    main: newMain,
  });
  const entryFor = (zip, version) => ({
    ...baseTestEntry,
    id: 'migrate-extension',
    name: 'Migrate Extension',
    releaseTag: `v${version}`,
    asset: `migrate-extension-${version}.zip`,
    sha256: sha256(zip),
  });
  let current = { entry: entryFor(oldZip, '0.1.0'), zip: oldZip };
  const fetchImpl = async (url) => {
    const target = String(url);
    if (target === EXTENSION_INDEX_URL) return jsonResponse({ schemaVersion: 1, extensions: [current.entry] });
    if (target === extensionAssetUrl(current.entry)) return new Response(current.zip, { status: 200 });
    return new Response('not found', { status: 404 });
  };
  const fake = fakeSecretCipher();
  const manager = managerFor(root, fetchImpl, [], { secretCipher: fake.cipher });
  try {
    await manager.start();
    assert.equal((await manager.install('migrate-extension')).ok, true);
    const saved = await manager.saveSettings('migrate-extension', {
      headerName: 'X-Token',
      headerValue: 'plain-secret',
    });
    assert.equal(saved.ok, true, saved.ok ? '' : saved.error.message);
    assert.equal(saved.extension.settings.headerValue, 'plain-secret');
    assert.equal(fs.existsSync(extensionSecretsFilePath(root)), false);

    current = { entry: entryFor(newZip, '0.2.0'), zip: newZip };
    const updated = await manager.install('migrate-extension');
    assert.equal(updated.ok, true, updated.ok ? '' : updated.error.message);
    assert.equal(updated.extension.version, '0.2.0');
    assert.equal(updated.extension.enabled, false);
    assert.deepEqual(updated.extension.settings, { headerName: 'X-Token' });
    assert.equal(fs.readFileSync(extensionsFilePath(root), 'utf8').includes('plain-secret'), false);
    const rawSecrets = fs.readFileSync(extensionSecretsFilePath(root), 'utf8');
    assert.equal(rawSecrets.includes('plain-secret'), false);
    const disk = JSON.parse(rawSecrets);
    const stored = disk.extensions['migrate-extension']['header.value'];
    assert.equal(stored.scheme, EXTENSION_SECRET_SCHEME);
    assert.equal(fake.cipher.decrypt(Buffer.from(stored.value, 'base64')), 'plain-secret');
    const details = await manager.getDetails('migrate-extension');
    assert.equal(details.secrets[0].configured, true);
    assert.equal(details.secrets[0].unreadable, false);

    const enabled = await manager.enable('migrate-extension');
    assert.equal(enabled.ok, true, enabled.ok ? '' : enabled.error.message);
    assert.deepEqual(manager.getLog('migrate-extension'), { ok: true, lines: ['token "plain-secret"'] });
  } finally {
    await manager.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
test('a failed secret migration refuses the update and keeps the old version running', async () => {
  const root = tempDir();
  const oldSettings = {
    type: 'object',
    properties: {
      headerName: { type: 'string', default: 'X-Auth' },
      headerValue: { type: 'string', default: '' },
    },
    additionalProperties: false,
  };
  const newSettings = {
    type: 'object',
    properties: { headerName: { type: 'string', default: 'X-Auth' } },
    additionalProperties: false,
  };
  const oldMain = 'export function onEnable() {}\nexport function onSignal() { return true; }\n';
  const newMain = 'export function onEnable() {}\nexport function onSignal() { return true; }\n';
  const oldZip = buildPackage({
    manifestOverrides: {
      id: 'migrate-fail-extension',
      name: 'Migrate Fail Extension',
      version: '0.1.0',
      settings: oldSettings,
    },
    main: oldMain,
  });
  const newZip = buildPackage({
    manifestOverrides: {
      id: 'migrate-fail-extension',
      name: 'Migrate Fail Extension',
      version: '0.2.0',
      settings: newSettings,
      secrets: [{ name: 'header.value', title: 'Header value', migrateFrom: 'headerValue' }],
    },
    main: newMain,
  });
  const entryFor = (zip, version) => ({
    ...baseTestEntry,
    id: 'migrate-fail-extension',
    name: 'Migrate Fail Extension',
    releaseTag: `v${version}`,
    asset: `migrate-fail-extension-${version}.zip`,
    sha256: sha256(zip),
  });
  let current = { entry: entryFor(oldZip, '0.1.0'), zip: oldZip };
  const fetchImpl = async (url) => {
    const target = String(url);
    if (target === EXTENSION_INDEX_URL) return jsonResponse({ schemaVersion: 1, extensions: [current.entry] });
    if (target === extensionAssetUrl(current.entry)) return new Response(current.zip, { status: 200 });
    return new Response('not found', { status: 404 });
  };
  const fake = fakeSecretCipher();
  const manager = managerFor(root, fetchImpl, [], { secretCipher: fake.cipher });
  try {
    await manager.start();
    assert.equal((await manager.install('migrate-fail-extension')).ok, true);
    const saved = await manager.saveSettings('migrate-fail-extension', {
      headerName: 'X-Token',
      headerValue: 'plain-secret',
    });
    assert.equal(saved.ok, true);
    const enabled = await manager.enable('migrate-fail-extension');
    assert.equal(enabled.ok, true);

    fake.setAvailable(false);
    current = { entry: entryFor(newZip, '0.2.0'), zip: newZip };
    const updated = await manager.install('migrate-fail-extension');
    assert.equal(updated.ok, false);
    assert.equal(updated.error.code, 'SECRET_STORE_UNAVAILABLE');

    const installed = manager.listInstalled()[0];
    assert.equal(installed.version, '0.1.0');
    assert.equal(installed.enabled, true);
    assert.equal(installed.status, 'ready');
    assert.equal(installed.settings.headerValue, 'plain-secret');
    const disk = readDiskState(root);
    assert.equal(disk.extensions[0].version, '0.1.0');
    assert.equal(disk.extensions[0].enabled, true);
    assert.equal(disk.extensions[0].settings.headerValue, 'plain-secret');
    const manifestOnDisk = JSON.parse(
      fs.readFileSync(path.join(extensionsDir(root), 'migrate-fail-extension', 'sidetone-extension.json'), 'utf8'),
    );
    assert.equal(manifestOnDisk.version, '0.1.0');
    assert.deepEqual(await manager.emitSignal(validSignal), { ok: true, delivered: 1 });
  } finally {
    await manager.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('manifest panel field, sandboxed panel file and panel relay work through the manager', async () => {
  const root = tempDir();
  const panelHtml = '<!doctype html><html><body><button id="go">Go</button></body></html>';
  const main = [
    'export async function onEnable(context) {',
    "  context.log('enabled line');",
    "  context.log('secret is ' + (await context.secrets.get('token')));",
    '}',
    'export async function onPanelMessage(message, context) {',
    "  console.log('[panel] got ' + JSON.stringify(message));",
    "  if (message.type === 'set') await context.setSecret('token', message.payload.value);",
    "  if (message.type === 'clear') await context.deleteSecret('token');",
    "  const token = await context.secrets.get('token').catch(() => null);",
    "  const sent = context.post({ type: 'reply', payload: { echo: message, token, legacy: await context.getSecret('token') } });",
    "  console.log('[panel] posted ' + sent);",
    '}',
  ].join('\n');
  const panelZip = buildPackage({
    manifestOverrides: {
      panel: 'panel.html',
      secrets: [{ name: 'token', title: 'Token' }],
    },
    main,
    extraFiles: [{ name: 'panel.html', data: Buffer.from(panelHtml) }],
  });

  assert.equal(validateExtensionManifest({ ...fixtureManifest, panel: 'panel.html' }).ok, true);
  assert.equal(validateExtensionManifest({ ...fixtureManifest, panel: '../panel.html' }).ok, false);
  assert.equal(validateExtensionManifest({ ...fixtureManifest, panel: 'panel.txt' }).ok, false);
  await expectInstallFailure({
    zip: buildPackage({ manifestOverrides: { panel: 'panel.html' } }),
    code: 'INVALID_PACKAGE',
    message: /panel file "panel.html" is missing/,
  });
  await expectInstallFailure({
    zip: buildPackage({
      manifestOverrides: { panel: 'panel.html' },
      extraFiles: [{ name: 'panel.html', data: Buffer.alloc(EXTENSION_PANEL_MAX_BYTES + 1, 0x61) }],
    }),
    code: 'INVALID_PACKAGE',
    message: /panel file "panel.html" is larger than 512 KB/,
  });

  const panelSink = [];
  const manager = managerFor(
    root,
    fetchFor({ index: indexForZip(panelZip), zip: panelZip }),
    [],
    {
      secretCipher: fakeSecretCipher().cipher,
      sendPanelMessage: (id, message) => panelSink.push({ id, message }),
    },
  );
  try {
    await manager.start();
    const installed = await manager.install(testId);
    assert.equal(installed.ok, true, installed.ok ? '' : installed.error.message);
    const savedSecret = await manager.saveSecret(testId, 'token', 's3cret');
    assert.equal(savedSecret.ok, true, savedSecret.ok ? '' : savedSecret.error.message);
    const enabled = await manager.enable(testId);
    assert.equal(enabled.ok, true, enabled.ok ? '' : enabled.error.message);

    const details = await manager.getDetails(testId);
    assert.equal(details.ok, true, details.ok ? '' : details.error.message);
    assert.equal(details.manifest.panel, 'panel.html');
    assert.equal(details.secrets.find((entry) => entry.name === 'token')?.configured, true);
    assert.equal(await manager.panelHtml(testId), panelHtml);
    assert.equal(await manager.panelHtml('missing-extension'), null);
    const rawSecrets = fs.readFileSync(extensionSecretsFilePath(root), 'utf8');
    assert.equal(rawSecrets.includes('s3cret'), false, 'the secret file never stores plain text');
    assert.match(rawSecrets, /"scheme": "safeStorage-v1"/);
    const logs = manager.getLog(testId);
    assert.equal(logs.ok, true);
    assert.deepEqual(logs.lines, ['enabled line', 'secret is s3cret']);

    const { result: closed, logs: closedLines } = await captureLogs(() =>
      manager.sendPanelMessage(testId, { type: 'ping', payload: { n: 1 } }),
    );
    assert.equal(closed.ok, true);
    assert.deepEqual(panelSink, [], 'no panel is open yet');
    assert.equal(closedLines.includes('[panel] posted false'), true);

    manager.setPanelOpen(testId, true);
    const { result: sent, logs: panelLines } = await captureLogs(() =>
      manager.sendPanelMessage(testId, { type: 'ping', payload: { n: 1 } }),
    );
    assert.equal(sent.ok, true);
    assert.deepEqual(panelSink, [
      {
        id: testId,
        message: {
          type: 'reply',
          payload: { echo: { type: 'ping', payload: { n: 1 } }, token: 's3cret', legacy: 's3cret' },
        },
      },
    ]);
    const gotLine = panelLines.find((line) => line.startsWith('[panel] got '));
    assert.ok(gotLine, 'onPanelMessage received the message');
    assert.deepEqual(JSON.parse(gotLine.slice('[panel] got '.length)), { type: 'ping', payload: { n: 1 } });
    assert.equal(panelLines.includes('[panel] posted true'), true);

    assert.equal((await manager.sendPanelMessage(testId, { type: 'set', payload: { value: 'changed' } })).ok, true);
    let afterSet = await manager.getDetails(testId);
    assert.equal(afterSet.ok, true);
    assert.equal(afterSet.secrets.find((entry) => entry.name === 'token')?.configured, true);
    assert.equal((await manager.sendPanelMessage(testId, { type: 'clear' })).ok, true);
    afterSet = await manager.getDetails(testId);
    assert.equal(afterSet.ok, true);
    assert.equal(afterSet.secrets.find((entry) => entry.name === 'token')?.configured, false);

    const bad = await manager.sendPanelMessage(testId, { type: '', extra: 1 });
    assert.equal(bad.ok, false);
    assert.equal(bad.error.code, 'INVALID_CONFIG');
    const huge = await manager.sendPanelMessage(testId, {
      type: 'big',
      payload: { text: 'x'.repeat(EXTENSION_PANEL_MESSAGE_MAX_BYTES) },
    });
    assert.equal(huge.ok, false);
    assert.equal(huge.error.code, 'INVALID_CONFIG');
    assert.equal(validateExtensionPanelMessage({ type: 'ok', payload: { a: 1 } }).ok, true);
    assert.equal(validateExtensionPanelMessage({ type: 'ok', extra: true }).ok, false);

    manager.setPanelOpen(testId, false);
    const sentBeforeClose = panelSink.length;
    const { logs: closedAgainLines } = await captureLogs(() =>
      manager.sendPanelMessage(testId, { type: 'ping', payload: { n: 1 } }),
    );
    assert.equal(closedAgainLines.includes('[panel] posted false'), true);
    assert.equal(panelSink.length, sentBeforeClose, 'a closed panel does not receive a message');

    const removed = await manager.removeExtension(testId);
    assert.equal(removed.ok, true, removed.ok ? '' : removed.error.message);
    assert.equal(await manager.panelHtml(testId), null);
  } finally {
    await manager.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('the panel protocol serves only the fixed panel URL with a strict CSP', async () => {
  const panelHtml = '<!doctype html><html><body>panel</body></html>';
  const ok = await extensionPanelResponse('sidetone-panel://sidetone-test-extension/panel.html', async () => panelHtml);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('content-type'), 'text/html; charset=utf-8');
  assert.equal(ok.headers.get('content-security-policy'), EXTENSION_PANEL_CSP);
  assert.match(EXTENSION_PANEL_CSP, /default-src 'none'/);
  assert.equal(await ok.text(), panelHtml);
  assert.equal(
    (await extensionPanelResponse('sidetone-panel://sidetone-test-extension/other.html', async () => panelHtml)).status,
    404,
  );
  assert.equal(
    (await extensionPanelResponse('sidetone-panel://Bad_Id/panel.html', async () => panelHtml)).status,
    404,
  );
  assert.equal(
    (await extensionPanelResponse('sidetone-panel://sidetone-test-extension/panel.html?x=1', async () => panelHtml)).status,
    404,
  );
  assert.equal(
    (await extensionPanelResponse('sidetone-panel://missing-extension/panel.html', async () => null)).status,
    404,
  );
});

test('the built page CSP allows the panel frame and subframe navigation and permissions are limited', () => {
  const html = fs.readFileSync(fileURLToPath(new URL('../dist/renderer/index.html', import.meta.url)), 'utf8');
  const csp = html.match(/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/);
  assert.ok(csp, 'the built page has a CSP meta tag');
  assert.match(csp[1], /(?:^|;\s*)default-src 'self'/);
  assert.match(csp[1], /(?:^|;\s*)frame-src sidetone-panel:(?:;|$)/);

  assert.equal(isAllowedPanelFrameNavigation('about:blank', 'sidetone-panel://demo/panel.html'), true);
  assert.equal(
    isAllowedPanelFrameNavigation('sidetone-panel://demo/panel.html', 'sidetone-panel://demo/panel.html'),
    true,
    'a panel may reload its own URL',
  );
  assert.equal(
    isAllowedPanelFrameNavigation('sidetone-panel://demo/panel.html', 'sidetone-panel://other/panel.html'),
    false,
    'a panel cannot load another extension panel',
  );
  assert.equal(isAllowedPanelFrameNavigation('sidetone-panel://demo/panel.html', 'https://example.com/'), false);
  assert.equal(isAllowedPanelFrameNavigation('sidetone-panel://demo/panel.html', 'file:///etc/passwd'), false);
  assert.equal(
    isAllowedPanelFrameNavigation('sidetone-panel://demo/panel.html', 'sidetone-panel://demo/panel.html?x=1'),
    false,
  );
  assert.equal(
    isAllowedPanelFrameNavigation('sidetone-panel://demo/panel.html', 'sidetone-panel://demo/panel.html#hash'),
    false,
  );
  assert.equal(isAllowedPanelFrameNavigation('sidetone-panel://demo/panel.html', 'sidetone-panel://Bad_Id/panel.html'), false);
  assert.equal(isAllowedPanelFrameNavigation('chrome-error://chromewebdata/', 'sidetone-panel://demo/panel.html'), false);
  assert.equal(isAllowedPanelFrameNavigation('about:blank', 'not a url'), false);

  assert.equal(
    isAllowedAppPermission({ permission: 'media', isMainFrame: true, requestingUrl: 'app://soundboard/index.html' }),
    true,
  );
  assert.equal(
    isAllowedAppPermission({ permission: 'media', isMainFrame: true, requestingOrigin: 'app://soundboard' }),
    true,
  );
  assert.equal(
    isAllowedAppPermission({ permission: 'media', requestingOrigin: 'app://soundboard' }),
    false,
    'a request without the main frame flag never gets a permission',
  );
  assert.equal(
    isAllowedAppPermission({ permission: 'media', isMainFrame: false, requestingUrl: 'app://soundboard/index.html' }),
    false,
    'a subframe never gets a permission',
  );
  assert.equal(
    isAllowedAppPermission({ permission: 'media', isMainFrame: true, requestingUrl: 'sidetone-panel://demo/panel.html' }),
    false,
  );
  assert.equal(isAllowedAppPermission({ permission: 'media', requestingOrigin: 'null' }), false);
  assert.equal(isAllowedAppPermission({ permission: 'media', isMainFrame: true, requestingUrl: '' }), false);
  assert.equal(
    isAllowedAppPermission({ permission: 'geolocation', isMainFrame: true, requestingUrl: 'app://soundboard/index.html' }),
    false,
  );
});

test('the Test signal uses the saved choice of the selected sound', async () => {
  const root = tempDir();
  const soundSettings = {
    type: 'object',
    properties: { action: { type: 'string', title: 'Action' } },
    required: ['action'],
    additionalProperties: false,
  };
  const main = [
    'export function onSignal(signal, context) {',
    "  console.log('[pick] event ' + JSON.stringify({ soundId: signal.soundId, test: context.test, choice: context.choice }));",
    '}',
  ].join('\n');
  const manager = managerFor(
    root,
    fetchForPackages([
      {
        id: 'choice-extension',
        name: 'Choice Extension',
        main,
        manifestOverrides: { soundSettings, sounds: ['sound-1'] },
      },
    ]),
  );
  try {
    await manager.start();
    assert.equal((await manager.install('choice-extension')).ok, true);
    assert.equal((await manager.enable('choice-extension')).ok, true);
    const saved = await manager.saveChoice('choice-extension', 'sound-1', { action: 'you-died' });
    assert.equal(saved.ok, true, saved.ok ? '' : saved.error.message);

    const { result: withSound, logs: soundLines } = await captureLogs(() =>
      manager.testSignal('choice-extension', 'sound-1'),
    );
    assert.equal(withSound.ok, true);
    const events = soundLines
      .filter((line) => line.startsWith('[pick] event '))
      .map((line) => JSON.parse(line.slice('[pick] event '.length)));
    assert.deepEqual(events, [{ soundId: 'test', test: true, choice: { action: 'you-died' } }]);

    const { result: plain, logs: plainLines } = await captureLogs(() => manager.testSignal('choice-extension'));
    assert.equal(plain.ok, true);
    const plainEvent = plainLines.find((line) => line.startsWith('[pick] event '));
    assert.deepEqual(JSON.parse(plainEvent.slice('[pick] event '.length)), {
      soundId: 'test',
      test: true,
      choice: null,
    });

    const notAllowed = await manager.testSignal('choice-extension', 'sound-2');
    assert.equal(notAllowed.ok, false);
    assert.equal(notAllowed.error.code, 'INVALID_CONFIG');
    const badId = await manager.testSignal('choice-extension', 'bad id');
    assert.equal(badId.ok, false);
    assert.equal(badId.error.code, 'INVALID_CONFIG');
  } finally {
    await manager.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('panel secret helpers are serialized, revoked after disable or remove, and panel errors use the right label', async () => {
  const root = tempDir();
  const id = 'panel-secret-extension';
  const sent = [];
  const main = [
    'async function call(context, label, fn) {',
    '  try { context.log(label + " " + JSON.stringify({ ok: true, value: await fn() })); }',
    '  catch (e) { context.log(label + " " + JSON.stringify({ ok: false, code: e && e.code || null, message: e && e.message })); }',
    '}',
    'export async function onPanelMessage(message, context) {',
    '  globalThis.__panelSecretContext = context;',
    '  if (message.type === "helpers") {',
    '    await call(context, "get-undeclared", () => context.getSecret("nope"));',
    '    await call(context, "set-undeclared", () => context.setSecret("nope", "x"));',
    '    await call(context, "delete-undeclared", () => context.deleteSecret("nope"));',
    '    await call(context, "get-declared-unset", () => context.getSecret("token"));',
    '    await call(context, "post-closed", () => context.post({ type: "out" }));',
    '  }',
    '  if (message.type === "post") context.log("post " + context.post({ type: "reply" }));',
    '  if (message.type === "write-two") {',
    '    await Promise.all([context.setSecret("token", "A"), context.setSecret("other", "B")]);',
    '    context.log("values " + JSON.stringify([await context.getSecret("token"), await context.getSecret("other")]));',
    '  }',
    '  if (message.type === "read-token") await call(context, "read-token", () => context.getSecret("token"));',
    '  if (message.type === "clear-token") await context.deleteSecret("token");',
    '  if (message.type === "late") {',
    '    await new Promise((r) => setTimeout(r, 60));',
    '    try { await context.setSecret("token", message.payload.value); context.log("late write ok"); }',
    '    catch (e) { context.log("late write error " + (e && e.code || "")); }',
    '    context.log("late post " + context.post({ type: "late" }));',
    '  }',
    '  if (message.type === "slow-fail") {',
    '    await new Promise((r) => setTimeout(r, 10));',
    '    const e = new Error("panel boom"); e.code = "OBS_NOT_CONNECTED"; throw e;',
    '  }',
    '  if (message.type === "hang") return new Promise(() => {});',
    '}',
  ].join('\n');
  const fetchImpl = fetchForPackages([
    {
      id,
      name: 'Panel Secret Extension',
      main,
      manifestOverrides: {
        secrets: [
          { name: 'token', title: 'Token' },
          { name: 'other', title: 'Other' },
        ],
      },
    },
  ]);
  const fake = fakeSecretCipher();
  const manager = managerFor(root, fetchImpl, [], {
    secretCipher: fake.cipher,
    signalTimeoutMs: 150,
    sendPanelMessage: (extId, message) => {
      sent.push({ id: extId, message });
      return true;
    },
  });
  const secretsFile = () => JSON.parse(fs.readFileSync(extensionSecretsFilePath(root), 'utf8'));
  const logs = () => {
    const result = manager.getLog(id);
    assert.equal(result.ok, true, result.ok ? '' : result.error.message);
    return result.lines;
  };
  const logValue = (label) => {
    const line = logs().find((entry) => entry.startsWith(label + ' '));
    assert.ok(line, `log line ${label}`);
    return JSON.parse(line.slice(label.length + 1));
  };
  try {
    await manager.start();
    assert.equal((await manager.install(id)).ok, true);
    const enabled = await manager.enable(id);
    assert.equal(enabled.ok, true, enabled.ok ? '' : enabled.error.message);

    assert.equal((await manager.sendPanelMessage(id, { type: 'helpers' })).ok, true);
    for (const label of ['get-undeclared', 'set-undeclared', 'delete-undeclared']) {
      assert.equal(logValue(label).ok, false, label);
      assert.equal(logValue(label).code, 'INVALID_CONFIG', label);
    }
    assert.deepEqual(logValue('get-declared-unset'), { ok: true, value: null });
    assert.deepEqual(logValue('post-closed'), { ok: true, value: false });

    manager.setPanelOpen(id, true);
    assert.equal((await manager.sendPanelMessage(id, { type: 'post' })).ok, true);
    assert.equal(logs().includes('post true'), true);
    assert.equal(sent.length, 1);
    manager.setPanelOpen(id, false);
    assert.equal((await manager.sendPanelMessage(id, { type: 'post' })).ok, true);
    assert.equal(logs().includes('post false'), true);
    assert.equal(sent.length, 1, 'a closed panel gets no message');
    manager.setPanelOpen(id, true);
    manager.clearPanelOpen();
    assert.equal((await manager.sendPanelMessage(id, { type: 'post' })).ok, true);
    assert.equal(logs().filter((line) => line === 'post false').length, 2, 'clearPanelOpen closes the panel');
    assert.equal(sent.length, 1, 'a cleared panel gets no message');

    manager.setPanelOpen(id, true);
    assert.equal((await manager.sendPanelMessage(id, { type: 'write-two' })).ok, true);
    assert.deepEqual(logValue('values'), ['A', 'B'], 'concurrent panel writes keep both values');
    assert.deepEqual(Object.keys(secretsFile().extensions[id]).sort(), ['other', 'token']);
    const details = await manager.getDetails(id);
    assert.equal(details.ok, true);
    assert.equal(details.secrets.every((entry) => entry.configured), true);

    assert.equal((await manager.sendPanelMessage(id, { type: 'clear-token' })).ok, true);
    assert.deepEqual(Object.keys(secretsFile().extensions[id]), ['other']);

    const lateDisable = manager.sendPanelMessage(id, { type: 'late', payload: { value: 'late-after-disable' } });
    await delay(20);
    const disabled = await manager.disable(id);
    assert.equal(disabled.ok, true);
    assert.equal((await lateDisable).ok, true);
    await delay(120);
    assert.deepEqual(Object.keys(secretsFile().extensions[id]), ['other'], 'a write after disable does not reach the store');
    assert.equal(logs().includes('late write error LOAD_FAILED'), true);
    assert.equal(logs().includes('late post false'), true);

    assert.equal((await manager.enable(id)).ok, true);
    assert.equal((await manager.sendPanelMessage(id, { type: 'noop' })).ok, true);
    const staleContext = globalThis.__panelSecretContext;
    assert.ok(staleContext, 'the panel handler captured its context');
    // A saved secret reloads the active extension. The old context queues a write and a delete
    // behind that queued reload, so both must be rejected once the new instance is active.
    const saving = manager.saveSecret(id, 'token', 'fresh');
    const staleWrite = staleContext.setSecret('token', 'stale');
    const staleDelete = staleContext.deleteSecret('token');
    const writeCheck = assert.rejects(staleWrite, (err) => err && err.code === 'LOAD_FAILED');
    const deleteCheck = assert.rejects(staleDelete, (err) => err && err.code === 'LOAD_FAILED');
    const savedFresh = await saving;
    assert.equal(savedFresh.ok, true, savedFresh.ok ? '' : savedFresh.error.message);
    await writeCheck;
    await deleteCheck;
    assert.equal((await manager.sendPanelMessage(id, { type: 'read-token' })).ok, true);
    assert.deepEqual(
      logValue('read-token'),
      { ok: true, value: 'fresh' },
      'a queued write or delete from an old panel context cannot touch a reloaded instance',
    );
    delete globalThis.__panelSecretContext;

    const failed = await manager.sendPanelMessage(id, { type: 'slow-fail' });
    assert.equal(failed.ok, false);
    assert.equal(failed.error.code, 'OBS_NOT_CONNECTED');
    assert.equal(failed.error.message, `Extension "${id}" onPanelMessage failed: panel boom`);
    assert.doesNotMatch(failed.error.message, /onSignal/);
    const storedFail = manager.listInstalled().find((entry) => entry.id === id);
    assert.equal(storedFail.status, 'ready');
    assert.equal(storedFail.enabled, true);
    assert.equal(storedFail.error.message, `Extension "${id}" onPanelMessage failed: panel boom`);

    const hung = await manager.sendPanelMessage(id, { type: 'hang' });
    assert.equal(hung.ok, false);
    assert.equal(hung.error.code, 'LOAD_FAILED');
    assert.equal(hung.error.message, `Extension "${id}" onPanelMessage timed out after 150 ms`);
    assert.doesNotMatch(hung.error.message, /onSignal/);
    const storedHang = manager.listInstalled().find((entry) => entry.id === id);
    assert.equal(storedHang.status, 'ready');
    assert.equal(storedHang.enabled, true);
    assert.match(storedHang.error.message, /onPanelMessage timed out after 150 ms/);

    const lateRemove = manager.sendPanelMessage(id, { type: 'late', payload: { value: 'late-after-remove' } });
    await delay(20);
    const removed = await manager.removeExtension(id);
    assert.equal(removed.ok, true);
    assert.equal((await lateRemove).ok, true);
    const afterRemove = fs.readFileSync(extensionSecretsFilePath(root), 'utf8');
    await delay(120);
    assert.equal(fs.readFileSync(extensionSecretsFilePath(root), 'utf8'), afterRemove, 'a late write after Remove leaves the secrets file untouched');
    assert.equal(Object.prototype.hasOwnProperty.call(secretsFile().extensions ?? {}, id), false);
  } finally {
    await manager.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

const panelHostHtmlFile = {
  name: 'panel.html',
  data: Buffer.from('<!doctype html><html><body>panel</body></html>', 'utf8'),
};

function panelHostMain(tag) {
  return [
    `export async function onEnable(context) {`,
    `  console.log('[${tag}] onEnable ' + JSON.stringify({ settings: context.settings, permissions: context.permissions.list }));`,
    `}`,
    `export function onSignal(signal, context) {`,
    `  console.log('[${tag}] signal ' + JSON.stringify({ signal, choice: context.choice, test: context.test }));`,
    `  if (context.choice && context.choice.label === 'Boom') {`,
    `    const error = new Error('test failed');`,
    `    error.code = 'OBS_NOT_CONNECTED';`,
    `    throw error;`,
    `  }`,
    `  return true;`,
    `}`,
    `export function onPanelMessage(message, context) {`,
    `  console.log('[${tag}] panel ' + message.type);`,
    `  context.post({ type: 'pong', payload: message.type });`,
    `}`,
    `\n`,
  ].join('\n');
}

function panelHostFetch(id, main, manifestOverrides = {}) {
  return fetchForPackages([
    {
      id,
      name: 'Panel Host Test',
      main,
      manifestOverrides: { panel: 'panel.html', ...manifestOverrides },
      extraFiles: [panelHostHtmlFile],
    },
  ]);
}

function panelResponses(sent) {
  return sent.filter((message) => message.type === 'sidetone.response').map((message) => message.payload);
}

function panelResponseWithId(sent, requestId) {
  const found = panelResponses(sent).find((payload) => payload.requestId === requestId);
  assert.ok(found, `response for ${requestId}`);
  return found;
}

function panelTestLibrary() {
  return {
    sounds: [
      {
        id: 'abc123',
        name: ' Flashbang ',
        tags: ['meme', 'Meme', 'tag'],
        emoji: '💥',
        color: '#AABBCC',
        duration: 1.2544,
        file: 'C:/secret/flash.wav',
        sourceUrl: 'https://secret.example/flash',
        cover: 'cover.png',
        hotkey: 'Ctrl+1',
      },
      { id: 'def456', name: 'Second', tags: ['one'], emoji: '🔊', color: '#123456', duration: 2 },
      { id: 'other-sound', name: 'Other', tags: [], emoji: 'x', color: '#000000', duration: 1 },
    ],
  };
}

test('panel host requests read only safe sound metadata and reject invalid or oversized requests', async () => {
  const root = tempDir();
  const sent = [];
  const id = 'sidetone-panel-host';
  const library = panelTestLibrary();
  const manager = managerFor(root, panelHostFetch(id, panelHostMain('panel-read'), { sounds: ['abc123', 'def456'] }), [], {
    getLibrary: () => library,
    sendPanelMessage: (extId, message) => {
      assert.equal(extId, id);
      sent.push(message);
      return true;
    },
  });
  try {
    await manager.start();
    assert.equal((await manager.install(id)).ok, true);
    const enabled = await manager.enable(id);
    assert.equal(enabled.ok, true, enabled.ok ? '' : enabled.error.message);
    manager.setPanelOpen(id, true);

    sent.length = 0;
    const read = await manager.sendPanelMessage(id, {
      type: 'sidetone.getSoundLibrary',
      payload: { requestId: 'lib-1' },
    });
    assert.equal(read.ok, true);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].type, 'sidetone.response');
    const page = panelResponseWithId(sent, 'lib-1').result;
    assert.equal(page.total, 2);
    assert.equal(page.offset, 0);
    assert.equal(page.limit, 50);
    assert.equal(page.nextOffset, null);
    assert.deepEqual(page.sounds.map((sound) => sound.id), ['abc123', 'def456']);
    assert.deepEqual(Object.keys(page.sounds[0]).sort(), ['color', 'duration', 'emoji', 'id', 'name', 'tags']);
    assert.equal(page.sounds[0].name, 'Flashbang');
    assert.deepEqual(page.sounds[0].tags, ['meme', 'tag']);
    assert.equal(page.sounds[0].color, '#aabbcc');
    assert.equal(page.sounds[0].duration, 1.254);
    assert.deepEqual(page.choices, {});
    const raw = JSON.stringify(sent[0]);
    for (const hidden of ['secret', 'flash.wav', 'cover.png', 'Ctrl+1', 'other-sound']) {
      assert.equal(raw.includes(hidden), false, `panel metadata must not contain ${hidden}`);
    }

    sent.length = 0;
    await manager.sendPanelMessage(id, {
      type: 'sidetone.getSoundLibrary',
      payload: { requestId: 'lib-page-1', offset: 0, limit: 1 },
    });
    const firstPage = panelResponseWithId(sent, 'lib-page-1').result;
    assert.deepEqual(firstPage.sounds.map((sound) => sound.id), ['abc123']);
    assert.equal(firstPage.nextOffset, 1);
    assert.equal(firstPage.limit, 1);

    sent.length = 0;
    await manager.sendPanelMessage(id, {
      type: 'sidetone.getSoundLibrary',
      payload: { requestId: 'lib-page-2', offset: 1, limit: 1 },
    });
    const secondPage = panelResponseWithId(sent, 'lib-page-2').result;
    assert.deepEqual(secondPage.sounds.map((sound) => sound.id), ['def456']);
    assert.equal(secondPage.offset, 1);
    assert.equal(secondPage.nextOffset, null);

    sent.length = 0;
    await manager.sendPanelMessage(id, {
      type: 'sidetone.getSoundLibrary',
      payload: { requestId: 'lib-past-end', offset: 99, limit: 1 },
    });
    const pastEnd = panelResponseWithId(sent, 'lib-past-end').result;
    assert.deepEqual(pastEnd.sounds, []);
    assert.equal(pastEnd.total, 2);
    assert.equal(pastEnd.offset, 2);
    assert.equal(pastEnd.nextOffset, null);

    const badRequests = [
      ['bad-offset', { requestId: 'bad-offset', offset: -1 }, /offset/],
      ['bad-limit', { requestId: 'bad-limit', limit: 101 }, /limit/],
      ['bad-extra', { requestId: 'bad-extra', offset: 0, extra: true }, /extra/],
      ['bad-string', { requestId: 'bad-string', limit: '10' }, /limit/],
    ];
    for (const [requestId, payload, message] of badRequests) {
      sent.length = 0;
      const result = await manager.sendPanelMessage(id, { type: 'sidetone.getSoundLibrary', payload });
      assert.equal(result.ok, false, requestId);
      assert.equal(result.error.code, 'INVALID_CONFIG', requestId);
      const errorResponse = panelResponseWithId(sent, requestId);
      assert.equal(errorResponse.ok, false, requestId);
      assert.equal(errorResponse.error.code, 'INVALID_CONFIG', requestId);
      assert.match(errorResponse.error.message, message, requestId);
    }

    sent.length = 0;
    const missingId = await manager.sendPanelMessage(id, {
      type: 'sidetone.getSoundLibrary',
      payload: { offset: 0 },
    });
    assert.equal(missingId.ok, false);
    assert.equal(missingId.error.code, 'INVALID_CONFIG');
    assert.equal(panelResponses(sent)[0].requestId, null);
    assert.equal(panelResponses(sent)[0].ok, false);

    sent.length = 0;
    const custom = await manager.sendPanelMessage(id, {
      type: 'sidetone.custom',
      payload: { value: 1 },
    });
    assert.equal(custom.ok, true);
    assert.equal(
      sent.some((message) => message.type === 'pong' && message.payload === 'sidetone.custom'),
      true,
      'other sidetone.* names stay custom relay messages',
    );

    sent.length = 0;
    const openFormDirect = await manager.sendPanelMessage(id, {
      type: 'sidetone.openChoiceForm',
      payload: { requestId: 'form-direct', soundId: 'abc123' },
    });
    assert.equal(openFormDirect.ok, false);
    assert.equal(openFormDirect.error.code, 'INVALID_CONFIG');
    assert.match(panelResponseWithId(sent, 'form-direct').error.message, /app page/);

    sent.length = 0;
    const oversized = await manager.sendPanelMessage(id, {
      type: 'sidetone.saveSettings',
      payload: { requestId: 'too-big', patch: { label: 'x'.repeat(EXTENSION_PANEL_MESSAGE_MAX_BYTES) } },
    });
    assert.equal(oversized.ok, false);
    assert.equal(oversized.error.code, 'INVALID_CONFIG');
    assert.equal(sent.length, 1, 'an oversized request gets one small error response');
    const oversizedReply = panelResponseWithId(sent, 'too-big');
    assert.equal(oversizedReply.ok, false);
    assert.equal(oversizedReply.error.code, 'INVALID_CONFIG');
    assert.ok(Buffer.byteLength(JSON.stringify(sent[0]), 'utf8') <= EXTENSION_PANEL_MESSAGE_MAX_BYTES);

    const disk = readDiskState(root);
    assert.deepEqual(disk.choicesByExtensionId[id] ?? {}, {});
    assert.equal(JSON.stringify(disk).includes('https://secret.example'), false);
  } finally {
    await manager.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('panel sound library pagination stays under the 64 KB response limit', async () => {
  const root = tempDir();
  const sent = [];
  const id = 'sidetone-panel-budget';
  const tag = 'panel-budget';
  const sounds = Array.from({ length: 100 }, (_, index) => ({
    id: `snd${index}-` + '😀'.repeat(60),
    name: '😀'.repeat(100),
    tags: Array.from({ length: 8 }, (_, tagIndex) => `${tagIndex}` + '😀'.repeat(23)),
    emoji: '😀'.repeat(8),
    color: '#123456',
    duration: 1,
  }));
  const manager = managerFor(root, panelHostFetch(id, panelHostMain(tag), { sounds: 'any' }), [], {
    getLibrary: () => ({ sounds }),
    sendPanelMessage: (extId, message) => {
      assert.equal(extId, id);
      sent.push(message);
      return true;
    },
  });
  try {
    await manager.start();
    assert.equal((await manager.install(id)).ok, true);
    const enabled = await manager.enable(id);
    assert.equal(enabled.ok, true, enabled.ok ? '' : enabled.error.message);
    manager.setPanelOpen(id, true);
    const seen = new Set();
    let offset = 0;
    let pages = 0;
    while (offset !== null) {
      sent.length = 0;
      const requestId = `budget-page-${pages}`;
      const result = await manager.sendPanelMessage(id, {
        type: 'sidetone.getSoundLibrary',
        payload: { requestId, offset, limit: 100 },
      });
      assert.equal(result.ok, true);
      assert.equal(sent.length, 1);
      assert.ok(
        Buffer.byteLength(JSON.stringify(sent[0]), 'utf8') <= EXTENSION_PANEL_MESSAGE_MAX_BYTES,
        'the host response stays within the panel message limit',
      );
      const payload = panelResponseWithId(sent, requestId);
      assert.equal(payload.ok, true);
      assert.equal(payload.result.total, 100);
      assert.equal(payload.result.offset, offset);
      assert.ok(payload.result.sounds.length > 0);
      for (const sound of payload.result.sounds) {
        assert.equal(seen.has(sound.id), false);
        seen.add(sound.id);
      }
      offset = payload.result.nextOffset;
      pages += 1;
      assert.ok(pages <= 100, 'pagination always makes progress');
    }
    assert.equal(seen.size, 100);
    assert.ok(pages > 1, 'the budget split the library into more than one response');
  } finally {
    await manager.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('panel saveChoice validates against the library and schema, stores choices and survives restart', async () => {
  const root = tempDir();
  const sent = [];
  const id = 'sidetone-panel-choice';
  const library = panelTestLibrary();
  let manager = managerFor(root, panelHostFetch(id, panelHostMain('panel-choice'), { sounds: ['abc123', 'def456'] }), [], {
    getLibrary: () => library,
    sendPanelMessage: (extId, message) => {
      assert.equal(extId, id);
      sent.push(message);
      return true;
    },
  });
  let restarted;
  try {
    await manager.start();
    assert.equal((await manager.install(id)).ok, true);
    const enabled = await manager.enable(id);
    assert.equal(enabled.ok, true, enabled.ok ? '' : enabled.error.message);
    manager.setPanelOpen(id, true);

    sent.length = 0;
    const saved = await manager.sendPanelMessage(id, {
      type: 'sidetone.saveChoice',
      payload: {
        requestId: 'choice-1',
        soundId: 'abc123',
        choice: { label: 'Flash', loud: true, mode: 'long' },
      },
    });
    assert.equal(saved.ok, true);
    assert.deepEqual(panelResponseWithId(sent, 'choice-1').result, {
      soundId: 'abc123',
      choice: { label: 'Flash', loud: true, mode: 'long' },
    });
    assert.deepEqual(readDiskState(root).choicesByExtensionId[id].abc123, {
      label: 'Flash',
      loud: true,
      mode: 'long',
    });

    sent.length = 0;
    const defaults = await manager.sendPanelMessage(id, {
      type: 'sidetone.saveChoice',
      payload: { requestId: 'choice-2', soundId: 'def456', choice: { label: 'Only' } },
    });
    assert.equal(defaults.ok, true);
    assert.deepEqual(panelResponseWithId(sent, 'choice-2').result.choice, {
      label: 'Only',
      loud: false,
      mode: 'short',
    });

    sent.length = 0;
    await manager.sendPanelMessage(id, {
      type: 'sidetone.getSoundLibrary',
      payload: { requestId: 'choice-lib-1', limit: 1 },
    });
    const choicePage = panelResponseWithId(sent, 'choice-lib-1').result;
    assert.deepEqual(choicePage.choices, { abc123: { label: 'Flash', loud: true, mode: 'long' } });

    const beforeInvalid = fs.readFileSync(extensionsFilePath(root), 'utf8');
    const invalidCases = [
      ['missing-sound', 'missing', { label: 'x' }, /not in the sound library/],
      ['disallowed-sound', 'other-sound', { label: 'x' }, /not in the sound list/],
      ['bad-choice', 'abc123', { label: 'x'.repeat(41) }, /label/],
      ['extra-choice', 'abc123', { label: 'ok', extra: true }, /extra/],
    ];
    for (const [requestId, soundId, choice, message] of invalidCases) {
      sent.length = 0;
      const result = await manager.sendPanelMessage(id, {
        type: 'sidetone.saveChoice',
        payload: { requestId, soundId, choice },
      });
      assert.equal(result.ok, false, requestId);
      assert.equal(result.error.code, 'INVALID_CONFIG', requestId);
      const errorResponse = panelResponseWithId(sent, requestId);
      assert.equal(errorResponse.ok, false, requestId);
      assert.equal(errorResponse.error.code, 'INVALID_CONFIG', requestId);
      assert.match(errorResponse.error.message, message, requestId);
      assert.equal(fs.readFileSync(extensionsFilePath(root), 'utf8'), beforeInvalid, requestId);
    }

    sent.length = 0;
    const hugeChoice = await manager.sendPanelMessage(id, {
      type: 'sidetone.saveChoice',
      payload: {
        requestId: 'choice-huge',
        soundId: 'abc123',
        choice: { label: 'x'.repeat(EXTENSION_PANEL_MESSAGE_MAX_BYTES) },
      },
    });
    assert.equal(hugeChoice.ok, false);
    assert.equal(hugeChoice.error.code, 'INVALID_CONFIG');
    const hugeReply = panelResponseWithId(sent, 'choice-huge');
    assert.equal(hugeReply.ok, false);
    assert.equal(hugeReply.error.code, 'INVALID_CONFIG');
    assert.equal(fs.readFileSync(extensionsFilePath(root), 'utf8'), beforeInvalid, 'an oversized choice writes nothing');

    sent.length = 0;
    const cleared = await manager.sendPanelMessage(id, {
      type: 'sidetone.saveChoice',
      payload: { requestId: 'choice-clear', soundId: 'abc123', choice: null },
    });
    assert.equal(cleared.ok, true);
    assert.deepEqual(panelResponseWithId(sent, 'choice-clear').result, { soundId: 'abc123', choice: null });
    const afterClear = readDiskState(root).choicesByExtensionId[id];
    assert.equal(Object.prototype.hasOwnProperty.call(afterClear, 'abc123'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(afterClear, 'def456'), true);

    sent.length = 0;
    const savedAgain = await manager.sendPanelMessage(id, {
      type: 'sidetone.saveChoice',
      payload: { requestId: 'choice-3', soundId: 'abc123', choice: { label: 'Stored' } },
    });
    assert.equal(savedAgain.ok, true);
    await manager.shutdown();

    const offline = offlineFetch();
    restarted = managerFor(root, offline, [], {
      getLibrary: () => library,
      sendPanelMessage: (extId, message) => {
        assert.equal(extId, id);
        sent.push(message);
        return true;
      },
    });
    await restarted.start();
    const details = await restarted.getDetails(id);
    assert.equal(details.ok, true);
    assert.deepEqual(details.extension.choices.abc123, { label: 'Stored', loud: false, mode: 'short' });
    assert.deepEqual(details.extension.choices.def456, { label: 'Only', loud: false, mode: 'short' });
    restarted.setPanelOpen(id, true);
    sent.length = 0;
    await restarted.sendPanelMessage(id, {
      type: 'sidetone.getSoundLibrary',
      payload: { requestId: 'choice-after-restart' },
    });
    const afterRestart = panelResponseWithId(sent, 'choice-after-restart').result;
    assert.deepEqual(afterRestart.choices.abc123, { label: 'Stored', loud: false, mode: 'short' });
    assert.deepEqual(afterRestart.choices.def456, { label: 'Only', loud: false, mode: 'short' });
    assert.deepEqual(offline.calls, [], 'a restart needs no network');
  } finally {
    if (restarted) await restarted.shutdown();
    await manager.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('panel saveSettings validates a patch, reloads the active extension, keeps the panel open and survives restart', async () => {
  const root = tempDir();
  const sent = [];
  const id = 'sidetone-panel-settings';
  const tag = 'panel-settings';
  const library = panelTestLibrary();
  let manager = managerFor(root, panelHostFetch(id, panelHostMain(tag)), [], {
    getLibrary: () => library,
    sendPanelMessage: (extId, message) => {
      assert.equal(extId, id);
      sent.push(message);
      return true;
    },
  });
  let restarted;
  try {
    await manager.start();
    assert.equal((await manager.install(id)).ok, true);
    const enabled = await manager.enable(id);
    assert.equal(enabled.ok, true, enabled.ok ? '' : enabled.error.message);
    manager.setPanelOpen(id, true);
    const defaults = { label: 'Hello', volume: 0.5, repeat: 1, verbose: false, mode: 'normal' };
    const savedSettings = { ...defaults, volume: 0.75, mode: 'loud' };

    sent.length = 0;
    let live;
    const liveLogs = await captureLogs(async () => {
      live = await manager.sendPanelMessage(id, {
        type: 'sidetone.saveSettings',
        payload: { requestId: 'settings-1', patch: { volume: 0.75, mode: 'loud' } },
      });
    });
    assert.equal(live.ok, true, live.ok ? '' : live.error.message);
    const reply = panelResponseWithId(sent, 'settings-1');
    assert.deepEqual(reply.result.settings, savedSettings);
    assert.equal(reply.result.status, 'ready');
    assert.equal(JSON.stringify(reply).includes('secret'), false);
    assert.deepEqual(readDiskState(root).extensions[0].settings, savedSettings);
    const enableLine = liveLogs.logs.find((line) => line.includes(`[${tag}] onEnable `));
    assert.ok(enableLine, 'the active extension reloads with the new settings');
    const enableContext = JSON.parse(enableLine.slice(enableLine.indexOf('onEnable ') + 'onEnable '.length));
    assert.deepEqual(enableContext.settings, savedSettings);

    sent.length = 0;
    const ping = await manager.sendPanelMessage(id, { type: 'ping', payload: { n: 1 } });
    assert.equal(ping.ok, true);
    assert.equal(sent.some((message) => message.type === 'pong' && message.payload === 'ping'), true, 'the panel relay stays open after reload');
    sent.length = 0;
    const libRead = await manager.sendPanelMessage(id, {
      type: 'sidetone.getSoundLibrary',
      payload: { requestId: 'library-open' },
    });
    assert.equal(libRead.ok, true);
    assert.equal(panelResponseWithId(sent, 'library-open').ok, true, 'host requests still work after reload');

    const beforeInvalid = fs.readFileSync(extensionsFilePath(root), 'utf8');
    const badCases = [
      ['bad-unknown', { obsUrl: 'ws://127.0.0.1:4455' }, /not a setting/],
      ['bad-enum', { mode: 'turbo' }, /mode must be one of/],
      ['bad-type', { volume: 2 }, /volume must be at most 1/],
      ['bad-long', { label: 'x'.repeat(41) }, /label/],
      ['bad-shape', [], /patch must be a JSON object/],
    ];
    for (const [requestId, patch, message] of badCases) {
      sent.length = 0;
      let invalid;
      const invalidLogs = await captureLogs(async () => {
        invalid = await manager.sendPanelMessage(id, {
          type: 'sidetone.saveSettings',
          payload: { requestId, patch },
        });
      });
      assert.equal(invalid.ok, false, requestId);
      assert.equal(invalid.error.code, 'INVALID_CONFIG', requestId);
      const errorResponse = panelResponseWithId(sent, requestId);
      assert.equal(errorResponse.ok, false, requestId);
      assert.match(errorResponse.error.message, message, requestId);
      assert.equal(fs.readFileSync(extensionsFilePath(root), 'utf8'), beforeInvalid, requestId);
      assert.equal(invalidLogs.logs.some((line) => line.includes(`[${tag}] onEnable `)), false, `${requestId} does not reload`);
    }

    sent.length = 0;
    const extraPayload = await manager.sendPanelMessage(id, {
      type: 'sidetone.saveSettings',
      payload: { requestId: 'bad-extra', patch: {}, extra: true },
    });
    assert.equal(extraPayload.ok, false);
    assert.equal(extraPayload.error.code, 'INVALID_CONFIG');
    assert.match(panelResponseWithId(sent, 'bad-extra').error.message, /extra/);

    sent.length = 0;
    let emptyPatch;
    const emptyLogs = await captureLogs(async () => {
      emptyPatch = await manager.sendPanelMessage(id, {
        type: 'sidetone.saveSettings',
        payload: { requestId: 'empty-patch', patch: {} },
      });
    });
    assert.equal(emptyPatch.ok, true);
    assert.deepEqual(panelResponseWithId(sent, 'empty-patch').result.settings, savedSettings);
    assert.equal(emptyLogs.logs.some((line) => line.includes(`[${tag}] onEnable `)), false, 'an empty patch does not reload');
    assert.equal(fs.readFileSync(extensionsFilePath(root), 'utf8'), beforeInvalid);

    sent.length = 0;
    const huge = await manager.sendPanelMessage(id, {
      type: 'sidetone.saveSettings',
      payload: { requestId: 'too-big', patch: { label: 'x'.repeat(EXTENSION_PANEL_MESSAGE_MAX_BYTES) } },
    });
    assert.equal(huge.ok, false);
    assert.equal(huge.error.code, 'INVALID_CONFIG');
    assert.equal(sent.length, 1, 'an oversized setting request gets one small error response');
    const hugeReply = panelResponseWithId(sent, 'too-big');
    assert.equal(hugeReply.ok, false);
    assert.equal(hugeReply.error.code, 'INVALID_CONFIG');
    assert.equal(fs.readFileSync(extensionsFilePath(root), 'utf8'), beforeInvalid, 'an oversized setting request writes nothing');

    sent.length = 0;
    const nextSettings = { ...savedSettings, repeat: 4, verbose: true };
    let savedNext;
    await captureLogs(async () => {
      savedNext = await manager.sendPanelMessage(id, {
        type: 'sidetone.saveSettings',
        payload: { requestId: 'settings-2', patch: { repeat: 4, verbose: true } },
      });
    });
    assert.equal(savedNext.ok, true);
    await manager.shutdown();

    restarted = managerFor(root, offlineFetch(), [], { getLibrary: () => library });
    await restarted.start();
    const details = await restarted.getDetails(id);
    assert.equal(details.ok, true);
    assert.deepEqual(details.extension.settings, nextSettings);
    assert.equal(details.extension.enabled, true);
    assert.equal(details.extension.status, 'ready');
  } finally {
    if (restarted) await restarted.shutdown();
    await manager.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('panel testChoice sends the normal test signal with a draft choice and never stores it', async () => {
  const root = tempDir();
  const sent = [];
  const id = 'sidetone-panel-test';
  const tag = 'panel-test';
  const library = panelTestLibrary();
  const manager = managerFor(root, panelHostFetch(id, panelHostMain(tag), { sounds: ['abc123', 'def456'] }), [], {
    getLibrary: () => library,
    sendPanelMessage: (extId, message) => {
      assert.equal(extId, id);
      sent.push(message);
      return true;
    },
  });
  try {
    await manager.start();
    assert.equal((await manager.install(id)).ok, true);
    const enabled = await manager.enable(id);
    assert.equal(enabled.ok, true, enabled.ok ? '' : enabled.error.message);
    manager.setPanelOpen(id, true);
    const before = readDiskState(root);
    const choicesBefore = JSON.parse(JSON.stringify(before.choicesByExtensionId));
    const settingsBefore = JSON.parse(JSON.stringify(before.extensions[0].settings));

    sent.length = 0;
    let tested;
    const testLogs = await captureLogs(async () => {
      tested = await manager.sendPanelMessage(id, {
        type: 'sidetone.testChoice',
        payload: {
          requestId: 'test-1',
          soundId: 'abc123',
          choice: { label: 'Draft', loud: true, mode: 'long' },
        },
      });
    });
    assert.equal(tested.ok, true, tested.ok ? '' : tested.error.message);
    assert.deepEqual(panelResponseWithId(sent, 'test-1'), {
      requestId: 'test-1',
      ok: true,
      result: { soundId: 'abc123', tested: true },
    });
    const eventLine = testLogs.logs.find((line) => line.startsWith(`[${tag}] signal `));
    assert.ok(eventLine, 'onSignal receives the draft test');
    const event = JSON.parse(eventLine.slice(eventLine.indexOf('signal ') + 'signal '.length));
    assert.equal(event.signal.type, 'sound.play');
    assert.equal(event.signal.soundId, 'test');
    assert.equal(event.signal.name, 'Test');
    assert.deepEqual(event.signal.tags, []);
    assert.equal(event.signal.volume, 0.8);
    assert.equal(event.signal.source, 'ui');
    assert.equal(typeof event.signal.timestamp, 'number');
    assert.equal(event.test, true);
    assert.deepEqual(event.choice, { label: 'Draft', loud: true, mode: 'long' });

    sent.length = 0;
    let partial;
    const partialLogs = await captureLogs(async () => {
      partial = await manager.sendPanelMessage(id, {
        type: 'sidetone.testChoice',
        payload: { requestId: 'test-2', soundId: 'def456', choice: { label: 'Partial' } },
      });
    });
    assert.equal(partial.ok, true);
    const partialEventLine = partialLogs.logs.find((line) => line.startsWith(`[${tag}] signal `));
    const partialEvent = JSON.parse(partialEventLine.slice(partialEventLine.indexOf('signal ') + 'signal '.length));
    assert.deepEqual(partialEvent.choice, { label: 'Partial', loud: false, mode: 'short' });

    const after = readDiskState(root);
    assert.deepEqual(after.choicesByExtensionId, choicesBefore);
    assert.deepEqual(after.extensions[0].settings, settingsBefore);
    const details = await manager.getDetails(id);
    assert.equal(details.ok, true);
    assert.equal(details.extension.lastActivity.ok, true, 'the normal test route records activity');

    const invalidCases = [
      ['test-missing', 'missing', { label: 'x' }, /not in the sound library/],
      ['test-disallowed', 'other-sound', { label: 'x' }, /not in the sound list/],
      ['test-bad-choice', 'abc123', { label: 'x'.repeat(41) }, /label/],
      ['test-null', 'abc123', null, /must be a JSON object/],
    ];
    for (const [requestId, soundId, choice, message] of invalidCases) {
      sent.length = 0;
      let invalid;
      const invalidLogs = await captureLogs(async () => {
        invalid = await manager.sendPanelMessage(id, {
          type: 'sidetone.testChoice',
          payload: { requestId, soundId, choice },
        });
      });
      assert.equal(invalid.ok, false, requestId);
      assert.equal(invalid.error.code, 'INVALID_CONFIG', requestId);
      const errorResponse = panelResponseWithId(sent, requestId);
      assert.equal(errorResponse.ok, false, requestId);
      assert.match(errorResponse.error.message, message, requestId);
      assert.equal(invalidLogs.logs.some((line) => line.startsWith(`[${tag}] signal `)), false, `${requestId} sends no signal`);
      assert.deepEqual(readDiskState(root).choicesByExtensionId, choicesBefore);
    }

    sent.length = 0;
    let extraKey;
    const extraLogs = await captureLogs(async () => {
      extraKey = await manager.sendPanelMessage(id, {
        type: 'sidetone.testChoice',
        payload: { requestId: 'test-extra', soundId: 'abc123', choice: { label: 'x' }, extra: true },
      });
    });
    assert.equal(extraKey.ok, false);
    assert.match(panelResponseWithId(sent, 'test-extra').error.message, /extra/);
    assert.equal(extraLogs.logs.some((line) => line.startsWith(`[${tag}] signal `)), false);

    sent.length = 0;
    let failedTest;
    const failedLogs = await captureLogs(async () => {
      failedTest = await manager.sendPanelMessage(id, {
        type: 'sidetone.testChoice',
        payload: { requestId: 'test-fail', soundId: 'abc123', choice: { label: 'Boom' } },
      });
    });
    assert.equal(failedTest.ok, false);
    assert.equal(failedTest.error.code, 'OBS_NOT_CONNECTED');
    const failedResponse = panelResponseWithId(sent, 'test-fail');
    assert.equal(failedResponse.ok, false);
    assert.equal(failedResponse.error.code, 'OBS_NOT_CONNECTED');
    assert.equal(failedLogs.logs.some((line) => line.startsWith(`[${tag}] signal `)), true);
    assert.deepEqual(readDiskState(root).choicesByExtensionId, choicesBefore);

    manager.setPanelOpen(id, false);
    sent.length = 0;
    let closed;
    const closedLogs = await captureLogs(async () => {
      closed = await manager.sendPanelMessage(id, {
        type: 'sidetone.testChoice',
        payload: { requestId: 'test-closed', soundId: 'abc123', choice: { label: 'Closed' } },
      });
    });
    assert.equal(closed.ok, false);
    assert.equal(closed.error.code, 'LOAD_FAILED');
    assert.equal(sent.length, 0, 'a closed panel gets no response');
    assert.equal(closedLogs.logs.some((line) => line.startsWith(`[${tag}] signal `)), false, 'a closed panel sends no test signal');

    manager.setPanelOpen(id, true);
    const disabled = await manager.disable(id);
    assert.equal(disabled.ok, true);
    sent.length = 0;
    let off;
    const offLogs = await captureLogs(async () => {
      off = await manager.sendPanelMessage(id, {
        type: 'sidetone.testChoice',
        payload: { requestId: 'test-off', soundId: 'abc123', choice: { label: 'Off' } },
      });
    });
    assert.equal(off.ok, false);
    assert.equal(off.error.code, 'LOAD_FAILED');
    assert.equal(sent.length, 0, 'a disabled extension gets no response');
    assert.equal(offLogs.logs.some((line) => line.startsWith(`[${tag}] signal `)), false, 'a disabled extension gets no test signal');
    assert.deepEqual(readDiskState(root).choicesByExtensionId, choicesBefore);
  } finally {
    await manager.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('panel host requests require an active ready extension, a declared panel and its permission checks', async () => {
  const root = tempDir();
  const sent = [];
  const needsId = 'sidetone-panel-needs-setup';
  const noPanelId = 'sidetone-panel-none';
  const needsMain = [
    `export function onEnable(context) {`,
    `  if (!context.permissions.has('obs')) return { status: 'needs_setup' };`,
    `}`,
  ].join('\n');
  const noPanelMain = 'export function onEnable() {}\nexport function onSignal() { return true; }\n';
  const fetch = fetchForPackages([
    {
      id: needsId,
      name: 'Needs Setup Panel',
      main: needsMain,
      manifestOverrides: { panel: 'panel.html' },
      extraFiles: [panelHostHtmlFile],
    },
    {
      id: noPanelId,
      name: 'No Panel Extension',
      main: noPanelMain,
      manifestOverrides: { panel: undefined },
    },
  ]);
  const manager = managerFor(root, fetch, [], {
    getLibrary: () => panelTestLibrary(),
    sendPanelMessage: (extId, message) => {
      sent.push({ id: extId, message });
      return true;
    },
  });
  try {
    await manager.start();
    assert.equal((await manager.install(needsId)).ok, true);
    const needs = await manager.enable(needsId);
    assert.equal(needs.ok, true, needs.ok ? '' : needs.error.message);
    assert.equal(needs.extension.status, 'needs_setup');
    manager.setPanelOpen(needsId, true);
    sent.length = 0;
    const blocked = await manager.sendPanelMessage(needsId, {
      type: 'sidetone.getSoundLibrary',
      payload: { requestId: 'needs-1' },
    });
    assert.equal(blocked.ok, false);
    assert.equal(blocked.error.code, 'LOAD_FAILED');
    assert.equal(sent.length, 0, 'an extension that is not ready gets no panel response');

    assert.equal((await manager.install(noPanelId)).ok, true);
    const plain = await manager.enable(noPanelId);
    assert.equal(plain.ok, true, plain.ok ? '' : plain.error.message);
    manager.setPanelOpen(noPanelId, true);
    sent.length = 0;
    const noPanel = await manager.sendPanelMessage(noPanelId, {
      type: 'sidetone.getSoundLibrary',
      payload: { requestId: 'no-panel-1' },
    });
    assert.equal(noPanel.ok, false);
    assert.equal(noPanel.error.code, 'INVALID_CONFIG');
    assert.equal(sent.length, 1);
    assert.equal(sent[0].message.type, 'sidetone.response');
    assert.equal(sent[0].message.payload.requestId, 'no-panel-1');
    assert.equal(sent[0].message.payload.ok, false);
    assert.match(sent[0].message.payload.error.message, /does not declare a panel/);
  } finally {
    await manager.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('panel error responses hide host file paths', async () => {
  const root = tempDir();
  const sent = [];
  const id = 'sidetone-panel-errors';
  const manager = managerFor(root, panelHostFetch(id, panelHostMain('panel-errors')), [], {
    getLibrary: () => panelTestLibrary(),
    sendPanelMessage: (extId, message) => {
      assert.equal(extId, id);
      sent.push(message);
      return true;
    },
  });
  const tempPath = `${extensionsFilePath(root)}.tmp`;
  try {
    await manager.start();
    assert.equal((await manager.install(id)).ok, true);
    const enabled = await manager.enable(id);
    assert.equal(enabled.ok, true, enabled.ok ? '' : enabled.error.message);
    manager.setPanelOpen(id, true);
    fs.mkdirSync(tempPath);
    sent.length = 0;
    const failed = await manager.sendPanelMessage(id, {
      type: 'sidetone.saveChoice',
      payload: { requestId: 'write-fail', soundId: 'abc123', choice: { label: 'Stored' } },
    });
    assert.equal(failed.ok, false);
    assert.equal(failed.error.code, 'INSTALL_FAILED');
    const reply = panelResponseWithId(sent, 'write-fail');
    assert.equal(reply.ok, false);
    assert.equal(reply.error.code, 'INSTALL_FAILED');
    assert.equal(reply.error.message.includes(root), false, 'the user data path is not leaked');
    assert.equal(reply.error.message.includes('extensions.json'), false, 'the state file name is not leaked');
    assert.equal(reply.error.message.includes('sidetone-ext-'), false, 'no temporary folder name is leaked');
  } finally {
    fs.rmSync(tempPath, { recursive: true, force: true });
    await manager.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('panel saveSettings rejects a settings result that cannot fit in a 64 KB response before writing', async () => {
  const root = tempDir();
  const sent = [];
  const id = 'sidetone-panel-big-settings';
  const properties = {};
  for (let index = 0; index < 20; index += 1) {
    properties[`note${index}`] = {
      type: 'string',
      title: `Note ${index}`,
      description: 'A note field.',
      default: 'd'.repeat(3600),
    };
  }
  const settings = { type: 'object', properties, additionalProperties: false };
  const main = 'export function onEnable() {}\nexport function onSignal() { return true; }\n';
  const manager = managerFor(root, panelHostFetch(id, main, { settings }), [], {
    getLibrary: () => panelTestLibrary(),
    sendPanelMessage: (extId, message) => {
      assert.equal(extId, id);
      sent.push(message);
      return true;
    },
  });
  try {
    await manager.start();
    assert.equal((await manager.install(id)).ok, true);
    const enabled = await manager.enable(id);
    assert.equal(enabled.ok, true, enabled.ok ? '' : enabled.error.message);
    manager.setPanelOpen(id, true);
    const before = fs.readFileSync(extensionsFilePath(root), 'utf8');
    sent.length = 0;
    const result = await manager.sendPanelMessage(id, {
      type: 'sidetone.saveSettings',
      payload: { requestId: 'big-response', patch: { note0: 'changed' } },
    });
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'INVALID_CONFIG');
    const reply = panelResponseWithId(sent, 'big-response');
    assert.equal(reply.ok, false);
    assert.equal(reply.error.code, 'INVALID_CONFIG');
    assert.match(reply.error.message, /too large/);
    assert.equal(sent.length, 1);
    assert.ok(Buffer.byteLength(JSON.stringify(sent[0]), 'utf8') <= EXTENSION_PANEL_MESSAGE_MAX_BYTES);
    assert.equal(fs.readFileSync(extensionsFilePath(root), 'utf8'), before, 'nothing is written');
    const details = await manager.getDetails(id);
    assert.equal(details.ok, true);
    assert.equal(details.extension.settings.note0, 'd'.repeat(3600));
  } finally {
    await manager.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('panel saveSettings reports reload failure and needs_setup and closes host panel requests', async () => {
  const root = tempDir();
  const sent = [];
  const failId = 'sidetone-panel-reload-fail';
  const needsId = 'sidetone-panel-needs-after-save';
  const main = [
    'export function onEnable(context) {',
    "  if (context.settings.label === 'NeedsSetup') return { status: 'needs_setup' };",
    "  if (context.settings.label === 'ReloadFail') {",
    "    const error = new Error('reload failed');",
    "    error.code = 'OBS_NOT_CONNECTED';",
    '    throw error;',
    '  }',
    '}',
    'export function onSignal() { return true; }',
    '',
  ].join('\n');
  const fetch = fetchForPackages([
    {
      id: failId,
      name: 'Reload Fail Panel',
      main,
      manifestOverrides: { panel: 'panel.html' },
      extraFiles: [panelHostHtmlFile],
    },
    {
      id: needsId,
      name: 'Needs Setup After Save Panel',
      main,
      manifestOverrides: { panel: 'panel.html' },
      extraFiles: [panelHostHtmlFile],
    },
  ]);
  const manager = managerFor(root, fetch, [], {
    getLibrary: () => panelTestLibrary(),
    sendPanelMessage: (extId, message) => {
      assert.ok([failId, needsId].includes(extId));
      sent.push(message);
      return true;
    },
  });
  try {
    await manager.start();
    for (const id of [failId, needsId]) {
      assert.equal((await manager.install(id)).ok, true);
      const enabled = await manager.enable(id);
      assert.equal(enabled.ok, true, enabled.ok ? '' : enabled.error.message);
      assert.equal(enabled.extension.status, 'ready');
    }

    manager.setPanelOpen(failId, true);
    sent.length = 0;
    const failSave = await manager.sendPanelMessage(failId, {
      type: 'sidetone.saveSettings',
      payload: { requestId: 'reload-fail', patch: { label: 'ReloadFail' } },
    });
    assert.equal(failSave.ok, false);
    assert.equal(failSave.error.code, 'OBS_NOT_CONNECTED');
    const failReply = panelResponseWithId(sent, 'reload-fail');
    assert.equal(failReply.ok, false);
    assert.equal(failReply.error.code, 'OBS_NOT_CONNECTED');
    assert.equal(manager.listInstalled().find((entry) => entry.id === failId).status, 'error');
    assert.equal(manager.listInstalled().find((entry) => entry.id === failId).enabled, false);
    sent.length = 0;
    const failAfter = await manager.sendPanelMessage(failId, {
      type: 'sidetone.getSoundLibrary',
      payload: { requestId: 'after-reload-fail' },
    });
    assert.equal(failAfter.ok, false);
    assert.equal(failAfter.error.code, 'LOAD_FAILED');
    assert.equal(sent.length, 0, 'the closed host panel state gets no further response');

    manager.setPanelOpen(needsId, true);
    sent.length = 0;
    const needsSave = await manager.sendPanelMessage(needsId, {
      type: 'sidetone.saveSettings',
      payload: { requestId: 'needs-setup', patch: { label: 'NeedsSetup' } },
    });
    assert.equal(needsSave.ok, true);
    const needsReply = panelResponseWithId(sent, 'needs-setup');
    assert.equal(needsReply.ok, true);
    assert.equal(needsReply.result.status, 'needs_setup');
    assert.equal(manager.listInstalled().find((entry) => entry.id === needsId).status, 'needs_setup');
    sent.length = 0;
    const needsAfter = await manager.sendPanelMessage(needsId, {
      type: 'sidetone.getSoundLibrary',
      payload: { requestId: 'after-needs-setup' },
    });
    assert.equal(needsAfter.ok, false);
    assert.equal(needsAfter.error.code, 'LOAD_FAILED');
    assert.equal(sent.length, 0, 'the panel is closed for host requests after needs_setup');
  } finally {
    await manager.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
