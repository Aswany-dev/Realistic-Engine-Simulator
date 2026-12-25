import React, { useMemo } from 'react';
import type { EngineSpec, EngineTuning } from '../../types/engine';
import { computeBankRunnerDelayMs, computeExhaustResponseDb } from '../../exhaust/ExhaustModel';

interface SoundCustomizationViewProps {
  spec: EngineSpec;
  tuning: EngineTuning;
  onUpdateTuning: (next: EngineTuning) => void;
  onResetDefaults: () => void;
}

export const SoundCustomizationView: React.FC<SoundCustomizationViewProps> = ({
  spec,
  tuning,
  onUpdateTuning,
  onResetDefaults,
}) => {
  const set = <K extends keyof EngineTuning>(key: K, value: EngineTuning[K]): void => {
    onUpdateTuning({ ...tuning, [key]: value });
  };

  const runnerDelays = useMemo(() => computeBankRunnerDelayMs(spec, tuning, 480), [spec, tuning]);
  const response = useMemo(() => computeExhaustResponseDb(spec, tuning, 48), [spec, tuning]);

  const svgPoints = useMemo(() => {
    const w = 440;
    const h = 110;
    return response
      .map((pt, i) => {
        const x = (i / (response.length - 1)) * w;
        const y = h - ((pt.db + 28) / 40) * h;
        return `${x.toFixed(1)},${Math.max(4, Math.min(h - 4, y)).toFixed(1)}`;
      })
      .join(' ');
  }, [response]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <section className="panel" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h2 className="panel-title" style={{ fontSize: 18, color: 'var(--text-primary)' }}>
            Live Acoustic Tuning — {spec.name}
          </h2>
          <span className="panel-meta">
            Every parameter updates the physical exhaust waveguide, runner propagation delay, induction filters, and physics torque curve in real time.
          </span>
        </div>
        <button id="btn-reset-tuning" type="button" className="btn-small" onClick={onResetDefaults}>
          Reset Engine Stock Defaults
        </button>
      </section>

      <div className="tuning-layout">
        {/* Exhaust & Headers */}
        <section className="panel tuning-section-grid">
          <div className="panel-header">
            <h3 className="panel-title">Exhaust System &amp; Headers</h3>
            <span className="panel-meta">
              Bank Δt: {runnerDelays.deltaMs.toFixed(2)} ms
            </span>
          </div>

          <div className="field-row">
            <label className="field-label-line" htmlFor="sel-exhaust-type">
              <span>Exhaust Configuration</span>
              <span className="field-value">{tuning.exhaustType.replace('_', ' ')}</span>
            </label>
            <select
              id="sel-exhaust-type"
              className="field-select"
              value={tuning.exhaustType}
              onChange={(e) => set('exhaustType', e.target.value as EngineTuning['exhaustType'])}
            >
              <option value="stock_touring">Stock Touring Muffler</option>
              <option value="sport_catback">Sport Valved Cat-Back</option>
              <option value="chambered_muscle">Chambered Muscle Duals</option>
              <option value="titanium_race">Titanium Race Exhaust</option>
              <option value="straight_pipe">Straight Pipe (Unmuffled)</option>
              <option value="expansion_chamber">2-Stroke Expansion Chamber</option>
              <option value="open_stubs">Aircraft Open Ejector Stubs</option>
              <option value="diesel_stack">Heavy Twin Diesel Stack</option>
            </select>
          </div>

          <div className="field-row">
            <label className="field-label-line" htmlFor="sel-header-type">
              <span>Header Geometry</span>
              <span className="field-value">{tuning.headerType.replace('_', ' ')}</span>
            </label>
            <select
              id="sel-header-type"
              className="field-select"
              value={tuning.headerType}
              onChange={(e) => set('headerType', e.target.value as EngineTuning['headerType'])}
            >
              <option value="cast_manifold">Cast Log Manifold</option>
              <option value="equal_length">Equal-Length Tubular</option>
              <option value="unequal_length">Unequal-Length (UEL Rumble)</option>
              <option value="tri_y">Tri-Y Scavenging Headers</option>
              <option value="long_tube">Long-Tube Collectors</option>
              <option value="inconel_f1">Thin-Wall Inconel F1</option>
              <option value="individual_stubs">Individual Short Stubs</option>
            </select>
          </div>

          <div className="field-row">
            <div className="field-label-line">
              <label htmlFor="rng-exhaust-valve">Active Exhaust Valve</label>
              <span className="field-value tabular">{Math.round(tuning.exhaustValve * 100)}%</span>
            </div>
            <input
              id="rng-exhaust-valve"
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={tuning.exhaustValve}
              onChange={(e) => set('exhaustValve', parseFloat(e.target.value))}
            />
          </div>

          <div className="field-row">
            <div className="field-label-line">
              <label htmlFor="rng-muffler">Muffler Baffling &amp; Resonance</label>
              <span className="field-value tabular">{Math.round(tuning.mufflerLevel * 100)}%</span>
            </div>
            <input
              id="rng-muffler"
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={tuning.mufflerLevel}
              onChange={(e) => set('mufflerLevel', parseFloat(e.target.value))}
            />
          </div>

          <div className="field-row">
            <div className="field-label-line">
              <label htmlFor="rng-overrun">Overrun Pops &amp; Anti-Lag Crackles</label>
              <span className="field-value tabular">{Math.round(tuning.overrunPopLevel * 100)}%</span>
            </div>
            <input
              id="rng-overrun"
              type="range"
              min={0}
              max={1.2}
              step={0.02}
              value={tuning.overrunPopLevel}
              onChange={(e) => set('overrunPopLevel', parseFloat(e.target.value))}
            />
          </div>

          <div style={{ background: '#0B0D10', borderRadius: 8, padding: 10, border: '1px solid var(--border-subtle)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)', marginBottom: 4 }}>
              <span>EXHAUST FILTER RESPONSE (30 Hz – 12 kHz)</span>
              <span>B0 {runnerDelays.bank0Ms.toFixed(2)}ms · B1 {runnerDelays.bank1Ms.toFixed(2)}ms</span>
            </div>
            <svg viewBox="0 0 440 110" width="100%" height="96" aria-label="Exhaust frequency response plot">
              <line x1="0" y1="33" x2="440" y2="33" stroke="rgba(255,255,255,0.06)" />
              <line x1="0" y1="68" x2="440" y2="68" stroke="rgba(255,255,255,0.06)" />
              <polyline fill="none" stroke="#F59E0B" strokeWidth="2.2" points={svgPoints} />
            </svg>
          </div>
        </section>

        {/* Intake & Forced Induction */}
        <section className="panel tuning-section-grid">
          <div className="panel-header">
            <h3 className="panel-title">Intake &amp; Forced Induction</h3>
            <span className="panel-meta">Live Boost + Whine</span>
          </div>

          <div className="field-row">
            <label className="field-label-line" htmlFor="sel-intake-type">
              <span>Intake Induction System</span>
              <span className="field-value">{tuning.intakeType.replace(/_/g, ' ')}</span>
            </label>
            <select
              id="sel-intake-type"
              className="field-select"
              value={tuning.intakeType}
              onChange={(e) => set('intakeType', e.target.value as EngineTuning['intakeType'])}
            >
              <option value="stock_airbox">Stock Enclosed Airbox</option>
              <option value="cold_air_cone">Open Cone Cold-Air Intake</option>
              <option value="itb_trumpets">Individual Throttle Bodies (ITB)</option>
              <option value="velocity_stacks">Carbon Velocity Stacks</option>
              <option value="compressor_plenum">Forced-Induction Plenum</option>
            </select>
          </div>

          <div className="toggle-line">
            <span>Turbocharger System</span>
            <button
              id="btn-toggle-turbo"
              type="button"
              className={`toggle-switch ${tuning.turboEnabled ? 'on' : ''}`}
              onClick={() => set('turboEnabled', !tuning.turboEnabled)}
            >
              {tuning.turboEnabled ? 'ENABLED' : 'OFF'}
            </button>
          </div>

          {tuning.turboEnabled && (
            <>
              <div className="field-row">
                <div className="field-label-line">
                  <label htmlFor="rng-turbo-size">Turbo Frame Size (Lag vs Top-End)</label>
                  <span className="field-value tabular">{Math.round(tuning.turboSize * 100)}%</span>
                </div>
                <input
                  id="rng-turbo-size"
                  type="range"
                  min={0.3}
                  max={1.0}
                  step={0.02}
                  value={tuning.turboSize}
                  onChange={(e) => set('turboSize', parseFloat(e.target.value))}
                />
              </div>

              <div className="field-row">
                <div className="field-label-line">
                  <label htmlFor="rng-turbo-boost">Target Peak Boost</label>
                  <span className="field-value tabular">{tuning.targetBoostBar.toFixed(2)} bar</span>
                </div>
                <input
                  id="rng-turbo-boost"
                  type="range"
                  min={0.4}
                  max={2.8}
                  step={0.05}
                  value={tuning.targetBoostBar}
                  onChange={(e) => set('targetBoostBar', parseFloat(e.target.value))}
                />
              </div>

              <div className="field-row">
                <label className="field-label-line" htmlFor="sel-bov-type">
                  <span>Blow-Off Valve / Surge Profile</span>
                </label>
                <select
                  id="sel-bov-type"
                  className="field-select"
                  value={tuning.bovType}
                  onChange={(e) => set('bovType', e.target.value as EngineTuning['bovType'])}
                >
                  <option value="recirc">Quiet Recirculating Valve</option>
                  <option value="atmospheric">Atmospheric Hiss BOV</option>
                  <option value="flutter_surge">Compressor Flutter / Stututu</option>
                </select>
              </div>
            </>
          )}

          <div className="toggle-line">
            <span>Supercharger System</span>
            <button
              id="btn-toggle-sc"
              type="button"
              className={`toggle-switch ${tuning.superchargerEnabled ? 'on' : ''}`}
              onClick={() => set('superchargerEnabled', !tuning.superchargerEnabled)}
            >
              {tuning.superchargerEnabled ? 'ENABLED' : 'OFF'}
            </button>
          </div>

          {tuning.superchargerEnabled && (
            <>
              <div className="field-row">
                <label className="field-label-line" htmlFor="sel-sc-type">
                  <span>Compressor Type</span>
                </label>
                <select
                  id="sel-sc-type"
                  className="field-select"
                  value={tuning.superchargerType}
                  onChange={(e) => set('superchargerType', e.target.value as EngineTuning['superchargerType'])}
                >
                  <option value="roots">Roots Positive-Displacement (3-Lobe)</option>
                  <option value="twin_screw">Twin-Screw (4-Lobe)</option>
                  <option value="centrifugal">Centrifugal Belt-Driven</option>
                </select>
              </div>

              <div className="field-row">
                <div className="field-label-line">
                  <label htmlFor="rng-sc-pulley">Pulley Drive Ratio</label>
                  <span className="field-value tabular">{tuning.pulleyRatio.toFixed(2)}:1</span>
                </div>
                <input
                  id="rng-sc-pulley"
                  type="range"
                  min={1.6}
                  max={6.5}
                  step={0.05}
                  value={tuning.pulleyRatio}
                  onChange={(e) => set('pulleyRatio', parseFloat(e.target.value))}
                />
              </div>

              <div className="field-row">
                <div className="field-label-line">
                  <label htmlFor="rng-sc-whine">Gear-Mesh Whine Level</label>
                  <span className="field-value tabular">{Math.round(tuning.superchargerWhine * 100)}%</span>
                </div>
                <input
                  id="rng-sc-whine"
                  type="range"
                  min={0}
                  max={1.2}
                  step={0.02}
                  value={tuning.superchargerWhine}
                  onChange={(e) => set('superchargerWhine', parseFloat(e.target.value))}
                />
              </div>
            </>
          )}
        </section>

        {/* Mechanical, Idle & Rev Limiter */}
        <section className="panel tuning-section-grid" style={{ gridColumn: '1 / -1' }}>
          <div className="panel-header">
            <h3 className="panel-title">Bottom End, Idle &amp; Rev Limiter</h3>
            <span className="panel-meta">
              Effective Displacement: {(spec.displacementL * tuning.displacementScale).toFixed(2)} L
            </span>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14 }}>
            <div className="field-row">
              <div className="field-label-line">
                <label htmlFor="rng-idle-rpm">Target Idle RPM</label>
                <span className="field-value tabular">{Math.round(tuning.idleRpm)} RPM</span>
              </div>
              <input
                id="rng-idle-rpm"
                type="range"
                min={Math.max(450, Math.round(spec.idleRpm * 0.65))}
                max={Math.min(Math.round(spec.redlineRpm * 0.45), Math.round(spec.idleRpm * 1.65))}
                step={20}
                value={tuning.idleRpm}
                onChange={(e) => set('idleRpm', parseFloat(e.target.value))}
              />
            </div>

            <div className="field-row">
              <div className="field-label-line">
                <label htmlFor="rng-rev-limiter">Rev Limiter RPM</label>
                <span className="field-value tabular">{Math.round(tuning.revLimiterRpm)} RPM</span>
              </div>
              <input
                id="rng-rev-limiter"
                type="range"
                min={Math.round(spec.redlineRpm * 0.72)}
                max={spec.maxRpm}
                step={50}
                value={tuning.revLimiterRpm}
                onChange={(e) => set('revLimiterRpm', parseFloat(e.target.value))}
              />
            </div>

            <div className="field-row">
              <label className="field-label-line" htmlFor="sel-limiter-type">
                <span>Rev Limiter Cut Style</span>
              </label>
              <select
                id="sel-limiter-type"
                className="field-select"
                value={tuning.revLimiterType}
                onChange={(e) => set('revLimiterType', e.target.value as EngineTuning['revLimiterType'])}
              >
                <option value="fuel_cut">Soft Fuel Cut</option>
                <option value="ignition_cut">Hard Ignition Cut (Pops)</option>
                <option value="race_bounce">Rapid Race Bounce</option>
              </select>
            </div>

            <div className="field-row">
              <div className="field-label-line">
                <label htmlFor="rng-disp-scale">Displacement Bore/Stroke Scale</label>
                <span className="field-value tabular">{Math.round(tuning.displacementScale * 100)}%</span>
              </div>
              <input
                id="rng-disp-scale"
                type="range"
                min={0.7}
                max={1.4}
                step={0.02}
                value={tuning.displacementScale}
                onChange={(e) => set('displacementScale', parseFloat(e.target.value))}
              />
            </div>

            <div className="field-row">
              <div className="field-label-line">
                <label htmlFor="rng-inertia-scale">Flywheel Inertia</label>
                <span className="field-value tabular">{Math.round(tuning.inertiaScale * 100)}%</span>
              </div>
              <input
                id="rng-inertia-scale"
                type="range"
                min={0.5}
                max={1.8}
                step={0.05}
                value={tuning.inertiaScale}
                onChange={(e) => set('inertiaScale', parseFloat(e.target.value))}
              />
            </div>

            {spec.isDiesel && (
              <div className="toggle-line" style={{ alignSelf: 'end' }}>
                <span>Diesel Jake Brake</span>
                <button
                  id="btn-toggle-jake"
                  type="button"
                  className={`toggle-switch ${tuning.jakeBrakeEnabled ? 'on' : ''}`}
                  onClick={() => set('jakeBrakeEnabled', !tuning.jakeBrakeEnabled)}
                >
                  {tuning.jakeBrakeEnabled ? 'ON' : 'OFF'}
                </button>
              </div>
            )}
          </div>

          <div className="tuning-info-note">
            Acoustic Cue: {spec.acousticNotes}
          </div>
        </section>
      </div>
    </div>
  );
};
