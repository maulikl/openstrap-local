import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Brain,
  CheckCircle2,
  ChevronDown,
  Copy,
  Cpu,
  Download,
  KeyRound,
  Moon,
  Play,
  Server,
  ShieldCheck,
  Sparkles,
  Target,
  Trash2,
  TrendingUp,
  Waves,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import UPlotChart, { type TooltipContent } from '../components/UPlotChart';
import { InsightCardView } from '../components/InsightCard';
import { SourceBadge } from '../components/SourceBadge';
import { MarkdownReport } from '../components/MarkdownReport';
import {
  Button,
  EmptyState,
  ErrorState,
  Pill,
  Segmented,
  Skeleton,
} from '../components/ui';
import { useToast } from '../components/Toast';
import {
  useAiConfig,
  useAiReports,
  useAnalyzeAi,
  useClearAiConfig,
  useDeleteAiReport,
  useInsights,
  useSaveAiConfig,
  useTestAi,
} from '../lib/hooks';
import { COLORS, METRICS, severityTone } from '../lib/metrics';
import {
  DASH,
  dayToSec,
  fmtCount,
  fmtDay,
  fmtDayShort,
  fmtNumber,
  fmtPct,
  fmtRelative,
  prettyKey,
  titleCase,
} from '../lib/format';
import type {
  AiConfig,
  AiPreset,
  AiProvider,
  AiReport,
  AiTestResult,
  CorrelationRow,
  InsightCard,
  WeekdayRow,
  WorkoutImpact,
} from '../lib/types';

type Tab = 'deterministic' | 'ai';
type WindowKey = '30' | '90' | '365' | 'all';

const WINDOW_OPTIONS: { value: WindowKey; label: string }[] = [
  { value: '30', label: '30d' },
  { value: '90', label: '90d' },
  { value: '365', label: '365d' },
  { value: 'all', label: 'All' },
];

const ZONE_META: Record<string, { color: string; label: string; blurb: string }> = {
  optimal: { color: COLORS.emerald, label: 'Optimal', blurb: 'Acute load is well matched to your chronic base.' },
  building: { color: COLORS.sky, label: 'Building', blurb: 'Acute load is rising faster than the 28-day base.' },
  overreaching: { color: COLORS.rose, label: 'Overreaching', blurb: 'Acute 7-day strain is well above chronic tolerance.' },
  undertraining: { color: COLORS.amber, label: 'Undertraining', blurb: 'Acute load has dropped below your established base.' },
};

function metricLabel(key: string): string {
  const known = (METRICS as Record<string, { label?: string }>)[key];
  return known?.label ?? prettyKey(key);
}

function SectionCard({
  eyebrow,
  title,
  subtitle,
  right,
  children,
  className = '',
}: {
  eyebrow?: string;
  title: string;
  subtitle?: string;
  right?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={`surface overflow-hidden ${className}`}>
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-line px-4 py-3">
        <div>
          {eyebrow ? <p className="label mb-0.5">{eyebrow}</p> : null}
          <h2 className="text-[13px] font-semibold text-ink">{title}</h2>
          {subtitle ? <p className="mt-0.5 text-[10.5px] text-muted">{subtitle}</p> : null}
        </div>
        {right}
      </div>
      <div className="p-4">{children}</div>
    </section>
  );
}

function EmptyNote({ children }: { children: React.ReactNode }) {
  return (
    <p className="rounded-lg border border-dashed border-line px-3 py-6 text-center text-[11px] text-muted">{children}</p>
  );
}

/* ------------------------------------------------------------------ */
/* Deterministic                                                       */
/* ------------------------------------------------------------------ */

function AcwrPanel({ data }: { data: NonNullable<ReturnType<typeof useInsights>['data']>['acwr'] }) {
  const series = data?.series ?? [];
  const current = data?.current;
  const zone = ZONE_META[current?.zone ?? ''] ?? {
    color: COLORS.amber,
    label: current?.zone ? titleCase(current.zone) : 'Unknown',
    blurb: 'Not enough load history to classify this window.',
  };

  const chartData = useMemo(
    () =>
      [
        series.map((p) => dayToSec(p.date)),
        series.map((p) => p.acute7d ?? null),
        series.map((p) => p.chronic28d ?? null),
      ] as [number[], (number | null)[], (number | null)[]],
    [series],
  );

  const tooltip = (idx: number): TooltipContent | null => {
    const p = series[idx];
    if (!p) return null;
    return {
      title: fmtDayShort(p.date),
      rows: [
        { label: 'Acute 7d', value: fmtNumber(p.acute7d, 1), color: COLORS.orange },
        { label: 'Chronic 28d', value: fmtNumber(p.chronic28d, 1), color: COLORS.indigo },
        { label: 'Ratio', value: fmtNumber(p.ratio, 2), color: zone.color },
      ],
    };
  };

  if (!data || series.length === 0) {
    return <EmptyNote>No ACWR series in this window — needs at least 28 days of strain history.</EmptyNote>;
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_240px]">
      <div>
        <UPlotChart
          data={chartData}
          series={[
            { label: 'Acute 7d strain', color: COLORS.orange, width: 1.8 },
            { label: 'Chronic 28d strain', color: COLORS.indigo, width: 1.6 },
          ]}
          height={212}
          xTick="day"
          tooltip={tooltip}
          yFmt={(v) => fmtNumber(v, 1)}
        />
      </div>
      <div className="flex flex-col justify-center rounded-xl border border-line bg-[#0B0F16] p-4">
        <p className="text-[9px] uppercase tracking-[0.12em] text-faint">Current ACWR</p>
        <div className="mt-1 flex items-baseline gap-1.5">
          <span className="tnum text-[34px] font-semibold leading-none tracking-[-0.03em]" style={{ color: zone.color }}>
            {fmtNumber(current?.ratio ?? null, 2)}
          </span>
          <span className="text-[10px] text-muted">ratio</span>
        </div>
        <div className="mt-2">
          <Pill color={zone.color}>{zone.label.toUpperCase()}</Pill>
        </div>
        <p className="mt-2.5 text-[10.5px] leading-relaxed text-muted">{zone.blurb}</p>
        <div className="mt-3 space-y-1.5 border-t border-line pt-2.5">
          <div className="flex items-center justify-between text-[10px]">
            <span className="text-faint">Acute 7d</span>
            <span className="tnum font-mono" style={{ color: COLORS.orange }}>
              {fmtNumber(current?.acute7d ?? null, 1)}
            </span>
          </div>
          <div className="flex items-center justify-between text-[10px]">
            <span className="text-faint">Chronic 28d</span>
            <span className="tnum font-mono" style={{ color: COLORS.indigo }}>
              {fmtNumber(current?.chronic28d ?? null, 1)}
            </span>
          </div>
          <div className="flex items-center justify-between text-[10px]">
            <span className="text-faint">As of</span>
            <span className="font-mono text-dim">{current?.date ? fmtDay(current.date) : DASH}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

function AnomalyList({
  rows,
  onSelectDay,
}: {
  rows: NonNullable<ReturnType<typeof useInsights>['data']>['anomalies'];
  onSelectDay?: (date: string) => void;
}) {
  if (!rows?.length) return <EmptyNote>No multi-signal anomalies flagged in this window.</EmptyNote>;
  return (
    <div className="space-y-2">
      {rows.map((a) => {
        const tone = severityTone(a.severity === 'alert' ? 'alert' : 'warning');
        return (
          <div key={`${a.date}-${a.score}`} className="rounded-xl border border-line bg-[#0B0F16] p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="h-1.5 w-1.5 rounded-full" style={{ background: tone.color }} />
              <button
                type="button"
                onClick={() => onSelectDay?.(a.date)}
                className="ring-focus rounded px-1 font-mono text-[11px] text-dim underline decoration-line/70 underline-offset-2 transition-colors hover:text-ink"
                title="Inspect this day"
              >
                {a.date}
              </button>
              <Pill color={tone.color}>{a.severity.toUpperCase()}</Pill>
              <span className="font-mono text-[10px] text-faint">score {fmtNumber(a.score, 1)}</span>
              <span className="ml-auto">
                <SourceBadge source={a.source} compact />
              </span>
            </div>
            <p className="mt-1.5 text-[11.5px] leading-relaxed text-muted">{a.summary}</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {(a.signals ?? []).map((s) => (
                <span
                  key={`${s.metric}-${s.zScore}`}
                  className="inline-flex items-center gap-1.5 rounded-md border border-line bg-raised px-2 py-1 font-mono text-[9.5px]"
                >
                  <span className="text-muted">{metricLabel(s.metric)}</span>
                  <span className="text-dim">{fmtNumber(s.value, s.metric === 'rhr' ? 0 : 1)}</span>
                  <span style={{ color: Math.abs(s.zScore ?? 0) >= 2 ? COLORS.rose : COLORS.amber }}>
                    z {fmtNumber(s.zScore, 1)}
                  </span>
                </span>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function CorrelationCard({ row }: { row: CorrelationRow }) {
  const r = Math.max(-1, Math.min(1, row.r));
  const positive = r >= 0;
  const color = positive ? COLORS.cyan : COLORS.rose;
  const width = Math.abs(r) * 50;
  return (
    <div className="rounded-xl border border-line bg-[#0B0F16] p-3.5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-[11.5px] font-medium text-ink">
            {metricLabel(row.xMetric)} <span className="text-faint">→</span> {metricLabel(row.yMetric)}
          </p>
          <p className="mt-0.5 font-mono text-[9px] uppercase tracking-wide text-faint">
            lag {row.lagDays}d · n={row.n} · {row.strength}
          </p>
        </div>
        <span className="tnum font-mono text-[17px] font-semibold" style={{ color }}>
          {r > 0 ? '+' : ''}
          {fmtNumber(r, 2)}
        </span>
      </div>
      <div className="relative mt-2.5 h-1.5 rounded-full bg-white/[0.05]">
        <span className="absolute left-1/2 top-1/2 h-3 w-px -translate-x-1/2 -translate-y-1/2 bg-white/20" />
        <span
          className="absolute top-1/2 h-1.5 -translate-y-1/2 rounded-full"
          style={{
            left: positive ? '50%' : `${50 - width}%`,
            width: `${width}%`,
            background: color,
          }}
        />
      </div>
      <p className="mt-2 text-[10.5px] leading-relaxed text-muted">{row.interpretation}</p>
      <p className="mt-1.5 text-[9px] uppercase tracking-[0.1em] text-faint">
        {row.direction} · {row.strength} relationship
      </p>
    </div>
  );
}

const WEEKDAY_SERIES: { key: keyof WeekdayRow; label: string; color: string; digits: number; transform?: (v: number) => number; unit: string }[] = [
  { key: 'avgReadiness', label: 'Readiness', color: COLORS.emerald, digits: 0, unit: '' },
  { key: 'avgHrv', label: 'HRV', color: COLORS.cyan, digits: 1, unit: 'ms' },
  { key: 'avgRhr', label: 'Resting HR', color: COLORS.coral, digits: 0, unit: 'bpm' },
  { key: 'avgStrain', label: 'Strain', color: COLORS.orange, digits: 1, unit: '' },
  { key: 'avgSleepMin', label: 'Sleep', color: COLORS.violet, digits: 1, unit: 'h', transform: (v) => v / 60 },
];

function WeekdayCharts({ rows }: { rows: WeekdayRow[] }) {
  if (!rows?.length) return <EmptyNote>No weekday rhythm history yet.</EmptyNote>;
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {WEEKDAY_SERIES.map((s, si) => {
        const values = rows.map((r) => {
          const v = r[s.key];
          return typeof v === 'number' ? (s.transform ? s.transform(v) : v) : null;
        });
        const present = values.filter((v): v is number => v !== null);
        const min = present.length ? Math.min(...present) : null;
        const max = present.length ? Math.max(...present) : null;
        const span = (max ?? 0) - (min ?? 0) || 1;
        return (
          <div key={s.key} className="rounded-xl border border-line bg-[#0B0F16] p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-[10.5px] font-medium text-dim">
                <span className="h-1.5 w-1.5 rounded-full" style={{ background: s.color }} />
                {s.label}
              </span>
              <span className="font-mono text-[9px] text-faint">
                {min === null || max === null
                  ? DASH
                  : `${fmtNumber(min, s.digits)}–${fmtNumber(max, s.digits)} ${s.unit}`}
              </span>
            </div>
            <div className="flex h-[86px] items-end gap-1.5">
              {rows.map((r, i) => {
                const v = values[i];
                const pct = v === null || min === null ? 4 : 18 + ((v - min) / span) * 82;
                const isMax = v !== null && max !== null && v === max;
                return (
                  <div
                    key={`${r.weekday}-${i}`}
                    className="group relative flex h-full flex-1 flex-col items-center justify-end"
                  >
                    <div
                      className="w-full rounded-[2px] transition-opacity group-hover:opacity-80"
                      style={{
                        height: `${pct}%`,
                        background: v === null ? 'rgba(255,255,255,0.06)' : isMax ? s.color : `${s.color}66`,
                      }}
                      title={`${r.label} · ${v === null ? DASH : fmtNumber(v, s.digits)} ${s.unit} (n=${r.count})`}
                    />
                  </div>
                );
              })}
            </div>
            {si === 0 ? (
              <div className="mt-1.5 flex gap-1.5">
                {rows.map((r, i) => (
                  <span key={`${r.weekday}-l-${i}`} className="flex-1 text-center font-mono text-[8px] text-faint">
                    {r.label.slice(0, 3)}
                  </span>
                ))}
              </div>
            ) : (
              <div className="mt-1.5 h-[11px] text-center font-mono text-[8px] text-faint">Sun → Sat</div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function WorkoutRanking({ rows }: { rows: WorkoutImpact[] }) {
  if (!rows?.length) return <EmptyNote>No workout impact history yet.</EmptyNote>;
  const sorted = [...rows].sort((a, b) => {
    const av = a.nextDayReadinessDelta;
    const bv = b.nextDayReadinessDelta;
    if (av === null && bv === null) return 0;
    if (av === null) return 1;
    if (bv === null) return -1;
    return bv - av;
  });
  const maxAbs = Math.max(
    1,
    ...sorted.map((r) =>
      r.nextDayReadinessDelta !== null && Number.isFinite(r.nextDayReadinessDelta)
        ? Math.abs(r.nextDayReadinessDelta)
        : 0,
    ),
  );
  return (
    <div className="space-y-1">
      {sorted.map((r, i) => {
        const rawDelta = r.nextDayReadinessDelta;
        const hasDelta = rawDelta !== null && Number.isFinite(rawDelta);
        const delta = hasDelta ? rawDelta : 0;
        const good = hasDelta && delta > 0;
        const color = !hasDelta || delta === 0 ? '#6B7488' : good ? COLORS.emerald : COLORS.rose;
        const width = hasDelta ? (Math.abs(delta) / maxAbs) * 50 : 0;
        const hrvDelta = r.nextDayHrvPctDelta;
        const hrvValid = hrvDelta !== null && Number.isFinite(hrvDelta);
        return (
          <div
            key={r.type}
            className="flex items-center gap-3 rounded-lg px-2 py-1.5 transition-colors hover:bg-white/[0.025]"
          >
            <span className="w-4 shrink-0 font-mono text-[9px] text-faint">{i + 1}</span>
            <span className="w-[104px] shrink-0 truncate text-[11px] text-dim">{titleCase(r.type)}</span>
            <div className="relative h-1.5 flex-1 rounded-full bg-white/[0.04]">
              <span className="absolute left-1/2 top-1/2 h-2.5 w-px -translate-x-1/2 -translate-y-1/2 bg-white/15" />
              {hasDelta && width > 0 ? (
                <span
                  className="absolute top-1/2 h-1.5 -translate-y-1/2 rounded-full"
                  style={{
                    left: good ? '50%' : `${50 - width}%`,
                    width: `${width}%`,
                    background: color,
                  }}
                />
              ) : null}
            </div>
            <span className="tnum w-12 shrink-0 text-right font-mono text-[10px]" style={{ color }}>
              {hasDelta ? `${delta > 0 ? '+' : ''}${fmtNumber(delta, 1)}` : DASH}
            </span>
            <span className="tnum w-14 shrink-0 text-right font-mono text-[9px] text-faint">
              HRV{' '}
              {hrvValid ? `${hrvDelta > 0 ? '+' : ''}${fmtNumber(hrvDelta, 0)}%` : DASH}
            </span>
            <span className="w-8 shrink-0 text-right font-mono text-[9px] text-faint">{r.count}×</span>
          </div>
        );
      })}
      <p className="pt-1.5 text-[9.5px] text-faint">
        Change in next-morning readiness vs. non-workout days. Positive bars boost recovery.
      </p>
    </div>
  );
}

function RawAudit({ raw }: { raw: NonNullable<ReturnType<typeof useInsights>['data']>['rawTelemetryInsights'] }) {
  if (!raw?.available) return <EmptyNote>No 1 Hz telemetry in this archive to audit.</EmptyNote>;
  const items = [
    { label: 'Span', value: `${fmtNumber(raw.spanHours, 1)} h`, color: COLORS.teal },
    { label: 'Nocturnal HR nadir', value: `${fmtNumber(raw.nocturnalHrNadir, 0)} bpm`, color: COLORS.coral },
    { label: 'Mean RMSSD', value: `${fmtNumber(raw.meanRmssdMs, 1)} ms`, color: COLORS.cyan },
    { label: 'Skin temp min', value: `${fmtNumber(raw.skinTempMinC, 1)} °C`, color: COLORS.teal },
    { label: 'Skin temp max', value: `${fmtNumber(raw.skinTempMaxC, 1)} °C`, color: COLORS.teal },
    { label: 'Skin temp avg', value: `${fmtNumber(raw.skinTempAvgC, 1)} °C`, color: COLORS.teal },
    { label: 'Good signal', value: fmtPct(raw.goodSignalPct, 1), color: COLORS.emerald },
    { label: 'Missing HR', value: fmtPct(raw.missingHrPct, 2), color: COLORS.amber },
    { label: 'Band events', value: fmtCount(raw.bandEventsCount), color: COLORS.violet },
  ];
  return (
    <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-3 lg:grid-cols-5">
      {items.map((it) => (
        <div key={it.label} className="bg-[#0B0F16] px-3 py-2.5">
          <p className="text-[8.5px] uppercase tracking-[0.08em] text-faint">{it.label}</p>
          <p className="tnum mt-0.5 font-mono text-[12px]" style={{ color: it.color }}>
            {it.value}
          </p>
        </div>
      ))}
    </div>
  );
}

function DeterministicPanel({ onSelectDay }: { onSelectDay: (date: string) => void }) {
  const [windowKey, setWindowKey] = useState<WindowKey>('90');
  const [category, setCategory] = useState<string>('all');
  const query = useInsights(windowKey);
  const data = query.data;

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const c of data?.cards ?? []) set.add(c.category);
    return ['all', ...Array.from(set)];
  }, [data?.cards]);

  useEffect(() => {
    if (category === 'all' || !data) return;
    if (!data.cards.some((c) => c.category === category)) setCategory('all');
  }, [data, category]);

  const cards = (data?.cards ?? []).filter((c: InsightCard) => category === 'all' || c.category === category);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Segmented value={windowKey} onChange={setWindowKey} options={WINDOW_OPTIONS} size="sm" />
          <span className="font-mono text-[10px] text-faint">
            {data ? `${data.windowDays}d window · ${fmtRelative(data.generatedAt)}` : 'computing…'}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <Pill color="#10B981">
            <Cpu size={10} /> 0 AI · LOCAL MATH
          </Pill>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => void query.refetch()}
            loading={query.isFetching && !query.isLoading}
          >
            Recompute
          </Button>
        </div>
      </div>

      {query.isLoading && !data ? (
        <div className="space-y-3">
          <Skeleton className="h-16 w-full rounded-xl" />
          <Skeleton className="h-56 w-full rounded-2xl" />
          <Skeleton className="h-64 w-full rounded-2xl" />
        </div>
      ) : query.isError ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : !data ? null : (
        <>
          {data.dataQualityNote ? (
            <div className="flex items-start gap-2.5 rounded-xl border border-cyan/20 bg-cyan/[0.04] px-3.5 py-2.5">
              <ShieldCheck size={13} className="mt-0.5 shrink-0 text-cyan" />
              <p className="text-[11px] leading-relaxed text-dim">{data.dataQualityNote}</p>
            </div>
          ) : null}

          <section>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Target size={13} className="text-emerald" />
                <h2 className="text-[13px] font-semibold text-ink">Highlight insights</h2>
                <span className="rounded border border-line bg-raised px-1.5 py-px font-mono text-[9px] text-faint">
                  {cards.length}
                </span>
              </div>
              <div className="flex flex-wrap gap-1">
                {categories.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setCategory(c)}
                    className={`rounded-full border px-2.5 py-[3px] text-[10px] font-medium transition-colors ${
                      category === c
                        ? 'border-emerald/40 bg-emerald/10 text-emerald'
                        : 'border-line text-muted hover:text-dim'
                    }`}
                  >
                    {c === 'all' ? 'All' : titleCase(c)}
                  </button>
                ))}
              </div>
            </div>
            {cards.length ? (
              <div className="grid gap-3 md:grid-cols-2">
                {cards.map((c) => (
                  <InsightCardView key={c.id} card={c} />
                ))}
              </div>
            ) : (
              <EmptyNote>No insight cards in this category.</EmptyNote>
            )}
          </section>

          <SectionCard
            eyebrow="Training load"
            title="ACWR balance"
            subtitle="Acute 7-day vs chronic 28-day strain · ratio zones"
            right={<TrendingUp size={13} className="text-orange" />}
          >
            <AcwrPanel data={data.acwr} />
          </SectionCard>

          <SectionCard
            eyebrow="Anomaly radar"
            title="Multi-signal anomalies"
            subtitle="Days where several biometrics moved together beyond baseline"
            right={
              <Pill color={data.anomalies?.some((a) => a.severity === 'alert') ? '#F43F5E' : '#F59E0B'}>
                <AlertTriangle size={10} /> {data.anomalies?.length ?? 0} flagged
              </Pill>
            }
          >
            <AnomalyList rows={data.anomalies} onSelectDay={onSelectDay} />
          </SectionCard>

          <SectionCard
            eyebrow="Lagged relationships"
            title="Correlation grid"
            subtitle="Plain-English, sample-sized, lag-aware — correlation is not causation"
            right={<Brain size={13} className="text-cyan" />}
          >
            {data.correlations?.length ? (
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {data.correlations.map((row) => (
                  <CorrelationCard key={`${row.xMetric}-${row.yMetric}-${row.lagDays}`} row={row} />
                ))}
              </div>
            ) : (
              <EmptyNote>Not enough paired observations for lagged correlations yet.</EmptyNote>
            )}
          </SectionCard>

          <div className="grid gap-4 xl:grid-cols-2">
            <SectionCard
              eyebrow="Rhythm"
              title="Weekday patterns"
              subtitle="Sun–Sat averages across five signals"
              right={<Moon size={13} className="text-violet" />}
            >
              <WeekdayCharts rows={data.weekdayPatterns ?? []} />
            </SectionCard>

            <SectionCard
              eyebrow="Impact"
              title="Workout type recovery ranking"
              subtitle="Which activities boost vs. tax the next morning"
              right={<Zap size={13} className="text-emerald" />}
            >
              <WorkoutRanking rows={data.workoutImpacts ?? []} />
            </SectionCard>
          </div>

          <SectionCard
            eyebrow="Raw audit"
            title="1 Hz telemetry integrity"
            subtitle="Signal coverage and sensor extremes from the native band"
            right={<Waves size={13} className="text-teal" />}
          >
            <RawAudit raw={data.rawTelemetryInsights} />
          </SectionCard>
        </>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* AI Analyst                                                          */
/* ------------------------------------------------------------------ */

const AI_PRESETS: { id: AiPreset; title: string; blurb: string; icon: LucideIcon }[] = [
  {
    id: 'executive',
    title: 'Executive Health Brief',
    blurb: 'A concise recovery, sleep and load summary written for a busy human.',
    icon: Sparkles,
  },
  {
    id: 'training_load',
    title: 'Training Load & Overreaching Audit',
    blurb: 'ACWR, strain distribution and early overreaching signals.',
    icon: TrendingUp,
  },
  {
    id: 'sleep_recovery',
    title: 'Sleep & Recovery Deep Dive',
    blurb: 'Architecture, debt, consistency and how they track readiness.',
    icon: Moon,
  },
  {
    id: 'anomaly_audit',
    title: 'Anomaly Investigation',
    blurb: 'Interrogate flagged days and the biometrics behind them.',
    icon: AlertTriangle,
  },
];

const PRESET_TITLE: Record<string, string> = {
  executive: 'Executive Health Brief',
  training_load: 'Training Load & Overreaching Audit',
  sleep_recovery: 'Sleep & Recovery Deep Dive',
  anomaly_audit: 'Anomaly Investigation',
  custom: 'Custom Analysis',
};

const PROVIDER_DEFAULTS: Record<AiProvider, { baseUrl: string; model: string; label: string }> = {
  openai: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4.1-mini', label: 'OpenAI' },
  anthropic: { baseUrl: 'https://api.anthropic.com/v1', model: 'claude-sonnet-4-5', label: 'Anthropic' },
  openrouter: { baseUrl: 'https://openrouter.ai/api/v1', model: 'anthropic/claude-sonnet-4.5', label: 'OpenRouter' },
  ollama: { baseUrl: 'http://localhost:11434/v1', model: 'llama3.1', label: 'Ollama (local)' },
  openai_compat: { baseUrl: '', model: '', label: 'OpenAI-compatible' },
};

function providerDefaults(provider: AiProvider | string | null | undefined) {
  const key = (provider ?? '') as AiProvider;
  return PROVIDER_DEFAULTS[key] ?? PROVIDER_DEFAULTS.openai_compat;
}

function reportContent(report: AiReport | null | undefined): string {
  if (!report) return '';
  const candidates = [report.content, report.markdown, report.report, report.body];
  for (const c of candidates) if (typeof c === 'string' && c.trim()) return c;
  return '';
}

function reportTimestamp(report: AiReport | null | undefined): string | undefined {
  if (!report) return undefined;
  return report.generatedAt ?? report.createdAt;
}

function reportTimeMs(report: AiReport): number {
  const parsed = Date.parse(reportTimestamp(report) ?? '');
  return Number.isFinite(parsed) ? parsed : 0;
}

function reportTitle(report: AiReport): string {
  if (report.title) return report.title;
  return PRESET_TITLE[report.preset ?? ''] ?? 'AI Report';
}

function ConfigCard({ config, configError }: { config: AiConfig | undefined; configError: unknown }) {
  const [open, setOpen] = useState(false);
  const [provider, setProvider] = useState<AiProvider>('openai');
  const [model, setModel] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [testResult, setTestResult] = useState<AiTestResult | null>(null);
  const save = useSaveAiConfig();
  const clear = useClearAiConfig();
  const test = useTestAi();
  const toast = useToast();

  useEffect(() => {
    if (config) {
      const nextProvider = (config.provider as AiProvider) || 'openai';
      const defaults = providerDefaults(nextProvider);
      setProvider(nextProvider);
      setModel(config.model ?? defaults.model);
      setBaseUrl(config.baseUrl ?? defaults.baseUrl);
    }
  }, [config]);

  useEffect(() => {
    if (config && !config.configured) setOpen(true);
  }, [config]);

  const applyProvider = (next: AiProvider) => {
    const defaults = providerDefaults(next);
    setProvider(next);
    setModel(defaults.model);
    setBaseUrl(defaults.baseUrl);
  };

  const submit = () => {
    if (!model.trim()) {
      toast.push({ title: 'Model required', message: 'Enter the model identifier your provider expects.', tone: 'error' });
      return;
    }
    save.mutate(
      {
        provider,
        model: model.trim(),
        baseUrl: baseUrl.trim() || undefined,
        apiKey: apiKey.trim() || undefined,
      },
      {
        onSuccess: (next) => {
          setApiKey('');
          setTestResult(null);
          toast.push({
            title: 'AI provider saved',
            message: next.configured
              ? `${providerDefaults(provider).label} · ${next.model ?? model}`
              : 'Configuration stored locally.',
            tone: 'success',
          });
        },
        onError: (e) => toast.push({ title: 'Could not save config', message: (e as Error).message, tone: 'error' }),
      },
    );
  };

  const runTest = () => {
    if (!model.trim()) {
      toast.push({ title: 'Model required', message: 'Enter the model identifier before testing the connection.', tone: 'error' });
      return;
    }
    setTestResult(null);
    // Test the current draft values — not only the last saved configuration.
    test.mutate(
      {
        provider,
        baseUrl: baseUrl.trim() || undefined,
        model: model.trim(),
        apiKey: apiKey.trim() || undefined,
      },
      {
        onSuccess: (r) => setTestResult(r),
        onError: (e) =>
          setTestResult({ ok: false, latencyMs: 0, error: (e as Error).message }),
      },
    );
  };

  const disableAi = () => {
    clear.mutate(undefined, {
      onSuccess: () => {
        setApiKey('');
        setTestResult(null);
        const defaults = providerDefaults('openai');
        setProvider('openai');
        setModel(defaults.model);
        setBaseUrl(defaults.baseUrl);
        toast.push({
          title: 'AI disabled',
          message: 'Stored provider configuration and API key were removed from this machine.',
          tone: 'info',
        });
      },
      onError: (e) => toast.push({ title: 'Could not clear AI config', message: (e as Error).message, tone: 'error' }),
    });
  };

  return (
    <section className="surface overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
      >
        <div className="flex items-center gap-2.5">
          <span className="grid h-8 w-8 place-items-center rounded-lg border border-line bg-raised text-violet">
            <KeyRound size={14} />
          </span>
          <div>
            <p className="text-[12px] font-medium text-ink">Provider configuration</p>
            <p className="text-[10.5px] text-muted">
              {config?.configured
                ? `${providerDefaults(config.provider).label} · ${config.model ?? 'model'}`
                : 'Not configured — AI stays completely off'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Pill color={config?.hasApiKey ? '#10B981' : '#6B7488'}>
            {config?.hasApiKey ? 'KEY PRESENT' : 'NO KEY'}
          </Pill>
          <ChevronDown
            size={14}
            className={`text-muted transition-transform ${open ? 'rotate-180' : ''}`}
          />
        </div>
      </button>

      {open ? (
        <div className="border-t border-line px-4 py-4">
          {configError ? (
            <p className="mb-3 flex items-start gap-1.5 rounded-lg border border-amber/25 bg-amber/[0.06] px-3 py-2 text-[11px] leading-relaxed text-amber">
              <AlertTriangle size={12} className="mt-0.5 shrink-0" />
              AI endpoints are not responding. You can still store a configuration for when the backend is available.
            </p>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1 block text-[10px] font-medium uppercase tracking-[0.08em] text-faint">Provider</span>
              <select
                className="field"
                value={provider}
                onChange={(e) => applyProvider(e.target.value as AiProvider)}
              >
                {(Object.keys(PROVIDER_DEFAULTS) as AiProvider[]).map((p) => (
                  <option key={p} value={p}>
                    {PROVIDER_DEFAULTS[p].label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="mb-1 block text-[10px] font-medium uppercase tracking-[0.08em] text-faint">Model</span>
              <input
                className="field font-mono text-[12px]"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                placeholder={providerDefaults(provider).model || 'model id'}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-[10px] font-medium uppercase tracking-[0.08em] text-faint">
                Base URL <span className="normal-case tracking-normal text-faint">(optional)</span>
              </span>
              <input
                className="field font-mono text-[12px]"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder={providerDefaults(provider).baseUrl || 'https://…'}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-[10px] font-medium uppercase tracking-[0.08em] text-faint">
                API key{' '}
                <span className="normal-case tracking-normal text-faint">
                  {config?.hasApiKey ? '· leave blank to keep existing' : ''}
                </span>
              </span>
              <input
                type="password"
                className="field font-mono text-[12px]"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder={config?.hasApiKey ? '•••••••• stored locally' : 'sk-…'}
                autoComplete="off"
              />
            </label>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Button
                variant="primary"
                size="sm"
                onClick={submit}
                loading={save.isPending}
                icon={<ShieldCheck size={13} />}
              >
                Save configuration
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={runTest}
                loading={test.isPending}
                icon={<Play size={12} />}
              >
                Test connection
              </Button>
              <Button
                variant="danger"
                size="sm"
                onClick={disableAi}
                loading={clear.isPending}
                disabled={!config?.configured && !config?.hasApiKey}
                icon={<Trash2 size={12} />}
              >
                Clear / Disable AI
              </Button>
            </div>
            {testResult ? (
              <Pill color={testResult.ok ? '#10B981' : '#F43F5E'}>
                {testResult.ok ? (
                  <>
                    <CheckCircle2 size={10} /> {fmtNumber(testResult.latencyMs, 0)} ms · {testResult.model ?? model}
                  </>
                ) : (
                  <>
                    <AlertTriangle size={10} /> {testResult.error ?? 'failed'}
                  </>
                )}
              </Pill>
            ) : null}
          </div>
          <p className="mt-2 text-[10px] leading-relaxed text-faint">
            Test connection checks the draft values above before saving. Clear / Disable AI removes the stored provider
            configuration and key.
          </p>

          <p className="mt-3 flex items-start gap-1.5 text-[10px] leading-relaxed text-faint">
            <Server size={10} className="mt-0.5 shrink-0" />
            The key is stored in the local metadata database and never leaves this machine. Ollama and OpenAI-compatible
            endpoints work fully offline.
          </p>
        </div>
      ) : null}
    </section>
  );
}

function ReportViewer({ report, loading }: { report: AiReport | null; loading: boolean }) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);

  if (loading) {
    return (
      <section className="surface p-5">
        <div className="mb-3 flex items-center gap-2">
          <Sparkles size={14} className="text-violet" />
          <span className="text-[12px] font-medium text-ink">Analyst is reading your archive…</span>
        </div>
        <div className="space-y-2">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <Skeleton key={i} className={`h-3 rounded ${i === 0 ? 'w-1/3' : i === 4 ? 'w-2/3' : 'w-full'}`} />
          ))}
        </div>
      </section>
    );
  }
  if (!report) {
    return (
      <EmptyState
        icon={<Brain size={18} />}
        title="No report selected"
        description="Pick a preset and run an analysis, or load a saved report from the history panel."
      />
    );
  }

  const content = reportContent(report);
  const stamp = reportTimestamp(report);

  const copyMarkdown = async () => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard is unavailable in this browser');
      await navigator.clipboard.writeText(content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
      toast.push({ title: 'Markdown copied', message: 'Report copied to the clipboard.', tone: 'success' });
    } catch (e) {
      toast.push({ title: 'Copy failed', message: (e as Error).message, tone: 'error' });
    }
  };

  const downloadMarkdown = () => {
    const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `openstrap-report-${String(report.id).replace(/[^a-zA-Z0-9._-]/g, '-')}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
    toast.push({ title: 'Markdown downloaded', message: a.download, tone: 'success' });
  };

  return (
    <section className="surface overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-3.5">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[14px] font-semibold text-ink">{reportTitle(report)}</h2>
            <Pill color="#A78BFA">{titleCase(report.preset ?? 'custom')}</Pill>
          </div>
          <p className="mt-0.5 font-mono text-[9.5px] text-faint">
            {report.provider ? `${report.provider} · ` : ''}
            {report.model ?? 'model'} · {report.windowDays ?? '—'}d window ·{' '}
            {stamp ? fmtRelative(stamp) : DASH}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Pill color="#10B981">AI-GENERATED · VERIFY</Pill>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void copyMarkdown()}
            icon={copied ? <CheckCircle2 size={12} /> : <Copy size={12} />}
          >
            {copied ? 'Copied' : 'Copy Markdown'}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={downloadMarkdown}
            icon={<Download size={12} />}
          >
            Download Markdown
          </Button>
        </div>
      </div>
      <div className="px-5 py-5">
        <MarkdownReport markdown={content} />
      </div>
    </section>
  );
}

function AiAnalystPanel() {
  const configQuery = useAiConfig();
  const reportsQuery = useAiReports();
  const analyze = useAnalyzeAi();
  const del = useDeleteAiReport();
  const toast = useToast();

  const [preset, setPreset] = useState<AiPreset>('executive');
  const [windowDays, setWindowDays] = useState('90');
  const [question, setQuestion] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [freshReport, setFreshReport] = useState<AiReport | null>(null);

  const config = configQuery.data;
  const reports = useMemo(
    () =>
      [...(reportsQuery.data?.reports ?? [])].sort(
        (a, b) => reportTimeMs(b) - reportTimeMs(a),
      ),
    [reportsQuery.data],
  );
  const active =
    (selectedId ? reports.find((r) => r.id === selectedId) : null) ??
    (selectedId && freshReport?.id === selectedId ? freshReport : null) ??
    (selectedId && analyze.data?.id === selectedId ? analyze.data : null) ??
    reports[0] ??
    analyze.data ??
    null;

  const run = () => {
    if (!config?.configured) {
      toast.push({ title: 'Configure a provider first', message: 'AI is off by default — add a provider above.', tone: 'error' });
      return;
    }
    const q = question.trim();
    if (preset === 'custom' && !q) {
      toast.push({ title: 'Custom analysis needs a question', tone: 'error' });
      return;
    }
    analyze.mutate(
      {
        preset,
        windowDays: windowDays === 'all' ? 3650 : Number(windowDays),
        question: preset === 'custom' ? q : undefined,
      },
      {
        onSuccess: (report) => {
          setFreshReport(report);
          setSelectedId(report.id);
          toast.push({
            title: 'Analysis complete',
            message: `${PRESET_TITLE[preset]} · ${windowDays === 'all' ? 'All-time' : `${windowDays}d`} window`,
            tone: 'success',
          });
        },
        onError: (e) => toast.push({ title: 'Analysis failed', message: (e as Error).message, tone: 'error' }),
      },
    );
  };

  const remove = (id: string) => {
    del.mutate(id, {
      onSuccess: () => {
        if (selectedId === id) setSelectedId(null);
        setFreshReport((prev) => (prev?.id === id ? null : prev));
        toast.push({ title: 'Report deleted', tone: 'info' });
      },
      onError: (e) => toast.push({ title: 'Delete failed', message: (e as Error).message, tone: 'error' }),
    });
  };

  return (
    <div className="space-y-4">
      {/* Privacy banner */}
      <div className="surface flex flex-col gap-2.5 border-emerald/20 bg-emerald/[0.03] p-4 sm:flex-row sm:items-center">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-emerald/25 bg-emerald/10 text-emerald">
          <ShieldCheck size={16} />
        </span>
        <div className="flex-1">
          <p className="text-[12px] font-medium text-ink">AI is optional and off by default.</p>
          <p className="mt-0.5 text-[11px] leading-relaxed text-muted">
            Configure your own API key (OpenAI, Anthropic, OpenRouter) or a local Ollama server. Only aggregated biometric
            summaries are sent — never raw PII, never your database file.
          </p>
        </div>
        <Pill color="#10B981">BYOK · EXPLICIT</Pill>
      </div>

      <ConfigCard config={config} configError={configQuery.error} />

      <div className="grid gap-4 xl:grid-cols-[1fr_300px]">
        <div className="space-y-4">
          {/* Presets */}
          <section className="surface p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="label">One-click analysis</p>
                <h2 className="mt-0.5 text-[13px] font-semibold text-ink">Choose a focus</h2>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[9.5px] uppercase tracking-[0.08em] text-faint">Window</span>
                <Segmented
                  size="sm"
                  value={windowDays}
                  onChange={setWindowDays}
                  options={[
                    { value: '30', label: '30d' },
                    { value: '90', label: '90d' },
                    { value: '365', label: '365d' },
                    { value: 'all', label: 'All' },
                  ]}
                />
              </div>
            </div>

            <div className="grid gap-2 sm:grid-cols-2">
              {AI_PRESETS.map((p) => {
                const Icon = p.icon;
                const activePreset = preset === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setPreset(p.id)}
                    className={`flex items-start gap-2.5 rounded-xl border p-3 text-left transition-all ${
                      activePreset
                        ? 'border-violet/45 bg-violet/[0.06]'
                        : 'border-line bg-[#0B0F16] hover:border-line-strong'
                    }`}
                  >
                    <span
                      className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg"
                      style={{
                        background: activePreset ? 'rgba(167,139,250,0.14)' : 'rgba(255,255,255,0.04)',
                        color: activePreset ? COLORS.violet : '#6B7488',
                      }}
                    >
                      <Icon size={13} />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-[11.5px] font-medium text-ink">{p.title}</span>
                      <span className="mt-0.5 block text-[10.5px] leading-relaxed text-muted">{p.blurb}</span>
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="mt-3">
              <label className="mb-1 block text-[10px] font-medium uppercase tracking-[0.08em] text-faint">
                Custom question{' '}
                <span className="normal-case tracking-normal text-faint">
                  · selecting “Custom” runs only this
                </span>
              </label>
              <textarea
                className="field min-h-[72px] resize-y"
                placeholder="e.g. Why did my readiness drop every Monday in the last 90 days?"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                onFocus={() => {
                  if (!question.trim()) setPreset('custom');
                }}
              />
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <p className="text-[10px] text-faint">
                {config?.configured ? (
                  <span className="inline-flex items-center gap-1 text-emerald">
                    <CheckCircle2 size={10} /> Provider ready
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-amber">
                    <AlertTriangle size={10} /> Configure a provider to enable analysis
                  </span>
                )}
              </p>
              <Button
                variant="primary"
                onClick={run}
                loading={analyze.isPending}
                disabled={!config?.configured}
                icon={<Play size={13} />}
              >
                Run analysis
              </Button>
            </div>
          </section>

          <ReportViewer report={active} loading={analyze.isPending} />
        </div>

        {/* History */}
        <aside className="space-y-2">
          <div className="flex items-center justify-between px-1">
            <div className="flex items-center gap-1.5">
              <Brain size={13} className="text-violet" />
              <h2 className="text-[12px] font-medium text-ink">Saved reports</h2>
            </div>
            <span className="rounded border border-line bg-raised px-1.5 py-px font-mono text-[9px] text-faint">
              {reports.length}
            </span>
          </div>
          {reportsQuery.isLoading ? (
            <div className="space-y-2">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-[68px] rounded-xl" />
              ))}
            </div>
          ) : reportsQuery.isError ? (
            <div className="rounded-xl border border-amber/25 bg-amber/[0.05] p-3">
              <p className="text-[10.5px] font-medium text-amber">Could not load saved reports.</p>
              <p className="mt-0.5 break-words text-[9.5px] leading-relaxed text-faint">
                {reportsQuery.error instanceof Error ? reportsQuery.error.message : 'Unexpected error'}
              </p>
              <div className="mt-2">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => void reportsQuery.refetch()}
                  loading={reportsQuery.isFetching}
                >
                  Retry
                </Button>
              </div>
            </div>
          ) : reports.length === 0 ? (
            <p className="rounded-xl border border-dashed border-line px-3 py-6 text-center text-[10.5px] text-muted">
              Reports you generate are stored locally and appear here.
            </p>
          ) : (
            <div className="space-y-1.5">
              {reports.map((r) => {
                const selected = r.id === active?.id;
                return (
                  <div
                    key={r.id}
                    className={`group rounded-xl border p-2.5 transition-colors ${
                      selected ? 'border-violet/40 bg-violet/[0.05]' : 'border-line bg-surface hover:border-line-strong'
                    }`}
                  >
                    <button type="button" onClick={() => setSelectedId(r.id)} className="block w-full text-left">
                      <p className="line-clamp-2 text-[11px] font-medium leading-snug text-ink">{reportTitle(r)}</p>
                      <p className="mt-1 font-mono text-[9px] text-faint">
                        {reportTimestamp(r) ? fmtRelative(reportTimestamp(r)) : DASH} · {r.windowDays ?? '—'}d
                      </p>
                    </button>
                    <div className="mt-1.5 flex items-center justify-between">
                      <span className="font-mono text-[8.5px] uppercase text-faint">{r.provider ?? 'provider'}</span>
                      <button
                        type="button"
                        onClick={() => remove(r.id)}
                        disabled={del.isPending}
                        className="ring-focus rounded-md p-1.5 text-faint transition-colors hover:bg-rose/10 hover:text-rose disabled:opacity-30"
                        aria-label="Delete report"
                        title="Delete report"
                      >
                        <Trash2 size={11} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export function InsightsPage({ onSelectDay }: { onSelectDay: (date: string) => void }) {
  const [tab, setTab] = useState<Tab>('deterministic');

  return (
    <div className="anim-in space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="label">Insights Studio</p>
          <h2 className="mt-1 text-[20px] font-semibold tracking-[-0.02em] text-ink">Signal, not speculation.</h2>
          <p className="mt-1 max-w-[620px] text-[12px] leading-relaxed text-muted">
            Deterministic statistics run entirely on your machine. The AI analyst is a separate, opt-in layer that only
            ever sees aggregated summaries.
          </p>
        </div>
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: 'deterministic', label: 'Deterministic engine' },
            { value: 'ai', label: 'AI Analyst · optional' },
          ]}
        />
      </div>

      {tab === 'deterministic' ? <DeterministicPanel onSelectDay={onSelectDay} /> : <AiAnalystPanel />}
    </div>
  );
}
