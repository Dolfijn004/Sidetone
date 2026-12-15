// Navigation placed by hand: a user can put the page before, the page after or
// back on any screen key. The automatic bar steps aside for a job that is
// already there, so no job sits on two keys and no press does two things.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { navJobOf, navPlan, navRef, withoutJobs } = require('../dist/electron/deck-nav.js');
const {
  actionForInput,
  addFolder,
  controlSound,
  keyValue,
  manualNavKeys,
  navPlanFor,
  normalizeDeckState,
  openFolder,
  setControlSound,
} = require('../dist/electron/deck-actions.js');

/** `key-12:prev` per key of a plan, for a readable failure. */
const bar = (plan) => plan.keys.map((key) => `${key.kind}-${key.index}:${key.job}`);
/** A board with one page that holds exactly these keys. */
const stateWith = (keys) =>
  normalizeDeckState({ enabled: true, pages: [{ name: 'Page 1', keys }] });
/** An Elgato MK.2: fifteen screen keys and no side keys. */
const MK2 = { displays: 15, side: 0 };
const MK2_COUNTS = { keys: 15, side: 0, encoders: 0 };

test('a key value can ask for a navigation job', () => {
  assert.equal(navRef('next'), 'nav:next');
  assert.equal(navJobOf('nav:next'), 'next');
  assert.equal(navJobOf('nav:prev'), 'prev');
  assert.equal(navJobOf('nav:back'), 'back');
  assert.equal(navJobOf('nav:jump'), null, 'an unknown job is not a navigation key');
  assert.equal(navJobOf('clap'), null, 'a sound id stays a sound');
  assert.equal(navJobOf('folder:one'), null, 'a folder stays a folder');
  assert.equal(navJobOf(''), null);
  assert.equal(navJobOf(undefined), null);
});

test('a job lands on the key the user picks, and that key is not a sound', () => {
  let state = stateWith(['clap']);
  state = setControlSound(state, 'key', 14, 'nav:next');
  assert.equal(keyValue(state, 14), 'nav:next');
  assert.equal(controlSound(state, 'key', 14), '', 'a navigation key never plays a sound');
  assert.deepEqual(manualNavKeys(state), [{ job: 'next', index: 14 }]);
  assert.equal(keyValue(state, 0), 'clap', 'the other keys did not move');
});

test('page on at the bottom-right key takes that job out of the automatic bar', () => {
  const auto = navPlan(MK2);
  assert.deepEqual(bar(auto), ['key-12:prev', 'key-13:back', 'key-14:next']);
  assert.equal(auto.soundKeys, 12);

  const state = setControlSound(stateWith([]), 'key', 14, 'nav:next');
  const plan = navPlanFor(state, MK2);
  assert.deepEqual(bar(plan), ['key-12:prev', 'key-13:back'], 'the automatic next steps aside');
  assert.equal(
    plan.keys.some((key) => key.job === 'next'),
    false,
    'there is no second next',
  );
  assert.equal(plan.soundKeys, 13, 'the key the bar gave up can hold a sound again');
});

test('a job placed higher up leaves the rest of the bar in its places', () => {
  const state = setControlSound(stateWith([]), 'key', 3, 'nav:next');
  const plan = navPlanFor(state, MK2);
  assert.deepEqual(bar(plan), ['key-12:prev', 'key-13:back'], 'the other jobs do not move');
  assert.equal(plan.soundKeys, 13);
});

test('the same job sits on one key of a page', () => {
  let state = setControlSound(stateWith([]), 'key', 10, 'nav:next');
  state = setControlSound(state, 'key', 2, 'nav:next');
  assert.equal(keyValue(state, 10), '', 'the key that had it is free again');
  assert.equal(keyValue(state, 2), 'nav:next');
  assert.deepEqual(manualNavKeys(state), [{ job: 'next', index: 2 }]);
});

test('an empty key brings the automatic bar back', () => {
  let state = setControlSound(stateWith([]), 'key', 14, 'nav:next');
  assert.deepEqual(bar(navPlanFor(state, MK2)), ['key-12:prev', 'key-13:back']);
  state = setControlSound(state, 'key', 14, '');
  assert.deepEqual(bar(navPlanFor(state, MK2)), ['key-12:prev', 'key-13:back', 'key-14:next']);
  assert.equal(navPlanFor(state, MK2).soundKeys, 12, 'and the bar costs a key again');
});

test('a small deck keeps a sound place when the bar job moves', () => {
  const small = { displays: 5, side: 0 };
  assert.deepEqual(bar(navPlan(small)), ['key-4:next'], 'one key, as before');
  const state = setControlSound(stateWith([]), 'key', 1, 'nav:next');
  const plan = navPlanFor(state, small);
  assert.deepEqual(bar(plan), [], 'the automatic bar has nothing left to place');
  assert.equal(plan.soundKeys, 5, 'every key can take a sound now');
});

test('a deck too small for a bar still takes navigation keys by hand', () => {
  const tiny = { displays: 2, side: 0 };
  assert.deepEqual(bar(navPlan(tiny)), [], 'no automatic bar at all');
  const state = setControlSound(stateWith([]), 'key', 0, 'nav:back');
  const counts = { keys: 2, side: 0, encoders: 0 };
  assert.deepEqual(actionForInput({ type: 'key', index: 0, down: true }, state, counts), {
    type: 'nav',
    job: 'back',
  });
  assert.equal(actionForInput({ type: 'key', index: 0, down: false }, state, counts), null);
  assert.equal(
    actionForInput({ type: 'key', index: 1, down: true }, state, counts),
    null,
    'an empty key does nothing',
  );
});

test('inside a folder the bar is whole and a folder key never takes a nav job', () => {
  let state = setControlSound(stateWith([]), 'key', 14, 'nav:next');
  state = openFolder(addFolder(state, 'Taunts'), 'folder-1');
  const plan = navPlanFor(state, MK2);
  assert.deepEqual(
    bar(plan),
    ['key-12:prev', 'key-13:back', 'key-14:next'],
    'back can still close the folder',
  );
  const before = state;
  assert.equal(
    setControlSound(state, 'key', 0, 'nav:next'),
    before,
    'a folder holds sounds only',
  );
  assert.deepEqual(manualNavKeys(state), [], 'inside a folder nothing is placed by hand');
});

test('a side key and an encoder never take a navigation job', () => {
  const state = stateWith([]);
  assert.equal(setControlSound(state, 'side', 0, 'nav:next'), state, 'a side key has its own job');
  assert.equal(setControlSound(state, 'encoder', 0, 'nav:next'), state, 'so has an encoder');
});

test('a manual navigation key works from the deck, next to sounds', () => {
  const state = stateWith(['clap', '', '', 'nav:prev']);
  assert.deepEqual(actionForInput({ type: 'key', index: 3, down: true }, state, MK2_COUNTS), {
    type: 'nav',
    job: 'prev',
  });
  assert.equal(actionForInput({ type: 'key', index: 3, down: false }, state, MK2_COUNTS), null);
  assert.deepEqual(actionForInput({ type: 'key', index: 0, down: true }, state, MK2_COUNTS), {
    type: 'press',
    control: 'key-0',
    soundId: 'clap',
  });
  // The bar gives up the job it found by hand and keeps the other two.
  assert.equal(
    actionForInput({ type: 'key', index: 12, down: true }, state, MK2_COUNTS),
    null,
    'the key the bar gave up is free',
  );
  assert.deepEqual(actionForInput({ type: 'key', index: 13, down: true }, state, MK2_COUNTS), {
    type: 'nav',
    job: 'back',
  });
});

test('a state file keeps the jobs that were placed by hand', () => {
  const state = setControlSound(stateWith([]), 'key', 14, 'nav:next');
  const again = normalizeDeckState(JSON.parse(JSON.stringify(state)));
  assert.equal(again.pages[0].keys[14], 'nav:next');
  assert.deepEqual(bar(navPlanFor(again, MK2)), ['key-12:prev', 'key-13:back']);
});

test('withoutJobs keeps a bar that loses no job exactly as it was', () => {
  const plan = navPlan(MK2);
  assert.equal(withoutJobs(plan, []), plan, 'nothing to give up');
  const empty = navPlan({ displays: 2, side: 0 });
  assert.equal(withoutJobs(empty, ['next']), empty, 'a job the bar does not have changes nothing');
});
