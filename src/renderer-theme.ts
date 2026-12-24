import { $, h, save, state, toast } from './renderer-core.js';
import {
  DEFAULT_THEME_ID,
  THEMES,
  THEME_SWATCH_TOKENS,
  resolveThemeId,
  themeCss,
  themeTokens,
  type ThemeId,
} from './shared/themes.js';

const THEME_STYLE_ID = 'sidetone-theme-tokens';

/** Write the chosen theme tokens to the token layer on documentElement. */
export function applyTheme(themeId: unknown): ThemeId {
  const id = resolveThemeId(themeId) ?? DEFAULT_THEME_ID;
  const root = typeof document === 'undefined' ? null : document.documentElement;
  if (!root) return id;
  let style = document.getElementById(THEME_STYLE_ID) as HTMLStyleElement | null;
  if (!style) {
    style = document.createElement('style');
    style.id = THEME_STYLE_ID;
    document.head?.append(style);
  }
  const css = themeCss(id);
  if (style.textContent !== css) style.textContent = css;
  if (root.dataset) root.dataset.theme = id;
  return id;
}

function focusThemeChoice(id: ThemeId): void {
  document
    .getElementById('themeChoices')
    ?.querySelector<HTMLButtonElement>(`.themeChoice[data-theme-id="${id}"]`)
    ?.focus();
}

function chooseTheme(id: ThemeId): void {
  if (resolveThemeId(state.lib.settings.themeId) !== id) {
    state.lib.settings.themeId = id;
    applyTheme(id);
    renderThemeChoices();
    save();
    const name = THEMES.find((theme) => theme.id === id)?.name ?? id;
    toast(`Theme set to ${name}.`);
  }
  focusThemeChoice(id);
}

/** Draw the built-in theme cards with name, swatch strip and selected state. */
export function renderThemeChoices(): void {
  const host = $<HTMLElement>('themeChoices');
  if (!host) return;
  const current = resolveThemeId(state.lib.settings.themeId) ?? DEFAULT_THEME_ID;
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
    const nextId = resolveThemeId(buttons[next].dataset.themeId);
    if (nextId) chooseTheme(nextId);
  };
  host.replaceChildren(
    ...THEMES.map((theme) => {
      const active = theme.id === current;
      const tokens = themeTokens(theme.id);
      const swatches = h(
        'span',
        { class: 'themeSwatches', 'aria-hidden': 'true' },
        ...THEME_SWATCH_TOKENS.map((token) =>
          h('span', { class: 'themeSwatch', style: `background-color: ${tokens[token]}` }),
        ),
      );
      return h(
        'button',
        {
          type: 'button',
          class: active ? 'themeChoice active' : 'themeChoice',
          role: 'radio',
          'aria-checked': String(active),
          tabindex: active ? '0' : '-1',
          'data-theme-id': theme.id,
          onclick: () => chooseTheme(theme.id),
        },
        swatches,
        h(
          'span',
          { class: 'themeChoiceRow' },
          h('span', { class: 'themeChoiceName', text: theme.name }),
          active ? h('span', { class: 'themeChoiceCheck', text: '✓' }) : null,
        ),
        h('span', { class: 'themeChoiceHint', text: theme.description }),
      );
    }),
  );
}
