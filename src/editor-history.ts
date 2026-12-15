import type { PlaybackMode, Sound, SoundOutput } from './types.js';

/** The fields the editor changes and undo keeps per open editor session. */
export type EditorFields = {
  name: string;
  emoji: string;
  color: string;
  scene: string;
  hotkey: string;
  volume: number;
  speed: number;
  trimStart: number;
  trimEnd: number;
  fadeIn: number;
  fadeOut: number;
  normalize: boolean;
  loop: boolean;
  toggle: boolean;
  playback: PlaybackMode;
  output: SoundOutput;
};

/** A hotkey this step took from another pad, with the value it had before. */
export type DisplacedHotkey = { id: string; hotkey: string };

export type HistoryEntry = {
  fields: EditorFields;
  key: string;
  label: string;
  at: number;
  displaced: DisplacedHotkey[];
};

export type EditorHistory = {
  initial: EditorFields;
  current: EditorFields;
  past: HistoryEntry[];
  future: HistoryEntry[];
};

export type HistoryMeta = {
  key: string;
  label: string;
  at?: number;
  displaced?: DisplacedHotkey[];
};

export type UndoResult = { fields: EditorFields; restore: DisplacedHotkey[] };
export type RedoResult = { fields: EditorFields; clear: string[] };

export const COALESCE_MS = 1200;
export const MAX_HISTORY = 50;

const finite = (value: number | undefined, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback;

export function editorFields(sound: Sound): EditorFields {
  return {
    name: sound.name,
    emoji: sound.emoji,
    color: sound.color,
    scene: sound.scene,
    hotkey: sound.hotkey,
    volume: sound.volume,
    speed: finite(sound.speed, 1),
    trimStart: sound.trimStart,
    trimEnd: sound.trimEnd,
    fadeIn: finite(sound.fadeIn, 0),
    fadeOut: finite(sound.fadeOut, 0),
    normalize: sound.normalize === true,
    loop: sound.loop === true,
    toggle: sound.toggle === true,
    playback: sound.playback ?? 'overlap',
    output: sound.output ?? 'both',
  };
}

/** Copy the snapshot back onto a sound. Measurements, plays and identity stay untouched. */
export function applyEditorFields(sound: Sound, fields: EditorFields): void {
  sound.name = fields.name;
  sound.emoji = fields.emoji;
  sound.color = fields.color;
  sound.scene = fields.scene;
  sound.hotkey = fields.hotkey;
  sound.volume = fields.volume;
  sound.speed = fields.speed;
  sound.trimStart = fields.trimStart;
  sound.trimEnd = fields.trimEnd;
  sound.fadeIn = fields.fadeIn;
  sound.fadeOut = fields.fadeOut;
  sound.normalize = fields.normalize;
  sound.loop = fields.loop;
  sound.toggle = fields.toggle;
  sound.playback = fields.playback;
  sound.output = fields.output;
}

export function fieldsEqual(a: EditorFields, b: EditorFields): boolean {
  return (
    a.name === b.name &&
    a.emoji === b.emoji &&
    a.color === b.color &&
    a.scene === b.scene &&
    a.hotkey === b.hotkey &&
    a.volume === b.volume &&
    a.speed === b.speed &&
    a.trimStart === b.trimStart &&
    a.trimEnd === b.trimEnd &&
    a.fadeIn === b.fadeIn &&
    a.fadeOut === b.fadeOut &&
    a.normalize === b.normalize &&
    a.loop === b.loop &&
    a.toggle === b.toggle &&
    a.playback === b.playback &&
    a.output === b.output
  );
}

export function createHistory(fields: EditorFields): EditorHistory {
  const snapshot = { ...fields };
  return { initial: { ...snapshot }, current: { ...snapshot }, past: [], future: [] };
}

/**
 * Add a change to the stack. Changes with the same key within `COALESCE_MS` of the
 * previous step update that step, so a drag or typing burst counts as one undo.
 * A change that equals the current snapshot is ignored. Returns true when recorded.
 */
export function record(history: EditorHistory, next: EditorFields, meta: HistoryMeta): boolean {
  const incoming = { ...next };
  if (fieldsEqual(history.current, incoming)) return false;
  const at = meta.at ?? Date.now();
  const displaced = (meta.displaced ?? []).map((item) => ({ ...item }));
  history.future = [];

  const last = history.past[history.past.length - 1];
  if (last && last.key === meta.key && at >= last.at && at - last.at <= COALESCE_MS) {
    last.fields = incoming;
    last.label = meta.label;
    last.at = at;
    if (displaced.length) {
      const taken = new Set(displaced.map((item) => item.id));
      last.displaced = [...displaced, ...last.displaced.filter((item) => !taken.has(item.id))];
    }
  } else {
    history.past.push({ fields: incoming, key: meta.key, label: meta.label, at, displaced });
    if (history.past.length > MAX_HISTORY) history.past.splice(0, history.past.length - MAX_HISTORY);
  }
  history.current = { ...incoming };
  return true;
}

/**
 * Step back one change. `restore` lists hotkeys taken from other pads that must be put
 * back. Returns null when there is nothing to undo.
 */
export function undo(history: EditorHistory, _current?: EditorFields): UndoResult | null {
  const entry = history.past.pop();
  if (!entry) return null;
  history.future.push(entry);
  const fields = history.past.length ? history.past[history.past.length - 1].fields : history.initial;
  history.current = { ...fields };
  return {
    fields: { ...fields },
    restore: entry.displaced.map((item) => ({ ...item })),
  };
}

/**
 * Step forward one undone change. `clear` lists the pads whose hotkey this step takes
 * again. Returns null when there is nothing to redo.
 */
export function redo(history: EditorHistory, _current?: EditorFields): RedoResult | null {
  const entry = history.future.pop();
  if (!entry) return null;
  history.past.push(entry);
  history.current = { ...entry.fields };
  return {
    fields: { ...entry.fields },
    clear: entry.displaced.map((item) => item.id),
  };
}

export function canUndo(history: EditorHistory): boolean {
  return history.past.length > 0;
}

export function canRedo(history: EditorHistory): boolean {
  return history.future.length > 0;
}

export function undoLabel(history: EditorHistory): string | null {
  const entry = history.past[history.past.length - 1];
  return entry ? entry.label : null;
}

export function redoLabel(history: EditorHistory): string | null {
  const entry = history.future[history.future.length - 1];
  return entry ? entry.label : null;
}
