import React, { useState } from 'react';
import type { EngineSpec, EngineTuning, PresetData } from '../../types/engine';
import { getEngineById } from '../../config';

interface PresetsViewProps {
  presets: PresetData[];
  currentSpec: EngineSpec;
  currentTuning: EngineTuning;
  onLoadPreset: (preset: PresetData) => void;
  onSavePreset: (name: string, description: string) => void;
  onDeletePreset: (id: string) => void;
  onExportPreset: (preset: PresetData) => void;
  onImportPresetJson: (raw: string) => void;
}

export const PresetsView: React.FC<PresetsViewProps> = ({
  presets,
  currentSpec,
  onLoadPreset,
  onSavePreset,
  onDeletePreset,
  onExportPreset,
  onImportPresetJson,
}) => {
  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [message, setMessage] = useState<string | null>(null);

  const handleSave = (e: React.FormEvent): void => {
    e.preventDefault();
    if (!name.trim()) return;
    onSavePreset(name.trim(), desc.trim() || `Custom tune for ${currentSpec.name}`);
    setName('');
    setDesc('');
    setMessage('Preset saved locally.');
  };

  const handleFileImport = async (e: React.ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      onImportPresetJson(text);
      setMessage(`Imported preset from ${file.name}.`);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Invalid preset file.');
    }
    e.target.value = '';
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <section className="panel" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div className="panel-header" style={{ marginBottom: 0 }}>
          <h2 className="panel-title" style={{ fontSize: 16, color: 'var(--text-primary)' }}>
            Save Current Tune ({currentSpec.shortName})
          </h2>
          <label className="btn-small" style={{ cursor: 'pointer' }}>
            Import JSON
            <input type="file" accept=".json,application/json" style={{ display: 'none' }} onChange={handleFileImport} />
          </label>
        </div>

        <form className="inline-form" onSubmit={handleSave}>
          <input
            id="preset-name-input"
            className="search-input"
            type="text"
            placeholder="Preset name (e.g. Track Straight-Pipe)"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
          <input
            id="preset-desc-input"
            className="search-input"
            style={{ flex: 1 }}
            type="text"
            placeholder="Short description of acoustic setup"
            value={desc}
            onChange={(e) => setDesc(e.target.value)}
          />
          <button id="btn-save-preset" type="submit" className="btn-small primary">
            Save Preset
          </button>
        </form>

        {message && <div className="notice-banner">{message}</div>}
      </section>

      <section className="presets-grid" aria-label="Saved and built-in presets">
        {presets.map((p) => {
          const eng = getEngineById(p.engineId);
          return (
            <article key={p.id} className="preset-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <h3 style={{ margin: 0, fontFamily: 'var(--font-display)', fontSize: 19 }}>{p.name}</h3>
                <span className={`mini-badge ${p.builtIn ? 'accent' : ''}`}>
                  {p.builtIn ? 'Built-in' : 'Custom'}
                </span>
              </div>
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--accent-cyan)' }}>
                {eng.name} · {p.tuning.exhaustType.replace('_', ' ')} · {p.tuning.headerType.replace('_', ' ')}
              </div>
              <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-secondary)' }}>{p.description}</p>
              <div className="preset-actions">
                <button type="button" className="btn-small primary" onClick={() => onLoadPreset(p)}>
                  Load Tune
                </button>
                <button type="button" className="btn-small" onClick={() => onExportPreset(p)}>
                  Export JSON
                </button>
                {!p.builtIn && (
                  <button type="button" className="btn-small danger" onClick={() => onDeletePreset(p.id)}>
                    Delete
                  </button>
                )}
              </div>
            </article>
          );
        })}
      </section>
    </div>
  );
};
