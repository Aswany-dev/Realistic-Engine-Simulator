import React, { useEffect, useMemo, useRef } from 'react';
import type { EngineSpec, EngineTuning, SimulationState } from '../../types/engine';
import { generateDynoCurve } from '../../physics/EnginePhysics';

interface DynoCurveCanvasProps {
  spec: EngineSpec;
  tuning: EngineTuning;
  simRef: React.MutableRefObject<SimulationState>;
  powerUnit: 'hp' | 'kw';
}

export const DynoCurveCanvas: React.FC<DynoCurveCanvasProps> = ({
  spec,
  tuning,
  simRef,
  powerUnit,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const curve = useMemo(() => generateDynoCurve(spec, tuning, 52), [spec, tuning]);
  const peaks = useMemo(() => {
    let maxNm = 1;
    let maxP = 1;
    for (const pt of curve) {
      if (pt.torqueNm > maxNm) maxNm = pt.torqueNm;
      const p = powerUnit === 'hp' ? pt.powerHp : pt.powerKw;
      if (p > maxP) maxP = p;
    }
    return { maxNm, maxP };
  }, [curve, powerUnit]);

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

            const padL = 12;
            const padR = 12;
            const padT = 18;
            const padB = 22;
            const plotW = w - padL - padR;
            const plotH = h - padT - padB;
            const minRpm = curve[0]?.rpm ?? spec.idleRpm;
            const maxRpm = curve[curve.length - 1]?.rpm ?? spec.redlineRpm;
            const span = Math.max(100, maxRpm - minRpm);

            // Subtle horizontal reference lines
            ctx.strokeStyle = 'rgba(255,255,255,0.06)';
            ctx.lineWidth = 1;
            for (let g = 0; g <= 3; g++) {
              const gy = padT + (plotH * g) / 3;
              ctx.beginPath();
              ctx.moveTo(padL, gy);
              ctx.lineTo(w - padR, gy);
              ctx.stroke();
            }

            const yScaleMax = Math.max(peaks.maxNm, peaks.maxP) * 1.12;
            const xOf = (rpm: number): number => padL + ((rpm - minRpm) / span) * plotW;
            const yOf = (val: number): number => padT + plotH - (val / yScaleMax) * plotH;

            // Torque curve (amber)
            ctx.beginPath();
            curve.forEach((pt, idx) => {
              const x = xOf(pt.rpm);
              const y = yOf(pt.torqueNm);
              if (idx === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
            });
            ctx.strokeStyle = '#F59E0B';
            ctx.lineWidth = 2.1;
            ctx.stroke();

            // Power curve (cyan)
            ctx.beginPath();
            curve.forEach((pt, idx) => {
              const x = xOf(pt.rpm);
              const y = yOf(powerUnit === 'hp' ? pt.powerHp : pt.powerKw);
              if (idx === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
            });
            ctx.strokeStyle = '#38BDF8';
            ctx.lineWidth = 2.1;
            ctx.stroke();

            // Live RPM crosshair
            const liveRpm = Math.max(minRpm, Math.min(maxRpm, simRef.current.rpm));
            const cx = xOf(liveRpm);
            ctx.strokeStyle = 'rgba(238, 241, 245, 0.5)';
            ctx.setLineDash([4, 4]);
            ctx.beginPath();
            ctx.moveTo(cx, padT);
            ctx.lineTo(cx, padT + plotH);
            ctx.stroke();
            ctx.setLineDash([]);

            // Legend
            ctx.font = '600 10px "JetBrains Mono", monospace';
            ctx.textAlign = 'left';
            ctx.fillStyle = '#38BDF8';
            ctx.fillText(`PWR ${Math.round(peaks.maxP)} ${powerUnit.toUpperCase()}`, padL + 4, 12);
            ctx.fillStyle = '#F59E0B';
            ctx.fillText(`TRQ ${Math.round(peaks.maxNm)} NM`, padL + 104, 12);

            ctx.fillStyle = '#6C7686';
            ctx.textAlign = 'left';
            ctx.fillText(`${Math.round(minRpm)} RPM`, padL, h - 6);
            ctx.textAlign = 'right';
            ctx.fillText(`${Math.round(maxRpm)} RPM`, w - padR, h - 6);

            ctx.restore();
          }
        }
      }
      raf = requestAnimationFrame(render);
    };

    raf = requestAnimationFrame(render);
    return () => cancelAnimationFrame(raf);
  }, [curve, peaks, powerUnit, simRef, spec.idleRpm, spec.redlineRpm]);

  return <canvas ref={canvasRef} style={{ width: '100%', height: '100%', display: 'block', borderRadius: 8 }} aria-label="Dynamic power and torque dyno curve" />;
};
