import React from 'react';
import type { EngineSpec, EngineLayout } from '../../types/engine';

interface EngineSvgIconProps {
  layout: EngineLayout;
  color: string;
}

export const EngineSvgIcon: React.FC<EngineSvgIconProps> = ({ layout, color }) => {
  if (layout === 'RADIAL9') {
    const angles = Array.from({ length: 9 }, (_, i) => (i * 360) / 9 - 90);
    return (
      <svg width="40" height="32" viewBox="0 0 40 32" fill="none" aria-hidden="true">
        <circle cx="20" cy="16" r="5" stroke={color} strokeWidth="1.6" />
        {angles.map((a, i) => {
          const rad = (a * Math.PI) / 180;
          const x1 = 20 + Math.cos(rad) * 5;
          const y1 = 16 + Math.sin(rad) * 5;
          const x2 = 20 + Math.cos(rad) * 13;
          const y2 = 16 + Math.sin(rad) * 13;
          return <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} stroke={color} strokeWidth="2.4" strokeLinecap="round" />;
        })}
      </svg>
    );
  }

  if (layout === 'ROTARY2' || layout === 'ROTARY4') {
    return (
      <svg width="42" height="32" viewBox="0 0 42 32" fill="none" aria-hidden="true">
        <path
          d="M11 9 C18 4, 24 4, 31 9 C35 13, 35 19, 31 23 C24 28, 18 28, 11 23 C7 19, 7 13, 11 9 Z"
          stroke={color}
          strokeWidth="1.6"
        />
        <polygon points="21,8 29,21 13,21" stroke="#EEF1F5" strokeWidth="1.4" fill="none" />
        <circle cx="21" cy="16" r="2.2" fill={color} />
      </svg>
    );
  }

  if (layout === 'FLAT6' || layout === 'BOXER4') {
    const count = layout === 'FLAT6' ? 3 : 2;
    return (
      <svg width="44" height="32" viewBox="0 0 44 32" fill="none" aria-hidden="true">
        <line x1="22" y1="5" x2="22" y2="27" stroke="#9AA4B2" strokeWidth="2" />
        {Array.from({ length: count }, (_, i) => {
          const y = count === 3 ? 8 + i * 8 : 11 + i * 10;
          return (
            <g key={i}>
              <rect x="6" y={y - 2.5} width="12" height="5" rx="1" fill={color} opacity="0.88" />
              <rect x="26" y={y - 2.5} width="12" height="5" rx="1" fill={color} opacity="0.88" />
            </g>
          );
        })}
      </svg>
    );
  }

  if (
    layout === 'V8_CROSS' ||
    layout === 'V8_FLAT' ||
    layout === 'V10_ODD' ||
    layout === 'V10_EVEN' ||
    layout === 'V12' ||
    layout === 'VTWIN'
  ) {
    return (
      <svg width="42" height="32" viewBox="0 0 42 32" fill="none" aria-hidden="true">
        <path d="M10 6 L18 22 L24 22 L32 6" stroke={color} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
        <rect x="7" y="6" width="6" height="4" rx="1" fill="#EEF1F5" opacity="0.8" />
        <rect x="29" y="6" width="6" height="4" rx="1" fill="#EEF1F5" opacity="0.8" />
        <circle cx="21" cy="24" r="3.5" stroke="#9AA4B2" strokeWidth="1.6" />
      </svg>
    );
  }

  // Inline / single / triple
  const cyls = layout === 'I6' || layout === 'DIESEL_I6' ? 6 : layout === 'I5' ? 5 : layout === 'I4' ? 4 : layout === 'TRIPLE_2T' ? 3 : 1;
  const startX = 21 - ((cyls - 1) * 5.2) / 2;
  return (
    <svg width="42" height="32" viewBox="0 0 42 32" fill="none" aria-hidden="true">
      <line x1="6" y1="24" x2="36" y2="24" stroke="#9AA4B2" strokeWidth="1.8" />
      {Array.from({ length: cyls }, (_, i) => (
        <rect
          key={i}
          x={startX + i * 5.2 - 1.8}
          y="7"
          width="3.6"
          height="14"
          rx="1"
          fill={color}
          opacity={i % 2 === 0 ? 0.95 : 0.72}
        />
      ))}
    </svg>
  );
};

export function formatEngineAspiration(spec: EngineSpec): string {
  switch (spec.aspiration) {
    case 'TWIN_TURBO':
      return 'Twin-Turbo';
    case 'TURBO':
      return 'Turbocharged';
    case 'SUPERCHARGED':
      return 'Supercharged';
    default:
      return 'Naturally Aspirated';
  }
}
