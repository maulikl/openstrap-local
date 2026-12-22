import { useEffect, useMemo, useState, type ReactNode } from 'react';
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
  Pencil,
  Play,
  Plus,
  Server,
  ShieldCheck,
  Sparkles,
  Target,
  Trash2,
  TrendingUp,
  Waves,
  X,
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
  useAiDossier,
  useAnalyzeAi,
  useAnnotations,
  useAnnotationImpact,
  useClearAiConfig,
  useCreateAnnotation,
  useDeleteAiReport,
  useDeleteAnnotation,
  useDeterministicInsights,
  useSaveAiConfig,
  useTestAi,
  useUpdateAnnotation,
} from '../lib/hooks';
import { COLORS, METRICS, severityTone } from '../lib/metrics';
import {
  DASH,
  clamp,
  dayToSec,
  fmtCount,
  fmtDay,
  fmtDayShort,
  fmtNumber,
  fmtPct,
  fmtRelative,
  fmtSigned,
  fmtSleepHours,
  prettyKey,
  titleCase,
} from '../lib/format';
import type {
  AcwrBlock,
  AiConfig,
  AiPreset,
  AiProvider,
  AiReport,
  AiTestResult,
  AllostaticLoad,
  AnomalyRow,
  Annotation,
  AnnotationImpact,
  AnnotationInput,
  AutonomicSummary,
  CorrelationRow,
  DeterministicInsightsResponse,
  InsightCard,
  MetricImpact,
  MonthlyCohort,
  PeriodComparison,
  PeriodWindowDelta,
  PromptBundleResponse,
  RegimeSummary,
  Seasonality,
  SlopeResult,
  WeekdayRow,
  WorkoutImpact,
} from '../lib/types';

type Tab = 'signals' | 'experiments' | 'briefs';
type WindowKey = '30' | '90' | '365' | 'all';

const WINDOW_OPTIONS: { value: WindowKey; label: string }[] = [
  { value: '30', label: '30D' },
  { value: '90', label: '90D' },
  { value: '365', label: '365D' },
  { value: 'all', label: 'All' },
];

function windowLabel(key: WindowKey): string {
  return key === 'all' ? 'All-time' : `${key}d`;
}

const ZONE_META: Record<string, { color: string; label: string; blurb: string }> = {
  optimal: { color: COLORS.emerald, label: 'Optimal', blurb: 'Acute load is well matched to your chronic base.' },
  building: { color: COLORS.sky, label: 'Building', blurb: 'Acute load is rising faster than the 28-day base.' },
  overreaching: { color: COLORS.rose, label: 'Overreaching', blurb: 'Acute 7-day strain is well above chronic tolerance.' },
  undertraining: { color: COLORS.amber, label: 'Undertraining', blurb: 'Acute load has dropped below your established base.' },
};

const EXTRA_METRIC_LABELS: Record<string, string> = {
  ln_rmssd: 'HRV (lnRMSSD)',
  midsleep_sec: 'Midsleep time',
  efficiency: 'Sleep efficiency',
  resp_rate: 'Respiration rate',
  skin_temp_z: 'Skin temp anomaly',
  brv_cv: 'Beat regularity CV',
  dip_pct: 'Nocturnal dip',
};

function metricLabel(key: string): string {
  const known = (METRICS as Record<string, { label?: string }>)[key];
  return known?.label ?? EXTRA_METRIC_LABELS[key] ?? prettyKey(key);
}

function metricDigits(key: string): number {
  switch (key) {
    case 'readiness':
    case 'rhr':
    case 'tst_min':
    case 'efficiency':
    case 'dip_pct':
      return key === 'tst_min' ? 0 : 1;
    case 'strain':
    case 'ln_rmssd':
      return 2;
    case 'midsleep_sec':
      return 0;
    default:
      return 1;
  }
}

function metricUnit(key: string): string {
  switch (key) {
    case 'rmssd':
      return 'ms';
    case 'rhr':
      return 'bpm';
    case 'tst_min':
      return 'min';
    case 'resp_rate':
      return 'br/min';
    default:
      return '';
  }
}

function fmtWithUnit(v: number | null | undefined, digits: number, unit = ''): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return DASH;
  return `${fmtNumber(v, digits)}${unit ? ` ${unit}` : ''}`;
}

function fmtQ(q: number | null | undefined): string {
  if (q === null || q === undefined || !Number.isFinite(q)) return DASH;
  if (q < 0.001) return '<0.001';
  return fmtNumber(q, 3);
}

function todayIso(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

async function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  const ok = typeof document.execCommand === 'function' ? document.execCommand('copy') : false;
  ta.remove();
  if (!ok) throw new Error('Clipboard is unavailable in this browser');
}

function downloadText(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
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
  right?: ReactNode;
  children: ReactNode;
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

function EmptyNote({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-lg border border-dashed border-line px-3 py-6 text-center text-[11px] leading-relaxed text-muted">
      {children}
    </p>
  );
}

function autonomicState(pattern: string | undefined, calibrating?: boolean) {
  if (calibrating || !pattern || pattern === 'calibrating') {
    return { label: 'Calibrating', color: COLORS.cyan };
  }
  switch (pattern) {
    case 'adapted':
      return { label: 'Adapted', color: COLORS.emerald };
    case 'overload_watch':
      return { label: 'Overload Watch', color: COLORS.amber };
    case 'maladaptation_watch':
      return { label: 'Maladaptation Watch', color: COLORS.rose };
    default:
      return { label: titleCase(pattern), color: COLORS.sky };
  }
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

function deltaFormat(key: string): { digits: number; unit: string } {
  switch (key) {
    case 'rmssd':
      return { digits: 1, unit: 'ms' };
    case 'rhr':
      return { digits: 1, unit: 'bpm' };
    case 'tst_min':
      return { digits: 0, unit: 'min' };
    case 'strain':
      return { digits: 2, unit: '' };
    default:
      return { digits: 1, unit: '' };
  }
}

function deltaColor(key: string, value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '#6B7488';
  if (key === 'strain') return COLORS.sky;
  const good = key === 'rhr' ? value < 0 : value > 0;
  return good ? COLORS.emerald : COLORS.rose;
}

/* ------------------------------------------------------------------ */
/* Deterministic / Longitudinal signals                                */
/* ------------------------------------------------------------------ */

function AcwrPanel({ data }: { data: AcwrBlock | null | undefined }) {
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

function CalibrationProgress({
  label,
  nights,
  required,
  status,
  note,
}: {
  label: string;
  nights: number;
  required: number;
  status: string;
  note: string;
}) {
  const target = required > 0 ? required : 14;
  const pct = clamp((nights / target) * 100, 0, 100);
  const calibrated = pct >= 100;
  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] font-medium text-dim">{label}</span>
        <span className="font-mono text-[9.5px] text-faint">
          {nights}/{target} · {calibrated ? 'Calibrated' : status || 'Calibrating'}
        </span>
      </div>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-white/[0.05]">
        <span
          className="block h-full rounded-full"
          style={{ width: `${pct}%`, background: calibrated ? COLORS.emerald : COLORS.cyan }}
        />
      </div>
      {note ? <p className="mt-1 text-[9.5px] leading-relaxed text-faint">{note}</p> : null}
    </div>
  );
}

function AutonomicPanel({ data }: { data: AutonomicSummary }) {
  const state = autonomicState(data.pattern, data.calibrating);
  const stats = [
    { label: 'lnRMSSD 7d', value: fmtNumber(data.lnRmssd7d, 2), color: COLORS.cyan },
    { label: '60d baseline', value: fmtNumber(data.baseline60d, 2), color: COLORS.emerald },
    { label: '90d baseline', value: fmtNumber(data.baseline90d, 2), color: COLORS.sky },
    { label: 'SWC', value: fmtNumber(data.swc, 2), color: COLORS.violet },
    { label: 'CV7', value: fmtWithUnit(data.cv7, 1, '%'), color: COLORS.amber },
    { label: 'RHR 7d', value: fmtWithUnit(data.rhr7, 1, 'bpm'), color: COLORS.coral },
  ];

  return (
    <SectionCard
      eyebrow="Autonomic & HRV Adaptation"
      title="Recovery state versus your own baseline"
      subtitle={
        data.date
          ? `7-day lnRMSSD vs same-regime 60d/90d baseline · as of ${fmtDay(data.date)}${data.regime ? ` · ${data.regime}` : ''}`
          : 'Same-regime 7-day lnRMSSD vs 60d/90d personal baseline'
      }
      right={
        <div className="flex items-center gap-2" data-testid="autonomic-state">
          <Pill color={state.color} className="!text-[10px]">
            {state.label}
          </Pill>
        </div>
      }
    >
      <div className="space-y-4">
        <div>
          <p className="text-[14px] font-semibold leading-snug text-ink">{data.headline || 'Recovery baseline is calibrating'}</p>
          <div className="mt-3 grid gap-3 md:grid-cols-2">
            <div className="rounded-xl border border-line bg-[#0B0F16] p-3">
              <p className="text-[9px] font-semibold uppercase tracking-[0.1em] text-dim">What this means for you</p>
              <p className="mt-1 text-[11.5px] leading-relaxed text-dim">
                {data.whatItMeans || 'Not enough same-regime recovery data yet to compare with your baseline.'}
              </p>
            </div>
            <div className="rounded-xl border border-[rgba(34,211,238,0.22)] bg-cyan/[0.035] p-3">
              <p className="text-[9px] font-semibold uppercase tracking-[0.1em] text-cyan">What to try</p>
              <p className="mt-1 text-[11.5px] leading-relaxed text-dim">
                {data.whatToTry || 'Keep wearing your band consistently overnight so a personal baseline can form.'}
              </p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-3 xl:grid-cols-6">
          {stats.map((s) => (
            <div key={s.label} className="bg-[#0B0F16] px-3 py-2.5">
              <p className="text-[8.5px] font-medium uppercase tracking-[0.09em] text-faint">{s.label}</p>
              <p className="tnum mt-0.5 font-mono text-[12.5px]" style={{ color: s.color }}>
                {s.value}
              </p>
            </div>
          ))}
        </div>

        <div className="rounded-xl border border-line bg-[#0B0F16] p-3.5">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <p className="text-[9.5px] font-semibold uppercase tracking-[0.1em] text-faint">
              {data.calibrating ? 'Native calibration in progress' : 'Native calibration & physiological markers'}
            </p>
            <span className="font-mono text-[9px] text-faint">
              n7={data.n7} · n60={data.n60} · n90={data.n90}
            </span>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <CalibrationProgress
              label="Nocturnal dip (dip_pct)"
              nights={data.dipPct?.nights ?? 0}
              required={data.dipPct?.required || 14}
              status={data.dipPct?.status ?? 'calibrating'}
              note={data.dipPct?.note ?? ''}
            />
            <CalibrationProgress
              label="PRSA-DC (prsa_dc)"
              nights={data.prsaDc?.nights ?? 0}
              required={data.prsaDc?.required || 28}
              status={data.prsaDc?.status ?? 'calibrating'}
              note={data.prsaDc?.note ?? ''}
            />
          </div>
        </div>
      </div>
    </SectionCard>
  );
}

function AnomalyList({
  rows,
  onSelectDay,
}: {
  rows: AnomalyRow[];
  onSelectDay?: (date: string) => void;
}) {
  if (!rows?.length) {
    return <EmptyNote>No 3-day persistence-gated multi-signal anomalies flagged in this window.</EmptyNote>;
  }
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
              <Pill color={a.sustained ? COLORS.rose : COLORS.amber}>
                {a.sustained ? `SUSTAINED · ${a.persistedDays}d` : `PERSISTED ${a.persistedDays}d`}
              </Pill>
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
                  title={`baseline ${fmtNumber(s.baseline, metricDigits(s.metric))}`}
                >
                  <span className="text-muted">{metricLabel(s.metric)}</span>
                  <span className="text-dim">{fmtNumber(s.value, metricDigits(s.metric))}</span>
                  <span style={{ color: Math.abs(s.zScore ?? 0) >= 2 ? COLORS.rose : COLORS.amber }}>
                    z {fmtSigned(s.zScore, 1)}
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

function AllostaticCard({ data }: { data: AllostaticLoad }) {
  const tone =
    data.status === 'low'
      ? COLORS.emerald
      : data.status === 'moderate'
        ? COLORS.amber
        : data.status === 'elevated'
          ? COLORS.rose
          : COLORS.cyan;
  return (
    <div className="rounded-xl border border-line bg-[#0B0F16] p-3.5">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-[9px] font-semibold uppercase tracking-[0.1em] text-faint">28-day allostatic load proxy</p>
          <div className="mt-1 flex items-baseline gap-1.5">
            <span className="tnum font-mono text-[28px] font-semibold leading-none" style={{ color: tone }}>
              {fmtNumber(data.score, 0)}
            </span>
            <span className="text-[10px] text-muted">/ 100</span>
          </div>
        </div>
        <Pill color={tone}>{titleCase(data.status || 'calibrating')}</Pill>
      </div>
      <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[9.5px] text-faint">
        <span>
          {data.percentile90d !== null && data.percentile90d !== undefined
            ? `${fmtNumber(data.percentile90d, 0)}th percentile (90d)`
            : '90d percentile —'}
        </span>
        <span>· {data.days} days included</span>
        {data.date ? <span>· as of {data.date}</span> : null}
      </div>
      <p className="mt-2.5 text-[11px] leading-relaxed text-dim">
        {data.whatItMeans || 'Not enough recovery signals yet to estimate cumulative strain.'}
      </p>
      {data.note ? <p className="mt-1.5 text-[10px] leading-relaxed text-faint">{data.note}</p> : null}
      <p className="mt-2.5 flex items-start gap-1.5 border-t border-line/70 pt-2 text-[9.5px] leading-relaxed text-faint">
        <ShieldCheck size={11} className="mt-0.5 shrink-0 text-cyan" />
        Research proxy built from your own baselines — not a medical diagnosis.
      </p>
    </div>
  );
}

function CorrelationCard({ row }: { row: CorrelationRow }) {
  const rhoRaw = row.spearmanR ?? row.r;
  const rho = Number.isFinite(rhoRaw) ? clamp(rhoRaw, -1, 1) : 0;
  const positive = rho >= 0;
  const color = positive ? COLORS.cyan : COLORS.rose;
  const width = Math.abs(rho) * 50;
  const significant = Boolean(row.significant);
  return (
    <div className="rounded-xl border border-line bg-[#0B0F16] p-3.5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-[11.5px] font-medium text-ink">
            {metricLabel(row.xMetric)} <span className="text-faint">→</span> {metricLabel(row.yMetric)}
          </p>
          <p className="mt-0.5 font-mono text-[9px] uppercase tracking-wide text-faint">
            calendar-aligned lag {row.lagDays}d · n={row.n} · n_eff={fmtNumber(row.nEff, 1)}
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <span className="tnum font-mono text-[17px] font-semibold" style={{ color }}>
            ρ {rho > 0 ? '+' : ''}
            {fmtNumber(rho, 2)}
          </span>
          <Pill color={significant ? COLORS.emerald : COLORS.amber} className="!text-[8.5px]">
            {significant ? 'Significant (FDR)' : 'Exploratory'}
          </Pill>
        </div>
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
      <p className="mt-2 text-[11px] leading-relaxed text-dim">
        {row.plainMeaning || row.interpretation}
      </p>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[9px] text-faint">
        <span>Spearman ρ {fmtNumber(row.spearmanR, 2)}</span>
        <span>· Pearson r {fmtNumber(row.r, 2)}</span>
        <span>· q={fmtQ(row.qValue)}</span>
        <span>· p={fmtQ(row.pValue)}</span>
      </div>
      <p className="mt-1 text-[9px] uppercase tracking-[0.1em] text-faint">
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
      <p className="pt-1.5 text-[9.5px] leading-relaxed text-faint">
        Change in next-morning readiness vs. trailing 28-day same-regime baseline. Positive bars boost recovery.
      </p>
    </div>
  );
}

function RawAudit({ raw }: { raw: DeterministicInsightsResponse['rawTelemetryInsights'] }) {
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

function RegimeStrip({ regimes }: { regimes: RegimeSummary[] }) {
  if (!regimes?.length) {
    return (
      <EmptyNote>
        Import history to see source / device / algorithm provenance regimes. Baselines are never blended across sensors.
      </EmptyNote>
    );
  }
  return (
    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
      {regimes.map((r, idx) => {
        const color = regimeColor(r, idx);
        const target = r.calibrationTarget > 0 ? r.calibrationTarget : 28;
        const pct = clamp((r.days / target) * 100, 0, 100);
        return (
          <div key={`${r.source}-${r.deviceFamily}-${r.algoVersion}-${idx}`} className="rounded-xl border border-line bg-[#0B0F16] p-3">
            <div className="flex items-start justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-ink">
                <span className="h-2 w-2 rounded-full" style={{ background: color }} />
                {regimeLabel(r)}
              </span>
              <Pill color={r.calibrating ? COLORS.amber : COLORS.emerald} className="!text-[8.5px]">
                {r.calibrating ? `${r.days}/${target}d calibrating` : `${r.days}d calibrated`}
              </Pill>
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-2 font-mono text-[9px] text-faint">
              <span>{r.days} days</span>
              {r.from && r.to ? (
                <span>
                  {fmtDayShort(r.from)} → {fmtDayShort(r.to)}
                </span>
              ) : null}
              <span>
                {r.source}/{r.deviceFamily || 'unknown'}/v{r.algoVersion}
              </span>
            </div>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/[0.05]">
              <span
                className="block h-full rounded-full"
                style={{ width: `${pct}%`, background: r.calibrating ? COLORS.amber : color }}
              />
            </div>
            <div className="mt-2 grid grid-cols-3 gap-x-2 gap-y-1 font-mono text-[9px] text-muted">
              <span>Readiness {fmtNumber(r.readiness ?? r.readinessMean, 1)}</span>
              <span>HRV {fmtWithUnit(r.rmssd ?? r.rmssdMean, 1, 'ms')}</span>
              <span>RHR {fmtWithUnit(r.rhr ?? r.rhrMean, 1, 'bpm')}</span>
              <span>Sleep {fmtSleepHours(r.tstMin ?? r.tstMinMean)}</span>
              <span>Strain {fmtNumber(r.strain ?? r.strainMean, 2)}</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

const PERIOD_METRICS = ['readiness', 'rmssd', 'rhr', 'tst_min', 'strain'] as const;
const PERIOD_LABELS: Record<string, string> = {
  readiness: 'Readiness',
  rmssd: 'HRV',
  rhr: 'Resting HR',
  tst_min: 'Sleep',
  strain: 'Strain',
};

function PeriodComparisonCard({ delta }: { delta: PeriodWindowDelta }) {
  const fallback: Record<string, number | null> = {
    readiness: delta.readiness,
    rmssd: delta.rmssd,
    rhr: delta.rhr,
    tst_min: delta.tstMin,
    strain: delta.strain,
  };
  return (
    <div className="rounded-xl border border-line bg-[#0B0F16] p-3.5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-[11.5px] font-medium text-ink">{delta.label || 'Period comparison'}</p>
          <p className="mt-0.5 font-mono text-[9px] leading-relaxed text-faint">
            {delta.currentFrom ? `${fmtDay(delta.currentFrom)} → ${fmtDay(delta.currentTo)}` : 'current —'} ({delta.currentDays}d)
            {' vs '}
            {delta.priorFrom ? `${fmtDay(delta.priorFrom)} → ${fmtDay(delta.priorTo)}` : 'prior —'} ({delta.priorDays}d)
          </p>
        </div>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-3 xl:grid-cols-5">
        {PERIOD_METRICS.map((key) => {
          const value = delta.deltas?.[key] ?? fallback[key] ?? null;
          const pct = delta.pctDeltas?.[key] ?? null;
          const fmt = deltaFormat(key);
          const color = deltaColor(key, value);
          return (
            <div key={key}>
              <p className="text-[8.5px] uppercase tracking-[0.09em] text-faint">{PERIOD_LABELS[key]}</p>
              <p className="tnum mt-0.5 font-mono text-[12px]" style={{ color }}>
                {fmtSigned(value, fmt.digits, fmt.unit)}
              </p>
              <p className="tnum font-mono text-[8.5px] text-faint">
                {pct !== null ? `${fmtSigned(pct, 1, '%')} vs prior` : 'no paired prior'}
              </p>
            </div>
          );
        })}
      </div>
      {delta.note ? <p className="mt-2.5 border-t border-line/70 pt-2 text-[10px] leading-relaxed text-faint">{delta.note}</p> : null}
    </div>
  );
}

function PeriodComparisonCards({ comparison }: { comparison: PeriodComparison | undefined }) {
  if (!comparison) return <EmptyNote>No period comparison is available for this window yet.</EmptyNote>;
  const yoy = comparison.yearOverYear ?? comparison.yoy ?? null;
  const cards: PeriodWindowDelta[] = [
    comparison.last30dVsPrior30d ?? comparison.last30d,
    comparison.last90dVsPrior90d ?? comparison.last90d,
  ];
  if (yoy) cards.push(yoy);
  return (
    <div className="space-y-3">
      <div className="grid gap-3 xl:grid-cols-2">
        {cards.slice(0, 2).map((c, idx) => (
          <PeriodComparisonCard key={`${c.label}-${idx}`} delta={c} />
        ))}
      </div>
      {yoy ? <PeriodComparisonCard delta={yoy} /> : null}
      {comparison.note ? <p className="text-[10px] leading-relaxed text-faint">{comparison.note}</p> : null}
    </div>
  );
}

function slopeText(metric: string, slope: number | null): string {
  if (slope === null || !Number.isFinite(slope)) return DASH;
  const unit =
    metric === 'rmssd'
      ? 'ms/mo'
      : metric === 'rhr'
        ? 'bpm/mo'
        : metric === 'tst_min'
          ? 'min/mo'
          : metric === 'readiness'
            ? 'pts/mo'
            : '/mo';
  return fmtSigned(slope, metric === 'strain' ? 2 : 1, unit);
}

function SlopesList({ slopes }: { slopes: SlopeResult[] }) {
  if (!slopes?.length) {
    return <EmptyNote>Theil-Sen monthly slopes need a longer consistent same-regime history.</EmptyNote>;
  }
  return (
    <div className="grid gap-2.5 md:grid-cols-2 xl:grid-cols-3">
      {slopes.map((s) => {
        const digits = metricDigits(s.metric);
        const unit = metricUnit(s.metric);
        const ciAvailable = s.ciLow !== null && s.ciHigh !== null;
        return (
          <div key={s.metric} className="rounded-xl border border-line bg-[#0B0F16] p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-ink">{metricLabel(s.metric)}</span>
              {s.meaningful ? (
                <Pill color={COLORS.emerald} className="!text-[8.5px]">
                  Meaningful
                </Pill>
              ) : (
                <Pill color="#6B7488" className="!text-[8.5px]">
                  Within noise
                </Pill>
              )}
            </div>
            <p className="tnum mt-1.5 font-mono text-[15px] font-semibold text-dim">{slopeText(s.metric, s.slopePerMonth)}</p>
            <p className="mt-1 font-mono text-[9px] text-faint">
              95% CI {ciAvailable ? `[${fmtSigned(s.ciLow, digits, unit)}, ${fmtSigned(s.ciHigh, digits, unit)}]` : DASH}
            </p>
            <p className="mt-0.5 font-mono text-[9px] text-faint">
              SWC/mo {s.swcPerMonth !== null ? `±${fmtNumber(Math.abs(s.swcPerMonth), digits)}${unit ? ` ${unit}` : ''}` : DASH} · n={s.n}
            </p>
            {s.interpretation ? <p className="mt-1.5 text-[10.5px] leading-relaxed text-muted">{s.interpretation}</p> : null}
          </div>
        );
      })}
    </div>
  );
}

function MonthlyCohortsTable({ rows }: { rows: MonthlyCohort[] }) {
  if (!rows?.length) return <EmptyNote>No monthly cohorts have enough coverage yet.</EmptyNote>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[760px] border-collapse text-[10.5px]">
        <thead>
          <tr className="border-b border-line text-left text-[8.5px] uppercase tracking-[0.08em] text-faint">
            <th className="py-2 pr-3 font-medium">Month</th>
            <th className="px-2 py-2 text-right font-medium">Days</th>
            <th className="px-2 py-2 text-right font-medium">Coverage</th>
            <th className="px-2 py-2 text-right font-medium">Readiness</th>
            <th className="px-2 py-2 text-right font-medium">HRV</th>
            <th className="px-2 py-2 text-right font-medium">RHR</th>
            <th className="px-2 py-2 text-right font-medium">Sleep</th>
            <th className="px-2 py-2 text-right font-medium">Strain</th>
            <th className="px-2 py-2 text-right font-medium">SRI</th>
            <th className="px-2 py-2 text-right font-medium">Sessions</th>
            <th className="py-2 pl-2 text-right font-medium">Session min</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((m) => (
            <tr key={m.month} className="border-b border-line/55 last:border-b-0 hover:bg-white/[0.02]">
              <td className="whitespace-nowrap py-2 pr-3 font-mono text-dim">{m.month}</td>
              <td className="tnum px-2 py-2 text-right font-mono text-muted">{m.days}</td>
              <td className="tnum px-2 py-2 text-right font-mono text-muted">{fmtPct(m.coveragePct, 0)}</td>
              <td className="tnum px-2 py-2 text-right font-mono text-dim">{fmtNumber(m.readiness, 1)}</td>
              <td className="tnum px-2 py-2 text-right font-mono text-dim">{fmtNumber(m.rmssd, 1)}</td>
              <td className="tnum px-2 py-2 text-right font-mono text-dim">{fmtNumber(m.rhr, 1)}</td>
              <td className="tnum px-2 py-2 text-right font-mono text-dim">{fmtSleepHours(m.tstMin)}</td>
              <td className="tnum px-2 py-2 text-right font-mono text-dim">{fmtNumber(m.strain, 2)}</td>
              <td className="tnum px-2 py-2 text-right font-mono text-dim">{fmtNumber(m.sri, 0)}</td>
              <td className="tnum px-2 py-2 text-right font-mono text-muted">{fmtCount(m.sessions)}</td>
              <td className="tnum py-2 pl-2 text-right font-mono text-muted">{fmtNumber(m.sessionMin, 0)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SeasonalityCard({ seasonality }: { seasonality: Seasonality | undefined }) {
  if (!seasonality) {
    return <EmptyNote>Seasonal decomposition is not available yet.</EmptyNote>;
  }
  if (seasonality.available) {
    return (
      <div className="rounded-xl border border-line bg-[#0B0F16] p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[11.5px] font-medium text-ink">
            Annual seasonality · {metricLabel(seasonality.metric ?? 'readiness')}
          </p>
          <Pill color={COLORS.violet}>365d harmonic fit</Pill>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div>
            <p className="text-[8.5px] uppercase tracking-[0.09em] text-faint">Amplitude</p>
            <p className="tnum font-mono text-[12px] text-dim">
              ±{fmtNumber(seasonality.amplitude, metricDigits(seasonality.metric ?? ''))}
            </p>
          </div>
          <div>
            <p className="text-[8.5px] uppercase tracking-[0.09em] text-faint">Peak day of year</p>
            <p className="tnum font-mono text-[12px] text-dim">{fmtNumber(seasonality.peakDayOfYear, 0)}</p>
          </div>
          <div>
            <p className="text-[8.5px] uppercase tracking-[0.09em] text-faint">Phase</p>
            <p className="tnum font-mono text-[12px] text-dim">{fmtNumber(seasonality.phase, 2)}</p>
          </div>
          <div>
            <p className="text-[8.5px] uppercase tracking-[0.09em] text-faint">Variance explained</p>
            <p className="tnum font-mono text-[12px] text-dim">
              {seasonality.r2 !== null && seasonality.r2 !== undefined ? fmtPct(seasonality.r2 * 100, 0) : DASH}
            </p>
          </div>
        </div>
        {seasonality.note ? <p className="mt-2 text-[10.5px] leading-relaxed text-muted">{seasonality.note}</p> : null}
      </div>
    );
  }
  const needed = seasonality.daysNeeded ?? 0;
  const covered = needed > 0 ? clamp(((365 - needed) / 365) * 100, 0, 100) : 0;
  return (
    <div className="rounded-xl border border-line bg-[#0B0F16] p-3.5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11.5px] font-medium text-ink">Seasonality is still calibrating</p>
        <Pill color={COLORS.amber}>Needs 365d</Pill>
      </div>
      {needed > 0 ? (
        <>
          <p className="mt-1.5 text-[11px] leading-relaxed text-dim">
            Needs {needed} more days for 12-month seasonal decomposition.
          </p>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/[0.05]">
            <span className="block h-full rounded-full" style={{ width: `${covered}%`, background: COLORS.violet }} />
          </div>
          <p className="mt-1 font-mono text-[9px] text-faint">
            {Math.round(covered)}% of a full year covered
          </p>
        </>
      ) : null}
      {seasonality.note ? <p className="mt-2 text-[10.5px] leading-relaxed text-muted">{seasonality.note}</p> : null}
    </div>
  );
}

function SignalsPanel({ onSelectDay }: { onSelectDay: (date: string) => void }) {
  const [windowKey, setWindowKey] = useState<WindowKey>('90');
  const [category, setCategory] = useState<string>('all');
  const query = useDeterministicInsights(windowKey);
  const data = query.data;

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const c of data?.cards ?? []) set.add(c.category);
    return ['all', ...Array.from(set)];
  }, [data?.cards]);

  useEffect(() => {
    if (category === 'all' || !data) return;
    if (!(data.cards ?? []).some((c) => c.category === category)) setCategory('all');
  }, [data, category]);

  const cards = (data?.cards ?? []).filter((c: InsightCard) => category === 'all' || c.category === category);
  const longitudinal = data?.longitudinal;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Segmented value={windowKey} onChange={setWindowKey} options={WINDOW_OPTIONS} size="sm" />
          <span className="font-mono text-[10px] text-faint">
            {data ? `${data.windowDays}d window · ${fmtRelative(data.generatedAt)}` : 'computing…'}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <Pill color="#10B981">
            <Cpu size={10} /> 0 AI · DETERMINISTIC · OFFLINE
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

          {data.autonomic ? <AutonomicPanel data={data.autonomic} /> : null}

          <SectionCard
            eyebrow="Early Warning & Allostatic Load"
            title="Early Warning & Allostatic Load"
            subtitle="3-day persistent multi-signal anomalies alongside a 28-day same-regime allostatic load proxy (non-diagnostic)."
            right={
              <div className="flex flex-wrap items-center gap-1.5">
                <Pill color={data.anomalies?.some((a) => a.severity === 'alert') ? COLORS.rose : COLORS.amber}>
                  <AlertTriangle size={10} /> {data.anomalies?.length ?? 0} flagged
                </Pill>
                <Pill color={COLORS.cyan}>
                  <ShieldCheck size={10} /> NON-DIAGNOSTIC PROXY
                </Pill>
              </div>
            }
          >
            <div className="grid gap-4 xl:grid-cols-[1fr_310px]">
              <div>
                <AnomalyList rows={data.anomalies ?? []} onSelectDay={onSelectDay} />
              </div>
              {data.allostaticLoad ? (
                <AllostaticCard data={data.allostaticLoad} />
              ) : (
                <EmptyNote>Allostatic load proxy is still calibrating.</EmptyNote>
              )}
            </div>
          </SectionCard>

          <SectionCard
            eyebrow="Lagged relationships"
            title="Date-Aligned Correlations Explorer"
            subtitle="Calendar-aligned lags, Spearman ρ, effective sample size and BH-FDR q-values — correlation is not causation."
            right={<Brain size={13} className="text-cyan" />}
          >
            {data.correlations?.length ? (
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {data.correlations.map((row) => (
                  <CorrelationCard key={`${row.xMetric}-${row.yMetric}-${row.lagDays}`} row={row} />
                ))}
              </div>
            ) : (
              <EmptyNote>Not enough paired observations for calendar-aligned correlations yet.</EmptyNote>
            )}
          </SectionCard>

          <SectionCard
            eyebrow="Multi-month trajectory"
            title="Provenance regimes & calibration"
            subtitle="WHOOP-era exports and native Gen5 captures stay separate — baselines are never silently blended."
            right={<Pill color={COLORS.violet}>{longitudinal?.regimes?.length ?? 0} regimes</Pill>}
          >
            <RegimeStrip regimes={longitudinal?.regimes ?? []} />
          </SectionCard>

          <SectionCard
            eyebrow="Period shifts & trends"
            title="Comparisons and Theil-Sen monthly slopes"
            subtitle="30d/90d shifts, optional year-over-year comparison and robust monthly slopes with 95% confidence intervals."
          >
            <div className="space-y-4">
              <PeriodComparisonCards comparison={longitudinal?.periodComparison} />
              <div>
                <p className="mb-2 text-[9.5px] font-semibold uppercase tracking-[0.1em] text-faint">
                  Theil-Sen monthly slopes
                </p>
                <SlopesList slopes={longitudinal?.slopes ?? []} />
              </div>
            </div>
          </SectionCard>

          <div className="grid gap-4 xl:grid-cols-[1.35fr_0.65fr]">
            <SectionCard
              eyebrow="Cohorts & seasonality"
              title="Monthly cohorts"
              subtitle="Coverage-aware monthly averages across recovery, sleep, load and sessions."
            >
              <MonthlyCohortsTable rows={longitudinal?.monthlyCohorts ?? []} />
            </SectionCard>
            <SectionCard
              eyebrow="Annual rhythm"
              title="Seasonality decomposition"
              subtitle="A 12-month harmonic fit only appears once a full year of data exists."
            >
              <SeasonalityCard seasonality={longitudinal?.seasonality} />
            </SectionCard>
          </div>

          <SectionCard
            eyebrow="Training load"
            title="ACWR balance"
            subtitle="Acute 7-day vs chronic 28-day strain · ratio zones inside the same provenance regime."
            right={<TrendingUp size={13} className="text-orange" />}
          >
            <AcwrPanel data={data.acwr} />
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
/* Annotations & N-of-1 experiments                                    */
/* ------------------------------------------------------------------ */

const ANNOTATION_CATEGORIES = ['experiment', 'milestone', 'travel', 'illness', 'training', 'note'] as const;

const ANNOTATION_CATEGORY_COLORS: Record<string, string> = {
  experiment: COLORS.cyan,
  milestone: COLORS.violet,
  travel: COLORS.sky,
  illness: COLORS.rose,
  training: COLORS.orange,
  note: COLORS.emerald,
};

function annotationCategoryColor(category: string): string {
  return ANNOTATION_CATEGORY_COLORS[category] ?? '#98A2B3';
}

const IMPACT_METRIC_ORDER = ['readiness', 'rmssd', 'ln_rmssd', 'rhr', 'tst_min', 'strain', 'efficiency', 'midsleep_sec'];

function impactMetricSort(a: MetricImpact, b: MetricImpact): number {
  const ai = IMPACT_METRIC_ORDER.indexOf(a.metric);
  const bi = IMPACT_METRIC_ORDER.indexOf(b.metric);
  const av = ai === -1 ? IMPACT_METRIC_ORDER.length : ai;
  const bv = bi === -1 ? IMPACT_METRIC_ORDER.length : bi;
  return av - bv || a.metric.localeCompare(b.metric);
}

function verdictColor(verdict: string): string {
  const v = verdict.toLowerCase();
  if (v.includes('improvement')) return COLORS.emerald;
  if (v.includes('seam')) return COLORS.amber;
  if (v.includes('not enough')) return '#6B7488';
  if (v.includes('meaningful change')) return COLORS.amber;
  return COLORS.cyan;
}

function AnnotationImpactPanel({ id }: { id: string }) {
  const query = useAnnotationImpact(id);
  if (query.isLoading && !query.data) {
    return (
      <div className="mt-3 space-y-2 rounded-xl border border-line bg-[#0A0D13] p-3">
        <Skeleton className="h-4 w-1/3" />
        <Skeleton className="h-3 w-full" />
        <Skeleton className="h-20 w-full rounded-lg" />
      </div>
    );
  }
  if (query.isError) {
    return (
      <div className="mt-3">
        <ErrorState title="Could not analyze impact" error={query.error} onRetry={() => void query.refetch()} />
      </div>
    );
  }
  const impact: AnnotationImpact | undefined = query.data;
  if (!impact) return null;
  const metrics = Object.values(impact.metrics ?? {}).sort(impactMetricSort);
  const vColor = verdictColor(impact.verdict ?? '');
  return (
    <div className="mt-3 rounded-xl border border-line bg-[#0A0D13] p-3.5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-[9px] font-semibold uppercase tracking-[0.1em] text-faint">N-of-1 evaluation</p>
          <p className="mt-0.5 text-[14px] font-semibold leading-snug text-ink">{impact.verdict || 'Evaluation ready'}</p>
        </div>
        <Pill color={vColor}>{impact.category ? titleCase(impact.category) : 'Annotation'}</Pill>
      </div>
      <p className="mt-1.5 text-[11.5px] leading-relaxed text-dim">{impact.summary}</p>

      {impact.regimeCrossed ? (
        <div
          role="alert"
          className="mt-2.5 flex items-start gap-2 rounded-lg border border-amber/30 bg-amber/[0.07] px-3 py-2 text-[10.5px] leading-relaxed text-amber"
        >
          <AlertTriangle size={12} className="mt-0.5 shrink-0" />
          <span>
            This evaluation crosses a sensor/provenance regime seam. Before/after differences may reflect a device or
            algorithm change rather than the annotation itself — interpret cautiously.
          </span>
        </div>
      ) : null}

      <div className="mt-2.5 flex flex-wrap gap-x-3 gap-y-1 font-mono text-[9.5px] text-faint">
        <span>washout {impact.washoutDays}d</span>
        <span>
          before {impact.beforeFrom} → {impact.beforeTo} (n={impact.beforeN})
        </span>
        <span>
          after {impact.afterFrom} → {impact.afterTo} (n={impact.afterN})
        </span>
        <span>
          samples {impact.beforeN} / {impact.afterN}
        </span>
      </div>

      {metrics.length ? (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[760px] border-collapse text-[10px]">
            <thead>
              <tr className="border-b border-line text-left text-[8px] uppercase tracking-[0.07em] text-faint">
                <th className="py-1.5 pr-2 font-medium">Metric</th>
                <th className="px-2 py-1.5 text-right font-medium">Before (n)</th>
                <th className="px-2 py-1.5 text-right font-medium">After (n)</th>
                <th className="px-2 py-1.5 text-right font-medium">Δ</th>
                <th className="px-2 py-1.5 text-right font-medium">Δ%</th>
                <th className="px-2 py-1.5 text-right font-medium">Hedges g</th>
                <th className="px-2 py-1.5 text-right font-medium">Δ/SWC</th>
                <th className="py-1.5 pl-2 text-right font-medium">95% CI</th>
              </tr>
            </thead>
            <tbody>
              {metrics.map((m) => {
                const digits = metricDigits(m.metric);
                const unit = metricUnit(m.metric);
                const ciAvailable = m.ciLow !== null && m.ciHigh !== null;
                return (
                  <tr key={m.metric} className="border-b border-line/50 last:border-b-0">
                    <td className="whitespace-nowrap py-1.5 pr-2 text-[10.5px] text-dim">
                      {metricLabel(m.metric)}{' '}
                      <span className="font-mono text-[8.5px] text-faint">{m.metric}</span>
                    </td>
                    <td className="tnum px-2 py-1.5 text-right font-mono text-muted">
                      {fmtWithUnit(m.beforeMean, digits, unit)}{' '}
                      <span className="text-faint">(n={m.beforeN})</span>
                    </td>
                    <td className="tnum px-2 py-1.5 text-right font-mono text-muted">
                      {fmtWithUnit(m.afterMean, digits, unit)}{' '}
                      <span className="text-faint">(n={m.afterN})</span>
                    </td>
                    <td className="tnum px-2 py-1.5 text-right font-mono text-dim">
                      {fmtSigned(m.delta, digits, unit)}
                    </td>
                    <td className="tnum px-2 py-1.5 text-right font-mono text-muted">
                      {m.deltaPct !== null ? fmtSigned(m.deltaPct, 1, '%') : DASH}
                    </td>
                    <td className="tnum px-2 py-1.5 text-right font-mono text-muted">{fmtNumber(m.hedgesG, 2)}</td>
                    <td className="tnum px-2 py-1.5 text-right font-mono text-muted">{fmtNumber(m.deltaSwc, 2)}</td>
                    <td className="tnum py-1.5 pl-2 text-right font-mono text-[9.5px] text-muted">
                      {ciAvailable
                        ? `[${fmtSigned(m.ciLow, digits, unit)}, ${fmtSigned(m.ciHigh, digits, unit)}]`
                        : DASH}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="mt-1.5 text-[9px] leading-relaxed text-faint">
            95% CI uses an autocorrelation-aware (Newey-West) standard error for the before/after difference. Hedges g
            and Δ/SWC compare change against personal day-to-day noise. This is a personal experiment summary, not
            medical advice.
          </p>
        </div>
      ) : (
        <p className="mt-3 text-[10.5px] text-muted">No metrics had paired before/after observations.</p>
      )}
    </div>
  );
}

function ExperimentsPanel() {
  const annotationsQuery = useAnnotations();
  const create = useCreateAnnotation();
  const update = useUpdateAnnotation();
  const del = useDeleteAnnotation();
  const toast = useToast();

  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);

  const [date, setDate] = useState(todayIso());
  const [endDate, setEndDate] = useState('');
  const [category, setCategory] = useState<string>('experiment');
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [tags, setTags] = useState('');

  const annotations = annotationsQuery.data?.annotations ?? [];
  const filtered = useMemo(() => {
    const list = annotations.filter((a) => categoryFilter === 'all' || a.category === categoryFilter);
    return [...list].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
  }, [annotations, categoryFilter]);

  const resetForm = () => {
    setDate(todayIso());
    setEndDate('');
    setCategory('experiment');
    setTitle('');
    setNotes('');
    setTags('');
    setEditingId(null);
  };

  const beginEdit = (a: Annotation) => {
    setEditingId(a.id);
    setDate(a.date);
    setEndDate(a.endDate ?? '');
    setCategory(a.category || 'note');
    setTitle(a.title);
    setNotes(a.notes ?? '');
    setTags((a.tags ?? []).join(', '));
    setSelectedId(null);
  };

  const submit = () => {
    const cleanTitle = title.trim();
    if (!date) {
      toast.push({ title: 'Date required', message: 'Choose a YYYY-MM-DD start date.', tone: 'error' });
      return;
    }
    if (!cleanTitle) {
      toast.push({ title: 'Title required', message: 'Give this annotation a short plain-English title.', tone: 'error' });
      return;
    }
    if (endDate && endDate < date) {
      toast.push({ title: 'End date must follow start', message: 'The optional end date must be on or after the start date.', tone: 'error' });
      return;
    }
    const input: AnnotationInput = {
      date,
      endDate: endDate || undefined,
      category: category || 'note',
      title: cleanTitle,
      notes: notes.trim(),
      tags: tags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean),
    };
    if (editingId) {
      update.mutate(
        { id: editingId, input },
        {
          onSuccess: () => {
            toast.push({ title: 'Annotation updated', message: cleanTitle, tone: 'success' });
            resetForm();
          },
          onError: (e) => toast.push({ title: 'Could not update annotation', message: (e as Error).message, tone: 'error' }),
        },
      );
      return;
    }
    create.mutate(input, {
      onSuccess: () => {
        toast.push({ title: 'Annotation added', message: cleanTitle, tone: 'success' });
        resetForm();
      },
      onError: (e) => toast.push({ title: 'Could not add annotation', message: (e as Error).message, tone: 'error' }),
    });
  };

  const remove = (a: Annotation) => {
    del.mutate(a.id, {
      onSuccess: () => {
        if (selectedId === a.id) setSelectedId(null);
        if (editingId === a.id) resetForm();
        toast.push({ title: 'Annotation deleted', message: a.title, tone: 'info' });
      },
      onError: (e) => toast.push({ title: 'Could not delete annotation', message: (e as Error).message, tone: 'error' }),
    });
  };

  const pending = create.isPending || update.isPending;

  return (
    <div className="space-y-4">
      <div className="surface flex flex-col gap-2.5 border-cyan/20 bg-cyan/[0.02] p-4 sm:flex-row sm:items-center">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-cyan/25 bg-cyan/10 text-cyan">
          <Target size={16} />
        </span>
        <div className="flex-1">
          <p className="text-[12px] font-medium text-ink">N-of-1 experiments, milestones and notes.</p>
          <p className="mt-0.5 text-[11px] leading-relaxed text-muted">
            Mark a date or date range — travel, illness, a training block, supplement experiment or milestone — then
            compare the days before and after using same-regime, autocorrelation-aware statistics.
          </p>
        </div>
        <Pill color="#22D3EE">LOCAL · META.SQLITE</Pill>
      </div>

      <section className="surface overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
          <div>
            <p className="label">{editingId ? 'Edit annotation' : 'New annotation'}</p>
            <h2 className="mt-0.5 text-[13px] font-semibold text-ink">
              {editingId ? 'Update this entry' : 'Create an experiment, milestone or note'}
            </h2>
          </div>
          {editingId ? (
            <Pill color={COLORS.amber}>
              <Pencil size={10} /> EDITING
            </Pill>
          ) : (
            <Pill color={COLORS.emerald}>
              <Plus size={10} /> ADD ENTRY
            </Pill>
          )}
        </div>
        <form
          className="space-y-3 p-4"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <label className="block">
              <span className="mb-1 block text-[10px] font-medium uppercase tracking-[0.08em] text-faint">Date</span>
              <input
                type="date"
                className="field font-mono text-[12px]"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                required
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-[10px] font-medium uppercase tracking-[0.08em] text-faint">
                End date <span className="normal-case tracking-normal text-faint">(optional)</span>
              </span>
              <input
                type="date"
                className="field font-mono text-[12px]"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-[10px] font-medium uppercase tracking-[0.08em] text-faint">Category</span>
              <select className="field text-[12px]" value={category} onChange={(e) => setCategory(e.target.value)}>
                {ANNOTATION_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {titleCase(c)}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="mb-1 block text-[10px] font-medium uppercase tracking-[0.08em] text-faint">Tags</span>
              <input
                className="field text-[12px]"
                value={tags}
                onChange={(e) => setTags(e.target.value)}
                placeholder="caffeine, sleep, travel"
              />
            </label>
          </div>
          <label className="block">
            <span className="mb-1 block text-[10px] font-medium uppercase tracking-[0.08em] text-faint">Title</span>
            <input
              className="field text-[12px]"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Three-week alcohol-free experiment"
              required
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-[10px] font-medium uppercase tracking-[0.08em] text-faint">Notes</span>
            <textarea
              className="field min-h-[72px] resize-y text-[12px]"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="What changed, what you expect, and anything else that might confound the comparison."
            />
          </label>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[9.5px] leading-relaxed text-faint">
              Tags are comma-separated. Impact analysis automatically respects provenance regimes and requires enough
              days in both before and after windows.
            </p>
            <div className="flex items-center gap-2">
              {editingId ? (
                <Button type="button" variant="ghost" size="sm" onClick={resetForm} icon={<X size={12} />}>
                  Cancel edit
                </Button>
              ) : null}
              <Button
                type="submit"
                variant="primary"
                size="sm"
                loading={pending}
                icon={editingId ? <Pencil size={12} /> : <Plus size={12} />}
              >
                {editingId ? 'Save changes' : 'Add annotation'}
              </Button>
            </div>
          </div>
        </form>
      </section>

      <section>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Brain size={13} className="text-cyan" />
            <h2 className="text-[13px] font-semibold text-ink">Experiments & notes</h2>
            <span className="rounded border border-line bg-raised px-1.5 py-px font-mono text-[9px] text-faint">
              {annotations.length}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1">
            {['all', ...ANNOTATION_CATEGORIES].map((c) => {
              const active = categoryFilter === c;
              const color = c === 'all' ? COLORS.emerald : annotationCategoryColor(c);
              return (
                <button
                  key={c}
                  type="button"
                  onClick={() => setCategoryFilter(c)}
                  className="rounded-full border px-2.5 py-[3px] text-[10px] font-medium transition-colors"
                  style={
                    active
                      ? { borderColor: `${color}66`, background: `${color}18`, color }
                      : { borderColor: 'var(--color-line)', color: 'var(--color-muted)' }
                  }
                >
                  {c === 'all' ? 'All' : titleCase(c)}
                </button>
              );
            })}
          </div>
        </div>

        {annotationsQuery.isLoading ? (
          <div className="space-y-2">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-[92px] rounded-xl" />
            ))}
          </div>
        ) : annotationsQuery.isError ? (
          <ErrorState
            title="Could not load annotations"
            error={annotationsQuery.error}
            onRetry={() => void annotationsQuery.refetch()}
          />
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={<Target size={18} />}
            title={annotations.length === 0 ? 'No annotations or experiments yet' : 'No entries in this category'}
            description="Add a milestone, experiment, travel note, illness or training block above to compare before/after biometrics."
          />
        ) : (
          <div className="space-y-2.5">
            {filtered.map((a) => {
              const color = annotationCategoryColor(a.category);
              const isSelected = selectedId === a.id;
              return (
                <div
                  key={a.id}
                  className={`rounded-xl border bg-surface p-3.5 transition-colors ${
                    isSelected ? 'border-cyan/40' : 'border-line'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Pill color={color}>{titleCase(a.category)}</Pill>
                        <span className="font-mono text-[9.5px] text-faint">
                          {a.date}
                          {a.endDate ? ` → ${a.endDate}` : ''}
                        </span>
                        {(a.tags ?? []).map((t) => (
                          <span key={t} className="rounded-full border border-line bg-raised px-2 py-[2px] font-mono text-[8.5px] text-muted">
                            #{t}
                          </span>
                        ))}
                      </div>
                      <p className="mt-1.5 text-[13px] font-medium leading-snug text-ink">{a.title}</p>
                      {a.notes ? <p className="mt-1 text-[11.5px] leading-relaxed text-muted">{a.notes}</p> : null}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant={isSelected ? 'primary' : 'secondary'}
                        onClick={() => setSelectedId((prev) => (prev === a.id ? null : a.id))}
                        icon={<Target size={12} />}
                      >
                        {isSelected ? 'Hide Impact' : 'Analyze Impact'}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => beginEdit(a)}
                        icon={<Pencil size={12} />}
                      >
                        Edit
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="danger"
                        onClick={() => remove(a)}
                        disabled={del.isPending}
                        icon={<Trash2 size={12} />}
                      >
                        Delete
                      </Button>
                    </div>
                  </div>
                  {isSelected ? <AnnotationImpactPanel id={a.id} /> : null}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* AI Analyst & zero-BYOK briefs                                       */
/* ------------------------------------------------------------------ */

const AI_PRESETS: { id: AiPreset; title: string; blurb: string; icon: LucideIcon }[] = [
  {
    id: 'quarterly_review',
    title: 'Quarterly Review',
    blurb: 'A multi-month synthesis of recovery, sleep, load, provenance and experiments.',
    icon: Target,
  },
  {
    id: 'executive',
    title: 'Executive Health Brief',
    blurb: 'A concise recovery, sleep and load summary written for a busy human.',
    icon: Sparkles,
  },
  {
    id: 'sleep_circadian',
    title: 'Sleep & Circadian Rhythm',
    blurb: 'Sleep regularity, body-clock timing, social jetlag and consistency.',
    icon: Moon,
  },
  {
    id: 'training_load',
    title: 'Training Load & Overreaching Audit',
    blurb: 'ACWR, monotony, strain distribution and early overreaching signals.',
    icon: TrendingUp,
  },
  {
    id: 'sleep_recovery',
    title: 'Sleep & Recovery Deep Dive',
    blurb: 'Architecture, debt, consistency and how they track readiness.',
    icon: Waves,
  },
  {
    id: 'anomaly_audit',
    title: 'Anomaly Investigation',
    blurb: 'Interrogate persistence-gated flagged days and the biometrics behind them.',
    icon: AlertTriangle,
  },
  {
    id: 'seasonality_drift',
    title: 'Seasonality & Drift',
    blurb: 'Annual rhythm, monthly shifts and robust longitudinal slopes.',
    icon: Waves,
  },
  {
    id: 'experiment_review',
    title: 'Experiment Review',
    blurb: 'Review your N-of-1 annotations, before/after changes and next tests.',
    icon: Cpu,
  },
  {
    id: 'custom',
    title: 'Custom Question',
    blurb: 'Ask a specific question grounded only in your deterministic dossier.',
    icon: Brain,
  },
];

const PRESET_TITLE: Record<string, string> = Object.fromEntries(AI_PRESETS.map((p) => [p.id, p.title]));

function presetTitle(preset: string | undefined): string {
  if (!preset) return 'Health Brief';
  return PRESET_TITLE[preset] ?? titleCase(preset);
}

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
  return presetTitle(report.preset);
}

function reportProviderBadge(report: AiReport): { label: string; color: string } {
  const provider = (report.provider ?? '').trim();
  if (!provider || provider.toLowerCase() === 'offline') {
    return { label: 'Offline', color: COLORS.emerald };
  }
  const model = report.model?.trim();
  return { label: model ? `${provider}/${model}` : provider, color: COLORS.violet };
}

function downloadReportMarkdown(report: AiReport): string {
  const filename = `openstrap-report-${String(report.id).replace(/[^a-zA-Z0-9._-]/g, '-')}.md`;
  downloadText(filename, reportContent(report), 'text/markdown;charset=utf-8');
  return filename;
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
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
      >
        <div className="flex items-center gap-2.5">
          <span className="grid h-8 w-8 place-items-center rounded-lg border border-line bg-raised text-violet">
            <KeyRound size={14} />
          </span>
          <div>
            <p className="text-[12px] font-medium text-ink">Connect Optional BYOK API / Ollama</p>
            <p className="text-[10.5px] leading-relaxed text-muted">
              {config?.configured
                ? `${providerDefaults(config.provider).label} · ${config.model ?? 'model'} — optional automated calls`
                : 'Not configured — offline briefs and copyable dossiers work with zero API keys.'}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Pill color={config?.configured ? COLORS.emerald : '#6B7488'}>
            {config?.hasApiKey ? 'KEY PRESENT' : config?.configured ? 'CONFIGURED' : 'NO KEY'}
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
            <div className="flex flex-wrap items-center gap-2">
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
              <Pill color={testResult.ok ? COLORS.emerald : COLORS.rose}>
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

function ReportViewer({
  report,
  loading,
  onDelete,
  deleting = false,
}: {
  report: AiReport | null;
  loading: boolean;
  onDelete?: (id: string) => void;
  deleting?: boolean;
}) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);

  if (loading) {
    return (
      <section className="surface p-5">
        <div className="mb-3 flex items-center gap-2">
          <Sparkles size={14} className="text-violet" />
          <span className="text-[12px] font-medium text-ink">Building your brief locally…</span>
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
        title="No report selected yet"
        description="Generate an offline brief or copy the dossier to use with your favourite AI chat. Saved reports appear in the history panel."
      />
    );
  }

  const content = reportContent(report);
  const stamp = reportTimestamp(report);
  const badge = reportProviderBadge(report);

  const copyMarkdown = async () => {
    try {
      await copyText(content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
      toast.push({ title: 'Markdown copied', message: 'Report copied to the clipboard.', tone: 'success' });
    } catch (e) {
      toast.push({ title: 'Copy failed', message: (e as Error).message, tone: 'error' });
    }
  };

  const downloadMarkdown = () => {
    const filename = downloadReportMarkdown(report);
    toast.push({ title: 'Markdown downloaded', message: filename, tone: 'success' });
  };

  return (
    <section className="surface overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-3.5">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[14px] font-semibold text-ink">{reportTitle(report)}</h2>
            <Pill color={badge.color}>{badge.label}</Pill>
            <Pill color="#A78BFA">{report.preset ? titleCase(report.preset) : 'Custom'}</Pill>
          </div>
          <p className="mt-0.5 font-mono text-[9.5px] text-faint">
            {report.windowDays ?? '—'}d window · {stamp ? fmtRelative(stamp) : DASH} · snapshot {report.snapshotId || DASH}
          </p>
          {report.question ? (
            <p className="mt-1 text-[10.5px] italic leading-relaxed text-muted">Question: “{report.question}”</p>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Pill color={badge.color === COLORS.emerald ? COLORS.emerald : COLORS.violet}>
            {badge.label === 'Offline' ? 'DETERMINISTIC · OFFLINE' : 'AI-GENERATED · VERIFY'}
          </Pill>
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
            Download .md
          </Button>
          {onDelete ? (
            <Button
              variant="danger"
              size="sm"
              onClick={() => onDelete(report.id)}
              loading={deleting}
              icon={<Trash2 size={12} />}
            >
              Delete
            </Button>
          ) : null}
        </div>
      </div>
      <div className="px-5 py-5">
        <MarkdownReport markdown={content} />
      </div>
    </section>
  );
}

function BriefsPanel() {
  const configQuery = useAiConfig();
  const reportsQuery = useAiReports();
  const analyze = useAnalyzeAi();
  const del = useDeleteAiReport();
  const toast = useToast();

  const [preset, setPreset] = useState<AiPreset>('executive');
  const [windowKey, setWindowKey] = useState<WindowKey>('90');
  const [question, setQuestion] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [freshReport, setFreshReport] = useState<AiReport | null>(null);
  const [activeAction, setActiveAction] = useState<'offline' | 'byok' | null>(null);
  const [dossierCopied, setDossierCopied] = useState(false);

  const config = configQuery.data;
  const trimmedQuestion = question.trim();

  const dossierQuery = useAiDossier({
    preset,
    window: windowKey,
    question: trimmedQuestion || undefined,
  });

  const reports = useMemo(
    () => {
      const list = [...(reportsQuery.data?.reports ?? [])];
      if (freshReport && !list.some((r) => r.id === freshReport.id)) list.unshift(freshReport);
      return list.sort((a, b) => reportTimeMs(b) - reportTimeMs(a));
    },
    [reportsQuery.data, freshReport],
  );

  const active = useMemo(() => {
    if (selectedId) {
      const found = reports.find((r) => r.id === selectedId);
      if (found) return found;
      if (freshReport?.id === selectedId) return freshReport;
      if (analyze.data?.id === selectedId) return analyze.data;
    }
    return reports[0] ?? freshReport ?? analyze.data ?? null;
  }, [selectedId, reports, freshReport, analyze.data]);

  const validateQuestion = (): string | null => {
    if (preset === 'custom' && !trimmedQuestion) {
      toast.push({
        title: 'Custom preset needs a question',
        message: 'Type a question in the optional question box, or choose another preset.',
        tone: 'error',
      });
      return 'A custom question is required for the Custom preset.';
    }
    return null;
  };

  const run = (mode: 'offline' | 'byok') => {
    if (mode === 'byok' && !config?.configured) {
      toast.push({
        title: 'Optional BYOK is not configured',
        message: 'Offline briefs and copyable dossiers work with no API key. Expand the optional BYOK panel to connect one.',
        tone: 'info',
      });
      return;
    }
    if (validateQuestion()) return;
    setActiveAction(mode);
    analyze.mutate(
      {
        mode,
        window: windowKey,
        preset,
        question: trimmedQuestion,
      },
      {
        onSuccess: (report) => {
          setActiveAction(null);
          setFreshReport(report);
          setSelectedId(report.id);
          toast.push({
            title: mode === 'offline' ? 'Offline brief ready' : 'Analysis complete',
            message: `${presetTitle(preset)} · ${windowLabel(windowKey)}${mode === 'offline' ? ' · saved locally' : ''}`,
            tone: 'success',
          });
        },
        onError: (e) => {
          setActiveAction(null);
          toast.push({
            title: mode === 'offline' ? 'Offline brief failed' : 'Analysis failed',
            message: (e as Error).message,
            tone: 'error',
          });
        },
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

  const ensureDossier = async (): Promise<PromptBundleResponse | null> => {
    if (dossierQuery.data) return dossierQuery.data;
    const res = await dossierQuery.refetch();
    if (res.error) throw res.error instanceof Error ? res.error : new Error('Could not build dossier');
    if (!res.data) throw new Error('Dossier response was empty');
    return res.data;
  };

  const copyDossier = async () => {
    try {
      const data = await ensureDossier();
      if (!data) throw new Error('Dossier is unavailable');
      await copyText(data.promptMarkdown);
      setDossierCopied(true);
      window.setTimeout(() => setDossierCopied(false), 1800);
      toast.push({
        title: 'Prompt + dossier copied',
        message: 'Paste it into ChatGPT, Claude, Gemini or any other chat.',
        tone: 'success',
      });
    } catch (e) {
      toast.push({ title: 'Could not copy dossier', message: (e as Error).message, tone: 'error' });
    }
  };

  const downloadDossier = async (format: 'md' | 'json') => {
    try {
      const data = await ensureDossier();
      if (!data) throw new Error('Dossier is unavailable');
      const stamp = `${preset}-${windowKey}`;
      if (format === 'md') {
        downloadText(`openstrap-prompt-${stamp}.md`, data.promptMarkdown, 'text/markdown;charset=utf-8');
      } else {
        const payload = {
          preset,
          window: windowKey,
          question: trimmedQuestion || undefined,
          exportedAt: new Date().toISOString(),
          promptMarkdown: data.promptMarkdown,
          summaryStats: data.summaryStats,
          dossier: data.dossier,
        };
        downloadText(`openstrap-dossier-${stamp}.json`, JSON.stringify(payload, null, 2), 'application/json;charset=utf-8');
      }
      toast.push({
        title: `Dossier .${format} downloaded`,
        message: `Prompt + longitudinal dossier (${presetTitle(preset)})`,
        tone: 'success',
      });
    } catch (e) {
      toast.push({ title: 'Could not download dossier', message: (e as Error).message, tone: 'error' });
    }
  };

  const downloadReport = (report: AiReport) => {
    const filename = downloadReportMarkdown(report);
    toast.push({ title: 'Markdown downloaded', message: filename, tone: 'success' });
  };

  const dossierData = dossierQuery.data;
  const dossierCounts = dossierData?.dossier
    ? [
        `${dossierData.dossier.recentDays.length} recent days`,
        `${dossierData.dossier.regimes.length} regimes`,
        `${dossierData.dossier.allSeams.length} seams`,
        `${dossierData.dossier.monthlyCohorts.length} monthly cohorts`,
        `${dossierData.dossier.weeklyCohorts.length} weekly cohorts`,
        `${dossierData.dossier.annotations.length} annotations`,
      ]
    : [];

  const providerLabel = config?.configured
    ? `${providerDefaults(config.provider).label} · ${config.model ?? 'model'}`
    : 'Not configured';

  return (
    <div className="space-y-4">
      {/* Zero-BYOK banner */}
      <div className="surface flex flex-col gap-2.5 border-emerald/20 bg-emerald/[0.03] p-4 sm:flex-row sm:items-center">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-emerald/25 bg-emerald/10 text-emerald">
          <ShieldCheck size={16} />
        </span>
        <div className="flex-1">
          <p className="text-[12px] font-medium text-ink">Zero-BYOK first: offline briefs and copyable dossiers work with no AI key.</p>
          <p className="mt-0.5 text-[11px] leading-relaxed text-muted">
            Deterministic analysis runs entirely on this machine. A BYOK provider is optional and only ever receives the
            aggregated dossier — never raw 1 Hz samples, never your database file.
          </p>
        </div>
        <Pill color="#10B981">NO API KEY NEEDED</Pill>
      </div>

      {/* Three crystal-clear actions */}
      <section className="grid gap-3 lg:grid-cols-3" aria-label="Brief actions">
        <div className="surface flex flex-col p-4">
          <div className="flex items-center gap-2">
            <span className="grid h-8 w-8 place-items-center rounded-lg border border-emerald/25 bg-emerald/10 text-emerald">
              <Cpu size={15} />
            </span>
            <div>
              <p className="text-[12px] font-semibold text-ink">Generate Offline Brief</p>
              <p className="text-[10px] text-emerald">No AI Needed — Free &amp; Instant</p>
            </div>
          </div>
          <p className="mt-2 flex-1 text-[10.5px] leading-relaxed text-muted">
            Plain-English Markdown computed deterministically from your data, saved directly to report history. Works
            with zero API keys and zero network calls.
          </p>
          <Button
            variant="primary"
            size="sm"
            className="mt-3 w-full"
            onClick={() => run('offline')}
            loading={activeAction === 'offline' && analyze.isPending}
            icon={<Play size={12} />}
          >
            Generate Offline Brief (No AI Needed — Free &amp; Instant)
          </Button>
          <p className="mt-1.5 font-mono text-[8.5px] text-faint">
            {presetTitle(preset)} · {windowLabel(windowKey)}
          </p>
        </div>

        <div className="surface flex flex-col p-4">
          <div className="flex items-center gap-2">
            <span className="grid h-8 w-8 place-items-center rounded-lg border border-cyan/25 bg-cyan/10 text-cyan">
              <Copy size={15} />
            </span>
            <div>
              <p className="text-[12px] font-semibold text-ink">Copy Prompt + Longitudinal Dossier</p>
              <p className="text-[10px] text-cyan">for ChatGPT / Claude / Gemini Web</p>
            </div>
          </div>
          <div className="mt-2">
            <Pill color={COLORS.cyan} className="max-w-full !whitespace-normal !leading-relaxed text-left">
              Includes weekly/monthly cohorts, seams, autonomic &amp; sleep regularity stats — zero raw 1 Hz samples
            </Pill>
          </div>
          <p className="mt-2 flex-1 text-[10.5px] leading-relaxed text-muted">
            No provider configured? Start here. Copy the ready-to-paste Markdown prompt plus grounded JSON dossier into
            any chat, or download it for later.
          </p>
          <div className="mt-3 flex flex-wrap gap-1.5">
            <Button
              variant="primary"
              size="sm"
              onClick={() => void copyDossier()}
              loading={dossierQuery.isFetching && !dossierData}
              icon={dossierCopied ? <CheckCircle2 size={12} /> : <Copy size={12} />}
            >
              {dossierCopied ? 'Copied Prompt + Dossier' : 'Copy Prompt + Dossier'}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void downloadDossier('md')}
              icon={<Download size={12} />}
            >
              Download .md
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void downloadDossier('json')}
              icon={<Download size={12} />}
            >
              Download .json
            </Button>
          </div>
          {dossierQuery.isError ? (
            <p className="mt-2 rounded-lg border border-rose/25 bg-rose/[0.05] px-2.5 py-1.5 text-[9.5px] leading-relaxed text-rose">
              Could not prepare dossier: {dossierQuery.error instanceof Error ? dossierQuery.error.message : 'unknown error'}
            </p>
          ) : null}
          <details className="mt-2.5 rounded-lg border border-line bg-[#0A0D13] px-2.5 py-2">
            <summary className="cursor-pointer text-[10px] font-medium text-dim hover:text-ink">
              Preview prompt + dossier
            </summary>
            {dossierQuery.isLoading && !dossierData ? (
              <p className="mt-2 text-[10px] text-muted">Preparing deterministic dossier…</p>
            ) : dossierData ? (
              <>
                <div className="mt-2 flex flex-wrap gap-1">
                  {dossierCounts.map((c) => (
                    <span key={c} className="rounded-full border border-line bg-raised px-2 py-[2px] font-mono text-[8.5px] text-muted">
                      {c}
                    </span>
                  ))}
                </div>
                <pre className="mt-2 max-h-[220px] overflow-auto whitespace-pre-wrap break-words font-mono text-[9px] leading-relaxed text-muted">
                  {dossierData.promptMarkdown}
                </pre>
              </>
            ) : (
              <p className="mt-2 text-[10px] text-muted">Dossier not loaded yet.</p>
            )}
          </details>
        </div>

        <div className="surface flex flex-col p-4">
          <div className="flex items-center gap-2">
            <span className="grid h-8 w-8 place-items-center rounded-lg border border-violet/25 bg-violet/10 text-violet">
              <Sparkles size={15} />
            </span>
            <div>
              <p className="text-[12px] font-semibold text-ink">Generate with BYOK AI</p>
              <p className="text-[10px] text-violet">Optional — bring your own key or local Ollama</p>
            </div>
          </div>
          <div className="mt-2">
            <Pill color={config?.configured ? COLORS.emerald : '#6B7488'}>{providerLabel}</Pill>
          </div>
          <p className="mt-2 flex-1 text-[10.5px] leading-relaxed text-muted">
            {config?.configured
              ? 'Uses your configured provider to narrate the deterministic dossier. Only aggregated summaries are sent.'
              : 'Offline brief and copyable dossier already work without this. Connect a provider below only if you want automated API calls.'}
          </p>
          <Button
            variant="secondary"
            size="sm"
            className="mt-3 w-full"
            onClick={() => run('byok')}
            loading={activeAction === 'byok' && analyze.isPending}
            disabled={!config?.configured}
            title={
              config?.configured
                ? 'Run analysis through your configured provider'
                : 'Optional: expand “Connect Optional BYOK API / Ollama” below to enable'
            }
            icon={<Sparkles size={12} />}
          >
            Generate with BYOK AI
          </Button>
          <p className="mt-1.5 text-[8.5px] leading-relaxed text-faint">
            {config?.configured
              ? 'Provider configured — automated calls enabled.'
              : 'Disabled until you explicitly connect a provider.'}
          </p>
        </div>
      </section>

      <ConfigCard config={config} configError={configQuery.error} />

      {/* Brief settings */}
      <section className="surface p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="label">Brief settings</p>
            <h2 className="mt-0.5 text-[13px] font-semibold text-ink">Choose a focus, window and optional question</h2>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[9.5px] uppercase tracking-[0.08em] text-faint">Window</span>
            <Segmented size="sm" value={windowKey} onChange={setWindowKey} options={WINDOW_OPTIONS} />
          </div>
        </div>

        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {AI_PRESETS.map((p) => {
            const Icon = p.icon;
            const activePreset = preset === p.id;
            return (
              <button
                key={p.id}
                type="button"
                aria-pressed={activePreset}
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
                  <span className="mt-0.5 block text-[10px] leading-relaxed text-muted">{p.blurb}</span>
                </span>
              </button>
            );
          })}
        </div>

        <div className="mt-3">
          <label className="mb-1 block text-[10px] font-medium uppercase tracking-[0.08em] text-faint">
            Optional custom question{' '}
            <span className="normal-case tracking-normal text-faint">
              · required only for the Custom preset
            </span>
          </label>
          <textarea
            className="field min-h-[72px] resize-y"
            placeholder="e.g. Why did my readiness drop every Monday in the last 90 days?"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
          />
        </div>
        <p className="mt-2 text-[9.5px] leading-relaxed text-faint">
          Selected: {presetTitle(preset)} · {windowLabel(windowKey)}. All three actions above use these settings.
        </p>
      </section>

      <div className="grid gap-4 xl:grid-cols-[1fr_330px]">
        <div className="min-w-0 space-y-4">
          <ReportViewer
            report={active}
            loading={analyze.isPending && activeAction !== null}
            onDelete={remove}
            deleting={del.isPending}
          />
        </div>

        {/* Saved reports history */}
        <aside className="space-y-2">
          <div className="flex items-center justify-between px-1">
            <div className="flex items-center gap-1.5">
              <Brain size={13} className="text-violet" />
              <h2 className="text-[12px] font-medium text-ink">Saved reports · history</h2>
            </div>
            <span className="rounded border border-line bg-raised px-1.5 py-px font-mono text-[9px] text-faint">
              {reports.length}
            </span>
          </div>
          {reportsQuery.isLoading ? (
            <div className="space-y-2">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-[92px] rounded-xl" />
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
            <p className="rounded-xl border border-dashed border-line px-3 py-6 text-center text-[10.5px] leading-relaxed text-muted">
              Reports you generate — offline or with BYOK AI — are stored locally and appear here.
            </p>
          ) : (
            <div className="space-y-1.5">
              {reports.map((r) => {
                const selected = r.id === active?.id;
                const badge = reportProviderBadge(r);
                const presetId = r.preset ?? 'custom';
                return (
                  <div
                    key={r.id}
                    className={`group rounded-xl border p-2.5 transition-colors ${
                      selected ? 'border-violet/40 bg-violet/[0.05]' : 'border-line bg-surface hover:border-line-strong'
                    }`}
                  >
                    <button type="button" onClick={() => setSelectedId(r.id)} className="block w-full text-left">
                      <p className="line-clamp-2 text-[11px] font-medium leading-snug text-ink">{reportTitle(r)}</p>
                      <p className="mt-1 font-mono text-[8.5px] text-faint">
                        {presetId} · {r.windowDays != null ? `${r.windowDays}d` : '—'} ·{' '}
                        {reportTimestamp(r) ? fmtRelative(reportTimestamp(r)) : DASH}
                      </p>
                    </button>
                    {r.question ? (
                      <p className="mt-1 line-clamp-2 text-[9.5px] italic leading-relaxed text-muted">“{r.question}”</p>
                    ) : null}
                    <p className="mt-1 truncate font-mono text-[8.5px] text-faint" title={r.snapshotId ?? undefined}>
                      snapshot: {r.snapshotId || DASH}
                    </p>
                    <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1.5">
                      <Pill color={badge.color} className="!text-[8.5px]">
                        {badge.label}
                      </Pill>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => downloadReport(r)}
                          className="ring-focus inline-flex items-center gap-1 rounded-md border border-line px-1.5 py-1 text-[8.5px] font-medium text-muted transition-colors hover:border-line-strong hover:text-ink"
                          aria-label={`Download ${reportTitle(r)} as Markdown`}
                          title="Download .md"
                        >
                          <Download size={10} /> Download .md
                        </button>
                        <button
                          type="button"
                          onClick={() => remove(r.id)}
                          disabled={del.isPending}
                          className="ring-focus rounded-md p-1.5 text-faint transition-colors hover:bg-rose/10 hover:text-rose disabled:opacity-30"
                          aria-label={`Delete report ${reportTitle(r)}`}
                          title="Delete report"
                        >
                          <Trash2 size={11} />
                        </button>
                      </div>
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

export function InsightsPage({ onSelectDay }: { onSelectDay?: (date: string) => void }) {
  const [tab, setTab] = useState<Tab>('signals');

  return (
    <div className="anim-in space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="label">Longitudinal Insights Studio</p>
          <h2 className="mt-1 text-[20px] font-semibold tracking-[-0.02em] text-ink">Signal, not speculation.</h2>
          <p className="mt-1 max-w-[680px] text-[12px] leading-relaxed text-muted">
            Deterministic longitudinal analysis runs entirely on your machine. Log N-of-1 experiments, generate
            zero-BYOK offline briefs, or copy a grounded dossier to your favourite AI chat. BYOK AI is optional.
          </p>
        </div>
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: 'signals', label: 'Longitudinal Signals' },
            { value: 'experiments', label: 'Experiments & Notes' },
            { value: 'briefs', label: 'Briefs & AI Analyst' },
          ]}
        />
      </div>

      {tab === 'signals' ? (
        <SignalsPanel onSelectDay={onSelectDay ?? (() => {})} />
      ) : tab === 'experiments' ? (
        <ExperimentsPanel />
      ) : (
        <BriefsPanel />
      )}
    </div>
  );
}
