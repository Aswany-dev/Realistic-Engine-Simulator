import React, { useEffect, useState } from 'react';
import type {
  AcousticEnvironment,
  AppSettings,
  AudioDiagnostics,
  SampleZoneMeta,
} from '../../types/engine';
import { ACOUSTIC_ENVIRONMENTS } from '../../audio/AudioEffects';

import type { UpdateStateSnapshot } from '../../shared/updateTypes';
import { UpdateSettingsSection } from './UpdateSettingsSection';

interface AudioSettingsViewProps {
  settings: AppSettings;
  diagnostics: AudioDiagnostics;
  sampleZones: SampleZoneMeta[];
  updateState: UpdateStateSnapshot;
  onUpdateSettings: (next: AppSettings) => void;
  onAddSampleFile: (file: File, rpm: number, onLoad: boolean) => Promise<void>;
  onRemoveSampleZone: (id: string) => void;
  onEnsureAudio: () => Promise<void>;
  onCheckForUpdates: () => void;
  onOpenUpdateModal: () => void;
  onToggleAutoCheckUpdates: (enabled: boolean) => void;
  onOpenReleasesPage: (url?: string) => void;
}

export const AudioSettingsView: React.FC<AudioSettingsViewProps> = ({
  settings,
  diagnostics,
  sampleZones,
  updateState,
  onUpdateSettings,
  onAddSampleFile,
  onRemoveSampleZone,
  onEnsureAudio,
  onCheckForUpdates,
  onOpenUpdateModal,
  onToggleAutoCheckUpdates,
  onOpenReleasesPage,
}) => {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [sampleRpm, setSampleRpm] = useState(2500);
  const [sampleOnLoad, setSampleOnLoad] = useState(true);
  const [sampleNotice, setSampleNotice] = useState<string | null>(null);

  useEffect(() => {
    const loadDevices = async (): Promise<void> => {
      if (!navigator.mediaDevices?.enumerateDevices) return;
      try {
        const list = await navigator.mediaDevices.enumerateDevices();
        setDevices(list.filter((d) => d.kind === 'audiooutput'));
      } catch {
        setDevices([]);
      }
    };
    void loadDevices();
  }, [diagnostics.initialized]);

  const handleSampleUpload = async (e: React.ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      await onEnsureAudio();
      await onAddSampleFile(file, sampleRpm, sampleOnLoad);
      setSampleNotice(`Loaded licensed sample "${file.name}" at ${sampleRpm} RPM.`);
    } catch (err) {
      setSampleNotice(err instanceof Error ? err.message : 'Unable to decode audio sample.');
    }
    e.target.value = '';
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <UpdateSettingsSection
        updateState={updateState}
        onCheckForUpdates={onCheckForUpdates}
        onOpenUpdateModal={onOpenUpdateModal}
        onToggleAutoCheck={onToggleAutoCheckUpdates}
        onOpenReleasesPage={onOpenReleasesPage}
      />

      {/* Environment & Master */}
      <section className="panel" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div className="panel-header" style={{ marginBottom: 0 }}>
          <h2 className="panel-title" style={{ fontSize: 16, color: 'var(--text-primary)' }}>
            Acoustic Environment &amp; Units
          </h2>
          <button type="button" className="btn-small" onClick={() => void onEnsureAudio()}>
            {diagnostics.initialized ? 'Audio Engine Active' : 'Initialize Audio Engine'}
          </button>
        </div>

        <div className="env-grid">
          {ACOUSTIC_ENVIRONMENTS.map((env) => (
            <button
              key={env.id}
              type="button"
              className={`env-card ${settings.acousticEnvironment === env.id ? 'active' : ''}`}
              onClick={() => onUpdateSettings({ ...settings, acousticEnvironment: env.id as AcousticEnvironment })}
            >
              <div className="env-card-title">{env.label}</div>
              <div className="env-card-desc">{env.description}</div>
            </button>
          ))}
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
          <div className="field-row">
            <div className="field-label-line">
              <label htmlFor="rng-settings-vol">Master Output Gain</label>
              <span className="field-value tabular">{Math.round(settings.masterVolume * 100)}%</span>
            </div>
            <input
              id="rng-settings-vol"
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={settings.masterVolume}
              onChange={(e) => onUpdateSettings({ ...settings, masterVolume: parseFloat(e.target.value) })}
            />
          </div>

          <div className="field-row">
            <label className="field-label-line" htmlFor="sel-speed-unit">Speed Units</label>
            <select
              id="sel-speed-unit"
              className="field-select"
              value={settings.speedUnit}
              onChange={(e) => onUpdateSettings({ ...settings, speedUnit: e.target.value as 'kmh' | 'mph' })}
            >
              <option value="kmh">Metric (km/h)</option>
              <option value="mph">Imperial (mph)</option>
            </select>
          </div>

          <div className="field-row">
            <label className="field-label-line" htmlFor="sel-power-unit">Power Units</label>
            <select
              id="sel-power-unit"
              className="field-select"
              value={settings.powerUnit}
              onChange={(e) => onUpdateSettings({ ...settings, powerUnit: e.target.value as 'hp' | 'kw' })}
            >
              <option value="hp">Horsepower (HP)</option>
              <option value="kw">Kilowatts (kW)</option>
            </select>
          </div>

          <div className="field-row">
            <label className="field-label-line" htmlFor="sel-output-device">Audio Output Device</label>
            <select
              id="sel-output-device"
              className="field-select"
              disabled={!diagnostics.setSinkIdSupported}
              value={settings.outputDeviceId}
              onChange={(e) => onUpdateSettings({ ...settings, outputDeviceId: e.target.value })}
            >
              <option value="default">System Default Output</option>
              {devices.map((d) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label || `Output ${d.deviceId.slice(0, 8)}`}
                </option>
              ))}
            </select>
          </div>
        </div>

        {!diagnostics.setSinkIdSupported && (
          <div className="notice-banner">
            Direct audio output device selection is not supported in this browser; output uses the system default device.
          </div>
        )}
      </section>

      {/* Live Diagnostics */}
      <section className="panel" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <h3 className="panel-title">Real-Time Audio Diagnostics</h3>
        <div className="diagnostics-grid">
          <div className="diag-item">
            <div className="k">Engine State</div>
            <div className="v">{diagnostics.contextState.toUpperCase()}</div>
          </div>
          <div className="diag-item">
            <div className="k">Sample Rate</div>
            <div className="v tabular">{diagnostics.sampleRate} Hz</div>
          </div>
          <div className="diag-item">
            <div className="k">Base Latency</div>
            <div className="v tabular">{diagnostics.baseLatencyMs > 0 ? `${diagnostics.baseLatencyMs.toFixed(1)} ms` : 'Auto'}</div>
          </div>
          <div className="diag-item">
            <div className="k">RMS Output</div>
            <div className="v tabular">{diagnostics.rmsLevelDb <= -90 ? 'Silent' : `${diagnostics.rmsLevelDb.toFixed(1)} dB`}</div>
          </div>
          <div className="diag-item">
            <div className="k">Peak Output</div>
            <div className="v tabular">{diagnostics.peakLevelDb <= -90 ? 'Silent' : `${diagnostics.peakLevelDb.toFixed(1)} dB`}</div>
          </div>
          <div className="diag-item">
            <div className="k">Acoustic Source</div>
            <div className="v">{diagnostics.provenance === 'hybrid' ? 'Hybrid DSP+Samples' : 'Physical DSP'}</div>
          </div>
        </div>
        {diagnostics.errorMessage && <div className="notice-banner">{diagnostics.errorMessage}</div>}
      </section>

      {/* Hybrid Sample Layer Manager */}
      <section className="panel" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div className="panel-header" style={{ marginBottom: 0 }}>
          <h3 className="panel-title">Hybrid Sample Layer (Bring Your Own Licensed WAV/OGG)</h3>
          <span className="panel-meta">{sampleZones.length} zones loaded</span>
        </div>

        <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-secondary)' }}>
          All built-in engine sounds are 100% real-time physical acoustic synthesis—no copyrighted recordings are bundled, and no synthetic sound is labeled as a recording. Optionally load your own licensed or CC0 engine loop samples below to crossfade smoothly alongside the DSP model.
        </p>

        <div className="inline-form">
          <div className="field-row" style={{ minWidth: 160 }}>
            <label className="field-label-line" htmlFor="sample-rpm-input">Sample Reference RPM</label>
            <input
              id="sample-rpm-input"
              className="search-input"
              style={{ minWidth: 140 }}
              type="number"
              min={400}
              max={19000}
              step={100}
              value={sampleRpm}
              onChange={(e) => setSampleRpm(parseInt(e.target.value, 10) || 2500)}
            />
          </div>

          <label className="toggle-line" style={{ gap: 10 }}>
            <span>On-Load Pull Sample</span>
            <input
              type="checkbox"
              checked={sampleOnLoad}
              onChange={(e) => setSampleOnLoad(e.target.checked)}
            />
          </label>

          <label className="btn-small primary" style={{ cursor: 'pointer' }}>
            Upload WAV / OGG Sample
            <input type="file" accept="audio/*,.wav,.ogg" style={{ display: 'none' }} onChange={handleSampleUpload} />
          </label>
        </div>

        <div className="field-row">
          <div className="field-label-line">
            <label htmlFor="rng-sample-mix">Hybrid Sample Blend Level</label>
            <span className="field-value tabular">{Math.round(settings.dspSampleMix * 100)}%</span>
          </div>
          <input
            id="rng-sample-mix"
            type="range"
            min={0}
            max={1}
            step={0.02}
            value={settings.dspSampleMix}
            onChange={(e) => onUpdateSettings({ ...settings, dspSampleMix: parseFloat(e.target.value) })}
          />
        </div>

        {sampleNotice && <div className="notice-banner">{sampleNotice}</div>}

        {sampleZones.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {sampleZones.map((z) => (
              <div key={z.id} className="toggle-line">
                <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}>
                  {z.fileName} — {z.rpm} RPM ({z.onLoad ? 'On-Load' : 'Off-Load'})
                </span>
                <button type="button" className="btn-small danger" onClick={() => onRemoveSampleZone(z.id)}>
                  Remove
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
