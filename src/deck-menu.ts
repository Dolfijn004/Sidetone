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

export type DeckMenuGroupId = 'on' | 'nav' | 'folders' | 'sounds' | 'clear';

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
  /** Clears the key. Drawn in the app's danger colour. */
  danger?: boolean;
};

export type DeckMenuGroup = {
  id: DeckMenuGroupId;
  title: string;
  items: DeckMenuItem[];
};

export type DeckMenuInput = {
  /** What the key holds now; '' for a free key. */
  value: string;
  /** The job the navigation bar put on this key, when it has no value of its own. */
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
 * A key of the navigation bar: its job is set by the bar and cannot change here,
 * so the menu only says which job it is.
 */
function fixedMenu(auto: DeckNavJob): DeckMenuGroup[] {
  return [
    {
      id: 'nav',
      title: 'Navigation',
      items: JOBS.map((job) => ({
        value: navRef(job),
        label: NAV_LABELS[job],
        icon: NAV_ICONS[job],
        on: job === auto,
        ...(job === auto ? { auto: true, hint: 'from the bar' } : { disabled: true, hint: 'fixed' }),
      })),
    },
  ];
}

/**
 * Every action one key can have, in five groups.
 *
 * The item of the action the key has now is marked. A key the navigation bar
 * holds says so and offers nothing else: the bar owns that place.
 */
export function deckMenu(input: DeckMenuInput): DeckMenuGroup[] {
  const value = typeof input.value === 'string' ? input.value.trim() : '';
  const auto = input.auto ?? null;
  // A bar key with no value of its own is fixed: nothing else can go there.
  if (!value && auto) return fixedMenu(auto);

  const markOf = (item: string): { on: boolean } => ({ on: item === value });

  const groups: DeckMenuGroup[] = [];

  // What the key does now, so the palette opens on the answer.
  if (value) {
    const job = navJobOf(value);
    const folder = job ? '' : folderIdOf(value);
    const sound = job || folder ? null : input.sounds.find((entry) => entry.id === value);
    groups.push({
      id: 'on',
      title: 'On this key',
      items: [
        {
          value,
          label: job
            ? NAV_LABELS[job]
            : folder
              ? `Open ${input.folders.find((entry) => entry.id === folder)?.name ?? folder}`
              : sound
                ? soundLabel(sound)
                : 'Empty key',
          icon: job ? NAV_ICONS[job] : folder ? '📁' : sound?.emoji || '🔊',
          on: true,
        },
      ],
    });
  }

  if (input.nav) {
    groups.push({
      id: 'nav',
      title: 'Navigation',
      items: JOBS.map((job) => ({
        value: navRef(job),
        label: NAV_LABELS[job],
        icon: NAV_ICONS[job],
        ...markOf(navRef(job)),
        hint: job === 'back' ? 'to page 1' : '',
      })),
    });
  }

  groups.push({
    id: 'folders',
    title: 'Folders',
    items: input.folders.length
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
        ],
  });

  groups.push({
    id: 'sounds',
    title: 'Sounds',
    items: input.sounds.length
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
        ],
  });

  if (value) {
    groups.push({
      id: 'clear',
      title: '',
      items: [{ value: '', label: 'Clear key', icon: '✕', on: false, danger: true }],
    });
  }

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
 * Where the menu sits next to its key: centred under the key, so the eye stays
 * where the click was. Near the bottom of the window it flips above the key, and
 * it never leaves the window, whatever the sizes are.
 */
export function menuPlacement(
  anchor: DeckRect,
  menu: { width: number; height: number },
  view: { width: number; height: number },
  gap = 8,
  margin = 8,
): { x: number; y: number; side: 'below' | 'above' } {
  const room = (value: number, low: number, high: number): number =>
    Math.round(Math.max(low, Math.min(value, Math.max(low, high))));

  const x = room(anchor.x + anchor.width / 2 - menu.width / 2, margin, view.width - margin - menu.width);
  let y = anchor.y + anchor.height + gap;
  let side: 'below' | 'above' = 'below';
  if (y + menu.height > view.height - margin) {
    y = anchor.y - gap - menu.height;
    side = 'above';
  }

  return { x, y: room(y, margin, view.height - margin - menu.height), side };
}
