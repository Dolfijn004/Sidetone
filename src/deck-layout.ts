/**
 * Where each control sits on the drawing of the deck.
 *
 * The drawing follows the model that is connected: the Ajazz AKP03E has three
 * side keys in a column on the left, six screen keys in two rows of three and
 * three encoders under them; an Elgato MK.2 has fifteen screen keys in three
 * rows of five and nothing else. The numbers here are row and column on that
 * drawing, so the page can place every tile without a second description.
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
  /** Column on the drawing; the side keys sit one column left of the keys. */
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

/** The picker of this control, in the list view below the drawing. */
export function pickerSelector(tile: DeckTile): string {
  return `[data-control="${tile.control}"]`;
}

export function tileLabel(kind: DeckControlKind, index: number): string {
  if (kind === 'key') return `Key ${index + 1}`;
  if (kind === 'side') return SIDE_LABELS[index] ?? `Side key ${index + 1}`;
  return ENCODER_LABELS[index] ?? `Encoder ${index + 1} press`;
}

/** Every control of one model, in its real place on the drawing. */
export function buildDeckLayout(
  model: DeckLayoutModel = DEFAULT_LAYOUT_MODEL,
  nav: DeckNavCard[] = [],
): DeckTile[] {
  const tiles: DeckTile[] = [];
  const cols = Math.max(1, model.cols);
  const jobOf = (kind: 'key' | 'side', index: number): DeckNavJob | undefined =>
    nav.find((key) => key.kind === kind && key.index === index)?.job;

  // Screen keys: row 0 is the top row, `cols` keys in each row.
  for (let index = 0; index < model.displays; index += 1) {
    const navJob = jobOf('key', index);
    tiles.push({
      kind: 'key',
      index,
      row: Math.floor(index / cols),
      column: index % cols,
      control: controlId('key', index),
      label: navJob ? NAV_LABELS[navJob] : tileLabel('key', index),
      ...(navJob ? { nav: navJob } : {}),
    });
  }
  // Side keys in a column on the left, level with the rows of keys.
  for (let index = 0; index < model.side; index += 1) {
    const navJob = jobOf('side', index);
    tiles.push({
      kind: 'side',
      index,
      row: index,
      column: -1,
      control: controlId('side', index),
      label: navJob ? NAV_LABELS[navJob] : tileLabel('side', index),
      ...(navJob ? { nav: navJob } : {}),
    });
  }
  // Encoders under the keys.
  for (let index = 0; index < model.encoders; index += 1) {
    tiles.push({
      kind: 'encoder',
      index,
      row: model.rows,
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
