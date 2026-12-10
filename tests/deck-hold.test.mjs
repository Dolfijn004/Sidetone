// What a control on the deck does while it is held: it starts again and again
// without cutting the earlier copies, and a fresh press while the sound plays
// stops it. The player state is asked every time, so a finished beep is not
// taken for a stop.
import assert from 'node:assert/strict';
import test from 'node:test';

const { DeckHolds, DEFAULT_REPEAT_MS, MAX_REPEAT_MS, MIN_REPEAT_MS, clampRepeatMs } =
  await import('../dist/renderer/deck-hold.js');

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A player that only knows whether a sound has a voice right now. */
function fakePlayer() {
  const playing = new Set();
  const starts = [];
  const stops = [];
  const timers = new Set();
  const hooks = {
    isPlaying: (id) => playing.has(id),
    start: (id) => {
      starts.push(id);
      playing.add(id);
    },
    stop: (id) => {
      stops.push(id);
      playing.delete(id);
    },
    every: (callback, ms) => {
      const timer = setInterval(callback, ms);
      timers.add(timer);
      return timer;
    },
    cancel: (timer) => {
      clearInterval(timer);
      timers.delete(timer);
    },
  };
  return {
    hooks,
    starts,
    stops,
    playing,
    timers,
    /** The sound ran to its end, as a short beep does. */
    finish: (id) => playing.delete(id),
  };
}

test('a held control starts at once and then again on every beat', async () => {
  const player = fakePlayer();
  const holds = new DeckHolds(player.hooks, 80);

  const started = Date.now();
  assert.equal(holds.press('key-0', 'beep'), 'started');
  assert.equal(player.starts.length, 1, 'the first start is immediate');
  assert.ok(Date.now() - started < 50, 'no waiting before the first sound');

  await wait(340);
  assert.ok(player.starts.length >= 4, `repeats while held (saw ${player.starts.length})`);
  assert.ok(player.starts.every((id) => id === 'beep'));
  assert.equal(player.stops.length, 0, 'no copy is cut off');

  holds.release('key-0');
  const afterRelease = player.starts.length;
  await wait(200);
  assert.equal(player.starts.length, afterRelease, 'letting go stops the repeating at once');
  assert.deepEqual(holds.held(), []);
});

test('the beats land in the range a finger can use', async () => {
  const player = fakePlayer();
  const holds = new DeckHolds(player.hooks, DEFAULT_REPEAT_MS);
  assert.equal(holds.repeat, 150);

  holds.press('key-0', 'beep');
  await wait(620);
  holds.release('key-0');

  // One start at once, then one per 150 ms: about five in this window.
  assert.ok(player.starts.length >= 4 && player.starts.length <= 6, `saw ${player.starts.length} starts`);
});

test('a second press stops the sound instead of starting a copy', async () => {
  const player = fakePlayer();
  const holds = new DeckHolds(player.hooks, 80);

  holds.press('key-0', 'track');
  holds.release('key-0');
  await wait(30);

  const startedBefore = player.starts.length;
  const result = holds.press('key-0', 'track');
  assert.equal(result, 'stopped');
  assert.deepEqual(player.stops, ['track']);
  assert.equal(player.starts.length, startedBefore, 'no extra copy');
  assert.deepEqual(holds.held(), [], 'a stop does not start a hold');
});

test('a short beep that already finished starts again, it is not a stop', async () => {
  const player = fakePlayer();
  const holds = new DeckHolds(player.hooks, 150);

  holds.press('key-0', 'beep');
  holds.release('key-0');
  player.finish('beep');

  assert.equal(holds.press('key-0', 'beep'), 'started');
  assert.equal(player.stops.length, 0);
  holds.release('key-0');
});

test('a second report for the same hold is not a new press', () => {
  const player = fakePlayer();
  const holds = new DeckHolds(player.hooks, 150);
  assert.equal(holds.press('key-0', 'beep'), 'started');
  assert.equal(holds.press('key-0', 'beep'), 'ignored');
  assert.equal(player.starts.length, 1);
  assert.equal(player.stops.length, 0);
  holds.release('key-0');
});

test('every control keeps its own hold', async () => {
  const player = fakePlayer();
  const holds = new DeckHolds(player.hooks, 80);
  holds.press('key-0', 'one');
  holds.press('side-1', 'two');
  assert.deepEqual(holds.held().sort(), ['key-0', 'side-1']);

  holds.release('side-1');
  assert.deepEqual(holds.held(), ['key-0']);

  const counted = player.starts.length;
  await wait(120);
  assert.ok(player.starts.includes('one'), 'the key is still repeating');
  assert.equal(player.starts.filter((id) => id === 'two').length, 1, 'the side key stopped');
  assert.ok(player.starts.length > counted);
  holds.clear();
  assert.deepEqual(holds.held(), []);
});

test('the tempo from the file is kept in a usable range', () => {
  const player = fakePlayer();
  assert.equal(clampRepeatMs(150), 150);
  assert.equal(clampRepeatMs(40), MIN_REPEAT_MS);
  assert.equal(clampRepeatMs(5000), MAX_REPEAT_MS);
  assert.equal(clampRepeatMs('nonsense'), DEFAULT_REPEAT_MS);
  assert.equal(clampRepeatMs(undefined), DEFAULT_REPEAT_MS);

  const holds = new DeckHolds(player.hooks, 20);
  assert.equal(holds.repeat, MIN_REPEAT_MS);
  holds.setRepeatMs(240);
  assert.equal(holds.repeat, 240);
  holds.setRepeatMs(9000);
  assert.equal(holds.repeat, MAX_REPEAT_MS);
});
