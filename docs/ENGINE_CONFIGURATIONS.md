# Engine Configuration Guide

All 20 engines live under `src/config/`:

- `src/config/automotive-v.ts` — Muscle V8, Supercharged V8, Flat-plane V8, Exotic V10, Grand Tourer V12, Grand Prix V10
- `src/config/automotive-inline.ts` — Air-cooled Flat-6, Turbo I6, Rally I5, Hot Hatch I4, Boxer-4 Turbo
- `src/config/rotary-motorcycle.ts` — Twin-Rotor 13B, Cruiser V-Twin, Superbike I4, Two-Stroke Dirt Bike
- `src/config/heavy-aircraft-exp.ts` — Semi-Truck Diesel, Radial Aircraft 9-Cyl, Fighter Aircraft V12, Two-Stroke 500 Triple, Experimental Quad-Rotor 26B

## Adding a New Engine

1. Define a new `EngineSpec` object implementing the interface in `src/types/engine.ts`.
2. Specify every cylinder's `firingEvents` entry:
   - `cylinder`: 1-based cylinder/rotor index
   - `angleDeg`: exact crank firing angle inside `[0, cycleDeg)`
   - `bank`: `0` (left / single) or `1` (right)
   - `runnerLengthM`: physical primary runner length in meters
   - `volumeScale`: optional subtle cylinder-to-cylinder acoustic weighting
3. Provide realistic `torqueCurve`, `flywheelInertia`, `gearRatios`, `idleRpm`, `redlineRpm`, `maxRpm`, and `acoustics` formant/envelope tuning.
4. Append the engine to one of the config arrays (automatically exported by `ENGINE_LIBRARY` in `src/config/index.ts`).
5. Run `npm test` — `tests/engine-configs.test.ts` and `tests/dsp-acoustics.test.ts` automatically validate the new engine's firing angles, 48 kHz stability, RMS audibility, and peak ceiling!

## Key Acoustic Parameters (`EngineAcousticProfile`)

| Field | Acoustic Effect |
| --- | --- |
| `attackMs` / `decayMs` / `tailMs` | Blowdown pulse sharpness and scavenging duration. |
| `brightness` / `metallicEdge` / `rasp` | Upper harmonic presence, metallic ping, and exhaust turbulence. |
| `subWeight` | Low-frequency body rumble and sub-harmonic depth. |
| `idleCov` / `camLope` | Cycle-to-cycle combustion instability and lumpy idle overlap. |
| `bankCrossMix` | Collector merge (`0` independent duals → `1` single collector). |
| `pipeLengthM` / `waveguideFeedback` / `waveguideDamping` | Primary exhaust pipe resonant pitch and chamber ring. |
| `formants` | Three peaking filter resonances sculpting the signature body tone. |
| `dieselKnock` | Metallic compression-ignition clatter burst strength. |
| `propBlades` | Number of aircraft propeller blades (`0` for ground vehicles). |
| `coolingFanGain` | Air-cooled cooling fan whirr intensity. |
| `expansionChamberQ` | High-Q metallic ring multiplier for two-stroke expansion chambers. |
