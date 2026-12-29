# Publish a release

Sidetone is licensed under the GNU GPL, version 3. Every public build must come with the
matching source. Run these steps in order.

## Which command does what

| Command | What it does |
| --- | --- |
| `npm run license:check` | Checks the license and notice text, and that one valid version is in `package.json`, `package-lock.json` and `src/index.html`. |
| `npm run release:check` | Adds the clean tree and release note checks, and the tag and origin checks when the tag exists. With `--main-push`, skips them when the version is already tagged. |
| `npm run dist` | Local installer, `Sidetone-Setup-<version>-local.exe`. Runs `license:check`. No tag is needed. |
| `npm run dist:release` | Release installer. Runs `release:check`. |
| `npm run dist:linux` | The AppImage, the `.deb` and the `.rpm` in `release/`. |
| `npm run dist:linux:dir` | Only `release/linux-unpacked`, the input for the Arch package. |
| `npm run package:arch` | The Arch package, `release/sidetone-<version>-1-x86_64.pkg.tar.zst`. Needs Arch and `base-devel`. |

The Linux files need `rpm`, `fakeroot`, `binutils` and `xz-utils` on the build host (`sudo
apt install rpm fakeroot binutils xz-utils`). `ar` from `binutils` is missing from a lean
container, and fpm stops without it. The Arch package builds in a container when the host is not Arch:
`docker run --rm -v "$PWD:/src" -v "$PWD/release:/out" archlinux:latest bash
/src/packaging/arch/build-in-container.sh`.

## Before the tag

1. Finish the code. `npm run typecheck` and `npm test` must pass.
2. Raise `version` in `package.json`, in the two `version` fields of `package-lock.json`,
   and in every `appVersion` label in `src/index.html`. The version is `X.Y.Z` with no `v`.
3. Write `release-notes/v<version>.md`. It must include this exact line, with the real tag:

   ```
   Source: https://github.com/Dolfijn004/Sidetone/tree/v<version>
   ```

   The build copies every `.md` file in `release-notes/` into the app, so the **What's new**
   window shows these notes. Keep the same Markdown layout.

4. Run `npm run license:check`. Every line must show `ok`.
5. Commit and push `main`.

## Merge and publish

6. Merge the pull request. A push to `main` runs the **prepare** job. It reads the version
   in `package.json`. When that version has no release yet, it makes the tag `v<version>`
   on the merged commit and creates the release with the notes. If the tag already exists,
   `prepare` checks that it points at the same commit and stops with a clear error when it
   does not. Then the three **Build** jobs (`Windows`, `Linux`, `Arch`) build the files and
   run their install tests. Each job checks that its own files exist and that its update
   feed (`latest.yml` or `latest-linux.yml`) names this version before it uploads. A final
   **Check the release files** job then checks that all seven files are on the release with
   this version, so a partial release turns red. When the version is already out, `prepare`
   stops and says so. Bump the version in every pull request that changes the app.
7. You can still tag by hand:

   ```
   git tag v<version>
   git push origin v<version>
   ```

   The same job publishes that tag. Run `npm run release:check` first to catch a dirty
   tree or a missing notes file.
8. Run `npm run dist:release` only if you want the installer on this computer. The
   workflow builds the same file, so a release does not need this step.

## Publish

9. Wait for the **Build** jobs to finish. They upload `Sidetone-Setup-<version>.exe`,
   `latest.yml`, `Sidetone-<version>.deb`, `Sidetone-<version>.rpm`,
   `Sidetone-<version>.AppImage`, `latest-linux.yml` and
   `sidetone-<version>-1-x86_64.pkg.tar.zst` to the release. The final **Check the release
   files** job then checks all seven files. If any file is missing, that job turns red and
   names the file.
10. Open the public release page. Check that all seven files are there, that the notes show
    the source link, and that the tag page
    `https://github.com/Dolfijn004/Sidetone/tree/v<version>` gives the code that made
    this build.

## GitHub checks

`.github/workflows/release-checks.yml` runs on every pull request and on every push to
`main`. It installs, type checks, builds, tests, and runs `npm run license:check`. A push to
`main` also runs `npm run release:check -- --main-push` before **prepare** makes the tag or
the release. When `package.json` names a version that is already tagged, the push is not a
release and those release checks are skipped. When the version is new, the tag checks wait,
because the tag does not exist yet.

Before a file goes to a release, the Linux build installs and starts the `.deb` in an
Ubuntu container and the `.rpm` in a Fedora container. The Arch build does the same with
its package. On Windows, the build installs the Setup exe with `/S` on the clean runner
and starts the app. A missing command, desktop entry, icon, window or wrong version
turns the job red, and the file is not added to the release. The four Linux cases run at
the same time, so the job waits for the slowest one. The run page shows one row per case
with the window class it read, and the last lines of a case that failed. The log artifact
holds the logs only, so it stays small. The Linux check also reads
`WM_CLASS` of the running window and compares it with `StartupWMClass` in the entry of the
installed package, and of the AppImage, before and after its in-app update. For the update,
the job downloads the AppImage of the last release, starts it, and points its feed at the new
build, so the class is read from the window of the updated file.

A pull request runs the same Windows check on the local Setup exe. The package
containers run only on the release path and in a manual run.

The installed deb, the installed rpm and the AppImage are read and compared with
`docs/linux-test-results.md`. `tests/containers/desktop-entry-check.sh` compares `Name`, `Categories`,
and `StartupWMClass`. `tests/containers/appimage-check.sh` unpacks the AppImage and also checks
that `.DirIcon` and `sidetone.png` link to the icon file. Both print what they read, and a
difference turns the build red before the file goes to the release.

A push of a `v*` tag also runs `npm run release:check`. So a tag with a dirty tree, a
missing tag on `origin`, or notes without the source line turns red.

The **prepare** job runs on a push to `main` and on a `v*` tag. It makes the tag when it
is missing and creates the release with the notes. The three **Build** jobs then upload
their files. They use the workflow's own token, so you do not need a secret. Do not upload
the files by hand.

## Try the release build without publishing

1. Open the repository, then **Actions** → **Release checks** → **Run workflow**.
2. Choose `main` and start the run. A manual run makes no tag and no release.
3. The Windows, Linux and Arch builds run, and each install test runs too. The
   **Upload …** steps are skipped, so nothing reaches a release.
4. The dry run also passes when the version tag is missing or not on the newest
   commit, because the build is not published. The clean tree and the release
   notes checks still apply.

## Rules

- Never publish a build from a dirty tree. The tag and the installer must come from one
  commit.
- Do not publish a `npm run dist` build. It skips the tag and notes checks; it is for local
  testing only.
- Never rename a `-local` file to the release name. Build again with `npm run dist:release`.
- Never add a limit that the GPL does not allow, such as "no forks" or "no commercial
  use". You can still ask people not to use the Sidetone name for their own build.
- Keep the source download free and public. Do not delete old tags while an old installer
  is still offered.
- Keep yt-dlp and ffmpeg as runtime downloads. If you ever pack ffmpeg into the installer,
  ship its license and source offer too.
