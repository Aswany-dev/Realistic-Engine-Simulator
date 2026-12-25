import type { EngineSpec, EngineTuning, ExhaustAcousticParams } from '../../types/engine';
import { computeExhaustParams } from '../../exhaust/ExhaustModel';

export interface DspRuntimeParams {
  rpm: number;
  throttle: number;
  load: number;
  boostBar: number;
  turboSpool: number;
  bovEvent: number;
  superchargerLoad: number;
  warmupFactor: number;
  ignitionState: 0 | 1 | 2 | 3; // 0=OFF, 1=CRANKING, 2=RUNNING, 3=STALLING
  revLimiterActive: boolean;
  shiftCutActive: boolean;
  jakeBrakeActive: boolean;
  exhaustTempC: number;
  startupFlare?: number;
  crankProgress?: number;
  isShuttingDown?: boolean;
}

const MAX_VOICES = 48;
const RUNNER_BUF_SIZE = 2048;
const RUNNER_MASK = RUNNER_BUF_SIZE - 1;
const PIPE_BUF_SIZE = 4096;
const PIPE_MASK = PIPE_BUF_SIZE - 1;
const TWO_PI = Math.PI * 2;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

class BiquadFilter {
  private b0 = 1;
  private b1 = 0;
  private b2 = 0;
  private a1 = 0;
  private a2 = 0;
  private z1 = 0;
  private z2 = 0;

  reset(): void {
    this.z1 = 0;
    this.z2 = 0;
  }

  setPeaking(sampleRate: number, freqHz: number, q: number, gainDb: number): void {
    const fc = clamp(freqHz, 28, sampleRate * 0.44);
    const A = Math.pow(10, gainDb / 40);
    const w0 = (TWO_PI * fc) / sampleRate;
    const cosW0 = Math.cos(w0);
    const alpha = Math.sin(w0) / (2 * Math.max(0.25, q));
    const a0 = 1 + alpha / A;
    this.b0 = (1 + alpha * A) / a0;
    this.b1 = (-2 * cosW0) / a0;
    this.b2 = (1 - alpha * A) / a0;
    this.a1 = (-2 * cosW0) / a0;
    this.a2 = (1 - alpha / A) / a0;
  }

  setBandpass(sampleRate: number, freqHz: number, q: number): void {
    const fc = clamp(freqHz, 35, sampleRate * 0.44);
    const w0 = (TWO_PI * fc) / sampleRate;
    const cosW0 = Math.cos(w0);
    const alpha = Math.sin(w0) / (2 * Math.max(0.25, q));
    const a0 = 1 + alpha;
    this.b0 = alpha / a0;
    this.b1 = 0;
    this.b2 = -alpha / a0;
    this.a1 = (-2 * cosW0) / a0;
    this.a2 = (1 - alpha) / a0;
  }

  setLowpass(sampleRate: number, freqHz: number, q = 0.707): void {
    const fc = clamp(freqHz, 70, sampleRate * 0.45);
    const w0 = (TWO_PI * fc) / sampleRate;
    const cosW0 = Math.cos(w0);
    const alpha = Math.sin(w0) / (2 * Math.max(0.25, q));
    const a0 = 1 + alpha;
    this.b0 = ((1 - cosW0) * 0.5) / a0;
    this.b1 = (1 - cosW0) / a0;
    this.b2 = this.b0;
    this.a1 = (-2 * cosW0) / a0;
    this.a2 = (1 - alpha) / a0;
  }

  setHighpass(sampleRate: number, freqHz: number, q = 0.707): void {
    const fc = clamp(freqHz, 25, sampleRate * 0.42);
    const w0 = (TWO_PI * fc) / sampleRate;
    const cosW0 = Math.cos(w0);
    const alpha = Math.sin(w0) / (2 * Math.max(0.25, q));
    const a0 = 1 + alpha;
    this.b0 = ((1 + cosW0) * 0.5) / a0;
    this.b1 = -(1 + cosW0) / a0;
    this.b2 = this.b0;
    this.a1 = (-2 * cosW0) / a0;
    this.a2 = (1 - alpha) / a0;
  }

  process(x: number): number {
    const y = this.b0 * x + this.z1;
    this.z1 = this.b1 * x - this.a1 * y + this.z2;
    this.z2 = this.b2 * x - this.a2 * y;
    return y;
  }
}

/**
 * Pure TypeScript, zero-GC-allocation physical aerodynamic engine acoustics kernel.
 *
 * Unlike oscillator/sine-chirp engine synths, pitch emerges organically from:
 *  - Exact crank-angle combustion pulse timing (firing order + cycleDeg)
 *  - Asymmetric exhaust-valve blowdown pressure pulse + negative scavenging trough
 *  - Pressure-modulated turbulent gas-jet noise (pink/brown aerodynamic roar)
 *  - True per-cylinder scatter-write primary runner propagation delays (UEL vs EL)
 *  - Staggered dual-tap thermally damped exhaust waveguides & dynamic load-coupled filtering
 *  - Realistic 4-stage cold start (prime/relay -> solenoid clack -> compression-drag cranking
 *    -> pre-catch sputter -> explosive cold-start bark flare -> fast-idle settle) & shutoff spin-down.
 */
export class EngineSynthKernel {
  readonly sampleRate: number;
  private spec: EngineSpec;
  private tuning: EngineTuning;
  private exhaust: ExhaustAcousticParams;

  // Deterministic PRNG (xorshift32)
  private rngState = 0x9e3779b9;

  // Pink/brown noise filter states for organic turbulent exhaust & intake gas flow
  private pinkB0 = 0;
  private pinkB1 = 0;
  private pinkB2 = 0;
  private brownState = 0;

  // Smoothed runtime parameters (eliminates zipper noise)
  private sRpm = 0;
  private sThrottle = 0;
  private sLoad = 0;
  private sBoost = 0;
  private sTurboSpool = 0;
  private sScLoad = 0;
  private sBov = 0;
  private sFlare = 0;
  private sActiveGain = 0;
  private prevThrottleSmoothed = 0;
  private stabBoostEnv = 0;

  private crankAngleDeg = 0;
  private cycleCount = 0;
  private lopePhase = 0;
  private wanderPhase = 0;

  // Cold-start & shutoff event state
  private prevIgnitionState = 0;
  private solenoidEnv = 0;
  private relayClickEnv = 0;
  private fuelPumpPhase = 0;
  private fuelPumpTimerS = 0;
  private starterPhase = 0;
  private starterRingPhase = 0;
  private shutoffThumpEnv = 0;

  // Forced induction / aero / mechanical phases
  private scPhase = 0;
  private scPhase2 = 0;
  private scPhase3 = 0;
  private turboPhase = 0;
  private turboJitterPhase = 0;
  private fanPhase = 0;
  private propPhase = 0;
  private jakeTimerS = 0;
  private revCutCounter = 0;
  private popCooldownS = 0;
  private flarePopCooldownS = 0;
  private valveTickEnv = 0;
  private intakePulseEnv = 0;
  private lastFilterUpdateRpm = -1;
  private lastFilterUpdateLoad = -1;

  // Preallocated firing-event table (flat arrays for zero GC)
  private eventCount = 0;
  private eventAngles = new Float32Array(24);
  private eventBanks = new Uint8Array(24);
  private eventDelaysSamples = new Int32Array(24);
  private eventVolumes = new Float32Array(24);
  private avgRunnerLengthM = 0.55;

  // Preallocated combustion blowdown pulse pool (zero sine oscillator pitch!)
  private vActive = new Uint8Array(MAX_VOICES);
  private vBank = new Uint8Array(MAX_VOICES);
  private vAge = new Float32Array(MAX_VOICES);
  private vAttackS = new Float32Array(MAX_VOICES);
  private vDecayS = new Float32Array(MAX_VOICES);
  private vTailS = new Float32Array(MAX_VOICES);
  private vAmp = new Float32Array(MAX_VOICES);
  private vDelaySamples = new Int32Array(MAX_VOICES);
  private vGasNoiseScale = new Float32Array(MAX_VOICES);
  private vKnock = new Float32Array(MAX_VOICES);
  private vColdBark = new Float32Array(MAX_VOICES);
  private vIsUnfired = new Uint8Array(MAX_VOICES);
  private vIsJake = new Uint8Array(MAX_VOICES);

  // Overrun pop / backfire / cold-bark crackle pool
  private pActive = new Uint8Array(12);
  private pAge = new Float32Array(12);
  private pDecayS = new Float32Array(12);
  private pAmp = new Float32Array(12);
  private pBank = new Uint8Array(12);
  private pBright = new Float32Array(12);

  // Per-bank scatter-write primary runner propagation delay buffers (TRUE per-cylinder lengths!)
  private runnerBufL = new Float32Array(RUNNER_BUF_SIZE);
  private runnerBufR = new Float32Array(RUNNER_BUF_SIZE);
  private runnerIdx = 0;

  // Dual staggered exhaust waveguides (0.58x positive + 1.0x inverted open-tailpipe reflection)
  private pipeBufL = new Float32Array(PIPE_BUF_SIZE);
  private pipeBufR = new Float32Array(PIPE_BUF_SIZE);
  private pipeIdx = 0;
  private pipeDampL = 0;
  private pipeDampR = 0;
  private pipeDelayPrimary = 180;
  private pipeDelaySecondary = 104;

  // Per-bank acoustic formant filters + exhaust chamber + dynamic muffler LPF + body HPF
  private hpL = new BiquadFilter();
  private hpR = new BiquadFilter();
  private fL0 = new BiquadFilter();
  private fL1 = new BiquadFilter();
  private fL2 = new BiquadFilter();
  private fR0 = new BiquadFilter();
  private fR1 = new BiquadFilter();
  private fR2 = new BiquadFilter();
  private chL = new BiquadFilter();
  private chR = new BiquadFilter();
  private lpL = new BiquadFilter();
  private lpR = new BiquadFilter();

  // Intake, mechanical, starter, turbo, supercharger, prop, pop filters
  private intakeFilter = new BiquadFilter();
  private intakeBodyFilter = new BiquadFilter();
  private knockFilter = new BiquadFilter();
  private mechFilter = new BiquadFilter();
  private starterFilter = new BiquadFilter();
  private solenoidFilter = new BiquadFilter();
  private turboFilter = new BiquadFilter();
  private bovFilter = new BiquadFilter();
  private scFilter = new BiquadFilter();
  private propFilter = new BiquadFilter();
  private popFilter = new BiquadFilter();
  private flareBarkFilter = new BiquadFilter();

  // DC blocker state (18 Hz)
  private dcPrevInL = 0;
  private dcPrevOutL = 0;
  private dcPrevInR = 0;
  private dcPrevOutR = 0;
  private dcCoeff = 0.997;

  private params: DspRuntimeParams = {
    rpm: 0,
    throttle: 0,
    load: 0,
    boostBar: 0,
    turboSpool: 0,
    bovEvent: 0,
    superchargerLoad: 0,
    warmupFactor: 0.0,
    ignitionState: 0,
    revLimiterActive: false,
    shiftCutActive: false,
    jakeBrakeActive: false,
    exhaustTempC: 24,
    startupFlare: 0,
    crankProgress: 0,
    isShuttingDown: false,
  };

  constructor(sampleRate: number, spec: EngineSpec, tuning: EngineTuning) {
    this.sampleRate = Math.max(8000, sampleRate);
    this.spec = spec;
    this.tuning = tuning;
    this.exhaust = computeExhaustParams(spec, tuning);
    this.dcCoeff = Math.exp((-TWO_PI * 18) / this.sampleRate);
    this.reconfigure(spec, tuning, true);
  }

  private rand(): number {
    let x = this.rngState;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rngState = x >>> 0;
    return (this.rngState / 0xffffffff) * 2 - 1;
  }

  /** Fast Paul Kellet pink noise approximation (warm natural gas turbulence spectrum). */
  private nextPinkNoise(): number {
    const w = this.rand();
    this.pinkB0 = 0.99765 * this.pinkB0 + w * 0.099046;
    this.pinkB1 = 0.96300 * this.pinkB1 + w * 0.2965164;
    this.pinkB2 = 0.57000 * this.pinkB2 + w * 1.0526913;
    const p = this.pinkB0 + this.pinkB1 + this.pinkB2 + w * 0.1848;
    return clamp(p * 0.28, -1.4, 1.4);
  }

  private nextBrownNoise(): number {
    this.brownState = clamp(this.brownState * 0.982 + this.rand() * 0.18, -1.2, 1.2);
    return this.brownState;
  }

  reconfigure(spec: EngineSpec, tuning: EngineTuning, clearBuffers = false): void {
    this.spec = spec;
    this.tuning = tuning;
    this.exhaust = computeExhaustParams(spec, tuning);

    const events = spec.firingEvents;
    this.eventCount = Math.min(24, events.length);
    let lenSum = 0;
    for (let i = 0; i < this.eventCount; i++) lenSum += events[i].runnerLengthM;
    this.avgRunnerLengthM = lenSum / Math.max(1, this.eventCount);

    this.rebuildEventDelays(440);
    this.rebuildFilters(true);

    if (clearBuffers) {
      this.vActive.fill(0);
      this.pActive.fill(0);
      this.runnerBufL.fill(0);
      this.runnerBufR.fill(0);
      this.pipeBufL.fill(0);
      this.pipeBufR.fill(0);
      this.pipeDampL = 0;
      this.pipeDampR = 0;
      this.hpL.reset(); this.hpR.reset();
      this.fL0.reset(); this.fL1.reset(); this.fL2.reset();
      this.fR0.reset(); this.fR1.reset(); this.fR2.reset();
      this.chL.reset(); this.chR.reset();
      this.lpL.reset(); this.lpR.reset();
      this.intakeFilter.reset();
      this.intakeBodyFilter.reset();
      this.knockFilter.reset();
      this.mechFilter.reset();
      this.starterFilter.reset();
      this.solenoidFilter.reset();
      this.turboFilter.reset();
      this.bovFilter.reset();
      this.scFilter.reset();
      this.propFilter.reset();
      this.popFilter.reset();
      this.flareBarkFilter.reset();
      this.crankAngleDeg = 0;
      this.prevIgnitionState = 0;
      this.solenoidEnv = 0;
      this.relayClickEnv = 0;
      this.shutoffThumpEnv = 0;
    }
  }

  private rebuildEventDelays(waveSpeedMps: number): void {
    const events = this.spec.firingEvents;
    const ex = this.exhaust;
    const speed = clamp(waveSpeedMps, 340, 620);

    for (let i = 0; i < this.eventCount; i++) {
      const evt = events[i];
      this.eventAngles[i] = evt.angleDeg;
      this.eventBanks[i] = evt.bank;
      this.eventVolumes[i] = evt.volumeScale;

      const baseLen = ex.forceEqualRunners ? this.avgRunnerLengthM : evt.runnerLengthM;
      const scaledLen = baseLen * (evt.bank === 0 ? ex.runnerScaleL : ex.runnerScaleR);
      const delaySamples = Math.round((scaledLen / speed) * this.sampleRate);
      this.eventDelaysSamples[i] = clamp(delaySamples, 2, RUNNER_BUF_SIZE - 8);
    }

    const pipeSamples = Math.round(((ex.pipeLengthM * 1.45) / speed) * this.sampleRate);
    this.pipeDelayPrimary = clamp(pipeSamples, 24, PIPE_BUF_SIZE - 8);
    this.pipeDelaySecondary = clamp(Math.round(this.pipeDelayPrimary * 0.58), 12, PIPE_BUF_SIZE - 16);
  }

  private rebuildFilters(force = false): void {
    const ac = this.spec.acoustics;
    const ex = this.exhaust;
    const rpmNorm = clamp(this.sRpm / Math.max(1, this.spec.redlineRpm), 0, 1.15);
    const open = clamp(this.sLoad * 0.72 + this.sThrottle * 0.48 + this.sFlare * 0.62, 0.08, 1.45);

    if (!force && Math.abs(rpmNorm - this.lastFilterUpdateRpm) < 0.025 && Math.abs(open - this.lastFilterUpdateLoad) < 0.03) {
      return;
    }
    this.lastFilterUpdateRpm = rpmNorm;
    this.lastFilterUpdateLoad = open;

    const dispShift = 1 / Math.pow(this.tuning.displacementScale, 0.35);
    const [fm0, fm1, fm2] = ac.formants;

    // Gentle body high-pass removes sub-28Hz DC mud while keeping chesty V8/Diesel sub rumble intact
    const subCutHz = clamp(32 / Math.pow(this.tuning.displacementScale, 0.25), 24, 52);
    this.hpL.setHighpass(this.sampleRate, subCutHz, 0.7);
    this.hpR.setHighpass(this.sampleRate, subCutHz, 0.7);

    // Formants lift slightly with RPM/exhaust heat (real gas velocity shifts resonance higher)
    const heatShift = 0.92 + rpmNorm * 0.16 + this.sFlare * 0.12;
    this.fL0.setPeaking(this.sampleRate, fm0.freqHz * dispShift * (0.94 + rpmNorm * 0.12), Math.max(1.1, fm0.q * 0.78), fm0.gainDb * 0.85);
    this.fR0.setPeaking(this.sampleRate, fm0.freqHz * dispShift * (0.96 + rpmNorm * 0.12), Math.max(1.1, fm0.q * 0.78), fm0.gainDb * 0.85);
    this.fL1.setPeaking(this.sampleRate, fm1.freqHz * dispShift * heatShift, Math.max(1.1, fm1.q * 0.74), fm1.gainDb * (0.7 + open * 0.25));
    this.fR1.setPeaking(this.sampleRate, fm1.freqHz * dispShift * heatShift * 0.975, Math.max(1.1, fm1.q * 0.74), fm1.gainDb * (0.7 + open * 0.25));
    this.fL2.setPeaking(
      this.sampleRate,
      fm2.freqHz * ex.brightnessMult * 0.88 * heatShift,
      Math.max(1.2, fm2.q * ac.expansionChamberQ * 0.52),
      fm2.gainDb * (0.65 + open * 0.35)
    );
    this.fR2.setPeaking(
      this.sampleRate,
      fm2.freqHz * ex.brightnessMult * 0.91 * heatShift,
      Math.max(1.2, fm2.q * ac.expansionChamberQ * 0.52),
      fm2.gainDb * (0.65 + open * 0.35)
    );

    const chQ = clamp(ex.chamberQ * (this.spec.cycleDeg === 360 && !this.spec.isRotary ? 1.05 : 0.72), 0.7, 5.8);
    this.chL.setPeaking(this.sampleRate, ex.chamberFreqHz * (0.95 + this.sFlare * 0.15), chQ, ex.chamberGainDb * 0.78);
    this.chR.setPeaking(this.sampleRate, ex.chamberFreqHz * 1.018 * (0.95 + this.sFlare * 0.15), chQ, ex.chamberGainDb * 0.78);

    // Load- and flare-coupled muffler low-pass: deep & warm at idle, snaps wide open on WOT & cold-start bark!
    const dynCutoff = clamp(
      ex.lowpassCutoffHz * (0.44 + open * 0.68 + rpmNorm * 0.32),
      650,
      14800
    );
    this.lpL.setLowpass(this.sampleRate, dynCutoff, 0.72);
    this.lpR.setLowpass(this.sampleRate, dynCutoff, 0.72);

    const intakeBonus =
      this.tuning.intakeType === 'itb_trumpets' || this.tuning.intakeType === 'velocity_stacks'
        ? 1.32
        : this.tuning.intakeType === 'cold_air_cone'
          ? 1.12
          : 0.88;
    this.intakeFilter.setBandpass(this.sampleRate, ac.intakeFreqHz * intakeBonus * (0.8 + rpmNorm * 0.45), 1.45);
    this.intakeBodyFilter.setLowpass(this.sampleRate, ac.intakeFreqHz * 0.55 + rpmNorm * 350, 1.1);
    this.knockFilter.setBandpass(this.sampleRate, 2050 + rpmNorm * 550, 2.0);
    this.mechFilter.setBandpass(this.sampleRate, 3100 + rpmNorm * 1400, 1.6);
    this.starterFilter.setBandpass(this.sampleRate, 560 + clamp(this.sRpm / 280, 0, 1) * 380, 1.5);
    this.solenoidFilter.setBandpass(this.sampleRate, 1650, 2.2);
    this.turboFilter.setBandpass(this.sampleRate, 2600 + this.sTurboSpool * (6400 - this.tuning.turboSize * 2000), 2.8);
    this.bovFilter.setBandpass(this.sampleRate, 2350 + this.sBov * 1100, 1.65);
    this.scFilter.setBandpass(this.sampleRate, clamp((this.sRpm / 60) * this.tuning.pulleyRatio * 10, 650, 5200), 1.8);
    this.propFilter.setLowpass(this.sampleRate, 195 + rpmNorm * 120, 0.9);
    this.popFilter.setBandpass(this.sampleRate, 320 + this.sFlare * 140, 0.95);
    this.flareBarkFilter.setBandpass(this.sampleRate, fm1.freqHz * 1.18, 1.4);
  }

  setRuntimeParams(next: Partial<DspRuntimeParams>): void {
    Object.assign(this.params, next);
  }

  private spawnCombustionPulse(
    eventIdx: number,
    bank: number,
    volScale: number,
    rpmNorm: number,
    isJake: boolean,
    isUnfired: boolean
  ): void {
    let slot = -1;
    for (let i = 0; i < MAX_VOICES; i++) {
      if (this.vActive[i] === 0) {
        slot = i;
        break;
      }
    }
    if (slot === -1) {
      let maxAge = -1;
      slot = 0;
      for (let i = 0; i < MAX_VOICES; i++) {
        if (this.vAge[i] > maxAge) {
          maxAge = this.vAge[i];
          slot = i;
        }
      }
    }

    const ac = this.spec.acoustics;
    const coldness = 1 - clamp(this.params.warmupFactor, 0, 1);
    const covNoise = this.rand() * ac.idleCov * (1.15 - 0.60 * rpmNorm) * (1 + coldness * 0.55);
    const lopeMod = 1 + Math.sin(this.lopePhase) * ac.camLope * clamp(1.15 - rpmNorm * 3.0, 0, 1);

    // Physical pulse duration scales inversely with crank angular speed (real exhaust blowdown angle!)
    const effectiveRpm = Math.max(120, this.sRpm);
    const degPerMs = (effectiveRpm / 60) * 0.36; // degrees per millisecond
    const revScale = clamp(1 / (0.62 + rpmNorm * 1.25), 0.30, 1.65);

    const baseAtkS = isUnfired
      ? 0.0045
      : Math.max(0.00018, (ac.attackMs / 1000) * (isJake ? 0.48 : revScale));
    const baseDecS = isUnfired
      ? 0.022
      : Math.max(
          0.0014,
          Math.min((ac.decayMs / 1000) * (isJake ? 0.55 : revScale), (42 / Math.max(0.05, degPerMs)) / 1000)
        );
    const baseTailS = isUnfired
      ? 0.048
      : Math.max(
          0.0032,
          Math.min((ac.tailMs / 1000) * revScale, (95 / Math.max(0.05, degPerMs)) / 1000)
        );

    const flareGain = 1 + this.sFlare * 0.68;
    const idleFloor = this.spec.isDiesel ? 0.62 : 0.44;
    const baseAmp = isUnfired
      ? 0.44 * volScale * (1 + this.rand() * 0.14)
      : (isJake ? 1.38 : idleFloor + this.sLoad * 0.62 + this.sThrottle * 0.24) *
        volScale *
        (1 + covNoise) *
        lopeMod *
        flareGain *
        (this.spec.isRotary ? 1.08 : 1.0);

    this.vActive[slot] = 1;
    this.vBank[slot] = bank;
    this.vAge[slot] = 0;
    this.vAttackS[slot] = baseAtkS;
    this.vDecayS[slot] = baseDecS;
    this.vTailS[slot] = baseTailS;
    this.vAmp[slot] = clamp(baseAmp, 0.10, 2.0);
    // Exact per-cylinder runner propagation delay!
    this.vDelaySamples[slot] = this.eventDelaysSamples[eventIdx] || 48;
    // Turbulent exhaust gas jet intensity rises dramatically under throttle, cold-start bark, and rasp
    this.vGasNoiseScale[slot] = isUnfired
      ? 0.35
      : clamp(0.42 + ac.rasp * 0.48 + this.sThrottle * 0.52 + this.sFlare * 0.65, 0.25, 2.1);
    this.vKnock[slot] = isUnfired ? 0 : ac.dieselKnock * (1.12 - this.sThrottle * 0.22) * (1 + coldness * 0.48) * (isJake ? 1.65 : 1.0);
    this.vColdBark[slot] = isUnfired ? 0 : this.sFlare * (0.45 + ac.rasp * 0.55);
    this.vIsUnfired[slot] = isUnfired ? 1 : 0;
    this.vIsJake[slot] = isJake ? 1 : 0;
  }

  private spawnExhaustPop(bank: number, strength: number, brightness = 0.5): void {
    for (let i = 0; i < 12; i++) {
      if (this.pActive[i] === 0) {
        this.pActive[i] = 1;
        this.pBank[i] = bank;
        this.pAge[i] = 0;
        this.pDecayS[i] = 0.018 + Math.abs(this.rand()) * 0.038;
        this.pAmp[i] = clamp(strength * (0.72 + 0.55 * Math.abs(this.rand())), 0.18, 1.85);
        this.pBright[i] = clamp(brightness, 0.1, 1.0);
        return;
      }
    }
  }

  processBlock(outL: Float32Array, outR: Float32Array, numSamples: number): void {
    const sr = this.sampleRate;
    const dt = 1 / sr;
    const ac = this.spec.acoustics;
    const ex = this.exhaust;

    const isOff = this.params.ignitionState === 0;
    const isCranking = this.params.ignitionState === 1;
    const isRunning = this.params.ignitionState === 2;
    const isShuttingDown = Boolean(this.params.isShuttingDown && isOff && this.params.rpm > 35);

    // Trigger authentic one-shot electrical / mechanical transients on state transitions
    if (this.prevIgnitionState === 0 && isCranking) {
      this.relayClickEnv = 1.0;
      this.fuelPumpTimerS = 0.18;
      this.solenoidEnv = 0.0;
    }
    if (isCranking && (this.params.crankProgress ?? 0) > 0.08 && this.solenoidEnv === 0 && this.fuelPumpTimerS <= 0.05) {
      this.solenoidEnv = 1.0;
    }
    if (this.prevIgnitionState === 2 && isOff) {
      this.shutoffThumpEnv = 1.0;
    }
    this.prevIgnitionState = this.params.ignitionState;

    // Track exhaust gas wave speed from simulated EGT (~345..590 m/s)
    const waveSpeed = 345 + clamp((this.params.exhaustTempC - 60) * 0.30, 0, 245);
    const targetPrimary = clamp(Math.round(((ex.pipeLengthM * 1.45) / waveSpeed) * sr), 24, PIPE_BUF_SIZE - 8);
    this.pipeDelayPrimary += Math.round((targetPrimary - this.pipeDelayPrimary) * 0.08);
    this.pipeDelaySecondary = clamp(Math.round(this.pipeDelayPrimary * 0.58), 12, PIPE_BUF_SIZE - 16);

    const smoothCoeff = 1 - Math.exp(-dt * 42);
    const gainCoeff = 1 - Math.exp(-dt * 30);
    const targetGain = isRunning || isCranking || isShuttingDown ? 1 : 0;

    this.rebuildFilters(false);

    // Normalize loudness across 1-cylinder to 12-cylinder & 2T/4T architectures
    const cylNorm = 1 / Math.sqrt(Math.max(1, this.spec.cylinders) * (this.spec.cycleDeg === 360 ? 1.25 : 0.76));
    const isTwoStroke = this.spec.cycleDeg === 360 && !this.spec.isRotary;
    const crankProgress = clamp(this.params.crankProgress ?? 0, 0, 1);

    for (let i = 0; i < numSamples; i++) {
      this.sRpm += (this.params.rpm - this.sRpm) * smoothCoeff;
      this.sThrottle += (this.params.throttle - this.sThrottle) * smoothCoeff;
      this.sLoad += (this.params.load - this.sLoad) * smoothCoeff;
      this.sBoost += (this.params.boostBar - this.sBoost) * smoothCoeff;
      this.sTurboSpool += (this.params.turboSpool - this.sTurboSpool) * smoothCoeff;
      this.sScLoad += (this.params.superchargerLoad - this.sScLoad) * smoothCoeff;
      this.sBov += (this.params.bovEvent - this.sBov) * (1 - Math.exp(-dt * 24));
      this.sFlare += ((this.params.startupFlare ?? 0) - this.sFlare) * (1 - Math.exp(-dt * 18));
      this.sActiveGain += (targetGain - this.sActiveGain) * gainCoeff;

      // Throttle-stab induction roar ("BWAAAH!") on sudden pedal open
      const dThrottle = this.sThrottle - this.prevThrottleSmoothed;
      this.prevThrottleSmoothed = this.sThrottle;
      if (dThrottle > 0.00018 && isRunning) {
        this.stabBoostEnv = Math.min(1.0, this.stabBoostEnv + dThrottle * 65);
      }
      this.stabBoostEnv *= Math.exp(-dt * 4.5);

      if (this.sActiveGain < 0.0005 && this.sRpm < 15 && this.relayClickEnv < 0.01 && this.solenoidEnv < 0.01) {
        outL[i] = 0;
        outR[i] = 0;
        continue;
      }

      const rpmNorm = clamp(this.sRpm / Math.max(1, this.spec.redlineRpm), 0, 1.15);
      const degPerSample = (this.sRpm / 60) * 360 * dt;
      const prevAngle = this.crankAngleDeg;
      let nextAngle = prevAngle + degPerSample;
      const wrapped = nextAngle >= this.spec.cycleDeg;
      if (wrapped) {
        nextAngle -= this.spec.cycleDeg;
        this.cycleCount++;
      }
      this.crankAngleDeg = nextAngle;
      this.lopePhase += TWO_PI * (3.6 + rpmNorm * 4.4) * dt;
      this.wanderPhase += TWO_PI * 0.72 * dt;

      // Rev limiter / shift cut firing suppression
      let fireAllowed = isRunning && !this.params.shiftCutActive;
      if (this.params.revLimiterActive) {
        this.revCutCounter++;
        const cutPeriod =
          this.tuning.revLimiterType === 'race_bounce'
            ? 1450
            : this.tuning.revLimiterType === 'ignition_cut'
              ? 2150
              : 2700;
        fireAllowed = (this.revCutCounter % cutPeriod) > cutPeriod * 0.62;
        if (!fireAllowed && (this.revCutCounter % cutPeriod) === 1 && this.tuning.revLimiterType !== 'fuel_cut') {
          this.spawnExhaustPop(this.cycleCount & 1, 1.25, 0.78);
        }
      } else {
        this.revCutCounter = 0;
      }

      // Schedule exact crank-angle cylinder combustion events (firing, cranking air-chugs, early sputter, shutoff)
      if (this.sRpm > 40) {
        for (let e = 0; e < this.eventCount; e++) {
          const evAngle = this.eventAngles[e];
          const hit = wrapped
            ? evAngle >= prevAngle || evAngle < nextAngle
            : evAngle >= prevAngle && evAngle < nextAngle;
          if (!hit) continue;

          if (isRunning && fireAllowed && !this.params.jakeBrakeActive) {
            // Subtle valve/injector mechanical tick + intake suction pulse tied to real cylinder phasing
            this.valveTickEnv = Math.min(1.0, this.valveTickEnv + 0.55);
            this.intakePulseEnv = Math.min(1.0, this.intakePulseEnv + 0.72);
            this.spawnCombustionPulse(e, this.eventBanks[e], this.eventVolumes[e], rpmNorm, false, false);
          } else if (isCranking) {
            // Unfired compression air-puffs early; sputtering first ignition catches in final 32% of cranking!
            const earlyFire = crankProgress > 0.68 && Math.abs(this.rand()) < (crankProgress - 0.60) * 1.45;
            this.intakePulseEnv = Math.min(1.0, this.intakePulseEnv + 0.52);
            this.spawnCombustionPulse(e, this.eventBanks[e], this.eventVolumes[e] * (earlyFire ? 1.15 : 0.85), rpmNorm, false, !earlyFire);
            if (earlyFire) {
              this.spawnExhaustPop(this.eventBanks[e], 0.65, 0.62);
            }
          } else if (isShuttingDown) {
            // Compression-stroke coast-down chugs after ignition cut
            this.spawnCombustionPulse(e, this.eventBanks[e], this.eventVolumes[e] * 0.62, rpmNorm, false, true);
          }
        }
      }

      // Cold-start bark exhaust crackles right after catch flare peaks
      if (isRunning && this.sFlare > 0.25) {
        this.flarePopCooldownS -= dt;
        if (this.flarePopCooldownS <= 0) {
          this.flarePopCooldownS = 0.065 + Math.abs(this.rand()) * 0.14;
          if (Math.abs(this.rand()) < 0.62) {
            this.spawnExhaustPop(this.rand() > 0 ? 0 : 1, this.sFlare * 0.68, 0.58);
          }
        }
      }

      // Diesel Jake Brake staccato compression-release hammering on coast-down
      let jakePulseSig = 0;
      if (this.params.jakeBrakeActive && isRunning) {
        this.jakeTimerS -= dt;
        if (this.jakeTimerS <= 0) {
          const jakeFreq = clamp((this.sRpm / 60) * 3.0, 12, 95);
          this.jakeTimerS = 1 / jakeFreq;
          this.spawnCombustionPulse(0, 0, 1.55, rpmNorm, true, false);
          this.spawnExhaustPop(0, 1.45, 0.42);
          jakePulseSig = 1.0;
        }
      }

      // Overrun burbles & pops on lift-off at high RPM / EGT
      if (isRunning && this.sThrottle < 0.08 && rpmNorm > 0.30 && this.tuning.overrunPopLevel > 0.05) {
        this.popCooldownS -= dt;
        if (this.popCooldownS <= 0) {
          const prob = this.tuning.overrunPopLevel * ex.overrunMult * rpmNorm;
          this.popCooldownS = 0.042 + Math.abs(this.rand()) * (0.26 / Math.max(0.25, prob));
          if (Math.abs(this.rand()) < clamp(prob * 0.72, 0, 0.92)) {
            this.spawnExhaustPop(this.rand() > 0 ? 0 : 1, prob * 0.92, 0.55);
          }
        }
      }

      // Shared aerodynamic turbulent noise sources (modulated in lockstep by each cylinder pulse!)
      const pinkNoise = this.nextPinkNoise();
      const brownNoise = this.nextBrownNoise();
      const whiteNoise = this.rand();

      // Scatter-write every active cylinder blowdown pulse into its EXACT primary runner delay offset
      let knockBurst = 0;
      let barkBurst = 0;

      for (let v = 0; v < MAX_VOICES; v++) {
        if (this.vActive[v] === 0) continue;
        const age = this.vAge[v];
        const atk = this.vAttackS[v];
        const dec = this.vDecayS[v];
        const tail = this.vTailS[v];
        const totalLife = atk + dec + tail * 3.4;

        if (age >= totalLife) {
          this.vActive[v] = 0;
          continue;
        }
        this.vAge[v] = age + dt;

        // Physical asymmetric exhaust pressure pulse (ZERO sine pitch oscillator!):
        // Sharp blowdown front -> exponential gas expansion -> negative scavenging rarefaction trough
        let pressure: number;
        if (age < atk) {
          const u = age / atk;
          pressure = u * u * (3 - 2 * u); // crisp smooth valve-crack front
        } else {
          const tDec = age - atk;
          const blowdown = Math.exp(-tDec / dec);
          const scavenge = -0.34 * Math.exp(-tDec / tail) * (1 - Math.exp(-tDec / Math.max(0.0005, dec * 0.65)));
          pressure = blowdown + scavenge;
        }

        const envAbs = Math.max(0, Math.abs(pressure));
        let pulseSig: number;

        if (this.vIsUnfired[v] === 1) {
          // Muffled low-end air-compression chug during cranking/shutoff
          pulseSig = (pressure * 0.72 + brownNoise * envAbs * 0.42) * this.vAmp[v] * cylNorm;
        } else {
          // Real exhaust pulse = aerodynamic pressure displacement + supersonic valve-jet turbulence!
          const gasJet = (pinkNoise * 0.74 + whiteNoise * (0.14 + ac.metallicEdge * 0.16)) * envAbs * this.vGasNoiseScale[v];
          const bodyDisp = (pressure * 0.92 + brownNoise * envAbs * 0.25 * ac.subWeight);
          pulseSig = (bodyDisp + gasJet) * this.vAmp[v] * cylNorm;
        }

        // True per-cylinder scatter-write delay into bank runner ring buffer!
        const writePos = (this.runnerIdx + this.vDelaySamples[v]) & RUNNER_MASK;
        if (this.vBank[v] === 0) {
          this.runnerBufL[writePos] += pulseSig;
        } else {
          this.runnerBufR[writePos] += pulseSig;
        }

        if (this.vKnock[v] > 0 && age < 0.0055) {
          knockBurst += whiteNoise * Math.exp(-age / 0.0014) * this.vKnock[v] * 0.62;
        }
        if (this.vColdBark[v] > 0 && age < 0.0085) {
          barkBurst += pinkNoise * Math.exp(-age / 0.0032) * this.vColdBark[v] * 0.70;
        }
      }

      // Read merged bank collector output at current runnerIdx & clear slot for future scatter-writes
      const rOutL = this.runnerBufL[this.runnerIdx];
      const rOutR = this.runnerBufR[this.runnerIdx];
      this.runnerBufL[this.runnerIdx] = 0;
      this.runnerBufR[this.runnerIdx] = 0;
      this.runnerIdx = (this.runnerIdx + 1) & RUNNER_MASK;

      // Bank crossover matrix (Independent duals vs H-pipe vs X-pipe vs single collector)
      const cross = ex.bankCrossMix * 0.5;
      let bankL = rOutL * (1 - cross) + rOutR * cross;
      let bankR = rOutR * (1 - cross) + rOutL * cross;

      // Staggered dual-tap damped exhaust waveguide:
      // Tap A (0.58x): mid-pipe positive reflection; Tap B (1.0x): inverted open-tailpipe rarefaction!
      const pRead1 = (this.pipeIdx - this.pipeDelayPrimary + PIPE_BUF_SIZE) & PIPE_MASK;
      const pRead2 = (this.pipeIdx - this.pipeDelaySecondary + PIPE_BUF_SIZE) & PIPE_MASK;
      const refL = isTwoStroke
        ? this.pipeBufL[pRead1]
        : this.pipeBufL[pRead2] * 0.42 - this.pipeBufL[pRead1] * 0.58;
      const refR = isTwoStroke
        ? this.pipeBufR[pRead1]
        : this.pipeBufR[pRead2] * 0.42 - this.pipeBufR[pRead1] * 0.58;

      this.pipeDampL += (refL - this.pipeDampL) * (1 - ex.waveguideDamping);
      this.pipeDampR += (refR - this.pipeDampR) * (1 - ex.waveguideDamping);

      const wgInL = bankL + this.pipeDampL * ex.waveguideFeedback;
      const wgInR = bankR + this.pipeDampR * ex.waveguideFeedback;
      this.pipeBufL[this.pipeIdx] = Math.tanh(wgInL * 0.90);
      this.pipeBufR[this.pipeIdx] = Math.tanh(wgInR * 0.90);
      this.pipeIdx = (this.pipeIdx + 1) & PIPE_MASK;

      bankL = wgInL;
      bankR = wgInR;

      // Cold-start bark adds hollow raspy metallic mid-range edge right after catch
      if (barkBurst !== 0) {
        const bark = this.flareBarkFilter.process(barkBurst);
        bankL += bark * 0.65;
        bankR += bark * 0.62;
      }

      // Acoustic body HPF -> 3-band engine formants -> muffler chamber
      bankL = this.chL.process(this.fL2.process(this.fL1.process(this.fL0.process(this.hpL.process(bankL)))));
      bankR = this.chR.process(this.fR2.process(this.fR1.process(this.fR0.process(this.hpR.process(bankR)))));

      // Asymmetric exhaust tube saturation driven organically by load & cold-start flare
      const drive = ac.saturationDrive * (0.58 + this.sLoad * 0.72 + this.sFlare * 0.48);
      bankL = Math.tanh(bankL * drive + ac.saturationBias) - Math.tanh(ac.saturationBias);
      bankR = Math.tanh(bankR * drive + ac.saturationBias) - Math.tanh(ac.saturationBias);

      // Overrun / rev-limiter / cold-bark exhaust pops
      let popL = 0;
      let popR = 0;
      for (let p = 0; p < 12; p++) {
        if (this.pActive[p] === 0) continue;
        const pAge = this.pAge[p];
        if (pAge > this.pDecayS[p] * 4) {
          this.pActive[p] = 0;
          continue;
        }
        this.pAge[p] = pAge + dt;
        const pEnv = Math.exp(-pAge / this.pDecayS[p]);
        const pSig = (this.popFilter.process(whiteNoise * 2.1 + pinkNoise * 1.4) + whiteNoise * 0.25 * this.pBright[p]) * pEnv * this.pAmp[p];
        if (this.pBank[p] === 0) popL += pSig;
        else popR += pSig;
      }

      // Idle stays warm/deep while WOT and cold-start flare project massive authority
      const dynGain = isCranking
        ? 0.72
        : isShuttingDown
          ? 0.65
          : 0.56 + this.sThrottle * 0.44 + this.sLoad * 0.26 + this.sFlare * 0.34;
      bankL = this.lpL.process((bankL * ex.exhaustGain * dynGain) + popL * 0.85 + jakePulseSig * 0.92);
      bankR = this.lpR.process((bankR * ex.exhaustGain * dynGain) + popR * 0.85 + jakePulseSig * 0.92);

      // Authentic multi-layer Cold-Start & Starter Motor sound (NO pure sine beeps!)
      let starterSig = 0;
      if (this.relayClickEnv > 0.005) {
        starterSig += whiteNoise * this.relayClickEnv * 0.42;
        this.relayClickEnv *= Math.exp(-dt * 280);
      }
      if (this.fuelPumpTimerS > 0) {
        this.fuelPumpTimerS -= dt;
        this.fuelPumpPhase += TWO_PI * 118 * dt;
        const pumpWave = Math.sin(this.fuelPumpPhase) * 0.6 + Math.sin(this.fuelPumpPhase * 2) * 0.4;
        starterSig += pumpWave * 0.032;
      }
      if (this.solenoidEnv > 0.005) {
        starterSig += this.solenoidFilter.process(whiteNoise * 2.8) * this.solenoidEnv * 0.95;
        this.solenoidEnv *= Math.exp(-dt * 68);
      }
      if (isCranking) {
        // Starter motor drags down & surges with real compression speed ripple
        const dragRatio = clamp(this.sRpm / Math.max(80, this.spec.crankRpm), 0.35, 1.35);
        const gearMeshHz = 380 + dragRatio * 290;
        const motorWhineHz = 115 + dragRatio * 95;
        this.starterPhase += TWO_PI * motorWhineHz * dt;
        this.starterRingPhase += TWO_PI * gearMeshHz * dt;
        // Sawtooth-like brushed DC armature + ring-gear teeth filtered through starter housing bandpass
        const sawArm = ((this.starterPhase / TWO_PI) % 1) * 2 - 1;
        const sawGear = ((this.starterRingPhase / TWO_PI) % 1) * 2 - 1;
        const fadeOut = crankProgress > 0.78 ? clamp((1 - crankProgress) / 0.22, 0.12, 1) : 1;
        starterSig += this.starterFilter.process(sawArm * 0.52 + sawGear * 0.34 + pinkNoise * 0.45) * 0.52 * fadeOut;
      }
      if (this.shutoffThumpEnv > 0.005) {
        starterSig += brownNoise * this.shutoffThumpEnv * 0.14;
        this.shutoffThumpEnv *= Math.exp(-dt * 12);
      }

      // Crank-synchronized Intake Induction roar + Throttle-Stab "BWAAAH!" suction
      this.intakePulseEnv *= Math.exp(-dt * (28 + rpmNorm * 65));
      const intakeGainScale =
        this.tuning.intakeType === 'velocity_stacks'
          ? 1.48
          : this.tuning.intakeType === 'itb_trumpets'
            ? 1.34
            : this.tuning.intakeType === 'cold_air_cone'
              ? 1.08
              : 0.58;
      const intakeDrive = (0.08 + this.sThrottle * 0.88 + this.stabBoostEnv * 0.95) * (0.30 + rpmNorm * 0.82);
      const rawIntake = pinkNoise * (0.42 + this.intakePulseEnv * 0.95) + brownNoise * this.stabBoostEnv * 0.55;
      const intakeSig =
        (this.intakeFilter.process(rawIntake) * 0.72 + this.intakeBodyFilter.process(rawIntake) * 0.45) *
        ac.intakeGain *
        intakeDrive *
        intakeGainScale *
        0.34;

      // Subtle crank-synchronized mechanical valvetrain / injector sheen + diesel TDC clatter
      this.valveTickEnv *= Math.exp(-dt * 190);
      const mechSig =
        (knockBurst !== 0 ? this.knockFilter.process(knockBurst) * 0.92 : 0) +
        this.mechFilter.process(whiteNoise * (0.28 + this.valveTickEnv * 1.15)) *
          ac.mechanicalGain *
          0.095 *
          (0.35 + rpmNorm * 0.65);

      // Air-cooled cooling fan whoosh (organic air movement + soft blade hum)
      let fanSig = 0;
      if (ac.coolingFanGain > 0 && this.sRpm > 80) {
        this.fanPhase += TWO_PI * clamp((this.sRpm / 60) * 11, 80, 1750) * dt;
        fanSig = (Math.sin(this.fanPhase) * 0.28 + pinkNoise * 0.62) * ac.coolingFanGain * 0.085 * (0.22 + rpmNorm * 0.88);
      }

      // Aircraft propeller blade-pass chop & aero wash
      let propSig = 0;
      if (ac.propBlades > 0 && this.sRpm > 40) {
        const bladePassHz = clamp((this.sRpm / 60) * ac.propBlades * 0.62, 12, 220);
        this.propPhase += TWO_PI * bladePassHz * dt;
        const chop = 0.52 + 0.48 * Math.sin(this.propPhase);
        propSig = this.propFilter.process(brownNoise * 0.85 * chop + pinkNoise * 0.28 * chop) * (0.35 + rpmNorm * 0.72) * 0.48;
        const propAm = 0.80 + 0.20 * Math.sin(this.propPhase);
        bankL *= propAm;
        bankR *= propAm;
      }

      // Organic Turbocharger airflow whistle + micro-jittered compressor shimmer + BOV / flutter surge
      let turboSig = 0;
      if (this.tuning.turboEnabled && (this.sTurboSpool > 0.04 || this.sBov > 0.02)) {
        this.turboJitterPhase += TWO_PI * 19.3 * dt;
        const jitter = 1 + Math.sin(this.turboJitterPhase) * 0.004 + whiteNoise * 0.003;
        const whistleHz = clamp(
          (2200 + this.sTurboSpool * (8400 - this.tuning.turboSize * 2500)) * jitter,
          1800,
          11500
        );
        this.turboPhase += TWO_PI * whistleHz * dt;
        const spoolLevel = Math.max(0, this.sTurboSpool - 0.05) * (0.50 + this.sThrottle * 0.72);
        // Keep tonal component subtle and blend strongly with swept turbine air rush so it sounds like real air
        turboSig += (Math.sin(this.turboPhase) * 0.58 + Math.sin(this.turboPhase * 1.498) * 0.16) * spoolLevel * 0.13;
        turboSig += this.turboFilter.process(pinkNoise * spoolLevel * 0.68);

        if (this.sBov > 0.02) {
          const flutter =
            this.tuning.bovType === 'flutter_surge'
              ? 0.28 + 0.72 * Math.pow(Math.max(0, Math.sin(this.lopePhase * 6.4)), 2)
              : this.tuning.bovType === 'recirc'
                ? 0.36
                : 1.0;
          turboSig += this.bovFilter.process(pinkNoise * this.sBov * flutter * 0.92);
        }
      }

      // Organic helical Supercharger whine (filtered multi-harmonic lobe cluster through aluminum housing!)
      let scSig = 0;
      if (this.tuning.superchargerEnabled && this.sRpm > 120) {
        const lobes =
          this.tuning.superchargerType === 'roots'
            ? 3
            : this.tuning.superchargerType === 'twin_screw'
              ? 4
              : 10;
        const blowerHz = clamp((this.sRpm / 60) * this.tuning.pulleyRatio * lobes * 2.2, 300, 6800);
        this.scPhase += TWO_PI * blowerHz * dt;
        this.scPhase2 += TWO_PI * blowerHz * 1.5 * dt;
        this.scPhase3 += TWO_PI * blowerHz * 2.0 * dt;
        const scAmp =
          this.tuning.superchargerWhine *
          (0.24 + 0.76 * this.sScLoad) *
          clamp(rpmNorm * 1.25, 0.14, 1.0) *
          0.25;
        const rawBlower =
          Math.sin(this.scPhase) * 0.62 +
          Math.sin(this.scPhase2) * 0.22 +
          Math.sin(this.scPhase3) * 0.10 +
          pinkNoise * 0.18;
        scSig =
          (rawBlower * 0.72 + this.scFilter.process(rawBlower * 1.25) * 0.45) *
          scAmp *
          (this.tuning.superchargerType === 'centrifugal' ? 0.78 : 1.0);
      }

      // Stereo bank balance
      const w = ac.stereoWidth * 0.46;
      const mid = (bankL + bankR) * 0.5;
      const side = (bankL - bankR) * 0.5 * (0.35 + w);
      const centerMix = intakeSig + mechSig + fanSig + propSig + turboSig + scSig + starterSig;

      const jakeBoostGain = this.params.jakeBrakeActive ? 1.55 : 1.0;
      let sL = (mid + side + centerMix) * this.sActiveGain * 0.52 * jakeBoostGain;
      let sR = (mid - side + centerMix) * this.sActiveGain * 0.52 * jakeBoostGain;

      // 18 Hz DC blocker
      const dcOutL = sL - this.dcPrevInL + this.dcCoeff * this.dcPrevOutL;
      this.dcPrevInL = sL;
      this.dcPrevOutL = dcOutL;
      const dcOutR = sR - this.dcPrevInR + this.dcCoeff * this.dcPrevOutR;
      this.dcPrevInR = sR;
      this.dcPrevOutR = dcOutR;

      // Soft master limiting ceiling (strictly finite, <= 0.94)
      outL[i] = Number.isFinite(dcOutL) ? Math.tanh(dcOutL * 1.08) * 0.94 : 0;
      outR[i] = Number.isFinite(dcOutR) ? Math.tanh(dcOutR * 1.08) * 0.94 : 0;
    }
  }
}
