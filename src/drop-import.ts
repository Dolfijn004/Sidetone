/** Helpers for deciding what a drag onto the window carries and where it goes. */

export type DropFileKind = 'audio' | 'pack' | 'unsupported';

export const PACK_EXT = 'sbpack';

/** Classify one dropped file by its extension, using the audio types the app accepts. */
export function dropFileKind(name: string, audioExtensions: ReadonlySet<string>): DropFileKind {
  const base = String(name ?? '').trim().replace(/^.*[\\/]/, '');
  const dot = base.lastIndexOf('.');
  const ext = dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
  if (audioExtensions.has(ext)) return 'audio';
  if (ext === PACK_EXT) return 'pack';
  return 'unsupported';
}

/**
 * True only for a drag that comes from outside the app with files. Internal drags
 * (pads, collections, waves) must never open the import drop zone or import data.
 */
export function isExternalFileDrag(
  dataTransfer: { types?: ArrayLike<string> | null } | null | undefined,
  internalDrag: boolean,
): boolean {
  if (internalDrag) return false;
  const types = dataTransfer?.types;
  if (!types) return false;
  for (let i = 0; i < types.length; i += 1) {
    if (types[i] === 'Files') return true;
  }
  return false;
}
