/**
 * Custom CSS controls in the Themes panel.
 *
 * The module owns the snippet textarea, picker, save/rename/delete flows and
 * the extra style layer that applies validated colour-only CSS on top of the
 * theme token layer. Main validates and stores every snippet; this layer keeps
 * unsaved text safe with an explicit Save / Discard / Cancel prompt.
 */
import { $, toast, viewHooks } from './renderer-core.js';
import {
  normalizeThemeCssText,
  validateSnippetName,
  validateThemeCss,
  type ThemeCssList,
  type ThemeCssSnippet,
  type ThemeCssSnippetSummary,
} from './shared/theme-css.js';
import { errorText, isThemeManagementBusy } from './renderer-theme-manage.js';
import { isThemeEditorOpen } from './renderer-theme-editor.js';

export type ThemeCssHost = {
  /** The active theme card, or null when none is available. */
  getActiveTheme(): { id: string; name: string } | null;
  /** True when a theme id still exists in the current theme list. */
  hasTheme?(id: string): boolean;
  /** Refresh accent state after the active CSS layer changes. */
  accentChanged?: () => unknown;
};

type UnsavedChoice = 'save' | 'discard' | 'cancel';
type NameDialogMode = 'save-as' | 'rename';

const CUSTOM_CSS_STYLE_ID = 'sidetone-theme-custom-css';

let host: ThemeCssHost | null = null;
let wired = false;
let busy = false;
let initialized = false;
let loadedThemeId: string | null = null;
let snippets: ThemeCssSnippetSummary[] = [];
let selected: ThemeCssSnippetSummary | null = null;
/** CSS that matches the saved snippet (or '' for a new draft); null after a failed load. */
let baseCss: string | null = '';
let loadError = false;
let statusMessage = '';
let statusBad = false;
let loadGeneration = 0;
let pendingUnsaved: ((choice: UnsavedChoice) => void) | null = null;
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
  return textareaValue() !== baseCss;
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

function setStatus(message: string, bad = false): void {
  statusMessage = message;
  statusBad = bad;
  const el = $<HTMLElement>('themeCssStatus');
  if (el) {
    const shown =
      message ||
      (selected && !selected.enabled && !loadError ? `Custom CSS "${selected.name}" is off.` : '');
    el.textContent = shown;
    el.classList.toggle('bad', bad);
  }
}

function showError(message: string): void {
  setStatus(message, true);
  toast(message, true);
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

function writeCustomCssLayer(css: string): void {
  const style = customStyleElement(css !== '');
  if (!css) {
    if (style) {
      style.textContent = '';
      style.remove();
    }
    viewHooks.padColors?.();
    void host?.accentChanged?.();
    return;
  }
  if (!style) return;
  if (style.textContent !== css) style.textContent = css;
  keepCustomLayerAfterTokens(style);
  viewHooks.padColors?.();
  void host?.accentChanged?.();
}

function clearCustomCssLayer(): void {
  writeCustomCssLayer('');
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
function applySnippetCss(css: string): void {
  validateThemeCss(css);
  writeCustomCssLayer(css);
}

/** Apply the layer only while the snippet is on; an off snippet clears it. */
function applySnippetState(snippet: Pick<ThemeCssSnippet, 'css' | 'enabled'>): void {
  if (snippet.enabled) applySnippetCss(snippet.css);
  else clearCustomCssLayer();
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
      list.push({
        file: entry.file,
        name: typeof entry.name === 'string' && entry.name ? entry.name : entry.file.replace(/\.css$/i, ''),
        themeId,
        enabled: entry.enabled !== false,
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
  return {
    file,
    name,
    themeId,
    enabled: value.enabled !== false,
    css: normalizeThemeCssText(value.css),
  };
}

function summaryFromSnippet(snippet: ThemeCssSnippet): ThemeCssSnippetSummary {
  return {
    file: snippet.file,
    name: snippet.name,
    themeId: snippet.themeId,
    enabled: snippet.enabled,
  };
}

/* ---------------------------------------------------------------- dialogs */

function closeDialog(dialog: HTMLDialogElement | null): void {
  if (dialog?.open) dialog.close();
}

function askUnsaved(): Promise<UnsavedChoice> {
  return new Promise((resolve) => {
    const dialog = $<HTMLDialogElement>('themeCssUnsavedDialog');
    if (!dialog) {
      resolve('cancel');
      return;
    }
    pendingUnsaved = resolve;
    const theme = activeTheme();
    const name = selected?.name;
    const text = $<HTMLElement>('themeCssUnsavedText');
    if (text) {
      const target = name ? `"${name}"` : 'the new snippet';
      const themeName = theme?.name ? ` for ${theme.name}` : '';
      text.textContent = `Save your unsaved changes to ${target}${themeName} before loading another snippet or theme?`;
    }
    dialog.showModal();
    $<HTMLButtonElement>('btnThemeCssUnsavedCancel')?.focus();
  });
}

function finishUnsaved(choice: UnsavedChoice): void {
  const resolve = pendingUnsaved;
  pendingUnsaved = null;
  closeDialog($<HTMLDialogElement>('themeCssUnsavedDialog'));
  resolve?.(choice);
}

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

function askSnippetName(mode: NameDialogMode, initial: string): Promise<string | null> {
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
    if (title) title.textContent = mode === 'save-as' ? 'Save snippet as' : 'Rename snippet';
    if (text) {
      text.textContent =
        mode === 'save-as'
          ? 'Choose a name for this custom CSS snippet. It is stored as a separate .css file for this theme.'
          : 'Choose a new name for this custom CSS snippet. The CSS itself stays as it is.';
    }
    if (confirm) confirm.textContent = mode === 'save-as' ? 'Save snippet' : 'Rename';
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
    .map((snippet) => `${snippet.file}\u0000${snippet.name}\u0000${snippet.enabled ? '1' : '0'}`)
    .join('\u0001');
}

function drawControls(): void {
  const theme = activeTheme();
  const blocked = busy || isThemeManagementBusy() || isThemeEditorOpen() || !theme || !apiReady();
  const forEl = $<HTMLElement>('themeCssFor');
  if (forEl) {
    forEl.textContent = theme ? `For ${theme.name}` : 'Choose a theme first.';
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
  const saveBtn = $<HTMLButtonElement>('btnThemeCssSave');
  if (saveBtn) {
    saveBtn.disabled = blocked || loadError;
    saveBtn.title = blocked
      ? 'Custom CSS is not available right now.'
      : loadError
        ? 'Fix or delete the snippet that could not be loaded.'
        : selected
          ? `Save changes to "${selected.name}"`
          : 'Save this CSS as a new snippet';
  }
  const enabledBox = $<HTMLInputElement>('themeCssEnabled');
  if (enabledBox) {
    enabledBox.checked = selected ? selected.enabled : true;
    enabledBox.disabled = blocked || !selected || loadError;
    enabledBox.title = selected
      ? selected.enabled
        ? `Turn off "${selected.name}" without deleting its text`
        : `Turn on "${selected.name}"`
      : 'Choose a snippet first.';
  }
  const saveAsBtn = $<HTMLButtonElement>('btnThemeCssSaveAs');
  if (saveAsBtn) {
    saveAsBtn.disabled = blocked || loadError;
    saveAsBtn.title = blocked
      ? 'Custom CSS is not available right now.'
      : loadError
        ? 'Fix or delete the snippet that could not be loaded.'
        : 'Save this CSS as a new snippet';
  }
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
  const statusEl = $<HTMLElement>('themeCssStatus');
  if (statusEl) {
    const shown =
      statusMessage ||
      (selected && !selected.enabled && !loadError ? `Custom CSS "${selected.name}" is off.` : '');
    statusEl.textContent = shown;
    statusEl.classList.toggle('bad', statusBad);
  }
  const confirmBtn = $<HTMLButtonElement>('btnThemeCssDeleteConfirm');
  if (confirmBtn) confirmBtn.disabled = busy;
  updateNameDialogControls();
}

function resetDraftToBaseline(): void {
  const area = textarea();
  if (area) area.value = baseCss ?? '';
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
  const theme = activeTheme();
  if (!theme || !selected || baseCss === null) return false;
  if (busy) return false;
  busy = true;
  drawControls();
  try {
    const raw = await window.api.saveThemeCss({
      themeId: theme.id,
      file: selected.file,
      css: textareaValue(),
    });
    if (activeTheme()?.id !== theme.id) return false;
    const snippet = normalizeSnippet(raw, theme.id, selected.file, selected.name);
    // Validation runs again here before any style is applied. Saving keeps
    // the snippet's on/off state, so an off snippet stays off.
    applySnippetState(snippet);
    updateSummary(snippet);
    baseCss = snippet.css;
    loadError = false;
    const area = textarea();
    if (area) area.value = snippet.css;
    const message = snippet.enabled
      ? `Saved custom CSS "${snippet.name}".`
      : `Saved custom CSS "${snippet.name}" (off).`;
    setStatus(message, false);
    toast(message);
    return true;
  } catch (err) {
    if (activeTheme()?.id !== theme.id) return false;
    const message = `Could not save custom CSS: ${errorText(err)}`;
    showError(message);
    return false;
  } finally {
    busy = false;
    drawControls();
  }
}

async function saveNewSnippet(): Promise<boolean> {
  const theme = activeTheme();
  if (!theme || busy || loadError) return false;
  const initial = selected ? `${selected.name} copy` : '';
  const name = await askSnippetName('save-as', initial);
  if (name === null) {
    drawControls();
    return false;
  }
  if (busy) return false;
  if (activeTheme()?.id !== theme.id) {
    drawControls();
    return false;
  }
  const css = textareaValue();
  const enabled = selected ? selected.enabled : true;
  busy = true;
  drawControls();
  try {
    const raw = await window.api.saveThemeCss({ themeId: theme.id, name, css, enabled });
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
    loadError = false;
    const area = textarea();
    if (area) area.value = snippet.css;
    const message = snippet.enabled
      ? `Saved custom CSS "${snippet.name}".`
      : `Saved custom CSS "${snippet.name}" (off).`;
    setStatus(message, false);
    toast(message);
    return true;
  } catch (err) {
    if (activeTheme()?.id !== theme.id) return false;
    const message = `Could not save custom CSS: ${errorText(err)}`;
    showError(message);
    return false;
  } finally {
    busy = false;
    drawControls();
  }
}

async function saveFromButton(): Promise<boolean> {
  if (busy || loadError) return false;
  if (!selected) return saveNewSnippet();
  return saveExisting();
}

async function renameSnippet(): Promise<boolean> {
  const theme = activeTheme();
  if (!theme || !selected || busy) return false;
  const previousFile = selected.file;
  const name = await askSnippetName('rename', selected.name);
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
    validateThemeCss(snippet.css);
    // Keep unsaved textarea edits; only the name/file and saved baseline change.
    const area = textarea();
    const keepDraft = isDirty();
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
    loadError = false;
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

async function toggleSelectedSnippet(): Promise<void> {
  const theme = activeTheme();
  if (!theme || !selected || busy) {
    drawControls();
    return;
  }
  const box = $<HTMLInputElement>('themeCssEnabled');
  const nextEnabled = box ? box.checked : !selected.enabled;
  if (typeof window.api?.setThemeCssEnabled !== 'function') {
    showError('Could not change custom CSS: custom CSS controls are not available.');
    drawControls();
    return;
  }
  const target = selected;
  busy = true;
  drawControls();
  try {
    const raw = await window.api.setThemeCssEnabled({
      themeId: theme.id,
      file: target.file,
      enabled: nextEnabled,
    });
    if (activeTheme()?.id !== theme.id) return;
    const snippet = normalizeSnippet(raw, theme.id, target.file, target.name);
    validateThemeCss(snippet.css);
    // Keep any unsaved textarea edits; only the on/off state and saved baseline change.
    const keepDraft = isDirty();
    const area = textarea();
    selected = summaryFromSnippet(snippet);
    snippets = snippets.map((entry) =>
      entry.file === snippet.file ? summaryFromSnippet(snippet) : entry,
    );
    baseCss = snippet.css;
    loadError = false;
    if (area && !keepDraft) area.value = snippet.css;
    applySnippetState(snippet);
    setStatus(
      snippet.enabled ? `Custom CSS "${snippet.name}" is on.` : `Custom CSS "${snippet.name}" is off.`,
      false,
    );
  } catch (err) {
    if (activeTheme()?.id !== theme.id) return;
    const message = `Could not turn custom CSS ${nextEnabled ? 'on' : 'off'}: ${errorText(err)}`;
    showError(message);
  } finally {
    busy = false;
    drawControls();
  }
}

/* ------------------------------------------------------------------ loading */

async function loadSnippetFromPicker(file: string): Promise<void> {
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
  const previousLoadError = loadError;
  const previousText = textareaValue();
  busy = true;
  drawControls();
  try {
    const raw = await window.api.loadThemeCss(theme.id, file);
    if (activeTheme()?.id !== theme.id) return;
    const fallback = snippets.find((snippet) => snippet.file === file);
    const snippet = normalizeSnippet(raw, theme.id, file, fallback?.name ?? '');
    // Validate before replacing the active style layer, so invalid CSS never
    // replaces the working snippet or its text.
    validateThemeCss(snippet.css);
    selected = summaryFromSnippet(snippet);
    baseCss = snippet.css;
    loadError = false;
    const area = textarea();
    if (area) area.value = snippet.css;
    applySnippetState(snippet);
    setStatus(
      snippet.enabled
        ? `Loaded custom CSS "${snippet.name}".`
        : `Custom CSS "${snippet.name}" is off.`,
      false,
    );
  } catch (err) {
    selected = previousSelected;
    baseCss = previousBase;
    loadError = previousLoadError;
    if (activeTheme()?.id !== theme.id) return;
    const area = textarea();
    if (area) area.value = previousText;
    const message = `Could not load custom CSS: ${errorText(err)}`;
    showError(message);
  } finally {
    busy = false;
    drawControls();
  }
}

async function deleteSelectedSnippet(): Promise<boolean> {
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
  busy = true;
  drawControls();
  try {
    const result = await window.api.deleteThemeCss({ themeId: theme.id, file: target.file });
    if (activeTheme()?.id !== theme.id) return true;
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
    const area = textarea();
    if (nextActive && nextActive !== target.file && snippets.some((snippet) => snippet.file === nextActive)) {
      try {
        const raw = await window.api.loadThemeCss(theme.id, nextActive);
        if (activeTheme()?.id !== theme.id) return true;
        const fallback = snippets.find((snippet) => snippet.file === nextActive);
        const snippet = normalizeSnippet(raw, theme.id, nextActive, fallback?.name ?? '');
        validateThemeCss(snippet.css);
        selected = summaryFromSnippet(snippet);
        baseCss = snippet.css;
        loadError = false;
        if (area) area.value = snippet.css;
        applySnippetState(snippet);
        const message = snippet.enabled
          ? `Deleted custom CSS "${target.name}". Loaded "${snippet.name}".`
          : `Deleted custom CSS "${target.name}". Loaded "${snippet.name}" (off).`;
        setStatus(message, false);
        toast(message);
        return true;
      } catch (err) {
        if (activeTheme()?.id !== theme.id) return true;
        // The deleted file is gone; make sure its CSS disappears and show why
        // the next snippet could not be loaded.
        selected = fallbackFromList(nextActive, theme.id);
        baseCss = null;
        loadError = true;
        if (area) area.value = '';
        clearCustomCssLayer();
        const message = `Deleted custom CSS "${target.name}", but could not load the next snippet: ${errorText(err)}`;
        showError(message);
        return true;
      }
    }
    selected = null;
    baseCss = '';
    loadError = false;
    if (area) area.value = '';
    clearCustomCssLayer();
    const message = `Deleted custom CSS "${target.name}".`;
    setStatus(message, false);
    toast(message);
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
  const choice = await askUnsaved();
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
  clearCustomCssLayer();
  initialized = true;
  loadedThemeId = themeId;
  snippets = [];
  selected = null;
  baseCss = '';
  loadError = false;
  const area = textarea();
  if (area) area.value = '';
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
      loadError = false;
      drawControls();
      return;
    }
    const fallback = snippets.find((snippet) => snippet.file === activeFile);
    try {
      const raw = await window.api.loadThemeCss(themeId, activeFile);
      if (generation !== loadGeneration) return;
      const snippet = normalizeSnippet(raw, themeId, activeFile, fallback?.name ?? '');
      validateThemeCss(snippet.css);
      selected = summaryFromSnippet(snippet);
      baseCss = snippet.css;
      loadError = false;
      if (area) area.value = snippet.css;
      applySnippetState(snippet);
      setStatus(snippet.enabled ? '' : `Custom CSS "${snippet.name}" is off.`, false);
      drawControls();
    } catch (err) {
      if (generation !== loadGeneration) return;
      selected = fallback ?? fallbackFromList(activeFile, themeId);
      baseCss = null;
      loadError = true;
      if (area) {
        area.value = '';
        area.disabled = true;
      }
      clearCustomCssLayer();
      setStatus(`Could not load custom CSS: ${errorText(err)}`, true);
      drawControls();
    }
  } catch (err) {
    if (generation !== loadGeneration) return;
    snippets = [];
    selected = null;
    baseCss = '';
    loadError = false;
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

  textarea()?.addEventListener('input', () => drawControls());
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
  $<HTMLButtonElement>('btnThemeCssSaveAs')?.addEventListener('click', () => void saveNewSnippet());
  $<HTMLButtonElement>('btnThemeCssRename')?.addEventListener('click', () => void renameSnippet());
  $<HTMLButtonElement>('btnThemeCssDelete')?.addEventListener('click', () => void deleteSelectedSnippet());

  $<HTMLButtonElement>('btnThemeCssUnsavedSave')?.addEventListener('click', () => finishUnsaved('save'));
  $<HTMLButtonElement>('btnThemeCssUnsavedDiscard')?.addEventListener('click', () => finishUnsaved('discard'));
  $<HTMLButtonElement>('btnThemeCssUnsavedCancel')?.addEventListener('click', () => finishUnsaved('cancel'));
  const unsavedDialog = $<HTMLDialogElement>('themeCssUnsavedDialog');
  unsavedDialog?.addEventListener('cancel', (event) => {
    event.preventDefault();
    event.stopPropagation?.();
    finishUnsaved('cancel');
  });
  unsavedDialog?.addEventListener('close', () => {
    if (pendingUnsaved) {
      const resolve = pendingUnsaved;
      pendingUnsaved = null;
      resolve('cancel');
    }
  });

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
