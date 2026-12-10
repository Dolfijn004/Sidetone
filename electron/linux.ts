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
