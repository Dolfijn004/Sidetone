// The Deck page is an editor: a pick from the menu of a key has to land on that
// key, survive a restart and a profile, and leave the automatic navigation bar
// with no work that a hand-placed key already does.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import test from 'node:test';
import { AJAZZ, SOUNDS, byClass, byClassOne, findAll, findOne, openDeck } from './fixtures/deck-dom.mjs';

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
// The menu is drawn by the built page; these checks drive it like a user does.

const tileOf = (root, control) =>
  findOne(root, (node) => node.dataset?.control === control && node.classList?.contains('deckTile'));
const menuOf = (document) => byClassOne(document.body, 'deckMenu');
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

async function openPage(extra = {}) {
  return openDeck({ board: AJAZZ, sounds: SOUNDS, ...extra });
}

test('the page draws the menu with menu roles and marks the action of the key', async () => {
  const { root, document } = await openPage();
  tileOf(root, 'key-0').dispatch('click');
  const menu = menuOf(document);
  assert.equal(menu.getAttribute('role'), 'menu', 'the menu says what it is');
  assert.equal(menu.getAttribute('aria-label'), 'What Key 1 does');
  const items = findAll(menu, (node) => node.classList?.contains('deckMenuItem'));
  assert.ok(items.length > 0, 'the menu has choices');
  assert.ok(items.every((item) => item.getAttribute('role') === 'menuitemradio'), 'every choice says what it is');
  assert.ok(byClass(menu, 'deckMenuGroup').length > 0, 'the choices are grouped');
  assert.ok(byClass(menu, 'deckMenuTick').length > 0, 'each choice has a tick');
  const on = items.filter((item) => item.classList.contains('deckMenuItemOn'));
  assert.equal(on.length, 2, 'the key line and the sound on the key are marked');
  assert.ok(on.every((item) => item.getAttribute('aria-checked') === 'true'));
});

test('the page opens the menu from a click, a right click and the keyboard', async () => {
  const { root, document } = await openPage();
  const tile = tileOf(root, 'key-2');
  assert.equal(tile.getAttribute('aria-haspopup'), 'menu', 'the key says it opens a menu');
  assert.equal(tile.getAttribute('aria-expanded'), 'false');

  tile.dispatch('click');
  assert.ok(menuOf(document), 'a click opens the menu');
  assert.equal(tile.getAttribute('aria-expanded'), 'true');
  tile.dispatch('click');
  assert.equal(menuOf(document), null, 'a second click puts it away');

  const context = tile.dispatch('contextmenu');
  assert.equal(context.defaultPrevented, true, 'the right click is taken over');
  assert.ok(menuOf(document), 'a right click opens the same menu');
  tile.dispatch('click');

  tile.dispatch('keydown', { key: 'Enter' });
  assert.ok(menuOf(document), 'Enter opens the menu from the key');
});

test('the page closes the menu with Escape and a press outside, not a press inside', async () => {
  const { root, document } = await openPage();
  const tile = tileOf(root, 'key-2');
  tile.dispatch('click');
  const search = byClassOne(menuOf(document), 'deckMenuSearch');
  document.dispatch('keydown', { key: 'Escape', target: search });
  assert.equal(menuOf(document), null, 'Escape closes the menu');
  assert.equal(document.activeElement, tile, 'and the key gets the focus back');

  tile.dispatch('click');
  const inside = byClassOne(menuOf(document), 'deckMenuSearch');
  document.dispatch('pointerdown', { target: inside });
  assert.ok(menuOf(document), 'a press inside the menu keeps it open');
  document.dispatch('pointerdown', { target: root });
  assert.equal(menuOf(document), null, 'a press outside closes it');
});

test('scrolling inside the menu keeps it open, a scroll outside still closes it', async () => {
  const { root, document, window } = await openPage();
  const tile = tileOf(root, 'key-2');
  tile.dispatch('click');
  const menu = menuOf(document);
  const body = byClassOne(menu, 'deckMenuBody');
  const search = byClassOne(menu, 'deckMenuSearch');
  body.clientHeight = 200;

  body.scrollTop = 40;
  window.dispatch('scroll', { target: body });
  assert.equal(menuOf(document), menu, 'a wheel or scrollbar scroll inside the list keeps it open');

  document.dispatch('pointerdown', { target: body });
  assert.equal(menuOf(document), menu, 'a press on the scrollbar keeps it open');

  const before = body.scrollTop;
  document.dispatch('keydown', { key: 'PageDown', target: search });
  assert.ok(body.scrollTop > before, 'PageDown scrolls the list');
  document.dispatch('keydown', { key: 'PageUp', target: search });
  assert.equal(body.scrollTop, before, 'PageUp scrolls back');
  assert.equal(menuOf(document), menu, 'the keyboard scroll keeps it open');

  search.value = 'bruh';
  search.dispatch('input');
  assert.deepEqual(
    findAll(menu, (node) => node.classList?.contains('deckMenuLabel')).map((node) => node.textContent),
    ['Bruh'],
    'the find field still works',
  );

  window.dispatch('scroll', { target: root });
  assert.equal(menuOf(document), null, 'a scroll outside the menu closes it');
});

test('the page walks the menu with the arrow keys and applies the marked choice with Enter', async () => {
  const { root, document, calls } = await openPage();
  const tile = tileOf(root, 'key-2');
  tile.dispatch('click');
  const menu = menuOf(document);
  const search = byClassOne(menu, 'deckMenuSearch');
  assert.equal(document.activeElement, search, 'the find field keeps the keyboard, so typing works at once');

  const marked = () =>
    findAll(menu, (node) => node.classList?.contains('deckMenuItemFocus')).map(
      (node) => findOne(node, (child) => child.classList?.contains('deckMenuLabel'))?.textContent,
    );
  assert.deepEqual(marked(), ['Page back']);
  document.dispatch('keydown', { key: 'ArrowDown', target: search });
  assert.deepEqual(marked(), ['Back'], 'the arrow moves the mark one line down');
  document.dispatch('keydown', { key: 'Enter', target: search });
  await settle();
  assert.deepEqual(calls.setDeckControl.at(-1), ['key', 2, 'nav:back'], 'Enter applies the marked choice');
});
