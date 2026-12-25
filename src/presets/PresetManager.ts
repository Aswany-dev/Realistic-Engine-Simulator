import type { EngineTuning, PresetData } from '../types/engine';
import { createDefaultTuning, getEngineById } from '../config';

const STORAGE_KEY = 'res.customPresets.v1';

function buildPreset(
  id: string,
  name: string,
  description: string,
  engineId: string,
  overrides: Partial<EngineTuning>
): PresetData {
  const spec = getEngineById(engineId);
  return {
    id,
    name,
    description,
    engineId,
    tuning: { ...createDefaultTuning(spec), ...overrides },
    builtIn: true,
    createdAt: '2026-12-25T00:00:00.000Z',
  };
}

export const BUILT_IN_PRESETS: PresetData[] = [
  buildPreset(
    'muscle-v8-chambered',
    'Muscle V8 Chambered',
    'Classic long-tube headers with deep chambered mufflers and rich overrun burbles.',
    'muscle-v8-crossplane',
    {
      exhaustType: 'chambered_muscle',
      headerType: 'long_tube',
      exhaustValve: 0.94,
      mufflerLevel: 0.44,
      overrunPopLevel: 0.72,
      idleRpm: 690,
      revLimiterType: 'ignition_cut',
    }
  ),
  buildPreset(
    'flatplane-v8-track',
    'Flat-plane V8 Track',
    'Open titanium race exhaust, equal-length headers, ITBs, and rapid bounce limiter.',
    'flat-plane-v8',
    {
      exhaustType: 'titanium_race',
      headerType: 'inconel_f1',
      exhaustValve: 1.0,
      mufflerLevel: 0.14,
      intakeType: 'itb_trumpets',
      overrunPopLevel: 0.58,
      revLimiterRpm: 9200,
      revLimiterType: 'race_bounce',
    }
  ),
  buildPreset(
    'rally-i5-antilag',
    'Rally I5 Anti-Lag',
    'High-boost Group B inline-5 straight pipe with aggressive overrun detonations and surge flutter.',
    'rally-inline-5',
    {
      exhaustType: 'straight_pipe',
      headerType: 'equal_length',
      exhaustValve: 1.0,
      mufflerLevel: 0.05,
      overrunPopLevel: 1.15,
      turboEnabled: true,
      turboSize: 0.64,
      targetBoostBar: 1.9,
      bovType: 'flutter_surge',
    }
  ),
  buildPreset(
    'boxer4-uel-rumble',
    'Boxer-4 UEL Rumble',
    'Maximum unequal-length runner asymmetry paired with a sport cat-back and atmospheric BOV.',
    'boxer-four-turbo',
    {
      exhaustType: 'sport_catback',
      headerType: 'unequal_length',
      exhaustValve: 0.96,
      mufflerLevel: 0.30,
      overrunPopLevel: 0.78,
      turboEnabled: true,
      targetBoostBar: 1.4,
      bovType: 'atmospheric',
    }
  ),
  buildPreset(
    'rotary-13b-bridgeport',
    '13B Bridgeport',
    'Lumpy peripheral-overlap twin-rotor with straight-pipe resonance and crisp lift-off pops.',
    'twin-rotor-rotary',
    {
      exhaustType: 'straight_pipe',
      headerType: 'equal_length',
      exhaustValve: 1.0,
      mufflerLevel: 0.08,
      overrunPopLevel: 1.05,
      idleRpm: 1220,
      revLimiterRpm: 9400,
      revLimiterType: 'ignition_cut',
    }
  ),
  buildPreset(
    'gp-v10-monaco',
    'GP V10 Monaco Spec',
    '19,000 RPM short Inconel headers, velocity stacks, and featherweight race inertia.',
    'grand-prix-v10',
    {
      exhaustType: 'straight_pipe',
      headerType: 'inconel_f1',
      exhaustValve: 1.0,
      mufflerLevel: 0.02,
      intakeType: 'velocity_stacks',
      revLimiterRpm: 19200,
      revLimiterType: 'race_bounce',
      inertiaScale: 0.85,
    }
  ),
  buildPreset(
    'semi-diesel-jakebrake',
    'Semi-Diesel Jake Brake',
    'Heavy 14.8L twin-stack VGT turbo diesel with high-boost pull and Jake brake engaged.',
    'semi-truck-diesel',
    {
      exhaustType: 'diesel_stack',
      headerType: 'cast_manifold',
      exhaustValve: 1.0,
      mufflerLevel: 0.22,
      turboEnabled: true,
      turboSize: 0.88,
      targetBoostBar: 2.5,
      jakeBrakeEnabled: true,
    }
  ),
];

export function validatePreset(data: unknown): PresetData | null {
  if (!data || typeof data !== 'object') return null;
  const obj = data as Partial<PresetData>;
  if (typeof obj.name !== 'string' || !obj.name.trim()) return null;
  if (typeof obj.engineId !== 'string' || !obj.engineId.trim()) return null;
  if (!obj.tuning || typeof obj.tuning !== 'object') return null;

  const spec = getEngineById(obj.engineId);
  const baseTuning = createDefaultTuning(spec);
  return {
    id: typeof obj.id === 'string' && obj.id ? obj.id : `preset-${Date.now()}`,
    name: obj.name.trim().slice(0, 64),
    description: typeof obj.description === 'string' ? obj.description.slice(0, 200) : '',
    engineId: spec.id,
    tuning: { ...baseTuning, ...obj.tuning },
    builtIn: false,
    createdAt: typeof obj.createdAt === 'string' ? obj.createdAt : new Date().toISOString(),
  };
}

export class PresetManager {
  loadCustomPresets(): PresetData[] {
    if (typeof localStorage === 'undefined') return [];
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.map(validatePreset).filter((p): p is PresetData => p !== null);
    } catch {
      return [];
    }
  }

  saveCustomPresets(presets: PresetData[]): void {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(presets));
    } catch {
      // Ignore storage quota errors
    }
  }

  getAllPresets(): PresetData[] {
    return [...BUILT_IN_PRESETS, ...this.loadCustomPresets()];
  }

  addPreset(name: string, description: string, engineId: string, tuning: EngineTuning): PresetData {
    const preset: PresetData = {
      id: `custom-${Date.now()}`,
      name: name.trim().slice(0, 64) || 'Custom Tune',
      description: description.trim().slice(0, 200),
      engineId,
      tuning: { ...tuning },
      builtIn: false,
      createdAt: new Date().toISOString(),
    };
    const next = [preset, ...this.loadCustomPresets()];
    this.saveCustomPresets(next);
    return preset;
  }

  deletePreset(id: string): void {
    const next = this.loadCustomPresets().filter((p) => p.id !== id);
    this.saveCustomPresets(next);
  }

  exportPresetJson(preset: PresetData): string {
    return JSON.stringify(
      {
        id: preset.id,
        name: preset.name,
        description: preset.description,
        engineId: preset.engineId,
        tuning: preset.tuning,
        createdAt: preset.createdAt,
      },
      null,
      2
    );
  }

  importPresetJson(raw: string): PresetData {
    const parsed = JSON.parse(raw);
    const valid = validatePreset(parsed);
    if (!valid) {
      throw new Error('Invalid preset JSON schema.');
    }
    const next = [valid, ...this.loadCustomPresets()];
    this.saveCustomPresets(next);
    return valid;
  }
}
