import type { EngineSpec, EngineTuning, SimulationState } from '../types/engine';
import { computeExhaustParams } from '../exhaust/ExhaustModel';
import { Transmission } from './Transmission';

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export function interpolateTorque(spec: EngineSpec, rpm: number): number {
  const curve = spec.torqueCurve;
  if (curve.length === 0) return 0;
  if (rpm <= curve[0].rpm) return curve[0].nm * Math.max(0.25, rpm / Math.max(1, curve[0].rpm));
  const last = curve[curve.length - 1];
  if (rpm >= last.rpm) {
    const drop = Math.max(0.2, 1 - ((rpm - last.rpm) / Math.max(500, spec.redlineRpm * 0.15)) * 0.45);
    return last.nm * drop;
  }

  for (let i = 0; i < curve.length - 1; i++) {
    const p0 = curve[i];
    const p1 = curve[i + 1];
    if (rpm >= p0.rpm && rpm <= p1.rpm) {
      const t = (rpm - p0.rpm) / Math.max(1, p1.rpm - p0.rpm);
      const s = t * t * (3 - 2 * t);
      return p0.nm + (p1.nm - p0.nm) * s;
    }
  }
  return last.nm;
}

export function computePowerKw(torqueNm: number, rpm: number): number {
  return (torqueNm * rpm) / 9549.3;
}

export function generateDynoCurve(
  spec: EngineSpec,
  tuning: EngineTuning,
  samples = 48
): Array<{ rpm: number; torqueNm: number; powerKw: number; powerHp: number }> {
  const exhaust = computeExhaustParams(spec, tuning);
  const points: Array<{ rpm: number; torqueNm: number; powerKw: number; powerHp: number }> = [];
  const rpmMin = Math.max(400, Math.round(spec.idleRpm * 0.85));
  const rpmMax = Math.max(rpmMin + 500, Math.min(spec.maxRpm, tuning.revLimiterRpm));

  for (let i = 0; i < samples; i++) {
    const t = i / (samples - 1);
    const rpm = rpmMin + (rpmMax - rpmMin) * t;
    let nm = interpolateTorque(spec, rpm) * tuning.displacementScale * exhaust.flowEfficiency;

    if (tuning.turboEnabled) {
      const spoolThreshold = 0.18 + tuning.turboSize * 0.34;
      const frac = clamp((rpm / Math.max(1, spec.redlineRpm) - spoolThreshold) / 0.42, 0, 1);
      const boost = tuning.targetBoostBar * frac * frac * (3 - 2 * frac);
      nm *= 1 + boost * 0.62;
    }
    if (tuning.superchargerEnabled) {
      const scBoost = clamp((tuning.pulleyRatio - 1.2) * 0.28 * (0.45 + 0.55 * (rpm / spec.redlineRpm)), 0, 1.8);
      nm *= 1 + scBoost * 0.48;
    }

    const powerKw = Math.max(0, computePowerKw(nm, rpm));
    points.push({ rpm, torqueNm: nm, powerKw, powerHp: powerKw * 1.341022 });
  }
  return points;
}

export class EnginePhysics {
  readonly transmission = new Transmission();
  private autoDriveTimeS = 0;
  private shiftCooldownS = 0;
  private revLimiterHoldS = 0;
  private prevThrottle = 0;
  private postCatchTimerS = 0;
  private flarePeakMult = 1.85;
  private isColdStartSequence = false;
  private hasActiveFlare = false;

  createInitialState(spec: EngineSpec, tuning: EngineTuning): SimulationState {
    return {
      engineId: spec.id,
      ignitionState: 'OFF',
      rpm: 0,
      targetIdleRpm: tuning.idleRpm,
      throttle: 0,
      brake: 0,
      load: 0,
      gear: spec.isAircraft ? 1 : 0,
      autoTransmission: true,
      tractionControl: true,
      tcActive: false,
      autoDrive: false,
      revLimiterActive: false,
      boostBar: 0,
      turboSpool: 0,
      bovEvent: 0,
      superchargerLoad: 0,
      speedKmh: 0,
      powerKw: 0,
      torqueNm: 0,
      engineTempC: 20,
      oilPressureBar: 0,
      warmupFactor: 0.0,
      jakeBrakeActive: false,
      crankAngleDeg: 0,
      lastFiredCylinder: 1,
      crankTimerS: 0,
      elapsedS: 0,
      exhaustTempC: 24,
      revBlipActive: false,
      shiftCutTimerS: 0,
      autoDrivePhase: 'STANDBY',
      startupFlare: 0,
      crankProgress: 0,
      coldStartStage: 'OFF',
      shutoffSpinDown: 0,
    };
  }

  private beginCranking(spec: EngineSpec, state: SimulationState, forceCold: boolean): void {
    state.ignitionState = 'CRANKING';
    state.crankTimerS = 0;
    state.crankProgress = 0;
    state.startupFlare = 0;
    state.shutoffSpinDown = 0;
    state.revLimiterActive = false;
    state.jakeBrakeActive = false;
    state.autoDrive = false;
    state.throttle = 0;
    state.brake = 0;
    this.postCatchTimerS = 0;

    if (forceCold) {
      state.engineTempC = 20;
      state.exhaustTempC = 24;
      state.warmupFactor = 0.0;
      state.rpm = 0;
      state.speedKmh = 0;
      state.oilPressureBar = 0;
      if (!spec.isAircraft) state.gear = 0;
    } else {
      state.engineTempC = Math.max(20, state.engineTempC);
    }

    const coldness = clamp(1 - (state.engineTempC - 20) / Math.max(15, spec.operatingTempC - 20), 0, 1);
    this.isColdStartSequence = coldness > 0.35;
    // Real engines flare higher when cold (e.g. ~1.95x warm idle on gas/exotic, ~1.55x on diesel/radial)
    this.flarePeakMult = spec.isDiesel
      ? 1.38 + coldness * 0.24
      : spec.isAircraft
        ? 1.32 + coldness * 0.20
        : spec.isRotary
          ? 1.85 + coldness * 0.45
          : spec.redlineRpm >= 14000
            ? 1.55 + coldness * 0.25
            : 1.65 + coldness * 0.42;

    state.coldStartStage = 'PRIME';
    if (spec.isAircraft) state.gear = 1;
  }

  toggleIgnition(spec: EngineSpec, state: SimulationState): void {
    if (state.ignitionState === 'OFF' || state.ignitionState === 'STALLING') {
      this.beginCranking(spec, state, false);
    } else {
      state.ignitionState = 'OFF';
      state.autoDrive = false;
      state.revLimiterActive = false;
      state.jakeBrakeActive = false;
      state.throttle = 0;
      state.startupFlare = 0;
      state.crankProgress = 0;
      state.shutoffSpinDown = state.rpm > 120 ? 1.0 : 0.0;
      state.coldStartStage = state.rpm > 120 ? 'SHUTOFF' : 'OFF';
      state.autoDrivePhase = 'STANDBY';
    }
  }

  triggerColdStart(spec: EngineSpec, state: SimulationState): void {
    this.beginCranking(spec, state, true);
  }

  killEngine(state: SimulationState): void {
    state.ignitionState = 'OFF';
    state.autoDrive = false;
    state.revLimiterActive = false;
    state.jakeBrakeActive = false;
    state.throttle = 0;
    state.brake = 0;
    state.startupFlare = 0;
    state.crankProgress = 0;
    state.shutoffSpinDown = state.rpm > 120 ? 1.0 : 0.0;
    state.coldStartStage = state.rpm > 120 ? 'SHUTOFF' : 'OFF';
    state.autoDrivePhase = 'STOPPED';
  }

  private evaluateAutoDrive(
    spec: EngineSpec,
    state: SimulationState,
    dt: number
  ): { throttle: number; brake: number } {
    this.autoDriveTimeS = (this.autoDriveTimeS + dt) % 24;
    const t = this.autoDriveTimeS;

    if (spec.isAircraft) {
      if (t < 3.5) {
        state.autoDrivePhase = 'GROUND IDLE';
        return { throttle: 0.04, brake: 0 };
      }
      if (t < 9.0) {
        state.autoDrivePhase = 'RUN-UP CLIMB';
        return { throttle: clamp((t - 3.5) / 3.5, 0.05, 0.92), brake: 0 };
      }
      if (t < 15.5) {
        state.autoDrivePhase = 'MAX POWER CRUISE';
        return { throttle: 0.96, brake: 0 };
      }
      state.autoDrivePhase = 'GLIDE THROTTLE-BACK';
      return { throttle: 0.02, brake: 0.1 };
    }

    if (state.gear <= 0 && t > 2.2) {
      state.gear = 1;
    }

    if (t < 2.2) {
      state.gear = 0;
      state.autoDrivePhase = 'LAUNCH BLIP';
      const blip = (t > 0.5 && t < 0.85) || (t > 1.3 && t < 1.65) ? 0.65 : 0.0;
      return { throttle: blip, brake: 0 };
    }
    if (t < 13.5) {
      state.autoDrivePhase = 'WOT PULL';
      return { throttle: 0.96, brake: 0 };
    }
    if (t < 17.5) {
      state.autoDrivePhase = 'CRUISE HOLD';
      return { throttle: 0.32, brake: 0 };
    }
    if (t < 21.5) {
      state.autoDrivePhase = 'BRAKE / DOWNSHIFT';
      return { throttle: 0.0, brake: 0.72 };
    }
    state.autoDrivePhase = 'DECEL COAST';
    return { throttle: 0.0, brake: 0.15 };
  }

  step(
    spec: EngineSpec,
    tuning: EngineTuning,
    state: SimulationState,
    rawThrottle: number,
    rawBrake: number,
    revBlip: boolean,
    dtSec: number
  ): void {
    const dt = clamp(dtSec, 0.001, 0.05);
    state.elapsedS += dt;
    this.shiftCooldownS = Math.max(0, this.shiftCooldownS - dt);
    state.shiftCutTimerS = Math.max(0, state.shiftCutTimerS - dt);
    state.bovEvent = Math.max(0, state.bovEvent - dt * 2.8);
    state.tcActive = false;

    let cmdThrottle = clamp(rawThrottle, 0, 1);
    let cmdBrake = clamp(rawBrake, 0, 1);
    state.revBlipActive = revBlip;

    if (state.autoDrive && state.ignitionState === 'RUNNING') {
      const ad = this.evaluateAutoDrive(spec, state, dt);
      cmdThrottle = Math.max(cmdThrottle, ad.throttle);
      cmdBrake = Math.max(cmdBrake, ad.brake);
    } else if (!state.autoDrive) {
      state.autoDrivePhase = state.ignitionState === 'RUNNING' ? 'MANUAL' : 'STANDBY';
    }

    if (revBlip && state.ignitionState === 'RUNNING') {
      cmdThrottle = Math.max(cmdThrottle, 0.94);
    }

    const pedalRate = cmdThrottle > state.throttle ? 12.5 : 10.0;
    state.throttle += (cmdThrottle - state.throttle) * clamp(pedalRate * dt, 0, 1);
    state.brake += (cmdBrake - state.brake) * clamp(10.0 * dt, 0, 1);

    // Handle OFF / realistic compression spin-down shutoff
    if (state.ignitionState === 'OFF') {
      const prevRpm = state.rpm;
      if (prevRpm > 40) {
        // Real engines slow faster as compression strokes grab the spinning crank below 600 RPM
        const compDrag = prevRpm < 700 ? 1.55 : 1.0;
        const ripple = 1 + 0.36 * Math.pow(Math.abs(Math.sin((state.crankAngleDeg * Math.PI) / (spec.cycleDeg / Math.max(2, spec.cylinders)))), 2);
        const dropRate = Math.max(480, prevRpm * 2.45) * compDrag * ripple;
        state.rpm = Math.max(0, prevRpm - dropRate * dt);
        state.shutoffSpinDown = clamp(state.rpm / Math.max(300, tuning.idleRpm), 0, 1);
        state.coldStartStage = 'SHUTOFF';
      } else {
        state.rpm = 0;
        state.shutoffSpinDown = 0;
        state.coldStartStage = 'OFF';
      }

      state.speedKmh = Math.max(0, state.speedKmh - (22 + state.brake * 65) * dt);
      state.boostBar += (0 - state.boostBar) * clamp(8 * dt, 0, 1);
      state.turboSpool = Math.max(0, state.turboSpool - dt * 1.4);
      state.superchargerLoad = 0;
      state.torqueNm = 0;
      state.powerKw = 0;
      state.load = 0;
      state.startupFlare = 0;
      state.crankProgress = 0;
      state.revLimiterActive = false;
      state.jakeBrakeActive = false;
      state.oilPressureBar = Math.max(0, state.oilPressureBar - dt * 3.5);
      state.engineTempC = Math.max(20, state.engineTempC - dt * 0.45);
      state.exhaustTempC = Math.max(24, state.exhaustTempC - dt * 4.5);
      state.crankAngleDeg = (state.crankAngleDeg + (state.rpm / 60) * 360 * dt) % spec.cycleDeg;
      this.prevThrottle = state.throttle;
      return;
    }

    // Realistic Multi-Stage Cold Start: Key-On Prime -> Compression-Drag Cranking -> Pre-Catch Sputter
    if (state.ignitionState === 'CRANKING') {
      const primeDurationS = 0.14;
      const coldExtraS = (1 - clamp(state.warmupFactor, 0, 1)) * (spec.isDiesel ? 0.55 : spec.isAircraft ? 0.45 : 0.32);
      const totalCrankS = primeDurationS + spec.starterDurationS + coldExtraS;

      state.crankTimerS += dt;
      state.crankProgress = clamp(state.crankTimerS / Math.max(0.4, totalCrankS), 0, 1);
      state.startupFlare = 0;
      state.shutoffSpinDown = 0;

      if (state.crankTimerS < primeDurationS) {
        state.coldStartStage = 'PRIME';
        state.rpm = 0;
        state.oilPressureBar = 0;
        state.boostBar = 0;
        state.load = 0.05;
        this.prevThrottle = state.throttle;
        return;
      }

      state.coldStartStage = 'CRANKING';
      const crankFrac = clamp((state.crankTimerS - primeDurationS) / Math.max(0.3, totalCrankS - primeDurationS), 0, 1);

      // Authentic compression-stroke speed ripple: crank drags strongly near TDC of each cylinder!
      const cylPerRev = Math.max(1, spec.cylinders / (spec.cycleDeg === 360 ? 1 : 2));
      const compPhase = ((state.crankAngleDeg / 360) * cylPerRev * Math.PI * 2);
      const compressionDrag = 0.72 + 0.30 * Math.sin(compPhase + Math.PI * 0.4);

      // During final 32% of cranking, early sputtering catches accelerate the crank toward firing speed
      const sputterBoost =
        crankFrac > 0.68
          ? ((crankFrac - 0.68) / 0.32) * (spec.crankRpm * 1.15) * (0.7 + 0.5 * Math.sin(state.crankTimerS * 31))
          : 0;

      const crankTarget = spec.crankRpm * compressionDrag + Math.max(0, sputterBoost);
      state.rpm += (crankTarget - state.rpm) * clamp(11.5 * dt, 0, 1);
      state.oilPressureBar = Math.min(1.4, state.oilPressureBar + dt * 1.35);
      state.boostBar = -0.18 + 0.06 * Math.sin(compPhase);
      state.load = 0.28 + (crankFrac > 0.68 ? 0.22 : 0);
      state.crankAngleDeg = (state.crankAngleDeg + (state.rpm / 60) * 360 * dt) % spec.cycleDeg;

      if (state.crankTimerS >= totalCrankS) {
        state.ignitionState = 'RUNNING';
        state.crankProgress = 1;
        this.postCatchTimerS = 0;
        this.hasActiveFlare = true;
        // NO instant RPM teleport! Start smoothly from cranking speed + initial catch kick.
        state.rpm = Math.max(state.rpm, spec.crankRpm * 1.35);
        state.startupFlare = 1.0;
        state.coldStartStage = 'CATCH_FLARE';
      }
      this.prevThrottle = state.throttle;
      return;
    }

    // RUNNING: Cold-start catch bark flare -> Cold fast-idle -> Gradual warmup settle
    this.postCatchTimerS += dt;
    const tempProgress = clamp((state.engineTempC - 20) / Math.max(12, spec.operatingTempC - 20), 0, 1);
    state.warmupFactor = tempProgress;

    const coldness = 1 - tempProgress;
    // Rapid explosive cold-start flare rises quickly over 0.28s, peaks ~0.35s, decays naturally over ~1.45s
    let flareEnv = 0;
    if (this.hasActiveFlare) {
      const t = this.postCatchTimerS;
      if (t < 0.28) {
        flareEnv = Math.sin((t / 0.28) * (Math.PI * 0.5));
      } else if (t < 2.2) {
        flareEnv = Math.exp(-(t - 0.28) / (spec.isDiesel ? 0.72 : 0.88));
      } else {
        this.hasActiveFlare = false;
      }
    }
    state.startupFlare = clamp(flareEnv, 0, 1);

    // Organic idle-air hunting (+/- 1.5..3.5%) so idle never feels mathematically frozen
    const idleWander =
      (Math.sin(state.elapsedS * 1.37) * 0.55 +
        Math.sin(state.elapsedS * 2.91 + 1.4) * 0.30 +
        Math.sin(state.elapsedS * 5.13 + 0.3) * 0.15) *
      tuning.idleRpm *
      (0.016 + 0.024 * coldness);

    const fastIdleFactor = this.isColdStartSequence ? 0.34 * coldness : 0.22 * coldness;
    const flareRpmBoost = tuning.idleRpm * (this.flarePeakMult - 1.0 - fastIdleFactor) * state.startupFlare;
    state.targetIdleRpm = tuning.idleRpm * (1 + fastIdleFactor) + flareRpmBoost + idleWander;

    if (state.startupFlare > 0.16 && this.postCatchTimerS < 2.0) {
      state.coldStartStage = 'CATCH_FLARE';
    } else if (tempProgress < 0.72) {
      state.coldStartStage = 'COLD_IDLE';
    } else {
      state.coldStartStage = 'WARM';
    }

    const exhaust = computeExhaustParams(spec, tuning);
    const rpmNorm = clamp(state.rpm / Math.max(1, spec.redlineRpm), 0, 1.15);

    // Forced induction thermodynamics
    if (tuning.turboEnabled) {
      const exhaustEnergy = clamp(state.throttle * 0.65 + state.load * 0.35, 0.04, 1.1) * Math.pow(rpmNorm, 0.82);
      const spoolTarget = clamp(exhaustEnergy * (1.55 - tuning.turboSize * 0.35), 0, 1.15);
      const spoolRateUp = (2.8 - tuning.turboSize * 1.75) * (state.throttle > 0.2 ? 1.15 : 0.45);
      const spoolRateDown = 1.9 + tuning.turboSize * 0.4;
      const rate = spoolTarget > state.turboSpool ? spoolRateUp : spoolRateDown;
      state.turboSpool += (spoolTarget - state.turboSpool) * clamp(rate * dt, 0, 1);

      const throttleDrop = this.prevThrottle - state.throttle;
      if (throttleDrop > 0.16 && state.boostBar > 0.22) {
        state.bovEvent = clamp(state.boostBar / Math.max(0.4, tuning.targetBoostBar), 0.35, 1.0);
        state.turboSpool *= 0.84;
      }

      const rawBoost =
        state.throttle > 0.15
          ? state.turboSpool * state.turboSpool * tuning.targetBoostBar * (0.4 + 0.6 * state.throttle)
          : -0.68 * (1 - state.throttle) + state.turboSpool * 0.08;
      state.boostBar += (clamp(rawBoost, -0.82, tuning.targetBoostBar * 1.08) - state.boostBar) * clamp(14 * dt, 0, 1);
    } else if (tuning.superchargerEnabled) {
      state.turboSpool = 0;
      const scSpeedFactor = clamp((rpmNorm * tuning.pulleyRatio) / 2.6, 0, 1.25);
      state.superchargerLoad = clamp(state.throttle * 0.85 + state.load * 0.25, 0, 1.1);
      const scBoost = scSpeedFactor * (0.55 + 0.45 * state.throttle) * 0.95 - (1 - state.throttle) * 0.58;
      state.boostBar += (clamp(scBoost, -0.75, 1.95) - state.boostBar) * clamp(18 * dt, 0, 1);
    } else {
      state.turboSpool = 0;
      state.superchargerLoad = 0;
      const vacuumTarget = -0.78 * (1 - state.throttle) * (0.45 + 0.55 * rpmNorm);
      state.boostBar += (vacuumTarget - state.boostBar) * clamp(16 * dt, 0, 1);
    }

    // Idle air control ramps RPM smoothly during cold-start catch bark (never teleporting!)
    const idleError = state.targetIdleRpm - state.rpm;
    const iacGain = state.startupFlare > 0.25 ? 0.58 : 0.38;
    const idleControlThrottle = clamp(idleError / Math.max(160, tuning.idleRpm * 0.38), 0, iacGain);
    const effectiveThrottle = Math.max(state.throttle, idleControlThrottle);

    // Rev limiter logic
    const limiterRpm = Math.min(spec.maxRpm, tuning.revLimiterRpm);
    if (state.rpm >= limiterRpm && state.throttle > 0.05) {
      state.revLimiterActive = true;
      this.revLimiterHoldS =
        tuning.revLimiterType === 'ignition_cut'
          ? 0.055
          : tuning.revLimiterType === 'race_bounce'
            ? 0.032
            : 0.08;
    } else if (this.revLimiterHoldS > 0) {
      this.revLimiterHoldS = Math.max(0, this.revLimiterHoldS - dt);
      state.revLimiterActive = this.revLimiterHoldS > 0 && state.rpm > limiterRpm * 0.965;
    } else {
      state.revLimiterActive = false;
    }

    // Combustion torque
    const baseNm = interpolateTorque(spec, Math.max(300, state.rpm)) * tuning.displacementScale * exhaust.flowEfficiency;
    const boostMult = state.boostBar > 0 ? 1 + state.boostBar * (tuning.turboEnabled ? 0.62 : 0.48) : 1.0;
    const grossTorque = baseNm * boostMult * effectiveThrottle;

    const frictionNm = baseNm * (0.09 + 0.14 * rpmNorm) + 18 * tuning.displacementScale;
    state.jakeBrakeActive = Boolean(
      spec.isDiesel &&
        tuning.jakeBrakeEnabled &&
        state.coldStartStage !== 'CATCH_FLARE' &&
        state.startupFlare < 0.08 &&
        state.throttle < 0.04 &&
        (state.gear > 0 ? state.rpm > spec.idleRpm * 1.48 : state.rpm > spec.idleRpm * 1.68) &&
        !state.revLimiterActive
    );
    const jakeBrakeNm = state.jakeBrakeActive ? baseNm * 0.44 : 0;

    let netTorque =
      state.revLimiterActive || state.shiftCutTimerS > 0
        ? -frictionNm * 1.35
        : grossTorque - frictionNm - jakeBrakeNm;

    if (
      !spec.isAircraft &&
      state.tractionControl &&
      state.gear >= 1 &&
      state.gear <= 2 &&
      state.throttle > 0.85 &&
      state.speedKmh < 75 &&
      netTorque > spec.peakTorqueNm * 0.95
    ) {
      netTorque *= 0.82;
      state.tcActive = true;
    }

    const inertia = Math.max(0.02, spec.flywheelInertia * tuning.inertiaScale);

    if (spec.isAircraft || state.gear === 0) {
      const propDragNm = spec.isAircraft
        ? spec.peakTorqueNm * 0.72 * Math.pow(Math.max(0, state.rpm / spec.redlineRpm), 2.1)
        : 0;
      // During catch flare, limit max step acceleration slightly so climb sounds visceral and believable
      const radPerSecDelta = ((netTorque - propDragNm) / inertia) * dt;
      const maxRpmStep = state.startupFlare > 0.3 && this.postCatchTimerS < 0.6 ? Math.max(120, tuning.idleRpm * 0.14) : 1400;
      const rpmDelta = clamp(radPerSecDelta * 9.5493, -maxRpmStep, maxRpmStep);
      state.rpm = clamp(state.rpm + rpmDelta, 0, spec.maxRpm * 1.01);
      if (!spec.isAircraft) {
        state.speedKmh = Math.max(0, state.speedKmh - (10 + state.brake * 68) * dt);
      } else {
        state.speedKmh = this.transmission.speedKmhFromRpm(spec, 1, state.rpm);
      }
    } else {
      const totalRatio = Math.abs(this.transmission.getTotalRatio(spec, state.gear));
      const wheelTorque = netTorque * totalRatio;
      const speedMps = state.speedKmh / 3.6;
      const aeroDragN = 0.5 * 1.225 * spec.dragAreaM2 * speedMps * speedMps;
      const rollingN = spec.vehicleMassKg * 9.81 * 0.015;
      const brakeN = state.brake * spec.vehicleMassKg * 9.81 * 1.15;
      const driveForceN = wheelTorque / spec.wheelRadiusM;
      const accelMps2 = (driveForceN - aeroDragN - rollingN - brakeN) / Math.max(120, spec.vehicleMassKg);

      const nextSpeedMps = Math.max(0, speedMps + accelMps2 * dt);
      state.speedKmh = nextSpeedMps * 3.6;

      const wheelCoupledRpm = this.transmission.rpmFromSpeedKmh(spec, state.gear, state.speedKmh);
      if (wheelCoupledRpm < state.targetIdleRpm * 0.92 && state.throttle > 0.05) {
        const slipTarget = Math.max(state.targetIdleRpm * 1.05, state.targetIdleRpm + state.throttle * (spec.redlineRpm * 0.25));
        state.rpm += (slipTarget - state.rpm) * clamp(6.0 * dt, 0, 1);
      } else {
        state.rpm = clamp(Math.max(state.targetIdleRpm * 0.92, wheelCoupledRpm), 0, spec.maxRpm * 1.01);
      }
    }

    if (!spec.isAircraft && state.autoTransmission && this.shiftCooldownS <= 0 && state.gear > 0) {
      const decision = this.transmission.evaluateAutoShift(spec, state, limiterRpm);
      if (decision.didShift) {
        state.gear = decision.gear;
        this.shiftCooldownS = 0.55;
        if (decision.upshift) {
          state.shiftCutTimerS = 0.085;
          state.bovEvent = Math.max(state.bovEvent, tuning.turboEnabled && state.boostBar > 0.2 ? 0.65 : 0);
        } else if (decision.downshift && decision.blipRpm > state.rpm) {
          state.rpm = decision.blipRpm;
        }
      }
    }

    state.torqueNm = state.revLimiterActive || state.shiftCutTimerS > 0 ? 0 : Math.max(0, grossTorque - frictionNm * 0.4);
    state.powerKw = Math.max(0, computePowerKw(state.torqueNm, state.rpm));
    state.load = clamp(
      effectiveThrottle * 0.72 +
        clamp(state.boostBar, 0, 2) * 0.22 +
        state.startupFlare * 0.34 +
        (state.gear !== 0 ? 0.12 : 0),
      0,
      1
    );

    const heatRate = (0.72 + state.load * 3.8 + rpmNorm * 1.8) * (state.engineTempC < spec.operatingTempC ? 1 : 0.08);
    const coolRate = (state.engineTempC - spec.operatingTempC) * 0.08 + state.speedKmh * 0.004;
    state.engineTempC = clamp(state.engineTempC + (heatRate - coolRate) * dt, 20, spec.operatingTempC + 14);

    const egtTarget = 220 + state.load * 580 + state.startupFlare * 190 + rpmNorm * 180;
    state.exhaustTempC += (egtTarget - state.exhaustTempC) * clamp(0.95 * dt, 0, 1);

    const warmVisc = 1.24 - state.warmupFactor * 0.24;
    const oilTarget = (1.15 + rpmNorm * (spec.maxOilPressureBar - 1.15)) * warmVisc;
    state.oilPressureBar += (clamp(oilTarget, 0.4, 8.8) - state.oilPressureBar) * clamp(5.5 * dt, 0, 1);

    const degPerSec = (state.rpm / 60) * 360;
    state.crankAngleDeg = (state.crankAngleDeg + degPerSec * dt) % spec.cycleDeg;

    this.prevThrottle = state.throttle;
  }
}
