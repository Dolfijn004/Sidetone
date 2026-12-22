import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  EXTENSION_INDEX_URL,
  extensionAssetUrl,
  type FetchLike,
} from './extensions-index.js';
import { validateExtensionIndex } from '../src/shared/extensions.js';

/**
 * Local test mode for the Extensions page. It serves the test index and the
 * fixture zip from tests/fixtures/extensions instead of the network, so the
 * development app can show and install the test extension without filling the
 * production index. It is never active in a packaged app.
 */
export function isExtensionTestMode(
  argv: readonly string[],
  env: NodeJS.ProcessEnv,
  packaged: boolean,
): boolean {
  if (packaged) return false;
  if (argv.includes('--test-extensions')) return true;
  return env.SIDETONE_EXTENSIONS_TEST === '1';
}

export function localExtensionFixturesDir(appPath: string): string {
  return path.join(appPath, 'tests', 'fixtures', 'extensions');
}

function isInside(root: string, target: string): boolean {
  const prefix = root.endsWith(path.sep) ? root : `${root}${path.sep}`;
  return target.startsWith(prefix);
}

export function createLocalExtensionFetch(fixturesDir: string): FetchLike {
  const root = path.resolve(fixturesDir);
  const indexFile = path.join(root, 'test-index.json');
  const readIndex = (): unknown => JSON.parse(fs.readFileSync(indexFile, 'utf8')) as unknown;
  return async (input) => {
    const url = String(input);
    if (url === EXTENSION_INDEX_URL) {
      try {
        const bytes = fs.readFileSync(indexFile);
        return new Response(new Uint8Array(bytes), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      } catch {
        return new Response('missing', { status: 404 });
      }
    }
    try {
      const checked = validateExtensionIndex(readIndex());
      if (checked.ok) {
        for (const entry of checked.value.extensions) {
          if (entry.iconUrl && url === entry.iconUrl) {
            const fileName = path.basename(new URL(entry.iconUrl).pathname);
            const iconPath = path.resolve(root, entry.id, fileName);
            if (!isInside(root, iconPath)) return new Response('not found', { status: 404 });
            try {
              const bytes = fs.readFileSync(iconPath);
              return new Response(new Uint8Array(bytes), {
                status: 200,
                headers: { 'content-type': 'image/png' },
              });
            } catch {
              return new Response('not found', { status: 404 });
            }
          }
          if (url !== extensionAssetUrl(entry)) continue;
          const assetPath = path.resolve(root, entry.asset);
          if (!isInside(root, assetPath)) return new Response('not found', { status: 404 });
          const bytes = fs.readFileSync(assetPath);
          return new Response(new Uint8Array(bytes), {
            status: 200,
            headers: { 'content-type': 'application/zip' },
          });
        }
      }
    } catch {
      return new Response('not found', { status: 404 });
    }
    // Test mode never falls through to the network.
    return new Response('not found', { status: 404 });
  };
}
