import type { SampleZoneMeta } from '../types/engine';

interface ActiveZoneNode {
  meta: SampleZoneMeta;
  source: AudioBufferSourceNode;
  gain: GainNode;
}

/**
 * Hybrid RPM-indexed WAV/OGG sample layer engine.
 * Lets users attach properly licensed/CC0 real engine recordings and crossfade
 * smoothly across RPM zones alongside the physical DSP synthesis core.
 */
export class SampleLayerEngine {
  private zones: SampleZoneMeta[] = [];
  private activeNodes: ActiveZoneNode[] = [];
  private outputGain: GainNode | null = null;
  private ctx: AudioContext | null = null;
  private running = false;

  attach(ctx: AudioContext, destination: AudioNode): void {
    this.ctx = ctx;
    this.outputGain = ctx.createGain();
    this.outputGain.gain.value = 0.0;
    this.outputGain.connect(destination);
  }

  getZones(): SampleZoneMeta[] {
    return this.zones.map(({ buffer: _b, ...rest }) => ({ ...rest }));
  }

  getLoadedCount(): number {
    return this.zones.filter((z) => Boolean(z.buffer)).length;
  }

  async addSampleFile(file: File, rpm: number, onLoad: boolean): Promise<SampleZoneMeta> {
    if (!this.ctx) {
      throw new Error('Initialize audio first before importing samples.');
    }
    const arrayBuffer = await file.arrayBuffer();
    const audioBuffer = await this.ctx.decodeAudioData(arrayBuffer);

    const meta: SampleZoneMeta = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name: file.name.replace(/\.(wav|ogg|mp3|flac|m4a)$/i, ''),
      rpm: Math.max(400, rpm),
      onLoad,
      fileName: file.name,
      buffer: audioBuffer,
    };
    this.zones.push(meta);
    this.zones.sort((a, b) => a.rpm - b.rpm);

    if (this.running) {
      this.restartLoops();
    }
    return { ...meta, buffer: undefined };
  }

  removeZone(id: string): void {
    this.zones = this.zones.filter((z) => z.id !== id);
    if (this.running) {
      this.restartLoops();
    }
  }

  clear(): void {
    this.stopLoops();
    this.zones = [];
  }

  private stopLoops(): void {
    for (const node of this.activeNodes) {
      try {
        node.source.stop();
        node.source.disconnect();
        node.gain.disconnect();
      } catch {
        // Already stopped
      }
    }
    this.activeNodes = [];
    this.running = false;
  }

  private restartLoops(): void {
    this.stopLoops();
    if (!this.ctx || !this.outputGain || this.zones.length === 0) return;

    const now = this.ctx.currentTime;
    for (const meta of this.zones) {
      if (!meta.buffer) continue;
      const source = this.ctx.createBufferSource();
      source.buffer = meta.buffer;
      source.loop = true;

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0, now);

      source.connect(gain);
      gain.connect(this.outputGain);
      source.start(now);

      this.activeNodes.push({ meta, source, gain });
    }
    this.running = true;
  }

  update(rpm: number, throttle: number, isActive: boolean, mixLevel: number): void {
    if (!this.ctx || !this.outputGain) return;
    const now = this.ctx.currentTime;

    if (this.activeNodes.length === 0 || !isActive || mixLevel <= 0.001) {
      this.outputGain.gain.setTargetAtTime(0, now, 0.04);
      if (!isActive && this.running) this.stopLoops();
      return;
    }

    if (isActive && !this.running && this.zones.length > 0) {
      this.restartLoops();
    }

    this.outputGain.gain.setTargetAtTime(mixLevel * 0.85, now, 0.03);

    // Smooth triangular RPM-zone & load crossfade
    let totalWeight = 0;
    const weights: number[] = [];
    for (let i = 0; i < this.activeNodes.length; i++) {
      const z = this.activeNodes[i].meta;
      const rpmRatio = Math.max(0.35, Math.min(2.4, rpm / Math.max(300, z.rpm)));
      this.activeNodes[i].source.playbackRate.setTargetAtTime(rpmRatio, now, 0.03);

      const octDist = Math.abs(Math.log2(Math.max(200, rpm) / Math.max(200, z.rpm)));
      const rpmWeight = Math.max(0, 1 - octDist * 1.45);
      const loadWeight = z.onLoad ? 0.25 + throttle * 0.75 : 1 - throttle * 0.65;
      const w = rpmWeight * rpmWeight * loadWeight;
      weights.push(w);
      totalWeight += w;
    }

    const norm = totalWeight > 0.001 ? 1 / totalWeight : 0;
    for (let i = 0; i < this.activeNodes.length; i++) {
      const target = weights[i] * norm;
      this.activeNodes[i].gain.gain.setTargetAtTime(target, now, 0.045);
    }
  }
}
