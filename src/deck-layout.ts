/**
 * Where each control sits on the drawing of the deck.
 *
 * The deck lies in front of the user like this: three side keys in a column on
 * the left, six screen keys in two rows of three, and three encoders under the
 * screen keys. The numbers here are row and column on that drawing, so the page
 * can place every tile without a second description.
 */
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
};

export const SIDE_LABELS = ['Side key ↑', 'Side key ⌂', 'Side key ↓'];
export const SIDE_ICONS = ['↑', '⌂', '↓'];
export const ENCODER_LABELS = ['Encoder 1 press', 'Encoder 2 press', 'Encoder 3 press'];
export const ENCODER_ICONS = ['①', '②', '③'];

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

function buildLayout(): DeckTile[] {
  const tiles: DeckTile[] = [];
  // Six screen keys: row 0 is the top row, three in each row.
  for (let index = 0; index < 6; index += 1) {
    tiles.push({
      kind: 'key',
      index,
      row: Math.floor(index / 3),
      column: index % 3,
      control: controlId('key', index),
      label: tileLabel('key', index),
    });
  }
  // Three side keys in a column on the left, level with the two rows of keys.
  for (let index = 0; index < 3; index += 1) {
    tiles.push({
      kind: 'side',
      index,
      row: index,
      column: -1,
      control: controlId('side', index),
      label: tileLabel('side', index),
    });
  }
  // Three encoders under the keys.
  for (let index = 0; index < 3; index += 1) {
    tiles.push({
      kind: 'encoder',
      index,
      row: 2,
      column: index,
      control: controlId('encoder', index),
      label: tileLabel('encoder', index),
    });
  }
  return tiles;
}

export const DECK_LAYOUT: DeckTile[] = buildLayout();

export function tilesOf(kind: DeckControlKind): DeckTile[] {
  return DECK_LAYOUT.filter((tile) => tile.kind === kind);
}
