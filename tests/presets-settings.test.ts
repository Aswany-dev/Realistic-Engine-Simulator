import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { BUILT_IN_PRESETS, PresetManager, validatePreset } from '../src/presets/PresetManager';
import { DEFAULT_SETTINGS, SettingsManager } from '../src/settings/SettingsManager';

describe('Presets & Settings', () => {
  it('validates all committed example JSON files inside presets/', () => {
    const files = [
      'muscle-v8-chambered.json',
      'flatplane-v8-track.json',
      'rally-i5-antilag.json',
      'boxer4-uel-rumble.json',
      'rotary-13b-bridgeport.json',
      'gp-v10-monaco.json',
      'semi-diesel-jakebrake.json',
    ];
    for (const file of files) {
      const raw = readFileSync(resolve(process.cwd(), 'presets', file), 'utf8');
      const parsed = validatePreset(JSON.parse(raw));
      expect(parsed, `Invalid preset JSON: ${file}`).not.toBeNull();
    }
  });

  it('round-trips built-in preset JSON export cleanly', () => {
    const pm = new PresetManager();
    for (const preset of BUILT_IN_PRESETS) {
      const json = pm.exportPresetJson(preset);
      const reparsed = validatePreset(JSON.parse(json));
      expect(reparsed).not.toBeNull();
      expect(reparsed?.engineId).toBe(preset.engineId);
      expect(reparsed?.name).toBe(preset.name);
    }
  });

  it('provides sane default app settings in node environment', () => {
    const sm = new SettingsManager();
    const loaded = sm.load();
    expect(loaded).toEqual(DEFAULT_SETTINGS);
  });
});
