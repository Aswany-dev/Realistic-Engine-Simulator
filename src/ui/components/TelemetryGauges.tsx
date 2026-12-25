import React from 'react';
import type { EngineSpec, EngineTuning, SimulationState } from '../../types/engine';

interface TelemetryGaugesProps {
  spec: EngineSpec;
  tuning: EngineTuning;
  state: SimulationState;
  powerUnit: 'hp' | 'kw';
}

export const TelemetryGauges: React.FC<TelemetryGaugesProps> = ({
  spec,
  tuning,
  state,
  powerUnit,
}) => {
  const powerVal = powerUnit === 'hp' ? state.powerKw * 1.341022 : state.powerKw;
  const maxPowerRef = Math.max(10, spec.peakHp * (powerUnit === 'hp' ? 1 : 0.7457) * (tuning.turboEnabled ? 1.25 : 1.05));
  const boostLabel = tuning.turboEnabled || tuning.superchargerEnabled ? 'Manifold Boost' : 'Manifold Vac';
  const boostPct = Math.max(0, Math.min(100, ((state.boostBar + 0.85) / (Math.max(1.2, tuning.targetBoostBar) + 0.85)) * 100));
  const tempPct = Math.max(0, Math.min(100, ((state.engineTempC - 20) / (spec.operatingTempC + 10 - 20)) * 100));
  const oilPct = Math.max(0, Math.min(100, (state.oilPressureBar / Math.max(1, spec.maxOilPressureBar)) * 100));

  const cards = [
    {
      label: 'Engine Temp',
      value: Math.round(state.engineTempC).toString(),
      unit: '°C',
      pct: tempPct,
      color: state.engineTempC > spec.operatingTempC + 6 ? 'red' : state.engineTempC < 55 ? 'cyan' : 'green',
    },
    {
      label: 'Oil Pressure',
      value: state.oilPressureBar.toFixed(1),
      unit: 'BAR',
      pct: oilPct,
      color: state.ignitionState === 'RUNNING' && state.oilPressureBar < 0.9 ? 'red' : 'green',
    },
    {
      label: boostLabel,
      value: `${state.boostBar >= 0 ? '+' : ''}${state.boostBar.toFixed(2)}`,
      unit: 'BAR',
      pct: boostPct,
      color: state.boostBar > 0.15 ? 'cyan' : '',
    },
    {
      label: 'Throttle',
      value: Math.round(state.throttle * 100).toString(),
      unit: '%',
      pct: state.throttle * 100,
      color: '',
    },
    {
      label: 'Engine Load',
      value: Math.round(state.load * 100).toString(),
      unit: '%',
      pct: state.load * 100,
      color: state.load > 0.85 ? 'red' : '',
    },
    {
      label: 'Power Output',
      value: Math.round(powerVal).toString(),
      unit: powerUnit.toUpperCase(),
      pct: Math.min(100, (powerVal / maxPowerRef) * 100),
      color: 'cyan',
    },
    {
      label: 'Torque Output',
      value: Math.round(state.torqueNm).toString(),
      unit: 'NM',
      pct: Math.min(100, (state.torqueNm / Math.max(20, spec.peakTorqueNm * 1.25)) * 100),
      color: '',
    },
    {
      label: 'Exhaust EGT',
      value: Math.round(state.exhaustTempC).toString(),
      unit: '°C',
      pct: Math.min(100, ((state.exhaustTempC - 20) / 960) * 100),
      color: state.exhaustTempC > 820 ? 'red' : '',
    },
  ];

  return (
    <section className="gauges-grid" aria-label="Engine telemetry readouts">
      {cards.map((c) => (
        <div key={c.label} className="gauge-card">
          <span className="gauge-label">{c.label}</span>
          <div className="gauge-value-row">
            <span className="gauge-value tabular">{c.value}</span>
            <span className="gauge-unit">{c.unit}</span>
          </div>
          <div className="gauge-bar-track">
            <div
              className={`gauge-bar-fill ${c.color}`}
              style={{ width: `${Math.max(2, Math.min(100, c.pct))}%` }}
            />
          </div>
        </div>
      ))}
    </section>
  );
};
