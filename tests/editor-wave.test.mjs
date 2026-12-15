// Waveform zoom, pan, hit testing and peak bucketing for the sound editor.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clampView,
  fitView,
  fractionAtX,
  hitWave,
  panView,
  peaksForRange,
  waveGeometry,
  xAtFraction,
  zoomFactor,
  zoomView,
} from '../dist/renderer/editor-wave.js';

const close = (actual, expected, epsilon = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} is not within ${epsilon} of ${expected}`);

const sound = (overrides = {}) => ({
  trimStart: 0,
  trimEnd: 1,
  fadeIn: 0,
  fadeOut: 0,
  speed: 1,
  duration: 10,
  ...overrides,
});

test('zooming in halves the view around the focus and zooming out restores it', () => {
  const full = fitView();
  assert.deepEqual(zoomView(full, 1, 0.2), { start: 0.1, end: 0.6 });
  const second = zoomView({ start: 0.1, end: 0.6 }, 1, 0.2);
  close(second.start, 0.15);
  assert.deepEqual(second.end, 0.4);
  assert.deepEqual(zoomView({ start: 0.1, end: 0.6 }, -1, 0.2), { start: 0, end: 1 });
  assert.equal(zoomFactor(zoomView(full, 1, 0.2)), 2);
});

test('zoom stays inside the file and stops at 32x', () => {
  assert.deepEqual(zoomView(fitView(), 1, 0), { start: 0, end: 0.5 });
  assert.deepEqual(zoomView(fitView(), 1, 1), { start: 0.5, end: 1 });
  let view = fitView();
  for (let i = 0; i < 10; i += 1) view = zoomView(view, 1, 0.5);
  close(view.end - view.start, 1 / 32);
  assert.equal(zoomFactor(view), 32);
  assert.deepEqual(zoomView(fitView(), -1, 0.5), { start: 0, end: 1 }, 'zooming out at full view changes nothing');
  const out = zoomView({ start: 0.02, end: 0.07 }, -1, 0.02);
  close(out.end - out.start, 0.1);
  assert.ok(out.start >= 0 && out.end <= 1, 'zooming out stays inside the file');
});

test('panning moves the window without leaving the file', () => {
  assert.deepEqual(panView({ start: 0.25, end: 0.5 }, 0.5), { start: 0.5, end: 0.75 });
  assert.deepEqual(panView({ start: 0.25, end: 0.5 }, -1), { start: 0, end: 0.25 });
  assert.deepEqual(panView({ start: 0.25, end: 0.5 }, 2), { start: 0.75, end: 1 });
  assert.deepEqual(panView(fitView(), 0.3), { start: 0, end: 1 });
});

test('clamping repairs a view that fell outside the file', () => {
  assert.deepEqual(clampView({ start: -0.2, end: 0.3 }), { start: 0, end: 0.5 });
  const high = clampView({ start: 0.95, end: 1.1 });
  close(high.start, 0.85);
  assert.equal(high.end, 1);
  assert.deepEqual(clampView({ start: 0.2, end: 0.2 }), { start: 0.2, end: 0.2 + 1 / 32 });
});

test('x and fraction map both ways in the visible view', () => {
  const view = { start: 0.25, end: 0.75 };
  close(xAtFraction(0.5, view, 8, 600), 308);
  close(fractionAtX(308, 8, 600, view), 0.5);
  close(xAtFraction(0.25, view, 8, 600), 8);
  close(fractionAtX(8, 8, 600, view), 0.25);
  close(xAtFraction(0, view, 8, 600), -292, 1e-9);
  assert.equal(fractionAtX(100, 8, 0, view), view.start, 'a zero width canvas does not divide by zero');
});

test('the wave geometry places trim edges and fade handles', () => {
  const geo = waveGeometry(sound({ trimStart: 0.25, trimEnd: 0.75, fadeIn: 1000, fadeOut: 2000 }), fitView(), 640, 180);
  assert.equal(geo.pad, 8);
  assert.equal(geo.top, 8);
  assert.equal(geo.usable, 164);
  close(geo.startX, 8 + 0.25 * 624);
  close(geo.endX, 8 + 0.75 * 624);
  close(geo.fadeInX, 8 + 0.25 * 624 + (1 / 5) * 312);
  close(geo.fadeOutX, 8 + 0.75 * 624 - (2 / 5) * 312);

  const zoomed = waveGeometry(sound({ trimStart: 0.25, trimEnd: 0.75, fadeIn: 1000 }), { start: 0.25, end: 0.75 }, 640, 180);
  close(zoomed.startX, 8);
  close(zoomed.endX, 632);
  close(zoomed.fadeInX, 8 + (1 / 5) * 624);
});

test('a fade handle sits on its trim edge at the top when the fade is zero', () => {
  const geo = waveGeometry(sound({ trimStart: 0.25, trimEnd: 0.75 }), fitView(), 640, 180);
  assert.equal(hitWave(geo, geo.startX, 8 + 6), 'fadeIn');
  assert.equal(hitWave(geo, geo.startX, 120), 'trimStart');
  assert.equal(hitWave(geo, geo.endX, 8 + 6), 'fadeOut');
  assert.equal(hitWave(geo, geo.endX, 120), 'trimEnd');
  assert.equal(hitWave(geo, 320, 120), null, 'the middle of the wave is a plain click');
  assert.equal(hitWave(geo, -5, 100), null, 'outside the canvas nothing is hit');
});

test('trim and fade handles are hit where they are drawn', () => {
  const geo = waveGeometry(sound({ trimStart: 0.25, trimEnd: 0.75, fadeIn: 1000, fadeOut: 2000 }), fitView(), 640, 180);
  assert.equal(hitWave(geo, geo.fadeInX, 14), 'fadeIn');
  assert.equal(hitWave(geo, geo.fadeOutX, 14), 'fadeOut');
  assert.equal(hitWave(geo, geo.startX + 6, 100), 'trimStart');
  assert.equal(hitWave(geo, geo.endX - 6, 100), 'trimEnd');
  assert.equal(hitWave(geo, geo.startX + 40, 100), null);
});

test('peaks keep the loudest sample per bucket', () => {
  const channel = Float32Array.from([0.1, -0.5, 0.2, 0.8, -0.4, 0.3, 0.0, -1.0]);
  const peaksClose = (actual, expected) => {
    assert.equal(actual.length, expected.length);
    actual.forEach((value, index) => close(value, expected[index], 1e-6));
  };
  peaksClose(peaksForRange(channel, 0, 1, 4), [0.5, 0.8, 0.4, 1.0]);
  peaksClose(peaksForRange(channel, 0, 0.5, 2), [0.5, 0.8]);
  peaksClose(peaksForRange(channel, 0.5, 1, 2), [0.4, 1.0]);
  peaksClose(peaksForRange(channel, -1, 2, 2), [0.8, 1.0]);
  peaksClose(peaksForRange(Float32Array.from([0, 0, 0, 0]), 0, 1, 2), [0, 0]);
  peaksClose(peaksForRange(new Float32Array(0), 0, 1, 3), [0, 0, 0]);
  assert.equal(peaksForRange(channel, 0, 1, 0).length, 1, 'at least one bucket');
});
