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
      // Smooth hermite interpolation for natural torque curve shoulders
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
      engineTempC: 24,
      oilPressureBar: 0,
      warmupFactor: 0.08,
      jakeBrakeActive: false,
      crankAngleDeg: 0,
      lastFiredCylinder: 1,
      crankTimerS: 0,
      elapsedS: 0,
      exhaustTempC: 28,
      revBlipActive: false,
      shiftCutTimerS: 0,
      autoDrivePhase: 'STANDBY',
    };
  }

  toggleIgnition(spec: EngineSpec, state: SimulationState): void {
    if (state.ignitionState === 'OFF' || state.ignitionState === 'STALLING') {
      state.ignitionState = 'CRANKING';
      state.crankTimerS = 0;
      state.engineTempC = Math.max(22, state.engineTempC);
      if (spec.isAircraft) state.gear = 1;
    } else {
      state.ignitionState = 'OFF';
      state.autoDrive = false;
      state.revLimiterActive = false;
      state.jakeBrakeActive = false;
      state.throttle = 0;
      state.autoDrivePhase = 'STANDBY';
    }
  }

  killEngine(state: SimulationState): void {
    state.ignitionState = 'OFF';
    state.autoDrive = false;
    state.revLimiterActive = false;
    state.jakeBrakeActive = false;
    state.throttle = 0;
    state.brake = 0;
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

    // Smooth pedal response so transitions feel weighty and realistic
    const pedalRate = cmdThrottle > state.throttle ? 12.0 : 9.5;
    state.throttle += (cmdThrottle - state.throttle) * clamp(pedalRate * dt, 0, 1);
    state.brake += (cmdBrake - state.brake) * clamp(10.0 * dt, 0, 1);

    // Handle OFF state
    if (state.ignitionState === 'OFF') {
      state.rpm = Math.max(0, state.rpm - Math.max(550, state.rpm * 2.6) * dt);
      state.speedKmh = Math.max(0, state.speedKmh - (22 + state.brake * 65) * dt);
      state.boostBar += (0 - state.boostBar) * clamp(8 * dt, 0, 1);
      state.turboSpool = Math.max(0, state.turboSpool - dt * 1.4);
      state.superchargerLoad = 0;
      state.torqueNm = 0;
      state.powerKw = 0;
      state.load = 0;
      state.revLimiterActive = false;
      state.jakeBrakeActive = false;
      state.oilPressureBar = Math.max(0, state.oilPressureBar - dt * 3.5);
      state.engineTempC = Math.max(22, state.engineTempC - dt * 0.45);
      state.exhaustTempC = Math.max(28, state.exhaustTempC - dt * 4.5);
      state.crankAngleDeg = (state.crankAngleDeg + (state.rpm / 60) * 360 * dt) % spec.cycleDeg;
      this.prevThrottle = state.throttle;
      return;
    }

    // Starter cranking phase before catch flare
    if (state.ignitionState === 'CRANKING') {
      state.crankTimerS += dt;
      const crankTarget = spec.crankRpm * (0.94 + 0.08 * Math.sin(state.crankTimerS * 26));
      state.rpm += (crankTarget - state.rpm) * clamp(8.5 * dt, 0, 1);
      state.oilPressureBar = Math.min(1.1, state.oilPressureBar + dt * 1.5);
      state.boostBar = -0.18;
      state.load = 0.25;
      state.crankAngleDeg = (state.crankAngleDeg + (state.rpm / 60) * 360 * dt) % spec.cycleDeg;

      if (state.crankTimerS >= spec.starterDurationS) {
        state.ignitionState = 'RUNNING';
        // Authentic ignition catch flare slightly above idle
        state.rpm = Math.max(state.rpm, tuning.idleRpm * 1.42);
      }
      this.prevThrottle = state.throttle;
      return;
    }

    // Warmup & cold-start fast idle
    const tempProgress = clamp((state.engineTempC - 22) / Math.max(10, spec.operatingTempC - 22), 0, 1);
    state.warmupFactor = tempProgress;
    const coldIdleOffset = (1 - tempProgress) * tuning.idleRpm * 0.24;
    state.targetIdleRpm = tuning.idleRpm + coldIdleOffset;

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

      // Sharp throttle lift under positive boost triggers blow-off valve / surge flutter!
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

    // Idle air control keeps engine smoothly idling when off-throttle
    const idleError = state.targetIdleRpm - state.rpm;
    const idleControlThrottle = clamp(idleError / Math.max(180, tuning.idleRpm * 0.45), 0, 0.35);
    const effectiveThrottle = Math.max(state.throttle, idleControlThrottle);

    // Rev limiter logic (soft fuel cut, hard ignition cut, or race bounce)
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

    // Compute combustion torque
    const baseNm = interpolateTorque(spec, Math.max(300, state.rpm)) * tuning.displacementScale * exhaust.flowEfficiency;
    const boostMult = state.boostBar > 0 ? 1 + state.boostBar * (tuning.turboEnabled ? 0.62 : 0.48) : 1.0;
    const grossTorque = baseNm * boostMult * effectiveThrottle;

    // Friction, pumping loss, and Diesel Jake Brake on zero-throttle overrun
    const frictionNm = baseNm * (0.09 + 0.14 * rpmNorm) + 18 * tuning.displacementScale;
    state.jakeBrakeActive = Boolean(
      spec.isDiesel &&
        tuning.jakeBrakeEnabled &&
        state.throttle < 0.04 &&
        state.rpm > spec.idleRpm * 1.48 &&
        !state.revLimiterActive
    );
    const jakeBrakeNm = state.jakeBrakeActive ? baseNm * 0.44 : 0;

    let netTorque =
      state.revLimiterActive || state.shiftCutTimerS > 0
        ? -frictionNm * 1.35
        : grossTorque - frictionNm - jakeBrakeNm;

    // Traction control curbs wheel-spin spikes in 1st/2nd gear at full throttle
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
      // Free-revving or propeller-loaded dynamics
      const propDragNm = spec.isAircraft
        ? spec.peakTorqueNm * 0.72 * Math.pow(Math.max(0, state.rpm / spec.redlineRpm), 2.1)
        : 0;
      const radPerSecDelta = ((netTorque - propDragNm) / (inertia * (spec.isAircraft ? 1.0 : 1.0))) * dt;
      state.rpm = clamp(state.rpm + radPerSecDelta * 9.5493, 0, spec.maxRpm * 1.01);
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

      // Coupled wheel RPM blended softly near idle so engine never stalls in UI
      const wheelCoupledRpm = this.transmission.rpmFromSpeedKmh(spec, state.gear, state.speedKmh);
      if (wheelCoupledRpm < state.targetIdleRpm * 0.92 && state.throttle > 0.05) {
        // Simulated clutch slip launch!
        const slipTarget = Math.max(state.targetIdleRpm * 1.05, state.targetIdleRpm + state.throttle * (spec.redlineRpm * 0.25));
        state.rpm += (slipTarget - state.rpm) * clamp(6.0 * dt, 0, 1);
      } else {
        state.rpm = clamp(Math.max(state.targetIdleRpm * 0.92, wheelCoupledRpm), 0, spec.maxRpm * 1.01);
      }
    }

    // Automatic transmission shifting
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

    // Telemetry readouts
    state.torqueNm = state.revLimiterActive || state.shiftCutTimerS > 0 ? 0 : Math.max(0, grossTorque - frictionNm * 0.4);
    state.powerKw = Math.max(0, computePowerKw(state.torqueNm, state.rpm));
    state.load = clamp(effectiveThrottle * 0.72 + clamp(state.boostBar, 0, 2) * 0.22 + (state.gear !== 0 ? 0.12 : 0), 0, 1);

    // Thermal model: warms up steadily under load and stabilizes at operating temp
    const heatRate = (0.65 + state.load * 3.8 + rpmNorm * 1.8) * (state.engineTempC < spec.operatingTempC ? 1 : 0.08);
    const coolRate = (state.engineTempC - spec.operatingTempC) * 0.08 + state.speedKmh * 0.004;
    state.engineTempC = clamp(state.engineTempC + (heatRate - coolRate) * dt, 22, spec.operatingTempC + 14);

    const egtTarget = 240 + state.load * 580 + rpmNorm * 180;
    state.exhaustTempC += (egtTarget - state.exhaustTempC) * clamp(0.85 * dt, 0, 1);

    // Oil pressure scales with RPM and drops slightly as oil warms up
    const warmVisc = 1.18 - state.warmupFactor * 0.22;
    const oilTarget = (1.1 + rpmNorm * (spec.maxOilPressureBar - 1.1)) * warmVisc;
    state.oilPressureBar += (clamp(oilTarget, 0.4, 8.5) - state.oilPressureBar) * clamp(5.0 * dt, 0, 1);

    // Advance crankshaft phase angle for live visualizer
    const degPerSec = (state.rpm / 60) * 360;
    state.crankAngleDeg = (state.crankAngleDeg + degPerSec * dt) % spec.cycleDeg;

    this.prevThrottle = state.throttle;
  }
}
