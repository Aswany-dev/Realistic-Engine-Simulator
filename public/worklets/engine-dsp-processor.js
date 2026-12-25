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
    const rawFeedback = spec.acoustics.waveguideFeedback * ex.feedbackMult * (0.78 + 0.24 * openFactor);
    const waveguideFeedback = clamp(rawFeedback, 0.12, 0.84);
    const waveguideDamping = clamp(
      spec.acoustics.waveguideDamping + ex.dampingDelta + tuning.mufflerLevel * 0.24 - tuning.exhaustValve * 0.12,
      0.12,
      0.88
    );
    const lowpassCutoffHz = clamp(
      ex.lowpassHz * (0.42 + 0.72 * openFactor) * (tuning.exhaustType === "stock_touring" ? 0.92 : 1.05),
      1100,
      14500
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
  var MAX_VOICES = 32;
  var RUNNER_BUF_SIZE = 1024;
  var PIPE_BUF_SIZE = 4096;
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
      const fc = clamp2(freqHz, 25, sampleRate2 * 0.44);
      const A = Math.pow(10, gainDb / 40);
      const w0 = TWO_PI * fc / sampleRate2;
      const cosW0 = Math.cos(w0);
      const alpha = Math.sin(w0) / (2 * Math.max(0.2, q));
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
      const alpha = Math.sin(w0) / (2 * Math.max(0.2, q));
      const a0 = 1 + alpha;
      this.b0 = alpha / a0;
      this.b1 = 0;
      this.b2 = -alpha / a0;
      this.a1 = -2 * cosW0 / a0;
      this.a2 = (1 - alpha) / a0;
    }
    setLowpass(sampleRate2, freqHz, q = 0.707) {
      const fc = clamp2(freqHz, 80, sampleRate2 * 0.45);
      const w0 = TWO_PI * fc / sampleRate2;
      const cosW0 = Math.cos(w0);
      const alpha = Math.sin(w0) / (2 * Math.max(0.2, q));
      const a0 = 1 + alpha;
      this.b0 = (1 - cosW0) * 0.5 / a0;
      this.b1 = (1 - cosW0) / a0;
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
    // Deterministic PRNG (xorshift32) for noise & cycle-to-cycle combustion variability
    rngState = 2654435769;
    // Smoothed runtime state (eliminates zipper noise)
    sRpm = 0;
    sThrottle = 0;
    sLoad = 0;
    sBoost = 0;
    sTurboSpool = 0;
    sScLoad = 0;
    sBov = 0;
    sActiveGain = 0;
    crankAngleDeg = 0;
    cycleCount = 0;
    lopePhase = 0;
    starterPhase = 0;
    scPhase = 0;
    scPhase2 = 0;
    turboPhase = 0;
    fanPhase = 0;
    propPhase = 0;
    jakeTimerS = 0;
    revCutCounter = 0;
    popCooldownS = 0;
    // Preallocated firing-event table (flat arrays for zero GC)
    eventCount = 0;
    eventAngles = new Float32Array(24);
    eventBanks = new Uint8Array(24);
    eventDelaysSamples = new Int32Array(24);
    eventVolumes = new Float32Array(24);
    avgRunnerLengthM = 0.55;
    // Preallocated combustion voice pool (max 32 active cylinder blowdown pulses)
    vActive = new Uint8Array(MAX_VOICES);
    vBank = new Uint8Array(MAX_VOICES);
    vAge = new Float32Array(MAX_VOICES);
    vAttackS = new Float32Array(MAX_VOICES);
    vDecayS = new Float32Array(MAX_VOICES);
    vTailS = new Float32Array(MAX_VOICES);
    vAmp = new Float32Array(MAX_VOICES);
    vDelaySamples = new Int32Array(MAX_VOICES);
    vPhase = new Float32Array(MAX_VOICES);
    vFreq = new Float32Array(MAX_VOICES);
    vKnock = new Float32Array(MAX_VOICES);
    vPitchDrop = new Float32Array(MAX_VOICES);
    // Overrun pop / backfire voice pool (8 slots)
    pActive = new Uint8Array(8);
    pAge = new Float32Array(8);
    pDecayS = new Float32Array(8);
    pAmp = new Float32Array(8);
    pBank = new Uint8Array(8);
    // Per-bank runner propagation delay buffers (physical UEL vs EL!)
    runnerBufL = new Float32Array(RUNNER_BUF_SIZE);
    runnerBufR = new Float32Array(RUNNER_BUF_SIZE);
    runnerIdx = 0;
    // Dual exhaust waveguide feedback delay lines
    pipeBufL = new Float32Array(PIPE_BUF_SIZE);
    pipeBufR = new Float32Array(PIPE_BUF_SIZE);
    pipeIdx = 0;
    pipeDampL = 0;
    pipeDampR = 0;
    pipeDelaySamples = 180;
    // Per-bank 3-band formant filter bank + chamber resonator + muffler LPF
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
    // Intake, turbo, diesel knock, and prop aero filters
    intakeFilter = new BiquadFilter();
    knockFilter = new BiquadFilter();
    turboFilter = new BiquadFilter();
    bovFilter = new BiquadFilter();
    propFilter = new BiquadFilter();
    popFilter = new BiquadFilter();
    // DC blocker state (18 Hz high-pass)
    dcPrevInL = 0;
    dcPrevOutL = 0;
    dcPrevInR = 0;
    dcPrevOutR = 0;
    dcCoeff = 0.997;
    // Live target runtime parameters
    params = {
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
      exhaustTempC: 300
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
    reconfigure(spec, tuning, clearBuffers = false) {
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
        this.knockFilter.reset();
        this.turboFilter.reset();
        this.bovFilter.reset();
        this.propFilter.reset();
        this.popFilter.reset();
        this.crankAngleDeg = 0;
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
        this.eventDelaysSamples[i] = clamp2(delaySamples, 1, RUNNER_BUF_SIZE - 4);
      }
      const pipeSamples = Math.round(ex.pipeLengthM * 2 / speed * this.sampleRate);
      this.pipeDelaySamples = clamp2(pipeSamples, 16, PIPE_BUF_SIZE - 4);
    }
    rebuildFilters() {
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
      const intakeBonus = this.tuning.intakeType === "itb_trumpets" || this.tuning.intakeType === "velocity_stacks" ? 1.35 : this.tuning.intakeType === "cold_air_cone" ? 1.12 : 0.9;
      this.intakeFilter.setBandpass(this.sampleRate, ac.intakeFreqHz * intakeBonus, 2.2);
      this.knockFilter.setBandpass(this.sampleRate, 2150, 2.4);
      this.turboFilter.setBandpass(this.sampleRate, 4600, 4.2);
      this.bovFilter.setBandpass(this.sampleRate, 2600, 2);
      this.propFilter.setLowpass(this.sampleRate, 210, 0.9);
      this.popFilter.setBandpass(this.sampleRate, 380, 1.1);
    }
    setRuntimeParams(next) {
      Object.assign(this.params, next);
    }
    spawnCombustionPulse(bank, volScale, rpmNorm, isJake) {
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
      const coldBoost = 1 + (1 - this.params.warmupFactor) * 0.45;
      const covNoise = this.rand() * ac.idleCov * (1.15 - 0.65 * rpmNorm) * coldBoost;
      const lopeMod = 1 + Math.sin(this.lopePhase) * ac.camLope * clamp2(1.1 - rpmNorm * 3.1, 0, 1);
      const revRateScale = clamp2(1 / (0.65 + rpmNorm * 1.15), 0.35, 1.2);
      this.vActive[slot] = 1;
      this.vBank[slot] = bank;
      this.vAge[slot] = 0;
      this.vAttackS[slot] = Math.max(1e-4, ac.attackMs / 1e3 * (isJake ? 0.55 : revRateScale));
      this.vDecayS[slot] = Math.max(1e-3, ac.decayMs / 1e3 * (isJake ? 0.68 : revRateScale));
      this.vTailS[slot] = Math.max(2e-3, ac.tailMs / 1e3 * revRateScale);
      const baseAmp = (isJake ? 1.18 : 0.48 + this.sLoad * 0.52) * volScale * (1 + covNoise) * lopeMod * (this.spec.isRotary ? 1.08 : 1);
      this.vAmp[slot] = clamp2(baseAmp, 0.15, 1.65);
      const baseDelay = this.eventDelaysSamples[0] || 60;
      this.vDelaySamples[slot] = baseDelay;
      this.vPhase[slot] = 0;
      const dispPitch = 1 / Math.pow(this.tuning.displacementScale, 0.42);
      const fundamentalPulseHz = clamp2(ac.formants[0].freqHz * dispPitch * (0.72 + rpmNorm * 0.95), 48, 920) * (1 + covNoise * 0.18);
      this.vFreq[slot] = isJake ? 135 : fundamentalPulseHz;
      this.vPitchDrop[slot] = 1.65 + ac.metallicEdge * 0.75;
      this.vKnock[slot] = ac.dieselKnock * (1.1 - this.sThrottle * 0.25) * (isJake ? 1.6 : 1);
    }
    spawnOverrunPop(bank, strength) {
      for (let i = 0; i < 8; i++) {
        if (this.pActive[i] === 0) {
          this.pActive[i] = 1;
          this.pBank[i] = bank;
          this.pAge[i] = 0;
          this.pDecayS[i] = 0.022 + Math.abs(this.rand()) * 0.042;
          this.pAmp[i] = clamp2(strength * (0.75 + 0.5 * Math.abs(this.rand())), 0.2, 1.6);
          return;
        }
      }
    }
    processBlock(outL, outR, numSamples) {
      const sr = this.sampleRate;
      const dt = 1 / sr;
      const ac = this.spec.acoustics;
      const ex = this.exhaust;
      const waveSpeed = 350 + clamp2((this.params.exhaustTempC - 100) * 0.26, 0, 230);
      const targetPipeSamples = clamp2(Math.round(ex.pipeLengthM * 2 / waveSpeed * sr), 16, PIPE_BUF_SIZE - 4);
      this.pipeDelaySamples += Math.round((targetPipeSamples - this.pipeDelaySamples) * 0.08);
      const smoothCoeff = 1 - Math.exp(-dt * 42);
      const gainCoeff = 1 - Math.exp(-dt * 28);
      const isRunning = this.params.ignitionState === 2;
      const isCranking = this.params.ignitionState === 1;
      const targetGain = isRunning || isCranking ? 1 : 0;
      const cylNorm = 1 / Math.sqrt(Math.max(1, this.spec.cylinders) * (this.spec.cycleDeg === 360 ? 1.35 : 0.72));
      for (let i = 0; i < numSamples; i++) {
        this.sRpm += (this.params.rpm - this.sRpm) * smoothCoeff;
        this.sThrottle += (this.params.throttle - this.sThrottle) * smoothCoeff;
        this.sLoad += (this.params.load - this.sLoad) * smoothCoeff;
        this.sBoost += (this.params.boostBar - this.sBoost) * smoothCoeff;
        this.sTurboSpool += (this.params.turboSpool - this.sTurboSpool) * smoothCoeff;
        this.sScLoad += (this.params.superchargerLoad - this.sScLoad) * smoothCoeff;
        this.sBov += (this.params.bovEvent - this.sBov) * (1 - Math.exp(-dt * 24));
        this.sActiveGain += (targetGain - this.sActiveGain) * gainCoeff;
        if (this.sActiveGain < 5e-4 && this.sRpm < 15) {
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
        this.lopePhase += TWO_PI * (3.8 + rpmNorm * 4.2) * dt;
        let fireAllowed = isRunning && !this.params.shiftCutActive;
        if (this.params.revLimiterActive) {
          this.revCutCounter++;
          const cutPeriod = this.tuning.revLimiterType === "race_bounce" ? 1400 : this.tuning.revLimiterType === "ignition_cut" ? 2100 : 2800;
          fireAllowed = this.revCutCounter % cutPeriod > cutPeriod * 0.62;
          if (!fireAllowed && this.revCutCounter % cutPeriod === 1 && this.tuning.revLimiterType !== "fuel_cut") {
            this.spawnOverrunPop(this.cycleCount & 1, 1.15);
          }
        } else {
          this.revCutCounter = 0;
        }
        if (fireAllowed && !this.params.jakeBrakeActive && this.sRpm > 80) {
          for (let e = 0; e < this.eventCount; e++) {
            const evAngle = this.eventAngles[e];
            const hit = wrapped ? evAngle >= prevAngle || evAngle < nextAngle : evAngle >= prevAngle && evAngle < nextAngle;
            if (hit) {
              this.spawnCombustionPulse(this.eventBanks[e], this.eventVolumes[e], rpmNorm, false);
            }
          }
        }
        let jakeBlast = 0;
        if (this.params.jakeBrakeActive && isRunning) {
          this.jakeTimerS -= dt;
          if (this.jakeTimerS <= 0) {
            const jakeFreq = clamp2(this.sRpm / 60 * 3, 12, 95);
            this.jakeTimerS = 1 / jakeFreq;
            this.spawnCombustionPulse(0, 1.48, rpmNorm, true);
            this.spawnOverrunPop(0, 1.35);
            jakeBlast = 1;
          }
        }
        if (isRunning && this.sThrottle < 0.08 && rpmNorm > 0.34 && this.tuning.overrunPopLevel > 0.05) {
          this.popCooldownS -= dt;
          if (this.popCooldownS <= 0) {
            const prob = this.tuning.overrunPopLevel * ex.overrunMult * rpmNorm;
            this.popCooldownS = 0.045 + Math.abs(this.rand()) * (0.28 / Math.max(0.25, prob));
            if (Math.abs(this.rand()) < clamp2(prob * 0.72, 0, 0.92)) {
              this.spawnOverrunPop(this.rand() > 0 ? 0 : 1, prob * 0.85);
            }
          }
        }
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
          let env;
          if (age < atk) {
            env = age / atk;
          } else {
            const tDec = age - atk;
            env = 0.76 * Math.exp(-tDec / dec) + 0.24 * Math.exp(-tDec / tail);
          }
          const pitchMult = 1 + this.vPitchDrop[v] * Math.exp(-age / Math.max(1e-3, dec * 0.75));
          const ph = this.vPhase[v] + TWO_PI * this.vFreq[v] * pitchMult * dt;
          this.vPhase[v] = ph > TWO_PI ? ph - TWO_PI : ph;
          const tone = Math.sin(ph) * 0.68 + Math.sin(ph * 2) * (0.28 + ac.metallicEdge * 0.16) + Math.sin(ph * 3) * (0.14 * ac.brightness);
          const sub = Math.sin(ph * 0.5) * ac.subWeight * 0.24;
          const noise = this.rand() * (0.2 + ac.rasp * 0.28) * Math.exp(-age / Math.max(12e-4, dec * 0.9));
          const sig = (tone + sub + noise) * env * this.vAmp[v] * cylNorm;
          if (this.vBank[v] === 0) {
            cylExciteL += sig;
          } else {
            cylExciteR += sig;
          }
          if (this.vKnock[v] > 0 && age < 55e-4) {
            knockBurst += this.rand() * Math.exp(-age / 14e-4) * this.vKnock[v] * 0.55;
          }
        }
        const fireFreqHz = this.sRpm / 60 * (this.spec.cylinders / (this.spec.cycleDeg === 360 ? 1 : 2));
        const spineAmp = (isRunning && !this.params.jakeBrakeActive ? 0.14 + this.sLoad * 0.18 : 0.02) * (this.spec.isRotary ? 1.15 : 1);
        const spineAngleRad = this.crankAngleDeg / this.spec.cycleDeg * TWO_PI * this.spec.cylinders;
        const harmonicSpine = (Math.sin(spineAngleRad) * 0.58 + Math.sin(spineAngleRad * 2) * 0.26 * ac.brightness + Math.sin(spineAngleRad * 0.5) * (0.25 * ac.subWeight + 0.18 * ac.camLope)) * spineAmp * clamp2(fireFreqHz / 45, 0.2, 1);
        cylExciteL += harmonicSpine * (1 + ac.idleCov * 0.2 * Math.sin(this.lopePhase));
        cylExciteR += harmonicSpine * (1 - ac.idleCov * 0.2 * Math.sin(this.lopePhase));
        let starterSig = 0;
        if (isCranking) {
          this.starterPhase += TWO_PI * (340 + 45 * Math.sin(this.crankAngleDeg * 0.04)) * dt;
          const compPulse = Math.pow(Math.max(0, Math.sin(this.crankAngleDeg / 180 * Math.PI)), 6);
          starterSig = Math.sin(this.starterPhase) * 0.11 + compPulse * (0.24 + 0.08 * this.rand());
        }
        this.runnerBufL[this.runnerIdx] = cylExciteL;
        this.runnerBufR[this.runnerIdx] = cylExciteR;
        const dL = this.eventDelaysSamples[0] || 48;
        const dR = this.eventDelaysSamples[Math.min(1, this.eventCount - 1)] || dL;
        const readL = this.runnerIdx - dL + RUNNER_BUF_SIZE & RUNNER_BUF_SIZE - 1;
        const readR = this.runnerIdx - dR + RUNNER_BUF_SIZE & RUNNER_BUF_SIZE - 1;
        const rOutL = this.runnerBufL[readL];
        const rOutR = this.runnerBufR[readR];
        this.runnerIdx = this.runnerIdx + 1 & RUNNER_BUF_SIZE - 1;
        const cross = ex.bankCrossMix * 0.5;
        let bankL = rOutL * (1 - cross) + rOutR * cross;
        let bankR = rOutR * (1 - cross) + rOutL * cross;
        const pRead = this.pipeIdx - this.pipeDelaySamples + PIPE_BUF_SIZE & PIPE_BUF_SIZE - 1;
        const fbL = this.pipeBufL[pRead];
        const fbR = this.pipeBufR[pRead];
        this.pipeDampL += (fbL - this.pipeDampL) * (1 - ex.waveguideDamping);
        this.pipeDampR += (fbR - this.pipeDampR) * (1 - ex.waveguideDamping);
        const wgInL = bankL + this.pipeDampL * ex.waveguideFeedback;
        const wgInR = bankR + this.pipeDampR * ex.waveguideFeedback;
        this.pipeBufL[this.pipeIdx] = Math.tanh(wgInL * 0.92);
        this.pipeBufR[this.pipeIdx] = Math.tanh(wgInR * 0.92);
        this.pipeIdx = this.pipeIdx + 1 & PIPE_BUF_SIZE - 1;
        bankL = wgInL;
        bankR = wgInR;
        bankL = this.fL2.process(this.fL1.process(this.fL0.process(bankL)));
        bankR = this.fR2.process(this.fR1.process(this.fR0.process(bankR)));
        bankL = this.chL.process(bankL);
        bankR = this.chR.process(bankR);
        const drive = ac.saturationDrive * (0.68 + 0.52 * this.sLoad);
        bankL = Math.tanh(bankL * drive + ac.saturationBias) - Math.tanh(ac.saturationBias);
        bankR = Math.tanh(bankR * drive + ac.saturationBias) - Math.tanh(ac.saturationBias);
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
        const intakeEnv = (0.12 + this.sThrottle * 0.92) * (0.35 + rpmNorm * 0.85);
        const intakeGainScale = this.tuning.intakeType === "velocity_stacks" ? 1.4 : this.tuning.intakeType === "itb_trumpets" ? 1.28 : this.tuning.intakeType === "cold_air_cone" ? 1.05 : 0.65;
        const intakeSig = this.intakeFilter.process(this.rand() * 0.85 + Math.sin(spineAngleRad) * 0.4) * ac.intakeGain * intakeEnv * intakeGainScale * 0.24;
        const mechSig = (knockBurst > 0 ? this.knockFilter.process(knockBurst) * 0.85 : 0) + this.rand() * ac.mechanicalGain * 0.045 * (0.4 + rpmNorm * 0.6);
        let fanSig = 0;
        if (ac.coolingFanGain > 0) {
          this.fanPhase += TWO_PI * clamp2(this.sRpm / 60 * 11, 80, 1800) * dt;
          fanSig = (Math.sin(this.fanPhase) * 0.55 + this.rand() * 0.25) * ac.coolingFanGain * 0.065 * (0.25 + rpmNorm * 0.85);
        }
        let propSig = 0;
        if (ac.propBlades > 0) {
          const bladePassHz = clamp2(this.sRpm / 60 * ac.propBlades * 0.62, 18, 220);
          this.propPhase += TWO_PI * bladePassHz * dt;
          const chop = 0.55 + 0.45 * Math.sin(this.propPhase);
          propSig = this.propFilter.process(this.rand() * 0.9 * chop) * (0.35 + rpmNorm * 0.72) * 0.42;
          const propAm = 0.84 + 0.16 * Math.sin(this.propPhase);
          bankL *= propAm;
          bankR *= propAm;
        }
        let turboSig = 0;
        if (this.tuning.turboEnabled && (this.sTurboSpool > 0.03 || this.sBov > 0.02)) {
          const whistleHz = clamp2(
            2200 + this.sTurboSpool * (8600 - this.tuning.turboSize * 2600),
            1800,
            11500
          );
          this.turboPhase += TWO_PI * whistleHz * dt;
          const spoolLevel = Math.max(0, this.sTurboSpool - 0.05) * (0.55 + this.sThrottle * 0.75);
          turboSig += (Math.sin(this.turboPhase) * 0.78 + Math.sin(this.turboPhase * 1.498) * 0.22) * spoolLevel * 0.16;
          turboSig += this.turboFilter.process(this.rand() * spoolLevel * 0.45);
          if (this.sBov > 0.02) {
            const flutter = this.tuning.bovType === "flutter_surge" ? 0.45 + 0.55 * Math.max(0, Math.sin(this.lopePhase * 6.8)) : this.tuning.bovType === "recirc" ? 0.42 : 1;
            turboSig += this.bovFilter.process(this.rand() * this.sBov * flutter * 0.72);
          }
        }
        let scSig = 0;
        if (this.tuning.superchargerEnabled && this.sRpm > 120) {
          const lobes = this.tuning.superchargerType === "roots" ? 3 : this.tuning.superchargerType === "twin_screw" ? 4 : 10;
          const blowerHz = clamp2(this.sRpm / 60 * this.tuning.pulleyRatio * lobes * 2.2, 320, 6800);
          this.scPhase += TWO_PI * blowerHz * dt;
          this.scPhase2 += TWO_PI * blowerHz * 1.5 * dt;
          const scAmp = this.tuning.superchargerWhine * (0.28 + 0.72 * this.sScLoad) * clamp2(rpmNorm * 1.25, 0.15, 1) * 0.26;
          scSig = (Math.sin(this.scPhase) * 0.7 + Math.sin(this.scPhase2) * 0.22 + Math.sin(this.scPhase * 2) * 0.08) * scAmp * (this.tuning.superchargerType === "centrifugal" ? 0.8 : 1);
        }
        const w = ac.stereoWidth * 0.46;
        const mid = (bankL + bankR) * 0.5;
        const side = (bankL - bankR) * 0.5 * (0.35 + w);
        const centerMix = intakeSig + mechSig + fanSig + propSig + turboSig + scSig + starterSig;
        const jakeBoostGain = this.params.jakeBrakeActive ? 1.55 : 1;
        let sL = (mid + side + centerMix) * this.sActiveGain * 0.48 * jakeBoostGain;
        let sR = (mid - side + centerMix) * this.sActiveGain * 0.48 * jakeBoostGain;
        const dcOutL = sL - this.dcPrevInL + this.dcCoeff * this.dcPrevOutL;
        this.dcPrevInL = sL;
        this.dcPrevOutL = dcOutL;
        const dcOutR = sR - this.dcPrevInR + this.dcCoeff * this.dcPrevOutR;
        this.dcPrevInR = sR;
        this.dcPrevOutR = dcOutR;
        const safeL = Number.isFinite(dcOutL) ? Math.tanh(dcOutL * 1.1) * 0.94 : 0;
        const safeR = Number.isFinite(dcOutR) ? Math.tanh(dcOutR * 1.1) * 0.94 : 0;
        outL[i] = safeL;
        outR[i] = safeR;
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
