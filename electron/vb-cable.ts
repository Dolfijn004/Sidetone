/**
 * Install VB-CABLE, the free virtual audio cable from VB-Audio, when the user
 * presses the button in Audio routing.
 *
 * VB-Audio allows this: "We allow the distribution of the VB-CABLE package AS IS
 * together with your application ... VB-CABLE may also be embedded in your
 * installer and deployed through a silent installation process, provided that our
 * donationware model remains applicable." (vb-audio.com/Services/licensing.htm)
 *
 * Nothing of the driver ships with Sidetone. The app downloads the vendor's own
 * package, compares it with a fixed hash, and runs the vendor's signed setup with
 * its silent switches. The two sentences the licence asks for are in the window
 * (src/index.html) and the README.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';

const VB_CABLE_URL = 'https://download.vb-audio.com/Download_CABLE/VBCABLE_Driver_Pack46.zip';
/** The pack as served on 2026-12-12. A different file never runs. */
const VB_CABLE_SHA256 = 'bc44e8974191a5a2427d6c979e2dab08dbb09925f3f435dfa2f0ba3e45b6eb90';

const MAX_BYTES = 4 * 1024 * 1024;
const DOWNLOAD_TIMEOUT_MS = 60_000;
const UNPACK_TIMEOUT_MS = 120_000;
/** The setup asks for admin rights, and a person may think before answering. */
const SETUP_TIMEOUT_MS = 10 * 60_000;
const SETUP_NAME = 'VBCABLE_Setup_x64.exe';
/** Windows' ERROR_CANCELLED: the user said no to the admin prompt. */
const ERROR_CANCELLED = 1223;

export type CableInstallState = {
  status: 'downloading' | 'checking' | 'unpacking' | 'installing' | 'error';
  message: string;
};

export type CableInstallResult = { ok: boolean; message: string };

async function downloadPack(): Promise<Buffer> {
  const response = await fetch(VB_CABLE_URL, {
    redirect: 'follow',
    signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`VB-CABLE could not be downloaded (HTTP ${response.status}).`);
  // The pack must come from VB-Audio, even after a redirect.
  const host = new URL(response.url).hostname;
  if (host !== 'vb-audio.com' && !host.endsWith('.vb-audio.com')) {
    throw new Error('VB-CABLE could not be downloaded from VB-Audio.');
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error('VB-CABLE could not be downloaded.');
  const chunks: Buffer[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BYTES) {
      await reader.cancel().catch(() => {});
      throw new Error('The VB-CABLE download was larger than expected, so nothing changed.');
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

/** One PowerShell command, with the script as a single argument so no shell quotes it. */
function powershell(script: string, timeoutMs: number): Promise<{ code: number; timedOut: boolean }> {
  return new Promise((resolve, reject) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      windowsHide: true,
    });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeoutMs);
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? -1, timedOut });
    });
  });
}

const quote = (value: string): string => `'${value.replace(/'/g, "''")}'`;

async function unpack(zip: string, workDir: string): Promise<string> {
  // A setup from an earlier run may still hold its files, so each run gets its own folder.
  const dir = path.join(workDir, `pack-${Date.now()}`);
  await fsp.mkdir(dir, { recursive: true });
  const result = await powershell(
    `Expand-Archive -LiteralPath ${quote(zip)} -DestinationPath ${quote(dir)} -Force`,
    UNPACK_TIMEOUT_MS,
  );
  if (result.timedOut || result.code !== 0) {
    throw new Error('The VB-CABLE package could not be unpacked, so nothing changed.');
  }
  return dir;
}

/**
 * Run the vendor's setup with its silent switches. The exit code means nothing
 * documented, so only a refusal or a timeout counts as a failure here.
 */
async function runSetup(exe: string): Promise<{ code: number; timedOut: boolean }> {
  const script =
    `try { $p = Start-Process -FilePath ${quote(exe)} -ArgumentList '-i','-h' -Verb RunAs -Wait -PassThru; ` +
    `exit $p.ExitCode } catch { exit ${ERROR_CANCELLED} }`;
  return powershell(script, SETUP_TIMEOUT_MS);
}

export async function installVbCable(
  workDir: string,
  onState: (state: CableInstallState) => void,
): Promise<CableInstallResult> {
  const zip = path.join(workDir, 'VBCABLE_Driver_Pack46.zip');
  // A setup that ran out of time may still be running, so its files stay.
  let keepWorkDir = false;
  try {
    onState({ status: 'downloading', message: 'Downloading VB-CABLE…' });
    const bytes = await downloadPack();

    onState({ status: 'checking', message: 'Checking the download…' });
    const hash = createHash('sha256').update(bytes).digest('hex');
    if (hash !== VB_CABLE_SHA256) {
      throw new Error(
        'The VB-CABLE download did not match its check, so nothing changed. ' +
          'You can install it yourself from vb-cable.com.',
      );
    }

    await fsp.mkdir(workDir, { recursive: true });
    await fsp.writeFile(zip, bytes);

    onState({ status: 'unpacking', message: 'Unpacking VB-CABLE…' });
    const dir = await unpack(zip, workDir);
    const setup = path.join(dir, SETUP_NAME);
    try {
      await fsp.access(setup);
    } catch {
      throw new Error('The VB-CABLE package did not contain its setup program.');
    }

    onState({ status: 'installing', message: 'Windows asks for permission…' });
    const run = await runSetup(setup);
    if (run.code === ERROR_CANCELLED) {
      return { ok: false, message: 'Windows did not allow the install, so nothing changed.' };
    }
    if (run.timedOut) {
      keepWorkDir = true;
      return {
        ok: false,
        message:
          'The VB-CABLE setup did not finish in time. It may still be running, so its files are kept ' +
          `in ${dir}. Restart Windows. Then press Install VB-CABLE again if the cable is still missing.`,
      };
    }
    return { ok: true, message: 'VB-CABLE setup finished.' };
  } catch (err) {
    const message = (err as Error).message;
    onState({ status: 'error', message });
    return { ok: false, message };
  } finally {
    // The vendor's setup registers its own uninstall entry, so the copy is not needed.
    if (!keepWorkDir) await fsp.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}
