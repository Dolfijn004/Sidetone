// The undo list of the deck board: what a user can walk back, in which order,
// and how many steps are kept. No Electron and no file: plain boards in two lists.
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  UNDO_LIMIT,
  emptyHistory,
  historyInfo,
  redoStep,
  remember,
  undoStep,
} from '../dist/electron/deck-history.js';

/** A board is only stored and handed back, so a small stand-in is enough. */
const board = (name) => ({ pages: [{ name, keys: [] }] });

test('a remembered board comes back with its label', () => {
  const one = remember(emptyHistory(), "Page 'Taunts' deleted", board('Main'));
  const step = undoStep(one, board('Other'));
  assert.ok(step, 'there is a step back');
  assert.equal(step.label, "Page 'Taunts' deleted");
  assert.equal(step.state.pages[0].name, 'Main', 'the board from before the change');
  assert.equal(step.history.past.length, 0);
  assert.equal(step.history.future.length, 1);
  assert.equal(
    step.history.future[0].state.pages[0].name,
    'Other',
    'redo keeps the board that was taken away',
  );
});

test('undo and redo on an empty history do nothing', () => {
  assert.equal(undoStep(emptyHistory(), board('Main')), null);
  assert.equal(redoStep(emptyHistory(), board('Main')), null);
});

test('two undos walk back in the right order', () => {
  let history = emptyHistory();
  history = remember(history, 'first', board('A'));
  history = remember(history, 'second', board('B'));
  const back = undoStep(history, board('C'));
  assert.equal(back.state.pages[0].name, 'B');
  const further = undoStep(back.history, back.state);
  assert.equal(further.state.pages[0].name, 'A');
  assert.equal(further.label, 'first');
  assert.equal(further.history.past.length, 0);
  assert.equal(further.history.future.length, 2);
});

test('redo puts the undone board back', () => {
  const one = remember(emptyHistory(), 'first', board('A'));
  const back = undoStep(one, board('B'));
  const again = redoStep(back.history, back.state);
  assert.ok(again, 'there is a step forward');
  assert.equal(again.state.pages[0].name, 'B');
  assert.equal(again.history.last.kind, 'redo');
  assert.equal(again.history.past.length, 1);
  assert.equal(again.history.future.length, 0);
});

test('a new change after an undo clears the redo list', () => {
  const one = remember(emptyHistory(), 'first', board('A'));
  const back = undoStep(one, board('B'));
  assert.equal(back.history.future.length, 1);
  const fresh = remember(back.history, 'second', board('C'));
  assert.equal(fresh.future.length, 0);
  assert.equal(historyInfo(fresh).redo, null);
});

test('eleven changes keep the ten newest', () => {
  let history = emptyHistory();
  for (let index = 1; index <= 11; index += 1) {
    history = remember(history, `change ${index}`, board(`B${index}`));
  }
  assert.equal(history.past.length, UNDO_LIMIT);
  assert.equal(history.past[0].label, 'change 2', 'the oldest change is gone');
  assert.equal(history.past[UNDO_LIMIT - 1].label, 'change 11');
});

test('the history it is given is never changed', () => {
  const start = emptyHistory();
  const one = remember(start, 'first', board('A'));
  assert.equal(start.past.length, 0, 'remember leaves the old list alone');
  assert.equal(start.last, null);
  const before = JSON.stringify(one);
  undoStep(one, board('B'));
  redoStep(one, board('B'));
  assert.equal(JSON.stringify(one), before, 'undo and redo leave the old list alone');
});

test('the info names the next undo and the next redo', () => {
  let history = remember(emptyHistory(), 'first', board('A'));
  history = remember(history, 'second', board('B'));
  const info = historyInfo(history);
  assert.equal(info.undo.label, 'second');
  assert.equal(info.undo.count, 2);
  assert.equal(info.redo, null);
  const back = undoStep(history, board('C'));
  const after = historyInfo(back.history);
  assert.equal(after.undo.label, 'first');
  assert.equal(after.undo.count, 1);
  assert.equal(after.redo.label, 'second');
  assert.equal(after.redo.count, 1);
});

test('the last thing that happened is named, and its number always goes up', () => {
  const history = remember(emptyHistory(), 'first', board('A'));
  assert.equal(history.last.kind, 'change');
  const back = undoStep(history, board('B'));
  assert.equal(back.history.last.kind, 'undo');
  assert.ok(back.history.last.seq > history.last.seq, 'an undo is a new event');
  const again = redoStep(back.history, back.state);
  assert.equal(again.history.last.kind, 'redo');
  assert.ok(again.history.last.seq > back.history.last.seq, 'a redo is a new event');
});
