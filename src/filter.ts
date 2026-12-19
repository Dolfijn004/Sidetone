import type { Sound } from './types.js';

/** One filter option that can narrow the shown sounds. */
export type SoundFilterKey = 'favorites' | 'withHotkey' | 'withoutHotkey' | 'looping';

/** Every choice in the filter menu; `all` clears the filter. */
export type SoundFilterChoice = 'all' | SoundFilterKey;

export type SoundFilterOption = {
  key: SoundFilterChoice;
  label: string;
  /** Null for `all`; every other option checks one property of a sound. */
  matches: ((sound: Sound) => boolean) | null;
};

export const FILTER_OPTIONS: SoundFilterOption[] = [
  { key: 'all', label: 'All', matches: null },
  { key: 'favorites', label: 'Favorites', matches: (sound) => Boolean(sound.favorite) },
  { key: 'withHotkey', label: 'With hotkey', matches: (sound) => Boolean(sound.hotkey?.trim()) },
  { key: 'withoutHotkey', label: 'Without hotkey', matches: (sound) => !sound.hotkey?.trim() },
  { key: 'looping', label: 'Looping', matches: (sound) => Boolean(sound.loop) },
];

export function filterLabel(key: SoundFilterKey): string {
  return FILTER_OPTIONS.find((option) => option.key === key)?.label ?? '';
}

/** True when at least one known filter is on. */
export function hasActiveFilters(filters: readonly SoundFilterKey[]): boolean {
  return filters.some((key) => FILTER_OPTIONS.some((option) => option.key === key && option.matches));
}

/**
 * A sound must pass every active filter (AND). The menu picks one filter at a
 * time for now, but adding a second active filter needs no change here.
 */
export function matchesFilters(sound: Sound, filters: readonly SoundFilterKey[]): boolean {
  for (const key of filters) {
    const option = FILTER_OPTIONS.find((entry) => entry.key === key);
    if (!option?.matches) continue;
    if (!option.matches(sound)) return false;
  }
  return true;
}

/** The counter under the header, e.g. "8 of 32". */
export function filterCountText(visibleCount: number, totalCount: number): string {
  return `${visibleCount} of ${totalCount}`;
}
