import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { moveDataFolder, renameLogFiles } = require('../dist/electron/data-move.js');

function tempRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'sidetone-move-'));
}

test('the old data folder moves to the new name', () => {
  const root = tempRoot();
  const oldDir = path.join(root, 'Soundboard');
  const newDir = path.join(root, 'Sidetone');
  fs.mkdirSync(path.join(oldDir, 'sounds'), { recursive: true });
  fs.writeFileSync(path.join(oldDir, 'library.json'), '{"sounds":[]}');
  fs.writeFileSync(path.join(oldDir, 'sounds', 'airhorn.wav'), 'audio');

  assert.equal(moveDataFolder(oldDir, newDir), 'moved');
  assert.equal(fs.existsSync(oldDir), false);
  assert.equal(fs.readFileSync(path.join(newDir, 'library.json'), 'utf8'), '{"sounds":[]}');
  assert.equal(fs.readFileSync(path.join(newDir, 'sounds', 'airhorn.wav'), 'utf8'), 'audio');
  fs.rmSync(root, { recursive: true, force: true });
});

test('an existing new folder keeps its files and gets the missing ones', () => {
  const root = tempRoot();
  const oldDir = path.join(root, 'Soundboard');
  const newDir = path.join(root, 'Sidetone');
  fs.mkdirSync(path.join(oldDir, 'sounds'), { recursive: true });
  fs.mkdirSync(newDir, { recursive: true });
  fs.writeFileSync(path.join(oldDir, 'library.json'), '{"sounds":["old"]}');
  fs.writeFileSync(path.join(oldDir, 'sounds', 'airhorn.wav'), 'audio');
  fs.writeFileSync(path.join(newDir, 'library.json'), '{"sounds":["new"]}');

  assert.equal(moveDataFolder(oldDir, newDir), 'merged');
  assert.equal(fs.existsSync(oldDir), false);
  assert.equal(fs.readFileSync(path.join(newDir, 'library.json'), 'utf8'), '{"sounds":["new"]}');
  assert.equal(fs.existsSync(path.join(newDir, 'sounds', 'airhorn.wav')), true);
  fs.rmSync(root, { recursive: true, force: true });
});

test('no old folder is not an error', () => {
  const root = tempRoot();
  assert.equal(moveDataFolder(path.join(root, 'Soundboard'), path.join(root, 'Sidetone')), 'none');
  assert.equal(fs.existsSync(path.join(root, 'Sidetone')), false);
  fs.rmSync(root, { recursive: true, force: true });
});

test('a moved data folder keeps the Spotify covers', () => {
  const root = tempRoot();
  const oldDir = path.join(root, 'Soundboard');
  const newDir = path.join(root, 'Sidetone');
  fs.mkdirSync(path.join(oldDir, 'covers'), { recursive: true });
  fs.writeFileSync(path.join(oldDir, 'covers', 'cover-0123456789ab.jpg'), 'image');

  assert.equal(moveDataFolder(oldDir, newDir), 'moved');
  assert.equal(fs.readFileSync(path.join(newDir, 'covers', 'cover-0123456789ab.jpg'), 'utf8'), 'image');
  fs.rmSync(root, { recursive: true, force: true });
});

test('the old log file gets the new name', () => {
  const root = tempRoot();
  fs.writeFileSync(path.join(root, 'soundboard.log'), 'old');
  fs.writeFileSync(path.join(root, 'soundboard.log.1'), 'older');

  renameLogFiles(root);
  assert.equal(fs.existsSync(path.join(root, 'soundboard.log')), false);
  assert.equal(fs.readFileSync(path.join(root, 'sidetone.log'), 'utf8'), 'old');
  assert.equal(fs.readFileSync(path.join(root, 'sidetone.log.1'), 'utf8'), 'older');
  fs.rmSync(root, { recursive: true, force: true });
});
