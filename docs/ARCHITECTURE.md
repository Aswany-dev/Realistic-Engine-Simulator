# Software Architecture

Realistic Engine Simulator is divided into **10 cohesive, decoupled TypeScript modules** communicating through strict data contracts in [`src/types/engine.ts`](../src/types/engine.ts):

| # | Module | Directory / File | Responsibility |
| --- | --- | --- | --- |
| 1 | Engine Configurations | `src/config/*.ts` | Declarative specifications for all 20 engines (firing angles, runner lengths, inertia, torque curves, formants). |
| 2 | Engine Physics | `src/physics/EnginePhysics.ts` | Torque curve interpolation, boost/supercharger thermodynamics, thermal/oil dynamics, starter cranking, rev limiter, Jake brake, Auto-Drive. |
| 3 | Transmission Simulation | `src/physics/Transmission.ts` | Gear ratios, speed/RPM coupling, manual/auto shifting, downshift rev-matching blips, traction control torque limits. |
| 4 | Exhaust Simulation | `src/exhaust/ExhaustModel.ts` | Physical bank runner delay computation (UEL vs EL), waveguide feedback clamping, muffler cutoff, chamber resonance, frequency response plotting. |
| 5 | Audio Engine | `src/audio/AudioEngine.ts`, `src/audio/dsp/EngineSynthKernel.ts`, `src/audio/worklet/engine-dsp-processor.ts` | Zero-allocation 48 kHz stereo `AudioWorklet` DSP core + `SampleLayerEngine` hybrid crossfading + `setSinkId` routing. |
| 6 | Audio Effects | `src/audio/AudioEffects.ts` | Procedural stereo room impulse responses for 5 acoustic environments, master limiting, waveform/FFT analysis taps. |
| 7 | Input Controller | `src/input/InputController.ts` | Keyboard bindings (`W/S/Z/X/Space/E/G/T/A/Q`) with editable-target guards merged seamlessly with GUI pedals. |
| 8 | Preset Manager | `src/presets/PresetManager.ts` | 7 curated built-in tunes matching `presets/*.json`, `localStorage` persistence, validated JSON import/export. |
| 9 | Settings | `src/settings/SettingsManager.ts` | Persistent volume, acoustic environment, output device ID, units (`km/h`/`mph`, `HP`/`kW`), and hybrid mix level. |
| 10 | Dashboard UI | `src/ui/components/*.tsx` | High-DPI Canvas telemetry instruments (Tachometer, Firing Sequence, Dyno Curve, Waveform/FFT Analyzer) + Library, Tuning, Presets, and Audio views. |

## Data Flow

```text
InputController (keyboard + GUI pedals)
       │
       ▼
SimulationLoop (60 Hz rAF)
       ├──► EnginePhysics + Transmission ──► SimulationState
       │                                           │
       ▼                                           ▼
AudioEngine ──► postMessage ──► EngineSynthKernel (AudioWorklet @ 48 kHz)
       │                              │
       ├── SampleLayerEngine ─────────┤
       ▼                              ▼
ConvolverNode (5 environments) ──► DynamicsCompressor (limiter) ──► AnalyserNodes ──► Speakers
```

## Worklet Build Pipeline

`scripts/build-worklet.mjs` uses `esbuild` to bundle `src/audio/worklet/engine-dsp-processor.ts` (including `EngineSynthKernel` and `ExhaustModel`) into a self-contained IIFE script at `public/worklets/engine-dsp-processor.js`. This runs automatically before `npm run dev` and `npm run build`.

Because `EngineSynthKernel` has zero DOM or Web Audio dependencies, the exact same DSP kernel executes inside Vitest (`tests/dsp-acoustics.test.ts`) to run deterministic 48 kHz offline acoustic regression tests on all 20 engines.
