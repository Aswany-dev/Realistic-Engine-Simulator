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
}

const MAX_VOICES = 32;
const RUNNER_BUF_SIZE = 1024;
const PIPE_BUF_SIZE = 4096;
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
    const fc = clamp(freqHz, 25, sampleRate * 0.44);
    const A = Math.pow(10, gainDb / 40);
    const w0 = (TWO_PI * fc) / sampleRate;
    const cosW0 = Math.cos(w0);
    const alpha = Math.sin(w0) / (2 * Math.max(0.2, q));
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
    const alpha = Math.sin(w0) / (2 * Math.max(0.2, q));
    const a0 = 1 + alpha;
    this.b0 = alpha / a0;
    this.b1 = 0;
    this.b2 = -alpha / a0;
    this.a1 = (-2 * cosW0) / a0;
    this.a2 = (1 - alpha) / a0;
  }

  setLowpass(sampleRate: number, freqHz: number, q = 0.707): void {
    const fc = clamp(freqHz, 80, sampleRate * 0.45);
    const w0 = (TWO_PI * fc) / sampleRate;
    const cosW0 = Math.cos(w0);
    const alpha = Math.sin(w0) / (2 * Math.max(0.2, q));
    const a0 = 1 + alpha;
    this.b0 = ((1 - cosW0) * 0.5) / a0;
    this.b1 = (1 - cosW0) / a0;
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
 * Pure TypeScript, zero-GC-allocation stereo engine acoustics synthesis kernel.
 * Runs identically inside the real-time AudioWorkletProcessor AND Node/Vitest
 * for offline 48 kHz spectral verification of all 20 engines.
 */
export class EngineSynthKernel {
  readonly sampleRate: number;
  private spec: EngineSpec;
  private tuning: EngineTuning;
  private exhaust: ExhaustAcousticParams;

  // Deterministic PRNG (xorshift32) for noise & cycle-to-cycle combustion variability
  private rngState = 0x9e3779b9;

  // Smoothed runtime state (eliminates zipper noise)
  private sRpm = 0;
  private sThrottle = 0;
  private sLoad = 0;
  private sBoost = 0;
  private sTurboSpool = 0;
  private sScLoad = 0;
  private sBov = 0;
  private sActiveGain = 0;
  private crankAngleDeg = 0;
  private cycleCount = 0;
  private lopePhase = 0;
  private starterPhase = 0;
  private scPhase = 0;
  private scPhase2 = 0;
  private turboPhase = 0;
  private fanPhase = 0;
  private propPhase = 0;
  private jakeTimerS = 0;
  private revCutCounter = 0;
  private popCooldownS = 0;

  // Preallocated firing-event table (flat arrays for zero GC)
  private eventCount = 0;
  private eventAngles = new Float32Array(24);
  private eventBanks = new Uint8Array(24);
  private eventDelaysSamples = new Int32Array(24);
  private eventVolumes = new Float32Array(24);
  private avgRunnerLengthM = 0.55;

  // Preallocated combustion voice pool (max 32 active cylinder blowdown pulses)
  private vActive = new Uint8Array(MAX_VOICES);
  private vBank = new Uint8Array(MAX_VOICES);
  private vAge = new Float32Array(MAX_VOICES);
  private vAttackS = new Float32Array(MAX_VOICES);
  private vDecayS = new Float32Array(MAX_VOICES);
  private vTailS = new Float32Array(MAX_VOICES);
  private vAmp = new Float32Array(MAX_VOICES);
  private vDelaySamples = new Int32Array(MAX_VOICES);
  private vPhase = new Float32Array(MAX_VOICES);
  private vFreq = new Float32Array(MAX_VOICES);
  private vKnock = new Float32Array(MAX_VOICES);
  private vPitchDrop = new Float32Array(MAX_VOICES);

  // Overrun pop / backfire voice pool (8 slots)
  private pActive = new Uint8Array(8);
  private pAge = new Float32Array(8);
  private pDecayS = new Float32Array(8);
  private pAmp = new Float32Array(8);
  private pBank = new Uint8Array(8);

  // Per-bank runner propagation delay buffers (physical UEL vs EL!)
  private runnerBufL = new Float32Array(RUNNER_BUF_SIZE);
  private runnerBufR = new Float32Array(RUNNER_BUF_SIZE);
  private runnerIdx = 0;

  // Dual exhaust waveguide feedback delay lines
  private pipeBufL = new Float32Array(PIPE_BUF_SIZE);
  private pipeBufR = new Float32Array(PIPE_BUF_SIZE);
  private pipeIdx = 0;
  private pipeDampL = 0;
  private pipeDampR = 0;
  private pipeDelaySamples = 180;

  // Per-bank 3-band formant filter bank + chamber resonator + muffler LPF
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

  // Intake, turbo, diesel knock, and prop aero filters
  private intakeFilter = new BiquadFilter();
  private knockFilter = new BiquadFilter();
  private turboFilter = new BiquadFilter();
  private bovFilter = new BiquadFilter();
  private propFilter = new BiquadFilter();
  private popFilter = new BiquadFilter();

  // DC blocker state (18 Hz high-pass)
  private dcPrevInL = 0;
  private dcPrevOutL = 0;
  private dcPrevInR = 0;
  private dcPrevOutR = 0;
  private dcCoeff = 0.997;

  // Live target runtime parameters
  private params: DspRuntimeParams = {
    rpm: 0,
    throttle: 0,
    load: 0,
    boostBar: 0,
    turboSpool: 0,
    bovEvent: 0,
    superchargerLoad: 0,
    warmupFactor: 0.2,
    ignitionState: 0,
    revLimiterActive: false,
    shiftCutActive: false,
    jakeBrakeActive: false,
    exhaustTempC: 300,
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

  reconfigure(spec: EngineSpec, tuning: EngineTuning, clearBuffers = false): void {
    this.spec = spec;
    this.tuning = tuning;
    this.exhaust = computeExhaustParams(spec, tuning);

    const events = spec.firingEvents;
    this.eventCount = Math.min(24, events.length);
    let lenSum = 0;
    for (let i = 0; i < this.eventCount; i++) lenSum += events[i].runnerLengthM;
    this.avgRunnerLengthM = lenSum / Math.max(1, this.eventCount);

    this.rebuildEventDelays(480);
    this.rebuildFilters();

    if (clearBuffers) {
      this.vActive.fill(0);
      this.pActive.fill(0);
      this.runnerBufL.fill(0);
      this.runnerBufR.fill(0);
      this.pipeBufL.fill(0);
      this.pipeBufR.fill(0);
      this.pipeDampL = 0;
      this.pipeDampR = 0;
      this.fL0.reset(); this.fL1.reset(); this.fL2.reset();
      this.fR0.reset(); this.fR1.reset(); this.fR2.reset();
      this.chL.reset(); this.chR.reset();
      this.lpL.reset(); this.lpR.reset();
      this.intakeFilter.reset();
      this.knockFilter.reset();
      this.turboFilter.reset();
      this.bovFilter.reset();
      this.propFilter.reset();
      this.popFilter.reset();
      this.crankAngleDeg = 0;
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
      this.eventDelaysSamples[i] = clamp(delaySamples, 1, RUNNER_BUF_SIZE - 4);
    }

    const pipeSamples = Math.round(((ex.pipeLengthM * 2) / speed) * this.sampleRate);
    this.pipeDelaySamples = clamp(pipeSamples, 16, PIPE_BUF_SIZE - 4);
  }

  private rebuildFilters(): void {
    const ac = this.spec.acoustics;
    const ex = this.exhaust;
    const dispShift = 1 / Math.pow(this.tuning.displacementScale, 0.35);

    const [fm0, fm1, fm2] = ac.formants;
    this.fL0.setPeaking(this.sampleRate, fm0.freqHz * dispShift, fm0.q, fm0.gainDb);
    this.fR0.setPeaking(this.sampleRate, fm0.freqHz * dispShift * 1.015, fm0.q, fm0.gainDb);
    this.fL1.setPeaking(this.sampleRate, fm1.freqHz * dispShift, fm1.q, fm1.gainDb);
    this.fR1.setPeaking(this.sampleRate, fm1.freqHz * dispShift * 0.985, fm1.q, fm1.gainDb);
    this.fL2.setPeaking(this.sampleRate, fm2.freqHz * ex.brightnessMult * 0.85, fm2.q * ac.expansionChamberQ * 0.55, fm2.gainDb);
    this.fR2.setPeaking(this.sampleRate, fm2.freqHz * ex.brightnessMult * 0.88, fm2.q * ac.expansionChamberQ * 0.55, fm2.gainDb);

    this.chL.setPeaking(this.sampleRate, ex.chamberFreqHz, ex.chamberQ, ex.chamberGainDb);
    this.chR.setPeaking(this.sampleRate, ex.chamberFreqHz * 1.012, ex.chamberQ, ex.chamberGainDb);

    this.lpL.setLowpass(this.sampleRate, ex.lowpassCutoffHz, 0.85);
    this.lpR.setLowpass(this.sampleRate, ex.lowpassCutoffHz, 0.85);

    const intakeBonus =
      this.tuning.intakeType === 'itb_trumpets' || this.tuning.intakeType === 'velocity_stacks'
        ? 1.35
        : this.tuning.intakeType === 'cold_air_cone'
          ? 1.12
          : 0.9;
    this.intakeFilter.setBandpass(this.sampleRate, ac.intakeFreqHz * intakeBonus, 2.2);
    this.knockFilter.setBandpass(this.sampleRate, 2150, 2.4);
    this.turboFilter.setBandpass(this.sampleRate, 4600, 4.2);
    this.bovFilter.setBandpass(this.sampleRate, 2600, 2.0);
    this.propFilter.setLowpass(this.sampleRate, 210, 0.9);
    this.popFilter.setBandpass(this.sampleRate, 380, 1.1);
  }

  setRuntimeParams(next: Partial<DspRuntimeParams>): void {
    Object.assign(this.params, next);
  }

  private spawnCombustionPulse(bank: number, volScale: number, rpmNorm: number, isJake: boolean): void {
    let slot = -1;
    for (let i = 0; i < MAX_VOICES; i++) {
      if (this.vActive[i] === 0) {
        slot = i;
        break;
      }
    }
    if (slot === -1) {
      // Reuse oldest slot if pool saturated (e.g. V12 at extreme RPM)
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
    const coldBoost = 1 + (1 - this.params.warmupFactor) * 0.45;
    const covNoise = this.rand() * ac.idleCov * (1.15 - 0.65 * rpmNorm) * coldBoost;
    const lopeMod = 1 + Math.sin(this.lopePhase) * ac.camLope * clamp(1.1 - rpmNorm * 3.1, 0, 1);

    const revRateScale = clamp(1 / (0.65 + rpmNorm * 1.15), 0.35, 1.2);
    this.vActive[slot] = 1;
    this.vBank[slot] = bank;
    this.vAge[slot] = 0;
    this.vAttackS[slot] = Math.max(0.0001, (ac.attackMs / 1000) * (isJake ? 0.55 : revRateScale));
    this.vDecayS[slot] = Math.max(0.001, (ac.decayMs / 1000) * (isJake ? 0.68 : revRateScale));
    this.vTailS[slot] = Math.max(0.002, (ac.tailMs / 1000) * revRateScale);

    const baseAmp =
      (isJake ? 1.18 : 0.48 + this.sLoad * 0.52) *
      volScale *
      (1 + covNoise) *
      lopeMod *
      (this.spec.isRotary ? 1.08 : 1.0);
    this.vAmp[slot] = clamp(baseAmp, 0.15, 1.65);

    const baseDelay = this.eventDelaysSamples[0] || 60;
    this.vDelaySamples[slot] = baseDelay;
    this.vPhase[slot] = 0;

    // Pulse body pitch lifts with RPM and shrinks with displacement
    const dispPitch = 1 / Math.pow(this.tuning.displacementScale, 0.42);
    const fundamentalPulseHz =
      clamp(ac.formants[0].freqHz * dispPitch * (0.72 + rpmNorm * 0.95), 48, 920) * (1 + covNoise * 0.18);
    this.vFreq[slot] = isJake ? 135 : fundamentalPulseHz;
    this.vPitchDrop[slot] = 1.65 + ac.metallicEdge * 0.75;
    this.vKnock[slot] = ac.dieselKnock * (1.1 - this.sThrottle * 0.25) * (isJake ? 1.6 : 1.0);
  }

  private spawnOverrunPop(bank: number, strength: number): void {
    for (let i = 0; i < 8; i++) {
      if (this.pActive[i] === 0) {
        this.pActive[i] = 1;
        this.pBank[i] = bank;
        this.pAge[i] = 0;
        this.pDecayS[i] = 0.022 + Math.abs(this.rand()) * 0.042;
        this.pAmp[i] = clamp(strength * (0.75 + 0.5 * Math.abs(this.rand())), 0.2, 1.6);
        return;
      }
    }
  }

  processBlock(outL: Float32Array, outR: Float32Array, numSamples: number): void {
    const sr = this.sampleRate;
    const dt = 1 / sr;
    const ac = this.spec.acoustics;
    const ex = this.exhaust;

    // Update exhaust wave speed from simulated EGT (~360..580 m/s)
    const waveSpeed = 350 + clamp((this.params.exhaustTempC - 100) * 0.26, 0, 230);
    const targetPipeSamples = clamp(Math.round(((ex.pipeLengthM * 2) / waveSpeed) * sr), 16, PIPE_BUF_SIZE - 4);
    this.pipeDelaySamples += Math.round((targetPipeSamples - this.pipeDelaySamples) * 0.08);

    const smoothCoeff = 1 - Math.exp(-dt * 42);
    const gainCoeff = 1 - Math.exp(-dt * 28);
    const isRunning = this.params.ignitionState === 2;
    const isCranking = this.params.ignitionState === 1;
    const targetGain = isRunning || isCranking ? 1 : 0;

    // Two-stroke vs 4-stroke cylinder scaling so single-cyl and V12 maintain comparable loudness
    const cylNorm = 1 / Math.sqrt(Math.max(1, this.spec.cylinders) * (this.spec.cycleDeg === 360 ? 1.35 : 0.72));

    for (let i = 0; i < numSamples; i++) {
      // Smooth control parameters per sample
      this.sRpm += (this.params.rpm - this.sRpm) * smoothCoeff;
      this.sThrottle += (this.params.throttle - this.sThrottle) * smoothCoeff;
      this.sLoad += (this.params.load - this.sLoad) * smoothCoeff;
      this.sBoost += (this.params.boostBar - this.sBoost) * smoothCoeff;
      this.sTurboSpool += (this.params.turboSpool - this.sTurboSpool) * smoothCoeff;
      this.sScLoad += (this.params.superchargerLoad - this.sScLoad) * smoothCoeff;
      this.sBov += (this.params.bovEvent - this.sBov) * (1 - Math.exp(-dt * 24));
      this.sActiveGain += (targetGain - this.sActiveGain) * gainCoeff;

      if (this.sActiveGain < 0.0005 && this.sRpm < 15) {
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
      this.lopePhase += TWO_PI * (3.8 + rpmNorm * 4.2) * dt;

      // Check rev limiter / shift cut firing suppression
      let fireAllowed = isRunning && !this.params.shiftCutActive;
      if (this.params.revLimiterActive) {
        this.revCutCounter++;
        const cutPeriod = this.tuning.revLimiterType === 'race_bounce' ? 1400 : this.tuning.revLimiterType === 'ignition_cut' ? 2100 : 2800;
        fireAllowed = (this.revCutCounter % cutPeriod) > cutPeriod * 0.62;
        if (!fireAllowed && (this.revCutCounter % cutPeriod) === 1 && this.tuning.revLimiterType !== 'fuel_cut') {
          this.spawnOverrunPop(this.cycleCount & 1, 1.15);
        }
      } else {
        this.revCutCounter = 0;
      }

      // Schedule exact crank-angle cylinder combustion events (suppressed when diesel Jake brake cuts fuel!)
      if (fireAllowed && !this.params.jakeBrakeActive && this.sRpm > 80) {
        for (let e = 0; e < this.eventCount; e++) {
          const evAngle = this.eventAngles[e];
          const hit = wrapped
            ? evAngle >= prevAngle || evAngle < nextAngle
            : evAngle >= prevAngle && evAngle < nextAngle;
          if (hit) {
            this.spawnCombustionPulse(this.eventBanks[e], this.eventVolumes[e], rpmNorm, false);
          }
        }
      }

      // Diesel Jake Brake staccato compression-release hammering on coast-down
      let jakeBlast = 0;
      if (this.params.jakeBrakeActive && isRunning) {
        this.jakeTimerS -= dt;
        if (this.jakeTimerS <= 0) {
          const jakeFreq = clamp((this.sRpm / 60) * 3.0, 12, 95);
          this.jakeTimerS = 1 / jakeFreq;
          this.spawnCombustionPulse(0, 1.48, rpmNorm, true);
          this.spawnOverrunPop(0, 1.35);
          jakeBlast = 1.0;
        }
      }

      // Overrun burble & pop generator when lifting off throttle at high RPM / heat
      if (isRunning && this.sThrottle < 0.08 && rpmNorm > 0.34 && this.tuning.overrunPopLevel > 0.05) {
        this.popCooldownS -= dt;
        if (this.popCooldownS <= 0) {
          const prob = this.tuning.overrunPopLevel * ex.overrunMult * rpmNorm;
          this.popCooldownS = 0.045 + Math.abs(this.rand()) * (0.28 / Math.max(0.25, prob));
          if (Math.abs(this.rand()) < clamp(prob * 0.72, 0, 0.92)) {
            this.spawnOverrunPop(this.rand() > 0 ? 0 : 1, prob * 0.85);
          }
        }
      }

      // Accumulate active combustion pulse bank excitations
      let cylExciteL = 0;
      let cylExciteR = 0;
      let knockBurst = 0;

      for (let v = 0; v < MAX_VOICES; v++) {
        if (this.vActive[v] === 0) continue;
        const age = this.vAge[v];
        const atk = this.vAttackS[v];
        const dec = this.vDecayS[v];
        const tail = this.vTailS[v];
        const totalLife = atk + dec + tail * 3.2;

        if (age >= totalLife) {
          this.vActive[v] = 0;
          continue;
        }
        this.vAge[v] = age + dt;

        // Physically shaped blowdown pressure envelope
        let env: number;
        if (age < atk) {
          env = age / atk;
        } else {
          const tDec = age - atk;
          env = 0.76 * Math.exp(-tDec / dec) + 0.24 * Math.exp(-tDec / tail);
        }

        // Chirped pressure transient (pitch drops rapidly after exhaust valve opens!)
        const pitchMult = 1 + this.vPitchDrop[v] * Math.exp(-age / Math.max(0.001, dec * 0.75));
        const ph = this.vPhase[v] + TWO_PI * this.vFreq[v] * pitchMult * dt;
        this.vPhase[v] = ph > TWO_PI ? ph - TWO_PI : ph;

        // Asymmetric saw/sine blowdown waveform captures sharp valve opening vs smooth scavenging
        const tone = Math.sin(ph) * 0.68 + Math.sin(ph * 2) * (0.28 + ac.metallicEdge * 0.16) + Math.sin(ph * 3) * (0.14 * ac.brightness);
        const sub = Math.sin(ph * 0.5) * ac.subWeight * 0.24;
        const noise = this.rand() * (0.20 + ac.rasp * 0.28) * Math.exp(-age / Math.max(0.0012, dec * 0.9));

        const sig = (tone + sub + noise) * env * this.vAmp[v] * cylNorm;
        if (this.vBank[v] === 0) {
          cylExciteL += sig;
        } else {
          cylExciteR += sig;
        }

        // Diesel compression-ignition metallic knock impulse right after TDC
        if (this.vKnock[v] > 0 && age < 0.0055) {
          knockBurst += this.rand() * Math.exp(-age / 0.0014) * this.vKnock[v] * 0.55;
        }
      }

      // Continuous crank-synchronous harmonic spine so high-RPM engines never sound thin or grainy
      const fireFreqHz = (this.sRpm / 60) * (this.spec.cylinders / (this.spec.cycleDeg === 360 ? 1 : 2));
      const spineAmp = (isRunning && !this.params.jakeBrakeActive ? 0.14 + this.sLoad * 0.18 : 0.02) * (this.spec.isRotary ? 1.15 : 1.0);
      const spineAngleRad = (this.crankAngleDeg / this.spec.cycleDeg) * TWO_PI * this.spec.cylinders;
      const harmonicSpine =
        (Math.sin(spineAngleRad) * 0.58 +
          Math.sin(spineAngleRad * 2) * 0.26 * ac.brightness +
          Math.sin(spineAngleRad * 0.5) * (0.25 * ac.subWeight + 0.18 * ac.camLope)) *
        spineAmp *
        clamp(fireFreqHz / 45, 0.2, 1.0);

      cylExciteL += harmonicSpine * (1 + ac.idleCov * 0.2 * Math.sin(this.lopePhase));
      cylExciteR += harmonicSpine * (1 - ac.idleCov * 0.2 * Math.sin(this.lopePhase));

      // Starter motor cranking sound (solenoid electric whine + heavy compression thumps)
      let starterSig = 0;
      if (isCranking) {
        this.starterPhase += TWO_PI * (340 + 45 * Math.sin(this.crankAngleDeg * 0.04)) * dt;
        const compPulse = Math.pow(Math.max(0, Math.sin((this.crankAngleDeg / 180) * Math.PI)), 6);
        starterSig = Math.sin(this.starterPhase) * 0.11 + compPulse * (0.24 + 0.08 * this.rand());
      }

      // Write raw bank excitations into physical runner delay lines (UEL vs EL!)
      this.runnerBufL[this.runnerIdx] = cylExciteL;
      this.runnerBufR[this.runnerIdx] = cylExciteR;

      const dL = this.eventDelaysSamples[0] || 48;
      const dR = this.eventDelaysSamples[Math.min(1, this.eventCount - 1)] || dL;
      const readL = (this.runnerIdx - dL + RUNNER_BUF_SIZE) & (RUNNER_BUF_SIZE - 1);
      const readR = (this.runnerIdx - dR + RUNNER_BUF_SIZE) & (RUNNER_BUF_SIZE - 1);
      const rOutL = this.runnerBufL[readL];
      const rOutR = this.runnerBufR[readR];
      this.runnerIdx = (this.runnerIdx + 1) & (RUNNER_BUF_SIZE - 1);

      // Bank crossover matrix (Independent duals vs H-Pipe vs X-Pipe vs Single collector)
      const cross = ex.bankCrossMix * 0.5;
      let bankL = rOutL * (1 - cross) + rOutR * cross;
      let bankR = rOutR * (1 - cross) + rOutL * cross;

      // Dual exhaust waveguide resonator (strictly bounded feedback!)
      const pRead = (this.pipeIdx - this.pipeDelaySamples + PIPE_BUF_SIZE) & (PIPE_BUF_SIZE - 1);
      const fbL = this.pipeBufL[pRead];
      const fbR = this.pipeBufR[pRead];
      this.pipeDampL += (fbL - this.pipeDampL) * (1 - ex.waveguideDamping);
      this.pipeDampR += (fbR - this.pipeDampR) * (1 - ex.waveguideDamping);

      const wgInL = bankL + this.pipeDampL * ex.waveguideFeedback;
      const wgInR = bankR + this.pipeDampR * ex.waveguideFeedback;
      this.pipeBufL[this.pipeIdx] = Math.tanh(wgInL * 0.92);
      this.pipeBufR[this.pipeIdx] = Math.tanh(wgInR * 0.92);
      this.pipeIdx = (this.pipeIdx + 1) & (PIPE_BUF_SIZE - 1);

      bankL = wgInL;
      bankR = wgInR;

      // Apply 3-band engine-specific acoustic formants + chamber resonator + muffler LPF
      bankL = this.fL2.process(this.fL1.process(this.fL0.process(bankL)));
      bankR = this.fR2.process(this.fR1.process(this.fR0.process(bankR)));
      bankL = this.chL.process(bankL);
      bankR = this.chR.process(bankR);

      // Asymmetric soft saturation (sculpts even/odd harmonics cleanly)
      const drive = ac.saturationDrive * (0.68 + 0.52 * this.sLoad);
      bankL = Math.tanh(bankL * drive + ac.saturationBias) - Math.tanh(ac.saturationBias);
      bankR = Math.tanh(bankR * drive + ac.saturationBias) - Math.tanh(ac.saturationBias);

      // Overrun exhaust pop / crackle detonations
      let popL = 0;
      let popR = 0;
      for (let p = 0; p < 8; p++) {
        if (this.pActive[p] === 0) continue;
        const pAge = this.pAge[p];
        if (pAge > this.pDecayS[p] * 4) {
          this.pActive[p] = 0;
          continue;
        }
        this.pAge[p] = pAge + dt;
        const pEnv = Math.exp(-pAge / this.pDecayS[p]);
        const pSig = this.popFilter.process(this.rand() * 2.2) * pEnv * this.pAmp[p];
        if (this.pBank[p] === 0) popL += pSig;
        else popR += pSig;
      }

      bankL = this.lpL.process(bankL * ex.exhaustGain + popL * 0.85 + jakeBlast * 0.9);
      bankR = this.lpR.process(bankR * ex.exhaustGain + popR * 0.85 + jakeBlast * 0.9);

      // Intake induction roar (front of engine, centered)
      const intakeEnv = (0.12 + this.sThrottle * 0.92) * (0.35 + rpmNorm * 0.85);
      const intakeGainScale =
        this.tuning.intakeType === 'velocity_stacks'
          ? 1.4
          : this.tuning.intakeType === 'itb_trumpets'
            ? 1.28
            : this.tuning.intakeType === 'cold_air_cone'
              ? 1.05
              : 0.65;
      const intakeSig =
        this.intakeFilter.process(this.rand() * 0.85 + Math.sin(spineAngleRad) * 0.4) *
        ac.intakeGain *
        intakeEnv *
        intakeGainScale *
        0.24;

      // Diesel knock + mechanical valvetrain clatter
      const mechSig =
        (knockBurst > 0 ? this.knockFilter.process(knockBurst) * 0.85 : 0) +
        this.rand() * ac.mechanicalGain * 0.045 * (0.4 + rpmNorm * 0.6);

      // Air-cooled cooling fan whirr (Flat-6 & heavy diesels)
      let fanSig = 0;
      if (ac.coolingFanGain > 0) {
        this.fanPhase += TWO_PI * clamp((this.sRpm / 60) * 11, 80, 1800) * dt;
        fanSig = (Math.sin(this.fanPhase) * 0.55 + this.rand() * 0.25) * ac.coolingFanGain * 0.065 * (0.25 + rpmNorm * 0.85);
      }

      // Aircraft propeller blade-pass modulation & aero wash
      let propSig = 0;
      if (ac.propBlades > 0) {
        const bladePassHz = clamp((this.sRpm / 60) * ac.propBlades * 0.62, 18, 220);
        this.propPhase += TWO_PI * bladePassHz * dt;
        const chop = 0.55 + 0.45 * Math.sin(this.propPhase);
        propSig = this.propFilter.process(this.rand() * 0.9 * chop) * (0.35 + rpmNorm * 0.72) * 0.42;
        const propAm = 0.84 + 0.16 * Math.sin(this.propPhase);
        bankL *= propAm;
        bankR *= propAm;
      }

      // Turbocharger compressor spool whistle + Blow-Off Valve / Flutter Surge
      let turboSig = 0;
      if (this.tuning.turboEnabled && (this.sTurboSpool > 0.03 || this.sBov > 0.02)) {
        const whistleHz = clamp(
          2200 + this.sTurboSpool * (8600 - this.tuning.turboSize * 2600),
          1800,
          11500
        );
        this.turboPhase += TWO_PI * whistleHz * dt;
        const spoolLevel = Math.max(0, this.sTurboSpool - 0.05) * (0.55 + this.sThrottle * 0.75);
        turboSig += (Math.sin(this.turboPhase) * 0.78 + Math.sin(this.turboPhase * 1.498) * 0.22) * spoolLevel * 0.16;
        turboSig += this.turboFilter.process(this.rand() * spoolLevel * 0.45);

        if (this.sBov > 0.02) {
          const flutter =
            this.tuning.bovType === 'flutter_surge'
              ? 0.45 + 0.55 * Math.max(0, Math.sin(this.lopePhase * 6.8))
              : this.tuning.bovType === 'recirc'
                ? 0.42
                : 1.0;
          turboSig += this.bovFilter.process(this.rand() * this.sBov * flutter * 0.72);
        }
      }

      // Supercharger positive-displacement lobe-mesh whine (Roots / Twin-Screw / Centrifugal)
      let scSig = 0;
      if (this.tuning.superchargerEnabled && this.sRpm > 120) {
        const lobes =
          this.tuning.superchargerType === 'roots'
            ? 3
            : this.tuning.superchargerType === 'twin_screw'
              ? 4
              : 10;
        const blowerHz = clamp((this.sRpm / 60) * this.tuning.pulleyRatio * lobes * 2.2, 320, 6800);
        this.scPhase += TWO_PI * blowerHz * dt;
        this.scPhase2 += TWO_PI * blowerHz * 1.5 * dt;
        const scAmp =
          this.tuning.superchargerWhine *
          (0.28 + 0.72 * this.sScLoad) *
          clamp(rpmNorm * 1.25, 0.15, 1.0) *
          0.26;
        scSig =
          (Math.sin(this.scPhase) * 0.70 + Math.sin(this.scPhase2) * 0.22 + Math.sin(this.scPhase * 2) * 0.08) *
          scAmp *
          (this.tuning.superchargerType === 'centrifugal' ? 0.80 : 1.0);
      }

      // Stereo spread according to bank layout width
      const w = ac.stereoWidth * 0.46;
      const mid = (bankL + bankR) * 0.5;
      const side = (bankL - bankR) * 0.5 * (0.35 + w);
      const centerMix = intakeSig + mechSig + fanSig + propSig + turboSig + scSig + starterSig;

      const jakeBoostGain = this.params.jakeBrakeActive ? 1.55 : 1.0;
      let sL = (mid + side + centerMix) * this.sActiveGain * 0.48 * jakeBoostGain;
      let sR = (mid - side + centerMix) * this.sActiveGain * 0.48 * jakeBoostGain;

      // 18 Hz DC blocker
      const dcOutL = sL - this.dcPrevInL + this.dcCoeff * this.dcPrevOutL;
      this.dcPrevInL = sL;
      this.dcPrevOutL = dcOutL;
      const dcOutR = sR - this.dcPrevInR + this.dcCoeff * this.dcPrevOutR;
      this.dcPrevInR = sR;
      this.dcPrevOutR = dcOutR;

      // Strict NaN/Infinity guard + soft master limiter ceiling (<= 0.98)
      const safeL = Number.isFinite(dcOutL) ? Math.tanh(dcOutL * 1.1) * 0.94 : 0;
      const safeR = Number.isFinite(dcOutR) ? Math.tanh(dcOutR * 1.1) * 0.94 : 0;

      outL[i] = safeL;
      outR[i] = safeR;
    }
  }
}
