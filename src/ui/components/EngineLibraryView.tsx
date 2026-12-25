import React, { useMemo, useState } from 'react';
import type { EngineCategory, EngineSpec } from '../../types/engine';
import { ENGINE_LIBRARY } from '../../config';
import { EngineSvgIcon, formatEngineAspiration } from './EngineSvgIcon';

interface EngineLibraryViewProps {
  selectedEngineId: string;
  onSelectEngine: (spec: EngineSpec) => void;
}

const CATEGORIES: Array<{ id: 'all' | EngineCategory; label: string }> = [
  { id: 'all', label: 'All (20)' },
  { id: 'automotive', label: 'Automotive' },
  { id: 'motorcycle', label: 'Motorcycles' },
  { id: 'heavy', label: 'Heavy Diesel' },
  { id: 'aircraft', label: 'Aircraft' },
  { id: 'experimental', label: '2T & Experimental' },
];

export const EngineLibraryView: React.FC<EngineLibraryViewProps> = ({
  selectedEngineId,
  onSelectEngine,
}) => {
  const [filter, setFilter] = useState<'all' | EngineCategory>('all');
  const [query, setQuery] = useState('');

  const visibleEngines = useMemo(() => {
    const q = query.trim().toLowerCase();
    return ENGINE_LIBRARY.filter((e) => {
      if (filter !== 'all' && e.category !== filter) return false;
      if (!q) return true;
      return (
        e.name.toLowerCase().includes(q) ||
        e.code.toLowerCase().includes(q) ||
        e.description.toLowerCase().includes(q) ||
        e.firingOrder.toLowerCase().includes(q)
      );
    });
  }, [filter, query]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <section className="panel library-toolbar">
        <div className="filter-pills" role="tablist" aria-label="Engine category filters">
          {CATEGORIES.map((c) => (
            <button
              key={c.id}
              id={`filter-cat-${c.id}`}
              type="button"
              className={`filter-pill ${filter === c.id ? 'active' : ''}`}
              onClick={() => setFilter(c.id)}
            >
              {c.label}
            </button>
          ))}
        </div>

        <input
          id="engine-search-input"
          className="search-input"
          type="search"
          placeholder="Search engines, layouts, firing order..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </section>

      <section className="engine-grid" aria-label="Engine selection cards">
        {visibleEngines.map((eng) => {
          const isSelected = eng.id === selectedEngineId;
          return (
            <button
              key={eng.id}
              id={`engine-card-${eng.id}`}
              type="button"
              className={`engine-card ${isSelected ? 'selected' : ''}`}
              onClick={() => onSelectEngine(eng)}
            >
              <div className="engine-card-top">
                <div className="engine-card-icon">
                  <EngineSvgIcon layout={eng.layout} color={eng.accentColor} />
                </div>
                <div className="engine-card-badges">
                  <span className="mini-badge">{formatEngineAspiration(eng)}</span>
                  <span className="mini-badge">{eng.cycleDeg === 360 ? '2-Stroke / 360°' : '4-Stroke'}</span>
                  {isSelected && <span className="mini-badge accent">Active</span>}
                </div>
              </div>

              <div>
                <h2 className="engine-card-name">{eng.name}</h2>
                <div className="engine-card-code">{eng.code}</div>
              </div>

              <p className="engine-card-desc">{eng.description}</p>

              <div className="engine-firing-line">
                FIRING: {eng.firingOrder}
              </div>

              <div className="engine-spec-grid">
                <div className="spec-cell">
                  <span>Displacement</span>
                  <span className="tabular">{eng.displacementL.toFixed(2)} L</span>
                </div>
                <div className="spec-cell">
                  <span>{eng.isRotary ? 'Rotors' : 'Cylinders'}</span>
                  <span className="tabular">{eng.cylinders}</span>
                </div>
                <div className="spec-cell">
                  <span>Redline</span>
                  <span className="tabular">{eng.redlineRpm.toLocaleString()}</span>
                </div>
                <div className="spec-cell">
                  <span>Peak Power</span>
                  <span className="tabular">{eng.peakHp} HP</span>
                </div>
                <div className="spec-cell">
                  <span>Peak Torque</span>
                  <span className="tabular">{eng.peakTorqueNm} Nm</span>
                </div>
                <div className="spec-cell">
                  <span>Idle</span>
                  <span className="tabular">{eng.idleRpm} RPM</span>
                </div>
              </div>
            </button>
          );
        })}
      </section>
    </div>
  );
};
