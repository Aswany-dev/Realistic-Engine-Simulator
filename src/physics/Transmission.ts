import type { EngineSpec, SimulationState } from '../types/engine';

export interface ShiftDecision {
  gear: number;
  didShift: boolean;
  upshift: boolean;
  downshift: boolean;
  blipRpm: number;
}

export class Transmission {
  getGearRatio(spec: EngineSpec, gear: number): number {
    if (gear === 0) return 0;
    if (gear < 0) return -spec.reverseRatio;
    const idx = Math.min(spec.gearRatios.length - 1, Math.max(0, gear - 1));
    return spec.gearRatios[idx] ?? 1.0;
  }

  getTotalRatio(spec: EngineSpec, gear: number): number {
    return this.getGearRatio(spec, gear) * spec.finalDrive;
  }

  getMaxForwardGear(spec: EngineSpec): number {
    return spec.gearRatios.length;
  }

  speedKmhFromRpm(spec: EngineSpec, gear: number, rpm: number): number {
    if (spec.isAircraft) {
      // Aircraft prop airspeed proxy scaled smoothly by RPM
      return (rpm / spec.redlineRpm) * 485;
    }
    const totalRatio = Math.abs(this.getTotalRatio(spec, gear));
    if (totalRatio < 1e-4) return 0;
    const wheelRpm = rpm / totalRatio;
    const wheelMps = (wheelRpm / 60) * (2 * Math.PI * spec.wheelRadiusM);
    return wheelMps * 3.6;
  }

  rpmFromSpeedKmh(spec: EngineSpec, gear: number, speedKmh: number): number {
    if (spec.isAircraft) {
      return (Math.max(0, speedKmh) / 485) * spec.redlineRpm;
    }
    const totalRatio = Math.abs(this.getTotalRatio(spec, gear));
    if (totalRatio < 1e-4) return 0;
    const wheelMps = Math.max(0, speedKmh) / 3.6;
    const wheelRpm = (wheelMps / (2 * Math.PI * spec.wheelRadiusM)) * 60;
    return wheelRpm * totalRatio;
  }

  formatGear(gear: number, isAircraft?: boolean): string {
    if (isAircraft) return 'PROP';
    if (gear < 0) return 'R';
    if (gear === 0) return 'N';
    return String(gear);
  }

  shiftUp(spec: EngineSpec, state: SimulationState): ShiftDecision {
    if (spec.isAircraft) {
      return { gear: 1, didShift: false, upshift: false, downshift: false, blipRpm: 0 };
    }
    const maxGear = this.getMaxForwardGear(spec);
    if (state.gear >= maxGear) {
      return { gear: state.gear, didShift: false, upshift: false, downshift: false, blipRpm: 0 };
    }
    const nextGear = state.gear < 0 ? 0 : state.gear + 1;
    return {
      gear: nextGear,
      didShift: true,
      upshift: nextGear > state.gear,
      downshift: false,
      blipRpm: 0,
    };
  }

  shiftDown(spec: EngineSpec, state: SimulationState): ShiftDecision {
    if (spec.isAircraft) {
      return { gear: 1, didShift: false, upshift: false, downshift: false, blipRpm: 0 };
    }
    const minGear = spec.reverseRatio > 0 ? -1 : 0;
    if (state.gear <= minGear) {
      return { gear: state.gear, didShift: false, upshift: false, downshift: false, blipRpm: 0 };
    }
    const nextGear = state.gear - 1;
    let blipRpm = 0;
    if (nextGear > 0 && state.speedKmh > 6) {
      const targetRpm = this.rpmFromSpeedKmh(spec, nextGear, state.speedKmh);
      blipRpm = Math.min(spec.maxRpm * 0.96, targetRpm + 260);
    }
    return {
      gear: nextGear,
      didShift: true,
      upshift: false,
      downshift: true,
      blipRpm,
    };
  }

  evaluateAutoShift(spec: EngineSpec, state: SimulationState, revLimiterRpm: number): ShiftDecision {
    if (spec.isAircraft || !state.autoTransmission || state.gear <= 0) {
      return { gear: state.gear, didShift: false, upshift: false, downshift: false, blipRpm: 0 };
    }

    const maxGear = this.getMaxForwardGear(spec);
    const upshiftThreshold =
      revLimiterRpm * (state.throttle > 0.65 ? 0.93 : state.throttle > 0.35 ? 0.72 : 0.48);
    const downshiftThreshold =
      spec.idleRpm + (revLimiterRpm - spec.idleRpm) * (state.throttle > 0.7 ? 0.34 : 0.16);

    if (state.gear < maxGear && state.rpm >= upshiftThreshold && state.throttle > 0.08) {
      return this.shiftUp(spec, state);
    }

    if (state.gear > 1 && state.rpm <= downshiftThreshold) {
      const targetRpm = this.rpmFromSpeedKmh(spec, state.gear - 1, state.speedKmh);
      if (targetRpm < revLimiterRpm * 0.88) {
        return this.shiftDown(spec, state);
      }
    }

    return { gear: state.gear, didShift: false, upshift: false, downshift: false, blipRpm: 0 };
  }
}
