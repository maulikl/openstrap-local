import { useMemo } from 'react';
import UPlotChart from './UPlotChart';
import { fmtNumber } from '../lib/format';

function fmtRelativeOffset(sec: number, withSeconds = false): string {
  const total = Math.max(0, Math.round(sec));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (withSeconds) {
    return `+${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `+${h}:${String(m).padStart(2, '0')}`;
}

/** Compact intraday chart used inside the day detail drawer. */
export function UPlotMini({
  data,
  color,
  height = 140,
  unit,
  digits,
  metricLabel,
  relativeX = false,
}: {
  data: [number[], (number | null)[]];
  color: string;
  height?: number;
  unit: string;
  digits: number;
  metricLabel: string;
  relativeX?: boolean;
}) {
  const series = useMemo(() => [{ label: metricLabel, color, width: 1.5, fill: `${color}16` }], [color, metricLabel]);

  return (
    <UPlotChart
      data={data}
      series={series}
      height={height}
      xTick="auto"
      xRelative={relativeX}
      showLegend={false}
      tooltip={(idx) => {
        const x = data[0][idx];
        const v = data[1][idx];
        if (x === undefined) return null;
        return {
          title: relativeX
            ? fmtRelativeOffset(x, true)
            : new Date(x * 1000).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }),
          rows: [
            {
              label: metricLabel,
              color,
              value:
                v == null
                  ? '—'
                  : `${fmtNumber(v, digits)}${unit ? ` ${unit}` : ''}`,
            },
          ],
        };
      }}
      yFmt={(v) => fmtNumber(v, digits)}
    />
  );
}
