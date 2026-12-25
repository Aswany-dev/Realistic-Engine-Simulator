# Changelog

All notable releases of **Realistic Engine Simulator** follow [Semantic Versioning](https://semver.org/) (`MAJOR.MINOR.PATCH`).

## [1.2.0] - 2026-12-25

### Intelligent Differential Updates (Delta Patching) & Modular Packaging
- **Modular, Delta-Friendly Desktop Packaging**: Switched from monolithic `app.asar` to unpacked discrete modules (`vendor-react.js`, `engine-configs.js`, `dashboard.js`, `dashboard.css`, `worklets/engine-dsp-processor.js`, `config/engine-configs.json`, `audio-library/catalog.json`, `dist-electron/*.cjs`) with deterministic on-disk filenames and `resources/app-manifest.json` stamped automatically during `afterPack`.
- **Zero-Dependency `RESDELTA v1` Binary Diff Codec**: Pure TypeScript rolling-hash binary diff/patch engine with bsdiff-style residual `DIFF` coding and native Zstandard compression (with Brotli fallback) plus `RSPK v1` archive containers enforcing strict path-traversal rejection and per-entry SHA-256 verification.
- **4-Tier Intelligent Update Planner**: Automatically selects the smallest safe path: (1) direct binary delta (`.respatch`), (2) shortest-byte multi-hop patch chain via Dijkstra (`v1.2.0 → v1.2.1 → v1.2.5`), (3) selective modular file sync (standalone versioned audio-library assets + `app-layer-<ver>.respack` when core runtime is unchanged), or (4) full Windows installer fallback with an explicit user-facing reason when required (legacy ASAR upgrade, portable EXE, missing/corrupted core files, unwritable install dir, or patch ≥ 70% of full installer).
- **Transactional Staging, Backup & Automatic Rollback**: Downloads only changed patches into `%APPDATA%\Realistic Engine Simulator\updates\staging-<version>`, verifies SHA-256 checksums, applies patches to isolated copies, verifies every resulting file against the new manifest, backs up files before committing while the app is closed (`apply-update.ps1`), removes obsolete files, preserves all user settings/presets, and automatically rolls back on any write or verification error.
- **Automated Release Pipeline**: GitHub Actions now publishes `update-manifest-<version>.json`, `app-layer-<version>.respack`, `delta-<prev>-to-<version>.respatch`, standalone changed audio assets, `SHA256SUMS.txt`, and fallback `Setup`/`Portable` EXEs while preserving all prior releases.
- **Differential Update UI & Statistics**: The Update window and Settings panel now display strategy badges (`DELTA PATCH`, `CHAINED DELTA`, `MODULAR FILE SYNC`, `FULL INSTALLER`), Full Update vs. Actual Download vs. Data Saved (`%`), changed/added/removed/skipped file counts, multi-hop version chains, changed module chips, live patch progress, fallback explanations, and an explicit **Switch to Full Installer** control on patch failures.

> **Upgrading from v1.0.0 / v1.1.0:** This release transitions from monolithic `app.asar` packaging to the modular unpacked layout, so installing `v1.2.0` requires one final full update. Starting from `v1.2.0`, every future release delivers tiny binary delta patches (often a few KB instead of ~116 MB).

## [1.1.0] - 2026-12-25

### Realistic Audio Engine & Cold-Start Overhaul
- **Physical Blowdown Pressure Synthesis**: Removed artificial sine-chirp drum oscillators and continuous sine buzzer harmonics. Exhaust note now emerges organically from asymmetric valve-blowdown pressure pulses, negative scavenging troughs, and pressure-modulated pink/brown turbulent gas-jet noise.
- **True Per-Cylinder Scatter-Write Runner Delays**: Every cylinder now injects combustion pulses into its bank collector at its exact physical primary runner delay offset (`runnerLengthM`), bringing authentic multi-runner phase interference to Boxer-4 UEL, Cross-plane V8, and Equal-Length headers.
- **Staggered Open-Pipe Waveguides & Dynamic Filtering**: Replaced sterile metallic comb ringing with damped staggered dual-tap waveguides (`0.58×` mid-pipe + inverted `1.0×` open-tailpipe rarefaction) and dynamic load-/throttle-/flare-coupled exhaust low-pass filtering.
- **Authentic 4-Stage Cold Start & Shutoff**: Added a dedicated **Cold Start (`C`)** button and live phase indicator (`PRIME` → `CRANKING` → `COLD BARK` → `COLD IDLE` → `WARM` → `SHUTOFF`). Includes key-on relay click + fuel pump prime hum, Bendix solenoid clack, brushed-DC starter pinion whine modulated by real compression-stroke torque drag, unfired compression air-chugs, early sputtering catches, explosive retarded-timing cold-start bark flare (no RPM teleportation!), organic idle-air hunting, and compression-pulsed shutoff spin-down.
- **Organic Intake, Mechanical & Forced Induction**: Added crank-synchronized intake valve suction pulses with throttle-stab roar (`BWAAAH!`), subtle valvetrain/injector tick sheen, turbulent airflow turbo whistle with jittered shimmer & decaying BOV/flutter surge, multi-harmonic filtered helical supercharger whine, and warmed multi-sample room impulse responses.

## [1.0.0] - 2026-12-25

### Highlights
- **Windows 10/11 Desktop Release**: Standalone NSIS Setup Installer (`Realistic-Engine-Simulator-Setup-1.0.0.exe`) and single-file Portable executable (`Realistic-Engine-Simulator-Portable-1.0.0.exe`) — no Node.js, Python, or developer tools required.
- **Built-in Automatic Update System**: Connects to official GitHub Releases over HTTPS, compares SemVer strictly (prevents accidental downgrades), streams downloads with resume/pause/cancel/retry recovery, verifies SHA-256 checksums against `SHA256SUMS.txt` plus Windows Authenticode signatures when signed, safely closes before installing, preserves all user settings and presets, and automatically restarts after updating.
- **20 Physically Modeled Engines**: Real-time 48 kHz stereo `AudioWorklet` DSP core covering Cross-plane V8, Supercharged V8, Flat-plane V8, Exotic V10, GT V12, Grand Prix V10 (19,000 RPM), Air-cooled Flat-6, Turbo Inline-6, Rally Inline-5, Hot Hatch Inline-4, Boxer-4 Turbo (physical UEL header delay), Twin-rotor 13B, Cruiser V-twin (`315°/405°`), Superbike Inline-4, Two-stroke Dirt Bike, Semi-truck Diesel (TDC knock & Jake brake), 9-cylinder Radial Aircraft, Fighter Aircraft V12, Two-stroke 500 Triple, and Experimental Quad-Rotor 26B.
- **Motorsport Telemetry Dashboard**: High-DPI animated tachometer with shift lights, live firing-order cylinder cutaway, dynamic power/torque dyno curve, waveform oscilloscope & FFT spectrum analyzer, full keyboard & GUI pedal controls, JSON preset manager, and optional hybrid WAV/OGG sample layer.

### Downloads & Integrity
- Installer: `Realistic-Engine-Simulator-Setup-1.0.0.exe`
- Portable: `Realistic-Engine-Simulator-Portable-1.0.0.exe`
- Verification manifest: `SHA256SUMS.txt`
