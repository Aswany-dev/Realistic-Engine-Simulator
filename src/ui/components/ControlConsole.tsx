import React, { useState } from 'react';
import type { EngineSpec, SimulationState } from '../../types/engine';

interface ControlConsoleProps {
  spec: EngineSpec;
  state: SimulationState;
  onToggleIgnition: () => void;
  onColdStart: () => void;
  onShiftUp: () => void;
  onShiftDown: () => void;
  onToggleAutoTrans: () => void;
  onToggleTC: () => void;
  onToggleAutoDrive: () => void;
  onStopSim: () => void;
  onGuiThrottle: (v: number) => void;
  onGuiBrake: (v: number) => void;
  onGuiRevBlip: (active: boolean) => void;
}

export const ControlConsole: React.FC<ControlConsoleProps> = ({
  spec,
  state,
  onToggleIgnition,
  onColdStart,
  onShiftUp,
  onShiftDown,
  onToggleAutoTrans,
  onToggleTC,
  onToggleAutoDrive,
  onStopSim,
  onGuiThrottle,
  onGuiBrake,
  onGuiRevBlip,
}) => {
  const [throttleDown, setThrottleDown] = useState(false);
  const [brakeDown, setBrakeDown] = useState(false);
  const [blipDown, setBlipDown] = useState(false);

  const isRunning = state.ignitionState === 'RUNNING';
  const isCranking = state.ignitionState === 'CRANKING';

  return (
    <section className="panel console-panel" aria-label="Engine controls">
      <div className="console-row">
        <button
          id="btn-ignition"
          type="button"
          className={`console-btn ${isRunning ? 'running' : isCranking ? 'amber-on' : 'primary'}`}
          onClick={onToggleIgnition}
        >
          <span>{isRunning ? 'Engine Running' : isCranking ? 'Cranking...' : 'Start Ignition'}</span>
          <span className="keycap">E</span>
        </button>

        <button
          id="btn-cold-start"
          type="button"
          className={`console-btn ${state.coldStartStage === 'PRIME' || state.coldStartStage === 'CRANKING' || state.coldStartStage === 'CATCH_FLARE' ? 'amber-on' : ''}`}
          onClick={onColdStart}
          title="Reset to 20°C and replay full cold start crank + bark flare (C)"
        >
          <span>Cold Start</span>
          <span className="keycap">C</span>
        </button>

        <button
          id="btn-shift-down"
          type="button"
          className="console-btn"
          onClick={onShiftDown}
          disabled={Boolean(spec.isAircraft)}
        >
          <span>Gear Down</span>
          <span className="keycap">Z</span>
        </button>

        <button
          id="btn-shift-up"
          type="button"
          className="console-btn"
          onClick={onShiftUp}
          disabled={Boolean(spec.isAircraft)}
        >
          <span>Gear Up</span>
          <span className="keycap">X</span>
        </button>

        <div className="console-btn-group">
          <button
            id="btn-auto-trans"
            type="button"
            className={`console-btn ${state.autoTransmission ? 'toggle-on' : ''}`}
            onClick={onToggleAutoTrans}
            title="Toggle Automatic / Manual Transmission (G)"
          >
            <span>{state.autoTransmission ? 'AUTO' : 'MAN'}</span>
            <span className="keycap">G</span>
          </button>

          <button
            id="btn-traction-control"
            type="button"
            className={`console-btn ${state.tractionControl ? 'toggle-on' : ''}`}
            onClick={onToggleTC}
            title="Toggle Traction Control (T)"
          >
            <span>TC</span>
            <span className="keycap">T</span>
          </button>

          <button
            id="btn-auto-drive"
            type="button"
            className={`console-btn ${state.autoDrive ? 'amber-on' : ''}`}
            onClick={onToggleAutoDrive}
            title="Toggle Automated Dyno Drive Cycle (A)"
          >
            <span>DRIVE</span>
            <span className="keycap">A</span>
          </button>

          <button
            id="btn-stop"
            type="button"
            className="console-btn danger"
            onClick={onStopSim}
            title="Stop / Kill Engine (Q)"
          >
            <span>STOP</span>
            <span className="keycap">Q</span>
          </button>
        </div>
      </div>

      <div className="pedal-row">
        <button
          id="btn-brake-pedal"
          type="button"
          className={`pedal-btn brake ${brakeDown || state.brake > 0.08 ? 'active' : ''}`}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            setBrakeDown(true);
            onGuiBrake(1);
          }}
          onPointerUp={() => {
            setBrakeDown(false);
            onGuiBrake(0);
          }}
          onPointerCancel={() => {
            setBrakeDown(false);
            onGuiBrake(0);
          }}
        >
          <span className="pedal-title">Brake / Load</span>
          <span className="pedal-hint">Hold S / Arrow Down</span>
        </button>

        <button
          id="btn-rev-blip"
          type="button"
          className={`pedal-btn blip ${blipDown || state.revBlipActive ? 'active' : ''}`}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            setBlipDown(true);
            onGuiRevBlip(true);
          }}
          onPointerUp={() => {
            setBlipDown(false);
            onGuiRevBlip(false);
          }}
          onPointerCancel={() => {
            setBlipDown(false);
            onGuiRevBlip(false);
          }}
        >
          <span className="pedal-title">Rev Blip</span>
          <span className="pedal-hint">Hold Space</span>
        </button>

        <button
          id="btn-throttle-pedal"
          type="button"
          className={`pedal-btn throttle ${throttleDown || state.throttle > 0.08 ? 'active' : ''}`}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            setThrottleDown(true);
            onGuiThrottle(1);
          }}
          onPointerUp={() => {
            setThrottleDown(false);
            onGuiThrottle(0);
          }}
          onPointerCancel={() => {
            setThrottleDown(false);
            onGuiThrottle(0);
          }}
        >
          <span className="pedal-title">Throttle</span>
          <span className="pedal-hint">Hold W / Arrow Up</span>
        </button>
      </div>
    </section>
  );
};
