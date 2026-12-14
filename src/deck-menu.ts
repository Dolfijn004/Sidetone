/**
 * The menu behind a key of the deck drawing.
 *
 * A user points at a key and picks what it does: play a sound, open a folder,
 * turn the page, or nothing at all. The list is built here, without a screen, so
 * the order of the groups and the mark on the current action can be tested on
 * their own. The page draws it with the app's own colours and handles the mouse
 * and the arrow keys; this file only says what is in it and where it fits.
 *
 * A key value is one of: a sound id, `folder:<id>`, `nav:<job>`, or empty. The
 * menu sends exactly that value back, so a pick needs no second translation.
 */
import type { DeckNavJob } from './types.js';

/** A key that turns the page keeps this in front of the job. */
export const NAV_PREFIX = 'nav:';
/** A key that opens a folder keeps this in front of the folder's id. */
export const FOLDER_PREFIX = 'folder:';

const JOBS: DeckNavJob[] = ['prev', 'back', 'next'];

export function navRef(job: DeckNavJob): string {
  return `${NAV_PREFIX}${job}`;
}

/** The navigation job inside a key's value, or null when it holds something else. */
export function navJobOf(value: string): DeckNavJob | null {
  if (typeof value !== 'string' || !value.startsWith(NAV_PREFIX)) return null;
  const job = value.slice(NAV_PREFIX.length);
  return (JOBS as string[]).includes(job) ? (job as DeckNavJob) : null;
}

export function folderRef(id: string): string {
  return id ? `${FOLDER_PREFIX}${id}` : '';
}

/** The folder id inside a key's value, or '' when it holds something else. */
export function folderIdOf(value: string): string {
  if (typeof value !== 'string' || !value.startsWith(FOLDER_PREFIX)) return '';
  return value.slice(FOLDER_PREFIX.length).trim();
}

export type DeckMenuGroupId = 'sounds' | 'folders' | 'nav' | 'empty';

/** One line of the menu: what a key holds after this pick. */
export type DeckMenuItem = {
  /** A sound id, `folder:<id>`, `nav:<job>`, or '' for an empty key. */
  value: string;
  label: string;
  icon: string;
  /** The key does this now. One item in the whole menu is marked. */
  on: boolean;
  /** Marked because the automatic navigation bar put it there, not the user. */
  auto?: boolean;
  /** Shown, but not a choice: the library or the folder list is empty. */
  disabled?: boolean;
  hint?: string;
};

export type DeckMenuGroup = {
  id: DeckMenuGroupId;
  title: string;
  items: DeckMenuItem[];
};

export type DeckMenuInput = {
  /** What the key holds now; '' for a free key. */
  value: string;
  /** The job the navigation bar put on this key, when it has a value of its own. */
  auto?: DeckNavJob | null;
  sounds: { id: string; name: string; emoji: string }[];
  folders: { id: string; name: string }[];
  /** Show the Navigation group: screen keys only, and never inside a folder. */
  nav: boolean;
};

const NAV_LABELS: Record<DeckNavJob, string> = {
  prev: 'Page back',
  back: 'Back',
  next: 'Page on',
};

const NAV_ICONS: Record<DeckNavJob, string> = {
  prev: '‹',
  back: '⌂',
  next: '›',
};

/** A sound's line: its name, because the emoji already sits in the icon. */
function soundLabel(sound: { name: string }): string {
  return sound.name.trim() || 'Untitled sound';
}

/**
 * Every action one key can have, in four groups.
 *
 * The item of the action the key has now is marked. When the key has no value
 * of its own but the navigation bar gave it a job, that job is marked and named
 * as the bar's: the user did not put it there, but the key does it.
 */
export function deckMenu(input: DeckMenuInput): DeckMenuGroup[] {
  const value = typeof input.value === 'string' ? input.value.trim() : '';
  const auto = input.auto ?? null;
  const markOf = (item: string): { on: boolean; auto?: boolean } => {
    if (!value && auto) {
      return item === navRef(auto) ? { on: true, auto: true } : { on: false };
    }
    return { on: item === value };
  };

  const sounds: DeckMenuItem[] = input.sounds.length
    ? input.sounds.map((sound) => ({
        value: sound.id,
        label: soundLabel(sound),
        icon: sound.emoji || '🔊',
        ...markOf(sound.id),
      }))
    : [
        {
          value: '',
          label: 'No sounds in the library yet',
          icon: '🔇',
          on: false,
          disabled: true,
          hint: 'Add a sound on the Sounds page first.',
        },
      ];

  const folders: DeckMenuItem[] = input.folders.length
    ? input.folders.map((folder) => ({
        value: folderRef(folder.id),
        label: folder.name,
        icon: '📁',
        ...markOf(folderRef(folder.id)),
      }))
    : [
        {
          value: '',
          label: 'No folders yet',
          icon: '📁',
          on: false,
          disabled: true,
          hint: 'Make one below.',
        },
      ];

  const groups: DeckMenuGroup[] = [
    { id: 'sounds', title: 'Sounds', items: sounds },
    { id: 'folders', title: 'Folders', items: folders },
  ];

  if (input.nav) {
    groups.push({
      id: 'nav',
      title: 'Navigation',
      items: JOBS.map((job) => ({
        value: navRef(job),
        label: NAV_LABELS[job],
        icon: NAV_ICONS[job],
        ...markOf(navRef(job)),
      })),
    });
  }

  groups.push({
    id: 'empty',
    title: 'Empty',
    items: [
      {
        value: '',
        label: 'Empty key',
        icon: '✕',
        hint: 'This key does nothing.',
        ...(value || auto ? { on: false } : { on: true }),
      },
    ],
  });

  return groups;
}

/**
 * The menu with only the lines that match what the user typed.
 *
 * A library of eighty sounds turns the menu into a wall, so the page puts a find
 * field above it. The groups keep their order, an empty group goes away, and the
 * explainers that only say why a group is empty go away too: they are not choices.
 * An empty search returns the menu it was given.
 */
export function filterMenu(groups: DeckMenuGroup[], query: string): DeckMenuGroup[] {
  const text = typeof query === 'string' ? query.trim().toLowerCase() : '';
  if (!text) return groups;
  const found: DeckMenuGroup[] = [];
  for (const group of groups) {
    const items = group.items.filter(
      (item) => !item.disabled && item.label.toLowerCase().includes(text),
    );
    if (items.length) found.push({ ...group, items });
  }
  return found;
}

/** The choices in the order the arrow keys walk through them. */
export function menuItems(groups: DeckMenuGroup[]): DeckMenuItem[] {
  const items: DeckMenuItem[] = [];
  for (const group of groups) {
    for (const item of group.items) {
      if (item.disabled) continue;
      items.push(item);
    }
  }
  return items;
}

/**
 * The next mark after an arrow key. The ends wrap, so a key press always moves.
 * A key that is not an arrow leaves the mark where it is.
 */
export function stepMenu(index: number, count: number, key: string): number {
  if (!Number.isFinite(count) || count <= 0) return -1;
  const size = Math.trunc(count);
  const at = Math.min(size - 1, Math.max(0, Number.isFinite(index) ? Math.trunc(index) : 0));
  if (key === 'ArrowDown') return (at + 1) % size;
  if (key === 'ArrowUp') return (at - 1 + size) % size;
  if (key === 'Home') return 0;
  if (key === 'End') return size - 1;
  return at;
}

export type DeckRect = { x: number; y: number; width: number; height: number };

/**
 * Where the menu sits next to its key. It opens to the right; near the right
 * edge of the window it flips to the left, and near the bottom it flips above
 * the key. It never leaves the window, whatever the sizes are.
 */
export function menuPlacement(
  anchor: DeckRect,
  menu: { width: number; height: number },
  view: { width: number; height: number },
  gap = 8,
  margin = 8,
): { x: number; y: number; side: 'right' | 'left'; below: boolean } {
  const room = (value: number, low: number, high: number): number =>
    Math.round(Math.max(low, Math.min(value, Math.max(low, high))));

  let x = anchor.x + anchor.width + gap;
  let side: 'right' | 'left' = 'right';
  if (x + menu.width > view.width - margin) {
    x = anchor.x - menu.width - gap;
    side = 'left';
  }

  let y = anchor.y;
  let below = true;
  if (y + menu.height > view.height - margin) {
    y = anchor.y + anchor.height - menu.height;
    below = false;
  }

  return {
    x: room(x, margin, view.width - margin - menu.width),
    y: room(y, margin, view.height - margin - menu.height),
    side,
    below,
  };
}
