import { libraryTags, soundHasTag, tagKey } from './shared/tags.js';
import type { Sound } from './types.js';

/** One built-in filter option that can narrow the shown sounds. */
export type BuiltinFilterKey = 'favorites' | 'withHotkey' | 'withoutHotkey' | 'looping';

/** A tag filter key: `tag:` plus the normalized tag name. */
export type TagFilterKey = `tag:${string}`;

/** One active filter. The menu picks one at a time for now. */
export type SoundFilterKey = BuiltinFilterKey | TagFilterKey;

/** Every choice in the filter menu; `all` clears the filter. */
export type SoundFilterChoice = 'all' | SoundFilterKey;

export type SoundFilterOption = {
  key: 'all' | BuiltinFilterKey;
  label: string;
  /** Null for `all`; every other option checks one property of a sound. */
  matches: ((sound: Sound) => boolean) | null;
};

export const TAG_FILTER_PREFIX = 'tag:';

export const FILTER_OPTIONS: SoundFilterOption[] = [
  { key: 'all', label: 'All', matches: null },
  { key: 'favorites', label: 'Favorites', matches: (sound) => Boolean(sound.favorite) },
  { key: 'withHotkey', label: 'With hotkey', matches: (sound) => Boolean(sound.hotkey?.trim()) },
  { key: 'withoutHotkey', label: 'Without hotkey', matches: (sound) => !sound.hotkey?.trim() },
  { key: 'looping', label: 'Looping', matches: (sound) => Boolean(sound.loop) },
];

export function tagFilterKey(tag: string): TagFilterKey {
  return `${TAG_FILTER_PREFIX}${tagKey(tag)}`;
}

export function isTagFilter(key: SoundFilterKey): key is TagFilterKey {
  return key.startsWith(TAG_FILTER_PREFIX);
}

/** The normalized tag name behind a tag filter, or an empty string. */
export function tagFilterName(key: SoundFilterKey): string {
  return isTagFilter(key) ? key.slice(TAG_FILTER_PREFIX.length) : '';
}

/** The tag choices for the menu, taken from the library and sorted A-Z. */
export function libraryTagFilters(sounds: readonly Sound[]): { key: TagFilterKey; label: string }[] {
  return libraryTags(sounds).map((label) => ({ key: tagFilterKey(label), label }));
}

export function filterLabel(key: SoundFilterKey, sounds: readonly Sound[] = []): string {
  if (isTagFilter(key)) {
    const wanted = tagFilterName(key);
    if (!wanted) return '';
    return libraryTags(sounds).find((tag) => tagKey(tag) === wanted) ?? wanted;
  }
  return FILTER_OPTIONS.find((option) => option.key === key)?.label ?? '';
}

/** A short label for the filter button, e.g. "Favorites" or "tag “funny”". */
export function filterDescription(key: SoundFilterKey, sounds: readonly Sound[] = []): string {
  const label = filterLabel(key, sounds);
  if (!label) return '';
  return isTagFilter(key) ? `tag “${label}”` : label;
}

/** True when at least one known filter is on. */
export function hasActiveFilters(filters: readonly SoundFilterKey[]): boolean {
  return filters.some((key) => {
    if (isTagFilter(key)) return Boolean(tagFilterName(key));
    return FILTER_OPTIONS.some((option) => option.key === key && option.matches);
  });
}

/**
 * A sound must pass every active filter (AND). The menu picks one filter at a
 * time for now, but adding a second active filter needs no change here.
 */
export function matchesFilters(sound: Sound, filters: readonly SoundFilterKey[]): boolean {
  for (const key of filters) {
    if (isTagFilter(key)) {
      const wanted = tagFilterName(key);
      if (!wanted) continue;
      if (!soundHasTag(sound.tags, wanted)) return false;
      continue;
    }
    const option = FILTER_OPTIONS.find((entry) => entry.key === key);
    if (!option?.matches) continue;
    if (!option.matches(sound)) return false;
  }
  return true;
}

/** Drop tag filters whose tag no longer exists on any sound in the library. */
export function pruneTagFilters(
  filters: readonly SoundFilterKey[],
  sounds: readonly Sound[],
): SoundFilterKey[] {
  const present = new Set(libraryTags(sounds).map(tagKey));
  return filters.filter((key) => !isTagFilter(key) || present.has(tagFilterName(key)));
}

/** The counter under the header, e.g. "8 of 32". */
export function filterCountText(visibleCount: number, totalCount: number): string {
  return `${visibleCount} of ${totalCount}`;
}
