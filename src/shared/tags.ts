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

/** Clean a tag list: trim, drop empties, merge case-insensitive duplicates and cap the count. */
export function normalizeTags(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const entry of value) {
    const tag = cleanTagName(entry);
    const key = tagKey(tag);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    tags.push(tag);
    if (tags.length >= MAX_TAGS_PER_SOUND) break;
  }
  return tags;
}

export function soundHasTag(tags: readonly string[] | undefined, tag: string): boolean {
  const key = tagKey(tag);
  return Boolean(key) && (tags ?? []).some((entry) => tagKey(entry) === key);
}

/**
 * Every distinct tag in the library, sorted A-Z without regard to case.
 * The first spelling found is kept when two sounds differ only by case.
 */
export function libraryTags(sounds: readonly { tags?: readonly string[] }[]): string[] {
  const byKey = new Map<string, string>();
  for (const sound of sounds) {
    for (const raw of sound.tags ?? []) {
      const tag = cleanTagName(raw);
      const key = tagKey(tag);
      if (key && !byKey.has(key)) byKey.set(key, tag);
    }
  }
  return [...byKey.values()].sort(
    (a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }) || a.localeCompare(b),
  );
}
