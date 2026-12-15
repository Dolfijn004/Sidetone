import type { Sound } from './types.js';

export type WaveView = { start: number; end: number };
export type WaveHit = 'trimStart' | 'trimEnd' | 'fadeIn' | 'fadeOut';

export const MIN_VIEW_SPAN = 1 / 32;
export const MAX_ZOOM = 32;
/** Each press of the zoom buttons changes the view by a quarter around the focus. */
export const ZOOM_STEP = 1.25;
export const WAVE_PAD = 8;
export const FADE_HANDLE_RADIUS = 10;
export const TRIM_HIT_WIDTH = 9;
export const PLAYHEAD_HIT_WIDTH = 8;

const clamp = (value: number, low: number, high: number): number => Math.max(low, Math.min(high, value));
const finite = (value: number | undefined, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback;

export function fitView(): WaveView {
  return { start: 0, end: 1 };
}

export function clampView(view: WaveView): WaveView {
  const span = clamp(finite(view.end, 1) - finite(view.start, 0), MIN_VIEW_SPAN, 1);
  const start = clamp(finite(view.start, 0), 0, 1 - span);
  return { start, end: start + span };
}

/** Zoom by a factor around `focus` (kept at the same place on screen). Factor > 1 zooms in. */
export function zoomViewBy(view: WaveView, factor: number, focus = 0.5): WaveView {
  const current = clampView(view);
  const span = current.end - current.start;
  const safeFactor = finite(factor, 1);
  const nextSpan = clamp(span / (safeFactor > 0 ? safeFactor : 1), MIN_VIEW_SPAN, 1);
  const anchor = clamp(focus, current.start, current.end);
  const ratio = span > 0 ? (anchor - current.start) / span : 0.5;
  const start = clamp(anchor - ratio * nextSpan, 0, 1 - nextSpan);
  return { start, end: start + nextSpan };
}

/** direction 1 zooms in, -1 zooms out. `focus` is the fraction kept in place. */
export function zoomView(view: WaveView, direction: 1 | -1, focus = 0.5, factor = ZOOM_STEP): WaveView {
  return zoomViewBy(view, direction > 0 ? factor : 1 / factor, focus);
}

/** Convert a wheel step into a smooth zoom factor. Scrolling up zooms in. */
export function wheelZoomFactor(deltaY: number, deltaMode = 0): number {
  if (!Number.isFinite(deltaY) || deltaY === 0) return 1;
  const unit = deltaMode === 1 ? 16 : deltaMode === 2 ? 400 : 1;
  return clamp(Math.exp(-deltaY * unit * 0.002), 0.5, 2);
}

export function panView(view: WaveView, start: number): WaveView {
  const current = clampView(view);
  const span = current.end - current.start;
  const next = clamp(finite(start, 0), 0, 1 - span);
  return { start: next, end: next + span };
}

/** Drag the visible window: moving the pointer right moves the window back in the file. */
export function panViewByPixels(view: WaveView, deltaX: number, width: number): WaveView {
  const current = clampView(view);
  const span = current.end - current.start;
  const safeWidth = Math.max(1, finite(width, 1));
  const shift = (finite(deltaX, 0) / safeWidth) * span;
  return panView(current, current.start - shift);
}

export function zoomFactor(view: WaveView): number {
  const current = clampView(view);
  return 1 / (current.end - current.start);
}

export function atMaxZoom(view: WaveView): boolean {
  const current = clampView(view);
  return current.end - current.start <= MIN_VIEW_SPAN + 1e-9;
}

/** Short label for the zoom level: 1x, 1.3x, 2x, up to 32x. */
export function zoomLabel(view: WaveView): string {
  const raw = zoomFactor(view);
  if (raw >= MAX_ZOOM - 1e-6) return `${MAX_ZOOM}×`;
  const rounded = Math.round(raw * 10) / 10;
  return `${Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(1)}×`;
}

export function xAtFraction(fraction: number, view: WaveView, left: number, width: number): number {
  const span = Math.max(1e-9, view.end - view.start);
  return left + ((fraction - view.start) / span) * width;
}

export function fractionAtX(x: number, left: number, width: number, view: WaveView): number {
  if (!(width > 0)) return view.start;
  return view.start + ((x - left) / width) * (view.end - view.start);
}

export type WaveGeometry = {
  width: number;
  height: number;
  pad: number;
  top: number;
  usable: number;
  startX: number;
  endX: number;
  fadeInX: number;
  fadeOutX: number;
};

export function waveGeometry(sound: Sound, view: WaveView, width: number, height: number): WaveGeometry {
  const safeWidth = Math.max(1, finite(width, 1));
  const safeHeight = Math.max(1, finite(height, 1));
  const pad = WAVE_PAD;
  const top = pad;
  const usable = Math.max(1, safeHeight - pad * 2);
  const area = Math.max(1, safeWidth - pad * 2);
  const trimStart = clamp(finite(sound.trimStart, 0), 0, 1);
  const trimEnd = Math.max(trimStart, clamp(finite(sound.trimEnd, 1), 0, 1));
  const duration = Math.max(0, finite(sound.duration, 0));
  const rawSpeed = finite(sound.speed, 1);
  const speed = clamp(rawSpeed > 0 ? rawSpeed : 1, 0.25, 4);
  const playSeconds = duration > 0 ? ((trimEnd - trimStart) * duration) / speed : 0;
  const startX = xAtFraction(trimStart, view, pad, area);
  const endX = xAtFraction(trimEnd, view, pad, area);
  const region = Math.max(1, endX - startX);
  const fadeInPx =
    playSeconds > 0 ? Math.min(region, (Math.max(0, finite(sound.fadeIn, 0)) / 1000 / playSeconds) * region) : 0;
  const fadeOutPx =
    playSeconds > 0 ? Math.min(region, (Math.max(0, finite(sound.fadeOut, 0)) / 1000 / playSeconds) * region) : 0;
  return {
    width: safeWidth,
    height: safeHeight,
    pad,
    top,
    usable,
    startX,
    endX,
    fadeInX: startX + fadeInPx,
    fadeOutX: endX - fadeOutPx,
  };
}

/** The x position of the playhead line for a file fraction in the visible view. */
export function playheadX(fraction: number, view: WaveView, geometry: WaveGeometry): number {
  return xAtFraction(fraction, view, geometry.pad, geometry.width - geometry.pad * 2);
}

/** True when a point is close enough to the visible playhead line to grab it. */
export function hitPlayhead(
  fraction: number | null,
  view: WaveView,
  geometry: WaveGeometry,
  x: number,
): boolean {
  if (fraction === null || !Number.isFinite(fraction) || !Number.isFinite(x)) return false;
  const current = clampView(view);
  if (fraction < current.start || fraction > current.end) return false;
  return Math.abs(x - playheadX(fraction, current, geometry)) <= PLAYHEAD_HIT_WIDTH;
}

/** Which handle is under a point on the wave, or null for a plain click. */
export function hitWave(geometry: WaveGeometry, x: number, y: number): WaveHit | null {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  if (x < 0 || x > geometry.width || y < 0 || y > geometry.height) return null;

  const fadeY = geometry.top + 6;
  const fades: { kind: WaveHit; x: number }[] = [
    { kind: 'fadeIn', x: geometry.fadeInX },
    { kind: 'fadeOut', x: geometry.fadeOutX },
  ];
  let bestFade: WaveHit | null = null;
  let bestDist = FADE_HANDLE_RADIUS;
  for (const handle of fades) {
    const dist = Math.hypot(x - handle.x, y - fadeY);
    if (dist <= bestDist) {
      bestDist = dist;
      bestFade = handle.kind;
    }
  }
  if (bestFade) return bestFade;

  const startDist = Math.abs(x - geometry.startX);
  const endDist = Math.abs(x - geometry.endX);
  const onStart = startDist <= TRIM_HIT_WIDTH;
  const onEnd = endDist <= TRIM_HIT_WIDTH;
  if (onStart && onEnd) return startDist <= endDist ? 'trimStart' : 'trimEnd';
  if (onStart) return 'trimStart';
  if (onEnd) return 'trimEnd';
  return null;
}

/** Peak envelope for one visible part of the file, as `buckets` max values. */
export function peaksForRange(
  channel: Float32Array,
  startFraction: number,
  endFraction: number,
  buckets = 900,
): Float32Array {
  const count = Math.max(1, Math.floor(buckets));
  const result = new Float32Array(count);
  const total = channel.length;
  if (!total) return result;
  const start = clamp(finite(startFraction, 0), 0, 1);
  const end = Math.max(start, clamp(finite(endFraction, 1), 0, 1));
  const from = Math.max(0, Math.min(total - 1, Math.floor(start * total)));
  const to = Math.max(from + 1, Math.min(total, Math.ceil(end * total)));
  const span = to - from;
  for (let i = 0; i < count; i += 1) {
    const a = from + Math.floor((i * span) / count);
    const b = Math.max(a + 1, Math.min(to, from + Math.floor(((i + 1) * span) / count)));
    let max = 0;
    for (let j = a; j < b && j < total; j += 1) {
      const value = Math.abs(channel[j]);
      if (value > max) max = value;
    }
    result[i] = max;
  }
  return result;
}
