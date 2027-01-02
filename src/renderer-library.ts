import { LONG_SOUND_SECONDS } from './audio.js';
import { hasActiveFilters, matchesFilters, pruneTagFilters } from './filter.js';
import { normalizeTags, sortedLibraryTags } from './shared/tags.js';
import { analyzeChannels } from './loudness.js';
import { deckState, emptyEl, engine, formatClock, gridEl, h, libCountEl, libraryState, loadCover, metaEl, newCollectionBtn, playLength, save, scenesEl, searchInput, settingsLibraryCountEl, state, statusEl, syncFilterUi, toast, uiThemeAccent, uiThemeColors } from './renderer-core.js';
import { COLLECTION_ACCENT_TINT, PAD_ACCENT_TINT, normalizePadColor, padAccentStyle, type PadColorTheme } from './shared/pad-color.js';
import { deleteSound, openEditor, relinkSound, renderEditor } from './renderer-editor.js';
import { renderSelectionBar, toggleSelected } from './renderer-selection.js';
import { signalSoundPlay } from './extension-signals.js';
import type { SoundPlaySource } from './shared/extensions.js';
import type { SortBy, Sound } from './types.js';

// ------------------------------------------------------------------- render

export function sortList(list: Sound[], sortBy: SortBy): Sound[] {
  if (sortBy === 'name') {
    list.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  } else if (sortBy === 'newest') {
    list.sort((a, b) => b.createdAt - a.createdAt);
  } else if (sortBy === 'plays') {
    list.sort((a, b) => (b.plays ?? 0) - (a.plays ?? 0) || a.name.localeCompare(b.name));
  } else if (sortBy === 'manual') {
    list.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  }
  return list;
}

/** Case- and accent-insensitive text, so "cafe" finds "Café". */
export function foldSearch(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();
}

export function visibleSounds(): Sound[] {
  const tokens = foldSearch(state.query)
    .split(/\s+/)
    .filter(Boolean);
  const filtered = state.lib.sounds.filter((sound) => {
    if (state.scene === 'favorites' && !sound.favorite) return false;
    if (state.scene !== 'all' && state.scene !== 'favorites' && sound.scene !== state.scene) return false;
    if (!matchesFilters(sound, state.filters)) return false;
    return true;
  });
  const sortBy = state.lib.settings.sortBy;
  if (!tokens.length) return sortList(filtered, sortBy);

  // Every word must appear somewhere, in any order. Pads whose name contains all the
  // words come first, then names with some of them, then scene/emoji/hotkey matches.
  const buckets: Sound[][] = [[], [], []];
  for (const sound of filtered) {
    const name = foldSearch(sound.name);
    const rest = foldSearch(`${sound.scene} ${sound.emoji} ${sound.hotkey} ${(sound.tags ?? []).join(' ')}`);
    let nameHits = 0;
    let found = 0;
    for (const token of tokens) {
      if (name.includes(token)) {
        nameHits += 1;
        found += 1;
      } else if (rest.includes(token)) {
        found += 1;
      }
    }
    if (found !== tokens.length) continue;
    const rank = nameHits === tokens.length ? 0 : nameHits > 0 ? 1 : 2;
    buckets[rank].push(sound);
  }
  return buckets.flatMap((bucket) => sortList(bucket, sortBy));
}

/** Drop drag, menu and drop-marker UI without stopping preload or loudness work. */
export function resetLibraryInteraction(): void {
  libraryState.dismissPadMenu?.();
  libraryState.dismissPadMenu = null;
  libraryState.dragging = null;
  libraryState.draggingScene = null;
  clearDropMarks();
  clearSceneDropMarks();
}

/** Invalidate pending preload and loudness work after the visible sounds change. */
export function resetLibraryPreload(): void {
  if (libraryState.preloadTimer !== null) {
    window.clearTimeout(libraryState.preloadTimer);
    libraryState.preloadTimer = null;
  }
  libraryState.preloadGeneration += 1;
  libraryState.measuring.clear();
}

/** Full transient reset for a library replace: drag UI and pending preload work. */
export function resetLibraryTransient(): void {
  resetLibraryInteraction();
  resetLibraryPreload();
}

/** Fill in a missing duration after a file was added without metadata. */
export async function fillDuration(sound: Sound): Promise<void> {
  if (sound.duration) return;
  const buffer = await engine.getBuffer(sound, 'board');
  if (buffer && !sound.duration) {
    sound.duration = buffer.duration;
    save();
    renderGrid();
    if (state.editing === sound.id) renderEditor();
  }
}

/** Cancel a half-typed new collection, e.g. when another library is loaded. */
export function resetNewCollection(): void {
  libraryState.pendingSceneSound = null;
  document.querySelector<HTMLInputElement>('.soundToolbar .sceneInput')?.replaceWith(newCollectionBtn);
}

/** Measure each file once, in the background, so loudness matching is ready on first play. */
export async function measureLoudness(sound: Sound): Promise<void> {
  if (sound.lufs !== undefined && sound.peak !== undefined) return;
  const generation = libraryState.preloadGeneration;
  const key = `${generation}:${sound.id}`;
  if (libraryState.measuring.has(key)) return;
  libraryState.measuring.add(key);
  try {
    const buffer = await engine.getBuffer(sound, 'board');
    if (!buffer || buffer.duration > 600) return;
    if (generation !== libraryState.preloadGeneration) return;
    const channels: Float32Array[] = [];
    for (let index = 0; index < buffer.numberOfChannels; index += 1) channels.push(buffer.getChannelData(index));
    const result = analyzeChannels(channels, buffer.sampleRate);
    if (!Number.isFinite(result.lufs)) return;
    sound.lufs = Math.round(result.lufs * 10) / 10;
    sound.peak = Math.round(result.peak * 10000) / 10000;
    save();
  } finally {
    libraryState.measuring.delete(key);
  }
}

export function schedulePreload(): void {
  if (libraryState.preloadTimer !== null) window.clearTimeout(libraryState.preloadTimer);
  const generation = libraryState.preloadGeneration;
  libraryState.preloadTimer = window.setTimeout(() => {
    libraryState.preloadTimer = null;
    void preloadVisible(generation);
  }, 350);
}

export async function preloadVisible(generation = libraryState.preloadGeneration): Promise<void> {
  const sounds = visibleSounds().slice(0, 30);
  if (!sounds.length || generation !== libraryState.preloadGeneration) return;
  const started = performance.now();
  let warmed = 0;
  try {
    for (const sound of sounds) {
      if (generation !== libraryState.preloadGeneration) return;
      warmed += await engine.preload([sound]);
      if (generation !== libraryState.preloadGeneration) return;
      // Long pads stream from disk; decoding them here would spike memory on every render.
      if (sound.duration > LONG_SOUND_SECONDS) continue;
      await measureLoudness(sound);
    }
  } catch {
    /* warm-up is best effort */
  }
  if (warmed && generation === libraryState.preloadGeneration) {
    console.log(`preload: warmed ${warmed} of ${sounds.length} visible pads in ${Math.round(performance.now() - started)} ms`);
  }
}

export function nextOrder(): number {
  return state.lib.sounds.reduce((max, sound) => Math.max(max, sound.order ?? 0), -1) + 1;
}

/** Every sound that enters the app gets a manual-order slot at the end. */
export function adoptSound(sound: Sound): void {
  if (state.lib.sounds.some((entry) => entry.id === sound.id)) return;
  sound.order = nextOrder();
  state.lib.sounds.push(sound);
}

export function clearDropMarks(): void {
  for (const node of gridEl.querySelectorAll('.pad.dropBefore, .pad.dropAfter')) {
    node.classList.remove('dropBefore', 'dropAfter');
  }
}

export function moveSound(movedId: string, targetId: string, after: boolean): void {
  // A filtered list is a temporary view; dragging and reordering stay off.
  if (hasActiveFilters(state.filters)) return;
  // Work on the manual order itself, not the array order, so a drag lands where the
  // user sees it even when the array and the pads disagree.
  const order = [...state.lib.sounds].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const from = order.findIndex((entry) => entry.id === movedId);
  if (from < 0 || !order.some((entry) => entry.id === targetId)) return;
  const [moved] = order.splice(from, 1);
  const target = order.findIndex((entry) => entry.id === targetId);
  order.splice(target + (after ? 1 : 0), 0, moved);
  order.forEach((entry, index) => {
    entry.order = index;
  });
  state.lib.sounds.splice(0, state.lib.sounds.length, ...order);
  save();
  renderGrid();
}

/** Move one step in the visible list, so search never scrambles the rest. */
export function moveByOffset(id: string, delta: number): void {
  if (hasActiveFilters(state.filters)) return;
  const visible = visibleSounds();
  const index = visible.findIndex((entry) => entry.id === id);
  const neighbor = visible[index + delta];
  if (!neighbor) return;
  moveSound(id, neighbor.id, delta > 0);
}

export function bindPadDrag(pad: HTMLElement, sound: Sound): void {
  pad.addEventListener('dragstart', (event) => {
    libraryState.dragging = sound.id;
    pad.classList.add('dragging');
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', sound.id);
    }
  });
  pad.addEventListener('dragend', () => {
    libraryState.dragging = null;
    pad.classList.remove('dragging');
    clearDropMarks();
  });
  pad.addEventListener('dragover', (event) => {
    if (!libraryState.dragging || libraryState.dragging === sound.id) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    const rect = pad.getBoundingClientRect();
    const after = event.clientX > rect.left + rect.width / 2;
    pad.classList.toggle('dropAfter', after);
    pad.classList.toggle('dropBefore', !after);
  });
  pad.addEventListener('dragleave', (event) => {
    if (event.relatedTarget instanceof Node && pad.contains(event.relatedTarget)) return;
    pad.classList.remove('dropBefore', 'dropAfter');
  });
  pad.addEventListener('drop', (event) => {
    event.preventDefault();
    const rect = pad.getBoundingClientRect();
    const after = event.clientX > rect.left + rect.width / 2;
    const moved = libraryState.dragging;
    clearDropMarks();
    if (!moved || moved === sound.id) return;
    moveSound(moved, sound.id, after);
  });
}

export function sceneNameTaken(name: string, except?: string): boolean {
  const normalized = name.toLowerCase();
  if (normalized === 'all' || normalized === 'favorites') return true;
  return state.lib.scenes.some((scene) => scene !== except && scene.toLowerCase() === normalized);
}

export function selectScene(key: string): void {
  if (state.scene === key) return;
  state.scene = key;
  for (const node of scenesEl.querySelectorAll<HTMLButtonElement>('.tab[data-scene]')) {
    const active = node.dataset.scene === key;
    node.classList.toggle('active', active);
    if (active) node.setAttribute('aria-current', 'page');
    else node.removeAttribute('aria-current');
  }
  renderGrid();
}

export function beginSceneRename(tab: HTMLButtonElement, name: string): void {
  const input = h('input', {
    class: 'sceneInput',
    value: name,
    maxlength: '24',
    title: 'Enter to rename · Esc or click away to cancel',
  });
  tab.replaceWith(input);
  let finished = false;

  const focusInput = (select: boolean): void => {
    if (finished || !input.isConnected) return;
    input.focus({ preventScroll: true });
    if (select) input.select();
  };
  const onWindowFocus = (): void => {
    window.setTimeout(() => focusInput(false), 0);
  };
  const stopListening = (): void => {
    window.removeEventListener('focus', onWindowFocus);
  };

  const cancel = (focusTab = false): void => {
    if (finished) return;
    finished = true;
    stopListening();
    if (input.isConnected) input.replaceWith(tab);
    if (focusTab && tab.isConnected) tab.focus({ preventScroll: true });
  };
  const commit = (): void => {
    if (finished) return;
    const next = input.value.trim();
    if (!next || next === name) {
      cancel();
      return;
    }
    if (sceneNameTaken(next, name)) {
      toast('A collection with that name already exists.', true);
      cancel();
      return;
    }
    finished = true;
    stopListening();
    state.lib.scenes = state.lib.scenes.map((scene) => (scene === name ? next : scene));
    const movedColor = (state.lib.collectionColors ?? {})[name];
    setCollectionColor(name, '');
    if (movedColor) setCollectionColor(next, movedColor);
    for (const sound of state.lib.sounds) if (sound.scene === name) sound.scene = next;
    if (state.scene === name) state.scene = next;
    save();
    renderScenes();
    renderGrid();
    if (state.editing) renderEditor();
    toast(`Renamed collection to “${next}”`);
  };

  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      commit();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      cancel(true);
    }
  });

  // The click that opens the editor can steal focus back after this handler.
  // Focus on the next turn, and if the whole window briefly loses focus (as
  // Windows does around some clicks), keep the editor alive and focus it when
  // the window comes back instead of cancelling the rename.
  window.addEventListener('focus', onWindowFocus);
  window.setTimeout(() => focusInput(true), 0);
  input.addEventListener('blur', () => {
    window.setTimeout(() => {
      if (finished || !input.isConnected) return;
      if (document.hasFocus() && document.activeElement !== input) cancel();
    }, 0);
  });
}

export function deleteScene(name: string): void {
  const dialog = h('dialog', { class: 'confirmDialog', 'aria-label': `Delete collection “${name}”` });
  const title = h('h2', { text: 'Delete collection?' });
  const body = h('p', { text: `“${name}” will be removed. Its sounds move to Unsorted.` });
  const actions = h('div', { class: 'confirmActions' });
  const cancelBtn = h('button', { class: 'btn ghost', text: 'Cancel' });
  const removeBtn = h('button', { class: 'btn danger', text: 'Delete collection' });
  cancelBtn.addEventListener('click', () => dialog.close('cancel'));
  removeBtn.addEventListener('click', () => dialog.close('delete'));
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close('cancel');
  });
  dialog.addEventListener(
    'close',
    () => {
      const confirmed = dialog.returnValue === 'delete';
      dialog.remove();
      if (!confirmed) {
        [...scenesEl.querySelectorAll<HTMLButtonElement>('.tab[data-scene]')]
          .find((tab) => tab.dataset.scene === name)
          ?.focus({ preventScroll: true });
        return;
      }
      state.lib.scenes = state.lib.scenes.filter((scene) => scene !== name);
      setCollectionColor(name, '');
      for (const sound of state.lib.sounds) if (sound.scene === name) sound.scene = '';
      if (state.scene === name) state.scene = 'all';
      save();
      renderScenes();
      renderGrid();
      if (state.editing) renderEditor();
      toast(`Deleted collection “${name}”`);
      scenesEl.querySelector<HTMLButtonElement>('.tab[data-scene="all"]')?.focus({ preventScroll: true });
    },
    { once: true },
  );
  actions.append(cancelBtn, removeBtn);
  dialog.append(title, body, actions);
  document.body.append(dialog);
  dialog.showModal();
  cancelBtn.focus();
}

export function clearSceneDropMarks(): void {
  for (const node of scenesEl.querySelectorAll('.tab.sceneDropBefore, .tab.sceneDropAfter')) {
    node.classList.remove('sceneDropBefore', 'sceneDropAfter');
  }
}

export function moveScene(moved: string, target: string, after: boolean): void {
  if (moved === target) return;
  const from = state.lib.scenes.indexOf(moved);
  if (from < 0 || state.lib.scenes.indexOf(target) < 0) return;
  const next = [...state.lib.scenes];
  next.splice(from, 1);
  const targetIndex = next.indexOf(target);
  next.splice(targetIndex + (after ? 1 : 0), 0, moved);
  if (next.every((scene, index) => scene === state.lib.scenes[index])) return;
  state.lib.scenes = next;
  save();
  renderScenes();
  [...scenesEl.querySelectorAll<HTMLButtonElement>('.tab[data-scene]')]
    .find((entry) => entry.dataset.scene === moved)
    ?.focus({ preventScroll: true });
}

export function bindSceneDrag(button: HTMLButtonElement, name: string): void {
  button.draggable = true;
  button.addEventListener('dragstart', (event) => {
    libraryState.draggingScene = name;
    button.classList.add('sceneDragging');
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', name);
    }
  });
  button.addEventListener('dragend', () => {
    libraryState.draggingScene = null;
    button.classList.remove('sceneDragging');
    clearSceneDropMarks();
  });
  button.addEventListener('dragover', (event) => {
    if (!libraryState.draggingScene || libraryState.draggingScene === name) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    const rect = button.getBoundingClientRect();
    const after = event.clientX > rect.left + rect.width / 2;
    button.classList.toggle('sceneDropAfter', after);
    button.classList.toggle('sceneDropBefore', !after);
  });
  button.addEventListener('dragleave', (event) => {
    if (event.relatedTarget instanceof Node && button.contains(event.relatedTarget)) return;
    button.classList.remove('sceneDropBefore', 'sceneDropAfter');
  });
  button.addEventListener('drop', (event) => {
    if (!libraryState.draggingScene || libraryState.draggingScene === name) return;
    event.preventDefault();
    event.stopPropagation();
    const rect = button.getBoundingClientRect();
    const after = event.clientX > rect.left + rect.width / 2;
    const moved = libraryState.draggingScene;
    libraryState.draggingScene = null;
    clearSceneDropMarks();
    moveScene(moved, name, after);
  });
}

/** Own colour of a collection, or '' when it follows the theme accent. */
export function collectionColor(name: string): string {
  return normalizePadColor((state.lib.collectionColors ?? {})[name]);
}

/** Set or clear a collection colour in the library state (the caller saves). */
export function setCollectionColor(name: string, color: unknown): void {
  const colors = { ...(state.lib.collectionColors ?? {}) };
  const next = normalizePadColor(color);
  if (next) colors[name] = next;
  else delete colors[name];
  state.lib.collectionColors = colors;
}

/** Local pad accent CSS for a collection tab (same picker/variables, slightly stronger tint). */
export function collectionAccentStyle(name: string, theme: PadColorTheme | null = uiThemeColors()): string {
  const color = collectionColor(name);
  return color && theme ? padAccentStyle(color, theme, COLLECTION_ACCENT_TINT) : '';
}

function applyCollectionAccent(button: HTMLElement, name: string): void {
  const style = collectionAccentStyle(name);
  button.classList.toggle('hasPadColor', Boolean(style));
  if (style) button.setAttribute('style', style);
  else button.removeAttribute('style');
}

function soundAccentStyle(sound: Sound, theme: PadColorTheme | null = uiThemeColors()): string {
  return theme ? padAccentStyle(sound.color, theme, PAD_ACCENT_TINT) : '';
}

function applyPadAccent(pad: HTMLElement, sound: Sound, theme?: PadColorTheme | null): void {
  const style = soundAccentStyle(sound, theme);
  if (style) pad.setAttribute('style', style);
  else pad.removeAttribute('style');
}

/** Recompute inline pad and tab colours when the theme tokens change. */
export function refreshPadColors(): void {
  const theme = uiThemeColors();
  for (const pad of gridEl.querySelectorAll<HTMLElement>('.pad')) {
    const id = pad.getAttribute('data-id');
    const sound = state.lib.sounds.find((entry) => entry.id === id);
    if (sound) applyPadAccent(pad, sound, theme);
  }
  for (const tab of scenesEl.querySelectorAll<HTMLElement>('.tab[data-scene]')) {
    const name = tab.getAttribute('data-scene') ?? '';
    const fixed = name === 'all' || name === 'favorites';
    const style = fixed ? '' : collectionAccentStyle(name, theme);
    tab.classList.toggle('hasPadColor', Boolean(style));
    if (style) tab.setAttribute('style', style);
    else tab.removeAttribute('style');
  }
}

/** The shared colour picker row used in the pad menu and the collection menu. */
function padColorSection(options: {
  label: string;
  current: string;
  onInput: (color: string) => void;
  onReset: () => void;
}): HTMLElement {
  const accent = uiThemeAccent();
  const input = h('input', {
    class: 'accentInput padColorInput',
    type: 'color',
    value: options.current || accent,
    'aria-label': options.label,
  }) as HTMLInputElement;
  const value = h('span', {
    class: 'accentValue padColorValue',
    text: options.current ? options.current.toUpperCase() : 'Theme colour',
    'aria-live': 'polite',
  });
  const reset = h('button', {
    class: 'btn ghost small accentReset padColorReset',
    type: 'button',
    text: 'Use theme colour',
    disabled: !options.current,
  }) as HTMLButtonElement;
  input.addEventListener('input', () => {
    const next = normalizePadColor(input.value);
    if (!next) return;
    value.textContent = next.toUpperCase();
    reset.disabled = false;
    options.onInput(next);
  });
  reset.addEventListener('click', () => options.onReset());
  return h(
    'div',
    { class: 'padMenuColor' },
    h(
      'div',
      { class: 'accentRow padColorRow' },
      h('span', { class: 'accentLabel', text: options.label }),
      input,
      value,
    ),
    reset,
  );
}

export function openSceneMenu(event: MouseEvent, name: string): void {
  document.querySelector('.sceneMenu')?.remove();
  const menu = h('div', { class: 'sceneMenu', role: 'menu' });
  const rename = h('button', { class: 'sceneMenuItem', role: 'menuitem', text: 'Rename collection' });
  const remove = h('button', { class: 'sceneMenuItem danger', role: 'menuitem', text: 'Delete collection' });
  const close = (): void => {
    menu.remove();
    document.removeEventListener('pointerdown', onPointerDown, true);
    document.removeEventListener('keydown', onKeyDown, true);
  };
  const onPointerDown = (evt: PointerEvent): void => {
    if (!menu.contains(evt.target as Node)) close();
  };
  const onKeyDown = (evt: KeyboardEvent): void => {
    if (evt.key === 'Escape') close();
  };
  rename.addEventListener('click', () => {
    close();
    const tab = [...scenesEl.querySelectorAll<HTMLButtonElement>('.tab[data-scene]')].find(
      (entry) => entry.dataset.scene === name,
    );
    if (tab) beginSceneRename(tab, name);
  });
  const colorSection = padColorSection({
    label: 'Collection colour',
    current: collectionColor(name),
    onInput: (color) => {
      setCollectionColor(name, color);
      save();
      const tab = [...scenesEl.querySelectorAll<HTMLButtonElement>('.tab[data-scene]')].find(
        (entry) => entry.getAttribute('data-scene') === name,
      );
      if (tab) applyCollectionAccent(tab, name);
    },
    onReset: () => {
      close();
      setCollectionColor(name, '');
      save();
      renderScenes();
      renderGrid();
    },
  });
  remove.addEventListener('click', () => {
    close();
    deleteScene(name);
  });
  menu.append(rename, h('div', { class: 'padMenuSep' }), colorSection, h('div', { class: 'padMenuSep' }), remove);
  document.body.append(menu);
  const rect = menu.getBoundingClientRect();
  menu.style.left = `${Math.min(event.clientX, window.innerWidth - rect.width - 8)}px`;
  menu.style.top = `${Math.min(event.clientY, window.innerHeight - rect.height - 8)}px`;
  rename.focus();
  window.setTimeout(() => {
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
  }, 0);
}

export function openPadMenu(x: number, y: number, sound: Sound): void {
  libraryState.dismissPadMenu?.();
  const menu = h('div', { class: 'padMenu', role: 'menu', 'aria-label': 'Pad actions' });
  let deleteTimer = 0;
  const close = (): void => {
    window.clearTimeout(deleteTimer);
    menu.remove();
    document.removeEventListener('pointerdown', onPointerDown, true);
    document.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('blur', onBlur);
    window.removeEventListener('resize', close);
    window.removeEventListener('scroll', onScroll, true);
    if (libraryState.dismissPadMenu === close) libraryState.dismissPadMenu = null;
  };
  const onBlur = (): void => {
    // The native colour dialog can briefly take window focus; keep the menu open for it.
    const active = document.activeElement as HTMLElement | null;
    if (active && menu.contains(active) && active.classList?.contains('padColorInput')) return;
    close();
  };
  const onPointerDown = (evt: PointerEvent): void => {
    if (!menu.contains(evt.target as Node)) close();
  };
  const onKeyDown = (evt: KeyboardEvent): void => {
    if (evt.key === 'Escape') {
      evt.preventDefault();
      evt.stopPropagation();
      close();
    }
  };
  const onScroll = (evt: Event): void => {
    if (evt.target instanceof Node && menu.contains(evt.target)) return;
    close();
  };
  libraryState.dismissPadMenu = close;

  const item = (
    label: string,
    onSelect?: () => void,
    options: { danger?: boolean; checked?: boolean; radio?: boolean; disabled?: boolean } = {},
  ): HTMLButtonElement => {
    const button = h(
      'button',
      {
        class: `padMenuItem${options.danger ? ' danger' : ''}`,
        role: options.radio ? 'menuitemradio' : 'menuitem',
        'aria-checked': options.radio ? String(Boolean(options.checked)) : undefined,
        disabled: options.disabled,
      },
      h('span', { class: 'padMenuCheck', text: options.checked ? '✓' : '' }),
      h('span', { class: 'padMenuLabel', text: label }),
    );
    if (onSelect) button.addEventListener('click', onSelect);
    return button;
  };

  const edit = item('Edit', () => {
    close();
    openEditor(sound.id);
  });
  const locate = item('Locate file…', () => {
    close();
    void relinkSound(sound);
  });
  const tagsItem = item('Edit tags…', () => {
    const padId = sound.id;
    close();
    // Resolve at close time too, because editing tags redraws the pad grid.
    libraryState.openTagEditor?.([padId], () =>
      gridEl.querySelector<HTMLElement>(`.pad[data-id="${padId}"] .hit`),
    );
  });
  const favorite = item(sound.favorite ? 'Remove from favorites' : 'Add to favorites', () => {
    close();
    sound.favorite = !sound.favorite;
    save();
    renderGrid();
    if (state.editing === sound.id) renderEditor();
    toast(sound.favorite ? `Added “${sound.name}” to favorites` : `Removed “${sound.name}” from favorites`);
  });
  const remove = item('Delete', undefined, { danger: true });
  const removeLabel = remove.querySelector<HTMLElement>('.padMenuLabel');
  let deleteArmed = false;
  remove.addEventListener('click', () => {
    if (!deleteArmed) {
      deleteArmed = true;
      if (removeLabel) removeLabel.textContent = 'Click again to delete';
      remove.classList.add('armed');
      deleteTimer = window.setTimeout(() => {
        deleteArmed = false;
        if (removeLabel) removeLabel.textContent = 'Delete';
        remove.classList.remove('armed');
      }, 4000);
      return;
    }
    close();
    void deleteSound(sound);
  });

  const group = h('div', { class: 'padMenuGroup' });
  const addTo = h(
    'button',
    {
      class: 'padMenuItem padMenuItemParent',
      role: 'menuitem',
      'aria-haspopup': 'menu',
      'aria-expanded': 'false',
    },
    h('span', { class: 'padMenuCheck' }),
    h('span', { class: 'padMenuLabel', text: 'Add to collection' }),
    h('span', { class: 'padMenuArrow', text: '›' }),
  );
  const submenu = h('div', { class: 'padSubmenu', role: 'menu', 'aria-label': 'Collections' });
  const choose = (scene: string): void => {
    close();
    if (sound.scene === scene) return;
    sound.scene = scene;
    save();
    renderGrid();
    if (state.editing === sound.id) renderEditor();
    toast(scene ? `Added “${sound.name}” to “${scene}”` : `Moved “${sound.name}” to Unsorted`);
  };
  submenu.append(item('Unsorted', () => choose(''), { checked: !sound.scene, radio: true }));
  if (state.lib.scenes.length) {
    submenu.append(h('div', { class: 'padMenuSep' }));
    for (const scene of state.lib.scenes) {
      submenu.append(item(scene, () => choose(scene), { checked: sound.scene === scene, radio: true }));
    }
  } else {
    submenu.append(item('No custom collections yet', undefined, { disabled: true }));
  }
  submenu.append(
    h('div', { class: 'padMenuSep' }),
    item('New collection…', () => {
      close();
      beginNewCollectionForSound(sound);
    }),
  );
  addTo.addEventListener('click', () => {
    const open = group.classList.toggle('open');
    addTo.setAttribute('aria-expanded', String(open));
  });
  group.append(addTo, submenu);

  const colorSection = padColorSection({
    label: 'Pad colour',
    current: normalizePadColor(sound.color),
    onInput: (color) => {
      sound.color = color;
      save();
      const pad = gridEl.querySelector<HTMLElement>(`.pad[data-id="${sound.id}"]`);
      if (pad) applyPadAccent(pad, sound);
      if (state.editing === sound.id) renderEditor();
    },
    onReset: () => {
      close();
      sound.color = '';
      save();
      renderGrid();
      if (state.editing === sound.id) renderEditor();
    },
  });
  menu.append(
    edit,
    locate,
    group,
    tagsItem,
    favorite,
    h('div', { class: 'padMenuSep' }),
    colorSection,
    h('div', { class: 'padMenuSep' }),
    remove,
  );
  document.body.append(menu);

  const margin = 8;
  const rect = menu.getBoundingClientRect();
  const left = Math.max(margin, Math.min(x, window.innerWidth - rect.width - margin));
  const top = Math.max(margin, Math.min(y, window.innerHeight - rect.height - margin));
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
  const subRect = submenu.getBoundingClientRect();
  if (left + rect.width + subRect.width + margin > window.innerWidth) submenu.classList.add('left');
  const band = group.getBoundingClientRect();
  const subHeight = submenu.offsetHeight;
  if (band.top + subHeight > window.innerHeight - margin) {
    submenu.style.top = `${Math.max(margin - band.top, window.innerHeight - margin - band.top - subHeight)}px`;
  }

  edit.focus({ preventScroll: true });
  window.setTimeout(() => {
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
  }, 0);
  window.addEventListener('blur', onBlur);
  window.addEventListener('resize', close);
  window.addEventListener('scroll', onScroll, true);
}

export function beginNewCollectionForSound(sound: Sound): void {
  libraryState.pendingSceneSound = sound.id;
  const input = document.querySelector<HTMLInputElement>('.soundToolbar .sceneInput');
  if (input) {
    input.focus({ preventScroll: true });
    input.select();
    return;
  }
  newCollectionBtn.click();
}

export function beginNewCollection(): void {
  const input = h('input', {
    class: 'sceneInput',
    placeholder: 'Collection name',
    maxlength: '24',
    title: 'Enter to add · Esc or click away to cancel',
  });
  newCollectionBtn.replaceWith(input);
  let finished = false;
  const restoreButton = (): void => {
    if (input.isConnected) input.replaceWith(newCollectionBtn);
  };
  const cancel = (focusAdd = false): void => {
    if (finished) return;
    finished = true;
    libraryState.pendingSceneSound = null;
    restoreButton();
    if (focusAdd && newCollectionBtn.isConnected) newCollectionBtn.focus({ preventScroll: true });
  };
  const commit = (): void => {
    if (finished) return;
    const name = input.value.trim();
    if (!name || sceneNameTaken(name)) {
      if (name) toast('A collection with that name already exists.', true);
      cancel();
      return;
    }
    finished = true;
    const movingId = libraryState.pendingSceneSound;
    libraryState.pendingSceneSound = null;
    state.lib.scenes.push(name);
    state.scene = name;
    const moving = movingId ? state.lib.sounds.find((sound) => sound.id === movingId) : undefined;
    if (moving) moving.scene = name;
    save();
    restoreButton();
    renderScenes();
    renderGrid();
    if (moving) {
      if (state.editing === moving.id) renderEditor();
      toast(`Added “${moving.name}” to “${name}”`);
    }
  };
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      commit();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      cancel(true);
    }
  });
  input.addEventListener('blur', () => {
    window.setTimeout(() => {
      if (finished || !input.isConnected) return;
      if (document.hasFocus() && document.activeElement !== input) cancel();
    }, 0);
  });
  window.setTimeout(() => {
    if (finished || !input.isConnected) return;
    input.focus({ preventScroll: true });
    input.select();
  }, 0);
}

export function renderScenes(): void {
  scenesEl.replaceChildren();
  const tabs: { key: string; label: string }[] = [
    { key: 'all', label: 'All' },
    { key: 'favorites', label: '★ Favorites' },
    ...state.lib.scenes.map((scene) => ({ key: scene, label: scene })),
  ];
  const theme = uiThemeColors();
  for (const tab of tabs) {
    const fixed = tab.key === 'all' || tab.key === 'favorites';
    const accentStyle = fixed ? '' : collectionAccentStyle(tab.key, theme);
    const button = h('button', {
      class: `${state.scene === tab.key ? 'tab active' : 'tab'}${accentStyle ? ' hasPadColor' : ''}`,
      ...(accentStyle ? { style: accentStyle } : {}),
      text: tab.label,
      'data-scene': tab.key,
      'aria-current': state.scene === tab.key ? 'page' : undefined,
      title: fixed ? undefined : 'Drag to reorder · double-click to rename · right-click for colour or delete',
      onclick: (event: MouseEvent) => {
        if (!fixed && event.detail === 2) {
          beginSceneRename(button, tab.key);
          return;
        }
        selectScene(tab.key);
      },
    });
    if (!fixed) {
      button.addEventListener('contextmenu', (event) => {
        event.preventDefault();
        openSceneMenu(event, tab.key);
      });
      bindSceneDrag(button, tab.key);
    }
    scenesEl.append(button);
  }
  const activeTab = scenesEl.querySelector<HTMLElement>('.tab.active');
  if (activeTab && scenesEl.scrollWidth > scenesEl.clientWidth) {
    activeTab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
}

export function padFor(sound: Sound, theme: PadColorTheme | null = uiThemeColors()): HTMLElement {
  const selected = state.selected.has(sound.id);
  const missing = state.missing.has(sound.id);
  const tags = normalizeTags(sound.tags);
  const manual = state.lib.settings.sortBy === 'manual' && !hasActiveFilters(state.filters);
  const accentStyle = soundAccentStyle(sound, theme);
  const pad = h('div', {
    class: `pad${sound.favorite ? ' fav' : ''}${selected ? ' selected' : ''}${missing ? ' missing' : ''}`,
    ...(accentStyle ? { style: accentStyle } : {}),
    'data-id': sound.id,
    draggable: manual ? 'true' : undefined,
    title: `${sound.name}${sound.artist ? ` — ${sound.artist}` : ''}${sound.album ? ` · ${sound.album}` : ''}${missing ? ' (file missing)' : ''}${tags.length ? ` · tags: ${tags.join(', ')}` : ''} — right-click for actions${manual ? ' · drag or Alt+←/→ to move' : ''}`,
  });
  if (manual) bindPadDrag(pad, sound);
  pad.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    const anchor = pad.getBoundingClientRect();
    openPadMenu(event.clientX || anchor.left + 12, event.clientY || anchor.top + 12, sound);
  });

  const meta = h('span', { class: 'meta' });
  if (sound.hotkey) {
    const failed = state.hotkeyFailures.some((entry) => entry.includes(sound.hotkey));
    meta.append(h('span', { class: failed ? 'keycap bad' : 'keycap', text: sound.hotkey }));
  }
  meta.append(
    h('span', {
      text: missing ? 'file missing' : sound.duration ? formatClock(playLength(sound)) : '—',
      title: sound.duration ? `Full file length ${formatClock(sound.duration)}` : undefined,
    }),
  );

  const cover = sound.cover;
  const art = cover ? h('img', { class: 'padArt', alt: '', loading: 'lazy' }) : null;
  if (cover && art) {
    void loadCover(cover)
      .then((src) => {
        if (!src) return;
        art.src = src;
        const backdropArt = h('img', { alt: '', draggable: 'false' });
        backdropArt.src = src;
        pad.append(h('div', { class: 'padBackdrop', 'aria-hidden': 'true' }, backdropArt));
        pad.classList.add('hasCover');
      })
      .catch(() => undefined);
  }

  const hit = h(
    'button',
    {
      class: 'hit',
      'aria-label': `${sound.name}${missing ? ' — file missing' : ''}${sound.hotkey ? ` — hotkey ${sound.hotkey}` : ''}${tags.length ? ` — tags ${tags.join(', ')}` : ''}`,
      'aria-keyshortcuts': sound.hotkey || undefined,
      'aria-pressed': state.selecting ? String(selected) : undefined,
      onclick: () => {
        if (state.selecting) {
          toggleSelected(sound.id);
          return;
        }
        if (state.missing.has(sound.id)) {
          toast(`"${sound.name}" is missing its audio file. Use Locate to relink it.`, true);
          openEditor(sound.id);
          return;
        }
        void trigger(sound);
      },
    },
    art ?? h('span', { class: 'emoji', text: sound.emoji || '🔊' }),
    h('span', { class: 'name', text: sound.name }),
    sound.artist ? h('span', { class: 'padArtist', text: sound.artist }) : null,
    meta,
  );

  if (tags.length) {
    const shown = tags.slice(0, 2);
    const extra = tags.length - shown.length;
    hit.append(
      h(
        'span',
        { class: 'padTags' },
        ...shown.map((tag) => h('span', { class: 'padTag', text: tag })),
        ...(extra > 0
          ? [h('span', { class: 'padTag padTagMore', text: `+${extra}`, title: tags.slice(2).join(', ') })]
          : []),
      ),
    );
  }

  const tools = h(
    'div',
    { class: 'padTools' },
    h('button', {
      class: 'iconBtn',
      title: 'Stop this sound',
      'aria-label': 'Stop this sound',
      text: '■',
      onclick: (event: Event) => {
        event.stopPropagation();
        engine.stop(sound.id);
      },
    }),
    h('button', {
      class: 'iconBtn',
      title: 'Preview locally',
      'aria-label': 'Preview locally',
      text: '🎧',
      onclick: (event: Event) => {
        event.stopPropagation();
        void previewLocally(sound);
      },
    }),
  );

  pad.append(hit, tools, h('span', { class: 'selectTick', text: selected ? '✓' : '', 'aria-hidden': 'true' }));
  if (sound.favorite) {
    pad.append(h('span', { class: 'favBadge', text: '★', title: 'Favorite', role: 'img', 'aria-label': 'Favorite' }));
  }
  return pad;
}

export function renderEmptyState(sounds: Sound[]): void {
  const total = state.lib.sounds.length;
  const query = state.query.trim();
  let icon = '🎵';
  let title = 'No sounds yet';
  let message = 'Drag audio files anywhere in this window, or press Add sounds.';
  const filtered = hasActiveFilters(state.filters);
  const scope = state.scene === 'all' ? 'your library' : state.scene === 'favorites' ? 'your favorites' : `“${state.scene}”`;
  const actions: HTMLButtonElement[] = [];
  const clearFilterAction = (): HTMLButtonElement =>
    h('button', {
      class: 'btn primary small',
      text: 'Clear filter',
      onclick: () => {
        state.filters = [];
        renderGrid();
        searchInput.focus();
      },
    });
  const clearSearchAction = (): HTMLButtonElement =>
    h('button', {
      class: 'btn ghost small',
      text: 'Clear search',
      onclick: () => {
        state.query = '';
        searchInput.value = '';
        renderGrid();
        searchInput.focus();
      },
    });
  let tiny = '.mp3 .wav .ogg .opus .flac .m4a .aac .webm';

  if (total === 0) {
    // The library itself is empty, so there is no search or collection to explain.
    if (filtered) actions.push(clearFilterAction());
  } else if (!sounds.length && filtered) {
    icon = '🔎';
    title = query ? 'No matches' : 'No sounds with this filter';
    message = query
      ? `Nothing in ${scope} matches “${query}” with this filter.`
      : `Nothing in ${scope} matches this filter.`;
    actions.push(clearFilterAction());
    if (query) actions.push(clearSearchAction());
    tiny = query ? 'Tip: search checks names, collections, emoji, hotkeys and tags.' : '';
  } else if (!sounds.length && query) {
    icon = '🔎';
    title = 'No matches';
    message = `Nothing in ${scope} matches “${query}”.`;
    actions.push(clearSearchAction());
    tiny = 'Tip: search checks names, collections, emoji, hotkeys and tags.';
  } else if (!sounds.length && state.scene === 'favorites') {
    icon = '☆';
    title = 'No favorites yet';
    message = 'Right-click a sound and choose Favorite, or select several pads and use ☆ Favorite.';
    tiny = '';
  } else if (!sounds.length && state.scene !== 'all') {
    icon = '📁';
    title = 'This collection is empty';
    message = 'Right-click a sound and choose Add to collection to put it here.';
    tiny = '';
  } else {
    emptyEl.hidden = true;
    emptyEl.replaceChildren();
    return;
  }

  emptyEl.replaceChildren(
    h('div', { class: 'emptyIcon', text: icon }),
    h('h2', { text: title }),
    h('p', { text: message }),
    ...(actions.length ? [h('div', { class: 'emptyActions' }, ...actions)] : []),
    ...(tiny ? [h('p', { class: 'tiny', text: tiny })] : []),
  );
  emptyEl.hidden = false;
}

/** Sounds in the chosen collection before the filter and search narrow them. */
function sceneSoundCount(): number {
  if (state.scene === 'all') return state.lib.sounds.length;
  if (state.scene === 'favorites') return state.lib.sounds.filter((sound) => sound.favorite).length;
  return state.lib.sounds.filter((sound) => sound.scene === state.scene).length;
}

export function renderGrid(): void {
  const scroll = gridEl.scrollTop;
  const focusedPad = (document.activeElement as HTMLElement | null)?.closest('.pad') as HTMLElement | null;
  const focusedId = focusedPad?.dataset.id;
  // A tag that is no longer in the library tag list cannot stay the active filter.
  const nextFilters = pruneTagFilters(state.filters, sortedLibraryTags(state.lib.tags, state.lib.sounds));
  if (nextFilters.length !== state.filters.length) state.filters = nextFilters;
  const sounds = visibleSounds();
  const visible = new Set(sounds.map((sound) => sound.id));
  for (const id of [...state.selected]) {
    if (!visible.has(id)) state.selected.delete(id);
  }
  gridEl.replaceChildren();
  const fragment = document.createDocumentFragment();
  const theme = uiThemeColors();
  for (const sound of sounds) fragment.append(padFor(sound, theme));
  gridEl.append(fragment);
  renderSelectionBar();
  gridEl.scrollTop = scroll;
  if (focusedId) {
    gridEl.querySelector<HTMLElement>(`.pad[data-id="${focusedId}"] .hit`)?.focus({ preventScroll: true });
  }

  renderEmptyState(sounds);
  syncFilterUi(sounds.length, sceneSoundCount());

  const total = state.lib.sounds.length;
  const hotkeys = state.lib.sounds.filter((sound) => sound.hotkey).length;
  metaEl.textContent = `${total} sound${total === 1 ? '' : 's'} · ${hotkeys} hotkey${hotkeys === 1 ? '' : 's'} · ${state.lib.scenes.length} collection${state.lib.scenes.length === 1 ? '' : 's'}`;
  libCountEl.textContent = String(total);
  settingsLibraryCountEl.textContent = `${total} sound${total === 1 ? '' : 's'}`;
  renderStatus();
  schedulePreload();
}

export function renderStatus(): void {
  const panic = state.lib.settings.panicHotkey;
  const parts = [
    panic ? `${panic} = stop anywhere` : '',
    'Esc = stop (window)',
    '1–9 = fire the first pads',
    'hotkeys work while other apps are focused',
  ].filter(Boolean);
  if (state.hotkeyFailures.length) parts.unshift(`⚠ hotkeys unavailable: ${state.hotkeyFailures.join(', ')}`);
  statusEl.textContent = parts.join('  ·  ');
}

export function renderAll(): void {
  resetLibraryTransient();
  renderScenes();
  renderGrid();
  renderEditor();
  deckState.panel?.render();
}

// ------------------------------------------------------------------ trigger

/** A pad's own output wins; the global local-monitor switch still gates "both". */
export function padOutputTarget(sound: Sound): 'both' | 'board' | 'monitor' {
  if (sound.output === 'monitor' || sound.output === 'board') return sound.output;
  return state.lib.settings.localMonitor ? 'both' : 'board';
}

async function playWithSignal(
  sound: Sound,
  target: 'board' | 'monitor' | 'both',
  source: SoundPlaySource,
): Promise<boolean> {
  const started = await engine.play(sound, target);
  if (started === false) return false;
  signalSoundPlay(sound, source, state.lib.settings);
  return true;
}

export async function trigger(sound: Sound, source: SoundPlaySource = 'ui'): Promise<void> {
  // Global hotkeys and the tray can still fire a pad while its editor is open.
  if (state.missing.has(sound.id)) {
    toast(`"${sound.name}" is missing its audio file. Use Locate to relink it.`, true);
    openEditor(sound.id);
    return;
  }
  const target = padOutputTarget(sound);
  const pad = gridEl.querySelector(`.pad[data-id="${sound.id}"]`);

  // A toggle pad is a start/stop switch: the second press (pad or global
  // hotkey) stops the loop instead of stacking another copy on top.
  if (sound.toggle && engine.isPlaying(sound.id)) {
    engine.stop(sound.id);
    pad?.classList.add('flash');
    window.setTimeout(() => pad?.classList.remove('flash'), 200);
    deckState.panel?.sync();
    return;
  }
  if (sound.playback === 'restart') engine.stop(sound.id);
  else if (sound.playback === 'exclusive') await engine.stopAll();

  pad?.classList.add('loading');
  try {
    await playWithSignal(sound, target, source);
  } finally {
    pad?.classList.remove('loading');
  }
  sound.plays = (sound.plays ?? 0) + 1;
  save();
  pad?.classList.add('flash');
  window.setTimeout(() => pad?.classList.remove('flash'), 200);
  deckState.panel?.sync();
}

/**
 * One more copy for a deck control that is held down. No toggle, no restart and
 * no exclusive jump: the copies that already play keep going, so a held key
 * sounds like a drum roll instead of a stutter.
 */
export function startDeckCopy(sound: Sound): void {
  if (state.missing.has(sound.id)) {
    toast(`"${sound.name}" is missing its audio file. Use Locate to relink it.`, true);
    return;
  }
  void playWithSignal(sound, padOutputTarget(sound), 'deck');
  deckState.panel?.sync();
}

/** The pad's headphone button plays only in the local monitor and is a preview. */
async function previewLocally(sound: Sound): Promise<void> {
  await playWithSignal(sound, 'monitor', 'preview');
}
