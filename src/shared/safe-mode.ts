/** Session-only safe mode constants shared by main and the renderer. */
export const SAFE_MODE_FLAG = '--safe-mode';
export const DISABLE_THEME_CSS_FLAG = '--disable-theme-css';
export const RESET_THEME_FLAG = '--reset-theme';
export const SAFE_MODE_NOTICE =
  'Safe mode is on. Your theme and custom CSS are skipped this session.';
export const SAFE_MODE_THEME_BLOCK_MESSAGE =
  'Safe mode is on. Theme changes are skipped this session. Restart normally to change the theme.';
export const SAFE_MODE_CSS_BLOCK_MESSAGE =
  'Safe mode is on. Custom CSS is skipped this session. Restart normally to change it.';
export const THEME_CSS_DISABLED_MESSAGE =
  'Custom CSS is disabled for this session. Start Sidetone normally to use custom CSS.';
export const SAFE_MODE_RESTORE_BLOCK_MESSAGE =
  'Profile restore is not available in safe mode. Restart normally to restore a profile.';
export const STARTUP_ESCAPE_MIN_MS = 450;

export type SessionMode = {
  safeMode: boolean;
  themeCssDisabled: boolean;
};

/** Read the startup flags. Safe mode always skips theme CSS as well. */
export function sessionModeFromArgv(argv: readonly string[]): SessionMode {
  const safeMode = argv.includes(SAFE_MODE_FLAG);
  return {
    safeMode,
    themeCssDisabled: safeMode || argv.includes(DISABLE_THEME_CSS_FLAG),
  };
}
