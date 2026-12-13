// Reads the update panel of the running app and drives the update steps.
// Usage: node package-check.mjs <step> [port]
//   state    the update state as it is
//   verify   read a finished run from a file: verify out.jsonl <version> [linux]
//   check    ask for a check and wait for the answer
//   download start the download and wait until it is ready
//   install  install the update (the AppImage replaces itself)
import { readFileSync } from 'node:fs';
import { connect } from './cdp.mjs';

const step = process.argv[2] ?? 'state';
const port = Number(process.argv[3] ?? 9222);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// The release check runs this on the file the steps above wrote. No app is needed.
if (step === 'verify') {
  const file = process.argv[3];
  const version = process.argv[4] ?? '';
  // Only the Linux install test has an X11 window to read a class from.
  const wantClass = process.argv[5] === 'linux';
  const rows = readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  const app = rows.find((row) => row.step === 'version');
  const problems = [];
  if (!app) problems.push('the app did not answer on the debug port');
  else {
    if (app.title !== 'Sidetone') problems.push(`the window title is ${app.title || 'empty'}`);
    // Read the version from the app itself. The page shows it too, but the label
    // starts as a placeholder and can lag behind the first update state.
    const reported = String(app.panel?.currentVersion ?? '').trim();
    if (version && reported !== version) {
      problems.push(`the app reports ${reported || 'no version'}, not ${version}`);
    }
  }
  if (wantClass) {
    const wm = rows.find((row) => row.step === 'window-class');
    if (!wm) problems.push('the window class check did not run');
    else if (!wm.ok) problems.push('the window class does not match StartupWMClass in the entry');
  }
  if (problems.length) {
    for (const problem of problems) console.log(`FAIL ${problem}`);
    process.exit(1);
  }
  console.log(`PASS the app answered as ${app.panel?.currentVersion ?? app.label}`);
  process.exit(0);
}

const cdp = await connect(port, { timeout: 120000 });

async function state() {
  return cdp.evaluate('window.api.getUpdateState()');
}

async function settle(want, ms = 90000) {
  const end = Date.now() + ms;
  let last = await state();
  while (Date.now() < end) {
    if (want.includes(last.status)) return last;
    await wait(500);
    last = await state();
  }
  return last;
}

let result;
if (step === 'check') {
  await cdp.evaluate('window.api.checkForUpdates()');
  result = await settle(['available', 'up-to-date', 'error', 'ready']);
} else if (step === 'download') {
  await cdp.evaluate('window.api.downloadUpdate()');
  result = await settle(['ready', 'error'], 180000);
} else if (step === 'install') {
  await cdp.evaluate('window.api.installUpdate()');
  result = { step: 'install', sent: true };
} else if (step === 'version') {
  result = {
    step: 'version',
    panel: await state(),
    title: await cdp.evaluate('document.title'),
    label: await cdp.evaluate("document.querySelector('.appVersion')?.textContent ?? ''"),
  };
} else {
  result = { step: 'state', state: await state() };
}

process.stdout.write(`${JSON.stringify(result)}\n`);
cdp.close();
// The app quits on install, which can leave the socket half open. Leave anyway.
process.exit(0);
