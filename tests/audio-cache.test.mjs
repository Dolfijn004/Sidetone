// The audio engine cache can be dropped after a profile or backup restore.
import assert from 'node:assert/strict';
import test from 'node:test';
import { AudioEngine } from '../dist/renderer/audio.js';

if (!globalThis.window) globalThis.window = { setTimeout: (fn) => setTimeout(fn, 0), clearTimeout };

function cacheHarness() {
  let decodes = 0;
  const makeBuffer = (duration = 5) => ({
    duration,
    numberOfChannels: 1,
    sampleRate: 1000,
    getChannelData: () => new Float32Array(1000),
  });
  const engine = new AudioEngine(async () => new ArrayBuffer(8));
  engine.resume = async () => {};
  engine.board = {
    decodeAudioData: async () => {
      decodes += 1;
      return makeBuffer();
    },
  };
  return { engine, decodes: () => decodes };
}

const sound = (id) => ({
  id,
  name: id,
  file: `${id}.wav`,
  duration: 5,
  volume: 1,
  speed: 1,
  normalize: false,
  fadeIn: 0,
  fadeOut: 0,
  loop: false,
  trimStart: 0,
  trimEnd: 1,
});

test('clearCache makes the next play decode the file again', async () => {
  const { engine, decodes } = cacheHarness();
  const first = await engine.getBuffer(sound('a'), 'board');
  const cached = await engine.getBuffer(sound('a'), 'board');
  assert.equal(decodes(), 1);
  assert.equal(cached, first, 'the decoded buffer is reused while cached');

  engine.clearCache();
  const reloaded = await engine.getBuffer(sound('a'), 'board');
  assert.equal(decodes(), 2, 'the cleared buffer is decoded again');
  assert.notEqual(reloaded, first);
});

test('a decode that finishes after clearCache does not refill the cache', async () => {
  const { engine, decodes } = cacheHarness();
  const oldBuffer = {
    duration: 5,
    numberOfChannels: 1,
    sampleRate: 1000,
    getChannelData: () => new Float32Array(1000),
  };
  const newBuffer = {
    duration: 6,
    numberOfChannels: 1,
    sampleRate: 1000,
    getChannelData: () => new Float32Array(1000),
  };
  let releaseOld = null;
  let call = 0;
  engine.board.decodeAudioData = async () => {
    call += 1;
    if (call === 1) {
      return new Promise((resolve) => {
        releaseOld = () => resolve(oldBuffer);
      });
    }
    return newBuffer;
  };

  const pending = engine.getBuffer(sound('slow'), 'board');
  for (let i = 0; i < 5 && !releaseOld; i += 1) await Promise.resolve();
  assert.ok(releaseOld, 'the first decode is still pending');

  engine.clearCache();
  releaseOld();
  assert.equal(await pending, oldBuffer, 'the old caller still gets its decoded buffer');

  const fresh = await engine.getBuffer(sound('slow'), 'board');
  assert.equal(call, 2, 'the cleared library starts a new decode');
  assert.equal(fresh.duration, 6, 'the stale decode did not overwrite the fresh cache entry');
  assert.equal(await engine.getBuffer(sound('slow'), 'board'), fresh, 'the fresh buffer is cached');
  assert.ok(decodes() >= 0);
});
