import { EngineSynthKernel, type DspRuntimeParams } from '../dsp/EngineSynthKernel';
import type { EngineSpec, EngineTuning } from '../../types/engine';

interface AudioWorkletProcessorBase {
  readonly port: MessagePort;
  process(inputs: Float32Array[][], outputs: Float32Array[][], parameters: Record<string, Float32Array>): boolean;
}

declare const sampleRate: number;
declare const AudioWorkletProcessor: {
  prototype: AudioWorkletProcessorBase;
  new (): AudioWorkletProcessorBase;
};
declare function registerProcessor(name: string, processorCtor: new () => AudioWorkletProcessorBase): void;

type WorkletMessage =
  | { type: 'init'; spec: EngineSpec; tuning: EngineTuning }
  | { type: 'reconfigure'; spec: EngineSpec; tuning: EngineTuning; clearBuffers?: boolean }
  | { type: 'params'; params: Partial<DspRuntimeParams> };

class EngineDspProcessor extends AudioWorkletProcessor {
  private kernel: EngineSynthKernel | null = null;

  constructor() {
    super();
    this.port.onmessage = (event: MessageEvent<WorkletMessage>) => {
      const msg = event.data;
      if (msg.type === 'init') {
        this.kernel = new EngineSynthKernel(sampleRate, msg.spec, msg.tuning);
      } else if (msg.type === 'reconfigure') {
        if (this.kernel) {
          this.kernel.reconfigure(msg.spec, msg.tuning, Boolean(msg.clearBuffers));
        } else {
          this.kernel = new EngineSynthKernel(sampleRate, msg.spec, msg.tuning);
        }
      } else if (msg.type === 'params' && this.kernel) {
        this.kernel.setRuntimeParams(msg.params);
      }
    };
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const output = outputs[0];
    if (!output || output.length === 0) return true;

    const outL = output[0];
    const outR = output[1] ?? output[0];

    if (!this.kernel) {
      outL.fill(0);
      if (outR !== outL) outR.fill(0);
      return true;
    }

    this.kernel.processBlock(outL, outR, outL.length);
    return true;
  }
}

registerProcessor('engine-dsp-processor', EngineDspProcessor);
