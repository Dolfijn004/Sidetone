/**
 * Main-process helpers for safe mode: early Escape detection, relaunch
 * arguments and the small startup gate shown while the main window loads.
 */
import {
  DISABLE_THEME_CSS_FLAG,
  RESET_THEME_FLAG,
  SAFE_MODE_FLAG,
  STARTUP_ESCAPE_MIN_MS,
} from '../src/shared/safe-mode.js';

export type StartupEscapeWatcher = {
  /** Record one Electron input event. Returns true once Escape was held. */
  handleInput(input: unknown): boolean;
  readonly triggered: boolean;
  /** Milliseconds left before the startup gate may close. */
  remainingMs(): number;
};

/** True for a pressed Escape key, including Windows/Linux auto-repeat. */
export function isEscapeInput(input: unknown): boolean {
  if (!input || typeof input !== 'object') return false;
  const value = input as { type?: unknown; key?: unknown; code?: unknown; keyCode?: unknown };
  const type = typeof value.type === 'string' ? value.type.toLowerCase() : '';
  if (type !== 'keydown' && type !== 'rawkeydown') return false;
  const key = typeof value.key === 'string' ? value.key.toLowerCase() : '';
  const code = typeof value.code === 'string' ? value.code.toLowerCase() : '';
  const keyCode = typeof value.keyCode === 'string' ? value.keyCode.toLowerCase() : '';
  return key === 'escape' || key === 'esc' || code === 'escape' || keyCode === 'escape' || keyCode === 'esc';
}

/**
 * Keep the startup gate open for a short minimum period, so holding Escape
 * still works when the main window itself loads very quickly.
 */
export function createStartupEscapeWatcher(
  options: { minimumMs?: number; now?: () => number } = {},
): StartupEscapeWatcher {
  const minimumMs = options.minimumMs ?? STARTUP_ESCAPE_MIN_MS;
  const now = options.now ?? (() => Date.now());
  const startedAt = now();
  let triggered = false;
  return {
    handleInput(input: unknown): boolean {
      if (isEscapeInput(input)) triggered = true;
      return triggered;
    },
    get triggered(): boolean {
      return triggered;
    },
    remainingMs(): number {
      return Math.max(0, minimumMs - (now() - startedAt));
    },
  };
}

/** Minimal window shape used by the startup load helpers and their tests. */
export type StartupLoadWindow = {
  isDestroyed(): boolean;
  once(event: string, listener: () => void): unknown;
  removeListener(event: string, listener: () => void): unknown;
  webContents: {
    once(event: string, listener: () => void): unknown;
    removeListener(event: string, listener: () => void): unknown;
    reload(): void;
  };
};

/** Wait for the next main-window load; never resolves just because the page is idle now. */
export function waitForWindowLoad(win: StartupLoadWindow): Promise<void> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (): void => {
      if (done) return;
      done = true;
      win.webContents.removeListener('did-finish-load', finish);
      win.webContents.removeListener('did-fail-load', finish);
      win.removeListener('closed', finish);
      resolve();
    };
    win.webContents.once('did-finish-load', finish);
    win.webContents.once('did-fail-load', finish);
    win.once('closed', finish);
  });
}

/**
 * Load the hidden main window while the startup gate still listens for Escape.
 * The gate stays up for a short minimum period, so a fast window load cannot
 * skip the key check. If Escape arrives during that period, reload once with
 * safe mode active and wait for that reload before the window may be shown.
 */
export async function loadStartupWindow(
  win: StartupLoadWindow,
  options: {
    watcher: { remainingMs(): number } | null;
    isSafeMode(): boolean;
    wait(ms: number): Promise<void>;
  },
): Promise<void> {
  let loadedSafe = options.isSafeMode();
  await waitForWindowLoad(win);
  while (!win.isDestroyed()) {
    const remaining = options.watcher?.remainingMs() ?? 0;
    if (remaining > 0) await options.wait(remaining);
    if (options.isSafeMode() === loadedSafe) break;
    loadedSafe = options.isSafeMode();
    const loaded = waitForWindowLoad(win);
    win.webContents.reload();
    await loaded;
  }
}

/**
 * Arguments for `app.relaunch`. A normal restart removes safe mode and the
 * session-only CSS flag. `--reset-theme` is a one-start flag and is not repeated.
 */
export function relaunchArgs(argv: readonly string[], safeMode: boolean): string[] {
  const args = argv
    .slice(1)
    .filter((arg) => arg !== SAFE_MODE_FLAG && arg !== DISABLE_THEME_CSS_FLAG && arg !== RESET_THEME_FLAG);
  if (safeMode) args.push(SAFE_MODE_FLAG);
  return args;
}

/** Small English gate shown before the main window is ready. */
export const STARTUP_GATE_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Sidetone</title>
    <style>
      html, body { margin: 0; height: 100%; background: #0b0d12; color: #e9edf6; }
      body { display: flex; align-items: center; justify-content: center; font-family: "Segoe UI", system-ui, sans-serif; }
      .card { text-align: center; padding: 16px; }
      .name { font-size: 16px; font-weight: 600; letter-spacing: 0.1px; }
      .line { margin-top: 8px; color: #b3a5ff; font-size: 12px; }
    </style>
  </head>
  <body>
    <div class="card">
      <div class="name">Sidetone</div>
      <div class="line">Starting… Hold Esc to start in safe mode.</div>
    </div>
  </body>
</html>`;
