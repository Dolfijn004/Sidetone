import { EXTENSION_PANEL_SCHEME, isExtensionId } from '../src/shared/extensions.js';

/**
 * The panel is a single self-contained HTML file. The header blocks every
 * network and frame load; inline script and style are allowed because the
 * iframe itself is sandboxed without same-origin access.
 */
export const EXTENSION_PANEL_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; base-uri 'none'; form-action 'none'; object-src 'none'";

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
