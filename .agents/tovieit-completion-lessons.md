# Lessons from completed work

## electron-builder deb/rpm on a fresh Linux host

Verified in the 1.0.8 packages round (`feat/linux-packages`). Three builds in a row stopped
on three separate causes, each with its own error:

1. `Please specify project homepage` — the FPM targets need `homepage` in `package.json`.
2. `Please specify author 'email'` — `deb.maintainer` does not count for the rpm; set
   `rpm.maintainer` too.
3. `Need executable 'ar' to convert dir to deb` — a lean Debian/Ubuntu container has no
   `binutils` (and `xz-utils` for the payload).

A fourth trap: `makepkg` as a non-root build user stops with `Could not resolve all
dependencies`. Pack prebuilt files with `makepkg -f --nodeps`; the depends list still
reaches pacman at install time.

Check the host for `rpm fakeroot binutils xz-utils` and the metadata for `homepage`,
`deb.maintainer` and `rpm.maintainer` before the first build, not after the third error.

## A renderer list that is partly empty: look in a real DOM first

2026-12-12, deck slot menus (`fix/deck-slot-choices`). A tester saw a sound menu only
on six keys and an empty one above. The rows came from the detected model (correct), but
`renderRows` in `src/deck.ts` filled a picker only when the library changed or the slot's
own sound was missing from it, so every row built after a model change and every free
slot stayed empty. The six that worked were the rows that already had a sound.

`npm test` runs on Linux CI without a display, so an Electron test cannot live in
`tests/`. What worked: a small probe page in the system temp folder in a hidden
`BrowserWindow` (electron from `node_modules`) to see the bug, then a `node:test` that
sets `globalThis.document` and `globalThis.window` and does
`await import('../dist/renderer/deck.js')` with a compact DOM stub (canvas `getContext`
returns null). Check the row count and the option count per row in one assertion before
and after the fix.

## The same checks on Linux from a PC without Docker

2026-12-12, deck slot fix (`fix/deck-slot-choices`). This PC has no Docker and no WSL; the
Ubuntu 24.04 container ran on the VPS over SSH (`/tmp/sidetone-linux`, image from
`tests/containers/Dockerfile.ubuntu`). Three traps: 1) `node --test tests` fails on Node 22
with `Cannot find module '/src/tests'`; use `node --test tests/*.test.mjs`. 2) `npm ci`
stops at `Class extends value undefined` when a Node 22 tarball is unpacked over the
image's Node 20 install; remove `/usr/local/lib/node_modules` and
`/usr/local/bin/node`, `npm` and `npx` first. 3) On Node 20 the three tests that
`await import('../dist/renderer/*.js')` fail without ESM detection; they pass on Node 22.
Run the renderer probes with `Xvfb :99` and `electron --no-sandbox --disable-gpu`.

## Count subagents against the account limit, not the request

2026-12-14, deck research fleet (`feat/deck-editor-polish`). Twenty subagents were
asked for on one topic; five ran in the first turn and fifteen more in this one, in
three waves of five. Waves A and B ran five each. The fifth slot of wave C was refused:
"this account already has 10 subagents running across its chats, the most allowed. Do
not retry this spawn." Fourteen ran, and the lead answered question 15 itself.

The cap is account-wide and shared with other chats, and a refused slot cannot be
retried. Next time: size the fleet to the cap before promising a number, run waves of
at most five, and write in the plan which slots the lead answers itself. Report "ran"
as the number of surviving agents, with the refused slot named, never as the requested
number. Evidence: `workers.md` row 15, PR #14.

## See the real main process with a temp profile

2026-12-14, deck undo (`feat/deck-undo`). The page can be checked with a fake `window.api`,
but that proves nothing about the main process, the IPC or the file. The app already reads
`SIDETONE_USER_DATA`, so a live check can run the real app on a throwaway profile: write a
`deck.json` there, start `electron . --remote-debugging-port=…` with that variable, click
the real buttons through CDP, and read the file back afterwards. That is how the undo was
seen to write the whole board again, not just how the line looked.

Next time a change touches the main process and the window, do this instead of a fake-api
harness: it is the same amount of work and it is evidence for both halves. Evidence:
`docs/deck/deck-undo-line.jpg`, `docs/deck/deck-undo-done.jpg`, PR #15.

## Reload the window before you measure a stylesheet

2026-12-14, deck Lumen look (`feat/deck-lumen`). A CDP probe reported exactly the same
scroll and block heights twice in a row after a CSS rebuild. The app had started before
the build, so the window still held the old stylesheet: identical numbers after a style
edit mean the page was never reloaded, not that the edit did nothing. The cycle was lost.

Next time a probe measures layout or look, send `Emulation.setDeviceMetricsOverride` and
`Page.reload { ignoreCache: true }` first, then set the size and wait, and treat unchanged
numbers as proof of a stale window. Restart the app with a fresh temp profile only when the
data changed, not the stylesheet. Evidence: PR #16 fit check (771 px before the reload,
647 px after it).
