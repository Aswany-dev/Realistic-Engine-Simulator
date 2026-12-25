# Changelog

All notable releases of **Realistic Engine Simulator** follow [Semantic Versioning](https://semver.org/) (`MAJOR.MINOR.PATCH`).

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
