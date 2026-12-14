/**
 * The last few boards a user would want back.
 *
 * Deleting a page, deleting a folder, clearing a key, renaming a page and
 * bringing a board over all throw something away. Elgato's own app has no undo,
 * so this is where Sidetone can be better: before such a change the whole board
 * is kept here, and undo puts that whole board back.
 *
 * The list lives in memory, beside the state file, and is never written. An undo
 * after a restart is therefore not offered, and a restore cannot leave a half
 * written file behind, because the controller saves the restored board through
 * the same whole-file write as any other change.
 *
 * Nothing here touches Electron, a file or a timer: it only moves plain boards
 * between two lists, so the order and the limit can be tested on their own.
 */
import type { DeckState } from './deck-actions.js';

/** How many changes a user can walk back. */
export const UNDO_LIMIT = 10;

/** One board as it was before a change, with the words the page shows. */
export type DeckHistoryEntry = { label: string; state: DeckState };

/** What happened to the list: a new change, an undo, or a redo. */
export type DeckHistoryKind = 'change' | 'undo' | 'redo';

export type DeckHistory = {
  /** The boards before the last changes, oldest first. */
  past: DeckHistoryEntry[];
  /** The boards an undo took away, newest first, so redo can put them back. */
  future: DeckHistoryEntry[];
  /** The last thing that happened, with a number that always goes up. */
  last: { label: string; kind: DeckHistoryKind; seq: number } | null;
};

/** What the page needs to draw the line and to know what changed. */
export type DeckHistoryInfo = {
  undo: { label: string; count: number } | null;
  redo: { label: string; count: number } | null;
  last: { label: string; kind: DeckHistoryKind; seq: number } | null;
};

export function emptyHistory(): DeckHistory {
  return { past: [], future: [], last: null };
}

/** The next stamp: the same words, one number higher. */
function stamp(
  history: DeckHistory,
  label: string,
  kind: DeckHistoryKind,
): DeckHistory['last'] {
  return { label, kind, seq: (history.last?.seq ?? 0) + 1 };
}

/** The newest `limit` entries; a limit below one still keeps the last change. */
function keep(entries: DeckHistoryEntry[], limit: number): DeckHistoryEntry[] {
  const size = Math.max(1, Math.trunc(limit));
  return entries.length > size ? entries.slice(entries.length - size) : entries;
}

/**
 * A change that throws something away: the board as it was goes on the list, and
 * anything that could have been redone is gone, because the user moved on.
 */
export function remember(
  history: DeckHistory,
  label: string,
  state: DeckState,
  limit = UNDO_LIMIT,
): DeckHistory {
  return {
    past: keep([...history.past, { label, state }], limit),
    future: [],
    last: stamp(history, label, 'change'),
  };
}

/**
 * One step back: the newest board on the list becomes the board again, and the
 * board it replaces is kept for redo. Null when there is nothing to go back to.
 */
export function undoStep(
  history: DeckHistory,
  current: DeckState,
): { history: DeckHistory; state: DeckState; label: string } | null {
  const entry = history.past[history.past.length - 1];
  if (!entry) return null;
  return {
    history: {
      past: history.past.slice(0, -1),
      future: [{ label: entry.label, state: current }, ...history.future],
      last: stamp(history, entry.label, 'undo'),
    },
    state: entry.state,
    label: entry.label,
  };
}

/**
 * One step forward again: the newest board an undo took away comes back, and the
 * board it replaces goes on the list, so undo can take it away once more.
 */
export function redoStep(
  history: DeckHistory,
  current: DeckState,
): { history: DeckHistory; state: DeckState; label: string } | null {
  const entry = history.future[0];
  if (!entry) return null;
  return {
    history: {
      past: keep([...history.past, { label: entry.label, state: current }], UNDO_LIMIT),
      future: history.future.slice(1),
      last: stamp(history, entry.label, 'redo'),
    },
    state: entry.state,
    label: entry.label,
  };
}

/** What the next undo and the next redo would do, and what just happened. */
export function historyInfo(history: DeckHistory): DeckHistoryInfo {
  const undo = history.past[history.past.length - 1];
  const redo = history.future[0];
  return {
    undo: undo ? { label: undo.label, count: history.past.length } : null,
    redo: redo ? { label: redo.label, count: history.future.length } : null,
    last: history.last,
  };
}
