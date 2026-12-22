import { useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpDown,
  ArrowUpRight,
  CalendarDays,
  ChevronRight,
  Plus,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import UPlotChart, { type ChartSeries, type TooltipContent } from '../components/UPlotChart';
import { SourceBadge } from '../components/SourceBadge';
import { Button, EmptyState, ErrorState, Pill, Segmented, Skeleton } from '../components/ui';
import {
  useAnnotations,
  useCreateAnnotation,
  useDeleteAnnotation,
  useScatter,
  useStatus,
  useTrends,
} from '../lib/hooks';
import {
  COLORS,
  METRICS,
  METRIC_GROUPS,
  TREND_METRICS,
  readinessZone,
  type MetricKey,
  type MetricMeta,
} from '../lib/metrics';
import {
  DASH,
  dayToSec,
  fmtClockSec,
  fmtDay,
  fmtDayShort,
  fmtNumber,
  fmtSigned,
  fmtSleepHours,
  parseDay,
  titleCase,
} from '../lib/format';
import {
  dayValue,
  type Annotation,
  type AnnotationInput,
  type DaySummary,
  type MetricSummary,
  type RegimeSummary,
  type ScatterResponse,
} from '../lib/types';

type RangeKey = '30' | '90' | '180' | '365' | 'all' | 'custom';
export type MaKey = 'none' | '7' | '28';
type BucketKey = 'day' | 'week' | 'month';
type CompareKey = 'off' | 'prev' | 'yoy';

const RANGE_OPTIONS: { value: RangeKey; label: string }[] = [
  { value: '30', label: '30D' },
  { value: '90', label: '90D' },
  { value: '180', label: '180D' },
  { value: '365', label: '1Y' },
  { value: 'all', label: 'All' },
  { value: 'custom', label: 'Custom' },
];

const BUCKET_OPTIONS: { value: BucketKey; label: string }[] = [
  { value: 'day', label: 'Daily' },
  { value: 'week', label: 'Weekly' },
  { value: 'month', label: 'Monthly' },
];

const COMPARE_OPTIONS: { value: CompareKey; label: string }[] = [
  { value: 'off', label: 'Off' },
  { value: 'prev', label: 'vs Prior Period' },
  { value: 'yoy', label: 'Year-over-Year' },
];

const CANONICAL_METRIC_KEYS = new Set([
  'readiness',
  'rmssd',
  'rhr',
  'strain',
  'tst_min',
  'efficiency',
  'resp_rate',
  'spo2',
  'calories_total',
]);

const ANNOTATION_CATEGORIES = ['milestone', 'experiment', 'travel', 'illness', 'training', 'note'];

function isoDay(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function periodLabel(date: string): string {
  if (date.length === 7) return fmtDay(`${date}-01`, { month: 'short', year: 'numeric' });
  return fmtDayShort(date);
}

function periodToSec(date: string): number {
  return dayToSec(date.length === 7 ? `${date}-01` : date);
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
  if (meta.format === 'clock') return fmtClockSec(v);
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
  const x = days.map((d) => periodToSec(d.date));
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
    title: periodLabel(day.date),
    subtitle: day.source ?? '—',
    rows,
  };
}

export function formatMetricDelta(raw: number | null, meta: MetricMeta): string {
  if (raw === null) return DASH;
  if (meta.format === 'clock') return fmtSigned(raw / 60, 0, 'min');
  const sign = raw < 0 ? -1 : 1;
  const shown = meta.display ? sign * meta.display(Math.abs(raw)) : raw;
  const unit = meta.displayUnit ?? meta.unit;
  return fmtSigned(shown, meta.digits, unit);
}

export interface ScatterGeometry {
  width: number;
  height: number;
  pad: number;
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
  px: (x: number) => number;
  py: (y: number) => number;
  fit: { x1: number; y1: number; x2: number; y2: number } | null;
}

/** Pure geometry helper for the inline SVG scatter explorer. */
export function buildScatterGeometry(
  points: { x: number; y: number }[],
  slope: number | null,
  intercept: number | null,
  width = 480,
  height = 260,
  pad = 36,
): ScatterGeometry | null {
  if (points.length === 0) return null;
  let xMin = Infinity;
  let xMax = -Infinity;
  let yMin = Infinity;
  let yMax = -Infinity;
  for (const p of points) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
    if (p.x < xMin) xMin = p.x;
    if (p.x > xMax) xMax = p.x;
    if (p.y < yMin) yMin = p.y;
    if (p.y > yMax) yMax = p.y;
  }
  if (!Number.isFinite(xMin) || !Number.isFinite(yMin)) return null;
  const xSpan = xMax - xMin || 1;
  const ySpan = yMax - yMin || 1;
  xMin -= xSpan * 0.06;
  xMax += xSpan * 0.06;
  yMin -= ySpan * 0.08;
  yMax += ySpan * 0.08;
  const innerW = width - pad * 2;
  const innerH = height - pad * 2;
  const px = (x: number) => pad + ((x - xMin) / (xMax - xMin)) * innerW;
  const py = (y: number) => pad + innerH - ((y - yMin) / (yMax - yMin)) * innerH;
  let fit: ScatterGeometry['fit'] = null;
  if (slope !== null && intercept !== null && Number.isFinite(slope) && Number.isFinite(intercept)) {
    const x1 = xMin + (xMax - xMin) * 0.04;
    const x2 = xMax - (xMax - xMin) * 0.04;
    fit = {
      x1: px(x1),
      y1: py(slope * x1 + intercept),
      x2: px(x2),
      y2: py(slope * x2 + intercept),
    };
  }
  return { width, height, pad, xMin, xMax, yMin, yMax, px, py, fit };
}

function regimeLabel(r: { source?: string; deviceFamily?: string }): string {
  const s = (r.source ?? '').toLowerCase();
  const d = (r.deviceFamily ?? '').toLowerCase();
  if (s.includes('whoop')) return 'WHOOP export';
  if (s === 'band' || s.includes('native') || d.includes('gen5')) return 'Native Gen5';
  const source = r.source || 'unknown';
  return r.deviceFamily ? `${source} · ${r.deviceFamily}` : source;
}

function regimeColor(r: { source?: string; deviceFamily?: string }, index: number): string {
  const label = regimeLabel(r).toLowerCase();
  if (label.includes('whoop')) return COLORS.violet;
  if (label.includes('native') || label.includes('gen5')) return COLORS.teal;
  return [COLORS.emerald, COLORS.cyan, COLORS.amber, COLORS.coral][index % 4];
}

function regimeForDate(date: string, regimes: RegimeSummary[]): RegimeSummary | null {
  const matches = regimes.filter((r) => r.from <= date && date <= r.to);
  if (matches.length > 0) {
    return [...matches].sort((a, b) => b.from.localeCompare(a.from) || a.days - b.days)[0];
  }
  return regimes[0] ?? null;
}

function scatterColorForDate(date: string, regimes: RegimeSummary[]): string {
  const hit = regimeForDate(date, regimes);
  if (!hit) return COLORS.cyan;
  const idx = regimes.findIndex((r) => r === hit);
  return regimeColor(hit, idx >= 0 ? idx : 0);
}

function slopeGood(metricKey: string, slope: number | null): boolean | null {
  if (slope === null) return null;
  const dir = METRICS[metricKey as MetricKey]?.betterDirection ?? 'neutral';
  if (dir === 'neutral') return null;
  return dir === 'up' ? slope > 0 : slope < 0;
}

function fmtPValue(p: number | null): string {
  if (p === null) return DASH;
  if (p < 0.001) return '< 0.001';
  return p.toFixed(3);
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

function ScatterPlot({
  response,
  regimes,
}: {
  response: ScatterResponse;
  regimes: RegimeSummary[];
}) {
  const geo = buildScatterGeometry(
    response.points.map((p) => ({ x: p.x, y: p.y })),
    response.slope,
    response.intercept,
  );
  if (!geo) {
    return (
      <div className="flex h-[260px] items-center justify-center rounded-xl border border-dashed border-line text-[11px] text-muted">
        Not enough paired days for a scatter plot.
      </div>
    );
  }
  const legendRegimes = regimes.slice(0, 4);
  return (
    <div>
      <svg
        viewBox={`0 0 ${geo.width} ${geo.height}`}
        className="h-auto w-full rounded-xl border border-line bg-[#0A0D13]"
        role="img"
        aria-label={`Scatter plot of ${response.x} against ${response.y}`}
      >
        {/* grid */}
        {[0, 0.25, 0.5, 0.75, 1].map((t) => {
          const y = geo.pad + t * (geo.height - geo.pad * 2);
          return (
            <line
              key={`h-${t}`}
              x1={geo.pad}
              x2={geo.width - geo.pad}
              y1={y}
              y2={y}
              stroke="rgba(255,255,255,0.045)"
              strokeWidth={1}
            />
          );
        })}
        {[0, 0.5, 1].map((t) => {
          const x = geo.pad + t * (geo.width - geo.pad * 2);
          return (
            <line
              key={`v-${t}`}
              x1={x}
              x2={x}
              y1={geo.pad}
              y2={geo.height - geo.pad}
              stroke="rgba(255,255,255,0.045)"
              strokeWidth={1}
            />
          );
        })}
        {/* axes */}
        <line
          x1={geo.pad}
          x2={geo.width - geo.pad}
          y1={geo.height - geo.pad}
          y2={geo.height - geo.pad}
          stroke="rgba(255,255,255,0.16)"
        />
        <line x1={geo.pad} x2={geo.pad} y1={geo.pad} y2={geo.height - geo.pad} stroke="rgba(255,255,255,0.16)" />
        {/* linear fit */}
        {geo.fit ? (
          <line
            x1={geo.fit.x1}
            y1={geo.fit.y1}
            x2={geo.fit.x2}
            y2={geo.fit.y2}
            stroke="rgba(255,255,255,0.55)"
            strokeWidth={1.4}
            strokeDasharray="5 4"
          />
        ) : null}
        {/* points */}
        {response.points.map((p, i) => (
          <circle
            key={`${p.date}-${i}`}
            cx={geo.px(p.x)}
            cy={geo.py(p.y)}
            r={2.6}
            fill={scatterColorForDate(p.date, regimes)}
            fillOpacity={0.82}
          >
            <title>
              {`${p.date} · ${response.x}=${fmtNumber(p.x, 2)} · ${response.y}=${fmtNumber(p.y, 2)}`}
            </title>
          </circle>
        ))}
        {/* axis labels */}
        <text
          x={geo.width / 2}
          y={geo.height - 8}
          textAnchor="middle"
          className="fill-[#6B7488]"
          fontSize={9.5}
          fontFamily="ui-monospace, monospace"
        >
          {METRICS[response.x as MetricKey]?.label ?? response.x}
        </text>
        <text
          x={11}
          y={geo.height / 2}
          textAnchor="middle"
          transform={`rotate(-90 11 ${geo.height / 2})`}
          className="fill-[#6B7488]"
          fontSize={9.5}
          fontFamily="ui-monospace, monospace"
        >
          {METRICS[response.y as MetricKey]?.label ?? response.y}
        </text>
        {/* min/max ticks */}
        <text x={geo.pad} y={geo.height - geo.pad + 12} fontSize={8.5} className="fill-[#4A5266]">
          {fmtNumber(geo.xMin, 1)}
        </text>
        <text
          x={geo.width - geo.pad}
          y={geo.height - geo.pad + 12}
          textAnchor="end"
          fontSize={8.5}
          className="fill-[#4A5266]"
        >
          {fmtNumber(geo.xMax, 1)}
        </text>
        <text x={geo.pad - 4} y={geo.pad + 4} textAnchor="end" fontSize={8.5} className="fill-[#4A5266]">
          {fmtNumber(geo.yMax, 1)}
        </text>
        <text
          x={geo.pad - 4}
          y={geo.height - geo.pad}
          textAnchor="end"
          fontSize={8.5}
          className="fill-[#4A5266]"
        >
          {fmtNumber(geo.yMin, 1)}
        </text>
      </svg>
      {legendRegimes.length > 0 ? (
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
          {legendRegimes.map((r, idx) => (
            <span key={`${r.source}-${r.deviceFamily}-${idx}`} className="inline-flex items-center gap-1.5 text-[9.5px] text-muted">
              <span className="h-1.5 w-1.5 rounded-full" style={{ background: regimeColor(r, idx) }} />
              {regimeLabel(r)}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function TrendsPage({ onSelectDay }: { onSelectDay: (date: string) => void }) {
  const statusQuery = useStatus();
  const status = statusQuery.data;
  const [range, setRange] = useState<RangeKey>('90');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [metric, setMetric] = useState<MetricKey>('readiness');
  const [ma, setMa] = useState<MaKey>('7');
  const [bucket, setBucket] = useState<BucketKey>('day');
  const [compare, setCompare] = useState<CompareKey>('off');

  const [showAnnotationForm, setShowAnnotationForm] = useState(false);
  const [annDate, setAnnDate] = useState('');
  const [annEndDate, setAnnEndDate] = useState('');
  const [annCategory, setAnnCategory] = useState('milestone');
  const [annTitle, setAnnTitle] = useState('');
  const [annNotes, setAnnNotes] = useState('');

  const [scatterX, setScatterX] = useState<MetricKey>('strain');
  const [scatterY, setScatterY] = useState<MetricKey>('rmssd');
  const [scatterLag, setScatterLag] = useState(1);
  const [scatterRegime, setScatterRegime] = useState('all');

  const daily = status?.dateRanges?.daily ?? null;
  const resolvedTo = range === 'custom' ? customTo || daily?.max || null : daily?.max ?? null;

  const from = useMemo(() => {
    if (range === 'custom') return customFrom || daily?.min || null;
    if (!resolvedTo) return null;
    if (range === 'all') return daily?.min ?? null;
    const d = parseDay(resolvedTo);
    if (!d) return null;
    d.setDate(d.getDate() - (Number(range) - 1));
    return isoDay(d);
  }, [range, resolvedTo, customFrom, daily?.min]);

  const compareParam: 'prev' | 'yoy' = compare === 'yoy' ? 'yoy' : 'prev';
  const query = useTrends(from, resolvedTo, TREND_METRICS, { bucket, compare: compareParam });
  const annotationsQuery = useAnnotations({ from, to: resolvedTo });
  const createAnnotation = useCreateAnnotation();
  const deleteAnnotation = useDeleteAnnotation();

  const scatterQuery = useScatter(
    from && resolvedTo
      ? { x: scatterX, y: scatterY, lag: scatterLag, from, to: resolvedTo, regime: scatterRegime }
      : null,
  );

  const days = query.data?.days ?? [];
  const meta = METRICS[metric];
  const regimes = query.data?.regimeSummaries ?? [];

  const chart = useMemo(() => buildTrendChart(days, metric, ma), [days, metric, ma]);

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

  const seamMarkers = useMemo(
    () =>
      (query.data?.seams ?? [])
        .map((s) => ({
          x: periodToSec(s.date),
          label: s.reason.replace(/_/g, ' '),
        }))
        .filter((s) => s.x > 0),
    [query.data?.seams],
  );

  const annotationMarkers = useMemo(
    () =>
      (annotationsQuery.data?.annotations ?? [])
        .map((a) => ({
          x: periodToSec(a.date),
          label: `◆ ${a.title}`,
        }))
        .filter((a) => a.x > 0),
    [annotationsQuery.data?.annotations],
  );

  const markers = useMemo(() => [...seamMarkers, ...annotationMarkers], [seamMarkers, annotationMarkers]);

  const summary: MetricSummary | undefined = query.data?.summary?.[metric];
  const displayUnit = meta.displayUnit ?? meta.unit;
  // Summary values arrive raw (e.g. TST minutes) and need the display transform once.
  const fmtRawSummary = (v: number | null, withUnit = false) => {
    if (v === null) return DASH;
    if (meta.format === 'clock') return fmtClockSec(v);
    const shown = meta.display ? meta.display(v) : v;
    return `${fmtNumber(shown, meta.digits)}${withUnit && displayUnit ? ` ${displayUnit}` : ''}`;
  };

  const tooltip = (idx: number): TooltipContent | null => trendTooltipFor(days, chart, meta, ma, idx);

  const comparison = query.data?.comparison ?? null;
  const compareDelta = comparison?.deltas?.[metric] ?? null;
  const comparePct = comparison?.pctDeltas?.[metric] ?? null;
  const compareGood =
    compareDelta === null
      ? null
      : meta.betterDirection === 'up'
        ? compareDelta > 0
        : meta.betterDirection === 'down'
          ? compareDelta < 0
          : null;
  const compareColor = compareGood === null ? '#6B7488' : compareGood ? COLORS.emerald : COLORS.rose;

  const sparse = summary ? summary.count < 7 : false;
  const bucketLimited = bucket !== 'day' && !CANONICAL_METRIC_KEYS.has(metric);

  const regimeOptions = useMemo(() => {
    const seen = new Set<string>();
    const out: { value: string; label: string }[] = [{ value: 'all', label: 'All regimes' }];
    for (const r of regimes) {
      const value = `${r.source}/${r.deviceFamily}`;
      if (seen.has(value)) continue;
      seen.add(value);
      out.push({ value, label: `${regimeLabel(r)} (${r.days}d)` });
    }
    return out;
  }, [regimes]);

  const changeRange = (next: RangeKey) => {
    if (next === 'custom') {
      setCustomFrom(from ?? '');
      setCustomTo(resolvedTo ?? '');
    }
    setRange(next);
  };

  const onFromInput = (value: string) => {
    if (!customTo) setCustomTo(resolvedTo ?? '');
    setCustomFrom(value);
    setRange('custom');
  };

  const onToInput = (value: string) => {
    if (!customFrom) setCustomFrom(from ?? '');
    setCustomTo(value);
    setRange('custom');
  };

  const openAnnotationForm = () => {
    if (!annDate) setAnnDate(resolvedTo ?? isoDay(new Date()));
    setShowAnnotationForm((v) => !v);
  };

  const submitAnnotation = () => {
    const title = annTitle.trim();
    if (!title || !annDate) return;
    const input: AnnotationInput = {
      date: annDate,
      endDate: annEndDate.trim() || undefined,
      category: annCategory,
      title,
      notes: annNotes.trim(),
      tags: [],
    };
    createAnnotation.mutate(input, {
      onSuccess: () => {
        setAnnTitle('');
        setAnnNotes('');
        setAnnEndDate('');
        setShowAnnotationForm(false);
      },
    });
  };

  const shownFrom = range === 'custom' ? customFrom : from ?? '';
  const shownTo = range === 'custom' ? customTo : resolvedTo ?? '';

  const yFmt = (v: number) =>
    meta.format === 'clock' ? fmtClockSec(v) : fmtNumber(v, meta.digits);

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

  const annotations: Annotation[] = annotationsQuery.data?.annotations ?? [];
  const slopeRows = query.data?.slopes ?? [];

  return (
    <div className="anim-in space-y-5">
      <section className="surface p-4 sm:p-5">
        {/* Range + bucket + compare controls */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <Segmented value={range} onChange={changeRange} options={RANGE_OPTIONS} />
            <div className="flex items-center gap-1.5">
              <input
                type="date"
                aria-label="Custom range start"
                value={shownFrom}
                onChange={(e) => onFromInput(e.target.value)}
                className="field h-7 w-[128px] px-2 py-0 font-mono text-[10px]"
              />
              <span className="text-[10px] text-faint">→</span>
              <input
                type="date"
                aria-label="Custom range end"
                value={shownTo}
                onChange={(e) => onToInput(e.target.value)}
                className="field h-7 w-[128px] px-2 py-0 font-mono text-[10px]"
              />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5">
              <span className="hidden text-[9.5px] uppercase tracking-[0.1em] text-faint sm:inline">Granularity</span>
              <Segmented size="sm" value={bucket} onChange={setBucket} options={BUCKET_OPTIONS} />
            </div>
            <div className="flex items-center gap-1.5">
              <span className="hidden text-[9.5px] uppercase tracking-[0.1em] text-faint sm:inline">Compare</span>
              <Segmented size="sm" value={compare} onChange={setCompare} options={COMPARE_OPTIONS} />
            </div>
            <div className="flex items-center gap-1.5">
              <span className="hidden text-[9.5px] uppercase tracking-[0.1em] text-faint sm:inline">Moving avg</span>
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
        </div>

        {/* Grouped metric selector */}
        <div className="mt-4 rounded-xl border border-line bg-[#0A0D13]/60 p-3">
          <div className="grid gap-3 lg:grid-cols-2">
            {METRIC_GROUPS.map((group) => (
              <div key={group.id}>
                <p className="mb-1.5 text-[8.5px] font-semibold uppercase tracking-[0.11em] text-faint">
                  {group.id}
                  <span className="ml-1.5 font-mono text-[8px] text-faint/70">{group.keys.length}</span>
                </p>
                <div className="flex flex-wrap gap-1">
                  {group.keys.map((key) => {
                    const m = METRICS[key];
                    const active = key === metric;
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setMetric(key)}
                        title={m.description}
                        className="ring-focus rounded-full border px-2.5 py-[3px] text-[10.5px] font-medium transition-all"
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
              </div>
            ))}
          </div>
          <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-line pt-2 text-[10px] text-muted">
            <span className="inline-flex items-center gap-1.5 font-medium" style={{ color: meta.color }}>
              <span className="h-1.5 w-1.5 rounded-full" style={{ background: meta.color }} />
              {meta.label}
            </span>
            <span>{meta.description}</span>
            {meta.nativeOnly ? <Pill color={COLORS.teal}>NATIVE GEN5 ONLY</Pill> : null}
            {meta.betterDirection !== 'neutral' ? (
              <span className="font-mono text-[9px] text-faint">
                better: {meta.betterDirection === 'up' ? 'higher' : 'lower'}
              </span>
            ) : null}
          </div>
        </div>

        {/* Honest calibration / coverage notices */}
        {query.isLoading && !query.data ? null : bucketLimited ? (
          <div className="mt-3 flex items-start gap-2 rounded-lg border border-amber/25 bg-amber/[0.05] px-3 py-2 text-[10.5px] leading-relaxed text-amber">
            <span>
              Weekly/monthly buckets aggregate the canonical metrics only. Switch granularity to Daily to chart{' '}
              {meta.label}; the summary stats below still use the full daily series.
            </span>
          </div>
        ) : summary && summary.count === 0 ? (
          <div className="mt-3 flex items-start gap-2 rounded-lg border border-amber/25 bg-amber/[0.05] px-3 py-2 text-[10.5px] leading-relaxed text-amber">
            <span>
              No {meta.label} values recorded in this range.
              {meta.nativeOnly ? ' This is a native Gen5-only metric — imported WHOOP history is null until the band calibrates.' : ' Missing measurements stay null rather than zero.'}
            </span>
          </div>
        ) : sparse ? (
          <div className="mt-3 flex items-start gap-2 rounded-lg border border-cyan/20 bg-cyan/[0.04] px-3 py-2 text-[10.5px] leading-relaxed text-dim">
            <span>
              Sparse coverage: only {summary?.count ?? 0} valid day(s) in this window — treat the trajectory and
              correlation cautiously.
            </span>
          </div>
        ) : null}

        {/* Comparison badges */}
        {compare !== 'off' && comparison ? (
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-xl border border-line bg-[#0A0B10] px-3 py-2">
            <Pill color={COLORS.cyan}>
              {comparison.mode === 'yoy' ? 'YEAR-OVER-YEAR' : 'VS PRIOR PERIOD'}
            </Pill>
            <span className="font-mono text-[9.5px] text-faint">
              {comparison.currentFrom} → {comparison.currentTo} vs {comparison.priorFrom} → {comparison.priorTo}
            </span>
            {comparison.available ? (
              <span className="inline-flex items-center gap-2 text-[11px] font-medium" style={{ color: compareColor }}>
                <span className="tnum font-mono">{formatMetricDelta(compareDelta, meta)}</span>
                {comparePct !== null ? (
                  <span className="tnum font-mono text-[10px] text-muted">{fmtSigned(comparePct, 1, '%')}</span>
                ) : null}
              </span>
            ) : (
              <span className="text-[10.5px] text-muted">{comparison.note}</span>
            )}
            {comparison.available && comparison.note ? (
              <span className="text-[9.5px] text-faint">{comparison.note}</span>
            ) : null}
          </div>
        ) : null}

        {/* Chart header with annotation action */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="font-mono text-[9.5px] text-faint">
              {from && resolvedTo ? `${from} → ${resolvedTo}` : 'loading range'}
              {query.isFetching && !query.isLoading ? ' · updating…' : ''}
            </span>
            <span className="font-mono text-[9px] text-faint">
              {bucket === 'day' ? 'Daily points' : bucket === 'week' ? 'Weekly means' : 'Monthly means'}
            </span>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={openAnnotationForm}
            icon={<Plus size={12} />}
          >
            Add Milestone / Note
          </Button>
        </div>

        {showAnnotationForm ? (
          <div className="mt-3 rounded-xl border border-violet/25 bg-violet/[0.035] p-3">
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              <label className="block">
                <span className="mb-1 block text-[8.5px] font-medium uppercase tracking-[0.09em] text-faint">Date</span>
                <input
                  type="date"
                  value={annDate}
                  onChange={(e) => setAnnDate(e.target.value)}
                  className="field h-8 py-0 font-mono text-[11px]"
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-[8.5px] font-medium uppercase tracking-[0.09em] text-faint">
                  End date <span className="normal-case tracking-normal">(optional)</span>
                </span>
                <input
                  type="date"
                  value={annEndDate}
                  onChange={(e) => setAnnEndDate(e.target.value)}
                  className="field h-8 py-0 font-mono text-[11px]"
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-[8.5px] font-medium uppercase tracking-[0.09em] text-faint">
                  Category
                </span>
                <select
                  value={annCategory}
                  onChange={(e) => setAnnCategory(e.target.value)}
                  className="field h-8 py-0 text-[11px]"
                >
                  {ANNOTATION_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {titleCase(c)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="mb-1 block text-[8.5px] font-medium uppercase tracking-[0.09em] text-faint">Title</span>
                <input
                  value={annTitle}
                  onChange={(e) => setAnnTitle(e.target.value)}
                  placeholder="e.g. Started creatine"
                  className="field h-8 py-0 text-[11px]"
                />
              </label>
            </div>
            <label className="mt-2 block">
              <span className="mb-1 block text-[8.5px] font-medium uppercase tracking-[0.09em] text-faint">Notes</span>
              <input
                value={annNotes}
                onChange={(e) => setAnnNotes(e.target.value)}
                placeholder="Optional context for before/after comparison"
                className="field h-8 py-0 text-[11px]"
              />
            </label>
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
              <p className="text-[9.5px] text-faint">
                Milestones and experiments appear as labeled vertical markers and are evaluated by the N-of-1 impact
                engine.
              </p>
              <div className="flex items-center gap-2">
                {createAnnotation.isError ? (
                  <span className="text-[10px] text-rose">{(createAnnotation.error as Error).message}</span>
                ) : null}
                <Button variant="ghost" size="sm" onClick={() => setShowAnnotationForm(false)}>
                  Cancel
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  onClick={submitAnnotation}
                  loading={createAnnotation.isPending}
                  disabled={!annTitle.trim() || !annDate}
                >
                  Save marker
                </Button>
              </div>
            </div>
          </div>
        ) : null}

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
              seams={markers}
              tooltip={tooltip}
              yFmt={yFmt}
              yDomain={meta.format === 'clock' ? undefined : meta.domain ? [meta.domain[0], meta.domain[1]] : undefined}
            />
          )}
        </div>

        {/* Annotation chips */}
        {annotations.length > 0 ? (
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            <span className="text-[8.5px] font-semibold uppercase tracking-[0.1em] text-faint">Milestones</span>
            {annotations.map((a) => (
              <span
                key={a.id}
                className="inline-flex items-center gap-1.5 rounded-full border border-violet/25 bg-violet/[0.06] px-2 py-[3px] text-[10px] text-dim"
                title={a.notes || a.title}
              >
                <span className="h-1.5 w-1.5 rounded-full bg-violet" />
                <span className="font-mono text-[9px] text-faint">{a.date}</span>
                <span className="font-medium text-ink">{a.title}</span>
                <span className="text-[9px] text-faint">{titleCase(a.category)}</span>
                <button
                  type="button"
                  onClick={() => deleteAnnotation.mutate(a.id)}
                  aria-label={`Delete annotation ${a.title}`}
                  title="Delete annotation"
                  className="ring-focus rounded p-0.5 text-faint transition-colors hover:text-rose"
                >
                  <Trash2 size={10} />
                </button>
              </span>
            ))}
          </div>
        ) : null}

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

      {/* Provenance regime breakdown + slopes */}
      <section className="grid gap-4 xl:grid-cols-2">
        <div className="surface p-4 sm:p-5">
          <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
            <div>
              <p className="label">Provenance regimes</p>
              <h2 className="mt-0.5 text-[14px] font-semibold text-ink">Same-sensor baselines side by side</h2>
              <p className="mt-0.5 text-[10.5px] text-muted">
                Source, device family and algorithm version define separate regimes — medians are never blended.
              </p>
            </div>
            <Pill color={COLORS.violet}>{regimes.length} regime{regimes.length === 1 ? '' : 's'}</Pill>
          </div>
          {query.isLoading && !query.data ? (
            <Skeleton className="h-[150px] w-full rounded-xl" />
          ) : regimes.length === 0 ? (
            <p className="rounded-lg border border-dashed border-line px-3 py-6 text-center text-[11px] text-muted">
              No provenance regimes in this range.
            </p>
          ) : (
            <div className="grid gap-2.5 sm:grid-cols-2">
              {regimes.map((r, idx) => {
                const color = regimeColor(r, idx);
                const target = r.calibrationTarget > 0 ? r.calibrationTarget : 28;
                const pct = Math.max(0, Math.min(100, (r.days / target) * 100));
                return (
                  <div key={`${r.source}-${r.deviceFamily}-${r.algoVersion}-${idx}`} className="rounded-xl border border-line bg-[#0A0D13] p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-ink">
                          <span className="h-1.5 w-1.5 rounded-full" style={{ background: color }} />
                          {regimeLabel(r)}
                        </p>
                        <p className="mt-0.5 truncate font-mono text-[8.5px] text-faint">
                          {r.source}/{r.deviceFamily || 'unknown'}/v{r.algoVersion}
                        </p>
                      </div>
                      <Pill color={r.calibrating ? COLORS.amber : COLORS.emerald} className="!text-[8.5px]">
                        {r.calibrating ? `CALIBRATING ${r.days}/${target}` : `CALIBRATED ${r.days}d`}
                      </Pill>
                    </div>
                    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/[0.05]">
                      <span
                        className="block h-full rounded-full"
                        style={{ width: `${pct}%`, background: r.calibrating ? COLORS.amber : color }}
                      />
                    </div>
                    <p className="mt-1.5 font-mono text-[9px] text-faint">
                      {r.from && r.to ? `${r.from} → ${r.to}` : 'no date span'} · {r.days} days
                    </p>
                    <div className="mt-2.5 grid grid-cols-5 gap-1.5 border-t border-line pt-2">
                      <div>
                        <p className="text-[8px] uppercase tracking-[0.08em] text-faint">Ready</p>
                        <p className="tnum font-mono text-[10.5px]" style={{ color: COLORS.emerald }}>
                          {fmtNumber(r.readinessMedian ?? r.readinessMean, 0)}
                        </p>
                      </div>
                      <div>
                        <p className="text-[8px] uppercase tracking-[0.08em] text-faint">HRV</p>
                        <p className="tnum font-mono text-[10.5px]" style={{ color: COLORS.cyan }}>
                          {fmtNumber(r.rmssdMedian ?? r.rmssdMean, 1)}
                        </p>
                      </div>
                      <div>
                        <p className="text-[8px] uppercase tracking-[0.08em] text-faint">RHR</p>
                        <p className="tnum font-mono text-[10.5px]" style={{ color: COLORS.coral }}>
                          {fmtNumber(r.rhrMedian ?? r.rhrMean, 0)}
                        </p>
                      </div>
                      <div>
                        <p className="text-[8px] uppercase tracking-[0.08em] text-faint">Sleep</p>
                        <p className="tnum font-mono text-[10.5px] text-dim">
                          {fmtSleepHours(r.tstMinMedian ?? r.tstMinMean)}
                        </p>
                      </div>
                      <div>
                        <p className="text-[8px] uppercase tracking-[0.08em] text-faint">Strain</p>
                        <p className="tnum font-mono text-[10.5px] text-dim">
                          {fmtNumber(r.strainMedian ?? r.strainMean, 1)}
                        </p>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="surface p-4 sm:p-5">
          <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
            <div>
              <p className="label">Long-term drift</p>
              <h2 className="mt-0.5 text-[14px] font-semibold text-ink">Theil-Sen slope per month</h2>
              <p className="mt-0.5 text-[10.5px] text-muted">
                Robust slope with moving-block bootstrap 95% CI and personal SWC (half baseline SD).
              </p>
            </div>
            <Pill color={COLORS.cyan}>{slopeRows.filter((s) => s.slopePerMonth !== null).length}/5 estimated</Pill>
          </div>
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-1">
            {slopeRows.length === 0 ? (
              <p className="rounded-lg border border-dashed border-line px-3 py-6 text-center text-[11px] text-muted">
                Not enough days yet for Theil-Sen slopes.
              </p>
            ) : (
              slopeRows.map((s) => {
                const m = METRICS[s.metric as MetricKey];
                const slope = s.slopePerMonth;
                const good = slopeGood(s.metric, slope);
                const color = good === null ? '#6B7488' : good ? COLORS.emerald : COLORS.rose;
                const Arrow = slope != null && slope < 0 ? ArrowDownRight : ArrowUpRight;
                const unit = s.metric === 'tst_min' ? 'min/mo' : m?.unit ? `${m.unit}/mo` : '/mo';
                const swcUnit = s.metric === 'tst_min' ? 'min' : m?.unit ?? '';
                return (
                  <div key={s.metric} className="rounded-xl border border-line bg-[#0A0D13] px-3 py-2.5">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="inline-flex min-w-[112px] items-center gap-1.5 text-[11px] font-medium text-ink">
                        <span className="h-1.5 w-1.5 rounded-full" style={{ background: m?.color ?? '#6B7488' }} />
                        {m?.label ?? titleCase(s.metric)}
                      </span>
                      <span className="inline-flex items-center gap-1 font-mono text-[11px]" style={{ color }}>
                        {slope !== null ? <Arrow size={12} /> : null}
                        {slope !== null
                          ? fmtSigned(slope, s.metric === 'strain' ? 2 : 1, unit)
                          : 'needs 45 valid days'}
                      </span>
                      {s.swcPerMonth !== null ? (
                        <span className="font-mono text-[9.5px] text-faint">
                          SWC {fmtNumber(s.swcPerMonth, s.metric === 'strain' ? 2 : 1)} {swcUnit}/mo
                        </span>
                      ) : null}
                      {s.ciLow !== null && s.ciHigh !== null ? (
                        <span className="font-mono text-[9.5px] text-faint">
                          95% CI {fmtNumber(s.ciLow, 2)} → {fmtNumber(s.ciHigh, 2)}
                        </span>
                      ) : null}
                      <span className="ml-auto inline-flex items-center gap-1.5">
                        {s.meaningful ? <Pill color={COLORS.cyan} className="!text-[8px]">MEANINGFUL</Pill> : null}
                        <span className="font-mono text-[9px] text-faint">n={s.n}</span>
                      </span>
                    </div>
                    <p className="mt-1.5 text-[10px] leading-relaxed text-muted">{s.interpretation}</p>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </section>

      {/* Dual-metric lagged scatter & correlation explorer */}
      <section className="surface p-4 sm:p-5">
        <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
          <div>
            <p className="label">Correlation explorer</p>
            <h2 className="mt-0.5 text-[14px] font-semibold text-ink">Dual-metric lagged scatter & correlation</h2>
            <p className="mt-0.5 text-[10.5px] text-muted">
              Pick any two metrics and a calendar lag (−7 to +7 days). Positive lag means Y is measured that many days
              after X.
            </p>
          </div>
          {scatterQuery.data?.regimeWarning ? (
            <Pill color={COLORS.amber}>MIXED PROVENANCE</Pill>
          ) : (
            <Pill color={COLORS.cyan}>SPEARMAN + n_eff</Pill>
          )}
        </div>

        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <label className="block">
            <span className="mb-1 block text-[8.5px] font-medium uppercase tracking-[0.09em] text-faint">X metric</span>
            <select
              value={scatterX}
              onChange={(e) => setScatterX(e.target.value as MetricKey)}
              className="field h-8 py-0 text-[11px]"
            >
              {METRIC_GROUPS.map((g) => (
                <optgroup key={g.id} label={g.id}>
                  {g.keys.map((k) => (
                    <option key={k} value={k}>
                      {METRICS[k].label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-[8.5px] font-medium uppercase tracking-[0.09em] text-faint">Y metric</span>
            <select
              value={scatterY}
              onChange={(e) => setScatterY(e.target.value as MetricKey)}
              className="field h-8 py-0 text-[11px]"
            >
              {METRIC_GROUPS.map((g) => (
                <optgroup key={g.id} label={g.id}>
                  {g.keys.map((k) => (
                    <option key={k} value={k}>
                      {METRICS[k].label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-[8.5px] font-medium uppercase tracking-[0.09em] text-faint">
              Calendar lag · {scatterLag > 0 ? `Y ${scatterLag}d later` : scatterLag < 0 ? `Y ${-scatterLag}d earlier` : 'same day'}
            </span>
            <input
              type="range"
              min={-7}
              max={7}
              step={1}
              value={scatterLag}
              onChange={(e) => setScatterLag(Number(e.target.value))}
              className="w-full accent-cyan"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-[8.5px] font-medium uppercase tracking-[0.09em] text-faint">Regime</span>
            <select
              value={scatterRegime}
              onChange={(e) => setScatterRegime(e.target.value)}
              className="field h-8 py-0 text-[11px]"
            >
              {regimeOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="mt-4 grid gap-4 lg:grid-cols-[1.15fr_0.85fr]">
          <div>
            {scatterQuery.isLoading && !scatterQuery.data ? (
              <Skeleton className="h-[260px] w-full rounded-xl" />
            ) : scatterQuery.isError ? (
              <ErrorState error={scatterQuery.error} onRetry={() => void scatterQuery.refetch()} />
            ) : scatterQuery.data ? (
              <ScatterPlot response={scatterQuery.data} regimes={regimes} />
            ) : (
              <div className="flex h-[260px] items-center justify-center rounded-xl border border-dashed border-line text-[11px] text-muted">
                Pick two metrics to explore their relationship.
              </div>
            )}
          </div>

          <div className="rounded-xl border border-line bg-[#0A0D13] p-4">
            {scatterQuery.data ? (
              <>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  <div>
                    <p className="text-[8.5px] uppercase tracking-[0.09em] text-faint">Spearman ρ</p>
                    <p className="tnum mt-0.5 font-mono text-[15px] font-semibold text-ink">
                      {fmtNumber(scatterQuery.data.spearmanR, 2)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[8.5px] uppercase tracking-[0.09em] text-faint">Pearson r</p>
                    <p className="tnum mt-0.5 font-mono text-[15px] text-dim">
                      {fmtNumber(scatterQuery.data.pearsonR, 2)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[8.5px] uppercase tracking-[0.09em] text-faint">p-value</p>
                    <p className="tnum mt-0.5 font-mono text-[15px] text-dim">
                      {fmtPValue(scatterQuery.data.pValue)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[8.5px] uppercase tracking-[0.09em] text-faint">n</p>
                    <p className="tnum mt-0.5 font-mono text-[13px] text-dim">{fmtNumber(scatterQuery.data.n, 0)}</p>
                  </div>
                  <div>
                    <p className="text-[8.5px] uppercase tracking-[0.09em] text-faint">n_eff</p>
                    <p className="tnum mt-0.5 font-mono text-[13px] text-dim">
                      {fmtNumber(scatterQuery.data.nEff, 1)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[8.5px] uppercase tracking-[0.09em] text-faint">Slope</p>
                    <p className="tnum mt-0.5 font-mono text-[13px] text-dim">
                      {fmtNumber(scatterQuery.data.slope, 3)}
                    </p>
                  </div>
                </div>
                <div className="mt-3 border-t border-line pt-3">
                  <p className="text-[8.5px] font-semibold uppercase tracking-[0.1em] text-faint">
                    Plain-English interpretation
                  </p>
                  <p className="mt-1 text-[11px] leading-relaxed text-dim">
                    {scatterQuery.data.plainMeaning || 'Not enough paired days for a correlation.'}
                  </p>
                  {scatterQuery.data.regimeWarning ? (
                    <p className="mt-2 rounded-lg border border-amber/25 bg-amber/[0.05] px-2.5 py-2 text-[10px] leading-relaxed text-amber">
                      {scatterQuery.data.regimeWarning}
                    </p>
                  ) : null}
                  <p className="mt-2 text-[9px] leading-relaxed text-faint">
                    n_eff discounts autocorrelation; correlation is not proof of cause. Dots are colored by provenance
                    regime.
                  </p>
                </div>
              </>
            ) : (
              <p className="text-[11px] text-muted">Correlation stats appear once the scatter query returns.</p>
            )}
          </div>
        </div>
      </section>

      {/* Period log */}
      <section className="surface overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
          <div className="flex items-center gap-2">
            <SlidersHorizontal size={13} className="text-muted" />
            <h2 className="text-[12.5px] font-medium text-ink">
              {bucket === 'day' ? 'Daily log' : bucket === 'week' ? 'Weekly log' : 'Monthly log'}
            </h2>
            <span className="rounded border border-line bg-raised px-1.5 py-px font-mono text-[9.5px] text-faint">
              {days.length} {bucket === 'day' ? 'days' : bucket === 'week' ? 'weeks' : 'months'}
            </span>
          </div>
          <span className="inline-flex items-center gap-1 text-[10px] text-faint">
            <ArrowUpDown size={10} /> newest first · {bucket === 'day' ? 'click a row for detail' : 'daily view for day detail'}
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
                onClick={() => {
                  if (bucket === 'day') onSelectDay(day.date);
                }}
                className="flex w-full items-center gap-3 border-b border-line/60 px-4 py-2.5 text-left transition-colors last:border-b-0 active:bg-white/[0.03]"
              >
                <span
                  className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border bg-[#0B0F16] font-mono text-[12px] font-semibold"
                  style={{ color: zone.color, borderColor: `${zone.color}30` }}
                >
                  {r === null ? DASH : fmtNumber(r, 0)}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[11.5px] font-medium text-dim">{periodLabel(day.date)}</span>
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
            <p className="px-4 py-10 text-center text-[11.5px] text-muted">No rows in this range.</p>
          ) : null}
        </div>

        <div className="hidden max-h-[560px] overflow-auto md:block">
          <table className="w-full min-w-[720px] border-collapse text-[11.5px]">
            <thead className="sticky top-0 z-10 bg-[#0B0F16] text-left">
              <tr className="border-b border-line text-[9px] uppercase tracking-[0.08em] text-faint">
                <th className="px-4 py-2 font-medium">{bucket === 'day' ? 'Date' : 'Period'}</th>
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
                const clickable = bucket === 'day';
                return (
                  <tr
                    key={day.date}
                    tabIndex={0}
                    onClick={() => {
                      if (clickable) onSelectDay(day.date);
                    }}
                    onKeyDown={(e) => {
                      if (clickable && (e.key === 'Enter' || e.key === ' ')) {
                        e.preventDefault();
                        onSelectDay(day.date);
                      }
                    }}
                    aria-label={clickable ? `Open day detail for ${day.date}` : `Period ${day.date}`}
                    className={`ring-focus group border-b border-line/60 transition-colors last:border-b-0 ${
                      clickable ? 'cursor-pointer hover:bg-white/[0.025] focus-visible:bg-white/[0.04]' : ''
                    }`}
                  >
                    <td className="whitespace-nowrap px-4 py-2">
                      <span className="font-mono text-[11px] text-dim">
                        {clickable ? day.date : periodLabel(day.date)}
                      </span>
                      {clickable ? (
                        <span className="ml-2 text-[9.5px] text-faint">
                          {new Date(`${day.date}T12:00:00`).toLocaleDateString('en-US', { weekday: 'short' })}
                        </span>
                      ) : null}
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
                    No rows in this range.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>

      <p className="text-[10px] text-faint">
        Metric source: {titleCase(metric)} · seams mark WHOOP → native transitions or algorithm changes · ◆ markers are
        annotations/milestones · medians are shown per provenance regime, never blended.
      </p>
    </div>
  );
}
