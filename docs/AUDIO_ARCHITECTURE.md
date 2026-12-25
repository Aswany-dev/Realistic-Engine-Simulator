# Audio Synthesis & DSP Architecture

## Design Philosophy

Most basic engine simulators pitch-shift a single oscillator or loop recording. Realistic Engine Simulator instead models the **physical pulse timing, gas propagation, resonance, and mechanical sub-systems** that give real engines unmistakable acoustic identity.

## Signal Chain inside `EngineSynthKernel` (48 kHz Stereo)

1. **Crank-Angle & Exact Firing-Order Scheduler**
   - Tracks `crankAngleDeg` continuously modulo `cycleDeg` (`720°` for 4-stroke, `360°` for 2-stroke).
   - Triggers combustion pulse voices from a preallocated 32-slot pool whenever `crankAngleDeg` crosses a cylinder's exact `angleDeg`.
   - Applies stochastic cycle-to-cycle combustion variability (COV), cold-start roughness, and idle cam-lope modulation.
2. **Physical Pulse Synthesis**
   - Each pulse synthesizes an asymmetric blowdown envelope (fast exhaust-valve opening attack, dual-rate exponential decay + scavenging tail) with a downward pitch chirp and combustion turbulence noise.
   - A continuous crank-synchronous harmonic spine blends seamlessly underneath at high RPM so 10- and 12-cylinder screamers at 19,000 RPM remain dense and musical.
3. **Per-Bank Primary Runner Propagation Delay Lines**
   - Every firing event propagates through a ring buffer offset by `(runnerLengthM / waveSpeed) * sampleRate`, where exhaust wave speed tracks simulated exhaust gas temperature (`350–580 m/s`).
   - On the **Boxer Four Turbo**, Bank 0 (`~1.05 m`) and Bank 1 (`~0.41 m`) create a genuine ~1.4 ms offset before collector merge, generating the classic boxer rumble. Switching to Equal-Length headers equalizes both banks immediately.
4. **Bank Crossover Matrix & Dual Waveguide Resonator**
   - Mixes Left/Right banks according to header/collector topology (Independent Duals, H-Pipe, X-Pipe, Single Collector).
   - Routes each bank through a feedback waveguide delay line whose length scales with `pipeLengthM` and displacement. Feedback is strictly clamped to `[-0.84, 0.84]` with a 1-pole damping filter and soft `tanh` limiter inside the loop to guarantee unconditional stability.
5. **Engine-Specific Formants, Muffler & Saturation**
   - Three cascaded peaking biquad formant filters per bank sculpt each engine's acoustic body (e.g., 68 Hz radial sub-bass vs 850 / 1950 / 3700 Hz GP V10 metallic scream).
   - A chamber resonator and dynamic low-pass filter model muffler baffling and active exhaust valves.
   - Asymmetric `tanh` soft saturation adds authentic even/odd exhaust harmonics.
6. **Mechanical & Forced-Induction Layers**
   - **Supercharger**: Gear-coupled lobe-mesh harmonic whine (`Roots 3-lobe`, `Twin-Screw 4-lobe`, `Centrifugal`) scaled by `pulleyRatio` and load.
   - **Turbocharger**: Swept compressor blade whistle + bandpass air rush tied to turbo shaft spool; atmospheric hiss, quiet recirc, or flutter-surge BOV on lift-off.
   - **Diesel Knock & Jake Brake**: Short high-Q metallic TDC knock impulse (`~2.1 kHz`) strongest at idle/load, plus staccato compression-release hammering on coast-down.
   - **Intake Induction**: Bandpass air rush & valve pulse thump scaled by airbox / CAI / ITB / velocity stacks.
   - **Air-cooled Fan & Aircraft Propellers**: RPM-linked fan whirr and 3/4-blade propeller AM chop + aero wash.
   - **Starter Cranking**: Electric solenoid whine + rhythmic compression thumps before combustion catch flare.
   - **Overrun Pops**: Stochastic exhaust detonation pool on sharp throttle lifts and hard ignition-cut rev limiting.
7. **Safety & Output Bus**
   - Exponential parameter smoothing removes zipper noise.
   - 18 Hz DC blocker + finite-value guard + soft `tanh` ceiling prevent NaNs and clipping.
   - Stereo `ConvolverNode` room acoustics + `DynamicsCompressorNode` master limiter + dual `AnalyserNode`s.

## Hybrid Sample Layer

`src/audio/SampleLayerEngine.ts` allows importing user-owned, properly licensed or CC0 engine loop samples (WAV/OGG) tagged with reference RPM and on-load/off-load state. The layer crossfades smoothly by logarithmic RPM distance and load, blending with the DSP engine via the **Hybrid Sample Blend** slider.
