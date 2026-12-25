import { describe, it, expect } from 'vitest';
import { ENGINE_LIBRARY, createDefaultTuning, getEngineById } from '../src/config';

describe('Engine Library Configuration', () => {
  it('contains all 20 distinct engine architectures', () => {
    expect(ENGINE_LIBRARY.length).toBe(20);
    const ids = new Set(ENGINE_LIBRARY.map((e) => e.id));
    expect(ids.size).toBe(20);
  });

  it('has valid firing angles inside [0, cycleDeg) and valid metadata for every engine', () => {
    for (const eng of ENGINE_LIBRARY) {
      expect(eng.name.length).toBeGreaterThan(2);
      expect(eng.firingEvents.length).toBeGreaterThanOrEqual(1);
      expect(eng.displacementL).toBeGreaterThan(0);
      expect(eng.idleRpm).toBeGreaterThan(200);
      expect(eng.redlineRpm).toBeGreaterThan(eng.idleRpm);
      expect(eng.maxRpm).toBeGreaterThanOrEqual(eng.redlineRpm);
      expect(eng.torqueCurve.length).toBeGreaterThanOrEqual(4);
      expect(eng.gearRatios.length).toBeGreaterThanOrEqual(1);

      for (const ev of eng.firingEvents) {
        expect(ev.angleDeg).toBeGreaterThanOrEqual(0);
        expect(ev.angleDeg).toBeLessThan(eng.cycleDeg);
        expect(ev.bank === 0 || ev.bank === 1).toBe(true);
        expect(ev.runnerLengthM).toBeGreaterThan(0.1);
        expect(ev.volumeScale).toBeGreaterThan(0);
      }

      const defaultTuning = createDefaultTuning(eng);
      expect(defaultTuning.idleRpm).toBe(eng.idleRpm);
      expect(defaultTuning.revLimiterRpm).toBe(eng.redlineRpm);
    }
  });

  it('models true cross-plane vs flat-plane V8 bank firing asymmetry', () => {
    const cross = getEngineById('muscle-v8-crossplane');
    const flat = getEngineById('flat-plane-v8');

    const bankIntervals = (eng: typeof cross, bank: 0 | 1): number[] => {
      const angles = eng.firingEvents
        .filter((e) => e.bank === bank)
        .map((e) => e.angleDeg)
        .sort((a, b) => a - b);
      const gaps: number[] = [];
      for (let i = 0; i < angles.length; i++) {
        const next = i === angles.length - 1 ? angles[0] + eng.cycleDeg : angles[i + 1];
        gaps.push(next - angles[i]);
      }
      return gaps;
    };

    const crossL = bankIntervals(cross, 0);
    const flatL = bankIntervals(flat, 0);

    // Flat-plane V8 bank fires strictly evenly every 180°
    expect(flatL).toEqual([180, 180, 180, 180]);
    // Cross-plane V8 bank fires unevenly (90 / 180 / 270 / 180)
    expect(new Set(crossL).size).toBeGreaterThan(1);
    expect(Math.max(...crossL)).toBe(270);
    expect(Math.min(...crossL)).toBe(90);
  });

  it('uses genuine 315°/405° split for Cruiser V-twin and 360° cycle for two-strokes', () => {
    const vtwin = getEngineById('cruiser-v-twin');
    expect(vtwin.firingEvents.map((e) => e.angleDeg)).toEqual([0, 315]);

    const dirt2t = getEngineById('two-stroke-dirt-bike');
    expect(dirt2t.cycleDeg).toBe(360);

    const triple2t = getEngineById('two-stroke-500-triple');
    expect(triple2t.cycleDeg).toBe(360);
    expect(triple2t.firingEvents.length).toBe(3);
  });
});
