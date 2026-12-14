// Undo for the changes a user regrets: a deleted page or folder, a cleared key,
// a renamed page and a board brought over. The list lives in the controller, so
// these tests drive the controller the way the window does and read the board
// back from its snapshot.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { createDeck } = require('../dist/electron/deck.js');

const quiet = { log: () => {}, onState: () => {}, onAction: () => {} };

/** A controller on a board of its own, with a folder to clean up afterwards. */
function open() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sidetone-undo-'));
  const deck = createDeck({ ...quiet, userData: root });
  const done = () => {
    deck.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  };
  return { deck, done };
}

test('a deleted page comes back with its name and its keys', () => {
  const { deck, done } = open();
  deck.changePage({ type: 'add' });
  deck.setControl('key', 0, 'boom');
  assert.equal(deck.snapshot().pages.length, 2);

  const shorter = deck.changePage({ type: 'remove', index: 1 });
  assert.equal(shorter.pages.length, 1, 'the page is gone');
  assert.equal(shorter.undo.label, "Page 'Page 2' deleted");

  const back = deck.undo();
  assert.equal(back.pages.length, 2);
  assert.equal(back.pages[1].name, 'Page 2');
  assert.equal(back.pages[1].keys[0], 'boom', 'the key of the page came back too');
  done();
});

test('a deleted folder comes back with its sounds', () => {
  const { deck, done } = open();
  const made = deck.changeFolder({ type: 'add', name: 'Taunts' });
  const id = made.folders[0].id;
  deck.changeFolder({ type: 'open', id });
  deck.setControl('key', 0, 'laugh');
  deck.setControl('key', 1, 'boo');
  deck.changeFolder({ type: 'close' });

  const gone = deck.changeFolder({ type: 'remove', id });
  assert.equal(gone.folders.length, 0);
  assert.equal(gone.undo.label, "Folder 'Taunts' deleted");

  const back = deck.undo();
  assert.equal(back.folders.length, 1);
  assert.equal(back.folders[0].id, id);
  assert.equal(back.folders[0].name, 'Taunts');
  assert.deepEqual(back.folders[0].sounds.slice(0, 2), ['laugh', 'boo']);
  done();
});

test('a cleared key gets its sound back', () => {
  const { deck, done } = open();
  deck.setControl('key', 1, 'boom');
  const cleared = deck.setControl('key', 1, '');
  assert.equal(cleared.slots[1], '', 'the key is empty');
  assert.equal(cleared.undo.label, 'Key 2 cleared');

  const back = deck.undo();
  assert.equal(back.slots[1], 'boom');
  done();
});

test('a board brought over gives the old pages back', () => {
  const { deck, done } = open();
  deck.changePage({ type: 'rename', index: 0, name: 'Main' });
  deck.setControl('key', 0, 'mine');

  const imported = deck.setPages([{ name: 'ENCOUNTER', keys: ['c4'] }]);
  assert.equal(imported.pages.length, 1);
  assert.equal(imported.pages[0].name, 'ENCOUNTER');
  assert.equal(imported.undo.label, 'Board brought over');

  const back = deck.undo();
  assert.equal(back.pages[0].name, 'Main');
  assert.equal(back.pages[0].keys[0], 'mine');
  done();
});

test('ten changes undo in the right order, and the eleventh does nothing', () => {
  const { deck, done } = open();
  for (let step = 1; step <= 11; step += 1) {
    deck.changePage({ type: 'rename', index: 0, name: `N${step}` });
  }
  // The oldest change fell off the list, so the walk stops at N1.
  for (let step = 10; step >= 1; step -= 1) {
    assert.equal(deck.undo().pages[0].name, `N${step}`);
  }
  const extra = deck.undo();
  assert.equal(extra.pages[0].name, 'N1', 'nothing left to undo');
  assert.equal(extra.undo, null);
  done();
});

test('undo with nothing to undo does nothing', () => {
  const { deck, done } = open();
  const before = deck.snapshot();
  const after = deck.undo();
  assert.equal(after.pages.length, before.pages.length);
  assert.equal(after.pages[0].name, before.pages[0].name);
  assert.equal(after.undo, null);
  assert.equal(after.redo, null);
  done();
});

test('a renamed page gets its old name back', () => {
  const { deck, done } = open();
  deck.changePage({ type: 'rename', index: 0, name: 'Taunts' });
  const wrong = deck.changePage({ type: 'rename', index: 0, name: 'Tanuts' });
  assert.equal(wrong.pages[0].name, 'Tanuts');
  assert.equal(wrong.undo.label, "Page 'Taunts' renamed to 'Tanuts'");

  assert.equal(deck.undo().pages[0].name, 'Taunts');
  done();
});

test('redo puts the undone change back', () => {
  const { deck, done } = open();
  deck.changePage({ type: 'add' });
  deck.changePage({ type: 'remove', index: 1 });
  deck.undo();
  assert.equal(deck.snapshot().pages.length, 2);

  const again = deck.redo();
  assert.equal(again.pages.length, 1, 'the page is gone again');
  assert.equal(again.redo, null, 'nothing left to redo');
  assert.equal(again.last.kind, 'redo');
  done();
});

test('a normal pick is not an undo step', () => {
  const { deck, done } = open();
  const picked = deck.setControl('key', 0, 'boom');
  assert.equal(picked.slots[0], 'boom');
  assert.equal(picked.undo, null, 'picking a sound is not something to undo');
  done();
});

test('the undo list never grows past ten', () => {
  const { deck, done } = open();
  for (let step = 1; step <= 11; step += 1) {
    deck.changePage({ type: 'rename', index: 0, name: `N${step}` });
  }
  assert.equal(deck.snapshot().undo.count, 10);
  done();
});
