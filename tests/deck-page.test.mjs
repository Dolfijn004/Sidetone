// The Deck page: the markup that holds it, and the page itself at work.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { AJAZZ, MINI, SOUNDS, byClass, byClassOne, findAll, findOne, openDeck } from './fixtures/deck-dom.mjs';

const read = (name) => readFileSync(new URL(`../dist/renderer/${name}`, import.meta.url), 'utf8');

test('the built sidebar carries a Deck item between Sounds and Audio routing', () => {
  const html = read('index.html');
  const sounds = html.indexOf('id="navSounds"');
  const deck = html.indexOf('id="navDeck"');
  const routing = html.indexOf('id="navRouting"');
  assert.ok(sounds > 0, 'Sounds is there');
  assert.ok(deck > sounds && deck < routing, 'Deck sits right after Sounds');
  assert.match(html, /<small class="navSub" id="deckNavState">/, 'the item shows its state');
});

test('the built app has the deck view the item opens', () => {
  const html = read('index.html');
  assert.match(html, /<section class="view deckView" id="deckView" hidden>/);
  assert.match(html, /<div class="deckPage" id="deckPage"><\/div>/, 'the page has a mount point');
  assert.match(html, /id="deckPillText"/, 'the header shows the deck state');
  assert.doesNotMatch(html, /id="deckCard"/, 'the old Settings card is gone');
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const tileOf = (root, control) =>
  findOne(root, (node) => node.dataset?.control === control && node.classList?.contains('deckTile'));
const menuOf = (dom) => byClassOne(dom.body, 'deckMenu');
const menuButton = (menu, label) =>
  findAll(menu, (node) => node.classList?.contains('deckMenuItem')).find(
    (button) => findOne(button, (child) => child.classList?.contains('deckMenuLabel'))?.textContent === label,
  );

test('the page draws the keys, side keys and encoders of the model', async () => {
  const { root } = await openDeck({ board: AJAZZ, sounds: SOUNDS });
  const grid = byClassOne(root, 'deckMapKeys');
  const side = byClassOne(root, 'deckMapSide');
  const dials = byClassOne(root, 'deckMapEncoders');
  assert.equal(grid.children.length, 6, 'six screen keys in the grid');
  assert.equal(side.children.length, 3, 'three plain side keys');
  assert.equal(dials.children.length, 3, 'three encoder presses');
  assert.deepEqual(
    grid.children.map((tile) => tile.dataset.control),
    ['key-0', 'key-1', 'key-2', 'key-3', 'key-4', 'key-5'],
  );
  assert.equal(side.children[0].dataset.control, 'side-0');
  assert.equal(dials.children[2].dataset.control, 'encoder-2');
  const name = findOne(tileOf(root, 'key-0'), (node) => node.classList?.contains('deckTileName'));
  assert.equal(name.textContent, 'Air horn', 'a key shows the sound it carries');
});

test('an empty key picture says EMPTY', async () => {
  const { dom } = await openDeck({ board: AJAZZ, sounds: SOUNDS });
  assert.ok(dom.drawCalls.includes('EMPTY'), 'the deck picture draws its empty placeholder');
});

test('a pick in the key menu writes the assignment and a key can be cleared', async () => {
  const { root, calls, document } = await openDeck({ board: AJAZZ, sounds: SOUNDS });
  const tile = tileOf(root, 'key-0');
  tile.dispatch('click');
  const menu = menuOf(document);
  assert.ok(menu, 'the click opens the menu of the key');
  menuButton(menu, 'Bruh').dispatch('click');
  await settle();
  assert.deepEqual(calls.setDeckControl.at(-1), ['key', 0, 's2'], 'the pick is saved on that key');

  const clear = byClassOne(tile, 'deckTileClear');
  assert.equal(clear.title, 'Remove this assignment');
  clear.dispatch('click');
  await settle();
  assert.deepEqual(calls.setDeckControl.at(-1), ['key', 0, ''], 'a key can be cleared');
  assert.equal(menuOf(document), null, 'clearing does not open the menu');
});

test('the menu has a find field, typing narrows it, and the path says where the deck is', async () => {
  const { root, document } = await openDeck({ board: AJAZZ, sounds: SOUNDS });
  const path = byClassOne(root, 'deckPath');
  assert.equal(path.textContent, 'Main · on the deck now');

  tileOf(root, 'key-3').dispatch('click');
  const menu = menuOf(document);
  const search = byClassOne(menu, 'deckMenuSearch');
  assert.equal(search.placeholder, 'Find a sound, folder or job');
  assert.equal(document.activeElement, search, 'the find field has the keyboard at once');
  const headSub = byClassOne(menu, 'deckMenuHeadSub');
  assert.equal(headSub.textContent, 'Main · empty');

  search.value = 'bruh';
  search.dispatch('input');
  const labels = findAll(menu, (node) => node.classList?.contains('deckMenuLabel')).map(
    (node) => node.textContent,
  );
  assert.deepEqual(labels, ['Bruh'], 'typing narrows the menu to the match');
});

test('a page with more sounds than the deck has keys names the keys that cannot be reached', async () => {
  const board = {
    ...AJAZZ,
    pages: [{ name: 'Main', keys: ['s1', 's2', 's3', '', '', '', 's7'] }],
  };
  const { root } = await openDeck({ board, sounds: SOUNDS });
  const fit = byClassOne(root, 'deckFit');
  assert.equal(fit.hidden, false, 'the page says so');
  assert.ok(fit.textContent.includes('cannot be reached from this deck'));
  assert.ok(fit.textContent.includes('1 key'), `names the lost key: ${fit.textContent}`);
});

test('the page copies a deck report and says when a deck is not supported', async () => {
  const { root, calls, toasts, panel } = await openDeck({
    board: AJAZZ,
    sounds: SOUNDS,
    api: { copyDeckReport: async () => 'report text' },
  });
  const report = findOne(root, (node) => node.getAttribute('aria-label') === 'Copy deck report');
  assert.ok(report, 'the copy report button is on the page');
  report.dispatch('click');
  await settle();
  assert.equal(calls.copyDeckReport.length, 1, 'the page asks the main process for the report');
  assert.ok(toasts.at(-1).message.includes('Deck report copied'));

  panel.applyState({ ...AJAZZ, status: 'unsupported', message: 'unknown deck' });
  assert.equal(byClassOne(root, 'deckState').textContent, 'Not supported', 'an unknown deck has its own state');
  const hint = findOne(root, (node) =>
    node.textContent.startsWith('A deck that is not recognised is named here.'),
  );
  assert.equal(hint.hidden, false, 'the report hint is visible for a broken deck');
});

test('the page explains the held-control rule in Dutch with the tempo of the deck', async () => {
  const { root } = await openDeck({ board: { ...AJAZZ, repeatMs: 220 }, sounds: SOUNDS });
  const rule = byClassOne(root, 'deckRule');
  assert.ok(rule.textContent.includes('Vasthouden herhaalt'), 'the rule is on the page');
  assert.ok(rule.textContent.includes('220 ms opnieuw'), 'it names the tempo from deck.json');
  assert.ok(rule.textContent.includes('stopt het geluid'), 'it says the second press stops the sound');
});

test('the page turns, adds and removes pages, and the wheel turns the chips', async () => {
  const board = {
    ...AJAZZ,
    pages: [
      { name: 'Main', keys: ['s1', 's2', '', '', '', ''] },
      { name: 'Taunts', keys: ['', '', '', '', '', ''] },
    ],
  };
  const { root, calls } = await openDeck({ board, sounds: SOUNDS });
  const chips = byClass(root, 'deckPageChip');
  assert.deepEqual(chips.map((chip) => chip.textContent), ['Main', 'Taunts']);
  assert.equal(chips[0].classList.contains('deckPageChipOn'), true, 'the current page is marked');

  const [prev, next] = byClass(root, 'deckPageStep');
  next.dispatch('click');
  assert.deepEqual(calls.setDeckPage.at(-1), [{ type: 'turn', delta: 1 }], 'next turns forward');
  prev.dispatch('click');
  assert.deepEqual(calls.setDeckPage.at(-1), [{ type: 'turn', delta: -1 }], 'back turns backward');
  byClassOne(root, 'deckAddPage').dispatch('click');
  assert.deepEqual(calls.setDeckPage.at(-1), [{ type: 'add' }], 'a page can be added');
  byClassOne(root, 'deckRemovePage').dispatch('click');
  assert.deepEqual(calls.setDeckPage.at(-1), [{ type: 'remove', index: 0 }], 'a page can be removed');

  const tabs = byClassOne(root, 'deckPageChips');
  tabs.dispatch('wheel', { deltaY: 40, deltaX: 0 });
  assert.deepEqual(calls.setDeckPage.at(-1), [{ type: 'turn', delta: 1 }], 'the wheel turns the page');
  const note = findOne(root, (node) =>
    node.className === 'deckTrayNote' && node.textContent.startsWith('Fixed on the deck'),
  );
  assert.ok(note, 'the page says the deck has its own navigation');
});

test('the page shows the navigation bar and a click sends the same press as the deck', async () => {
  const { root, calls } = await openDeck({ board: AJAZZ, sounds: SOUNDS });
  const keys = byClass(root, 'deckNavKey');
  assert.deepEqual(keys.map((key) => key.dataset.nav), ['prev', 'back', 'next']);
  keys[2].dispatch('click');
  assert.deepEqual(calls.setDeckPage.at(-1), [{ type: 'nav', job: 'next' }], 'the click sends a nav press');

  const sideBack = tileOf(root, 'side-1');
  assert.equal(sideBack.classList.contains('deckTileNav'), true, 'the bar is drawn on the deck');
  const sideName = findOne(sideBack, (node) => node.classList?.contains('deckTileName'));
  assert.equal(sideName.textContent, 'Back');
});

test('the folders tray adds and deletes folders and says the sounds stay', async () => {
  const board = {
    ...AJAZZ,
    folders: [{ id: 'f1', name: 'Taunts', sounds: ['s1'] }],
    slots: ['folder:f1', 's2', '', '', '', ''],
  };
  const { root, calls, toasts } = await openDeck({ board, sounds: SOUNDS });
  const folderNew = byClassOne(root, 'deckFolderNew');
  assert.equal(folderNew.textContent, '+ New folder');
  folderNew.dispatch('click');
  assert.deepEqual(calls.setDeckFolder.at(-1), [{ type: 'add', name: '' }], 'a folder can be made here');

  const del = byClassOne(root, 'deckFolderDelete');
  del.dispatch('click');
  assert.deepEqual(calls.setDeckFolder.at(-1), [{ type: 'remove', id: 'f1' }], 'a folder can be deleted here');
  assert.ok(toasts.at(-1).message.includes('Its sounds stay in the library'));

  const folderTile = tileOf(root, 'key-0');
  assert.equal(folderTile.classList.contains('deckTileFolder'), true, 'the key that holds a folder is drawn');
});

test('the page can bring the Stream Dock board over and names a missing clip', async () => {
  const { root, calls, toasts } = await openDeck({
    board: AJAZZ,
    sounds: SOUNDS,
    api: {
      importStreamDockBoard: async () => ({
        ok: true,
        sounds: 2,
        pages: 1,
        message: 'Added 2 sounds from the Stream Dock board.',
        missing: ['clip.mp3'],
      }),
    },
  });
  const button = findOne(
    root,
    (node) => node.getAttribute('aria-label') === 'Bring over the Stream Dock board',
  );
  assert.ok(button, 'the button is on the page');
  button.dispatch('click');
  await settle();
  await settle();
  assert.equal(calls.importStreamDockBoard.length, 1, 'the page asks the main process');
  assert.ok(toasts.some((toast) => toast.message.includes('Added 2 sounds')));
  assert.ok(toasts.some((toast) => toast.message.includes('No file on this PC for: clip.mp3')));
});

// ---------------------------------------------------------------- undo line
// The line at the bottom of the page and the keys that drive undo.

test('a change shows the line with Undo and a button that closes it', async () => {
  const { root, calls } = await openDeck({
    board: { ...MINI, last: { label: "Page 'Taunts' deleted", kind: 'change', seq: 1 } },
    sounds: SOUNDS,
  });
  const line = byClassOne(root, 'deckUndoBar');
  assert.ok(line, 'the undo line is on the page');
  assert.equal(line.hidden, false, 'it is visible');
  const text = line.children.find((child) => child.className === 'deckUndoText');
  assert.equal(text.textContent, "Page 'Taunts' deleted · Undo");
  const [undoGo, redoGo] = line.children.filter((child) => child.className.includes('deckUndoGo'));
  assert.equal(undoGo.hidden, false, 'Undo is offered');
  assert.equal(redoGo.hidden, true, 'Redo is not');
  assert.ok(root.classList.contains('deckUndoOpen'), 'the page made room for the line');

  undoGo.dispatch('click');
  redoGo.dispatch('click');
  await settle();
  assert.equal(calls.undoDeck.length, 1, 'Undo asks the main process for an undo');
  assert.equal(calls.redoDeck.length, 1, 'Redo asks the main process for a redo');

  const close = line.children.find((child) => child.className === 'deckUndoClose');
  close.dispatch('click');
  assert.equal(line.hidden, true, 'the close button puts the line away');
  assert.equal(root.classList.contains('deckUndoOpen'), false);
});

test('an undo shows the line with Redo', async () => {
  const { root, panel } = await openDeck({
    board: { ...MINI, last: { label: "Page 'Taunts' deleted", kind: 'change', seq: 1 } },
    sounds: SOUNDS,
  });
  panel.applyState({
    ...MINI,
    last: { label: "Page 'Taunts' deleted", kind: 'undo', seq: 2 },
  });
  const line = byClassOne(root, 'deckUndoBar');
  const text = line.children.find((child) => child.className === 'deckUndoText');
  assert.ok(text.textContent.startsWith('Undone:'), `the line says what came back: ${text.textContent}`);
  const [undoGo, redoGo] = line.children.filter((child) => child.className.includes('deckUndoGo'));
  assert.equal(undoGo.hidden, true, 'Undo is not offered twice');
  assert.equal(redoGo.hidden, false, 'Redo is offered');
});

test('the line goes away by itself after eight seconds', async () => {
  const { root, dom } = await openDeck({
    board: { ...MINI, last: { label: "Page 'Taunts' deleted", kind: 'change', seq: 1 } },
    sounds: SOUNDS,
  });
  const line = byClassOne(root, 'deckUndoBar');
  const hide = dom.timers.filter((timer) => timer.ms === 8000).pop();
  assert.ok(hide, 'the page set a timer for the line');
  hide.callback();
  assert.equal(line.hidden, true, 'the line is gone');
  assert.equal(root.classList.contains('deckUndoOpen'), false, 'and the page has its room back');
});

test('Escape closes the line without undoing', async () => {
  const { root, calls, window } = await openDeck({
    board: { ...MINI, last: { label: "Page 'Taunts' deleted", kind: 'change', seq: 1 } },
    sounds: SOUNDS,
  });
  window.dispatch('keydown', { key: 'Escape' });
  assert.equal(byClassOne(root, 'deckUndoBar').hidden, true, 'the line is gone');
  assert.equal(calls.undoDeck, undefined, 'nothing was undone');
});

test('Ctrl+Z asks for an undo and Ctrl+Shift+Z for a redo', async () => {
  const { window, calls } = await openDeck({
    board: { ...MINI, last: { label: "Page 'Taunts' deleted", kind: 'change', seq: 1 } },
    sounds: SOUNDS,
  });
  window.dispatch('keydown', { key: 'z', ctrlKey: true });
  await settle();
  assert.equal(calls.undoDeck.length, 1, 'Ctrl+Z undoes');
  window.dispatch('keydown', { key: 'z', ctrlKey: true, shiftKey: true });
  await settle();
  assert.equal(calls.redoDeck.length, 1, 'Ctrl+Shift+Z redoes');
});

test('Ctrl+Z inside a name field is left to the field', async () => {
  const { window, calls } = await openDeck({
    board: { ...MINI, last: { label: "Page 'Taunts' deleted", kind: 'change', seq: 1 } },
    sounds: SOUNDS,
  });
  window.dispatch('keydown', { key: 'z', ctrlKey: true, target: { tagName: 'INPUT' } });
  await settle();
  assert.equal(calls.undoDeck, undefined, 'the field keeps its own undo');
});

test('a pick offers one step back with the value the key had before', async () => {
  const { root, calls, toasts, document } = await openDeck({ board: AJAZZ, sounds: SOUNDS });
  tileOf(root, 'key-0').dispatch('click');
  menuButton(menuOf(document), 'Bruh').dispatch('click');
  await settle();
  const undoOne = byClassOne(root, 'deckUndoBtn');
  assert.equal(undoOne.hidden, false, 'the card head offers an undo');
  assert.equal(undoOne.title, 'Put Key 1 back to Air horn', 'it says what it will put back');
  undoOne.dispatch('click');
  await settle();
  assert.deepEqual(calls.setDeckControl.at(-1), ['key', 0, 's1'], 'it puts the old value back');
  assert.ok(toasts.at(-1).message.includes('Key 1 is back to Air horn'));
});

test('a pick while the deck is off keeps its one-step undo', async () => {
  const off = { ...AJAZZ, enabled: false };
  const { root, document } = await openDeck({ board: off, sounds: SOUNDS });
  tileOf(root, 'key-0').dispatch('click');
  menuButton(menuOf(document), 'Bruh').dispatch('click');
  await settle();
  const undoOne = byClassOne(root, 'deckUndoBtn');
  assert.equal(undoOne.hidden, false, 'the one-step undo survives the snapshot of the pick');
  assert.equal(undoOne.title, 'Put Key 1 back to Air horn');
});

test('off snapshots after a change leave the undo line in place', async () => {
  const off = {
    ...AJAZZ,
    enabled: false,
    last: { label: "Page 'Taunts' deleted", kind: 'change', seq: 1 },
  };
  const { root, panel } = await openDeck({ board: off, sounds: SOUNDS });
  const line = byClassOne(root, 'deckUndoBar');
  assert.equal(line.hidden, false, 'the line is there');
  panel.applyState({ ...off, message: 'still off' });
  assert.equal(line.hidden, false, 'a routine off snapshot does not clear the line');
});

test('turning the deck off clears the one-step undo once', async () => {
  const { root, panel, document } = await openDeck({ board: AJAZZ, sounds: SOUNDS });
  tileOf(root, 'key-0').dispatch('click');
  menuButton(menuOf(document), 'Bruh').dispatch('click');
  await settle();
  const undoOne = byClassOne(root, 'deckUndoBtn');
  assert.equal(undoOne.hidden, false);
  panel.applyState({ ...AJAZZ, enabled: false });
  assert.equal(undoOne.hidden, true, 'switching off drops the per-session undo');
});

const deckWithVolume = async (start = 0.8) => {
  let sendAction = null;
  const volumes = { sounds: start, master: 1 };
  const setCalls = [];
  const deck = await openDeck({
    board: AJAZZ,
    sounds: SOUNDS,
    api: { onDeckAction: (cb) => (sendAction = cb) },
    context: {
      volume: (target) => volumes[target],
      setVolume: (target, value) => {
        volumes[target] = value;
        setCalls.push([target, value]);
      },
    },
  });
  return { ...deck, volumes, setCalls, sendAction: (action) => sendAction(action) };
};

test('deck mute gives the old volume back when the deck switches off', async () => {
  const { panel, volumes, sendAction } = await deckWithVolume();
  sendAction({ type: 'mute', target: 'sounds' });
  assert.equal(volumes.sounds, 0, 'mute sets the bus to zero');
  panel.applyState({ ...AJAZZ, enabled: false });
  assert.equal(volumes.sounds, 0.8, 'switching off restores the remembered volume');
});

test('deck mute gives the old volume back after a reconnect', async () => {
  const { panel, volumes, sendAction } = await deckWithVolume();
  sendAction({ type: 'mute', target: 'sounds' });
  assert.equal(volumes.sounds, 0, 'mute sets the bus to zero');
  panel.applyState({ ...AJAZZ, status: 'missing', message: 'gone' });
  assert.equal(volumes.sounds, 0, 'the mute stays while the deck is away');
  panel.applyState(AJAZZ);
  assert.equal(volumes.sounds, 0.8, 'the reconnect restores the remembered volume');
});

test('an external volume change to zero while muted clears the deck mute memory', async () => {
  const { panel, volumes, sendAction, setCalls } = await deckWithVolume();
  sendAction({ type: 'mute', target: 'sounds' });
  assert.equal(volumes.sounds, 0);
  panel.externalVolume('sounds');
  setCalls.length = 0;
  panel.applyState({ ...AJAZZ, enabled: false });
  assert.equal(volumes.sounds, 0, 'the deck does not bring back the old 0.8 after an external zero');
  assert.equal(setCalls.length, 0, 'no volume write is needed');
});

test('destroy clears the page and ignores later deck events', async () => {
  let sendState = null;
  let sendAction = null;
  const board = {
    ...AJAZZ,
    last: { label: "Page 'Taunts' deleted", kind: 'change', seq: 1 },
  };
  const { root, panel, window, calls } = await openDeck({
    board,
    sounds: SOUNDS,
    api: {
      onDeckState: (cb) => (sendState = cb),
      onDeckAction: (cb) => (sendAction = cb),
    },
  });
  const line = byClassOne(root, 'deckUndoBar');
  assert.equal(line.hidden, false);
  panel.destroy();
  assert.equal(line.hidden, true, 'destroy hides the undo line');
  sendState({ ...board, last: { label: 'Late change', kind: 'change', seq: 2 } });
  sendAction({ type: 'stopAll' });
  window.dispatch('keydown', { key: 'z', ctrlKey: true });
  await settle();
  assert.equal(line.hidden, true, 'late snapshots are ignored after destroy');
  assert.equal(calls.undoDeck, undefined, 'the window key listener is gone');
});
