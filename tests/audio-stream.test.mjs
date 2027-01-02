// Long sounds stream through a media element instead of decoding into one huge buffer.
import assert from 'node:assert/strict';
import test from 'node:test';
import { AudioEngine, LONG_SOUND_SECONDS } from '../dist/renderer/audio.js';

function fakeTimers() {
  let next = 1;
  const timeouts = new Map();
  const intervals = new Map();
  return {
    timeouts,
    intervals,
    api: {
      setTimeout(fn, ms) {
        const id = next++;
        timeouts.set(id, { fn, ms });
        return id;
      },
      clearTimeout(id) {
        timeouts.delete(id);
      },
      setInterval(fn, ms) {
        const id = next++;
        intervals.set(id, { fn, ms });
        return id;
      },
      clearInterval(id) {
        intervals.delete(id);
      },
    },
    runDue(maxMs = 0) {
      for (const [id, timer] of [...timeouts]) {
        if (timer.ms <= maxMs && timeouts.has(id)) {
          timeouts.delete(id);
          timer.fn();
        }
      }
    },
    tickIntervals() {
      for (const [id, timer] of [...intervals]) {
        if (intervals.has(id)) timer.fn();
      }
    },
  };
}

class FakeAudio {
  constructor() {
    this.listeners = new Map();
    this._src = '';
    this.paused = true;
    this.duration = Number.NaN;
    this.currentTime = 0;
    this.ended = false;
    this.playbackRate = 1;
    this.preservesPitch = true;
    this.pauseCalls = 0;
    this.loadCalls = 0;
  }
  addEventListener(type, fn) {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }
  removeEventListener(type, fn) {
    const list = this.listeners.get(type) ?? [];
    this.listeners.set(
      type,
      list.filter((entry) => entry !== fn),
    );
  }
  emit(type) {
    for (const fn of [...(this.listeners.get(type) ?? [])]) fn();
  }
  get src() {
    return this._src;
  }
  set src(value) {
    this._src = value;
    this.duration = 120;
    window.setTimeout(() => this.emit('loadedmetadata'), 0);
  }
  removeAttribute(name) {
    if (name === 'src') this._src = '';
  }
  load() {
    this.loadCalls += 1;
  }
  async play() {
    this.paused = false;
    return undefined;
  }
  pause() {
    this.paused = true;
    this.pauseCalls += 1;
  }
}

function streamHarness() {
  const timers = fakeTimers();
  globalThis.window = timers.api;
  const audios = [];
  globalThis.Audio = class extends FakeAudio {
    constructor() {
      super();
      audios.push(this);
    }
  };
  const gains = [];
  const nodes = [];
  const param = () => ({
    value: 0,
    events: [],
    setValueAtTime(value, time) {
      this.events.push(['set', value, time]);
    },
    linearRampToValueAtTime(value, time) {
      this.events.push(['ramp', value, time]);
    },
    cancelScheduledValues(time) {
      this.events.push(['cancel', time]);
    },
    setTargetAtTime(value, time, constant) {
      this.events.push(['target', value, time, constant]);
    },
  });
  const ctx = {
    currentTime: 0,
    state: 'running',
    createMediaElementSource(audio) {
      const node = {
        audio,
        connected: [],
        connect(next) {
          this.connected.push(next);
          return next;
        },
        disconnect() {
          this.disconnected = true;
        },
      };
      nodes.push(node);
      return node;
    },
    createGain() {
      const gain = {
        gain: param(),
        connect(next) {
          return next;
        },
        disconnect() {
          this.disconnected = true;
        },
      };
      gains.push(gain);
      return gain;
    },
    createBufferSource() {
      throw new Error('a long sound must not create a buffer source');
    },
    decodeAudioData: async () => {
      throw new Error('a long sound must not be decoded');
    },
  };
  const engine = new AudioEngine(async () => {
    throw new Error('a long sound must not be read into the renderer');
  });
  engine.board = ctx;
  engine.soundBus = { name: 'soundBus' };
  engine.monitor = ctx;
  engine.previewBus = { name: 'previewBus' };
  engine.resume = async () => {};
  const voices = [];
  engine.onVoices = (count) => voices.push(count);
  return { engine, ctx, timers, audios, gains, nodes, voices };
}

const longSound = (overrides = {}) => ({
  id: 'long',
  name: 'Long',
  file: 'long.mp3',
  duration: 120,
  volume: 1,
  speed: 1,
  normalize: false,
  fadeIn: 0,
  fadeOut: 0,
  loop: false,
  trimStart: 0,
  trimEnd: 1,
  ...overrides,
});

async function settle(promise, timers) {
  let done = false;
  let value;
  let failure = null;
  promise.then(
    (result) => {
      done = true;
      value = result;
    },
    (error) => {
      done = true;
      failure = error;
    },
  );
  for (let i = 0; i < 30 && !done; i += 1) {
    timers.runDue(0);
    await Promise.resolve();
    await Promise.resolve();
  }
  if (failure) throw failure;
  return value;
}

test('a long sound streams to both outputs without decoding or reading its bytes', async () => {
  const h = streamHarness();
  assert.ok(LONG_SOUND_SECONDS > 0);
  const started = await settle(h.engine.play(longSound(), 'both'), h.timers);
  assert.equal(started, true);
  assert.equal(h.audios.length, 2, 'one media element per output');
  assert.equal(h.audios[0].src, 'app://soundboard/audio/long.mp3');
  assert.equal(h.audios[0].preservesPitch, false, 'speed changes pitch like the buffer path');
  assert.equal(h.audios[0].paused, false);
  assert.equal(h.nodes.length, 2);
  assert.equal(h.gains[0].connected, undefined);
  assert.ok(h.engine.isPlaying('long'), 'the pads see it as playing');
  assert.equal(h.engine.buffers.size, 0, 'nothing is pinned in the decoded buffer cache');
  assert.ok(
    h.gains[0].gain.events.some((event) => event[0] === 'set' && event[1] === 1 && event[2] === 0),
    'the level is set on the audio clock',
  );

  h.engine.stop('long');
  assert.ok(
    h.gains[0].gain.events.some((event) => event[0] === 'target'),
    'stopping fades the voice out',
  );
  assert.equal(h.nodes[0].disconnected, undefined, 'the stream keeps fading for a moment');
  h.timers.runDue(300);
  assert.equal(h.audios[0].paused, true);
  assert.equal(h.audios[0].src, '', 'the source is released after the fade');
  assert.equal(h.audios[0].loadCalls, 1, 'the element drops its decoder buffers');
  assert.equal(h.nodes[0].disconnected, true);
  assert.equal(h.engine.isPlaying('long'), false);
});

test('a long preview streams in the monitor only and reports its position', async () => {
  const h = streamHarness();
  const ok = await settle(h.engine.preview(longSound(), { from: 0.2 }), h.timers);
  assert.equal(ok, true);
  assert.equal(h.audios.length, 1, 'the preview creates one monitor stream');
  assert.equal(h.engine.isPreviewing(), true);
  assert.ok(Math.abs(h.engine.previewFraction() - 0.2) < 1e-6);
  h.ctx.currentTime = 6;
  assert.ok(Math.abs(h.engine.previewFraction() - 0.25) < 1e-6);

  h.engine.updatePreview(longSound({ speed: 2 }));
  assert.equal(h.audios[0].playbackRate, 2, 'speed updates the media element in place');
  h.ctx.currentTime = 9;
  assert.ok(Math.abs(h.engine.previewFraction() - 0.3) < 1e-6, 'one wall second at 2x advances two source seconds');

  h.engine.stopPreview();
  assert.equal(h.engine.isPreviewing(), false);
  h.timers.runDue(300);
  assert.equal(h.audios[0].paused, true);
  assert.equal(h.audios[0].src, '', 'the preview stream is released');
});

test('a trimmed long stream starts and stops inside the trim range', async () => {
  const h = streamHarness();
  const started = await settle(h.engine.play(longSound({ trimStart: 0.5, trimEnd: 0.75 }), 'board'), h.timers);
  assert.equal(started, true);
  assert.equal(h.audios[0].currentTime, 60, 'starts at the trim start');
  h.ctx.currentTime = 1;
  assert.equal(h.nodes.length, 1);
  const endTimer = [...h.timers.timeouts.values()].find((timer) => timer.ms > 1000);
  assert.ok(endTimer, 'a timer ends the voice at the trim end');
  assert.ok(Math.abs(endTimer.ms - (30 * 1000 + 90)) < 60);
  h.audios[0].currentTime = 89.999;
  h.timers.tickIntervals();
  assert.equal(h.audios[0].paused, true, 'reaching the trim end releases the stream');
});

test('a looping long stream jumps back to the trim start and keeps playing', async () => {
  const h = streamHarness();
  const endTimers = () => [...h.timers.timeouts.values()].filter((timer) => timer.ms > 1000);
  await settle(h.engine.play(longSound({ trimStart: 0.5, trimEnd: 0.6, loop: true }), 'board'), h.timers);
  assert.equal(endTimers().length, 0, 'a loop has no end timer');
  h.audios[0].currentTime = 72.5;
  h.timers.tickIntervals();
  assert.equal(h.audios[0].currentTime, 60, 'the loop wraps inside the trim range');
  h.timers.runDue(Number.POSITIVE_INFINITY);
  assert.equal(h.engine.isPlaying('long'), true, 'the voice is still alive after the loop wraps');
  assert.equal(h.audios[0].paused, false);
  assert.equal(endTimers().length, 0, 'no end timer is pending');
});

test('a looping long preview without maxSeconds keeps playing after the loop wraps', async () => {
  const h = streamHarness();
  const endTimers = () => [...h.timers.timeouts.values()].filter((timer) => timer.ms > 1000);
  const ok = await settle(h.engine.preview(longSound({ trimStart: 0.5, trimEnd: 0.6 }), { loop: true }), h.timers);
  assert.equal(ok, true);
  assert.equal(endTimers().length, 0, 'a looping preview has no end timer');
  h.audios[0].currentTime = 72.5;
  h.timers.tickIntervals();
  assert.equal(h.audios[0].currentTime, 60, 'the loop wraps inside the trim range');
  h.timers.runDue(Number.POSITIVE_INFINITY);
  assert.equal(h.engine.isPreviewing(), true, 'the preview is still alive after the loop wraps');
  assert.equal(h.audios[0].paused, false);
  assert.equal(endTimers().length, 0, 'no end timer is pending');
  h.engine.stopPreview();
  h.timers.runDue(300);
  assert.equal(h.engine.isPreviewing(), false);
});

test('a looping long preview with maxSeconds still ends on time', async () => {
  const h = streamHarness();
  const ok = await settle(h.engine.preview(longSound({ trimStart: 0.5, trimEnd: 0.6 }), { loop: true, maxSeconds: 0.5 }), h.timers);
  assert.equal(ok, true);
  const endTimer = [...h.timers.timeouts.values()].find((timer) => timer.ms > 100);
  assert.ok(endTimer, 'maxSeconds still ends a looping preview');
  assert.ok(Math.abs(endTimer.ms - (500 + 90)) < 60);
  h.timers.runDue(600);
  assert.equal(h.engine.isPreviewing(), false);
  assert.equal(h.audios[0].paused, true);
});

test('normalizing without a loudness measurement keeps the decoded path', () => {
  const h = streamHarness();
  assert.equal(h.engine.shouldStream(longSound({ normalize: true }), { normalize: true, loudnessGain: undefined }), false);
  assert.equal(h.engine.shouldStream(longSound({ normalize: true }), { normalize: true, loudnessGain: 1.5 }), true);
  assert.equal(h.engine.shouldStream(longSound({ duration: 30 }), { normalize: false }), false, 'short sounds stay cached');
});
