import { useMemo, useState } from 'react';
import { ArrowUpDown, CalendarDays, ChevronRight, SlidersHorizontal } from 'lucide-react';
import UPlotChart, { type ChartSeries, type TooltipContent } from '../components/UPlotChart';
import { SourceBadge } from '../components/SourceBadge';
import { EmptyState, ErrorState, Segmented, Skeleton } from '../components/ui';
import { useStatus, useTrends } from '../lib/hooks';
import {
  ALL_TREND_QUERY_METRICS,
  METRICS,
  TREND_METRICS,
  readinessZone,
  type MetricKey,
  type MetricMeta,
} from '../lib/metrics';
import {
  DASH,
  dayToSec,
  fmtDayShort,
  fmtNumber,
  parseDay,
  titleCase,
} from '../lib/format';
import { dayValue, type DaySummary, type MetricSummary } from '../lib/types';

type RangeKey = '30' | '90' | '180' | 'all';
export type MaKey = 'none' | '7' | '28';

const RANGE_OPTIONS: { value: RangeKey; label: string }[] = [
  { value: '30', label: '30D' },
  { value: '90', label: '90D' },
  { value: '180', label: '180D' },
  { value: 'all', label: 'ALL' },
];

function isoDay(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function movingAverage(values: (number | null)[], window: number): (number | null)[] {
  return values.map((_, i) => {
    let sum = 0;
    let count = 0;
    for (let j = Math.max(0, i - window + 1); j <= i; j += 1) {
      const v = values[j];
      if (v !== null && Number.isFinite(v)) {
        sum += v;
        count += 1;
      }
    }
    return count >= Math.max(2, Math.floor(window / 2)) ? sum / count : null;
  });
}

/** Format an already display-transformed value (e.g. minutes already converted to hours). */
export function formatTrendDisplay(v: number | null, meta: MetricMeta, withUnit = false): string {
  if (v === null) return DASH;
  const unit = meta.displayUnit ?? meta.unit;
  return `${fmtNumber(v, meta.digits)}${withUnit && unit ? ` ${unit}` : ''}`;
}

export function buildTrendChart(
  days: DaySummary[],
  metric: MetricKey,
  ma: MaKey,
): {
  x: number[];
  values: (number | null)[];
  avg: (number | null)[] | null;
  meta: MetricMeta;
} {
  const meta = METRICS[metric];
  const x = days.map((d) => dayToSec(d.date));
  const values = days.map((d) => {
    const raw = dayValue(d, metric);
    return raw === null ? null : meta.display ? meta.display(raw) : raw;
  });
  const avg = ma === 'none' ? null : movingAverage(values, Number(ma));
  return { x, values, avg, meta };
}

export function trendTooltipFor(
  days: DaySummary[],
  chart: { values: (number | null)[]; avg: (number | null)[] | null },
  meta: MetricMeta,
  ma: MaKey,
  idx: number,
): TooltipContent | null {
  const day = days[idx];
  if (!day) return null;
  const rows = [
    {
      label: meta.label,
      value: formatTrendDisplay(chart.values[idx] ?? null, meta, true),
      color: meta.color,
    },
  ];
  if (chart.avg) {
    rows.push({
      label: `${ma}D average`,
      value: formatTrendDisplay(chart.avg[idx] ?? null, meta, true),
      color: `${meta.color}8C`,
    });
  }
  return {
    title: fmtDayShort(day.date),
    subtitle: day.source ?? '—',
    rows,
  };
}

function SummaryCell({ label, value, accent }: { label: string; value: string; accent?: string }) {
  return (
    <div className="px-2.5 py-2.5 sm:px-3 sm:py-3">
      <p className="text-[8.5px] font-medium uppercase tracking-[0.09em] text-faint sm:text-[9px]">{label}</p>
      <p className="tnum mt-1 font-mono text-[12px] font-medium sm:text-[13px]" style={{ color: accent ?? '#C6CEDB' }}>
        {value}
      </p>
    </div>
  );
}

export function TrendsPage({ onSelectDay }: { onSelectDay: (date: string) => void }) {
  const statusQuery = useStatus();
  const status = statusQuery.data;
  const [range, setRange] = useState<RangeKey>('30');
  const [metric, setMetric] = useState<MetricKey>('readiness');
  const [ma, setMa] = useState<MaKey>('7');

  const daily = status?.dateRanges?.daily ?? null;

  const to = daily?.max ?? null;
  const from = useMemo(() => {
    if (!to) return null;
    if (range === 'all') return daily?.min ?? null;
    const d = parseDay(to);
    if (!d) return null;
    d.setDate(d.getDate() - (Number(range) - 1));
    return isoDay(d);
  }, [range, to, daily?.min]);

  const query = useTrends(from, to, ALL_TREND_QUERY_METRICS.split(','));
  const days = query.data?.days ?? [];
  const meta = METRICS[metric];

  const chart = useMemo(
    () => buildTrendChart(days, metric, ma),
    [days, metric, ma],
  );

  const series = useMemo<ChartSeries[]>(() => {
    const base: ChartSeries[] = [
      {
        label: meta.label,
        color: meta.color,
        width: 1.9,
        fill: `${meta.color}0D`,
      },
    ];
    if (chart.avg) {
      base.push({
        label: `${ma}D average`,
        color: `${meta.color}8C`,
        width: 1.4,
        dash: [4, 3],
      });
    }
    return base;
  }, [meta, chart.avg, ma]);

  const data = useMemo(
    () => [chart.x, chart.values, ...(chart.avg ? [chart.avg] : [])] as [number[], ...(number | null)[][]],
    [chart],
  );

  const seams = useMemo(
    () => (query.data?.seams ?? []).map((s) => ({ x: dayToSec(s.date), label: s.reason })).filter((s) => s.x > 0),
    [query.data?.seams],
  );

  const summary: MetricSummary | undefined = query.data?.summary?.[metric];
  const displayUnit = meta.displayUnit ?? meta.unit;
  // Summary values arrive raw (e.g. TST minutes) and need the display transform once.
  const fmtRawSummary = (v: number | null, withUnit = false) => {
    if (v === null) return DASH;
    const shown = meta.display ? meta.display(v) : v;
    return `${fmtNumber(shown, meta.digits)}${withUnit && displayUnit ? ` ${displayUnit}` : ''}`;
  };

  const tooltip = (idx: number): TooltipContent | null => trendTooltipFor(days, chart, meta, ma, idx);

  if (statusQuery.isError) {
    return (
      <ErrorState
        title="Could not load trend ranges"
        error={statusQuery.error}
        onRetry={() => void statusQuery.refetch()}
      />
    );
  }

  if (!daily && !statusQuery.isLoading) {
    return (
      <EmptyState
        icon={<CalendarDays size={18} />}
        title="No daily history yet"
        description="Import an OpenStrap snapshot from Data & Uploads to unlock multi-year trends."
      />
    );
  }

  return (
    <div className="anim-in space-y-5">
      <section className="surface p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <Segmented value={range} onChange={setRange} options={RANGE_OPTIONS} />
            <span className="hidden font-mono text-[10px] text-faint sm:inline">
              {from && to ? `${from} → ${to}` : 'loading range'}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <span className="hidden text-[10px] uppercase tracking-[0.1em] text-faint sm:inline">Moving avg</span>
            <Segmented
              value={ma}
              onChange={setMa}
              size="sm"
              options={[
                { value: 'none', label: 'Off' },
                { value: '7', label: '7d' },
                { value: '28', label: '28d' },
              ]}
            />
          </div>
        </div>

        <div className="mt-4 flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
          {TREND_METRICS.map((key) => {
            const m = METRICS[key];
            const active = key === metric;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setMetric(key)}
                className="ring-focus shrink-0 rounded-full border px-3 py-1 text-[11px] font-medium transition-all"
                style={{
                  color: active ? m.color : '#6B7488',
                  background: active ? `${m.color}12` : 'transparent',
                  borderColor: active ? `${m.color}45` : 'rgba(255,255,255,0.07)',
                }}
              >
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className="h-1.5 w-1.5 rounded-full"
                    style={{ background: active ? m.color : '#3A4152' }}
                  />
                  {m.label}
                </span>
              </button>
            );
          })}
        </div>

        <div className="mt-3">
          {query.isLoading && !query.data ? (
            <Skeleton className="h-[300px] w-full rounded-xl" />
          ) : query.isError ? (
            <ErrorState error={query.error} onRetry={() => void query.refetch()} />
          ) : (
            <UPlotChart
              data={data}
              series={series}
              height={318}
              xTick="day"
              seams={seams}
              tooltip={tooltip}
              yFmt={(v) => fmtNumber(v, meta.digits)}
              yDomain={meta.domain ? [meta.domain[0], meta.domain[1]] : undefined}
            />
          )}
        </div>

        <div className="mt-4 grid grid-cols-3 gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-5 xl:grid-cols-9">
          <SummaryCell label="Mean" value={fmtRawSummary(summary?.mean ?? null, true)} accent={meta.color} />
          <SummaryCell label="Min" value={fmtRawSummary(summary?.min ?? null, true)} />
          <SummaryCell label="Max" value={fmtRawSummary(summary?.max ?? null, true)} />
          <SummaryCell label="Latest" value={fmtRawSummary(summary?.latest ?? null, true)} accent={meta.color} />
          <SummaryCell label="P10" value={fmtRawSummary(summary?.p10 ?? null, true)} />
          <SummaryCell label="Median" value={fmtRawSummary(summary?.p50 ?? null, true)} />
          <SummaryCell label="P90" value={fmtRawSummary(summary?.p90 ?? null, true)} />
          <SummaryCell label="28d baseline" value={fmtRawSummary(summary?.baseline28d ?? null, true)} />
          <SummaryCell label="Valid days" value={summary ? `${summary.count}` : DASH} />
        </div>
      </section>

      <section className="surface overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
          <div className="flex items-center gap-2">
            <SlidersHorizontal size={13} className="text-muted" />
            <h2 className="text-[12.5px] font-medium text-ink">Daily log</h2>
            <span className="rounded border border-line bg-raised px-1.5 py-px font-mono text-[9.5px] text-faint">
              {days.length} days
            </span>
          </div>
          <span className="inline-flex items-center gap-1 text-[10px] text-faint">
            <ArrowUpDown size={10} /> newest first · click a row for detail
          </span>
        </div>

        <div className="md:hidden">
          {[...days].reverse().map((day) => {
            const r = dayValue(day, 'readiness');
            const zone = readinessZone(r);
            const sleep = dayValue(day, 'tst_min');
            return (
              <button
                key={day.date}
                type="button"
                onClick={() => onSelectDay(day.date)}
                className="flex w-full items-center gap-3 border-b border-line/60 px-4 py-2.5 text-left transition-colors last:border-b-0 active:bg-white/[0.03]"
              >
                <span
                  className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border bg-[#0B0F16] font-mono text-[12px] font-semibold"
                  style={{ color: zone.color, borderColor: `${zone.color}30` }}
                >
                  {r === null ? DASH : fmtNumber(r, 0)}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[11.5px] font-medium text-dim">{fmtDayShort(day.date)}</span>
                  <span className="mt-0.5 flex items-center gap-2 font-mono text-[9px] text-faint">
                    <span>HRV {fmtNumber(dayValue(day, 'rmssd'), 1)}</span>
                    <span>RHR {fmtNumber(dayValue(day, 'rhr'), 0)}</span>
                    <span>{sleep === null ? DASH : `${fmtNumber(sleep / 60, 1)}h`}</span>
                  </span>
                </span>
                <SourceBadge source={day.source} imported={day.imported} compact />
                <ChevronRight size={13} className="text-faint" />
              </button>
            );
          })}
          {days.length === 0 ? (
            <p className="px-4 py-10 text-center text-[11.5px] text-muted">No daily rows in this range.</p>
          ) : null}
        </div>

        <div className="hidden max-h-[560px] overflow-auto md:block">
          <table className="w-full min-w-[720px] border-collapse text-[11.5px]">
            <thead className="sticky top-0 z-10 bg-[#0B0F16] text-left">
              <tr className="border-b border-line text-[9px] uppercase tracking-[0.08em] text-faint">
                <th className="px-4 py-2 font-medium">Date</th>
                <th className="px-3 py-2 text-right font-medium">Readiness</th>
                <th className="px-3 py-2 text-right font-medium">HRV</th>
                <th className="px-3 py-2 text-right font-medium">RHR</th>
                <th className="px-3 py-2 text-right font-medium">Strain</th>
                <th className="px-3 py-2 text-right font-medium">Sleep</th>
                <th className="px-3 py-2 text-right font-medium">Eff</th>
                <th className="px-3 py-2 font-medium">Source</th>
                <th className="w-8 px-2 py-2" />
              </tr>
            </thead>
            <tbody>
              {[...days].reverse().map((day) => {
                const r = dayValue(day, 'readiness');
                const zone = readinessZone(r);
                const sleep = dayValue(day, 'tst_min');
                return (
                  <tr
                    key={day.date}
                    tabIndex={0}
                    onClick={() => onSelectDay(day.date)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelectDay(day.date);
                      }
                    }}
                    aria-label={`Open day detail for ${day.date}`}
                    className="ring-focus group cursor-pointer border-b border-line/60 transition-colors last:border-b-0 hover:bg-white/[0.025] focus-visible:bg-white/[0.04]"
                  >
                    <td className="whitespace-nowrap px-4 py-2">
                      <span className="font-mono text-[11px] text-dim">{day.date}</span>
                      <span className="ml-2 text-[9.5px] text-faint">
                        {new Date(`${day.date}T12:00:00`).toLocaleDateString('en-US', { weekday: 'short' })}
                      </span>
                    </td>
                    <td className="tnum px-3 py-2 text-right font-mono" style={{ color: r === null ? '#4A5266' : zone.color }}>
                      {fmtNumber(r, 0)}
                    </td>
                    <td className="tnum px-3 py-2 text-right font-mono text-dim">{fmtNumber(dayValue(day, 'rmssd'), 1)}</td>
                    <td className="tnum px-3 py-2 text-right font-mono text-dim">{fmtNumber(dayValue(day, 'rhr'), 0)}</td>
                    <td className="tnum px-3 py-2 text-right font-mono text-dim">{fmtNumber(dayValue(day, 'strain'), 1)}</td>
                    <td className="tnum px-3 py-2 text-right font-mono text-dim">
                      {sleep === null ? DASH : `${fmtNumber(sleep / 60, 1)}h`}
                    </td>
                    <td className="tnum px-3 py-2 text-right font-mono text-dim">{fmtNumber(dayValue(day, 'efficiency'), 0)}</td>
                    <td className="px-3 py-2">
                      <SourceBadge
                        source={day.source}
                        deviceFamily={day.deviceFamily}
                        imported={day.imported}
                        compact
                      />
                    </td>
                    <td className="px-2 py-2 text-right">
                      <ChevronRight size={13} className="text-faint transition-colors group-hover:text-dim" />
                    </td>
                  </tr>
                );
              })}
              {days.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-10 text-center text-[11.5px] text-muted">
                    No daily rows in this range.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>

      <p className="text-[10px] text-faint">
        Metric source: {titleCase(metric)} · seams mark WHOOP → native transitions or algorithm version changes.
      </p>
    </div>
  );
}
