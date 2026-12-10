// Reads the update panel of the running app and drives the update steps.
// Usage: node package-check.mjs <step> [port]
//   state    the update state as it is
//   check    ask for a check and wait for the answer
//   download start the download and wait until it is ready
//   install  install the update (the AppImage replaces itself)
//   tray     the tray fields the window knows about
import { connect } from './cdp.mjs';

const step = process.argv[2] ?? 'state';
const port = Number(process.argv[3] ?? 9222);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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
