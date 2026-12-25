import type { EngineSpec, EngineTuning, SimulationState } from '../types/engine';
import { AudioEngine } from '../audio/AudioEngine';
import { EnginePhysics } from '../physics/EnginePhysics';
import { InputController } from '../input/InputController';

/**
 * Coordinates the 60 Hz requestAnimationFrame loop bridging InputController,
 * EnginePhysics, AudioEngine, and UI telemetry subscribers.
 */
export class SimulationLoop {
  readonly physics = new EnginePhysics();
  readonly audio = new AudioEngine();
  readonly input: InputController;

  private spec: EngineSpec;
  private tuning: EngineTuning;
  private state: SimulationState;
  private rafId: number | null = null;
  private lastTs = 0;
  private uiAccumS = 0;
  private onUiTick: (state: SimulationState) => void;

  constructor(
    spec: EngineSpec,
    tuning: EngineTuning,
    onUiTick: (state: SimulationState) => void
  ) {
    this.spec = spec;
    this.tuning = tuning;
    this.state = this.physics.createInitialState(spec, tuning);
    this.onUiTick = onUiTick;

    this.input = new InputController({
      onShiftUp: () => this.shiftUp(),
      onShiftDown: () => this.shiftDown(),
      onToggleIgnition: () => {
        void this.toggleIgnition();
      },
      onColdStart: () => {
        void this.triggerColdStart();
      },
      onToggleAutoTrans: () => this.toggleAutoTransmission(),
      onToggleTractionControl: () => this.toggleTractionControl(),
      onToggleAutoDrive: () => this.toggleAutoDrive(),
      onQuitStop: () => this.stopSimulation(),
      onUserGesture: () => {
        void this.audio.ensureInitialized(this.spec, this.tuning);
      },
    });
  }

  getState(): SimulationState {
    return this.state;
  }

  getSpec(): EngineSpec {
    return this.spec;
  }

  getTuning(): EngineTuning {
    return this.tuning;
  }

  start(): void {
    if (this.rafId !== null) return;
    this.input.attach();
    this.lastTs = performance.now();
    const tick = (now: number): void => {
      const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTs) / 1000));
      this.lastTs = now;

      const { throttle, brake, revBlip } = this.input.getInputs();
      this.physics.step(this.spec, this.tuning, this.state, throttle, brake, revBlip, dt);
      this.audio.pushSimulationState(this.state);

      this.uiAccumS += dt;
      if (this.uiAccumS >= 0.032) {
        this.uiAccumS = 0;
        this.onUiTick({ ...this.state });
      }

      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  stop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.input.detach();
  }

  dispose(): void {
    this.stop();
    this.audio.dispose();
  }

  async selectEngine(spec: EngineSpec, tuning: EngineTuning, keepRunning: boolean): Promise<void> {
    const wasRunning = this.state.ignitionState === 'RUNNING';
    this.spec = spec;
    this.tuning = { ...tuning };
    this.state = this.physics.createInitialState(spec, this.tuning);
    if (keepRunning && wasRunning) {
      this.state.ignitionState = 'RUNNING';
      this.state.rpm = this.tuning.idleRpm;
      this.state.engineTempC = spec.operatingTempC * 0.72;
      this.state.warmupFactor = 0.7;
      this.state.coldStartStage = 'WARM';
    }
    this.audio.reconfigureEngine(this.spec, this.tuning, true);
    this.onUiTick({ ...this.state });
  }

  updateTuning(tuning: EngineTuning): void {
    this.tuning = { ...tuning };
    this.state.targetIdleRpm = tuning.idleRpm;
    this.audio.reconfigureEngine(this.spec, this.tuning, false);
    this.onUiTick({ ...this.state });
  }

  async toggleIgnition(): Promise<void> {
    await this.audio.ensureInitialized(this.spec, this.tuning);
    this.audio.reconfigureEngine(this.spec, this.tuning, false);
    this.physics.toggleIgnition(this.spec, this.state);
    this.onUiTick({ ...this.state });
  }

  async triggerColdStart(): Promise<void> {
    await this.audio.ensureInitialized(this.spec, this.tuning);
    this.audio.reconfigureEngine(this.spec, this.tuning, true);
    this.physics.triggerColdStart(this.spec, this.state);
    this.onUiTick({ ...this.state });
  }

  stopSimulation(): void {
    this.physics.killEngine(this.state);
    this.onUiTick({ ...this.state });
  }

  shiftUp(): void {
    const d = this.physics.transmission.shiftUp(this.spec, this.state);
    if (d.didShift) {
      this.state.gear = d.gear;
      this.state.shiftCutTimerS = d.upshift ? 0.08 : 0;
      if (d.upshift && this.tuning.turboEnabled && this.state.boostBar > 0.2) {
        this.state.bovEvent = Math.max(this.state.bovEvent, 0.72);
      }
      this.onUiTick({ ...this.state });
    }
  }

  shiftDown(): void {
    const d = this.physics.transmission.shiftDown(this.spec, this.state);
    if (d.didShift) {
      this.state.gear = d.gear;
      if (d.downshift && d.blipRpm > this.state.rpm && this.state.ignitionState === 'RUNNING') {
        this.state.rpm = d.blipRpm;
      }
      this.onUiTick({ ...this.state });
    }
  }

  toggleAutoTransmission(): void {
    this.state.autoTransmission = !this.state.autoTransmission;
    this.onUiTick({ ...this.state });
  }

  toggleTractionControl(): void {
    this.state.tractionControl = !this.state.tractionControl;
    this.onUiTick({ ...this.state });
  }

  async toggleAutoDrive(): Promise<void> {
    await this.audio.ensureInitialized(this.spec, this.tuning);
    this.state.autoDrive = !this.state.autoDrive;
    if (this.state.autoDrive && this.state.ignitionState !== 'RUNNING') {
      this.state.ignitionState = 'CRANKING';
      this.state.crankTimerS = 0;
    }
    this.onUiTick({ ...this.state });
  }
}
