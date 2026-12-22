import type { TrendLineResult } from '../lib/trendline';
import { formatTrendPill, type TrendPillOptions } from '../lib/trendline';

export default function TrendPill({
  trend,
  options,
  className = '',
}: {
  trend: TrendLineResult | null | undefined;
  options?: TrendPillOptions;
  className?: string;
}) {
  if (!trend) return null;
  const pill = formatTrendPill(trend, options);
  return (
    <span
      className={`tnum inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 py-[3px] text-[11px] font-medium leading-none ${className}`}
      style={{
        color: pill.color,
        background: `${pill.color}14`,
        border: `1px solid ${pill.color}33`,
      }}
      title={`Trend line (Theil–Sen): ${pill.label}`}
    >
      <span aria-hidden="true">{pill.arrow}</span>
      <span>{pill.label}</span>
    </span>
  );
}
