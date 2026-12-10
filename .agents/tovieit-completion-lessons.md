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
