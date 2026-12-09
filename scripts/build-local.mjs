#!/usr/bin/env node
// Builds an installer for local use.
//
// The file name ends in "-local", so this build can never be mistaken for a
// release. A release build uses `npm run dist:release` and keeps the plain
// `Soundboard-Setup-<version>.exe` name.
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const LOCAL_ARTIFACT = 'Soundboard-Setup-${version}-local.${ext}';

function run(script, args) {
  execFileSync(process.execPath, [join(root, script), ...args], { cwd: root, stdio: 'inherit' });
}

run(join('scripts', 'check-gpl.mjs'), []);
run('build.mjs', []);
run(join('node_modules', 'electron-builder', 'cli.js'), [
  '--win',
  'nsis',
  '--publish',
  'never',
  `--config.nsis.artifactName=${LOCAL_ARTIFACT}`,
]);

console.log('\nLocal installer ready in release/. The name ends in "-local", so it is not a release build.');
