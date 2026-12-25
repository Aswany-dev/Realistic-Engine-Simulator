# Realistic Engine Simulator

A standalone, real-time acoustic engine sound simulator and motorsport telemetry laboratory featuring **20 physically modeled engines**—from cross-plane American V8s and 19,000 RPM Grand Prix V10s to unequal-length Boxer-4 turbos, bridge-ported Wankel rotaries, two-stroke expansion chambers, heavy Jake-braking diesels, and 28-liter radial aircraft engines.

Every built-in engine sound is synthesized in real time at **48 kHz stereo** inside a dedicated zero-allocation `AudioWorkletProcessor` using crank-angle firing-order scheduling, physical exhaust-runner propagation delays, waveguide resonators, engine-specific acoustic formants, and coupled mechanical/forced-induction layers. No copyrighted recordings are bundled, and an optional **Hybrid Sample Layer** lets you import your own licensed or CC0 WAV/OGG RPM loops.

![Dyno & Telemetry Dashboard — Cross-plane Muscle V8](docs/screenshots/dashboard-v8.png)

## Key Acoustic & Simulation Highlights

- **20 Distinct Engine Architectures** — Each defined declaratively via firing-order crank angles, bank geometry, primary runner lengths, rotational inertia, torque curve, and 3-band acoustic formant resonances (never one generic pitch-shifted sound).
- **Real-Time Physical Audio Architecture**:
  - Sample-accurate crank-angle firing scheduler (`720°` 4-stroke and `360°` 2-stroke cycles).
  - Genuine **Cross-plane V8** (`270°/180°/90°/180°` per-bank unevenness) vs **Flat-plane V8** (`180°` even per bank).
  - Genuine **Boxer-4 UEL Rumble** via physical primary runner delay lines (`1.06 m` vs `0.40 m`, ~1.4 ms propagation offset before collector merge). Switch headers to **Equal-Length** to hear the delay disappear immediately.
  - **Supercharger whine** (Roots 3-lobe, Twin-Screw 4-lobe, Centrifugal) coupled to RPM & pulley ratio.
  - **Turbocharger spool & blow-off valve** (recirculating, atmospheric hiss, compressor surge flutter).
  - **Diesel compression-ignition TDC knock** + staccato **Jake Brake** compression-release coast hammering.
  - **Two-stroke tuned expansion chambers**, **air-cooled cooling fan whirr**, and **aircraft 3/4-blade propeller wash**.
  - Stereo **ConvolverNode** acoustic environments: *Dyno Test Cell*, *Trackside Pit Wall*, *Concrete Tunnel*, *Driver Cabin*, and *Dry Anechoic Lab*.
- **Motorsport Telemetry Dashboard**:
  - High-DPI 60fps animated tachometer scaling dynamically per engine (2,600 RPM radial to 19,600 RPM GP V10) with shift lights.
  - Live firing-order cylinder cutaway visualizer (V, Flat, Inline, Rotary, and 9-Cyl Radial).
  - Real-time waveform oscilloscope & log-spaced FFT spectrum analyzer.
  - Dynamic torque & power dyno curve responding live to exhaust, displacement, turbo boost, and supercharger pulley tuning.
- **Full Keyboard & Touch/Mouse Controls** + **JSON Preset Manager** + **Optional Hybrid Sample Layer**.

## Screenshots

| Engine Library (20 Engines) | Live Acoustic Tuning |
| --- | --- |
| ![Engine Library](docs/screenshots/engine-library.png) | ![Acoustic Tuning](docs/screenshots/acoustic-tuning.png) |

| Grand Prix V10 Telemetry (19,000 RPM) |
| --- |
| ![Grand Prix V10 Dashboard](docs/screenshots/dashboard-f1-v10.png) |

## Engine Library (20 Configurations)

### Automotive
1. **Muscle V8 (Cross-plane)** — `6.2L OHV-90`, `1-8-4-3-6-5-7-2`, uneven bank cadence & cam lope
2. **Supercharged V8** — `6.2L TVS-2700`, twin-screw positive-displacement whine
3. **Flat-plane V8** — `4.5L DOHC-180`, `1-5-3-7-4-8-2-6`, sharp 180° per-bank exotic scream
4. **Exotic V10** — `5.2L V10-90`, odd-firing `54°/90°` warble
5. **Grand Tourer V12** — `6.5L V12-65`, silky 60° 6th/12th-order harmonic trumpet
6. **Grand Prix V10** — `3.0L F1-V10`, even 72° firing, 19,000 RPM redline
7. **Air-cooled Flat-six** — `3.6L AIR-H6`, dry finned resonance & cooling fan whirr
8. **Turbocharged Inline-six** — `3.0L T-I6`, turbine-smoothed exhaust + flutter surge BOV
9. **Rally Five-cylinder** — `2.5L T-I5`, 144° half-order warble + anti-lag overrun pops
10. **Hot Hatch Inline-four** — `2.0L T-I4`, snappy small-turbo spool & shift crackles
11. **Boxer Four Turbo** — `2.5L T-H4`, physical UEL runner delay rumble
12. **Twin-rotor Rotary** — `1.3L 13B-TT`, peripheral-port overlap idle "brap" & twin-turbo scream

### Motorcycles
13. **Cruiser V-twin** — `1.8L 45° V2`, authentic `315° / 405°` firing split
14. **Superbike Four-cylinder** — `1.0L SBK-I4`, 16,500 RPM ram-air screamer
15. **Two-stroke Dirt Bike** — `249cc 2T-1`, 360° firing + high-Q expansion chamber

### Heavy Diesel, Aircraft & Experimental
16. **Semi-truck Diesel** — `14.8L VGT-I6`, metallic TDC knock + Jake Brake
17. **Radial Aircraft Engine** — `28L R-1820`, 9-cyl loping sub-bass + 3-blade prop wash
18. **Fighter Aircraft V12** — `27L V12-SC`, open short stubs + centrifugal blower + 4-blade prop
19. **Two-stroke 500 Triple** — `498cc 2T-I3`, 120° 2-stroke GP triple scream
20. **Experimental Quad-Rotor** — `2.6L 26B-4R`, 90° phased 4-rotor prototype soprano wail

## Controls

| Key | Action |
| --- | --- |
| `W` / `↑` | Throttle pedal |
| `S` / `↓` | Brake / load pedal |
| `X` | Gear up |
| `Z` | Gear down (with rev-match blip) |
| `Space` | Momentary rev blip |
| `E` | Start / stop ignition |
| `C` | Physical 4-stage cold start sequence |
| `G` | Toggle Automatic / Manual transmission |
| `T` | Toggle Traction Control |
| `A` | Toggle Auto-Drive dyno cycle |
| `Q` | Kill engine / stop simulation |

Every action also has a clickable GUI button and holdable pointer-capture pedal.

## Windows Desktop App & Differential Delta Updates (Windows 10 / 11)

Download pre-built standalone Windows executables from the **[GitHub Releases page](https://github.com/Aswany-dev/Realistic-Engine-Simulator/releases)** — no Node.js, Python, or developer dependencies required:

- **`Realistic-Engine-Simulator-Setup-<version>.exe`** — Guided NSIS installer with modular unpacked packaging (`modular-unpacked-v1`), Start Menu & Desktop shortcuts, custom icon, version metadata, and preserved `%APPDATA%` user settings/presets.
- **`Realistic-Engine-Simulator-Portable-<version>.exe`** — Single-file portable app (no install needed).
- **`update-manifest-<version>.json`**, **`app-layer-<version>.respack`**, **`delta-<from>-to-<version>.respatch`** — Differential update manifest, modular app layer, and compact Zstandard binary delta patches (`RESDELTA v1`) so normal updates download only changed bytes instead of ~116 MB.
- **`SHA256SUMS.txt`** — Cryptographic SHA-256 verification manifest covering every release asset.

Once installed (from `v1.2.0` onward), the built-in **Software Updates** system (**Settings & Updates**) connects to GitHub Releases over HTTPS, selects the smallest safe path (direct delta, Dijkstra multi-hop chain, selective modular file sync, or explicit full-installer fallback), verifies SHA-256 checksums before and after patching copies in staging, displays Full vs. Actual Download and Data Saved (`%`), applies updates safely with backup and automatic rollback, preserves all saved presets/settings, and restarts automatically.

![Settings & Software Updates](docs/screenshots/updates-settings.png)

## Installation & Running from Source

Requires **Node.js 20+** (or **Bun 1.1+**).

```bash
git clone https://github.com/Aswany-dev/Realistic-Engine-Simulator.git
cd Realistic-Engine-Simulator
npm install
npm run dev
```

Build the desktop Electron bundles & Windows executables locally (Windows host recommended):

```bash
npm run build:desktop
npm run package:win
```

For a web production build and local server:

```bash
npm run build
npm start
# Open http://localhost:8080
```

Run the automated test, typecheck & 48 kHz offline acoustic verification suite:

```bash
npm test
npm run typecheck
```

## Documentation

- [Architecture Overview](docs/ARCHITECTURE.md)
- [Audio Synthesis & DSP Architecture](docs/AUDIO_ARCHITECTURE.md)
- [Engine Configuration Guide](docs/ENGINE_CONFIGURATIONS.md)
- [Windows Release, Installer & Automatic Updater Guide](docs/WINDOWS_RELEASE_AND_UPDATES.md)
- [Changelog](CHANGELOG.md)
- Example preset files live in [`presets/`](presets/)

## Audio Provenance & Licensing

- Source code is licensed under the **MIT License** ([`LICENSE`](LICENSE)).
- All bundled engine sounds are **100% real-time procedural physical models** — no copyrighted or unlicensed audio recordings are included in this repository, and the UI explicitly labels synthesis vs user-loaded hybrid samples.

## Current Limitations

- `setSinkId()` output device routing depends on browser support (Chromium/Edge and the Windows desktop app support it; Safari/Firefox fall back to system default with a clear banner).
- Audio playback requires a user gesture (`Start Ignition`, `Auto-Drive`, or key press) per browser autoplay policies.
- Optional Windows Authenticode code signing requires `WIN_CSC_LINK` and `WIN_CSC_KEY_PASSWORD` secrets in GitHub Actions; unsigned builds are still strictly verified against official GitHub HTTPS and `SHA256SUMS.txt`.
