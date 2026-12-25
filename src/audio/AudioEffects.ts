import type { AcousticEnvironment } from '../types/engine';

export interface EnvironmentMeta {
  id: AcousticEnvironment;
  label: string;
  description: string;
  wetGain: number;
  dryGain: number;
  durationS: number;
  decayRate: number;
  lpHz: number;
  predelayMs: number;
}

export const ACOUSTIC_ENVIRONMENTS: EnvironmentMeta[] = [
  {
    id: 'dyno_cell',
    label: 'Dyno Test Cell',
    description: 'Tight treated concrete cell with short crisp wall reflections.',
    wetGain: 0.24,
    dryGain: 0.96,
    durationS: 0.55,
    decayRate: 5.8,
    lpHz: 4600,
    predelayMs: 4,
  },
  {
    id: 'trackside',
    label: 'Trackside Pit Wall',
    description: 'Open-air racing circuit with slapback off the concrete grandstand wall.',
    wetGain: 0.30,
    dryGain: 0.94,
    durationS: 1.05,
    decayRate: 3.4,
    lpHz: 6200,
    predelayMs: 22,
  },
  {
    id: 'tunnel',
    label: 'Concrete Tunnel',
    description: 'Long reverberant highway bore amplifying exhaust bark and overrun pops.',
    wetGain: 0.56,
    dryGain: 0.85,
    durationS: 2.15,
    decayRate: 1.9,
    lpHz: 3800,
    predelayMs: 14,
  },
  {
    id: 'cabin',
    label: 'Driver Cabin',
    description: 'Interior firewall acoustics emphasizing low-end drone and mechanical whine.',
    wetGain: 0.28,
    dryGain: 0.88,
    durationS: 0.32,
    decayRate: 8.5,
    lpHz: 1850,
    predelayMs: 2,
  },
  {
    id: 'anechoic',
    label: 'Dry Anechoic Lab',
    description: 'Zero artificial room coloration for pure engine acoustics inspection.',
    wetGain: 0.0,
    dryGain: 1.0,
    durationS: 0.12,
    decayRate: 12,
    lpHz: 16000,
    predelayMs: 0,
  },
];

export function getEnvironmentMeta(id: AcousticEnvironment): EnvironmentMeta {
  return ACOUSTIC_ENVIRONMENTS.find((e) => e.id === id) ?? ACOUSTIC_ENVIRONMENTS[0];
}

/**
 * Generates a realistic deterministic stereo room impulse response buffer
 * with early reflections and exponentially decaying diffuse tail.
 */
export function createImpulseResponse(
  ctx: BaseAudioContext,
  environment: AcousticEnvironment
): AudioBuffer {
  const meta = getEnvironmentMeta(environment);
  const sampleRate = ctx.sampleRate;
  const length = Math.max(256, Math.round(meta.durationS * sampleRate));
  const buffer = ctx.createBuffer(2, length, sampleRate);

  let seed = 0x517cc1b7 ^ length;
  const nextRand = (): number => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return ((seed >>> 0) / 0xffffffff) * 2 - 1;
  };

  const predelaySamples = Math.round((meta.predelayMs / 1000) * sampleRate);
  const lpAlpha = Math.exp((-2 * Math.PI * meta.lpHz) / sampleRate);

  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let prev = 0;
    for (let i = predelaySamples; i < length; i++) {
      const t = (i - predelaySamples) / sampleRate;
      const env = Math.exp(-meta.decayRate * t);
      const raw = nextRand() * env * 0.45;
      prev = raw * (1 - lpAlpha) + prev * lpAlpha;
      data[i] = prev;
    }

    // Warm smoothed early reflections (1.4 ms raised-cosine pulses eliminate metallic single-sample slap)
    const reflectionTimesMs =
      environment === 'tunnel'
        ? [11, 23, 39, 64, 98, 145]
        : environment === 'trackside'
          ? [22, 48, 86, 138]
          : environment === 'dyno_cell'
            ? [5, 11, 18, 27]
            : environment === 'cabin'
              ? [2, 5, 9]
              : [];

    const kernelLen = Math.max(8, Math.round(sampleRate * 0.0016));
    for (let r = 0; r < reflectionTimesMs.length; r++) {
      const centerIdx = Math.round(((reflectionTimesMs[r] + (ch === 1 ? 2.1 : 0)) / 1000) * sampleRate);
      const peakGain = (0.28 / (r + 1)) * (r % 2 === 0 ? 1 : -0.78);
      for (let k = 0; k < kernelLen; k++) {
        const idx = centerIdx + k;
        if (idx >= length) break;
        const win = 0.5 - 0.5 * Math.cos((2 * Math.PI * k) / (kernelLen - 1));
        data[idx] += (peakGain * win) / (kernelLen * 0.28);
      }
    }
  }

  return buffer;
}
