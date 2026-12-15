// The mixer numbers of the audio engine, without a Web Audio context or a sound card.
import assert from 'node:assert/strict';
import test from 'node:test';
import { AudioEngine } from '../dist/renderer/audio.js';
import { defaultSettings } from '../dist/renderer/types.js';

const close = (actual, expected, epsilon = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} is not within ${epsilon} of ${expected}`);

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
