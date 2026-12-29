/** Shared custom theme id rules, kept separate so theme format and CSS modules do not cycle. */
export const MAX_THEME_ID_LENGTH = 64;
export const USER_THEME_ID_RE = /^user-[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function isUserThemeId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= MAX_THEME_ID_LENGTH &&
    USER_THEME_ID_RE.test(value)
  );
}
