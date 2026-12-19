/**
 * Custom sound tags: trimmed, case-insensitive for matching, and limited so a
 * sound stays easy to manage. Tags are independent of collections.
 */

export const TAG_MAX_LENGTH = 24;
export const MAX_TAGS_PER_SOUND = 8;

/** Trim a tag name and cut it to the maximum length; empty means no tag. */
export function cleanTagName(value: unknown): string {
  if (typeof value !== 'string') return '';
  // Count code points so an emoji at the limit is never cut into a broken half.
  return Array.from(value.trim()).slice(0, TAG_MAX_LENGTH).join('').trim();
}

/** The key used to compare tags without regard to case or outer spaces. */
export function tagKey(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

/** Clean a library-wide tag list: trim, drop empties and merge duplicates without case. */
export function normalizeTagList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const entry of value) {
    const tag = cleanTagName(entry);
    const key = tagKey(tag);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    tags.push(tag);
  }
  return tags;
}

/** Clean a tag list: trim, drop empties, merge case-insensitive duplicates and cap the count. */
export function normalizeTags(value: unknown): string[] {
  return normalizeTagList(value).slice(0, MAX_TAGS_PER_SOUND);
}

/** Merge tag lists without duplicates; the first spelling found for a tag wins. */
export function mergeTagLists(...lists: readonly (readonly string[] | undefined)[]): string[] {
  const byKey = new Map<string, string>();
  for (const list of lists) {
    for (const raw of list ?? []) {
      const tag = cleanTagName(raw);
      const key = tagKey(tag);
      if (key && !byKey.has(key)) byKey.set(key, tag);
    }
  }
  return [...byKey.values()];
}

/**
 * The library tag list: the saved global tags plus any tag still on a sound.
 * An old library without a saved list gets every tag its sounds use.
 */
export function libraryTagList(
  globalTags: unknown,
  sounds: readonly { tags?: readonly string[] }[],
): string[] {
  return mergeTagLists(normalizeTagList(globalTags), ...sounds.map((sound) => sound.tags));
}

function sortTagNames(tags: readonly string[]): string[] {
  return [...tags].sort(
    (a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }) || a.localeCompare(b),
  );
}

export function soundHasTag(tags: readonly string[] | undefined, tag: string): boolean {
  const key = tagKey(tag);
  return Boolean(key) && (tags ?? []).some((entry) => tagKey(entry) === key);
}

/**
 * Every tag the library knows, sorted A-Z without regard to case. This includes
 * global tags that no sound uses right now.
 */
export function sortedLibraryTags(
  tags: readonly string[] | undefined,
  sounds: readonly { tags?: readonly string[] }[],
): string[] {
  return sortTagNames(libraryTagList(tags, sounds));
}

/**
 * Every distinct tag found on the sounds, sorted A-Z without regard to case.
 * The first spelling found is kept when two sounds differ only by case.
 */
export function libraryTags(sounds: readonly { tags?: readonly string[] }[]): string[] {
  return sortTagNames(libraryTagList(undefined, sounds));
}
