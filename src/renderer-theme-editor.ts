/**
 * Theme editor dialog, opened from the Themes panel.
 *
 * The editor changes the 16 core colours with live preview in the token layer.
 * Preview changes stay in the renderer; only Save writes through the theme
 * service in main. Cancel restores the previously active theme.
 */
import { $, h, toast } from './renderer-core.js';
import {
  CORE_COLOR_TOKENS,
  getTheme,
  themeCssFor,
  type ThemeEditorInfo,
  type ThemeSummary,
} from './shared/themes.js';
import {
  THEME_EDITOR_GROUPS,
  normalizeEditorHex,
  themeContrastWarning,
  type ThemeEditorToken,
} from './shared/theme-editor.js';
import { normalizeThemeCssText, validateThemeCss } from './shared/theme-css.js';
import { effectiveThemeTokens } from './shared/theme-effective.js';
import { errorText, getThemeManagementTarget, isThemeManagementBusy } from './renderer-theme-manage.js';

export type ThemeEditorSnapshot = {
  id: string;
  css: string;
  /** Loose custom CSS layer that was on the page when the preview started. */
  customCss?: string;
};

export type ThemeEditorHost = {
  getActiveTheme(): ThemeSummary | null;
  /** The theme picked in the Themes panel target picker, for the Edit button. */
  getEditTheme?(): ThemeSummary | null;
  /** True while another theme action (for example an accent save) is in flight. */
  isBusy(): boolean;
  /** Capture the active saved theme layer so Cancel can restore it exactly. */
  captureActiveTheme(): ThemeEditorSnapshot;
  /** Apply a draft token layer to the page without touching saved state. */
  applyPreview(css: string, id: string): void;
  /** Put the captured theme layer back after a cancelled session. */
  restoreTheme(snapshot: ThemeEditorSnapshot): Promise<void> | void;
  /** Apply the saved theme payload returned by main. */
  applyPayload(payload: unknown): void;
  /** Optional guard that lets custom CSS save or discard before a theme changes. */
  beforeSave?(): Promise<boolean>;
  /** Reload cards and accent controls after saving. */
  refresh(): Promise<void>;
  /** Move keyboard focus back to the theme card list. */
  focusThemeList(id: string): void;
};

type EditorRow = {
  color: HTMLInputElement;
  hex: HTMLInputElement;
  reset: HTMLButtonElement;
  error: HTMLElement;
};

type EditorSession = {
  info: ThemeEditorInfo;
  values: Record<string, string>;
  changedTokens: Set<string>;
  previousThemeId: string;
  previousSnapshot: ThemeEditorSnapshot;
  rows: Map<string, EditorRow>;
  invalidTokens: Set<string>;
};

let host: ThemeEditorHost | null = null;
let wired = false;
let opening = false;
let saving = false;
let restoring = false;
let session: EditorSession | null = null;

function apiReady(): boolean {
  return (
    typeof window.api?.getThemeEditor === 'function' &&
    typeof window.api?.saveThemeEditor === 'function'
  );
}

export function isThemeEditorOpen(): boolean {
  return session !== null || opening || saving || restoring;
}

function buttonTheme(): ThemeSummary | null {
  return host?.getEditTheme?.() ?? host?.getActiveTheme() ?? null;
}

function renderButton(theme: ThemeSummary | null): void {
  const button = $<HTMLButtonElement>('btnThemeEdit');
  if (!button) return;
  const available = apiReady();
  const builtIn = theme?.source === 'built-in';
  button.disabled =
    !available ||
    !theme ||
    opening ||
    saving ||
    restoring ||
    host?.isBusy() === true ||
    isThemeManagementBusy();
  button.title = !available
    ? 'Theme editing is not available right now.'
    : !theme
      ? 'Choose a theme first.'
      : builtIn
        ? `Edit "${theme.name}" (saves a custom copy)`
        : `Edit "${theme.name}"`;
}

/** Update the Edit button for the currently active theme card. */
export function renderThemeEditorButton(theme: ThemeSummary | null): void {
  renderButton(theme);
}

function normalizeEditorInfo(raw: unknown): ThemeEditorInfo | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Partial<ThemeEditorInfo>;
  if (typeof value.themeId !== 'string' || !value.themeId) return null;
  if (value.source !== 'built-in' && value.source !== 'user') return null;
  if (value.base !== 'dark' && value.base !== 'light') return null;
  if (typeof value.name !== 'string') return null;
  const rawValues = value.values && typeof value.values === 'object' ? value.values : {};
  const rawBaseValues = value.baseValues && typeof value.baseValues === 'object' ? value.baseValues : {};
  const values: Record<string, string> = {};
  const baseValues: Record<string, string> = {};
  for (const token of CORE_COLOR_TOKENS) {
    const hex = normalizeEditorHex((rawValues as Record<string, unknown>)[token]);
    const baseHex = normalizeEditorHex((rawBaseValues as Record<string, unknown>)[token]);
    if (!hex || !baseHex) return null;
    values[token] = hex;
    baseValues[token] = baseHex;
  }
  const overrides: Record<string, string> = {};
  if (value.overrides && typeof value.overrides === 'object') {
    for (const [token, colour] of Object.entries(value.overrides)) {
      if (typeof colour === 'string') overrides[token] = colour;
    }
  }
  let themeCss: string | undefined;
  if (typeof value.themeCss === 'string' && value.themeCss) {
    try {
      validateThemeCss(value.themeCss);
      themeCss = normalizeThemeCssText(value.themeCss);
    } catch {
      themeCss = undefined;
    }
  }
  return {
    themeId: value.themeId,
    source: value.source,
    name: value.name,
    description: typeof value.description === 'string' ? value.description : '',
    base: value.base,
    baseName:
      typeof value.baseName === 'string' && value.baseName
        ? value.baseName
        : value.base === 'light'
          ? 'Light'
          : 'Dark',
    copyName:
      typeof value.copyName === 'string' && value.copyName ? value.copyName : value.name,
    values,
    baseValues,
    overrides,
    ...(themeCss ? { themeCss } : {}),
  };
}

function previewTokens(current: EditorSession): Record<string, string> {
  const tokens: Record<string, string> = { ...getTheme(current.info.base).tokens };
  if (current.info.source === 'built-in') {
    Object.assign(tokens, current.values);
  } else {
    // Use the raw stored overrides for untouched tokens so translucent colours
    // keep their exact saved look until the user edits them.
    Object.assign(tokens, current.info.overrides);
    for (const token of current.changedTokens) tokens[token] = current.values[token];
  }
  return tokens;
}

function applyPreview(current: EditorSession): void {
  const tokens = previewTokens(current);
  const baseCss = themeCssFor(current.info.base, tokens);
  const css = current.info.themeCss ? `${baseCss}\n${current.info.themeCss}` : baseCss;
  host?.applyPreview(css, current.info.themeId);
}

function updateWarning(current: EditorSession): void {
  const el = $<HTMLElement>('themeEditorWarning');
  if (!el) return;
  // theme.css applies after the draft tokens, so the warning matches the
  // colours the preview and saved theme actually show.
  const effective = effectiveThemeTokens(previewTokens(current), current.info.themeCss);
  const warning = themeContrastWarning(effective);
  el.hidden = !warning;
  el.textContent = warning ?? '';
}

function setStatus(message: string, bad = false): void {
  const el = $<HTMLElement>('themeEditorStatus');
  if (!el) return;
  el.textContent = message;
  el.classList.toggle('bad', bad);
}

function updateRowReset(current: EditorSession, token: string): void {
  const row = current.rows.get(token);
  if (!row) return;
  const label = THEME_EDITOR_GROUPS.flatMap((group) => group.tokens).find(
    (entry) => entry.token === token,
  );
  const name = label?.label ?? token;
  const atBase = current.values[token].toLowerCase() === current.info.baseValues[token].toLowerCase();
  row.reset.disabled = saving || atBase;
  row.reset.title = `Reset ${name} to the ${current.info.baseName} value`;
  row.reset.setAttribute('aria-label', `Reset ${name} to the ${current.info.baseName} value`);
}

function updateControls(current: EditorSession): void {
  const saveBtn = $<HTMLButtonElement>('btnThemeEditorSave');
  const cancelBtn = $<HTMLButtonElement>('btnThemeEditorCancel');
  const closeBtn = $<HTMLButtonElement>('btnThemeEditorClose');
  if (saveBtn) saveBtn.disabled = saving;
  if (cancelBtn) cancelBtn.disabled = saving;
  if (closeBtn) closeBtn.disabled = saving;
  const name = $<HTMLInputElement>('themeEditorName');
  const description = $<HTMLInputElement>('themeEditorDescription');
  const builtIn = current.info.source === 'built-in';
  if (name) name.disabled = saving || builtIn;
  if (description) description.disabled = saving || builtIn;
  for (const [token, row] of current.rows) {
    row.color.disabled = saving;
    row.hex.disabled = saving;
    updateRowReset(current, token);
  }
}

function setTokenValue(
  current: EditorSession,
  token: string,
  value: string,
  source: 'picker' | 'hex' | 'reset',
): void {
  const normalized = normalizeEditorHex(value);
  const row = current.rows.get(token);
  if (!normalized || !row) return;
  current.values[token] = normalized;
  current.changedTokens.add(token);
  current.invalidTokens.delete(token);
  row.color.value = normalized;
  if (source !== 'hex') row.hex.value = normalized;
  row.hex.removeAttribute('aria-invalid');
  row.error.hidden = true;
  row.error.textContent = '';
  updateRowReset(current, token);
  applyPreview(current);
  updateWarning(current);
  updateControls(current);
}

function markInvalidHex(current: EditorSession, token: string, row: EditorRow): void {
  current.invalidTokens.add(token);
  row.hex.setAttribute('aria-invalid', 'true');
  row.error.hidden = false;
  row.error.textContent = 'Use a colour like #6f4bf0.';
}

function clearHexError(row: EditorRow): void {
  row.hex.removeAttribute('aria-invalid');
  row.error.hidden = true;
  row.error.textContent = '';
}

function buildTokenRow(current: EditorSession, entry: ThemeEditorToken): HTMLElement {
  const key = entry.token.replace(/^--/, '');
  const colorId = `themeEditor-${key}-color`;
  const hexId = `themeEditor-${key}-hex`;
  const errorId = `themeEditor-${key}-error`;
  const value = current.values[entry.token];
  const color = h('input', {
    type: 'color',
    id: colorId,
    class: 'themeEditorColor',
    value,
    'aria-label': `${entry.label} colour picker`,
  });
  const hex = h('input', {
    type: 'text',
    id: hexId,
    class: 'edInput themeEditorHex',
    value,
    maxlength: '7',
    spellcheck: 'false',
    autocomplete: 'off',
    'aria-label': `${entry.label} hex value`,
    'aria-describedby': errorId,
  });
  const reset = h('button', {
    type: 'button',
    class: 'btn ghost small themeEditorReset',
    text: 'Reset',
  });
  const error = h('span', {
    id: errorId,
    class: 'themeEditorTokenError',
    role: 'alert',
  });
  error.hidden = true;
  const row: EditorRow = { color, hex, reset, error };
  current.rows.set(entry.token, row);

  color.addEventListener('input', () => setTokenValue(current, entry.token, color.value, 'picker'));
  hex.addEventListener('input', () => {
    if (normalizeEditorHex(hex.value)) {
      setTokenValue(current, entry.token, hex.value, 'hex');
    } else {
      markInvalidHex(current, entry.token, row);
    }
  });
  hex.addEventListener('change', () => {
    const normalized = normalizeEditorHex(hex.value);
    if (normalized) {
      hex.value = normalized;
      setTokenValue(current, entry.token, normalized, 'hex');
    } else {
      hex.value = current.values[entry.token];
      current.invalidTokens.delete(entry.token);
      clearHexError(row);
    }
  });
  reset.addEventListener('click', () => {
    if (saving) return;
    setTokenValue(current, entry.token, current.info.baseValues[entry.token], 'reset');
  });

  const label = h('label', { class: 'themeEditorTokenLabel', for: hexId, text: entry.label });
  return h(
    'div',
    { class: 'themeEditorRow', 'data-token': entry.token },
    label,
    h('div', { class: 'themeEditorInputs' }, color, hex, reset),
    error,
  );
}

function renderSession(current: EditorSession): void {
  const builtIn = current.info.source === 'built-in';
  const name = $<HTMLInputElement>('themeEditorName');
  const description = $<HTMLInputElement>('themeEditorDescription');
  const note = $<HTMLElement>('themeEditorNote');
  if (name) name.value = current.info.name;
  if (description) description.value = current.info.description;
  if (note) {
    note.textContent = builtIn
      ? `Saving creates a custom copy named "${current.info.copyName}"; ${current.info.name} stays unchanged. Colours you do not change keep the ${current.info.baseName} values.`
      : `Editing "${current.info.name}" in place. Colours you do not change keep the ${current.info.baseName} values.`;
  }
  setStatus('');
  const groupsEl = $<HTMLElement>('themeEditorGroups');
  if (groupsEl) {
    groupsEl.replaceChildren(
      ...THEME_EDITOR_GROUPS.map((group) =>
        h(
          'section',
          {
            class: 'themeEditorGroup',
            'aria-labelledby': `themeEditorGroup-${group.id}`,
          },
          h('h3', { id: `themeEditorGroup-${group.id}`, text: group.label }),
          ...group.tokens.map((entry) => buildTokenRow(current, entry)),
        ),
      ),
    );
  }
  updateWarning(current);
  updateControls(current);
}

function closeDialog(): void {
  const dialog = $<HTMLDialogElement>('themeEditorDialog');
  if (dialog?.open) dialog.close();
}

async function rollback(current: EditorSession): Promise<void> {
  session = null;
  restoring = true;
  closeDialog();
  renderButton(buttonTheme());
  try {
    await host?.restoreTheme(current.previousSnapshot);
  } catch {
    toast('Could not restore the previous theme.', true);
  } finally {
    restoring = false;
    renderButton(buttonTheme());
    host?.focusThemeList(current.previousThemeId);
  }
}

async function cancelEditor(): Promise<void> {
  if (saving) return;
  const current = session;
  if (!current) {
    closeDialog();
    return;
  }
  await rollback(current);
}

async function saveEditor(): Promise<void> {
  if (saving || opening) return;
  const current = session;
  if (!current) return;
  for (const token of CORE_COLOR_TOKENS) {
    const row = current.rows.get(token);
    if (!row) continue;
    if (!normalizeEditorHex(row.hex.value)) markInvalidHex(current, token, row);
  }
  if (current.invalidTokens.size > 0) {
    setStatus('Fix the highlighted colours before saving.', true);
    const firstToken = CORE_COLOR_TOKENS.find((token) => current.invalidTokens.has(token));
    if (firstToken) current.rows.get(firstToken)?.hex.focus();
    return;
  }
  const nameInput = $<HTMLInputElement>('themeEditorName');
  const descriptionInput = $<HTMLInputElement>('themeEditorDescription');
  if (current.info.source === 'user' && nameInput && !nameInput.value.trim()) {
    setStatus('Enter a theme name.', true);
    nameInput.focus();
    return;
  }
  if (!apiReady()) {
    setStatus('Theme editing is not available right now.', true);
    return;
  }
  if (host?.beforeSave) {
    const allowed = await host.beforeSave();
    if (!allowed) return;
  }
  saving = true;
  setStatus('');
  updateControls(current);
  try {
    const result = await window.api.saveThemeEditor({
      themeId: current.info.themeId,
      ...(current.info.source === 'user'
        ? {
            name: nameInput?.value ?? current.info.name,
            description: descriptionInput?.value ?? current.info.description,
          }
        : {}),
      tokens: { ...current.values },
      changedTokens: [...current.changedTokens],
    });
    host?.applyPayload(result.active);
    await host?.refresh();
    session = null;
    saving = false;
    closeDialog();
    renderButton(buttonTheme());
    host?.focusThemeList(result.id);
    toast(result.created ? `Theme "${result.name}" created.` : `Theme "${result.name}" saved.`);
  } catch (err) {
    saving = false;
    const message = `Could not save theme: ${errorText(err)}`;
    setStatus(message, true);
    toast(message, true);
    updateControls(current);
    $<HTMLButtonElement>('btnThemeEditorSave')?.focus();
  }
}

/** Open the editor for the theme picked in the target picker (or a given theme). */
export async function openThemeEditor(themeOverride?: ThemeSummary | null): Promise<void> {
  if (opening || saving || restoring || host?.isBusy() || isThemeManagementBusy()) return;
  const theme = themeOverride ?? host?.getEditTheme?.() ?? host?.getActiveTheme() ?? null;
  if (!theme) {
    toast('Choose a theme first.', true);
    return;
  }
  if (!apiReady()) {
    toast('Theme editing is not available right now.', true);
    return;
  }
  const activeBefore = host?.getActiveTheme() ?? null;
  const previousThemeId = activeBefore?.id ?? theme.id;
  const previousSnapshot = host?.captureActiveTheme() ?? { id: previousThemeId, css: '' };
  opening = true;
  renderButton(theme);
  try {
    const raw = await window.api.getThemeEditor(theme.id);
    const info = normalizeEditorInfo(raw);
    if (!info) throw new Error('The theme editor returned invalid data.');
    const dialog = $<HTMLDialogElement>('themeEditorDialog');
    if (!dialog) throw new Error('The theme editor dialog is missing.');
    const next: EditorSession = {
      info,
      values: { ...info.values },
      changedTokens: new Set(),
      previousThemeId,
      previousSnapshot,
      rows: new Map(),
      invalidTokens: new Set(),
    };
    session = next;
    renderSession(next);
    dialog.showModal();
    applyPreview(next);
    const firstFocus =
      info.source === 'user'
        ? $<HTMLInputElement>('themeEditorName')
        : next.rows.get('--bg')?.hex;
    firstFocus?.focus();
  } catch (err) {
    session = null;
    toast(`Could not open theme editor: ${errorText(err)}`, true);
  } finally {
    opening = false;
    renderButton(buttonTheme());
  }
}

/** Wire the Edit button, editor controls and dialog events once. */
export function initThemeEditor(nextHost: ThemeEditorHost): void {
  host = nextHost;
  if (wired) {
    renderButton(buttonTheme());
    return;
  }
  wired = true;
  $<HTMLButtonElement>('btnThemeEdit')?.addEventListener('click', () =>
    void openThemeEditor(getThemeManagementTarget()),
  );
  $<HTMLButtonElement>('btnThemeEditorCancel')?.addEventListener('click', () => void cancelEditor());
  $<HTMLButtonElement>('btnThemeEditorClose')?.addEventListener('click', () => void cancelEditor());
  $<HTMLButtonElement>('btnThemeEditorSave')?.addEventListener('click', () => void saveEditor());
  const dialog = $<HTMLDialogElement>('themeEditorDialog');
  dialog?.addEventListener('cancel', (event) => {
    event.preventDefault();
    void cancelEditor();
  });
  dialog?.addEventListener('close', () => {
    if (session) void rollback(session);
  });
  renderButton(buttonTheme());
}
