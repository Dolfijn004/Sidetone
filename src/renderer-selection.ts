import { bulkCollectionEl, deleteSelectedBtn, engine, exportSelectedBtn, favoriteSelectedBtn, finePeaks, gridEl, h, lastSent, peaks, save, selectBtn, selectionBarEl, selectionCountEl, selectionState, state, stopCapture, tagSelectedBtn, toast, undoState } from './renderer-core.js';
import { endEditorSession, renderEditor, undoDelete } from './renderer-editor.js';
import { renderAll, renderGrid, visibleSounds } from './renderer-library.js';

// --------------------------------------------------------------- selection


export function resetBulkDelete(): void {
  selectionState.armed = false;
  window.clearTimeout(selectionState.timer);
  selectionState.timer = 0;
  deleteSelectedBtn.textContent = 'Delete';
}

/** Selected ids that are on screen now; bulk actions never touch hidden sounds. */
export function visibleSelectedIds(): string[] {
  const visible = new Set(visibleSounds().map((sound) => sound.id));
  return [...state.selected].filter((id) => visible.has(id));
}

export function setSelecting(on: boolean): void {
  state.selecting = on;
  state.selected.clear();
  resetBulkDelete();
  selectBtn.textContent = on ? '✓ Done' : '☑ Select';
  selectBtn.setAttribute('aria-pressed', String(on));
  selectBtn.classList.toggle('primary', on);
  renderGrid();
}

export function renderBulkCollectionOptions(): void {
  bulkCollectionEl.replaceChildren(
    h('option', { value: '', text: 'Move to collection…', disabled: true, selected: true }),
    h('option', { value: '__unsorted', text: 'Unsorted' }),
    ...state.lib.scenes.map((scene) => h('option', { value: scene, text: scene })),
  );
  bulkCollectionEl.value = '';
  bulkCollectionEl.disabled = state.selected.size === 0;
}

export function favoriteSelected(): void {
  const ids = new Set(visibleSelectedIds());
  const sounds = state.lib.sounds.filter((sound) => ids.has(sound.id));
  if (!sounds.length) return;
  const favorite = !sounds.every((sound) => sound.favorite);
  for (const sound of sounds) sound.favorite = favorite;
  save();
  renderGrid();
  if (state.editing && ids.has(state.editing)) renderEditor();
  toast(`${favorite ? 'Favorited' : 'Unfavorited'} ${sounds.length} sound${sounds.length === 1 ? '' : 's'}`);
}

export function moveSelectedToCollection(scene: string): void {
  const ids = new Set(visibleSelectedIds());
  const sounds = state.lib.sounds.filter((sound) => ids.has(sound.id));
  const changed = sounds.filter((sound) => sound.scene !== scene);
  const target = scene ? `“${scene}”` : 'Unsorted';
  if (!changed.length) {
    toast(`Those sounds are already in ${target}.`);
    return;
  }
  for (const sound of changed) sound.scene = scene;
  save();
  renderGrid();
  if (state.editing && ids.has(state.editing)) renderEditor();
  toast(`Moved ${changed.length} sound${changed.length === 1 ? '' : 's'} to ${target}`);
}

export function renderSelectionBar(): void {
  selectionBarEl.hidden = !state.selecting;
  gridEl.classList.toggle('selecting', state.selecting);
  if (!state.selecting) return;
  selectionCountEl.textContent = `${state.selected.size} selected`;
  deleteSelectedBtn.disabled = state.selected.size === 0;
  exportSelectedBtn.disabled = state.selected.size === 0;
  favoriteSelectedBtn.disabled = state.selected.size === 0;
  tagSelectedBtn.disabled = state.selected.size === 0;
  const selectedSounds = state.lib.sounds.filter((sound) => state.selected.has(sound.id));
  const allFavorite = selectedSounds.length > 0 && selectedSounds.every((sound) => sound.favorite);
  favoriteSelectedBtn.textContent = allFavorite ? '★ Unfavorite' : '☆ Favorite';
  favoriteSelectedBtn.title = allFavorite
    ? 'Remove all selected sounds from favorites'
    : 'Add all selected sounds to favorites';
  renderBulkCollectionOptions();
}

export function toggleSelected(id: string): void {
  if (state.selected.has(id)) state.selected.delete(id);
  else state.selected.add(id);
  resetBulkDelete();
  renderGrid();
}

export async function deleteSelected(): Promise<void> {
  const ids = visibleSelectedIds();
  const wanted = new Set(ids);
  if (!ids.length) return;
  let token: string | null = null;
  try {
    const result = await window.api.deleteSounds(ids);
    state.hotkeyFailures = result.hotkeyFailures;
    token = result.token;
  } catch (err) {
    toast(`Could not delete: ${(err as Error).message}`, true);
    return;
  }
  state.lib.sounds = state.lib.sounds.filter((sound) => !wanted.has(sound.id));
  for (const id of ids) {
    lastSent.sounds.delete(id);
    state.missing.delete(id);
    engine.forget(id);
    peaks.delete(id);
    finePeaks.delete(id);
  }
  if (state.editing && ids.includes(state.editing)) {
    endEditorSession();
    state.editing = null;
    stopCapture();
  }
  setSelecting(false);
  renderAll();
  const undoToken = token;
  const generation = undoState.generation;
  toast(
    `Deleted ${ids.length} sound${ids.length === 1 ? '' : 's'}`,
    false,
    undoToken ? { label: 'Undo', run: () => void undoDelete(undoToken, generation) } : undefined,
  );
}

// ---------------------------------------------------------------- hotkeys

export function toAccelerator(event: KeyboardEvent): string | null {
  const mods: string[] = [];
  if (event.ctrlKey) mods.push('Control');
  if (event.altKey) mods.push('Alt');
  if (event.shiftKey) mods.push('Shift');
  if (event.metaKey) mods.push('Super');

  const key = event.key;
  if (['Control', 'Alt', 'Shift', 'Meta'].includes(key)) return null;

  let name = '';
  if (/^F\d{1,2}$/.test(key)) name = key;
  else if (key.length === 1 && /[a-zA-Z0-9]/.test(key)) name = key.toUpperCase();
  else {
    const map: Record<string, string> = {
      ' ': 'Space',
      Escape: 'Escape',
      Enter: 'Return',
      Tab: 'Tab',
      Backspace: 'Backspace',
      Delete: 'Delete',
      ArrowUp: 'Up',
      ArrowDown: 'Down',
      ArrowLeft: 'Left',
      ArrowRight: 'Right',
      Home: 'Home',
      End: 'End',
      PageUp: 'PageUp',
      PageDown: 'PageDown',
      Insert: 'Insert',
      '-': '-',
      '=': '=',
      '+': 'Plus',
      ',': 'Comma',
      '.': 'Period',
      '/': 'Slash',
      ';': 'Semicolon',
      "'": "'",
      '[': '[',
      ']': ']',
      '\\': '\\',
      '`': '`',
    };
    name = map[key] ?? '';
  }
  if (!name) return null;
  return [...mods, name].join('+');
}

export type GlobalHotkeySlot = 'panic' | 'show' | 'record';

export function globalHotkeyOwner(
  accelerator: string,
  ignore?: GlobalHotkeySlot,
): { label: string; hotkey: string } | null {
  const key = accelerator.trim().toLowerCase();
  if (!key) return null;
  const entries: { slot: GlobalHotkeySlot; label: string; hotkey: string }[] = [
    { slot: 'panic', label: 'Stop everything', hotkey: state.lib.settings.panicHotkey },
    { slot: 'show', label: 'Show Sidetone', hotkey: state.lib.settings.showHotkey },
    { slot: 'record', label: 'Record', hotkey: state.lib.settings.recordHotkey },
  ];
  return (
    entries.find(
      (entry) => entry.slot !== ignore && entry.hotkey && entry.hotkey.trim().toLowerCase() === key,
    ) ?? null
  );
}

export function soundHotkeyOwner(accelerator: string, exceptId = ''): { name: string; hotkey: string } | null {
  const key = accelerator.trim().toLowerCase();
  if (!key) return null;
  const sound = state.lib.sounds.find(
    (entry) => entry.id !== exceptId && entry.hotkey && entry.hotkey.trim().toLowerCase() === key,
  );
  return sound ? { name: sound.name, hotkey: sound.hotkey } : null;
}

export function assignHotkey(soundId: string, accelerator: string): boolean {
  const global = globalHotkeyOwner(accelerator);
  if (global) {
    toast(`That hotkey is already used by ${global.label} (${global.hotkey}). Choose another.`, true);
    return false;
  }
  for (const sound of state.lib.sounds) {
    if (sound.id !== soundId && sound.hotkey.toLowerCase() === accelerator.toLowerCase()) {
      sound.hotkey = '';
    }
  }
  const sound = state.lib.sounds.find((entry) => entry.id === soundId);
  if (!sound) return false;
  sound.hotkey = accelerator;
  save();
  toast(`Hotkey set: ${accelerator}`);
  renderGrid();
  return true;
}
