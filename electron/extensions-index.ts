import {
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

export type FetchLike = typeof fetch;

type FetchResult = { ok: true; bytes: Buffer } | { ok: false; message: string };

async function fetchLimited(
  url: string,
  maxBytes: number,
  timeoutMs: number,
  fetchImpl: FetchLike,
): Promise<FetchResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, { redirect: 'follow', signal: controller.signal });
    if (!response.ok) return { ok: false, message: `HTTP ${response.status}` };
    const contentLength = response.headers?.get?.('content-length');
    const declared = contentLength ? Number(contentLength) : NaN;
    if (Number.isFinite(declared) && declared > maxBytes) {
      return { ok: false, message: `the download is larger than ${maxBytes} bytes` };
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
