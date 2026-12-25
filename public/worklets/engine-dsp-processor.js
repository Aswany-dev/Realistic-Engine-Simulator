"use strict";
(() => {
  // src/exhaust/ExhaustModel.ts
  var EXHAUST_PRESETS = {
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
      crossBias: 0.25
    },
    sport_catback: {
      lowpassHz: 4800,
      feedbackMult: 0.94,
      dampingDelta: 0.04,
      chamberFreqHz: 255,
      chamberQ: 2,
      chamberGainDb: 4.5,
      flowEfficiency: 1.02,
      brightnessMult: 1.06,
      overrunMult: 0.95,
      gain: 0.95,
      crossBias: 0.14
    },
    chambered_muscle: {
      lowpassHz: 3900,
      feedbackMult: 1.02,
      dampingDelta: 0,
      chamberFreqHz: 138,
      chamberQ: 2.8,
      chamberGainDb: 6.5,
      flowEfficiency: 1,
      brightnessMult: 0.96,
      overrunMult: 1.15,
      gain: 1.04,
      crossBias: -0.06
    },
    titanium_race: {
      lowpassHz: 8400,
      feedbackMult: 1.08,
      dampingDelta: -0.1,
      chamberFreqHz: 620,
      chamberQ: 3.1,
      chamberGainDb: 5.5,
      flowEfficiency: 1.07,
      brightnessMult: 1.32,
      overrunMult: 1.1,
      gain: 1.08,
      crossBias: 0.18
    },
    straight_pipe: {
      lowpassHz: 11800,
      feedbackMult: 1.05,
      dampingDelta: -0.12,
      chamberFreqHz: 410,
      chamberQ: 1.8,
      chamberGainDb: 4,
      flowEfficiency: 1.09,
      brightnessMult: 1.42,
      overrunMult: 1.4,
      gain: 1.16,
      crossBias: -0.12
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
      crossBias: 0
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
      crossBias: -0.35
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
      crossBias: 0.28
    }
  };
  var HEADER_FLOW = {
    cast_manifold: { flow: 0.96, crossMix: 0.05, brightness: 0.86, lenScale: 0.72 },
    equal_length: { flow: 1.03, crossMix: 0.22, brightness: 1.14, lenScale: 1 },
    unequal_length: { flow: 0.99, crossMix: 0.12, brightness: 0.88, lenScale: 1.15 },
    tri_y: { flow: 1.02, crossMix: 0.18, brightness: 1.02, lenScale: 1.08 },
    long_tube: { flow: 1.05, crossMix: 0.06, brightness: 1.05, lenScale: 1.32 },
    inconel_f1: { flow: 1.09, crossMix: 0.3, brightness: 1.38, lenScale: 0.82 },
    individual_stubs: { flow: 1.06, crossMix: -0.45, brightness: 1.22, lenScale: 0.55 }
  };
  var INTAKE_FLOW = {
    stock_airbox: 0.97,
    cold_air_cone: 1.01,
    itb_trumpets: 1.06,
    velocity_stacks: 1.08,
    compressor_plenum: 1.03
  };
  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }
  function computeExhaustParams(spec, tuning) {
    const ex = EXHAUST_PRESETS[tuning.exhaustType];
    const hd = HEADER_FLOW[tuning.headerType];
    const intakeFlow = INTAKE_FLOW[tuning.intakeType];
    const openFactor = clamp(tuning.exhaustValve * 0.65 + (1 - tuning.mufflerLevel) * 0.55, 0.08, 1.25);
    const bankCrossMix = clamp(spec.acoustics.bankCrossMix + ex.crossBias + hd.crossMix, 0, 0.98);
    const pipeLengthM = clamp(spec.acoustics.pipeLengthM * hd.lenScale * (0.85 + 0.3 * tuning.displacementScale), 0.35, 4.2);
    const isTwoStrokeChamber = spec.cycleDeg === 360 && !spec.isRotary;
    const rawFeedback = isTwoStrokeChamber ? spec.acoustics.waveguideFeedback * ex.feedbackMult * (0.86 + 0.16 * openFactor) : spec.acoustics.waveguideFeedback * ex.feedbackMult * (0.48 + 0.16 * openFactor);
    const waveguideFeedback = isTwoStrokeChamber ? clamp(rawFeedback, 0.42, 0.82) : clamp(rawFeedback, 0.14, 0.44);
    const waveguideDamping = clamp(
      spec.acoustics.waveguideDamping + ex.dampingDelta + tuning.mufflerLevel * 0.24 - tuning.exhaustValve * 0.1 + (isTwoStrokeChamber ? -0.04 : 0.1),
      0.16,
      0.9
    );
    const lowpassCutoffHz = clamp(
      ex.lowpassHz * (0.36 + 0.78 * openFactor) * (tuning.exhaustType === "stock_touring" ? 0.88 : 1.05),
      950,
      14800
    );
    const chamberFreqHz = clamp(ex.chamberFreqHz / Math.sqrt(tuning.displacementScale), 55, 2600);
    const chamberQ = clamp(ex.chamberQ * (tuning.exhaustType === "expansion_chamber" ? 1.05 : 0.75 + 0.4 * tuning.mufflerLevel), 0.8, 7.2);
    const chamberGainDb = ex.chamberGainDb * (0.55 + 0.55 * tuning.mufflerLevel);
    const forceEqualRunners = tuning.headerType === "equal_length" || tuning.headerType === "inconel_f1";
    const forceUnequalRunners = tuning.headerType === "unequal_length";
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
      exhaustGain: ex.gain * (0.62 + 0.48 * openFactor)
    };
  }

  // src/audio/dsp/EngineSynthKernel.ts
  var MAX_VOICES = 48;
  var RUNNER_BUF_SIZE = 2048;
  var RUNNER_MASK = RUNNER_BUF_SIZE - 1;
  var PIPE_BUF_SIZE = 4096;
  var PIPE_MASK = PIPE_BUF_SIZE - 1;
  var TWO_PI = Math.PI * 2;
  function clamp2(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }
  var BiquadFilter = class {
    b0 = 1;
    b1 = 0;
    b2 = 0;
    a1 = 0;
    a2 = 0;
    z1 = 0;
    z2 = 0;
    reset() {
      this.z1 = 0;
      this.z2 = 0;
    }
    setPeaking(sampleRate2, freqHz, q, gainDb) {
      const fc = clamp2(freqHz, 28, sampleRate2 * 0.44);
      const A = Math.pow(10, gainDb / 40);
      const w0 = TWO_PI * fc / sampleRate2;
      const cosW0 = Math.cos(w0);
      const alpha = Math.sin(w0) / (2 * Math.max(0.25, q));
      const a0 = 1 + alpha / A;
      this.b0 = (1 + alpha * A) / a0;
      this.b1 = -2 * cosW0 / a0;
      this.b2 = (1 - alpha * A) / a0;
      this.a1 = -2 * cosW0 / a0;
      this.a2 = (1 - alpha / A) / a0;
    }
    setBandpass(sampleRate2, freqHz, q) {
      const fc = clamp2(freqHz, 35, sampleRate2 * 0.44);
      const w0 = TWO_PI * fc / sampleRate2;
      const cosW0 = Math.cos(w0);
      const alpha = Math.sin(w0) / (2 * Math.max(0.25, q));
      const a0 = 1 + alpha;
      this.b0 = alpha / a0;
      this.b1 = 0;
      this.b2 = -alpha / a0;
      this.a1 = -2 * cosW0 / a0;
      this.a2 = (1 - alpha) / a0;
    }
    setLowpass(sampleRate2, freqHz, q = 0.707) {
      const fc = clamp2(freqHz, 70, sampleRate2 * 0.45);
      const w0 = TWO_PI * fc / sampleRate2;
      const cosW0 = Math.cos(w0);
      const alpha = Math.sin(w0) / (2 * Math.max(0.25, q));
      const a0 = 1 + alpha;
      this.b0 = (1 - cosW0) * 0.5 / a0;
      this.b1 = (1 - cosW0) / a0;
      this.b2 = this.b0;
      this.a1 = -2 * cosW0 / a0;
      this.a2 = (1 - alpha) / a0;
    }
    setHighpass(sampleRate2, freqHz, q = 0.707) {
      const fc = clamp2(freqHz, 25, sampleRate2 * 0.42);
      const w0 = TWO_PI * fc / sampleRate2;
      const cosW0 = Math.cos(w0);
      const alpha = Math.sin(w0) / (2 * Math.max(0.25, q));
      const a0 = 1 + alpha;
      this.b0 = (1 + cosW0) * 0.5 / a0;
      this.b1 = -(1 + cosW0) / a0;
      this.b2 = this.b0;
      this.a1 = -2 * cosW0 / a0;
      this.a2 = (1 - alpha) / a0;
    }
    process(x) {
      const y = this.b0 * x + this.z1;
      this.z1 = this.b1 * x - this.a1 * y + this.z2;
      this.z2 = this.b2 * x - this.a2 * y;
      return y;
    }
  };
  var EngineSynthKernel = class {
    sampleRate;
    spec;
    tuning;
    exhaust;
    // Deterministic PRNG (xorshift32)
    rngState = 2654435769;
    // Pink/brown noise filter states for organic turbulent exhaust & intake gas flow
    pinkB0 = 0;
    pinkB1 = 0;
    pinkB2 = 0;
    brownState = 0;
    // Smoothed runtime parameters (eliminates zipper noise)
    sRpm = 0;
    sThrottle = 0;
    sLoad = 0;
    sBoost = 0;
    sTurboSpool = 0;
    sScLoad = 0;
    sBov = 0;
    sFlare = 0;
    sActiveGain = 0;
    prevThrottleSmoothed = 0;
    stabBoostEnv = 0;
    crankAngleDeg = 0;
    cycleCount = 0;
    lopePhase = 0;
    wanderPhase = 0;
    // Cold-start & shutoff event state
    prevIgnitionState = 0;
    solenoidEnv = 0;
    relayClickEnv = 0;
    fuelPumpPhase = 0;
    fuelPumpTimerS = 0;
    starterPhase = 0;
    starterRingPhase = 0;
    shutoffThumpEnv = 0;
    // Forced induction / aero / mechanical phases
    scPhase = 0;
    scPhase2 = 0;
    scPhase3 = 0;
    turboPhase = 0;
    turboJitterPhase = 0;
    fanPhase = 0;
    propPhase = 0;
    jakeTimerS = 0;
    revCutCounter = 0;
    popCooldownS = 0;
    flarePopCooldownS = 0;
    valveTickEnv = 0;
    intakePulseEnv = 0;
    lastFilterUpdateRpm = -1;
    lastFilterUpdateLoad = -1;
    // Preallocated firing-event table (flat arrays for zero GC)
    eventCount = 0;
    eventAngles = new Float32Array(24);
    eventBanks = new Uint8Array(24);
    eventDelaysSamples = new Int32Array(24);
    eventVolumes = new Float32Array(24);
    avgRunnerLengthM = 0.55;
    // Preallocated combustion blowdown pulse pool (zero sine oscillator pitch!)
    vActive = new Uint8Array(MAX_VOICES);
    vBank = new Uint8Array(MAX_VOICES);
    vAge = new Float32Array(MAX_VOICES);
    vAttackS = new Float32Array(MAX_VOICES);
    vDecayS = new Float32Array(MAX_VOICES);
    vTailS = new Float32Array(MAX_VOICES);
    vAmp = new Float32Array(MAX_VOICES);
    vDelaySamples = new Int32Array(MAX_VOICES);
    vGasNoiseScale = new Float32Array(MAX_VOICES);
    vKnock = new Float32Array(MAX_VOICES);
    vColdBark = new Float32Array(MAX_VOICES);
    vIsUnfired = new Uint8Array(MAX_VOICES);
    vIsJake = new Uint8Array(MAX_VOICES);
    // Overrun pop / backfire / cold-bark crackle pool
    pActive = new Uint8Array(12);
    pAge = new Float32Array(12);
    pDecayS = new Float32Array(12);
    pAmp = new Float32Array(12);
    pBank = new Uint8Array(12);
    pBright = new Float32Array(12);
    // Per-bank scatter-write primary runner propagation delay buffers (TRUE per-cylinder lengths!)
    runnerBufL = new Float32Array(RUNNER_BUF_SIZE);
    runnerBufR = new Float32Array(RUNNER_BUF_SIZE);
    runnerIdx = 0;
    // Dual staggered exhaust waveguides (0.58x positive + 1.0x inverted open-tailpipe reflection)
    pipeBufL = new Float32Array(PIPE_BUF_SIZE);
    pipeBufR = new Float32Array(PIPE_BUF_SIZE);
    pipeIdx = 0;
    pipeDampL = 0;
    pipeDampR = 0;
    pipeDelayPrimary = 180;
    pipeDelaySecondary = 104;
    // Per-bank acoustic formant filters + exhaust chamber + dynamic muffler LPF + body HPF
    hpL = new BiquadFilter();
    hpR = new BiquadFilter();
    fL0 = new BiquadFilter();
    fL1 = new BiquadFilter();
    fL2 = new BiquadFilter();
    fR0 = new BiquadFilter();
    fR1 = new BiquadFilter();
    fR2 = new BiquadFilter();
    chL = new BiquadFilter();
    chR = new BiquadFilter();
    lpL = new BiquadFilter();
    lpR = new BiquadFilter();
    // Intake, mechanical, starter, turbo, supercharger, prop, pop filters
    intakeFilter = new BiquadFilter();
    intakeBodyFilter = new BiquadFilter();
    knockFilter = new BiquadFilter();
    mechFilter = new BiquadFilter();
    starterFilter = new BiquadFilter();
    solenoidFilter = new BiquadFilter();
    turboFilter = new BiquadFilter();
    bovFilter = new BiquadFilter();
    scFilter = new BiquadFilter();
    propFilter = new BiquadFilter();
    popFilter = new BiquadFilter();
    flareBarkFilter = new BiquadFilter();
    // DC blocker state (18 Hz)
    dcPrevInL = 0;
    dcPrevOutL = 0;
    dcPrevInR = 0;
    dcPrevOutR = 0;
    dcCoeff = 0.997;
    params = {
      rpm: 0,
      throttle: 0,
      load: 0,
      boostBar: 0,
      turboSpool: 0,
      bovEvent: 0,
      superchargerLoad: 0,
      warmupFactor: 0,
      ignitionState: 0,
      revLimiterActive: false,
      shiftCutActive: false,
      jakeBrakeActive: false,
      exhaustTempC: 24,
      startupFlare: 0,
      crankProgress: 0,
      isShuttingDown: false
    };
    constructor(sampleRate2, spec, tuning) {
      this.sampleRate = Math.max(8e3, sampleRate2);
      this.spec = spec;
      this.tuning = tuning;
      this.exhaust = computeExhaustParams(spec, tuning);
      this.dcCoeff = Math.exp(-TWO_PI * 18 / this.sampleRate);
      this.reconfigure(spec, tuning, true);
    }
    rand() {
      let x = this.rngState;
      x ^= x << 13;
      x ^= x >>> 17;
      x ^= x << 5;
      this.rngState = x >>> 0;
      return this.rngState / 4294967295 * 2 - 1;
    }
    /** Fast Paul Kellet pink noise approximation (warm natural gas turbulence spectrum). */
    nextPinkNoise() {
      const w = this.rand();
      this.pinkB0 = 0.99765 * this.pinkB0 + w * 0.099046;
      this.pinkB1 = 0.963 * this.pinkB1 + w * 0.2965164;
      this.pinkB2 = 0.57 * this.pinkB2 + w * 1.0526913;
      const p = this.pinkB0 + this.pinkB1 + this.pinkB2 + w * 0.1848;
      return clamp2(p * 0.28, -1.4, 1.4);
    }
    nextBrownNoise() {
      this.brownState = clamp2(this.brownState * 0.982 + this.rand() * 0.18, -1.2, 1.2);
      return this.brownState;
    }
    reconfigure(spec, tuning, clearBuffers = false) {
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
        this.hpL.reset();
        this.hpR.reset();
        this.fL0.reset();
        this.fL1.reset();
        this.fL2.reset();
        this.fR0.reset();
        this.fR1.reset();
        this.fR2.reset();
        this.chL.reset();
        this.chR.reset();
        this.lpL.reset();
        this.lpR.reset();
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
    rebuildEventDelays(waveSpeedMps) {
      const events = this.spec.firingEvents;
      const ex = this.exhaust;
      const speed = clamp2(waveSpeedMps, 340, 620);
      for (let i = 0; i < this.eventCount; i++) {
        const evt = events[i];
        this.eventAngles[i] = evt.angleDeg;
        this.eventBanks[i] = evt.bank;
        this.eventVolumes[i] = evt.volumeScale;
        const baseLen = ex.forceEqualRunners ? this.avgRunnerLengthM : evt.runnerLengthM;
        const scaledLen = baseLen * (evt.bank === 0 ? ex.runnerScaleL : ex.runnerScaleR);
        const delaySamples = Math.round(scaledLen / speed * this.sampleRate);
        this.eventDelaysSamples[i] = clamp2(delaySamples, 2, RUNNER_BUF_SIZE - 8);
      }
      const pipeSamples = Math.round(ex.pipeLengthM * 1.45 / speed * this.sampleRate);
      this.pipeDelayPrimary = clamp2(pipeSamples, 24, PIPE_BUF_SIZE - 8);
      this.pipeDelaySecondary = clamp2(Math.round(this.pipeDelayPrimary * 0.58), 12, PIPE_BUF_SIZE - 16);
    }
    rebuildFilters(force = false) {
      const ac = this.spec.acoustics;
      const ex = this.exhaust;
      const rpmNorm = clamp2(this.sRpm / Math.max(1, this.spec.redlineRpm), 0, 1.15);
      const open = clamp2(this.sLoad * 0.72 + this.sThrottle * 0.48 + this.sFlare * 0.62, 0.08, 1.45);
      if (!force && Math.abs(rpmNorm - this.lastFilterUpdateRpm) < 0.025 && Math.abs(open - this.lastFilterUpdateLoad) < 0.03) {
        return;
      }
      this.lastFilterUpdateRpm = rpmNorm;
      this.lastFilterUpdateLoad = open;
      const dispShift = 1 / Math.pow(this.tuning.displacementScale, 0.35);
      const [fm0, fm1, fm2] = ac.formants;
      const subCutHz = clamp2(32 / Math.pow(this.tuning.displacementScale, 0.25), 24, 52);
      this.hpL.setHighpass(this.sampleRate, subCutHz, 0.7);
      this.hpR.setHighpass(this.sampleRate, subCutHz, 0.7);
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
      const chQ = clamp2(ex.chamberQ * (this.spec.cycleDeg === 360 && !this.spec.isRotary ? 1.05 : 0.72), 0.7, 5.8);
      this.chL.setPeaking(this.sampleRate, ex.chamberFreqHz * (0.95 + this.sFlare * 0.15), chQ, ex.chamberGainDb * 0.78);
      this.chR.setPeaking(this.sampleRate, ex.chamberFreqHz * 1.018 * (0.95 + this.sFlare * 0.15), chQ, ex.chamberGainDb * 0.78);
      const dynCutoff = clamp2(
        ex.lowpassCutoffHz * (0.44 + open * 0.68 + rpmNorm * 0.32),
        650,
        14800
      );
      this.lpL.setLowpass(this.sampleRate, dynCutoff, 0.72);
      this.lpR.setLowpass(this.sampleRate, dynCutoff, 0.72);
      const intakeBonus = this.tuning.intakeType === "itb_trumpets" || this.tuning.intakeType === "velocity_stacks" ? 1.32 : this.tuning.intakeType === "cold_air_cone" ? 1.12 : 0.88;
      this.intakeFilter.setBandpass(this.sampleRate, ac.intakeFreqHz * intakeBonus * (0.8 + rpmNorm * 0.45), 1.45);
      this.intakeBodyFilter.setLowpass(this.sampleRate, ac.intakeFreqHz * 0.55 + rpmNorm * 350, 1.1);
      this.knockFilter.setBandpass(this.sampleRate, 2050 + rpmNorm * 550, 2);
      this.mechFilter.setBandpass(this.sampleRate, 3100 + rpmNorm * 1400, 1.6);
      this.starterFilter.setBandpass(this.sampleRate, 560 + clamp2(this.sRpm / 280, 0, 1) * 380, 1.5);
      this.solenoidFilter.setBandpass(this.sampleRate, 1650, 2.2);
      this.turboFilter.setBandpass(this.sampleRate, 2600 + this.sTurboSpool * (6400 - this.tuning.turboSize * 2e3), 2.8);
      this.bovFilter.setBandpass(this.sampleRate, 2350 + this.sBov * 1100, 1.65);
      this.scFilter.setBandpass(this.sampleRate, clamp2(this.sRpm / 60 * this.tuning.pulleyRatio * 10, 650, 5200), 1.8);
      this.propFilter.setLowpass(this.sampleRate, 195 + rpmNorm * 120, 0.9);
      this.popFilter.setBandpass(this.sampleRate, 320 + this.sFlare * 140, 0.95);
      this.flareBarkFilter.setBandpass(this.sampleRate, fm1.freqHz * 1.18, 1.4);
    }
    setRuntimeParams(next) {
      Object.assign(this.params, next);
    }
    spawnCombustionPulse(eventIdx, bank, volScale, rpmNorm, isJake, isUnfired) {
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
      const coldness = 1 - clamp2(this.params.warmupFactor, 0, 1);
      const covNoise = this.rand() * ac.idleCov * (1.15 - 0.6 * rpmNorm) * (1 + coldness * 0.55);
      const lopeMod = 1 + Math.sin(this.lopePhase) * ac.camLope * clamp2(1.15 - rpmNorm * 3, 0, 1);
      const effectiveRpm = Math.max(120, this.sRpm);
      const degPerMs = effectiveRpm / 60 * 0.36;
      const revScale = clamp2(1 / (0.62 + rpmNorm * 1.25), 0.3, 1.65);
      const baseAtkS = isUnfired ? 45e-4 : Math.max(18e-5, ac.attackMs / 1e3 * (isJake ? 0.48 : revScale));
      const baseDecS = isUnfired ? 0.022 : Math.max(
        14e-4,
        Math.min(ac.decayMs / 1e3 * (isJake ? 0.55 : revScale), 42 / Math.max(0.05, degPerMs) / 1e3)
      );
      const baseTailS = isUnfired ? 0.048 : Math.max(
        32e-4,
        Math.min(ac.tailMs / 1e3 * revScale, 95 / Math.max(0.05, degPerMs) / 1e3)
      );
      const flareGain = 1 + this.sFlare * 0.68;
      const idleFloor = this.spec.isDiesel ? 0.62 : 0.44;
      const baseAmp = isUnfired ? 0.44 * volScale * (1 + this.rand() * 0.14) : (isJake ? 1.38 : idleFloor + this.sLoad * 0.62 + this.sThrottle * 0.24) * volScale * (1 + covNoise) * lopeMod * flareGain * (this.spec.isRotary ? 1.08 : 1);
      this.vActive[slot] = 1;
      this.vBank[slot] = bank;
      this.vAge[slot] = 0;
      this.vAttackS[slot] = baseAtkS;
      this.vDecayS[slot] = baseDecS;
      this.vTailS[slot] = baseTailS;
      this.vAmp[slot] = clamp2(baseAmp, 0.1, 2);
      this.vDelaySamples[slot] = this.eventDelaysSamples[eventIdx] || 48;
      this.vGasNoiseScale[slot] = isUnfired ? 0.35 : clamp2(0.42 + ac.rasp * 0.48 + this.sThrottle * 0.52 + this.sFlare * 0.65, 0.25, 2.1);
      this.vKnock[slot] = isUnfired ? 0 : ac.dieselKnock * (1.12 - this.sThrottle * 0.22) * (1 + coldness * 0.48) * (isJake ? 1.65 : 1);
      this.vColdBark[slot] = isUnfired ? 0 : this.sFlare * (0.45 + ac.rasp * 0.55);
      this.vIsUnfired[slot] = isUnfired ? 1 : 0;
      this.vIsJake[slot] = isJake ? 1 : 0;
    }
    spawnExhaustPop(bank, strength, brightness = 0.5) {
      for (let i = 0; i < 12; i++) {
        if (this.pActive[i] === 0) {
          this.pActive[i] = 1;
          this.pBank[i] = bank;
          this.pAge[i] = 0;
          this.pDecayS[i] = 0.018 + Math.abs(this.rand()) * 0.038;
          this.pAmp[i] = clamp2(strength * (0.72 + 0.55 * Math.abs(this.rand())), 0.18, 1.85);
          this.pBright[i] = clamp2(brightness, 0.1, 1);
          return;
        }
      }
    }
    processBlock(outL, outR, numSamples) {
      const sr = this.sampleRate;
      const dt = 1 / sr;
      const ac = this.spec.acoustics;
      const ex = this.exhaust;
      const isOff = this.params.ignitionState === 0;
      const isCranking = this.params.ignitionState === 1;
      const isRunning = this.params.ignitionState === 2;
      const isShuttingDown = Boolean(this.params.isShuttingDown && isOff && this.params.rpm > 35);
      if (this.prevIgnitionState === 0 && isCranking) {
        this.relayClickEnv = 1;
        this.fuelPumpTimerS = 0.18;
        this.solenoidEnv = 0;
      }
      if (isCranking && (this.params.crankProgress ?? 0) > 0.08 && this.solenoidEnv === 0 && this.fuelPumpTimerS <= 0.05) {
        this.solenoidEnv = 1;
      }
      if (this.prevIgnitionState === 2 && isOff) {
        this.shutoffThumpEnv = 1;
      }
      this.prevIgnitionState = this.params.ignitionState;
      const waveSpeed = 345 + clamp2((this.params.exhaustTempC - 60) * 0.3, 0, 245);
      const targetPrimary = clamp2(Math.round(ex.pipeLengthM * 1.45 / waveSpeed * sr), 24, PIPE_BUF_SIZE - 8);
      this.pipeDelayPrimary += Math.round((targetPrimary - this.pipeDelayPrimary) * 0.08);
      this.pipeDelaySecondary = clamp2(Math.round(this.pipeDelayPrimary * 0.58), 12, PIPE_BUF_SIZE - 16);
      const smoothCoeff = 1 - Math.exp(-dt * 42);
      const gainCoeff = 1 - Math.exp(-dt * 30);
      const targetGain = isRunning || isCranking || isShuttingDown ? 1 : 0;
      this.rebuildFilters(false);
      const cylNorm = 1 / Math.sqrt(Math.max(1, this.spec.cylinders) * (this.spec.cycleDeg === 360 ? 1.25 : 0.76));
      const isTwoStroke = this.spec.cycleDeg === 360 && !this.spec.isRotary;
      const crankProgress = clamp2(this.params.crankProgress ?? 0, 0, 1);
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
        const dThrottle = this.sThrottle - this.prevThrottleSmoothed;
        this.prevThrottleSmoothed = this.sThrottle;
        if (dThrottle > 18e-5 && isRunning) {
          this.stabBoostEnv = Math.min(1, this.stabBoostEnv + dThrottle * 65);
        }
        this.stabBoostEnv *= Math.exp(-dt * 4.5);
        if (this.sActiveGain < 5e-4 && this.sRpm < 15 && this.relayClickEnv < 0.01 && this.solenoidEnv < 0.01) {
          outL[i] = 0;
          outR[i] = 0;
          continue;
        }
        const rpmNorm = clamp2(this.sRpm / Math.max(1, this.spec.redlineRpm), 0, 1.15);
        const degPerSample = this.sRpm / 60 * 360 * dt;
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
        let fireAllowed = isRunning && !this.params.shiftCutActive;
        if (this.params.revLimiterActive) {
          this.revCutCounter++;
          const cutPeriod = this.tuning.revLimiterType === "race_bounce" ? 1450 : this.tuning.revLimiterType === "ignition_cut" ? 2150 : 2700;
          fireAllowed = this.revCutCounter % cutPeriod > cutPeriod * 0.62;
          if (!fireAllowed && this.revCutCounter % cutPeriod === 1 && this.tuning.revLimiterType !== "fuel_cut") {
            this.spawnExhaustPop(this.cycleCount & 1, 1.25, 0.78);
          }
        } else {
          this.revCutCounter = 0;
        }
        if (this.sRpm > 40) {
          for (let e = 0; e < this.eventCount; e++) {
            const evAngle = this.eventAngles[e];
            const hit = wrapped ? evAngle >= prevAngle || evAngle < nextAngle : evAngle >= prevAngle && evAngle < nextAngle;
            if (!hit) continue;
            if (isRunning && fireAllowed && !this.params.jakeBrakeActive) {
              this.valveTickEnv = Math.min(1, this.valveTickEnv + 0.55);
              this.intakePulseEnv = Math.min(1, this.intakePulseEnv + 0.72);
              this.spawnCombustionPulse(e, this.eventBanks[e], this.eventVolumes[e], rpmNorm, false, false);
            } else if (isCranking) {
              const earlyFire = crankProgress > 0.68 && Math.abs(this.rand()) < (crankProgress - 0.6) * 1.45;
              this.intakePulseEnv = Math.min(1, this.intakePulseEnv + 0.52);
              this.spawnCombustionPulse(e, this.eventBanks[e], this.eventVolumes[e] * (earlyFire ? 1.15 : 0.85), rpmNorm, false, !earlyFire);
              if (earlyFire) {
                this.spawnExhaustPop(this.eventBanks[e], 0.65, 0.62);
              }
            } else if (isShuttingDown) {
              this.spawnCombustionPulse(e, this.eventBanks[e], this.eventVolumes[e] * 0.62, rpmNorm, false, true);
            }
          }
        }
        if (isRunning && this.sFlare > 0.25) {
          this.flarePopCooldownS -= dt;
          if (this.flarePopCooldownS <= 0) {
            this.flarePopCooldownS = 0.065 + Math.abs(this.rand()) * 0.14;
            if (Math.abs(this.rand()) < 0.62) {
              this.spawnExhaustPop(this.rand() > 0 ? 0 : 1, this.sFlare * 0.68, 0.58);
            }
          }
        }
        let jakePulseSig = 0;
        if (this.params.jakeBrakeActive && isRunning) {
          this.jakeTimerS -= dt;
          if (this.jakeTimerS <= 0) {
            const jakeFreq = clamp2(this.sRpm / 60 * 3, 12, 95);
            this.jakeTimerS = 1 / jakeFreq;
            this.spawnCombustionPulse(0, 0, 1.55, rpmNorm, true, false);
            this.spawnExhaustPop(0, 1.45, 0.42);
            jakePulseSig = 1;
          }
        }
        if (isRunning && this.sThrottle < 0.08 && rpmNorm > 0.3 && this.tuning.overrunPopLevel > 0.05) {
          this.popCooldownS -= dt;
          if (this.popCooldownS <= 0) {
            const prob = this.tuning.overrunPopLevel * ex.overrunMult * rpmNorm;
            this.popCooldownS = 0.042 + Math.abs(this.rand()) * (0.26 / Math.max(0.25, prob));
            if (Math.abs(this.rand()) < clamp2(prob * 0.72, 0, 0.92)) {
              this.spawnExhaustPop(this.rand() > 0 ? 0 : 1, prob * 0.92, 0.55);
            }
          }
        }
        const pinkNoise = this.nextPinkNoise();
        const brownNoise = this.nextBrownNoise();
        const whiteNoise = this.rand();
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
          let pressure;
          if (age < atk) {
            const u = age / atk;
            pressure = u * u * (3 - 2 * u);
          } else {
            const tDec = age - atk;
            const blowdown = Math.exp(-tDec / dec);
            const scavenge = -0.34 * Math.exp(-tDec / tail) * (1 - Math.exp(-tDec / Math.max(5e-4, dec * 0.65)));
            pressure = blowdown + scavenge;
          }
          const envAbs = Math.max(0, Math.abs(pressure));
          let pulseSig;
          if (this.vIsUnfired[v] === 1) {
            pulseSig = (pressure * 0.72 + brownNoise * envAbs * 0.42) * this.vAmp[v] * cylNorm;
          } else {
            const gasJet = (pinkNoise * 0.74 + whiteNoise * (0.14 + ac.metallicEdge * 0.16)) * envAbs * this.vGasNoiseScale[v];
            const bodyDisp = pressure * 0.92 + brownNoise * envAbs * 0.25 * ac.subWeight;
            pulseSig = (bodyDisp + gasJet) * this.vAmp[v] * cylNorm;
          }
          const writePos = this.runnerIdx + this.vDelaySamples[v] & RUNNER_MASK;
          if (this.vBank[v] === 0) {
            this.runnerBufL[writePos] += pulseSig;
          } else {
            this.runnerBufR[writePos] += pulseSig;
          }
          if (this.vKnock[v] > 0 && age < 55e-4) {
            knockBurst += whiteNoise * Math.exp(-age / 14e-4) * this.vKnock[v] * 0.62;
          }
          if (this.vColdBark[v] > 0 && age < 85e-4) {
            barkBurst += pinkNoise * Math.exp(-age / 32e-4) * this.vColdBark[v] * 0.7;
          }
        }
        const rOutL = this.runnerBufL[this.runnerIdx];
        const rOutR = this.runnerBufR[this.runnerIdx];
        this.runnerBufL[this.runnerIdx] = 0;
        this.runnerBufR[this.runnerIdx] = 0;
        this.runnerIdx = this.runnerIdx + 1 & RUNNER_MASK;
        const cross = ex.bankCrossMix * 0.5;
        let bankL = rOutL * (1 - cross) + rOutR * cross;
        let bankR = rOutR * (1 - cross) + rOutL * cross;
        const pRead1 = this.pipeIdx - this.pipeDelayPrimary + PIPE_BUF_SIZE & PIPE_MASK;
        const pRead2 = this.pipeIdx - this.pipeDelaySecondary + PIPE_BUF_SIZE & PIPE_MASK;
        const refL = isTwoStroke ? this.pipeBufL[pRead1] : this.pipeBufL[pRead2] * 0.42 - this.pipeBufL[pRead1] * 0.58;
        const refR = isTwoStroke ? this.pipeBufR[pRead1] : this.pipeBufR[pRead2] * 0.42 - this.pipeBufR[pRead1] * 0.58;
        this.pipeDampL += (refL - this.pipeDampL) * (1 - ex.waveguideDamping);
        this.pipeDampR += (refR - this.pipeDampR) * (1 - ex.waveguideDamping);
        const wgInL = bankL + this.pipeDampL * ex.waveguideFeedback;
        const wgInR = bankR + this.pipeDampR * ex.waveguideFeedback;
        this.pipeBufL[this.pipeIdx] = Math.tanh(wgInL * 0.9);
        this.pipeBufR[this.pipeIdx] = Math.tanh(wgInR * 0.9);
        this.pipeIdx = this.pipeIdx + 1 & PIPE_MASK;
        bankL = wgInL;
        bankR = wgInR;
        if (barkBurst !== 0) {
          const bark = this.flareBarkFilter.process(barkBurst);
          bankL += bark * 0.65;
          bankR += bark * 0.62;
        }
        bankL = this.chL.process(this.fL2.process(this.fL1.process(this.fL0.process(this.hpL.process(bankL)))));
        bankR = this.chR.process(this.fR2.process(this.fR1.process(this.fR0.process(this.hpR.process(bankR)))));
        const drive = ac.saturationDrive * (0.58 + this.sLoad * 0.72 + this.sFlare * 0.48);
        bankL = Math.tanh(bankL * drive + ac.saturationBias) - Math.tanh(ac.saturationBias);
        bankR = Math.tanh(bankR * drive + ac.saturationBias) - Math.tanh(ac.saturationBias);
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
        const dynGain = isCranking ? 0.72 : isShuttingDown ? 0.65 : 0.56 + this.sThrottle * 0.44 + this.sLoad * 0.26 + this.sFlare * 0.34;
        bankL = this.lpL.process(bankL * ex.exhaustGain * dynGain + popL * 0.85 + jakePulseSig * 0.92);
        bankR = this.lpR.process(bankR * ex.exhaustGain * dynGain + popR * 0.85 + jakePulseSig * 0.92);
        let starterSig = 0;
        if (this.relayClickEnv > 5e-3) {
          starterSig += whiteNoise * this.relayClickEnv * 0.42;
          this.relayClickEnv *= Math.exp(-dt * 280);
        }
        if (this.fuelPumpTimerS > 0) {
          this.fuelPumpTimerS -= dt;
          this.fuelPumpPhase += TWO_PI * 118 * dt;
          const pumpWave = Math.sin(this.fuelPumpPhase) * 0.6 + Math.sin(this.fuelPumpPhase * 2) * 0.4;
          starterSig += pumpWave * 0.032;
        }
        if (this.solenoidEnv > 5e-3) {
          starterSig += this.solenoidFilter.process(whiteNoise * 2.8) * this.solenoidEnv * 0.95;
          this.solenoidEnv *= Math.exp(-dt * 68);
        }
        if (isCranking) {
          const dragRatio = clamp2(this.sRpm / Math.max(80, this.spec.crankRpm), 0.35, 1.35);
          const gearMeshHz = 380 + dragRatio * 290;
          const motorWhineHz = 115 + dragRatio * 95;
          this.starterPhase += TWO_PI * motorWhineHz * dt;
          this.starterRingPhase += TWO_PI * gearMeshHz * dt;
          const sawArm = this.starterPhase / TWO_PI % 1 * 2 - 1;
          const sawGear = this.starterRingPhase / TWO_PI % 1 * 2 - 1;
          const fadeOut = crankProgress > 0.78 ? clamp2((1 - crankProgress) / 0.22, 0.12, 1) : 1;
          starterSig += this.starterFilter.process(sawArm * 0.52 + sawGear * 0.34 + pinkNoise * 0.45) * 0.52 * fadeOut;
        }
        if (this.shutoffThumpEnv > 5e-3) {
          starterSig += brownNoise * this.shutoffThumpEnv * 0.14;
          this.shutoffThumpEnv *= Math.exp(-dt * 12);
        }
        this.intakePulseEnv *= Math.exp(-dt * (28 + rpmNorm * 65));
        const intakeGainScale = this.tuning.intakeType === "velocity_stacks" ? 1.48 : this.tuning.intakeType === "itb_trumpets" ? 1.34 : this.tuning.intakeType === "cold_air_cone" ? 1.08 : 0.58;
        const intakeDrive = (0.08 + this.sThrottle * 0.88 + this.stabBoostEnv * 0.95) * (0.3 + rpmNorm * 0.82);
        const rawIntake = pinkNoise * (0.42 + this.intakePulseEnv * 0.95) + brownNoise * this.stabBoostEnv * 0.55;
        const intakeSig = (this.intakeFilter.process(rawIntake) * 0.72 + this.intakeBodyFilter.process(rawIntake) * 0.45) * ac.intakeGain * intakeDrive * intakeGainScale * 0.34;
        this.valveTickEnv *= Math.exp(-dt * 190);
        const mechSig = (knockBurst !== 0 ? this.knockFilter.process(knockBurst) * 0.92 : 0) + this.mechFilter.process(whiteNoise * (0.28 + this.valveTickEnv * 1.15)) * ac.mechanicalGain * 0.095 * (0.35 + rpmNorm * 0.65);
        let fanSig = 0;
        if (ac.coolingFanGain > 0 && this.sRpm > 80) {
          this.fanPhase += TWO_PI * clamp2(this.sRpm / 60 * 11, 80, 1750) * dt;
          fanSig = (Math.sin(this.fanPhase) * 0.28 + pinkNoise * 0.62) * ac.coolingFanGain * 0.085 * (0.22 + rpmNorm * 0.88);
        }
        let propSig = 0;
        if (ac.propBlades > 0 && this.sRpm > 40) {
          const bladePassHz = clamp2(this.sRpm / 60 * ac.propBlades * 0.62, 12, 220);
          this.propPhase += TWO_PI * bladePassHz * dt;
          const chop = 0.52 + 0.48 * Math.sin(this.propPhase);
          propSig = this.propFilter.process(brownNoise * 0.85 * chop + pinkNoise * 0.28 * chop) * (0.35 + rpmNorm * 0.72) * 0.48;
          const propAm = 0.8 + 0.2 * Math.sin(this.propPhase);
          bankL *= propAm;
          bankR *= propAm;
        }
        let turboSig = 0;
        if (this.tuning.turboEnabled && (this.sTurboSpool > 0.04 || this.sBov > 0.02)) {
          this.turboJitterPhase += TWO_PI * 19.3 * dt;
          const jitter = 1 + Math.sin(this.turboJitterPhase) * 4e-3 + whiteNoise * 3e-3;
          const whistleHz = clamp2(
            (2200 + this.sTurboSpool * (8400 - this.tuning.turboSize * 2500)) * jitter,
            1800,
            11500
          );
          this.turboPhase += TWO_PI * whistleHz * dt;
          const spoolLevel = Math.max(0, this.sTurboSpool - 0.05) * (0.5 + this.sThrottle * 0.72);
          turboSig += (Math.sin(this.turboPhase) * 0.58 + Math.sin(this.turboPhase * 1.498) * 0.16) * spoolLevel * 0.13;
          turboSig += this.turboFilter.process(pinkNoise * spoolLevel * 0.68);
          if (this.sBov > 0.02) {
            const flutter = this.tuning.bovType === "flutter_surge" ? 0.28 + 0.72 * Math.pow(Math.max(0, Math.sin(this.lopePhase * 6.4)), 2) : this.tuning.bovType === "recirc" ? 0.36 : 1;
            turboSig += this.bovFilter.process(pinkNoise * this.sBov * flutter * 0.92);
          }
        }
        let scSig = 0;
        if (this.tuning.superchargerEnabled && this.sRpm > 120) {
          const lobes = this.tuning.superchargerType === "roots" ? 3 : this.tuning.superchargerType === "twin_screw" ? 4 : 10;
          const blowerHz = clamp2(this.sRpm / 60 * this.tuning.pulleyRatio * lobes * 2.2, 300, 6800);
          this.scPhase += TWO_PI * blowerHz * dt;
          this.scPhase2 += TWO_PI * blowerHz * 1.5 * dt;
          this.scPhase3 += TWO_PI * blowerHz * 2 * dt;
          const scAmp = this.tuning.superchargerWhine * (0.24 + 0.76 * this.sScLoad) * clamp2(rpmNorm * 1.25, 0.14, 1) * 0.25;
          const rawBlower = Math.sin(this.scPhase) * 0.62 + Math.sin(this.scPhase2) * 0.22 + Math.sin(this.scPhase3) * 0.1 + pinkNoise * 0.18;
          scSig = (rawBlower * 0.72 + this.scFilter.process(rawBlower * 1.25) * 0.45) * scAmp * (this.tuning.superchargerType === "centrifugal" ? 0.78 : 1);
        }
        const w = ac.stereoWidth * 0.46;
        const mid = (bankL + bankR) * 0.5;
        const side = (bankL - bankR) * 0.5 * (0.35 + w);
        const centerMix = intakeSig + mechSig + fanSig + propSig + turboSig + scSig + starterSig;
        const jakeBoostGain = this.params.jakeBrakeActive ? 1.55 : 1;
        let sL = (mid + side + centerMix) * this.sActiveGain * 0.52 * jakeBoostGain;
        let sR = (mid - side + centerMix) * this.sActiveGain * 0.52 * jakeBoostGain;
        const dcOutL = sL - this.dcPrevInL + this.dcCoeff * this.dcPrevOutL;
        this.dcPrevInL = sL;
        this.dcPrevOutL = dcOutL;
        const dcOutR = sR - this.dcPrevInR + this.dcCoeff * this.dcPrevOutR;
        this.dcPrevInR = sR;
        this.dcPrevOutR = dcOutR;
        outL[i] = Number.isFinite(dcOutL) ? Math.tanh(dcOutL * 1.08) * 0.94 : 0;
        outR[i] = Number.isFinite(dcOutR) ? Math.tanh(dcOutR * 1.08) * 0.94 : 0;
      }
    }
  };

  // src/audio/worklet/engine-dsp-processor.ts
  var EngineDspProcessor = class extends AudioWorkletProcessor {
    kernel = null;
    constructor() {
      super();
      this.port.onmessage = (event) => {
        const msg = event.data;
        if (msg.type === "init") {
          this.kernel = new EngineSynthKernel(sampleRate, msg.spec, msg.tuning);
        } else if (msg.type === "reconfigure") {
          if (this.kernel) {
            this.kernel.reconfigure(msg.spec, msg.tuning, Boolean(msg.clearBuffers));
          } else {
            this.kernel = new EngineSynthKernel(sampleRate, msg.spec, msg.tuning);
          }
        } else if (msg.type === "params" && this.kernel) {
          this.kernel.setRuntimeParams(msg.params);
        }
      };
    }
    process(_inputs, outputs) {
      const output = outputs[0];
      if (!output || output.length === 0) return true;
      const outL = output[0];
      const outR = output[1] ?? output[0];
      if (!this.kernel) {
        outL.fill(0);
        if (outR !== outL) outR.fill(0);
        return true;
      }
      this.kernel.processBlock(outL, outR, outL.length);
      return true;
    }
  };
  registerProcessor("engine-dsp-processor", EngineDspProcessor);
})();
