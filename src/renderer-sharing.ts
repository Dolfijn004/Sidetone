import { backupListEl, backupPanelEl, backupStatusEl, clearLibraryCaches, engine, h, invalidateUndoToasts, markLibrarySynced, packImportBtn, packModeEl, packNewCollectionEl, packPanelEl, packStatusEl, packSummaryEl, packTargetEl, packTargetRowEl, profileBackupBtn, profilePanelEl, profileRestoreGoBtn, profileStatusEl, profileSummaryEl, profileWarningsEl, save, saveState, searchInput, settleSaves, state, stopCapture, toast } from './renderer-core.js';
import { closeAllPanels, closePanelsExcept, endEditorSession } from './renderer-editor.js';
import { resetFilter } from './renderer-filter.js';
import { adoptSound, fillDuration, renderAll } from './renderer-library.js';
import { cleanIpcError, formatBytes } from './renderer-link.js';
import { effectiveSettings, refreshControls, refreshDevices, resetRoutingTransient } from './renderer-routing.js';
import { setSelecting } from './renderer-selection.js';
import { initThemeUi } from './renderer-theme.js';
import { ensureThemeCssReadyForLeave, isThemeCssBusy } from './renderer-theme-css.js';
import type { BackupInfo, LibraryImportTarget, ProfileRestoreResult, Settings } from './types.js';

// ---------------------------------------------------------- library sharing

export function closePack(): void {
  packPanelEl.hidden = true;
  state.pack = null;
  packStatusEl.textContent = '';
}

export function closeProfile(): void {
  profilePanelEl.hidden = true;
  state.profile = null;
  profileStatusEl.textContent = '';
}

export function closeBackup(): void {
  backupPanelEl.hidden = true;
  backupStatusEl.textContent = '';
}

export function backupDate(info: BackupInfo): string {
  const date = new Date(info.createdAt);
  return Number.isNaN(date.getTime()) ? info.name : date.toLocaleString();
}

export function backupKindLabel(info: BackupInfo): string {
  return info.kind === 'auto' ? 'Automatic backup' : 'Safety copy';
}

type ThemeCountInfo = { themesIncluded: boolean; themeCount: number };
type SnippetCountInfo = { snippetsIncluded?: boolean; snippetCount?: number };

function customThemeCount(count: number): string {
  return `${count} custom theme${count === 1 ? '' : 's'}`;
}

/** Meta label for a backup's custom themes; empty for old backups without a themes list. */
export function backupThemeCountLabel(info: ThemeCountInfo): string {
  if (!info.themesIncluded) return '';
  return info.themeCount > 0 ? ` · ${customThemeCount(info.themeCount)}` : ' · no custom themes';
}

/** Theme note in the backup restore confirmation. */
export function backupThemeRestoreNote(info: ThemeCountInfo): string {
  if (!info.themesIncluded) return ' This backup contains no custom themes; your current custom themes stay in place.';
  if (info.themeCount === 0) return ' Restoring removes your current custom themes; this backup contains none.';
  return ` Restoring replaces your current custom themes with the ${customThemeCount(info.themeCount)} from this backup.`;
}

/** Theme warning in the profile preview. */
export function profileThemeRestoreWarning(info: ThemeCountInfo): string {
  if (!info.themesIncluded) return '';
  if (info.themeCount === 0) return 'Restoring removes your current custom themes; this profile contains none.';
  return `Restoring replaces your current custom themes with the ${customThemeCount(info.themeCount)} from this profile.`;
}

function customCssSnippetCount(count: number): string {
  return `${count} custom CSS snippet${count === 1 ? '' : 's'}`;
}

/** Meta label for a backup's custom CSS snippets; empty for old backups without a snippets list. */
export function backupSnippetCountLabel(info: SnippetCountInfo): string {
  if (!info.snippetsIncluded) return '';
  const count = info.snippetCount ?? 0;
  return count > 0 ? ` · ${customCssSnippetCount(count)}` : ' · no custom CSS snippets';
}

/** Snippet note in the backup restore confirmation. */
export function backupSnippetRestoreNote(info: SnippetCountInfo): string {
  if (!info.snippetsIncluded) {
    return ' This backup contains no custom CSS snippets; your current custom CSS snippets stay in place.';
  }
  const count = info.snippetCount ?? 0;
  if (count === 0) return ' Restoring removes your current custom CSS snippets; this backup contains none.';
  return ` Restoring replaces your current custom CSS snippets with the ${customCssSnippetCount(count)} from this backup, keeping each on/off state.`;
}

/** Snippet warning in the profile preview. */
export function profileSnippetRestoreWarning(info: SnippetCountInfo): string {
  if (!info.snippetsIncluded) return '';
  const count = info.snippetCount ?? 0;
  if (count === 0) return 'Restoring removes your current custom CSS snippets; this profile contains none.';
  return `Restoring replaces your current custom CSS snippets with the ${customCssSnippetCount(count)} from this profile, keeping each on/off state.`;
}

export function renderBackupList(): void {
  if (!state.backups.length) {
    backupListEl.replaceChildren(
      h('div', {
        class: 'backupEmpty',
        text: 'No backups yet. Sidetone makes an automatic full backup at most once a day when your library has sounds, and a safety copy before each restore.',
      }),
    );
    return;
  }
  backupListEl.replaceChildren(
    ...state.backups.map((info) => {
      const missing = info.missingAudio.length
        ? ` · ${info.missingAudio.length} missing audio file${info.missingAudio.length === 1 ? '' : 's'}`
        : '';
      const collections = info.collections.length
        ? `${info.collections.length} collection${info.collections.length === 1 ? '' : 's'}`
        : 'no collections';
      const themes = backupThemeCountLabel(info);
      const snippets = backupSnippetCountLabel(info);
      return h(
        'div',
        { class: 'backupItem' },
        h(
          'div',
          {},
          h('div', { class: 'linkPreviewTitle', text: `${backupKindLabel(info)} · ${backupDate(info)}` }),
          h('div', {
            class: 'linkPreviewMeta',
            text: `${info.soundCount} sound${info.soundCount === 1 ? '' : 's'} · ${collections} · ${formatBytes(info.bytes)}${themes}${snippets}${missing}`,
          }),
        ),
        h('button', {
          class: 'btn small',
          text: 'Restore',
          onclick: () => confirmBackupRestore(info),
        }),
      );
    }),
  );
}

export async function openBackups(): Promise<void> {
  closePanelsExcept('backup');
  backupPanelEl.hidden = false;
  backupStatusEl.textContent = '';
  backupListEl.replaceChildren(h('div', { class: 'backupEmpty', text: 'Loading backups…' }));
  try {
    state.backups = await window.api.listBackups();
    renderBackupList();
  } catch (err) {
    backupListEl.replaceChildren(
      h('div', { class: 'backupEmpty', text: `Could not read the backups: ${cleanIpcError(err)}` }),
    );
    toast(`Could not read the backups: ${cleanIpcError(err)}`, true);
  }
}

export function confirmBackupRestore(info: BackupInfo): void {
  const dialog = h('dialog', { class: 'confirmDialog', 'aria-label': 'Restore backup' });
  const title = h('h2', { text: 'Restore this backup?' });
  const themeNote = backupThemeRestoreNote(info);
  const snippetNote = backupSnippetRestoreNote(info);
  const body = h('p', {
    text:
      (info.kind === 'auto'
        ? `This replaces your current library, collections, settings, hotkeys and Deck pages with the automatic backup from ${backupDate(
            info,
          )}. Cover art comes along. A fresh safety copy is written first.`
        : `This replaces your current library, collections and settings with the safety copy from ${backupDate(
            info,
          )}. A fresh safety copy is written first.`) + themeNote + snippetNote,
  });
  const actions = h('div', { class: 'confirmActions' });
  const cancel = h('button', { class: 'btn ghost', text: 'Cancel' });
  const restore = h('button', { class: 'btn danger', text: 'Restore backup' });
  cancel.addEventListener('click', () => dialog.close('cancel'));
  restore.addEventListener('click', () => dialog.close('restore'));
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close('cancel');
  });
  dialog.addEventListener(
    'close',
    () => {
      const confirmed = dialog.returnValue === 'restore';
      dialog.remove();
      if (confirmed) void runBackupRestore(info);
    },
    { once: true },
  );
  actions.append(cancel, restore);
  dialog.append(title, body, actions);
  document.body.append(dialog);
  dialog.showModal();
  cancel.focus();
}

export function renderPackPanel(): void {
  const info = state.pack;
  if (!info) return;
  closePanelsExcept('pack');
  packPanelEl.hidden = false;
  const exported = info.exportedAt ? new Date(info.exportedAt) : null;
  packSummaryEl.replaceChildren(
    h('div', { class: 'linkPreviewTitle', text: info.name }),
    h('div', {
      class: 'linkPreviewMeta',
      text: `${info.soundCount} sound${info.soundCount === 1 ? '' : 's'} · ${info.collections.length} collection${
        info.collections.length === 1 ? '' : 's'
      } · ${formatBytes(info.bytes)}${exported && !Number.isNaN(exported.getTime()) ? ` · exported ${exported.toLocaleDateString()}` : ''}`,
    }),
    h('div', {
      class: 'linkPreviewMeta',
      text: info.collections.length
        ? `Collections: ${info.collections.slice(0, 8).join(', ')}${info.collections.length > 8 ? '…' : ''}`
        : 'No collections in this pack.',
    }),
  );
  packModeEl.value = 'keep';
  packTargetRowEl.hidden = true;
  packTargetEl.replaceChildren(
    h('option', { value: '', text: 'Main list (Unsorted)' }),
    ...state.lib.scenes.map((collection) => h('option', { value: `c:${collection}`, text: collection })),
    h('option', { value: '__new', text: 'New collection…' }),
  );
  packTargetEl.value = '';
  packNewCollectionEl.hidden = true;
  packNewCollectionEl.value = '';
  packStatusEl.textContent = '';
}

export async function exportLibrary(ids?: string[]): Promise<void> {
  try {
    const result = await window.api.exportLibrary(ids);
    if (!result) return;
    const missing = result.missing
      ? ` · skipped ${result.missing} missing file${result.missing === 1 ? '' : 's'}`
      : '';
    const scope = ids ? 'selected ' : '';
    toast(`Exported ${result.count} ${scope}sound${result.count === 1 ? '' : 's'}${missing}`);
  } catch (err) {
    toast(`Could not export ${ids ? 'the selected sounds' : 'the library'}: ${cleanIpcError(err)}`, true);
  }
}

export async function inspectLibraryPack(): Promise<void> {
  try {
    const info = await window.api.inspectLibraryPack();
    if (!info) return;
    state.pack = info;
    renderPackPanel();
  } catch (err) {
    toast(`Could not read that library: ${cleanIpcError(err)}`, true);
  }
}

export async function runPackImport(): Promise<void> {
  const info = state.pack;
  if (!info) return;
  let target: LibraryImportTarget;
  if (packModeEl.value === 'keep') {
    target = { mode: 'keep' };
  } else {
    const choice = packTargetEl.value;
    if (choice === '__new') {
      const collection = packNewCollectionEl.value.trim();
      if (!collection) {
        packStatusEl.textContent = 'Type a name for the new collection.';
        packNewCollectionEl.focus();
        return;
      }
      target = { mode: 'collection', collection };
    } else if (choice.startsWith('c:')) {
      target = { mode: 'collection', collection: choice.slice(2) };
    } else {
      target = { mode: 'main' };
    }
  }

  packStatusEl.textContent = 'Importing…';
  packImportBtn.disabled = true;
  try {
    const result = await window.api.importLibraryPack(info.path, target);
    for (const collection of result.collections) {
      if (!state.lib.scenes.some((scene) => scene.toLowerCase() === collection.toLowerCase())) {
        state.lib.scenes.push(collection);
      }
    }
    if (result.collectionColors) state.lib.collectionColors = { ...result.collectionColors };
    state.lib.tags = Array.isArray(result.tags) ? result.tags : state.lib.tags ?? [];
    for (const sound of result.created) adoptSound(sound);
    if (!result.created.length) {
      packStatusEl.textContent = result.skipped
        ? 'Nothing new: those sounds are already in your library.'
        : 'Nothing could be imported from that pack.';
      return;
    }
    clearLibraryCaches();
    renderAll();
    for (const sound of result.created) void fillDuration(sound);
    save();
    closePack();
    const where =
      target.mode === 'keep'
        ? "the pack's collections"
        : target.mode === 'collection'
          ? `“${target.collection}”`
          : 'the main list';
    const skipped = result.skipped
      ? ` · ${result.skipped} skipped`
      : '';
    const addedCollections = result.collections.length
      ? ` · ${result.collections.length} new collection${result.collections.length === 1 ? '' : 's'}`
      : '';
    toast(
      `Imported ${result.created.length} sound${result.created.length === 1 ? '' : 's'} into ${where}${addedCollections}${skipped}`,
    );
  } catch (err) {
    packStatusEl.textContent = '';
    toast(`Could not import that library: ${cleanIpcError(err)}`, true);
  } finally {
    packImportBtn.disabled = false;
  }
}

export function profileMissingDevices(settings: Settings): string[] {
  if (!state.devices.length) return [];
  const checks: { kind: MediaDeviceKind; id: string; label: string; name: string }[] = [
    { kind: 'audiooutput', id: settings.boardDeviceId, label: settings.boardDeviceLabel, name: 'soundboard output' },
    { kind: 'audiooutput', id: settings.monitorDeviceId, label: settings.monitorDeviceLabel, name: 'monitor output' },
    { kind: 'audioinput', id: settings.micDeviceId, label: settings.micDeviceLabel, name: 'microphone' },
  ];
  const missing: string[] = [];
  for (const check of checks) {
    const id = check.id === 'default' || check.id === 'communications' ? '' : check.id;
    if (!id && !check.label) continue;
    const found = state.devices.some(
      (device) =>
        device.kind === check.kind &&
        ((!!id && device.deviceId === id) || (!!check.label && device.label === check.label)),
    );
    if (!found) missing.push(check.name);
  }
  return missing;
}

export function namesForWarning(names: string[], max = 4): string {
  if (names.length <= max) return names.join(', ');
  return `${names.slice(0, max).join(', ')} and ${names.length - max} more`;
}

export function addProfileWarning(message: string, danger = false): void {
  profileWarningsEl.append(h('div', { class: `profileWarning${danger ? ' danger' : ''}`, text: message }));
}

export function renderProfilePanel(): void {
  const info = state.profile;
  if (!info) return;
  closePanelsExcept('profile');
  profilePanelEl.hidden = false;
  profileStatusEl.textContent = '';

  const exported = info.exportedAt ? new Date(info.exportedAt) : null;
  const date = exported && !Number.isNaN(exported.getTime()) ? ` · saved ${exported.toLocaleString()}` : '';
  profileSummaryEl.replaceChildren(
    h('div', { class: 'linkPreviewTitle', text: info.name }),
    h('div', {
      class: 'linkPreviewMeta',
      text: `${info.soundCount} sound${info.soundCount === 1 ? '' : 's'} · ${info.collections.length} collection${
        info.collections.length === 1 ? '' : 's'
      } · ${info.favoriteCount} favorite${info.favoriteCount === 1 ? '' : 's'} · ${info.hotkeyCount} pad hotkey${
        info.hotkeyCount === 1 ? '' : 's'
      } · ${formatBytes(info.bytes)}${date}`,
    }),
    h('div', {
      class: 'linkPreviewMeta',
      text: 'Includes every setting, global hotkey, collection, favorite and sound trim/volume option.',
    }),
  );

  profileWarningsEl.replaceChildren();
  addProfileWarning(
    `Restoring replaces your current ${info.currentSounds} sound${info.currentSounds === 1 ? '' : 's'} and ${info.currentCollections} collection${
      info.currentCollections === 1 ? '' : 's'
    }, plus all settings and hotkeys. A safety copy is written to the Sidetone backups folder first.`,
    true,
  );
  if (!info.soundCount) {
    addProfileWarning('This profile has no sounds. Restoring it leaves an empty library.');
  }
  if (info.themesIncluded) {
    addProfileWarning(profileThemeRestoreWarning(info));
  }
  if (info.skippedThemes.length) {
    addProfileWarning(
      `${info.skippedThemes.length} custom theme${
        info.skippedThemes.length === 1 ? ' could' : 's could'
      } not be read and will be skipped. If the active theme is missing, Sidetone uses Dark.`,
    );
  }
  if (info.snippetsIncluded) {
    addProfileWarning(profileSnippetRestoreWarning(info));
  }
  const skippedSnippets = info.skippedSnippets ?? [];
  if (skippedSnippets.length) {
    addProfileWarning(
      `${skippedSnippets.length} custom CSS snippet${
        skippedSnippets.length === 1 ? ' could' : 's could'
      } not be read and will be skipped.`,
    );
  }
  if (info.themeLimitWarning) {
    addProfileWarning(info.themeLimitWarning, true);
  }
  if (info.missingAudio.length) {
    addProfileWarning(
      `${info.missingAudio.length} sound${info.missingAudio.length === 1 ? ' has' : 's have'} no audio in the file and will be skipped: ${namesForWarning(
        info.missingAudio,
      )}.`,
    );
  }
  if (info.hotkeyConflicts.length) {
    addProfileWarning(
      `Some pad hotkeys conflict with another hotkey in this profile. Those pads will be restored without one: ${namesForWarning(
        info.hotkeyConflicts,
      )}.`,
    );
  }
  const missingDevices = profileMissingDevices(info.settings);
  if (missingDevices.length) {
    addProfileWarning(
      `This computer does not currently list the ${missingDevices.join(
        ' or ',
      )} saved in the profile. Those settings are kept, and missing devices fall back to the system default until you pick one.`,
    );
  }
}

export async function exportProfile(): Promise<void> {
  profileBackupBtn.disabled = true;
  try {
    const result = await window.api.exportProfile();
    if (!result) return;
    const missing = result.missing
      ? ` · skipped ${result.missing} missing file${result.missing === 1 ? '' : 's'}`
      : '';
    toast(`Backed up ${result.count} sound${result.count === 1 ? '' : 's'} and all settings${missing}`);
  } catch (err) {
    toast(`Could not back up the profile: ${cleanIpcError(err)}`, true);
  } finally {
    profileBackupBtn.disabled = false;
  }
}

export async function inspectProfile(): Promise<void> {
  try {
    const info = await window.api.inspectProfile();
    if (!info) return;
    state.profile = info;
    renderProfilePanel();
  } catch (err) {
    toast(`Could not read that profile: ${cleanIpcError(err)}`, true);
  }
}

export async function applyRestoredLibrary(result: ProfileRestoreResult): Promise<void> {
  state.lib = result.library;
  await initThemeUi();
  state.missing.clear();
  state.scene = 'all';
  state.query = '';
  resetFilter();
  searchInput.value = '';
  endEditorSession();
  state.editing = null;
  stopCapture();
  state.hotkeyFailures = result.hotkeyFailures;
  closeAllPanels();
  resetRoutingTransient();
  setSelecting(false);
  invalidateUndoToasts();
  clearLibraryCaches();
  engine.clearCache();
  markLibrarySynced();
  saveState.libraryLoaded = true;
  saveState.savesSuspended = false;
  await refreshDevices();
  refreshControls();
  renderAll();

  if (state.lib.settings.micPassthrough) {
    const result = await engine.startMic(effectiveSettings().micDeviceId);
    if (result === 'failed') {
      state.lib.settings.micPassthrough = false;
      refreshControls();
      save();
      toast('The restored settings wanted mic passthrough, but the microphone could not be opened.', true);
    }
  } else {
    engine.stopMic();
  }
}

export async function runProfileRestore(): Promise<void> {
  const info = state.profile;
  if (!info || saveState.profileBusy) return;
  saveState.profileBusy = true;
  profileRestoreGoBtn.disabled = true;
  profileStatusEl.textContent = 'Restoring…';
  try {
    await settleSaves();
    if (isThemeCssBusy()) {
      profileStatusEl.textContent = 'Wait for the custom CSS action to finish, then restore again.';
      return;
    }
    if (!(await ensureThemeCssReadyForLeave())) {
      profileStatusEl.textContent = 'Restore cancelled.';
      return;
    }
    saveState.savesSuspended = true;
    await engine.stopAll();
    const result = await window.api.restoreProfile(info.path);
    try {
      await applyRestoredLibrary(result);
      const skipped = result.skipped ? ` · ${result.skipped} skipped` : '';
      const cleared = result.hotkeysCleared
        ? ` · ${result.hotkeysCleared} conflicting hotkey${result.hotkeysCleared === 1 ? '' : 's'} cleared`
        : '';
      toast(`Restored ${result.restored} sounds and all settings${skipped}${cleared}`);
    } catch (err) {
      toast(`The profile was restored, but the window could not refresh: ${cleanIpcError(err)}`, true);
    }
  } catch (err) {
    const message = cleanIpcError(err);
    profileStatusEl.textContent = `Could not restore: ${message}`;
    toast(`Could not restore that profile: ${message}`, true);
  } finally {
    saveState.savesSuspended = false;
    saveState.profileBusy = false;
    profileRestoreGoBtn.disabled = false;
  }
}

export async function runBackupRestore(info: BackupInfo): Promise<void> {
  if (saveState.profileBusy) return;
  saveState.profileBusy = true;
  const label = info.kind === 'auto' ? 'automatic backup' : 'safety copy';
  backupStatusEl.textContent = `Restoring the ${label} from ${backupDate(info)}…`;
  backupListEl.querySelectorAll<HTMLButtonElement>('button').forEach((button) => {
    button.disabled = true;
  });
  try {
    await settleSaves();
    if (isThemeCssBusy()) {
      backupStatusEl.textContent = 'Wait for the custom CSS action to finish, then restore again.';
      return;
    }
    if (!(await ensureThemeCssReadyForLeave())) {
      backupStatusEl.textContent = 'Restore cancelled.';
      return;
    }
    saveState.savesSuspended = true;
    await engine.stopAll();
    const result = await window.api.restoreBackup(info.path);
    try {
      await applyRestoredLibrary(result);
      const skipped = result.skipped ? ` · ${result.skipped} skipped` : '';
      const cleared = result.hotkeysCleared
        ? ` · ${result.hotkeysCleared} conflicting hotkey${result.hotkeysCleared === 1 ? '' : 's'} cleared`
        : '';
      toast(`Restored the ${label} from ${backupDate(info)}${skipped}${cleared}`);
      closeBackup();
    } catch (err) {
      toast(`The backup was restored, but the window could not refresh: ${cleanIpcError(err)}`, true);
    }
  } catch (err) {
    const message = cleanIpcError(err);
    backupStatusEl.textContent = `Could not restore: ${message}`;
    toast(`Could not restore that backup: ${message}`, true);
  } finally {
    saveState.savesSuspended = false;
    saveState.profileBusy = false;
    backupListEl.querySelectorAll<HTMLButtonElement>('button').forEach((button) => {
      button.disabled = false;
    });
  }
}
