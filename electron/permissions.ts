/** Permissions the Sidetone window may use: microphone, speaker picker and screen capture. */
export const ALLOWED_APP_PERMISSIONS = new Set([
  'media',
  'audioCapture',
  'speaker-selection',
  'display-capture',
]);

/**
 * Only the main frame of the Sidetone app page may get a permission. The
 * sandboxed extension panel runs in a subframe with an opaque origin and gets
 * none.
 */
export function isAllowedAppPermission(request: {
  permission: string;
  isMainFrame?: boolean;
  requestingUrl?: string | null;
  requestingOrigin?: string | null;
}): boolean {
  if (!ALLOWED_APP_PERMISSIONS.has(request.permission)) return false;
  if (request.isMainFrame !== true) return false;
  const candidate = request.requestingUrl || request.requestingOrigin || '';
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return false;
  }
  return url.protocol === 'app:' && url.host === 'soundboard';
}
