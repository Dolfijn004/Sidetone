// Loudness and peak measurement without audio hardware: pure buffers in, numbers out.
import assert from 'node:assert/strict';
import test from 'node:test';
import { TARGET_LUFS, analyzeChannels, loudnessGain } from '../dist/renderer/loudness.js';

const close = (actual, expected, epsilon = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} is not within ${epsilon} of ${expected}`);

function sine(amplitude, seconds = 1, frequency = 1000, sampleRate = 48000) {
  const data = new Float32Array(Math.round(seconds * sampleRate));
  for (let i = 0; i < data.length; i += 1) {
    data[i] = amplitude * Math.sin((2 * Math.PI * frequency * i) / sampleRate);
  }
  return data;
}

test('a clip without samples or a sample rate has no loudness and no peak', () => {
  assert.equal(analyzeChannels([], 48000).lufs, Number.NaN);
  assert.equal(analyzeChannels([new Float32Array(4)], 0).lufs, Number.NaN);
  assert.deepEqual(analyzeChannels([new Float32Array(0)], 48000), { lufs: Number.NaN, peak: 0 });
});

test('silence is below the gate and has no loudness', () => {
  const result = analyzeChannels([new Float32Array(48000)], 48000);
  assert.equal(result.lufs, Number.NaN);
  assert.equal(result.peak, 0);
});

test('twice the amplitude is 6 LU louder, and the peak follows the samples', () => {
  const loud = analyzeChannels([sine(0.5)], 48000);
  const quiet = analyzeChannels([sine(0.25)], 48000);
  assert.ok(Number.isFinite(loud.lufs), 'a full sine has a loudness');
  close(loud.lufs - quiet.lufs, 6.0206, 0.1);
  assert.ok(loud.peak >= 0.49 && loud.peak <= 0.6, `peak ${loud.peak}`);
  assert.ok(quiet.peak >= 0.24 && quiet.peak <= 0.3, `peak ${quiet.peak}`);
});

test('a clip shorter than one 400 ms block still gets a loudness', () => {
  const short = analyzeChannels([sine(0.5, 0.1)], 48000);
  assert.ok(Number.isFinite(short.lufs), 'the whole clip is one block');
  assert.ok(short.peak >= 0.49);
});

test('the gate leaves a silent tail out of the loudness', () => {
  const tone = sine(0.5, 1);
  const withTail = new Float32Array(48000 * 2);
  withTail.set(tone, 0);
  const dry = analyzeChannels([tone], 48000);
  const gated = analyzeChannels([withTail], 48000);
  assert.ok(Number.isFinite(gated.lufs));
  close(gated.lufs, dry.lufs, 1);
});

test('the gain brings a sound to the target and keeps the peak under -1 dBFS', () => {
  assert.equal(TARGET_LUFS, -16);
  assert.equal(loudnessGain(undefined, 0.5), undefined);
  assert.equal(loudnessGain(Number.NaN, 0.5), undefined);
  assert.equal(loudnessGain(-16, undefined), 1, 'already on target');
  close(loudnessGain(-26, undefined), Math.pow(10, 10 / 20));
  assert.equal(loudnessGain(-80, undefined), 4, 'a very quiet clip is capped at 4x');
  assert.equal(loudnessGain(30, undefined), 0.1, 'a very loud clip is capped at 0.1x');
  assert.equal(loudnessGain(-16, 1), 0.891, 'the peak cap wins over unity');
  assert.equal(loudnessGain(-26, 1), 0.891, 'a quiet clip with a hot peak is capped');
  close(loudnessGain(-26, 0.5), 0.891 / 0.5);
  assert.equal(loudnessGain(-16, 0), 1, 'a zero peak asks for no cap');
  assert.equal(loudnessGain(-16, Number.NaN), 1, 'an unknown peak asks for no cap');
});
