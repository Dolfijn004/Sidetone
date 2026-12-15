/**
 * Where each control sits on the drawing of the deck.
 *
 * The drawing follows the model that is connected: the Ajazz AKP03E has six
 * screen keys in two rows of three, three plain side keys in a row under them and
 * three dials below that; an Elgato MK.2 has fifteen screen keys in three rows of
 * five and nothing else. The numbers here are row and column on that drawing, so
 * the page can place every tile without a second description.
 *
 * A few keys of every page are the navigation bar. The app is told which ones by
 * the deck itself (`nav` in the snapshot), so the drawing never guesses where
 * the bar sits on a model.
 */
import type { DeckNavCard, DeckNavJob } from './types.js';

export type DeckControlKind = 'key' | 'side' | 'encoder';

export type DeckTile = {
  kind: DeckControlKind;
  index: number;
  /** Row on the drawing, from the top. */
  row: number;
  /** Column on the drawing. */
  column: number;
  /** The name the page and the deck state share, for example `key-3`. */
  control: string;
  /** What the tile and the list row are called. */
  label: string;
  /** Set when this control is part of the navigation bar. */
  nav?: DeckNavJob;
};

/** The part of a model the drawing needs. */
export type DeckLayoutModel = {
  displays: number;
  cols: number;
  rows: number;
  side: number;
  encoders: number;
  /** The touch strip above the dials. Only the deck with four dials has one. */
  strip?: boolean;
};

/** The Ajazz layout, for a page that has no model yet. */
export const DEFAULT_LAYOUT_MODEL: DeckLayoutModel = {
  displays: 6,
  cols: 3,
  rows: 2,
  side: 3,
  encoders: 3,
};

export const SIDE_LABELS = ['Side key ↑', 'Side key ⌂', 'Side key ↓'];
export const SIDE_ICONS = ['↑', '⌂', '↓'];
export const ENCODER_LABELS = ['Encoder 1 press', 'Encoder 2 press', 'Encoder 3 press'];
export const ENCODER_ICONS = ['①', '②', '③'];

/** What a navigation key is called on the drawing. */
export const NAV_LABELS: Record<DeckNavJob, string> = {
  prev: 'Page back',
  back: 'Back',
  next: 'Page on',
};

export const NAV_ICONS: Record<DeckNavJob, string> = {
  prev: '‹',
  back: '⌂',
  next: '›',
};

/** The same name the deck layer uses, so a tile and its row never drift apart. */
export function controlId(kind: DeckControlKind, index: number): string {
  return `${kind}-${index}`;
}

export function tileLabel(kind: DeckControlKind, index: number): string {
  if (kind === 'key') return `Key ${index + 1}`;
  if (kind === 'side') return SIDE_LABELS[index] ?? `Side key ${index + 1}`;
  return ENCODER_LABELS[index] ?? `Encoder ${index + 1} press`;
}

/**
 * The touch strip belongs to the dials: the deck with four dials is the only one
 * that has it. It is drawn, not driven, because no model lists a strip yet.
 */
export function hasStrip(model: DeckLayoutModel): boolean {
  return typeof model.strip === 'boolean' ? model.strip : model.encoders >= 4;
}

/** Every control of one model, in its real place on the drawing. */
export function buildDeckLayout(
  model: DeckLayoutModel = DEFAULT_LAYOUT_MODEL,
  nav: DeckNavCard[] = [],
): DeckTile[] {
  const tiles: DeckTile[] = [];
  const cols = Math.max(1, model.cols);
  const rows = Math.max(0, Math.trunc(model.rows));
  const jobOf = (kind: 'key' | 'side', index: number): DeckNavJob | undefined =>
    nav.find((key) => key.kind === kind && key.index === index)?.job;

  // A tile is always called after its place on the deck, never after the job it
  // happens to do: the user picks a key, and the menu names that key.
  // Screen keys: row 0 is the top row, `cols` keys in each row.
  for (let index = 0; index < model.displays; index += 1) {
    const navJob = jobOf('key', index);
    tiles.push({
      kind: 'key',
      index,
      row: Math.floor(index / cols),
      column: index % cols,
      control: controlId('key', index),
      label: tileLabel('key', index),
      ...(navJob ? { nav: navJob } : {}),
    });
  }
  // Plain side keys in a row under the keys, where they sit on the Ajazz, and
  // the dials under them. Both use the same key size as the screen keys.
  for (let index = 0; index < model.side; index += 1) {
    const navJob = jobOf('side', index);
    tiles.push({
      kind: 'side',
      index,
      row: rows,
      column: index,
      control: controlId('side', index),
      label: tileLabel('side', index),
      ...(navJob ? { nav: navJob } : {}),
    });
  }
  const dialRow = rows + (model.side > 0 ? 1 : 0);
  for (let index = 0; index < model.encoders; index += 1) {
    tiles.push({
      kind: 'encoder',
      index,
      row: dialRow,
      column: index,
      control: controlId('encoder', index),
      label: tileLabel('encoder', index),
    });
  }
  return tiles;
}

/** The Ajazz drawing, kept for the page before a model is known. */
export const DECK_LAYOUT: DeckTile[] = buildDeckLayout();

/** Only the keys that carry a sound: the navigation bar is not one of them. */
export function soundTiles(layout: DeckTile[]): DeckTile[] {
  return layout.filter((tile) => tile.kind === 'key' && !tile.nav);
}

export function tilesOf(kind: DeckControlKind, layout: DeckTile[] = DECK_LAYOUT): DeckTile[] {
  return layout.filter((tile) => tile.kind === kind && !tile.nav);
}
