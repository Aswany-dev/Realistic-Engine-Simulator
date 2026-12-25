import type { EngineSpec, EngineTuning, ExhaustAcousticParams } from '../types/engine';

interface ExhaustPreset {
  lowpassHz: number;
  feedbackMult: number;
  dampingDelta: number;
  chamberFreqHz: number;
  chamberQ: number;
  chamberGainDb: number;
  flowEfficiency: number;
  brightnessMult: number;
  overrunMult: number;
  gain: number;
  crossBias: number;
}

const EXHAUST_PRESETS: Record<EngineTuning['exhaustType'], ExhaustPreset> = {
  stock_touring: {
    lowpassHz: 2400,
    feedbackMult: 0.72,
    dampingDelta: 0.16,
    chamberFreqHz: 175,
    chamberQ: 1.6,
    chamberGainDb: 3.5,
    flowEfficiency: 0.94,
    brightnessMult: 0.78,
    overrunMult: 0.35,
    gain: 0.78,
    crossBias: 0.25,
  },
  sport_catback: {
    lowpassHz: 4800,
    feedbackMult: 0.94,
    dampingDelta: 0.04,
    chamberFreqHz: 255,
    chamberQ: 2.0,
    chamberGainDb: 4.5,
    flowEfficiency: 1.02,
    brightnessMult: 1.06,
    overrunMult: 0.95,
    gain: 0.95,
    crossBias: 0.14,
  },
  chambered_muscle: {
    lowpassHz: 3900,
    feedbackMult: 1.02,
    dampingDelta: 0.0,
    chamberFreqHz: 138,
    chamberQ: 2.8,
    chamberGainDb: 6.5,
    flowEfficiency: 1.0,
    brightnessMult: 0.96,
    overrunMult: 1.15,
    gain: 1.04,
    crossBias: -0.06,
  },
  titanium_race: {
    lowpassHz: 8400,
    feedbackMult: 1.08,
    dampingDelta: -0.10,
    chamberFreqHz: 620,
    chamberQ: 3.1,
    chamberGainDb: 5.5,
    flowEfficiency: 1.07,
    brightnessMult: 1.32,
    overrunMult: 1.1,
    gain: 1.08,
    crossBias: 0.18,
  },
  straight_pipe: {
    lowpassHz: 11800,
    feedbackMult: 1.05,
    dampingDelta: -0.12,
    chamberFreqHz: 410,
    chamberQ: 1.8,
    chamberGainDb: 4.0,
    flowEfficiency: 1.09,
    brightnessMult: 1.42,
    overrunMult: 1.4,
    gain: 1.16,
    crossBias: -0.12,
  },
  expansion_chamber: {
    lowpassHz: 9200,
    feedbackMult: 1.16,
    dampingDelta: -0.18,
    chamberFreqHz: 1350,
    chamberQ: 5.2,
    chamberGainDb: 7.5,
    flowEfficiency: 1.12,
    brightnessMult: 1.38,
    overrunMult: 0.8,
    gain: 1.08,
    crossBias: 0.0,
  },
  open_stubs: {
    lowpassHz: 9600,
    feedbackMult: 0.65,
    dampingDelta: -0.06,
    chamberFreqHz: 310,
    chamberQ: 1.4,
    chamberGainDb: 3.2,
    flowEfficiency: 1.08,
    brightnessMult: 1.24,
    overrunMult: 1.25,
    gain: 1.2,
    crossBias: -0.35,
  },
  diesel_stack: {
    lowpassHz: 3400,
    feedbackMult: 0.88,
    dampingDelta: 0.12,
    chamberFreqHz: 92,
    chamberQ: 2.3,
    chamberGainDb: 6.2,
    flowEfficiency: 1.02,
    brightnessMult: 0.84,
    overrunMult: 0.25,
    gain: 1.06,
    crossBias: 0.28,
  },
};

const HEADER_FLOW: Record<EngineTuning['headerType'], { flow: number; crossMix: number; brightness: number; lenScale: number }> = {
  cast_manifold: { flow: 0.96, crossMix: 0.05, brightness: 0.86, lenScale: 0.72 },
  equal_length: { flow: 1.03, crossMix: 0.22, brightness: 1.14, lenScale: 1.0 },
  unequal_length: { flow: 0.99, crossMix: 0.12, brightness: 0.88, lenScale: 1.15 },
  tri_y: { flow: 1.02, crossMix: 0.18, brightness: 1.02, lenScale: 1.08 },
  long_tube: { flow: 1.05, crossMix: 0.06, brightness: 1.05, lenScale: 1.32 },
  inconel_f1: { flow: 1.09, crossMix: 0.30, brightness: 1.38, lenScale: 0.82 },
  individual_stubs: { flow: 1.06, crossMix: -0.45, brightness: 1.22, lenScale: 0.55 },
};

const INTAKE_FLOW: Record<EngineTuning['intakeType'], number> = {
  stock_airbox: 0.97,
  cold_air_cone: 1.01,
  itb_trumpets: 1.06,
  velocity_stacks: 1.08,
  compressor_plenum: 1.03,
};

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export function computeExhaustParams(spec: EngineSpec, tuning: EngineTuning): ExhaustAcousticParams {
  const ex = EXHAUST_PRESETS[tuning.exhaustType];
  const hd = HEADER_FLOW[tuning.headerType];
  const intakeFlow = INTAKE_FLOW[tuning.intakeType];

  // Exhaust valve (0..1) and muffler level (0..1) smoothly open up the pipe.
  const openFactor = clamp(tuning.exhaustValve * 0.65 + (1 - tuning.mufflerLevel) * 0.55, 0.08, 1.25);

  const bankCrossMix = clamp(spec.acoustics.bankCrossMix + ex.crossBias + hd.crossMix, 0, 0.98);
  const pipeLengthM = clamp(spec.acoustics.pipeLengthM * hd.lenScale * (0.85 + 0.3 * tuning.displacementScale), 0.35, 4.2);

  // Keep 4-stroke waveguide feedback natural (no metallic comb ringing) while preserving singing 2-stroke expansion chambers.
  const isTwoStrokeChamber = spec.cycleDeg === 360 && !spec.isRotary;
  const rawFeedback = isTwoStrokeChamber
    ? spec.acoustics.waveguideFeedback * ex.feedbackMult * (0.86 + 0.16 * openFactor)
    : spec.acoustics.waveguideFeedback * ex.feedbackMult * (0.48 + 0.16 * openFactor);
  const waveguideFeedback = isTwoStrokeChamber
    ? clamp(rawFeedback, 0.42, 0.82)
    : clamp(rawFeedback, 0.14, 0.44);
  const waveguideDamping = clamp(
    spec.acoustics.waveguideDamping +
      ex.dampingDelta +
      tuning.mufflerLevel * 0.24 -
      tuning.exhaustValve * 0.10 +
      (isTwoStrokeChamber ? -0.04 : 0.10),
    0.16,
    0.90
  );

  // Muffler cutoff sweeps dynamically with valve and muffler settings.
  const lowpassCutoffHz = clamp(
    ex.lowpassHz * (0.36 + 0.78 * openFactor) * (tuning.exhaustType === 'stock_touring' ? 0.88 : 1.05),
    950,
    14800
  );

  const chamberFreqHz = clamp(ex.chamberFreqHz / Math.sqrt(tuning.displacementScale), 55, 2600);
  const chamberQ = clamp(ex.chamberQ * (tuning.exhaustType === 'expansion_chamber' ? 1.05 : 0.75 + 0.4 * tuning.mufflerLevel), 0.8, 7.2);
  const chamberGainDb = ex.chamberGainDb * (0.55 + 0.55 * tuning.mufflerLevel);

  const forceEqualRunners = tuning.headerType === 'equal_length' || tuning.headerType === 'inconel_f1';
  const forceUnequalRunners = tuning.headerType === 'unequal_length';

  // Physical runner asymmetry for UEL boxer rumble (~1.06m vs 0.40m -> ~1.4 ms @ 470 m/s).
  let runnerScaleL = hd.lenScale;
  let runnerScaleR = hd.lenScale;
  if (forceUnequalRunners && !forceEqualRunners) {
    runnerScaleL = 1.62;
    runnerScaleR = 0.68;
  } else if (forceEqualRunners) {
    runnerScaleL = hd.lenScale;
    runnerScaleR = hd.lenScale;
  }

  return {
    bankCrossMix,
    pipeLengthM,
    waveguideFeedback,
    waveguideDamping,
    lowpassCutoffHz,
    chamberFreqHz,
    chamberQ,
    chamberGainDb,
    runnerScaleL,
    runnerScaleR,
    forceEqualRunners,
    forceUnequalRunners,
    flowEfficiency: ex.flowEfficiency * hd.flow * intakeFlow,
    brightnessMult: ex.brightnessMult * hd.brightness * (0.68 + 0.46 * openFactor),
    overrunMult: ex.overrunMult * (0.55 + 0.65 * openFactor),
    exhaustGain: ex.gain * (0.62 + 0.48 * openFactor),
  };
}

/**
 * Returns the physical runner delay delta in milliseconds between bank 0 and bank 1
 * at the given exhaust gas speed (m/s).
 */
export function computeBankRunnerDelayMs(
  spec: EngineSpec,
  tuning: EngineTuning,
  waveSpeedMps = 480
): { bank0Ms: number; bank1Ms: number; deltaMs: number } {
  const params = computeExhaustParams(spec, tuning);
  let sum0 = 0;
  let count0 = 0;
  let sum1 = 0;
  let count1 = 0;

  for (const evt of spec.firingEvents) {
    const baseLen = params.forceEqualRunners
      ? spec.firingEvents.reduce((acc, e) => acc + e.runnerLengthM, 0) / spec.firingEvents.length
      : evt.runnerLengthM;

    if (evt.bank === 0) {
      sum0 += baseLen * params.runnerScaleL;
      count0++;
    } else {
      sum1 += baseLen * params.runnerScaleR;
      count1++;
    }
  }

  const avg0 = count0 > 0 ? sum0 / count0 : sum1 / Math.max(1, count1);
  const avg1 = count1 > 0 ? sum1 / count1 : avg0;
  const bank0Ms = (avg0 / waveSpeedMps) * 1000;
  const bank1Ms = (avg1 / waveSpeedMps) * 1000;
  return { bank0Ms, bank1Ms, deltaMs: Math.abs(bank0Ms - bank1Ms) };
}

/**
 * Generates an approximate 128-bin frequency response curve (dB) for the exhaust preview plot.
 */
export function computeExhaustResponseDb(
  spec: EngineSpec,
  tuning: EngineTuning,
  bins = 64
): Array<{ freqHz: number; db: number }> {
  const p = computeExhaustParams(spec, tuning);
  const points: Array<{ freqHz: number; db: number }> = [];
  const fMin = 30;
  const fMax = 12000;

  for (let i = 0; i < bins; i++) {
    const t = i / (bins - 1);
    const freqHz = fMin * Math.pow(fMax / fMin, t);

    // 2nd-order low-pass rolloff approximation
    const ratio = freqHz / p.lowpassCutoffHz;
    const lpDb = -10 * Math.log10(1 + Math.pow(ratio, 4));

    // Chamber resonance bell
    const dist = Math.log2(freqHz / p.chamberFreqHz) * p.chamberQ;
    const chamberDb = p.chamberGainDb / (1 + dist * dist * 2.2);

    // Primary pipe harmonic comb envelope
    const waveSpeed = 480;
    const fundamentalPipeHz = waveSpeed / (2 * p.pipeLengthM);
    const comb = Math.cos((Math.PI * freqHz) / Math.max(40, fundamentalPipeHz));
    const combDb = comb * p.waveguideFeedback * 4.0 * (1 - p.waveguideDamping * 0.65);

    points.push({
      freqHz,
      db: clamp(lpDb + chamberDb + combDb, -28, 12),
    });
  }

  return points;
}
