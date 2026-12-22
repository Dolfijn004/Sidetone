import {
  EXTENSION_ICON_MAX_BYTES,
  EXTENSION_PACKAGE_MAX_BYTES,
  extensionError,
  extensionErrorMessage,
  validateExtensionIndex,
  type ExtensionError,
  type ExtensionIndexEntry,
  type ExtensionIndexResult,
} from '../src/shared/extensions.js';

/** The one place where the public extension index URL lives. */
export const EXTENSION_INDEX_URL =
  'https://raw.githubusercontent.com/Dolfijn004/Sidetone/main/extensions/index.json';

export const EXTENSION_INDEX_MAX_BYTES = 512 * 1024;
export const EXTENSION_ASSET_MAX_BYTES = EXTENSION_PACKAGE_MAX_BYTES;
const INDEX_TIMEOUT_MS = 15_000;
const ASSET_TIMEOUT_MS = 60_000;
const ICON_TIMEOUT_MS = 15_000;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export type FetchLike = typeof fetch;

type FetchResult = { ok: true; bytes: Buffer } | { ok: false; message: string };

async function cancelBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    /* the response is already closed or unreadable */
  }
}

async function fetchLimited(
  url: string,
  maxBytes: number,
  timeoutMs: number,
  fetchImpl: FetchLike,
  redirect: RequestRedirect = 'follow',
): Promise<FetchResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, { redirect, signal: controller.signal });
    if (!response.ok) {
      await cancelBody(response);
      return { ok: false, message: `HTTP ${response.status}` };
    }
    const contentLength = response.headers?.get?.('content-length');
    const declared = contentLength ? Number(contentLength) : NaN;
    if (Number.isFinite(declared) && declared > maxBytes) {
      await cancelBody(response);
      return { ok: false, message: `the download is larger than ${maxBytes} bytes` };
    }
    const reader =
      response.body && typeof response.body.getReader === 'function'
        ? response.body.getReader()
        : null;
    if (reader) {
      const chunks: Buffer[] = [];
      let total = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value || value.byteLength === 0) continue;
          total += value.byteLength;
          if (total > maxBytes) {
            await reader.cancel().catch(() => undefined);
            return { ok: false, message: `the download is larger than ${maxBytes} bytes` };
          }
          chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
        }
      } catch (err) {
        await reader.cancel().catch(() => undefined);
        throw err;
      } finally {
        try {
          reader.releaseLock();
        } catch {
          /* already released */
        }
      }
      return { ok: true, bytes: Buffer.concat(chunks, total) };
    }
    const data = Buffer.from(await response.arrayBuffer());
    if (data.length > maxBytes) {
      return { ok: false, message: `the download is larger than ${maxBytes} bytes` };
    }
    return { ok: true, bytes: data };
  } catch (err) {
    return { ok: false, message: extensionErrorMessage(err) };
  } finally {
    clearTimeout(timer);
  }
}

/** GitHub release asset URL for one validated index entry. */
export function extensionAssetUrl(entry: Pick<ExtensionIndexEntry, 'repo' | 'releaseTag' | 'asset'>): string {
  const [owner, repo] = entry.repo.split('/');
  return `https://github.com/${encodeURIComponent(owner ?? '')}/${encodeURIComponent(repo ?? '')}/releases/download/${encodeURIComponent(entry.releaseTag)}/${encodeURIComponent(entry.asset)}`;
}

export type ExtensionAssetResult =
  | { ok: true; bytes: Buffer }
  | { ok: false; error: ExtensionError };

/** Read and validate the index from main. A broken or missing index is an error result, never a throw. */
export async function fetchExtensionIndex(fetchImpl: FetchLike = fetch): Promise<ExtensionIndexResult> {
  const response = await fetchLimited(EXTENSION_INDEX_URL, EXTENSION_INDEX_MAX_BYTES, INDEX_TIMEOUT_MS, fetchImpl);
  if (!response.ok) {
    return {
      ok: false,
      extensions: [],
      error: extensionError('INDEX_UNAVAILABLE', `Could not read the extension index: ${response.message}.`),
    };
  }

  let raw: unknown;
  try {
    raw = JSON.parse(response.bytes.toString('utf8'));
  } catch {
    return {
      ok: false,
      extensions: [],
      error: extensionError('INDEX_UNAVAILABLE', 'The extension index is not valid JSON.'),
    };
  }

  const checked = validateExtensionIndex(raw);
  if (!checked.ok) {
    return {
      ok: false,
      extensions: [],
      error: extensionError('INDEX_UNAVAILABLE', `The extension index is invalid: ${checked.errors.join('; ')}`),
    };
  }
  return { ok: true, extensions: checked.value.extensions };
}

/** Download the release asset named by the index entry. No token is used. */
export async function downloadExtensionAsset(
  entry: ExtensionIndexEntry,
  fetchImpl: FetchLike = fetch,
): Promise<ExtensionAssetResult> {
  const response = await fetchLimited(
    extensionAssetUrl(entry),
    EXTENSION_ASSET_MAX_BYTES,
    ASSET_TIMEOUT_MS,
    fetchImpl,
  );
  if (!response.ok) {
    return {
      ok: false,
      error: extensionError('DOWNLOAD_FAILED', `Could not download extension "${entry.id}": ${response.message}.`),
    };
  }
  return { ok: true, bytes: response.bytes };
}

export type ExtensionIconDownloadResult =
  | { ok: true; bytes: Buffer }
  | { ok: false; error: ExtensionError };

/**
 * Download the optional index icon from the extension's own GitHub repository.
 * Redirects are rejected, the size is capped like the manifest icon and the
 * bytes must start with the PNG signature. The page only ever receives a data URL.
 */
export async function downloadExtensionIcon(
  entry: Pick<ExtensionIndexEntry, 'id' | 'iconUrl'>,
  fetchImpl: FetchLike = fetch,
): Promise<ExtensionIconDownloadResult> {
  if (typeof entry.iconUrl !== 'string' || entry.iconUrl.length === 0) {
    return {
      ok: false,
      error: extensionError('ASSET_MISSING', `Extension "${entry.id}" has no icon URL in the index.`),
    };
  }
  const response = await fetchLimited(
    entry.iconUrl,
    EXTENSION_ICON_MAX_BYTES,
    ICON_TIMEOUT_MS,
    fetchImpl,
    'error',
  );
  if (!response.ok) {
    return {
      ok: false,
      error: extensionError(
        'DOWNLOAD_FAILED',
        `Could not download the icon for extension "${entry.id}": ${response.message}.`,
      ),
    };
  }
  if (
    response.bytes.length < PNG_SIGNATURE.length ||
    !response.bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)
  ) {
    return {
      ok: false,
      error: extensionError(
        'DOWNLOAD_FAILED',
        `The icon for extension "${entry.id}" is not a PNG image.`,
      ),
    };
  }
  return { ok: true, bytes: response.bytes };
}
