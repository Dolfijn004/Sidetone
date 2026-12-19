import type { SoundFilterChoice } from './filter.js';
import { FILTER_OPTIONS, hasActiveFilters, libraryTagFilters } from './filter.js';
import { clearFilterBtn, filterBtn, filterState, h, searchInput, state } from './renderer-core.js';
import { renderGrid } from './renderer-library.js';
import { sortedLibraryTags } from './shared/tags.js';

export function setFilter(choice: SoundFilterChoice): void {
  // One filter at a time for now. The state list and matchesFilters already
  // take several filters, so multi-select only changes this line later.
  state.filters = choice === 'all' ? [] : [choice];
  renderGrid();
}

/** Clear the filter only; the search text stays. */
export function clearFilter(): void {
  state.filters = [];
  renderGrid();
}

/** Drop the filter without drawing; used when a restore replaces the library. */
export function resetFilter(): void {
  closeFilterMenu(false);
  state.filters = [];
}

export function closeFilterMenu(restoreFocus = false): void {
  if (!filterState.menu) return;
  filterState.menu.remove();
  filterState.menu = null;
  filterState.cleanup?.();
  filterState.cleanup = null;
  filterBtn.setAttribute('aria-expanded', 'false');
  if (restoreFocus) filterBtn.focus({ preventScroll: true });
}

/** Close an open filter menu; true when a menu was open. */
export function dismissFilterMenu(): boolean {
  if (!filterState.menu) return false;
  closeFilterMenu(true);
  return true;
}

export function openFilterMenu(): void {
  closeFilterMenu(false);
  const menu = h('div', { class: 'padMenu filterMenu', role: 'menu', 'aria-label': 'Filter sounds' });
  const items: HTMLButtonElement[] = [];
  let checkedItem: HTMLButtonElement | null = null;

  const addItem = (key: SoundFilterChoice, label: string, checked: boolean): HTMLButtonElement => {
    const item = h(
      'button',
      {
        class: 'padMenuItem',
        type: 'button',
        role: 'menuitemradio',
        'aria-checked': String(checked),
        'data-filter': key,
      },
      h('span', { class: 'padMenuCheck', text: checked ? '✓' : '', 'aria-hidden': 'true' }),
      h('span', { class: 'padMenuLabel', text: label }),
    );
    item.addEventListener('click', () => {
      closeFilterMenu(false);
      setFilter(key);
      filterBtn.focus({ preventScroll: true });
    });
    items.push(item);
    if (checked) checkedItem = item;
    return item;
  };

  for (const option of FILTER_OPTIONS) {
    const checked =
      option.key === 'all' ? !hasActiveFilters(state.filters) : state.filters.includes(option.key);
    menu.append(addItem(option.key, option.label, checked));
    if (option.key === 'all') menu.append(h('div', { class: 'padMenuSep', role: 'separator' }));
  }

  const tagFilters = libraryTagFilters(sortedLibraryTags(state.lib.tags, state.lib.sounds));
  if (tagFilters.length) {
    menu.append(h('div', { class: 'padMenuSep', role: 'separator' }));
    const headingId = 'filterTagsHeading';
    const section = h('div', {
      class: 'filterMenuSection',
      role: 'group',
      'aria-labelledby': headingId,
    });
    section.append(h('div', { class: 'filterMenuHeading', id: headingId, text: 'Tags' }));
    for (const tag of tagFilters) {
      section.append(addItem(tag.key, tag.label, state.filters.includes(tag.key)));
    }
    menu.append(section);
  }

  menu.addEventListener('keydown', (event) => {
    const key = event.key;
    if (key === 'ArrowDown' || key === 'ArrowUp') {
      event.preventDefault();
      event.stopPropagation();
      const step = key === 'ArrowDown' ? 1 : -1;
      const at = items.indexOf(document.activeElement as HTMLButtonElement);
      const from = at < 0 ? (step > 0 ? -1 : 0) : at;
      // No preventScroll here: a focused item in a long tag list must scroll into view.
      items[(from + step + items.length) % items.length]?.focus();
    } else if (key === 'Home' || key === 'End') {
      event.preventDefault();
      event.stopPropagation();
      items[key === 'Home' ? 0 : items.length - 1]?.focus();
    } else if (key === 'Tab') {
      closeFilterMenu(false);
    }
  });

  document.body.append(menu);
  const rect = filterBtn.getBoundingClientRect();
  const menuRect = menu.getBoundingClientRect();
  const margin = 8;
  const left = Math.max(margin, Math.min(rect.right - menuRect.width, window.innerWidth - menuRect.width - margin));
  const top = Math.max(margin, Math.min(rect.bottom + 6, window.innerHeight - menuRect.height - margin));
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;

  const onPointerDown = (event: Event): void => {
    const target = event.target as Node | null;
    if (target && (menu.contains(target) || filterBtn.contains(target))) return;
    closeFilterMenu(false);
  };
  const onDismiss = (): void => closeFilterMenu(false);
  document.addEventListener('pointerdown', onPointerDown, true);
  window.addEventListener('resize', onDismiss);
  window.addEventListener('blur', onDismiss);
  window.addEventListener('scroll', onDismiss, true);

  filterState.menu = menu;
  filterState.cleanup = () => {
    document.removeEventListener('pointerdown', onPointerDown, true);
    window.removeEventListener('resize', onDismiss);
    window.removeEventListener('blur', onDismiss);
    window.removeEventListener('scroll', onDismiss, true);
  };
  filterBtn.setAttribute('aria-expanded', 'true');
  (checkedItem ?? items[0])?.focus();
}

export function bindFilterControls(): void {
  filterBtn.addEventListener('click', () => {
    if (filterState.menu) closeFilterMenu(true);
    else openFilterMenu();
  });
  clearFilterBtn.addEventListener('click', () => {
    clearFilter();
    searchInput.focus({ preventScroll: true });
  });
}
