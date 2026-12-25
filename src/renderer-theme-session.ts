/** Session-only theme/CSS guards shared by the renderer theme modules. */
import { SAFE_MODE_NOTICE, THEME_CSS_DISABLED_MESSAGE } from './shared/safe-mode.js';

export { SAFE_MODE_NOTICE };

export function isSafeModeSession(): boolean {
  return typeof window !== 'undefined' && window.api?.safeMode === true;
}

/** Safe mode skips both theme.css and snippets; --disable-theme-css skips only custom CSS. */
export function isThemeCssSkipped(): boolean {
  if (typeof window === 'undefined' || !window.api) return false;
  return window.api.safeMode === true || window.api.themeCssDisabled === true;
}

export function themeCssSessionMessage(): string {
  return isSafeModeSession()
    ? 'Custom CSS is skipped in safe mode.'
    : THEME_CSS_DISABLED_MESSAGE;
}
