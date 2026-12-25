import React, { useEffect, useRef } from 'react';
import type { EngineSpec, EngineTuning, SimulationState } from '../../types/engine';
import { Transmission } from '../../physics/Transmission';

interface TachometerCanvasProps {
  spec: EngineSpec;
  tuning: EngineTuning;
  simRef: React.MutableRefObject<SimulationState>;
  speedUnit: 'kmh' | 'mph';
}

const transmission = new Transmission();

export const TachometerCanvas: React.FC<TachometerCanvasProps> = ({
  spec,
  tuning,
  simRef,
  speedUnit,
}) => {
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
            ctx.clearRect(0, 0, w, h);

            const st = simRef.current;
            const maxRpm = spec.maxRpm;
            const redline = Math.min(maxRpm, tuning.revLimiterRpm);
            const rpm = Math.max(0, Math.min(maxRpm, st.rpm));

            // Top RPM LED shift-light strip
            const ledCount = 14;
            const stripW = Math.min(w - 28, 300);
            const stripX = (w - stripW) / 2;
            const stripY = 8;
            const ledGap = 5;
            const ledW = (stripW - ledGap * (ledCount - 1)) / ledCount;
            const shiftProgress = Math.max(0, (rpm - redline * 0.55) / Math.max(1, redline * 0.45));

            for (let i = 0; i < ledCount; i++) {
              const frac = (i + 1) / ledCount;
              const lit = st.ignitionState === 'RUNNING' && shiftProgress >= frac * 0.92;
              const blinkOff = st.revLimiterActive && Math.floor(performance.now() / 65) % 2 === 0;
              const baseColor = i < 5 ? '#22C55E' : i < 10 ? '#F59E0B' : '#EF4444';
              ctx.fillStyle = lit && !blinkOff ? baseColor : '#222833';
              ctx.beginPath();
              ctx.roundRect(stripX + i * (ledW + ledGap), stripY, ledW, 7, 2);
              ctx.fill();
            }

            const cx = w / 2;
            const cy = h * 0.56;
            const radius = Math.min(w * 0.36, h * 0.41);

            const startAng = Math.PI * 0.78;
            const endAng = Math.PI * 2.22;
            const sweep = endAng - startAng;

            // Subtle machined bezel track
            ctx.beginPath();
            ctx.arc(cx, cy, radius + 8, startAng, endAng);
            ctx.strokeStyle = '#1E242E';
            ctx.lineWidth = 8;
            ctx.lineCap = 'butt';
            ctx.stroke();

            // Outer background ring
            ctx.beginPath();
            ctx.arc(cx, cy, radius, startAng, endAng);
            ctx.strokeStyle = '#262D38';
            ctx.lineWidth = 10;
            ctx.stroke();

            // Amber caution & redline arc
            const amberStart = startAng + sweep * ((redline * 0.85) / maxRpm);
            const redStart = startAng + sweep * (redline / maxRpm);
            ctx.beginPath();
            ctx.arc(cx, cy, radius, amberStart, redStart);
            ctx.strokeStyle = 'rgba(245, 158, 11, 0.55)';
            ctx.lineWidth = 10;
            ctx.stroke();

            ctx.beginPath();
            ctx.arc(cx, cy, radius, redStart, endAng);
            ctx.strokeStyle = 'rgba(239, 68, 68, 0.8)';
            ctx.lineWidth = 10;
            ctx.stroke();

            // Live illuminated RPM progress arc
            const rpmAng = startAng + sweep * (rpm / maxRpm);
            if (rpm > 10) {
              ctx.beginPath();
              ctx.arc(cx, cy, radius, startAng, rpmAng);
              ctx.strokeStyle =
                rpm >= redline * 0.96
                  ? '#EF4444'
                  : rpm >= redline * 0.82
                    ? '#F59E0B'
                    : '#38BDF8';
              ctx.lineWidth = 6;
              ctx.stroke();
            }

            // Major & minor dial ticks scaled neatly per engine
            const stepRpm =
              maxRpm <= 3500 ? 500 : maxRpm <= 10500 ? 1000 : maxRpm <= 14500 ? 2000 : 2000;
            const minorDiv = stepRpm >= 2000 ? 4 : 5;
            const totalTicks = Math.floor(maxRpm / (stepRpm / minorDiv));

            for (let t = 0; t <= totalTicks; t++) {
              const val = t * (stepRpm / minorDiv);
              if (val > maxRpm) break;
              const isMajor = val % stepRpm === 0;
              const a = startAng + sweep * (val / maxRpm);
              const rOut = radius - 8;
              const rIn = isMajor ? radius - 18 : radius - 12;
              ctx.beginPath();
              ctx.moveTo(cx + Math.cos(a) * rIn, cy + Math.sin(a) * rIn);
              ctx.lineTo(cx + Math.cos(a) * rOut, cy + Math.sin(a) * rOut);
              ctx.strokeStyle = val >= redline ? '#EF4444' : isMajor ? '#CBD5E1' : '#475569';
              ctx.lineWidth = isMajor ? 2 : 1;
              ctx.stroke();

              if (isMajor) {
                const labelR = radius - 30;
                const label = maxRpm <= 3500 ? (val / 1000).toFixed(1) : String(Math.round(val / 1000));
                ctx.font = '600 11px "JetBrains Mono", monospace';
                ctx.fillStyle = val >= redline ? '#EF4444' : '#9AA4B2';
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(label, cx + Math.cos(a) * labelR, cy + Math.sin(a) * labelR);
              }
            }

            // Needle
            ctx.save();
            ctx.translate(cx, cy);
            ctx.rotate(rpmAng);
            ctx.beginPath();
            ctx.moveTo(-12, -2.2);
            ctx.lineTo(radius - 11, -0.6);
            ctx.lineTo(radius - 11, 0.6);
            ctx.lineTo(-12, 2.2);
            ctx.closePath();
            ctx.fillStyle = rpm >= redline * 0.96 ? '#EF4444' : '#F59E0B';
            ctx.fill();
            ctx.restore();

            // Center hub cap & gear badge
            ctx.beginPath();
            ctx.arc(cx, cy, 9, 0, Math.PI * 2);
            ctx.fillStyle = '#0D0F12';
            ctx.fill();
            ctx.strokeStyle = '#343D4C';
            ctx.lineWidth = 2;
            ctx.stroke();

            // Digital RPM readout
            ctx.font = '700 30px "JetBrains Mono", monospace';
            ctx.fillStyle = st.revLimiterActive ? '#EF4444' : '#EEF1F5';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(Math.round(rpm).toString(), cx, cy + 32);

            ctx.font = '600 9.5px "Inter", sans-serif';
            ctx.fillStyle = '#6C7686';
            ctx.fillText('RPM', cx, cy + 50);

            // Gear box pill inside lower dial
            const gearText = transmission.formatGear(st.gear, spec.isAircraft);
            ctx.fillStyle = '#1B2028';
            ctx.strokeStyle = st.autoTransmission ? 'rgba(56, 189, 248, 0.45)' : 'rgba(245, 158, 11, 0.45)';
            ctx.lineWidth = 1.4;
            ctx.beginPath();
            ctx.roundRect(cx - 76, cy + 62, 62, 28, 6);
            ctx.fill();
            ctx.stroke();
            ctx.font = '700 16px "Barlow Condensed", sans-serif';
            ctx.fillStyle = '#EEF1F5';
            ctx.fillText(gearText, cx - 45, cy + 76);

            // Speed readout next to gear
            const spd = speedUnit === 'mph' ? st.speedKmh * 0.621371 : st.speedKmh;
            ctx.fillStyle = '#1B2028';
            ctx.strokeStyle = '#252B36';
            ctx.beginPath();
            ctx.roundRect(cx - 4, cy + 62, 82, 28, 6);
            ctx.fill();
            ctx.stroke();
            ctx.font = '700 14px "JetBrains Mono", monospace';
            ctx.fillStyle = '#EEF1F5';
            ctx.fillText(`${Math.round(spd)}`, cx + 24, cy + 76);
            ctx.font = '600 8.5px "Inter", sans-serif';
            ctx.fillStyle = '#6C7686';
            ctx.fillText(speedUnit === 'mph' ? 'MPH' : spec.isAircraft ? 'KTS' : 'KM/H', cx + 59, cy + 77);

            ctx.restore();
          }
        }
      }
      raf = requestAnimationFrame(render);
    };

    raf = requestAnimationFrame(render);
    return () => cancelAnimationFrame(raf);
  }, [spec, tuning.revLimiterRpm, simRef, speedUnit]);

  return <canvas ref={canvasRef} style={{ width: '100%', height: '100%', display: 'block' }} aria-label="Animated RPM tachometer" />;
};
