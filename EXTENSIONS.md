# Sidetone extensions

This is the current extension contract, including per-sound choices, panels,
test choices, encrypted secrets and the log buffer. It fixes the format, the
host context, the Extensions page, the settings forms and the local test mode.
Sidetone's normal soundboard behavior is unchanged.

Only first-party extensions come first. Third-party extensions need a sandbox
and come later. `GekkeTovie/sidetone-camera-fx` is private and must not be in
the public index until the repository and its release are public.

The public index accepts only repositories from the first-party owners
`Dolfijn004` and `GekkeTovie`. First-party extensions run in the app's main
process with the same rights as Sidetone. Permission entries explain what an
extension uses; the app shows them and passes the declared names to the
extension, but does not enforce or refuse them until the sandbox for
third-party extensions exists.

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
| `triggers` | List of signal types. May be empty. The only known type now is `sound.play`. Signals are sent only to extensions that list the signal type. |
| `sounds` | `"any"` or a list of sound ids. |
| `settings` | JSON Schema object for the simple settings form. `type` must be `object`. |
| `soundSettings` | Optional JSON Schema object for the settings of one sound. `type` must be `object`. Without it a sound only has an on/off choice. |
| `secrets` | Optional list of secret declarations. May be empty. Each entry has a flat `name` (lowercase letters and digits with single dots or hyphens, at most 64 characters), a required `title` (at most 80 characters) and an optional `description` (at most 200 characters). At most 10 per extension; names are unique and unknown fields are rejected. |
| `panel` | Optional relative path to a self-contained `.html` file, for example `panel.html`. The file must be in the release zip and at most 512 KB. |

A permission is an object with a `name` and a `reason`:

```json
[
  { "name": "obs", "reason": "Connects to OBS to run the action you chose." },
  { "name": "local-overlay", "reason": "Starts a local server for the overlay in OBS." }
]
```

The known permission names are `obs`, `local-overlay` and `network`. The app
shows each permission in plain words (`Connect to OBS`, `Run a local overlay`
and `Use the network`) with the manifest `reason` beside it. The host passes the
declared names to the extension as `context.permissions`: `list` is a frozen
array of names and `has(name)` returns true or false (see Host API). Permission
entries are informational until the sandbox exists; they do not block a
first-party extension from using the app's rights. A permission name can be used
only once. New permission names, triggers and error codes are added to
`src/shared/extensions.ts` and this document together.

The settings form reads `settings.properties` in declared order. It supports
`string`, `number`, `integer`, `boolean` and `enum` fields, with `title`,
`description`, `required`, `default`, `minimum`, `maximum`, `minLength`,
`maxLength`, `step` and `additionalProperties: false`. Other field types stay
as saved and are shown as unsupported. An empty `properties` object shows a
plain message that the extension has no settings. The optional `soundSettings`
field uses the same JSON Schema shape and field rules for the form on each
sound row. Without `soundSettings` a sound row shows only `Use for this sound`,
and its saved choice is `{}`.

Property keys are flat names. A key such as `"obs.host"` is one key and its
value is stored at `settings["obs.host"]`; a dot does not make a nested object.
`required` and the title fallback use the exact key. Supply a `title` when a
key with dots or unusual characters should read well in the form.

In a schema, `type` must be one known JSON Schema type name or a non-empty
array of them, for example `["string", "null"]`. An actual JSON `null` for
`type`, or a non-string entry in the array, rejects the manifest. The simple
form uses the first supported type in the array (`string`, `number`, `integer`
or `boolean`). If the array has no supported type, or the type is `object`,
`array` or `null`, the field is shown as unsupported and stays as saved. A
non-empty `enum` uses the select control.

A field without `default` and without a valid saved value is absent from
`context.settings`; it is not filled with `null` or an empty string. In the
form, such a field starts blank (an optional enum shows `Choose…`), and a
boolean starts off. When the form is saved, blank number and enum fields are
left out and blank text is saved as `""`. A required text or number field
without a default fails validation until it has a value. A required enum
without a default starts on its first option, and a boolean always saves its
checkbox state. A default that fails the field rules is ignored.

An `enum` field may also have two optional text lists next to `enum`:

- `enumLabels`: display labels aligned with `enum`. The select shows this label
  for the matching option, while the saved value stays the `enum` entry. A
  missing, empty or non-text label falls back to the raw enum value.
- `enumDescriptions`: short help text aligned with `enum`. The form shows the
  entry for the selected option under the select, for example
  `Example body: {"content":"<sound name>"}`. It updates when the user picks
  another option. A missing, empty or non-text entry shows no help line.

Both lists are optional. Schemas without them behave as before, and only the
entries at indexes that exist in `enum` are used. A label never changes the
value sent to the extension or kept in `extensions.json`.

A manifest file is at most 256 KB. A `settings` or `soundSettings` schema may
have at most 100 properties, at most 1000 schema nodes and a depth of at most
20. Larger manifests and schemas are rejected.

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
  },
  "soundSettings": {
    "type": "object",
    "properties": { "note": { "type": "string", "title": "Note" } },
    "additionalProperties": false
  }
}
```

## Secrets

A manifest may declare secrets for passwords or tokens. The details page shows
one masked input per declared secret. The extension never receives the value
through `settings`; it reads the value with `context.secrets.get(name)` as
described under Host API. Values are stored by the host in an encrypted store
separate from `extensions.json` (see Storage and behavior).

A secret declaration may have an optional `migrateFrom` field: the name of a
plain setting key from an older version (for example `headerValue`). During an
in-place update, if that old setting holds a non-empty text value and the secret
is not configured yet, the host moves the value into the encrypted store and
removes the old key from the new record. If the secret is already configured,
the old plain setting is only removed. If the encrypted store is unavailable,
the update fails with `SECRET_STORE_UNAVAILABLE`; another secret write failure
gives `INSTALL_FAILED`, and an old value longer than 4096 characters gives
`INVALID_CONFIG`. In every failure case the old version keeps its files, record
and plain setting.

## Index

`extensions/index.json` lives in the Sidetone repository on `main`. Later the app
reads the raw file from `main`. The production index lists released, public
extensions from the first-party owners `Dolfijn004` and `GekkeTovie`. An empty
production index looks like this:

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
| `iconUrl` | Optional HTTPS URL to a PNG icon in the extension's own GitHub repository, for example `https://raw.githubusercontent.com/GekkeTovie/sidetone-camera-fx/main/icon.png`. |

Example entry:

```json
{
  "id": "sidetone-camera-fx",
  "name": "Camera FX",
  "description": "Runs an OBS action when a sound plays.",
  "repo": "GekkeTovie/sidetone-camera-fx",
  "releaseTag": "v0.1.0",
  "asset": "sidetone-camera-fx-0.1.0.zip",
  "sha256": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
  "iconUrl": "https://raw.githubusercontent.com/GekkeTovie/sidetone-camera-fx/main/icon.png"
}
```

The `repo` owner must be one of the first-party owners (`Dolfijn004` or
`GekkeTovie`). Do not add an entry for a private repository to the public index.
`iconUrl` is optional. When present, it must use
`https://raw.githubusercontent.com/<owner>/<repo>/<ref>/<path>.png` with the same
owner and repository as `repo`, no query, fragment, port, credentials or dot
segments, and a `.png` file name. The icon lives in the extension's own
repository and is downloaded by the app; icons are not bundled with Sidetone.
The main process rejects redirects, limits the file to 2 MB, checks the PNG
signature and passes only a PNG data URL to the page. The icon shows on the
Available card and in Details before install and after Remove. When `iconUrl`
is missing, or the download or PNG check fails, the page keeps the placeholder.

## Release

A release has a zip asset and a checksum file next to it:

- `sidetone-camera-fx-0.1.0.zip`
- `sidetone-camera-fx-0.1.0.zip.sha256`

Use the zip name `<id>-<version>.zip`. The checksum file has one line in the
standard `sha256sum` form: the 64 lowercase hex hash, two spaces, and the zip
file name. The hash is the SHA-256 of the exact zip bytes and is also the
`sha256` value in the index.

The zip root holds `sidetone-extension.json`, the entry, the icon, the panel
file when the manifest declares `panel`, and the extension assets. It has no
enclosing folder. A license file is optional for now. A missing panel file, or
one larger than 512 KB, fails the install with `INVALID_PACKAGE`. Release notes and the release tag use the same version as the extension
file (`0.1.0` and tag `v0.1.0`).

The app refuses an index entry whose `asset` is not exactly
`<id>-<version>.zip`. The icon in the zip must be a PNG of at most 2 MB. The
optional index `iconUrl` points to the same icon in the extension repository so
the app can show it without installing the zip.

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
- `volume` is the effective playback volume from 0 to 1: the sound volume
  times `soundsVolume` times `masterVolume`, clamped to that range. Fades,
  ducking and loudness matching are not included.
- `source` is one of `deck`, `hotkey`, `ui`, `preview`. `deck` is a press or
  held repeat from the deck, `hotkey` is a trigger from the main process such as
  a global hotkey, `ui` is a pad click or a 1-9 key in the window, and `preview`
  is the pad headphone button or the editor preview. Raw TTS bytes are not a
  library sound and send no signal.
- `timestamp` is a whole number of milliseconds since the Unix epoch.

The app sends one signal for each sound start to every extension that is on and
ready, lists `sound.play` in `triggers`, and whose `sounds` field matches the
sound id. An extension that is off, in `error`, has no matching trigger or is
not loaded gets no signal. A sound without a choice still sends
the signal to an extension that matches it; the extension gets `choice: null`
and decides itself whether to act. The signal is sent at the start of playback;
the audio waits for no extension, and each extension gets its own copy of the
signal and its choice.

## Status

The UI shows one of these labels. The app stores and checks the machine value.

| UI label | Machine value |
| --- | --- |
| Off | `off` |
| Ready | `ready` |
| Needs setup | `needs_setup` |
| Error | `error` |

An extension reports `needs_setup` by returning `{ status: 'needs_setup' }` from
`onEnable`. The host sets the other statuses.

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
- `SECRET_STORE_UNAVAILABLE`

An extension can report a known error code from `onEnable` or `onSignal` (and
from `onDisable`) by throwing an `Error` with a `code` property and an optional
boolean `recoverable` property:

```js
const error = new Error('OBS is not running.');
error.code = 'OBS_NOT_CONNECTED';
error.recoverable = true;
throw error;
```

A missing or unknown code becomes `LOAD_FAILED`. The host prefixes the message
with the extension id and the failed action.

## Host API

When an extension is on, the host loads its entry module and keeps it active
until the extension is turned off. The entry module may export these functions;
all four are optional, so an extension without them is valid:

- `export async function onEnable(context)` runs when the extension is turned on.
  `context` is `{ id, version, directory, dataDirectory, settings, permissions, secrets, log }`.
  `directory` is the install folder. The host replaces it on reinstall, so do not
  keep files there that must survive. `dataDirectory` is a writable folder for
  such files at `extension-data/<id>/` in the Sidetone user data folder. The
  host creates it before `onEnable`, and it stays when the extension is removed
  or reinstalled. `settings` holds the saved values with schema defaults filled
  in, as a fresh copy. Invalid or unknown saved values are ignored so a damaged
  file cannot stop the extension from loading. `permissions` has `list`, a
  frozen array of declared permission names, and `has(name)`, which returns true
  or false. `secrets` is a frozen read-only handle with `get(name)`, which
  returns a promise with the decrypted value for a declared secret, or `null`
  when it is not set, cleared, unreadable or storage is unavailable. An invalid
  or undeclared name rejects with `INVALID_CONFIG`. It has no list, set or
  delete, never exposes another extension's secrets, and is not available in
  `onDisable`. Read a secret in `onEnable` and keep it in memory only while
  active; do not write it to `dataDirectory`, settings, logs or errors.
  `log(message)` writes one line to the Sidetone log with the prefix
  `[extensions:<id>]`. Text is kept, Errors use their message and other values
  become JSON text when possible. Line breaks become spaces, the text is cut to
  1000 characters, and a log failure never throws into the extension. The host
  also keeps the last 50 `log` lines per extension in memory for the `Show log`
  button in the details view (see Extensions page). The buffer is cleared by
  `Clear log`, by a successful `Remove` and at app exit; it is not written to
  disk. The host does not filter secrets out of log text, so log only messages
  that contain no secret values.
  `onEnable` may return `{ status: 'needs_setup' }` to keep the extension on
  with status `Needs setup`. It then gets no signals and shows no `Test` button
  until it is turned off and on again, or its settings are saved, or a secret is
  saved or cleared, which reloads it. Any other return value means `ready`. To fail with a known error code,
  throw an `Error` with a `code` and optional `recoverable` property as shown
  above; an unknown code becomes `LOAD_FAILED`.
- `export async function onDisable()` runs when the extension is turned off.
- `export function onSignal(signal, { choice, test, dataDirectory, permissions, secrets, log })`
  receives a signal such as `sound.play`. `choice` is the saved object for that
  sound, or `null` when the sound has no choice. It is a fresh copy. `test` is
  `true` only for the Test button signal and `false` for every real library
  sound. `dataDirectory`, `permissions`, `secrets` and `log` work as in `onEnable`. It may
  return a promise. A synchronous throw or a rejected promise becomes the last
  `error` of that extension, with the code from the thrown `Error` when it is
  known (otherwise `LOAD_FAILED`), but the extension stays on and `ready` and
  keeps receiving signals. Other extensions and the sound are not blocked; an
  asynchronous handler runs in the background. `onSignal` may return (or
  resolve to) `{ result: 'sent, 200' }` with a short success summary: line
  breaks become spaces, it is cut to 120 characters, and the host stores it as
  the `detail` of the last activity. Returning `false` means the extension
deliberately ignored the signal (for example a skipped preview or a sound
without a choice): delivery succeeds, but `lastActivity` is left unchanged so
the last real result stays visible. `true`, `undefined` or any other value means
  success without a detail and updates `lastActivity` with `ok`. A return value
never changes the existing last-error behavior.
- `export function onPanelMessage(message, context)` receives one validated
  message from the extension's panel. `message` is `{ type, payload? }` (see
  Panel below). `context` is `{ dataDirectory, permissions, secrets, log, post,
  getSecret, setSecret, deleteSecret }`. `secrets` is a read-only handle for
  declared secrets, scoped to this panel context (see the revocation rules
  below). The top-level `getSecret(name)`, `setSecret(name, value)` and
  `deleteSecret(name)` helpers are the older fork contract; they work only for
  declared secrets and reject an undeclared or invalid name with
  `INVALID_CONFIG`. `getSecret` returns `null` when a declared secret is not
  set. `setSecret` and `deleteSecret` write through the same encrypted store
  and the same serialized write queue as the Secrets page, so concurrent
  writes cannot lose a value. `post(message)` sends a message back to the open
  panel frame and returns true only when the message is valid and a panel is
  open; otherwise it returns false. Messages are not queued while the panel is
  closed. `onPanelMessage` may return a promise. A failure becomes the last
  error like an `onSignal` failure, with `onPanelMessage` named in the message,
  and the extension stays on and `ready`. Turning the extension off, removing
  it or reloading it revokes the panel context: `getSecret`, `setSecret` and
  `deleteSecret` then reject with `LOAD_FAILED`, `context.secrets.get` rejects
  with `LOAD_FAILED`, and `post` returns false. A write that was queued after
  the extension stopped is not saved, a queued write or delete from a panel
  context replaced by a reload rejects with `LOAD_FAILED` and cannot touch the
  reloaded instance, and a late handler cannot recreate secrets for a removed
  extension. Without `onPanelMessage`, panel messages
  are accepted and ignored.

If loading the module or `onEnable` fails, the extension status becomes `error`
with an error object above (and the code from the thrown `Error` when it is
known), and the toggle goes back to off (`enabled: false`). The saved record
keeps the error, so the app does not retry at the next start; the card and
detail view keep showing `Error` with the last message. Turning the extension
off clears the error and resets the status to `off`. A lifecycle function that
never finishes is stopped by a timeout and also becomes an error. Turning an
extension off always stops it and removes it from the active host, even when
`onDisable` fails. A known error code thrown by `onDisable` is kept too.

A signal failure on a ready extension is stored in its `error` field with the
known code from the thrown `Error` (or `LOAD_FAILED` when it has no known code)
and kept across a restart. The card and detail view show `Ready` with
`Last error: ...` below it. The last error stays across a restart until the
extension is turned off or enabled again.

Every delivered signal, including a Test signal, also records the last
activity of the extension: the time the signal arrived and whether handling
succeeded. A signal for which `onSignal` returns `false` is skipped and leaves
the recorded activity unchanged. The detail view shows a line like
`Last activity: 17:05, ok`, `Last activity: 17:05, sent, 200` when `onSignal`
returned a `result` summary, or `Last activity: 17:05, error (OBS_NOT_CONNECTED)`
on failure. The record is `lastActivity: { at, ok, code?, detail? }` in
`extensions.json`; `at` is an ISO timestamp and the optional `code` is the error
code. It survives a restart and an in-place update, and is cleared by
`Clear data` and by a successful `Remove`. A slow async handler that settles
after `Clear data`, Remove or a new install does not write old activity back.

## Panel

The manifest may declare `panel` as a relative path to one self-contained HTML
file. The panel is optional. The file must be in the release zip and at most
512 KB; install and host loading reject a missing or larger file with
`INVALID_PACKAGE`.

An installed extension whose manifest declares `panel` gets a sidebar item
under Deck with its manifest name and icon. The item opens a full-page panel
view in the app with an `iframe`. The detail view shows a `Panel` section with
an `Open <name>` button that opens the same view; it never embeds a second
frame. Extensions without `panel` get no sidebar item. The sidebar item stays
while the extension is installed; while the extension is off or not ready the
view shows an off notice and does not load the frame. The frame loads the
fixed URL `sidetone-panel://<id>/panel.html`, which the host serves from the
installed panel file with `Content-Security-Policy`:

`default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; base-uri 'none'; form-action 'none'; object-src 'none'`

The iframe has `sandbox="allow-scripts"` and `referrerpolicy="no-referrer"`.
It has no same-origin access to Sidetone, cannot open popups or navigate the app
and cannot load network resources. The app page allows the panel frame with
`frame-src sidetone-panel:` in its Content-Security-Policy. The main process
also limits subframe navigation: a panel frame may load only its own fixed
`sidetone-panel://<id>/panel.html` URL (an initial load from `about:blank` or a
reload of the same URL). Navigation to another extension's panel is blocked by
the main process and the panel stays loaded. A navigation to the network or
any other non-panel URL is refused earlier by the page CSP and leaves an error
page in the frame; no external document loads or can send messages. Inline
script and style are allowed for the self-contained panel. The panel talks to its extension with
`window.parent.postMessage({ type, payload? }, '*')`. A message must be a JSON
object with a non-empty `type` of at most 80 characters, an optional `payload`
and no other fields; its JSON text is at most 64 KB. The renderer checks that
the message comes from the panel frame and validates it before it relays the
message to the main process. Only an active, `ready` extension receives it.
The host validates it again. Only the exact types `sidetone.getSoundLibrary`,
`sidetone.saveChoice`, `sidetone.saveSettings`, `sidetone.testChoice`,
`sidetone.openChoiceForm` and `sidetone.response` belong to the host protocol
below. Every other type, including other names that start with `sidetone.`, is
relayed to `onPanelMessage(message, context)` as before. A message from another source or with an
invalid shape is ignored by the renderer and does not change the last error.
While the panel view is visible and the extension is on and ready, the renderer
tells the main process that the panel is open; leaving the view, turning the
extension off or reloading the app page clears that state. Removing the
extension closes the view and removes the relay listeners. The extension
answers with `context.post`, which also validates the message; the host sends
it through the main process to the renderer, and the renderer forwards it to
the open panel frame only while that extension's panel view is open. `post`
returns true only while the panel is open, the extension is still active and
the main process delivers the message; otherwise it returns false and does not
queue the message. An extension without `onPanelMessage` accepts and ignores
panel messages.

### Panel host requests (`sidetone.*`)

The host handles a small set of requests for a panel of an active, `ready`
extension that declares `panel`. They use the same validated, 64 KB panel
channel. These requests never call `onPanelMessage`; the panel receives each
answer as a normal `sidetone.response` window `message` event. If a reserved
protocol request is malformed or larger than 64 KB while the panel view is
open, the renderer or host sends a small `INVALID_CONFIG` error response instead
of changing anything. A panel
must send a JSON object with `type` and `payload`; every request has a
`requestId` string of 1 to 80 characters without control characters. The host
answers with a `sidetone.response` message:

```json
{
  "type": "sidetone.response",
  "payload": {
    "requestId": "req-1",
    "ok": true,
    "result": {}
  }
}
```

An error response uses the normal error object and the same `requestId` (or
`null` when the request id itself is invalid):

```json
{
  "type": "sidetone.response",
  "payload": {
    "requestId": "req-1",
    "ok": false,
    "error": {
      "state": "error",
      "code": "INVALID_CONFIG",
      "message": "The choice for extension \"sidetone-camera-fx\" on sound \"abc123\" is invalid: action must be one of ...",
      "recoverable": true
    }
  }
}
```

Error messages are cut to the normal error limit. Host file and data folder
paths are replaced with `[data folder]` or `[path]`; secrets are never part of a
response. Requests are accepted only while the panel view is visibly open, the
panel is loaded and the extension is on, `ready` and declares `panel`. Otherwise
the host returns `LOAD_FAILED` (or `EXTENSION_NOT_FOUND` after removal) and
sends no response to a closed panel. A message with extra payload fields, an
unknown sound, an invalid value or an oversized message is rejected with
`INVALID_CONFIG` and changes nothing. There are no new permissions for these
requests: they use the same manifest `settings`, `sounds` and `soundSettings`
rules as the Extensions page. Declared permissions stay declarative as
described earlier; an extension that needs a permission such as `obs` checks
`context.permissions.has('obs')` itself and can report `needs_setup`.

#### Read the sound library and saved choices

Request (both fields are optional, shown with their defaults):

```json
{
  "type": "sidetone.getSoundLibrary",
  "payload": { "requestId": "library-1", "offset": 0, "limit": 50 }
}
```

Response:

```json
{
  "type": "sidetone.response",
  "payload": {
    "requestId": "library-1",
    "ok": true,
    "result": {
      "sounds": [
        {
          "id": "abc123",
          "name": "Flashbang",
          "tags": ["meme"],
          "emoji": "💥",
          "color": "#7c5cff",
          "duration": 1.254
        }
      ],
      "choices": {
        "abc123": { "action": "flash", "preset": "bright" }
      },
      "total": 1,
      "offset": 0,
      "limit": 50,
      "nextOffset": null
    }
  }
}
```

- `offset` defaults to `0` and must be an integer from 0 to 1000000. `limit`
defaults to `50` and must be an integer from 1 to 100. Values outside that
range, wrong types and extra payload fields are rejected with `INVALID_CONFIG`.
- Only sounds allowed by the manifest `sounds` field are returned. Metadata is
limited to `id`, `name`, `tags`, `emoji`, `color` and `duration`; `file`, file
paths, cover images, source links, hotkeys, timestamps and other internal sound
fields are never sent.
- `choices` contains only the saved choices for the sounds on this page. A
missing key means that sound has no saved choice; `{}` is a valid saved choice.
Stored choices are checked against `soundSettings` before they are returned,
so a damaged value is left out. A single saved choice that would make the
response exceed 64 KB is also left out so pagination can always advance.
`null` is a clear, not a choice, so it is not included.
- `total` is the number of allowed library sounds. `nextOffset` is the offset
for the next request, or `null` when this is the last page. When the 64 KB
response limit would be exceeded, the page stops early and `nextOffset` points
to the first sound that did not fit. Keep requesting with `nextOffset` until it
is `null`.
- This read never changes choices, settings, errors or the extension state.

#### Save or clear one per-sound choice

Request:

```json
{
  "type": "sidetone.saveChoice",
  "payload": {
    "requestId": "choice-1",
    "soundId": "abc123",
    "choice": { "action": "flash", "preset": "bright" }
  }
}
```

Use `{"soundId": "abc123", "choice": null}` to clear the choice. Success
returns `{ "soundId": "abc123", "choice": {...} }` or `{ "soundId": "abc123", "choice": null }`
in `result`. The host checks that `soundId` is a valid id, exists in the sound
library, is allowed by the manifest `sounds`, and that `choice` matches the
manifest `soundSettings` schema. Missing required fields get their schema
defaults, invalid fields and extra choice keys are rejected, and an extension
without `soundSettings` accepts only `{}` or `null`. The result uses the same
`extensions.json` and `choicesByExtensionId` storage as the Per sound form, so
it survives a restart, remove and reinstall. If the normalized success
response would exceed 64 KB, the request is rejected with `INVALID_CONFIG`
before anything is written.

#### Safe fallback: open the Per sound form

If a panel does not want to build the per-sound controls itself, it can ask
the app page to open the existing form for one sound:

```json
{
  "type": "sidetone.openChoiceForm",
  "payload": { "requestId": "form-1", "soundId": "abc123" }
}
```

The app page checks the installed extension, active/ready state, manifest
`sounds` and the current library, switches to Extensions, opens the details
dialog and focuses the existing `Per sound` row for that sound. The response is
still delivered to the panel frame:

```json
{
  "type": "sidetone.response",
  "payload": {
    "requestId": "form-1",
    "ok": true,
    "result": { "soundId": "abc123", "opened": true }
  }
}
```

This request does not save anything itself; the user edits and saves in the
form, which uses the normal host validation. While the form is open the panel
view is hidden. The renderer ignores relay messages from a hidden panel and the
host rejects host requests while the panel is closed, so the panel must queue
and send its next request again after the user returns. `payload` may contain
only `requestId` and `soundId`; invalid ids or an unknown or disallowed sound
return `INVALID_CONFIG` and leave the view unchanged. If the details dialog
opens but the row cannot be shown, the response is `INVALID_CONFIG` and the
Extensions view can stay open.

#### Save extension settings

Request:

```json
{
  "type": "sidetone.saveSettings",
  "payload": {
    "requestId": "settings-1",
    "patch": {
      "obsUrl": "ws://127.0.0.1:4455",
      "obsScene": "Sidetone",
      "cameraSource": "Camera",
      "overlayWidth": 640,
      "overlayHeight": 360
    }
  }
}
```

`patch` is an object with only supported fields from the manifest `settings`
schema. The host merges it over the saved valid settings (with schema defaults
filled in), then runs the full schema check. Unknown keys, unsupported field
kinds, wrong types, values outside enum/min/max length or pattern rules, and
missing required values are rejected with `INVALID_CONFIG`; nothing is written.
An empty `patch` returns the current validated settings without a write or
reload. On success the response is:

```json
{
  "type": "sidetone.response",
  "payload": {
    "requestId": "settings-1",
    "ok": true,
    "result": {
      "settings": {
        "obsUrl": "ws://127.0.0.1:4455",
        "obsScene": "Sidetone",
        "cameraSource": "Camera",
        "overlayWidth": 640,
        "overlayHeight": 360
      },
      "status": "ready"
    }
  }
}
```

The returned `settings` contains only schema fields, never secrets. Saving
writes `extensions.json` first, then reloads an active extension so `onEnable`
receives the new values, just like the settings form. On a successful `ready`
reload the panel stays mounted and open, so its relay keeps working. If the
reload fails, the response is an error and the extension goes off with status
`error`, as with the page form. If the reload reports `needs_setup`, the
response is `ok: true` with `status: "needs_setup"`; the panel is then no
longer open for host requests until the extension is ready again. After the
response the app refreshes the installed state, so on `needs_setup` or an
error the panel view shows the extension's off or not-ready notice instead of
waiting for requests that the host must reject. If the full settings result
would exceed 64 KB, the save is rejected with `INVALID_CONFIG` before writing;
use the Extensions page form for such manifests. Saved settings survive a
restart.

#### Test a draft choice

Request:

```json
{
  "type": "sidetone.testChoice",
  "payload": {
    "requestId": "test-1",
    "soundId": "abc123",
    "choice": { "action": "flash", "preset": "bright" }
  }
}
```

`choice` is an object (not `null`) and is validated against `soundSettings`
with defaults filled; a draft for a propless extension is `{}`. The host checks
that the extension declares `sound.play`, that the sound exists in the library
and is allowed by `sounds`, and that the panel is open and the extension is
active and ready. It then sends the normal fixed Test signal (`soundId: "test"`,
`name: "Test"`, `tags: []`, `volume: 0.8`, `source: "ui"`, and the current
`timestamp`) with `context.choice` set to the draft and `context.test` set to
`true`. The draft is never saved: choices, settings and `choicesByExtensionId`
stay unchanged. The normal Test route updates last activity, log lines, timeout
and last-error handling. Success returns `{ "soundId": "abc123", "tested": true }`;
a rejected or failed test returns an error response. The panel sees that this is
a Test signal from the fixed shape and `test: true`, and must not treat it as a
real sound play.

#### OBS chroma key (optional, extension-owned)

The host provides no OBS bridge and no OBS request. Sidetone has no OBS
connection, and the OBS password belongs to the extension's declared secret
`obs-password`; a generic host request would weaken that boundary. Point 4 is
therefore optional and stays inside the extension: Camera FX owns its OBS
WebSocket connection and can handle a fixed message from its own panel in
`onPanelMessage`, for example:

```json
{ "type": "obs.ensureOverlayChromaKey", "payload": { "color": "#00b140" } }
```

The extension should accept only that fixed type and exact payload shape and
color, check `context.permissions.has('obs')`, and change only the chroma key
of its own Browser Source in its own configured scene. Do not expose a generic
OBS request, input name, scene name, filter name or arbitrary filter settings
from the panel. This needs no manifest change: non-`sidetone.` messages are
already relayed by the host unchanged. The host does not promise any new OBS
request in this version; if one is added later it must be a narrow allowlist
request limited to the extension's own Browser Source.

## Test button

The detail view of an installed extension that is on and `ready` has a `Test`
button. It sends one test signal to that extension only, if the manifest lists
`sound.play` in `triggers`: `type` is `sound.play`, `soundId` is `test`, `name`
is `Test`, `tags` is `[]`, `volume` is `0.8`, `source` is `ui`, and `timestamp`
is the current time. The test signal uses context
`{ choice, test: true, dataDirectory, permissions, secrets, log }` and is sent
even when `sounds` does not list `test`. Without a chosen test sound `choice`
is `null`. When the extension has saved per-sound choices for library sounds
that match `sounds`, the Test section shows a sound picker; picking a sound
sends that sound's saved choice as `choice` instead. A sound id that is
malformed or not in the manifest `sounds` list is rejected with
`INVALID_CONFIG` and sends no signal. The button shows briefly
whether the signal was delivered or which error came back. It waits at most
5000 ms for `onSignal`; a timeout becomes a `LOAD_FAILED` last error. The Test
signal also updates the extension's last activity and log buffer. The panel
request `sidetone.testChoice` uses the same fixed Test signal and the same
route, with a draft choice in `context.choice`; it does not save that choice
(see Panel host requests).

## Storage and behavior

- Installed extensions live in `extensions.json` in the Sidetone user data
  folder, separate from `library.json`. The file has `version: 1`, a list of
  installed extensions and a top-level `choicesByExtensionId` object that keeps
  per-sound choices per extension id. Each installed record keeps `id`, `name`,
  `description`, `version`, `enabled`, `installedAt`, `source` (`repo`,
  `releaseTag`, `asset`, `sha256`), the last `status`, the optional `error`
  (for an `error` status or the last signal error of a `ready` extension), the
  optional `lastActivity` (`at`, `ok`, optional `code` or `detail`), a
  `settings` object with the saved form values, and a `choices` copy for that
  extension. `choicesByExtensionId` is the lasting copy: it stays when the
  extension is removed and is restored on a later reinstall. Old files without
  `settings` or with choices only on the record are moved into the new shapes
  when loaded; the next state save writes the new shape.
- If `extensions.json` is damaged (not valid JSON, not a state object with
  an `extensions` list and an object `choicesByExtensionId`, or it contains
  invalid extension entries) or unreadable at startup, the app copies it
  aside as `extensions.json.corrupt-<timestamp>`, logs the backup name and
  starts with no installed extensions. The backup keeps the old data; the
  Extensions page shows a warning banner with the backup file name.
- If an update was ready and the installer could not start after extensions
  were stopped, the app reactivates the enabled extensions so the app keeps
  working. A repeated install click while extensions are shutting down is
  ignored.
- Installing fills `settings` with valid schema defaults. Reinstalling keeps
  saved `settings` and restores `choices` from `choicesByExtensionId`, and fills
  defaults for new fields. Saving the form validates against the manifest schema
  before writing; invalid input fails with `INVALID_CONFIG` and changes nothing.
  An in-place update keeps secrets whose names the new manifest still declares,
  runs any `migrateFrom` moves described under Secrets, and deletes entries
  whose names are gone before it reports success. If that secret write fails,
  the update fails and the previous version, files, record and secrets stay.
- The Extensions page compares each installed version with the index entry's
  `releaseTag` using semver. When the index release is newer, the card and the
  detail view show `Update available` with an `Update` button. Update uses the
  same install route (download, SHA-256 check, safe zip unpack). It swaps the
  files and state while the old module keeps running. After the swap the old
  host is stopped, and the extension keeps its previous on/off choice: an
  extension that was on is activated again right away with the new version, the
  toggle on and status `Ready` (or `Needs setup`); an extension that was off
  stays off with the toggle off and status `Off`. Settings, per-sound choices,
  declared secrets and `lastActivity` are kept. This applies to each extension
  separately when several extensions update: every extension that was on before
  the update is on again after it. If activating the new version fails, the
  update rolls back to the previous version: the files, record and secrets are
  restored and, when the extension was on, the previous version is started
  again and keeps handling signals. The card and detail view show a clear error
  naming the new version, the failure and the rollback. If the previous version
  also cannot start again, the extension stays on the previous version with the
  toggle off and status `Error`, and the error names both failures. If restoring
  the previous files also fails, the error keeps the `Rollback incomplete`
  detail and names the kept backup folder. If the
  update fails earlier (for example a hash mismatch, a bad package, an
  unavailable secret store or a failed state save), the old version stays
  installed and usable, and the error is shown on the card and in the detail
  view. An index entry that is equal, older or not valid semver shows no update
  notice. When at least two installed extensions have an update, the page header
  also shows one `Update all` button with the number of pending updates. With
  zero or one update the button is hidden and each extension keeps its own
  `Update` button. `Update all` updates the extensions one after another through
  the same install route (download, SHA-256 check, safe zip unpack, swap) and
  each extension keeps its own previous on/off state. While the series runs, a
  progress banner shows `Updating <name> (i of n)…` with a progress bar, and the
  `Update all` button, the `Refresh` button and every per-extension `Update`
  button on the cards and in Details are disabled. A failed update does not stop
  the remaining updates; its error stays on the card and in Details and the
  extension still offers its update. An extension counts as skipped when it is no
  longer installed, no longer has an update in the index, or another action is
  already running for it when its turn starts. At the end a summary banner stays
  on the page and a toast shows
  `Update all finished: <x> succeeded, <y> failed, <z> skipped.` The summary
  banner also lists each result by name: `Updated <name>`, `Failed <name>:
  <error>` or `Skipped <name>: <reason>`. The summary stays until the next
  `Update all` starts.
- `Clear data` in the detail view asks for confirmation with
  `Clear data for <name>? This deletes its extension-data folder and per-sound choices. Settings and saved secrets stay.`
  Confirming deletes `extension-data/<id>/`, clears the extension's `choices`
  and its entry in `choicesByExtensionId`, and clears `lastActivity`. Settings
  and saved secrets stay, and the extension stays installed and keeps its
  on/off state. An active extension is reloaded so `onEnable` starts with a
  clean, empty data folder; for an inactive extension the folder stays removed
  until the next enable recreates it. If the folder cannot be deleted or
  `extensions.json` cannot be written, the error is shown in the dialog and the
  stored choices and last activity stay. The log buffer is not cleared by
  `Clear data`; use `Clear log` for that.
- Removing an extension stops the host first, deletes `extensions/<id>/`, deletes
  its secret entries, clears its in-memory log buffer and removes the install
  record from the list (including its `lastActivity`). Per-sound choices stay in
  `choicesByExtensionId`. The confirmation says
  `Remove <name>? This deletes the installed files and saved secrets. Your
  per-sound choices stay.` If deleting the folder fails, the record stays
  installed with the toggle off and status `Error`, and the error has code
  `INSTALL_FAILED` with a clear message; the secrets stay untouched so a retry
  can finish. If the folder is gone but deleting secrets or writing
  `extensions.json` fails, the extension is shown as `Error` with the toggle off
  and a clear message; a later Remove retry finishes the remaining steps, so no
  stale `Ready` record is shown. A successful Remove leaves no folder, secret
  entry or record behind.
- Saving settings for an active extension stops and reloads it so `onEnable`
  gets the new values. If that reload fails, the toggle goes back to off and the
  error is kept, just like a failed enable. Saving while the extension is off
  only stores the values. A successful settings save from an open panel keeps
  that panel view mounted and open for further relay messages; panel saves use
  the same validation, storage and reload path as the page form (see Panel host
  requests).
- Installed files are unpacked under `extensions/<id>/` in the user data folder.
- Each extension has a writable data folder at `extension-data/<id>/` in the
  user data folder. It is separate from the install folder, is created when the
  extension is enabled, and stays when the extension is removed or reinstalled.
  The detail view's `Clear data` button deletes the folder, the per-sound
  choices and the last activity; settings and secrets stay.
- Declared secrets live in `<userData>/extension-secrets.json`, separate from
  `extensions.json`. Each value is encrypted with Electron `safeStorage` (DPAPI
  on Windows, Keychain on macOS, `gnome_libsecret` or KWallet on Linux) and stored
  as base64 with scheme `safeStorage-v1`; plaintext is never written. On Linux
  the host refuses the `basic_text` and `unknown` backends and never calls
  `setUsePlainTextEncryption`; a save then fails with
  `SECRET_STORE_UNAVAILABLE` and there is no plaintext fallback. Clear still
  works without a key store. Values are 1 to 4096 characters and are not
  trimmed. Writes use a temp file with mode `0600` where supported, and all
  writes (the Secrets page and the panel helpers) go through one serialized
  queue. A damaged
  file is copied aside as `extension-secrets.json.corrupt-<timestamp>` and
  reported in the store warning. A value that cannot be decrypted keeps its
  ciphertext, reads return `null`, and its metadata shows `unreadable` for that
  run until Save, Clear or a restart; the details page never decrypts values.
  Host code never logs values or ciphertext, and secrets do not enter settings,
  choices, extension data, host error messages or profile and pack exports.
  Turning an extension off keeps secrets. `Remove` deletes them, and a fresh
  install after removal starts with none.
- Per-sound choices are never stored in a soundpack. Settings, choices and
  extension data files are plain text or plain files, not encrypted. Do not put
  passwords, tokens or other secrets in settings or in `log` messages.
  `extensions.json` is readable on disk and the settings form shows its values.
  Put secrets in the encrypted store instead of an environment variable such as
  `SIDETONE_OBS_PASSWORD`. The same warning applies to `Show log`: the host
  stores and shows `context.log` text as written, and only the extension knows
  which values are secret. The design notes are in
  `docs/extension-secrets-design.md`.
- A choice is an object with the values from `soundSettings`; an empty choice is
  `{}`. Saving checks the sound id against `sounds` and the choice against
  `soundSettings`, fills defaults and rejects invalid input with
  `INVALID_CONFIG` without changing the stored choices. Without
  `soundSettings` only `{}` is accepted. Sending `null` clears the choice.
- Choices stay when an extension is off or removed, until the user clears the
  extension data. A sound without a choice has no action, but the extension
  still receives its signal with `choice: null` when the sound matches `sounds`.
  Reinstalling an extension finds its old choices again by extension id.
- On means the extension is active and receives its signals. Off means no
  connection, no triggers and no effect on the core app. Turning an extension
  off stops its connections and running actions at once.
- When the manifest has a `panel`, the detail page shows its own HTML panel in
  a separate sandboxed frame with no same-origin access (see Panel). Simple
  settings use the form from `settings`.
- Only first-party extensions come first. Third-party extensions come later in
  a sandboxed environment.

## Extensions page

The sidebar has an `Extensions` item. The page loads installed extensions from
`extensions.json` first and the index in parallel, so a slow or offline index
never blocks the app or hides installed extensions. A broken or empty index
shows a banner or a clean empty page. Each card shows the icon, name, short
description, version when known, a status in plain words (`Off`, `Ready`,
`Needs setup`, `Error`), the last error when there is one, and either an
`Install` button or an on/off toggle. The `Details` view shows the icon, name,
version, description, permissions in plain words with their reasons and a note
that they are not enforced yet, an `Update available` notice with an `Update`
button when the index has a newer release, the last error, a `Last activity`
line when the extension has received a signal, the settings form, a `Secrets`
section when the manifest declares secrets, a `Panel` section when the manifest
declares a panel, a `Per sound` section, a `Data`
section with `Clear data`, a `Log` section with `Show log` and `Clear log`, and
for installed extensions a `Remove` button. `Show log` fetches the last 50
`context.log` lines from the host memory buffer and shows them as plain text;
`Hide log` closes them again and `Clear log` empties the buffer. The log is
empty after an app restart. The section notes that the host does not remove
secrets from log lines. The
`Secrets` section shows the title, description, a masked input with no
completion or spellcheck, `Save` and `Clear`, and a status of `Not set`,
`Saved` or `Saved, but cannot be read`. The page receives only metadata, never a
saved value; the input is cleared after a save. Saving or clearing while the
extension is active reloads it, like saving settings. If secure storage is
unavailable, `Save` is disabled and the page explains that a system keyring is
needed; status changes are read from the details metadata. The `Per sound` section lists only library sounds that
match the manifest `sounds` field. Each row has a `Use for this sound` checkbox.
When `soundSettings` exists, the row builds its form from that schema the first
time it is used, or at once when it already has a saved choice. An enum field
can show its selected option's help line under
the select (see `enumDescriptions` above). Changes save to `extensions.json`
directly; a sound without a choice stays in the list and has no action.
When at least two installed extensions have an update, the page header shows
`Update all (n)` next to `Refresh`. While it runs, the page shows a progress
banner `Updating <name> (i of n)…` with a progress bar and disables the
`Update all` button, the `Refresh` button and the per-extension `Update` buttons
on cards and in Details. A failed update does not stop the rest. When the series
ends, a summary banner and a toast show
`Update all finished: <x> succeeded, <y> failed, <z> skipped.` The banner also
lists each extension with `Updated <name>`, `Failed <name>: <error>` or
`Skipped <name>: <reason>`. Errors stay on the card and in Details.

Installed icons come from the extension manifest
(PNG, at most 2 MB, checked at install and load). An index entry can also have
an `iconUrl` in its own repository; the app downloads that icon through the main
process and shows it on the Available card and in Details, also after `Remove`.
When neither icon is available (no `iconUrl`, a failed download or an invalid
PNG), cards and Details use the placeholder. The ZIP manifest is not downloaded
before install, so the detail view of an uninstalled index entry shows the
index data, the index icon when available, `Off` and the `Install` button; the
manifest permissions and settings become visible after install. `Needs setup`
is shown when a stored record has status `needs_setup`, including when
`onEnable` returned `{ status: 'needs_setup' }`. Such an enabled extension has
no active signals and no `Test` button. The installed list waits for
startup activation, so a failed enable during app start appears at once as
`Error` with the toggle off instead of showing a stale `Ready`. The installed
list reloads each time the Extensions page opens, so a new `Last error` from a
signal shows at once; the index stays cached after it loaded once.

An installed extension has a `Remove` button in its detail view; an available
index entry does not. The button opens a confirmation with the extension name:
`Remove <name>? This deletes the installed files and saved secrets. Your per-sound choices stay.`
`Cancel` keeps the extension. Confirming stops the host, removes the folder and
the install record, closes the detail view and shows the extension in
`Available` again when it is still in the index. If removal fails, the detail
view stays open, the extension stays installed and the clear error is shown on
the card and in the dialog.

## Local test mode

`npm run start:extensions` builds and starts the dev app with
`--test-extensions`. In an unpackaged app, `SIDETONE_EXTENSIONS_TEST=1` has the
same effect. In this mode the app reads the index, release zip and index icon
from `tests/fixtures/extensions/` instead of GitHub, so the test extension
appears in the Available list with its icon without network access and the
production `extensions/index.json` is not read. An index `iconUrl` is served
from `tests/fixtures/extensions/<extension id>/<file name>`, for example
`sidetone-test-extension/icon.png`. Set `SIDETONE_USER_DATA` to a separate
folder to test with a clean profile. Packaged apps ignore test mode.

## Test extension

`tests/fixtures/extensions/sidetone-test-extension/` holds a test extension for
this contract. Its `sidetone-extension.json` is valid, with no permissions, the
`sound.play` trigger, a settings schema with a string, number, integer, boolean
and enum field and a `soundSettings` schema with a string, boolean and enum
field. Its `main.mjs` exports `onEnable`, `onDisable` and `onSignal` and prints
only lifecycle lines (including the context it receives) and
`sound.play` signals with their per-sound choice to the console. It does not
use OBS, a network or a port.

`tests/fixtures/extensions/test-index.json` is a test index with this extension,
including an `iconUrl` in its own repository that test mode serves from
`sidetone-test-extension/icon.png`. The matching
`sidetone-test-extension-0.1.0.zip` and `.sha256` show the release shape and hash
rule. The production `extensions/index.json` never lists the test extension.

The host loads `main.mjs` as an ES module. The entry loading API is the fixed
host API above. The test extension uses the step-1 skeleton and the step-2
lifecycle functions.
