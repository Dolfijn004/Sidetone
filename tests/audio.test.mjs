// The mixer numbers of the audio engine, without a Web Audio context or a sound card.
import assert from 'node:assert/strict';
import test from 'node:test';
import { AudioEngine } from '../dist/renderer/audio.js';
import { defaultSettings } from '../dist/renderer/types.js';

// stopAll schedules its voice cleanup through window; node has no window.
if (!globalThis.window) globalThis.window = { setTimeout: (fn) => setTimeout(fn, 0), clearTimeout };

const close = (actual, expected, epsilon = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} is not within ${epsilon} of ${expected}`);
const eventTime = (event) => (event[0] === 'cancel' ? event[1] : event[2]);

function engineWith(settings, { ducked = false } = {}) {
  const engine = new AudioEngine(async () => new ArrayBuffer(0));
  const node = () => ({ gain: { value: 0 } });
  engine.settings = settings;
  engine.soundBus = node();
  engine.micBus = node();
  engine.previewBus = node();
  engine.boardMaster = node();
  engine.monitorMaster = node();
  engine.ducked = ducked;
  return engine;
}

function duckEngine({ ducked = false, current = 1, settings = {} } = {}) {
  const engine = engineWith({ ...defaultSettings(), ...settings }, { ducked });
  const calls = [];
  engine.soundBus.gain.value = current;
  engine.soundBus.gain.setTargetAtTime = (target, time, constant) => {
    calls.push({ target, time, constant });
    engine.soundBus.gain.value = target;
  };
  const samples = new Float32Array(4);
  engine.analyserData = samples;
  engine.analyser = {
    getFloatTimeDomainData(data) {
      data.set(samples);
    },
  };
  engine.board = { currentTime: 1 };
  return {
    engine,
    calls,
    setDb(db) {
      samples.fill(Math.pow(10, db / 20));
    },
  };
}

test('the mixer levels follow the sound, mic and master volumes', () => {
  const settings = {
    ...defaultSettings(),
    soundsVolume: 0.8,
    micVolume: 0.3,
    masterVolume: 1.4,
    duckSounds: true,
    duckAmount: 0.65,
  };
  const engine = engineWith(settings);
  engine.applyLevels();
  assert.equal(engine.soundBus.gain.value, 0.8);
  assert.equal(engine.micBus.gain.value, 0.3);
  assert.equal(engine.previewBus.gain.value, 0.8, 'the monitor preview is not ducked');
  assert.equal(engine.boardMaster.gain.value, 1.4);
  assert.equal(engine.monitorMaster.gain.value, 1.4);
});

test('ducking lowers only the sound bus, by the amount and only when it is on', () => {
  const settings = {
    ...defaultSettings(),
    soundsVolume: 0.8,
    duckSounds: true,
    duckAmount: 0.65,
  };
  const engine = engineWith(settings, { ducked: true });
  engine.applyLevels();
  close(engine.soundBus.gain.value, 0.8 * (1 - 0.65));
  assert.equal(engine.previewBus.gain.value, 0.8, 'the preview stays at its own volume');

  settings.duckSounds = false;
  engine.applyLevels();
  assert.equal(engine.soundBus.gain.value, 0.8, 'ducking off keeps the sound at full level');

  settings.duckSounds = true;
  settings.duckAmount = 2;
  engine.applyLevels();
  assert.equal(engine.soundBus.gain.value, 0, 'the duck amount is capped at 1');

  settings.duckAmount = -1;
  engine.applyLevels();
  assert.equal(engine.soundBus.gain.value, 0.8, 'a negative duck amount ducks nothing');
});

test('setLevels keeps the new settings and applies them', () => {
  const engine = engineWith({ ...defaultSettings(), soundsVolume: 1, masterVolume: 1 });
  engine.setLevels({ ...defaultSettings(), soundsVolume: 0.5, masterVolume: 0.7 });
  assert.equal(engine.soundBus.gain.value, 0.5);
  assert.equal(engine.boardMaster.gain.value, 0.7);
});

test('the duck loop engages at the threshold, holds just below it, and releases 6 dB lower', () => {
  const { engine, calls, setDb } = duckEngine({
    settings: { duckThreshold: -30, duckAmount: 0.65, soundsVolume: 1 },
  });
  setDb(-20);
  engine.tickDuck();
  assert.equal(engine.ducked, true, 'a voice above the threshold ducks the sounds');
  close(calls.at(-1).target, 0.35);
  assert.equal(calls.at(-1).constant, 0.05, 'engaging is fast');

  setDb(-33);
  engine.tickDuck();
  assert.equal(engine.ducked, true, 'between the threshold and 6 dB below it stays ducked');
  assert.equal(calls.length, 1, 'the level is already on target, so no new ramp');

  setDb(-40);
  engine.tickDuck();
  assert.equal(engine.ducked, false, 'below the hysteresis line the sounds come back');
  assert.equal(calls.at(-1).target, 1);
  assert.equal(calls.at(-1).constant, 0.2, 'releasing is slower');

  setDb(-40);
  engine.tickDuck();
  assert.equal(calls.length, 2, 'nothing to ramp while already at full level');
});

test('the duck threshold and amount stay inside their usable range', () => {
  const low = duckEngine({ settings: { duckThreshold: -100 } });
  low.setDb(-70);
  low.engine.tickDuck();
  assert.equal(low.engine.ducked, false, 'the threshold never drops below -60 dB');
  low.setDb(-50);
  low.engine.tickDuck();
  assert.equal(low.engine.ducked, true);

  const high = duckEngine({ settings: { duckThreshold: 10 } });
  high.setDb(-25);
  high.engine.tickDuck();
  assert.equal(high.engine.ducked, false, 'the threshold never rises above -20 dB');
  high.setDb(-15);
  high.engine.tickDuck();
  assert.equal(high.engine.ducked, true);

  const heavy = duckEngine({
    settings: { duckThreshold: -30, duckAmount: 5, soundsVolume: 0.8 },
  });
  heavy.setDb(-20);
  heavy.engine.tickDuck();
  assert.equal(heavy.calls.at(-1).target, 0, 'a duck amount above 1 silences the sounds');

  const light = duckEngine({
    settings: { duckThreshold: -30, duckAmount: -2, soundsVolume: 0.8 },
  });
  light.setDb(-20);
  light.engine.tickDuck();
  assert.equal(light.calls.at(-1).target, 0.8, 'a negative duck amount changes nothing');
});

test('peak normalization lifts quiet clips, caps the boost and leaves silence alone', () => {
  const engine = new AudioEngine(async () => new ArrayBuffer(0));
  const buffer = (samples) => ({ numberOfChannels: 1, getChannelData: () => Float32Array.from(samples) });

  close(engine.normalizationGain(buffer([0.5, -0.5])), 1.9);
  assert.equal(engine.normalizationGain(buffer([0.1, 0])), 4, 'the boost is capped at 4x');
  assert.equal(engine.normalizationGain(buffer([1, -1])), 0.95, 'a full-scale clip is turned down');
  assert.equal(engine.normalizationGain(buffer([0, 0])), 1, 'silence is not boosted');
  assert.equal(engine.normalizationGain(buffer([0.00001, 0])), 1, 'near-silence is not boosted');
  const quiet = buffer([0.25]);
  close(engine.normalizationGain(quiet), 3.8);
  close(engine.normalizationGain(quiet), 3.8, 0, 'the peak is cached');
});

// ------------------------------------------------------------- preview channel

const previewTestSound = (overrides = {}) => ({
  id: 's1',
  name: 'Test',
  file: 'test.mp3',
  emoji: '🔊',
  color: '#7c5cff',
  volume: 1,
  output: 'both',
  playback: 'overlap',
  toggle: false,
  scene: '',
  hotkey: '',
  trimStart: 0,
  trimEnd: 1,
  loop: false,
  favorite: false,
  createdAt: 0,
  order: 0,
  duration: 10,
  plays: 0,
  speed: 1,
  normalize: false,
  fadeIn: 0,
  fadeOut: 0,
  ...overrides,
});

function previewHarness() {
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
  const sources = [];
  const gains = [];
  const bus = { name: 'previewBus' };
  const ctx = {
    currentTime: 0,
    state: 'running',
    createBufferSource() {
      const source = {
        buffer: null,
        playbackRate: { value: 1 },
        loop: false,
        loopStart: 0,
        loopEnd: 0,
        started: null,
        stopped: null,
        connected: [],
        connect(node) {
          this.connected.push(node);
          return node;
        },
        disconnect() {
          this.disconnected = true;
        },
        start(...args) {
          this.started = args;
        },
        stop(time) {
          this.stopped = time;
        },
      };
      sources.push(source);
      return source;
    },
    createGain() {
      const gain = {
        gain: param(),
        outputs: [],
        connect(node) {
          this.outputs.push(node);
          return node;
        },
        disconnect() {
          this.disconnected = true;
        },
      };
      gains.push(gain);
      return gain;
    },
  };
  const engine = new AudioEngine(async () => new ArrayBuffer(0));
  engine.monitor = ctx;
  engine.previewBus = bus;
  const kinds = [];
  const buffer = {
    duration: 10,
    numberOfChannels: 1,
    sampleRate: 1000,
    getChannelData: () => new Float32Array(1000),
  };
  engine.buffer = async (_sound, kind) => {
    kinds.push(kind);
    return buffer;
  };
  return { engine, ctx, bus, sources, gains, kinds, buffer };
}

test('a preview plays only in the monitor output and reports its position', async () => {
  const { engine, ctx, bus, sources, gains, kinds } = previewHarness();
  const ok = await engine.preview(previewTestSound(), { from: 0.2 });
  assert.equal(ok, true);
  assert.deepEqual(kinds, ['monitor'], 'the preview only reads the monitor buffer');
  assert.equal(engine.isPreviewing(), true);
  const [source] = sources;
  assert.deepEqual(source.started, [0, 2, 8], 'starts at the clicked point and ends at the trim end');
  assert.equal(source.connected[0], gains[0]);
  assert.equal(gains[0].outputs[0], bus, 'the gain goes to the preview bus only');
  close(engine.previewFraction(), 0.2);
  ctx.currentTime = 3;
  close(engine.previewFraction(), 0.5);
  ctx.currentTime = 9;
  assert.equal(engine.previewFraction(), null, 'past the trim end there is no position');
});

test('a preview start stays inside the trimmed range', async () => {
  const { engine, sources } = previewHarness();
  const range = { trimStart: 0.2, trimEnd: 0.6 };
  await engine.preview(previewTestSound(range), { from: 0.05 });
  assert.deepEqual(sources[0].started, [0, 2, 4], 'a click before the trim starts at the trim start');
  await engine.preview(previewTestSound(range), { from: 0.95 });
  close(sources[1].started[1], 5.98);
  close(sources[1].started[2], 0.02);
});

test('a looping preview wraps inside the trimmed region', async () => {
  const { engine, ctx, sources } = previewHarness();
  await engine.preview(previewTestSound({ trimStart: 0.25, trimEnd: 0.75, loop: true }));
  const [source] = sources;
  assert.equal(source.loop, true);
  assert.equal(source.loopStart, 2.5);
  assert.equal(source.loopEnd, 7.5);
  assert.deepEqual(source.started, [0, 2.5]);
  ctx.currentTime = 3;
  close(engine.previewFraction(), 0.55);
  ctx.currentTime = 7;
  close(engine.previewFraction(), 0.45, 1e-9);
});

test('updating volume changes the preview gain in place and keeps the playhead', async () => {
  const { engine, ctx, sources, gains } = previewHarness();
  await engine.preview(previewTestSound({ volume: 1 }), { from: 0.2 });
  const [source] = sources;
  const gain = gains[0];
  ctx.currentTime = 3;
  close(engine.previewFraction(), 0.5);

  assert.equal(engine.updatePreview(previewTestSound({ volume: 0.4 })), true);
  assert.equal(sources.length, 1, 'no new source is made');
  assert.equal(source.stopped, null, 'the playing source is not stopped');
  assert.equal(engine.isPreviewing(), true);
  close(engine.previewFraction(), 0.5);
  const events = gain.gain.events.filter((event) => eventTime(event) >= 3);
  assert.deepEqual(events.slice(0, 3), [
    ['cancel', 3],
    ['set', 1, 3],
    ['ramp', 0.4, 3.02],
  ], 'the gain starts at its current value and moves smoothly to the new volume');
  ctx.currentTime = 4;
  close(engine.previewFraction(), 0.6, 1e-9, 'the playhead keeps moving from the same position');
});

test('rapid preview updates hold the real gain when the browser supports cancelAndHoldAtTime', async () => {
  const { engine, ctx, sources, gains } = previewHarness();
  await engine.preview(previewTestSound({ volume: 1 }), { from: 0.2 });
  const [source] = sources;
  const gain = gains[0];
  gain.gain.cancelAndHoldAtTime = (time) => gain.gain.events.push(['hold', time]);
  ctx.currentTime = 3;
  gain.gain.events.length = 0;

  assert.equal(engine.updatePreview(previewTestSound({ volume: 0.4 })), true);
  assert.equal(sources.length, 1, 'no new source is made');
  assert.equal(source.stopped, null, 'the playing source is not stopped');
  assert.deepEqual(
    gain.gain.events,
    [
      ['hold', 3],
      ['ramp', 0.4, 3.02],
    ],
    'the held gain ramps to the new volume instead of jumping back to the old target',
  );

  ctx.currentTime = 3.016;
  gain.gain.events.length = 0;
  assert.equal(engine.updatePreview(previewTestSound({ volume: 0.2 })), true);
  assert.deepEqual(gain.gain.events, [
    ['hold', 3.016],
    ['ramp', 0.2, 3.036],
  ], 'a second update in the middle of the ramp holds again');
});

test('updating speed keeps the source and continues from the same position at the new rate', async () => {
  const { engine, ctx, sources } = previewHarness();
  await engine.preview(previewTestSound({ speed: 1 }), { from: 0.2 });
  const [source] = sources;
  ctx.currentTime = 2;
  close(engine.previewFraction(), 0.4);

  assert.equal(engine.updatePreview(previewTestSound({ speed: 2 })), true);
  assert.equal(sources.length, 1, 'no new source is made');
  assert.equal(source.stopped, null, 'the playing source is not stopped');
  assert.equal(source.playbackRate.value, 2);
  close(engine.previewFraction(), 0.4);
  ctx.currentTime = 3;
  close(engine.previewFraction(), 0.6, 1e-9, 'one wall second at 2x advances two source seconds');
});

test('updating loudness matching changes the preview gain in place', async () => {
  const { engine, ctx, sources, gains } = previewHarness();
  const measured = { lufs: -22, peak: 0.5 };
  await engine.preview(previewTestSound({ ...measured, normalize: true, volume: 1 }), { from: 0.2 });
  const gain = gains[0];
  const startLevel = gain.gain.events.find((event) => event[0] === 'set')[1];
  assert.ok(startLevel > 1, 'loudness matching adds gain');
  ctx.currentTime = 3;

  assert.equal(engine.updatePreview(previewTestSound({ ...measured, normalize: false, volume: 1 })), true);
  assert.equal(sources.length, 1, 'no new source is made');
  const events = gain.gain.events.filter((event) => eventTime(event) >= 3);
  assert.deepEqual(events.slice(0, 3), [
    ['cancel', 3],
    ['set', startLevel, 3],
    ['ramp', 1, 3.02],
  ]);
});

test('updating fades rewrites only the remaining preview envelope', async () => {
  const { engine, ctx, sources, gains } = previewHarness();
  await engine.preview(previewTestSound({ volume: 0.8 }), { from: 0.2 });
  const gain = gains[0];
  ctx.currentTime = 3;

  assert.equal(engine.updatePreview(previewTestSound({ volume: 0.8, fadeIn: 1000, fadeOut: 2000 })), true);
  assert.equal(sources.length, 1);
  const scheduled = gain.gain.events.filter((event) => eventTime(event) >= 3);
  assert.deepEqual(scheduled, [
    ['cancel', 3],
    ['set', 0.8, 3],
    ['ramp', 0.8, 3.02],
    ['set', 0.8, 6],
    ['ramp', 0.0001, 8],
  ], 'the fade-out lands at the trim end from the current position');

  ctx.currentTime = 7;
  gain.gain.events.length = 0;
  assert.equal(engine.updatePreview(previewTestSound({ volume: 0.5, fadeIn: 1000, fadeOut: 4000 })), true);
  const fadeOutEvents = gain.gain.events.filter((event) => eventTime(event) >= 7);
  assert.equal(fadeOutEvents[0][0], 'cancel');
  assert.ok(
    fadeOutEvents.some((event) => event[0] === 'ramp' && Math.abs(event[1] - 0.125) < 1e-9),
    'an active fade-out follows the new fade length and volume',
  );
  assert.ok(
    fadeOutEvents.some((event) => event[0] === 'ramp' && event[1] === 0.0001 && Math.abs(event[2] - 8) < 1e-9),
    'it still ends at the trim end',
  );
});

test('updating a looping preview keeps its loop position', async () => {
  const { engine, ctx, sources } = previewHarness();
  const looped = { trimStart: 0.25, trimEnd: 0.75, loop: true };
  await engine.preview(previewTestSound(looped), {});
  ctx.currentTime = 3;
  close(engine.previewFraction(), 0.55);

  assert.equal(engine.updatePreview(previewTestSound({ ...looped, speed: 2 })), true);
  assert.equal(sources.length, 1);
  close(engine.previewFraction(), 0.55);
  ctx.currentTime = 3.5;
  close(engine.previewFraction(), 0.65);
});

test('an update for another sound or without a preview is ignored', async () => {
  const { engine } = previewHarness();
  assert.equal(engine.updatePreview(previewTestSound()), false, 'nothing is playing');
  await engine.preview(previewTestSound(), {});
  assert.equal(engine.updatePreview(previewTestSound({ id: 'other' })), false, 'another sound does not touch this preview');
  engine.stopPreview();
  assert.equal(engine.updatePreview(previewTestSound()), false, 'a stopped preview is gone');
});

test('an automatic preview stops after its short limit', async () => {
  const { engine, ctx, sources } = previewHarness();
  await engine.preview(previewTestSound(), { maxSeconds: 2 });
  assert.equal(sources[0].stopped, 2);
  await engine.preview(previewTestSound({ trimEnd: 0.3 }), { maxSeconds: 4 });
  assert.equal(sources[1].stopped, 3, 'a limit longer than the clip stops at the trim end');
  ctx.currentTime = 5;
  await engine.preview(previewTestSound({ loop: true }), { maxSeconds: 1.5 });
  assert.equal(sources[2].stopped, 6.5, 'a looping preview obeys the limit from the current time');
});

test('stopPreview fades the preview out and cancels a pending start', async () => {
  const { engine, ctx, sources, gains } = previewHarness();
  await engine.preview(previewTestSound());
  ctx.currentTime = 1;
  engine.stopPreview();
  assert.equal(engine.isPreviewing(), false);
  assert.equal(engine.previewFraction(), null);
  close(sources[0].stopped, 1 + 0.12);
  assert.ok(
    gains[0].gain.events.some((event) => event[0] === 'target'),
    'the gain fades to silence',
  );

  const second = previewHarness();
  let release = null;
  second.engine.buffer = () =>
    new Promise((resolve) => {
      release = () => resolve(second.buffer);
    });
  const pending = second.engine.preview(previewTestSound());
  for (let i = 0; i < 5 && !release; i += 1) await Promise.resolve();
  assert.ok(release, 'the decoder is pending');
  second.engine.stopPreview();
  release();
  assert.equal(await pending, false);
  assert.equal(second.sources.length, 0, 'no source was created after the stop');
});

test('a second preview replaces the first and its end cannot clear the new one', async () => {
  const { engine, sources } = previewHarness();
  await engine.preview(previewTestSound());
  const first = sources[0];
  await engine.preview(previewTestSound({ trimStart: 0.5 }));
  assert.equal(sources.length, 2);
  assert.ok(first.stopped !== null, 'the old preview is stopped');
  assert.equal(engine.isPreviewing(), true);
  first.onended();
  assert.equal(engine.isPreviewing(), true, 'the old source ending does not clear the new preview');
  sources[1].onended();
  assert.equal(engine.isPreviewing(), false);
});

test('stopAll also stops the preview', async () => {
  const { engine } = previewHarness();
  await engine.preview(previewTestSound());
  await engine.stopAll();
  assert.equal(engine.isPreviewing(), false);
});

// -------------------------------------------------------------------- microphone

function micHarness() {
  const engine = new AudioEngine(async () => new ArrayBuffer(0));
  engine.settings = { ...defaultSettings(), duckSounds: false };
  const sink = { connect: () => sink };
  const analyser = { fftSize: 0, smoothingTimeConstant: 0, connect: () => sink, disconnect() {} };
  engine.board = {
    state: 'running',
    currentTime: 0,
    destination: {},
    createMediaStreamSource: () => ({ connect() {}, disconnect() {} }),
    createAnalyser: () => analyser,
    createGain: () => ({ gain: { value: 1 }, connect: () => sink, disconnect() {} }),
  };
  engine.micBus = { connect() {}, disconnect() {} };
  return engine;
}

function fakeMediaStream(label) {
  const track = {
    label,
    stopped: false,
    onended: null,
    stop() {
      this.stopped = true;
    },
  };
  return { tracks: [track], getTracks() { return this.tracks; }, getAudioTracks() { return this.tracks; } };
}

async function withUserMedia(getUserMedia, run) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    value: { mediaDevices: { getUserMedia } },
    configurable: true,
    writable: true,
  });
  try {
    return await run();
  } finally {
    if (original) Object.defineProperty(globalThis, 'navigator', original);
    else delete globalThis.navigator;
  }
}

test('a newer mic start supersedes a pending one and stops its stream', async () => {
  const pending = [];
  const getUserMedia = (constraints) =>
    new Promise((resolve) => pending.push({ constraints, resolve }));
  await withUserMedia(getUserMedia, async () => {
    const engine = micHarness();
    const first = engine.startMic('mic-a');
    const second = engine.startMic('mic-b');
    assert.equal(pending.length, 2, 'both requests wait for permission');
    const oldStream = fakeMediaStream('old');
    pending[0].resolve(oldStream);
    assert.equal(await first, 'superseded');
    assert.equal(oldStream.tracks[0].stopped, true, 'the superseded stream is stopped');
    assert.equal(engine.micRunning, false, 'no stream is kept for the superseded request');
    const newStream = fakeMediaStream('new');
    pending[1].resolve(newStream);
    assert.equal(await second, 'started');
    assert.equal(engine.micRunning, true);
    assert.equal(newStream.tracks[0].stopped, false);
    engine.stopMic();
    assert.equal(newStream.tracks[0].stopped, true);
    assert.equal(engine.micRunning, false);
  });
});

test('stopping the mic while it is starting leaves no live stream', async () => {
  let release = null;
  const getUserMedia = () =>
    new Promise((resolve) => {
      release = resolve;
    });
  await withUserMedia(getUserMedia, async () => {
    const engine = micHarness();
    const start = engine.startMic('mic-a');
    engine.stopMic();
    const stream = fakeMediaStream('late');
    release(stream);
    assert.equal(await start, 'superseded');
    assert.equal(stream.tracks[0].stopped, true);
    assert.equal(engine.micRunning, false);
  });
});
