import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  Plus,
  Trash2,
} from 'lucide-react';
import UPlotChart, { type ChartSeries, type TooltipContent } from '../components/UPlotChart';
import TrendPill from '../components/TrendPill';
import { SourceBadge } from '../components/SourceBadge';
import {
  Button,
  EmptyState,
  ErrorState,
  MathDisclosure,
  Segmented,
  Skeleton,
  StatusBadge,
} from '../components/ui';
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
import { computeTrendLine, formatTrendPill, type TrendLineResult } from '../lib/trendline';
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
  { value: 'prev', label: 'vs Prior' },
  { value: 'yoy', label: 'YoY' },
];

const MA_OPTIONS: { value: MaKey; label: string }[] = [
  { value: 'none', label: 'Off' },
  { value: '7', label: '7d' },
  { value: '28', label: '28d' },
];

const CORE_METRICS: { key: MetricKey; label: string }[] = [
  { key: 'rmssd', label: 'HRV' },
  { key: 'rhr', label: 'Resting HR' },
  { key: 'tst_min', label: 'Sleep' },
  { key: 'strain', label: 'Strain' },
  { key: 'readiness', label: 'Readiness' },
];

export const DEFAULT_TREND_METRIC: MetricKey = 'rmssd';

const RANGE_ALIASES: Record<string, RangeKey> = {
  '30': '30',
  '30d': '30',
  '90': '90',
  '90d': '90',
  '180': '180',
  '180d': '180',
  '365': '365',
  '365d': '365',
  '1y': '365',
  year: '365',
  all: 'all',
  custom: 'custom',
};

const BUCKET_ALIASES: Record<string, BucketKey> = {
  day: 'day',
  daily: 'day',
  week: 'week',
  weekly: 'week',
  month: 'month',
  monthly: 'month',
};

/** Parse `?metric=…&range=…&bucket=…` deep links into validated UI state. */
export function parseTrendsParams(params: URLSearchParams): {
  metric: MetricKey | null;
  range: RangeKey | null;
  bucket: BucketKey | null;
} {
  const metricRaw = params.get('metric');
  const metric =
    metricRaw && (TREND_METRICS as string[]).includes(metricRaw) ? (metricRaw as MetricKey) : null;
  const rangeRaw = params.get('range')?.toLowerCase() ?? null;
  const range = rangeRaw ? RANGE_ALIASES[rangeRaw] ?? null : null;
  const bucketRaw = params.get('bucket')?.toLowerCase() ?? null;
  const bucket = bucketRaw ? BUCKET_ALIASES[bucketRaw] ?? null : null;
  return { metric, range, bucket };
}

/** Keep HRV as the default unless it has no readings, then fall back to RHR or sleep. */
export function pickDefaultMetric(
  summary: Record<string, MetricSummary | undefined> | undefined,
  preferred: MetricKey = DEFAULT_TREND_METRIC,
): MetricKey {
  if (!summary) return preferred;
  if ((summary[preferred]?.count ?? 0) > 0) return preferred;
  for (const fallback of ['rhr', 'tst_min'] as MetricKey[]) {
    if ((summary[fallback]?.count ?? 0) > 0) return fallback;
  }
  return preferred;
}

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
  trend?: TrendLineResult | null,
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
  if (trend) {
    const trendValue = trend.values[idx] ?? null;
    if (trendValue !== null) {
      rows.push({
        label: 'Trend',
        value: formatTrendDisplay(trendValue, meta, true),
        color: trend.strokeColor,
      });
    }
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

function plainMetricName(key: MetricKey, meta: MetricMeta): string {
  switch (key) {
    case 'rmssd':
      return 'HRV';
    case 'rhr':
      return 'Resting HR';
    case 'tst_min':
      return 'Sleep';
    case 'strain':
      return 'Strain';
    case 'readiness':
      return 'Readiness';
    default:
      return meta.short || meta.label;
  }
}

function rangePhrase(range: RangeKey): string {
  switch (range) {
    case '30':
      return 'over the last 30 days';
    case '90':
      return 'over the last 90 days';
    case '180':
      return 'over the last 180 days';
    case '365':
      return 'over the last year';
    case 'all':
      return 'over your full history';
    case 'custom':
    default:
      return 'in the selected window';
  }
}

function bucketHint(bucket: BucketKey): string {
  if (bucket === 'week') return 'Weekly view smooths daily noise.';
  if (bucket === 'month') return 'Monthly view shows the long-term direction.';
  return 'Daily view shows every reading.';
}

function HeadlineStat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="min-w-0">
      <p className="text-[12px] text-muted">{label}</p>
      <p className="tnum mt-1.5 text-[22px] font-semibold leading-none tracking-tight text-ink">{value}</p>
      {sub ? <p className="mt-1.5 text-[11.5px] text-muted">{sub}</p> : null}
    </div>
  );
}

function DetailStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <p className="text-[11.5px] text-muted">{label}</p>
      <p className="tnum mt-0.5 text-[13px] font-medium text-ink">{value}</p>
    </div>
  );
}

function ToolAccordion({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
}) {
  return (
    <details className="surface group overflow-hidden">
      <summary className="ring-focus flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3.5 sm:px-5 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0">
          <span className="block text-[15px] font-semibold text-ink">{title}</span>
          {subtitle ? <span className="mt-0.5 block text-[12.5px] text-muted">{subtitle}</span> : null}
        </span>
        <ChevronDown
          size={16}
          className="shrink-0 text-muted transition-transform group-open:rotate-180"
          aria-hidden="true"
        />
      </summary>
      <div className="border-t border-line p-4 sm:p-5">{children}</div>
    </details>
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
      <div className="flex h-[260px] items-center justify-center rounded-xl border border-dashed border-line text-[12px] text-muted">
        Not enough paired days for a scatter plot.
      </div>
    );
  }
  const legendRegimes = regimes.slice(0, 4);
  return (
    <div>
      <svg
        viewBox={`0 0 ${geo.width} ${geo.height}`}
        className="h-auto w-full rounded-xl bg-[#0A0D13]"
        role="img"
        aria-label={`Scatter plot of ${response.x} against ${response.y}`}
      >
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
        <line
          x1={geo.pad}
          x2={geo.width - geo.pad}
          y1={geo.height - geo.pad}
          y2={geo.height - geo.pad}
          stroke="rgba(255,255,255,0.16)"
        />
        <line x1={geo.pad} x2={geo.pad} y1={geo.pad} y2={geo.height - geo.pad} stroke="rgba(255,255,255,0.16)" />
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
        <text
          x={geo.width / 2}
          y={geo.height - 8}
          textAnchor="middle"
          className="fill-[#8A94A6]"
          fontSize={11}
          fontFamily="ui-sans-serif, system-ui, sans-serif"
        >
          {METRICS[response.x as MetricKey]?.label ?? response.x}
        </text>
        <text
          x={12}
          y={geo.height / 2}
          textAnchor="middle"
          transform={`rotate(-90 12 ${geo.height / 2})`}
          className="fill-[#8A94A6]"
          fontSize={11}
          fontFamily="ui-sans-serif, system-ui, sans-serif"
        >
          {METRICS[response.y as MetricKey]?.label ?? response.y}
        </text>
        <text x={geo.pad} y={geo.height - geo.pad + 14} fontSize={11} className="fill-[#5C667A]">
          {fmtNumber(geo.xMin, 1)}
        </text>
        <text
          x={geo.width - geo.pad}
          y={geo.height - geo.pad + 14}
          textAnchor="end"
          fontSize={11}
          className="fill-[#5C667A]"
        >
          {fmtNumber(geo.xMax, 1)}
        </text>
        <text x={geo.pad - 5} y={geo.pad + 4} textAnchor="end" fontSize={11} className="fill-[#5C667A]">
          {fmtNumber(geo.yMax, 1)}
        </text>
        <text
          x={geo.pad - 5}
          y={geo.height - geo.pad}
          textAnchor="end"
          fontSize={11}
          className="fill-[#5C667A]"
        >
          {fmtNumber(geo.yMin, 1)}
        </text>
      </svg>
      {legendRegimes.length > 0 ? (
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
          {legendRegimes.map((r, idx) => (
            <span
              key={`${r.source}-${r.deviceFamily}-${idx}`}
              className="inline-flex items-center gap-1.5 text-[11.5px] text-muted"
            >
              <span className="h-1.5 w-1.5 rounded-full" style={{ background: regimeColor(r, idx) }} />
              {regimeLabel(r)}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function TrendsPage({
  onSelectDay,
  params,
}: {
  onSelectDay: (date: string) => void;
  params?: URLSearchParams;
}) {
  const statusQuery = useStatus();
  const status = statusQuery.data;

  const initialParams = useMemo(() => {
    if (params) return new URLSearchParams(params.toString());
    if (typeof window === 'undefined') return new URLSearchParams();
    const hash = window.location.hash;
    const queryStart = hash.indexOf('?');
    return new URLSearchParams(queryStart === -1 ? '' : hash.slice(queryStart + 1));
  }, [params]);
  const initial = useMemo(() => parseTrendsParams(initialParams), [initialParams]);
  const initialParamsKey = useMemo(() => initialParams.toString(), [initialParams]);

  const [range, setRange] = useState<RangeKey>(() => initial.range ?? '90');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [metric, setMetric] = useState<MetricKey>(() => initial.metric ?? DEFAULT_TREND_METRIC);
  const metricTouchedRef = useRef(Boolean(initial.metric));
  const appliedParamsKeyRef = useRef(initialParamsKey);
  const [ma, setMa] = useState<MaKey>('7');
  const [bucket, setBucket] = useState<BucketKey>(() => initial.bucket ?? 'day');
  const [compare, setCompare] = useState<CompareKey>('off');
  const [metricPickerOpen, setMetricPickerOpen] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [showTrendLine, setShowTrendLine] = useState(true);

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

  useEffect(() => {
    if (appliedParamsKeyRef.current === initialParamsKey) return;
    appliedParamsKeyRef.current = initialParamsKey;
    const parsed = parseTrendsParams(initialParams);
    if (parsed.metric) {
      setMetric(parsed.metric);
      metricTouchedRef.current = true;
    }
    if (parsed.range) setRange(parsed.range);
    if (parsed.bucket) setBucket(parsed.bucket);
  }, [initialParams, initialParamsKey]);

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

  /* Fall back from HRV only when the user has not explicitly chosen a metric. */
  useEffect(() => {
    if (metricTouchedRef.current) return;
    const summary = query.data?.summary;
    if (!summary) return;
    if (metric === DEFAULT_TREND_METRIC && (summary[DEFAULT_TREND_METRIC]?.count ?? 0) === 0) {
      const fallback = pickDefaultMetric(summary, DEFAULT_TREND_METRIC);
      if (fallback !== metric) setMetric(fallback);
    }
  }, [query.data?.summary, metric]);

  const days = query.data?.days ?? [];
  const meta = METRICS[metric];
  const metricName = plainMetricName(metric, meta);
  const regimes = query.data?.regimeSummaries ?? [];

  const chart = useMemo(() => buildTrendChart(days, metric, ma), [days, metric, ma]);

  const trend = useMemo(
    () => computeTrendLine(chart.x, chart.values, { betterDirection: meta.betterDirection }),
    [chart.x, chart.values, meta.betterDirection],
  );
  const trendRate = (v: number) => `${fmtSigned(v, meta.digits, meta.displayUnit ?? meta.unit)}/mo`;
  const trendPill = trend
    ? formatTrendPill(trend, { formatRate: trendRate, betterDirection: meta.betterDirection })
    : null;

  const series = useMemo<ChartSeries[]>(() => {
    const dialDaily = showTrendLine && bucket === 'day';
    const base: ChartSeries[] = [
      {
        label: meta.label,
        color: dialDaily ? `${meta.color}B3` : meta.color,
        width: dialDaily ? 1.4 : 1.9,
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
    if (showTrendLine && trend) {
      base.push({
        label: 'Trend',
        color: trend.strokeColor,
        width: 2.25,
        dash: [7, 5],
      });
    }
    return base;
  }, [meta, chart.avg, ma, showTrendLine, bucket, trend]);

  const data = useMemo(
    () =>
      [
        chart.x,
        chart.values,
        ...(chart.avg ? [chart.avg] : []),
        ...(showTrendLine && trend ? [trend.values] : []),
      ] as [number[], ...(number | null)[][]],
    [chart, showTrendLine, trend],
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
  const fmtRawPlain = (v: number | null) => {
    if (v === null) return DASH;
    if (meta.format === 'clock') return fmtClockSec(v);
    const shown = meta.display ? meta.display(v) : v;
    return fmtNumber(shown, meta.digits);
  };
  const typicalRange =
    summary && summary.p10 !== null && summary.p90 !== null
      ? meta.format === 'clock'
        ? `${fmtClockSec(summary.p10)}–${fmtClockSec(summary.p90)}`
        : `${fmtRawPlain(summary.p10)}–${fmtRawPlain(summary.p90)}${displayUnit ? ` ${displayUnit}` : ''}`
      : DASH;

  const trendCopy =
    trend && trendPill
      ? trend.direction === 'steady'
        ? 'The long-run trend is steady.'
        : `The long-run trend is ${trendPill.label.toLowerCase()}${
            trendPill.tone === 'good'
              ? ' — a helpful direction.'
              : trendPill.tone === 'watch'
                ? ' — worth watching.'
                : '.'
          }`
      : '';
  const takeaway =
    summary && summary.count > 0
      ? `${metricName} averaged ${fmtRawSummary(summary.mean, true)} ${rangePhrase(range)}${
          typicalRange !== DASH ? ` (typical range ${typicalRange})` : ''
        }. ${trendCopy ? `${trendCopy} ` : ''}${bucketHint(bucket)} Vertical markers show sensor changes and milestones.`
      : summary && summary.count === 0
        ? `No ${metricName} readings are recorded ${rangePhrase(range)}.${
            meta.nativeOnly ? ' This sensor metric is still building coverage.' : ''
          }`
        : `Loading ${metricName} readings ${rangePhrase(range)}…`;

  const tooltip = (idx: number): TooltipContent | null =>
    trendTooltipFor(days, chart, meta, ma, idx, showTrendLine ? trend : null);

  const comparison = query.data?.comparison ?? null;
  const compareDelta = comparison?.deltas?.[metric] ?? null;
  const comparePct = comparison?.pctDeltas?.[metric] ?? null;

  const sparse = summary ? summary.count < 7 : false;
  const bucketLimited = bucket !== 'day' && !CANONICAL_METRIC_KEYS.has(metric);

  const regimeOptions = useMemo(() => {
    const seen = new Set<string>();
    const out: { value: string; label: string }[] = [{ value: 'all', label: 'All sensor periods' }];
    for (const r of regimes) {
      const value = `${r.source}/${r.deviceFamily}`;
      if (seen.has(value)) continue;
      seen.add(value);
      out.push({ value, label: `${regimeLabel(r)} (${r.days}d)` });
    }
    return out;
  }, [regimes]);

  const chooseMetric = (key: MetricKey) => {
    metricTouchedRef.current = true;
    setMetric(key);
    setMetricPickerOpen(false);
  };

  const coverageLabel = (key: MetricKey): string => {
    const s = query.data?.summary?.[key];
    if (!s) return query.data ? 'No data' : '—';
    if (s.count <= 0) return 'No data';
    return METRICS[key].nativeOnly ? `${s.count}d native` : `${s.count}d`;
  };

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
    <div className="anim-in space-y-4">
      <section className="surface p-4 sm:p-5">
        {/* Clean control bar */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Metric">
            {CORE_METRICS.map((m) => {
              const active = metric === m.key;
              return (
                <button
                  key={m.key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => chooseMetric(m.key)}
                  className={`ring-focus rounded-lg border px-3 py-1.5 text-[12.5px] font-medium transition-colors ${
                    active
                      ? 'border-line-strong bg-elevated text-ink'
                      : 'border-line bg-transparent text-muted hover:text-ink'
                  }`}
                >
                  {m.label}
                </button>
              );
            })}
            <button
              type="button"
              aria-expanded={metricPickerOpen}
              onClick={() => setMetricPickerOpen((v) => !v)}
              className="ring-focus inline-flex items-center gap-1.5 rounded-lg border border-line bg-raised px-3 py-1.5 text-[12.5px] font-medium text-dim transition-colors hover:border-line-strong hover:text-ink"
            >
              All metrics ({TREND_METRICS.length})
              <ChevronDown
                size={13}
                className={`transition-transform ${metricPickerOpen ? 'rotate-180' : ''}`}
                aria-hidden="true"
              />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Segmented size="sm" value={range} onChange={changeRange} options={RANGE_OPTIONS} />
            <button
              type="button"
              aria-expanded={optionsOpen}
              onClick={() => setOptionsOpen((v) => !v)}
              className="ring-focus inline-flex items-center gap-1.5 rounded-lg border border-line bg-raised px-3 py-1.5 text-[12.5px] font-medium text-dim transition-colors hover:border-line-strong hover:text-ink"
            >
              Options
              <ChevronDown
                size={13}
                className={`transition-transform ${optionsOpen ? 'rotate-180' : ''}`}
                aria-hidden="true"
              />
            </button>
          </div>
        </div>

        {range === 'custom' ? (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <input
              type="date"
              aria-label="Custom range start"
              value={shownFrom}
              onChange={(e) => onFromInput(e.target.value)}
              className="field h-8 w-[140px] px-2 py-0 font-mono text-[11px]"
            />
            <span className="text-[11.5px] text-muted">to</span>
            <input
              type="date"
              aria-label="Custom range end"
              value={shownTo}
              onChange={(e) => onToInput(e.target.value)}
              className="field h-8 w-[140px] px-2 py-0 font-mono text-[11px]"
            />
          </div>
        ) : null}

        {/* Collapsible grouped metric picker */}
        {metricPickerOpen ? (
          <div className="mt-4 border-t border-line pt-4">
            <div className="grid gap-x-6 gap-y-4 lg:grid-cols-2">
              {METRIC_GROUPS.map((group) => (
                <div key={group.id}>
                  <p className="mb-2 text-[12px] font-semibold text-dim">{group.id}</p>
                  <div className="space-y-0.5">
                    {group.keys.map((key) => {
                      const m = METRICS[key];
                      const active = key === metric;
                      const cov = coverageLabel(key);
                      return (
                        <button
                          key={key}
                          type="button"
                          aria-pressed={active}
                          onClick={() => chooseMetric(key)}
                          className={`ring-focus flex w-full items-start gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors ${
                            active ? 'bg-white/[0.05]' : 'hover:bg-white/[0.025]'
                          }`}
                        >
                          <span
                            className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full"
                            style={{ background: active ? m.color : '#4A5266' }}
                          />
                          <span className="min-w-0 flex-1">
                            <span className="block text-[13px] font-medium text-ink">{m.label}</span>
                            <span className="mt-0.5 block text-[11.5px] leading-snug text-muted">
                              {m.description}
                            </span>
                          </span>
                          <span className="tnum shrink-0 rounded-full border border-line bg-raised/60 px-2 py-0.5 text-[11px] text-muted">
                            {cov}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {/* Collapsible options */}
        {optionsOpen ? (
          <div className="mt-4 border-t border-line pt-4">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
              <div className="flex items-center gap-2">
                <span className="text-[12px] text-muted">Granularity</span>
                <Segmented size="sm" value={bucket} onChange={setBucket} options={BUCKET_OPTIONS} />
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[12px] text-muted">Compare</span>
                <Segmented size="sm" value={compare} onChange={setCompare} options={COMPARE_OPTIONS} />
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[12px] text-muted">Moving avg</span>
                <Segmented size="sm" value={ma} onChange={setMa} options={MA_OPTIONS} />
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[12px] text-muted">Trend line</span>
                <Segmented
                  size="sm"
                  value={showTrendLine ? 'on' : 'off'}
                  onChange={(v) => setShowTrendLine(v === 'on')}
                  options={[
                    { value: 'on', label: 'On' },
                    { value: 'off', label: 'Off' },
                  ]}
                />
              </div>
              <Button variant="secondary" size="sm" onClick={openAnnotationForm} icon={<Plus size={12} />}>
                Add Milestone
              </Button>
            </div>
          </div>
        ) : null}

        {showAnnotationForm ? (
          <div className="mt-4 border-t border-line pt-4">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <label className="block">
                <span className="mb-1 block text-[11.5px] text-muted">Date</span>
                <input
                  type="date"
                  value={annDate}
                  onChange={(e) => setAnnDate(e.target.value)}
                  className="field h-8 py-0 font-mono text-[11px]"
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-[11.5px] text-muted">End date (optional)</span>
                <input
                  type="date"
                  value={annEndDate}
                  onChange={(e) => setAnnEndDate(e.target.value)}
                  className="field h-8 py-0 font-mono text-[11px]"
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-[11.5px] text-muted">Category</span>
                <select
                  value={annCategory}
                  onChange={(e) => setAnnCategory(e.target.value)}
                  className="field h-8 py-0 text-[12px]"
                >
                  {ANNOTATION_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {titleCase(c)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="mb-1 block text-[11.5px] text-muted">Title</span>
                <input
                  value={annTitle}
                  onChange={(e) => setAnnTitle(e.target.value)}
                  placeholder="e.g. Started creatine"
                  className="field h-8 py-0 text-[12px]"
                />
              </label>
            </div>
            <label className="mt-3 block">
              <span className="mb-1 block text-[11.5px] text-muted">Notes</span>
              <input
                value={annNotes}
                onChange={(e) => setAnnNotes(e.target.value)}
                placeholder="Optional context for before/after comparison"
                className="field h-8 py-0 text-[12px]"
              />
            </label>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11.5px] text-muted">
                Milestones and experiments appear as labeled vertical markers and are evaluated by the N-of-1 impact
                engine.
              </p>
              <div className="flex items-center gap-2">
                {createAnnotation.isError ? (
                  <span className="text-[11.5px] text-rose">{(createAnnotation.error as Error).message}</span>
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

        {/* Coverage notices */}
        {query.isLoading && !query.data ? null : bucketLimited ? (
          <div className="mt-4 flex items-start gap-2.5 rounded-lg bg-amber/[0.06] px-3 py-2.5 text-[12px] leading-relaxed text-amber">
            <StatusBadge tone="watch" size="sm" label="Bucket limit" />
            <span>
              Weekly and monthly buckets aggregate the canonical metrics only. Switch to Daily to chart {metricName};
              summary statistics still use the full daily series.
            </span>
          </div>
        ) : summary && summary.count === 0 ? (
          <div className="mt-4 flex items-start gap-2.5 rounded-lg bg-amber/[0.06] px-3 py-2.5 text-[12px] leading-relaxed text-amber">
            <StatusBadge tone="watch" size="sm" label="No readings" />
            <span>
              No {metricName} values recorded in this range.
              {meta.nativeOnly
                ? ' This is a native Gen5-only metric — imported WHOOP history is null until the band calibrates.'
                : ' Missing measurements stay null rather than zero.'}
            </span>
          </div>
        ) : sparse ? (
          <div className="mt-4 flex items-start gap-2.5 rounded-lg bg-white/[0.03] px-3 py-2.5 text-[12px] leading-relaxed text-dim">
            <StatusBadge tone="learning" size="sm" label="Sparse coverage" />
            <span>
              Only {summary?.count ?? 0} valid day(s) in this window — treat the trajectory and correlations
              cautiously.
            </span>
          </div>
        ) : null}

        {/* Chart header metadata */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-muted">
          <span className="tnum font-mono">
            {from && resolvedTo ? `${from} → ${resolvedTo}` : 'loading range'}
            {query.isFetching && !query.isLoading ? ' · updating…' : ''}
          </span>
          <span className="inline-flex flex-wrap items-center justify-end gap-2">
            {showTrendLine && trend ? (
              <TrendPill
                trend={trend}
                options={{ formatRate: trendRate, betterDirection: meta.betterDirection }}
              />
            ) : null}
            <span>
              {bucket === 'day' ? 'Daily points' : bucket === 'week' ? 'Weekly means' : 'Monthly means'}
            </span>
          </span>
        </div>

        {/* Plain-English takeaway directly above the chart */}
        <div className="mt-3 rounded-xl bg-white/[0.03] px-4 py-3">
          <p className="text-[13.5px] leading-relaxed text-body">{takeaway}</p>
          {compare !== 'off' && comparison ? (
            <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <span className="tnum inline-flex flex-wrap items-center gap-1.5 rounded-full border border-line bg-raised/60 px-2.5 py-1 text-[11.5px] text-dim">
                <span>{comparison.mode === 'yoy' ? 'vs last year' : 'vs prior period'}</span>
                {comparison.available ? (
                  <>
                    <span className="font-medium text-ink">{formatMetricDelta(compareDelta, meta)}</span>
                    {comparePct !== null ? <span>{fmtSigned(comparePct, 1, '%')}</span> : null}
                  </>
                ) : (
                  <span>{comparison.note || 'Not enough paired data'}</span>
                )}
              </span>
              <span className="tnum text-[11.5px] text-muted">
                {comparison.currentFrom} → {comparison.currentTo} vs {comparison.priorFrom} → {comparison.priorTo}
              </span>
            </div>
          ) : null}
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
              seams={markers}
              tooltip={tooltip}
              yFmt={yFmt}
              yDomain={
                meta.format === 'clock' ? undefined : meta.domain ? [meta.domain[0], meta.domain[1]] : undefined
              }
            />
          )}
        </div>

        {/* Annotation chips */}
        {annotations.length > 0 ? (
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            <span className="text-[11.5px] font-medium text-muted">Milestones</span>
            {annotations.map((a) => (
              <span
                key={a.id}
                className="inline-flex items-center gap-1.5 rounded-full border border-violet/25 bg-violet/[0.06] px-2 py-[3px] text-[11.5px] text-dim"
                title={a.notes || a.title}
              >
                <span className="h-1.5 w-1.5 rounded-full bg-violet" />
                <span className="tnum font-mono text-[11px] text-muted">{a.date}</span>
                <span className="font-medium text-ink">{a.title}</span>
                <span className="text-[11px] text-muted">{titleCase(a.category)}</span>
                <button
                  type="button"
                  onClick={() => deleteAnnotation.mutate(a.id)}
                  aria-label={`Delete annotation ${a.title}`}
                  title="Delete annotation"
                  className="ring-focus rounded p-0.5 text-muted transition-colors hover:text-rose"
                >
                  <Trash2 size={11} />
                </button>
              </span>
            ))}
          </div>
        ) : null}

        {/* Three crisp headline stats */}
        <div className="mt-4 grid grid-cols-1 gap-4 border-t border-line pt-4 sm:grid-cols-3">
          <HeadlineStat
            label="Latest"
            value={fmtRawSummary(summary?.latest ?? null, true)}
            sub={summary ? `${summary.count} valid day${summary.count === 1 ? '' : 's'} in range` : 'Waiting for data'}
          />
          <HeadlineStat
            label="Average"
            value={fmtRawSummary(summary?.mean ?? null, true)}
            sub={rangePhrase(range)}
          />
          <HeadlineStat
            label="Typical range"
            value={typicalRange}
            sub="10th to 90th percentile"
          />
        </div>

        <MathDisclosure
          label="Show detailed statistics, monthly slopes & sensor periods"
          variant="plain"
          className="mt-4"
        >
          <div className="space-y-5">
            <div>
              <p className="mb-2.5 text-[12.5px] font-medium text-ink">Summary statistics</p>
              <div className="grid grid-cols-2 gap-x-5 gap-y-3 sm:grid-cols-4">
                <DetailStat label="Minimum" value={fmtRawSummary(summary?.min ?? null, true)} />
                <DetailStat label="Maximum" value={fmtRawSummary(summary?.max ?? null, true)} />
                <DetailStat label="P10" value={fmtRawSummary(summary?.p10 ?? null, true)} />
                <DetailStat label="Median" value={fmtRawSummary(summary?.p50 ?? null, true)} />
                <DetailStat label="P90" value={fmtRawSummary(summary?.p90 ?? null, true)} />
                <DetailStat label="28-day baseline" value={fmtRawSummary(summary?.baseline28d ?? null, true)} />
                <DetailStat label="Valid days" value={summary ? `${summary.count}` : DASH} />
                <DetailStat label="Mean" value={fmtRawSummary(summary?.mean ?? null, true)} />
              </div>
            </div>

            <div>
              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                <p className="text-[12.5px] font-medium text-ink">Long-term slope (Theil-Sen per month)</p>
                <span className="tnum text-[11.5px] text-muted">
                  {slopeRows.filter((s) => s.slopePerMonth !== null).length}/5 estimated
                </span>
              </div>
              {slopeRows.length === 0 ? (
                <p className="text-[12px] text-muted">Not enough days yet for monthly slopes.</p>
              ) : (
                <div className="divide-y divide-white/[0.06]">
                  {slopeRows.map((s) => {
                    const m = METRICS[s.metric as MetricKey];
                    const slope = s.slopePerMonth;
                    const good = slopeGood(s.metric, slope);
                    const Arrow = slope != null && slope < 0 ? ArrowDownRight : ArrowUpRight;
                    const unit = s.metric === 'tst_min' ? 'min/mo' : m?.unit ? `${m.unit}/mo` : '/mo';
                    const swcUnit = s.metric === 'tst_min' ? 'min' : m?.unit ?? '';
                    const metricNameForSlope = m
                      ? plainMetricName(s.metric as MetricKey, m)
                      : titleCase(s.metric);
                    return (
                      <div key={s.metric} className="py-3 first:pt-1 last:pb-1">
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                          <span className="inline-flex min-w-[110px] items-center gap-1.5 text-[13px] font-medium text-ink">
                            <span
                              className="h-1.5 w-1.5 rounded-full"
                              style={{ background: m?.color ?? '#8A94A6' }}
                            />
                            {metricNameForSlope}
                          </span>
                          <span className="tnum inline-flex items-center gap-1 text-[13px] font-medium text-ink">
                            {slope !== null ? <Arrow size={12} /> : null}
                            {slope !== null
                              ? fmtSigned(slope, s.metric === 'strain' ? 2 : 1, unit)
                              : 'needs 45 valid days'}
                          </span>
                          {s.swcPerMonth !== null ? (
                            <span className="tnum text-[11.5px] text-muted">
                              SWC {fmtNumber(s.swcPerMonth, s.metric === 'strain' ? 2 : 1)} {swcUnit}/mo
                            </span>
                          ) : null}
                          {s.ciLow !== null && s.ciHigh !== null ? (
                            <span className="tnum text-[11.5px] text-muted">
                              95% CI {fmtNumber(s.ciLow, 2)} → {fmtNumber(s.ciHigh, 2)}
                            </span>
                          ) : null}
                          <span className="ml-auto inline-flex items-center gap-2">
                            <StatusBadge
                              tone={s.meaningful ? (good === false ? 'watch' : 'good') : 'learning'}
                              size="sm"
                              label={s.meaningful ? 'Meaningful shift' : 'Within noise'}
                            />
                            <span className="tnum text-[11.5px] text-muted">n={s.n}</span>
                          </span>
                        </div>
                        <p className="mt-1.5 text-[12px] leading-relaxed text-dim">{s.interpretation}</p>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div>
              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                <p className="text-[12.5px] font-medium text-ink">Sensor periods &amp; calibration</p>
                <span className="text-[11.5px] text-muted">
                  {regimes.length} period{regimes.length === 1 ? '' : 's'}
                </span>
              </div>
              {query.isLoading && !query.data ? (
                <Skeleton className="h-[130px] w-full rounded-xl" />
              ) : regimes.length === 0 ? (
                <p className="text-[12px] text-muted">No sensor periods in this range.</p>
              ) : (
                <div className="space-y-3">
                  {regimes.map((r, idx) => {
                    const color = regimeColor(r, idx);
                    const target = r.calibrationTarget > 0 ? r.calibrationTarget : 28;
                    const pct = Math.max(0, Math.min(100, (r.days / target) * 100));
                    return (
                      <div key={`${r.source}-${r.deviceFamily}-${r.algoVersion}-${idx}`} className="rounded-lg bg-white/[0.02] p-3">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="inline-flex items-center gap-1.5 text-[13px] font-medium text-ink">
                              <span className="h-1.5 w-1.5 rounded-full" style={{ background: color }} />
                              {regimeLabel(r)}
                            </p>
                            <p className="tnum mt-1 font-mono text-[11px] text-muted">
                              {r.source}/{r.deviceFamily || 'unknown'}/v{r.algoVersion}
                            </p>
                          </div>
                          <StatusBadge
                            tone={r.calibrating ? 'learning' : 'good'}
                            size="sm"
                            label={r.calibrating ? `${r.days}/${target} nights` : `${r.days} days calibrated`}
                          />
                        </div>
                        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/[0.05]">
                          <span
                            className="block h-full rounded-full"
                            style={{ width: `${pct}%`, background: r.calibrating ? '#9BA7B8' : color }}
                          />
                        </div>
                        <p className="tnum mt-1.5 text-[11.5px] text-muted">
                          {r.from && r.to ? `${r.from} → ${r.to}` : 'No date span'} · {r.days} days
                        </p>
                        <div className="mt-2.5 grid grid-cols-5 gap-2 border-t border-white/[0.06] pt-2.5">
                          <DetailStat label="Ready" value={fmtNumber(r.readinessMedian ?? r.readinessMean, 0)} />
                          <DetailStat label="HRV" value={fmtNumber(r.rmssdMedian ?? r.rmssdMean, 1)} />
                          <DetailStat label="RHR" value={fmtNumber(r.rhrMedian ?? r.rhrMean, 0)} />
                          <DetailStat
                            label="Sleep"
                            value={fmtSleepHours(r.tstMinMedian ?? r.tstMinMean)}
                          />
                          <DetailStat label="Strain" value={fmtNumber(r.strainMedian ?? r.strainMean, 1)} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </MathDisclosure>
      </section>

      {/* Collapsed secondary tools */}
      <ToolAccordion
        title="Compare two metrics (Scatter & Lag)"
        subtitle="Pick any two metrics and a calendar lag to see how they move together."
      >
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="block">
            <span className="mb-1 block text-[11.5px] text-muted">X metric</span>
            <select
              value={scatterX}
              onChange={(e) => setScatterX(e.target.value as MetricKey)}
              className="field h-9 py-0 text-[12px]"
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
            <span className="mb-1 block text-[11.5px] text-muted">Y metric</span>
            <select
              value={scatterY}
              onChange={(e) => setScatterY(e.target.value as MetricKey)}
              className="field h-9 py-0 text-[12px]"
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
            <span className="mb-1 block text-[11.5px] text-muted">
              Calendar lag ·{' '}
              {scatterLag > 0
                ? `Y ${scatterLag}d later`
                : scatterLag < 0
                  ? `Y ${-scatterLag}d earlier`
                  : 'same day'}
            </span>
            <input
              type="range"
              min={-7}
              max={7}
              step={1}
              value={scatterLag}
              onChange={(e) => setScatterLag(Number(e.target.value))}
              className="mt-2 w-full"
              style={{ accentColor: '#10B981' }}
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-[11.5px] text-muted">Sensor period</span>
            <select
              value={scatterRegime}
              onChange={(e) => setScatterRegime(e.target.value)}
              className="field h-9 py-0 text-[12px]"
            >
              {regimeOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        {scatterQuery.isLoading && !scatterQuery.data ? (
          <Skeleton className="mt-4 h-[260px] w-full rounded-xl" />
        ) : scatterQuery.isError ? (
          <div className="mt-4">
            <ErrorState error={scatterQuery.error} onRetry={() => void scatterQuery.refetch()} />
          </div>
        ) : scatterQuery.data ? (
          <>
            <div className="mt-4">
              <p className="text-[14px] leading-relaxed text-body">
                {scatterQuery.data.plainMeaning || 'Not enough paired days for a correlation.'}
              </p>
              {scatterQuery.data.regimeWarning ? (
                <p className="mt-2.5 flex items-start gap-2.5 rounded-lg bg-amber/[0.06] px-3 py-2 text-[12px] leading-relaxed text-amber">
                  <StatusBadge tone="watch" size="sm" label="Mixed sensor periods" />
                  <span>{scatterQuery.data.regimeWarning}</span>
                </p>
              ) : null}
              <MathDisclosure label="Show correlation statistics" variant="plain" className="mt-3">
                <div className="grid grid-cols-2 gap-x-5 gap-y-3 sm:grid-cols-3">
                  <DetailStat label="Spearman ρ" value={fmtNumber(scatterQuery.data.spearmanR, 2)} />
                  <DetailStat label="Pearson r" value={fmtNumber(scatterQuery.data.pearsonR, 2)} />
                  <DetailStat label="p-value" value={fmtPValue(scatterQuery.data.pValue)} />
                  <DetailStat label="n" value={fmtNumber(scatterQuery.data.n, 0)} />
                  <DetailStat label="n_eff" value={fmtNumber(scatterQuery.data.nEff, 1)} />
                  <DetailStat label="Slope" value={fmtNumber(scatterQuery.data.slope, 3)} />
                </div>
                <p className="mt-2.5 text-[11.5px] leading-relaxed text-muted">
                  n_eff discounts autocorrelation and correlation is not proof of cause. Dots are colored by sensor
                  period.
                </p>
              </MathDisclosure>
            </div>
            <div className="mt-4">
              <ScatterPlot response={scatterQuery.data} regimes={regimes} />
            </div>
          </>
        ) : (
          <div className="mt-4 flex h-[260px] items-center justify-center rounded-xl border border-dashed border-line text-[12px] text-muted">
            Pick two metrics to explore their relationship.
          </div>
        )}
      </ToolAccordion>

      <ToolAccordion
        title={bucket === 'day' ? 'Daily log' : bucket === 'week' ? 'Weekly log' : 'Monthly log'}
        subtitle={`${days.length} ${bucket === 'day' ? 'days' : bucket === 'week' ? 'weeks' : 'months'} · newest first${
          bucket === 'day' ? ' · click a row for day detail' : ''
        }`}
      >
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
                className="flex w-full items-center gap-3 border-b border-line/60 py-2.5 text-left transition-colors last:border-b-0 active:bg-white/[0.03]"
              >
                <span
                  className="tnum grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-[#0B0F16] font-mono text-[12px] font-semibold"
                  style={{ color: r === null ? '#8A94A6' : zone.color }}
                >
                  {r === null ? DASH : fmtNumber(r, 0)}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[12.5px] font-medium text-ink">{periodLabel(day.date)}</span>
                  <span className="tnum mt-0.5 flex items-center gap-2 font-mono text-[11px] text-muted">
                    <span>HRV {fmtNumber(dayValue(day, 'rmssd'), 1)}</span>
                    <span>RHR {fmtNumber(dayValue(day, 'rhr'), 0)}</span>
                    <span>{sleep === null ? DASH : `${fmtNumber(sleep / 60, 1)}h`}</span>
                  </span>
                </span>
                <SourceBadge source={day.source} imported={day.imported} compact />
                <ChevronRight size={13} className="text-muted" />
              </button>
            );
          })}
          {days.length === 0 ? <p className="py-10 text-center text-[12px] text-muted">No rows in this range.</p> : null}
        </div>

        <div className="hidden max-h-[520px] overflow-auto md:block">
          <table className="w-full min-w-[720px] border-collapse text-[12px]">
            <thead className="sticky top-0 z-10 bg-[#0B0F16] text-left">
              <tr className="border-b border-line text-[11px] text-muted">
                <th className="px-3 py-2 font-medium">{bucket === 'day' ? 'Date' : 'Period'}</th>
                <th className="px-3 py-2 text-right font-medium">Readiness</th>
                <th className="px-3 py-2 text-right font-medium">HRV</th>
                <th className="px-3 py-2 text-right font-medium">RHR</th>
                <th className="px-3 py-2 text-right font-medium">Strain</th>
                <th className="px-3 py-2 text-right font-medium">Sleep</th>
                <th className="px-3 py-2 text-right font-medium">Efficiency</th>
                <th className="px-3 py-2 font-medium">Source</th>
                <th className="w-8 px-2 py-2" />
              </tr>
            </thead>
            <tbody>
              {[...days].reverse().map((day) => {
                const r = dayValue(day, 'readiness');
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
                    <td className="whitespace-nowrap px-3 py-2">
                      <span className="tnum font-mono text-[11.5px] text-ink">
                        {clickable ? day.date : periodLabel(day.date)}
                      </span>
                      {clickable ? (
                        <span className="ml-2 text-[11px] text-muted">
                          {new Date(`${day.date}T12:00:00`).toLocaleDateString('en-US', { weekday: 'short' })}
                        </span>
                      ) : null}
                    </td>
                    <td className="tnum px-3 py-2 text-right font-mono text-ink">
                      {fmtNumber(r, 0)}
                    </td>
                    <td className="tnum px-3 py-2 text-right font-mono text-ink">
                      {fmtNumber(dayValue(day, 'rmssd'), 1)}
                    </td>
                    <td className="tnum px-3 py-2 text-right font-mono text-ink">
                      {fmtNumber(dayValue(day, 'rhr'), 0)}
                    </td>
                    <td className="tnum px-3 py-2 text-right font-mono text-ink">
                      {fmtNumber(dayValue(day, 'strain'), 1)}
                    </td>
                    <td className="tnum px-3 py-2 text-right font-mono text-ink">
                      {sleep === null ? DASH : `${fmtNumber(sleep / 60, 1)}h`}
                    </td>
                    <td className="tnum px-3 py-2 text-right font-mono text-ink">
                      {fmtNumber(dayValue(day, 'efficiency'), 0)}
                    </td>
                    <td className="px-3 py-2">
                      <SourceBadge
                        source={day.source}
                        deviceFamily={day.deviceFamily}
                        imported={day.imported}
                        compact
                      />
                    </td>
                    <td className="px-2 py-2 text-right">
                      <ChevronRight size={13} className="text-muted transition-colors group-hover:text-dim" />
                    </td>
                  </tr>
                );
              })}
              {days.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-3 py-10 text-center text-[12px] text-muted">
                    No rows in this range.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </ToolAccordion>

      <p className="text-[11.5px] leading-relaxed text-muted">
        Metric source: {titleCase(metric)}. Vertical markers show sensor changes or algorithm seams; diamonds mark
        milestones. Sensor-period medians are shown side by side and never blended.
      </p>
    </div>
  );
}
