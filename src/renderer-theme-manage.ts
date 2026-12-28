/**
 * Themes panel controls for importing, exporting and deleting themes, plus the
 * panel open/close wiring and focus return. The rules live in
 * electron/theme-management.ts; this module only binds the panel controls, the
 * target picker and the confirmation dialog to English status messages.
 */
import { $, setView, state, toast, type ViewName } from './renderer-core.js';
import type { ThemeImportConflict, ThemeImportResolution, ThemeImportResult, ThemeSummary } from './shared/themes.js';
import { isSafeModeSession } from './renderer-theme-session.js';

export type ThemeManageHost = {
  /** The theme card that is currently selected in the list. */
  getSelectedTheme(): ThemeSummary | null;
  /** Every built-in and custom theme card, in list order. */
  getThemes(): ThemeSummary[];
  /** True when this theme is the active selection in the app. */
  isThemeActive(id: string): boolean;
  /** Apply a returned active-theme payload from main. */
  applyPayload(payload: unknown): void;
  /** Reload cards and accent controls after a change in main; reloadCss forces a fresh snippet reload. */
  refresh(options?: { reloadCss?: boolean }): Promise<void>;
  /** Optional guard before replacing the active theme while custom CSS has unsaved edits. */
  beforeImportReplace?(themeId: string): Promise<boolean>;
  /** Optional guard before Duplicate or New theme switches away from the active theme. */
  beforeNewActiveTheme?(): Promise<boolean>;
  /** Update the Edit button for the theme selected in the target picker. */
  syncEditButton?(target: ThemeSummary | null): void;
  /** True while the theme editor is opening, open or saving. */
  isEditorBusy?(): boolean;
  /** True when deleting this theme must first ask about active custom CSS. */
  needsCssBeforeDelete?(theme: ThemeSummary): boolean;
  /** Optional guard that lets custom CSS save or discard before deleting a theme. */
  beforeDelete?(theme: ThemeSummary): Promise<boolean>;
  /** Optional extra warning for the delete dialog, such as custom CSS cleanup. */
  deleteCssWarning?(theme: ThemeSummary): string | Promise<string> | null;
  /** Open the editor for a theme that was just created with New theme. */
  openEditor?(themeId: string): void;
  /** Move keyboard focus to one theme card after duplicating it. */
  focusThemeCard?(id: string): void;
};

let host: ThemeManageHost | null = null;
let wired = false;
let busy = false;
let statusMessage = '';
let pendingDelete: ThemeSummary | null = null;
let pendingImportConflict: ThemeImportConflict | null = null;
let panelReturnView: ViewName = 'sounds';
let panelReturnFocus: HTMLElement | null = null;

function focusTargetUsable(target: HTMLElement | null): boolean {
  if (!target) return false;
  if (target.isConnected === false) return false;
  let node: HTMLElement | null = target;
  while (node) {
    if (node.hidden === true) return false;
    node = (node.parentElement ?? node.parentNode ?? null) as HTMLElement | null;
  }
  return true;
}

function activeThemeCard(): HTMLButtonElement | null {
  return $<HTMLElement>('themePanelChoices')?.querySelector<HTMLButtonElement>('.themeChoice.active') ?? null;
}

function focusActiveThemeCard(): void {
  const active = activeThemeCard();
  if (active && focusTargetUsable(active)) {
    active.focus();
    return;
  }
  const toggle = active?.closest('.themeGroup')?.querySelector<HTMLButtonElement>('.themeGroupToggle') ?? null;
  if (toggle && focusTargetUsable(toggle)) {
    toggle.focus();
    return;
  }
  $<HTMLButtonElement>('themeTabThemes')?.focus();
}

/** Open the Themes panel from the sidebar. */
export function openThemesPanel(opener?: HTMLElement | null): void {
  if (state.view === 'themes') return;
  const nav = $<HTMLElement>('navThemes');
  const active = opener ?? (document.activeElement as HTMLElement | null);
  panelReturnView = state.view;
  panelReturnFocus = active ?? nav;
  setView('themes');
  if (active === nav) {
    // Sidebar panel items keep focus on their sidebar item, like extension panels.
    nav?.focus();
    return;
  }
  focusActiveThemeCard();
}

/** Close the Themes panel with Escape or its close button; false when a theme dialog is open. */
export function closeThemesPanel(): boolean {
  if (state.view !== 'themes') return false;
  const deleteDialog = $<HTMLDialogElement>('themeDeleteDialog');
  const cssUnsavedDialog = $<HTMLDialogElement>('themeCssUnsavedDialog');
  const cssNameDialog = $<HTMLDialogElement>('themeCssNameDialog');
  const cssDeleteDialog = $<HTMLDialogElement>('themeCssDeleteDialog');
  const tokensDialog = $<HTMLDialogElement>('themeTokensDialog');
  const editorUnsavedDialog = $<HTMLDialogElement>('themeEditorUnsavedDialog');
  const importConflictDialog = $<HTMLDialogElement>('themeImportConflictDialog');
  if (
    host?.isEditorBusy?.() === true ||
    deleteDialog?.open ||
    cssUnsavedDialog?.open ||
    cssNameDialog?.open ||
    cssDeleteDialog?.open ||
    tokensDialog?.open ||
    editorUnsavedDialog?.open ||
    importConflictDialog?.open
  ) {
    return false;
  }
  const targetView = panelReturnView;
  const targetFocus = panelReturnFocus;
  setView(targetView);
  const nav = $<HTMLElement>('navThemes');
  const focusBack = focusTargetUsable(targetFocus) ? targetFocus : nav;
  focusBack?.focus();
  return true;
}

export function errorText(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  // Electron keeps the error class name in the invoke rejection prefix.
  return message.replace(
    /^Error invoking remote method '[^']+':\s*(?:\w*(?:Error|Exception):\s*)?/,
    '',
  );
}

export function isThemeManagementBusy(): boolean {
  return busy;
}

function apiReady(): boolean {
  return (
    typeof window.api?.importTheme === 'function' &&
    typeof window.api?.exportTheme === 'function' &&
    typeof window.api?.deleteTheme === 'function'
  );
}

function setStatus(message: string): void {
  statusMessage = message;
  const el = $<HTMLElement>('themeManageStatus');
  if (el) el.textContent = message;
}

function selectedTheme(): ThemeSummary | null {
  return host?.getSelectedTheme() ?? null;
}

/** The theme card selected in the grid. */
export function getThemeManagementTarget(): ThemeSummary | null {
  return selectedTheme();
}

/** Update button availability and status for the selected theme card. */
export function renderThemeManagement(selected: ThemeSummary | null = selectedTheme()): void {
  const safeMode = isSafeModeSession();
  const lockedTitle = 'Theme changes are off in safe mode.';
  const available = apiReady();
  const canCopy = typeof window.api?.duplicateTheme === 'function';
  const importBtn = $<HTMLButtonElement>('btnThemeImport');
  const newBtn = $<HTMLButtonElement>('btnThemeNew');
  const duplicateBtn = $<HTMLButtonElement>('btnThemeDuplicate');
  const exportBtn = $<HTMLButtonElement>('btnThemeExport');
  const deleteBtn = $<HTMLButtonElement>('btnThemeDelete');
  const confirmBtn = $<HTMLButtonElement>('btnThemeDeleteConfirm');

  if (importBtn) {
    importBtn.disabled = safeMode || busy || !available;
    importBtn.title = safeMode
      ? lockedTitle
      : available
        ? 'Import a .sbtheme file'
        : 'Theme management is not available right now.';
  }
  if (newBtn) {
    newBtn.disabled = safeMode || busy || !canCopy || !selected;
    newBtn.title = safeMode
      ? lockedTitle
      : !canCopy
        ? 'Creating themes is not available right now.'
        : `Create a new custom theme based on "${selected?.name ?? 'the selected theme'}"`;
  }
  if (duplicateBtn) {
    duplicateBtn.disabled = safeMode || busy || !canCopy || !selected;
    duplicateBtn.title = safeMode
      ? lockedTitle
      : !canCopy
        ? 'Duplicating themes is not available right now.'
        : selected
          ? `Duplicate "${selected.name}"`
          : 'Choose a theme first.';
  }
  if (exportBtn) {
    exportBtn.disabled = safeMode || busy || !available || !selected;
    exportBtn.title = safeMode
      ? lockedTitle
      : !available
        ? 'Theme management is not available right now.'
        : selected
          ? `Export "${selected.name}" as a .sbtheme file`
          : 'Choose a theme first.';
  }
  if (deleteBtn) {
    const isCustom = selected?.source === 'user';
    deleteBtn.disabled = safeMode || busy || !available || !selected || !isCustom;
    deleteBtn.title = safeMode
      ? lockedTitle
      : !available
        ? 'Theme management is not available right now.'
        : !selected
          ? 'Choose a theme first.'
          : isCustom
            ? `Delete "${selected.name}"`
            : 'Built-in themes cannot be deleted.';
  }
  if (confirmBtn) confirmBtn.disabled = busy;
  for (const id of ['btnThemeImportReplace', 'btnThemeImportCopy', 'btnThemeImportCancel']) {
    const btn = $<HTMLButtonElement>(id);
    if (btn) btn.disabled = busy;
  }
  host?.syncEditButton?.(selected);
  const statusEl = $<HTMLElement>('themeManageStatus');
  if (statusEl && statusMessage) statusEl.textContent = statusMessage;
}

function closeDeleteDialog(): void {
  pendingDelete = null;
  const dialog = $<HTMLDialogElement>('themeDeleteDialog');
  if (dialog?.open) dialog.close();
}

function openDeleteDialog(theme: ThemeSummary, cssNote = ''): void {
  const dialog = $<HTMLDialogElement>('themeDeleteDialog');
  if (!dialog) return;
  pendingDelete = theme;
  const text = $<HTMLElement>('themeDeleteText');
  if (text) {
    text.textContent = `Are you sure you want to delete "${theme.name}"? This cannot be undone.`;
  }
  const warning = $<HTMLElement>('themeDeleteWarning');
  if (warning) {
    const active = host?.isThemeActive(theme.id) === true;
    warning.hidden = !active;
    warning.textContent = active
      ? 'This theme is currently active. After deleting it, Sidetone switches back to Dark.'
      : '';
  }
  const cssWarning = $<HTMLElement>('themeDeleteCssWarning');
  if (cssWarning) {
    cssWarning.hidden = !cssNote;
    cssWarning.textContent = cssNote;
  }
  renderThemeManagement();
  dialog.showModal();
  $<HTMLButtonElement>('btnThemeDeleteCancel')?.focus();
}

async function runAction<T>(
  verb: string,
  task: () => Promise<T | null>,
  successText: (result: T) => string,
  focusAfter?: () => void,
): Promise<void> {
  if (isSafeModeSession()) {
    toast('Theme changes are off in safe mode.', true);
    return;
  }
  if (busy || !host) return;
  if (!apiReady()) {
    toast('Theme management is not available right now.', true);
    return;
  }
  const focusBefore = document.activeElement as HTMLElement | null;
  busy = true;
  renderThemeManagement();
  try {
    const result = await task();
    if (result === null || result === undefined) return;
    const message = successText(result);
    setStatus(message);
    toast(message);
  } catch (err) {
    const message = `Could not ${verb} theme: ${errorText(err)}`;
    setStatus(message);
    toast(message, true);
  } finally {
    busy = false;
    renderThemeManagement();
    if (focusAfter) {
      focusAfter();
    } else if (
      focusBefore &&
      focusBefore !== document.body &&
      focusTargetUsable(focusBefore) &&
      !(focusBefore as HTMLButtonElement).disabled
    ) {
      focusBefore.focus();
    }
  }
}

function snippetCountLabel(count: number): string {
  return `${count} snippet${count === 1 ? '' : 's'}`;
}

function importSuccessText(result: ThemeImportResult): string {
  const count = result.snippetCount ?? 0;
  const verb = result.resolution === 'replaced' ? 'replaced' : 'imported';
  return `Theme "${result.name}" ${verb} with ${snippetCountLabel(count)}.`;
}

function openImportConflictDialog(conflict: ThemeImportConflict): void {
  pendingImportConflict = conflict;
  const dialog = $<HTMLDialogElement>('themeImportConflictDialog');
  if (!dialog) return;
  const text = $<HTMLElement>('themeImportConflictText');
  if (text) {
    const reason = conflict.nameConflict
      ? conflict.idConflict
        ? `A theme named "${conflict.existingName}" with the same id already exists.`
        : `A theme named "${conflict.existingName}" already exists.`
      : `A theme with the same id already exists as "${conflict.existingName}".`;
    text.textContent = `${reason} The file "${conflict.importedName}" contains ${snippetCountLabel(conflict.snippetCount)}. Replace the existing theme or add it as "${conflict.suggestedName}".`;
  }
  const warning = $<HTMLElement>('themeImportConflictWarning');
  if (warning) {
    warning.hidden = false;
    warning.textContent =
      'Replace existing theme updates the existing theme and its CSS snippets. Add as a copy keeps the existing theme untouched.';
  }
  renderThemeManagement();
  dialog.showModal();
  $<HTMLButtonElement>('btnThemeImportCancel')?.focus();
}

function closeImportConflictDialog(): void {
  pendingImportConflict = null;
  const dialog = $<HTMLDialogElement>('themeImportConflictDialog');
  if (dialog?.open) dialog.close();
}

function clearPendingImport(): void {
  if (typeof window.api?.cancelThemeImport === 'function') {
    void window.api.cancelThemeImport().catch(() => undefined);
  }
}

async function importTheme(): Promise<void> {
  const owner = host;
  let conflict: ThemeImportConflict | null = null;
  await runAction(
    'import',
    async () => {
      const response = await window.api.importTheme();
      if (!response) return null;
      if ('conflict' in response) {
        conflict = response.conflict;
        return null;
      }
      await owner?.refresh();
      return response;
    },
    importSuccessText,
  );
  if (conflict) openImportConflictDialog(conflict);
}

async function resolveImportConflict(resolution: ThemeImportResolution): Promise<void> {
  const conflict = pendingImportConflict;
  if (!conflict) return;
  if (resolution === 'replace' && host?.isThemeActive(conflict.existingId) && host.beforeImportReplace) {
    const allowed = await host.beforeImportReplace(conflict.existingId);
    if (!allowed) return;
  }
  closeImportConflictDialog();
  const owner = host;
  await runAction(
    'import',
    async () => {
      const response = await window.api.importTheme(resolution);
      if (!response || 'conflict' in response) return null;
      const activeReplaced =
        response.resolution === 'replaced' && owner?.isThemeActive(response.id) === true;
      if (activeReplaced) {
        try {
          owner?.applyPayload(await window.api.getActiveTheme());
        } catch {
          // The theme file was stored; refresh still reloads the cards and CSS.
        }
      }
      await owner?.refresh({ reloadCss: activeReplaced });
      return response;
    },
    importSuccessText,
  );
}

/** Export a specific theme. */
export async function exportThemeFor(theme: ThemeSummary | null): Promise<void> {
  if (!theme) return;
  await runAction(
    'export',
    () => window.api.exportTheme(theme.id),
    (result) => `Theme "${result.name}" exported to ${result.path}.`,
  );
}

async function duplicateSelected(): Promise<void> {
  const source = selectedTheme();
  if (!source) return;
  if (typeof window.api?.duplicateTheme !== 'function') {
    toast('Duplicating themes is not available right now.', true);
    return;
  }
  if (host?.beforeNewActiveTheme) {
    const allowed = await host.beforeNewActiveTheme();
    if (!allowed) return;
  }
  let createdId = '';
  await runAction(
    'duplicate',
    async () => {
      const result = await window.api.duplicateTheme(source.id);
      createdId = result.id;
      host?.applyPayload(result.active);
      await host?.refresh();
      return result;
    },
    (result) => `Theme "${result.name}" created.`,
    () => {
      if (createdId && host?.focusThemeCard) host.focusThemeCard(createdId);
      else focusActiveThemeCard();
    },
  );
}

async function createNewTheme(): Promise<void> {
  if (isSafeModeSession()) {
    toast('Theme changes are off in safe mode.', true);
    return;
  }
  const source = selectedTheme();
  if (!source || busy || !host) return;
  if (typeof window.api?.duplicateTheme !== 'function') {
    toast('Creating themes is not available right now.', true);
    return;
  }
  if (host.beforeNewActiveTheme) {
    const allowed = await host.beforeNewActiveTheme();
    if (!allowed) return;
  }
  if (busy) return;
  busy = true;
  renderThemeManagement();
  try {
    const result = await window.api.duplicateTheme(source.id, 'New theme');
    host.applyPayload(result.active);
    await host.refresh();
    const message = `Theme "${result.name}" created.`;
    setStatus(message);
    toast(message);
    busy = false;
    renderThemeManagement();
    host.openEditor?.(result.id);
  } catch (err) {
    busy = false;
    const message = `Could not create theme: ${errorText(err)}`;
    setStatus(message);
    toast(message, true);
    renderThemeManagement();
  }
}

function openDeleteWithWarning(theme: ThemeSummary): void {
  let note: string | Promise<string> | null = null;
  try {
    note = host?.deleteCssWarning?.(theme) ?? '';
  } catch {
    note = '';
  }
  if (note && typeof (note as Promise<string>).then === 'function') {
    void (note as Promise<string>).then(
      (text) => {
        if (!host?.getThemes().some((entry) => entry.id === theme.id)) return;
        openDeleteDialog(theme, text);
      },
      () => {
        if (!host?.getThemes().some((entry) => entry.id === theme.id)) return;
        openDeleteDialog(theme, '');
      },
    );
    return;
  }
  openDeleteDialog(theme, typeof note === 'string' ? note : '');
}

/** Open the delete confirmation for any custom theme card. */
export function requestDeleteTheme(theme: ThemeSummary | null): void {
  if (isSafeModeSession()) {
    toast('Theme changes are off in safe mode.', true);
    return;
  }
  if (!theme) return;
  if (theme.source !== 'user') {
    toast('Built-in themes cannot be deleted.', true);
    return;
  }
  const beforeDelete = host?.beforeDelete;
  if (!beforeDelete || host?.needsCssBeforeDelete?.(theme) !== true) {
    openDeleteWithWarning(theme);
    return;
  }
  void beforeDelete(theme)
    .then((allowed) => {
      if (!allowed) return;
      const current = host?.getThemes().find((entry) => entry.id === theme.id);
      if (!current) return;
      openDeleteWithWarning(current);
    })
    .catch(() => undefined);
}

async function confirmDelete(): Promise<void> {
  const target = pendingDelete;
  closeDeleteDialog();
  if (!target) return;
  await runAction(
    'delete',
    async () => {
      const result = await window.api.deleteTheme(target.id);
      host?.applyPayload(result.active);
      await host?.refresh();
      return result;
    },
    (result) =>
      result.fellBack
        ? `Theme "${result.deletedName}" deleted. Switched back to Dark.`
        : `Theme "${result.deletedName}" deleted.`,
    focusActiveThemeCard,
  );
}

/** Wire the management controls once; later calls update the host callbacks. */
export function initThemeManagement(nextHost: ThemeManageHost): void {
  host = nextHost;
  if (wired) {
    renderThemeManagement();
    return;
  }
  wired = true;
  $<HTMLButtonElement>('navThemes')?.addEventListener('click', () => openThemesPanel($<HTMLElement>('navThemes')));
  window.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || state.view !== 'themes') return;
    if (closeThemesPanel()) {
      event.preventDefault();
      event.stopPropagation();
    }
  });
  $<HTMLButtonElement>('btnThemeImport')?.addEventListener('click', () => void importTheme());
  $<HTMLButtonElement>('btnThemeNew')?.addEventListener('click', () => void createNewTheme());
  $<HTMLButtonElement>('btnThemeDuplicate')?.addEventListener('click', () => void duplicateSelected());
  $<HTMLButtonElement>('btnThemeExport')?.addEventListener('click', () =>
    void exportThemeFor(selectedTheme()),
  );
  $<HTMLButtonElement>('btnThemeDelete')?.addEventListener('click', () =>
    requestDeleteTheme(selectedTheme()),
  );
  $<HTMLButtonElement>('btnThemeDeleteCancel')?.addEventListener('click', () => {
    closeDeleteDialog();
    renderThemeManagement();
  });
  $<HTMLButtonElement>('btnThemeDeleteConfirm')?.addEventListener('click', () => void confirmDelete());
  const dialog = $<HTMLDialogElement>('themeDeleteDialog');
  dialog?.addEventListener('close', () => {
    pendingDelete = null;
    renderThemeManagement();
  });
  dialog?.addEventListener('cancel', () => {
    pendingDelete = null;
    renderThemeManagement();
  });
  $<HTMLButtonElement>('btnThemeImportReplace')?.addEventListener('click', () =>
    void resolveImportConflict('replace'),
  );
  $<HTMLButtonElement>('btnThemeImportCopy')?.addEventListener('click', () =>
    void resolveImportConflict('copy'),
  );
  $<HTMLButtonElement>('btnThemeImportCancel')?.addEventListener('click', () => {
    closeImportConflictDialog();
    clearPendingImport();
    renderThemeManagement();
  });
  const conflictDialog = $<HTMLDialogElement>('themeImportConflictDialog');
  conflictDialog?.addEventListener('close', () => {
    pendingImportConflict = null;
    renderThemeManagement();
  });
  conflictDialog?.addEventListener('cancel', () => {
    pendingImportConflict = null;
    clearPendingImport();
    renderThemeManagement();
  });
  renderThemeManagement();
}
