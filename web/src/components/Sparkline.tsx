import { useId } from 'react';

/**
 * A tiny, dependency-free sparkline. Nulls break the line instead of being
 * drawn as zero, and `vector-effect` keeps the stroke crisp when stretched.
 */
export function Sparkline({
  data,
  color = '#10B981',
  height = 36,
  strokeWidth = 1.6,
  fill = true,
  className = '',
}: {
  data: (number | null)[];
  color?: string;
  height?: number;
  strokeWidth?: number;
  fill?: boolean;
  className?: string;
}) {
  const gid = useId().replace(/:/g, '');
  const W = 120;
  const H = 40;
  const pad = 3;

  const present = data.filter((v): v is number => v !== null && Number.isFinite(v));
  if (present.length < 2) {
    return (
      <div className={`flex items-end ${className}`} style={{ height }}>
        <span className="text-[10px] text-faint">not enough data</span>
      </div>
    );
  }

  const min = Math.min(...present);
  const max = Math.max(...present);
  const span = max - min || 1;
  const stepX = (W - pad * 2) / Math.max(1, data.length - 1);
  const x = (i: number) => pad + i * stepX;
  const y = (v: number) => pad + (1 - (v - min) / span) * (H - pad * 2);

  const segments: { line: string; area: string }[] = [];
  let points: { px: number; py: number }[] = [];

  const flush = () => {
    if (points.length >= 2) {
      const line = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.px.toFixed(2)} ${p.py.toFixed(2)}`).join(' ');
      const first = points[0];
      const last = points[points.length - 1];
      const area = `${line} L ${last.px.toFixed(2)} ${H - 1} L ${first.px.toFixed(2)} ${H - 1} Z`;
      segments.push({ line, area });
    }
    points = [];
  };

  data.forEach((v, i) => {
    if (v === null || !Number.isFinite(v)) {
      flush();
      return;
    }
    points.push({ px: x(i), py: y(v) });
  });
  flush();

  return (
    <svg
      className={className}
      width="100%"
      height={height}
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      role="img"
      aria-label="sparkline"
    >
      <defs>
        <linearGradient id={`sp-${gid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.22" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      {segments.map((s, i) => (
        <g key={i}>
          {fill ? <path d={s.area} fill={`url(#sp-${gid})`} stroke="none" /> : null}
          <path
            d={s.line}
            fill="none"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
            opacity={0.95}
          />
        </g>
      ))}
    </svg>
  );
}
