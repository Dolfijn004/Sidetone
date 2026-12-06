import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { createPack, PACK_FORMAT, PACK_VERSION, parsePack } = require('../dist/electron/library-pack.js');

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
  assert.equal(sound.trimStart, 0.1);
  assert.equal(sound.trimEnd, 0.9);
  assert.equal(sound.speed, 1.25);
  assert.deepEqual(parsed.audio.get('airhorn.wav'), Buffer.from('pretend audio'));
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

test('a damaged pack is rejected', () => {
  assert.throws(() => parsePack(Buffer.from('this is not a zip')), /not a soundboard library/i);
});
