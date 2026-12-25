import type { EngineSpec, EngineTuning } from '../types/engine';
import { AUTOMOTIVE_V_ENGINES } from './automotive-v';
import { AUTOMOTIVE_INLINE_ENGINES } from './automotive-inline';
import { ROTARY_MOTORCYCLE_ENGINES } from './rotary-motorcycle';
import { HEAVY_AIRCRAFT_EXP_ENGINES } from './heavy-aircraft-exp';

export const ENGINE_LIBRARY: EngineSpec[] = [
  ...AUTOMOTIVE_V_ENGINES,
  ...AUTOMOTIVE_INLINE_ENGINES,
  ...ROTARY_MOTORCYCLE_ENGINES,
  ...HEAVY_AIRCRAFT_EXP_ENGINES,
];

const ENGINE_MAP = new Map<string, EngineSpec>(ENGINE_LIBRARY.map((e) => [e.id, e]));

export function getEngineById(id: string): EngineSpec {
  return ENGINE_MAP.get(id) ?? ENGINE_LIBRARY[0];
}

export function createDefaultTuning(spec: EngineSpec): EngineTuning {
  return {
    exhaustType: spec.defaultExhaust,
    headerType: spec.defaultHeader,
    exhaustValve: spec.defaultExhaust === 'stock_touring' ? 0.35 : 0.92,
    mufflerLevel:
      spec.defaultExhaust === 'straight_pipe' || spec.defaultExhaust === 'open_stubs'
        ? 0.05
        : spec.defaultExhaust === 'titanium_race' || spec.defaultExhaust === 'expansion_chamber'
          ? 0.25
          : spec.defaultExhaust === 'chambered_muscle'
            ? 0.42
            : 0.52,
    overrunPopLevel: spec.acoustics.overrunPopDefault,
    intakeType: spec.defaultIntake,
    turboEnabled: spec.defaultTurbo?.enabled ?? false,
    turboSize: spec.defaultTurbo?.size ?? 0.55,
    targetBoostBar: spec.defaultTurbo?.targetBoostBar ?? 1.0,
    bovType: spec.defaultTurbo?.bovType ?? 'atmospheric',
    superchargerEnabled: spec.defaultSupercharger?.enabled ?? false,
    superchargerType: spec.defaultSupercharger?.type ?? 'twin_screw',
    pulleyRatio: spec.defaultSupercharger?.pulleyRatio ?? 2.6,
    superchargerWhine: spec.defaultSupercharger?.whineLevel ?? 0.6,
    idleRpm: spec.idleRpm,
    revLimiterRpm: spec.redlineRpm,
    revLimiterType: spec.defaultRevLimiterType,
    displacementScale: 1.0,
    inertiaScale: 1.0,
    jakeBrakeEnabled: Boolean(spec.isDiesel),
  };
}
