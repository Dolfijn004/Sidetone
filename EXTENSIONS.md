# Sidetone extensions

This is the extension contract for step 1. It fixes the format and the skeleton.
There is no extension host, extensions page, download flow or install flow yet.
Sidetone's normal soundboard behavior is unchanged.

Only first-party extensions come first. Third-party extensions need a sandbox
and come later. `GekkeTovie/sidetone-camera-fx` is private and must not be in
the public index until the repository and its release are public.

The types and validators are in `src/shared/extensions.ts`. That file and this
document describe the same format. Invalid JSON is rejected, and unknown fields
are not allowed.

## Extension file

`sidetone-extension.json` sits in the root of the extension repository and in
the root of the release zip.

| Field | Format |
| --- | --- |
| `id` | Lowercase letters, digits and single hyphens, for example `sidetone-camera-fx`. At most 64 characters. |
| `name` | Non-empty text, at most 80 characters. |
| `version` | Semver, for example `0.1.0`. |
| `description` | Non-empty text, at most 500 characters. |
| `icon` | Relative path to a `.png` file, for example `icon.png`. |
| `entry` | Relative path to a `.mjs` or `.js` file, for example `main.mjs`. |
| `permissions` | List of permission objects. May be empty. |
| `triggers` | List of signal types. May be empty. The only known type now is `sound.play`. |
| `sounds` | `"any"` or a list of sound ids. |
| `settings` | JSON Schema object for the simple settings form. `type` must be `object`. |

A permission is an object with a `name` and a `reason`:

```json
[
  { "name": "obs", "reason": "Connects to OBS to run the action you chose." },
  { "name": "local-overlay", "reason": "Starts a local server for the overlay in OBS." }
]
```

The known permission names are `obs` and `local-overlay`. The app shows each
permission in plain words and the user can refuse it. A permission name can be
used only once. New permission names, triggers and error codes are added to
`src/shared/extensions.ts` and this document together.

Example extension file:

```json
{
  "id": "sidetone-camera-fx",
  "name": "Camera FX",
  "version": "0.1.0",
  "description": "Runs an OBS action when a sound plays.",
  "icon": "icon.png",
  "entry": "main.mjs",
  "permissions": [
    { "name": "obs", "reason": "Connects to OBS to run the action you chose." }
  ],
  "triggers": ["sound.play"],
  "sounds": "any",
  "settings": {
    "type": "object",
    "properties": { "scene": { "type": "string", "title": "Scene" } },
    "required": ["scene"],
    "additionalProperties": false
  }
}
```

## Index

`extensions/index.json` lives in the Sidetone repository on `main`. Later the app
reads the raw file from `main`. The production index starts empty:

```json
{ "schemaVersion": 1, "extensions": [] }
```

Each extension in the list has these fields:

| Field | Format |
| --- | --- |
| `id` | The extension id. Unique in the index. |
| `name` | The extension name. |
| `description` | The extension description. |
| `repo` | GitHub repository as `owner/repo`. |
| `releaseTag` | Release tag for the version in the extension file, for example `v0.1.0`. |
| `asset` | Release zip file name, for example `sidetone-camera-fx-0.1.0.zip`. |
| `sha256` | SHA-256 of the exact zip bytes: 64 lowercase hex characters. |

Example entry:

```json
{
  "id": "sidetone-camera-fx",
  "name": "Camera FX",
  "description": "Runs an OBS action when a sound plays.",
  "repo": "GekkeTovie/sidetone-camera-fx",
  "releaseTag": "v0.1.0",
  "asset": "sidetone-camera-fx-0.1.0.zip",
  "sha256": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
}
```

Do not add an entry for a private repository to the public index.

## Release

A release has a zip asset and a checksum file next to it:

- `sidetone-camera-fx-0.1.0.zip`
- `sidetone-camera-fx-0.1.0.zip.sha256`

Use the zip name `<id>-<version>.zip`. The checksum file has one line in the
standard `sha256sum` form: the 64 lowercase hex hash, two spaces, and the zip
file name. The hash is the SHA-256 of the exact zip bytes and is also the
`sha256` value in the index.

The zip root holds `sidetone-extension.json`, the entry, the icon and the
extension assets. It has no enclosing folder. A license file is optional for
now. Release notes and the release tag use the same version as the extension
file (`0.1.0` and tag `v0.1.0`).

## Sound play signal

```json
{
  "type": "sound.play",
  "soundId": "abc123",
  "name": "Flashbang",
  "tags": ["meme"],
  "volume": 0.8,
  "source": "deck",
  "timestamp": 1766172000000
}
```

- `type` is `sound.play`.
- `soundId`, `name` and `tags` describe the sound that played.
- `volume` is a number from 0 to 1.
- `source` is one of `deck`, `hotkey`, `ui`, `preview`.
- `timestamp` is a whole number of milliseconds since the Unix epoch.

## Status

The UI shows one of these labels. The app stores and checks the machine value.

| UI label | Machine value |
| --- | --- |
| Off | `off` |
| Ready | `ready` |
| Needs setup | `needs_setup` |
| Error | `error` |

## Error object

```json
{ "state": "error", "code": "OBS_NOT_CONNECTED", "message": "...", "recoverable": true }
```

`state` is always `error`. `message` is a non-empty string. `recoverable` is a
boolean. The first extension error codes are:

- `OBS_NOT_CONNECTED`
- `OBS_AUTH_FAILED`
- `OVERLAY_PORT_IN_USE`
- `INVALID_CONFIG`
- `ASSET_MISSING`

The core uses these codes for the index, install and host:

- `INDEX_UNAVAILABLE`
- `EXTENSION_NOT_FOUND`
- `DOWNLOAD_FAILED`
- `HASH_MISMATCH`
- `INVALID_PACKAGE`
- `INSTALL_FAILED`
- `LOAD_FAILED`

## Host API

When an extension is on, the host loads its entry module and keeps it active
until the extension is turned off. The entry module may export these functions;
all three are optional, so an extension without them is valid:

- `export async function onEnable(context)` runs when the extension is turned on.
  `context` has `id`, `version` and `directory` (the install folder).
- `export async function onDisable()` runs when the extension is turned off.
- `export function onSignal(signal)` receives a signal such as `sound.play`.
  This is not connected to real sound events yet; that comes in step 4.

If loading the module or `onEnable` fails, the extension status becomes `error`
with an error object above. A lifecycle function that never finishes is stopped
by a timeout and also becomes an error. Turning an extension off always stops it
and removes it from the active host, even when `onDisable` fails.

## Storage and behavior

- Installed extensions live in `extensions.json` in the Sidetone user data
  folder, separate from `library.json`. The file has `version: 1` and a list of
  installed extensions. Each record keeps `id`, `name`, `description`, `version`,
  `enabled`, `installedAt`, `source` (`repo`, `releaseTag`, `asset`, `sha256`),
  the last `status`, the optional `error`, and an empty `choices` object for
  per-sound choices keyed by sound id.
- Installed files are unpacked under `extensions/<id>/` in the user data folder.
- Per-sound choices are never stored in a soundpack. Secrets stay local.
- Choices stay when an extension is off or removed, until the user clears the
  extension data. A sound without a choice does nothing.
- On means the extension is active and receives its signals. Off means no
  connection, no triggers and no effect on the core app. Turning an extension
  off stops its connections and running actions at once.
- Later, the detail page has a place for the extension's own HTML panel in a
  separate sandboxed frame. Simple settings use the form from `settings`.
- Only first-party extensions come first. Third-party extensions come later in
  a sandboxed environment.

## Test extension

`tests/fixtures/extensions/sidetone-test-extension/` holds a test extension for
this contract. Its `sidetone-extension.json` is valid, with no permissions and
the `sound.play` trigger. Its `main.mjs` exports `onEnable`, `onDisable` and
`onSignal` and prints only lifecycle lines and `sound.play` signals to the
console. It does not use OBS, a network or a port.

`tests/fixtures/extensions/test-index.json` is a test index with this extension.
The matching `sidetone-test-extension-0.1.0.zip` and `.sha256` show the release
shape and hash rule. The production `extensions/index.json` stays empty and
never lists the test extension.

The host loads `main.mjs` as an ES module. The entry loading API is the fixed
host API above. The test extension uses the step-1 skeleton and the step-2
lifecycle functions.
