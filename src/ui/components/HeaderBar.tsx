import React from 'react';
import type { EngineSpec } from '../../types/engine';

export type ActiveTab = 'dashboard' | 'library' | 'tuning' | 'presets' | 'settings';

interface HeaderBarProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  engine: EngineSpec;
  masterVolume: number;
  onChangeVolume: (vol: number) => void;
  provenance: 'dsp' | 'hybrid';
}

const TABS: Array<{ id: ActiveTab; label: string }> = [
  { id: 'dashboard', label: 'Dyno & Telemetry' },
  { id: 'library', label: 'Engine Library (20)' },
  { id: 'tuning', label: 'Acoustic Tuning' },
  { id: 'presets', label: 'Presets' },
  { id: 'settings', label: 'Settings & Updates' },
];

export const HeaderBar: React.FC<HeaderBarProps> = ({
  activeTab,
  onSelectTab,
  engine,
  masterVolume,
  onChangeVolume,
  provenance,
}) => {
  return (
    <header className="header-bar">
      <div className="brand-group">
        <div className="brand-mark" aria-hidden="true">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
            <circle cx="12" cy="12" r="8.5" stroke="currentColor" strokeWidth="1.8" />
            <path d="M12 12 L17 7.5" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
            <circle cx="12" cy="12" r="2" fill="#EEF1F5" />
            <path d="M6.5 16.5 A7 7 0 0 1 17.5 16.5" stroke="#38BDF8" strokeWidth="1.4" strokeLinecap="round" opacity="0.7" />
          </svg>
        </div>
        <div>
          <h1 className="brand-title">Realistic Engine Simulator</h1>
          <div className="brand-sub">
            <span>Acoustic Dyno &amp; Telemetry Lab</span>
            <span className={`provenance-tag ${provenance}`}>
              {provenance === 'hybrid' ? 'Hybrid: DSP + Samples' : 'Physical DSP Model'}
            </span>
          </div>
        </div>
      </div>

      <nav className="nav-tabs" aria-label="Primary navigation">
        {TABS.map((t) => (
          <button
            key={t.id}
            id={`nav-tab-${t.id}`}
            type="button"
            className={`nav-tab ${activeTab === t.id ? 'active' : ''}`}
            onClick={() => onSelectTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </nav>

      <div className="header-right">
        <div className="active-engine-chip">
          <span className="engine-chip-name">{engine.shortName}</span>
          <span className="engine-chip-meta">
            {engine.code} · {engine.redlineRpm.toLocaleString()} RPM
          </span>
        </div>

        <label className="vol-control" title="Master Audio Volume">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
            <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
            <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
          </svg>
          <input
            id="master-volume-slider"
            className="vol-slider"
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={masterVolume}
            onChange={(e) => onChangeVolume(parseFloat(e.target.value))}
          />
          <span className="vol-label tabular">{Math.round(masterVolume * 100)}%</span>
        </label>
      </div>
    </header>
  );
};
