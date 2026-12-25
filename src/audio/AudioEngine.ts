import type {
  AcousticEnvironment,
  AudioDiagnostics,
  EngineSpec,
  EngineTuning,
  SimulationState,
} from '../types/engine';
import { createImpulseResponse, getEnvironmentMeta } from './AudioEffects';
import { SampleLayerEngine } from './SampleLayerEngine';

interface AudioContextWithSink extends AudioContext {
  setSinkId?: (sinkId: string) => Promise<void>;
  sinkId?: string;
}

export class AudioEngine {
  private ctx: AudioContextWithSink | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private engineDryGain: GainNode | null = null;
  private wetGain: GainNode | null = null;
  private convolver: ConvolverNode | null = null;
  private masterGain: GainNode | null = null;
  private limiter: DynamicsCompressorNode | null = null;
  private analyserTime: AnalyserNode | null = null;
  private analyserFreq: AnalyserNode | null = null;
  private timeBuf: Float32Array<ArrayBuffer> = new Float32Array(new ArrayBuffer(1024 * 4));
  private freqBuf: Float32Array<ArrayBuffer> = new Float32Array(new ArrayBuffer(1024 * 4));

  readonly sampleLayer = new SampleLayerEngine();

  private currentEnv: AcousticEnvironment = 'dyno_cell';
  private masterVolume = 0.72;
  private dspSampleMix = 0.0;
  private workletActive = false;
  private lastError: string | null = null;
  private activeOutputDevice = 'default';
  private initPromise: Promise<void> | null = null;

  async ensureInitialized(spec: EngineSpec, tuning: EngineTuning): Promise<void> {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        await this.ctx.resume().catch(() => undefined);
      }
      return;
    }
    if (this.initPromise) return this.initPromise;

    this.initPromise = this.doInitialize(spec, tuning);
    try {
      await this.initPromise;
    } finally {
      this.initPromise = null;
    }
  }

  private async doInitialize(spec: EngineSpec, tuning: EngineTuning): Promise<void> {
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx({
        latencyHint: 'interactive',
        sampleRate: 48000,
      }) as AudioContextWithSink;
      this.ctx = ctx;

      await ctx.audioWorklet.addModule('/worklets/engine-dsp-processor.js');

      const worklet = new AudioWorkletNode(ctx, 'engine-dsp-processor', {
        numberOfInputs: 0,
        numberOfOutputs: 1,
        outputChannelCount: [2],
      });
      this.workletNode = worklet;
      this.workletActive = true;

      const mixBus = ctx.createGain();
      mixBus.gain.value = 1.0;

      const dspGain = ctx.createGain();
      dspGain.gain.value = 1.0;

      const dryGain = ctx.createGain();
      const wetGain = ctx.createGain();
      const convolver = ctx.createConvolver();
      convolver.buffer = createImpulseResponse(ctx, this.currentEnv);

      const envMeta = getEnvironmentMeta(this.currentEnv);
      dryGain.gain.value = envMeta.dryGain;
      wetGain.gain.value = envMeta.wetGain;

      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -2.5;
      limiter.knee.value = 8;
      limiter.ratio.value = 12;
      limiter.attack.value = 0.002;
      limiter.release.value = 0.09;

      const masterGain = ctx.createGain();
      masterGain.gain.value = this.masterVolume;

      const analyserTime = ctx.createAnalyser();
      analyserTime.fftSize = 2048;
      analyserTime.smoothingTimeConstant = 0.25;

      const analyserFreq = ctx.createAnalyser();
      analyserFreq.fftSize = 2048;
      analyserFreq.smoothingTimeConstant = 0.65;
      analyserFreq.minDecibels = -92;
      analyserFreq.maxDecibels = -8;

      this.timeBuf = new Float32Array(new ArrayBuffer(analyserTime.frequencyBinCount * 4));
      this.freqBuf = new Float32Array(new ArrayBuffer(analyserFreq.frequencyBinCount * 4));

      // Signal routing: Worklet + SampleLayer -> MixBus -> Dry/Wet Convolver -> Limiter -> Master -> Analysers -> Destination
      worklet.connect(dspGain);
      dspGain.connect(mixBus);
      this.sampleLayer.attach(ctx, mixBus);

      mixBus.connect(dryGain);
      mixBus.connect(convolver);
      convolver.connect(wetGain);

      dryGain.connect(limiter);
      wetGain.connect(limiter);
      limiter.connect(masterGain);
      masterGain.connect(analyserTime);
      analyserTime.connect(analyserFreq);
      analyserFreq.connect(ctx.destination);

      this.engineDryGain = dryGain;
      this.wetGain = wetGain;
      this.convolver = convolver;
      this.limiter = limiter;
      this.masterGain = masterGain;
      this.analyserTime = analyserTime;
      this.analyserFreq = analyserFreq;

      worklet.port.postMessage({ type: 'init', spec, tuning });

      if (ctx.state === 'suspended') {
        await ctx.resume().catch(() => undefined);
      }

      if (this.activeOutputDevice !== 'default') {
        await this.setOutputDevice(this.activeOutputDevice);
      }

      this.lastError = null;
    } catch (err) {
      this.workletActive = false;
      this.lastError = err instanceof Error ? err.message : 'Failed to start Web Audio engine';
    }
  }

  reconfigureEngine(spec: EngineSpec, tuning: EngineTuning, clearBuffers = false): void {
    if (!this.workletNode) return;
    this.workletNode.port.postMessage({
      type: 'reconfigure',
      spec,
      tuning,
      clearBuffers,
    });
  }

  pushSimulationState(state: SimulationState): void {
    if (!this.workletNode) return;
    const igMap: Record<SimulationState['ignitionState'], 0 | 1 | 2 | 3> = {
      OFF: 0,
      CRANKING: 1,
      RUNNING: 2,
      STALLING: 3,
    };

    this.workletNode.port.postMessage({
      type: 'params',
      params: {
        rpm: state.rpm,
        throttle: state.throttle,
        load: state.load,
        boostBar: state.boostBar,
        turboSpool: state.turboSpool,
        bovEvent: state.bovEvent,
        superchargerLoad: state.superchargerLoad,
        warmupFactor: state.warmupFactor,
        ignitionState: igMap[state.ignitionState],
        revLimiterActive: state.revLimiterActive,
        shiftCutActive: state.shiftCutTimerS > 0,
        jakeBrakeActive: state.jakeBrakeActive,
        exhaustTempC: state.exhaustTempC,
        startupFlare: state.startupFlare,
        crankProgress: state.crankProgress,
        isShuttingDown: state.coldStartStage === 'SHUTOFF',
      },
    });

    const isActive = state.ignitionState === 'RUNNING';
    this.sampleLayer.update(state.rpm, state.throttle, isActive, this.dspSampleMix);
  }

  setMasterVolume(vol: number): void {
    this.masterVolume = Math.max(0, Math.min(1, vol));
    if (this.ctx && this.masterGain) {
      this.masterGain.gain.setTargetAtTime(this.masterVolume, this.ctx.currentTime, 0.02);
    }
  }

  setDspSampleMix(mix: number): void {
    this.dspSampleMix = Math.max(0, Math.min(1, mix));
  }

  setAcousticEnvironment(env: AcousticEnvironment): void {
    this.currentEnv = env;
    if (!this.ctx || !this.convolver || !this.engineDryGain || !this.wetGain) return;
    const meta = getEnvironmentMeta(env);
    this.convolver.buffer = createImpulseResponse(this.ctx, env);
    const now = this.ctx.currentTime;
    this.engineDryGain.gain.setTargetAtTime(meta.dryGain, now, 0.06);
    this.wetGain.gain.setTargetAtTime(meta.wetGain, now, 0.06);
  }

  isSetSinkIdSupported(): boolean {
    if (typeof window === 'undefined') return false;
    const AudioCtx = window.AudioContext as unknown as { prototype?: { setSinkId?: unknown } };
    return typeof AudioCtx?.prototype?.setSinkId === 'function';
  }

  async setOutputDevice(deviceId: string): Promise<boolean> {
    this.activeOutputDevice = deviceId || 'default';
    if (!this.ctx || typeof this.ctx.setSinkId !== 'function') {
      return false;
    }
    try {
      await this.ctx.setSinkId(deviceId === 'default' ? '' : deviceId);
      return true;
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : 'Unable to switch audio output device';
      return false;
    }
  }

  sampleWaveforms(): { time: Float32Array; freq: Float32Array; rmsDb: number; peakDb: number; sampleRate: number } {
    if (!this.analyserTime || !this.analyserFreq) {
      return {
        time: this.timeBuf,
        freq: this.freqBuf,
        rmsDb: -96,
        peakDb: -96,
        sampleRate: 48000,
      };
    }

    this.analyserTime.getFloatTimeDomainData(this.timeBuf);
    this.analyserFreq.getFloatFrequencyData(this.freqBuf);

    let sumSq = 0;
    let peak = 0;
    for (let i = 0; i < this.timeBuf.length; i++) {
      const s = this.timeBuf[i];
      sumSq += s * s;
      const a = Math.abs(s);
      if (a > peak) peak = a;
    }
    const rms = Math.sqrt(sumSq / Math.max(1, this.timeBuf.length));
    const rmsDb = rms > 1e-6 ? 20 * Math.log10(rms) : -96;
    const peakDb = peak > 1e-6 ? 20 * Math.log10(peak) : -96;

    return {
      time: this.timeBuf,
      freq: this.freqBuf,
      rmsDb,
      peakDb,
      sampleRate: this.ctx?.sampleRate ?? 48000,
    };
  }

  getDiagnostics(): AudioDiagnostics {
    const wave = this.sampleWaveforms();
    const loadedCount = this.sampleLayer.getLoadedCount();
    return {
      initialized: Boolean(this.ctx),
      contextState: this.ctx?.state ?? 'idle',
      sampleRate: this.ctx?.sampleRate ?? 48000,
      baseLatencyMs: this.ctx?.baseLatency ? this.ctx.baseLatency * 1000 : 0,
      workletActive: this.workletActive,
      setSinkIdSupported: this.isSetSinkIdSupported(),
      activeOutputDevice: this.activeOutputDevice,
      provenance: loadedCount > 0 && this.dspSampleMix > 0.01 ? 'hybrid' : 'dsp',
      loadedSampleCount: loadedCount,
      peakLevelDb: wave.peakDb,
      rmsLevelDb: wave.rmsDb,
      errorMessage: this.lastError,
    };
  }

  dispose(): void {
    this.sampleLayer.clear();
    if (this.workletNode) {
      this.workletNode.disconnect();
      this.workletNode = null;
    }
    if (this.limiter) {
      this.limiter.disconnect();
      this.limiter = null;
    }
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
