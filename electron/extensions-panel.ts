import { EXTENSION_PANEL_SCHEME, isExtensionId } from '../src/shared/extensions.js';

/**
 * The panel is a single self-contained HTML file. The header blocks every
 * network and subresource load; inline script and style are allowed because
 * the iframe itself is sandboxed without same-origin access. The main process
 * also limits frame navigation to the panel's own fixed URL.
 */
export const EXTENSION_PANEL_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; base-uri 'none'; form-action 'none'; object-src 'none'";

/**
 * True when a subframe may navigate from its current URL to the target URL.
 * The only allowed target is a panel URL; a frame that already shows a panel
 * may only reload its own panel URL, not load another extension's panel or a
 * remote page.
 */
export function isAllowedPanelFrameNavigation(currentUrl: string, targetUrl: string): boolean {
  let target: URL;
  try {
    target = new URL(targetUrl);
  } catch {
    return false;
  }
  if (
    target.protocol !== `${EXTENSION_PANEL_SCHEME}:` ||
    !isExtensionId(target.hostname) ||
    target.pathname !== '/panel.html' ||
    target.search !== '' ||
    target.hash !== ''
  ) {
    return false;
  }
  if (!currentUrl || currentUrl === 'about:blank') return true;
  let current: URL;
  try {
    current = new URL(currentUrl);
  } catch {
    return false;
  }
  return (
    current.protocol === target.protocol &&
    current.hostname === target.hostname &&
    current.pathname === target.pathname &&
    current.search === '' &&
    current.hash === ''
  );
}

/** Answer one sidetone-panel:// request from the installed panel file. */
export async function extensionPanelResponse(
  requestUrl: string,
  readPanel: (id: string) => Promise<string | null>,
): Promise<Response> {
  let url: URL;
  try {
    url = new URL(requestUrl);
  } catch {
    return new Response('Not found', { status: 404 });
  }
  const id = url.hostname;
  if (
    url.protocol !== `${EXTENSION_PANEL_SCHEME}:` ||
    !isExtensionId(id) ||
    url.pathname !== '/panel.html' ||
    url.search !== '' ||
    url.hash !== ''
  ) {
    return new Response('Not found', { status: 404 });
  }
  let html: string | null;
  try {
    html = await readPanel(id);
  } catch {
    html = null;
  }
  if (html === null) return new Response('Not found', { status: 404 });
  return new Response(html, {
    status: 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': EXTENSION_PANEL_CSP,
      'cache-control': 'no-store',
    },
  });
}
