import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

/**
 * The few pieces that are genuinely different on Linux. Kept apart from main.ts
 * so the platform branch lives in one place and can be tested without Electron.
 */

export const isWindows = process.platform === 'win32';

/** yt-dlp publishes a separate standalone binary per platform. */
export function ytDlpTarget(): { file: string; url: string } {
  return isWindows
    ? { file: 'yt-dlp.exe', url: 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe' }
    : {
        file: 'yt-dlp_linux',
        url: 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux',
      };
}

export type EspeakVoice = { id: string; name: string; culture: string; gender: string };

/**
 * Parse the table that `espeak-ng --voices` prints:
 * Pty Language Age/Gender VoiceName File Other Languages
 */
export function parseEspeakVoices(output: string): EspeakVoice[] {
  const voices: EspeakVoice[] = [];
  const seen = new Set<string>();
  for (const line of output.split(/\r?\n/)) {
    const fields = line.trim().split(/\s+/);
    if (fields.length < 4 || !/^\d+$/.test(fields[0])) continue;
    const id = fields[1];
    const name = fields[3];
    if (!id || !name || seen.has(id)) continue;
    seen.add(id);
    voices.push({
      id,
      name,
      culture: id,
      gender: fields[2] === 'M' ? 'Male' : fields[2] === 'F' ? 'Female' : '',
    });
  }
  return voices;
}

/** Windows rates run from -10 to 10; espeak-ng takes words per minute (default 175). */
export function espeakRate(rate: number): number {
  return Math.round(175 + Math.max(-10, Math.min(10, rate)) * 10);
}

/**
 * Electron's setLoginItemSettings does nothing on Linux, so the app writes the
 * XDG autostart entry itself: $XDG_CONFIG_HOME/autostart, or ~/.config/autostart.
 */
export function autostartFile(env: NodeJS.ProcessEnv = process.env, home = os.homedir()): string {
  const configured = env.XDG_CONFIG_HOME;
  const config = configured && path.isAbsolute(configured) ? configured : path.join(home, '.config');
  return path.join(config, 'autostart', 'sidetone.desktop');
}

/** One Exec argument, quoted the way the desktop entry spec asks. */
export function desktopExecArg(value: string): string {
  return `"${value.replace(/[\\"`$]/g, (char) => `\\${char}`)}"`;
}

export function autostartEntry(exec: string, args: string[] = []): string {
  return [
    '[Desktop Entry]',
    'Type=Application',
    'Name=Sidetone',
    'Comment=Soundboard for Discord, games and voice chat',
    `Exec=${[exec, ...args].map(desktopExecArg).join(' ')}`,
    'Terminal=false',
    'X-GNOME-Autostart-enabled=true',
    '',
  ].join('\n');
}

/** Write the entry when the setting is on, and remove it when it is off. */
export async function setLinuxAutostart(
  enabled: boolean,
  exec: string,
  args: string[] = [],
  file = autostartFile(),
): Promise<void> {
  if (!enabled) {
    await fsp.unlink(file).catch((err) => {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    });
    return;
  }
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.writeFile(file, autostartEntry(exec, args), 'utf8');
}
