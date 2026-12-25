import React, { useEffect, useMemo, useRef, useState } from 'react';
import type {
  AppSettings,
  EngineSpec,
  EngineTuning,
  PresetData,
  SampleZoneMeta,
  SimulationState,
} from './types/engine';
import { createDefaultTuning, ENGINE_LIBRARY, getEngineById } from './config';
import { PresetManager } from './presets/PresetManager';
import { SettingsManager } from './settings/SettingsManager';
import { SimulationLoop } from './simulation/SimulationLoop';
import { HeaderBar, type ActiveTab } from './ui/components/HeaderBar';
import { TachometerCanvas } from './ui/components/TachometerCanvas';
import { DynoCurveCanvas } from './ui/components/DynoCurveCanvas';
import { CylinderVisualizerCanvas } from './ui/components/CylinderVisualizerCanvas';
import { AcousticAnalyzerCanvas } from './ui/components/AcousticAnalyzerCanvas';
import { TelemetryGauges } from './ui/components/TelemetryGauges';
import { ControlConsole } from './ui/components/ControlConsole';
import { EngineLibraryView } from './ui/components/EngineLibraryView';
import { SoundCustomizationView } from './ui/components/SoundCustomizationView';
import { PresetsView } from './ui/components/PresetsView';
import { AudioSettingsView } from './ui/components/AudioSettingsView';
import { UpdateModal } from './ui/components/UpdateModal';
import { computeBankRunnerDelayMs } from './exhaust/ExhaustModel';
import { RendererUpdateClient, createInitialUpdateState } from './updater/WebUpdateClient';
import type { UpdateStateSnapshot } from './shared/updateTypes';

const presetManager = new PresetManager();
const settingsManager = new SettingsManager();

export const App: React.FC = () => {
  const initialEngine = ENGINE_LIBRARY[0];
  const initialTuning = useMemo(() => createDefaultTuning(initialEngine), [initialEngine]);

  const [activeTab, setActiveTab] = useState<ActiveTab>('dashboard');
  const [selectedEngine, setSelectedEngine] = useState<EngineSpec>(initialEngine);
  const [tuning, setTuning] = useState<EngineTuning>(initialTuning);
  const [settings, setSettings] = useState<AppSettings>(() => settingsManager.load());
  const [presets, setPresets] = useState<PresetData[]>(() => presetManager.getAllPresets());
  const [analyzerMode, setAnalyzerMode] = useState<'dual' | 'wave' | 'fft'>('dual');
  const [sampleZones, setSampleZones] = useState<SampleZoneMeta[]>([]);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);

  const updateClientRef = useRef<RendererUpdateClient | null>(null);
  if (!updateClientRef.current) {
    updateClientRef.current = new RendererUpdateClient(
      settings.autoCheckUpdates,
      settings.lastUpdateCheckAt,
      settings.postponedVersion
    );
  }
  const [updateState, setUpdateState] = useState<UpdateStateSnapshot>(() =>
    createInitialUpdateState(
      settings.autoCheckUpdates,
      settings.lastUpdateCheckAt,
      settings.postponedVersion
    )
  );

  const simLoopRef = useRef<SimulationLoop | null>(null);
  const liveStateRef = useRef<SimulationState>(null as unknown as SimulationState);
  const [uiState, setUiState] = useState<SimulationState | null>(null);

  useEffect(() => {
    const client = updateClientRef.current!;
    const unsubscribe = client.subscribe((next) => {
      setUpdateState(next);
      setSettings((prev) => {
        if (
          prev.lastUpdateCheckAt === next.lastCheckedAt &&
          prev.postponedVersion === next.postponedVersion &&
          prev.autoCheckUpdates === next.autoCheckOnStartup
        ) {
          return prev;
        }
        const merged: AppSettings = {
          ...prev,
          lastUpdateCheckAt: next.lastCheckedAt,
          postponedVersion: next.postponedVersion,
          autoCheckUpdates: next.autoCheckOnStartup,
        };
        settingsManager.save(merged);
        return merged;
      });
    });

    const unsubModal = window.desktopUpdater?.onOpenModal?.(() => {
      setUpdateModalOpen(true);
    });

    void client.getState();

    let startupTimer: number | undefined;
    if (!client.isDesktop && settings.autoCheckUpdates) {
      startupTimer = window.setTimeout(() => {
        void client.checkForUpdates({ silent: true });
      }, 3000);
    }

    return () => {
      unsubscribe();
      unsubModal?.();
      if (startupTimer !== undefined) window.clearTimeout(startupTimer);
    };
    // Initialize updater subscription once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const loop = new SimulationLoop(initialEngine, initialTuning, (next) => {
      liveStateRef.current = next;
      setUiState(next);
    });
    simLoopRef.current = loop;
    liveStateRef.current = loop.getState();
    setUiState({ ...loop.getState() });

    loop.audio.setMasterVolume(settings.masterVolume);
    loop.audio.setAcousticEnvironment(settings.acousticEnvironment);
    loop.audio.setDspSampleMix(settings.dspSampleMix);
    loop.start();

    return () => {
      loop.dispose();
      simLoopRef.current = null;
    };
    // Initialize simulation loop once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const applySettings = (next: AppSettings): void => {
    setSettings(next);
    settingsManager.save(next);
    const audio = simLoopRef.current?.audio;
    if (audio) {
      audio.setMasterVolume(next.masterVolume);
      audio.setAcousticEnvironment(next.acousticEnvironment);
      audio.setDspSampleMix(next.dspSampleMix);
      if (next.outputDeviceId !== settings.outputDeviceId) {
        void audio.setOutputDevice(next.outputDeviceId);
      }
    }
  };

  const handleSelectEngine = (spec: EngineSpec, customTuning?: EngineTuning): void => {
    const nextTuning = customTuning ?? createDefaultTuning(spec);
    setSelectedEngine(spec);
    setTuning(nextTuning);
    void simLoopRef.current?.selectEngine(spec, nextTuning, true);
    setActiveTab('dashboard');
  };

  const handleUpdateTuning = (next: EngineTuning): void => {
    setTuning(next);
    simLoopRef.current?.updateTuning(next);
  };

  const handleLoadPreset = (preset: PresetData): void => {
    const spec = getEngineById(preset.engineId);
    handleSelectEngine(spec, { ...preset.tuning });
  };

  const handleSavePreset = (name: string, description: string): void => {
    presetManager.addPreset(name, description, selectedEngine.id, tuning);
    setPresets(presetManager.getAllPresets());
  };

  const handleDeletePreset = (id: string): void => {
    presetManager.deletePreset(id);
    setPresets(presetManager.getAllPresets());
  };

  const handleExportPreset = (preset: PresetData): void => {
    const blob = new Blob([presetManager.exportPresetJson(preset)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${preset.id}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportPresetJson = (raw: string): void => {
    const imported = presetManager.importPresetJson(raw);
    setPresets(presetManager.getAllPresets());
    handleLoadPreset(imported);
  };

  const handleAddSampleFile = async (file: File, rpm: number, onLoad: boolean): Promise<void> => {
    const audio = simLoopRef.current?.audio;
    if (!audio) return;
    await audio.ensureInitialized(selectedEngine, tuning);
    await audio.sampleLayer.addSampleFile(file, rpm, onLoad);
    setSampleZones(audio.sampleLayer.getZones());
    if (settings.dspSampleMix < 0.05) {
      applySettings({ ...settings, dspSampleMix: 0.45 });
    }
  };

  const handleRemoveSampleZone = (id: string): void => {
    const audio = simLoopRef.current?.audio;
    if (!audio) return;
    audio.sampleLayer.removeZone(id);
    setSampleZones(audio.sampleLayer.getZones());
  };

  const loop = simLoopRef.current;
  const diagnostics = loop?.audio.getDiagnostics() ?? {
    initialized: false,
    contextState: 'idle',
    sampleRate: 48000,
    baseLatencyMs: 0,
    workletActive: false,
    setSinkIdSupported: false,
    activeOutputDevice: 'default',
    provenance: 'dsp' as const,
    loadedSampleCount: 0,
    peakLevelDb: -96,
    rmsLevelDb: -96,
    errorMessage: null,
  };

  const runnerDelta = useMemo(
    () => computeBankRunnerDelayMs(selectedEngine, tuning, 480),
    [selectedEngine, tuning]
  );

  if (!uiState || !loop) return null;

  return (
    <div className="app-shell">
      <HeaderBar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        engine={selectedEngine}
        masterVolume={settings.masterVolume}
        onChangeVolume={(v) => applySettings({ ...settings, masterVolume: v })}
        provenance={diagnostics.provenance}
      />

      {updateState.postUpdateReport && (
        <div className={`update-banner ${updateState.postUpdateReport.status}`} role="status">
          <span>
            <strong>
              {updateState.postUpdateReport.status === 'success' ? 'Update Complete:' : 'Update Issue:'}
            </strong>{' '}
            {updateState.postUpdateReport.message}
          </span>
          <button
            type="button"
            className="btn-small"
            onClick={() => void updateClientRef.current?.consumePostUpdateReport()}
          >
            Dismiss
          </button>
        </div>
      )}

      {updateState.status === 'available' &&
        updateState.latestRelease &&
        updateState.postponedVersion !== updateState.latestRelease.version && (
          <div className="update-banner" role="status">
            <span>
              <strong>Update available:</strong> Realistic Engine Simulator{' '}
              <span className="tabular">v{updateState.latestRelease.version}</span> is ready (installed{' '}
              <span className="tabular">v{updateState.currentVersion}</span>)
              {updateState.updatePlan && updateState.updatePlan.mode !== 'full-installer' ? (
                <span className="tabular">
                  {' '}— Delta patch:{' '}
                  {updateState.updatePlan.downloadBytes < 1024 * 1024
                    ? `${(updateState.updatePlan.downloadBytes / 1024).toFixed(1)} KB`
                    : `${(updateState.updatePlan.downloadBytes / (1024 * 1024)).toFixed(2)} MB`}{' '}
                  (saves {updateState.updatePlan.savedPercent.toFixed(1)}%)
                </span>
              ) : (
                '.'
              )}
            </span>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                className="btn-small primary"
                onClick={() => setUpdateModalOpen(true)}
              >
                Update Now
              </button>
              <button
                type="button"
                className="btn-small"
                onClick={() => setUpdateModalOpen(true)}
              >
                Release Notes
              </button>
              <button
                type="button"
                className="btn-small"
                onClick={() =>
                  void updateClientRef.current?.postponeUpdate(updateState.latestRelease!.version)
                }
              >
                Postpone
              </button>
            </div>
          </div>
        )}

      {activeTab === 'dashboard' && (
        <main className="dashboard-layout">
          <div className="hero-row">
            {/* Primary Animated Tachometer */}
            <section className="panel tach-panel">
              <div className="panel-header" style={{ width: '100%', marginBottom: 4 }}>
                <h2 className="panel-title">Tachometer · {selectedEngine.name}</h2>
                <span className="panel-meta">{uiState.autoDrivePhase}</span>
              </div>

              <div className="tach-canvas-wrap">
                <TachometerCanvas
                  spec={selectedEngine}
                  tuning={tuning}
                  simRef={liveStateRef}
                  speedUnit={settings.speedUnit}
                />
              </div>

              <div className="status-strip">
                <span className={`led-pill ${uiState.ignitionState === 'RUNNING' ? 'ok' : uiState.ignitionState === 'CRANKING' ? 'warn' : ''}`}>
                  <span className="led-dot" />
                  {uiState.ignitionState}
                </span>
                <span className={`led-pill ${uiState.revLimiterActive ? 'alert' : ''}`}>
                  <span className="led-dot" />
                  LIMITER
                </span>
                <span className={`led-pill ${uiState.tcActive ? 'warn' : uiState.tractionControl ? 'info' : ''}`}>
                  <span className="led-dot" />
                  TC {uiState.tractionControl ? 'ON' : 'OFF'}
                </span>
                <span
                  className={`led-pill ${
                    uiState.coldStartStage === 'CATCH_FLARE'
                      ? 'alert'
                      : uiState.coldStartStage === 'PRIME' ||
                          uiState.coldStartStage === 'CRANKING' ||
                          uiState.coldStartStage === 'COLD_IDLE' ||
                          uiState.coldStartStage === 'SHUTOFF'
                        ? 'warn'
                        : uiState.coldStartStage === 'WARM'
                          ? 'ok'
                          : ''
                  }`}
                >
                  <span className="led-dot" />
                  {uiState.coldStartStage === 'CATCH_FLARE'
                    ? 'COLD BARK'
                    : uiState.coldStartStage === 'COLD_IDLE'
                      ? 'COLD IDLE'
                      : uiState.coldStartStage === 'OFF'
                        ? 'COLD'
                        : uiState.coldStartStage}
                </span>
                {selectedEngine.isDiesel && (
                  <span className={`led-pill ${uiState.jakeBrakeActive ? 'alert' : ''}`}>
                    <span className="led-dot" />
                    JAKE
                  </span>
                )}
              </div>
            </section>

            {/* Quick Engine Identity & Live Firing Order */}
            <section className="panel dyno-panel">
              <div className="panel-header">
                <h2 className="panel-title">Firing Sequence</h2>
                <span className="panel-meta">{selectedEngine.firingOrder}</span>
              </div>
              <div className="canvas-box">
                <CylinderVisualizerCanvas spec={selectedEngine} simRef={liveStateRef} />
              </div>
              <div className="engine-quick-stats">
                <div className="quick-stat">
                  <span className="quick-stat-label">Exhaust</span>
                  <span className="quick-stat-val">{tuning.exhaustType.replace('_', ' ')}</span>
                </div>
                <div className="quick-stat">
                  <span className="quick-stat-label">Headers</span>
                  <span className="quick-stat-val">{tuning.headerType.replace('_', ' ')}</span>
                </div>
                <div className="quick-stat">
                  <span className="quick-stat-label">Runner Δt</span>
                  <span className="quick-stat-val tabular">{runnerDelta.deltaMs.toFixed(2)} ms</span>
                </div>
              </div>
            </section>

            {/* Live Dyno Power/Torque Curve */}
            <section className="panel dyno-panel">
              <div className="panel-header">
                <h2 className="panel-title">Dyno Curve</h2>
                <span className="panel-meta">
                  {(selectedEngine.displacementL * tuning.displacementScale).toFixed(2)} L · {selectedEngine.aspiration.replace('_', ' ')}
                </span>
              </div>
              <div className="canvas-box">
                <DynoCurveCanvas
                  spec={selectedEngine}
                  tuning={tuning}
                  simRef={liveStateRef}
                  powerUnit={settings.powerUnit}
                />
              </div>
              <div className="engine-quick-stats">
                <div className="quick-stat">
                  <span className="quick-stat-label">Idle</span>
                  <span className="quick-stat-val tabular">{Math.round(tuning.idleRpm)}</span>
                </div>
                <div className="quick-stat">
                  <span className="quick-stat-label">Limiter</span>
                  <span className="quick-stat-val tabular">{Math.round(tuning.revLimiterRpm)}</span>
                </div>
                <div className="quick-stat">
                  <span className="quick-stat-label">Cycle</span>
                  <span className="quick-stat-val tabular">{selectedEngine.cycleDeg}°</span>
                </div>
              </div>
            </section>
          </div>

          <TelemetryGauges
            spec={selectedEngine}
            tuning={tuning}
            state={uiState}
            powerUnit={settings.powerUnit}
          />

          <div className="analysis-row">
            <section className="panel analyzer-panel">
              <div className="panel-header">
                <h2 className="panel-title">Real-Time Acoustic Waveform &amp; Spectrum</h2>
                <div className="mode-pills">
                  {(['dual', 'wave', 'fft'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      className={`mode-pill ${analyzerMode === m ? 'active' : ''}`}
                      onClick={() => setAnalyzerMode(m)}
                    >
                      {m.toUpperCase()}
                    </button>
                  ))}
                </div>
              </div>
              <div className="canvas-box" style={{ minHeight: 140 }}>
                <AcousticAnalyzerCanvas audio={loop.audio} mode={analyzerMode} />
              </div>
            </section>

            <section className="panel" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 10 }}>
              <div>
                <div className="panel-header">
                  <h2 className="panel-title">Acoustic Signature</h2>
                  <span className="panel-meta">{selectedEngine.code}</span>
                </div>
                <p style={{ margin: '0 0 8px', fontSize: 13, color: 'var(--text-primary)' }}>
                  {selectedEngine.description}
                </p>
                <div className="acoustic-note-box">
                  <strong>Listen for:</strong>
                  {selectedEngine.acousticNotes}
                </div>
              </div>

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" className="btn-small primary" onClick={() => setActiveTab('library')}>
                  Switch Engine ({ENGINE_LIBRARY.length})
                </button>
                <button type="button" className="btn-small" onClick={() => setActiveTab('tuning')}>
                  Customize Exhaust / Boost
                </button>
              </div>
            </section>
          </div>

          <ControlConsole
            spec={selectedEngine}
            state={uiState}
            onToggleIgnition={() => void loop.toggleIgnition()}
            onColdStart={() => void loop.triggerColdStart()}
            onShiftUp={() => loop.shiftUp()}
            onShiftDown={() => loop.shiftDown()}
            onToggleAutoTrans={() => loop.toggleAutoTransmission()}
            onToggleTC={() => loop.toggleTractionControl()}
            onToggleAutoDrive={() => void loop.toggleAutoDrive()}
            onStopSim={() => loop.stopSimulation()}
            onGuiThrottle={(v) => loop.input.setGuiThrottle(v)}
            onGuiBrake={(v) => loop.input.setGuiBrake(v)}
            onGuiRevBlip={(a) => loop.input.setGuiRevBlip(a)}
          />
        </main>
      )}

      {activeTab === 'library' && (
        <EngineLibraryView
          selectedEngineId={selectedEngine.id}
          onSelectEngine={(eng) => handleSelectEngine(eng)}
        />
      )}

      {activeTab === 'tuning' && (
        <SoundCustomizationView
          spec={selectedEngine}
          tuning={tuning}
          onUpdateTuning={handleUpdateTuning}
          onResetDefaults={() => handleUpdateTuning(createDefaultTuning(selectedEngine))}
        />
      )}

      {activeTab === 'presets' && (
        <PresetsView
          presets={presets}
          currentSpec={selectedEngine}
          currentTuning={tuning}
          onLoadPreset={handleLoadPreset}
          onSavePreset={handleSavePreset}
          onDeletePreset={handleDeletePreset}
          onExportPreset={handleExportPreset}
          onImportPresetJson={handleImportPresetJson}
        />
      )}

      {activeTab === 'settings' && (
        <AudioSettingsView
          settings={settings}
          diagnostics={diagnostics}
          sampleZones={sampleZones}
          updateState={updateState}
          onUpdateSettings={applySettings}
          onAddSampleFile={handleAddSampleFile}
          onRemoveSampleZone={handleRemoveSampleZone}
          onEnsureAudio={() => loop.audio.ensureInitialized(selectedEngine, tuning)}
          onCheckForUpdates={() => void updateClientRef.current?.checkForUpdates({ silent: false })}
          onOpenUpdateModal={() => setUpdateModalOpen(true)}
          onToggleAutoCheckUpdates={(enabled) => void updateClientRef.current?.setAutoCheck(enabled)}
          onOpenReleasesPage={(url) => void updateClientRef.current?.openReleasePage(url)}
        />
      )}

      <UpdateModal
        open={updateModalOpen}
        updateState={updateState}
        onClose={() => setUpdateModalOpen(false)}
        onPostpone={() => {
          if (updateState.latestRelease) {
            void updateClientRef.current?.postponeUpdate(updateState.latestRelease.version);
          }
          setUpdateModalOpen(false);
        }}
        onStartDownload={() => void updateClientRef.current?.downloadUpdate()}
        onPauseDownload={() => void updateClientRef.current?.pauseDownload()}
        onResumeDownload={() => void updateClientRef.current?.resumeDownload()}
        onCancelDownload={() => void updateClientRef.current?.cancelDownload()}
        onSwitchToFullInstaller={() => void updateClientRef.current?.switchToFullInstaller()}
        onInstallNow={() => void updateClientRef.current?.installUpdate()}
        onOpenReleasePage={(url) => void updateClientRef.current?.openReleasePage(url)}
      />

      <footer className="app-footer">
        <span>
          Keys: W/↑ Throttle · S/↓ Brake · X/Z Gear · Space Blip · E Ignition · C Cold Start · G Auto/Man · T TC · A Auto-Drive · Q Stop
        </span>
        <span>
          Built-in engine acoustics are real-time physical synthesis models. Load licensed WAV/OGG files in Audio &amp; Device for hybrid playback.
        </span>
      </footer>
    </div>
  );
};

export default App;
