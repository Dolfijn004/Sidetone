import { $, h, state, toast } from './renderer-core.js';
import {
  DEFAULT_THEME_ID,
  THEMES,
  THEME_SWATCH_TOKENS,
  resolveThemeId,
  themeCss,
  themeSummaryFor,
  type ThemeSummary,
} from './shared/themes.js';
import { isUserThemeId } from './shared/theme-format.js';

const THEME_STYLE_ID = 'sidetone-theme-tokens';

let themeSummaries: ThemeSummary[] = builtinSummaries();
let listLoaded = false;
let listGeneration = 0;
let applyGeneration = 0;
let chooseGeneration = 0;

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
  const selected = state.lib.settings.themeId;
  return themeSummaries.some((theme) => theme.id === selected) ? selected : DEFAULT_THEME_ID;
}

function focusThemeChoice(id: string): void {
  document
    .getElementById('themeChoices')
    ?.querySelector<HTMLButtonElement>(`.themeChoice[data-theme-id="${id}"]`)
    ?.focus();
}

async function chooseTheme(id: string): Promise<void> {
  const choice = themeSummaries.find((theme) => theme.id === id);
  if (!choice) return;
  if (currentThemeId() === id && currentDomThemeId() === id) {
    focusThemeChoice(id);
    return;
  }
  const generation = ++chooseGeneration;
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
    focusThemeChoice(applied);
  } catch (err) {
    if (generation !== chooseGeneration) return;
    toast(`Could not set theme: ${(err as Error).message}`, true);
    await initThemeUi(true);
  }
}

/** Draw the theme cards with name, description, swatch strip and selected state. */
export async function renderThemeChoices(reload = false): Promise<void> {
  if (reload || !listLoaded) {
    const fresh = await refreshThemeList();
    if (!fresh) return;
  }
  drawThemeChoices();
}

function drawThemeChoices(): void {
  const host = $<HTMLElement>('themeChoices');
  if (!host) return;
  const current = currentThemeId();
  host.onkeydown = (event: KeyboardEvent) => {
    const keys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'];
    if (!keys.includes(event.key)) return;
    const buttons = [...host.querySelectorAll<HTMLButtonElement>('.themeChoice')];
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
  host.replaceChildren(
    ...themeSummaries.map((theme) => {
      const active = theme.id === current;
      const swatches = h(
        'span',
        { class: 'themeSwatches', 'aria-hidden': 'true' },
        ...THEME_SWATCH_TOKENS.map((token) =>
          h('span', {
            class: 'themeSwatch',
            style: `background-color: ${theme.swatches[token] || 'var(--bg)'}`,
          }),
        ),
      );
      const hint = theme.description || (theme.source === 'user' ? 'Custom theme.' : '');
      return h(
        'button',
        {
          type: 'button',
          class: active ? 'themeChoice active' : 'themeChoice',
          role: 'radio',
          'aria-checked': String(active),
          tabindex: active ? '0' : '-1',
          'data-theme-id': theme.id,
          onclick: () => void chooseTheme(theme.id),
        },
        swatches,
        h(
          'span',
          { class: 'themeChoiceRow' },
          h('span', { class: 'themeChoiceName', text: theme.name }),
          active ? h('span', { class: 'themeChoiceCheck', text: '✓' }) : null,
        ),
        h('span', { class: 'themeChoiceHint', text: hint }),
      );
    }),
  );
}

/** Boot, Settings changes and profile restores all refresh the active theme. */
export async function initThemeUi(reload = true): Promise<void> {
  await applyTheme(state.lib.settings.themeId);
  await renderThemeChoices(reload);
}
