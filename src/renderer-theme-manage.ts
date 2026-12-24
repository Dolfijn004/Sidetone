/**
 * Themes panel controls for importing, exporting and deleting themes, plus the
 * panel open/close wiring and focus return. The rules live in
 * electron/theme-management.ts; this module only binds the panel controls, the
 * target picker and the confirmation dialog to English status messages.
 */
import { $, setView, state, toast, type ViewName } from './renderer-core.js';
import type { ThemeSummary } from './shared/themes.js';

export type ThemeManageHost = {
  /** The theme card that is currently selected in the list. */
  getSelectedTheme(): ThemeSummary | null;
  /** Every built-in and custom theme card, in list order. */
  getThemes(): ThemeSummary[];
  /** True when this theme is the active selection in the app. */
  isThemeActive(id: string): boolean;
  /** Apply a returned active-theme payload from main. */
  applyPayload(payload: unknown): void;
  /** Reload cards and accent controls after a change in main. */
  refresh(): Promise<void>;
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
};

let host: ThemeManageHost | null = null;
let wired = false;
let busy = false;
let statusMessage = '';
let targetId: string | null = null;
let lastSelectedId: string | null = null;
let pendingDelete: ThemeSummary | null = null;
let panelReturnView: ViewName = 'sounds';
let panelReturnFocus: HTMLElement | null = null;

function focusTargetUsable(target: HTMLElement | null): target is HTMLElement {
  if (!target) return false;
  if (target.isConnected === false) return false;
  let node: HTMLElement | null = target;
  while (node) {
    if (node.hidden === true) return false;
    node = (node.parentElement ?? node.parentNode ?? null) as HTMLElement | null;
  }
  return true;
}

/** The card list that is visible in the current view. */
export function visibleThemeHostId(): 'themePanelChoices' | 'themeChoices' {
  return state.view === 'themes' ? 'themePanelChoices' : 'themeChoices';
}

function activeThemeCard(): HTMLButtonElement | null {
  return $<HTMLElement>(visibleThemeHostId())?.querySelector<HTMLButtonElement>('.themeChoice.active') ?? null;
}

function focusActiveThemeCard(): void {
  (activeThemeCard() ?? $<HTMLElement>('themeManageTarget'))?.focus();
}

/** Open the Themes panel from the sidebar or the Appearance quick choice. */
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
  const activeCard = activeThemeCard();
  const closeBtn = $<HTMLButtonElement>('btnThemesPanelClose');
  (activeCard ?? closeBtn)?.focus();
}

/** Close the Themes panel with Escape or its close button; false when a theme dialog is open. */
export function closeThemesPanel(): boolean {
  if (state.view !== 'themes') return false;
  const editorDialog = $<HTMLDialogElement>('themeEditorDialog');
  const deleteDialog = $<HTMLDialogElement>('themeDeleteDialog');
  const cssUnsavedDialog = $<HTMLDialogElement>('themeCssUnsavedDialog');
  const cssNameDialog = $<HTMLDialogElement>('themeCssNameDialog');
  const cssDeleteDialog = $<HTMLDialogElement>('themeCssDeleteDialog');
  if (
    host?.isEditorBusy?.() === true ||
    editorDialog?.open ||
    deleteDialog?.open ||
    cssUnsavedDialog?.open ||
    cssNameDialog?.open ||
    cssDeleteDialog?.open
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

/** The theme picked in the management target select, or the selected card. */
export function getThemeManagementTarget(): ThemeSummary | null {
  return targetTheme();
}

function targetTheme(): ThemeSummary | null {
  const themes = host?.getThemes() ?? [];
  if (targetId) {
    const found = themes.find((theme) => theme.id === targetId);
    if (found) return found;
  }
  return selectedTheme();
}

function drawTargetSelect(selected: ThemeSummary | null, available: boolean): void {
  const themes = host?.getThemes() ?? [];
  const select = $<HTMLSelectElement>('themeManageTarget');
  const valid = targetId && themes.some((theme) => theme.id === targetId) ? targetId : null;
  targetId = valid ?? selected?.id ?? themes[0]?.id ?? null;
  if (!select) return;
  const signature = themes.map((theme) => `${theme.id}\u0000${theme.name}`).join('\u0001');
  if (select.getAttribute('data-signature') !== signature) {
    const options = themes.map((theme) => {
      const option = document.createElement('option');
      option.value = theme.id;
      option.textContent = theme.name;
      return option;
    });
    select.replaceChildren(...options);
    select.setAttribute('data-signature', signature);
  }
  if (select.value !== (targetId ?? '')) select.value = targetId ?? '';
  select.disabled = busy || !available || themes.length === 0;
}

/** Update button availability, the target picker and status for the cards. */
export function renderThemeManagement(selected: ThemeSummary | null = selectedTheme()): void {
  const available = apiReady();
  if (selected && selected.id !== lastSelectedId) {
    if (lastSelectedId !== null || targetId === null) targetId = selected.id;
    lastSelectedId = selected.id;
  }
  drawTargetSelect(selected, available);
  const target = targetTheme();
  const importBtn = $<HTMLButtonElement>('btnThemeImport');
  const exportBtn = $<HTMLButtonElement>('btnThemeExport');
  const deleteBtn = $<HTMLButtonElement>('btnThemeDelete');
  const confirmBtn = $<HTMLButtonElement>('btnThemeDeleteConfirm');

  if (importBtn) {
    importBtn.disabled = busy || !available;
    importBtn.title = available
      ? 'Import a .sbtheme file'
      : 'Theme management is not available right now.';
  }
  if (exportBtn) {
    exportBtn.disabled = busy || !available || !target;
    exportBtn.title = !available
      ? 'Theme management is not available right now.'
      : target
        ? `Export "${target.name}" as a .sbtheme file`
        : 'Choose a theme first.';
  }
  if (deleteBtn) {
    const isCustom = target?.source === 'user';
    deleteBtn.disabled = busy || !available || !target || !isCustom;
    deleteBtn.title = !available
      ? 'Theme management is not available right now.'
      : !target
        ? 'Choose a theme first.'
        : isCustom
          ? `Delete "${target.name}"`
          : 'Built-in themes cannot be deleted.';
  }
  if (confirmBtn) confirmBtn.disabled = busy;
  host?.syncEditButton?.(target);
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

async function importTheme(): Promise<void> {
  const owner = host;
  await runAction(
    'import',
    async () => {
      const result = await window.api.importTheme();
      if (result) await owner?.refresh();
      return result;
    },
    (result) => `Theme "${result.name}" imported.`,
  );
}

/** Export a specific theme without changing the active selection. */
export async function exportThemeFor(theme: ThemeSummary | null): Promise<void> {
  if (!theme) return;
  await runAction(
    'export',
    () => window.api.exportTheme(theme.id),
    (result) => `Theme "${result.name}" exported to ${result.path}.`,
  );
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
  $<HTMLButtonElement>('btnManageThemes')?.addEventListener('click', () =>
    openThemesPanel($<HTMLElement>('btnManageThemes')),
  );
  $<HTMLButtonElement>('btnThemesPanelClose')?.addEventListener('click', () => closeThemesPanel());
  window.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || state.view !== 'themes') return;
    if (closeThemesPanel()) {
      event.preventDefault();
      event.stopPropagation();
    }
  });
  $<HTMLButtonElement>('btnThemeImport')?.addEventListener('click', () => void importTheme());
  $<HTMLButtonElement>('btnThemeExport')?.addEventListener('click', () =>
    void exportThemeFor(targetTheme()),
  );
  $<HTMLButtonElement>('btnThemeDelete')?.addEventListener('click', () =>
    requestDeleteTheme(targetTheme()),
  );
  $<HTMLSelectElement>('themeManageTarget')?.addEventListener('change', (event) => {
    const value = (event.target as HTMLSelectElement | null)?.value ?? '';
    targetId = value || null;
    renderThemeManagement();
  });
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
  renderThemeManagement();
}
