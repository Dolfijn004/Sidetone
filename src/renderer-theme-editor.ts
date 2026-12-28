/**
 * Full-page theme colour editor, opened from the Themes page.
 *
 * The editor changes all 71 colour tokens in seven collapsible groups with
 * live preview in the token layer. Preview changes stay in the renderer; only
 * Save writes through the theme service in main. Cancel, Back and Escape
 * restore the previously active theme.
 */
import { $, h, setView, toast, type ViewName } from './renderer-core.js';
import {
  COLOR_TOKENS,
  CORE_COLOR_TOKENS,
  getTheme,
  themeCssFor,
  type ThemeEditorInfo,
  type ThemeSummary,
} from './shared/themes.js';
import {
  THEME_EDITOR_ACCENT_SWATCHES,
  THEME_EDITOR_GROUPS,
  editorPickerHex,
  normalizeEditorHex,
  themeContrastWarning,
  type ThemeEditorToken,
} from './shared/theme-editor.js';
import { normalizeThemeCssText, validateThemeCss } from './shared/theme-css.js';
import { effectiveThemeTokens } from './shared/theme-effective.js';
import { errorText, getThemeManagementTarget, isThemeManagementBusy } from './renderer-theme-manage.js';
import { isSafeModeSession } from './renderer-theme-session.js';

export type ThemeEditorSnapshot = {
  id: string;
  css: string;
  /** Loose custom CSS layer that was on the page when the preview started. */
  customCss?: string;
};

export type ThemeEditorHost = {
  getActiveTheme(): ThemeSummary | null;
  /** The theme picked in the Themes page card list, for the Edit button. */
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
  /** Name of the active custom CSS snippet that overrides the colours, or null. */
  getCssOverride?(): { name: string } | null;
  /** Optional guard that lets custom CSS save or discard before a theme changes. */
  beforeSave?(): Promise<boolean>;
  /** Reload cards and accent controls after saving. */
  refresh(): Promise<void>;
  /** Move keyboard focus back to the theme card list. */
  focusThemeList(id: string): void;
};

type EditorRow = {
  entry: ThemeEditorToken;
  groupId: string;
  row: HTMLElement;
  color: HTMLInputElement;
  hex: HTMLInputElement;
  reset: HTMLButtonElement;
  error: HTMLElement;
};

type EditorGroup = {
  id: string;
  section: HTMLElement;
  toggle: HTMLButtonElement;
  body: HTMLElement;
  rows: EditorRow[];
};

type EditorUnsavedChoice = 'save' | 'discard' | 'cancel';

type EditorSession = {
  info: ThemeEditorInfo;
  values: Record<string, string>;
  initialValues: Record<string, string>;
  /** Reset targets: the built-in's own colours, or the base colours of a custom theme. */
  resetValues: Record<string, string>;
  resetLabel: string;
  changedTokens: Set<string>;
  previousThemeId: string;
  previousSnapshot: ThemeEditorSnapshot;
  rows: Map<string, EditorRow>;
  groups: Map<string, EditorGroup>;
  invalidTokens: Set<string>;
  expandedGroups: Set<string>;
  searchCollapsed: Set<string>;
  query: string;
  initialName: string;
  initialDescription: string;
};

let host: ThemeEditorHost | null = null;
let wired = false;
let opening = false;
let saving = false;
let restoring = false;
let switching = false;
let session: EditorSession | null = null;
let pendingEditorUnsaved: ((choice: EditorUnsavedChoice) => void) | null = null;

const DEFAULT_EXPANDED_GROUPS = ['core', 'surfaces'];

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
  const safeMode = isSafeModeSession();
  const available = apiReady();
  const builtIn = theme?.source === 'built-in';
  button.disabled =
    safeMode ||
    !available ||
    !theme ||
    opening ||
    saving ||
    restoring ||
    host?.isBusy() === true ||
    isThemeManagementBusy();
  button.title = safeMode
    ? 'Theme editing is off in safe mode.'
    : !available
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
  for (const token of COLOR_TOKENS) {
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
    // Keep the built-in's raw optional colours (some built-ins change deck
    // colours from their base) and overlay the edited values on top.
    Object.assign(tokens, getTheme(current.info.themeId).tokens);
    for (const token of CORE_COLOR_TOKENS) tokens[token] = current.values[token];
    for (const token of current.changedTokens) tokens[token] = current.values[token];
  } else {
    // Use the raw stored overrides for untouched tokens so translucent colours
    // keep their exact saved look until the user edits them.
    Object.assign(tokens, current.info.overrides);
    for (const token of current.changedTokens) tokens[token] = current.values[token];
  }
  return tokens;
}

function previewCss(current: EditorSession): string {
  const baseCss = themeCssFor(current.info.base, previewTokens(current));
  return current.info.themeCss ? `${baseCss}\n${current.info.themeCss}` : baseCss;
}

function effectivePreview(current: EditorSession): Record<string, string> {
  return effectiveThemeTokens(previewTokens(current), current.info.themeCss);
}

function applyPreview(current: EditorSession): void {
  host?.applyPreview(previewCss(current), current.info.themeId);
}

function updateWarning(current: EditorSession): void {
  const el = $<HTMLElement>('themeEditorWarning');
  if (!el) return;
  // theme.css applies after the draft tokens, so the warning matches the
  // colours the preview and saved theme actually show.
  const effective = effectiveThemeTokens(previewTokens(current), current.info.themeCss);
  // Built-in themes never warn while untouched; custom themes and edited
  // copies of built-ins do.
  const builtIn = current.info.source === 'built-in';
  const warning = themeContrastWarning(effective, { builtIn, edited: builtIn && isDirty(current) });
  el.hidden = !warning;
  el.textContent = warning ?? '';
}

/** Warn when an enabled custom CSS snippet overrides the colours edited here. */
function updateCssNotice(): void {
  const el = $<HTMLElement>('themeEditorCssNotice');
  if (!el) return;
  const override = host?.getCssOverride?.() ?? null;
  el.hidden = !override;
  if (!override) {
    el.textContent = '';
    return;
  }
  el.textContent = override.name
    ? `Custom CSS snippet "${override.name}" is on and overrides these colours. Turn it off or edit the snippet to see the colours you edit here.`
    : 'Your custom CSS is on and overrides these colours. Turn it off or edit your CSS to see the colours you edit here.';
}

function setStatus(message: string, bad = false): void {
  const el = $<HTMLElement>('themeEditorStatus');
  if (!el) return;
  el.textContent = message;
  el.classList.toggle('bad', bad);
}

function currentNameValue(current: EditorSession): string {
  const input = $<HTMLInputElement>('themeEditorName');
  return current.info.source === 'user' && input ? input.value : current.info.name;
}

function currentDescriptionValue(current: EditorSession): string {
  const input = $<HTMLInputElement>('themeEditorDescription');
  return current.info.source === 'user' && input ? input.value : current.info.description;
}

function isDirty(current: EditorSession): boolean {
  if (current.invalidTokens.size > 0) return true;
  if (current.info.source === 'user') {
    if (currentNameValue(current) !== current.initialName) return true;
    if (currentDescriptionValue(current) !== current.initialDescription) return true;
  }
  return COLOR_TOKENS.some((token) => current.values[token] !== current.initialValues[token]);
}

function updateDirty(current: EditorSession): void {
  const el = $<HTMLElement>('themeEditorDirty');
  if (!el) return;
  el.hidden = !isDirty(current);
  el.textContent = 'Unsaved changes.';
}

function updateRowReset(current: EditorSession, token: string): void {
  const row = current.rows.get(token);
  if (!row) return;
  const name = row.entry.label;
  const atBase = current.values[token].toLowerCase() === current.resetValues[token].toLowerCase();
  row.reset.disabled = saving || atBase;
  row.reset.title = `Reset ${name} to the ${current.resetLabel} value`;
  row.reset.setAttribute('aria-label', `Reset ${name} to the ${current.resetLabel} value`);
}

function updateSwatches(effective: Record<string, string>): void {
  const hostEl = $<HTMLElement>('themeEditorSwatches');
  if (!hostEl) return;
  for (const button of [...hostEl.querySelectorAll<HTMLButtonElement>('.themeEditorSwatch')]) {
    const hex = button.getAttribute('data-hex') ?? '';
    button.setAttribute('aria-pressed', String((effective['--accent'] ?? '').toLowerCase() === hex));
  }
}

function updateControls(current: EditorSession): void {
  const saveBtn = $<HTMLButtonElement>('btnThemeEditorSave');
  const cancelBtn = $<HTMLButtonElement>('btnThemeEditorCancel');
  const backBtn = $<HTMLButtonElement>('btnThemeEditorBack');
  const resetAllBtn = $<HTMLButtonElement>('btnThemeEditorResetAll');
  const search = $<HTMLInputElement>('themeColourSearch');
  if (saveBtn) saveBtn.disabled = saving;
  if (cancelBtn) cancelBtn.disabled = saving;
  if (backBtn) backBtn.disabled = saving;
  if (resetAllBtn) resetAllBtn.disabled = saving;
  if (search) search.disabled = saving;
  const builtIn = current.info.source === 'built-in';
  const fields = $<HTMLElement>('themeEditorFields');
  if (fields) fields.hidden = builtIn;
  const name = $<HTMLInputElement>('themeEditorName');
  const description = $<HTMLInputElement>('themeEditorDescription');
  if (name) name.disabled = saving || builtIn;
  if (description) description.disabled = saving || builtIn;
  for (const [token, row] of current.rows) {
    row.color.disabled = saving;
    row.hex.disabled = saving;
    updateRowReset(current, token);
  }
  for (const button of [
    ...($<HTMLElement>('themeEditorSwatches')?.querySelectorAll<HTMLButtonElement>('.themeEditorSwatch') ?? []),
  ]) {
    button.disabled = saving;
  }
  updateDirty(current);
}

function updatePreviewCard(current: EditorSession): void {
  const info = current.info;
  const effective = effectivePreview(current);
  const nameEl = $<HTMLElement>('themeEditorPreviewName');
  if (nameEl) nameEl.textContent = currentNameValue(current).trim() || info.name;
  const metaEl = $<HTMLElement>('themeEditorPreviewMeta');
  if (metaEl) {
    metaEl.textContent = `${info.source === 'user' ? 'Custom theme' : 'Built-in theme'} · based on ${info.baseName}`;
  }
  const note = $<HTMLElement>('themeEditorNote');
  if (note) {
    note.textContent =
      info.source === 'built-in'
        ? `Saving creates a custom copy named "${info.copyName}"; ${info.name} stays unchanged. Colours you do not change keep their saved values.`
        : `Editing "${info.name}" in place. Colours you do not change keep their saved values.`;
  }
  const mock = $<HTMLElement>('themeEditorPreviewMock');
  if (mock) {
    const vars: Record<string, string> = {
      '--mock-bg': effective['--bg'],
      '--mock-sidebar': effective['--sidebar'],
      '--mock-surface': effective['--surface'],
      '--mock-surface-2': effective['--surface-2'],
      '--mock-line': effective['--line'],
      '--mock-text': effective['--text'],
      '--mock-accent': effective['--accent'],
      '--mock-muted': effective['--muted'],
    };
    if (typeof mock.style.setProperty === 'function') {
      for (const [name, value] of Object.entries(vars)) mock.style.setProperty(name, value);
    } else {
      mock.style.backgroundColor = effective['--bg'];
    }
  }
  updateSwatches(effective);
}

function renderSwatches(current: EditorSession): void {
  const hostEl = $<HTMLElement>('themeEditorSwatches');
  if (!hostEl) return;
  hostEl.replaceChildren(
    ...THEME_EDITOR_ACCENT_SWATCHES.map((swatch) => {
      const button = h('button', {
        type: 'button',
        class: 'themeEditorSwatch',
        'data-hex': swatch.hex,
        title: `Use accent ${swatch.hex} (${swatch.label})`,
        'aria-label': `Set accent to ${swatch.hex}`,
        style: `background-color: ${swatch.hex}`,
      });
      button.addEventListener('click', () => {
        if (saving) return;
        setTokenValue(current, '--accent', swatch.hex, 'picker');
      });
      return button;
    }),
  );
}

function markInvalidHex(current: EditorSession, token: string, row: EditorRow): void {
  current.invalidTokens.add(token);
  row.hex.setAttribute('aria-invalid', 'true');
  row.error.hidden = false;
  row.error.textContent = 'Use a colour like #6f4bf0 or #6f4bf080.';
  updateDirty(current);
}

function clearHexError(row: EditorRow): void {
  row.hex.removeAttribute('aria-invalid');
  row.error.hidden = true;
  row.error.textContent = '';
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
  if (normalized === current.initialValues[token]) current.changedTokens.delete(token);
  else current.changedTokens.add(token);
  current.invalidTokens.delete(token);
  const surface = effectivePreview(current)['--surface'] ?? '#000000';
  row.color.value = editorPickerHex(normalized, surface);
  if (source !== 'hex') row.hex.value = normalized;
  clearHexError(row);
  updateRowReset(current, token);
  applyPreview(current);
  updateWarning(current);
  updatePreviewCard(current);
  applyGroupVisibility(current);
  updateControls(current);
}

function matchesQuery(current: EditorSession, row: EditorRow, query: string): boolean {
  if (!query) return true;
  const token = row.entry.token.toLowerCase();
  const label = row.entry.label.toLowerCase();
  const value = current.values[row.entry.token].toLowerCase();
  return token.includes(query) || label.includes(query) || value.includes(query);
}

function applyGroupVisibility(current: EditorSession): void {
  const query = current.query.trim().toLowerCase();
  let visibleCount = 0;
  for (const group of current.groups.values()) {
    let matches = 0;
    for (const row of group.rows) {
      const match = matchesQuery(current, row, query);
      row.row.hidden = !match;
      if (match) matches += 1;
    }
    const hasMatch = matches > 0;
    group.section.hidden = query ? !hasMatch : false;
    let open: boolean;
    if (query) open = hasMatch && !current.searchCollapsed.has(group.id);
    else open = current.expandedGroups.has(group.id);
    group.body.hidden = !open;
    group.toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    visibleCount += matches;
  }
  const empty = $<HTMLElement>('themeColourEmpty');
  if (empty) {
    empty.hidden = !(query && visibleCount === 0);
    empty.textContent = query ? `No colours match "${current.query.trim()}".` : '';
  }
  const summary = $<HTMLElement>('themeColoursSummary');
  if (summary) {
    summary.textContent = query
      ? `${visibleCount} of ${COLOR_TOKENS.length} colours match`
      : `All ${COLOR_TOKENS.length} colours, grouped by part of the app`;
  }
}

function buildTokenRow(
  current: EditorSession,
  entry: ThemeEditorToken,
  groupId: string,
  effective: Record<string, string>,
): EditorRow {
  const key = entry.token.replace(/^--/, '');
  const colorId = `themeEditor-${key}-color`;
  const hexId = `themeEditor-${key}-hex`;
  const errorId = `themeEditor-${key}-error`;
  const value = current.values[entry.token];
  const color = h('input', {
    type: 'color',
    id: colorId,
    class: 'themeEditorColor',
    value: editorPickerHex(value, effective['--surface'] ?? '#000000'),
    'aria-label': `${entry.label} colour picker`,
  });
  const hex = h('input', {
    type: 'text',
    id: hexId,
    class: 'edInput themeEditorHex',
    value,
    maxlength: '9',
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
  const rowEl = h(
    'div',
    { class: 'themeEditorRow', 'data-token': entry.token, 'data-group': groupId },
    h(
      'div',
      { class: 'themeEditorRowLine' },
      color,
      h(
        'label',
        { class: 'themeEditorTokenLabel', for: hexId },
        h('span', { class: 'themeEditorTokenName', text: entry.label }),
        h('span', { class: 'themeEditorTokenCode', text: entry.token }),
      ),
      hex,
      reset,
    ),
    error,
  );
  const row: EditorRow = { entry, groupId, row: rowEl, color, hex, reset, error };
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
      updateDirty(current);
    }
  });
  reset.addEventListener('click', () => {
    if (saving) return;
    setTokenValue(current, entry.token, current.resetValues[entry.token], 'reset');
  });
  return row;
}

function renderGroups(current: EditorSession): void {
  current.rows.clear();
  current.groups.clear();
  current.expandedGroups = new Set(DEFAULT_EXPANDED_GROUPS);
  current.searchCollapsed = new Set();
  current.query = '';
  current.invalidTokens.clear();
  const groupsEl = $<HTMLElement>('themeEditorGroups');
  if (!groupsEl) return;
  const effective = effectivePreview(current);
  const groupNodes = THEME_EDITOR_GROUPS.map((group) => {
    const bodyId = `themeEditorGroupBody-${group.id}`;
    const body = h('div', { class: 'themeEditorGroupBody', id: bodyId });
    const toggle = h(
      'button',
      {
        type: 'button',
        class: 'themeEditorGroupToggle',
        'aria-expanded': 'false',
        'aria-controls': bodyId,
      },
      h('span', { class: 'themeEditorGroupChevron', 'aria-hidden': 'true', text: '▾' }),
      h('span', { class: 'themeEditorGroupLabel', text: group.label }),
      h('span', { class: 'themeEditorGroupCount', text: String(group.tokens.length) }),
    );
    const rows = group.tokens.map((entry) => buildTokenRow(current, entry, group.id, effective));
    body.append(h('div', { class: 'themeEditorRows' }, ...rows.map((row) => row.row)));
    const section = h(
      'section',
      {
        class: 'themeEditorGroup',
        'data-group-id': group.id,
      },
      h('h3', { class: 'themeEditorGroupHeading' }, toggle),
      body,
    );
    toggle.addEventListener('click', () => {
      if (saving) return;
      if (current.query.trim()) {
        if (current.searchCollapsed.has(group.id)) current.searchCollapsed.delete(group.id);
        else current.searchCollapsed.add(group.id);
      } else if (current.expandedGroups.has(group.id)) {
        current.expandedGroups.delete(group.id);
      } else {
        current.expandedGroups.add(group.id);
      }
      applyGroupVisibility(current);
    });
    current.groups.set(group.id, { id: group.id, section, toggle, body, rows });
    return section;
  });
  groupsEl.replaceChildren(...groupNodes);
  applyGroupVisibility(current);
}

function renderSession(current: EditorSession): void {
  const builtIn = current.info.source === 'built-in';
  const title = $<HTMLElement>('themeEditorTitle');
  if (title) title.textContent = `Edit ${current.info.name}`;
  const resetAll = $<HTMLButtonElement>('btnThemeEditorResetAll');
  if (resetAll) resetAll.title = `Reset all colours to the ${current.resetLabel} values`;
  const subtitle = $<HTMLElement>('themeEditorSubtitle');
  if (subtitle) {
    subtitle.textContent =
      'Simple editing: pick a colour for any part of the app. Changes preview live; click Save to keep them.';
  }
  const name = $<HTMLInputElement>('themeEditorName');
  const description = $<HTMLInputElement>('themeEditorDescription');
  if (name) name.value = current.info.name;
  if (description) description.value = current.info.description;
  const fields = $<HTMLElement>('themeEditorFields');
  if (fields) fields.hidden = builtIn;
  const search = $<HTMLInputElement>('themeColourSearch');
  if (search) search.value = '';
  setStatus('');
  renderSwatches(current);
  renderGroups(current);
  updatePreviewCard(current);
  updateWarning(current);
  updateCssNotice();
  updateControls(current);
}

function openEditorPage(): void {
  const main = $<HTMLElement>('themePageMain');
  const page = $<HTMLElement>('themeEditorPage');
  if (main) main.hidden = true;
  if (page) page.hidden = false;
}

function closeEditorPage(): void {
  const page = $<HTMLElement>('themeEditorPage');
  const main = $<HTMLElement>('themePageMain');
  if (page) page.hidden = true;
  if (main) main.hidden = false;
}

function closeResetDialog(): void {
  const dialog = $<HTMLDialogElement>('themeEditorResetDialog');
  if (dialog?.open) dialog.close();
}

function openResetDialog(): void {
  const current = session;
  if (!current || saving) return;
  const dialog = $<HTMLDialogElement>('themeEditorResetDialog');
  if (!dialog) return;
  const text = $<HTMLElement>('themeEditorResetText');
  if (text) {
    text.textContent = `This resets all ${COLOR_TOKENS.length} colours to the ${current.resetLabel} values. Your saved theme stays unchanged until you click Save.`;
  }
  updateControls(current);
  if (!dialog.open) dialog.showModal();
  $<HTMLButtonElement>('btnThemeEditorResetCancel')?.focus();
}

function confirmResetAll(): void {
  const current = session;
  if (!current || saving) return;
  closeResetDialog();
  current.invalidTokens.clear();
  for (const token of COLOR_TOKENS) {
    current.values[token] = current.resetValues[token];
  }
  for (const token of COLOR_TOKENS) {
    const value = current.resetValues[token];
    const row = current.rows.get(token);
    if (!row) continue;
    row.color.value = editorPickerHex(value, current.values['--surface'] ?? '#000000');
    row.hex.value = value;
    clearHexError(row);
    updateRowReset(current, token);
  }
  current.changedTokens = new Set(
    COLOR_TOKENS.filter((token) => current.values[token] !== current.initialValues[token]),
  );
  applyPreview(current);
  updateWarning(current);
  updatePreviewCard(current);
  applyGroupVisibility(current);
  updateControls(current);
  setStatus('');
  $<HTMLButtonElement>('btnThemeEditorResetAll')?.focus();
}

async function rollback(current: EditorSession, options: { focusList?: boolean } = {}): Promise<void> {
  session = null;
  restoring = true;
  closeResetDialog();
  closeEditorPage();
  renderButton(buttonTheme());
  try {
    await host?.restoreTheme(current.previousSnapshot);
  } catch {
    toast('Could not restore the previous theme.', true);
  } finally {
    restoring = false;
    renderButton(buttonTheme());
    if (options.focusList !== false) host?.focusThemeList(current.previousThemeId);
  }
}

function askEditorUnsaved(current: EditorSession): Promise<EditorUnsavedChoice> {
  return new Promise((resolve) => {
    const dialog = $<HTMLDialogElement>('themeEditorUnsavedDialog');
    if (!dialog) {
      resolve('cancel');
      return;
    }
    pendingEditorUnsaved = resolve;
    const text = $<HTMLElement>('themeEditorUnsavedText');
    if (text) {
      text.textContent = `Save your unsaved changes to "${current.info.name}" before switching panels?`;
    }
    dialog.showModal();
    $<HTMLButtonElement>('btnThemeEditorUnsavedCancel')?.focus();
  });
}

function finishEditorUnsaved(choice: EditorUnsavedChoice): void {
  const resolve = pendingEditorUnsaved;
  pendingEditorUnsaved = null;
  const dialog = $<HTMLDialogElement>('themeEditorUnsavedDialog');
  if (dialog?.open) dialog.close();
  resolve?.(choice);
}

async function cancelEditor(): Promise<void> {
  if (saving) return;
  closeResetDialog();
  const current = session;
  if (!current) {
    closeEditorPage();
    return;
  }
  await rollback(current);
}

async function saveEditor(options: { focusList?: boolean } = {}): Promise<boolean> {
  if (isSafeModeSession()) {
    setStatus('Theme editing is off in safe mode.', true);
    return false;
  }
  if (saving || opening) return false;
  const current = session;
  if (!current) return false;
  for (const token of COLOR_TOKENS) {
    const row = current.rows.get(token);
    if (!row) continue;
    if (!normalizeEditorHex(row.hex.value)) markInvalidHex(current, token, row);
  }
  if (current.invalidTokens.size > 0) {
    const firstToken = COLOR_TOKENS.find((token) => current.invalidTokens.has(token));
    const row = firstToken ? current.rows.get(firstToken) : undefined;
    if (row) {
      current.query = '';
      const search = $<HTMLInputElement>('themeColourSearch');
      if (search) search.value = '';
      current.searchCollapsed.clear();
      current.expandedGroups.add(row.groupId);
      applyGroupVisibility(current);
      row.row.scrollIntoView?.({ block: 'nearest' });
      row.hex.focus();
      setStatus(`Fix ${row.entry.label} (${row.entry.token}) before saving.`, true);
    } else {
      setStatus('Fix the highlighted colours before saving.', true);
    }
    return false;
  }
  const nameInput = $<HTMLInputElement>('themeEditorName');
  const descriptionInput = $<HTMLInputElement>('themeEditorDescription');
  if (current.info.source === 'user' && nameInput && !nameInput.value.trim()) {
    setStatus('Enter a theme name.', true);
    nameInput.focus();
    return false;
  }
  if (!apiReady()) {
    setStatus('Theme editing is not available right now.', true);
    return false;
  }
  if (host?.beforeSave) {
    const allowed = await host.beforeSave();
    if (!allowed) return false;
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
    closeResetDialog();
    closeEditorPage();
    renderButton(buttonTheme());
    if (options.focusList !== false) host?.focusThemeList(result.id);
    toast(result.created ? `Theme "${result.name}" created.` : `Theme "${result.name}" saved.`);
    return true;
  } catch (err) {
    saving = false;
    const message = `Could not save theme: ${errorText(err)}`;
    setStatus(message, true);
    toast(message, true);
    updateControls(current);
    $<HTMLButtonElement>('btnThemeEditorSave')?.focus();
    return false;
  }
}

/** Switch to another sidebar panel, closing the editor cleanly after the unsaved check. */
async function leaveEditorToView(view: ViewName, nav: HTMLElement | null): Promise<void> {
  if (switching) return;
  const current = session;
  if (!current || saving || opening || restoring) return;
  switching = true;
  try {
    if (isDirty(current)) {
      const choice = await askEditorUnsaved(current);
      if (choice === 'cancel') return;
      if (choice === 'save') {
        const saved = await saveEditor({ focusList: false });
        if (!saved) return;
      } else {
        await rollback(current, { focusList: false });
      }
    } else {
      await rollback(current, { focusList: false });
    }
    setView(view);
    nav?.focus?.();
  } finally {
    switching = false;
  }
}

/** Open the full-page editor for the selected theme card (or a given theme). */
export async function openThemeEditor(themeOverride?: ThemeSummary | null): Promise<void> {
  if (isSafeModeSession()) return;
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
    const page = $<HTMLElement>('themeEditorPage');
    const groupsEl = $<HTMLElement>('themeEditorGroups');
    if (!page || !groupsEl) throw new Error('The theme editor page is missing.');
    const resetValues =
      info.source === 'built-in' ? { ...info.values } : { ...info.baseValues };
    const resetLabel = info.source === 'built-in' ? info.name : info.baseName;
    const next: EditorSession = {
      info,
      values: { ...info.values },
      initialValues: { ...info.values },
      resetValues,
      resetLabel,
      changedTokens: new Set(),
      previousThemeId,
      previousSnapshot,
      rows: new Map(),
      groups: new Map(),
      invalidTokens: new Set(),
      expandedGroups: new Set(DEFAULT_EXPANDED_GROUPS),
      searchCollapsed: new Set(),
      query: '',
      initialName: info.name,
      initialDescription: info.description,
    };
    session = next;
    openEditorPage();
    renderSession(next);
    applyPreview(next);
    const firstFocus =
      info.source === 'user'
        ? $<HTMLInputElement>('themeEditorName')
        : next.rows.get('--bg')?.hex;
    firstFocus?.focus();
  } catch (err) {
    session = null;
    closeEditorPage();
    toast(`Could not open theme editor: ${errorText(err)}`, true);
  } finally {
    opening = false;
    renderButton(buttonTheme());
  }
}

/** Wire the Edit button and the full-page editor controls once. */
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
  $<HTMLButtonElement>('btnThemeEditorBack')?.addEventListener('click', () => void cancelEditor());
  $<HTMLButtonElement>('btnThemeEditorCancel')?.addEventListener('click', () => void cancelEditor());
  $<HTMLButtonElement>('btnThemeEditorSave')?.addEventListener('click', () => void saveEditor());
  $<HTMLButtonElement>('btnThemeEditorResetAll')?.addEventListener('click', () => openResetDialog());
  $<HTMLButtonElement>('btnThemeEditorResetCancel')?.addEventListener('click', () => {
    closeResetDialog();
    $<HTMLButtonElement>('btnThemeEditorResetAll')?.focus();
  });
  $<HTMLButtonElement>('btnThemeEditorResetConfirm')?.addEventListener('click', () => confirmResetAll());
  $<HTMLInputElement>('themeColourSearch')?.addEventListener('input', (event) => {
    const current = session;
    if (!current) return;
    current.query = (event.target as HTMLInputElement).value ?? '';
    current.searchCollapsed = new Set();
    applyGroupVisibility(current);
  });
  for (const id of ['themeEditorName', 'themeEditorDescription']) {
    $<HTMLInputElement>(id)?.addEventListener('input', () => {
      const current = session;
      if (!current || current.info.source !== 'user') return;
      updatePreviewCard(current);
      updateDirty(current);
    });
  }
  const resetDialog = $<HTMLDialogElement>('themeEditorResetDialog');
  resetDialog?.addEventListener('cancel', (event) => {
    event.preventDefault();
    closeResetDialog();
    $<HTMLButtonElement>('btnThemeEditorResetAll')?.focus();
  });
  const unsavedDialog = $<HTMLDialogElement>('themeEditorUnsavedDialog');
  $<HTMLButtonElement>('btnThemeEditorUnsavedSave')?.addEventListener('click', () =>
    finishEditorUnsaved('save'),
  );
  $<HTMLButtonElement>('btnThemeEditorUnsavedDiscard')?.addEventListener('click', () =>
    finishEditorUnsaved('discard'),
  );
  $<HTMLButtonElement>('btnThemeEditorUnsavedCancel')?.addEventListener('click', () =>
    finishEditorUnsaved('cancel'),
  );
  unsavedDialog?.addEventListener('cancel', (event) => {
    event.preventDefault();
    event.stopPropagation?.();
    finishEditorUnsaved('cancel');
  });
  unsavedDialog?.addEventListener('close', () => {
    if (pendingEditorUnsaved) {
      const resolve = pendingEditorUnsaved;
      pendingEditorUnsaved = null;
      resolve('cancel');
    }
  });
  window.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (unsavedDialog?.open) {
      event.preventDefault();
      event.stopPropagation();
      finishEditorUnsaved('cancel');
      return;
    }
    if (resetDialog?.open) {
      event.preventDefault();
      event.stopPropagation();
      closeResetDialog();
      $<HTMLButtonElement>('btnThemeEditorResetAll')?.focus();
      return;
    }
    // A Custom CSS prompt raised during Save handles its own Escape; keep the theme draft.
    if ($<HTMLDialogElement>('themeCssUnsavedDialog')?.open) return;
    if (!session || saving || opening || restoring) return;
    event.preventDefault();
    event.stopPropagation();
    void cancelEditor();
  });
  window.addEventListener(
    'click',
    (event) => {
      if (!isThemeEditorOpen()) return;
      const target = event.target as HTMLElement | null;
      const nav = target?.closest?.('.sideNav .navItem') as HTMLElement | null;
      if (!nav || nav.id === 'navThemes') return;
      const view = nav.getAttribute('data-view');
      if (!view || view === 'themes') return;
      event.preventDefault();
      event.stopPropagation();
      void leaveEditorToView(view as ViewName, nav);
    },
    true,
  );
  renderButton(buttonTheme());
}
