/**
 * Integrated loudness (ITU-R BS.1770 / EBU R128) and peak for one audio buffer.
 * K-weighting is the two-stage filter from libebur128, computed for the actual
 * sample rate. Gating follows the standard: 400 ms blocks, 75% overlap, a
 * -70 LUFS absolute gate and a -10 LU relative gate.
 */

export type Loudness = { lufs: number; peak: number };

export const TARGET_LUFS = -16;
const ABSOLUTE_GATE = -70;
const RELATIVE_GATE = -10;
const BLOCK_SECONDS = 0.4;
const STEP_SECONDS = 0.1;

type Coeff = { b0: number; b1: number; b2: number; a1: number; a2: number };

/** Stage 1: high shelf (the "pre-filter" in BS.1770). */
function shelfCoefficients(sampleRate: number): Coeff {
  const f0 = 1681.974450955533;
  const gainDb = 3.999843853973347;
  const q = 0.7071752369554196;
  const k = Math.tan((Math.PI * f0) / sampleRate);
  const vh = Math.pow(10, gainDb / 20);
  const vb = Math.pow(vh, 0.4996667741545416);
  const a0 = 1 + k / q + k * k;
  return {
    b0: (vh + (vb * k) / q + k * k) / a0,
    b1: (2 * (k * k - vh)) / a0,
    b2: (vh - (vb * k) / q + k * k) / a0,
    a1: (2 * (k * k - 1)) / a0,
    a2: (1 - k / q + k * k) / a0,
  };
}

/** Stage 2: high-pass ("RLB" filter). */
function highPassCoefficients(sampleRate: number): Coeff {
  const f0 = 38.13547087602444;
  const q = 0.5003270373238773;
  const k = Math.tan((Math.PI * f0) / sampleRate);
  const a0 = 1 + k / q + k * k;
  return {
    b0: 1 / a0,
    b1: -2 / a0,
    b2: 1 / a0,
    a1: (2 * (k * k - 1)) / a0,
    a2: (1 - k / q + k * k) / a0,
  };
}

function filterInPlace(data: Float32Array, c: Coeff): void {
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < data.length; i += 1) {
    const x0 = data[i];
    const y0 = c.b0 * x0 + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
    data[i] = y0;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
  }
}

function applyStage(source: Float32Array, c: Coeff): Float32Array {
  const out = new Float32Array(source.length);
  out.set(source);
  filterInPlace(out, c);
  return out;
}

/** Peak of the sample stream, with a cubic oversample so inter-sample peaks count. */
function channelPeak(data: Float32Array): number {
  let peak = 0;
  for (let i = 0; i < data.length; i += 1) {
    const value = Math.abs(data[i]);
    if (value > peak) peak = value;
  }
  for (let i = 1; i < data.length - 2; i += 1) {
    const p0 = data[i - 1];
    const p1 = data[i];
    const p2 = data[i + 1];
    const p3 = data[i + 2];
    for (let step = 1; step < 4; step += 1) {
      const t = step / 4;
      const t2 = t * t;
      const t3 = t2 * t;
      const value = Math.abs(
        0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3),
      );
      if (value > peak) peak = value;
    }
  }
  return peak;
}

function energyToLufs(energy: number): number {
  return -0.691 + 10 * Math.log10(Math.max(energy, 1e-12));
}

export function analyzeChannels(channels: Float32Array[], sampleRate: number): Loudness {
  if (!channels.length || !(sampleRate > 0)) return { lufs: Number.NaN, peak: 0 };

  const length = channels[0].length;
  if (!length) return { lufs: Number.NaN, peak: 0 };

  let peak = 0;
  for (const channel of channels) {
    const channelPeakValue = channelPeak(channel);
    if (channelPeakValue > peak) peak = channelPeakValue;
  }

  const shelf = shelfCoefficients(sampleRate);
  const highPass = highPassCoefficients(sampleRate);
  const weighted = channels.map((channel) => {
    const stage = applyStage(channel, shelf);
    filterInPlace(stage, highPass);
    return stage;
  });

  const blockLength = Math.max(1, Math.round(BLOCK_SECONDS * sampleRate));
  const stepLength = Math.max(1, Math.round(STEP_SECONDS * sampleRate));

  const energies: number[] = [];
  if (length < blockLength) {
    // Shorter than one 400 ms block: use the whole clip as a single block.
    let sum = 0;
    for (const channel of weighted) {
      for (let i = 0; i < length; i += 1) sum += channel[i] * channel[i];
    }
    energies.push(sum / length);
  } else {
    for (let start = 0; start + blockLength <= length; start += stepLength) {
      let sum = 0;
      for (const channel of weighted) {
        for (let i = start; i < start + blockLength; i += 1) sum += channel[i] * channel[i];
      }
      energies.push(sum / blockLength);
    }
  }

  const loudness = energies.map(energyToLufs);
  const aboveAbsolute = energies.filter((_, index) => loudness[index] > ABSOLUTE_GATE);
  if (!aboveAbsolute.length) return { lufs: Number.NaN, peak };

  const absoluteMean = aboveAbsolute.reduce((sum, value) => sum + value, 0) / aboveAbsolute.length;
  const relativeThreshold = energyToLufs(absoluteMean) + RELATIVE_GATE;
  const gated = energies.filter((_, index) => loudness[index] > ABSOLUTE_GATE && loudness[index] > relativeThreshold);
  const pool = gated.length ? gated : aboveAbsolute;
  const mean = pool.reduce((sum, value) => sum + value, 0) / pool.length;
  return { lufs: energyToLufs(mean), peak };
}

/** Gain that brings a measured sound to the pad target, capped so the peak stays under -1 dBFS. */
export function loudnessGain(lufs: number | undefined, peak: number | undefined): number | undefined {
  if (lufs === undefined || !Number.isFinite(lufs)) return undefined;
  let gain = Math.pow(10, (TARGET_LUFS - lufs) / 20);
  gain = Math.max(0.1, Math.min(4, gain));
  if (peak !== undefined && Number.isFinite(peak) && peak > 0) gain = Math.min(gain, 0.891 / peak);
  return gain;
}
