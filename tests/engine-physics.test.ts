import { describe, it, expect } from 'vitest';
import { createDefaultTuning, getEngineById } from '../src/config';
import { EnginePhysics } from '../src/physics/EnginePhysics';

describe('Engine Physics & Transmission Simulation', () => {
  it('transitions smoothly from OFF -> CRANKING -> RUNNING with cold-start warmup', () => {
    const spec = getEngineById('muscle-v8-crossplane');
    const tuning = createDefaultTuning(spec);
    const physics = new EnginePhysics();
    const state = physics.createInitialState(spec, tuning);

    expect(state.ignitionState).toBe('OFF');
    physics.toggleIgnition(spec, state);
    expect(state.ignitionState).toBe('CRANKING');

    for (let i = 0; i < 120; i++) {
      physics.step(spec, tuning, state, 0, 0, false, 0.02);
    }

    expect(state.ignitionState).toBe('RUNNING');
    expect(state.rpm).toBeGreaterThan(spec.idleRpm * 0.8);
    expect(state.oilPressureBar).toBeGreaterThan(0.8);
    expect(state.engineTempC).toBeGreaterThan(24);
  });

  it('reaches rev limiter under sustained WOT in neutral without runaway RPM', () => {
    const spec = getEngineById('flat-plane-v8');
    const tuning = createDefaultTuning(spec);
    const physics = new EnginePhysics();
    const state = physics.createInitialState(spec, tuning);
    state.ignitionState = 'RUNNING';
    state.rpm = spec.idleRpm;

    let hitLimiter = false;
    for (let i = 0; i < 200; i++) {
      physics.step(spec, tuning, state, 1, 0, false, 0.02);
      if (state.revLimiterActive) hitLimiter = true;
    }

    expect(hitLimiter).toBe(true);
    expect(state.rpm).toBeLessThanOrEqual(spec.maxRpm * 1.02);
  });

  it('builds positive turbo boost under throttle and triggers BOV on sharp lift-off', () => {
    const spec = getEngineById('turbo-inline-6');
    const tuning = createDefaultTuning(spec);
    const physics = new EnginePhysics();
    const state = physics.createInitialState(spec, tuning);
    state.ignitionState = 'RUNNING';
    state.gear = 3;
    state.speedKmh = 95;
    state.rpm = 4600;

    for (let i = 0; i < 120; i++) {
      physics.step(spec, tuning, state, 1, 0, false, 0.02);
    }
    expect(state.boostBar).toBeGreaterThan(0.5);

    // Sharp lift-off should trigger blow-off / flutter event
    physics.step(spec, tuning, state, 0, 0, false, 0.02);
    expect(state.bovEvent).toBeGreaterThan(0.2);
  });

  it('activates Diesel Jake Brake during high-RPM zero-throttle coasting', () => {
    const spec = getEngineById('semi-truck-diesel');
    const tuning = createDefaultTuning(spec);
    const physics = new EnginePhysics();
    const state = physics.createInitialState(spec, tuning);
    state.ignitionState = 'RUNNING';
    state.gear = 5;
    state.speedKmh = 52;
    state.rpm = 1850;
    state.throttle = 0;

    physics.step(spec, tuning, state, 0, 0, false, 0.02);
    expect(state.jakeBrakeActive).toBe(true);
  });

  it('progresses through gears under Auto-Drive mode', () => {
    const spec = getEngineById('hot-hatch-inline-4');
    const tuning = createDefaultTuning(spec);
    const physics = new EnginePhysics();
    const state = physics.createInitialState(spec, tuning);
    state.ignitionState = 'RUNNING';
    state.rpm = spec.idleRpm;
    state.autoDrive = true;

    let maxGear = 0;
    let maxSpeed = 0;
    for (let i = 0; i < 650; i++) {
      physics.step(spec, tuning, state, 0, 0, false, 0.02);
      if (state.gear > maxGear) maxGear = state.gear;
      if (state.speedKmh > maxSpeed) maxSpeed = state.speedKmh;
    }

    expect(maxGear).toBeGreaterThanOrEqual(2);
    expect(maxSpeed).toBeGreaterThan(60);
  });
});
