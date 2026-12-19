import { useEffect, useId, useState } from 'react';
import { DASH, fmtNumber, fmtSigned } from '../lib/format';

/**
 * Readiness radial gauge. 0–100, WHOOP-style zones, tick ring, soft glow.
 */
export function RadialGauge({
  score,
  label,
  color,
  delta,
  size = 216,
}: {
  score: number | null;
  label: string;
  color: string;
  delta?: number | null;
  size?: number;
}) {
  const uid = useId().replace(/:/g, '');
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setMounted(true), 80);
    return () => window.clearTimeout(t);
  }, []);

  const clamped = score === null ? 0 : Math.max(0, Math.min(100, score));
  const shown = mounted ? clamped : 0;
  const ticks = Array.from({ length: 48 }, (_, i) => i);

  return (
    <div className="relative flex flex-col items-center" style={{ width: size }}>
      <svg width={size} height={size} viewBox="0 0 220 220" role="img" aria-label={`${label}: ${fmtNumber(score)}`}>
        <defs>
          <linearGradient id={`gauge-${uid}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.95" />
            <stop offset="100%" stopColor={color} stopOpacity="0.62" />
          </linearGradient>
          <filter id={`glow-${uid}`} x="-40%" y="-40%" width="180%" height="180%">
            <feGaussianBlur stdDeviation="5" result="b" />
            <feMerge>
              <feMergeNode in="b" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* tick ring */}
        <g>
          {ticks.map((i) => {
            const angle = (i / ticks.length) * Math.PI * 2 - Math.PI / 2;
            const active = (i / ticks.length) * 100 <= clamped;
            const r1 = 101;
            const r2 = i % 4 === 0 ? 96 : 98.5;
            return (
              <line
                key={i}
                x1={110 + Math.cos(angle) * r1}
                y1={110 + Math.sin(angle) * r1}
                x2={110 + Math.cos(angle) * r2}
                y2={110 + Math.sin(angle) * r2}
                stroke={active ? color : 'rgba(255,255,255,0.13)'}
                strokeWidth={i % 4 === 0 ? 1.5 : 1}
                strokeLinecap="round"
                opacity={active ? 0.75 : 0.6}
              />
            );
          })}
        </g>

        {/* track */}
        <circle
          cx="110"
          cy="110"
          r="84"
          fill="none"
          stroke="rgba(255,255,255,0.06)"
          strokeWidth="12"
          pathLength={100}
        />

        {/* glow copy */}
        <circle
          cx="110"
          cy="110"
          r="84"
          fill="none"
          stroke={color}
          strokeOpacity="0.35"
          strokeWidth="12"
          strokeLinecap="round"
          pathLength={100}
          strokeDasharray={`${shown} 100`}
          transform="rotate(-90 110 110)"
          filter={`url(#glow-${uid})`}
        />

        {/* progress */}
        <circle
          cx="110"
          cy="110"
          r="84"
          fill="none"
          stroke={`url(#gauge-${uid})`}
          strokeWidth="12"
          strokeLinecap="round"
          pathLength={100}
          strokeDasharray={`${shown} 100`}
          transform="rotate(-90 110 110)"
          style={{ transition: 'stroke-dasharray 1100ms cubic-bezier(0.22, 1, 0.36, 1)' }}
        />

        <text
          x="110"
          y="106"
          textAnchor="middle"
          fill="#EDF1F7"
          fontSize="46"
          fontWeight="600"
          fontFamily="ui-sans-serif, system-ui, -apple-system, sans-serif"
          letterSpacing="-0.03em"
          style={{ fontVariantNumeric: 'tabular-nums' }}
        >
          {score === null ? DASH : fmtNumber(score)}
        </text>
        <text
          x="110"
          y="128"
          textAnchor="middle"
          fill="#8A93A6"
          fontSize="9.5"
          fontWeight="600"
          letterSpacing="2.2"
          fontFamily="ui-sans-serif, system-ui, -apple-system, sans-serif"
        >
          READINESS
        </text>
      </svg>

      <div className="-mt-2 flex flex-col items-center gap-1">
        <span
          className="rounded-full px-2.5 py-[3px] text-[10.5px] font-semibold tracking-[0.04em]"
          style={{ color, background: `${color}16`, border: `1px solid ${color}33` }}
        >
          {label}
        </span>
        {delta !== undefined && delta !== null ? (
          <span className="text-[11px] text-muted">
            <span className="tnum" style={{ color: delta >= 0 ? '#10B981' : '#F43F5E' }}>
              {fmtSigned(delta, 1)}
            </span>{' '}
            vs 28d baseline
          </span>
        ) : null}
      </div>
    </div>
  );
}
