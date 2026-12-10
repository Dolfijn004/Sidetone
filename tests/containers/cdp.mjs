// Small Chrome DevTools Protocol client: enough to drive the app window from a
// test script without adding a dependency. Node's own http, net and crypto only.
import crypto from 'node:crypto';
import http from 'node:http';
import net from 'node:net';

function getJson(port, path) {
  return new Promise((resolve, reject) => {
    const request = http.get({ host: '127.0.0.1', port, path }, (response) => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => (body += chunk));
      response.on('end', () => {
        try {
          resolve(JSON.parse(body));
        } catch {
          reject(new Error(`bad JSON from ${path}: ${body.slice(0, 200)}`));
        }
      });
    });
    request.on('error', reject);
    request.setTimeout(2000, () => request.destroy(new Error('timeout')));
  });
}

class Socket {
  constructor(socket) {
    this.socket = socket;
    this.buffer = Buffer.alloc(0);
    this.handlers = new Map();
    this.nextId = 1;
    this.closed = false;
    socket.on('data', (chunk) => {
      this.buffer = Buffer.concat([this.buffer, chunk]);
      this.drain();
    });
    socket.on('close', () => {
      this.closed = true;
    });
  }

  drain() {
    for (;;) {
      if (this.buffer.length < 2) return;
      const first = this.buffer[0];
      const second = this.buffer[1];
      const opcode = first & 0x0f;
      let length = second & 0x7f;
      let offset = 2;
      if (length === 126) {
        if (this.buffer.length < 4) return;
        length = this.buffer.readUInt16BE(2);
        offset = 4;
      } else if (length === 127) {
        if (this.buffer.length < 10) return;
        length = Number(this.buffer.readBigUInt64BE(2));
        offset = 10;
      }
      const masked = (second & 0x80) !== 0;
      if (masked) offset += 4;
      if (this.buffer.length < offset + length) return;
      const payload = this.buffer.subarray(offset, offset + length);
      this.buffer = this.buffer.subarray(offset + length);
      if (opcode === 0x1) this.onmessage(payload.toString('utf8'));
      else if (opcode === 0x9) this.frame(0xa, payload);
      else if (opcode === 0x8) {
        this.closed = true;
        this.socket.end();
        return;
      }
    }
  }

  frame(opcode, data) {
    const mask = crypto.randomBytes(4);
    let header;
    if (data.length < 126) {
      header = Buffer.from([0x80 | opcode, 0x80 | data.length]);
    } else if (data.length < 65536) {
      header = Buffer.alloc(4);
      header[0] = 0x80 | opcode;
      header[1] = 0x80 | 126;
      header.writeUInt16BE(data.length, 2);
    } else {
      header = Buffer.alloc(10);
      header[0] = 0x80 | opcode;
      header[1] = 0x80 | 127;
      header.writeBigUInt64BE(BigInt(data.length), 2);
    }
    const masked = Buffer.alloc(data.length);
    for (let index = 0; index < data.length; index += 1) masked[index] = data[index] ^ mask[index % 4];
    this.socket.write(Buffer.concat([header, mask, masked]));
  }

  send(text) {
    this.frame(0x1, Buffer.from(text, 'utf8'));
  }

  onmessage(text) {
    let message;
    try {
      message = JSON.parse(text);
    } catch {
      return;
    }
    if (message.id && this.handlers.has(message.id)) {
      const { resolve, reject } = this.handlers.get(message.id);
      this.handlers.delete(message.id);
      if (message.error) reject(new Error(`${message.error.message} (${message.error.code})`));
      else resolve(message.result);
    }
  }

  command(method, params = {}) {
    const id = this.nextId;
    this.nextId += 1;
    return new Promise((resolve, reject) => {
      this.handlers.set(id, { resolve, reject });
      this.send(JSON.stringify({ id, method, params }));
      setTimeout(() => {
        if (this.handlers.has(id)) {
          this.handlers.delete(id);
          reject(new Error(`CDP timeout for ${method}`));
        }
      }, 60000);
    });
  }
}

async function openSocket(port, url) {
  const key = crypto.randomBytes(16).toString('base64');
  const socket = net.connect(port, '127.0.0.1');
  await new Promise((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('error', reject);
  });
  socket.write(
    `GET ${url} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n` +
      `Sec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`,
  );
  let head = Buffer.alloc(0);
  while (!head.includes('\r\n\r\n')) {
    const chunk = await new Promise((resolve) => socket.once('data', resolve));
    head = Buffer.concat([head, chunk]);
  }
  const text = head.toString('latin1');
  if (!/^HTTP\/1\.1 101/.test(text)) throw new Error(`websocket refused: ${text.split('\r\n')[0]}`);
  const rest = head.subarray(head.indexOf('\r\n\r\n') + 4);
  const client = new Socket(socket);
  if (rest.length) {
    client.buffer = Buffer.from(rest);
    client.drain();
  }
  return client;
}

export async function connect(port, { timeout = 60000 } = {}) {
  const start = Date.now();
  let target = null;
  while (Date.now() - start < timeout) {
    try {
      const list = await getJson(port, '/json/list');
      target = list.find((entry) => entry.type === 'page' && String(entry.url).startsWith('app://')) ?? list.find((entry) => entry.type === 'page');
      if (target?.webSocketDebuggerUrl) break;
    } catch {
      /* the app is still starting */
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  if (!target?.webSocketDebuggerUrl) throw new Error('no debuggable page');
  const path = new URL(target.webSocketDebuggerUrl).pathname;
  const client = await openSocket(port, path);
  await client.command('Runtime.enable');
  await client.command('Page.enable');

  async function evaluate(expression) {
    const result = await client.command('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    });
    if (result.exceptionDetails) {
      const detail = result.exceptionDetails.exception?.description ?? result.exceptionDetails.text;
      throw new Error(`eval failed: ${detail}`);
    }
    return result.result?.value;
  }

  async function waitFor(expression, ms = 30000) {
    const end = Date.now() + ms;
    let last;
    while (Date.now() < end) {
      last = await evaluate(expression).catch((err) => err.message);
      if (last) return last;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error(`waitFor timed out: ${expression} (last: ${JSON.stringify(last)})`);
  }

  async function click(selector) {
    const box = await evaluate(`(() => {
      const element = document.querySelector(${JSON.stringify(selector)});
      if (!element) return null;
      element.scrollIntoView({ block: 'center' });
      const rect = element.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, w: rect.width, h: rect.height };
    })()`);
    if (!box || !box.w) throw new Error(`cannot click ${selector}`);
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
      await client.command('Input.dispatchMouseEvent', {
        type,
        x: box.x,
        y: box.y,
        button: type === 'mouseMoved' ? 'none' : 'left',
        clickCount: type === 'mouseMoved' ? 0 : 1,
      });
    }
    return box;
  }

  async function screenshot(file) {
    const { data } = await client.command('Page.captureScreenshot', { format: 'png' });
    const { writeFile } = await import('node:fs/promises');
    await writeFile(file, Buffer.from(data, 'base64'));
    return file;
  }

  return { evaluate, waitFor, click, screenshot, command: client.command, close: () => client.socket.end() };
}
