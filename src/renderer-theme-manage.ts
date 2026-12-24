/**
 * Thin Settings → Appearance controls for importing, exporting and deleting
 * themes. The rules live in electron/theme-management.ts; this module only
 * binds buttons, the target picker and the confirmation dialog to Dutch status
 * messages so a separate themes panel can replace the UI later.
 */
import { $, toast } from './renderer-core.js';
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
};

let host: ThemeManageHost | null = null;
let wired = false;
let busy = false;
let statusMessage = '';
let targetId: string | null = null;
let lastSelectedId: string | null = null;
let pendingDelete: ThemeSummary | null = null;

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
      ? 'Importeer een .sbtheme-bestand'
      : 'Themabeheer is nu niet beschikbaar.';
  }
  if (exportBtn) {
    exportBtn.disabled = busy || !available || !target;
    exportBtn.title = !available
      ? 'Themabeheer is nu niet beschikbaar.'
      : target
        ? `Exporteer "${target.name}" als .sbtheme-bestand`
        : 'Kies eerst een thema.';
  }
  if (deleteBtn) {
    const isCustom = target?.source === 'user';
    deleteBtn.disabled = busy || !available || !target || !isCustom;
    deleteBtn.title = !available
      ? 'Themabeheer is nu niet beschikbaar.'
      : !target
        ? 'Kies eerst een thema.'
        : isCustom
          ? `Verwijder "${target.name}"`
          : "Ingebouwde thema's kunnen niet worden verwijderd.";
  }
  if (confirmBtn) confirmBtn.disabled = busy;
  const statusEl = $<HTMLElement>('themeManageStatus');
  if (statusEl && statusMessage) statusEl.textContent = statusMessage;
}

function closeDeleteDialog(): void {
  pendingDelete = null;
  const dialog = $<HTMLDialogElement>('themeDeleteDialog');
  if (dialog?.open) dialog.close();
}

function openDeleteDialog(theme: ThemeSummary): void {
  const dialog = $<HTMLDialogElement>('themeDeleteDialog');
  if (!dialog) return;
  pendingDelete = theme;
  const text = $<HTMLElement>('themeDeleteText');
  if (text) {
    text.textContent = `Weet je zeker dat je "${theme.name}" wilt verwijderen? Dit kan niet ongedaan worden gemaakt.`;
  }
  const warning = $<HTMLElement>('themeDeleteWarning');
  if (warning) {
    const active = host?.isThemeActive(theme.id) === true;
    warning.hidden = !active;
    warning.textContent = active
      ? 'Dit thema is nu actief. Na het verwijderen schakelt Sidetone terug naar Dark.'
      : '';
  }
  renderThemeManagement();
  dialog.showModal();
  $<HTMLButtonElement>('btnThemeDeleteCancel')?.focus();
}

async function runAction<T>(
  verb: string,
  task: () => Promise<T | null>,
  successText: (result: T) => string,
): Promise<void> {
  if (busy || !host) return;
  if (!apiReady()) {
    toast('Themabeheer is nu niet beschikbaar.', true);
    return;
  }
  busy = true;
  renderThemeManagement();
  try {
    const result = await task();
    if (result === null || result === undefined) return;
    const message = successText(result);
    setStatus(message);
    toast(message);
  } catch (err) {
    const message = `Kon thema niet ${verb}: ${errorText(err)}`;
    setStatus(message);
    toast(message, true);
  } finally {
    busy = false;
    renderThemeManagement();
  }
}

async function importTheme(): Promise<void> {
  const owner = host;
  await runAction(
    'importeren',
    async () => {
      const result = await window.api.importTheme();
      if (result) await owner?.refresh();
      return result;
    },
    (result) => `Thema "${result.name}" geïmporteerd.`,
  );
}

/** Export a specific theme without changing the active selection. */
export async function exportThemeFor(theme: ThemeSummary | null): Promise<void> {
  if (!theme) return;
  await runAction(
    'exporteren',
    () => window.api.exportTheme(theme.id),
    (result) => `Thema "${result.name}" geëxporteerd naar ${result.path}.`,
  );
}

/** Open the delete confirmation for any custom theme card. */
export function requestDeleteTheme(theme: ThemeSummary | null): void {
  if (!theme) return;
  if (theme.source !== 'user') {
    toast("Ingebouwde thema's kunnen niet worden verwijderd.", true);
    return;
  }
  openDeleteDialog(theme);
}

async function confirmDelete(): Promise<void> {
  const target = pendingDelete;
  closeDeleteDialog();
  if (!target) return;
  await runAction(
    'verwijderen',
    async () => {
      const result = await window.api.deleteTheme(target.id);
      host?.applyPayload(result.active);
      await host?.refresh();
      return result;
    },
    (result) =>
      result.fellBack
        ? `Thema "${result.deletedName}" verwijderd. Terug naar Dark.`
        : `Thema "${result.deletedName}" verwijderd.`,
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
