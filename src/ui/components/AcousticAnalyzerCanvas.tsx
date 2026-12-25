import React, { useEffect, useRef } from 'react';
import type { AudioEngine } from '../../audio/AudioEngine';

interface AcousticAnalyzerCanvasProps {
  audio: AudioEngine;
  mode: 'dual' | 'wave' | 'fft';
}

export const AcousticAnalyzerCanvas: React.FC<AcousticAnalyzerCanvasProps> = ({ audio, mode }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    let raf = 0;
    const render = (): void => {
      const canvas = canvasRef.current;
      if (canvas) {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const w = canvas.clientWidth;
        const h = canvas.clientHeight;
        if (w > 10 && h > 10) {
          if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
            canvas.width = Math.round(w * dpr);
            canvas.height = Math.round(h * dpr);
          }
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.save();
            ctx.scale(dpr, dpr);
            ctx.fillStyle = '#0B0D10';
            ctx.fillRect(0, 0, w, h);

            const { time, freq, rmsDb, peakDb, sampleRate } = audio.sampleWaveforms();

            // Subtle reference ticks
            ctx.strokeStyle = 'rgba(255,255,255,0.05)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(0, h * 0.5);
            ctx.lineTo(w, h * 0.5);
            ctx.stroke();

            // FFT Spectrum (log-spaced 30 Hz .. 16 kHz)
            if (mode === 'dual' || mode === 'fft') {
              const bars = 68;
              const fMin = 30;
              const fMax = 14000;
              const nyquist = sampleRate / 2;
              const topY = mode === 'dual' ? h * 0.38 : 14;
              const areaH = h - topY - 20;
              const barW = Math.max(2, w / bars - 2);

              for (let i = 0; i < bars; i++) {
                const t = i / (bars - 1);
                const fHz = fMin * Math.pow(fMax / fMin, t);
                const bin = Math.min(freq.length - 1, Math.max(0, Math.round((fHz / nyquist) * freq.length)));
                const db = freq[bin];
                const norm = Number.isFinite(db) ? Math.max(0, Math.min(1, (db + 92) / 84)) : 0;
                const bh = norm * areaH;
                const x = (i / bars) * w + 1;
                const y = h - 18 - bh;

                ctx.fillStyle =
                  norm > 0.78
                    ? '#EF4444'
                    : norm > 0.5
                      ? '#F59E0B'
                      : 'rgba(56, 189, 248, 0.75)';
                ctx.fillRect(x, y, barW, Math.max(1, bh));
              }

              // Frequency axis labels
              const labels = [50, 150, 500, 1500, 5000, 12000];
              ctx.font = '500 10px "JetBrains Mono", monospace';
              ctx.fillStyle = '#6C7686';
              ctx.textAlign = 'center';
              for (const lf of labels) {
                const frac = Math.log(lf / fMin) / Math.log(fMax / fMin);
                const lx = frac * w;
                ctx.fillText(lf >= 1000 ? `${lf / 1000}k` : `${lf}`, lx, h - 5);
              }
            }

            // Oscilloscope Waveform
            if (mode === 'dual' || mode === 'wave') {
              const centerY = mode === 'dual' ? h * 0.24 : h * 0.5;
              const ampScale = mode === 'dual' ? h * 0.22 : h * 0.42;
              ctx.beginPath();
              ctx.strokeStyle = '#38BDF8';
              ctx.lineWidth = 1.65;
              const step = Math.max(1, Math.floor(time.length / Math.max(120, Math.floor(w))));
              let started = false;
              for (let i = 0; i < time.length; i += step) {
                const x = (i / (time.length - 1)) * w;
                const y = centerY - time[i] * ampScale;
                if (!started) {
                  ctx.moveTo(x, y);
                  started = true;
                } else {
                  ctx.lineTo(x, y);
                }
              }
              ctx.stroke();
            }

            // Level badge
            ctx.font = '600 10px "JetBrains Mono", monospace';
            ctx.textAlign = 'right';
            ctx.fillStyle = peakDb > -2 ? '#EF4444' : '#9AA4B2';
            const rmsText = rmsDb <= -90 ? 'SILENT' : `RMS ${rmsDb.toFixed(1)} dB · PK ${peakDb.toFixed(1)} dB`;
            ctx.fillText(rmsText, w - 8, 14);

            ctx.restore();
          }
        }
      }
      raf = requestAnimationFrame(render);
    };

    raf = requestAnimationFrame(render);
    return () => cancelAnimationFrame(raf);
  }, [audio, mode]);

  return <canvas ref={canvasRef} style={{ width: '100%', height: '100%', display: 'block', borderRadius: 8 }} aria-label="Real-time audio waveform and FFT analyzer" />;
};
