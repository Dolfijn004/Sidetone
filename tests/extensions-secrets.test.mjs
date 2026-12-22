// Extension secret store, OS key store adapter and timeout pause helper.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const {
  EXTENSION_SECRET_SCHEME,
  createExtensionSecretsStore,
  createSafeStorageCipher,
  createUnavailableSecretCipher,
  extensionSecretsFilePath,
} = require('../dist/electron/extensions-secrets.js');
const { createActivityPause, withTimeout } = require('../dist/electron/extensions-timeout.js');

const extensionId = 'sidetone-camera-fx';
const declarations = [
  { name: 'obs.password', title: 'OBS password', description: 'Used to log in.' },
  { name: 'obs.username', title: 'OBS username' },
];

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'sidetone-secrets-'));
}

function fakeCipher() {
  let available = true;
  let failDecrypt = false;
  let encryptCalls = 0;
  let decryptCalls = 0;
  return {
    cipher: {
      isAvailable: () => available,
      encrypt(text) {
        encryptCalls += 1;
        return Buffer.from(`fake:${Buffer.from(text, 'utf8').toString('base64')}`, 'utf8');
      },
      decrypt(bytes) {
        decryptCalls += 1;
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
    calls() {
      return { encryptCalls, decryptCalls };
    },
  };
}

test('the safeStorage adapter refuses Linux basic_text and unknown backends', () => {
  const calls = [];
  let available = true;
  let backend = 'gnome_libsecret';
  const api = {
    isEncryptionAvailable: () => available,
    encryptString: (text) => {
      calls.push(['encrypt', text]);
      return Buffer.from(`enc:${text}`, 'utf8');
    },
    decryptString: (bytes) => {
      calls.push(['decrypt', bytes.toString('utf8')]);
      return bytes.toString('utf8').slice(4);
    },
    getSelectedStorageBackend: () => backend,
  };

  const windows = createSafeStorageCipher(api, 'win32');
  assert.equal(windows.isAvailable(), true);
  assert.equal(backend, 'gnome_libsecret');
  assert.equal(windows.decrypt(windows.encrypt('pw')), 'pw');
  assert.deepEqual(calls, [
    ['encrypt', 'pw'],
    ['decrypt', 'enc:pw'],
  ]);

  const linux = createSafeStorageCipher(api, 'linux');
  for (const name of ['gnome_libsecret', 'kwallet', 'kwallet5', 'kwallet6']) {
    backend = name;
    assert.equal(linux.isAvailable(), true, name);
  }
  for (const name of ['basic_text', 'unknown', '']) {
    backend = name;
    assert.equal(linux.isAvailable(), false, name);
  }
  backend = 'gnome_libsecret';
  available = false;
  assert.equal(linux.isAvailable(), false);
  const noBackend = createSafeStorageCipher(
    { isEncryptionAvailable: () => true, encryptString: api.encryptString, decryptString: api.decryptString },
    'linux',
  );
  assert.equal(noBackend.isAvailable(), false, 'Linux needs the backend getter');
  const throwing = createSafeStorageCipher(
    {
      isEncryptionAvailable: () => {
        throw new Error('no key store');
      },
      encryptString: api.encryptString,
      decryptString: api.decryptString,
    },
    'win32',
  );
  assert.equal(throwing.isAvailable(), false);

  const unavailable = createUnavailableSecretCipher();
  assert.equal(unavailable.isAvailable(), false);
  assert.throws(() => unavailable.encrypt('x'), (err) => err.code === 'SECRET_STORE_UNAVAILABLE');
  assert.throws(() => unavailable.decrypt(Buffer.from('x')), (err) => err.code === 'SECRET_STORE_UNAVAILABLE');
});

test('secrets are encrypted on disk, survive a fresh load and stay in one extension namespace', async () => {
  const root = tempDir();
  const file = extensionSecretsFilePath(root);
  const fake = fakeCipher();
  try {
    const store = createExtensionSecretsStore({ filePath: file, cipher: fake.cipher });
    assert.deepEqual(store.load(), {});
    assert.equal(store.isAvailable(), true);
    assert.deepEqual(store.info(extensionId, declarations), [
      { ...declarations[0], description: 'Used to log in.', configured: false, unreadable: false },
      { ...declarations[1], description: '', configured: false, unreadable: false },
    ]);

    const secret = '  p@ss, word  ';
    await store.saveSecret(extensionId, 'obs.password', secret);
    const diskText = fs.readFileSync(file, 'utf8');
    assert.equal(diskText.includes('p@ss'), false, 'the file contains no plaintext');
    const disk = JSON.parse(diskText);
    assert.equal(disk.version, 1);
    assert.equal(disk.extensions[extensionId]['obs.password'].scheme, EXTENSION_SECRET_SCHEME);
    assert.equal(typeof disk.extensions[extensionId]['obs.password'].value, 'string');
    if (process.platform !== 'win32') {
      assert.equal(fs.statSync(file).mode & 0o777, 0o600, 'the secrets file is private to the user');
    }

    const fresh = createExtensionSecretsStore({ filePath: file, cipher: fake.cipher });
    assert.deepEqual(fresh.load(), {});
    assert.equal(fresh.getSecret(extensionId, 'obs.password'), secret, 'spaces are not trimmed');
    assert.equal(fresh.getSecret('other-extension', 'obs.password'), null);
    assert.equal(fresh.getSecret(extensionId, 'obs.username'), null);
    assert.deepEqual(fresh.describe(extensionId, declarations[0]), {
      name: 'obs.password',
      title: 'OBS password',
      description: 'Used to log in.',
      configured: true,
      unreadable: false,
    });

    await fresh.saveSecret(extensionId, 'obs.username', 'me');
    await fresh.saveSecret('other-extension', 'obs.password', 'other');
    const snapshot = fresh.snapshotExtension(extensionId);
    await fresh.prune(extensionId, new Set(['obs.password']));
    assert.equal(fresh.describe(extensionId, declarations[1]).configured, false);
    assert.equal(fresh.getSecret('other-extension', 'obs.password'), 'other', 'prune touches one extension only');
    await fresh.restoreExtension(snapshot);
    assert.equal(fresh.describe(extensionId, declarations[1]).configured, true, 'restore brings pruned entries back');
    assert.equal(fresh.getSecret(extensionId, 'obs.username'), 'me');

    await fresh.removeExtension(extensionId);
    assert.equal(fresh.getSecret(extensionId, 'obs.password'), null);
    assert.equal(fresh.getSecret(extensionId, 'obs.username'), null);
    assert.equal(fresh.getSecret('other-extension', 'obs.password'), 'other');
    const afterRemove = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(extensionId in afterRemove.extensions, false);

    for (const [name, value, pattern] of [
      ['obs.password', '', /empty or too long/],
      ['obs.password', 'x'.repeat(4097), /empty or too long/],
      ['Bad_Name', 'x', /not valid/],
    ]) {
      await assert.rejects(
        fresh.saveSecret(extensionId, name, value),
        (err) => err.code === 'INVALID_CONFIG' && pattern.test(err.message),
      );
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('unavailable storage refuses saves without fallback while Clear still works, and decryption failures are marked', async () => {
  const root = tempDir();
  const file = extensionSecretsFilePath(root);
  const fake = fakeCipher();
  const logs = [];
  try {
    const store = createExtensionSecretsStore({ filePath: file, cipher: fake.cipher, log: (line) => logs.push(line) });
    store.load();
    await store.saveSecret(extensionId, 'obs.password', 'first');
    fake.setAvailable(false);
    assert.equal(store.isAvailable(), false);
    assert.equal(store.getSecret(extensionId, 'obs.password'), null);
    assert.equal(store.describe(extensionId, declarations[0]).configured, true);
    assert.equal(store.describe(extensionId, declarations[0]).unreadable, false, 'unavailable is not unreadable');
    await assert.rejects(
      store.saveSecret(extensionId, 'obs.password', 'second'),
      (err) => err.code === 'SECRET_STORE_UNAVAILABLE',
    );
    fake.setAvailable(true);
    assert.equal(store.getSecret(extensionId, 'obs.password'), 'first', 'a refused save leaves the old value');

    await store.clearSecret(extensionId, 'obs.password');
    fake.setAvailable(true);
    assert.equal(store.getSecret(extensionId, 'obs.password'), null);
    await store.saveSecret(extensionId, 'obs.password', 'right');
    fake.setFailDecrypt(true);
    assert.equal(store.getSecret(extensionId, 'obs.password'), null);
    assert.equal(store.describe(extensionId, declarations[0]).unreadable, true);
    const decryptCalls = fake.calls().decryptCalls;
    store.info(extensionId, declarations);
    store.describe(extensionId, declarations[0]);
    assert.equal(fake.calls().decryptCalls, decryptCalls, 'metadata never decrypts a value');
    assert.ok(logs.some((line) => line === `[extensions] could not decrypt secret "obs.password" for "${extensionId}"`));
    assert.equal(logs.join('\n').includes('right'), false);
    assert.equal(fs.readFileSync(file, 'utf8').includes('right'), false, 'the ciphertext is kept');

    const restarted = createExtensionSecretsStore({ filePath: file, cipher: fake.cipher });
    restarted.load();
    assert.equal(restarted.describe(extensionId, declarations[0]).unreadable, false, 'the mark lasts one run only');
    fake.setFailDecrypt(false);
    const loaded = createExtensionSecretsStore({ filePath: file, cipher: fake.cipher });
    loaded.load();
    assert.equal(loaded.getSecret(extensionId, 'obs.password'), 'right');
    assert.equal(loaded.describe(extensionId, declarations[0]).unreadable, false);

    await loaded.saveSecret('other-extension', 'obs.password', 'keep');
    fake.setAvailable(false);
    await loaded.clearSecret('other-extension', 'obs.password');
    assert.equal(loaded.getSecret('other-extension', 'obs.password'), null);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).extensions['other-extension'], undefined);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a damaged secrets file is backed up with ciphertext and a failed write keeps the old value', async () => {
  const root = tempDir();
  const file = extensionSecretsFilePath(root);
  const fake = fakeCipher();
  try {
    fs.writeFileSync(file, '{broken', 'utf8');
    const damaged = createExtensionSecretsStore({ filePath: file, cipher: fake.cipher });
    const loaded = damaged.load();
    assert.match(loaded.warning ?? '', /not valid JSON.*copy is kept as extension-secrets\.json\.corrupt-/);
    const backups = fs.readdirSync(root).filter((name) => name.startsWith('extension-secrets.json.corrupt-'));
    assert.equal(backups.length, 1);
    assert.equal(fs.readFileSync(path.join(root, backups[0]), 'utf8'), '{broken');
    assert.equal(damaged.getSecret(extensionId, 'obs.password'), null);

    const invalid = JSON.stringify({
      version: 1,
      extensions: { [extensionId]: { 'obs.password': { scheme: EXTENSION_SECRET_SCHEME, value: 'not base64!' } } },
    });
    fs.writeFileSync(file, invalid, 'utf8');
    const badStructure = createExtensionSecretsStore({ filePath: file, cipher: fake.cipher });
    assert.match(badStructure.load().warning ?? '', /invalid structure/);

    const store = createExtensionSecretsStore({ filePath: file, cipher: fake.cipher });
    store.load();
    await store.saveSecret(extensionId, 'obs.password', 'old');
    const temp = `${file}.tmp`;
    fs.mkdirSync(temp);
    await assert.rejects(store.saveSecret(extensionId, 'obs.password', 'new'), (err) => err.code === 'INSTALL_FAILED');
    await assert.rejects(store.clearSecret(extensionId, 'obs.password'), (err) => err.code === 'INSTALL_FAILED');
    assert.equal(fs.readFileSync(file, 'utf8').includes('new'), false);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).extensions[extensionId]['obs.password'].scheme, EXTENSION_SECRET_SCHEME);
    fs.rmSync(temp, { recursive: true, force: true });
    await store.clearSecret(extensionId, 'obs.password');
    assert.equal(store.getSecret(extensionId, 'obs.password'), null);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a timeout started after an earlier key store pause keeps its full deadline', async () => {
  const activity = createActivityPause();
  const end = activity.begin();
  const spin = Date.now() + 120;
  while (Date.now() < spin) {
    /* simulate an earlier slow key store call */
  }
  end();
  const started = performance.now();
  await assert.rejects(
    withTimeout(new Promise(() => {}), 50, 'Extension "x" onSignal', activity),
    (err) => err.timedOut === true,
  );
  const elapsed = performance.now() - started;
  assert.ok(elapsed >= 40, `the fresh timeout waits its deadline (${elapsed} ms)`);
  assert.ok(elapsed < 140, `earlier pause time is not subtracted (${elapsed} ms)`);
});

test('withTimeout does not count time recorded as a key store pause', async () => {
  const activity = createActivityPause();
  const end = activity.begin();
  const release = setTimeout(end, 80);
  try {
    const started = Date.now();
    const value = await withTimeout(
      new Promise((resolve) => setTimeout(() => resolve('ok'), 95)),
      40,
      'Extension "x" onSignal',
      activity,
    );
    assert.equal(value, 'ok');
    assert.equal(Date.now() - started >= 80, true, 'the promise took longer than the timeout but was paused');
  } finally {
    clearTimeout(release);
  }
  await assert.rejects(
    withTimeout(new Promise(() => {}), 25, 'Extension "x" onSignal'),
    (err) => err.timedOut === true && /Extension "x" onSignal timed out after 25 ms/.test(err.message),
  );
});
