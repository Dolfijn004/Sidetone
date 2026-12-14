// The navigation bar: three fixed jobs on every page, in the same places, on
// every deck. The bar never costs a screen key where a sound still needs one.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { navKeyCount, navJobAt, navPlan } = require('../dist/electron/deck-nav.js');
const {
  actionForInput,
  addPage,
  defaultDeckState,
  navigate,
  normalizeDeckState,
  setControlSound,
} = require('../dist/electron/deck-actions.js');

const jobs = (plan) => plan.keys.map((key) => `${key.kind}-${key.index}:${key.job}`);

test('a deck with side keys puts the bar on them and keeps every screen key', () => {
  const plan = navPlan({ displays: 6, side: 3 });
  assert.deepEqual(jobs(plan), ['side-0:prev', 'side-1:back', 'side-2:next']);
  assert.equal(plan.soundKeys, 6, 'not one screen key is spent');
  assert.equal(navJobAt(plan, 'side', 1), 'back');
  assert.equal(navJobAt(plan, 'key', 0), null);
});

test('a wide deck without side keys puts the bar at the end of the last row', () => {
  const plan = navPlan({ displays: 15, side: 0 });
  assert.deepEqual(jobs(plan), ['key-12:prev', 'key-13:back', 'key-14:next']);
  assert.equal(plan.soundKeys, 12);
  assert.equal(navJobAt(plan, 'key', 11), null, 'the key before the bar is still a sound');
});

test('a small deck spends fewer keys on the bar', () => {
  assert.equal(navKeyCount(15), 3);
  assert.equal(navKeyCount(12), 3);
  assert.equal(navKeyCount(8), 2);
  assert.equal(navKeyCount(6), 2);
  assert.equal(navKeyCount(3), 1);
  assert.equal(navKeyCount(0), 0);

  const eight = navPlan({ displays: 8, side: 0 });
  assert.deepEqual(jobs(eight), ['key-6:prev', 'key-7:next'], 'two keys, not three');
  assert.equal(eight.soundKeys, 6);

  const six = navPlan({ displays: 6, side: 0 });
  assert.deepEqual(jobs(six), ['key-4:prev', 'key-5:next']);
  assert.equal(six.soundKeys, 4, 'four keys still take a sound');

  assert.equal(navPlan({ displays: 0, side: 0 }).keys.length, 0, 'a deck without a screen has no bar');
  assert.equal(navPlan({ displays: 3, side: 0 }).soundKeys, 2, 'the smallest deck keeps two for sounds');
});

test('the bar follows the model, never a name', () => {
  // A model that does not exist still gets a sensible bar.
  const wide = navPlan({ displays: 24, side: 0 });
  assert.deepEqual(jobs(wide), ['key-21:prev', 'key-22:back', 'key-23:next']);
  assert.equal(wide.soundKeys, 21);

  // The same counts always give the same bar, whatever the deck is called.
  assert.deepEqual(navPlan({ displays: 15, side: 0 }), navPlan({ displays: 15, side: 0 }));
  // Negative or broken numbers do not break it.
  assert.equal(navPlan({ displays: -4, side: 0 }).keys.length, 0);
  assert.equal(navPlan({ displays: 6, side: 0 }).soundKeys, 4);
});

test('a press on the bar is a navigation press, not a sound', () => {
  let state = normalizeDeckState({ enabled: true });
  // Even a value on a bar key is not played: the bar owns that place.
  state = setControlSound(state, 'key', 12, 'should-not-play');
  const counts = { keys: 15, side: 0, encoders: 0 };
  assert.deepEqual(actionForInput({ type: 'key', index: 12, down: true }, state, counts), {
    type: 'nav',
    job: 'prev',
  });
  assert.equal(actionForInput({ type: 'key', index: 12, down: false }, state, counts), null);
  assert.deepEqual(actionForInput({ type: 'key', index: 13, down: true }, state, counts), {
    type: 'nav',
    job: 'back',
  });
  assert.deepEqual(actionForInput({ type: 'key', index: 14, down: true }, state, counts), {
    type: 'nav',
    job: 'next',
  });
  // A sound key below the bar still plays.
  state = setControlSound(state, 'key', 0, 'clap');
  assert.deepEqual(actionForInput({ type: 'key', index: 0, down: true }, state, counts), {
    type: 'press',
    control: 'key-0',
    soundId: 'clap',
  });
});

test('the bar on the side keys is next, back and next', () => {
  const state = normalizeDeckState({ enabled: true });
  const counts = { keys: 6, side: 3, encoders: 3 };
  assert.deepEqual(actionForInput({ type: 'key', index: 6, down: true }, state, counts), {
    type: 'nav',
    job: 'prev',
  });
  assert.deepEqual(actionForInput({ type: 'key', index: 7, down: true }, state, counts), {
    type: 'nav',
    job: 'back',
  });
  assert.deepEqual(actionForInput({ type: 'key', index: 8, down: true }, state, counts), {
    type: 'nav',
    job: 'next',
  });
});

test('next and previous turn a page, and back goes home or stops every sound', () => {
  let state = defaultDeckState();
  state = addPage(state);
  state = addPage(state);
  assert.equal(state.page, 2);

  let outcome = navigate(state, 'next');
  assert.equal(outcome.state.page, 0, 'after the last page comes the first');
  assert.equal(outcome.stopAll, false);

  state = { ...state, page: 1 };
  outcome = navigate(state, 'prev');
  assert.equal(outcome.state.page, 0);

  state = { ...state, page: 2 };
  outcome = navigate(state, 'back');
  assert.equal(outcome.state.page, 0, 'back goes to the first page');
  assert.equal(outcome.stopAll, false, 'nothing is stopped on the way there');

  outcome = navigate(outcome.state, 'back');
  assert.equal(outcome.state.page, 0);
  assert.equal(outcome.stopAll, true, 'on the first page back stops every sound');
});
