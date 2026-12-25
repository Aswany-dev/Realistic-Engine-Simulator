import { describe, it, expect } from 'vitest';
import { ENGINE_LIBRARY, createDefaultTuning, getEngineById } from '../src/config';
import { EngineSynthKernel } from '../src/audio/dsp/EngineSynthKernel';
import type { EngineSpec, EngineTuning } from '../src/types/engine';

const SR = 48000;
const BLOCK = 128;

function renderEngine(
  spec: EngineSpec,
  tuning: EngineTuning,
  opts: {
    durationS: number;
    rpm: number;
    throttle: number;
    boostBar?: number;
    turboSpool?: number;
    scLoad?: number;
    jakeBrake?: boolean;
  }
): { left: Float32Array; right: Float32Array; rms: number; peak: number; hasNonFinite: boolean } {
  const kernel = new EngineSynthKernel(SR, spec, tuning);
  kernel.setRuntimeParams({
    ignitionState: 2,
    rpm: opts.rpm,
    throttle: opts.throttle,
    load: Math.max(0.15, opts.throttle * 0.85),
    boostBar: opts.boostBar ?? 0,
    turboSpool: opts.turboSpool ?? 0,
    superchargerLoad: opts.scLoad ?? 0,
    warmupFactor: 0.9,
    jakeBrakeActive: Boolean(opts.jakeBrake),
    exhaustTempC: 580,
  });

  const total = Math.floor(SR * opts.durationS);
  const left = new Float32Array(total);
  const right = new Float32Array(total);
  const tmpL = new Float32Array(BLOCK);
  const tmpR = new Float32Array(BLOCK);

  let pos = 0;
  let sumSq = 0;
  let peak = 0;
  let hasNonFinite = false;

  while (pos < total) {
    const n = Math.min(BLOCK, total - pos);
    kernel.processBlock(tmpL, tmpR, n);
    for (let i = 0; i < n; i++) {
      const l = tmpL[i];
      const r = tmpR[i];
      if (!Number.isFinite(l) || !Number.isFinite(r)) {
        hasNonFinite = true;
      }
      left[pos + i] = l;
      right[pos + i] = r;
      sumSq += 0.5 * (l * l + r * r);
      const a = Math.max(Math.abs(l), Math.abs(r));
      if (a > peak) peak = a;
    }
    pos += n;
  }

  return {
    left,
    right,
    rms: Math.sqrt(sumSq / total),
    peak,
    hasNonFinite,
  };
}

/** Simple DFT magnitude probe at target frequency (Hz) for stable acoustic assertions */
function probeBandEnergy(signal: Float32Array, fLow: number, fHigh: number, steps = 20): number {
  // Analyze steady-state tail to skip initial ramp-in
  const start = Math.floor(signal.length * 0.45);
  const N = Math.min(8192, signal.length - start);
  let total = 0;
  for (let s = 0; s < steps; s++) {
    const freq = fLow + ((fHigh - fLow) * s) / Math.max(1, steps - 1);
    const omega = (2 * Math.PI * freq) / SR;
    let re = 0;
    let im = 0;
    for (let n = 0; n < N; n++) {
      const x = signal[start + n];
      const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * n) / (N - 1));
      re += x * w * Math.cos(omega * n);
      im -= x * w * Math.sin(omega * n);
    }
    total += (re * re + im * im) / (N * N);
  }
  return Math.sqrt(total / steps);
}

describe('48 kHz Offline DSP Acoustic Verification', () => {
  it('renders finite, bounded, audible stereo audio for EVERY engine in the 20-engine library', () => {
    for (const eng of ENGINE_LIBRARY) {
      const tuning = createDefaultTuning(eng);
      const r = renderEngine(eng, tuning, {
        durationS: 0.45,
        rpm: eng.idleRpm + (eng.redlineRpm - eng.idleRpm) * 0.42,
        throttle: 0.65,
        boostBar: tuning.turboEnabled ? tuning.targetBoostBar * 0.6 : 0,
        turboSpool: tuning.turboEnabled ? 0.72 : 0,
        scLoad: tuning.superchargerEnabled ? 0.75 : 0,
      });

      expect(r.hasNonFinite, `${eng.id} produced NaN/Infinity`).toBe(false);
      expect(r.rms, `${eng.id} RMS was too silent`).toBeGreaterThan(0.015);
      expect(r.peak, `${eng.id} peak clipped above 1.0`).toBeLessThanOrEqual(1.0);
    }
  });

  it('produces measurably wider bank asymmetry in cross-plane V8 than flat-plane V8', () => {
    const cross = getEngineById('muscle-v8-crossplane');
    const flat = getEngineById('flat-plane-v8');

    const crossOut = renderEngine(cross, createDefaultTuning(cross), {
      durationS: 0.55,
      rpm: 1600,
      throttle: 0.55,
    });
    const flatOut = renderEngine(flat, createDefaultTuning(flat), {
      durationS: 0.55,
      rpm: 1600,
      throttle: 0.55,
    });

    const stereoDiffRms = (a: Float32Array, b: Float32Array): number => {
      const start = Math.floor(a.length * 0.3);
      let s = 0;
      for (let i = start; i < a.length; i++) {
        const d = a[i] - b[i];
        s += d * d;
      }
      return Math.sqrt(s / (a.length - start));
    };

    const crossSide = stereoDiffRms(crossOut.left, crossOut.right);
    const flatSide = stereoDiffRms(flatOut.left, flatOut.right);
    expect(crossSide).toBeGreaterThan(flatSide * 1.15);
  });

  it('increases high-frequency energy (> 2 kHz) dramatically with straight pipe vs stock touring', () => {
    const v8 = getEngineById('muscle-v8-crossplane');
    const stock = renderEngine(
      v8,
      { ...createDefaultTuning(v8), exhaustType: 'stock_touring', exhaustValve: 0.25, mufflerLevel: 0.9 },
      { durationS: 0.5, rpm: 4200, throttle: 0.85 }
    );
    const straight = renderEngine(
      v8,
      { ...createDefaultTuning(v8), exhaustType: 'straight_pipe', exhaustValve: 1.0, mufflerLevel: 0.0 },
      { durationS: 0.5, rpm: 4200, throttle: 0.85 }
    );

    const stockHi = probeBandEnergy(stock.left, 2000, 6500);
    const straightHi = probeBandEnergy(straight.left, 2000, 6500);
    expect(straightHi).toBeGreaterThan(stockHi * 1.45);
  });

  it('adds unmistakable supercharger whine energy at the twin-screw lobe-mesh frequency when blower is enabled', () => {
    const sc = getEngineById('supercharged-v8');
    const tuning = createDefaultTuning(sc);
    const noSc = renderEngine(
      sc,
      { ...tuning, superchargerEnabled: false, superchargerWhine: 0 },
      { durationS: 0.5, rpm: 5200, throttle: 0.9, scLoad: 0 }
    );
    const withSc = renderEngine(
      sc,
      { ...tuning, superchargerEnabled: true, superchargerWhine: 1.1 },
      { durationS: 0.5, rpm: 5200, throttle: 0.9, scLoad: 0.95 }
    );

    // Exact twin-screw lobe-mesh frequency at 5200 RPM: (5200 / 60) * pulleyRatio * 4 * 2.2
    const expectedBlowerHz = (5200 / 60) * tuning.pulleyRatio * 4 * 2.2;
    const lobeNo = probeBandEnergy(noSc.left, expectedBlowerHz - 18, expectedBlowerHz + 18, 9);
    const lobeYes = probeBandEnergy(withSc.left, expectedBlowerHz - 18, expectedBlowerHz + 18, 9);
    expect(lobeYes).toBeGreaterThan(lobeNo * 3.0);
  });

  it('changes Diesel coast acoustic signature sharply when Jake Brake is engaged', () => {
    const diesel = getEngineById('semi-truck-diesel');
    const base = createDefaultTuning(diesel);
    const coastOff = renderEngine(diesel, base, {
      durationS: 0.5,
      rpm: 1850,
      throttle: 0.0,
      jakeBrake: false,
    });
    const coastJake = renderEngine(diesel, base, {
      durationS: 0.5,
      rpm: 1850,
      throttle: 0.0,
      jakeBrake: true,
    });

    // Jake brake hammering dramatically elevates sharp peak transient pressure & mid-low pop energy
    expect(coastJake.peak).toBeGreaterThan(coastOff.peak * 1.15);
    const jakePop = probeBandEnergy(coastJake.left, 200, 650, 20);
    const offPop = probeBandEnergy(coastOff.left, 200, 650, 20);
    expect(jakePop).toBeGreaterThan(offPop * 1.2);
  });

  it('differentiates GP V10 high-frequency spectral centroid far above Semi-truck Diesel', () => {
    const gp = getEngineById('grand-prix-v10');
    const diesel = getEngineById('semi-truck-diesel');

    const gpOut = renderEngine(gp, createDefaultTuning(gp), { durationS: 0.45, rpm: 16500, throttle: 0.9 });
    const dOut = renderEngine(diesel, createDefaultTuning(diesel), { durationS: 0.45, rpm: 1200, throttle: 0.8 });

    const gpRatio =
      probeBandEnergy(gpOut.left, 1500, 5500) / Math.max(1e-6, probeBandEnergy(gpOut.left, 60, 260));
    const dRatio =
      probeBandEnergy(dOut.left, 1500, 5500) / Math.max(1e-6, probeBandEnergy(dOut.left, 60, 260));

    expect(gpRatio).toBeGreaterThan(dRatio * 4.0);
  });

  it('produces measurable turbo spool high-frequency energy when boosted vs NA', () => {
    const i6 = getEngineById('turbo-inline-6');
    const naOut = renderEngine(
      i6,
      { ...createDefaultTuning(i6), turboEnabled: false },
      { durationS: 0.45, rpm: 5600, throttle: 0.9, turboSpool: 0 }
    );
    const tOut = renderEngine(
      i6,
      { ...createDefaultTuning(i6), turboEnabled: true },
      { durationS: 0.45, rpm: 5600, throttle: 0.9, boostBar: 1.4, turboSpool: 1.0 }
    );

    const hiNa = probeBandEnergy(naOut.left, 4500, 10500, 28);
    const hiTurbo = probeBandEnergy(tOut.left, 4500, 10500, 28);
    expect(hiTurbo).toBeGreaterThan(hiNa * 1.25);
  });

  it('produces measurably louder, brighter exhaust roar on WOT than closed-throttle idle', () => {
    const v8 = getEngineById('muscle-v8-crossplane');
    const tuning = createDefaultTuning(v8);
    const idleOut = renderEngine(v8, tuning, { durationS: 0.5, rpm: 740, throttle: 0.0 });
    const wotOut = renderEngine(v8, tuning, { durationS: 0.5, rpm: 4800, throttle: 1.0 });

    expect(wotOut.rms).toBeGreaterThan(idleOut.rms * 1.25);
    const idleHi = probeBandEnergy(idleOut.left, 900, 3500, 20);
    const wotHi = probeBandEnergy(wotOut.left, 900, 3500, 20);
    expect(wotHi).toBeGreaterThan(idleHi * 1.5);
  });

  it('creates measurable acoustic difference between Boxer-4 UEL and EL scatter-write primary runners', () => {
    const boxer = getEngineById('boxer-four-turbo');
    const base = createDefaultTuning(boxer);
    const uel = renderEngine(boxer, { ...base, headerType: 'unequal_length' }, { durationS: 0.5, rpm: 2200, throttle: 0.65 });
    const el = renderEngine(boxer, { ...base, headerType: 'equal_length' }, { durationS: 0.5, rpm: 2200, throttle: 0.65 });

    let diffSq = 0;
    const start = Math.floor(uel.left.length * 0.3);
    for (let i = start; i < uel.left.length; i++) {
      const d = uel.left[i] - el.left[i];
      diffSq += d * d;
    }
    const diffRms = Math.sqrt(diffSq / (uel.left.length - start));
    expect(diffRms).toBeGreaterThan(0.05);
  });

  it('renders an audible, bounded cold-start sequence from key-on prime through cranking into catch flare', () => {
    const v8 = getEngineById('muscle-v8-crossplane');
    const tuning = createDefaultTuning(v8);
    const kernel = new EngineSynthKernel(SR, v8, tuning);
    const tmpL = new Float32Array(BLOCK);
    const tmpR = new Float32Array(BLOCK);

    const measurePhase = (durationS: number, update: (t: number) => void): { rms: number; peak: number; bad: boolean } => {
      const blocks = Math.floor((durationS * SR) / BLOCK);
      let sumSq = 0;
      let peak = 0;
      let bad = false;
      for (let b = 0; b < blocks; b++) {
        update((b * BLOCK) / SR);
        kernel.processBlock(tmpL, tmpR, BLOCK);
        for (let i = 0; i < BLOCK; i++) {
          const l = tmpL[i];
          const r = tmpR[i];
          if (!Number.isFinite(l) || !Number.isFinite(r)) bad = true;
          sumSq += 0.5 * (l * l + r * r);
          const a = Math.max(Math.abs(l), Math.abs(r));
          if (a > peak) peak = a;
        }
      }
      return { rms: Math.sqrt(sumSq / (blocks * BLOCK)), peak, bad };
    };

    const crank = measurePhase(1.0, (t) => {
      kernel.setRuntimeParams({
        ignitionState: 1,
        rpm: 195 + 45 * Math.sin(t * 28),
        throttle: 0,
        load: 0.25,
        crankProgress: t,
        warmupFactor: 0,
        startupFlare: 0,
        exhaustTempC: 24,
      });
    });

    const flare = measurePhase(0.65, () => {
      kernel.setRuntimeParams({
        ignitionState: 2,
        rpm: 1550,
        throttle: 0.12,
        load: 0.55,
        crankProgress: 1,
        warmupFactor: 0.05,
        startupFlare: 0.92,
        exhaustTempC: 210,
      });
    });

    expect(crank.bad).toBe(false);
    expect(flare.bad).toBe(false);
    expect(crank.rms).toBeGreaterThan(0.01);
    expect(flare.rms).toBeGreaterThan(crank.rms * 1.15);
    expect(flare.peak).toBeLessThanOrEqual(1.0);
  });
});
