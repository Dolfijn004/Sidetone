// Manual check on a real deck, driven through the app's own window.
//
// Start the app with a debugging port, then run this:
//   npx electron . --remote-debugging-port=9222
//   node scripts/deck-live-test.mjs
//
// It switches the deck on, points the six keys at the first six pads, presses
// keys 1-6 through the window, and prints what the deck card showed after each
// press. Nothing is committed to the repository that this file changes.

const PORT = Number(process.env.CDP_PORT ?? 9222);
const OUT = process.argv.find((arg) => arg.startsWith('--out='))?.slice(6) ?? '';
const ENABLE_ONLY = process.argv.includes('--enable-only');

async function findPage() {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${PORT}/json`);
      const targets = await response.json();
      const page = targets.find((target) => target.type === 'page');
      if (page) return page;
    } catch {
      /* the app is still starting */
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`no page target on port ${PORT}`);
}

function client(url) {
  const socket = new WebSocket(url);
  let nextId = 1;
  const pending = new Map();
  const ready = new Promise((resolve, reject) => {
    socket.addEventListener('open', () => resolve());
    socket.addEventListener('error', (event) => reject(new Error(String(event.message ?? 'socket error'))));
  });
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    const entry = pending.get(message.id);
    if (!entry) return;
    pending.delete(message.id);
    if (message.error) entry.reject(new Error(message.error.message));
    else entry.resolve(message.result);
  });
  return {
    ready,
    send(method, params = {}) {
      const id = nextId;
      nextId += 1;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        socket.send(JSON.stringify({ id, method, params }));
      });
    },
    close() {
      socket.close();
    },
  };
}

const page = await findPage();
const cdp = client(page.webSocketDebuggerUrl);
await cdp.ready;
await cdp.send('Runtime.enable');

async function evaluate(expression) {
  const result = await cdp.send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.exception?.description ?? 'evaluation failed');
  }
  return result.result.value;
}

async function press(key) {
  const code = `Digit${key}`;
  await cdp.send('Input.dispatchKeyEvent', {
    type: 'rawKeyDown',
    key,
    code,
    windowsVirtualKeyCode: 48 + Number(key),
    nativeVirtualKeyCode: 48 + Number(key),
  });
  await cdp.send('Input.dispatchKeyEvent', {
    type: 'keyUp',
    key,
    code,
    windowsVirtualKeyCode: 48 + Number(key),
    nativeVirtualKeyCode: 48 + Number(key),
  });
}

const transcript = [];
const step = (name, value) => {
  transcript.push({ name, value });
  console.log(`${name}: ${typeof value === 'string' ? value : JSON.stringify(value)}`);
};

// 1. Read the first six pads from the library.
const pads = await evaluate(`
  Array.from(document.querySelectorAll('#grid .pad'))
    .slice(0, 6)
    .map((pad) => ({ id: pad.dataset.id, name: pad.querySelector('.padName')?.textContent ?? '' }))
`);
step('first six pads', pads);

// 2. Open the Deck page, switch the deck on (unless it already is) and wait.
await evaluate(`document.getElementById('navDeck').click()`);
await new Promise((resolve) => setTimeout(resolve, 400));
await evaluate(`if (!document.getElementById('chkDeck').checked) document.getElementById('chkDeck').click()`);
await new Promise((resolve) => setTimeout(resolve, 2500));
const stateText = () =>
  evaluate(`document.getElementById('deckPage')?.querySelector('.deckState')?.textContent ?? ''`);
step('deck state', await stateText());

if (ENABLE_ONLY) {
  cdp.close();
  process.exit(0);
}

// The vendor app may still hold the deck; ask once more after it is closed.
if (/Stream Dock app/i.test(await stateText())) {
  await evaluate(`Array.from(document.querySelectorAll('#deckPage .btn')).find((b) => b.textContent === 'Check again')?.click()`);
  await new Promise((resolve) => setTimeout(resolve, 3000));
  step('deck state after check again', await stateText());
}

// 3. Point the first five keys at a pad, then point the last one at a pad
// through the page itself, the way a hand would.
for (let slot = 0; slot < pads.length - 1; slot += 1) {
  await evaluate(`window.api.setDeckControl('key', ${slot}, ${JSON.stringify(pads[slot].id)})`);
}
await new Promise((resolve) => setTimeout(resolve, 500));
const lastSlot = pads.length - 1;
const picked = await evaluate(`(() => {
  const pick = document.querySelectorAll('#deckPage .deckSlotPick')[${lastSlot}];
  if (!pick) return 'no picker';
  pick.value = ${JSON.stringify(pads[lastSlot]?.id ?? '')};
  pick.dispatchEvent(new Event('change', { bubbles: true }));
  return pick.selectedOptions[0]?.textContent ?? '';
})()`);
step(`key ${lastSlot + 1} picked on the page`, picked);
await new Promise((resolve) => setTimeout(resolve, 800));
step(
  'deck slots',
  await evaluate(`Array.from(document.querySelectorAll('#deckPage .deckSlotPick')).slice(0, 6).map((pick) => pick.selectedOptions[0]?.textContent ?? '')`),
);

// 4. Draw every key and remember the picture it had when it was idle.
const idle = await evaluate(`Array.from(document.querySelectorAll('#deckPage .deckSlotImg')).map((img) => img.src)`);
step('idle images', idle.map((src) => `${src.length} chars`));

// 5. Press keys 1-6 in the window and read the playing state each time.
const plays = [];
for (let index = 0; index < pads.length; index += 1) {
  await press(String(index + 1));
  await new Promise((resolve) => setTimeout(resolve, 700));
  const state = await evaluate(`({
    voices: document.getElementById('voices')?.textContent ?? '',
    image: document.querySelectorAll('#deckPage .deckSlotImg')[${index}]?.src ?? '',
  })`);
  const changed = state.image !== idle[index];
  plays.push({ key: index + 1, pad: pads[index]?.name, voices: state.voices, deckImageChanged: changed });
  await press(String(index + 1));
  await new Promise((resolve) => setTimeout(resolve, 400));
}
step('presses', plays);

// 6. Save the six pictures the deck got, so they can be looked at.
if (OUT) {
  const { writeFileSync, mkdirSync } = await import('node:fs');
  const { join } = await import('node:path');
  mkdirSync(OUT, { recursive: true });
  for (let slot = 0; slot < idle.length; slot += 1) {
    const base64 = idle[slot].split(',')[1] ?? '';
    writeFileSync(join(OUT, `key-${slot + 1}.jpg`), Buffer.from(base64, 'base64'));
  }
  step('saved pictures', OUT);
}

cdp.close();
