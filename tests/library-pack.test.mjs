import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const require = createRequire(import.meta.url);
const {
  createPack,
  createZip,
  PACK_FORMAT,
  PACK_VERSION,
  parsePack,
  readZipEntryFromFile,
} = require('../dist/electron/library-pack.js');

function packSound(overrides = {}) {
  return {
    file: 'airhorn.wav',
    name: 'Airhorn',
    emoji: '📣',
    color: '#7c5cff',
    volume: 0.8,
    output: 'board',
    playback: 'exclusive',
    toggle: true,
    collection: 'Funny',
    trimStart: 0.1,
    trimEnd: 0.9,
    loop: false,
    favorite: true,
    tags: ['Funny', 'Live'],
    createdAt: 1700000000000,
    duration: 2.5,
    speed: 1.25,
    normalize: true,
    fadeIn: 100,
    fadeOut: 200,
    lufs: -16.2,
    peak: 0.91,
    ...overrides,
  };
}

function packManifest(overrides = {}) {
  return {
    format: PACK_FORMAT,
    version: PACK_VERSION,
    app: 'Soundboard',
    exportedAt: '2026-12-06T12:00:00.000Z',
    collections: ['Funny'],
    sounds: [packSound()],
    ...overrides,
  };
}

test('a shared pack round-trips sound metadata, collections and favorites', () => {
  const audio = new Map([['airhorn.wav', Buffer.from('pretend audio')]]);
  const parsed = parsePack(createPack(packManifest(), audio));

  assert.equal(parsed.manifest.format, PACK_FORMAT);
  assert.equal(parsed.manifest.sounds.length, 1);
  const [sound] = parsed.manifest.sounds;
  assert.equal(sound.collection, 'Funny');
  assert.equal(sound.output, 'board');
  assert.equal(sound.playback, 'exclusive');
  assert.equal(sound.toggle, true);
  assert.equal(sound.favorite, true);
  assert.deepEqual(sound.tags, ['Funny', 'Live']);
  assert.equal(sound.trimStart, 0.1);
  assert.equal(sound.trimEnd, 0.9);
  assert.equal(sound.speed, 1.25);
  assert.deepEqual(parsed.audio.get('airhorn.wav'), Buffer.from('pretend audio'));
});

test('a shared pack carries the library tag list with unused tags and old packs migrate', () => {
  const withList = parsePack(
    createPack(packManifest({ tags: [' Unused ', 'unused', 'Live', '', 7, 'Funny'] }), new Map()),
  );
  assert.deepEqual(withList.manifest.tags, ['Unused', 'Live', 'Funny'], 'unused tags travel and sound tags join once');

  const old = parsePack(createPack(packManifest(), new Map()));
  assert.deepEqual(old.manifest.tags, ['Funny', 'Live'], 'an old pack without a tag list derives it from its sounds');

  const many = Array.from({ length: 12 }, (_, index) => `Tag ${index + 1}`);
  const cleaned = parsePack(
    createPack(packManifest({ tags: [` ${'x'.repeat(30)} `, ...many] }), new Map()),
  );
  assert.deepEqual(cleaned.manifest.tags.slice(0, 13), ['x'.repeat(24), ...many], 'the library list is cleaned and not capped');
});

test('a shared pack cleans tags and keeps at most eight per sound', () => {
  const parsed = parsePack(
    createPack(
      packManifest({
        sounds: [
          packSound({
            tags: [' Live ', 'live', 'FUNNY', '', 7, ` ${'x'.repeat(30)} `, 'A', 'B', 'C', 'D', 'E', 'F', 'G'],
          }),
        ],
      }),
      new Map([['airhorn.wav', Buffer.from('pretend audio')]]),
    ),
  );
  assert.deepEqual(parsed.manifest.sounds[0].tags, [
    'Live',
    'FUNNY',
    'x'.repeat(24),
    'A',
    'B',
    'C',
    'D',
    'E',
  ]);
});

test('an old shared pack without tags still loads and gets an empty tag list', () => {
  const { tags: _tags, ...oldSound } = packSound();
  const parsed = parsePack(
    createPack(
      { ...packManifest(), sounds: [oldSound] },
      new Map([['airhorn.wav', Buffer.from('old audio')]]),
    ),
  );
  const [sound] = parsed.manifest.sounds;
  assert.deepEqual(sound.tags, []);
  assert.equal(sound.name, 'Airhorn');
  assert.equal(sound.collection, 'Funny');
  assert.equal(sound.favorite, true);
  assert.deepEqual(parsed.audio.get('airhorn.wav'), Buffer.from('old audio'));
});

test('a shared pack round-trips artist, album and cover art', () => {
  const audio = new Map([['airhorn.wav', Buffer.from('pretend audio')]]);
  const covers = new Map([['cover-0123456789ab.jpg', Buffer.from('pretend image')]]);
  const parsed = parsePack(
    createPack(
      packManifest({
        sounds: [packSound({ artist: 'The Band', album: 'Loud', cover: 'cover-0123456789ab.jpg' })],
      }),
      audio,
      covers,
    ),
  );
  const [sound] = parsed.manifest.sounds;
  assert.equal(sound.artist, 'The Band');
  assert.equal(sound.album, 'Loud');
  assert.equal(sound.cover, 'cover-0123456789ab.jpg');
  assert.deepEqual(parsed.covers.get('cover-0123456789ab.jpg'), Buffer.from('pretend image'));
});

test('a pack drops a cover name that is not a plain image file and an own colour that is not a hex value', () => {
  const parsed = parsePack(
    createPack(
      packManifest({
        sounds: [packSound({ cover: '../secret.jpg', color: 'not-a-colour' }), packSound({ file: 'other.wav', cover: 'notes.txt' })],
      }),
      new Map(),
    ),
  );
  const [first, second] = parsed.manifest.sounds;
  assert.equal('cover' in first, false, 'a cover with a path is dropped');
  assert.equal('cover' in second, false, 'a cover that is not an image is dropped');
  assert.equal(first.color, '', 'an invalid colour means no own colour, so the pad follows the theme accent');
  assert.deepEqual(parsed.manifest.collectionColors, {}, 'an old pack without collection colours gets none');
  assert.equal(parsed.covers.size, 0);
});

test('a pack round-trips collection and sound colours, including packs from before colours', () => {
  const audio = new Map([
    ['airhorn.wav', Buffer.from('pretend audio')],
    ['other.wav', Buffer.from('more audio')],
  ]);
  const parsed = parsePack(
    createPack(
      packManifest({
        collections: ['Funny', 'Empty'],
        collectionColors: { funny: '#123456', Empty: '#abcdef', Gone: '#ffffff' },
        sounds: [packSound({ color: '#00ff00' }), packSound({ file: 'other.wav', color: '', collection: '' })],
      }),
      audio,
    ),
  );
  assert.deepEqual(parsed.manifest.collectionColors, { Funny: '#123456', Empty: '#abcdef' }, 'colours keep the collection spelling and drop unknown collections');
  assert.equal(parsed.manifest.sounds[0].color, '#00ff00');
  assert.equal(parsed.manifest.sounds[1].color, '');
});

test('a pack keeps empty collection structure in its manifest', () => {
  const parsed = parsePack(
    createPack(packManifest({ collections: ['Funny', 'Empty but intentional'] }), new Map()),
  );
  assert.deepEqual(parsed.manifest.collections, ['Funny', 'Empty but intentional']);
});

test('a pack skips unsafe or unsupported manifest sounds', () => {
  const parsed = parsePack(
    createPack(
      packManifest({
        sounds: [
          packSound({ file: '../escape.wav' }),
          packSound({ file: 'notes.txt' }),
          packSound({ file: 'good.ogg', collection: '   ' }),
        ],
      }),
      new Map([['good.ogg', Buffer.from('audio')]]),
    ),
  );

  assert.equal(parsed.manifest.sounds.length, 1);
  assert.equal(parsed.manifest.sounds[0].file, 'good.ogg');
  assert.equal(parsed.manifest.sounds[0].collection, '');
  assert.equal(parsed.audio.has('good.ogg'), true);
});

test('readZipEntryFromFile reads one entry straight from disk', async () => {
  const pack = createPack(packManifest(), new Map([['airhorn.wav', Buffer.from('pretend audio')]]));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sidetone-zip-'));
  try {
    const file = path.join(dir, 'pack.sbpack');
    fs.writeFileSync(file, pack);
    assert.equal((await readZipEntryFromFile(file, 'sounds/airhorn.wav')).toString('utf8'), 'pretend audio');
    const manifest = JSON.parse((await readZipEntryFromFile(file, 'library.json')).toString('utf8'));
    assert.equal(manifest.sounds[0].name, 'Airhorn');
    assert.equal(await readZipEntryFromFile(file, 'missing.txt'), null);
    const plain = path.join(dir, 'plain.zip');
    fs.writeFileSync(plain, createZip([{ name: 'hello.txt', data: Buffer.from('hi') }]));
    assert.equal((await readZipEntryFromFile(plain, 'hello.txt')).toString('utf8'), 'hi');
    await assert.rejects(readZipEntryFromFile(path.join(dir, 'missing.sbpack'), 'x'));
    fs.writeFileSync(path.join(dir, 'tiny.bin'), 'x');
    await assert.rejects(readZipEntryFromFile(path.join(dir, 'tiny.bin'), 'x'), /not a soundboard library/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a damaged pack is rejected', () => {
  assert.throws(() => parsePack(Buffer.from('this is not a zip')), /not a soundboard library/i);
});
