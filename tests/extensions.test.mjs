// Step-1 extension contract: manifest, index, sound.play signal, status, error
// object and the standalone test extension fixture.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import {
  EXTENSION_ERROR_CODES,
  EXTENSION_ICON_MAX_BYTES,
  EXTENSION_INDEX_FILE,
  EXTENSION_INDEX_SCHEMA_VERSION,
  EXTENSION_LOG_BUFFER_LINES,
  EXTENSION_MANIFEST_FILE,
  EXTENSION_MANIFEST_MAX_BYTES,
  EXTENSION_MAX_SECRETS,
  EXTENSION_PERMISSION_LABELS,
  EXTENSION_PERMISSIONS,
  EXTENSION_SCHEMA_MAX_PROPERTIES,
  EXTENSION_STATUSES,
  EXTENSION_STATUS_LABELS,
  EXTENSION_TRIGGERS,
  EXTENSION_TRUSTED_OWNERS,
  SOUND_PLAY_SOURCES,
  compareExtensionVersions,
  extensionAuthorFromRepo,
  extensionStatusLabel,
  isNewerExtensionRelease,
  isExtensionSecretName,
  isExtensionStatus,
  isSemver,
  isSha256,
  validateExtensionError,
  validateExtensionIndex,
  validateExtensionManifest,
  validateExtensionPanelMessage,
  validateSoundPlaySignal,
} from '../dist/renderer/shared/extensions.js';

const require = createRequire(import.meta.url);
const mainExtensions = require('../dist/src/shared/extensions.js');
const { readZip } = require('../dist/electron/library-pack.js');

const fixtures = new URL('./fixtures/extensions/', import.meta.url);
const extensionDir = new URL('./sidetone-test-extension/', fixtures);
const fixture = (name) => readFileSync(new URL(name, fixtures));
const extensionFile = (name) => readFileSync(new URL(name, extensionDir));
const json = (url) => JSON.parse(readFileSync(url, 'utf8'));

const validManifest = {
  id: 'sidetone-camera-fx',
  name: 'Camera FX',
  version: '0.1.0',
  description: 'Runs an OBS action when a sound plays.',
  icon: 'assets/icon.png',
  entry: 'main.mjs',
  permissions: [
    { name: 'obs', reason: 'Connects to OBS to run the action you chose.' },
    { name: 'local-overlay', reason: 'Starts a local server for the overlay in OBS.' },
  ],
  triggers: ['sound.play'],
  sounds: ['abc123', 'flashbang'],
  settings: {
    type: 'object',
    properties: { scene: { type: 'string', title: 'Scene' } },
    required: ['scene'],
    additionalProperties: false,
  },
};

const validSignal = {
  type: 'sound.play',
  soundId: 'abc123',
  name: 'Flashbang',
  tags: ['meme'],
  volume: 0.8,
  source: 'deck',
  timestamp: 1766172000000,
};

const validError = {
  state: 'error',
  code: 'OBS_NOT_CONNECTED',
  message: 'OBS is not connected.',
  recoverable: true,
};

const validIndexEntry = {
  id: 'sidetone-camera-fx',
  name: 'Camera FX',
  description: 'Runs an OBS action when a sound plays.',
  repo: 'GekkeTovie/sidetone-camera-fx',
  releaseTag: 'v0.1.0',
  asset: 'sidetone-camera-fx-0.1.0.zip',
  sha256: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
};

const validIndex = { schemaVersion: 1, extensions: [validIndexEntry] };

function errorsOf(result) {
  assert.equal(result.ok, false, 'expected validation to fail');
  return result.errors.join('; ');
}

function manifestErrors(overrides = {}) {
  return errorsOf(validateExtensionManifest({ ...validManifest, ...overrides }));
}

function signalErrors(overrides = {}) {
  return errorsOf(validateSoundPlaySignal({ ...validSignal, ...overrides }));
}

function errorObjectErrors(overrides = {}) {
  return errorsOf(validateExtensionError({ ...validError, ...overrides }));
}

function indexErrors(entryOverrides = {}, topOverrides = {}) {
  return errorsOf(
    validateExtensionIndex({
      ...validIndex,
      ...topOverrides,
      extensions: [{ ...validIndexEntry, ...entryOverrides }],
    }),
  );
}

test('the contract constants use the agreed names and values', () => {
  assert.equal(EXTENSION_MANIFEST_FILE, 'sidetone-extension.json');
  assert.equal(EXTENSION_INDEX_FILE, 'extensions/index.json');
  assert.equal(EXTENSION_INDEX_SCHEMA_VERSION, 1);
  assert.deepEqual(EXTENSION_PERMISSIONS, ['obs', 'local-overlay', 'network']);
  assert.deepEqual(EXTENSION_PERMISSION_LABELS, {
    obs: 'Connect to OBS',
    'local-overlay': 'Run a local overlay',
    network: 'Use the network',
  });
  assert.deepEqual(EXTENSION_TRIGGERS, ['sound.play']);
  assert.deepEqual(EXTENSION_TRUSTED_OWNERS, ['Dolfijn004', 'GekkeTovie']);
  assert.equal(EXTENSION_MANIFEST_MAX_BYTES, 256 * 1024);
  assert.equal(EXTENSION_ICON_MAX_BYTES, 2 * 1024 * 1024);
  assert.equal(EXTENSION_SCHEMA_MAX_PROPERTIES, 100);
  assert.equal(EXTENSION_LOG_BUFFER_LINES, 50);
  assert.deepEqual(SOUND_PLAY_SOURCES, ['deck', 'hotkey', 'ui', 'preview']);
  assert.deepEqual(EXTENSION_STATUSES, ['off', 'ready', 'needs_setup', 'error']);
  assert.deepEqual(EXTENSION_STATUS_LABELS, {
    off: 'Off',
    ready: 'Ready',
    needs_setup: 'Needs setup',
    error: 'Error',
  });
  assert.deepEqual(EXTENSION_ERROR_CODES, [
    'OBS_NOT_CONNECTED',
    'OBS_AUTH_FAILED',
    'OVERLAY_PORT_IN_USE',
    'INVALID_CONFIG',
    'ASSET_MISSING',
    'INDEX_UNAVAILABLE',
    'EXTENSION_NOT_FOUND',
    'DOWNLOAD_FAILED',
    'HASH_MISMATCH',
    'INVALID_PACKAGE',
    'INSTALL_FAILED',
    'LOAD_FAILED',
    'SECRET_STORE_UNAVAILABLE',
  ]);
});

test('the author is the owner part of the extension repository', () => {
  assert.equal(extensionAuthorFromRepo('Dolfijn004/sidetone-webhook'), 'Dolfijn004');
  assert.equal(extensionAuthorFromRepo('GekkeTovie/sidetone-camera-fx'), 'GekkeTovie');
  assert.equal(extensionAuthorFromRepo('tovie/plain-extension'), 'tovie');
  for (const repo of [
    undefined,
    null,
    '',
    42,
    {},
    'onlyname',
    'a/b/c',
    '/repo',
    'owner/',
    'owner/..',
    'https://github.com/Dolfijn004/sidetone-webhook',
    'Dolfijn004/sidetone webhook',
  ]) {
    assert.equal(extensionAuthorFromRepo(repo), undefined, `invalid repo: ${String(repo)}`);
  }
});

test('a complete manifest with permission objects and sound ids is valid', () => {
  const result = validateExtensionManifest(validManifest);
  assert.equal(result.ok, true);
  assert.deepEqual(result.value, validManifest);

  const any = validateExtensionManifest({
    ...validManifest,
    sounds: 'any',
    permissions: [],
    triggers: [],
    version: '0.1.0-beta.1+build.5',
    entry: 'index.js',
    icon: 'assets/ICON.PNG',
  });
  assert.equal(any.ok, true, 'empty lists, "any" sounds, .js entries and prerelease semver are valid');

  assert.equal(validateExtensionManifest({ ...validManifest, sounds: [] }).ok, true);
});

test('soundSettings is an optional JSON Schema object for per-sound settings', () => {
  const soundSettings = {
    type: 'object',
    properties: {
      label: { type: 'string', title: 'Label', default: 'Hello' },
      loud: { type: 'boolean', title: 'Loud' },
    },
    required: ['label'],
    additionalProperties: false,
  };
  const result = validateExtensionManifest({ ...validManifest, soundSettings });
  assert.equal(result.ok, true, result.ok ? '' : result.errors.join('; '));
  assert.deepEqual(result.value.soundSettings, soundSettings);
  assert.equal(validateExtensionManifest(validManifest).ok, true, 'soundSettings may be omitted');

  for (const [soundSettings, pattern] of [
    [null, /soundSettings must be a JSON Schema object with type "object"/],
    [[], /soundSettings must be a JSON Schema object with type "object"/],
    ['object', /soundSettings must be a JSON Schema object with type "object"/],
    [{}, /soundSettings must be a JSON Schema object with type "object"/],
    [{ properties: {} }, /soundSettings must be a JSON Schema object with type "object"/],
    [{ type: 'array' }, /soundSettings must be a JSON Schema object with type "object"/],
    [{ type: 'object', properties: [] }, /soundSettings must be a JSON Schema object with type "object"/],
    [
      { type: 'object', properties: { note: { type: 'banana' } } },
      /soundSettings must be a JSON Schema object with type "object"/,
    ],
  ]) {
    assert.match(manifestErrors({ soundSettings }), pattern, JSON.stringify(soundSettings));
  }
});

test('secrets are optional declared names with strict limits', () => {
  const secrets = [
    { name: 'obs.password', title: 'OBS WebSocket password', description: 'Used to log in to OBS WebSocket.' },
    { name: 'obs-username', title: 'OBS username' },
  ];
  const migrated = [{ name: 'header.value', title: 'Header value', migrateFrom: 'headerValue' }];
  const valid = validateExtensionManifest({ ...validManifest, secrets: [...secrets, ...migrated] });
  assert.equal(valid.ok, true, valid.ok ? '' : valid.errors.join('; '));
  assert.deepEqual(valid.value.secrets, [...secrets, ...migrated]);
  assert.equal(validateExtensionManifest({ ...validManifest, secrets: [] }).ok, true);
  assert.equal(validateExtensionManifest(validManifest).ok, true, 'secrets may be omitted');

  const tooMany = Array.from({ length: EXTENSION_MAX_SECRETS + 1 }, (_, index) => ({
    name: `secret-${index}`,
    title: `Secret ${index}`,
  }));
  for (const [value, pattern] of [
    ['obs.password', /secrets must be a list/],
    [tooMany, /secrets may have at most 10 entries/],
    [[null], /secrets\[0\] must be an object with name and title/],
    [[{ name: 'OBS_PASSWORD', title: 'OBS' }], /secrets\[0\]\.name must be/],
    [[{ name: 'obs..password', title: 'OBS' }], /secrets\[0\]\.name must be/],
    [[{ name: '.obs', title: 'OBS' }], /secrets\[0\]\.name must be/],
    [[{ name: 'obs/password', title: 'OBS' }], /secrets\[0\]\.name must be/],
    [[{ name: 'a'.repeat(65), title: 'OBS' }], /secrets\[0\]\.name must be/],
    [
      [
        { name: 'obs.password', title: 'One' },
        { name: 'obs.password', title: 'Two' },
      ],
      /secrets\[1\]\.name is used more than once/,
    ],
    [[{ name: 'obs.password', title: '   ' }], /secrets\[0\]\.title must be/],
    [[{ name: 'obs.password', title: 'x'.repeat(81) }], /secrets\[0\]\.title must be/],
    [[{ name: 'obs.password', title: 'OBS', description: 7 }], /secrets\[0\]\.description must be/],
    [[{ name: 'obs.password', title: 'OBS', description: 'x'.repeat(201) }], /secrets\[0\]\.description must be/],
    [[{ name: 'obs.password', title: 'OBS', extra: true }], /secrets\[0\]\.extra is not allowed/],
    [
      [{ name: 'header.value', title: 'Header', migrateFrom: 'header value' }],
      /secrets\[0\]\.migrateFrom must be a flat settings key/,
    ],
    [
      [{ name: 'header.value', title: 'Header', migrateFrom: 'x'.repeat(81) }],
      /secrets\[0\]\.migrateFrom must be a flat settings key/,
    ],
    [[{ name: 'header.value', title: 'Header', migrateFrom: 7 }], /secrets\[0\]\.migrateFrom must be a flat settings key/],
  ]) {
    assert.match(manifestErrors({ secrets: value }), pattern, JSON.stringify(value));
  }
  assert.equal(isExtensionSecretName('obs.password'), true);
  assert.equal(isExtensionSecretName('obs-username'), true);
  for (const bad of ['', 'OBS', '.obs', 'obs.', 'obs..password', 'obs_password', 'a/b', 7, null]) {
    assert.equal(isExtensionSecretName(bad), false, String(bad));
  }
});

test('semver versions are checked strictly', () => {
  for (const value of ['0.0.0', '1.2.3', '0.1.0-beta.1', '0.1.0+build.5', '1.0.0-rc.1+exp.sha']) {
    assert.equal(isSemver(value), true, value);
  }
  for (const value of ['1', '1.0', 'v0.1.0', '01.0.0', '1.0.0-01', '1.0.0-', '1.0.0.0', 1, null]) {
    assert.equal(isSemver(value), false, String(value));
  }
});

test('extension versions compare in semver order for update notices', () => {
  assert.equal(compareExtensionVersions('0.2.0', '0.1.0') > 0, true);
  assert.equal(compareExtensionVersions('0.1.0', '0.2.0') < 0, true);
  assert.equal(compareExtensionVersions('1.0.0', '1.0.0'), 0);
  assert.equal(compareExtensionVersions('0.10.0', '0.9.0') > 0, true);
  assert.equal(compareExtensionVersions('1.0.0', '1.0.0-rc.1') > 0, true);
  assert.equal(compareExtensionVersions('1.0.0-rc.1', '1.0.0-beta.2') > 0, true);
  assert.equal(compareExtensionVersions('1.0.0-alpha.2', '1.0.0-alpha.10') < 0, true);
  assert.equal(compareExtensionVersions('not-a-version', '0.1.0'), null);
  assert.equal(isNewerExtensionRelease('v0.2.0', '0.1.0'), true);
  assert.equal(isNewerExtensionRelease('0.2.0', '0.1.0'), true);
  assert.equal(isNewerExtensionRelease('v0.1.0', '0.1.0'), false);
  assert.equal(isNewerExtensionRelease('v0.0.9', '0.1.0'), false);
  assert.equal(isNewerExtensionRelease('v1.0.0-beta.1', '0.9.0'), true);
  assert.equal(isNewerExtensionRelease('v1.0.0-beta.1', '1.0.0'), false);
  assert.equal(isNewerExtensionRelease('v0.2.0', 'not-semver'), false);
  assert.equal(isNewerExtensionRelease('not-semver', '0.1.0'), false);
  assert.equal(isNewerExtensionRelease('', '0.1.0'), false);
});

test('invalid manifests are rejected with useful errors', () => {
  assert.match(errorsOf(validateExtensionManifest(null)), /manifest must be a JSON object/);
  assert.match(errorsOf(validateExtensionManifest([])), /manifest must be a JSON object/);
  assert.match(errorsOf(validateExtensionManifest({})), /id must be/);
  assert.match(errorsOf(validateExtensionManifest({})), /settings must be a JSON Schema object/);

  assert.match(manifestErrors({ id: 'Camera_FX' }), /id must be/);
  assert.match(manifestErrors({ id: `a-${'b'.repeat(70)}` }), /id must be/);
  assert.match(manifestErrors({ name: '   ' }), /name must be/);
  assert.match(manifestErrors({ version: 'v0.1.0' }), /version must be semver/);
  assert.match(manifestErrors({ description: '' }), /description must be/);

  for (const icon of [
    '../icon.png',
    '/icon.png',
    'assets\\icon.png',
    'icon.jpg',
    'icon.svg',
    'C:icon.png',
    'assets./icon.png',
    'con.png',
    'CONIN$.png',
    'CONOUT$.png',
    'CLOCK$.png',
  ]) {
    assert.match(manifestErrors({ icon }), /icon must be/, icon);
  }
  for (const entry of ['../main.mjs', '/main.mjs', 'main.cjs', 'main.json', 'lib\\main.mjs', 'con/main.mjs', 'CONIN$/main.mjs']) {
    assert.match(manifestErrors({ entry }), /entry must be a relative path/, entry);
  }

  assert.match(manifestErrors({ permissions: 'obs' }), /permissions must be a list/);
  assert.match(manifestErrors({ permissions: ['obs'] }), /permissions\[0\] must be an object/);
  assert.match(
    manifestErrors({ permissions: [{ name: 'screen', reason: 'Reads the screen.' }] }),
    /permissions\[0\]\.name must be one of: obs, local-overlay, network/,
  );
  assert.match(
    manifestErrors({ permissions: [{ name: 'obs', reason: '   ' }] }),
    /permissions\[0\]\.reason must be/,
  );
  assert.match(
    manifestErrors({
      permissions: [
        { name: 'obs', reason: 'One.' },
        { name: 'obs', reason: 'Two.' },
      ],
    }),
    /permissions\[1\]\.name is used more than once/,
  );
  assert.match(
    manifestErrors({ permissions: [{ name: 'obs', reason: 'One.', extra: true }] }),
    /permissions\[0\]\.extra is not allowed/,
  );

  assert.match(manifestErrors({ triggers: 'sound.play' }), /triggers must be a list/);
  assert.match(manifestErrors({ triggers: ['sound.stop'] }), /triggers\[0\] must be one of: sound\.play/);
  assert.match(
    manifestErrors({ triggers: ['sound.play', 'sound.play'] }),
    /triggers\[1\] is used more than once/,
  );

  const withNetwork = validateExtensionManifest({
    ...validManifest,
    permissions: [{ name: 'network', reason: 'Send sound events to your own webhook URL.' }],
  });
  assert.equal(withNetwork.ok, true, withNetwork.ok ? '' : withNetwork.errors.join('; '));
  assert.equal(EXTENSION_PERMISSION_LABELS.network, 'Use the network');

  assert.match(manifestErrors({ sounds: 'all' }), /sounds must be "any" or a list of sound ids/);
  assert.match(manifestErrors({ sounds: ['abc123', ''] }), /sounds\[1\] must be a non-empty sound id/);
  assert.match(manifestErrors({ sounds: ['abc123', ' abc123'] }), /sounds\[1\] must be a non-empty sound id/);
  assert.match(
    manifestErrors({ sounds: ['abc123', 'abc123'] }),
    /sounds\[1\] is used more than once/,
  );

  for (const settings of [
    null,
    [],
    'object',
    true,
    {},
    { properties: {} },
    { type: 'banana', properties: 5 },
    { type: 'object', properties: [] },
    { type: 'object', properties: { scene: 'text' } },
    { type: 'object', properties: { scene: { type: 'banana' } } },
    { type: 'object', required: [7] },
    { type: 'object', additionalProperties: 'yes' },
  ]) {
    assert.match(manifestErrors({ settings }), /settings must be a JSON Schema object with type "object"/, JSON.stringify(settings));
  }
  assert.match(manifestErrors({ extra: true }), /extra is not allowed/);
});

test('settings schemas have a property, node and depth limit', () => {
  const many = (count) =>
    Object.fromEntries(
      Array.from({ length: count }, (_, index) => [`field${index}`, { type: 'string' }]),
    );
  const atLimit = validateExtensionManifest({
    ...validManifest,
    settings: { type: 'object', properties: many(EXTENSION_SCHEMA_MAX_PROPERTIES) },
    soundSettings: { type: 'object', properties: many(EXTENSION_SCHEMA_MAX_PROPERTIES) },
  });
  assert.equal(atLimit.ok, true, atLimit.ok ? '' : atLimit.errors.join('; '));

  for (const key of ['settings', 'soundSettings']) {
    assert.match(
      manifestErrors({ [key]: { type: 'object', properties: many(EXTENSION_SCHEMA_MAX_PROPERTIES + 1) } }),
      new RegExp(`${key} must be a JSON Schema object with type \\"object\\"`),
      key,
    );
    let deep = { type: 'string' };
    for (let depth = 0; depth < 21; depth += 1) deep = { type: 'object', additionalProperties: deep };
    assert.match(
      manifestErrors({ [key]: deep }),
      new RegExp(`${key} must be a JSON Schema object with type \\"object\\"`),
      `${key} depth`,
    );
  }

  const nested = () => {
    let node = { type: 'string' };
    for (let level = 0; level < 9; level += 1) {
      node = { type: 'object', additionalProperties: node };
    }
    return node;
  };
  const nestedProperties = (count) =>
    Object.fromEntries(
      Array.from({ length: count }, (_, index) => [`field${index}`, nested()]),
    );
  // 99 * 10 nodes + the root stays inside the 1000-node budget; 100 * 10 + 1 is over it.
  const insideNodes = validateExtensionManifest({
    ...validManifest,
    settings: { type: 'object', properties: nestedProperties(99) },
  });
  assert.equal(insideNodes.ok, true, insideNodes.ok ? '' : insideNodes.errors.join('; '));
  assert.match(
    manifestErrors({ settings: { type: 'object', properties: nestedProperties(100) } }),
    /settings must be a JSON Schema object with type "object"/,
    'node budget',
  );
});

test('the production index lists the released webhook extension, and the test index lists only the fixture', () => {
  const production = json(new URL('../extensions/index.json', import.meta.url));
  const productionResult = validateExtensionIndex(production);
  assert.equal(productionResult.ok, true, productionResult.ok ? '' : productionResult.errors.join('; '));
  assert.deepEqual(production, {
    schemaVersion: 1,
    extensions: [
      {
        id: 'sidetone-webhook',
        name: 'Webhook',
        description: 'Sends an HTTP request when a sound plays.',
        repo: 'Dolfijn004/sidetone-webhook',
        releaseTag: 'v0.3.0',
        asset: 'sidetone-webhook-0.3.0.zip',
        sha256: 'a9eb009db317cf4568b74cd6e909a91439af5ffcdb6a5667609c7c201b050350',
        iconUrl: 'https://raw.githubusercontent.com/Dolfijn004/sidetone-webhook/main/icon.png',
      },
    ],
  });
  assert.deepEqual(
    production.extensions.map((entry) => entry.id),
    ['sidetone-webhook'],
    'the test extension is never in the production index',
  );

  const testIndex = json(new URL('test-index.json', fixtures));
  const testResult = validateExtensionIndex(testIndex);
  assert.equal(testResult.ok, true);
  assert.deepEqual(testResult.value, testIndex);
  assert.deepEqual(
    testIndex.extensions.map((entry) => entry.id),
    ['sidetone-test-extension'],
  );
});

test('invalid index files and entries are rejected', () => {
  assert.match(errorsOf(validateExtensionIndex(null)), /index must be a JSON object/);
  assert.match(errorsOf(validateExtensionIndex({ ...validIndex, schemaVersion: 2 })), /schemaVersion must be 1/);
  assert.match(errorsOf(validateExtensionIndex({ schemaVersion: 1, extensions: {} })), /extensions must be a list/);
  assert.match(errorsOf(validateExtensionIndex({ ...validIndex, extra: true })), /extra is not allowed/);

  assert.match(indexErrors({ id: 'Camera_FX' }), /extensions\[0\]\.id must be/);
  assert.match(indexErrors({ name: '' }), /extensions\[0\]\.name must be/);
  assert.match(indexErrors({ description: '' }), /extensions\[0\]\.description must be/);
  for (const repo of ['https://github.com/a/b', 'onlyname', 'a/b/c', 'owner/..', '/repo']) {
    assert.match(indexErrors({ repo }), /extensions\[0\]\.repo must be "owner\/repo"/, repo);
  }
  for (const repo of ['example/sidetone-webhook', 'attacker/sidetone-camera-fx']) {
    assert.match(indexErrors({ repo }), /extensions\[0\]\.repo must belong to a first-party owner/, repo);
  }
  assert.equal(
    validateExtensionIndex({
      schemaVersion: 1,
      extensions: [{ ...validIndexEntry, repo: 'Dolfijn004/sidetone-webhook' }],
    }).ok,
    true,
    'Dolfijn004 is a first-party owner',
  );
  assert.equal(validateExtensionIndex(validIndex).ok, true, 'GekkeTovie is a first-party owner');
  for (const releaseTag of ['v 0.1.0', '../v0.1.0', '', 7]) {
    assert.match(indexErrors({ releaseTag }), /extensions\[0\]\.releaseTag must be/, String(releaseTag));
  }
  for (const asset of ['extension.zip.exe', 'sub/extension.zip', 'extension.tar.gz', '.zip', '']) {
    assert.match(indexErrors({ asset }), /extensions\[0\]\.asset must be a \.zip file name/, asset);
  }
  for (const sha256 of ['abc', 'A'.repeat(64), 'a'.repeat(63), 'a'.repeat(65), 7]) {
    assert.match(
      indexErrors({ sha256 }),
      /extensions\[0\]\.sha256 must be 64 lowercase hex characters/,
      String(sha256),
    );
  }
  const iconRepo = 'GekkeTovie/sidetone-camera-fx';
  const validIconUrl = `https://raw.githubusercontent.com/${iconRepo}/main/icon.png`;
  assert.equal(
    validateExtensionIndex({
      schemaVersion: 1,
      extensions: [{ ...validIndexEntry, iconUrl: validIconUrl }],
    }).ok,
    true,
    'an icon URL in the extension own repository is valid',
  );
  assert.equal(
    validateExtensionIndex({
      schemaVersion: 1,
      extensions: [
        {
          ...validIndexEntry,
          iconUrl: 'https://raw.githubusercontent.com/GekkeTovie/sidetone-camera-fx/v0.1.0/assets/icon.png',
        },
      ],
    }).ok,
    true,
    'a tag and nested icon path are valid',
  );
  for (const iconUrl of [
    '',
    7,
    'http://raw.githubusercontent.com/GekkeTovie/sidetone-camera-fx/main/icon.png',
    'https://github.com/GekkeTovie/sidetone-camera-fx/raw/main/icon.png',
    'https://raw.githubusercontent.com.evil.test/GekkeTovie/sidetone-camera-fx/main/icon.png',
    'https://user:pass@raw.githubusercontent.com/GekkeTovie/sidetone-camera-fx/main/icon.png',
    'https://raw.githubusercontent.com:443/GekkeTovie/sidetone-camera-fx/main/icon.png',
    'https://raw.githubusercontent.com/GekkeTovie/sidetone-camera-fx/main/icon.png?raw=1',
    'https://raw.githubusercontent.com/GekkeTovie/sidetone-camera-fx/main/icon.png#x',
    'https://raw.githubusercontent.com/GekkeTovie/sidetone-camera-fx/main/icon.svg',
    'https://raw.githubusercontent.com/GekkeTovie/other-repo/main/icon.png',
    'https://raw.githubusercontent.com/attacker/sidetone-camera-fx/main/icon.png',
    'https://raw.githubusercontent.com/GekkeTovie/sidetone-camera-fx/../other/main/icon.png',
    'https://raw.githubusercontent.com/GekkeTovie/sidetone-camera-fx/main/%2e%2e/icon.png',
    'https://raw.githubusercontent.com/GekkeTovie/sidetone-camera-fx/main/icon.png/',
    `https://raw.githubusercontent.com/${iconRepo}/main/${'a'.repeat(400)}.png`,
  ]) {
    assert.match(
      indexErrors({ iconUrl }),
      /extensions\[0\]\.iconUrl must be an HTTPS URL to a \.png file in the extension's own GitHub repository/,
      String(iconUrl),
    );
  }
  assert.match(indexErrors({ extra: true }), /extensions\[0\]\.extra is not allowed/);
  assert.match(
    errorsOf(
      validateExtensionIndex({
        schemaVersion: 1,
        extensions: [validIndexEntry, { ...validIndexEntry, asset: 'other.zip' }],
      }),
    ),
    /extensions\[1\]\.id is used more than once/,
  );
  assert.equal(isSha256('a'.repeat(64)), true);
  assert.equal(isSha256('A'.repeat(64)), false);
});

test('a sound.play signal must have the exact agreed shape', () => {
  const result = validateSoundPlaySignal(validSignal);
  assert.equal(result.ok, true);
  assert.deepEqual(result.value, validSignal);

  for (const source of SOUND_PLAY_SOURCES) {
    assert.equal(validateSoundPlaySignal({ ...validSignal, source }).ok, true, source);
  }
  assert.equal(validateSoundPlaySignal({ ...validSignal, volume: 0, tags: [], timestamp: 0 }).ok, true);
  assert.equal(validateSoundPlaySignal({ ...validSignal, volume: 1 }).ok, true);

  assert.match(errorsOf(validateSoundPlaySignal(null)), /signal must be a JSON object/);
  assert.match(signalErrors({ type: 'sound.stop' }), /type must be "sound\.play"/);
  for (const soundId of ['', ' abc123', 7, null]) {
    assert.match(signalErrors({ soundId }), /soundId must be a non-empty sound id/, String(soundId));
  }
  assert.match(signalErrors({ name: '' }), /name must be/);
  for (const tags of ['meme', [7], [''], null]) {
    assert.match(signalErrors({ tags }), /tags must be a list of non-empty strings/, String(tags));
  }
  for (const volume of [-0.1, 1.1, '0.8', NaN, Infinity, null]) {
    assert.match(signalErrors({ volume }), /volume must be a number from 0 to 1/, String(volume));
  }
  for (const source of ['tray', 'api', '', 1]) {
    assert.match(signalErrors({ source }), /source must be one of: deck, hotkey, ui, preview/, String(source));
  }
  for (const timestamp of [-1, 1766172000000.5, '1766172000000', NaN, Infinity, null]) {
    assert.match(signalErrors({ timestamp }), /timestamp must be a non-negative whole number/, String(timestamp));
  }
  assert.match(signalErrors({ extra: true }), /extra is not allowed/);
});

test('status values map to the four UI labels', () => {
  const expected = [
    ['off', 'Off'],
    ['ready', 'Ready'],
    ['needs_setup', 'Needs setup'],
    ['error', 'Error'],
  ];
  for (const [machine, label] of expected) {
    assert.equal(isExtensionStatus(machine), true, machine);
    assert.equal(extensionStatusLabel(machine), label, machine);
  }
  for (const value of ['Off', 'needs-setup', 'READY', '', null, undefined, 1, {}]) {
    assert.equal(isExtensionStatus(value), false, String(value));
    assert.equal(extensionStatusLabel(value), '', String(value));
  }
});

test('the error object accepts the first agreed codes and rejects bad fields', () => {
  const result = validateExtensionError(validError);
  assert.equal(result.ok, true);
  assert.deepEqual(result.value, validError);

  for (const code of EXTENSION_ERROR_CODES) {
    assert.equal(validateExtensionError({ ...validError, code }).ok, true, code);
  }
  assert.equal(validateExtensionError({ ...validError, recoverable: false }).ok, true);

  assert.match(errorsOf(validateExtensionError(null)), /error must be a JSON object/);
  assert.match(errorObjectErrors({ state: 'ready' }), /state must be "error"/);
  for (const code of ['OBS_TIMEOUT', 'obs_not_connected', '', 7]) {
    assert.match(errorObjectErrors({ code }), /code must be one of:/, String(code));
  }
  assert.match(errorObjectErrors({ message: '' }), /message must be/);
  for (const recoverable of ['true', 1, null]) {
    assert.match(errorObjectErrors({ recoverable }), /recoverable must be true or false/, String(recoverable));
  }
  assert.match(errorObjectErrors({ extra: true }), /extra is not allowed/);
});

test('the test extension fixture has a valid manifest, entry and PNG icon', () => {
  const manifest = json(new URL('sidetone-extension.json', extensionDir));
  const result = validateExtensionManifest(manifest);
  assert.equal(result.ok, true, result.ok ? '' : result.errors.join('; '));
  assert.equal(manifest.id, 'sidetone-test-extension');
  assert.equal(manifest.version, '0.1.0');
  assert.deepEqual(manifest.permissions, []);
  assert.deepEqual(manifest.triggers, ['sound.play']);
  assert.equal(manifest.sounds, 'any');
  assert.equal(manifest.soundSettings.type, 'object');
  assert.deepEqual(Object.keys(manifest.soundSettings.properties), ['label', 'loud', 'mode']);
  assert.equal(manifest.soundSettings.required.includes('label'), true);

  const icon = extensionFile(manifest.icon);
  assert.deepEqual([...icon.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'the icon is a PNG');
  const entry = extensionFile(manifest.entry);
  assert.ok(entry.length > 0, 'the entry file exists and is not empty');
});

test('the test extension logs only sound.play signals to the console', async () => {
  const manifest = json(new URL('sidetone-extension.json', extensionDir));
  const source = extensionFile(manifest.entry).toString('utf8');
  assert.equal(/^\s*import\s/m.test(source), false, 'the test extension loads no modules');
  assert.equal(/\brequire\s*\(/.test(source), false, 'the test extension loads no modules');
  for (const forbidden of ['fetch', 'WebSocket', 'node:net', 'node:http', 'node:https', 'createServer']) {
    assert.equal(source.includes(forbidden), false, `the test extension does not use ${forbidden}`);
  }

  const extension = await import(new URL('main.mjs', extensionDir).href);
  assert.equal(typeof extension.onEnable, 'function');
  assert.equal(typeof extension.onDisable, 'function');
  assert.equal(typeof extension.onSignal, 'function');
  assert.equal(extension.default.onEnable, extension.onEnable);
  assert.equal(extension.default.onDisable, extension.onDisable);
  assert.equal(extension.default.onSignal, extension.onSignal);
  assert.equal(validateSoundPlaySignal(validSignal).ok, true);

  const logs = [];
  const original = console.log;
  console.log = (...args) => {
    logs.push(args.map(String).join(' '));
  };
  try {
    await extension.onEnable({ id: 'sidetone-test-extension', version: '0.1.0', directory: '/tmp/test' });
    assert.equal(logs.length, 1);
    assert.match(logs[0], /\[sidetone-test-extension\] onEnable/);
    assert.match(logs[0], /sidetone-test-extension/);

    await extension.onDisable();
    assert.equal(logs.length, 2);
    assert.match(logs[1], /\[sidetone-test-extension\] onDisable/);

    assert.equal(extension.onSignal(validSignal), true);
    assert.equal(logs.length, 3);
    assert.match(logs[2], /\[sidetone-test-extension\] sound\.play/);
    assert.match(logs[2], /abc123/);
    assert.match(logs[2], /Flashbang/);
    assert.match(logs[2], /"source":"deck"/);
    assert.match(logs[2], / choice null$/);

    assert.equal(extension.onSignal(validSignal, { choice: { label: 'Saved', loud: true, mode: 'long' } }), true);
    assert.equal(logs.length, 4);
    assert.match(logs[3], / choice \{"label":"Saved","loud":true,"mode":"long"\}$/);

    assert.equal(extension.onSignal({ ...validSignal, type: 'sound.stop' }), false);
    assert.equal(extension.onSignal(null), false);
    assert.equal(extension.onSignal({}), false);
    assert.equal(logs.length, 4, 'signals other than sound.play are ignored');
  } finally {
    console.log = original;
  }
});

test('the fixture release zip, checksum file and test index agree', () => {
  const asset = 'sidetone-test-extension-0.1.0.zip';
  const zip = fixture(asset);
  const hash = createHash('sha256').update(zip).digest('hex');
  const testIndex = json(new URL('test-index.json', fixtures));
  const [entry] = testIndex.extensions;

  assert.equal(entry.id, 'sidetone-test-extension');
  assert.equal(entry.asset, asset);
  assert.equal(entry.releaseTag, 'v0.1.0');
  assert.equal(entry.repo, 'Dolfijn004/sidetone-test-extension');
  assert.equal(entry.sha256, hash, 'the index hash matches the exact zip bytes');
  assert.equal(fixture(`${asset}.sha256`).toString('utf8'), `${hash}  ${asset}\n`);
  assert.equal(validateExtensionIndex(testIndex).ok, true);

  const files = readZip(zip);
  assert.deepEqual([...files.keys()].sort(), ['icon.png', 'main.mjs', 'sidetone-extension.json']);
  for (const name of ['icon.png', 'main.mjs', 'sidetone-extension.json']) {
    assert.deepEqual(files.get(name), extensionFile(name), `${name} in the zip matches the fixture`);
  }
  assert.equal(validateExtensionManifest(JSON.parse(files.get('sidetone-extension.json').toString('utf8'))).ok, true);
});

test('the JSON examples in EXTENSIONS.md match the validators', () => {
  const doc = readFileSync(new URL('../EXTENSIONS.md', import.meta.url), 'utf8');
  const blocks = [...doc.matchAll(/```json\r?\n([\s\S]*?)```/g)].map((match) => JSON.parse(match[1]));
  const seen = new Set();

  for (const block of blocks) {
    if (Array.isArray(block)) {
      seen.add('permissions');
      const result = validateExtensionManifest({ ...validManifest, permissions: block });
      assert.equal(result.ok, true, 'the permission example is valid');
    } else if ('schemaVersion' in block) {
      seen.add('index');
      assert.equal(validateExtensionIndex(block).ok, true, 'the index example is valid');
    } else if ('permissions' in block) {
      seen.add('manifest');
      assert.equal(validateExtensionManifest(block).ok, true, 'the manifest example is valid');
    } else if ('repo' in block && 'releaseTag' in block) {
      seen.add('index entry');
      assert.equal(validateExtensionIndex({ ...validIndex, extensions: [block] }).ok, true, 'the index entry example is valid');
    } else if (block.type === 'sound.play') {
      seen.add('signal');
      assert.equal(validateSoundPlaySignal(block).ok, true, 'the sound.play example is valid');
    } else if (block.state === 'error') {
      seen.add('error');
      assert.equal(validateExtensionError(block).ok, true, 'the error example is valid');
    } else if (block.type === 'obs.ensureOverlayChromaKey') {
      seen.add('panel message');
      assert.equal(validateExtensionPanelMessage(block).ok, true, 'the extension-owned OBS message example is valid');
      assert.deepEqual(Object.keys(block).sort(), ['payload', 'type']);
      assert.deepEqual(block.payload, { color: '#00b140' });
    } else if (typeof block.type === 'string' && block.type.startsWith('sidetone.')) {
      seen.add('panel message');
      assert.equal(validateExtensionPanelMessage(block).ok, true, `the ${block.type} example is valid`);
      if (block.type === 'sidetone.response') {
        assert.equal(block.payload && typeof block.payload === 'object', true);
        assert.equal(
          typeof block.payload.requestId === 'string' || block.payload.requestId === null,
          true,
          'the response example has a request id or null',
        );
        assert.equal(typeof block.payload.ok, 'boolean');
        if (block.payload.ok) assert.equal('result' in block.payload, true);
        else assert.equal(validateExtensionError(block.payload.error).ok, true, 'the error response example is valid');
      } else {
        assert.equal(typeof block.payload?.requestId, 'string', 'every request example has a request id');
      }
    } else {
      assert.fail(`unexpected JSON example in EXTENSIONS.md: ${JSON.stringify(block)}`);
    }
  }

  assert.deepEqual([...seen].sort(), ['error', 'index', 'index entry', 'manifest', 'panel message', 'permissions', 'signal']);
});

test('the main-process and page copies of the extension validators agree', () => {
  const pageConstants = {
    EXTENSION_MANIFEST_FILE,
    EXTENSION_INDEX_FILE,
    EXTENSION_INDEX_SCHEMA_VERSION,
    EXTENSION_PERMISSIONS,
    EXTENSION_PERMISSION_LABELS,
    EXTENSION_TRIGGERS,
    SOUND_PLAY_SOURCES,
    EXTENSION_STATUSES,
    EXTENSION_STATUS_LABELS,
    EXTENSION_ERROR_CODES,
  };
  for (const [name, value] of Object.entries(pageConstants)) {
    assert.deepEqual(mainExtensions[name], value, name);
  }

  const pageValidators = {
    validateExtensionManifest,
    validateExtensionIndex,
    validateSoundPlaySignal,
    validateExtensionError,
  };
  const validSamples = {
    validateExtensionManifest: validManifest,
    validateExtensionIndex: validIndex,
    validateSoundPlaySignal: validSignal,
    validateExtensionError: validError,
  };
  const invalidSamples = {
    validateExtensionManifest: { ...validManifest, id: 'Bad', soundSettings: null },
    validateExtensionIndex: { ...validIndex, schemaVersion: 2 },
    validateSoundPlaySignal: { ...validSignal, volume: 2 },
    validateExtensionError: { ...validError, code: 'NOPE' },
  };
  for (const [name, validate] of Object.entries(pageValidators)) {
    assert.deepEqual(mainExtensions[name](validSamples[name]), validate(validSamples[name]), name);
    assert.deepEqual(mainExtensions[name](invalidSamples[name]), validate(invalidSamples[name]), name);
  }

  assert.equal(mainExtensions.extensionStatusLabel('needs_setup'), extensionStatusLabel('needs_setup'));
  assert.equal(mainExtensions.isExtensionStatus('ready'), isExtensionStatus('ready'));
  assert.equal(mainExtensions.isSemver('0.1.0'), isSemver('0.1.0'));
  assert.equal(mainExtensions.isSha256('a'.repeat(64)), isSha256('a'.repeat(64)));
});
