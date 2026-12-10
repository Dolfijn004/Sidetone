// Checks the hold rule against the running app and a real deck.
//
// Start the app with the inject hook open, then run this:
//   SIDETONE_DECK_INJECT=1 npx electron . --remote-debugging-port=9222
//   node scripts/deck-hold-live.mjs
//
// The script feeds the same reports the deck sends, so the decoder, the layout,
// the repeat loop, the player and the key pictures are the real ones; only the
// finger is missing. A 250 ms beep is imported for the rhythm check and deleted
// again at the end, so the library is left as it was.
//
// Every measurement prints the number of voices the player holds, so the beats
// and the stop show up as a series of numbers.

const PORT = Number(process.env.CDP_PORT ?? 9222);
const BEEP_NAME = 'deck-repeat-check';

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

/** 1.5 s of 880 Hz as a mono 16-bit WAV: short, and long enough to count the beats. */
function beepWav() {
  const rate = 44100;
  const samples = Math.round(rate * 1.5);
  const data = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i += 1) {
    const fade = Math.min(1, i / 400, (samples - i) / 400);
    const value = Math.sin((2 * Math.PI * 880 * i) / rate) * 0.5 * fade;
    data.writeInt16LE(Math.round(value * 32767), i * 2);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]).toString('base64');
}

const page = await findPage();
const socket = new WebSocket(page.webSocketDebuggerUrl);
let nextId = 1;
const pending = new Map();
await new Promise((resolve, reject) => {
  socket.addEventListener('open', resolve);
  socket.addEventListener('error', reject);
});
socket.addEventListener('message', (event) => {
  const message = JSON.parse(event.data);
  const entry = pending.get(message.id);
  if (!entry) return;
  pending.delete(message.id);
  entry(message.result);
});
const send = (method, params = {}) =>
  new Promise((resolve) => {
    const id = nextId++;
    pending.set(id, resolve);
    socket.send(JSON.stringify({ id, method, params }));
  });

async function evaluate(expression) {
  const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? 'failed');
  return result.result.value;
}

/** One report the way the deck sends it: "ACK", the code, then the state. */
async function report(code, down) {
  const bytes = [0x41, 0x43, 0x4b, 0, 0, 0, 0, 0, 0, code, down ? 1 : 0, 0, 0];
  const ok = await evaluate(`window.api.injectDeckReport(${JSON.stringify(bytes)})`);
  if (!ok) throw new Error('the inject hook is closed; restart the app with SIDETONE_DECK_INJECT=1');
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const count = async () => {
  const text = await evaluate(`document.getElementById('voices')?.textContent ?? ''`);
  const match = /(\d+)/.exec(text);
  return match ? Number(match[1]) : 0;
};
const stopAll = async () => {
  await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  await sleep(900);
};
const step = (name, value) => {
  console.log(`${name}: ${typeof value === 'string' ? value : JSON.stringify(value)}`);
};

// Import a short beep, then reload the window so the page knows the sound.
const made = await evaluate(`(async () => {
  const bin = atob(${JSON.stringify(beepWav())});
  const data = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) data[i] = bin.charCodeAt(i);
  const result = await window.api.importBuffers([{ name: '${BEEP_NAME}.wav', data }]);
  return result.created.map((sound) => ({ id: sound.id, name: sound.name }));
})()`);
step('check sound made', made.map((sound) => sound.name));
await send('Page.reload', { ignoreCache: true });
await sleep(5000);

await evaluate(`document.getElementById('navDeck').click()`);
await sleep(400);
await evaluate(`if (!document.getElementById('chkDeck').checked) document.getElementById('chkDeck').click()`);
await sleep(2500);
step('deck state', await evaluate(`document.querySelector('#deckPage .deckState')?.textContent ?? ''`));
step('rule on the page', await evaluate(`document.querySelector('.deckRule')?.textContent ?? ''`));
step('repeat tempo (ms)', await evaluate(`(/(\\d+) ms/.exec(document.querySelector('.deckRule')?.textContent ?? '') ?? [])[1] ?? '?'`));

const sounds = await evaluate(`(async () => (await window.api.getLibrary()).sounds.map((sound) => ({ id: sound.id, name: sound.name, duration: sound.duration })))()`);
const beep = sounds.find((sound) => sound.name.startsWith('deck repeat check')) ?? sounds.find((sound) => sound.id === made[0]?.id);
const track = sounds.find((sound) => sound.id !== beep?.id);
step('beep', `${beep?.name} (${beep?.duration}s)`);
step('track for the stop', track?.name);
if (!beep) throw new Error('the check sound did not land in the library');

await evaluate(`window.api.setDeckControl('key', 0, ${JSON.stringify(beep.id)})`);
await evaluate(`window.api.setDeckControl('key', 1, ${JSON.stringify(track.id)})`);
await sleep(700);

// Warm the beep, so a decode does not slow the first beat.
await report(0x01, true);
await report(0x01, false);
await sleep(900);
await stopAll();
step('voices before the hold', await count());

// 1. Hold key 1: the beep starts again and again, nothing is cut off.
const curve = [];
const started = Date.now();
await report(0x01, true);
for (let tick = 0; tick < 26; tick += 1) {
  await sleep(30);
  curve.push([Date.now() - started, await count()]);
}
await report(0x01, false);
step('held for', `${Date.now() - started} ms`);
step('voices while held', curve.map(([at, held]) => `${at}ms:${held}`).join(' '));

const beats = [];
let previous = 0;
for (const [at, held] of curve) {
  if (held > previous) beats.push(at);
  previous = held;
}
step('a new start at', beats);
step('gap between starts (ms)', beats.slice(1).map((at, index) => at - beats[index]));

// Letting go stops the repeating.
const released = await count();
await sleep(2000);
step('voices right after release', released);
step('voices 2 s after release, the tone is over', await count());

// 2. The tone has finished on its own; the next press starts it, it is not a stop.
const quiet = await count();
await report(0x01, true);
await report(0x01, false);
await sleep(200);
step('voices before the restart', quiet);
step('voices 200 ms after a press on a finished tone', await count());
await stopAll();

// 3. A track stops on its own second press, and a third press starts it again.
await report(0x02, true);
await report(0x02, false);
await sleep(3000);
step('track playing on key 2', await count());
await report(0x02, true);
await report(0x02, false);
await sleep(1500);
step('track after the second press', await count());
await report(0x02, true);
await report(0x02, false);
await sleep(3000);
step('track after the third press', await count());
await stopAll();

// Put the library back the way it was.
for (const sound of sounds.filter((entry) => entry.name.startsWith('deck repeat check'))) {
  await evaluate(`window.api.deleteSound(${JSON.stringify(sound.id)})`);
}
await evaluate(`window.api.setDeckControl('key', 0, '')`);
await sleep(600);
step('sounds in the library after the check', await evaluate(`(async () => (await window.api.getLibrary()).sounds.length)()`));

socket.close();
