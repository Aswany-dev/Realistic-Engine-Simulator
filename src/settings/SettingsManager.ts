import type { AppSettings } from '../types/engine';

const STORAGE_KEY = 'res.settings.v1';

export const DEFAULT_SETTINGS: AppSettings = {
  masterVolume: 0.72,
  acousticEnvironment: 'dyno_cell',
  outputDeviceId: 'default',
  speedUnit: 'kmh',
  powerUnit: 'hp',
  dspSampleMix: 0.0,
  autoCheckUpdates: true,
  lastUpdateCheckAt: null,
  postponedVersion: null,
};

export class SettingsManager {
  load(): AppSettings {
    if (typeof localStorage === 'undefined') return { ...DEFAULT_SETTINGS };
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { ...DEFAULT_SETTINGS };
      const parsed = JSON.parse(raw) as Partial<AppSettings>;
      return {
        masterVolume:
          typeof parsed.masterVolume === 'number'
            ? Math.max(0, Math.min(1, parsed.masterVolume))
            : DEFAULT_SETTINGS.masterVolume,
        acousticEnvironment: parsed.acousticEnvironment ?? DEFAULT_SETTINGS.acousticEnvironment,
        outputDeviceId:
          typeof parsed.outputDeviceId === 'string' ? parsed.outputDeviceId : DEFAULT_SETTINGS.outputDeviceId,
        speedUnit: parsed.speedUnit === 'mph' ? 'mph' : 'kmh',
        powerUnit: parsed.powerUnit === 'kw' ? 'kw' : 'hp',
        dspSampleMix:
          typeof parsed.dspSampleMix === 'number'
            ? Math.max(0, Math.min(1, parsed.dspSampleMix))
            : DEFAULT_SETTINGS.dspSampleMix,
        autoCheckUpdates:
          typeof parsed.autoCheckUpdates === 'boolean'
            ? parsed.autoCheckUpdates
            : DEFAULT_SETTINGS.autoCheckUpdates,
        lastUpdateCheckAt:
          typeof parsed.lastUpdateCheckAt === 'string' ? parsed.lastUpdateCheckAt : null,
        postponedVersion:
          typeof parsed.postponedVersion === 'string' ? parsed.postponedVersion : null,
      };
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  }

  save(settings: AppSettings): void {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // Ignore storage quota errors
    }
  }
}
