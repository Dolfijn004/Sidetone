// Registers the real library IPC handlers against a narrow Electron mock and a
// temporary userData folder, so handler arguments, return values and files are
// checked without starting Electron.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import test, { after } from 'node:test';

const require = createRequire(import.meta.url);
const { normalizeLibrary } = require('../dist/electron/library-state.js');
const { createPack, parsePack, PACK_FORMAT, PACK_VERSION } = require('../dist/electron/library-pack.js');
const { createProfile, parseProfile, PROFILE_FORMAT, PROFILE_VERSION } = require('../dist/electron/profile-pack.js');
const { defaultSettings } = require('../dist/src/shared/helpers.js');

let userData = '';
let documents = '';
const handlers = new Map();
const trashed = [];
const opened = [];

const electronMock = {
  app: {
    getPath(name) {
      if (name === 'userData') return userData;
      if (name === 'documents') return documents;
      if (name === 'temp') return os.tmpdir();
      return userData;
    },
    getVersion: () => '1.0.22',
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
  shell: {
    async trashItem(file) {
      trashed.push(file);
      await fsp.rm(file, { force: true });
    },
    openPath: async (target) => {
      opened.push(target);
      return '';
    },
    showItemInFolder() {},
    openExternal: async () => {},
  },
  clipboard: { writeText() {} },
  dialog: {
    showSaveDialog: async () => saveDialogResult,
    showOpenDialog: async () => openDialogResult,
  },
};

let saveDialogResult = { canceled: true };
let openDialogResult = { canceled: true, filePaths: [] };

const electronEntry = require.resolve('electron');
require.cache[electronEntry] = {
  id: electronEntry,
  filename: electronEntry,
  loaded: true,
  children: [],
  paths: [],
  exports: electronMock,
};

// Run the cable handler on its Linux branch, so a Windows test machine never
// starts the VB-CABLE download or setup. node:path is already loaded above and
// keeps its native path rules.
const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
Object.defineProperty(process, 'platform', { value: 'linux' });
after(() => {
  if (originalPlatform) Object.defineProperty(process, 'platform', originalPlatform);
});

const {
  autoBackupsDir,
  backupsDir,
  coversDir,
  getDeck,
  getLibrary,
  loadLibrary,
  setDeck,
  setLibrary,
  setWin,
  soundHashes,
  soundsDir,
} = require('../dist/electron/ipc-library-store.js');
const { autoBackupTime, createAutoBackupRunner } = require('../dist/electron/auto-backup.js');
const { registerLibraryIpc } = require('../dist/electron/ipc-library.js');
const { registerRecordIpc } = require('../dist/electron/ipc-record.js');
const { createThemeService } = require('../dist/electron/theme-service.js');
const { createThemeCssStore } = require('../dist/electron/theme-css.js');

let failNextPersist = false;
let themeIsAvailableForTest = () => false;
let themeBackgroundForTest = null;
let themeServiceForTest = null;
let themeCssStoreForTest = null;
let trayShouldThrow = false;
async function persist() {
  if (failNextPersist) {
    failNextPersist = false;
    throw new Error('simulated write failure');
  }
  await fsp.mkdir(userData, { recursive: true });
  const file = path.join(userData, 'library.json');
  const temp = `${file}.tmp`;
  await fsp.writeFile(temp, JSON.stringify(getLibrary(), null, 2), 'utf8');
  await fsp.rename(temp, file);
  return [];
}

registerLibraryIpc({
  persist,
  applyLoginItem() {},
  updateTrayMenu() {
    if (trayShouldThrow) throw new Error('simulated tray failure');
  },
  showWindow() {},
  ensureLinuxSink: async () => '',
  linuxFuseReport: async () => ({ present: true, hint: '' }),
  diagnosticsReport: () => '',
  scanSoundsFolder: async () => [],
  isThemeAvailable: (themeId) => themeIsAvailableForTest(themeId),
  themeBackground: (themeId) =>
    themeBackgroundForTest ? themeBackgroundForTest(themeId) : themeId === 'light' ? '#f3f5fa' : '#0b0d12',
  getThemeService: () => themeServiceForTest,
  getThemeCssStore: () => themeCssStoreForTest,
  enqueueTheme: (task) => Promise.resolve().then(task),
});
registerRecordIpc({ persist });

async function invoke(channel, ...args) {
  const handler = handlers.get(channel);
  assert.ok(handler, `handler registered: ${channel}`);
  return handler({ sender: { isDestroyed: () => true, send() {} } }, ...args);
}

function freshData() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sidetone-ipc-'));
  userData = path.join(root, 'userData');
  documents = path.join(root, 'documents');
  fs.mkdirSync(path.join(userData, 'sounds'), { recursive: true });
  fs.mkdirSync(path.join(userData, 'covers'), { recursive: true });
  fs.mkdirSync(documents, { recursive: true });
  setLibrary(normalizeLibrary({}));
  soundHashes.clear();
  trashed.length = 0;
  opened.length = 0;
  themeIsAvailableForTest = () => false;
  themeBackgroundForTest = null;
  themeServiceForTest = null;
  themeCssStoreForTest = null;
  trayShouldThrow = false;
  saveDialogResult = { canceled: true };
  openDialogResult = { canceled: true, filePaths: [] };
  return root;
}

function packSound(overrides = {}) {
  return {
    file: 'pack-horn.wav',
    name: 'Pack horn',
    emoji: '📣',
    color: '#22b8cf',
    volume: 1,
    output: 'both',
    playback: 'overlap',
    toggle: false,
    collection: 'Packed',
    trimStart: 0,
    trimEnd: 1,
    loop: false,
    favorite: false,
    createdAt: 1700000000000,
    duration: 1,
    speed: 1,
    normalize: false,
    fadeIn: 0,
    fadeOut: 0,
    ...overrides,
  };
}

function profileManifest(overrides = {}) {
  return {
    format: PROFILE_FORMAT,
    version: PROFILE_VERSION,
    app: 'Sidetone',
    exportedAt: '2026-12-17T12:00:00.000Z',
    settings: { ...defaultSettings(), masterVolume: 0.5 },
    collections: ['Restored'],
    sounds: [
      {
        id: 'restored-sound',
        ...packSound({ file: 'restored.wav', name: 'Restored horn', collection: 'Restored' }),
        hotkey: '',
        order: 0,
        plays: 3,
        tags: ['Funny', 'Live'],
      },
    ],
    ...overrides,
  };
}

async function restoredProfilePath(fileName = 'restored.sbprofile') {
  const coverName = 'cover-abcdefabcdef.webp';
  const manifest = profileManifest({
    sounds: [{ ...profileManifest().sounds[0], file: 'restored.wav', cover: coverName }],
  });
  const profile = createProfile(
    manifest,
    new Map([['restored.wav', Buffer.from([1, 4, 9, 16])]]),
    new Map([[coverName, Buffer.from('profile cover bytes', 'utf8')]]),
  );
  const filePath = path.join(documents, fileName);
  await fsp.writeFile(filePath, profile);
  return filePath;
}

test('library:get, delete and undo run through the registered handlers with real files', async () => {
  const root = freshData();
  try {
    assert.deepEqual((await invoke('library:get')).sounds, []);

    const bytes = new Uint8Array([0, 1, 2, 250, 255]);
    const imported = await invoke('sounds:importBuffers', [{ name: 'Air horn.wav', data: bytes }]);
    assert.equal(imported.created.length, 1);
    assert.equal(imported.skipped, 0);
    const [sound] = imported.created;
    const stored = path.join(userData, 'sounds', sound.file);
    assert.deepEqual([...fs.readFileSync(stored)], [...bytes]);

    const library = await invoke('library:get');
    assert.deepEqual(library.sounds.map((entry) => entry.id), [sound.id]);

    const deleted = await invoke('library:deleteSound', sound.id);
    assert.equal(deleted.count, 1);
    assert.ok(deleted.token);
    assert.equal(fs.existsSync(stored), false, 'the file left the sounds folder');
    assert.equal((await invoke('library:get')).sounds.length, 0);

    const undone = await invoke('library:undoDelete', deleted.token);
    assert.equal(undone.restored.length, 1);
    assert.equal(undone.restored[0].sound.id, sound.id);
    assert.deepEqual([...fs.readFileSync(stored)], [...bytes], 'the file came back byte for byte');
    assert.deepEqual((await invoke('library:get')).sounds.map((entry) => entry.id), [sound.id]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('library:importPack reads real Buffers and stores audio and covers', async () => {
  const root = freshData();
  try {
    const audio = Buffer.from([10, 20, 30, 40]);
    const cover = Buffer.from('fake png cover', 'utf8');
    const coverName = 'cover-0123456789ab.png';
    const pack = createPack(
      {
        format: PACK_FORMAT,
        version: PACK_VERSION,
        app: 'Sidetone',
        exportedAt: '2026-12-17T12:00:00.000Z',
        collections: ['Packed'],
        tags: [' Standby ', 'standby'],
        sounds: [packSound({ cover: coverName, tags: [' Pack ', 'pack', 'Funny'] })],
      },
      new Map([['pack-horn.wav', audio]]),
      new Map([[coverName, cover]]),
    );
    const packPath = path.join(documents, 'test.sbpack');
    await fsp.writeFile(packPath, pack);

    const result = await invoke('library:importPack', {
      path: packPath,
      target: { mode: 'collection', collection: 'Shared' },
    });
    assert.equal(result.created.length, 1);
    assert.equal(result.skipped, 0);
    assert.deepEqual(result.collections, ['Shared']);
    assert.deepEqual(result.tags, ['Standby', 'Pack', 'Funny'], 'the pack brings its unused library tags');
    const [created] = result.created;
    assert.equal(created.scene, 'Shared');
    assert.equal(created.cover, coverName);
    assert.deepEqual(created.tags, ['Pack', 'Funny'], 'pack tags arrive cleaned and without duplicates');
    assert.deepEqual([...fs.readFileSync(path.join(userData, 'sounds', created.file))], [...audio]);
    assert.deepEqual([...fs.readFileSync(path.join(userData, 'covers', coverName))], [...cover]);
    const library = await invoke('library:get');
    assert.deepEqual(library.scenes, ['Shared']);
    assert.equal(library.sounds.length, 1);
    assert.equal(library.sounds[0].id, created.id);
    assert.deepEqual(library.tags, ['Standby', 'Pack', 'Funny'], 'the library tag list includes the pack tags');
    assert.deepEqual(library.sounds[0].tags, ['Pack', 'Funny']);
    const onDisk = JSON.parse(fs.readFileSync(path.join(userData, 'library.json'), 'utf8'));
    assert.deepEqual(onDisk.sounds[0].tags, ['Pack', 'Funny'], 'tags are written to library.json');
    assert.deepEqual(onDisk.tags, ['Standby', 'Pack', 'Funny'], 'the library tag list is written to library.json');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('library:importPack accepts an old pack without tags', async () => {
  const root = freshData();
  try {
    const { tags: _tags, ...oldSound } = packSound({ name: 'Old horn' });
    const pack = createPack(
      {
        format: PACK_FORMAT,
        version: PACK_VERSION,
        app: 'Sidetone',
        exportedAt: '2026-12-17T12:00:00.000Z',
        collections: ['Packed'],
        sounds: [oldSound],
      },
      new Map([['pack-horn.wav', Buffer.from([1, 2, 3])]]),
    );
    const packPath = path.join(documents, 'old.sbpack');
    await fsp.writeFile(packPath, pack);
    const result = await invoke('library:importPack', {
      path: packPath,
      target: { mode: 'collection', collection: 'Shared' },
    });
    assert.equal(result.created.length, 1);
    assert.equal(result.created[0].name, 'Old horn');
    assert.deepEqual(result.created[0].tags, []);
    assert.deepEqual(getLibrary().sounds[0].tags, []);
    assert.deepEqual(result.tags, []);
    assert.deepEqual(getLibrary().tags, []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('library:export carries the library tag list in full exports and sound tags in selected exports', async () => {
  const root = freshData();
  const originalSave = electronMock.dialog.showSaveDialog;
  setWin({});
  try {
    const imported = await invoke('sounds:importBuffers', [
      { name: 'One.wav', data: new Uint8Array([1, 2, 3]) },
      { name: 'Two.wav', data: new Uint8Array([4, 5, 6]) },
    ]);
    const [one, two] = imported.created;
    await invoke('library:patchSound', { ...one, tags: ['Funny', 'Live'] });
    await invoke('library:patchSound', { ...two, tags: ['Funny'] });
    await invoke('library:setTags', ['Funny', 'Live', 'Standby']);

    const fullPath = path.join(documents, 'full-export.sbpack');
    const saveCalls = [];
    electronMock.dialog.showSaveDialog = async (_win, options) => {
      saveCalls.push(options);
      return { canceled: false, filePath: fullPath };
    };
    const full = await invoke('library:export');
    assert.equal(full.path, fullPath);
    assert.equal(full.count, 2);
    assert.equal(saveCalls[0].title, 'Export Sidetone library');
    const fullParsed = parsePack(fs.readFileSync(fullPath));
    assert.equal(fullParsed.manifest.sounds.length, 2);
    assert.deepEqual(fullParsed.manifest.tags, ['Funny', 'Live', 'Standby'], 'a full export keeps tags no sound uses');
    assert.deepEqual(fullParsed.manifest.sounds.find((sound) => sound.name === 'One').tags, ['Funny', 'Live']);
    assert.deepEqual(fullParsed.manifest.sounds.find((sound) => sound.name === 'Two').tags, ['Funny']);

    const selectedPath = path.join(documents, 'selected-export.sbpack');
    electronMock.dialog.showSaveDialog = async (_win, options) => {
      saveCalls.push(options);
      return { canceled: false, filePath: selectedPath };
    };
    const selected = await invoke('library:export', { ids: [two.id] });
    assert.equal(selected.path, selectedPath);
    assert.equal(selected.count, 1);
    assert.equal(saveCalls[1].title, 'Export selected sounds');
    const selectedParsed = parsePack(fs.readFileSync(selectedPath));
    assert.deepEqual(selectedParsed.manifest.sounds.map((sound) => sound.name), ['Two']);
    assert.deepEqual(selectedParsed.manifest.tags, ['Funny'], 'a selected export carries the tags on its sounds');
  } finally {
    setWin(null);
    electronMock.dialog.showSaveDialog = originalSave;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('profile:restore replaces the library with real audio and cover Buffers', async () => {
  const root = freshData();
  try {
    const audio = Buffer.from([1, 4, 9, 16]);
    const cover = Buffer.from('profile cover bytes', 'utf8');
    const coverName = 'cover-abcdefabcdef.webp';
    const manifest = profileManifest({
      tags: [' Standby ', 'standby'],
      sounds: [{ ...profileManifest().sounds[0], file: 'restored.wav', cover: coverName }],
    });
    const profile = createProfile(
      manifest,
      new Map([['restored.wav', audio]]),
      new Map([[coverName, cover]]),
    );
    const profilePath = path.join(documents, 'test.sbprofile');
    await fsp.writeFile(profilePath, profile);

    const result = await invoke('profile:restore', { path: profilePath });
    assert.equal(result.restored, 1);
    assert.equal(result.skipped, 0);
    assert.equal(result.library.sounds.length, 1);
    const [sound] = result.library.sounds;
    assert.equal(sound.id, 'restored-sound');
    assert.deepEqual(result.library.scenes, ['Restored']);
    assert.deepEqual(result.library.tags, ['Standby', 'Funny', 'Live'], 'the profile restores unused library tags too');
    assert.equal(result.library.settings.masterVolume, 0.5);
    assert.equal(sound.cover, coverName);
    assert.deepEqual(sound.tags, ['Funny', 'Live'], 'profile tags come back');
    assert.deepEqual([...fs.readFileSync(path.join(userData, 'sounds', sound.file))], [...audio]);
    assert.deepEqual([...fs.readFileSync(path.join(userData, 'covers', coverName))], [...cover]);
    const onDisk = JSON.parse(fs.readFileSync(path.join(userData, 'library.json'), 'utf8'));
    assert.equal(onDisk.sounds[0].id, 'restored-sound');
    assert.deepEqual(onDisk.sounds[0].tags, ['Funny', 'Live']);
    assert.deepEqual(onDisk.tags, ['Standby', 'Funny', 'Live']);
    assert.equal(fs.existsSync(path.join(userData, 'backups')), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('profile:restore accepts an old profile without tags', async () => {
  const root = freshData();
  try {
    const manifest = profileManifest();
    const { tags: _tags, ...oldSound } = manifest.sounds[0];
    const profile = createProfile(
      { ...manifest, sounds: [{ ...oldSound, file: 'restored.wav' }] },
      new Map([['restored.wav', Buffer.from([2, 4, 6])]]),
    );
    const profilePath = path.join(documents, 'old.sbprofile');
    await fsp.writeFile(profilePath, profile);
    const result = await invoke('profile:restore', { path: profilePath });
    assert.equal(result.restored, 1);
    assert.deepEqual(result.library.sounds[0].tags, []);
    assert.deepEqual(result.library.tags, []);
    assert.equal(result.library.sounds[0].name, 'Restored horn');

    // A profile with tags on sounds but no library tag list migrates on restore.
    const migrated = createProfile(
      { ...manifest, sounds: [{ ...manifest.sounds[0], file: 'migrated.wav' }] },
      new Map([['migrated.wav', Buffer.from([3, 5, 7])]]),
    );
    const migratedPath = path.join(documents, 'migrated.sbprofile');
    await fsp.writeFile(migratedPath, migrated);
    const restored = await invoke('profile:restore', { path: migratedPath });
    assert.equal(restored.restored, 1);
    assert.deepEqual(restored.library.sounds[0].tags, ['Funny', 'Live']);
    assert.deepEqual(restored.library.tags, ['Funny', 'Live'], 'tags from the sounds fill the new library list');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('the library tag list is saved, survives a restart and old library files migrate', async () => {
  const root = freshData();
  try {
    const imported = await invoke('sounds:importBuffers', [
      { name: 'Horn.wav', data: new Uint8Array([1, 2, 3]) },
    ]);
    const [sound] = imported.created;
    await invoke('library:patchSound', { ...sound, tags: ['Live'] });
    assert.deepEqual(getLibrary().tags, ['Live'], 'a tag on a patched sound joins the library list');
    await invoke('library:setTags', ['Live', 'Unused', 'unused']);
    assert.deepEqual(getLibrary().tags, ['Live', 'Unused'], 'setTags cleans duplicates and keeps unused tags');

    // Uncheck the tag on its only sound: the tag stays in the global list.
    await invoke('library:patchSound', { ...sound, tags: [] });
    await invoke('library:setTags', ['Live', 'Unused']);
    const onDisk = JSON.parse(fs.readFileSync(path.join(userData, 'library.json'), 'utf8'));
    assert.deepEqual(onDisk.sounds[0].tags, []);
    assert.deepEqual(onDisk.tags, ['Live', 'Unused'], 'unused tags are written to library.json');

    // Simulate a restart: load the saved library again.
    setLibrary(normalizeLibrary({}));
    loadLibrary();
    assert.deepEqual(getLibrary().tags, ['Live', 'Unused'], 'unused tags come back after a restart');
    assert.deepEqual(getLibrary().sounds[0].tags, []);

    // An old library.json without a tag list gets every tag its sounds use.
    fs.writeFileSync(
      path.join(userData, 'library.json'),
      JSON.stringify({
        version: 1,
        sounds: [
          { id: 'old-1', name: 'Old one', file: 'old.wav', tags: [' Live ', 'live', 'FUNNY'] },
          { id: 'old-2', name: 'Old two', file: 'old2.wav', tags: ['funny', 'Party'] },
        ],
        scenes: ['Old'],
        settings: {},
      }),
      'utf8',
    );
    loadLibrary();
    assert.deepEqual(getLibrary().tags, ['Live', 'FUNNY', 'Party'], 'old library files migrate without duplicates');
    assert.deepEqual(getLibrary().sounds[0].tags, ['Live', 'FUNNY']);
    assert.deepEqual(getLibrary().sounds[1].tags, ['funny', 'Party']);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('library:flushSync keeps unused tags and unchecking on close', async () => {
  const root = freshData();
  try {
    const imported = await invoke('sounds:importBuffers', [
      { name: 'Horn.wav', data: new Uint8Array([5, 6, 7]) },
    ]);
    const [sound] = imported.created;
    await invoke('library:patchSound', { ...sound, tags: ['Live'] });
    await invoke('library:setTags', ['Live']);

    const flush = handlers.get('library:flushSync');
    const event = { returnValue: undefined };
    flush(event, {
      sounds: [{ ...getLibrary().sounds[0], tags: [] }],
      deletedIds: [],
      settings: getLibrary().settings,
      scenes: getLibrary().scenes,
      tags: ['Live', 'Unused'],
    });
    assert.equal(event.returnValue, true);
    assert.deepEqual(getLibrary().sounds[0].tags, []);
    assert.deepEqual(getLibrary().tags, ['Live', 'Unused']);
    const onDisk = JSON.parse(fs.readFileSync(path.join(userData, 'library.json'), 'utf8'));
    assert.deepEqual(onDisk.sounds[0].tags, [], 'the last-chance save writes the unchecked sound');
    assert.deepEqual(onDisk.tags, ['Live', 'Unused'], 'the last-chance save writes the unused tag');

    const next = { returnValue: undefined };
    flush(next, {
      sounds: [{ ...getLibrary().sounds[0], tags: ['Fresh'] }],
      deletedIds: [],
      settings: getLibrary().settings,
      scenes: getLibrary().scenes,
      tags: ['Unused'],
    });
    assert.equal(next.returnValue, true);
    assert.deepEqual(getLibrary().tags, ['Unused', 'Fresh'], 'a flushed sound tag joins the library list');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('library:flushSync keeps a custom theme id while the service still resolves it', async () => {
  const root = freshData();
  try {
    themeIsAvailableForTest = (themeId) => themeId === 'user-sunset';
    const settings = { ...getLibrary().settings, themeId: 'user-sunset' };
    getLibrary().settings = settings;
    const flush = handlers.get('library:flushSync');
    const event = { returnValue: undefined };
    flush(event, { deletedIds: [], sounds: [], settings, scenes: [], tags: [] });
    assert.equal(event.returnValue, true);
    const onDisk = JSON.parse(fs.readFileSync(path.join(userData, 'library.json'), 'utf8'));
    assert.equal(onDisk.settings.themeId, 'user-sunset', 'closing the window keeps the saved custom theme');
  } finally {
    themeIsAvailableForTest = () => false;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('library:patchSettings keeps a selected custom theme and applies its window background', async () => {
  const root = freshData();
  try {
    themeIsAvailableForTest = (themeId) => themeId === 'user-ocean';
    themeBackgroundForTest = (themeId) => (themeId === 'user-ocean' ? '#e8f4ff' : '#0b0d12');
    const colors = [];
    setWin({ setBackgroundColor: (color) => colors.push(color) });
    await invoke('library:patchSettings', { ...defaultSettings(), themeId: 'user-ocean' });
    assert.equal(getLibrary().settings.themeId, 'user-ocean');
    assert.deepEqual(colors, ['#e8f4ff']);
    const onDisk = JSON.parse(fs.readFileSync(path.join(userData, 'library.json'), 'utf8'));
    assert.equal(onDisk.settings.themeId, 'user-ocean');
  } finally {
    setWin(null);
    themeIsAvailableForTest = () => false;
    themeBackgroundForTest = null;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a failed profile restore puts adopted covers back and keeps undo valid', async () => {
  const root = freshData();
  try {
    const imported = await invoke('sounds:importBuffers', [
      { name: 'Keep me.wav', data: new Uint8Array([5, 5, 5]) },
    ]);
    const [deletedSound] = imported.created;
    const deleted = await invoke('library:deleteSound', deletedSound.id);
    assert.ok(deleted.token);
    const pendingTrash = path.join(userData, 'trash', deleted.token);
    assert.equal(fs.existsSync(pendingTrash), true);

    const existingCover = 'cover-0123456789ab.png';
    const newCover = 'cover-ffffffffffff.jpg';
    const oldCoverBytes = Buffer.from('old cover bytes', 'utf8');
    await fsp.writeFile(path.join(userData, 'covers', existingCover), oldCoverBytes);

    const base = profileManifest().sounds[0];
    const manifest = profileManifest({
      sounds: [
        { ...base, id: 'first-sound', file: 'first.wav', cover: existingCover },
        { ...base, id: 'second-sound', file: 'second.wav', cover: newCover },
      ],
    });
    const profile = createProfile(
      manifest,
      new Map([
        ['first.wav', Buffer.from([1, 1, 1])],
        ['second.wav', Buffer.from([2, 2, 2])],
      ]),
      new Map([
        [existingCover, Buffer.from('new cover bytes', 'utf8')],
        [newCover, Buffer.from('new jpg bytes', 'utf8')],
      ]),
    );
    const profilePath = path.join(documents, 'broken.sbprofile');
    await fsp.writeFile(profilePath, profile);

    failNextPersist = true;
    await assert.rejects(invoke('profile:restore', { path: profilePath }), /simulated write failure/);

    assert.equal(
      fs.readFileSync(path.join(userData, 'covers', existingCover), 'utf8'),
      oldCoverBytes.toString('utf8'),
      'the overwritten cover is back',
    );
    assert.equal(fs.existsSync(path.join(userData, 'covers', newCover)), false, 'the new cover is gone');
    assert.deepEqual((await invoke('library:get')).sounds, [], 'the old library is still in place');
    assert.deepEqual(fs.readdirSync(path.join(userData, 'sounds')), [], 'the staged sound files are removed');
    assert.equal(fs.existsSync(pendingTrash), true, 'a failed restore keeps the pending delete');
    const undone = await invoke('library:undoDelete', deleted.token);
    assert.equal(undone.restored.length, 1);
    assert.equal(undone.restored[0].sound.id, deletedSound.id);
    assert.deepEqual(
      [...fs.readFileSync(path.join(userData, 'sounds', deletedSound.file))],
      [5, 5, 5],
      'the old sound is still undoable after the failed restore',
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('an undo token is final after a profile restore', async () => {
  const root = freshData();
  try {
    const imported = await invoke('sounds:importBuffers', [
      { name: 'Old horn.wav', data: new Uint8Array([7, 7, 7]) },
    ]);
    const [oldSound] = imported.created;
    const oldFile = path.join(userData, 'sounds', oldSound.file);
    const deleted = await invoke('library:deleteSound', oldSound.id);
    assert.ok(deleted.token);
    const trashDir = path.join(userData, 'trash', deleted.token);
    const pendingFile = path.join(trashDir, oldSound.file);
    assert.equal(fs.existsSync(pendingFile), true, 'the file waits in the undo folder');

    const profilePath = await restoredProfilePath();
    await invoke('profile:restore', { path: profilePath });

    assert.equal(fs.existsSync(trashDir), false, 'the restore closed the pending delete');
    assert.equal(trashed.includes(pendingFile), true, 'the pending file went to the Recycle Bin');
    assert.equal(fs.existsSync(oldFile), false);

    const undone = await invoke('library:undoDelete', deleted.token);
    assert.deepEqual(undone.restored, []);
    const library = await invoke('library:get');
    assert.deepEqual(library.sounds.map((entry) => entry.id), ['restored-sound']);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('an undo token is final after a backup restore', async () => {
  const root = freshData();
  try {
    const imported = await invoke('sounds:importBuffers', [
      { name: 'Old horn.wav', data: new Uint8Array([8, 8, 8]) },
    ]);
    const [oldSound] = imported.created;
    const deleted = await invoke('library:deleteSound', oldSound.id);
    assert.ok(deleted.token);
    const pendingFile = path.join(userData, 'trash', deleted.token, oldSound.file);
    assert.equal(fs.existsSync(pendingFile), true);

    const backupDir = path.join(userData, 'backups', 'restore-manual');
    await fsp.mkdir(path.join(backupDir, 'sounds'), { recursive: true });
    await fsp.writeFile(
      path.join(backupDir, 'library.json'),
      JSON.stringify(normalizeLibrary({ sounds: [] }), null, 2),
      'utf8',
    );
    await invoke('backup:restore', { path: backupDir });

    assert.equal(fs.existsSync(pendingFile), false);
    assert.equal(trashed.includes(pendingFile), true);
    const undone = await invoke('library:undoDelete', deleted.token);
    assert.deepEqual(undone.restored, []);
    assert.deepEqual((await invoke('library:get')).sounds, []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('backup:restore brings back unused tags and migrates a safety copy without a tag list', async () => {
  const root = freshData();
  try {
    await invoke('library:setTags', ['Old', 'Old unused']);
    const backupDir = path.join(userData, 'backups', 'restore-manual-tags');
    await fsp.mkdir(path.join(backupDir, 'sounds'), { recursive: true });
    await fsp.writeFile(
      path.join(backupDir, 'library.json'),
      JSON.stringify(
        {
          version: 1,
          sounds: [
            { id: 'backup-sound', name: 'Backup horn', file: 'backup-horn.wav', tags: ['Funny', 'Live'] },
          ],
          scenes: ['Backup'],
          tags: ['Standby', 'funny'],
          settings: {},
        },
        null,
        2,
      ),
      'utf8',
    );
    await fsp.writeFile(path.join(backupDir, 'sounds', 'backup-horn.wav'), Buffer.from([9, 8, 7]));
    const restored = await invoke('backup:restore', { path: backupDir });
    assert.equal(restored.restored, 1);
    assert.deepEqual(getLibrary().sounds[0].tags, ['Funny', 'Live']);
    assert.deepEqual(
      getLibrary().tags,
      ['Standby', 'funny', 'Live'],
      'a manual backup restore keeps unused tags and first spellings',
    );
    const onDisk = JSON.parse(fs.readFileSync(path.join(userData, 'library.json'), 'utf8'));
    assert.deepEqual(onDisk.tags, ['Standby', 'funny', 'Live']);

    const oldDir = path.join(userData, 'backups', 'restore-old-format');
    await fsp.mkdir(path.join(oldDir, 'sounds'), { recursive: true });
    await fsp.writeFile(
      path.join(oldDir, 'library.json'),
      JSON.stringify(
        {
          version: 1,
          sounds: [
            { id: 'old-sound', name: 'Old horn', file: 'old-horn.wav', tags: [' Party ', 'party', 'FUNNY'] },
          ],
          scenes: [],
          settings: {},
        },
        null,
        2,
      ),
      'utf8',
    );
    await fsp.writeFile(path.join(oldDir, 'sounds', 'old-horn.wav'), Buffer.from([4, 3, 2]));
    const migrated = await invoke('backup:restore', { path: oldDir });
    assert.equal(migrated.restored, 1);
    assert.deepEqual(migrated.library.sounds[0].tags, ['Party', 'FUNNY']);
    assert.deepEqual(migrated.library.tags, ['Party', 'FUNNY'], 'an old safety copy collects tags from its sounds');
    const oldDisk = JSON.parse(fs.readFileSync(path.join(userData, 'library.json'), 'utf8'));
    assert.deepEqual(oldDisk.tags, ['Party', 'FUNNY']);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('automatic backups save the whole library, rotate, list and restore', async () => {
  const root = freshData();
  try {
    const clock = { value: new Date('2026-12-18T10:00:00.000Z') };
    const logs = [];
    const autoDir = autoBackupsDir();
    let currentDeck = null;
    const restoredDecks = [];
    setDeck({
      profile: () => currentDeck,
      setProfile: (next) => {
        restoredDecks.push(next);
        currentDeck = next;
      },
    });
    const runner = createAutoBackupRunner(
      { getLibrary, getDeck, soundsDir, coversDir, autoBackupsDir, getThemeService: () => themeServiceForTest, log: (line) => logs.push(line) },
      { now: () => clock.value },
    );

    assert.equal(await runner.check(), 'skipped', 'an empty library makes no backup');
    assert.equal(fs.existsSync(autoDir), false);

    const imported = await invoke('sounds:importBuffers', [
      { name: 'Air horn.wav', data: new Uint8Array([1, 2, 3, 4]) },
    ]);
    const [sound] = imported.created;
    const coverName = 'cover-0123456789ab.png';
    await fsp.writeFile(path.join(userData, 'covers', coverName), Buffer.from('cover bytes', 'utf8'));
    await invoke('library:patchSound', {
      ...sound,
      name: 'Air horn',
      scene: 'Taunts',
      hotkey: 'Control+Alt+7',
      favorite: true,
      cover: coverName,
      sourceUrl: 'https://www.youtube.com/watch?v=abc123',
      tags: ['  Taunts ', 'taunts', 'Live'],
    });
    assert.deepEqual(getLibrary().sounds[0].tags, ['Taunts', 'Live'], 'patched tags are cleaned');
    assert.deepEqual(getLibrary().tags, ['Taunts', 'Live'], 'patched tags join the library tag list');
    await invoke('library:setTags', ['Taunts', 'Live', 'Standby']);
    await invoke('library:setScenes', ['Taunts']);
    currentDeck = {
      page: 1,
      pages: [{ name: 'MAIN', keys: [sound.id] }, { name: 'SECOND', keys: [] }],
      folders: [{ id: 'folder-1', name: 'Taunts', sounds: [sound.id] }],
      openFolder: '',
    };

    assert.equal(await runner.check(), 'created');
    const firstFiles = fs.readdirSync(autoDir).filter((name) => autoBackupTime(name) !== null);
    assert.equal(firstFiles.length, 1);
    assert.equal(fs.existsSync(backupsDir()), false, 'automatic backups stay out of the live data folder');
    const parsed = parseProfile(fs.readFileSync(path.join(autoDir, firstFiles[0])));
    assert.equal(parsed.manifest.sounds.length, 1);
    assert.equal(parsed.manifest.sounds[0].hotkey, 'Control+Alt+7');
    assert.equal(parsed.manifest.sounds[0].cover, coverName);
    assert.equal(parsed.manifest.sounds[0].sourceUrl, 'https://www.youtube.com/watch?v=abc123');
    assert.deepEqual(parsed.manifest.sounds[0].tags, ['Taunts', 'Live'], 'tags travel in the automatic backup');
    assert.deepEqual(parsed.manifest.tags, ['Taunts', 'Live', 'Standby'], 'the library tag list travels in the automatic backup');
    assert.deepEqual(parsed.covers.get(coverName), Buffer.from('cover bytes', 'utf8'));
    assert.deepEqual(parsed.manifest.collections, ['Taunts']);
    assert.deepEqual(
      parsed.manifest.deck.pages.slice(0, 2).map((page) => page.name),
      ['MAIN', 'SECOND'],
    );
    assert.equal(parsed.manifest.deck.folders[0].name, 'Taunts');
    assert.deepEqual(parsed.audio.get(parsed.manifest.sounds[0].file), Buffer.from([1, 2, 3, 4]));
    assert.ok(logs.some((line) => line.includes('automatic backup')), 'the backup is written to the log');

    clock.value = new Date('2026-12-19T12:00:00.000Z');
    const staleTmp = path.join(autoDir, 'auto-2026-12-17T10-00-00-000Z.sbprofile.tmp');
    await fsp.writeFile(staleTmp, 'half-written backup');
    assert.equal(await runner.check(), 'skipped', 'an unchanged library makes no second copy');
    assert.equal(fs.existsSync(staleTmp), false, 'a leftover half-written file is cleaned up');
    assert.equal(fs.readdirSync(autoDir).filter((name) => autoBackupTime(name) !== null).length, 1);

    for (let day = 0; day < 4; day += 1) {
      clock.value = new Date(clock.value.getTime() + 24 * 60 * 60 * 1000);
      getLibrary().sounds[0].name = `Air horn ${day + 1}`;
      assert.equal(await runner.check(), 'created');
    }
    const files = fs.readdirSync(autoDir).filter((name) => autoBackupTime(name) !== null).sort();
    assert.equal(files.length, 3, 'only the newest three automatic backups stay');

    const listed = await invoke('backup:list');
    const automatic = listed.filter((entry) => entry.kind === 'auto');
    assert.equal(automatic.length, 3);
    assert.equal(automatic[0].soundCount, 1);
    assert.deepEqual(automatic[0].collections, ['Taunts']);
    assert.deepEqual(automatic[0].missingAudio, []);
    assert.ok(automatic[0].bytes > 0);

    await invoke('sounds:importBuffers', [{ name: 'Extra.wav', data: new Uint8Array([9, 9]) }]);
    assert.equal(getLibrary().sounds.length, 2);
    currentDeck = { page: 0, pages: [{ name: 'OTHER', keys: [] }], folders: [], openFolder: '' };
    const restored = await invoke('backup:restore', { path: automatic[0].path });
    assert.equal(restored.restored, 1);
    assert.equal(getLibrary().sounds.length, 1);
    assert.equal(getLibrary().sounds[0].name, 'Air horn 4');
    assert.equal(getLibrary().sounds[0].hotkey, 'Control+Alt+7');
    assert.equal(getLibrary().sounds[0].cover, coverName);
    assert.equal(getLibrary().sounds[0].sourceUrl, 'https://www.youtube.com/watch?v=abc123');
    assert.equal(getLibrary().sounds[0].favorite, true);
    assert.deepEqual(getLibrary().sounds[0].tags, ['Taunts', 'Live'], 'tags come back with a backup restore');
    assert.deepEqual(getLibrary().tags, ['Taunts', 'Live', 'Standby'], 'unused library tags come back with a backup restore');
    assert.deepEqual(getLibrary().scenes, ['Taunts']);
    assert.deepEqual(fs.readFileSync(path.join(userData, 'covers', coverName)), Buffer.from('cover bytes', 'utf8'));
    assert.equal(restoredDecks.length, 1, 'the Deck pages came back with the backup');
    assert.deepEqual(
      restoredDecks[0].pages.slice(0, 2).map((page) => page.name),
      ['MAIN', 'SECOND'],
    );
    assert.equal(restoredDecks[0].folders[0].name, 'Taunts');

    clock.value = new Date(clock.value.getTime() + 3 * 24 * 60 * 60 * 1000);
    assert.equal(await runner.check(), 'skipped', 'the restored backup is not copied again');
    assert.equal(fs.readdirSync(autoDir).filter((name) => autoBackupTime(name) !== null).length, 3);

    const after = await invoke('backup:list');
    const safety = after.find((entry) => entry.kind === 'restore');
    assert.ok(safety, 'the restore wrote a safety copy of what it replaced');
    assert.equal(safety.soundCount, 2);
    assert.equal(fs.readdirSync(backupsDir()).some((name) => name.startsWith('restore-')), true);
  } finally {
    setDeck(null);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a failed automatic backup is logged and the next check tries again', async () => {
  const root = freshData();
  try {
    const imported = await invoke('sounds:importBuffers', [
      { name: 'Horn.wav', data: new Uint8Array([1, 2]) },
    ]);
    assert.equal(imported.created.length, 1);
    const logs = [];
    const runner = createAutoBackupRunner(
      { getLibrary, getDeck, soundsDir, coversDir, autoBackupsDir, getThemeService: () => themeServiceForTest, log: (line) => logs.push(line) },
      { now: () => new Date('2026-12-18T10:00:00.000Z') },
    );
    // A file where the folder should be makes the backup fail.
    fs.writeFileSync(autoBackupsDir(), 'in the way');
    assert.equal(await runner.check(), 'failed');
    assert.ok(logs.some((line) => line.includes('automatic backup failed')));
    assert.equal(getLibrary().sounds.length, 1, 'the library is untouched');

    fs.rmSync(autoBackupsDir(), { force: true });
    assert.equal(await runner.check(), 'created');
    assert.equal(fs.readdirSync(autoBackupsDir()).filter((name) => autoBackupTime(name) !== null).length, 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('an automatic backup is dropped when the library changes while it reads', async () => {
  const root = freshData();
  try {
    await invoke('sounds:importBuffers', [
      { name: 'One.wav', data: new Uint8Array([1]) },
      { name: 'Two.wav', data: new Uint8Array([2]) },
    ]);
    assert.equal(getLibrary().sounds.length, 2);
    const logs = [];
    let reads = 0;
    const runner = createAutoBackupRunner(
      {
        getLibrary,
        getDeck,
        soundsDir: () => {
          reads += 1;
          if (reads === 2) {
            // A restore lands between the two file reads.
            setLibrary(normalizeLibrary({ sounds: [{ id: 'new', name: 'New', file: 'new.wav' }] }));
          }
          return soundsDir();
        },
        coversDir,
        autoBackupsDir,
        getThemeService: () => themeServiceForTest,
        log: (line) => logs.push(line),
      },
      { now: () => new Date('2026-12-18T10:00:00.000Z') },
    );

    assert.equal(await runner.check(), 'skipped');
    assert.ok(logs.some((line) => line.includes('library changed during the automatic backup')));
    assert.equal(fs.existsSync(autoBackupsDir()), false, 'no partial backup file is left behind');
    assert.equal((await invoke('backup:list')).length, 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('automatic backups fall back to the data folder when Documents is not usable', () => {
  const root = freshData();
  const saved = documents;
  try {
    assert.equal(autoBackupsDir(), path.join(documents, 'Sidetone Backups'));
    documents = '';
    assert.equal(autoBackupsDir(), path.join(userData, 'backups', 'auto'));
    documents = 'relative';
    assert.equal(autoBackupsDir(), path.join(userData, 'backups', 'auto'));
  } finally {
    documents = saved;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('backup:openAutoFolder creates and opens the automatic backups folder', async () => {
  const root = freshData();
  try {
    await invoke('backup:openAutoFolder');
    assert.equal(fs.existsSync(autoBackupsDir()), true);
    assert.deepEqual(opened, [autoBackupsDir()]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a damaged automatic backup stays out of the list and cannot be restored', async () => {
  const root = freshData();
  try {
    await fsp.mkdir(autoBackupsDir(), { recursive: true });
    const bad = path.join(autoBackupsDir(), 'auto-2026-12-01T10-00-00-000Z.sbprofile');
    await fsp.writeFile(bad, Buffer.from('not a zip at all'));
    assert.deepEqual(await invoke('backup:list'), []);
    await assert.rejects(invoke('backup:restore', { path: bad }), /not a Sidetone profile/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('backup:restore refuses a path outside the backups folders and files that are not automatic backups', async () => {
  const root = freshData();
  try {
    const outside = path.join(documents, 'auto-2026-12-18T10-00-00-000Z.sbprofile');
    await fsp.writeFile(outside, Buffer.from('x'));
    await assert.rejects(
      invoke('backup:restore', { path: outside }),
      /outside the Sidetone backups folder/,
    );
    const other = path.join(autoBackupsDir(), 'notes.txt');
    await fsp.mkdir(autoBackupsDir(), { recursive: true });
    await fsp.writeFile(other, 'hello');
    await assert.rejects(invoke('backup:restore', { path: other }), /not an automatic Sidetone backup/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('deck:get without a deck returns the harmless off snapshot', async () => {
  const root = freshData();
  try {
    const snapshot = await invoke('deck:get');
    assert.equal(snapshot.enabled, false);
    assert.equal(snapshot.status, 'off');
    assert.equal(snapshot.device, null);
    assert.equal(snapshot.pages.length, 1);
    assert.equal(snapshot.pages[0].keys.length, 36);
    assert.equal(snapshot.slots.length, 36);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('cable:install reports the Linux message without starting a driver install', async () => {
  const root = freshData();
  try {
    const result = await invoke('cable:install');
    assert.deepEqual(result, {
      ok: false,
      message: 'VB-CABLE is for Windows. On Linux Sidetone makes its own sink.',
    });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

const THEME_CORE = {
  '--bg': '#101418',
  '--sidebar': '#151a20',
  '--surface': '#1b222a',
  '--surface-2': '#242c36',
  '--surface-3': '#303a47',
  '--text': '#eef2f7',
  '--muted': '#9aa7b8',
  '--line': '#3a4655',
  '--accent': '#d97757',
  '--accent-soft': '#35201a',
  '--accent-text': '#ffb199',
  '--danger': '#ff6b81',
  '--danger-soft': '#331820',
  '--ok': '#4fd1a5',
  '--ok-soft': '#122b24',
  '--warn': '#ffc453',
};

function profileThemeDoc(overrides = {}) {
  const { tokens, ...rest } = overrides;
  return {
    format: 'sidetone-theme',
    version: 1,
    name: 'Sunset',
    description: 'Warm dark colours.',
    base: 'dark',
    ...rest,
    tokens: { ...THEME_CORE, ...(tokens ?? {}) },
  };
}

async function useThemeService(options = {}) {
  const service = createThemeService({ userData, ...options });
  await service.start();
  themeServiceForTest = service;
  themeIsAvailableForTest = (themeId) => Boolean(service.getTheme(themeId));
  return service;
}

test('profile export, inspect and restore carry custom themes, accent copies and the active theme', async () => {
  const root = freshData();
  try {
    setWin({ setBackgroundColor() {} });
    const service = await useThemeService();
    const sunset = profileThemeDoc();
    const copy = profileThemeDoc({
      name: 'Sunset custom',
      description: 'Custom accent copy of Sunset.',
      tokens: { '--accent': '#00a86b' },
      accentFrom: { themeId: 'user-sunset', accent: '#d97757' },
    });
    await service.saveTheme('user-sunset', sunset);
    await service.saveTheme('user-sunset-custom', copy);
    await invoke('sounds:importBuffers', [{ name: 'Horn.wav', data: new Uint8Array([1, 9, 4]) }]);
    await invoke('library:patchSettings', { ...defaultSettings(), themeId: 'user-sunset-custom' });

    const exported = path.join(documents, 'theme profile.sbprofile');
    saveDialogResult = { canceled: false, filePath: exported };
    const exportResult = await invoke('profile:export');
    assert.equal(exportResult.path, exported);
    const parsed = parseProfile(fs.readFileSync(exported));
    assert.equal(parsed.themesPresent, true);
    assert.deepEqual(parsed.themes.map((theme) => theme.id), ['user-sunset', 'user-sunset-custom']);
    assert.deepEqual(parsed.themes[1].document.accentFrom, {
      themeId: 'user-sunset',
      accent: '#d97757',
    });
    assert.equal(parsed.themes[1].document.tokens['--accent'], '#00a86b');

    openDialogResult = { canceled: false, filePaths: [exported] };
    const inspected = await invoke('profile:inspect');
    assert.equal(inspected.themesIncluded, true);
    assert.equal(inspected.themeCount, 2);
    assert.deepEqual(inspected.skippedThemes, []);
    assert.equal(inspected.settings.themeId, 'user-sunset-custom');

    // Replace the live themes with different ones before restoring the profile.
    await service.saveTheme('user-other', profileThemeDoc({ name: 'Other' }));
    await service.deleteTheme('user-sunset-custom');
    await invoke('library:patchSettings', { ...defaultSettings(), themeId: 'user-other' });
    trayShouldThrow = true;
    const restored = await invoke('profile:restore', { path: exported });
    trayShouldThrow = false;
    assert.equal(restored.themesRestored, 2, 'a post-restore tray failure does not fail the restore');
    assert.equal(restored.themesRestored, 2);
    assert.equal(restored.themesSkipped, 0);
    assert.equal(restored.library.settings.themeId, 'user-sunset-custom');
    assert.equal(service.getTheme('user-other'), null);
    assert.equal(service.getTheme('user-sunset-custom').name, 'Sunset custom');
    assert.equal(service.getTheme('user-sunset-custom').tokens['--accent'], '#00a86b');
    assert.deepEqual(service.getTheme('user-sunset-custom').accentFrom, {
      themeId: 'user-sunset',
      accent: '#d97757',
    });
    const onDisk = JSON.parse(fs.readFileSync(path.join(userData, 'library.json'), 'utf8'));
    assert.equal(onDisk.settings.themeId, 'user-sunset-custom');
  } finally {
    setWin(null);
    await themeServiceForTest?.stop().catch(() => {});
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('profile restore falls back to Dark for missing or broken themes and old profiles keep local themes', async () => {
  const root = freshData();
  try {
    const service = await useThemeService();
    await service.saveTheme('user-local', profileThemeDoc({ name: 'Local' }));
    await invoke('sounds:importBuffers', [{ name: 'Horn.wav', data: new Uint8Array([2, 4]) }]);

    const missing = path.join(documents, 'missing-theme.sbprofile');
    await fsp.writeFile(
      missing,
      createProfile(
        profileManifest({
          settings: { ...defaultSettings(), themeId: 'user-not-there' },
          themes: [],
        }),
        new Map([['restored.wav', Buffer.from([1, 2, 3])]]),
      ),
    );
    const fallback = await invoke('profile:restore', { path: missing });
    assert.equal(fallback.restored, 1);
    assert.equal(fallback.themesRestored, 0);
    assert.equal(fallback.library.settings.themeId, 'dark');
    assert.equal(service.getTheme('user-local'), null, 'a profile with themes replaces the custom set');

    // Invalid theme entries are skipped, their active id falls back to Dark, and valid themes still restore.
    const broken = path.join(documents, 'broken-theme.sbprofile');
    await fsp.writeFile(
      broken,
      createProfile(
        profileManifest({
          settings: { ...defaultSettings(), themeId: 'user-broken-doc' },
          themes: [
            { id: 'user-broken-doc', document: { format: 'sidetone-theme', version: 1 } },
            { id: 'user-valid', document: profileThemeDoc({ name: 'Valid' }) },
          ],
        }),
        new Map([['restored.wav', Buffer.from([1, 2, 3])]]),
      ),
    );
    const brokenResult = await invoke('profile:restore', { path: broken });
    assert.equal(brokenResult.themesRestored, 1);
    assert.equal(brokenResult.themesSkipped, 1);
    assert.equal(brokenResult.library.settings.themeId, 'dark');
    assert.equal(service.getTheme('user-valid').name, 'Valid');
    assert.equal(service.getTheme('user-broken-doc'), null);

    // An old profile without a themes field leaves local custom themes and a valid active custom choice alone.
    await service.saveTheme('user-local', profileThemeDoc({ name: 'Local again' }));
    await invoke('library:patchSettings', { ...defaultSettings(), themeId: 'user-local' });
    const oldPath = path.join(documents, 'old-no-themes.sbprofile');
    await fsp.writeFile(
      oldPath,
      createProfile(
        profileManifest({ settings: { ...defaultSettings(), themeId: 'user-local' } }),
        new Map([['restored.wav', Buffer.from([1, 2, 3])]]),
      ),
    );
    const oldResult = await invoke('profile:restore', { path: oldPath });
    assert.equal(oldResult.themesRestored, 0);
    assert.equal(oldResult.library.settings.themeId, 'user-local');
    assert.equal(service.getTheme('user-local')?.name, 'Local again');
  } finally {
    await themeServiceForTest?.stop().catch(() => {});
    fs.rmSync(root, { recursive: true, force: true });
  }
});


test('a failed profile restore rolls restored themes back and a theme limit leaves the profile and data intact', async () => {
  const root = freshData();
  try {
    const service = await useThemeService();
    await service.saveTheme('user-old', profileThemeDoc({ name: 'Old theme' }));
    await invoke('library:patchSettings', { ...defaultSettings(), themeId: 'user-old' });
    await invoke('sounds:importBuffers', [{ name: 'Keep.wav', data: new Uint8Array([7, 7]) }]);

    const profilePath = path.join(documents, 'rollback.sbprofile');
    await fsp.writeFile(
      profilePath,
      createProfile(
        profileManifest({
          settings: { ...defaultSettings(), themeId: 'user-new' },
          themes: [{ id: 'user-new', document: profileThemeDoc({ name: 'New theme' }) }],
        }),
        new Map([['restored.wav', Buffer.from([4, 5, 6])]]),
      ),
    );
    failNextPersist = true;
    await assert.rejects(invoke('profile:restore', { path: profilePath }), /simulated write failure/);
    assert.equal(getLibrary().settings.themeId, 'user-old', 'library selection is rolled back');
    assert.equal(getLibrary().sounds[0].name, 'Keep');
    assert.equal(service.getTheme('user-new'), null, 'restored theme is rolled back');
    assert.equal(service.getTheme('user-old').name, 'Old theme');
    assert.equal(fs.existsSync(path.join(userData, 'themes', 'user-old.sbtheme')), true);
    assert.equal(fs.existsSync(path.join(userData, 'themes', 'user-new.sbtheme')), false);
    const failedSafety = fs.readdirSync(backupsDir()).find((name) => name.startsWith('restore-'));
    assert.ok(failedSafety);
    assert.match(await fsp.readFile(path.join(backupsDir(), failedSafety, 'themes.json'), 'utf8'), /Old theme/);

    const limited = await useThemeService({ maxThemes: 0 });
    // useThemeService replaces the holder; keep using this service for the rest of the check.
    const beforeProfile = await fsp.readFile(profilePath);
    await assert.rejects(
      invoke('profile:restore', { path: profilePath }),
      /too many custom themes.*at most 200.*Nothing was changed/,
    );
    assert.equal(getLibrary().sounds[0].name, 'Keep', 'the current library is intact');
    assert.equal(service.getTheme('user-old').name, 'Old theme');
    assert.deepEqual(await fsp.readFile(profilePath), beforeProfile, 'the profile file is untouched');
    await limited.stop();
    themeServiceForTest = service;
    themeIsAvailableForTest = (themeId) => Boolean(service.getTheme(themeId));

    const restored = await invoke('profile:restore', { path: profilePath });
    assert.equal(restored.themesRestored, 1);
    assert.equal(restored.library.settings.themeId, 'user-new');
    assert.equal(service.getTheme('user-new')?.name, 'New theme');
    assert.equal(service.getTheme('user-old'), null);

    // The safety copy made before the failed restore still brings the old themes back.
    const safetyDir = path.join(backupsDir(), failedSafety);
    const safety = await invoke('backup:restore', { path: safetyDir });
    assert.equal(safety.themesRestored, 1);
    assert.equal(safety.library.settings.themeId, 'user-old');
    assert.equal(service.getTheme('user-old')?.name, 'Old theme');
    assert.equal(service.getTheme('user-new'), null);
  } finally {
    await themeServiceForTest?.stop().catch(() => {});
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('automatic backups include custom themes and restore them with the active selection', async () => {
  const root = freshData();
  try {
    const service = await useThemeService();
    const clock = { value: new Date('2026-12-20T10:00:00.000Z') };
    const logs = [];
    const autoDir = autoBackupsDir();
    const runner = createAutoBackupRunner(
      {
        getLibrary,
        getDeck,
        soundsDir,
        coversDir,
        autoBackupsDir,
        log: (line) => logs.push(line),
        getThemeService: () => themeServiceForTest,
      },
      { now: () => clock.value },
    );
    await service.saveTheme('user-sunset', profileThemeDoc({ name: 'Sunset' }));
    const copy = profileThemeDoc({
      name: 'Sunset custom',
      description: 'Custom accent copy of Sunset.',
      tokens: { '--accent': '#00a86b' },
      accentFrom: { themeId: 'user-sunset', accent: '#d97757' },
    });
    await service.saveTheme('user-sunset-custom', copy);
    await invoke('sounds:importBuffers', [{ name: 'Air horn.wav', data: new Uint8Array([1, 2, 3]) }]);
    await invoke('library:patchSettings', { ...defaultSettings(), themeId: 'user-sunset-custom' });

    assert.equal(await runner.check(), 'created');
    const backupName = fs.readdirSync(autoDir).find((name) => autoBackupTime(name) !== null);
    const parsed = parseProfile(fs.readFileSync(path.join(autoDir, backupName)));
    assert.deepEqual(parsed.themes.map((theme) => theme.id), ['user-sunset', 'user-sunset-custom']);
    assert.equal(parsed.themes[1].document.tokens['--accent'], '#00a86b');
    assert.ok(logs.some((line) => line.includes('2 custom themes')));
    const listedBefore = await invoke('backup:list');
    const automaticEntry = listedBefore.find((entry) => entry.kind === 'auto');
    assert.equal(automaticEntry.themesIncluded, true);
    assert.equal(automaticEntry.themeCount, 2);

    await service.saveTheme('user-later', profileThemeDoc({ name: 'Later' }));
    await service.deleteTheme('user-sunset-custom');
    await invoke('library:patchSettings', { ...defaultSettings(), themeId: 'user-later' });

    const restored = await invoke('backup:restore', { path: path.join(autoDir, backupName) });
    assert.equal(restored.themesRestored, 2);
    assert.equal(restored.library.settings.themeId, 'user-sunset-custom');
    assert.equal(service.getTheme('user-later'), null);
    assert.equal(service.getTheme('user-sunset-custom').tokens['--accent'], '#00a86b');

    clock.value = new Date('2026-12-25T10:00:00.000Z');
    assert.equal(await runner.check(), 'skipped', 'the restored automatic backup is not copied again');
  } finally {
    await themeServiceForTest?.stop().catch(() => {});
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('collection colours are saved, synchronized, carried by packs and profiles and kept on flushSync', async () => {
  const root = freshData();
  try {
    setLibrary(
      normalizeLibrary({
        scenes: ['Taunts', 'Music'],
        sounds: [{ id: 's1', name: 'Horn', file: 's1.wav', collection: 'Taunts' }],
        collectionColors: { taunts: '#00aa88', Music: '#ff8800', Ghost: '#ffffff' },
      }),
    );
    assert.deepEqual(getLibrary().collectionColors, { Taunts: '#00aa88', Music: '#ff8800' });

    await invoke('library:setCollectionColors', { Taunts: '#112233', Music: 'nope', Nope: '#445566' });
    assert.deepEqual(getLibrary().collectionColors, { Taunts: '#112233' });
    let onDisk = JSON.parse(fs.readFileSync(path.join(userData, 'library.json'), 'utf8'));
    assert.deepEqual(onDisk.collectionColors, { Taunts: '#112233' }, 'collection colours are saved on disk');

    await invoke('library:setCollectionColors', { Taunts: '#112233', Music: '#ff8800' });
    await invoke('library:setScenes', ['Taunts']);
    assert.deepEqual(getLibrary().collectionColors, { Taunts: '#112233' }, 'removing a collection drops its colour');

    const flush = handlers.get('library:flushSync');
    const event = { returnValue: undefined };
    flush(event, {
      deletedIds: [],
      sounds: [],
      settings: getLibrary().settings,
      scenes: ['Taunts', 'Music'],
      collectionColors: { Taunts: '#abcdef', Music: '#fedcba', Gone: '#000000' },
      tags: [],
    });
    assert.equal(event.returnValue, true);
    onDisk = JSON.parse(fs.readFileSync(path.join(userData, 'library.json'), 'utf8'));
    assert.deepEqual(onDisk.collectionColors, { Taunts: '#abcdef', Music: '#fedcba' });

    const pack = createPack(
      {
        format: PACK_FORMAT,
        version: PACK_VERSION,
        app: 'Sidetone',
        exportedAt: '2026-12-24T12:00:00.000Z',
        collections: ['Packed'],
        collectionColors: { Packed: '#3366ff', Ghost: '#ffffff' },
        sounds: [packSound({ color: '#ffcc00' })],
      },
      new Map([['pack-horn.wav', Buffer.from([1, 2, 3])]]),
    );
    const packPath = path.join(documents, 'colors.sbpack');
    fs.writeFileSync(packPath, pack);
    const imported = await invoke('library:importPack', { path: packPath, target: { mode: 'keep' } });
    assert.equal(imported.collectionColors.Packed, '#3366ff');
    assert.equal(getLibrary().collectionColors.Packed, '#3366ff');
    assert.equal(imported.created[0].color, '#ffcc00');

    const profile = createProfile(
      profileManifest({
        collections: ['Restored'],
        collectionColors: { Restored: '#ff00aa', Gone: '#ffffff' },
        sounds: [{ ...profileManifest().sounds[0], color: '#00ff88' }],
      }),
      new Map([['restored.wav', Buffer.from([4, 5, 6])]]),
    );
    const profilePath = path.join(documents, 'colors.sbprofile');
    await fsp.writeFile(profilePath, profile);
    const restored = await invoke('profile:restore', { path: profilePath });
    assert.deepEqual(restored.library.collectionColors, { Restored: '#ff00aa' });
    assert.equal(restored.library.sounds[0].color, '#00ff88');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('profile export, safety backup and restore carry custom CSS snippets with their off state', async () => {
  const root = freshData();
  try {
    setWin({ setBackgroundColor() {} });
    const service = await useThemeService();
    const cssStore = createThemeCssStore({ userData });
    themeCssStoreForTest = cssStore;
    await service.saveTheme('user-sunset', profileThemeDoc());
    await invoke('sounds:importBuffers', [{ name: 'Horn.wav', data: new Uint8Array([1, 2, 3]) }]);
    await invoke('library:patchSettings', { ...defaultSettings(), themeId: 'user-sunset' });
    await cssStore.save({
      themeId: 'user-sunset',
      name: 'Sunset Glow',
      css: ':root { --accent: #e0a84f; }',
    });
    await cssStore.setEnabled({ themeId: 'user-sunset', file: 'sunset-glow.css', enabled: false });
    await cssStore.save({
      themeId: 'dark',
      name: 'Dark On',
      css: ':root { --accent: #00a86b; }',
    });

    const exported = path.join(documents, 'css profile.sbprofile');
    saveDialogResult = { canceled: false, filePath: exported };
    await invoke('profile:export');
    const parsed = parseProfile(fs.readFileSync(exported));
    assert.equal(parsed.snippetsPresent, true);
    openDialogResult = { canceled: false, filePaths: [exported] };
    const inspected = await invoke('profile:inspect');
    assert.equal(inspected.snippetsIncluded, true);
    assert.equal(inspected.snippetCount, 2);
    assert.deepEqual(inspected.skippedSnippets, []);
    assert.deepEqual(
      parsed.snippets.map((snippet) => ({ file: snippet.file, enabled: snippet.enabled })),
      [
        { file: 'dark-on.css', enabled: true },
        { file: 'sunset-glow.css', enabled: false },
      ],
    );

    // Change the live snippets before restoring the profile.
    await cssStore.remove({ themeId: 'dark', file: 'dark-on.css' });
    await cssStore.setEnabled({ themeId: 'user-sunset', file: 'sunset-glow.css', enabled: true });
    const restored = await invoke('profile:restore', { path: exported });
    assert.equal(restored.restored, 1);
    const themeDir = path.join(userData, 'themes');
    assert.match(fs.readFileSync(path.join(themeDir, 'sunset-glow.css'), 'utf8'), /"enabled":false/);
    assert.equal(fs.existsSync(path.join(themeDir, 'dark-on.css')), true);
    const fresh = createThemeCssStore({ userData });
    assert.equal((await fresh.load('user-sunset', 'sunset-glow.css')).enabled, false);
    assert.equal(await fresh.activeCss('user-sunset'), null);
    assert.equal(await fresh.activeCss('dark'), ':root { --accent: #00a86b; }');

    const safety = JSON.parse(fs.readFileSync(path.join(restored.backupPath, 'snippets.json'), 'utf8'));
    assert.deepEqual(
      safety.map((snippet) => ({ file: snippet.file, enabled: snippet.enabled })),
      [{ file: 'sunset-glow.css', enabled: true }],
      'the safety backup keeps the snippets that were live before the restore',
    );
  } finally {
    themeCssStoreForTest = null;
    await themeServiceForTest?.stop().catch(() => {});
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a profile with snippets but no themes field replaces snippets and keeps current themes', async () => {
  const root = freshData();
  try {
    setWin({ setBackgroundColor() {} });
    const service = await useThemeService();
    const cssStore = createThemeCssStore({ userData });
    themeCssStoreForTest = cssStore;
    await service.saveTheme('user-local', profileThemeDoc({ name: 'Local' }));
    await cssStore.save({ themeId: 'dark', name: 'Live', css: ':root { --accent: #ff0000; }' });
    const manifest = profileManifest({
      snippets: [
        {
          file: 'dark-amber.css',
          name: 'Dark Amber',
          themeId: 'dark',
          enabled: false,
          css: ':root { --accent: #e0a84f; }',
        },
      ],
    });
    delete manifest.themes;
    const profile = createProfile(manifest, new Map([['restored.wav', Buffer.from([1, 4, 7])]]));
    const profilePath = path.join(documents, 'snippets-only.sbprofile');
    await fsp.writeFile(profilePath, profile);
    const restored = await invoke('profile:restore', { path: profilePath });
    assert.equal(restored.restored, 1);
    assert.equal(service.getTheme('user-local')?.name, 'Local', 'local custom themes stay in place');
    const dir = path.join(userData, 'themes');
    assert.equal(fs.existsSync(path.join(dir, 'dark-amber.css')), true);
    assert.equal(fs.existsSync(path.join(dir, 'live.css')), false);
    const fresh = createThemeCssStore({ userData });
    assert.equal((await fresh.load('dark', 'dark-amber.css')).enabled, false);
  } finally {
    themeCssStoreForTest = null;
    await themeServiceForTest?.stop().catch(() => {});
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('an automatic backup profile carries custom CSS snippets and their off state', async () => {
  const root = freshData();
  try {
    const cssStore = createThemeCssStore({ userData });
    themeCssStoreForTest = cssStore;
    await cssStore.save({
      themeId: 'dark',
      name: 'Dark Amber',
      css: ':root { --accent: #e0a84f; }',
    });
    await cssStore.setEnabled({ themeId: 'dark', file: 'dark-amber.css', enabled: false });
    await invoke('sounds:importBuffers', [{ name: 'Horn.wav', data: new Uint8Array([1]) }]);
    const logs = [];
    const runner = createAutoBackupRunner(
      {
        getLibrary,
        getDeck,
        soundsDir,
        coversDir,
        autoBackupsDir,
        getThemeService: () => themeServiceForTest,
        getThemeCssStore: () => themeCssStoreForTest,
        log: (line) => logs.push(line),
      },
      { now: () => new Date('2026-12-19T10:00:00.000Z') },
    );
    assert.equal(await runner.check(), 'created');
    const file = fs.readdirSync(autoBackupsDir()).find((name) => autoBackupTime(name) !== null);
    const parsed = parseProfile(fs.readFileSync(path.join(autoBackupsDir(), file)));
    assert.equal(parsed.snippetsPresent, true);
    assert.equal(parsed.snippets.length, 1);
    assert.equal(parsed.snippets[0].file, 'dark-amber.css');
    assert.equal(parsed.snippets[0].enabled, false);
    assert.ok(logs.some((line) => line.includes('1 custom CSS snippets')));
  } finally {
    themeCssStoreForTest = null;
    fs.rmSync(root, { recursive: true, force: true });
  }
});
