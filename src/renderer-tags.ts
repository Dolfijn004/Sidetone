import { tagFilterKey, type SoundFilterKey } from './filter.js';
import { h, save, state } from './renderer-core.js';
import { renderGrid } from './renderer-library.js';
import {
  cleanTagName,
  libraryTags,
  MAX_TAGS_PER_SOUND,
  normalizeTags,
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

/** The selected sound or sounds in words, e.g. "this sound" or "3 selected sounds". */
function targetWords(count: number): string {
  return count === 1 ? 'this sound' : `${count} selected sounds`;
}

function setStatus(message: string, bad = false): void {
  if (!dialogState) return;
  dialogState.statusEl.className = bad ? 'tagStatus bad' : 'tagStatus';
  dialogState.statusEl.textContent = message;
}

function focusTagRow(key: string): void {
  if (!dialogState) return;
  const row = [...dialogState.listEl.querySelectorAll('.tagRow')].find(
    (entry) => entry.getAttribute('data-tag-key') === key,
  );
  // No preventScroll: the row must come into view when the tag list scrolls.
  (row?.querySelector('.tagToggle') as HTMLElement | null)?.focus();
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
  for (const sound of state.lib.sounds) {
    const found = (sound.tags ?? []).find((tag) => tagKey(tag) === key);
    if (found) {
      canonical = found;
      break;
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
  if (added) save();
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
 * Rename a tag everywhere in the library. Renaming to another existing tag is
 * refused instead of merging two tags by accident.
 */
function renameTagInLibrary(oldName: string, rawNewName: string): RenameTagResult {
  const oldKey = tagKey(oldName);
  const next = cleanTagName(rawNewName);
  const newKey = tagKey(next);
  if (!oldKey) return { ok: false, message: 'That tag no longer exists.' };
  if (!newKey) return { ok: false, message: 'Type a tag name first.' };
  if (!state.lib.sounds.some((sound) => (sound.tags ?? []).some((tag) => tagKey(tag) === oldKey))) {
    return { ok: false, message: 'That tag no longer exists.' };
  }

  if (newKey !== oldKey) {
    let clash = '';
    for (const sound of state.lib.sounds) {
      const found = (sound.tags ?? []).find((tag) => tagKey(tag) === newKey);
      if (found) {
        clash = found;
        break;
      }
    }
    if (clash) {
      return { ok: false, message: `A tag named “${clash}” already exists.` };
    }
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
  if (changed) save();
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
  const tags = libraryTags(targets);
  if (!tags.length) {
    list.append(
      h('p', {
        class: 'hint tagEmpty',
        text: 'No tags yet. Type a name above to add the first one.',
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

    const toggle = h('button', {
      class: 'tagToggle',
      type: 'button',
      role: 'checkbox',
      'aria-checked': all ? 'true' : mixed ? 'mixed' : 'false',
      'aria-label': all
        ? `Tag “${tag}” is on ${targetWords(targets.length)}`
        : `Tag “${tag}” is on ${count} of ${targets.length} selected sounds`,
      text: all ? '✓' : mixed ? '–' : '',
    }) as HTMLButtonElement;
    toggle.addEventListener('click', () => {
      if (!dialogState) return;
      const current = targetSounds();
      if (all) {
        const removed = removeTagFromTargets(tag, current);
        if (removed) {
          setStatus(`Removed “${tag}” from ${targetWords(current.length)}.`);
        }
      } else {
        const result = addTagToTargets(tag, current);
        if (result.added) {
          let message = `Added “${tag}” to ${result.added} sound${result.added === 1 ? '' : 's'}.`;
          if (result.limit) message += ` ${result.limit} reached the limit of ${MAX_TAGS_PER_SOUND} tags.`;
          setStatus(message, result.limit > 0);
        } else if (result.limit) {
          setStatus(`Each sound can have up to ${MAX_TAGS_PER_SOUND} tags.`, true);
        }
      }
      renderGrid();
      renderTagList();
      if (!dialogState) return;
      const stillPresent = libraryTags(targetSounds()).some((entry) => tagKey(entry) === key);
      if (stillPresent) focusTagRow(key);
      else dialogState.input.focus({ preventScroll: true });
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

    const removeBtn = h('button', {
      class: 'tagRowBtn danger',
      type: 'button',
      text: 'Remove',
      title: `Remove “${tag}” from ${targetWords(targets.length)}`,
      'aria-label': `Remove tag “${tag}” from ${targetWords(targets.length)}`,
    }) as HTMLButtonElement;
    removeBtn.addEventListener('click', () => {
      if (!dialogState) return;
      const current = targetSounds();
      const rowAt = libraryTags(current).findIndex((entry) => tagKey(entry) === key);
      const removed = removeTagFromTargets(tag, current);
      if (removed) setStatus(`Removed “${tag}” from ${targetWords(current.length)}.`);
      renderGrid();
      renderTagList();
      if (!dialogState) return;
      // Move focus to the next row (or the new last row), not back to the top.
      const rows = [...dialogState.listEl.querySelectorAll('.tagRow')];
      const nextToggle = rows.length
        ? (rows[Math.min(Math.max(rowAt, 0), rows.length - 1)].querySelector('.tagToggle') as HTMLElement | null)
        : null;
      if (nextToggle) nextToggle.focus();
      else dialogState.input.focus({ preventScroll: true });
    });

    list.append(
      h(
        'div',
        { class: 'tagRow', 'data-tag-key': key },
        toggle,
        h('span', { class: 'tagRowName', text: tag }),
        targets.length > 1
          ? h('span', { class: 'tagRowCount', text: all ? 'all' : `${count} of ${targets.length}` })
          : null,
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
    text: `Add one tag at a time. Up to ${MAX_TAGS_PER_SOUND} tags per sound, ${TAG_MAX_LENGTH} characters each. Click a mixed tag to add it to all selected sounds.`,
  });
  const listEl = h('div', { class: 'tagList' });
  const renameHint = h('p', {
    class: 'hint tagDialogHint',
    text: 'Rename changes the tag everywhere in your library. Remove only changes the selected sounds.',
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
