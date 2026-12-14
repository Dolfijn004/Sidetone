// The Deck page is an editor: a pick from the menu of a key has to land on that
// key, survive a restart and a profile, and leave the automatic navigation bar
// with no work that a hand-placed key already does.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { createDeck } = require('../dist/electron/deck.js');

/** The MK.2 as Windows lists it: a keyboard page, a mouse page and the vendor page. */
const MK2 = [
  {
    vendorId: 0x0fd9,
    productId: 0x0080,
    usagePage: 0x0001,
    usage: 0x0006,
    interface: 0,
    path: 'fake-mk2-keyboard',
    product: 'Stream Deck MK.2',
  },
  {
    vendorId: 0x0fd9,
    productId: 0x0080,
    usagePage: 0xff00,
    usage: 0x0001,
    interface: 2,
    path: 'fake-mk2-vendor',
    serialNumber: 'AL39K1A01234',
    product: 'Stream Deck MK.2',
    manufacturer: 'Elgato',
  },
];

/** A deck that writes into an array; a menu pick never touches it, but the layer wants one. */
function fakeDeck(interfaces) {
  const handle = {
    write(data) {
      return data.length;
    },
    sendFeatureReport(data) {
      return data.length;
    },
    getFeatureReport(reportId) {
      return Buffer.alloc(32, reportId);
    },
    close() {},
    on() {},
    removeAllListeners() {},
  };
  return {
    devices: () => interfaces,
    HID: function FakeHid() {
      return handle;
    },
  };
}

/** One controller on a temporary data folder; `again` opens a second one on the same folder. */
function setup({ interfaces = MK2, root = null } = {}) {
  const folder = root ?? fs.mkdtempSync(path.join(os.tmpdir(), 'sidetone-editor-'));
  const open = () => {
    const deck = createDeck({
      userData: folder,
      appVersion: '1.0.17-test',
      log: () => {},
      onState: () => {},
      onAction: () => {},
      hid: fakeDeck(interfaces),
      vendorRunning: () => false,
    });
    // The model is known once the deck is open, and the bar follows the model.
    deck.setEnabled(true);
    return deck;
  };
  const controller = open();
  return {
    controller,
    root: folder,
    again: open,
    done: () => fs.rmSync(folder, { recursive: true, force: true }),
  };
}

test('a sound picked for a key lands on the key that is on the deck', () => {
  const { controller, done } = setup();
  controller.setControl('key', 3, 'airhorn');
  const snapshot = controller.snapshot();
  assert.equal(snapshot.slots[3], 'airhorn', 'the menu pick is what the deck shows');
  assert.deepEqual([...snapshot.slots].filter(Boolean), ['airhorn'], 'and only that key changed');
  done();
});

test('a folder picked for a key is written as a folder, not as a sound', () => {
  const { controller, done } = setup();
  const added = controller.changeFolder({ type: 'add', name: 'Taunts' });
  const folder = added.folders.at(-1);
  assert.ok(folder, 'the folder exists');

  controller.setControl('key', 5, `folder:${folder.id}`);
  const snapshot = controller.snapshot();
  assert.equal(snapshot.slots[5], `folder:${folder.id}`, 'the key opens the folder');
  assert.equal(snapshot.folders.find((entry) => entry.id === folder.id)?.name, 'Taunts');
  done();
});

test('Page on placed by hand on the last key takes that job away from the bar', () => {
  const { controller, done } = setup();
  const before = controller.snapshot();
  assert.deepEqual(
    before.nav.map((key) => [key.job, key.kind, key.index]),
    [
      ['prev', 'key', 12],
      ['back', 'key', 13],
      ['next', 'key', 14],
    ],
    'the fifteen-key deck starts with the bar on its last three keys',
  );

  controller.setControl('key', 14, 'nav:next');
  const snapshot = controller.snapshot();
  assert.equal(snapshot.slots[14], 'nav:next', 'the chosen key does the job');
  assert.ok(!snapshot.nav.some((key) => key.job === 'next'), 'the bar gives next up');
  assert.ok(
    !snapshot.nav.some((key) => key.kind === 'key' && key.index === 14),
    'nothing else sits on that key, so one press never does two things',
  );
  assert.deepEqual(
    snapshot.nav.map((key) => [key.job, key.index]),
    [
      ['prev', 12],
      ['back', 13],
    ],
    'the other two keep their place',
  );
  done();
});

test('with Page on placed by hand, the key it was on takes a sound again', () => {
  const { controller, done } = setup();
  assert.equal(controller.snapshot().soundKeys, 12);
  controller.setControl('key', 14, 'nav:next');
  assert.equal(controller.snapshot().soundKeys, 13, 'the bar freed one key');
  done();
});

test('emptying a hand-placed navigation key brings the automatic one back', () => {
  const { controller, done } = setup();
  controller.setControl('key', 14, 'nav:next');
  controller.setControl('key', 14, '');
  const snapshot = controller.snapshot();
  assert.equal(snapshot.slots[14], '', 'the key holds nothing');
  assert.ok(snapshot.nav.some((key) => key.job === 'next'), 'the bar has next again');
  assert.equal(controller.snapshot().soundKeys, 12);
  done();
});

test('a hand-placed navigation key is still there after a restart', () => {
  const { controller, again, done } = setup();
  controller.setControl('key', 14, 'nav:next');
  controller.shutdown();

  const fresh = again();
  const snapshot = fresh.snapshot();
  assert.equal(snapshot.slots[14], 'nav:next', 'the deck did not forget the pick');
  assert.ok(!snapshot.nav.some((key) => key.job === 'next'), 'and neither did the bar');
  fresh.shutdown();
  done();
});

test('a profile carries the hand-placed navigation key', () => {
  const { controller, again, done } = setup();
  controller.setControl('key', 14, 'nav:next');
  controller.setControl('key', 0, 'airhorn');
  const profile = controller.profile();
  controller.shutdown();

  const fresh = again();
  const snapshot = fresh.setProfile(profile);
  assert.equal(snapshot.slots[14], 'nav:next', 'Page on came with the profile');
  assert.equal(snapshot.slots[0], 'airhorn', 'and the sound on its key too');
  assert.ok(!snapshot.nav.some((key) => key.job === 'next'), 'the bar stays out of the way');
  fresh.shutdown();
  done();
});

test('a key inside a folder cannot take a navigation job', () => {
  const { controller, done } = setup();
  const added = controller.changeFolder({ type: 'add', name: 'Taunts' });
  const folder = added.folders.at(-1);
  controller.changeFolder({ type: 'open', id: folder.id });

  const before = controller.snapshot();
  controller.setControl('key', 0, 'nav:back');
  const after = controller.snapshot();
  assert.deepEqual(after.slots, before.slots, 'the key on the deck did not change');
  const sounds = after.folders.find((entry) => entry.id === folder.id)?.sounds ?? [];
  assert.equal(sounds[0] ?? '', '', 'a folder holds sounds only');
  done();
});

// ------------------------------------------------------------- the page itself
// The menu is drawn by the built page; these checks read what it was built from.

const page = readFileSync(new URL('../dist/renderer/deck.js', import.meta.url), 'utf8');

test('the built page draws the menu with the app classes', () => {
  for (const part of ['deckMenu', 'deckMenuGroup', 'deckMenuItem', 'deckMenuItemOn', 'deckMenuTick']) {
    assert.ok(page.includes(part), `${part} is in the built page`);
  }
  assert.ok(page.includes("setAttribute('role', 'menu')"), 'the menu says what it is');
  assert.ok(page.includes("setAttribute('role', 'menuitemradio')"), 'and so does every choice');
});

test('the built page opens the menu from the mouse, a right click and the keyboard', () => {
  assert.match(page, /node\.addEventListener\('click'/, 'a click opens it');
  assert.match(page, /node\.addEventListener\('contextmenu'/, 'a right click opens it');
  assert.match(page, /event\.preventDefault\(\);\s*openMenu\(view\);/, 'and a touch tap is a click');
  assert.ok(page.includes('aria-haspopup'), 'the key says it opens a menu');
});

test('the built page closes the menu with Escape and a click outside', () => {
  assert.match(page, /event\.key === 'Escape'/, 'Escape closes it');
  assert.ok(page.includes("document.addEventListener('pointerdown', outsideClick, true)"), 'a click outside is watched');
  assert.ok(page.includes('menu.contains(target)'), 'a click inside it is not');
  assert.ok(page.includes('view?.node.focus()'), 'and the key gets the focus back');
});

test('the built page walks the menu with the arrow keys and applies with Enter', () => {
  assert.ok(page.includes('stepMenu(menuIndex, menuChoices.length, asked)'), 'the arrows use the menu step');
  assert.match(page, /event\.key === 'Enter'/, 'Enter applies');
  assert.ok(page.includes('const choice = menuChoices[menuIndex]'), 'the marked choice is the one that runs');
  assert.ok(page.includes('applyPick(choice)'), 'and it is applied at once');
  assert.ok(page.includes('search.focus()'), 'the find field keeps the keyboard, so typing works at once');
});

test('the built page keeps one step back and sends the value the key had before', () => {
  assert.ok(page.includes('deckUndo'), 'the card head has an undo button');
  assert.ok(page.includes('setDeckControl(last.kind, last.index, last.value)'), 'undo puts the old value back');
  assert.ok(page.includes('Put ${tile.label} back to'), 'and says what it will put back');
});
