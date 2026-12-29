/**
 * Custom CSS controls in the Themes panel.
 *
 * The module owns the snippet textarea, picker, save/rename/delete flows and
 * the extra style layer that applies validated CSS on top of the theme token
 * layer. Main validates and stores every snippet; this layer keeps
 * unsaved text safe with an explicit Save / Discard / Cancel prompt.
 */
import { $, h, toast, viewHooks } from './renderer-core.js';
import { COLOR_TOKENS } from './shared/themes.js';
import {
  THEME_ELEMENTS,
  THEME_ELEMENT_COLOR_PROPERTIES,
  THEME_ELEMENT_PROPERTIES,
  extractThemeCssDeclarations,
  getThemeElement,
  isThemeElementId,
  normalizeThemeCssText,
  snippetCssForLayer,
  validateSnippetCss,
  validateSnippetName,
  type ThemeCssList,
  type ThemeCssSnippet,
  type ThemeCssSnippetSummary,
  type ThemeElementId,
} from './shared/theme-css.js';
import { errorText, isThemeManagementBusy } from './renderer-theme-manage.js';
import { isThemeEditorOpen } from './renderer-theme-editor.js';
import { isThemeCssSkipped, themeCssSessionMessage } from './renderer-theme-session.js';
import { createUnsavedDialog } from './renderer-unsaved-dialog.js';

export type ThemeCssHost = {
  /** The active theme card, or null when none is available. */
  getActiveTheme(): { id: string; name: string } | null;
  /** True when a theme id still exists in the current theme list. */
  hasTheme?(id: string): boolean;
  /** Refresh accent state; pass preview CSS while a live preview replaces the saved snippet. */
  accentChanged?: (previewCss?: string) => unknown;
  /** Refresh theme cards after a snippet is saved, toggled or deleted. */
  cssChanged?: () => unknown;
};

const CUSTOM_CSS_STYLE_ID = 'sidetone-theme-custom-css';
const PREVIEW_DELAY_MS = 180;
const INDENT = '  ';
const INDENT_SIZE = INDENT.length;
const EXAMPLE_CSS = [
  '/* Example: warm accent for this theme */',
  ':root {',
  '  --accent: #e0a84f;',
  '  --accent-text: #ffd699;',
  '  --accent-soft: #3a2a14;',
  '}',
].join('\n');
const ELEMENT_EXAMPLE_CSS = [
  '/* Example: style this UI element */',
  'background-color: #1b2233;',
  'color: #eef2f7;',
  'border: 1px solid #3a4655;',
  'border-radius: 12px;',
  'padding: 8px 12px;',
].join('\n');

let host: ThemeCssHost | null = null;
let wired = false;
let busy = false;
let initialized = false;
let loadedThemeId: string | null = null;
let snippets: ThemeCssSnippetSummary[] = [];
let selected: ThemeCssSnippetSummary | null = null;
/** CSS that matches the saved snippet (or '' for a new draft); null after a failed load. */
let baseCss: string | null = '';
/** Saved target element for the open snippet ('' for colour tokens or a new draft). */
let baseElement = '';
/** Target element currently selected in the editor; may differ from baseElement while dirty. */
let draftElement = '';
/** On/off state for a draft that has no snippet file yet; saved snippets use selected.enabled. */
let draftEnabled = true;
/** The enabled snippet whose saved CSS is the active custom layer. */
let activeSnippet: {
  file: string;
  name: string;
  css: string;
  element?: ThemeElementId;
} | null = null;
let findOpen = false;
let findQuery = '';
let findIndex = 0;
let previewTimer: ReturnType<typeof setTimeout> | null = null;
let loadError = false;
let statusMessage = '';
let statusBad = false;
let loadGeneration = 0;
let listFocus: { file: string; kind: 'themeCssToggleInput' | 'themeCssSnippetPick' } | null = null;
let pendingIndent: { value: string; start: number; end: number } | null = null;
let pendingName: ((name: string | null) => void) | null = null;
let pendingDelete: ((ok: boolean) => void) | null = null;

function apiReady(): boolean {
  return (
    typeof window.api?.listThemeCss === 'function' &&
    typeof window.api?.loadThemeCss === 'function' &&
    typeof window.api?.saveThemeCss === 'function' &&
    typeof window.api?.renameThemeCss === 'function' &&
    typeof window.api?.setThemeCssEnabled === 'function' &&
    typeof window.api?.deleteThemeCss === 'function'
  );
}

function activeTheme(): { id: string; name: string } | null {
  return host?.getActiveTheme() ?? null;
}

function textarea(): HTMLTextAreaElement | null {
  return $<HTMLTextAreaElement>('themeCssText');
}

function textareaValue(): string {
  return textarea()?.value ?? '';
}

function isDirty(): boolean {
  if (loadError || baseCss === null) return false;
  return textareaValue() !== baseCss || draftElement !== baseElement;
}

function currentElement(): ThemeElementId | undefined {
  return isThemeElementId(draftElement) ? draftElement : undefined;
}

function elementOrUndefined(raw: unknown): ThemeElementId | undefined {
  return isThemeElementId(raw) ? raw : undefined;
}

function elementRequestValue(): ThemeElementId | null {
  return isThemeElementId(draftElement) ? draftElement : null;
}

function elementLabel(element: string): string {
  const definition = getThemeElement(element);
  return definition ? definition.label : 'colour tokens';
}

function checkboxEnabled(): boolean {
  return selected ? selected.enabled : draftEnabled;
}

function stateStatusText(): string {
  if (isThemeCssSkipped()) return themeCssSessionMessage();
  if (checkboxEnabled()) return 'Your CSS is on.';
  const other = snippets.find((snippet) => snippet.enabled && snippet.file !== selected?.file);
  if (other) return `This snippet is off. "${other.name}" is on.`;
  return 'Your CSS is switched off.';
}

/** Name of the snippet or draft CSS that currently overrides the active theme colours. */
export function activeCssOverride(): { name: string } | null {
  if (isThemeCssSkipped() || loadError) return null;
  let raw: string;
  let name: string;
  let element = '';
  if (selected) {
    if (selected.enabled) {
      raw = textareaValue();
      name = selected.name;
      element = draftElement;
    } else if (activeSnippet) {
      raw = activeSnippet.css;
      name = activeSnippet.name;
      element = activeSnippet.element ?? '';
    } else {
      return null;
    }
  } else if (draftEnabled && textareaValue().trim()) {
    raw = textareaValue();
    name = '';
    element = draftElement;
  } else if (activeSnippet) {
    raw = activeSnippet.css;
    name = activeSnippet.name;
    element = activeSnippet.element ?? '';
  } else {
    return null;
  }
  try {
    validateSnippetCss(raw, element);
    if (Object.keys(extractThemeCssDeclarations(raw)).length === 0) return null;
  } catch {
    return null;
  }
  return { name };
}

function notifyCssChanged(): void {
  void host?.cssChanged?.();
}

/** True while custom CSS has textarea edits that are not saved to disk. */
export function isThemeCssDirty(): boolean {
  return isDirty();
}

/** True while a custom CSS save, load, rename or delete call is in flight. */
export function isThemeCssBusy(): boolean {
  return busy;
}

/** Warning shown in the theme delete dialog about snippets being removed. */
export async function themeCssDeleteWarning(
  deleteThemeId: string,
  activeThemeId: string | null,
): Promise<string> {
  const parts: string[] = [];
  let hasSnippets = false;
  if (typeof window.api?.listThemeCss === 'function') {
    try {
      const listed = await window.api.listThemeCss(deleteThemeId);
      hasSnippets = Array.isArray(listed?.snippets) && listed.snippets.length > 0;
    } catch {
      // When the list cannot be read, keep the cleanup warning rather than hide it.
      hasSnippets = true;
    }
  }
  if (hasSnippets) parts.push('Custom CSS snippets for this theme are deleted too.');
  if (deleteThemeId === activeThemeId && isDirty()) {
    parts.push('Your unsaved custom CSS changes are discarded.');
  }
  return parts.join(' ');
}

function syncStatus(): void {
  const el = $<HTMLElement>('themeCssStatus');
  if (!el) return;
  const state = stateStatusText();
  el.textContent = statusMessage ? `${state} ${statusMessage}` : state;
  el.classList.toggle('bad', statusBad);
  el.classList.toggle('off', !statusBad && !checkboxEnabled());
}

function setStatus(message: string, bad = false): void {
  statusMessage = message;
  statusBad = bad;
  syncStatus();
}

function showError(message: string): void {
  setStatus(message, true);
  toast(message, true);
}

function setNameField(value: string): void {
  const input = $<HTMLInputElement>('themeCssSnippetName');
  if (input && input.value !== value) input.value = value;
}

function copyName(name: string): string {
  return `${name} copy`;
}

/* ------------------------------------------------------------ CSS style layer */

function customStyleElement(create: boolean): HTMLStyleElement | null {
  if (typeof document === 'undefined') return null;
  let style = document.getElementById(CUSTOM_CSS_STYLE_ID) as HTMLStyleElement | null;
  if (!style && create) {
    style = document.createElement('style');
    style.id = CUSTOM_CSS_STYLE_ID;
    document.head?.append(style);
  }
  return style;
}

function keepCustomLayerAfterTokens(style: HTMLStyleElement): void {
  const tokenStyle = document.getElementById('sidetone-theme-tokens');
  if (!tokenStyle || tokenStyle === style || !tokenStyle.parentNode) return;
  if (tokenStyle.parentNode !== style.parentNode) return;
  const siblings = (tokenStyle.parentNode as HTMLElement).children;
  if (!siblings || typeof siblings.length !== 'number') return;
  const tokenIndex = Array.prototype.indexOf.call(siblings, tokenStyle);
  const customIndex = Array.prototype.indexOf.call(siblings, style);
  if (tokenIndex >= 0 && customIndex >= 0 && customIndex < tokenIndex) {
    tokenStyle.parentNode.append(style);
  }
}

function notifyAccentChanged(previewCss?: string): void {
  if (previewCss !== undefined) void host?.accentChanged?.(previewCss);
  else void host?.accentChanged?.();
}

function writeCustomCssLayer(css: string, previewCss?: string): void {
  const skipped = isThemeCssSkipped();
  if (skipped) {
    css = '';
    previewCss = undefined;
  }
  const style = customStyleElement(css !== '');
  if (!css) {
    if (style) {
      style.textContent = '';
      style.remove();
    }
    viewHooks.padColors?.();
    if (!skipped) notifyAccentChanged(previewCss);
    return;
  }
  if (!style) return;
  if (style.textContent !== css) style.textContent = css;
  keepCustomLayerAfterTokens(style);
  viewHooks.padColors?.();
  notifyAccentChanged(previewCss);
}

function clearCustomCssLayer(): void {
  writeCustomCssLayer('');
}

function cancelPreview(): void {
  if (previewTimer !== null) {
    clearTimeout(previewTimer);
    previewTimer = null;
  }
}

/** Validate the draft and apply it locally; never writes to disk and keeps the last working layer on errors. */
function applyPreviewNow(): void {
  previewTimer = null;
  if (isThemeCssSkipped()) {
    clearCustomCssLayer();
    return;
  }
  if (busy || loadError || !activeTheme() || !apiReady()) return;
  const css = textareaValue();
  const element = currentElement();
  try {
    validateSnippetCss(css, element);
  } catch (err) {
    setStatus(`Could not apply custom CSS: ${errorText(err)}`, true);
    return;
  }
  if (!checkboxEnabled()) {
    applySavedLayer();
    setStatus('', false);
    return;
  }
  const applied = snippetCssForLayer(css, element);
  if (readCustomCssLayer() !== applied) writeCustomCssLayer(applied, css);
  else notifyAccentChanged(css);
  setStatus('', false);
}

function schedulePreview(): void {
  if (isThemeCssSkipped()) return;
  cancelPreview();
  previewTimer = setTimeout(() => {
    previewTimer = null;
    applyPreviewNow();
  }, PREVIEW_DELAY_MS);
}

/** Resume a valid draft preview after a failed save without clearing the save error. */
function resumePreviewAfterFailure(): void {
  if (!isDirty() || loadError || !checkboxEnabled()) return;
  try {
    validateSnippetCss(textareaValue(), currentElement());
  } catch {
    return;
  }
  cancelPreview();
  previewTimer = setTimeout(() => {
    previewTimer = null;
    if (busy || loadError || !activeTheme() || !apiReady() || !checkboxEnabled()) return;
    const css = textareaValue();
    const element = currentElement();
    try {
      validateSnippetCss(css, element);
    } catch {
      return;
    }
    const applied = snippetCssForLayer(css, element);
    if (readCustomCssLayer() !== applied) writeCustomCssLayer(applied, css);
    else notifyAccentChanged(css);
  }, PREVIEW_DELAY_MS);
}

/** Raw text in the loose custom CSS layer, for editor preview rollback. */
export function readCustomCssLayer(): string {
  return customStyleElement(false)?.textContent ?? '';
}

/** Put a captured loose custom CSS layer back after a cancelled preview. */
export function restoreCustomCssLayer(css: string): void {
  writeCustomCssLayer(css);
}

/** Apply a saved snippet's CSS after validating it again in the renderer. */
function applySnippetCss(css: string, element?: ThemeElementId): void {
  validateSnippetCss(css, element);
  writeCustomCssLayer(snippetCssForLayer(css, element));
}

/** Apply the layer only while the snippet is on; an off snippet never clears another active snippet. */
function applySnippetState(
  snippet: Pick<ThemeCssSnippet, 'file' | 'name' | 'css' | 'enabled' | 'element'>,
): void {
  if (isThemeCssSkipped()) {
    activeSnippet = null;
    clearCustomCssLayer();
    return;
  }
  if (snippet.enabled) {
    activeSnippet = {
      file: snippet.file,
      name: snippet.name,
      css: snippet.css,
      ...(snippet.element !== undefined ? { element: snippet.element } : {}),
    };
    applySnippetCss(snippet.css, snippet.element);
    return;
  }
  if (activeSnippet?.file === snippet.file) {
    activeSnippet = null;
    clearCustomCssLayer();
  }
}

/** Repaint the saved active snippet layer, or clear it when no snippet is on. */
function applySavedLayer(): void {
  if (isThemeCssSkipped()) {
    activeSnippet = null;
    clearCustomCssLayer();
    return;
  }
  if (activeSnippet) applySnippetCss(activeSnippet.css, activeSnippet.element);
  else clearCustomCssLayer();
}

function setEditorValue(value: string): void {
  const area = textarea();
  if (area && area.value !== value) area.value = value;
}

/** Replace a range through the browser edit command so native undo keeps the edit as one step. */
function replaceRange(area: HTMLTextAreaElement, start: number, end: number, text: string): void {
  const value = area.value;
  if (start === end && text.length === 0) return;
  const expected = value.slice(0, start) + text + value.slice(end);
  setAreaSelection(area, start, end);
  let handled = false;
  if (typeof document !== 'undefined' && typeof document.execCommand === 'function') {
    try {
      handled =
        text.length > 0
          ? document.execCommand('insertText', false, text)
          : document.execCommand('delete');
    } catch {
      handled = false;
    }
  }
  if (!handled || area.value !== expected) area.value = expected;
  const caret = start + text.length;
  setAreaSelection(area, caret, caret);
}

function insertAtSelection(area: HTMLTextAreaElement, text: string): void {
  const { start, end } = selectionBounds(area);
  replaceRange(area, start, end, text);
}

/** Start index of the line that contains pos. */
function lineStartAt(value: string, pos: number): number {
  if (pos <= 0) return 0;
  return value.lastIndexOf('\n', pos - 1) + 1;
}

function indentCurrentLine(area: HTMLTextAreaElement): string {
  const value = area.value;
  const pos = typeof area.selectionStart === 'number' ? area.selectionStart : value.length;
  const lineStart = lineStartAt(value, pos);
  const lineEndRaw = value.indexOf('\n', pos);
  const line = value.slice(lineStart, lineEndRaw === -1 ? value.length : lineEndRaw);
  const match = /^[ \t]*/.exec(line);
  return match ? match[0] : '';
}

function selectionBounds(area: HTMLTextAreaElement): { start: number; end: number } {
  const value = area.value;
  const start = typeof area.selectionStart === 'number' ? area.selectionStart : value.length;
  const end = typeof area.selectionEnd === 'number' ? area.selectionEnd : start;
  return { start, end: Math.max(start, end) };
}

function setAreaSelection(area: HTMLTextAreaElement, start: number, end: number): void {
  area.selectionStart = start;
  area.selectionEnd = end;
  area.setSelectionRange?.(start, end);
}

function selectedLineRange(
  value: string,
  start: number,
  end: number,
): { firstLineStart: number; segmentEnd: number } {
  const firstLineStart = lineStartAt(value, start);
  const lastPos = end > start && value[end - 1] === '\n' ? end - 1 : end;
  const segmentEndRaw = value.indexOf('\n', lastPos);
  const segmentEnd = segmentEndRaw === -1 ? value.length : segmentEndRaw;
  return { firstLineStart, segmentEnd };
}

/** Tab at a caret aligns to the next two-space stop on the line. */
function insertIndentAtCaret(area: HTMLTextAreaElement): number {
  const value = area.value;
  const { start } = selectionBounds(area);
  const lineStart = lineStartAt(value, start);
  const column = start - lineStart;
  const spaces = INDENT_SIZE - (column % INDENT_SIZE);
  insertAtSelection(area, ' '.repeat(spaces));
  return spaces;
}

/** Indent every line touched by a multi-line selection, keeping the selection. */
function indentSelectedLines(area: HTMLTextAreaElement): boolean {
  const value = area.value;
  const { start, end } = selectionBounds(area);
  const { firstLineStart, segmentEnd } = selectedLineRange(value, start, end);
  const lines = value.slice(firstLineStart, segmentEnd).split('\n');
  const indented = lines.map((line) => `${INDENT}${line}`).join('\n');
  replaceRange(area, firstLineStart, segmentEnd, indented);
  const caretStart = start === firstLineStart ? start : start + INDENT_SIZE;
  const caretEnd = end + lines.length * INDENT_SIZE;
  setAreaSelection(area, caretStart, Math.max(caretStart, caretEnd));
  return true;
}

/** Shift+Tab removes one tab or up to two leading spaces from each touched line. */
function outdentSelection(area: HTMLTextAreaElement): boolean {
  const value = area.value;
  const { start, end } = selectionBounds(area);
  const { firstLineStart, segmentEnd } = selectedLineRange(value, start, end);
  const lines = value.slice(firstLineStart, segmentEnd).split('\n');
  let removedFirst = 0;
  let removedTotal = 0;
  const outdented = lines
    .map((line, index) => {
      let count = 0;
      if (line.startsWith('\t')) count = 1;
      else {
        const match = /^ {1,2}/.exec(line);
        count = match ? match[0].length : 0;
      }
      if (index === 0) removedFirst = count;
      removedTotal += count;
      return line.slice(count);
    })
    .join('\n');
  if (removedTotal === 0) return false;
  replaceRange(area, firstLineStart, segmentEnd, outdented);
  const caretStart = Math.max(firstLineStart, start - removedFirst);
  const caretEnd = Math.max(caretStart, end - removedTotal);
  setAreaSelection(area, caretStart, caretEnd);
  return true;
}

/** Backspace at indentation removes one unit: one tab, or spaces back to the previous 2-space stop. */
function backspaceIndent(area: HTMLTextAreaElement): boolean {
  const pending = pendingIndent;
  pendingIndent = null;
  const value = area.value;
  const { start, end } = selectionBounds(area);
  if (start !== end) return false;
  if (pending && value === pending.value && start === pending.end && pending.start < start) {
    replaceRange(area, pending.start, start, '');
    setAreaSelection(area, pending.start, pending.start);
    return true;
  }
  const lineStart = lineStartAt(value, start);
  if (start <= lineStart) return false;
  if (!/^[ \t]+$/.test(value.slice(lineStart, start))) return false;
  let removeStart = start - 1;
  if (value[start - 1] !== '\t') {
    let runStart = start;
    while (runStart > lineStart && value[runStart - 1] === ' ') runStart -= 1;
    const spaces = start - runStart;
    if (spaces === 0) return false;
    const removal = spaces % INDENT_SIZE === 0 ? INDENT_SIZE : spaces % INDENT_SIZE;
    removeStart = start - Math.min(removal, spaces);
  }
  replaceRange(area, removeStart, start, '');
  setAreaSelection(area, removeStart, removeStart);
  return true;
}

/* --------------------------------------------------------------- find bar */

type FindMatch = { start: number; end: number };

function findBarElement(): HTMLElement | null {
  return $<HTMLElement>('themeCssFindBar');
}

function findHighlightElement(): HTMLElement | null {
  return $<HTMLElement>('themeCssFindHighlight');
}

function clearFindHighlight(): void {
  const overlay = findHighlightElement();
  if (!overlay) return;
  overlay.hidden = true;
  overlay.replaceChildren?.();
}

function syncFindHighlightScroll(area: HTMLTextAreaElement): void {
  const overlay = findHighlightElement();
  if (!overlay || overlay.hidden) return;
  try {
    if (typeof overlay.scrollTop === 'number') {
      overlay.scrollTop = typeof area.scrollTop === 'number' ? area.scrollTop : 0;
    }
    if (typeof overlay.scrollLeft === 'number') {
      overlay.scrollLeft = typeof area.scrollLeft === 'number' ? area.scrollLeft : 0;
    }
    if (
      overlay.style &&
      typeof area.offsetWidth === 'number' &&
      area.offsetWidth > 0 &&
      typeof area.clientWidth === 'number'
    ) {
      // Keep the wrapped lines aligned when the textarea shows a scrollbar.
      const scrollbar = Math.max(0, area.offsetWidth - area.clientWidth - 2);
      overlay.style.right = scrollbar > 0 ? `${scrollbar}px` : '';
    }
  } catch {
    /* the overlay only mirrors the text for the highlight */
  }
}

function paintFindHighlight(area: HTMLTextAreaElement, match: FindMatch | null): void {
  const overlay = findHighlightElement();
  if (!overlay) return;
  if (!findOpen || !match || match.end <= match.start) {
    clearFindHighlight();
    return;
  }
  const value = area.value;
  overlay.replaceChildren(
    h('span', { class: 'themeCssFindBefore', text: value.slice(0, match.start) }),
    h('mark', { class: 'themeCssFindHit', text: value.slice(match.start, match.end) }),
    h('span', { class: 'themeCssFindAfter', text: value.slice(match.end) }),
  );
  overlay.hidden = false;
  syncFindHighlightScroll(area);
}

function selectionFindMatch(area: HTMLTextAreaElement): FindMatch | null {
  if (!findQuery) return null;
  const start = area.selectionStart;
  const end = area.selectionEnd;
  if (typeof start !== 'number' || typeof end !== 'number' || end <= start) return null;
  if (area.value.slice(start, end).toLowerCase() !== findQuery.toLowerCase()) return null;
  return { start, end };
}

function findMatches(): FindMatch[] {
  const value = textareaValue();
  if (!findQuery || !value) return [];
  const needle = findQuery.toLowerCase();
  const haystack = value.toLowerCase();
  const matches: FindMatch[] = [];
  let from = 0;
  while (from <= haystack.length - needle.length) {
    const at = haystack.indexOf(needle, from);
    if (at < 0) break;
    matches.push({ start: at, end: at + needle.length });
    from = at + Math.max(1, needle.length);
  }
  return matches;
}

function updateFindControls(matches: FindMatch[]): void {
  const count = $<HTMLElement>('themeCssFindCount');
  if (count) {
    if (!findQuery) count.textContent = '';
    else if (matches.length === 0) count.textContent = 'No matches';
    else count.textContent = `${findIndex + 1} of ${matches.length}`;
  }
  const prev = $<HTMLButtonElement>('btnThemeCssFindPrev');
  const next = $<HTMLButtonElement>('btnThemeCssFindNext');
  if (prev) prev.disabled = matches.length === 0;
  if (next) next.disabled = matches.length === 0;
}

function selectFindMatch(matches: FindMatch[], index: number): void {
  const area = textarea();
  if (!area || matches.length === 0) return;
  findIndex = ((index % matches.length) + matches.length) % matches.length;
  const match = matches[findIndex];
  area.selectionStart = match.start;
  area.selectionEnd = match.end;
  area.setSelectionRange?.(match.start, match.end);
  // The find input keeps focus, so paint a visible overlay highlight first.
  paintFindHighlight(area, match);
  // Scroll the painted match into view; the mark gives exact wrapped-line position.
  try {
    const height = typeof area.clientHeight === 'number' ? area.clientHeight : 0;
    if (height > 0 && typeof area.scrollTop === 'number') {
      const overlay = findHighlightElement();
      const mark = overlay?.querySelector?.('.themeCssFindHit') as HTMLElement | null;
      const markTop = mark && typeof mark.offsetTop === 'number' ? mark.offsetTop : Number.NaN;
      let top = Number.NaN;
      if (Number.isFinite(markTop)) {
        top = Math.max(0, markTop - height / 2);
      } else {
        const before = area.value.slice(0, match.start);
        const line = before.split('\n').length - 1;
        const computed =
          typeof window !== 'undefined' && typeof window.getComputedStyle === 'function'
            ? parseFloat(window.getComputedStyle(area).lineHeight)
            : Number.NaN;
        const lineHeight = Number.isFinite(computed) && computed > 0 ? computed : 20;
        top = Math.max(0, line * lineHeight - height / 2);
      }
      if (Number.isFinite(top)) area.scrollTop = top;
    }
  } catch {
    /* scrolling is a convenience only */
  }
  syncFindHighlightScroll(area);
}

function refreshFind(select: boolean): FindMatch[] {
  const matches = findMatches();
  if (matches.length === 0) findIndex = 0;
  else if (findIndex >= matches.length) findIndex = matches.length - 1;
  updateFindControls(matches);
  if (select && matches.length > 0) {
    selectFindMatch(matches, findIndex);
  } else if (findOpen) {
    const area = textarea();
    const selection = area ? selectionFindMatch(area) : null;
    if (area) paintFindHighlight(area, selection);
  }
  return matches;
}

function openFindBar(): void {
  const bar = findBarElement();
  if (!bar) return;
  const area = textarea();
  const input = $<HTMLInputElement>('themeCssFindInput');
  if (area && typeof area.selectionStart === 'number' && area.selectionEnd > area.selectionStart) {
    const selection = area.value.slice(area.selectionStart, area.selectionEnd);
    if (selection && !selection.includes('\n')) findQuery = selection;
  }
  findOpen = true;
  findIndex = 0;
  bar.hidden = false;
  if (input) {
    input.value = findQuery;
    input.focus?.();
    input.select?.();
  }
  refreshFind(true);
}

function closeFindBar(focusEditor = true): void {
  const bar = findBarElement();
  if (bar) bar.hidden = true;
  findOpen = false;
  clearFindHighlight();
  if (focusEditor) textarea()?.focus?.();
}

function resetFindBar(): void {
  findOpen = false;
  findQuery = '';
  findIndex = 0;
  const bar = findBarElement();
  if (bar) bar.hidden = true;
  clearFindHighlight();
  const input = $<HTMLInputElement>('themeCssFindInput');
  if (input) input.value = '';
  const count = $<HTMLElement>('themeCssFindCount');
  if (count) count.textContent = '';
  const prev = $<HTMLButtonElement>('btnThemeCssFindPrev');
  const next = $<HTMLButtonElement>('btnThemeCssFindNext');
  if (prev) prev.disabled = true;
  if (next) next.disabled = true;
}

function stepFind(delta: number): void {
  if (!findOpen) {
    openFindBar();
    return;
  }
  const matches = findMatches();
  if (matches.length === 0) {
    updateFindControls(matches);
    return;
  }
  selectFindMatch(matches, findIndex + delta);
  updateFindControls(matches);
}

function afterEditorChange(): void {
  pendingIndent = null;
  drawControls();
  schedulePreview();
  if (findOpen) refreshFind(false);
}

function handleSaveShortcut(event: KeyboardEvent): boolean {
  if (isThemeCssSkipped()) return false;
  if (!(event.ctrlKey || event.metaKey) || event.key?.toLowerCase() !== 's') return false;
  event.preventDefault();
  event.stopPropagation?.();
  void saveFromButton();
  return true;
}

function handleEditorKeydown(event: KeyboardEvent): void {
  const area = textarea();
  if (!area) return;
  if (handleSaveShortcut(event)) return;
  if ((event.ctrlKey || event.metaKey) && event.key?.toLowerCase() === 'f') {
    event.preventDefault();
    event.stopPropagation?.();
    openFindBar();
    return;
  }
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation?.();
    pendingIndent = null;
    // Escape always leaves the CSS field; an open find bar closes too.
    if (findOpen) closeFindBar(false);
    area.blur();
    return;
  }
  if (event.altKey || event.ctrlKey || event.metaKey) {
    pendingIndent = null;
    return;
  }
  if (event.key === 'Backspace') {
    if (!event.shiftKey && backspaceIndent(area)) {
      event.preventDefault();
      event.stopPropagation?.();
      afterEditorChange();
    } else {
      pendingIndent = null;
    }
    return;
  }
  pendingIndent = null;
  if (event.key === 'Tab') {
    event.preventDefault();
    if (event.shiftKey) {
      if (outdentSelection(area)) afterEditorChange();
      return;
    }
    const value = area.value;
    const { start, end } = selectionBounds(area);
    if (end > start && value.slice(start, end).includes('\n')) {
      indentSelectedLines(area);
      afterEditorChange();
      return;
    }
    if (end > start) {
      insertAtSelection(area, INDENT);
      afterEditorChange();
      return;
    }
    const spaces = insertIndentAtCaret(area);
    afterEditorChange();
    pendingIndent = { value: area.value, start, end: start + spaces };
    return;
  }
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    insertAtSelection(area, `\n${indentCurrentLine(area)}`);
    afterEditorChange();
  }
}

function undoChanges(): void {
  if (isThemeCssSkipped()) {
    drawControls();
    return;
  }
  if (busy || loadError || baseCss === null) {
    drawControls();
    return;
  }
  resetDraftToBaseline();
}

function insertExample(): void {
  if (isThemeCssSkipped()) return;
  if (busy || loadError) return;
  const area = textarea();
  if (!area) return;
  insertAtSelection(area, getThemeElement(draftElement) ? ELEMENT_EXAMPLE_CSS : EXAMPLE_CSS);
  afterEditorChange();
}

/* -------------------------------------------------------------- data helpers */

function normalizeList(raw: unknown, themeId: string): ThemeCssList {
  const value = raw && typeof raw === 'object' ? (raw as Partial<ThemeCssList>) : {};
  const seen = new Set<string>();
  const list: ThemeCssSnippetSummary[] = [];
  if (Array.isArray(value.snippets)) {
    for (const item of value.snippets) {
      if (!item || typeof item !== 'object') continue;
      const entry = item as Partial<ThemeCssSnippetSummary>;
      if (typeof entry.file !== 'string' || !entry.file || seen.has(entry.file)) continue;
      if (entry.themeId !== undefined && entry.themeId !== themeId) continue;
      seen.add(entry.file);
      const element = elementOrUndefined(entry.element);
      list.push({
        file: entry.file,
        name: typeof entry.name === 'string' && entry.name ? entry.name : entry.file.replace(/\.css$/i, ''),
        themeId,
        enabled: entry.enabled !== false,
        ...(element !== undefined ? { element } : {}),
      });
    }
  }
  const wantedActive = typeof value.activeFile === 'string' ? value.activeFile : null;
  const activeFile =
    wantedActive && list.some((snippet) => snippet.file === wantedActive)
      ? wantedActive
      : list[0]?.file ?? null;
  return { themeId, snippets: list, activeFile };
}

function normalizeSnippet(
  raw: unknown,
  themeId: string,
  fallbackFile: string,
  fallbackName: string,
): ThemeCssSnippet {
  if (!raw || typeof raw !== 'object') {
    throw new Error('The custom CSS snippet data is not valid.');
  }
  const value = raw as Partial<ThemeCssSnippet>;
  if (typeof value.css !== 'string') {
    throw new Error('The custom CSS snippet has no CSS text.');
  }
  if (value.themeId !== undefined && value.themeId !== themeId) {
    throw new Error('This custom CSS snippet belongs to another theme.');
  }
  const file = typeof value.file === 'string' && value.file ? value.file : fallbackFile;
  if (!file) throw new Error('The custom CSS snippet has no file name.');
  const name =
    typeof value.name === 'string' && value.name.trim() ? value.name : fallbackName || file.replace(/\.css$/i, '');
  const element = elementOrUndefined(value.element);
  return {
    file,
    name,
    themeId,
    enabled: value.enabled !== false,
    css: normalizeThemeCssText(value.css),
    ...(element !== undefined ? { element } : {}),
  };
}

function summaryFromSnippet(snippet: ThemeCssSnippet): ThemeCssSnippetSummary {
  const element = elementOrUndefined(snippet.element);
  return {
    file: snippet.file,
    name: snippet.name,
    themeId: snippet.themeId,
    enabled: snippet.enabled,
    ...(element !== undefined ? { element } : {}),
  };
}

/* ---------------------------------------------------------------- dialogs */

function closeDialog(dialog: HTMLDialogElement | null): void {
  if (dialog?.open) dialog.close();
}

const unsavedDialog = createUnsavedDialog({
  dialogId: 'themeCssUnsavedDialog',
  textId: 'themeCssUnsavedText',
  cancelButtonId: 'btnThemeCssUnsavedCancel',
  discardButtonId: 'btnThemeCssUnsavedDiscard',
  saveButtonId: 'btnThemeCssUnsavedSave',
});

function updateNameDialogControls(): void {
  const confirmBtn = $<HTMLButtonElement>('btnThemeCssNameConfirm');
  const cancelBtn = $<HTMLButtonElement>('btnThemeCssNameCancel');
  const input = $<HTMLInputElement>('themeCssNameInput');
  if (confirmBtn) confirmBtn.disabled = busy;
  if (cancelBtn) cancelBtn.disabled = busy;
  if (input) input.disabled = busy;
}

function setNameDialogError(message: string): void {
  const error = $<HTMLElement>('themeCssNameError');
  if (!error) return;
  error.hidden = !message;
  error.textContent = message;
}

function askSnippetName(initial: string): Promise<string | null> {
  return new Promise((resolve) => {
    const dialog = $<HTMLDialogElement>('themeCssNameDialog');
    if (!dialog) {
      resolve(null);
      return;
    }
    pendingName = resolve;
    const title = $<HTMLElement>('themeCssNameTitle');
    const text = $<HTMLElement>('themeCssNameText');
    const confirm = $<HTMLButtonElement>('btnThemeCssNameConfirm');
    const input = $<HTMLInputElement>('themeCssNameInput');
    if (title) title.textContent = 'Rename snippet';
    if (text) text.textContent = 'Choose a new name for this custom CSS snippet. The CSS itself stays as it is.';
    if (confirm) confirm.textContent = 'Rename';
    if (input) {
      input.value = initial;
      input.removeAttribute('aria-invalid');
    }
    setNameDialogError('');
    updateNameDialogControls();
    dialog.showModal();
    input?.focus();
    input?.select?.();
  });
}

function finishNameDialog(name: string | null): void {
  const resolve = pendingName;
  pendingName = null;
  closeDialog($<HTMLDialogElement>('themeCssNameDialog'));
  resolve?.(name);
}

function confirmNameDialog(): void {
  if (!pendingName || busy) return;
  const input = $<HTMLInputElement>('themeCssNameInput');
  const raw = input?.value ?? '';
  try {
    const name = validateSnippetName(raw);
    setNameDialogError('');
    input?.removeAttribute('aria-invalid');
    finishNameDialog(name);
  } catch (err) {
    const message = errorText(err);
    setNameDialogError(message);
    input?.setAttribute('aria-invalid', 'true');
    input?.focus();
  }
}

function askDeleteSnippet(name: string): Promise<boolean> {
  return new Promise((resolve) => {
    const dialog = $<HTMLDialogElement>('themeCssDeleteDialog');
    if (!dialog) {
      resolve(false);
      return;
    }
    pendingDelete = resolve;
    const text = $<HTMLElement>('themeCssDeleteText');
    if (text) {
      text.textContent = `Delete the custom CSS snippet "${name}"? This cannot be undone.`;
    }
    dialog.showModal();
    $<HTMLButtonElement>('btnThemeCssDeleteCancel')?.focus();
  });
}

function finishDeleteDialog(ok: boolean): void {
  const resolve = pendingDelete;
  pendingDelete = null;
  closeDialog($<HTMLDialogElement>('themeCssDeleteDialog'));
  resolve?.(ok);
}

/* ------------------------------------------------------------ controls state */

function snippetsSignature(): string {
  return snippets
    .map(
      (snippet) =>
        `${snippet.file}\u0000${snippet.name}\u0000${snippet.enabled ? '1' : '0'}\u0000${snippet.element ?? ''}`,
    )
    .join('\u0001');
}

function drawSnippetList(blocked: boolean): void {
  const listEl = $<HTMLElement>('themeCssSnippetList');
  if (!listEl) return;
  const doc = typeof document === 'undefined' ? null : document;
  const activeEl = (doc?.activeElement ?? null) as HTMLElement | null;
  const activeFile = activeEl && listEl.contains(activeEl) ? activeEl.getAttribute('data-file') : null;
  const activeFocus = activeEl && activeFile
    ? {
        file: activeFile,
        kind: activeEl.classList.contains('themeCssToggleInput')
          ? ('themeCssToggleInput' as const)
          : ('themeCssSnippetPick' as const),
      }
    : null;
  // A redraw inside the list keeps focus on the matching row. A pending
  // restore is only for a row that was detached while the list was blocked.
  // Never pull focus out of the CSS editor or another control when the list redraws.
  const focusIsNowhere =
    !activeEl || (!!doc && (activeEl === doc.body || activeEl === doc.documentElement));
  const focus = activeFocus ?? (focusIsNowhere ? listFocus : null);
  if (!activeFocus && !focusIsNowhere) listFocus = null;
  if (!snippets.length) {
    listEl.replaceChildren(h('span', { class: 'hint themeCssSnippetsEmpty', text: 'No snippets yet.' }));
    listFocus = null;
    return;
  }
  const rows = snippets.map((snippet) => {
    const isSelected = selected?.file === snippet.file;
    const input = h('input', {
      type: 'checkbox',
      class: 'themeCssToggleInput',
      'data-file': snippet.file,
      'aria-label': `Turn ${snippet.name} ${snippet.enabled ? 'off' : 'on'}`,
    }) as HTMLInputElement;
    input.checked = snippet.enabled;
    input.disabled = blocked;
    input.addEventListener('change', () => {
      listFocus = { file: snippet.file, kind: 'themeCssToggleInput' };
      void setSnippetEnabled(snippet.file, input.checked);
    });
    const label = h(
      'label',
      {
        class: 'themeCssToggle',
        title: snippet.enabled ? `Turn "${snippet.name}" off` : `Turn "${snippet.name}" on`,
      },
      input,
      h(
        'span',
        { class: 'themeCssToggleTrack', 'aria-hidden': 'true' },
        h('span', { class: 'themeCssToggleThumb' }),
      ),
    );
    const pick = h('button', {
      type: 'button',
      class: isSelected ? 'themeCssSnippetPick active' : 'themeCssSnippetPick',
      'data-file': snippet.file,
      ...(isSelected ? { 'aria-current': 'true' } : {}),
      title: `Edit "${snippet.name}" (${elementLabel(snippet.element ?? '')})`,
      text: snippet.name,
    });
    pick.addEventListener('click', () => {
      listFocus = { file: snippet.file, kind: 'themeCssSnippetPick' };
      if (snippet.file !== selected?.file) void loadSnippetFromPicker(snippet.file);
    });
    return h(
      'div',
      {
        class: isSelected ? 'themeCssSnippetItem active' : 'themeCssSnippetItem',
        'data-file': snippet.file,
      },
      label,
      pick,
      h('span', {
        class: 'themeCssSnippetTarget',
        text: snippet.element ? elementLabel(snippet.element) : 'Colours',
      }),
    );
  });
  listEl.replaceChildren(...rows);
  if (focus && !blocked) {
    const next = [...listEl.querySelectorAll(`.${focus.kind}`)].find(
      (el) => el.getAttribute('data-file') === focus.file,
    ) as HTMLElement | undefined;
    if (next) next.focus?.();
    listFocus = null;
  } else if (focus) {
    listFocus = focus;
  } else {
    listFocus = null;
  }
}

function drawControls(): void {
  const theme = activeTheme();
  const blocked =
    busy ||
    isThemeManagementBusy() ||
    isThemeEditorOpen() ||
    isThemeCssSkipped() ||
    !theme ||
    !apiReady();
  const forEl = $<HTMLElement>('themeCssFor');
  if (forEl) {
    forEl.textContent = theme ? `Snippets for ${theme.name}` : 'Snippets';
  }
  const select = $<HTMLSelectElement>('themeCssSnippet');
  if (select) {
    const signature = snippetsSignature();
    if (select.getAttribute('data-signature') !== signature) {
      const options = snippets.map((snippet) => {
        const option = document.createElement('option');
        option.value = snippet.file;
        option.textContent = snippet.name;
        return option;
      });
      select.replaceChildren(...options);
      select.setAttribute('data-signature', signature);
    }
    const wanted = selected?.file ?? '';
    if (select.value !== wanted) select.value = wanted;
    select.disabled = blocked || snippets.length === 0;
  }
  const area = textarea();
  if (area) {
    area.disabled = blocked || loadError;
    if (area.spellcheck !== false) area.spellcheck = false;
  }
  const nameField = $<HTMLInputElement>('themeCssSnippetName');
  if (nameField) nameField.disabled = blocked || loadError;
  const elementSelect = $<HTMLSelectElement>('themeCssElement');
  if (elementSelect) {
    if (elementSelect.getAttribute('data-signature') !== 'theme-elements') {
      const options = [
        { value: '', label: 'Colour tokens (:root)' },
        ...THEME_ELEMENTS.map((element) => ({
          value: element.id,
          label: `${element.label} (${element.selector})`,
        })),
      ].map((entry) => {
        const option = document.createElement('option');
        option.value = entry.value;
        option.textContent = entry.label;
        return option;
      });
      elementSelect.replaceChildren(...options);
      elementSelect.setAttribute('data-signature', 'theme-elements');
    }
    if (elementSelect.value !== draftElement) elementSelect.value = draftElement;
    elementSelect.disabled = blocked || loadError;
  }
  const activeElement = getThemeElement(draftElement);
  const hintEl = $<HTMLElement>('themeCssHint');
  if (hintEl) {
    hintEl.textContent = activeElement
      ? `Write declarations for ${activeElement.label} only, for example background-color: #222222;. Allowed properties: ${THEME_ELEMENT_PROPERTIES.join(', ')}. Up to 64 KB per snippet.`
      : 'Only :root { --token: value; } colour rules and /* comments */ are allowed. Up to 64 KB per snippet.';
  }
  if (area) {
    area.placeholder = activeElement
      ? 'background-color: #151a20;\ncolor: #ffffff;'
      : ':root {\n  --accent: #6f4bf0;\n}';
  }
  const saveBtn = $<HTMLButtonElement>('btnThemeCssSave');
  if (saveBtn) {
    saveBtn.disabled = blocked || loadError;
    saveBtn.title = blocked
      ? 'Custom CSS is not available right now.'
      : loadError
        ? 'Fix or delete the snippet that could not be loaded.'
        : selected
          ? `Save and apply changes to "${selected.name}" (Ctrl+S)`
          : 'Save and apply this CSS as a new snippet (Ctrl+S)';
  }
  const undoBtn = $<HTMLButtonElement>('btnThemeCssUndo');
  if (undoBtn) {
    undoBtn.disabled = blocked || loadError || !isDirty();
    undoBtn.title = isDirty() ? 'Undo unsaved changes' : 'There are no unsaved changes.';
  }
  const exampleBtn = $<HTMLButtonElement>('btnThemeCssExample');
  if (exampleBtn) {
    exampleBtn.disabled = blocked || loadError;
    exampleBtn.title = 'Insert an example CSS block at the cursor';
  }
  const enabledBox = $<HTMLInputElement>('themeCssEnabled');
  if (enabledBox) {
    enabledBox.checked = checkboxEnabled();
    enabledBox.disabled = blocked || loadError;
    enabledBox.title = checkboxEnabled()
      ? 'Turn off this custom CSS without deleting its text'
      : 'Turn on this custom CSS';
  }
  const saveAsBtn = $<HTMLButtonElement>('btnThemeCssSaveAs');
  if (saveAsBtn) {
    saveAsBtn.disabled = blocked || loadError;
    saveAsBtn.title = blocked
      ? 'Custom CSS is not available right now.'
      : loadError
        ? 'Fix or delete the snippet that could not be loaded.'
        : 'Save this CSS as a new snippet with the name above';
  }
  const newBtn = $<HTMLButtonElement>('btnThemeCssNew');
  if (newBtn) {
    newBtn.disabled = blocked || loadError;
    newBtn.title =
      blocked || loadError
        ? 'Custom CSS is not available right now.'
        : 'Start a new custom CSS snippet';
  }
  const tokensBtn = $<HTMLButtonElement>('btnThemeCssTokens');
  if (tokensBtn) {
    tokensBtn.disabled = false;
    tokensBtn.title = activeElement
      ? `Show the ${COLOR_TOKENS.length} colour tokens you can use for ${activeElement.label}`
      : `Show the ${COLOR_TOKENS.length} colour tokens you can use in a colour snippet`;
  }
  const elementsBtn = $<HTMLButtonElement>('btnThemeCssElements');
  if (elementsBtn) {
    elementsBtn.disabled = false;
    elementsBtn.title = `Show the ${THEME_ELEMENTS.length} UI elements you can style with safe properties`;
  }
  drawSnippetList(blocked);
  const renameBtn = $<HTMLButtonElement>('btnThemeCssRename');
  if (renameBtn) {
    renameBtn.disabled = blocked || !selected;
    renameBtn.title = selected ? `Rename "${selected.name}"` : 'Choose a snippet first.';
  }
  const deleteBtn = $<HTMLButtonElement>('btnThemeCssDelete');
  if (deleteBtn) {
    deleteBtn.disabled = blocked || !selected;
    deleteBtn.title = selected ? `Delete "${selected.name}"` : 'Choose a snippet first.';
  }
  const dirtyEl = $<HTMLElement>('themeCssDirty');
  if (dirtyEl) {
    const dirty = isDirty();
    dirtyEl.hidden = !dirty;
    dirtyEl.textContent = dirty ? 'Unsaved changes.' : '';
  }
  if (findOpen) updateFindControls(findMatches());
  syncStatus();
  const confirmBtn = $<HTMLButtonElement>('btnThemeCssDeleteConfirm');
  if (confirmBtn) confirmBtn.disabled = busy;
  updateNameDialogControls();
}

function resetDraftToBaseline(): void {
  cancelPreview();
  if (isThemeCssSkipped()) {
    draftElement = baseElement;
    setEditorValue('');
    clearCustomCssLayer();
    setStatus('', false);
    drawControls();
    return;
  }
  draftElement = baseElement;
  setEditorValue(baseCss ?? '');
  if (selected && baseCss !== null) applySnippetState({ ...selected, css: baseCss });
  else applySavedLayer();
  setStatus('', false);
  // Undo changes replaces the text, so refresh an open find bar's count and highlight.
  if (findOpen) refreshFind(true);
  drawControls();
}

/* ------------------------------------------------------------ save / rename */

function updateSummary(snippet: ThemeCssSnippet): void {
  const previousFile = selected?.file ?? '';
  selected = summaryFromSnippet(snippet);
  const replaced = snippets.map((entry) => {
    if (entry.file === snippet.file || entry.file === previousFile) return summaryFromSnippet(snippet);
    return entry;
  });
  if (!replaced.some((entry) => entry.file === snippet.file)) {
    replaced.push(summaryFromSnippet(snippet));
  }
  snippets = replaced.sort(
    (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.file.localeCompare(b.file),
  );
}

async function saveExisting(): Promise<boolean> {
  if (isThemeCssSkipped()) {
    drawControls();
    return false;
  }
  const theme = activeTheme();
  if (!theme || !selected || baseCss === null) return false;
  if (busy) return false;
  cancelPreview();
  let resumePreview = false;
  busy = true;
  drawControls();
  try {
    const raw = await window.api.saveThemeCss({
      themeId: theme.id,
      file: selected.file,
      css: textareaValue(),
      element: elementRequestValue(),
    });
    if (activeTheme()?.id !== theme.id) return false;
    const snippet = normalizeSnippet(raw, theme.id, selected.file, selected.name);
    // Validation runs again here before any style is applied. Saving keeps
    // the snippet's on/off state, so an off snippet stays off.
    applySnippetState(snippet);
    updateSummary(snippet);
    baseCss = snippet.css;
    baseElement = snippet.element ?? '';
    draftElement = baseElement;
    draftEnabled = snippet.enabled;
    loadError = false;
    setEditorValue(snippet.css);
    setNameField(copyName(snippet.name));
    const message = snippet.enabled
      ? `Saved custom CSS "${snippet.name}".`
      : `Saved custom CSS "${snippet.name}" (off).`;
    setStatus(message, false);
    toast(message);
    notifyCssChanged();
    return true;
  } catch (err) {
    if (activeTheme()?.id !== theme.id) return false;
    const message = `Could not save custom CSS: ${errorText(err)}`;
    showError(message);
    resumePreview = true;
    return false;
  } finally {
    busy = false;
    if (resumePreview) resumePreviewAfterFailure();
    drawControls();
  }
}

async function saveNewSnippet(): Promise<boolean> {
  if (isThemeCssSkipped()) {
    drawControls();
    return false;
  }
  const theme = activeTheme();
  if (!theme || busy || loadError) return false;
  const nameInput = $<HTMLInputElement>('themeCssSnippetName');
  let name: string;
  try {
    name = validateSnippetName(nameInput?.value ?? '');
    nameInput?.removeAttribute('aria-invalid');
  } catch (err) {
    const message = `Could not save custom CSS: ${errorText(err)}`;
    showError(message);
    nameInput?.setAttribute('aria-invalid', 'true');
    nameInput?.focus();
    return false;
  }
  cancelPreview();
  const css = textareaValue();
  const enabled = checkboxEnabled();
  let resumePreview = false;
  busy = true;
  drawControls();
  try {
    const raw = await window.api.saveThemeCss({
      themeId: theme.id,
      name,
      css,
      enabled,
      element: elementRequestValue(),
    });
    if (activeTheme()?.id !== theme.id) return false;
    const snippet = normalizeSnippet(raw, theme.id, `${name}.css`, name);
    // Refresh the summary list so the new file appears in the dropdown.
    let freshSnippets = snippets;
    try {
      const listed = normalizeList(await window.api.listThemeCss(theme.id), theme.id);
      if (activeTheme()?.id !== theme.id) return false;
      freshSnippets = listed.snippets;
    } catch {
      if (activeTheme()?.id !== theme.id) return false;
      // Keep the saved snippet visible even if the listing call failed.
    }
    applySnippetState(snippet);
    selected = summaryFromSnippet(snippet);
    snippets = freshSnippets;
    if (!snippets.some((entry) => entry.file === snippet.file)) {
      snippets = [...snippets, summaryFromSnippet(snippet)].sort(
        (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.file.localeCompare(b.file),
      );
    } else {
      snippets = snippets.map((entry) =>
        entry.file === snippet.file ? summaryFromSnippet(snippet) : entry,
      );
    }
    baseCss = snippet.css;
    baseElement = snippet.element ?? '';
    draftElement = baseElement;
    draftEnabled = snippet.enabled;
    loadError = false;
    setEditorValue(snippet.css);
    setNameField(copyName(snippet.name));
    const message = snippet.enabled
      ? `Saved custom CSS "${snippet.name}".`
      : `Saved custom CSS "${snippet.name}" (off).`;
    setStatus(message, false);
    toast(message);
    notifyCssChanged();
    return true;
  } catch (err) {
    if (activeTheme()?.id !== theme.id) return false;
    const message = `Could not save custom CSS: ${errorText(err)}`;
    showError(message);
    resumePreview = true;
    return false;
  } finally {
    busy = false;
    if (resumePreview) resumePreviewAfterFailure();
    drawControls();
  }
}

async function saveFromButton(): Promise<boolean> {
  if (isThemeCssSkipped()) {
    drawControls();
    return false;
  }
  if (busy || loadError) return false;
  if (!selected) return saveNewSnippet();
  return saveExisting();
}


async function renameSnippet(): Promise<boolean> {
  if (isThemeCssSkipped()) {
    drawControls();
    return false;
  }
  const theme = activeTheme();
  if (!theme || !selected || busy) return false;
  const previousFile = selected.file;
  const name = await askSnippetName(selected.name);
  if (name === null) {
    drawControls();
    return false;
  }
  if (activeTheme()?.id !== theme.id) {
    drawControls();
    return false;
  }
  if (name === selected.name) return false;
  if (busy) return false;
  cancelPreview();
  busy = true;
  drawControls();
  try {
    const raw = await window.api.renameThemeCss({
      themeId: theme.id,
      file: previousFile,
      name,
    });
    if (activeTheme()?.id !== theme.id) return false;
    const snippet = normalizeSnippet(raw, theme.id, previousFile, name);
    validateSnippetCss(snippet.css, snippet.element);
    // Keep unsaved textarea edits; only the name/file and saved baseline change.
    const area = textarea();
    const keepDraft = isDirty();
    const keptElement = draftElement;
    let freshSnippets: ThemeCssSnippetSummary[] | null = null;
    try {
      const listed = normalizeList(await window.api.listThemeCss(theme.id), theme.id);
      if (activeTheme()?.id !== theme.id) return false;
      freshSnippets = listed.snippets;
    } catch {
      if (activeTheme()?.id !== theme.id) return false;
    }
    applySnippetState(snippet);
    selected = summaryFromSnippet(snippet);
    baseCss = snippet.css;
    baseElement = snippet.element ?? '';
    draftElement = keepDraft ? keptElement : baseElement;
    draftEnabled = snippet.enabled;
    loadError = false;
    setNameField(copyName(snippet.name));
    if (area && !keepDraft) area.value = snippet.css;
    if (freshSnippets) {
      snippets = freshSnippets;
    } else {
      snippets = snippets
        .filter((entry) => entry.file !== previousFile || entry.file === snippet.file)
        .map((entry) => (entry.file === previousFile ? summaryFromSnippet(snippet) : entry));
    }
    if (!snippets.some((entry) => entry.file === snippet.file)) {
      snippets = [...snippets, summaryFromSnippet(snippet)].sort(
        (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.file.localeCompare(b.file),
      );
    } else {
      snippets = snippets.map((entry) =>
        entry.file === snippet.file ? summaryFromSnippet(snippet) : entry,
      );
    }
    selected = summaryFromSnippet(snippet);
    const message = `Renamed custom CSS to "${snippet.name}".`;
    setStatus(message, false);
    toast(message);
    return true;
  } catch (err) {
    if (activeTheme()?.id !== theme.id) return false;
    const message = `Could not rename custom CSS: ${errorText(err)}`;
    showError(message);
    return false;
  } finally {
    busy = false;
    drawControls();
  }
}

async function setSnippetEnabled(file: string, nextEnabled: boolean): Promise<void> {
  if (isThemeCssSkipped()) {
    drawControls();
    return;
  }
  const theme = activeTheme();
  if (!theme || busy || loadError) {
    drawControls();
    return;
  }
  const target = snippets.find((snippet) => snippet.file === file);
  if (!target) {
    drawControls();
    return;
  }
  if (typeof window.api?.setThemeCssEnabled !== 'function') {
    showError('Could not change custom CSS: custom CSS controls are not available.');
    drawControls();
    return;
  }
  // Turning another snippet on switches the editor to it, so ask about unsaved
  // CSS first. Turning the selected off snippet back on keeps the draft.
  if (nextEnabled && !target.enabled && selected?.file !== file && isDirty()) {
    const ready = await ensureThemeCssReadyForLeave();
    if (!ready) {
      drawControls();
      return;
    }
    if (activeTheme()?.id !== theme.id || busy || loadError) {
      drawControls();
      return;
    }
  }
  const freshTarget = snippets.find((snippet) => snippet.file === file) ?? target;
  if (nextEnabled === freshTarget.enabled) {
    drawControls();
    return;
  }
  const wasSelected = selected?.file === file;
  cancelPreview();
  busy = true;
  drawControls();
  try {
    const raw = await window.api.setThemeCssEnabled({
      themeId: theme.id,
      file: freshTarget.file,
      enabled: nextEnabled,
    });
    if (activeTheme()?.id !== theme.id) return;
    const snippet = normalizeSnippet(raw, theme.id, freshTarget.file, freshTarget.name);
    validateSnippetCss(snippet.css, snippet.element);
    let listedSnippets: ThemeCssSnippetSummary[] | null = null;
    try {
      const listed = normalizeList(await window.api.listThemeCss(theme.id), theme.id);
      if (activeTheme()?.id !== theme.id) return;
      listedSnippets = listed.snippets;
    } catch {
      if (activeTheme()?.id !== theme.id) return;
    }
    if (listedSnippets) {
      snippets = listedSnippets;
      if (!snippets.some((entry) => entry.file === snippet.file)) {
        snippets = [...snippets, summaryFromSnippet(snippet)];
      } else {
        snippets = snippets.map((entry) =>
          entry.file === snippet.file ? summaryFromSnippet(snippet) : entry,
        );
      }
    } else {
      snippets = snippets.map((entry) => {
        if (entry.file === snippet.file) return summaryFromSnippet(snippet);
        if (nextEnabled && snippet.enabled && entry.enabled) return { ...entry, enabled: false };
        return entry;
      });
    }
    if (nextEnabled) {
      const keepDraft = wasSelected && isDirty();
      const keptElement = draftElement;
      selected = summaryFromSnippet(snippet);
      baseCss = snippet.css;
      baseElement = snippet.element ?? '';
      draftElement = keepDraft ? keptElement : baseElement;
      draftEnabled = snippet.enabled;
      loadError = false;
      if (!keepDraft) setEditorValue(snippet.css);
      if (!wasSelected) {
        setNameField(copyName(snippet.name));
        resetFindBar();
      }
      applySnippetState(snippet);
      if (keepDraft) {
        const draftCss = textareaValue();
        const draftTarget = currentElement();
        try {
          validateSnippetCss(draftCss, draftTarget);
          writeCustomCssLayer(snippetCssForLayer(draftCss, draftTarget), draftCss);
        } catch {
          // Keep the saved snippet layer when the unsaved draft is invalid.
        }
      }
      setStatus('', false);
      notifyCssChanged();
    } else {
      if (wasSelected) {
        // Keep any unsaved textarea edits; only the on/off state and saved baseline change.
        const keepDraft = isDirty();
        const keptElement = draftElement;
        selected = summaryFromSnippet(snippet);
        baseCss = snippet.css;
        baseElement = snippet.element ?? '';
        draftElement = keepDraft ? keptElement : baseElement;
        draftEnabled = snippet.enabled;
        loadError = false;
        if (!keepDraft) setEditorValue(snippet.css);
      }
      applySnippetState(snippet);
      setStatus('', false);
      notifyCssChanged();
    }
  } catch (err) {
    if (activeTheme()?.id !== theme.id) return;
    const message = `Could not turn custom CSS ${nextEnabled ? 'on' : 'off'}: ${errorText(err)}`;
    showError(message);
  } finally {
    busy = false;
    drawControls();
  }
}

async function toggleSelectedSnippet(): Promise<void> {
  if (isThemeCssSkipped()) {
    drawControls();
    return;
  }
  if (busy || loadError) {
    drawControls();
    return;
  }
  cancelPreview();
  const box = $<HTMLInputElement>('themeCssEnabled');
  const nextEnabled = box ? box.checked : !checkboxEnabled();
  if (!activeTheme()) {
    drawControls();
    return;
  }
  if (!selected) {
    draftEnabled = nextEnabled;
    if (draftEnabled) applyPreviewNow();
    else {
      applySavedLayer();
      setStatus('', false);
    }
    drawControls();
    return;
  }
  await setSnippetEnabled(selected.file, nextEnabled);
}

async function newSnippet(): Promise<void> {
  if (isThemeCssSkipped()) {
    drawControls();
    return;
  }
  if (busy || loadError) {
    drawControls();
    return;
  }
  if (isDirty() && !(await ensureThemeCssReadyForLeave())) {
    drawControls();
    return;
  }
  if (busy) return;
  cancelPreview();
  selected = null;
  baseCss = '';
  baseElement = '';
  draftElement = '';
  // A new snippet starts off when another snippet is already on, so Use my CSS
  // and the status line match the CSS layer that is actually shown.
  draftEnabled = !snippets.some((snippet) => snippet.enabled);
  loadError = false;
  setEditorValue('');
  setNameField('');
  resetFindBar();
  // An enabled snippet of this theme stays visible while the new draft is empty.
  applySavedLayer();
  setStatus('', false);
  drawControls();
  textarea()?.focus();
}

function tokensHintText(element: ReturnType<typeof getThemeElement>): string {
  if (!element) {
    return `Use these ${COLOR_TOKENS.length} colour tokens inside :root { --token: value; } in a colour snippet, for example --accent: #6f4bf0;. In an element snippet, use them with var() in a colour property, for example color: var(--text);.`;
  }
  return `Use these ${COLOR_TOKENS.length} colour tokens as var(--token) in an element snippet for ${element.label}, for example color: var(--text);. The validator accepts var() in any safe property, but colour tokens only take effect in the colour part of: ${THEME_ELEMENT_COLOR_PROPERTIES.join(', ')}. Other safe properties need normal values. Font tokens and new tokens are not allowed.`;
}

function drawTokensList(): void {
  const element = getThemeElement(draftElement);
  const list = $<HTMLElement>('themeTokensList');
  if (list) {
    list.replaceChildren(
      ...COLOR_TOKENS.map((token) =>
        h('code', {
          class: 'themeTokenItem',
          text: element ? `var(${token})` : token,
        }),
      ),
    );
  }
  const hint = $<HTMLElement>('themeTokensHint');
  if (hint) hint.textContent = tokensHintText(element);
}

function openTokensDialog(): void {
  drawTokensList();
  const dialog = $<HTMLDialogElement>('themeTokensDialog');
  if (!dialog) return;
  if (!dialog.open) dialog.showModal();
  $<HTMLButtonElement>('btnThemeTokensClose')?.focus();
}

function drawElementsList(): void {
  const list = $<HTMLElement>('themeElementsList');
  if (list && list.children.length === 0) {
    list.replaceChildren(
      ...THEME_ELEMENTS.map((element) =>
        h(
          'div',
          { class: 'themeElementItem' },
          h('code', { class: 'themeElementSelector', text: element.selector }),
          h('span', { class: 'themeElementLabel', text: element.label }),
        ),
      ),
    );
  }
  const properties = $<HTMLElement>('themeElementsProperties');
  if (properties) properties.textContent = THEME_ELEMENT_PROPERTIES.join(', ');
}

function openElementsDialog(): void {
  drawElementsList();
  const dialog = $<HTMLDialogElement>('themeElementsDialog');
  if (!dialog) return;
  if (!dialog.open) dialog.showModal();
  $<HTMLButtonElement>('btnThemeElementsClose')?.focus();
}

/* ------------------------------------------------------------------ loading */

async function loadSnippetFromPicker(file: string): Promise<void> {
  if (isThemeCssSkipped()) {
    drawControls();
    return;
  }
  const theme = activeTheme();
  if (!theme || busy || !file) {
    drawControls();
    return;
  }
  if (selected?.file === file && baseCss !== null && !loadError) {
    drawControls();
    return;
  }
  if (!snippets.some((snippet) => snippet.file === file)) {
    drawControls();
    return;
  }
  if (!(await ensureThemeCssReadyForLeave())) {
    drawControls();
    return;
  }
  if (busy) {
    drawControls();
    return;
  }
  if (activeTheme()?.id !== theme.id) {
    drawControls();
    return;
  }
  const previousSelected = selected;
  const previousBase = baseCss;
  const previousBaseElement = baseElement;
  const previousDraftElement = draftElement;
  const previousLoadError = loadError;
  const previousText = textareaValue();
  const previousName = $<HTMLInputElement>('themeCssSnippetName')?.value ?? '';
  cancelPreview();
  busy = true;
  drawControls();
  try {
    const raw = await window.api.loadThemeCss(theme.id, file);
    if (activeTheme()?.id !== theme.id) return;
    const fallback = snippets.find((snippet) => snippet.file === file);
    const snippet = normalizeSnippet(raw, theme.id, file, fallback?.name ?? '');
    // Validate before replacing the active style layer, so invalid CSS never
    // replaces the working snippet or its text.
    validateSnippetCss(snippet.css, snippet.element);
    selected = summaryFromSnippet(snippet);
    baseCss = snippet.css;
    baseElement = snippet.element ?? '';
    draftElement = baseElement;
    draftEnabled = snippet.enabled;
    loadError = false;
    resetFindBar();
    setEditorValue(snippet.css);
    setNameField(copyName(snippet.name));
    applySnippetState(snippet);
    setStatus('', false);
  } catch (err) {
    selected = previousSelected;
    baseCss = previousBase;
    baseElement = previousBaseElement;
    draftElement = previousDraftElement;
    loadError = previousLoadError;
    if (activeTheme()?.id !== theme.id) return;
    setEditorValue(previousText);
    setNameField(previousName);
    const message = `Could not load custom CSS: ${errorText(err)}`;
    showError(message);
  } finally {
    busy = false;
    drawControls();
  }
}

async function deleteSelectedSnippet(): Promise<boolean> {
  if (isThemeCssSkipped()) {
    drawControls();
    return false;
  }
  const theme = activeTheme();
  if (!theme || !selected || busy) return false;
  const target = { ...selected };
  const ok = await askDeleteSnippet(target.name);
  if (!ok) {
    drawControls();
    return false;
  }
  if (activeTheme()?.id !== theme.id) {
    drawControls();
    return false;
  }
  if (busy) return false;
  cancelPreview();
  busy = true;
  drawControls();
  try {
    const result = await window.api.deleteThemeCss({ themeId: theme.id, file: target.file });
    if (activeTheme()?.id !== theme.id) return true;
    if (activeSnippet?.file === target.file) {
      activeSnippet = null;
      clearCustomCssLayer();
    }
    const nextActive =
      result && typeof result === 'object' && typeof (result as { activeFile?: unknown }).activeFile === 'string'
        ? (result as { activeFile: string }).activeFile
        : null;
    try {
      const listed = normalizeList(await window.api.listThemeCss(theme.id), theme.id);
      if (activeTheme()?.id !== theme.id) return true;
      snippets = listed.snippets;
    } catch {
      if (activeTheme()?.id !== theme.id) return true;
      snippets = snippets.filter((snippet) => snippet.file !== target.file);
    }
    if (nextActive && nextActive !== target.file && snippets.some((snippet) => snippet.file === nextActive)) {
      try {
        const raw = await window.api.loadThemeCss(theme.id, nextActive);
        if (activeTheme()?.id !== theme.id) return true;
        const fallback = snippets.find((snippet) => snippet.file === nextActive);
        const snippet = normalizeSnippet(raw, theme.id, nextActive, fallback?.name ?? '');
        validateSnippetCss(snippet.css, snippet.element);
        selected = summaryFromSnippet(snippet);
        baseCss = snippet.css;
        baseElement = snippet.element ?? '';
        draftElement = baseElement;
        draftEnabled = snippet.enabled;
        loadError = false;
        resetFindBar();
        setEditorValue(snippet.css);
        setNameField(copyName(snippet.name));
        applySnippetState(snippet);
        const message = snippet.enabled
          ? `Deleted custom CSS "${target.name}". Loaded "${snippet.name}".`
          : `Deleted custom CSS "${target.name}". Loaded "${snippet.name}" (off).`;
        setStatus(message, false);
        toast(message);
        notifyCssChanged();
        return true;
      } catch (err) {
        if (activeTheme()?.id !== theme.id) return true;
        // The deleted file is gone; make sure its CSS disappears and show why
        // the next snippet could not be loaded.
        selected = fallbackFromList(nextActive, theme.id);
        draftEnabled = selected.enabled;
        baseCss = null;
        baseElement = selected.element ?? '';
        draftElement = baseElement;
        loadError = true;
        resetFindBar();
        setEditorValue('');
        setNameField(copyName(selected.name));
        activeSnippet = null;
        clearCustomCssLayer();
        const message = `Deleted custom CSS "${target.name}", but could not load the next snippet: ${errorText(err)}`;
        showError(message);
        notifyCssChanged();
        return true;
      }
    }
    selected = null;
    baseCss = '';
    baseElement = '';
    draftElement = '';
    draftEnabled = true;
    loadError = false;
    resetFindBar();
    setEditorValue('');
    setNameField('');
    activeSnippet = null;
    clearCustomCssLayer();
    const message = `Deleted custom CSS "${target.name}".`;
    setStatus(message, false);
    toast(message);
    notifyCssChanged();
    return true;
  } catch (err) {
    if (activeTheme()?.id !== theme.id) return false;
    const message = `Could not delete custom CSS: ${errorText(err)}`;
    showError(message);
    return false;
  } finally {
    busy = false;
    drawControls();
  }
}

function fallbackFromList(file: string, themeId: string): ThemeCssSnippetSummary {
  return (
    snippets.find((snippet) => snippet.file === file) ?? {
      file,
      name: file.replace(/\.css$/i, ''),
      themeId,
      enabled: true,
    }
  );
}

/**
 * Ask before discarding unsaved CSS. Returns true when the caller may proceed
 * (saved or explicitly discarded) and false on Cancel or a failed save.
 */
export async function ensureThemeCssReadyForLeave(): Promise<boolean> {
  if (!isDirty()) return true;
  if (busy) return false;
  const choice = await unsavedDialog.ask(() => {
    const theme = activeTheme();
    const name = selected?.name;
    const target = name ? `"${name}"` : 'the new snippet';
    const themeName = theme?.name ? ` for ${theme.name}` : '';
    return `Save your unsaved changes to ${target}${themeName} before loading another snippet or theme?`;
  });
  if (choice === 'cancel') {
    drawControls();
    return false;
  }
  if (choice === 'save') {
    if (selected && baseCss !== null) return saveExisting();
    return saveNewSnippet();
  }
  resetDraftToBaseline();
  return true;
}

/**
 * Load the snippets for the active theme and apply its saved snippet CSS.
 * Switching to another theme clears the old custom layer first; a failed load
 * shows an English error and leaves the invalid file untouched.
 */
export async function syncThemeCssForTheme(
  themeIdRaw?: string,
  options?: { reload?: boolean },
): Promise<void> {
  if (!host) return;
  if (isThemeCssSkipped()) {
    ++loadGeneration;
    cancelPreview();
    activeSnippet = null;
    resetFindBar();
    clearCustomCssLayer();
    initialized = true;
    loadedThemeId = null;
    snippets = [];
    selected = null;
    baseCss = '';
    baseElement = '';
    draftElement = '';
    draftEnabled = true;
    loadError = false;
    setEditorValue('');
    setNameField('');
    setStatus('', false);
    drawControls();
    return;
  }
  if (!apiReady()) {
    drawControls();
    return;
  }
  const theme = activeTheme();
  const themeId = themeIdRaw ?? theme?.id ?? '';
  if (!themeId) {
    drawControls();
    return;
  }
  if (initialized && loadedThemeId === themeId) {
    // Keep an unsaved draft in place. Only an explicit reload (boot or profile
    // restore) re-reads the list when the same theme is still active.
    if (!options?.reload || isDirty() || busy) {
      drawControls();
      return;
    }
  }
  if (initialized && loadedThemeId !== themeId && isDirty()) {
    const previousThemeExists = host.hasTheme ? host.hasTheme(loadedThemeId ?? '') : true;
    if (previousThemeExists) {
      if (busy) return;
      if (!(await ensureThemeCssReadyForLeave())) {
        drawControls();
        return;
      }
      if (activeTheme()?.id !== themeId) {
        drawControls();
        return;
      }
    }
  }
  const generation = ++loadGeneration;
  cancelPreview();
  activeSnippet = null;
  resetFindBar();
  clearCustomCssLayer();
  initialized = true;
  loadedThemeId = themeId;
  snippets = [];
  selected = null;
  baseCss = '';
  baseElement = '';
  draftElement = '';
  draftEnabled = true;
  loadError = false;
  setEditorValue('');
  setNameField('');
  setStatus('', false);
  drawControls();
  try {
    const listed = normalizeList(await window.api.listThemeCss(themeId), themeId);
    if (generation !== loadGeneration) return;
    snippets = listed.snippets;
    const activeFile = listed.activeFile;
    if (!activeFile) {
      selected = null;
      baseCss = '';
      baseElement = '';
      draftElement = '';
      draftEnabled = true;
      loadError = false;
      setEditorValue('');
      setNameField('');
      drawControls();
      return;
    }
    const fallback = snippets.find((snippet) => snippet.file === activeFile);
    try {
      const raw = await window.api.loadThemeCss(themeId, activeFile);
      if (generation !== loadGeneration) return;
      const snippet = normalizeSnippet(raw, themeId, activeFile, fallback?.name ?? '');
      validateSnippetCss(snippet.css, snippet.element);
      selected = summaryFromSnippet(snippet);
      baseCss = snippet.css;
      baseElement = snippet.element ?? '';
      draftElement = baseElement;
      draftEnabled = snippet.enabled;
      loadError = false;
      setEditorValue(snippet.css);
      setNameField(copyName(snippet.name));
      applySnippetState(snippet);
      setStatus('', false);
      drawControls();
    } catch (err) {
      if (generation !== loadGeneration) return;
      selected = fallback ?? fallbackFromList(activeFile, themeId);
      draftEnabled = selected.enabled;
      baseCss = null;
      baseElement = selected.element ?? '';
      draftElement = baseElement;
      loadError = true;
      setEditorValue('');
      setNameField(copyName(selected.name));
      activeSnippet = null;
      clearCustomCssLayer();
      setStatus(`Could not load custom CSS: ${errorText(err)}`, true);
      drawControls();
    }
  } catch (err) {
    if (generation !== loadGeneration) return;
    snippets = [];
    selected = null;
    baseCss = '';
    baseElement = '';
    draftElement = '';
    draftEnabled = true;
    loadError = false;
    setEditorValue('');
    setNameField('');
    drawControls();
    setStatus(`Could not load custom CSS: ${errorText(err)}`, true);
  }
}

/** Refresh the card labels and control states when the Themes view opens. */
export function renderThemeCssPanel(): void {
  drawControls();
}

/* ------------------------------------------------------------------ wiring */

export function initThemeCss(nextHost: ThemeCssHost): void {
  host = nextHost;
  if (wired) {
    drawControls();
    return;
  }
  wired = true;

  const area = textarea();
  area?.addEventListener('input', () => afterEditorChange());
  area?.addEventListener('keydown', (event) => handleEditorKeydown(event as KeyboardEvent));
  area?.addEventListener('scroll', () => {
    if (area) syncFindHighlightScroll(area);
  });
  // Keep the highlight overlay aligned when the window or textarea resizes.
  const syncOverlay = (): void => {
    if (!findOpen) return;
    const current = textarea();
    if (current) syncFindHighlightScroll(current);
  };
  window.addEventListener?.('resize', syncOverlay);
  if (typeof ResizeObserver === 'function' && area) {
    new ResizeObserver(syncOverlay).observe(area);
  }
  clearFindHighlight();
  for (const id of ['themeCssSnippetName', 'themeCssSnippet', 'themeCssEnabled', 'themeCssElement']) {
    $(id)?.addEventListener('keydown', (event) => handleSaveShortcut(event as KeyboardEvent));
  }
  $<HTMLSelectElement>('themeCssElement')?.addEventListener('change', (event) => {
    const value = (event.target as HTMLSelectElement | null)?.value ?? '';
    draftElement = isThemeElementId(value) ? value : '';
    setStatus('', false);
    afterEditorChange();
  });
  $<HTMLElement>('themePanelCss')?.addEventListener('keydown', (event) => {
    const keyEvent = event as KeyboardEvent;
    if (!keyEvent.defaultPrevented) handleSaveShortcut(keyEvent);
  });
  $<HTMLSelectElement>('themeCssSnippet')?.addEventListener('change', (event) => {
    const file = (event.target as HTMLSelectElement | null)?.value ?? '';
    if (!file || file === selected?.file) {
      drawControls();
      return;
    }
    void loadSnippetFromPicker(file);
  });
  $<HTMLInputElement>('themeCssEnabled')?.addEventListener('change', () => void toggleSelectedSnippet());
  $<HTMLButtonElement>('btnThemeCssSave')?.addEventListener('click', () => void saveFromButton());
  $<HTMLButtonElement>('btnThemeCssUndo')?.addEventListener('click', () => undoChanges());
  $<HTMLButtonElement>('btnThemeCssExample')?.addEventListener('click', () => insertExample());
  $<HTMLButtonElement>('btnThemeCssSaveAs')?.addEventListener('click', () => void saveNewSnippet());
  $<HTMLButtonElement>('btnThemeCssNew')?.addEventListener('click', () => void newSnippet());
  $<HTMLButtonElement>('btnThemeCssTokens')?.addEventListener('click', () => openTokensDialog());
  $<HTMLButtonElement>('btnThemeTokensClose')?.addEventListener('click', () => {
    const dialog = $<HTMLDialogElement>('themeTokensDialog');
    if (dialog?.open) dialog.close();
  });
  $<HTMLButtonElement>('btnThemeCssElements')?.addEventListener('click', () => openElementsDialog());
  $<HTMLButtonElement>('btnThemeElementsClose')?.addEventListener('click', () => {
    const dialog = $<HTMLDialogElement>('themeElementsDialog');
    if (dialog?.open) dialog.close();
  });
  $<HTMLButtonElement>('btnThemeCssRename')?.addEventListener('click', () => void renameSnippet());
  $<HTMLButtonElement>('btnThemeCssDelete')?.addEventListener('click', () => void deleteSelectedSnippet());

  const findInput = $<HTMLInputElement>('themeCssFindInput');
  findInput?.addEventListener('input', () => {
    findQuery = findInput.value;
    findIndex = 0;
    refreshFind(true);
  });
  findInput?.addEventListener('keydown', (event) => {
    const key = (event as KeyboardEvent).key;
    if (key === 'Escape') {
      event.preventDefault();
      event.stopPropagation?.();
      closeFindBar(true);
      return;
    }
    if (key === 'Enter') {
      event.preventDefault();
      event.stopPropagation?.();
      stepFind((event as KeyboardEvent).shiftKey ? -1 : 1);
    }
  });
  $<HTMLButtonElement>('btnThemeCssFindNext')?.addEventListener('click', () => stepFind(1));
  $<HTMLButtonElement>('btnThemeCssFindPrev')?.addEventListener('click', () => stepFind(-1));
  $<HTMLButtonElement>('btnThemeCssFindClose')?.addEventListener('click', () => closeFindBar(true));

  unsavedDialog.wire();

  $<HTMLButtonElement>('btnThemeCssNameConfirm')?.addEventListener('click', () => confirmNameDialog());
  $<HTMLButtonElement>('btnThemeCssNameCancel')?.addEventListener('click', () => finishNameDialog(null));
  $<HTMLInputElement>('themeCssNameInput')?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      confirmNameDialog();
    }
  });
  const nameDialog = $<HTMLDialogElement>('themeCssNameDialog');
  nameDialog?.addEventListener('cancel', (event) => {
    event.preventDefault();
    event.stopPropagation?.();
    if (!busy) finishNameDialog(null);
  });
  nameDialog?.addEventListener('close', () => {
    if (pendingName && !busy) {
      const resolve = pendingName;
      pendingName = null;
      resolve(null);
    }
  });

  $<HTMLButtonElement>('btnThemeCssDeleteConfirm')?.addEventListener('click', () => finishDeleteDialog(true));
  $<HTMLButtonElement>('btnThemeCssDeleteCancel')?.addEventListener('click', () => finishDeleteDialog(false));
  const deleteDialog = $<HTMLDialogElement>('themeCssDeleteDialog');
  deleteDialog?.addEventListener('cancel', (event) => {
    event.preventDefault();
    event.stopPropagation?.();
    finishDeleteDialog(false);
  });
  deleteDialog?.addEventListener('close', () => {
    if (pendingDelete) {
      const resolve = pendingDelete;
      pendingDelete = null;
      resolve(false);
    }
  });

  drawControls();
}
