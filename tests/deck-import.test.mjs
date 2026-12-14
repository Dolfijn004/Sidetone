// Reading a soundboard out of the Stream Dock app's own files: the pages, the
// names their keys showed, and a readable reason when that app is not on the PC.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { pluginIdOf, readStreamDockBoard, readVendorBoard, slotForPosition, vendorRoots } =
  require('../dist/electron/deck-import.js');

function write(file, value, bom = false) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  fs.writeFileSync(file, bom ? `\uFEFF${text}` : text, 'utf8');
}

/** A small copy of the vendor layout: one plugin, one profile with two pages. */
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sidetone-vendor-'));
  const plugin = path.join(root, 'plugins', 'it.tovie.test.sdPlugin');
  write(path.join(plugin, 'sounds.json'), {
    taco: { label: 'TACO BELL', color: '#f0c566', file: 'sounds/taco.wav' },
    wind: { label: 'WIND', color: '#7fd3ff', file: 'sounds/wind.wav' },
    gone: { label: 'GONE', color: '#ffffff', file: 'sounds/gone.wav' },
  });
  fs.mkdirSync(path.join(plugin, 'sounds'), { recursive: true });
  fs.writeFileSync(path.join(plugin, 'sounds', 'taco.wav'), Buffer.from('RIFFtaco'));
  fs.writeFileSync(path.join(plugin, 'sounds', 'wind.wav'), Buffer.from('RIFFwind'));

  const profile = path.join(root, 'profiles', 'Tovie.sdProfile');
  write(
    path.join(profile, 'manifest.json'),
    {
      Name: 'Tovie',
      Pages: { Current: 'Tovie.sdProfile', Pages: ['Tovie.sdProfile', 'p2.sdProfile'] },
      Actions: {
        '0,0': { UUID: 'it.tovie.test.sound', Name: 'TACO BELL', Settings: { sound: 'taco' } },
        '2,1': { UUID: 'it.tovie.test.sound', Settings: { sound: 'stop' } },
        '3,0': { UUID: 'it.tovie.test.soundvolume', Settings: { control: 'soundVolume' } },
      },
    },
    true,
  );
  write(path.join(profile, 'profiles', 'p2.sdProfile', 'manifest.json'), {
    Name: 'ENCOUNTER',
    Actions: {
      '1,0': { UUID: 'it.tovie.test.sound', Settings: { sound: 'wind' } },
      '2,0': { UUID: 'it.tovie.test.sound', Settings: { sound: 'gone' } },
      '4,1': { UUID: 'com.hotspot.streamdock.page.change', Settings: {} },
    },
  });
  return { root, plugin, profile };
}

test('a grid position says which screen key it is, and -1 for the rest', () => {
  assert.equal(slotForPosition('0,0'), 0);
  assert.equal(slotForPosition('2,0'), 2);
  assert.equal(slotForPosition('0,1'), 3);
  assert.equal(slotForPosition('2,1'), 5);
  assert.equal(slotForPosition('3,0'), -1, 'a side key is not a screen key');
  assert.equal(slotForPosition('4,1'), -1, 'a knob is not a screen key');
  assert.equal(slotForPosition(''), -1);
  assert.equal(slotForPosition('x,y'), -1);
});

test('an action id names the plugin folder it comes from', () => {
  assert.equal(pluginIdOf('it.tovie.yetix.miclab.sound'), 'it.tovie.yetix.miclab.sdPlugin');
  assert.equal(pluginIdOf(''), '');
});

test('the board comes over with its pages, its names and its colours', () => {
  const { root } = fixture();
  const board = readStreamDockBoard(root);
  assert.equal(board.ok, true, board.reason);
  assert.equal(board.pages.length, 2);
  assert.deepEqual(
    board.pages.map((page) => page.name),
    ['Page 1', 'ENCOUNTER'],
    'a page without a name of its own gets its number',
  );
  assert.deepEqual(board.pages[0].keys, ['taco', '', '', '', '', ''], 'STOP SFX is not a clip');
  assert.deepEqual(board.pages[1].keys, ['', 'wind', 'gone', '', '', '']);
  assert.deepEqual(
    board.sounds.map((sound) => sound.label),
    ['TACO BELL', 'WIND'],
  );
  assert.equal(board.sounds[0].color, '#f0c566', 'the colour the vendor key used');
  assert.equal(board.sounds[0].file, 'sounds/taco.wav');
  assert.equal(fs.existsSync(board.sounds[0].path), true, 'the file is there on this PC');
  assert.deepEqual(board.missing.map((entry) => entry.label), ['GONE'], 'a clip without a file');
  assert.equal(path.basename(board.plugin), 'it.tovie.test.sdPlugin');
  fs.rmSync(root, { recursive: true, force: true });
});

test('a PC without the vendor app gets a reason, never an error', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sidetone-empty-'));
  const board = readStreamDockBoard(root);
  assert.equal(board.ok, false);
  assert.match(board.reason, /no profiles/i);
  assert.deepEqual(board.pages, []);
  assert.deepEqual(board.sounds, []);

  const nowhere = readStreamDockBoard(path.join(root, 'nowhere'));
  assert.equal(nowhere.ok, false, 'a folder that does not exist is not an error either');

  const noProfiles = readVendorBoard(vendorRoots(root));
  assert.equal(noProfiles.ok, false);
  fs.rmSync(root, { recursive: true, force: true });
});

test('a profile without a soundboard page says so', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sidetone-nosounds-'));
  write(path.join(root, 'profiles', 'Plain.sdProfile', 'manifest.json'), {
    Name: 'Plain',
    Pages: { Pages: ['Plain.sdProfile'] },
    Actions: { '0,0': { UUID: 'it.tovie.test.effect', Settings: { effect: 'deep' } } },
  });
  const board = readStreamDockBoard(root);
  assert.equal(board.ok, false);
  assert.match(board.reason, /no soundboard page/i);
  fs.rmSync(root, { recursive: true, force: true });
});

test('the plugin is gone but the profile is still there', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sidetone-noplugin-'));
  write(path.join(root, 'profiles', 'Tovie.sdProfile', 'manifest.json'), {
    Name: 'Tovie',
    Pages: { Pages: ['Tovie.sdProfile'] },
    Actions: { '0,0': { UUID: 'it.tovie.test.sound', Settings: { sound: 'taco' } } },
  });
  const board = readStreamDockBoard(root);
  assert.equal(board.ok, false);
  assert.match(board.reason, /plugin/i);
  assert.match(board.reason, /it\.tovie\.test/);
  fs.rmSync(root, { recursive: true, force: true });
});
