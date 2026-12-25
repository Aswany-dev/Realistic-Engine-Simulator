import React, { useEffect, useRef } from 'react';
import type { EngineSpec, SimulationState } from '../../types/engine';

interface CylinderVisualizerCanvasProps {
  spec: EngineSpec;
  simRef: React.MutableRefObject<SimulationState>;
}

export const CylinderVisualizerCanvas: React.FC<CylinderVisualizerCanvasProps> = ({ spec, simRef }) => {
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

            const st = simRef.current;
            const cycle = spec.cycleDeg;
            const crank = st.crankAngleDeg;
            const running = st.ignitionState === 'RUNNING';
            const events = spec.firingEvents;

            const pulseStrength = (angleDeg: number): number => {
              if (!running) return 0;
              let diff = crank - angleDeg;
              while (diff < 0) diff += cycle;
              while (diff >= cycle) diff -= cycle;
              const flashWindow = spec.cycleDeg === 360 ? 55 : 85;
              return diff < flashWindow ? Math.pow(1 - diff / flashWindow, 2) : 0;
            };

            const cx = w / 2;
            const cy = h / 2;

            if (spec.layout === 'RADIAL9') {
              const rRing = Math.min(w, h) * 0.34;
              ctx.beginPath();
              ctx.arc(cx, cy, rRing * 0.42, 0, Math.PI * 2);
              ctx.strokeStyle = '#343D4C';
              ctx.lineWidth = 2;
              ctx.stroke();

              for (const evt of events) {
                const idx = evt.cylinder - 1;
                const a = ((idx / spec.cylinders) * Math.PI * 2) - Math.PI / 2;
                const heat = pulseStrength(evt.angleDeg);
                const px = cx + Math.cos(a) * rRing;
                const py = cy + Math.sin(a) * rRing;

                ctx.strokeStyle = heat > 0.2 ? '#F59E0B' : '#252B36';
                ctx.lineWidth = 2;
                ctx.beginPath();
                ctx.moveTo(cx + Math.cos(a) * (rRing * 0.42), cy + Math.sin(a) * (rRing * 0.42));
                ctx.lineTo(px, py);
                ctx.stroke();

                ctx.fillStyle = heat > 0.05 ? `rgba(245, 158, 11, ${0.25 + heat * 0.75})` : '#1B2028';
                ctx.strokeStyle = heat > 0.25 ? '#FDE68A' : '#343D4C';
                ctx.lineWidth = 1.6;
                ctx.beginPath();
                ctx.arc(px, py, 14, 0, Math.PI * 2);
                ctx.fill();
                ctx.stroke();

                ctx.font = '700 10px "JetBrains Mono", monospace';
                ctx.fillStyle = heat > 0.5 ? '#0D0F12' : '#CBD5E1';
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(String(evt.cylinder), px, py);
              }
            } else if (spec.isRotary) {
              const rotors = spec.cylinders;
              const spacing = Math.min(82, (w - 40) / rotors);
              const startX = cx - ((rotors - 1) * spacing) / 2;
              for (let i = 0; i < rotors; i++) {
                const rNum = i + 1;
                const matching = events.filter((e) => e.cylinder === rNum);
                const heat = Math.max(...matching.map((m) => pulseStrength(m.angleDeg)), 0);
                const rx = startX + i * spacing;
                const ry = cy;
                const rotAng = ((crank / 3) * Math.PI) / 180 + (i * Math.PI) / rotors;

                // Epitrochoid housing
                ctx.beginPath();
                ctx.ellipse(rx, ry, 28, 22, 0, 0, Math.PI * 2);
                ctx.fillStyle = heat > 0.05 ? `rgba(244, 63, 94, ${0.14 + heat * 0.45})` : '#161A20';
                ctx.strokeStyle = heat > 0.2 ? '#FB7185' : '#343D4C';
                ctx.lineWidth = 1.6;
                ctx.fill();
                ctx.stroke();

                // Spinning triangular rotor
                ctx.beginPath();
                for (let k = 0; k < 3; k++) {
                  const a = rotAng + (k * Math.PI * 2) / 3;
                  const vx = rx + Math.cos(a) * 18;
                  const vy = ry + Math.sin(a) * 15;
                  if (k === 0) ctx.moveTo(vx, vy);
                  else ctx.lineTo(vx, vy);
                }
                ctx.closePath();
                ctx.strokeStyle = '#EEF1F5';
                ctx.lineWidth = 1.8;
                ctx.stroke();

                ctx.font = '600 10px "JetBrains Mono", monospace';
                ctx.fillStyle = '#9AA4B2';
                ctx.textAlign = 'center';
                ctx.fillText(`R${rNum}`, rx, ry + 34);
              }
            } else {
              // Dual bank (V / Flat / Boxer / V-twin) or Single bank (Inline / Single / Triple)
              const hasTwoBanks = events.some((e) => e.bank === 1);
              const bank0 = events.filter((e) => e.bank === 0);
              const bank1 = events.filter((e) => e.bank === 1);

              const drawRow = (row: typeof events, y: number, label: string): void => {
                const count = row.length;
                const cellW = Math.min(44, (w - 80) / Math.max(1, count));
                const gap = 8;
                const totalW = count * cellW + (count - 1) * gap;
                const startX = cx - totalW / 2;

                ctx.font = '600 9.5px "JetBrains Mono", monospace';
                ctx.fillStyle = '#6C7686';
                ctx.textAlign = 'left';
                ctx.fillText(label, 12, y + 4);

                row.forEach((evt, i) => {
                  const heat = pulseStrength(evt.angleDeg);
                  const x = startX + i * (cellW + gap);
                  ctx.fillStyle =
                    heat > 0.05
                      ? `rgba(245, 158, 11, ${0.18 + heat * 0.78})`
                      : '#181D25';
                  ctx.strokeStyle = heat > 0.2 ? '#FDE68A' : '#2D3543';
                  ctx.lineWidth = 1.5;
                  ctx.beginPath();
                  ctx.roundRect(x, y - 20, cellW, 40, 6);
                  ctx.fill();
                  ctx.stroke();

                  ctx.font = '700 13px "JetBrains Mono", monospace';
                  ctx.fillStyle = heat > 0.5 ? '#0D0F12' : '#EEF1F5';
                  ctx.textAlign = 'center';
                  ctx.textBaseline = 'middle';
                  ctx.fillText(String(evt.cylinder), x + cellW / 2, y - 4);

                  ctx.font = '500 9px "JetBrains Mono", monospace';
                  ctx.fillStyle = heat > 0.5 ? '#1E242E' : '#6C7686';
                  ctx.fillText(`${evt.angleDeg}°`, x + cellW / 2, y + 11);
                });
              };

              if (hasTwoBanks) {
                drawRow(bank0, cy - 34, 'BANK A');
                drawRow(bank1, cy + 34, 'BANK B');
              } else {
                drawRow(bank0, cy, 'INLINE');
              }
            }

            // Crank angle footer
            ctx.font = '500 10px "JetBrains Mono", monospace';
            ctx.fillStyle = '#6C7686';
            ctx.textAlign = 'right';
            ctx.fillText(`CRANK ${Math.round(crank)}° / ${cycle}°`, w - 10, h - 8);

            ctx.restore();
          }
        }
      }
      raf = requestAnimationFrame(render);
    };

    raf = requestAnimationFrame(render);
    return () => cancelAnimationFrame(raf);
  }, [spec, simRef]);

  return <canvas ref={canvasRef} style={{ width: '100%', height: '100%', display: 'block', borderRadius: 8 }} aria-label="Live firing order visualizer" />;
};
