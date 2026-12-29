import { $, h, state, toast, viewHooks } from './renderer-core.js';
import {
  DEFAULT_THEME_ID,
  THEMES,
  THEME_SWATCH_TOKENS,
  resolveThemeId,
  themeCss,
  themeCssFor,
  themeSummaryFor,
  type ThemeAccentInfo,
  type ThemeSummary,
} from './shared/themes.js';
import { isUserThemeId } from './shared/theme-format.js';
import { deriveAccentTokens } from './shared/theme-accent.js';
import { themeContrastWarning } from './shared/theme-editor.js';
import { effectiveThemeTokens } from './shared/theme-effective.js';
import { extractThemeCssDeclarations } from './shared/theme-css.js';
import {
  errorText,
  getThemeManagementTarget,
  initThemeManagement,
  isThemeManagementBusy,
  renderThemeManagement,
} from './renderer-theme-manage.js';
import {
  discardThemeEditor,
  initThemeEditor,
  isThemeEditorOpen,
  openThemeEditor,
  renderThemeEditorButton,
} from './renderer-theme-editor.js';
import {
  activeCssOverride,
  ensureThemeCssReadyForLeave,
  initThemeCss,
  isThemeCssBusy,
  isThemeCssDirty,
  renderThemeCssPanel,
  readCustomCssLayer,
  restoreCustomCssLayer,
  syncThemeCssForTheme,
  themeCssDeleteWarning,
} from './renderer-theme-css.js';
import { defaultSettings, type Settings } from './types.js';
import { isSafeModeSession, SAFE_MODE_NOTICE } from './renderer-theme-session.js';

const THEME_STYLE_ID = 'sidetone-theme-tokens';
const THEME_CARD_HOST_ID = 'themePanelChoices';
const ACCENT_HEX_RE = /^#[0-9a-f]{6}$/i;
const THEMES_SUBTITLE = 'All your installed themes. Pick one, or open it to change its colours.';
const CSS_SUBTITLE = 'Your installed themes and your own CSS, in two places.';

type ThemeTab = 'themes' | 'css';
let activeThemeTab: ThemeTab = 'themes';
let searchQuery = '';
let pageWired = false;
let themeSummaries: ThemeSummary[] = builtinSummaries();
let listLoaded = false;
let listGeneration = 0;
let applyGeneration = 0;
let chooseGeneration = 0;
let accentInfo: ThemeAccentInfo | null = null;
let accentPreviewActive = false;
let accentPreview: {
  themeId: string;
  base: 'dark' | 'light';
  themeLayerCss: string;
  baseTokens: Record<string, string>;
  originalTokens: Record<string, string>;
  builtIn: boolean;
} | null = null;
let accentRefreshGeneration = 0;
let accentUiWired = false;
let accentBusy = false;
let cardBusy = false;
let safeModeUiWired = false;

type ThemeGroupId = 'user' | 'builtin';
const THEME_GROUPS: readonly { id: ThemeGroupId; label: string }[] = [
  { id: 'user', label: 'Your themes' },
  { id: 'builtin', label: 'Built-in' },
];
const THEME_GROUP_STORAGE_KEY = 'sidetone.themeGroups.v1';
const DEFAULT_THEME_GROUP_OPEN: Record<ThemeGroupId, boolean> = { user: true, builtin: true };
let themeGroupOpen: Record<ThemeGroupId, boolean> = { ...DEFAULT_THEME_GROUP_OPEN };
let searchCollapsedGroups = new Set<ThemeGroupId>();

function themeGroupFor(theme: ThemeSummary): ThemeGroupId {
  return theme.source === 'user' ? 'user' : 'builtin';
}

function readStoredThemeGroups(): Record<ThemeGroupId, boolean> | null {
  try {
    const storage = typeof window !== 'undefined' ? window.localStorage : undefined;
    if (!storage) return null;
    const raw = storage.getItem(THEME_GROUP_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const value = parsed as { user?: unknown; builtin?: unknown };
    return {
      user: typeof value.user === 'boolean' ? value.user : true,
      builtin: typeof value.builtin === 'boolean' ? value.builtin : true,
    };
  } catch {
    return null;
  }
}

function loadThemeGroupOpen(): void {
  themeGroupOpen = readStoredThemeGroups() ?? { ...DEFAULT_THEME_GROUP_OPEN };
  searchCollapsedGroups = new Set();
}

function saveThemeGroupOpen(): void {
  try {
    const storage = typeof window !== 'undefined' ? window.localStorage : undefined;
    if (!storage) return;
    storage.setItem(
      THEME_GROUP_STORAGE_KEY,
      JSON.stringify({ user: themeGroupOpen.user, builtin: themeGroupOpen.builtin }),
    );
  } catch {
    /* keeping the current fold state in memory is enough when storage is unavailable */
  }
}

function builtinSummaries(): ThemeSummary[] {
  return THEMES.map((theme) => themeSummaryFor({ ...theme, source: 'built-in' }));
}

function isThemeSelectionId(value: unknown): value is string {
  return resolveThemeId(value) !== null || isUserThemeId(value);
}

function currentDomThemeId(): string | undefined {
  return typeof document === 'undefined' ? undefined : document.documentElement?.dataset?.theme;
}

/** Write one theme layer to the token layer on documentElement. */
function writeThemeLayer(css: string, id: string): void {
  const root = typeof document === 'undefined' ? null : document.documentElement;
  if (!root) return;
  let style = document.getElementById(THEME_STYLE_ID) as HTMLStyleElement | null;
  if (!style) {
    style = document.createElement('style');
    style.id = THEME_STYLE_ID;
    document.head?.append(style);
  }
  if (style.textContent !== css) style.textContent = css;
  if (root.dataset) root.dataset.theme = id;
  viewHooks.padColors?.();
}

/** Validate and apply a payload from main; returns the applied id or null. */
function writeThemePayload(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null;
  const value = payload as { id?: unknown; css?: unknown };
  if (typeof value.css !== 'string' || !value.css) return null;
  if (!isThemeSelectionId(value.id)) return null;
  writeThemeLayer(value.css, value.id);
  return value.id;
}

/**
 * Apply the chosen theme. Built-ins apply synchronously; a custom theme asks
 * main for its resolved payload (the same data the boot script received).
 */
export async function applyTheme(themeId: unknown): Promise<void> {
  if (isSafeModeSession()) {
    writeThemeLayer(themeCss(DEFAULT_THEME_ID), DEFAULT_THEME_ID);
    return;
  }
  const generation = ++applyGeneration;
  const builtin = resolveThemeId(themeId);
  if (builtin) {
    writeThemeLayer(themeCss(builtin), builtin);
    return;
  }
  try {
    if (typeof window.api.getActiveTheme !== 'function') throw new Error('Theme service unavailable');
    const payload = await window.api.getActiveTheme();
    if (generation !== applyGeneration) return;
    const applied = writeThemePayload(payload);
    if (!applied) {
      writeThemeLayer(themeCss(DEFAULT_THEME_ID), DEFAULT_THEME_ID);
      if (state.lib.settings.themeId !== DEFAULT_THEME_ID) state.lib.settings.themeId = DEFAULT_THEME_ID;
      return;
    }
    if (state.lib.settings.themeId !== applied) state.lib.settings.themeId = applied;
  } catch {
    if (generation !== applyGeneration) return;
    // Keep a custom layer that the blocking boot script already applied.
    if (typeof themeId === 'string' && isUserThemeId(themeId) && currentDomThemeId() === themeId) return;
    writeThemeLayer(themeCss(DEFAULT_THEME_ID), DEFAULT_THEME_ID);
    if (state.lib.settings.themeId !== DEFAULT_THEME_ID) state.lib.settings.themeId = DEFAULT_THEME_ID;
  }
}

function normalizeSummaries(raw: unknown): ThemeSummary[] {
  const incoming = Array.isArray(raw) ? raw : [];
  const valid: ThemeSummary[] = [];
  for (const item of incoming) {
    if (!item || typeof item !== 'object') continue;
    const theme = item as Partial<ThemeSummary>;
    if (!isThemeSelectionId(theme.id)) continue;
    if (typeof theme.name !== 'string' || !theme.name) continue;
    if (theme.base !== 'dark' && theme.base !== 'light') continue;
    const id = theme.id;
    const source = resolveThemeId(id) ? 'built-in' : 'user';
    const rawSwatches =
      theme.swatches && typeof theme.swatches === 'object'
        ? (theme.swatches as Record<string, unknown>)
        : {};
    const swatches: Record<string, string> = {};
    for (const token of THEME_SWATCH_TOKENS) {
      const value = rawSwatches[token];
      swatches[token] = typeof value === 'string' ? value : '';
    }
    valid.push({
      id,
      name: theme.name,
      description: typeof theme.description === 'string' ? theme.description : '',
      base: theme.base,
      source,
      swatches,
    });
  }
  const ordered = builtinSummaries().map((builtin) => valid.find((theme) => theme.id === builtin.id) ?? builtin);
  const seen = new Set(ordered.map((theme) => theme.id));
  for (const theme of valid) {
    if (seen.has(theme.id)) continue;
    seen.add(theme.id);
    ordered.push(theme);
  }
  return ordered;
}

async function refreshThemeList(): Promise<boolean> {
  if (isSafeModeSession()) {
    themeSummaries = builtinSummaries();
    listLoaded = true;
    return true;
  }
  const generation = ++listGeneration;
  try {
    const list = typeof window.api.listThemes === 'function' ? await window.api.listThemes() : null;
    if (generation !== listGeneration) return false;
    themeSummaries = normalizeSummaries(list);
    return true;
  } catch {
    if (generation !== listGeneration) return false;
    themeSummaries = builtinSummaries();
    return true;
  } finally {
    if (generation === listGeneration) listLoaded = true;
  }
}

function currentThemeId(): string {
  if (isSafeModeSession()) return DEFAULT_THEME_ID;
  const selected = state.lib.settings.themeId;
  return themeSummaries.some((theme) => theme.id === selected) ? selected : DEFAULT_THEME_ID;
}

function themeCardHost(): HTMLElement | null {
  return $<HTMLElement>(THEME_CARD_HOST_ID);
}

function themeControlIsVisible(el: HTMLElement | null): boolean {
  if (!el || el.isConnected === false) return false;
  let node: HTMLElement | null = el;
  while (node) {
    if (node.hidden === true) return false;
    node = (node.parentElement ?? node.parentNode ?? null) as HTMLElement | null;
  }
  return true;
}

function focusThemeChoice(id: string): void {
  const button = themeCardHost()?.querySelector<HTMLButtonElement>(`.themeChoice[data-theme-id="${id}"]`) ?? null;
  if (button && themeControlIsVisible(button)) {
    button.focus();
    return;
  }
  const toggle = button?.closest('.themeGroup')?.querySelector<HTMLButtonElement>('.themeGroupToggle') ?? null;
  if (toggle && themeControlIsVisible(toggle)) {
    toggle.focus();
    return;
  }
  $<HTMLButtonElement>('themeTabThemes')?.focus();
}

/** Keep the selected card inside the scrollable theme list. */
export function revealActiveThemeCard(): void {
  const activeCard = themeCardHost()?.querySelector<HTMLButtonElement>('.themeChoice.active');
  if (activeCard && typeof activeCard.scrollIntoView === 'function') {
    activeCard.scrollIntoView({ block: 'nearest' });
  }
}

function visibleThemes(): ThemeSummary[] {
  const query = searchQuery.trim().toLowerCase();
  if (!query) return themeSummaries;
  // Search matches the theme name only, not the description or source label.
  return themeSummaries.filter((theme) => theme.name.toLowerCase().includes(query));
}

function updateThemeCount(visibleCount: number): void {
  const el = $<HTMLElement>('themeInstalledCount');
  if (!el) return;
  const total = themeSummaries.length;
  const query = searchQuery.trim();
  el.textContent = query ? `${visibleCount} of ${total} installed` : `${total} installed`;
  el.hidden = activeThemeTab !== 'themes';
}

function updateThemeFooter(selected: ThemeSummary | null): void {
  const textEl = $<HTMLElement>('themeSelectedText');
  if (textEl) {
    textEl.textContent = selected
      ? selected.source === 'user'
        ? `${selected.name} is selected. Open it to edit its colours, export it or delete it.`
        : `${selected.name} is selected. Open it to edit its colours or export it.`
      : 'No theme selected.';
  }
  const activeName = $<HTMLElement>('themeCssActiveName');
  if (activeName) activeName.textContent = selected?.name ?? 'Dark';
}

/** Switch the fixed top tabs between Themes and Custom CSS. */
export function setThemeTab(tab: ThemeTab, focusTab = false): void {
  activeThemeTab = tab;
  const isThemes = tab === 'themes';
  const themesTab = $<HTMLButtonElement>('themeTabThemes');
  const cssTab = $<HTMLButtonElement>('themeTabCss');
  themesTab?.classList.toggle('active', isThemes);
  cssTab?.classList.toggle('active', !isThemes);
  themesTab?.setAttribute('aria-selected', String(isThemes));
  cssTab?.setAttribute('aria-selected', String(!isThemes));
  themesTab?.setAttribute('tabindex', isThemes ? '0' : '-1');
  cssTab?.setAttribute('tabindex', isThemes ? '-1' : '0');
  const themesPanel = $<HTMLElement>('themePanelThemes');
  const cssPanel = $<HTMLElement>('themeCssTab');
  if (themesPanel) themesPanel.hidden = !isThemes;
  if (cssPanel) cssPanel.hidden = isThemes;
  const actions = $<HTMLElement>('themeThemesActions');
  const pill = $<HTMLElement>('themeCssActivePill');
  const count = $<HTMLElement>('themeInstalledCount');
  if (actions) actions.hidden = !isThemes;
  if (pill) pill.hidden = isThemes;
  if (count) count.hidden = !isThemes;
  const subtitle = $<HTMLElement>('themesSubtitle');
  if (subtitle) subtitle.textContent = isThemes ? THEMES_SUBTITLE : CSS_SUBTITLE;
  if (!isThemes) renderThemeCssPanel();
  if (focusTab) (isThemes ? themesTab : cssTab)?.focus();
}

/** Current top tab for tests and panel refresh. */
export function activeThemePageTab(): ThemeTab {
  return activeThemeTab;
}

function wireThemePage(): void {
  if (pageWired) return;
  pageWired = true;
  $<HTMLButtonElement>('themeTabThemes')?.addEventListener('click', () => setThemeTab('themes'));
  $<HTMLButtonElement>('themeTabCss')?.addEventListener('click', () => setThemeTab('css'));
  const tablist = $<HTMLElement>('themeTabs');
  tablist?.addEventListener('keydown', (event) => {
    const key = (event as KeyboardEvent).key;
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key)) return;
    event.preventDefault();
    let next: ThemeTab = activeThemeTab;
    if (key === 'ArrowLeft' || key === 'ArrowRight') next = activeThemeTab === 'themes' ? 'css' : 'themes';
    else if (key === 'Home') next = 'themes';
    else next = 'css';
    setThemeTab(next, true);
  });
  const search = $<HTMLInputElement>('themeSearch');
  search?.addEventListener('input', () => {
    searchQuery = search.value;
    searchCollapsedGroups = new Set();
    drawThemeChoices();
  });
  search?.addEventListener('keydown', (event) => {
    if ((event as KeyboardEvent).key === 'Escape' && search.value) {
      event.preventDefault();
      event.stopPropagation?.();
      search.value = '';
      searchQuery = '';
      searchCollapsedGroups = new Set();
      drawThemeChoices();
    }
  });
}

function normalizeAccentInfo(raw: unknown): ThemeAccentInfo | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Partial<ThemeAccentInfo>;
  if (typeof value.themeId !== 'string' || !isThemeSelectionId(value.themeId)) return null;
  if (typeof value.accent !== 'string') return null;
  const accentHex = typeof value.accentHex === 'string' && ACCENT_HEX_RE.test(value.accentHex)
    ? value.accentHex.toLowerCase()
    : null;
  const originalAccent = typeof value.originalAccent === 'string' ? value.originalAccent : null;
  const originalAccentHex =
    typeof value.originalAccentHex === 'string' && ACCENT_HEX_RE.test(value.originalAccentHex)
      ? value.originalAccentHex.toLowerCase()
      : null;
  return {
    themeId: value.themeId,
    themeName: typeof value.themeName === 'string' && value.themeName ? value.themeName : value.themeId,
    accent: value.accent,
    accentHex,
    originalAccent,
    originalAccentHex,
    sourceName: typeof value.sourceName === 'string' && value.sourceName ? value.sourceName : null,
    canReset: value.canReset === true,
    accentLocked: value.accentLocked === true,
    ...(value.accentLockSource === 'snippet' ? { accentLockSource: 'snippet' as const } : {}),
    ...(typeof value.contrastWarning === 'string' && value.contrastWarning
      ? { contrastWarning: value.contrastWarning }
      : {}),
  };
}

async function refreshAccentUi(previewCss?: string): Promise<ThemeAccentInfo | null> {
  if (typeof window.api?.getThemeAccent !== 'function') return null;
  const generation = ++accentRefreshGeneration;
  accentPreviewActive = typeof previewCss === 'string';
  try {
    const raw = await window.api.getThemeAccent(previewCss);
    if (generation !== accentRefreshGeneration) return accentInfo;
    accentInfo = normalizeAccentInfo(raw);
  } catch {
    if (generation !== accentRefreshGeneration) return accentInfo;
    accentInfo = null;
  }
  drawAccentUi();
  return accentInfo;
}

function drawAccentUi(): void {
  const input = $<HTMLInputElement>('themeAccent');
  const valueEl = $<HTMLElement>('themeAccentValue');
  const resetBtn = $<HTMLButtonElement>('btnThemeAccentReset');
  const hintEl = $<HTMLElement>('themeAccentHint');
  const warningEl = $<HTMLElement>('themeAccentWarning');
  const selected = themeSummaries.find((theme) => theme.id === currentThemeId()) ?? null;
  if (warningEl) {
    warningEl.hidden = !accentInfo?.contrastWarning;
    warningEl.textContent = accentInfo?.contrastWarning ?? '';
  }
  if (!input && !valueEl && !resetBtn && !hintEl) {
    renderThemeEditorButton(selected);
    return;
  }
  if (!accentInfo) {
    if (input) input.disabled = true;
    if (resetBtn) resetBtn.disabled = true;
    if (hintEl) {
      hintEl.textContent = isSafeModeSession()
        ? 'Accent changes are off in safe mode.'
        : 'Accent controls are not available right now.';
    }
    renderThemeEditorButton(selected);
    return;
  }
  const isCopy = accentInfo.originalAccent !== null;
  const locked = accentInfo.accentLocked === true;
  const safeMode = isSafeModeSession();
  const blocked = accentBusy || cardBusy || locked || accentPreviewActive || safeMode;
  if (input) {
    const hex = accentInfo.accentHex ?? accentInfo.originalAccentHex ?? '#6f4bf0';
    if (input.value !== hex) input.value = hex;
    input.disabled = blocked;
  }
  if (valueEl) valueEl.textContent = (accentInfo.accentHex ?? accentInfo.accent).toUpperCase();
  if (resetBtn) resetBtn.disabled = blocked || !accentInfo.canReset;
  if (hintEl) {
    if (safeMode) {
      hintEl.textContent = 'Accent changes are off in safe mode.';
    } else if (locked) {
      hintEl.textContent =
        accentInfo.accentLockSource === 'snippet'
          ? `${accentInfo.themeName} sets its accent in a custom CSS snippet, so it cannot be changed here.`
          : `${accentInfo.themeName} sets its accent in theme.css, so it cannot be changed here.`;
    } else if (accentPreviewActive) {
      hintEl.textContent = 'Save or undo your custom CSS preview before changing the accent.';
    } else if (isCopy) {
      const source = accentInfo.sourceName ?? 'its original theme';
      hintEl.textContent = accentInfo.canReset
        ? `Saved in ${accentInfo.themeName}. Based on ${source}; ${source} itself stays unchanged.`
        : `${accentInfo.themeName} uses the original accent of ${source}.`;
    } else {
      hintEl.textContent = `Changing the accent saves a copy of ${accentInfo.themeName}; ${accentInfo.themeName} itself stays unchanged.`;
    }
  }
  renderThemeEditorButton(selected);
}

function applyThemeResult(payload: unknown): void {
  accentPreview = null;
  if (isSafeModeSession()) {
    writeThemeLayer(themeCss(DEFAULT_THEME_ID), DEFAULT_THEME_ID);
    return;
  }
  const applied = writeThemePayload(payload);
  if (!applied) {
    writeThemeLayer(themeCss(DEFAULT_THEME_ID), DEFAULT_THEME_ID);
    state.lib.settings.themeId = DEFAULT_THEME_ID;
    return;
  }
  state.lib.settings.themeId = applied;
}

function accentInputBlocked(): boolean {
  return (
    isSafeModeSession() ||
    accentBusy ||
    cardBusy ||
    accentPreviewActive ||
    accentInfo?.accentLocked === true ||
    isThemeManagementBusy() ||
    isThemeEditorOpen() ||
    isThemeCssBusy()
  );
}

/**
 * Preview the picked accent live while the native colour picker is open.
 * Uses the same readable-accent derivation and contrast warning as saving,
 * but writes nothing to disk until the change event commits.
 */
function startAccentPreview(hex: string): void {
  if (typeof document === 'undefined' || accentInputBlocked()) return;
  const theme = themeSummaries.find((entry) => entry.id === currentThemeId()) ?? null;
  if (!theme) return;
  if (!accentPreview || accentPreview.themeId !== theme.id) {
    const layerCss = document.getElementById(THEME_STYLE_ID)?.textContent ?? '';
    if (!layerCss) return;
    const layerTokens = extractThemeCssDeclarations(layerCss);
    let baseTokens = layerTokens;
    const customCss = readCustomCssLayer();
    try {
      // Resolve theme.css and snippet var() references even with no snippet layer.
      baseTokens = effectiveThemeTokens(layerTokens, undefined, customCss || undefined);
    } catch {
      baseTokens = layerTokens;
    }
    accentPreview = {
      themeId: theme.id,
      base: theme.base,
      themeLayerCss: layerCss,
      baseTokens,
      originalTokens: layerTokens,
      builtIn: theme.source === 'built-in',
    };
  }
  let derived: Record<string, string>;
  try {
    derived = deriveAccentTokens(accentPreview.baseTokens, hex);
  } catch {
    // Keep the last readable preview; saving reports the guard message.
    return;
  }
  writeThemeLayer(themeCssFor(accentPreview.base, derived), accentPreview.themeId);
  const valueEl = $<HTMLElement>('themeAccentValue');
  if (valueEl) valueEl.textContent = hex.toUpperCase();
  const warningEl = $<HTMLElement>('themeAccentWarning');
  if (warningEl) {
    const edited =
      accentPreview.builtIn &&
      (derived['--accent'] !== accentPreview.originalTokens['--accent'] ||
        derived['--on-accent'] !== accentPreview.originalTokens['--on-accent']);
    const warning = themeContrastWarning(derived, {
      builtIn: accentPreview.builtIn,
      edited,
    });
    warningEl.hidden = !warning;
    warningEl.textContent = warning ?? '';
  }
}

/** Put the saved theme layer back when an accent preview is cancelled or fails. */
function restoreAccentPreview(): void {
  if (!accentPreview) return;
  const preview = accentPreview;
  accentPreview = null;
  if (preview.themeId === currentThemeId()) {
    writeThemeLayer(preview.themeLayerCss, preview.themeId);
  }
}

async function saveAccent(requested: string): Promise<void> {
  if (isSafeModeSession()) return;
  if (accentInfo?.accentLocked || accentBusy || cardBusy || isThemeManagementBusy() || isThemeEditorOpen() || isThemeCssBusy()) {
    restoreAccentPreview();
    drawAccentUi();
    return;
  }
  if (typeof window.api?.setThemeAccent !== 'function') {
    restoreAccentPreview();
    toast('Could not save accent: accent controls are not available.', true);
    drawAccentUi();
    return;
  }
  if (isThemeCssDirty() && !(await ensureThemeCssReadyForLeave())) {
    restoreAccentPreview();
    drawAccentUi();
    return;
  }
  if (isThemeCssBusy()) {
    restoreAccentPreview();
    drawAccentUi();
    return;
  }
  accentBusy = true;
  drawAccentUi();
  try {
    const payload = await window.api.setThemeAccent(requested);
    applyThemeResult(payload);
    await renderThemeChoices(true);
    const info = await refreshAccentUi();
    await syncThemeCssForTheme();
    toast(`Accent saved in ${info?.themeName ?? 'the theme copy'}.`);
  } catch (err) {
    accentBusy = false;
    accentPreview = null;
    toast(`Could not save accent: ${errorText(err)}`, true);
    await initThemeUi(true);
    return;
  }
  accentBusy = false;
  drawAccentUi();
}

async function resetAccent(): Promise<void> {
  if (isSafeModeSession()) return;
  if (accentInfo?.accentLocked || accentBusy || cardBusy || isThemeManagementBusy() || isThemeEditorOpen() || isThemeCssBusy()) {
    restoreAccentPreview();
    drawAccentUi();
    return;
  }
  if (typeof window.api?.resetThemeAccent !== 'function') {
    restoreAccentPreview();
    toast('Could not restore original accent: accent controls are not available.', true);
    drawAccentUi();
    return;
  }
  accentPreview = null;
  accentBusy = true;
  drawAccentUi();
  try {
    const payload = await window.api.resetThemeAccent();
    applyThemeResult(payload);
    await renderThemeChoices(true);
    const info = await refreshAccentUi();
    const source = info?.sourceName ? ` from ${info.sourceName}` : '';
    toast(`Original accent restored${source}.`);
  } catch (err) {
    accentBusy = false;
    accentPreview = null;
    toast(`Could not restore original accent: ${errorText(err)}`, true);
    await initThemeUi(true);
    return;
  }
  accentBusy = false;
  drawAccentUi();
}

function wireAccentUi(): void {
  if (accentUiWired) return;
  accentUiWired = true;
  const input = $<HTMLInputElement>('themeAccent');
  const resetBtn = $<HTMLButtonElement>('btnThemeAccentReset');
  input?.addEventListener('input', () => {
    const value = input.value.trim();
    if (!ACCENT_HEX_RE.test(value)) return;
    startAccentPreview(value.toLowerCase());
  });
  input?.addEventListener('change', () => {
    const value = input.value.trim();
    if (!ACCENT_HEX_RE.test(value)) {
      restoreAccentPreview();
      toast('Could not save accent: accent must be a #rrggbb colour.', true);
      drawAccentUi();
      return;
    }
    void saveAccent(value);
  });
  input?.addEventListener('cancel', () => {
    restoreAccentPreview();
    drawAccentUi();
  });
  resetBtn?.addEventListener('click', () => {
    void resetAccent();
  });
}

async function chooseTheme(id: string): Promise<void> {
  if (isSafeModeSession()) return;
  if (accentBusy || isThemeManagementBusy() || isThemeEditorOpen() || isThemeCssBusy()) return;
  if (accentPreview) restoreAccentPreview();
  const choice = themeSummaries.find((theme) => theme.id === id);
  if (!choice) return;
  if (currentThemeId() === id && currentDomThemeId() === id) {
    focusThemeChoice(id);
    return;
  }
  if (isThemeCssDirty() && !(await ensureThemeCssReadyForLeave())) {
    focusThemeChoice(currentThemeId());
    return;
  }
  if (isThemeCssBusy()) {
    focusThemeChoice(currentThemeId());
    return;
  }
  const generation = ++chooseGeneration;
  cardBusy = true;
  drawAccentUi();
  try {
    if (typeof window.api.setActiveTheme !== 'function') throw new Error('Theme service unavailable');
    const payload = await window.api.setActiveTheme(id);
    if (generation !== chooseGeneration) return;
    let applied = writeThemePayload(payload);
    if (!applied) {
      writeThemeLayer(themeCss(DEFAULT_THEME_ID), DEFAULT_THEME_ID);
      state.lib.settings.themeId = DEFAULT_THEME_ID;
      applied = DEFAULT_THEME_ID;
    } else {
      state.lib.settings.themeId = applied;
    }
    const name = themeSummaries.find((theme) => theme.id === applied)?.name ?? applied;
    toast(`Theme set to ${name}.`);
    await renderThemeChoices(true);
    if (generation !== chooseGeneration) return;
    await refreshAccentUi();
    if (generation !== chooseGeneration) return;
    await syncThemeCssForTheme(applied, { reload: true });
    if (generation !== chooseGeneration) return;
    focusThemeChoice(applied);
  } catch (err) {
    if (generation !== chooseGeneration) return;
    toast(`Could not set theme: ${errorText(err)}`, true);
    await initThemeUi(true);
  } finally {
    if (generation === chooseGeneration) {
      cardBusy = false;
      drawAccentUi();
    }
  }
}

/**
 * Apply settings sent by main, such as a tray Reset appearance. When the theme
 * changes and custom CSS is dirty or busy, ask before touching the CSS layer
 * and keep the previous theme in main when the user cancels.
 */
export async function applyExternalSettings(settings: Partial<Settings>): Promise<boolean> {
  const next = { ...defaultSettings(), ...settings };
  const previousThemeId = state.lib.settings.themeId;
  if (isSafeModeSession()) {
    // Keep the saved theme id untouched for a normal restart.
    next.themeId = previousThemeId;
    state.lib.settings = next;
    await initThemeUi(false);
    return true;
  }
  const themeChanged = next.themeId !== previousThemeId;
  const editorOpen = isThemeEditorOpen();
  if (themeChanged && (isThemeCssDirty() || isThemeCssBusy())) {
    const cssBusy = isThemeCssBusy();
    const ready = !cssBusy && (await ensureThemeCssReadyForLeave());
    if (!ready) {
      state.lib.settings = { ...next, themeId: previousThemeId };
      if (typeof window.api.setActiveTheme === 'function') {
        try {
          await window.api.setActiveTheme(previousThemeId);
        } catch (err) {
          toast(`Could not keep the previous theme: ${errorText(err)}`, true);
        }
      }
      await initThemeUi(false);
      return false;
    }
  }
  if (editorOpen) {
    if (!themeChanged) {
      // Another setting changed: keep the open editor and its live preview.
      state.lib.settings = next;
      return true;
    }
    // Main changed the saved theme (for example a tray Reset appearance).
    // Close the editor without restoring the old theme, so a later save or
    // rollback cannot write the old theme id back over the reset.
    discardThemeEditor();
  }
  state.lib.settings = next;
  await initThemeUi(false);
  return true;
}

/** Draw the theme cards with name, description, swatch strip and selected state. */
export async function renderThemeChoices(reload = false): Promise<void> {
  if (reload || !listLoaded) {
    const fresh = await refreshThemeList();
    if (!fresh) return;
  }
  drawThemeChoices();
}

/** One theme card component, drawn into the Themes tab grid. */
function drawThemeCard(theme: ThemeSummary, current: string): HTMLElement {
  const active = theme.id === current;
  const bg = theme.swatches['--bg'] || 'var(--bg)';
  const surface = theme.swatches['--surface'] || 'var(--surface)';
  const accent = theme.swatches['--accent'] || 'var(--accent)';
  const preview = h(
    'span',
    { class: 'themeChoicePreview', 'aria-hidden': 'true', style: `background-color: ${bg}` },
    h('span', {
      class: 'themePreviewSide',
      style: `background-color: color-mix(in srgb, ${surface} 70%, ${bg})`,
    }),
    h(
      'span',
      { class: 'themePreviewMain', style: `background-color: ${surface}` },
      h('span', { class: 'themePreviewBar', style: `background-color: ${accent}` }),
    ),
    h('span', { class: 'themePreviewDot', style: `background-color: ${accent}` }),
  );
  const hint = theme.source === 'user' ? 'Custom' : 'Built-in';
  const safeMode = isSafeModeSession();
  const card = h(
    'button',
    {
      type: 'button',
      class: active ? 'themeChoice active' : 'themeChoice',
      role: 'radio',
      'aria-checked': String(active),
      tabindex: '-1',
      'data-theme-id': theme.id,
      title: safeMode ? 'Theme changes are off in safe mode.' : theme.description || theme.name,
      onclick: () => void chooseTheme(theme.id),
    },
    preview,
    h(
      'span',
      { class: 'themeChoiceRow' },
      h('span', { class: 'themeChoiceName', text: theme.name }),
      active ? h('span', { class: 'themeChoiceCheck', text: '✓', 'aria-hidden': 'true' }) : null,
    ),
    h('span', { class: 'themeChoiceHint', text: hint }),
  );
  if (safeMode) {
    card.disabled = true;
    card.setAttribute('aria-disabled', 'true');
  }
  return card;
}

function themeGroupThemes(id: ThemeGroupId): ThemeSummary[] {
  return themeSummaries.filter((theme) => themeGroupFor(theme) === id);
}

function searchIsActive(): boolean {
  return searchQuery.trim().length > 0;
}

function groupIsOpen(id: ThemeGroupId, hasMatches: boolean): boolean {
  if (searchIsActive()) return hasMatches && !searchCollapsedGroups.has(id);
  return themeGroupOpen[id];
}

/** Keep one tab stop per open theme group: the active card or the first card. */
function syncThemeGroupTabStops(host: HTMLElement): void {
  for (const card of host.querySelectorAll<HTMLButtonElement>('.themeChoice')) {
    card.setAttribute('tabindex', '-1');
  }
  for (const section of host.querySelectorAll<HTMLElement>('.themeGroup')) {
    if (section.hidden === true) continue;
    const body = section.querySelector<HTMLElement>('.themeGroupBody');
    if (!body || body.hidden === true) continue;
    const cards = [...section.querySelectorAll<HTMLButtonElement>('.themeChoice')];
    const tabStop = cards.find((card) => card.classList.contains('active')) ?? cards[0];
    tabStop?.setAttribute('tabindex', '0');
  }
}

/** Sync fold state and search visibility for both groups without rebuilding cards. */
function syncThemeGroups(host: HTMLElement): void {
  const queryActive = searchIsActive();
  const visible = visibleThemes();
  for (const section of host.querySelectorAll<HTMLElement>('.themeGroup')) {
    const raw = section.getAttribute('data-group-id');
    if (raw !== 'user' && raw !== 'builtin') continue;
    const id = raw as ThemeGroupId;
    const all = themeGroupThemes(id);
    const hasMatches = visible.some((theme) => themeGroupFor(theme) === id);
    section.hidden = queryActive && !hasMatches;
    const open = groupIsOpen(id, hasMatches);
    const toggle = section.querySelector<HTMLButtonElement>('.themeGroupToggle');
    const body = section.querySelector<HTMLElement>('.themeGroupBody');
    const chevron = section.querySelector<HTMLElement>('.themeGroupChevron');
    if (body) body.hidden = !open;
    if (toggle) toggle.setAttribute('aria-expanded', String(open));
    if (chevron) chevron.textContent = open ? '▾' : '▸';
    const empty = section.querySelector<HTMLElement>('.themeGroupEmpty');
    if (empty) empty.hidden = queryActive || all.length > 0;
  }
  syncThemeGroupTabStops(host);
}

function buildThemeGroup(
  host: HTMLElement,
  id: ThemeGroupId,
  label: string,
  all: ThemeSummary[],
  matches: ThemeSummary[],
  current: string,
): HTMLElement {
  const labelId = `themeGroup-${id}-label`;
  const bodyId = `themeGroup-${id}-body`;
  const toggle = h(
    'button',
    {
      type: 'button',
      id: `themeGroup-${id}-toggle`,
      class: 'themeGroupToggle',
      'aria-expanded': 'true',
      'aria-controls': bodyId,
    },
    h('span', { class: 'themeGroupChevron', 'aria-hidden': 'true', text: '▾' }),
    h('span', { class: 'themeGroupLabel', id: labelId, text: label }),
    h('span', { class: 'themeGroupCount', text: String(all.length) }),
  );
  const toggleGroup = (): void => {
    if (searchIsActive()) {
      if (!visibleThemes().some((theme) => themeGroupFor(theme) === id)) return;
      if (searchCollapsedGroups.has(id)) searchCollapsedGroups.delete(id);
      else searchCollapsedGroups.add(id);
    } else {
      themeGroupOpen[id] = !themeGroupOpen[id];
      saveThemeGroupOpen();
    }
    syncThemeGroups(host);
  };
  toggle.addEventListener('click', toggleGroup);
  toggle.addEventListener('keydown', (event) => {
    const key = (event as KeyboardEvent).key;
    if (key === 'Enter' || key === ' ' || key === 'Spacebar') {
      event.preventDefault();
      toggleGroup();
    }
  });
  const children: HTMLElement[] = [];
  if (id === 'user' && all.length === 0) {
    children.push(
      h('p', {
        class: 'hint themeGroupEmpty',
        text: 'No custom themes yet. Use Import or New theme above to add one.',
      }),
    );
  }
  children.push(
    h('div', { class: 'themeGroupGrid' }, ...matches.map((theme) => drawThemeCard(theme, current))),
  );
  return h(
    'section',
    { class: 'themeGroup', 'data-group-id': id },
    h('h3', { class: 'themeGroupHeading' }, toggle),
    h(
      'div',
      {
        class: 'themeGroupBody',
        id: bodyId,
        role: 'radiogroup',
        'aria-labelledby': labelId,
      },
      ...children,
    ),
  );
}

function drawThemeCards(host: HTMLElement, current: string): void {
  host.onkeydown = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement | null;
    if (!target || typeof target.closest !== 'function' || !target.closest('.themeChoice')) return;
    const keys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'];
    if (!keys.includes(event.key)) return;
    const buttons = [...host.querySelectorAll<HTMLButtonElement>('.themeChoice')].filter((button) => {
      const group = button.closest('.themeGroup') as HTMLElement | null;
      const body = button.closest('.themeGroupBody') as HTMLElement | null;
      return group?.hidden !== true && body?.hidden !== true;
    });
    if (!buttons.length) return;
    const at = Math.max(0, buttons.indexOf(document.activeElement as HTMLButtonElement));
    let next = at;
    if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = buttons.length - 1;
    else if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (at + 1) % buttons.length;
    else next = (at - 1 + buttons.length) % buttons.length;
    event.preventDefault();
    const nextId = buttons[next].getAttribute('data-theme-id');
    if (nextId) void chooseTheme(nextId);
  };
  const visible = visibleThemes();
  const empty = $<HTMLElement>('themeEmptyState');
  if (empty) {
    empty.hidden = visible.length > 0;
    if (!visible.length) {
      empty.textContent = searchQuery.trim()
        ? `No themes match "${searchQuery.trim()}".`
        : 'No themes installed.';
    }
  }
  host.hidden = visible.length === 0;
  host.replaceChildren(
    ...THEME_GROUPS.map((group) =>
      buildThemeGroup(
        host,
        group.id,
        group.label,
        themeGroupThemes(group.id),
        visible.filter((theme) => themeGroupFor(theme) === group.id),
        current,
      ),
    ),
  );
  syncThemeGroups(host);
  updateThemeCount(visible.length);
}

function drawThemeChoices(): void {
  const current = currentThemeId();
  const host = themeCardHost();
  if (host) drawThemeCards(host, current);
  const selectedSummary = themeSummaries.find((theme) => theme.id === current) ?? null;
  updateThemeFooter(selectedSummary);
  revealActiveThemeCard();
  renderThemeManagement(selectedSummary);
  renderThemeEditorButton(selectedSummary);
}

function initSafeModeUi(): void {
  const banner = $<HTMLElement>('safeModeBanner');
  const notice = $<HTMLElement>('safeModeNotice');
  const restart = $<HTMLButtonElement>('btnSafeModeRestart');
  const safeMode = isSafeModeSession();
  if (notice) notice.textContent = SAFE_MODE_NOTICE;
  if (restart) restart.textContent = 'Restart normally';
  if (banner) banner.hidden = !safeMode;
  if (safeModeUiWired) return;
  safeModeUiWired = true;
  restart?.addEventListener('click', () => {
    if (isSafeModeSession() === false) return;
    if (typeof window.api?.restartNormally !== 'function') {
      toast('Could not restart normally: restart is not available.', true);
      return;
    }
    restart.disabled = true;
    void Promise.resolve(window.api.restartNormally())
      .then((started) => {
        if (started === false) {
          restart.disabled = false;
          toast('Could not restart normally. Please try again.', true);
        }
      })
      .catch((err) => {
        restart.disabled = false;
        toast(`Could not restart normally: ${errorText(err)}`, true);
      });
  });
}

/** Boot, external settings updates (such as a tray appearance reset) and profile restores all refresh the active theme. */
export async function initThemeUi(reload = true): Promise<void> {
  initSafeModeUi();
  loadThemeGroupOpen();
  wireAccentUi();
  wireThemePage();
  setThemeTab(activeThemeTab);
  viewHooks.themes = () => {
    revealActiveThemeCard();
    const selected = themeSummaries.find((theme) => theme.id === currentThemeId()) ?? null;
    updateThemeFooter(selected);
    setThemeTab(activeThemeTab);
    renderThemeManagement(selected);
    renderThemeCssPanel();
  };
  initThemeCss({
    getActiveTheme: () => themeSummaries.find((theme) => theme.id === currentThemeId()) ?? null,
    hasTheme: (id) => themeSummaries.some((theme) => theme.id === id),
    accentChanged: (previewCss?: string) => refreshAccentUi(previewCss),
    cssChanged: () => {
      void renderThemeChoices(true);
    },
  });
  initThemeManagement({
    getSelectedTheme: () => themeSummaries.find((theme) => theme.id === currentThemeId()) ?? null,
    getThemes: () => themeSummaries,
    isThemeActive: (id) => currentThemeId() === id,
    applyPayload: (payload) => applyThemeResult(payload),
    syncEditButton: (target) => renderThemeEditorButton(target),
    isEditorBusy: () => isThemeEditorOpen(),
    needsCssBeforeDelete: (theme) =>
      theme.id === currentThemeId() && (isThemeCssDirty() || isThemeCssBusy()),
    beforeDelete: async (theme) => {
      if (theme.id !== currentThemeId()) return true;
      if (isThemeCssBusy()) {
        toast('Wait for the custom CSS action to finish, then delete the theme.', true);
        return false;
      }
      return ensureThemeCssReadyForLeave();
    },
    beforeImportReplace: async (themeId) => {
      if (themeId !== currentThemeId()) return true;
      if (isThemeCssBusy()) {
        toast('Wait for the custom CSS action to finish, then replace the theme.', true);
        return false;
      }
      return ensureThemeCssReadyForLeave();
    },
    beforeNewActiveTheme: async () => {
      if (isThemeCssBusy()) {
        toast('Wait for the custom CSS action to finish, then create the theme.', true);
        return false;
      }
      if (!isThemeCssDirty()) return true;
      return ensureThemeCssReadyForLeave();
    },
    deleteCssWarning: (theme) => {
      if (typeof window.api?.listThemeCss !== 'function') {
        return theme.id === currentThemeId() && isThemeCssDirty()
          ? 'Your unsaved custom CSS changes are discarded.'
          : '';
      }
      return themeCssDeleteWarning(theme.id, currentThemeId());
    },
    openEditor: (id) => {
      const theme = themeSummaries.find((entry) => entry.id === id) ?? null;
      if (theme) void openThemeEditor(theme);
    },
    focusThemeCard: (id) => focusThemeChoice(id),
    refresh: async (options) => {
      await renderThemeChoices(true);
      await refreshAccentUi();
      await syncThemeCssForTheme(undefined, { reload: options?.reloadCss === true });
    },
  });
  initThemeEditor({
    getActiveTheme: () => themeSummaries.find((theme) => theme.id === currentThemeId()) ?? null,
    getEditTheme: () => getThemeManagementTarget(),
    isBusy: () => accentBusy || cardBusy || isThemeCssBusy(),
    captureActiveTheme: () => ({
      id: currentDomThemeId() ?? state.lib.settings.themeId,
      css: document.getElementById(THEME_STYLE_ID)?.textContent ?? '',
      customCss: readCustomCssLayer(),
    }),
    applyPreview: (css, id) => {
      // The loose custom CSS layer belongs to the active theme; hide it while
      // previewing another theme so the preview shows the target, not old CSS.
      if (id !== state.lib.settings.themeId) restoreCustomCssLayer('');
      writeThemeLayer(css, id);
    },
    restoreTheme: async (snapshot) => {
      if (snapshot.css) {
        writeThemeLayer(snapshot.css, snapshot.id);
        state.lib.settings.themeId = snapshot.id;
      } else {
        state.lib.settings.themeId = snapshot.id;
        await applyTheme(snapshot.id);
      }
      restoreCustomCssLayer(snapshot.customCss ?? '');
      await refreshAccentUi();
    },
    applyPayload: (payload) => applyThemeResult(payload),
    getCssOverride: () => activeCssOverride(),
    beforeSave: async () => {
      const active = themeSummaries.find((theme) => theme.id === currentThemeId());
      const target = getThemeManagementTarget() ?? active;
      // Editing the active custom theme in place does not change the theme.
      if (active?.source === 'user' && target?.id === active.id) return true;
      return ensureThemeCssReadyForLeave();
    },
    refresh: async () => {
      await renderThemeChoices(true);
      await refreshAccentUi();
      await syncThemeCssForTheme();
    },
    focusThemeList: (id) => focusThemeChoice(id),
  });
  await applyTheme(state.lib.settings.themeId);
  await renderThemeChoices(reload);
  await refreshAccentUi();
  await syncThemeCssForTheme(undefined, { reload });
}
