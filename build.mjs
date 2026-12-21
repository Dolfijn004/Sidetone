import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const tsc = join(root, 'node_modules', 'typescript', 'bin', 'tsc');

execFileSync(process.execPath, [tsc, '-p', 'tsconfig.main.json'], { cwd: root, stdio: 'inherit' });
execFileSync(process.execPath, [tsc, '-p', 'tsconfig.renderer.json'], { cwd: root, stdio: 'inherit' });

const out = join(root, 'dist', 'renderer');
mkdirSync(out, { recursive: true });
for (const file of ['index.html', 'styles.css', 'app-icon.png']) {
  copyFileSync(join(root, 'src', file), join(out, file));
}
// The release notes travel with the app for the What's new window.
const notesDir = join(root, 'release-notes');
const notesOut = join(root, 'dist', 'release-notes');
mkdirSync(notesOut, { recursive: true });
for (const file of readdirSync(notesDir)) {
  if (file.endsWith('.md')) copyFileSync(join(notesDir, file), join(notesOut, file));
}

console.log('Build complete.');
