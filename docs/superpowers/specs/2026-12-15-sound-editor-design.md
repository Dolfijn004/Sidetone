# Sound editor: waveform control, local preview and safe editing

Date: 2026-12-15

## Intent

The sound editor (`src/renderer-editor.ts`) already changes everything a pad does, but
editing a clip still feels blind. Trimming is done with two sliders under a static
waveform, every change is saved at once with no way back, and the only way to hear a
change is to press **Test locally**. This project makes the editor faster and safer to
use without changing the library format.

## Goals

1. **Local preview** — hear the pad in the headphones only, with Space/Play, a moving
   playhead, a short automatic preview after a control changes, and an A/B button that
   compares the pad with how it sounded when the editor opened.
2. **Waveform as control** — drag the trim edges and fade points directly on the wave,
   click the wave to hear from that point, and zoom with `−`, `+`, `Fit` and a thin
   overview strip for panning. The existing sliders stay and stay in sync.
3. **Safe editing** — undo/redo for the open editor session, reset the sound settings of
   a pad to the defaults, and copy/paste sound settings between pads in the editor.
4. Keep storage identical: no new `Sound` or `Settings` fields, no library, pack, profile
   or deck version change.
5. Cover the new logic with unit tests and release everything as one new version.

## Non-goals

- Measuring loudness over the trimmed part instead of the whole file (direction 4).
- Pitch without speed, reverse playback, or a start delay.
- Undo that lives across editor sessions, across pads, or in the main process.
- Copying settings to several selected pads at once.
- A clipboard that survives an app restart.
- Destructive editing (permanent crop, export of the trimmed clip).
- Changing pad playback, the deck, recording, imports or profiles.

## Constraints

- TypeScript strict; renderer and main are compiled by `tsc` with no bundler and no new
  dependencies. `noUnusedLocals` and `noUnusedParameters` are on.
- All preview audio goes to the monitor output only (`previewBus`), never to the board.
- `renderer-editor.ts` and `renderer-library.ts` already import each other; new pure
  modules must not import either of them.
- Tests build first (`npm test`) and load modules from `dist/`; pure modules and the
  audio engine can be tested under `node:test` with the existing fake DOM helpers.
- All UI strings are English, in the existing plain style.
- The release workflow requires `release-notes/v<version>.md` with the source line and a
  version bump in `package.json` and `package-lock.json`.

## Approaches

### Preview

- **Reuse `engine.play(sound, 'monitor')` + `engine.stop(sound.id)`.** Smallest change,
  but it cannot start from a point, cannot report a playhead position, and stopping it
  would also stop a copy of the same sound playing on the board or deck.
- **Dedicated preview channel in `AudioEngine` (chosen).** `preview()`, `stopPreview()`,
  `previewFraction()` and `isPreviewing`; one preview at a time, kept apart from the pad
  `voices` map. `stopAll()` also stops the preview. The playback code for fades, speed,
  trim, volume and normalization is shared with pad playback so previews sound the same.

### Waveform and zoom

- **Sliders only (status quo).** No change.
- **Drag handles on the wave, no zoom.** Small, but long tracks from Link/Spotify imports
  cannot be trimmed precisely.
- **Drag handles + zoom with per-view waveform peaks (chosen).** The decoded buffer is
  kept for the open editor, and the visible range is re-bucketed on zoom or pan. A thin
  overview strip under the wave shows the whole file and the visible window.
- **One fixed high-resolution peak array.** Rejected: either too coarse at deep zoom on
  long files or a large fixed memory cost for every sound.

### Undo, reset and copy

- **Undo per editor session in the renderer (chosen).** A snapshot stack of the editor's
  fields lives beside the editor, starts when a sound is opened and is cleared on close.
  No IPC, no storage, no interaction with delete/import/profile/deck undo.
- **Library-wide undo in the main process.** More power, but must handle pads deleted or
  changed by imports, profile restores and the deck; not worth the risk for this change.
- **Copy/paste inside the editor only (chosen).** Always undoable; no new context-menu
  paths outside the undo stack. Bulk apply to selected pads is left for later.

## Design

### 1. Preview channel (`src/audio.ts`, `src/editor-preview.ts`, editor UI)

`AudioEngine` gains:

```ts
preview(
  sound: Sound,
  options?: { from?: number; maxSeconds?: number; loop?: boolean },
): Promise<boolean>;
stopPreview(): void;
isPreviewing(): boolean;
previewFraction(): number | null; // 0..1 of the file, or null when not previewing
```

- `from` is a fraction of the file. It is clamped to the trimmed range. The buffer is
  loaded on the monitor context and connected to `previewBus` only.
- The preview uses the pad's own settings: trim, speed, volume, normalize and fades.
  Starting in the middle skips the part of the fade-in that is already past; the fade-out
  still lands at the trim end. Loop uses the trim range as loop points, like the pad.
- `maxSeconds` caps wall-clock play time and stops the source after that. Automatic
  previews use it; an explicit Play does not (unless the pad loops, it plays once to the
  trim end and stops).
- One preview at a time. A new `preview()` stops the old source with the short stop fade.
  A token makes sure the old source's `onended` cannot clear the new preview.
- Preview voices are not in the pad `voices` map, so the playing count and deck state do
  not change. `stopAll()` and `forget(id)` also stop a matching preview.
- `previewFraction()` returns the source position divided by the buffer duration. For a
  loop it wraps inside the trim range. It becomes `null` when the source ends.

Editor state (`src/editor-preview.ts` for the pure parts):

- `previewSound(sound, before)`: when A/B is set to "Before", returns a copy of the sound
  with the baseline sound settings and the same `id` and `file`, so buffers stay cached.
- `autoPreviewRange(sound, field)` returns `{ from, maxSeconds }` for the field that
  changed. Rules (fractions of the file, wall seconds):
  - `trimStart`: from the new trim start, at most 4 s.
  - `trimEnd`: from the last 2.5 s (in playback time) before the trim end, at most 4 s.
  - `fadeIn`: from the trim start, at most `fadeIn/1000 + 0.5` s, rounded to at least 1.5 s
    and capped by the play length (max 4.5 s).
  - `fadeOut`: start early enough to hear the fade (`fadeOut/1000 + 0.3` s before the end,
    at least 2.5 s), at most 4.5 s.
  - `volume`, `speed`, `normalize`, `start`: from the trim start, at most 4 s.
- Automatic previews always play one pass (`loop: false`) so they end on their own.
- When **Match loudness** is ticked on a clip with no loudness measurement yet, the
  automatic preview waits for `measureLoudness()` to finish and then starts with the real
  loudness gain. If the measurement yields no value, the preview uses the same peak
  fallback as pad playback.
- "Hear changes" is a checkbox in the editor, on by default for each opened editor. It
  turns automatic previews off; Play, Space, clicking the wave, and A/B still work.
- Triggers: range sliders and waveform handle drags preview on release (`change` event or
  `pointerup`), never while dragging. Checkboxes and selects listed above preview on
  change. Name, emoji, color, collection, hotkey, output, playback mode and loop/toggle do
  not auto-preview.
- Debounce automatic previews by about 180 ms so quick changes restart one preview.

Editor controls and keys:

- Footer: `▶ Play` (plays the trimmed clip from its start) and `■ Stop` (stops the
  preview and any playing copy of this sound). Old "Test locally" and "Stop" are folded
  into these two buttons. Tooltips say the preview is headphones only.
- Space while the editor is open and no hotkey is being recorded toggles the preview. It
  is ignored in text fields, selects and checkboxes so those keep their native Space
  behavior; on buttons Space previews instead of activating the button (Enter still
  activates buttons).
- Clicking the wave outside a handle starts a preview from that fraction, clamped to the
  trimmed range, with the pad's loop setting. That clicked point applies to that preview
  only: after it ends or stops, Play and Space start from the trim start again. The
  clicked point is remembered only as the zoom anchor.
- While previewing, a vertical playhead moves across the waveform within the visible
  zoom window, redrawn on animation frames. It disappears when playback ends or stops.
- A/B: baseline sound settings are captured when a sound is opened in the editor. The
  button reads `A/B: Now` (normal) or `A/B: Before`, and is disabled while the current
  sound settings equal the baseline. Toggling switches the version the preview plays and
  starts a short preview of that version. Undoing back to the baseline disables it and
  resets it to "Now". Changes always edit the current sound.
- Closing or switching the editor stops the preview and cancels pending timers/requests.

### 2. Waveform interaction and zoom (`src/editor-wave.ts`, editor UI, styles)

View state (module level, not saved, reset when the editor opens or closes):

- `waveView = { start: 0, end: 1 }` fractions of the file shown on the wave.
- `focusFraction`: last clicked or dragged point; cleared on pan. Used as the zoom anchor.
- Pure helpers in `src/editor-wave.ts`: zoom in/out around an anchor (factor 2, minimum
  view span 1/32, clamped to `[0, 1]`), pan clamping, fraction ↔ x mapping, and
  `peaksForRange(channel, start, end, buckets)`.

Waveform drawing:

- `drawWave(canvas, sound)` keeps its name and reads the module view and the preview's
  playhead. The existing resize listener calls `redrawEditorWave()` instead, which draws
  the wave and overview again.
- Full view uses the existing 900-bucket `peaks` map. Zoomed views compute peaks for the
  visible range from the decoded monitor buffer, kept for the open editor and released on
  close; the last view peaks are cached for redraws and resizes.
- Trim edges, fade lines, IN/OUT marks, outside-trim dimming and the pad colour keep the
  current look. In zoom, all x positions come from the view mapping; the trimmed region
  may extend past the canvas and is clipped naturally.
- Playhead: 2 px light line at the preview fraction when it is inside the view.

Handles and gestures (pointer events, pointer capture, `touch-action: pan-y`):

- Fade-in and fade-out handles are small circles at the top of the wave where each fade
  ends. A double-click on a handle resets it (trim start 0, trim end 1, fade 0).
- Hit test order: fade handle near the top first, then trim edge (about 9 px), else click.
  When a fade is 0 its handle sits on the trim edge at the top; grabbing the vertical line
  lower down still moves the trim edge.
- Dragging a trim handle sets `trimStart`/`trimEnd` with the same limits as the sliders
  (0.01 minimum gap) and rounds to 0.001 like the sliders. Dragging a fade handle sets
  `fadeIn`/`fadeOut` from 0 to 3000 ms in 25 ms steps, using the width of the trimmed
  region in the current view. Sliders, outputs, "plays/full" meta, the pad duration and
  the grid stay in sync. Cursor feedback: `col-resize` near trim edges, `ew-resize` on
  fade handles, `pointer` over the wave.
- A click (pointerdown without handle hit) starts a preview from that point. A handle
  drag ends with one automatic preview when "Hear changes" is on.
- The sliders below the wave remain the keyboard and exact-value path. Canvas gets an
  `aria-label` describing drag and click. No tab stop is added to the canvas.

Zoom controls under the wave:

- Row with `−`, `+`, `Fit`, a zoom readout (`1×`, `2×`, … up to `32×`) and the visible
  time range (or "Full file"). Zoom anchors on the preview playhead if present, else
  `focusFraction`, else the view centre. Panning clears `focusFraction`.
- Overview strip: a thin canvas under the wave drawing the whole file from the `peaks`
  map, a dim marker for the trimmed region, and a window for the visible range. Pressing
  and dragging on it centres, then moves the window; it is clamped to the file. Updates
  the wave asynchronously if zoomed peaks still need computing.

### 3. Safe editing (`src/editor-history.ts`, editor UI, keys)

Editor fields snapshot:

```ts
type EditorFields = {
  name: string; emoji: string; color: string; scene: string; hotkey: string;
  volume: number; speed: number; trimStart: number; trimEnd: number;
  fadeIn: number; fadeOut: number; normalize: boolean; loop: boolean;
  toggle: boolean; playback: PlaybackMode; output: SoundOutput;
};
```

- `editorFields(sound)` / `applyEditorFields(sound, fields)` copy only these fields.
  `lufs`, `peak`, `plays`, `favorite`, `order`, `duration`, `file`, `id`, and metadata stay
  untouched.
- History: `createHistory(fields)`, `record(history, next, { key, label, at })`,
  `undo(history, current)`, `redo(history, current)`, plus small label/count helpers.
  Past and future stacks hold snapshots; max 50 past entries.
- Coalescing: consecutive records with the same `key` within 1200 ms update the current
  entry instead of pushing a new step. This makes a slider drag, handle drag, colour pick
  or typing burst one step. A change that equals the current snapshot is ignored.
- Undo/redo apply the snapshot to the sound, `save()`, and refresh the editor, grid,
  collections, pad duration and loudness text. Preview stops. History clears when the
  editor closes or opens another sound.
- Hotkeys taken from another pad are part of the step. Assigning a hotkey in the editor
  keeps the current app behavior (`assignHotkey` clears the same hotkey on any other
  sound). The step also stores those other sounds' old hotkeys: undo puts them back and
  redo clears them again. Other pads are refreshed and saved through the normal save
  path. Clearing a hotkey inside the editor needs no extra data.
- Header gets `↶` and `↷` buttons before the saved mark, disabled when empty; titles name
  the step (`Undo: Volume`). Ctrl+Z and Ctrl+Shift+Z (and Ctrl+Y as redo) work while the
  editor is open except while recording a hotkey or typing in a text field (native text
  undo stays).
- Every editor change records a step: text/colour pause-coalesced, selects/checkboxes
  one step, hotkey set/clear (including via `assignHotkey`), reset and paste one step.
  Hotkey restoration uses the normal save path so global hotkeys are registered again.
- An external change to a sound while its editor is open is not expected; if one arrives,
  the next edit records on top of the history's current snapshot.

Reset:

- `DEFAULT_SOUND_SETTINGS = { volume: 1, speed: 1, trimStart: 0, trimEnd: 1, fadeIn: 0,
  fadeOut: 0, normalize: false, loop: false, toggle: false, playback: 'overlap',
  output: 'both' }`.
- Sound card action row: `Copy settings`, `Paste settings`, `Reset sound settings` (small
  ghost buttons). Reset applies `DEFAULT_SOUND_SETTINGS` as one undo step, stops the
  preview, saves and refreshes; disabled when already at defaults. Name, emoji, colour,
  collection and hotkey stay. No confirmation, because undo is one click away.

Copy and paste:

- Clipboard = `SoundSettings` (the 11 reset fields) in module memory for the app session.
  Copy stores `soundSettings(sound)` and confirms with a toast. Paste is disabled until
  something is copied; it applies the stored settings as one undo step, saves, refreshes
  and stops the preview. Loudness measurements stay per file. A copy from the same pad is
  harmless.

UI and CSS:

- Wave card: canvas, zoom row, overview strip, trim sliders.
- Footer: delete + hint, right side: Hear changes checkbox, A/B, Play, Stop, Done. Footer
  can wrap on narrow windows.
- Header undo/redo buttons. Sound card action row. Editor card/head layout and existing
  responsive breakpoints stay; new controls use the existing tokens and button styles.

## Storage

No stored format changes. `Sound`, `Library`, `Settings`, packs, profiles and `deck.json`
keep their fields and versions. Zoom, preview, A/B, history and clipboard live only in
memory in the renderer.

## Testing

New unit tests under `tests/`, loading from `dist/`:

- `editor-history.test.mjs`: fields copy leaves measurements/plays alone; record equals
  current is ignored; coalescing by key and time; new step after time or key change; undo
  and redo order; future cleared on new change; 50-step limit; labels; reset defaults and
  default detection; sound settings copy/paste excludes identity fields and is not shared
  by reference; displaced hotkeys are restored on undo and cleared again on redo.
- `editor-wave.test.mjs`: zoom in/out anchors and clamps, minimum span, max 32×, fit,
  pan clamp, x ↔ fraction mapping, peaks bucketing (max per bucket, start/end handling,
  empty range).
- `editor-preview.test.mjs`: auto-preview ranges for each field (trim start/end, fade in,
  fade out, volume/speed/normalize/start), clamps (short clips, fade longer than clip),
  max seconds bounds; A/B preview sound swaps only sound settings, keeps id/file; the
  normalize helper reports when a measurement is still needed before previewing.
- `audio.test.mjs` additions: with a fake Web Audio context, `preview()` connects to the
  monitor preview bus only, honours trim bounds, `from`, `loop`, `maxSeconds` and volume;
  `previewFraction()` moves with time, wraps for a loop and is null when stopped/ended;
  `stopPreview()` fades and clears state; a second preview replaces the first; `stopAll()`
  stops the preview; preview voices never enter the pad `voices` map.

Then run `npm run typecheck`, `npm test`, `npm run license:check`.

## Delivery

Three commits on a feature branch (preview, waveform + zoom, safe editing), tests and
typecheck after each step, then merge to `main`. Release as version 1.0.20: bump
`package.json` and `package-lock.json`, add `release-notes/v1.0.20.md` with the source
line, push `main`, and check that the release workflow succeeds, the release is latest,
all seven assets exist and both feeds read 1.0.20.

## Left to the builder

Exact CSS values, handle sizes, animation timing, helper and CSS class names, the order
inside the action row, and wording of tooltips beyond the labels named above.
