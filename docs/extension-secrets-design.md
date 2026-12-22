# Extension secrets: safe storage for Camera FX

Date: 2026-12-20
Status: host side implemented on branch extensions-infrastructure; the Camera FX
follow-up and the Windows/Linux manual smoke test are still open.

## Goal and scope

Give extensions a small, host-owned place for passwords and tokens, so Camera
FX can keep its OBS WebSocket password without reading `SIDETONE_OBS_PASSWORD`
from the environment. The host stores each secret encrypted with the operating
system key store. The user enters secrets in the extension's details page, and
an extension can only read names its own manifest declares. Saved values never
go back to the renderer.

This is for first-party extensions, which run in the main process with full
Sidetone rights. It gives them a clean encrypted path, not a sandbox.

## Approach

Use Electron's built-in `safeStorage` in the main process (`app.whenReady()`
must have run) and store encrypted values in
`<userData>/extension-secrets.json`, separate from `extensions.json`.

| OS | Backing store | Rule |
| --- | --- | --- |
| Windows | DPAPI, tied to the Windows user | Require `isEncryptionAvailable()`. |
| macOS | Keychain item for Sidetone | Require `isEncryptionAvailable()`. |
| Linux | `gnome_libsecret` or KWallet (`kwallet`, `kwallet5`, `kwallet6`) | Require `isEncryptionAvailable()` and a backend that is not `basic_text` or `unknown`. |

On Linux, `basic_text` means no usable key store or an unrecognized desktop
session, even when a keyring is installed; Electron then only obfuscates data.
`unknown` means the call ran before the app was ready. Never call
`setUsePlainTextEncryption`. A user on a minimal session may need a recognized
desktop or the flag `--password-store=gnome_libsecret` or
`--password-store=kwallet`.

Other options rejected:

- **Environment variable only:** awkward for users and visible to child
  processes. It is the current workaround.
- **Plain file or a password field in `settings`:** values would land in
  `extensions.json`, form code or `extension-data`, and in copies of those
  files.
- **`keytar` or a custom master-password vault:** a new native dependency, or
  unlock and recovery work that is too large for this step.

## Manifest

An optional `secrets` list sits next to `settings`:

```json
"secrets": [
  {
    "name": "obs.password",
    "title": "OBS WebSocket password",
    "description": "Used to log in to OBS WebSocket."
  }
]
```

At most 10 secrets per extension. Names are unique flat keys of 1 to 64
characters: lowercase letters and digits with single dots or hyphens. `title`
is required (1 to 80 characters), `description` is optional (at most 200), and
unknown fields are rejected. Old manifests stay valid, and there are no
per-sound secrets.

## Storage and failure rules

```json
{
  "version": 1,
  "extensions": {
    "sidetone-camera-fx": {
      "obs.password": {
        "scheme": "safeStorage-v1",
        "value": "<base64 of the encrypted bytes>"
      }
    }
  }
}
```

One module, `ExtensionsSecretsStore`, owns the file format, validation, the
cipher, atomic writes and the run-only `unreadable` marks. The manager and host
call it; they do not touch the file or `safeStorage` directly.

- `value` is base64 of `safeStorage.encryptString(plaintext)`; the file never
  holds plaintext. `scheme` leaves room for re-encryption. Write through a temp
  file with mode `0600` where supported, then rename.
- Add `SECRET_STORE_UNAVAILABLE` to the shared error codes. When the key store
  is unavailable, saving fails with that code, existing ciphertext stays, and
  reads return `null`. There is no plaintext fallback. Clear still works.
- A value is 1 to 4096 characters and is not trimmed; spaces can be part of a
  password. Saving an empty value is invalid; Clear removes the entry.
- A damaged file is copied aside as `extension-secrets.json.corrupt-<timestamp>`
  (ciphertext only), logged as a warning, and the app starts with no secrets.
- If one value cannot be decrypted, keep its ciphertext and return `null`. Mark
  it `unreadable` for this run only; Save, Clear or a restart clears the mark.
  The details page must not decrypt entries just to fill in this mark.
- A failed write keeps the old value and does not reload the extension.
- No value or ciphertext enters `extensions.json`, `settings`, choices,
  extension data, host log lines, host error messages or profile and soundpack
  exports.

## API, UI and lifecycle

An extension gets a frozen, read-only handle in `onEnable` and `onSignal`:

```ts
context.secrets.get(name: string): Promise<string | null>
```

- A declared name returns the decrypted string, or `null` when it is not set,
  cleared, unreadable or unavailable. An invalid or undeclared name rejects
  with `INVALID_CONFIG`. There is no `list`, `set`, `delete` or `getAll`;
  `onDisable` has no secret access.
- Extensions read a secret in `onEnable` and keep it in memory only while
  active. They must not copy it into `dataDirectory`, settings, logs or errors.
- The host pauses the enable and Test timeouts while `secrets.get` is inside
  the OS key store, so an unlock prompt does not count toward the 10-second
  enable limit or the 5-second Test limit.

Only the user changes secrets:

- When the manifest declares secrets, the details view gets a `Secrets`
  section: title, description, a masked input (`type="password"`, no
  autocomplete or spellcheck), and `Save` and `Clear` buttons.
- The details result contains only `{ name, title, description, configured,
  unreadable }` per secret and whether storage is available. It never returns a
  saved value. After a successful save the input is cleared; the value stays
  out of page state and cached details.
- New IPC calls `extensions:saveSecret` and `extensions:clearSecret` use the
  existing trusted-sender check. The manager validates the extension id,
  declared name, value length and installed manifest.
- Saving or clearing while the extension is off only writes the file. While it
  is active, the host reloads it, like saving settings, so `onEnable` sees the
  new state. A failed reload turns the toggle off and stores the error.
- If storage is unavailable, `Save` is disabled and the page explains that a
  system keyring (GNOME Keyring or KWallet) is needed, naming the Linux flag if
  useful. Status text shows `Not set`, `Saved` or `Saved, but cannot be read`.

Lifecycle rules:

- Turning an extension off keeps its secrets. Enabling it reads them again.
- An in-place update keeps declared secrets and deletes entries whose names
  the new manifest no longer declares, before the update reports success. If
  that write fails, the update fails and the previous version and secrets stay.
- `Remove` deletes the extension's secrets. Its confirmation says:
  `Remove <name>? This deletes the installed files and saved secrets. Your
  per-sound choices stay.` A fresh install after removal starts with no secrets.
- Remove order: stop the host, delete the install folder, delete the secret
  entries, then save `extensions.json` without the record. If deleting the
  folder fails, keep the record in `Error` with the toggle off and leave the
  secrets untouched so a retry can finish. If the folder is already gone but
  deleting secrets or saving state fails, keep the record in `Error` with the
  toggle off; a later Remove retries the remaining steps. Success leaves no
  folder, secret entry or record behind.
- Secrets are not portable across machines or OS users.

## Camera FX

Camera FX declares one secret and reads it when it enables:

```json
"secrets": [
  {
    "name": "obs.password",
    "title": "OBS WebSocket password",
    "description": "Used to log in to OBS WebSocket."
  }
]
```

```js
export async function onEnable(context) {
  const password = await context.secrets.get('obs.password');
  if (password === null) return { status: 'needs_setup' };
  // Connect to OBS WebSocket with the password.
}
```

- Remove the `SIDETONE_OBS_PASSWORD` read entirely. Do not keep it as a silent
  fallback, so a stale environment value cannot hide a missing secret.
- When the user saves a password, the reload lets `onEnable` become `ready`. A
  wrong password reports `OBS_AUTH_FAILED`.
- Check that `context.secrets` exists. An older host rejects the new `secrets`
  field anyway, so ship the host change before the Camera FX release. Camera FX
  is still private, so no public upgrade path is needed.
- Update the Camera FX README and manifest docs: remove environment variable
  instructions and point to Details → Secrets.

## Security properties

Protects against plaintext in the data folder, `extensions.json`, extension
data, profile and pack exports, and host-controlled logs and errors; other OS
users reading the file (Windows DPAPI, file mode on Linux); and other apps
reading the macOS Keychain item without user approval.

Does not protect against other processes or apps under the same logged-in user
(especially on Windows, where DPAPI lets that user decrypt), a compromised main
process, or a malicious extension. An extension can still copy a secret into
its own files or leak it through `context.log` or a thrown error; the host does
not redact arbitrary extension text. First-party extensions have full app
rights until the sandbox exists. Memory dumps, keyloggers and someone watching
the screen are also out of scope.

## Implementation outline and checks

1. Shared contract and `ExtensionsSecretsStore`, with an injectable
   encrypt/decrypt pair so tests never touch a real key store.
2. Host handle, manager save/clear/prune/remove, IPC and details metadata.
3. `Secrets` section, remove confirmation, docs.
4. Camera FX manifest and code, README update.

Focused tests: plaintext never hits disk and values survive a fresh load;
per-extension namespaces; undeclared names reject; update prunes removed names;
unavailable and Linux `basic_text` refuse save without fallback while Clear
works; failed writes keep old values; damaged files, decryption failures and
`unreadable` reset; save/clear reload only when active; failed reload turns the
extension off; Remove retries partial cleanup; details never contain a value;
inputs are masked and Save is disabled without storage.

Manual smoke test on Windows and Linux: save an OBS password, restart Sidetone
and reach `Ready` without `SIDETONE_OBS_PASSWORD`; check that no plaintext
appears in the data folder, logs or a profile backup. On Linux without a
keyring, check the refusal message.

## Out of scope

Extensions writing or rotating secrets, sharing secrets, export/import or sync,
per-sound secrets, showing a saved value again, and enforcing access for
third-party extensions before the sandbox exists.
