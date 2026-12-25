import { describe, it, expect } from 'vitest';
import { createDefaultTuning, getEngineById } from '../src/config';
import { computeBankRunnerDelayMs, computeExhaustParams, computeExhaustResponseDb } from '../src/exhaust/ExhaustModel';

describe('Exhaust & Header Acoustic Model', () => {
  it('computes measurable unequal-length bank propagation delay on Boxer-4 UEL vs EL headers', () => {
    const boxer = getEngineById('boxer-four-turbo');
    const uelTuning = { ...createDefaultTuning(boxer), headerType: 'unequal_length' as const };
    const elTuning = { ...createDefaultTuning(boxer), headerType: 'equal_length' as const };

    const uelDelay = computeBankRunnerDelayMs(boxer, uelTuning, 480);
    const elDelay = computeBankRunnerDelayMs(boxer, elTuning, 480);

    expect(uelDelay.deltaMs).toBeGreaterThan(1.0);
    expect(elDelay.deltaMs).toBeLessThan(0.05);
  });

  it('clamps waveguide feedback strictly below oscillation threshold and lifts low-pass cutoff for straight pipe', () => {
    const v8 = getEngineById('muscle-v8-crossplane');
    const stock = computeExhaustParams(v8, {
      ...createDefaultTuning(v8),
      exhaustType: 'stock_touring',
      exhaustValve: 0.2,
      mufflerLevel: 0.9,
    });
    const straight = computeExhaustParams(v8, {
      ...createDefaultTuning(v8),
      exhaustType: 'straight_pipe',
      exhaustValve: 1.0,
      mufflerLevel: 0.0,
    });

    expect(stock.waveguideFeedback).toBeLessThanOrEqual(0.84);
    expect(straight.waveguideFeedback).toBeLessThanOrEqual(0.84);
    expect(straight.lowpassCutoffHz).toBeGreaterThan(stock.lowpassCutoffHz * 2.5);
  });

  it('generates bounded frequency response curves across 30 Hz .. 12 kHz', () => {
    const gp = getEngineById('grand-prix-v10');
    const pts = computeExhaustResponseDb(gp, createDefaultTuning(gp), 64);
    expect(pts.length).toBe(64);
    for (const pt of pts) {
      expect(Number.isFinite(pt.db)).toBe(true);
      expect(pt.freqHz).toBeGreaterThanOrEqual(29);
      expect(pt.db).toBeGreaterThanOrEqual(-28);
      expect(pt.db).toBeLessThanOrEqual(12);
    }
  });
});
