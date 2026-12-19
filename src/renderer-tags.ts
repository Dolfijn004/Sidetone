import { tagFilterKey, type SoundFilterKey } from './filter.js';
import { h, save, state } from './renderer-core.js';
import { renderGrid } from './renderer-library.js';
import {
  cleanTagName,
  MAX_TAGS_PER_SOUND,
  mergeTagLists,
  normalizeTagList,
  normalizeTags,
  sortedLibraryTags,
  soundHasTag,
  TAG_MAX_LENGTH,
  tagKey,
} from './shared/tags.js';
import type { Sound } from './types.js';

type TagDialogState = {
  dialog: HTMLDialogElement;
  ids: Set<string>;
  listEl: HTMLElement;
  input: HTMLInputElement;
  statusEl: HTMLElement;
  renamingKey: string | null;
  /** The control that opened the editor, so focus can return there on close. */
  opener: HTMLElement | null;
  /** Looked up again on close when its element was redrawn while the editor was open. */
  openerResolver: (() => HTMLElement | null) | null;
};

let dialogState: TagDialogState | null = null;

function targetSounds(): Sound[] {
  if (!dialogState) return [];
  return state.lib.sounds.filter((sound) => dialogState!.ids.has(sound.id));
}

/** The status line after unchecking a tag on some or all of the selected sounds. */
function uncheckMessage(tag: string, removed: number, total: number): string {
  if (total === 1) return `Removed “${tag}” from this sound.`;
  if (removed >= total) return `Removed “${tag}” from ${total} selected sounds.`;
  return `Removed “${tag}” from ${removed} of ${total} selected sounds.`;
}

/** The status line after Remove takes a tag out of the library and every sound. */
function libraryRemovalMessage(tag: string, sounds: number): string {
  if (sounds <= 0) return `Removed tag “${tag}” from the library.`;
  return `Removed tag “${tag}” from the library and ${sounds} sound${sounds === 1 ? '' : 's'}.`;
}

/** Every tag the dialog and filter menu show, sorted A-Z. */
function allLibraryTags(): string[] {
  return sortedLibraryTags(state.lib.tags, state.lib.sounds);
}

/** The screen reader name of a tag checkbox for the current selection. */
function toggleLabel(tag: string, all: boolean, mixed: boolean, count: number, total: number): string {
  if (total === 1) return all ? `Tag “${tag}” is on this sound` : `Tag “${tag}” is not on this sound`;
  if (all) return `Tag “${tag}” is on all ${total} selected sounds`;
  if (mixed) return `Tag “${tag}” is on ${count} of ${total} selected sounds`;
  return `Tag “${tag}” is not on any of the ${total} selected sounds`;
}

function setStatus(message: string, bad = false): void {
  if (!dialogState) return;
  dialogState.statusEl.className = bad ? 'tagStatus bad' : 'tagStatus';
  dialogState.statusEl.textContent = message;
}

function focusRowControl(row: Element | null | undefined): void {
  const control = (row?.querySelector('.tagToggle') ?? row?.querySelector('.tagRenameInput')) as HTMLElement | null;
  // No preventScroll: the row must come into view when the tag list scrolls.
  control?.focus();
}

function focusTagRow(key: string): void {
  if (!dialogState) return;
  const row = [...dialogState.listEl.querySelectorAll('.tagRow')].find(
    (entry) => entry.getAttribute('data-tag-key') === key,
  );
  focusRowControl(row);
}

type AddTagResult = {
  added: number;
  limit: number;
  canonical: string;
};

/**
 * Add one tag to the target sounds. A tag that already exists in the library
 * keeps its first spelling, and tags compare without regard to case.
 */
function addTagToTargets(raw: string, targets: readonly Sound[]): AddTagResult {
  const cleaned = cleanTagName(raw);
  const key = tagKey(cleaned);
  if (!key) return { added: 0, limit: 0, canonical: '' };

  let canonical = cleaned;
  let known = false;
  for (const tag of state.lib.tags ?? []) {
    if (tagKey(tag) !== key) continue;
    canonical = tag;
    known = true;
    break;
  }
  if (!known) {
    for (const sound of state.lib.sounds) {
      const found = (sound.tags ?? []).find((tag) => tagKey(tag) === key);
      if (found) {
        canonical = found;
        known = true;
        break;
      }
    }
  }

  let added = 0;
  let limit = 0;
  for (const sound of targets) {
    const tags = normalizeTags(sound.tags);
    if (soundHasTag(tags, canonical)) {
      sound.tags = tags;
      continue;
    }
    if (tags.length >= MAX_TAGS_PER_SOUND) {
      limit += 1;
      sound.tags = tags;
      continue;
    }
    sound.tags = [...tags, canonical];
    added += 1;
  }
  // A new tag joins the library tag list as soon as it is put on a sound.
  let listChanged = false;
  if (added || known) {
    const before = normalizeTagList(state.lib.tags);
    const next = mergeTagLists(before, [canonical]);
    listChanged = next.length !== before.length || next.some((tag, index) => tag !== before[index]);
    if (listChanged) state.lib.tags = next;
  }
  if (added || listChanged) save();
  return { added, limit, canonical };
}

/** Remove a tag (matching without case) from each target sound. */
function removeTagFromTargets(name: string, targets: readonly Sound[]): number {
  const key = tagKey(name);
  if (!key) return 0;
  let removed = 0;
  for (const sound of targets) {
    const before = normalizeTags(sound.tags);
    const after = before.filter((tag) => tagKey(tag) !== key);
    if (after.length !== before.length) {
      sound.tags = after;
      removed += before.length - after.length;
    }
  }
  if (removed) save();
  return removed;
}

type RenameTagResult = { ok: boolean; message: string };

/**
 * Remove a tag from the library tag list and from every sound.
 * Returns how many sounds had the tag.
 */
function removeTagFromLibrary(name: string): { sounds: number } {
  const key = tagKey(name);
  if (!key) return { sounds: 0 };
  const globalBefore = normalizeTagList(state.lib.tags);
  const globalAfter = globalBefore.filter((tag) => tagKey(tag) !== key);
  const listChanged = globalAfter.length !== globalBefore.length;
  if (listChanged) state.lib.tags = globalAfter;
  let sounds = 0;
  for (const sound of state.lib.sounds) {
    const before = normalizeTags(sound.tags);
    const after = before.filter((tag) => tagKey(tag) !== key);
    if (after.length !== before.length) {
      sound.tags = after;
      sounds += 1;
    }
  }
  if (listChanged || sounds) save();
  return { sounds };
}

/**
 * Rename a tag everywhere in the library, including the global tag list.
 * Renaming to another existing tag is refused instead of merging two tags by accident.
 */
function renameTagInLibrary(oldName: string, rawNewName: string): RenameTagResult {
  const oldKey = tagKey(oldName);
  const next = cleanTagName(rawNewName);
  const newKey = tagKey(next);
  if (!oldKey) return { ok: false, message: 'That tag no longer exists.' };
  if (!newKey) return { ok: false, message: 'Type a tag name first.' };
  const globalBefore = normalizeTagList(state.lib.tags);
  const inList = globalBefore.some((tag) => tagKey(tag) === oldKey);
  const onSounds = state.lib.sounds.some((sound) =>
    (sound.tags ?? []).some((tag) => tagKey(tag) === oldKey),
  );
  if (!inList && !onSounds) {
    return { ok: false, message: 'That tag no longer exists.' };
  }

  if (newKey !== oldKey) {
    let clash = globalBefore.find((tag) => tagKey(tag) === newKey) ?? '';
    if (!clash) {
      for (const sound of state.lib.sounds) {
        const found = (sound.tags ?? []).find((tag) => tagKey(tag) === newKey);
        if (found) {
          clash = found;
          break;
        }
      }
    }
    if (clash) {
      return { ok: false, message: `A tag named “${clash}” already exists.` };
    }
  }

  let listChanged = false;
  const globalAfter = normalizeTagList(
    inList
      ? globalBefore.map((tag) => (tagKey(tag) === oldKey ? next : tag))
      : [...globalBefore, next],
  );
  if (globalAfter.join('\u0000') !== globalBefore.join('\u0000')) {
    state.lib.tags = globalAfter;
    listChanged = true;
  }

  let changed = 0;
  for (const sound of state.lib.sounds) {
    const before = normalizeTags(sound.tags);
    let touched = false;
    const mapped = before.map((tag) => {
      if (tagKey(tag) !== oldKey) return tag;
      touched = true;
      return next;
    });
    if (!touched) continue;
    const after = normalizeTags(mapped);
    if (after.join('\u0000') !== before.join('\u0000')) {
      sound.tags = after;
      changed += 1;
    }
  }

  if (newKey !== oldKey) {
    const from = tagFilterKey(oldName) as SoundFilterKey;
    const to = tagFilterKey(next);
    state.filters = state.filters.map((key) => (key === from ? to : key));
  }
  if (changed || listChanged) save();
  return { ok: true, message: `Renamed tag to “${next}”.` };
}

function renderTagList(): void {
  if (!dialogState) return;
  const targets = targetSounds();
  if (!targets.length) {
    closeTagDialog();
    return;
  }
  const list = dialogState.listEl;
  list.replaceChildren();
  // Show every tag in the library tag list, sorted exactly like the filter menu,
  // so a tag with no sounds yet stays visible and can be checked or removed.
  const tags = allLibraryTags();
  if (!tags.length) {
    list.append(
      h('p', {
        class: 'hint tagEmpty',
        text: 'No tags in your library yet. Type a name above to add the first one.',
      }),
    );
    return;
  }

  let renameInput: HTMLInputElement | null = null;
  for (const tag of tags) {
    const key = tagKey(tag);
    if (dialogState.renamingKey === key) {
      const input = h('input', {
        class: 'edInput tagRenameInput',
        type: 'text',
        value: tag,
        maxlength: String(TAG_MAX_LENGTH),
        placeholder: 'Tag name',
        'aria-label': `New name for tag “${tag}”`,
      }) as HTMLInputElement;
      const saveBtn = h('button', {
        class: 'btn primary small',
        type: 'button',
        text: 'Save',
        title: `Save the new name for “${tag}”`,
        'aria-label': `Save new name for tag “${tag}”`,
      }) as HTMLButtonElement;
      const cancelBtn = h('button', {
        class: 'btn ghost small',
        type: 'button',
        text: 'Cancel',
        'aria-label': `Cancel renaming tag “${tag}”`,
      }) as HTMLButtonElement;

      const cancel = (): void => {
        if (!dialogState) return;
        dialogState.renamingKey = null;
        setStatus('');
        renderTagList();
        focusTagRow(key);
      };
      const commit = (): void => {
        if (!dialogState) return;
        const nextName = input.value;
        const result = renameTagInLibrary(tag, nextName);
        if (!result.ok) {
          setStatus(result.message, true);
          input.focus({ preventScroll: true });
          return;
        }
        dialogState.renamingKey = null;
        setStatus(result.message);
        renderGrid();
        renderTagList();
        focusTagRow(tagKey(cleanTagName(nextName)));
      };

      input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          commit();
        } else if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          cancel();
        }
      });
      saveBtn.addEventListener('click', commit);
      cancelBtn.addEventListener('click', cancel);

      list.append(
        h(
          'div',
          { class: 'tagRow tagRenameRow', 'data-tag-key': key },
          h('div', { class: 'tagRenameForm' }, input, saveBtn, cancelBtn),
        ),
      );
      renameInput = input;
      continue;
    }

    const count = targets.filter((sound) => soundHasTag(sound.tags, tag)).length;
    const all = count === targets.length;
    const mixed = count > 0 && !all;

    const toggleTag = (): void => {
      if (!dialogState) return;
      const current = targetSounds();
      if (!current.length) return;
      const have = current.filter((sound) => soundHasTag(sound.tags, tag)).length;
      if (have === current.length) {
        const removed = removeTagFromTargets(tag, current);
        if (removed) setStatus(uncheckMessage(tag, removed, current.length));
      } else {
        const result = addTagToTargets(tag, current);
        if (result.added) {
          let message =
            current.length === 1
              ? `Added “${result.canonical}” to this sound.`
              : `Added “${result.canonical}” to ${result.added} sound${result.added === 1 ? '' : 's'}.`;
          if (result.limit) message += ` ${result.limit} reached the limit of ${MAX_TAGS_PER_SOUND} tags.`;
          setStatus(message, result.limit > 0);
        } else if (result.limit) {
          setStatus(`Each sound can have up to ${MAX_TAGS_PER_SOUND} tags.`, true);
        }
      }
      renderGrid();
      renderTagList();
      if (!dialogState) return;
      // Unchecking never deletes the tag, so its row stays in the list.
      const stillListed = allLibraryTags().some((entry) => tagKey(entry) === key);
      if (stillListed) focusTagRow(key);
      else dialogState.input.focus({ preventScroll: true });
    };

    const toggle = h('input', {
      class: 'tagToggle',
      type: 'checkbox',
      'aria-label': toggleLabel(tag, all, mixed, count, targets.length),
    }) as HTMLInputElement;
    toggle.checked = all;
    toggle.indeterminate = mixed;
    toggle.addEventListener('click', (event) => {
      // Handle the checkbox click here only; the row label below forwards to it.
      event.stopPropagation();
      toggleTag();
    });

    const rowMain = h(
      'label',
      { class: 'tagRowMain' },
      toggle,
      h('span', { class: 'tagRowName', text: tag }),
      targets.length > 1
        ? h('span', { class: 'tagRowCount', text: all ? 'all' : `${count} of ${targets.length}` })
        : null,
    ) as HTMLLabelElement;
    rowMain.addEventListener('click', (event) => {
      // A click on the checkbox itself is already handled by its own listener.
      if (event.target === toggle) return;
      // Stop the label from forwarding the click a second time.
      event.preventDefault();
      toggle.click();
    });

    const renameBtn = h('button', {
      class: 'tagRowBtn',
      type: 'button',
      text: 'Rename',
      title: `Rename “${tag}” everywhere in the library`,
      'aria-label': `Rename tag “${tag}”`,
    }) as HTMLButtonElement;
    renameBtn.addEventListener('click', () => {
      if (!dialogState) return;
      dialogState.renamingKey = key;
      setStatus('');
      renderTagList();
    });

    // Remove deletes the tag from the library and from every sound, even when
    // none of the selected sounds have it.
    const libraryUse = state.lib.sounds.filter((sound) => soundHasTag(sound.tags, tag)).length;
    const usageWords =
      libraryUse === 0
        ? 'not used by any sound'
        : `used by ${libraryUse} sound${libraryUse === 1 ? '' : 's'}`;
    const removeBtn = h('button', {
      class: 'tagRowBtn danger',
      type: 'button',
      text: 'Remove',
      title: `Remove “${tag}” from the library (${usageWords})`,
      'aria-label': `Remove tag “${tag}” from the library (${usageWords})`,
    }) as HTMLButtonElement;
    removeBtn.addEventListener('click', () => {
      if (!dialogState) return;
      const rowAt = allLibraryTags().findIndex((entry) => tagKey(entry) === key);
      const result = removeTagFromLibrary(tag);
      setStatus(libraryRemovalMessage(tag, result.sounds));
      renderGrid();
      renderTagList();
      if (!dialogState) return;
      // Move focus to the next row (or the new last row), not back to the top.
      const rows = [...dialogState.listEl.querySelectorAll('.tagRow')];
      const nextRow = rows.length
        ? rows[Math.min(Math.max(rowAt, 0), rows.length - 1)]
        : null;
      if (nextRow && (nextRow.querySelector('.tagToggle') || nextRow.querySelector('.tagRenameInput'))) {
        focusRowControl(nextRow);
      } else {
        dialogState.input.focus({ preventScroll: true });
      }
    });

    list.append(
      h(
        'div',
        { class: 'tagRow', 'data-tag-key': key },
        rowMain,
        renameBtn,
        removeBtn,
      ),
    );
  }

  if (renameInput) {
    renameInput.focus();
    renameInput.select();
  }
}

export function closeTagDialog(): void {
  if (!dialogState) return;
  const { dialog, opener, openerResolver } = dialogState;
  dialogState = null;
  dialog.close();
  dialog.remove();
  const target = openerResolver ? openerResolver() : opener;
  if (target && target.isConnected !== false) target.focus();
}

/**
 * Close the dialog, or cancel an inline rename first. Returns true when the
 * Escape key was used by the tag editor.
 */
export function dismissTagDialog(): boolean {
  if (!dialogState) return false;
  if (dialogState.renamingKey) {
    const key = dialogState.renamingKey;
    dialogState.renamingKey = null;
    setStatus('');
    renderTagList();
    focusTagRow(key);
    return true;
  }
  closeTagDialog();
  return true;
}

export function openTagEditor(
  ids: readonly string[],
  openerArg: HTMLElement | (() => HTMLElement | null) | null = null,
): void {
  const wanted = new Set(ids);
  const existing = new Set(state.lib.sounds.filter((sound) => wanted.has(sound.id)).map((sound) => sound.id));
  if (!existing.size) return;
  closeTagDialog();
  let openerResolver: (() => HTMLElement | null) | null = null;
  let opener: HTMLElement | null = null;
  if (typeof openerArg === 'function') {
    openerResolver = openerArg;
    opener = openerArg();
  } else if (openerArg) {
    opener = openerArg;
  } else {
    const active = document.activeElement as HTMLElement | null;
    if (active && active !== document.body) opener = active;
  }

  const dialog = h('dialog', {
    class: 'tagDialog',
    'aria-labelledby': 'tagDialogTitle',
    'aria-describedby': 'tagDialogHint',
    id: 'tagDialog',
  }) as HTMLDialogElement;
  const hintEl = h('p', { class: 'hint tagDialogHint', id: 'tagDialogHint' });
  const closeBtn = h('button', {
    class: 'iconBtn',
    type: 'button',
    title: 'Close',
    'aria-label': 'Close tag editor',
    text: '✕',
  }) as HTMLButtonElement;
  const head = h(
    'div',
    { class: 'addHead' },
    h('div', {}, h('h2', { id: 'tagDialogTitle', text: 'Edit tags' }), hintEl),
    closeBtn,
  );
  const input = h('input', {
    class: 'edInput tagInput',
    type: 'text',
    maxlength: String(TAG_MAX_LENGTH),
    placeholder: 'Type a tag name',
    'aria-label': 'Add a tag',
    autocomplete: 'off',
  }) as HTMLInputElement;
  const addBtn = h('button', {
    class: 'btn ghost small',
    type: 'button',
    text: 'Add tag',
    title: 'Add this tag to the selected sounds',
  }) as HTMLButtonElement;
  const addRow = h('div', { class: 'tagAddRow' }, input, addBtn);
  const addHint = h('p', {
    class: 'hint tagDialogHint',
    text: `Check a tag to put it on the selected sounds and uncheck it to take it off. An unchecked tag stays in your list until you remove it. A dash means only some of them have it. Type a name above to make a new tag. Up to ${MAX_TAGS_PER_SOUND} tags per sound, ${TAG_MAX_LENGTH} characters each.`,
  });
  const listEl = h('div', { class: 'tagList' });
  const renameHint = h('p', {
    class: 'hint tagDialogHint',
    text: 'Rename changes the tag everywhere in your library. Remove deletes the tag from your library and from every sound.',
  });
  const statusEl = h('p', {
    class: 'tagStatus',
    role: 'status',
    'aria-live': 'polite',
  });
  const doneBtn = h('button', {
    class: 'btn primary',
    type: 'button',
    text: 'Done',
  }) as HTMLButtonElement;
  dialog.append(
    head,
    h('div', { class: 'addRule' }),
    addRow,
    addHint,
    listEl,
    renameHint,
    statusEl,
    h('div', { class: 'confirmActions' }, doneBtn),
  );

  dialogState = {
    dialog,
    ids: existing,
    listEl,
    input,
    statusEl,
    renamingKey: null,
    opener,
    openerResolver,
  };
  const targets = targetSounds();
  hintEl.textContent = targets.length === 1 ? `For “${targets[0].name}”` : `For ${targets.length} selected sounds`;

  const applyAdd = (): void => {
    if (!dialogState) return;
    const raw = dialogState.input.value;
    if (!cleanTagName(raw)) {
      setStatus('Type a tag name first.', true);
      dialogState.input.focus({ preventScroll: true });
      return;
    }
    const current = targetSounds();
    const result = addTagToTargets(raw, current);
    if (result.added) {
      let message =
        current.length === 1
          ? `Added tag “${result.canonical}”.`
          : `Added tag “${result.canonical}” to ${result.added} sound${result.added === 1 ? '' : 's'}.`;
      if (result.limit) message += ` ${result.limit} reached the limit of ${MAX_TAGS_PER_SOUND} tags.`;
      setStatus(message, result.limit > 0);
      dialogState.input.value = '';
      renderGrid();
    } else if (result.limit) {
      setStatus(`Each sound can have up to ${MAX_TAGS_PER_SOUND} tags.`, true);
    } else {
      setStatus(
        current.length === 1
          ? `This sound already has “${result.canonical}”.`
          : `Those sounds already have “${result.canonical}”.`,
        true,
      );
    }
    renderTagList();
    dialogState?.input.focus({ preventScroll: true });
  };

  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      applyAdd();
    }
  });
  addBtn.addEventListener('click', applyAdd);
  closeBtn.addEventListener('click', closeTagDialog);
  doneBtn.addEventListener('click', closeTagDialog);
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) closeTagDialog();
  });
  dialog.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    dismissTagDialog();
  });

  renderTagList();
  document.body.append(dialog);
  dialog.showModal();
  input.focus({ preventScroll: true });
}
