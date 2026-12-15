/**
 * The Deck page and the little pictures the deck shows.
 *
 * Sidetone draws every key itself: the emoji the sound already has, its name in
 * the app's own colours, and a green bar while the sound plays. The picture is
 * turned the way the connected model needs before it goes out (a quarter turn
 * for the Ajazz, half a turn for the MK.2); the picture on this page stays
 * upright.
 *
 * The page follows the model the app found: the Ajazz has six screen keys,
 * three side keys and three encoders, an Elgato MK.2 fifteen screen keys. A
 * control with no sound keeps its normal job.
 *
 * Every key of the drawing is a target: a click or a right click opens the menu
 * of that key, where the user picks what it does (a sound, a folder, one of the
 * three navigation jobs, or nothing). A pick is saved at once, so the picture
 * and the deck change together, and the card head keeps one step back.
 */
import { DeckHolds } from './deck-hold.js';
import {
  buildDeckLayout,
  controlId,
  ENCODER_ICONS,
  NAV_ICONS,
  NAV_LABELS,
  SIDE_ICONS,
  tileLabel,
  type DeckLayoutModel,
  type DeckTile,
} from './deck-layout.js';
import {
  deckMenu,
  filterMenu,
  folderIdOf,
  folderRef,
  menuItems,
  menuPlacement,
  navJobOf,
  navRef,
  stepMenu,
  type DeckMenuGroup,
  type DeckMenuItem,
} from './deck-menu.js';
import type {
  DeckAction,
  DeckFolderCard,
  DeckModelCard,
  DeckNavJob,
  DeckSnapshot,
  Sound,
} from './types.js';

const KEY_SIZE = 64;
/** Screen keys a state file can hold; the largest model has 36. */
const SLOT_CAP = 36;
const VOLUME_STEP = 0.02;
const VOLUME_MAX = 1.5;
const OFF = '#0d0f14';

type ControlKind = 'key' | 'side' | 'encoder';

const SIDE_JOBS = [
  'turns to the page before',
  'goes back: out of a folder, to the first page, or stops every sound',
  'turns to the page after',
];
const ENCODER_JOBS = ['mutes the sounds volume', 'plays the pointed slot', 'mutes the master volume'];
/** The same job on a tile, where there is room for a few words. */
const SIDE_SHORT = ['‹ page', 'back', 'page ›'];
const ENCODER_SHORT = ['mute sounds', 'play slot', 'mute master'];
/** The jobs of the navigation bar, in the order the bar shows them. */
const NAV_JOBS: DeckNavJob[] = ['prev', 'back', 'next'];
/** The colour of a navigation key, on the deck and on the page. */
const NAV_ACCENT = '#7c5cff';
/** The colour of a folder key, on the deck and on the page. */
const FOLDER_ACCENT = '#fbbf24';

const ENCODER_TWIST =
  'Turning encoder 1 sets the sounds volume, encoder 2 picks a slot, and encoder 3 sets the master volume.';

/** The Ajazz layout, for a page that has no deck yet. */
const DEFAULT_MODEL: DeckModelCard = {
  id: 'ajazz-akp03e',
  name: 'Ajazz Stream Dock AKP03E',
  keys: 9,
  displays: 6,
  side: 3,
  encoders: 3,
  cols: 3,
  rows: 2,
  image: { width: 64, rotation: 90, format: 'jpeg' },
};

export type DeckContext = {
  sounds(): Sound[];
  isPlaying(id: string): boolean;
  /** One more copy of a sound, with nothing cut off and no toggle. */
  repeat(sound: Sound): void;
  /** Stops every copy of one sound. */
  stop(soundId: string): void;
  stopAll(): void;
  volume(target: 'sounds' | 'master'): number;
  setVolume(target: 'sounds' | 'master', value: number): void;
  toast(message: string, bad?: boolean): void;
};

export type DeckPanel = {
  /** Redraws the page from the current library and deck state. */
  render(): void;
  /** Sends new key pictures to the deck; unchanged keys are not sent again. */
  sync(): void;
  applyState(state: DeckSnapshot): void;
};

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** One canvas is reused: keys are drawn often, and this stays cheap. */
let scratch: HTMLCanvasElement | null = null;

function canvasContext(size: number): CanvasRenderingContext2D | null {
  if (!scratch) scratch = document.createElement('canvas');
  if (scratch.width !== size || scratch.height !== size) {
    scratch.width = size;
    scratch.height = size;
  }
  return scratch.getContext('2d') ?? null;
}

/** Two short lines fit a key; the rest gets an ellipsis. */
function wrapName(name: string, ctx: CanvasRenderingContext2D, maxWidth: number): string[] {
  ctx.font = '600 10px Segoe UI, sans-serif';
  const words = name.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width <= maxWidth || !line) {
      line = next;
      continue;
    }
    lines.push(line);
    line = word;
    if (lines.length === 2) break;
  }
  if (lines.length < 2 && line) lines.push(line);
  return lines.slice(0, 2).map((entry, index, all) => {
    if (index !== all.length - 1) return entry;
    let text = entry;
    while (text.length > 1 && ctx.measureText(text).width > maxWidth) text = text.slice(0, -1);
    return text.length < entry.length ? `${text.slice(0, -1)}…` : text;
  });
}

/**
 * One key picture as a JPEG data URL.
 * `sound` is null for a free slot. `rotation` is the turn the panel needs; the
 * picture on the page is drawn upright. `size` is the model's key size.
 */
export function drawKey(
  sound: Sound | null,
  playing: boolean,
  selected: boolean,
  rotation: 0 | 90 | 180 | 270 = 90,
  size = KEY_SIZE,
): string {
  const ctx = canvasContext(size);
  if (!ctx) return '';
  const scale = size / KEY_SIZE;

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, size, size);
  if (rotation === 90) {
    ctx.translate(size, 0);
    ctx.rotate(Math.PI / 2);
  } else if (rotation === 180) {
    ctx.translate(size, size);
    ctx.rotate(Math.PI);
  } else if (rotation === 270) {
    ctx.translate(0, size);
    ctx.rotate(-Math.PI / 2);
  }
  ctx.scale(scale, scale);

  ctx.fillStyle = OFF;
  ctx.fillRect(0, 0, KEY_SIZE, KEY_SIZE);

  if (!sound) {
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.strokeRect(2.5, 2.5, KEY_SIZE - 5, KEY_SIZE - 5);
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.font = '600 22px Segoe UI, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('+', KEY_SIZE / 2, KEY_SIZE / 2 - 5);
    ctx.font = '600 8px Segoe UI, sans-serif';
    ctx.fillText('EMPTY', KEY_SIZE / 2, KEY_SIZE / 2 + 15);
    return scratch?.toDataURL('image/jpeg', 0.88) ?? '';
  }

  const gradient = ctx.createLinearGradient(0, 0, 0, KEY_SIZE);
  gradient.addColorStop(0, sound.color || '#7c5cff');
  gradient.addColorStop(1, OFF);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, KEY_SIZE, KEY_SIZE);

  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  ctx.fillRect(0, 0, KEY_SIZE, KEY_SIZE);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '26px "Segoe UI Emoji", "Apple Color Emoji", sans-serif';
  ctx.fillText(sound.emoji || '🔊', KEY_SIZE / 2, 24);

  ctx.fillStyle = '#ffffff';
  wrapName(sound.name || 'Sound', ctx, KEY_SIZE - 8).forEach((line, index) => {
    ctx.font = '600 10px Segoe UI, sans-serif';
    ctx.fillText(line, KEY_SIZE / 2, 44 + index * 11);
  });

  ctx.fillStyle = playing ? '#2ee6a8' : 'rgba(255,255,255,0.18)';
  ctx.fillRect(6, KEY_SIZE - 4, KEY_SIZE - 12, playing ? 3 : 1);

  if (selected) {
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, KEY_SIZE - 2, KEY_SIZE - 2);
  }

  return scratch?.toDataURL('image/jpeg', 0.88) ?? '';
}

/** The turn and the clear background every key picture starts with. */
function beginPlate(size: number, rotation: 0 | 90 | 180 | 270): CanvasRenderingContext2D | null {
  const ctx = canvasContext(size);
  if (!ctx) return null;
  const scale = size / KEY_SIZE;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, size, size);
  if (rotation === 90) {
    ctx.translate(size, 0);
    ctx.rotate(Math.PI / 2);
  } else if (rotation === 180) {
    ctx.translate(size, size);
    ctx.rotate(Math.PI);
  } else if (rotation === 270) {
    ctx.translate(0, size);
    ctx.rotate(-Math.PI / 2);
  }
  ctx.scale(scale, scale);
  return ctx;
}

/**
 * A key that is not a sound: a folder, or one key of the navigation bar. The
 * picture shows the same word on the deck as on this page.
 */
export function drawPlate(
  icon: string,
  label: string,
  accent: string,
  rotation: 0 | 90 | 180 | 270 = 90,
  size = KEY_SIZE,
): string {
  const ctx = beginPlate(size, rotation);
  if (!ctx) return '';
  ctx.fillStyle = OFF;
  ctx.fillRect(0, 0, KEY_SIZE, KEY_SIZE);
  ctx.globalAlpha = 0.34;
  ctx.fillStyle = accent;
  ctx.fillRect(0, 0, KEY_SIZE, KEY_SIZE);
  ctx.globalAlpha = 1;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '24px "Segoe UI Emoji", "Apple Color Emoji", sans-serif';
  ctx.fillText(icon, KEY_SIZE / 2, 23);
  ctx.fillStyle = '#ffffff';
  wrapName(label || 'Folder', ctx, KEY_SIZE - 8).forEach((line, index) => {
    ctx.font = '600 9px Segoe UI, sans-serif';
    ctx.fillText(line, KEY_SIZE / 2, 43 + index * 10);
  });
  return scratch?.toDataURL('image/jpeg', 0.88) ?? '';
}

/**
 * The Mini and the 2017 deck want a BMP, not a JPEG. The canvas already holds
 * the turned picture, so this only repacks the pixels: 24-bit, bottom-up, rows
 * padded to four bytes.
 */
function bmpDataUrl(ctx: CanvasRenderingContext2D, size: number): string {
  const { data } = ctx.getImageData(0, 0, size, size);
  const rowSize = Math.ceil((size * 3) / 4) * 4;
  const pixelBytes = rowSize * size;
  const out = new Uint8Array(54 + pixelBytes);
  const view = new DataView(out.buffer);
  out[0] = 0x42; // B
  out[1] = 0x4d; // M
  view.setUint32(2, out.length, true);
  view.setUint32(10, 54, true);
  view.setUint32(14, 40, true);
  view.setInt32(18, size, true);
  view.setInt32(22, size, true);
  view.setUint16(26, 1, true);
  view.setUint16(28, 24, true);
  view.setUint32(34, pixelBytes, true);
  for (let y = 0; y < size; y += 1) {
    const source = (size - 1 - y) * size * 4;
    let target = 54 + y * rowSize;
    for (let x = 0; x < size; x += 1) {
      const pixel = source + x * 4;
      out[target] = data[pixel + 2];
      out[target + 1] = data[pixel + 1];
      out[target + 2] = data[pixel];
      target += 3;
    }
  }
  let binary = '';
  for (let index = 0; index < out.length; index += 0x8000) {
    binary += String.fromCharCode(...out.subarray(index, index + 0x8000));
  }
  return `data:image/bmp;base64,${btoa(binary)}`;
}

/** One key picture in the format the connected model accepts. */
function keyImage(
  sound: Sound | null,
  playing: boolean,
  selected: boolean,
  rotation: 0 | 90 | 180 | 270,
  model: DeckModelCard,
): string {
  const size = Math.max(1, model.image.width);
  const jpeg = drawKey(sound, playing, selected, rotation, size);
  if (model.image.format !== 'bmp') return jpeg;
  const ctx = canvasContext(size);
  return ctx ? bmpDataUrl(ctx, size) : jpeg;
}

/** One folder or navigation key in the format the connected model accepts. */
function plateImage(
  icon: string,
  label: string,
  accent: string,
  rotation: 0 | 90 | 180 | 270,
  model: DeckModelCard,
): string {
  const size = Math.max(1, model.image.width);
  const jpeg = drawPlate(icon, label, accent, rotation, size);
  if (model.image.format !== 'bmp') return jpeg;
  const ctx = canvasContext(size);
  return ctx ? bmpDataUrl(ctx, size) : jpeg;
}

type Row = {
  kind: ControlKind;
  index: number;
  row: HTMLDivElement;
  preview: HTMLImageElement | null;
  pick: HTMLSelectElement;
  clear: HTMLButtonElement;
  badge: HTMLElement | null;
  job: HTMLElement | null;
};

const EMPTY_SNAPSHOT: DeckSnapshot = {
  enabled: false,
  status: 'off',
  message: 'The deck is off.',
  device: null,
  model: null,
  pages: [{ name: 'Page 1', keys: Array.from({ length: SLOT_CAP }, () => '') }],
  page: 0,
  folders: [],
  openFolder: '',
  slots: Array.from({ length: SLOT_CAP }, () => ''),
  soundKeys: 6,
  nav: [
    { job: 'prev', kind: 'side', index: 0 },
    { job: 'back', kind: 'side', index: 1 },
    { job: 'next', kind: 'side', index: 2 },
  ],
  side: ['', '', ''],
  encoders: ['', '', ''],
  selected: 0,
  repeatMs: 150,
  undo: null,
  redo: null,
  last: null,
};

/** How long the undo line stays before it goes away by itself. */
const UNDO_LINE_MS = 8000;

export function mountDeck(root: HTMLElement, ctx: DeckContext): DeckPanel {
  root.textContent = '';
  let snapshot: DeckSnapshot = EMPTY_SNAPSHOT;
  let active: DeckModelCard = DEFAULT_MODEL;
  let optionSignature = '';
  const shown = new Map<number, string>();
  const rows: Row[] = [];

  // One short word in the page head; the full sentence goes on its own line, so a
  // long message can never run over the switch.
  const SHORT: Record<DeckSnapshot['status'], string> = {
    off: 'Off',
    busy: 'In use',
    missing: 'No deck',
    unsupported: 'Not supported',
    connected: 'Ready',
    error: 'Error',
  };
  const NAV: Record<DeckSnapshot['status'], string> = {
    off: 'Off · turn it on',
    busy: 'In use',
    missing: 'No deck',
    unsupported: 'Not supported',
    connected: 'Ready',
    error: 'Error',
  };

  const pill = document.getElementById('deckPill');
  const pillText = document.getElementById('deckPillText');
  const navState = document.getElementById('deckNavState');
  const summary = document.getElementById('deckSummary');

  // ---------------------------------------------------------------- controls
  const statusCard = element('section', 'card');
  const statusHead = element('div', 'cardHead');
  const statusTitle = element('div', 'cardTitle');
  statusTitle.append(element('span', 'cardIcon', '▦'), element('h3', '', 'Deck'));
  const statusLine = element('span', 'deckState');
  statusHead.append(statusTitle, statusLine);

  const toggle = element('input', 'switch');
  toggle.type = 'checkbox';
  toggle.id = 'chkDeck';
  const switchRow = element('label', 'switchRow');
  const switchCopy = element('span');
  switchCopy.append(
    element('strong', '', 'Use my deck with Sidetone'),
    element('small', '', 'Sidetone takes the deck while the vendor app stays closed.'),
  );
  switchRow.append(switchCopy, toggle);

  const info = element('p', 'hint deckInfo');
  const actionRow = element('div', 'row wrapRow');
  const tryAgain = element('button', 'btn ghost small', 'Check again');
  tryAgain.hidden = true;
  // The board a user already had in the Stream Dock app comes over from that
  // app's own files: its sounds, the names their keys showed, and their pages.
  const importBtn = element('button', 'btn ghost small', '📥 Bring over the Stream Dock board');
  importBtn.type = 'button';
  importBtn.title =
    'Reads the soundboard in the Stream Dock app on this PC: its sounds, their names and the pages their keys were on. The keys on this deck are replaced by those pages.';
  const reportBtn = element('button', 'btn ghost small', '📋 Copy deck report');
  reportBtn.type = 'button';
  reportBtn.title =
    'Copy the HID devices, the model Sidetone chose, the first reports in hex, the app version and the OS';
  actionRow.append(tryAgain, importBtn, reportBtn);
  const reportHint = element(
    'span',
    'hint',
    'A deck that is not recognised is named here. Copy the report and send it back when the deck still does not work.',
  );
  const importHint = element(
    'span',
    'hint',
    'A board brought over from the Stream Dock app replaces the pages of this deck. The sounds stay in your library.',
  );
  statusCard.append(statusHead, switchRow, info, actionRow, reportHint, importHint);

  /** A card with a title and one list of controls. */
  function group(title: string, hintText: string): { list: HTMLDivElement; section: HTMLElement } {
    const section = element('section', 'card');
    const head = element('div', 'cardHead');
    const titleWrap = element('div', 'cardTitle');
    titleWrap.append(element('h3', '', title));
    const hint = element('span', 'hint', hintText);
    head.append(titleWrap, hint);
    const list = element('div', 'deckSlots');
    section.append(head, list);
    root.append(section);
    return { list, section };
  }

  function soundFor(id: string): Sound | null {
    return id ? ctx.sounds().find((sound) => sound.id === id) ?? null : null;
  }

  /** The folder a key holds, or null when it holds a sound or a navigation job. */
  function folderOf(value: string): DeckFolderCard | null {
    const id = folderIdOf(value);
    return id ? snapshot.folders.find((folder) => folder.id === id) ?? null : null;
  }

  /**
   * The choices of one key: a sound, a folder, or one navigation job. A folder
   * is not offered inside another folder (folders hold sounds, one level deep),
   * and a side key or an encoder keeps its own job.
   */
  function fillOptions(pick: HTMLSelectElement, chosen: string, folders = false, nav = false): void {
    const sounds = ctx.sounds();
    const empty = element(
      'option',
      '',
      sounds.length || (folders && snapshot.folders.length) ? 'No sound' : 'No sounds yet',
    );
    empty.value = '';
    pick.textContent = '';
    pick.append(empty);
    // A key that does a navigation job needs an option of its own, or the select
    // would show a sound the key does not play.
    const job = nav ? navJobOf(chosen) : null;
    if (job) {
      const option = element('option', '', `${NAV_ICONS[job]} ${NAV_LABELS[job]}`);
      option.value = chosen;
      pick.append(option);
    }
    for (const entry of sounds) {
      const option = element('option', '', `${entry.emoji} ${entry.name}`);
      option.value = entry.id;
      pick.append(option);
    }
    if (folders && snapshot.folders.length) {
      const group = element('optgroup');
      group.label = 'Folders';
      for (const entry of snapshot.folders) {
        const option = element('option', '', `📁 ${entry.name}`);
        option.value = folderRef(entry.id);
        group.append(option);
      }
      pick.append(group);
    }
    if (nav) {
      const group = element('optgroup');
      group.label = 'Navigation';
      for (const entry of NAV_JOBS) {
        const option = element('option', '', `${NAV_ICONS[entry]} ${NAV_LABELS[entry]}`);
        option.value = navRef(entry);
        group.append(option);
      }
      pick.append(group);
    }
    pick.value = chosen;
  }

  function soundIdFor(kind: ControlKind, index: number): string {
    const list = kind === 'key' ? snapshot.slots : kind === 'side' ? snapshot.side : snapshot.encoders;
    return list[index] ?? '';
  }

  function currentId(row: Row): string {
    return soundIdFor(row.kind, row.index);
  }

  /** What one control of the drawing holds: a sound id, or a folder reference. */
  function currentValue(tile: DeckTile): string {
    return soundIdFor(tile.kind, tile.index);
  }

  /** One press of the navigation bar, from this page. */
  function pressNav(job: DeckNavJob): void {
    void window.api.setDeckPage({ type: 'nav', job }).then(applyState);
  }

  function changeFolder(payload: Parameters<typeof window.api.setDeckFolder>[0]): void {
    void window.api.setDeckFolder(payload).then(applyState);
  }

  function buildRow(kind: ControlKind, index: number): Row {
    const row = element('div', 'deckSlot');
    let preview: HTMLImageElement | null = null;
    if (kind === 'key' && active.displays > 0) {
      preview = element('img', 'deckSlotImg');
      preview.alt = '';
      preview.width = KEY_SIZE;
      preview.height = KEY_SIZE;
      row.append(preview);
    } else {
      const icon = element('span', 'deckSlotIcon', kind === 'side' ? SIDE_ICONS[index] : ENCODER_ICONS[index]);
      row.append(icon);
    }

    const copy = element('div', 'deckSlotCopy');
    const title = element('span', 'deckSlotTitle');
    const label = tileLabel(kind, index);
    title.append(element('strong', '', label));
    let badge: HTMLElement | null = null;
    if (kind === 'key') {
      badge = element('em', '', 'pointed at');
      badge.hidden = true;
      title.append(badge);
    }

    const pick = element('select', 'deckSlotPick');
    pick.setAttribute('aria-label', `Sound for ${label.toLowerCase()}`);
    // The drawing finds this picker by the same name the deck uses.
    pick.dataset.control = controlId(kind, index);

    let job: HTMLElement | null = null;
    if (kind !== 'key') {
      const fallback = kind === 'side' ? SIDE_JOBS[index] : ENCODER_JOBS[index];
      job = element('small', 'deckSlotJob', `No sound: ${fallback}`);
    }

    const clear = element('button', 'deckSlotClear', '✕');
    clear.type = 'button';
    clear.title = 'Remove this assignment';

    copy.append(title, pick);
    if (job) copy.append(job);
    row.append(copy, clear);

    if (kind === 'key') {
      row.addEventListener('click', (event) => {
        if (event.target === pick || event.target === clear) return;
        void window.api.selectDeckSlot(index).then(applyState);
      });
    }

    pick.addEventListener('change', () => {
      void window.api.setDeckControl(kind, index, pick.value).then(applyState);
    });
    clear.addEventListener('click', () => {
      void window.api.setDeckControl(kind, index, '').then(applyState);
    });

    return { kind, index, row, preview, pick, clear, badge, job };
  }

  // ------------------------------------------------------------------ pages
  // The screen keys sit on pages, as they did in the vendor app. The two side
  // keys turn the page on the deck; this bar turns it here, and a wheel over the
  // names scrolls through them.
  const pagesCard = element('section', 'card deckPagesCard');
  const pagesHead = element('div', 'cardHead');
  const pagesTitle = element('div', 'cardTitle');
  pagesTitle.append(element('h3', '', 'Pages'));
  const pagesCount = element('span', 'hint', '');
  pagesHead.append(pagesTitle, pagesCount);
  const pageBar = element('div', 'deckPageBar');
  const pagePrev = element('button', 'btn ghost small deckPageStep', '‹');
  pagePrev.type = 'button';
  pagePrev.title = 'The page before this one';
  const pageNext = element('button', 'btn ghost small deckPageStep', '›');
  pageNext.type = 'button';
  pageNext.title = 'The page after this one';
  const pageChips = element('div', 'deckPageChips');
  pageBar.append(pagePrev, pageChips, pageNext);
  const pageName = element('input', 'deckPageName');
  pageName.type = 'text';
  pageName.maxLength = 40;
  pageName.placeholder = 'Page name';
  pageName.setAttribute('aria-label', 'Name of this page');
  const pageAdd = element('button', 'btn ghost small', '+ Add page');
  pageAdd.type = 'button';
  const pageRemove = element('button', 'btn ghost small', '✕ Remove page');
  pageRemove.type = 'button';
  const pageTools = element('div', 'row wrapRow');
  pageTools.append(pageName, pageAdd, pageRemove);
  const pagesHint = element(
    'p',
    'hint deckKeys',
    'A wheel over the names scrolls through the pages. The deck has its own navigation keys, the same on every page.',
  );
  pagesCard.append(pagesHead, pageBar, pageTools, pagesHint);

  // ------------------------------------------------------------ navigation
  // The bar that is on the deck, in the same places on every page. A click here
  // does exactly what a finger on the deck does: the same message, the same save.
  const navCard = element('section', 'card deckNavCard');
  const navHead = element('div', 'cardHead');
  const navTitle = element('div', 'cardTitle');
  navTitle.append(element('h3', '', 'Navigation'));
  const navWhere = element('span', 'hint', '');
  navHead.append(navTitle, navWhere);
  const navRow = element('div', 'row wrapRow deckNavRow');
  const navButtons = new Map<DeckNavJob, HTMLButtonElement>();
  for (const job of NAV_JOBS) {
    const button = element('button', 'btn ghost small deckNavBtn');
    button.type = 'button';
    button.dataset.nav = job;
    button.textContent = `${NAV_ICONS[job]} ${NAV_LABELS[job]}`;
    button.title =
      job === 'back'
        ? 'Back: out of a folder, to the first page, or stop every sound'
        : job === 'prev'
          ? 'The page before this one, on the deck too'
          : 'The page after this one, on the deck too';
    button.addEventListener('click', () => pressNav(job));
    button.hidden = true;
    navButtons.set(job, button);
    navRow.append(button);
  }
  const navHint = element(
    'p',
    'hint deckKeys',
    'Back closes a folder, then goes to the first page; on the first page it stops every sound.',
  );
  navCard.append(navHead, navRow, navHint);

  // ---------------------------------------------------------------- folders
  const foldersCard = element('section', 'card deckFoldersCard');
  const foldersHead = element('div', 'cardHead');
  const foldersTitle = element('div', 'cardTitle');
  foldersTitle.append(element('h3', '', 'Folders'));
  const foldersCount = element('span', 'hint', '');
  foldersHead.append(foldersTitle, foldersCount);
  const foldersList = element('div', 'deckFolders');
  const folderNameInput = element('input', 'deckPageName');
  folderNameInput.type = 'text';
  folderNameInput.maxLength = 24;
  folderNameInput.placeholder = 'Folder name';
  folderNameInput.setAttribute('aria-label', 'Name of the new folder');
  const folderAdd = element('button', 'btn ghost small', '+ New folder');
  folderAdd.type = 'button';
  folderAdd.title = 'Make a folder and put it on the first free key of this page';
  const folderClose = element('button', 'btn ghost small', '⌂ Back to the page');
  folderClose.type = 'button';
  const folderTools = element('div', 'row wrapRow');
  folderTools.append(folderNameInput, folderAdd, folderClose);
  const foldersHint = element(
    'p',
    'hint deckKeys',
    'A folder holds sounds, one level deep. A key that holds a folder opens it, and back closes it. Deleting a folder keeps its sounds in the library.',
  );
  foldersCard.append(foldersHead, foldersList, folderTools, foldersHint);

  // ---------------------------------------------------------------- drawing
  // The deck as it lies in front of the user: side keys on the left, the screen
  // keys in rows, the encoders under them. A tile is the same control as a row
  // in the list below, so a click always opens that row's picker.
  const mapCard = element('section', 'card deckMapCard');
  const mapHead = element('div', 'cardHead');
  const mapTitle = element('div', 'cardTitle');
  mapTitle.append(element('h3', '', 'The deck in front of you'));
  // Where the deck is right now, so Back has a visible destination.
  const mapPath = element('span', 'hint deckPath', '');
  const mapHint = element('span', 'hint', 'click a key to change what it does');
  const mapUndo = element('button', 'btn ghost small deckUndo', '↶ Undo');
  mapUndo.type = 'button';
  mapUndo.hidden = true;
  const mapTools = element('div', 'row wrapRow deckMapTools');
  mapTools.append(mapPath, mapHint, mapUndo);
  mapHead.append(mapTitle, mapTools);
  const map = element('div', 'deckMap');
  const sideCol = element('div', 'deckMapSide');
  const mainCol = element('div', 'deckMapMain');
  const keyGrid = element('div', 'deckMapKeys');
  const encoderRow = element('div', 'deckMapEncoders');
  mainCol.append(keyGrid, encoderRow);
  map.append(sideCol, mainCol);
  // Says so when the connected deck has fewer keys than the page uses.
  const mapFit = element('p', 'hint deckFit');
  mapFit.hidden = true;
  mapCard.append(mapHead, map, mapFit);
  root.append(pagesCard, navCard, foldersCard, mapCard);

  type TileView = {
    tile: DeckTile;
    node: HTMLElement;
    img: HTMLImageElement | null;
    name: HTMLElement;
    clear: HTMLElement;
  };
  const tileViews: TileView[] = [];
  const tilePaint = new Map<string, { sig: string; data: string }>();

  // ------------------------------------------------------------- page state
  let pageSignature = '';
  let folderSignature = '';
  /**
   * Screen keys that carry a sound. The model says how many; the other screen
   * keys are the navigation bar and never take a sound.
   */
  let soundKeysShown = EMPTY_SNAPSHOT.soundKeys;
  /** Where the bar sat after the last snapshot, so a hand-placed key redraws it. */
  let navShown = '';
  /** The chip of the page that is on the deck, so it can be scrolled into view. */
  let onChip: HTMLElement | null = null;

  /** The pages a state file can hold; the deck layer always sends one. */
  function pages(): { name: string; keys: string[] }[] {
    const list = snapshot.pages;
    return list && list.length ? list : EMPTY_SNAPSHOT.pages;
  }

  function pageNow(): number {
    const asked = Number(snapshot.page);
    const index = Number.isFinite(asked) ? asked : 0;
    return Math.min(pages().length - 1, Math.max(0, index));
  }

  function goPage(payload: Parameters<typeof window.api.setDeckPage>[0]): void {
    void window.api.setDeckPage(payload).then(applyState);
  }

  /** Keeps the chip of the page that is on the deck inside the bar. */
  function scrollChip(chip: HTMLElement | null): void {
    chip?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }

  function renderPages(): void {
    const list = pages();
    const current = pageNow();
    const signature = `${list.map((page) => page.name).join('|')}#${current}`;
    if (signature !== pageSignature) {
      pageSignature = signature;
      pageChips.textContent = '';
      onChip = null;
      list.forEach((page, index) => {
        const chip = element('button', `deckPageChip${index === current ? ' deckPageChipOn' : ''}`, page.name);
        chip.type = 'button';
        chip.title = `${page.name} · show this page`;
        chip.dataset.page = String(index);
        chip.addEventListener('click', () => goPage({ type: 'select', index }));
        pageChips.append(chip);
        if (index === current) onChip = chip;
      });
      // After the bar is laid out, so a page far to the right is scrolled into view.
      const chip = onChip;
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => scrollChip(chip));
      else scrollChip(chip);
    }
    const name = list[current]?.name ?? '';
    if (document.activeElement !== pageName) pageName.value = name;
    pagesCount.textContent = `Page ${current + 1} of ${list.length}`;
    const few = list.length < 2;
    pagePrev.disabled = few;
    pageNext.disabled = few;
    pageRemove.disabled = few;
    pagesCard.classList.toggle('deckSlotsOff', !snapshot.enabled);
    // One step back only means something on the page where it was made.
    if (undo && undo.page !== current) {
      undo = null;
      mapUndo.hidden = true;
    }
  }

  function clearControl(tile: DeckTile): void {
    const before = currentValue(tile);
    if (!before) return;
    undo = { kind: tile.kind, index: tile.index, label: tile.label, value: before, page: pageNow() };
    mapUndo.hidden = false;
    mapUndo.title = `Put ${tile.label} back to ${describe(before)}`;
    void window.api.setDeckControl(tile.kind, tile.index, '').then(applyState);
  }

  // ------------------------------------------------------------------- menu
  // One menu at a time, beside the key it belongs to. A pick is sent to the
  // deck layer at once; the card head keeps the value the key had before it, so
  // one step back is always possible.
  let menu: HTMLElement | null = null;
  let menuFor: TileView | null = null;
  /** The whole menu of this key, before the find field narrows it. */
  let menuGroups: DeckMenuGroup[] = [];
  let menuChoices: DeckMenuItem[] = [];
  let menuIndex = 0;
  let menuBody: HTMLElement | null = null;
  let menuSearch: HTMLInputElement | null = null;
  const menuButtons = new Map<number, HTMLButtonElement>();
  let undo: { kind: ControlKind; index: number; label: string; value: string; page: number } | null =
    null;

  const MENU_FOOT = 'Arrow keys move · Enter applies · Escape closes';

  /** The job the automatic bar put on this control, or null. */
  function autoJobOf(tile: DeckTile): DeckNavJob | null {
    if (tile.nav) return tile.nav;
    return snapshot.nav.find((key) => key.kind === tile.kind && key.index === tile.index)?.job ?? null;
  }

  /** What a key value means, in the words the user sees on the page. */
  function describe(value: string): string {
    const job = navJobOf(value);
    if (job) return NAV_LABELS[job];
    const folder = folderOf(value);
    if (folder) return `folder ${folder.name}`;
    return soundFor(value)?.name ?? 'empty';
  }

  /** The line under the key's name in the menu: where the key sits. */
  function menuSub(tile: DeckTile): string {
    const folder = snapshot.folders.find((entry) => entry.id === snapshot.openFolder);
    const where = folder ? `folder ${folder.name}` : pages()[pageNow()]?.name ?? '';
    return autoJobOf(tile) && !currentValue(tile) ? `${where} · from the bar` : where;
  }

  /** The mark is a colour, so the find field keeps the keyboard for typing. */
  function markItem(): void {
    for (const [at, node] of menuButtons) {
      node.tabIndex = at === menuIndex ? 0 : -1;
      node.classList.toggle('deckMenuItemFocus', at === menuIndex);
    }
    menuButtons.get(menuIndex)?.scrollIntoView?.({ block: 'nearest' });
  }

  /** The lines that match the typed text, in the same groups. */
  function showChoices(query: string): void {
    if (!menuBody) return;
    menuBody.textContent = '';
    menuButtons.clear();
    const groups = filterMenu(menuGroups, query);
    menuChoices = menuItems(groups);
    for (const group of groups) {
      const box = element('div', 'deckMenuGroup');
      box.append(element('span', 'deckMenuTitle', group.title));
      for (const item of group.items) {
        const at = item.disabled ? -1 : menuChoices.indexOf(item);
        const button = menuButton(item, at);
        if (at >= 0) menuButtons.set(at, button);
        box.append(button);
      }
      menuBody.append(box);
    }
    if (!menuChoices.length) {
      menuBody.append(element('p', 'hint deckMenuNone', 'No action matches that.'));
    }
    menuIndex = Math.min(Math.max(0, menuIndex), Math.max(0, menuChoices.length - 1));
    markItem();
  }

  function menuButton(item: DeckMenuItem, at: number): HTMLButtonElement {
    const button = element('button', `deckMenuItem${item.on ? ' deckMenuItemOn' : ''}`);
    button.type = 'button';
    button.setAttribute('role', 'menuitemradio');
    button.setAttribute('aria-checked', item.on ? 'true' : 'false');
    button.tabIndex = -1;
    button.append(
      element('span', 'deckMenuIcon', item.icon),
      element('span', 'deckMenuLabel', item.label),
    );
    if (item.hint) button.append(element('span', 'deckMenuHint', item.hint));
    if (item.on) button.append(element('span', 'deckMenuTick', '✓'));
    if (item.disabled) {
      button.disabled = true;
      return button;
    }
    button.addEventListener('click', () => applyPick(item));
    button.addEventListener('pointerenter', () => {
      menuIndex = at;
      markItem();
    });
    return button;
  }

  function openMenu(view: TileView): void {
    // A second click on the same key puts the menu away, like a click outside.
    if (menuFor === view) {
      closeMenu();
      return;
    }
    closeMenu();
    const tile = view.tile;
    const auto = autoJobOf(tile);
    const groups: DeckMenuGroup[] = deckMenu({
      value: currentValue(tile),
      auto,
      sounds: ctx.sounds().map((sound) => ({ id: sound.id, name: sound.name, emoji: sound.emoji })),
      folders: snapshot.folders.map((folder) => ({ id: folder.id, name: folder.name })),
      // A navigation job goes on a screen key of a page, never inside a folder.
      nav: tile.kind === 'key' && !snapshot.openFolder,
    });
    if (auto) {
      for (const group of groups) {
        for (const item of group.items) if (item.auto) item.hint = 'from the bar';
      }
    }

    const panel = element('div', 'deckMenu');
    panel.setAttribute('role', 'menu');
    panel.setAttribute('aria-label', `What ${tile.label} does`);
    const head = element('div', 'deckMenuHead');
    head.append(element('strong', '', tile.label), element('span', '', menuSub(tile)));
    // A library of eighty sounds is a wall without this field. Typing narrows the
    // lines, and the arrow keys and Enter work on what is left.
    const search = element('input', 'deckMenuSearch');
    search.type = 'search';
    search.placeholder = 'Find an action';
    search.setAttribute('aria-label', 'Find an action');
    search.addEventListener('input', () => {
      menuIndex = 0;
      showChoices(search.value);
    });
    const body = element('div', 'deckMenuBody');
    const foot = element('div', 'deckMenuFoot');
    foot.append(element('span', '', MENU_FOOT));
    panel.append(head, search, body, foot);
    document.body.append(panel);
    menuGroups = groups;
    menuBody = body;
    menuSearch = search;
    menuIndex = Math.max(0, menuItems(groups).findIndex((item) => item.on));
    showChoices('');

    // It opens beside the key and flips when the key sits near the window edge.
    const anchor = view.node.getBoundingClientRect();
    const box = panel.getBoundingClientRect();
    const spot = menuPlacement(
      { x: anchor.left, y: anchor.top, width: anchor.width, height: anchor.height },
      { width: box.width, height: box.height },
      { width: window.innerWidth, height: window.innerHeight },
    );
    panel.style.left = `${spot.x}px`;
    panel.style.top = `${spot.y}px`;

    menu = panel;
    menuFor = view;
    menuIndex = Math.max(0, menuChoices.findIndex((item) => item.on));
    markItem();
    search.focus();
    view.node.classList.add('deckTileSelected', 'deckTileMenuOpen');
    view.node.setAttribute('aria-expanded', 'true');
    document.addEventListener('pointerdown', outsideClick, true);
    document.addEventListener('keydown', menuKey, true);
    window.addEventListener('resize', closeMenu);
    window.addEventListener('scroll', closeMenu, true);
  }

  function closeMenu(): void {
    if (!menu) return;
    document.removeEventListener('pointerdown', outsideClick, true);
    document.removeEventListener('keydown', menuKey, true);
    window.removeEventListener('resize', closeMenu);
    window.removeEventListener('scroll', closeMenu, true);
    menu.remove();
    menu = null;
    const view = menuFor;
    menuFor = null;
    menuGroups = [];
    menuChoices = [];
    menuButtons.clear();
    menuBody = null;
    menuSearch = null;
    if (view) {
      view.node.classList.remove('deckTileSelected', 'deckTileMenuOpen');
      view.node.setAttribute('aria-expanded', 'false');
    }
  }

  /** A click anywhere but the menu puts it away; a click on a key opens its own. */
  function outsideClick(event: PointerEvent): void {
    const target = event.target as Node | null;
    if (!menu || !target || menu.contains(target)) return;
    closeMenu();
  }

  function menuKey(event: KeyboardEvent): void {
    if (!menu) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      // The typed text goes first, the menu second: one Escape never surprises.
      if (menuSearch?.value) {
        menuSearch.value = '';
        menuIndex = 0;
        showChoices('');
        return;
      }
      const view = menuFor;
      closeMenu();
      view?.node.focus();
      return;
    }
    if (!menu.contains(event.target as Node)) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      const choice = menuChoices[menuIndex];
      if (choice) applyPick(choice);
      return;
    }
    // Tab walks the same list as the arrow keys, so the find field keeps focus.
    const asked = event.key === 'Tab' ? (event.shiftKey ? 'ArrowUp' : 'ArrowDown') : event.key;
    const next = stepMenu(menuIndex, menuChoices.length, asked);
    if (next === menuIndex) return;
    event.preventDefault();
    menuIndex = next;
    markItem();
  }

  /** One pick: saved at once, and one step back stays in the card head. */
  function applyPick(item: DeckMenuItem): void {
    const view = menuFor;
    if (!view || item.disabled) return;
    const tile = view.tile;
    const before = currentValue(tile);
    closeMenu();
    if (item.value === before) return;
    undo = { kind: tile.kind, index: tile.index, label: tile.label, value: before, page: pageNow() };
    mapHint.textContent = `${tile.label}: ${describe(item.value)}`;
    mapUndo.hidden = false;
    mapUndo.title = `Put ${tile.label} back to ${describe(before)}`;
    void window.api.setDeckControl(tile.kind, tile.index, item.value).then(applyState);
  }

  mapUndo.addEventListener('click', () => {
    const last = undo;
    if (!last) return;
    undo = null;
    mapUndo.hidden = true;
    mapHint.textContent = 'click a key to change what it does';
    void window.api.setDeckControl(last.kind, last.index, last.value).then(applyState);
    ctx.toast(`${last.label} is back to ${describe(last.value)}.`);
  });

  function buildTile(tile: DeckTile): TileView {
    const node = element('div', `deckTile deckTile-${tile.kind}${tile.nav ? ' deckTileNav' : ''}`);
    node.dataset.control = tile.control;
    node.setAttribute('role', 'button');
    node.setAttribute('aria-haspopup', 'menu');
    node.setAttribute('aria-expanded', 'false');
    node.tabIndex = 0;
    node.title = `${tile.label}: click to change what it does`;
    node.append(element('span', 'deckTileTag', tile.label));

    let img: HTMLImageElement | null = null;
    let icon: HTMLElement | null = null;
    if (tile.kind === 'key') {
      // Every screen key, the bar included, shows the same kind of picture the
      // deck gets, so a bar key and a hand-placed one never look different.
      img = element('img', 'deckTileImg');
      img.alt = '';
      img.width = KEY_SIZE;
      img.height = KEY_SIZE;
    } else {
      const icons = tile.kind === 'side' ? SIDE_ICONS : ENCODER_ICONS;
      icon = element('span', 'deckTileIcon', icons[tile.index] ?? '•');
    }
    const name = element('span', 'deckTileName', tile.nav ? NAV_LABELS[tile.nav] : 'Empty');
    if (img) node.append(img);
    if (icon) node.append(icon);
    node.append(name);

    const clear = element('span', 'deckTileClear', '✕');
    clear.setAttribute('role', 'button');
    clear.setAttribute('aria-label', `Clear ${tile.label}`);
    node.append(clear);
    clear.addEventListener('click', (event) => {
      event.stopPropagation();
      clearControl(tile);
    });

    const view: TileView = { tile, node, img, name, clear };
    node.addEventListener('click', (event) => {
      if (event.target === clear) return;
      openMenu(view);
    });
    node.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      openMenu(view);
    });
    node.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      openMenu(view);
    });

    const target = tile.kind === 'side' ? sideCol : tile.kind === 'encoder' ? encoderRow : keyGrid;
    target.append(node);
    return view;
  }

  /** One key picture, drawn only when its look changed. */
  function paintOnce(key: string, sig: string, make: () => string): string {
    const held = tilePaint.get(key);
    if (held && held.sig === sig) return held.data;
    const data = make();
    tilePaint.set(key, { sig, data });
    return data;
  }

  /** The picture of one key on the page, the same one the deck gets. */
  function pictureOf(tile: DeckTile, value: string, playing: boolean): string {
    const job = tile.nav ?? navJobOf(value);
    const folder = job ? null : folderOf(value);
    const sound = job || folder ? null : soundFor(value);
    if (job) {
      return paintOnce(tile.control, `nav|${job}`, () =>
        plateImage(NAV_ICONS[job], NAV_LABELS[job], NAV_ACCENT, 0, active),
      );
    }
    if (folder) {
      return paintOnce(tile.control, `folder|${folder.id}|${folder.name}`, () =>
        plateImage('📁', folder.name, FOLDER_ACCENT, 0, active),
      );
    }
    return paintOnce(
      tile.control,
      `sound|${value}|${sound?.name ?? ''}|${sound?.emoji ?? ''}|${sound?.color ?? ''}|${playing}`,
      () => keyImage(sound, playing, false, 0, active),
    );
  }

  function paintTiles(): void {
    for (const view of tileViews) {
      view.node.classList.toggle('deckTileOff', !snapshot.enabled);
      if (view.tile.nav) {
        // The bar never changes place: it only says whether back has work to do.
        view.node.classList.toggle('deckTileNavBusy', view.tile.nav === 'back' && snapshot.openFolder !== '');
        view.clear.hidden = true;
        if (view.img) {
          const data = pictureOf(view.tile, '', false);
          if (data && view.img.getAttribute('src') !== data) view.img.setAttribute('src', data);
        }
        continue;
      }
      const raw = currentValue(view.tile);
      const job = navJobOf(raw);
      const folder = job ? null : folderOf(raw);
      const sound = job || folder ? null : soundFor(raw);
      const playing = sound ? ctx.isPlaying(sound.id) : false;
      const open = folder ? snapshot.openFolder === folder.id : false;
      view.node.classList.toggle('deckTilePlaying', playing);
      view.node.classList.toggle('deckTileEmpty', !sound && !folder && !job);
      view.node.classList.toggle('deckTileFolder', Boolean(folder));
      view.node.classList.toggle('deckTileFolderOpen', open);
      view.node.classList.toggle('deckTileNav', Boolean(job));
      // A side key or an encoder with no sound still has a job; the tile says which.
      const short = view.tile.kind === 'side' ? SIDE_SHORT : ENCODER_SHORT;
      view.name.textContent = job
        ? NAV_LABELS[job]
        : folder
          ? `${open ? '↩ ' : ''}${folder.name}`
          : sound
            ? sound.name
            : view.tile.kind === 'key'
              ? 'Empty'
              : short[view.tile.index] ?? 'Empty';
      view.clear.hidden = !raw;
      if (view.img) {
        const data = pictureOf(view.tile, raw, playing);
        if (data && view.img.getAttribute('src') !== data) view.img.setAttribute('src', data);
      }
    }
  }

  root.append(statusCard);

  const keyGroup = group('Screen keys', 'one sound each');
  const sideGroup = group('Side keys', 'a sound, or their normal job');
  const encoderGroup = group('Encoders', 'the press can play a sound');

  const twistHint = element('p', 'hint deckKeys', ENCODER_TWIST);
  // The rule for a held control, in Dutch because the owner asked for it in his
  // own words. The tempo comes from deck.json.
  const ruleHint = element('p', 'hint deckRule');
  root.append(ruleHint, twistHint);

  /** Rebuilds the list rows for the model that is connected. */
  function rebuildRows(): void {
    rows.length = 0;
    keyGroup.list.textContent = '';
    sideGroup.list.textContent = '';
    encoderGroup.list.textContent = '';
    const keyCount = Math.min(active.displays || active.keys, soundKeysShown);
    for (let slot = 0; slot < keyCount; slot += 1) {
      const row = buildRow('key', slot);
      rows.push(row);
      keyGroup.list.append(row.row);
    }
    for (let side = 0; side < active.side; side += 1) {
      const row = buildRow('side', side);
      rows.push(row);
      sideGroup.list.append(row.row);
    }
    for (let encoder = 0; encoder < active.encoders; encoder += 1) {
      const row = buildRow('encoder', encoder);
      rows.push(row);
      encoderGroup.list.append(row.row);
    }
    keyGroup.section.hidden = keyCount === 0;
    mapCard.hidden = active.displays === 0;
    pagesCard.hidden = active.displays === 0;
    sideGroup.section.hidden = active.side === 0;
    encoderGroup.section.hidden = active.encoders === 0;
    twistHint.hidden = active.encoders === 0;
  }

  /** Rebuilds the drawing for the model that is connected. */
  function rebuildTiles(): void {
    tileViews.length = 0;
    tilePaint.clear();
    sideCol.textContent = '';
    keyGrid.textContent = '';
    encoderRow.textContent = '';
    keyGrid.style.gridTemplateColumns = `repeat(${Math.max(1, active.cols)}, var(--deckKey))`;
    sideCol.hidden = active.side === 0;
    encoderRow.hidden = active.encoders === 0;
    for (const tile of buildDeckLayout(active as DeckLayoutModel, snapshot.nav)) {
      tileViews.push(buildTile(tile));
    }
  }

  // ------------------------------------------------------------------ states
  const holds = new DeckHolds({
    isPlaying: (id) => ctx.isPlaying(id),
    start: (id) => {
      const sound = soundFor(id);
      if (sound) ctx.repeat(sound);
    },
    stop: (id) => ctx.stop(id),
    every: (callback, ms) => window.setInterval(callback, ms),
    cancel: (timer) => window.clearInterval(timer as number),
  });

  function renderStatus(): void {
    toggle.checked = snapshot.enabled;
    holds.setRepeatMs(snapshot.repeatMs);
    ruleHint.textContent =
      `Vasthouden herhaalt: houd een toets vast en het geluid start elke ${snapshot.repeatMs} ms opnieuw, ` +
      'zonder de vorige weergave af te kappen. Nog een druk op dezelfde knop stopt het geluid; ' +
      'is het al afgelopen, dan start de volgende druk weer.';
    statusLine.textContent = SHORT[snapshot.status] ?? '';
    statusLine.classList.toggle('bad', snapshot.status === 'error' || snapshot.status === 'unsupported');
    statusLine.classList.toggle('ok', snapshot.status === 'connected');
    info.textContent = snapshot.enabled
      ? snapshot.message
      : `The deck is off. Switch it on to let Sidetone use the ${
          active.displays || active.keys
        } keys.`;
    tryAgain.hidden = !snapshot.enabled || snapshot.status === 'connected';
    for (const row of rows) row.row.classList.toggle('deckSlotsOff', !snapshot.enabled);

    if (pillText) pillText.textContent = SHORT[snapshot.status] ?? '';
    pill?.classList.toggle('ok', snapshot.status === 'connected');
    if (navState) navState.textContent = NAV[snapshot.status] ?? 'Off';
    if (summary) {
      summary.textContent = snapshot.enabled
        ? snapshot.device
          ? `${snapshot.device.name} · ${snapshot.device.serial}`
          : snapshot.message
        : 'No deck is linked. Turn the deck on below.';
    }
  }

  function renderRows(): void {
    const signature =
      ctx.sounds().map((sound) => `${sound.id}:${sound.name}:${sound.emoji}`).join('|') +
      `#${snapshot.folders.map((folder) => `${folder.id}:${folder.name}`).join('|')}`;
    const rebuild = signature !== optionSignature;
    optionSignature = signature;

    for (const row of rows) {
      const raw = currentId(row);
      const job = row.kind === 'key' ? navJobOf(raw) : null;
      const folder = job ? null : folderOf(raw);
      const id = folder || job ? '' : raw;
      const sound = soundFor(id);
      const selected = row.kind === 'key' && row.index === snapshot.selected;
      const onPage = row.kind === 'key' && !snapshot.openFolder;

      // Names are prefixed: a bare `empty` or `selected` already means
      // something else in this app's stylesheet.
      row.row.classList.toggle('deckSlotSelected', selected);
      row.row.classList.toggle('deckSlotFree', !sound && !folder && !job);
      row.row.classList.toggle('deckSlotFolder', Boolean(folder));
      row.row.classList.toggle('deckSlotNav', Boolean(job));
      if (row.badge) row.badge.hidden = !selected;
      if (row.job) row.job.hidden = Boolean(sound);
      row.clear.disabled = !raw;

      if (row.preview && !folder && !job) {
        const data = keyImage(sound, sound ? ctx.isPlaying(sound.id) : false, selected, 0, active);
        if (data && row.preview.getAttribute('src') !== data) row.preview.setAttribute('src', data);
      }
      // A row built after a model change has no list yet, even when it has no sound.
      const chosen = folder || job ? raw : sound ? id : '';
      if (rebuild || !row.pick.options.length || row.pick.value !== chosen) {
        // Inside a folder a key holds a sound only: folders never nest, and a
        // navigation job goes on a page key.
        fillOptions(row.pick, chosen, onPage, onPage);
      }
    }
    paintTiles();
  }

  /** The navigation jobs the user put on the page that is on the deck. */
  function manualNav(): { job: DeckNavJob; index: number }[] {
    const found: { job: DeckNavJob; index: number }[] = [];
    (pages()[pageNow()]?.keys ?? []).forEach((value, index) => {
      const job = navJobOf(value);
      if (job) found.push({ job, index });
    });
    return found;
  }

  /** The bar under the page bar: the same three presses as on the deck. */
  function renderNav(): void {
    const bar = snapshot.nav;
    const placed = snapshot.openFolder ? [] : manualNav();
    for (const [job, button] of navButtons) {
      button.hidden =
        !bar.some((key) => key.job === job) && !placed.some((entry) => entry.job === job);
    }
    const whereBar = bar.length
      ? bar.every((key) => key.kind === 'side')
        ? 'on the side keys'
        : `on key${bar.length === 1 ? '' : 's'} ${bar.map((key) => key.index + 1).join(', ')}`
      : '';
    const whereHand = placed.length
      ? `${placed.length} placed by hand on key${placed.length === 1 ? '' : 's'} ${placed
          .map((entry) => entry.index + 1)
          .join(', ')}`
      : '';
    navWhere.textContent =
      [whereBar, whereHand].filter(Boolean).join(' · ') || 'this deck has no keys to spare';
    navCard.classList.toggle('deckSlotsOff', !snapshot.enabled);
  }

  /** Where the deck is: the page, and the folder when one is open. */
  function renderPath(): void {
    const page = pages()[pageNow()]?.name ?? '';
    const folder = snapshot.folders.find((entry) => entry.id === snapshot.openFolder);
    mapPath.textContent = folder ? `${page} / ${folder.name}` : page;
    mapPath.title = folder
      ? `The deck shows folder ${folder.name} of page ${page}. Back leaves the folder.`
      : `The deck shows page ${page}.`;
  }

  /** Says so when the page uses keys that this deck cannot show. */
  function renderFit(): void {
    const shown = Math.max(0, Math.trunc(active.displays));
    const folder = snapshot.folders.find((entry) => entry.id === snapshot.openFolder);
    const keys = folder ? folder.sounds : pages()[pageNow()]?.keys ?? [];
    let lost = 0;
    for (let index = shown; index < keys.length; index += 1) if (keys[index]) lost += 1;
    if (!shown || !lost) {
      mapFit.hidden = true;
      return;
    }
    const total = keys.filter(Boolean).length;
    const what = folder ? 'folder' : 'page';
    mapFit.hidden = false;
    mapFit.textContent =
      `This deck has ${shown} keys. This ${what} uses ${total}, so ${lost} key${
        lost === 1 ? '' : 's'
      } cannot be reached from this deck. Move ${lost === 1 ? 'it' : 'them'} to a page that fits.`;
  }

  /** Every folder, with its name, its sounds and the key that opens it. */
  function renderFolders(): void {
    const open = snapshot.folders.find((folder) => folder.id === snapshot.openFolder) ?? null;
    const list = snapshot.folders;
    const signature = `${list
      .map((folder) => `${folder.id}:${folder.name}:${folder.sounds.filter(Boolean).length}`)
      .join('|')}#${snapshot.openFolder}`;
    foldersCount.textContent = list.length
      ? `${list.length} folder${list.length === 1 ? '' : 's'}${open ? ` · ${open.name} is open` : ''}`
      : 'no folders yet';
    folderClose.hidden = !open;
    foldersCard.classList.toggle('deckSlotsOff', !snapshot.enabled);
    if (signature === folderSignature) return;
    folderSignature = signature;
    foldersList.textContent = '';
    if (!list.length) {
      foldersList.append(
        element('p', 'hint', 'No folders yet. Make one, and it takes the first free key of this page.'),
      );
      return;
    }
    for (const folder of list) {
      const row = element('div', `deckFolder${folder.id === snapshot.openFolder ? ' deckFolderOpen' : ''}`);
      row.dataset.folder = folder.id;
      const copy = element('div', 'deckFolderCopy');
      const name = element('input', 'deckFolderName');
      name.type = 'text';
      name.value = folder.name;
      name.maxLength = 24;
      name.setAttribute('aria-label', `Name of ${folder.name}`);
      name.addEventListener('change', () => {
        const next = name.value.trim();
        if (next && next !== folder.name) changeFolder({ type: 'rename', id: folder.id, name: next });
      });
      const count = folder.sounds.filter(Boolean).length;
      copy.append(
        name,
        element(
          'small',
          'hint',
          `${count} sound${count === 1 ? '' : 's'}${folder.id === snapshot.openFolder ? ' · open on the deck' : ''}`,
        ),
      );
      const openBtn = element('button', 'btn ghost small', folder.id === snapshot.openFolder ? '⌂ Back' : '📂 Open');
      openBtn.type = 'button';
      openBtn.dataset.folderOpen = folder.id;
      openBtn.addEventListener('click', () => {
        if (folder.id === snapshot.openFolder) changeFolder({ type: 'close' });
        else changeFolder({ type: 'open', id: folder.id });
      });
      const del = element('button', 'btn ghost small deckFolderDelete', '✕ Delete');
      del.type = 'button';
      del.title = 'Delete the folder; its sounds stay in the library';
      del.addEventListener('click', () => {
        changeFolder({ type: 'remove', id: folder.id });
        ctx.toast(`Folder ${folder.name} deleted. Its sounds stay in the library.`);
      });
      row.append(copy, openBtn, del);
      foldersList.append(row);
    }
  }

  function sync(): void {
    const images: { slot: number; data: string }[] = [];
    for (let slot = 0; slot < active.displays; slot += 1) {
      const raw = snapshot.slots[slot] ?? '';
      const barJob = snapshot.nav.find((key) => key.kind === 'key' && key.index === slot)?.job ?? null;
      // A job the user placed by hand draws the same plate as a bar key.
      const job: DeckNavJob | null = barJob ?? (navJobOf(raw) || null);
      const folder = job ? null : folderOf(raw);
      const sound = job || folder ? null : soundFor(raw);
      const playing = sound ? ctx.isPlaying(sound.id) : false;
      // A navigation key and a folder key have their own picture, the same on
      // the deck as on this page.
      const picture = (rotation: 0 | 90 | 180 | 270): string =>
        job
          ? plateImage(NAV_ICONS[job], NAV_LABELS[job], NAV_ACCENT, rotation, active)
          : folder
            ? plateImage('📁', folder.name, FOLDER_ACCENT, rotation, active)
            : keyImage(sound, playing, slot === snapshot.selected, rotation, active);
      const data = picture(active.image.rotation);
      if (!data) continue;
      // The page shows the same picture, playing bar included, but upright.
      const preview = rows.find((row) => row.kind === 'key' && row.index === slot)?.preview;
      const upright = picture(0);
      if (preview && upright && preview.getAttribute('src') !== upright) {
        preview.setAttribute('src', upright);
      }
      if (shown.get(slot) === data) continue;
      shown.set(slot, data);
      images.push({ slot, data });
    }
    if (images.length && snapshot.status === 'connected') void window.api.setDeckImages(images);
    paintTiles();
  }

  function applyState(next: DeckSnapshot): void {
    const wasConnected = snapshot.status === 'connected';
    const nextModel = next.model ?? DEFAULT_MODEL;
    const modelChanged = nextModel.id !== active.id;
    const nextSoundKeys = Math.max(0, Math.trunc(Number(next.soundKeys ?? nextModel.displays)));
    const barChanged = nextSoundKeys !== soundKeysShown;
    soundKeysShown = nextSoundKeys;
    // Where the bar sits can move without the key count changing, when a job is
    // placed by hand or a hand-placed key is emptied, so the bar is watched too.
    const navSig = (next.nav ?? []).map((key) => `${key.kind}${key.index}${key.job}`).join(',');
    snapshot = {
      ...next,
      folders: next.folders ?? [],
      openFolder: next.openFolder ?? '',
      nav: next.nav ?? [],
      soundKeys: nextSoundKeys,
      slots: Array.from({ length: SLOT_CAP }, (_, index) => next.slots[index] ?? ''),
      side: Array.from({ length: 3 }, (_, index) => next.side?.[index] ?? ''),
      encoders: Array.from({ length: 3 }, (_, index) => next.encoders?.[index] ?? ''),
    };
    active = nextModel;
    if (modelChanged || barChanged || navSig !== navShown) {
      shown.clear();
      closeMenu();
      rebuildRows();
      rebuildTiles();
    }
    navShown = navSig;
    if (!wasConnected && snapshot.status === 'connected') shown.clear();
    if (!snapshot.enabled) holds.clear();
    renderStatus();
    renderPages();
    renderNav();
    renderPath();
    renderFit();
    renderFolders();
    renderRows();
    renderUndo();
    sync();
  }

  const muted = { sounds: false, master: false };
  const beforeMute = { sounds: 1, master: 1 };

  function setVolume(target: 'sounds' | 'master', value: number): void {
    const next = Math.min(VOLUME_MAX, Math.max(0, Math.round(value * 100) / 100));
    ctx.setVolume(target, next);
    if (next > 0) muted[target] = false;
  }

  function handleAction(action: DeckAction): void {
    switch (action.type) {
      case 'press': {
        const sound = soundFor(action.soundId);
        if (!sound) {
          ctx.toast('That deck control points at a sound that is gone. Pick another one on the Deck page.', true);
          return;
        }
        holds.press(action.control, sound.id);
        window.setTimeout(sync, 150);
        return;
      }
      case 'release':
        holds.release(action.control);
        return;
      case 'stopAll':
        ctx.stopAll();
        window.setTimeout(sync, 150);
        return;
      case 'select':
        snapshot = { ...snapshot, selected: action.slot };
        renderRows();
        sync();
        return;
      case 'nav':
        pressNav(action.job);
        return;
      case 'folder':
        changeFolder({ type: 'open', id: action.folder });
        return;
      case 'volume':
        setVolume(action.target, ctx.volume(action.target) + action.delta * VOLUME_STEP);
        return;
      case 'mute': {
        const target = action.target;
        if (muted[target]) {
          muted[target] = false;
          setVolume(target, beforeMute[target] || 1);
        } else {
          beforeMute[target] = ctx.volume(target) || 1;
          muted[target] = true;
          setVolume(target, 0);
        }
        return;
      }
    }
  }

  pagePrev.addEventListener('click', () => goPage({ type: 'turn', delta: -1 }));
  pageNext.addEventListener('click', () => goPage({ type: 'turn', delta: 1 }));
  pageAdd.addEventListener('click', () => goPage({ type: 'add' }));
  folderAdd.addEventListener('click', () => {
    const name = folderNameInput.value.trim();
    folderNameInput.value = '';
    changeFolder({ type: 'add', name });
    ctx.toast(name ? `Folder ${name} made.` : 'Folder made. Give it a name on the Deck page.');
  });
  folderClose.addEventListener('click', () => changeFolder({ type: 'close' }));
  pageRemove.addEventListener('click', () => goPage({ type: 'remove', index: pageNow() }));
  pageName.addEventListener('change', () => {
    const name = pageName.value.trim();
    if (name && name !== pages()[pageNow()]?.name) goPage({ type: 'rename', index: pageNow(), name });
  });
  pageChips.addEventListener(
    'wheel',
    (event) => {
      if (pages().length < 2) return;
      event.preventDefault();
      const delta = event.deltaY > 0 || event.deltaX > 0 ? 1 : -1;
      goPage({ type: 'turn', delta });
    },
    { passive: false },
  );

  importBtn.addEventListener('click', () => {
    importBtn.disabled = true;
    void window.api
      .importStreamDockBoard()
      .then((result) => {
        ctx.toast(result.message, !result.ok);
        if (result.missing.length) {
          const names = result.missing.slice(0, 6).join(', ');
          const more = result.missing.length > 6 ? ` and ${result.missing.length - 6} more` : '';
          ctx.toast(`No file on this PC for: ${names}${more}. Those keys stay empty.`, true);
        }
        return window.api.getDeck();
      })
      .then(applyState)
      .catch((error: Error) => ctx.toast(`The board could not be read: ${error.message}`, true))
      .finally(() => {
        importBtn.disabled = false;
      });
  });

  toggle.addEventListener('change', () => {
    void window.api.setDeckEnabled(toggle.checked).then(applyState);
  });
  tryAgain.addEventListener('click', () => {
    void window.api.setDeckEnabled(true).then(applyState);
  });
  reportBtn.addEventListener('click', () => {
    reportBtn.disabled = true;
    void window.api
      .copyDeckReport()
      .then((text) => {
        ctx.toast(
          text
            ? 'Deck report copied. Paste it into your message.'
            : 'The deck report is empty. Switch the deck on and try again.',
          !text,
        );
      })
      .catch((error: Error) => ctx.toast(`Could not copy the deck report: ${error.message}`, true))
      .finally(() => {
        reportBtn.disabled = false;
      });
  });
  // ------------------------------------------------------------- undo line
  // A change a user regrets leaves a short line at the bottom of the window for
  // eight seconds, with Undo. The page makes room for it, so it never covers a
  // key. Ctrl+Z works at any time, and Escape closes the line without undoing.
  const undoBar = element('div', 'deckUndoBar');
  undoBar.setAttribute('role', 'status');
  undoBar.setAttribute('aria-live', 'polite');
  undoBar.hidden = true;
  const undoText = element('span', 'deckUndoText');
  const undoGo = element('button', 'btn ghost small deckUndoGo', 'Undo');
  undoGo.type = 'button';
  const redoGo = element('button', 'btn ghost small deckUndoGo', 'Redo');
  redoGo.type = 'button';
  const undoClose = element('button', 'deckUndoClose', '✕');
  undoClose.type = 'button';
  undoClose.setAttribute('aria-label', 'Close');
  undoBar.append(undoText, undoGo, redoGo, undoClose);
  root.append(undoBar);
  let undoHide = 0;
  let undoSeq = 0;

  function hideUndo(): void {
    if (undoHide) window.clearTimeout(undoHide);
    undoHide = 0;
    undoBar.hidden = true;
    root.classList.remove('deckUndoOpen');
  }

  function showUndo(text: string, canUndo: boolean, canRedo: boolean): void {
    undoText.textContent = text;
    undoGo.hidden = !canUndo;
    redoGo.hidden = !canRedo;
    undoBar.hidden = false;
    root.classList.add('deckUndoOpen');
    if (undoHide) window.clearTimeout(undoHide);
    undoHide = window.setTimeout(hideUndo, UNDO_LINE_MS);
  }

  /** The line follows the undo list: a change, an undo or a redo. */
  function renderUndo(): void {
    const last = snapshot.last;
    if (!last || last.seq === undoSeq) return;
    undoSeq = last.seq;
    if (last.kind === 'change') showUndo(`${last.label} · Undo`, true, false);
    else if (last.kind === 'undo') showUndo(`Undone: ${last.label}`, false, true);
    else showUndo(`Redone: ${last.label}`, true, false);
  }

  undoGo.addEventListener('click', () => {
    void window.api.undoDeck().then(applyState);
  });
  redoGo.addEventListener('click', () => {
    void window.api.redoDeck().then(applyState);
  });
  undoClose.addEventListener('click', hideUndo);

  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !undoBar.hidden) {
      // Escape closes the line and leaves the board alone.
      hideUndo();
      return;
    }
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
    if (event.key.toLowerCase() !== 'z') return;
    const view = document.getElementById('deckView');
    if (view && view.hidden) return;
    const target = event.target as HTMLElement | null;
    const tag = target?.tagName?.toLowerCase() ?? '';
    // A name field keeps its own undo.
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) return;
    event.preventDefault();
    if (event.shiftKey) void window.api.redoDeck().then(applyState);
    else void window.api.undoDeck().then(applyState);
  });

  window.api.onDeckState((next) => applyState(next));
  window.api.onDeckAction((action) => handleAction(action));

  rebuildRows();
  rebuildTiles();
  void window.api.getDeck().then(applyState);

  renderStatus();
  renderPages();
  renderNav();
  renderFolders();
  renderRows();

  return {
    render(): void {
      renderStatus();
      renderPages();
      renderNav();
      renderPath();
      renderFit();
      renderFolders();
      renderRows();
      sync();
    },
    sync,
    applyState,
  };
}
