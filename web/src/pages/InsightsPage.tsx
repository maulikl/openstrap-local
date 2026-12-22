import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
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
  RefreshCw,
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
import TrendPill from '../components/TrendPill';
import { InsightCardView } from '../components/InsightCard';
import { SourceBadge } from '../components/SourceBadge';
import { MarkdownReport } from '../components/MarkdownReport';
import {
  Button,
  EmptyState,
  ErrorState,
  MathDisclosure,
  Pill,
  SectionHeader,
  Segmented,
  Skeleton,
  StatusBadge,
  statusToneFromSeverity,
  type StatusTone,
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
import { COLORS, METRICS } from '../lib/metrics';
import {
  DASH,
  clamp,
  dayToSec,
  fmtClockSec,
  fmtCount,
  fmtDay,
  fmtDayShort,
  fmtDurationMin,
  fmtNumber,
  fmtPct,
  fmtRelative,
  fmtSigned,
  fmtSignedHoursMin,
  fmtSleepHours,
  prettyKey,
  titleCase,
} from '../lib/format';
import { computeTrendLine } from '../lib/trendline';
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
  Seasonality,
  SlopeResult,
  WeekdayRow,
  WorkoutImpact,
} from '../lib/types';

type Tab = 'signals' | 'experiments' | 'briefs';
export type InsightsTab = Tab;
type WindowKey = '30' | '90' | '365' | 'all';

/** Parse `?tab=signals|experiments|briefs` (with a few friendly aliases). */
export function parseInsightsTab(params?: URLSearchParams | null): Tab {
  const raw = (params?.get('tab') ?? '').trim().toLowerCase();
  switch (raw) {
    case 'experiments':
    case 'notes':
    case 'annotations':
      return 'experiments';
    case 'briefs':
    case 'ai':
    case 'offline':
    case 'reports':
      return 'briefs';
    case 'signals':
    case 'findings':
    case 'key-findings':
    default:
      return 'signals';
  }
}

const WINDOW_OPTIONS: { value: WindowKey; label: string }[] = [
  { value: '30', label: '30D' },
  { value: '90', label: '90D' },
  { value: '365', label: '365D' },
  { value: 'all', label: 'All' },
];

function windowLabel(key: WindowKey): string {
  return key === 'all' ? 'All-time' : `${key}d`;
}

const ZONE_META: Record<string, { tone: StatusTone; label: string; blurb: string }> = {
  optimal: {
    tone: 'good',
    label: 'Balanced',
    blurb: 'Acute load is well matched to your chronic base.',
  },
  building: {
    tone: 'watch',
    label: 'Building',
    blurb: 'Acute load is rising faster than the 28-day base.',
  },
  overreaching: {
    tone: 'attention',
    label: 'Straining',
    blurb: 'Acute 7-day strain is well above chronic tolerance.',
  },
  undertraining: {
    tone: 'watch',
    label: 'Below base',
    blurb: 'Acute load has dropped below your established base.',
  },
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
    case 'efficiency':
      return '%';
    default:
      return '';
  }
}

function fmtWithUnit(v: number | null | undefined, digits: number, unit = ''): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return DASH;
  return `${fmtNumber(v, digits)}${unit ? ` ${unit}` : ''}`;
}

function humanMetricLabel(key: string): string {
  switch (key) {
    case 'tst_min':
      return 'Sleep duration';
    case 'rmssd':
      return 'HRV (RMSSD)';
    case 'ln_rmssd':
      return 'HRV (lnRMSSD)';
    case 'efficiency':
      return 'Sleep efficiency';
    case 'midsleep_sec':
      return 'Midsleep time';
    default:
      return metricLabel(key);
  }
}

function humanMetricValue(key: string, v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return DASH;
  switch (key) {
    case 'tst_min':
      return fmtDurationMin(v);
    case 'midsleep_sec':
      return fmtClockSec(v);
    case 'readiness':
      return fmtNumber(v, 1);
    case 'rhr':
      return `${fmtNumber(v, 1)} bpm`;
    case 'rmssd':
      return `${fmtNumber(v, 1)} ms`;
    case 'ln_rmssd':
      return fmtNumber(v, 2);
    case 'efficiency':
      return fmtPct(v, 1);
    case 'resp_rate':
      return `${fmtNumber(v, 1)} br/min`;
    default:
      return fmtWithUnit(v, metricDigits(key), metricUnit(key));
  }
}

function humanSignedMetricDelta(key: string, v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return DASH;
  switch (key) {
    case 'tst_min':
      return fmtSignedHoursMin(v);
    case 'readiness':
      return fmtSigned(v, 1, 'pts');
    case 'rhr':
      return fmtSigned(v, 1, 'bpm');
    case 'rmssd':
      return fmtSigned(v, 1, 'ms');
    case 'efficiency':
      return fmtSigned(v, 1, '%');
    case 'ln_rmssd':
      return fmtSigned(v, 2);
    default:
      return fmtSigned(v, metricDigits(key), metricUnit(key));
  }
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

function EmptyNote({ children }: { children: ReactNode }) {
  return <p className="py-4 text-center text-[12px] leading-relaxed text-muted">{children}</p>;
}

function StatBlock({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="min-w-0">
      <p className="text-[11.5px] text-muted">{label}</p>
      <p className="tnum mt-0.5 text-[13px] font-medium text-ink">{value}</p>
      {sub ? <p className="mt-0.5 text-[11.5px] leading-relaxed text-muted">{sub}</p> : null}
    </div>
  );
}

function DeepDiveAccordion({
  title,
  summary,
  tone,
  children,
}: {
  title: string;
  summary: string;
  tone: StatusTone;
  children: ReactNode;
}) {
  return (
    <details className="surface group overflow-hidden">
      <summary className="ring-focus flex cursor-pointer list-none items-start justify-between gap-3 px-4 py-4 sm:px-5 [&::-webkit-details-marker]:hidden">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <ChevronDown
              size={16}
              className="shrink-0 text-muted transition-transform group-open:rotate-180"
              aria-hidden="true"
            />
            <h3 className="text-[15px] font-semibold text-ink">{title}</h3>
            <StatusBadge tone={tone} size="sm" />
          </div>
          <p className="mt-1 line-clamp-1 pl-[24px] text-[12.5px] text-muted">{summary}</p>
        </div>
      </summary>
      <div className="border-t border-line p-4 sm:p-5">{children}</div>
    </details>
  );
}

function autonomicStateTone(pattern: string | undefined, calibrating?: boolean): StatusTone {
  if (calibrating || !pattern || pattern === 'calibrating') return 'learning';
  switch (pattern) {
    case 'adapted':
      return 'good';
    case 'overload_watch':
      return 'watch';
    case 'maladaptation_watch':
      return 'attention';
    default:
      return 'learning';
  }
}

function autonomicStateLabel(pattern: string | undefined, calibrating?: boolean): string {
  if (calibrating || !pattern || pattern === 'calibrating') return 'Calibrating';
  switch (pattern) {
    case 'adapted':
      return 'Adapted';
    case 'overload_watch':
      return 'Overload watch';
    case 'maladaptation_watch':
      return 'Maladaptation watch';
    default:
      return titleCase(pattern);
  }
}

function allostaticTone(status: string | undefined): StatusTone {
  switch ((status ?? '').toLowerCase()) {
    case 'low':
      return 'good';
    case 'moderate':
      return 'watch';
    case 'elevated':
      return 'attention';
    default:
      return 'learning';
  }
}

function verdictTone(verdict: string): StatusTone {
  const v = verdict.toLowerCase();
  if (v.includes('improvement')) return 'good';
  if (v.includes('seam') || v.includes('meaningful change') || v.includes('decline') || v.includes('worse')) {
    return 'watch';
  }
  return 'learning';
}

function prepareCards(cards: InsightCard[]): InsightCard[] {
  const normalized = cards.map((card) => {
    if (card.category === 'anomaly' && card.recent === false && (card.severity === 'alert' || card.severity === 'warning')) {
      return { ...card, severity: 'info' };
    }
    return card;
  });
  const rank = (card: InsightCard): number => {
    const expiredAnomaly = card.category === 'anomaly' && card.recent === false;
    const active = !expiredAnomaly;
    const urgent = card.severity === 'alert' || card.severity === 'warning';
    if (active && urgent) return 0;
    if (active && card.severity === 'positive') return 1;
    if (active) return 2;
    if (urgent) return 3;
    return 4;
  };
  return [...normalized].sort((a, b) => rank(a) - rank(b));
}

/* ------------------------------------------------------------------ */
/* Deterministic / Longitudinal signals                                */
/* ------------------------------------------------------------------ */

function AcwrPanel({ data }: { data: AcwrBlock | null | undefined }) {
  const series = data?.series ?? [];
  const current = data?.current;
  const meta = ZONE_META[current?.zone ?? ''] ?? {
    tone: 'learning' as StatusTone,
    label: current?.zone ? titleCase(current.zone) : 'Unknown',
    blurb: 'Not enough load history to classify this window.',
  };

  const acuteValues = useMemo(() => series.map((p) => p.acute7d ?? null), [series]);

  const trend = useMemo(
    () =>
      computeTrendLine(
        series.map((p) => dayToSec(p.date)),
        acuteValues,
        { betterDirection: 'neutral' },
      ),
    [series, acuteValues],
  );

  const chartData = useMemo(
    () =>
      [
        series.map((p) => dayToSec(p.date)),
        acuteValues,
        series.map((p) => p.chronic28d ?? null),
        ...(trend ? [trend.values] : []),
      ] as [number[], ...(number | null)[][]],
    [series, acuteValues, trend],
  );

  const tooltip = (idx: number): TooltipContent | null => {
    const p = series[idx];
    if (!p) return null;
    const trendValue = trend?.values[idx] ?? null;
    return {
      title: fmtDayShort(p.date),
      rows: [
        { label: 'Acute 7d', value: fmtNumber(p.acute7d, 1), color: COLORS.orange },
        { label: 'Chronic 28d', value: fmtNumber(p.chronic28d, 1), color: COLORS.indigo },
        { label: 'Ratio', value: fmtNumber(p.ratio, 2) },
        ...(trendValue !== null
          ? [{ label: 'Trend', value: fmtNumber(trendValue, 1), color: trend!.strokeColor }]
          : []),
      ],
    };
  };

  if (!data || series.length === 0) {
    return <EmptyNote>No load-balance series in this window — needs at least 28 days of strain history.</EmptyNote>;
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_230px]">
      <div>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11.5px] text-muted">Acute vs chronic strain</span>
          <TrendPill
            trend={trend}
            options={{ betterDirection: 'neutral', risingLabel: 'Building', fallingLabel: 'Easing' }}
          />
        </div>
        <UPlotChart
          data={chartData}
          series={[
            { label: 'Acute 7d strain', color: COLORS.orange, width: 1.8 },
            { label: 'Chronic 28d strain', color: COLORS.indigo, width: 1.6 },
            ...(trend
              ? [{ label: 'Trend', color: trend.strokeColor, width: 1.5, dash: [5, 4] }]
              : []),
          ]}
          height={212}
          xTick="day"
          tooltip={tooltip}
          yFmt={(v) => fmtNumber(v, 1)}
        />
      </div>
      <div className="flex flex-col justify-center lg:pl-4">
        <p className="text-[12px] text-muted">Current load ratio</p>
        <div className="mt-1 flex items-baseline gap-1.5">
          <span className="tnum text-[30px] font-semibold leading-none tracking-[-0.02em] text-ink">
            {fmtNumber(current?.ratio ?? null, 2)}
          </span>
          <span className="text-[12px] text-muted">7-day vs 28-day</span>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <StatusBadge tone={meta.tone} size="sm" />
          <span className="text-[12px] text-muted">{meta.label}</span>
        </div>
        <p className="mt-2 text-[12px] leading-relaxed text-muted">{meta.blurb}</p>
        <div className="mt-3 space-y-1.5 border-t border-line pt-2.5 text-[12px] text-muted">
          <p className="flex items-center justify-between gap-3">
            <span>Acute 7-day</span>
            <span className="tnum text-ink">{fmtNumber(current?.acute7d ?? null, 1)}</span>
          </p>
          <p className="flex items-center justify-between gap-3">
            <span>Chronic 28-day</span>
            <span className="tnum text-ink">{fmtNumber(current?.chronic28d ?? null, 1)}</span>
          </p>
          <p className="flex items-center justify-between gap-3">
            <span>As of</span>
            <span className="tnum text-ink">{current?.date ? fmtDay(current.date) : DASH}</span>
          </p>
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
        <span className="text-[12px] font-medium text-dim">{label}</span>
        <span className="tnum text-[11.5px] text-muted">
          {nights}/{target} · {calibrated ? 'calibrated' : status || 'calibrating'}
        </span>
      </div>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-white/[0.05]">
        <span
          className="block h-full rounded-full"
          style={{ width: `${pct}%`, background: calibrated ? COLORS.emerald : COLORS.cyan }}
        />
      </div>
      {note ? <p className="mt-1 text-[11.5px] leading-relaxed text-muted">{note}</p> : null}
    </div>
  );
}

function AnomalyGroup({
  label,
  rows,
  onSelectDay,
}: {
  label: 'Recent' | 'Historical';
  rows: AnomalyRow[];
  onSelectDay: (date: string) => void;
}) {
  return (
    <div>
      <p className="text-[12px] font-medium text-muted">{label}</p>
      <div className="mt-1.5 space-y-2.5">
        {rows.map((a) => {
          const tone: StatusTone =
            a.recent === false ? 'learning' : statusToneFromSeverity(a.severity === 'alert' ? 'alert' : 'warning');
          return (
            <div key={`${a.date}-${a.score}`} className="border-b border-line/60 pb-2.5 last:border-b-0 last:pb-0">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => onSelectDay(a.date)}
                  className="ring-focus rounded text-[12px] text-dim underline decoration-line/70 underline-offset-2 transition-colors hover:text-ink"
                  title="Inspect this day"
                >
                  {a.date}
                </button>
                <span className="text-[11.5px] text-muted">{label}</span>
                <StatusBadge tone={tone} size="sm" />
                <span className="text-[12px] text-muted">
                  {a.sustained ? `Sustained · persisted ${a.persistedDays} days` : `Persisted ${a.persistedDays} days`}
                </span>
                <span className="ml-auto">
                  <SourceBadge source={a.source} compact />
                </span>
              </div>
              <p className="mt-1.5 text-[13px] leading-relaxed text-body">{a.summary}</p>
              <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[11.5px] text-muted">
                {(a.signals ?? []).map((s) => (
                  <span
                    key={`${s.metric}-${s.zScore}`}
                    className="tnum inline-flex items-center gap-1"
                    title={`baseline ${fmtNumber(s.baseline, metricDigits(s.metric))}`}
                  >
                    <span>
                      {metricLabel(s.metric)} {fmtNumber(s.value, metricDigits(s.metric))}
                    </span>
                    <span className="text-dim">z {fmtSigned(s.zScore, 1)}</span>
                  </span>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function AutonomicRecovery({
  autonomic,
  allostatic,
  recentAnomalies,
  historicalAnomalies,
  anomalies,
  onSelectDay,
}: {
  autonomic: AutonomicSummary | undefined;
  allostatic: AllostaticLoad | undefined;
  recentAnomalies: AnomalyRow[];
  historicalAnomalies: AnomalyRow[];
  anomalies: AnomalyRow[];
  onSelectDay: (date: string) => void;
}) {
  return (
    <div className="space-y-5">
      {autonomic ? (
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-[14px] font-semibold leading-snug text-ink">
              {autonomic.headline || 'Recovery baseline is calibrating'}
            </h3>
            <span className="text-[12px] text-muted">
              · {autonomicStateLabel(autonomic.pattern, autonomic.calibrating)}
            </span>
          </div>
          <p className="mt-1 text-[12px] text-muted">
            7-day HRV trend compared with your own 60-day and 90-day normal.
          </p>
          <p className="mt-1.5 text-[13px] leading-relaxed text-body">
            {autonomic.whatItMeans || 'Not enough same-regime recovery data yet to compare with your baseline.'}
          </p>
          <p className="mt-2 text-[13px] leading-relaxed text-dim">
            <span className="font-medium text-emerald">Try:</span>{' '}
            {autonomic.whatToTry || 'Keep wearing your band consistently overnight so a personal baseline can form.'}
          </p>
        </div>
      ) : null}

      <div className="border-t border-line pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-[13px] font-medium text-ink">Early warning log</h4>
          <span className="text-[12px] text-muted">
            {anomalies.length} flagged day{anomalies.length === 1 ? '' : 's'}
          </span>
        </div>
        {anomalies.length === 0 ? (
          <EmptyNote>No multi-day anomalies flagged in this window.</EmptyNote>
        ) : (
          <div className="mt-3 space-y-4">
            {recentAnomalies.length ? (
              <AnomalyGroup label="Recent" rows={recentAnomalies} onSelectDay={onSelectDay} />
            ) : null}
            {historicalAnomalies.length ? (
              <AnomalyGroup label="Historical" rows={historicalAnomalies} onSelectDay={onSelectDay} />
            ) : null}
          </div>
        )}
      </div>

      <div className="border-t border-line pt-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h4 className="text-[13px] font-medium text-ink">Cumulative strain proxy · 28-day rolling</h4>
            <div className="mt-1 flex items-baseline gap-1.5">
              <span className="tnum text-[26px] font-semibold leading-none text-ink">
                {fmtNumber(allostatic?.score, 0)}
              </span>
              <span className="text-[12px] text-muted">/ 100</span>
            </div>
          </div>
          <StatusBadge tone={allostaticTone(allostatic?.status)} size="sm" />
        </div>
        <p className="mt-2 text-[13px] leading-relaxed text-body">
          {allostatic?.whatItMeans || 'Not enough recovery signals yet to estimate cumulative strain.'}
        </p>
        {allostatic?.note ? (
          <p className="mt-1 text-[12px] leading-relaxed text-muted">{allostatic.note}</p>
        ) : null}
        <p className="mt-2 text-[11.5px] text-muted">
          {allostatic?.percentile90d !== null && allostatic?.percentile90d !== undefined
            ? `${fmtNumber(allostatic.percentile90d, 0)}th percentile over 90 days`
            : '90-day percentile —'}
          {allostatic ? ` · ${allostatic.days} days included` : ''}
          {allostatic?.date ? ` · as of ${allostatic.date}` : ''}
        </p>
        <p className="mt-2 flex items-start gap-1.5 text-[11.5px] leading-relaxed text-muted">
          <ShieldCheck size={12} className="mt-0.5 shrink-0" />
          Research proxy built from your own baselines — not a medical diagnosis.
        </p>
      </div>

      <MathDisclosure label="Show autonomic math, calibration & method" variant="plain" className="pt-4">
        {autonomic ? (
          <>
            <div className="grid grid-cols-2 gap-x-5 gap-y-3 sm:grid-cols-4">
              <StatBlock label="lnRMSSD 7-day" value={fmtNumber(autonomic.lnRmssd7d, 2)} />
              <StatBlock label="60-day baseline" value={fmtNumber(autonomic.baseline60d, 2)} />
              <StatBlock label="90-day baseline" value={fmtNumber(autonomic.baseline90d, 2)} />
              <StatBlock label="SWC" value={fmtNumber(autonomic.swc, 2)} />
              <StatBlock label="CV7" value={fmtWithUnit(autonomic.cv7, 1, '%')} />
              <StatBlock label="RHR 7-day" value={fmtWithUnit(autonomic.rhr7, 1, 'bpm')} />
              <StatBlock
                label="Samples"
                value={`n7 ${autonomic.n7} · n60 ${autonomic.n60} · n90 ${autonomic.n90}`}
              />
              <StatBlock label="Regime" value={autonomic.regime || DASH} />
            </div>
            <div className="mt-4 space-y-3">
              <CalibrationProgress
                label="Nocturnal dip (dip_pct)"
                nights={autonomic.dipPct?.nights ?? 0}
                required={autonomic.dipPct?.required || 14}
                status={autonomic.dipPct?.status ?? 'calibrating'}
                note={autonomic.dipPct?.note ?? ''}
              />
              <CalibrationProgress
                label="PRSA-DC (prsa_dc)"
                nights={autonomic.prsaDc?.nights ?? 0}
                required={autonomic.prsaDc?.required || 28}
                status={autonomic.prsaDc?.status ?? 'calibrating'}
                note={autonomic.prsaDc?.note ?? ''}
              />
            </div>
          </>
        ) : (
          <p className="text-[12px] text-muted">Autonomic baseline is not available yet.</p>
        )}
      </MathDisclosure>
    </div>
  );
}

function CorrelationsBlock({ correlations }: { correlations: CorrelationRow[] }) {
  if (correlations.length === 0) {
    return <EmptyNote>Not enough paired observations for calendar-aligned correlations yet.</EmptyNote>;
  }
  return (
    <div>
      <div className="space-y-3">
        {correlations.map((row) => {
          const significant = Boolean(row.significant);
          return (
            <div
              key={`${row.xMetric}-${row.yMetric}-${row.lagDays}`}
              className="border-b border-line/60 pb-3 last:border-b-0 last:pb-0"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <p className="max-w-[760px] text-[13.5px] leading-relaxed text-body">
                  {row.plainMeaning || row.interpretation}
                </p>
                <StatusBadge
                  tone={significant ? 'good' : 'learning'}
                  label={significant ? 'Likely real' : 'Exploratory'}
                  size="sm"
                />
              </div>
              <p className="mt-1 text-[12px] text-muted">
                {humanMetricLabel(row.xMetric)} → {humanMetricLabel(row.yMetric)} · lag {row.lagDays} day
                {row.lagDays === 1 ? '' : 's'}
              </p>
            </div>
          );
        })}
      </div>

      <MathDisclosure label="Show correlation statistics" variant="plain" className="mt-4">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] border-collapse text-[11.5px]">
            <thead>
              <tr className="border-b border-line text-left text-[11.5px] text-muted">
                <th className="py-2 pr-3 font-medium">Relationship</th>
                <th className="px-2 py-2 text-right font-medium">Lag</th>
                <th className="px-2 py-2 text-right font-medium">Spearman ρ</th>
                <th className="px-2 py-2 text-right font-medium">n</th>
                <th className="px-2 py-2 text-right font-medium">n_eff</th>
                <th className="px-2 py-2 text-right font-medium">BH-FDR q</th>
                <th className="px-2 py-2 text-right font-medium">Pearson r</th>
              </tr>
            </thead>
            <tbody>
              {correlations.map((row) => (
                <tr
                  key={`${row.xMetric}-${row.yMetric}-${row.lagDays}`}
                  className="border-b border-line/50 last:border-b-0"
                >
                  <td className="py-2 pr-3 text-dim">
                    {humanMetricLabel(row.xMetric)} → {humanMetricLabel(row.yMetric)}
                  </td>
                  <td className="tnum px-2 py-2 text-right text-muted">{row.lagDays}d</td>
                  <td className="tnum px-2 py-2 text-right text-ink">
                    {fmtSigned(row.spearmanR ?? row.r, 2)}
                  </td>
                  <td className="tnum px-2 py-2 text-right text-muted">{row.n}</td>
                  <td className="tnum px-2 py-2 text-right text-muted">{fmtNumber(row.nEff, 1)}</td>
                  <td className="tnum px-2 py-2 text-right text-muted">{fmtQ(row.qValue)}</td>
                  <td className="tnum px-2 py-2 text-right text-muted">{fmtNumber(row.r, 2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-[12px] leading-relaxed text-muted">
          Spearman ρ is rank correlation; n_eff is the autocorrelation-adjusted sample size; BH-FDR q controls false
          discoveries across tested pairs. Correlation is not causation.
        </p>
      </MathDisclosure>
    </div>
  );
}

const WEEKDAY_SERIES: {
  key: keyof WeekdayRow;
  label: string;
  color: string;
  digits: number;
  transform?: (v: number) => number;
  unit: string;
}[] = [
  { key: 'avgReadiness', label: 'Readiness', color: COLORS.emerald, digits: 0, unit: '' },
  { key: 'avgHrv', label: 'HRV', color: COLORS.cyan, digits: 1, unit: 'ms' },
  { key: 'avgRhr', label: 'Resting HR', color: COLORS.coral, digits: 0, unit: 'bpm' },
  { key: 'avgStrain', label: 'Strain', color: COLORS.orange, digits: 1, unit: '' },
  { key: 'avgSleepMin', label: 'Sleep', color: COLORS.violet, digits: 1, unit: 'h', transform: (v) => v / 60 },
];

function WeekdayCharts({ rows }: { rows: WeekdayRow[] }) {
  if (!rows?.length) return <EmptyNote>No weekday rhythm history yet.</EmptyNote>;
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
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
          <div key={s.key} className="rounded-lg bg-white/[0.02] p-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-dim">
                <span className="h-1.5 w-1.5 rounded-full" style={{ background: s.color }} />
                {s.label}
              </span>
              <span className="tnum text-[11px] text-muted">
                {min === null || max === null
                  ? DASH
                  : `${fmtNumber(min, s.digits)}–${fmtNumber(max, s.digits)}${s.unit ? ` ${s.unit}` : ''}`}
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
                  <span key={`${r.weekday}-l-${i}`} className="flex-1 text-center text-[11px] text-muted">
                    {r.label.slice(0, 3)}
                  </span>
                ))}
              </div>
            ) : (
              <div className="mt-1.5 text-center text-[11px] text-muted">Sun → Sat</div>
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
    <div>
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
              <span className="w-4 shrink-0 text-[11.5px] text-muted">{i + 1}</span>
              <span className="w-[104px] shrink-0 truncate text-[12px] text-dim">{titleCase(r.type)}</span>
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
              <span className="tnum w-12 shrink-0 text-right text-[12px] text-ink">
                {hasDelta ? `${delta > 0 ? '+' : ''}${fmtNumber(delta, 1)}` : DASH}
              </span>
              <span className="tnum w-16 shrink-0 text-right text-[11.5px] text-muted">
                HRV {hrvValid ? `${hrvDelta > 0 ? '+' : ''}${fmtNumber(hrvDelta, 0)}%` : DASH}
              </span>
              <span className="tnum w-8 shrink-0 text-right text-[11.5px] text-muted">{r.count}×</span>
            </div>
          );
        })}
      </div>
      <p className="mt-2 text-[12px] leading-relaxed text-muted">
        Change in next-morning readiness vs your usual 28-day same-regime baseline. Positive bars boost recovery.
      </p>
    </div>
  );
}

function RawAudit({ raw }: { raw: DeterministicInsightsResponse['rawTelemetryInsights'] }) {
  if (!raw?.available) return <EmptyNote>No 1 Hz telemetry in this archive to audit.</EmptyNote>;
  const items = [
    { label: 'Span', value: `${fmtNumber(raw.spanHours, 1)} h` },
    { label: 'Nocturnal HR nadir', value: `${fmtNumber(raw.nocturnalHrNadir, 0)} bpm` },
    { label: 'Mean RMSSD', value: `${fmtNumber(raw.meanRmssdMs, 1)} ms` },
    { label: 'Skin temp min', value: `${fmtNumber(raw.skinTempMinC, 1)} °C` },
    { label: 'Skin temp max', value: `${fmtNumber(raw.skinTempMaxC, 1)} °C` },
    { label: 'Skin temp avg', value: `${fmtNumber(raw.skinTempAvgC, 1)} °C` },
    { label: 'Good signal', value: fmtPct(raw.goodSignalPct, 1) },
    { label: 'Missing HR', value: fmtPct(raw.missingHrPct, 2) },
    { label: 'Band events', value: fmtCount(raw.bandEventsCount) },
  ];
  return (
    <div className="grid grid-cols-2 gap-x-5 gap-y-3 sm:grid-cols-3 lg:grid-cols-5">
      {items.map((it) => (
        <StatBlock key={it.label} label={it.label} value={it.value} />
      ))}
    </div>
  );
}

function PeriodComparisonCard({ delta }: { delta: PeriodWindowDelta }) {
  const fallback: Record<string, number | null> = {
    readiness: delta.readiness,
    rmssd: delta.rmssd,
    rhr: delta.rhr,
    tst_min: delta.tstMin,
    strain: delta.strain,
  };
  const metrics = ['readiness', 'rmssd', 'rhr', 'tst_min', 'strain'] as const;
  const labels: Record<string, string> = {
    readiness: 'Readiness',
    rmssd: 'HRV',
    rhr: 'Resting HR',
    tst_min: 'Sleep',
    strain: 'Strain',
  };
  return (
    <div>
      <p className="text-[13px] font-medium text-ink">{delta.label || 'Period comparison'}</p>
      <p className="mt-0.5 text-[11.5px] text-muted">
        {delta.currentFrom ? `${fmtDay(delta.currentFrom)} → ${fmtDay(delta.currentTo)}` : 'current —'} (
        {delta.currentDays}d) vs{' '}
        {delta.priorFrom ? `${fmtDay(delta.priorFrom)} → ${fmtDay(delta.priorTo)}` : 'prior —'} ({delta.priorDays}d)
      </p>
      <div className="mt-2.5 grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-3 xl:grid-cols-5">
        {metrics.map((key) => {
          const value = delta.deltas?.[key] ?? fallback[key] ?? null;
          const pct = delta.pctDeltas?.[key] ?? null;
          return (
            <div key={key} className="min-w-0">
              <p className="text-[11.5px] text-muted">{labels[key]}</p>
              <p className="tnum mt-0.5 text-[13px] font-medium text-ink">{humanSignedMetricDelta(key, value)}</p>
              <p className="tnum text-[11.5px] text-muted">
                {pct !== null ? `${fmtSigned(pct, 1, '%')} vs prior` : 'no paired prior'}
              </p>
            </div>
          );
        })}
      </div>
      {delta.note ? <p className="mt-2 text-[12px] leading-relaxed text-muted">{delta.note}</p> : null}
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
    <div className="space-y-4">
      <div className="grid gap-4 xl:grid-cols-2">
        {cards.slice(0, 2).map((c, idx) => (
          <PeriodComparisonCard key={`${c.label}-${idx}`} delta={c} />
        ))}
      </div>
      {yoy ? <PeriodComparisonCard delta={yoy} /> : null}
      {comparison.note ? <p className="text-[12px] leading-relaxed text-muted">{comparison.note}</p> : null}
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
    return <EmptyNote>Monthly slopes need a longer consistent same-regime history.</EmptyNote>;
  }
  return (
    <div>
      <div className="space-y-2.5">
        {slopes.map((s) => {
          return (
            <div key={s.metric} className="border-b border-line/60 pb-2.5 last:border-b-0 last:pb-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[13px] font-medium text-ink">{humanMetricLabel(s.metric)}</span>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="tnum text-[13px] font-medium text-ink">
                    {slopeText(s.metric, s.slopePerMonth)}
                  </span>
                  <StatusBadge
                    tone={s.meaningful ? 'good' : 'learning'}
                    label={s.meaningful ? 'Meaningful' : 'Within noise'}
                    size="sm"
                  />
                </div>
              </div>
              {s.interpretation ? (
                <p className="mt-1 text-[12.5px] leading-relaxed text-body">{s.interpretation}</p>
              ) : null}
            </div>
          );
        })}
      </div>
      <MathDisclosure label="Show slope math (Theil-Sen, 95% CI, SWC)" variant="plain" className="mt-3">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[620px] border-collapse text-[11.5px]">
            <thead>
              <tr className="border-b border-line text-left text-[11.5px] text-muted">
                <th className="py-2 pr-3 font-medium">Metric</th>
                <th className="px-2 py-2 text-right font-medium">Theil-Sen slope</th>
                <th className="px-2 py-2 text-right font-medium">95% CI</th>
                <th className="px-2 py-2 text-right font-medium">SWC / month</th>
                <th className="px-2 py-2 text-right font-medium">n</th>
              </tr>
            </thead>
            <tbody>
              {slopes.map((s) => {
                const digits = metricDigits(s.metric);
                const unit = metricUnit(s.metric);
                const ciAvailable = s.ciLow !== null && s.ciHigh !== null;
                return (
                  <tr key={s.metric} className="border-b border-line/50 last:border-b-0">
                    <td className="py-2 pr-3 text-dim">{humanMetricLabel(s.metric)}</td>
                    <td className="tnum px-2 py-2 text-right text-ink">
                      {slopeText(s.metric, s.slopePerMonth)}
                    </td>
                    <td className="tnum px-2 py-2 text-right text-muted">
                      {ciAvailable
                        ? `[${fmtSigned(s.ciLow, digits, unit)}, ${fmtSigned(s.ciHigh, digits, unit)}]`
                        : DASH}
                    </td>
                    <td className="tnum px-2 py-2 text-right text-muted">
                      {s.swcPerMonth !== null
                        ? `±${fmtNumber(Math.abs(s.swcPerMonth), digits)}${unit ? ` ${unit}` : ''}`
                        : DASH}
                    </td>
                    <td className="tnum px-2 py-2 text-right text-muted">{s.n}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </MathDisclosure>
    </div>
  );
}

function MonthlyCohortsTable({ rows }: { rows: MonthlyCohort[] }) {
  if (!rows?.length) return <EmptyNote>No monthly cohorts have enough coverage yet.</EmptyNote>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[760px] border-collapse text-[11.5px]">
        <thead>
          <tr className="border-b border-line text-left text-[11.5px] text-muted">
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
              <td className="tnum whitespace-nowrap py-2 pr-3 text-dim">{m.month}</td>
              <td className="tnum px-2 py-2 text-right text-muted">{m.days}</td>
              <td className="tnum px-2 py-2 text-right text-muted">{fmtPct(m.coveragePct, 0)}</td>
              <td className="tnum px-2 py-2 text-right text-ink">{fmtNumber(m.readiness, 1)}</td>
              <td className="tnum px-2 py-2 text-right text-ink">{fmtNumber(m.rmssd, 1)}</td>
              <td className="tnum px-2 py-2 text-right text-ink">{fmtNumber(m.rhr, 1)}</td>
              <td className="tnum px-2 py-2 text-right text-ink">{fmtSleepHours(m.tstMin)}</td>
              <td className="tnum px-2 py-2 text-right text-ink">{fmtNumber(m.strain, 2)}</td>
              <td className="tnum px-2 py-2 text-right text-ink">{fmtNumber(m.sri, 0)}</td>
              <td className="tnum px-2 py-2 text-right text-muted">{fmtCount(m.sessions)}</td>
              <td className="tnum py-2 pl-2 text-right text-muted">{fmtNumber(m.sessionMin, 0)}</td>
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
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[13px] font-medium text-ink">
            Annual seasonality · {humanMetricLabel(seasonality.metric ?? 'readiness')}
          </p>
          <span className="text-[12px] text-muted">365-day harmonic fit</span>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-x-5 gap-y-3 sm:grid-cols-4">
          <StatBlock
            label="Amplitude"
            value={`±${fmtNumber(seasonality.amplitude, metricDigits(seasonality.metric ?? ''))}`}
          />
          <StatBlock label="Peak day of year" value={fmtNumber(seasonality.peakDayOfYear, 0)} />
          <StatBlock label="Phase" value={fmtNumber(seasonality.phase, 2)} />
          <StatBlock
            label="Variance explained"
            value={
              seasonality.r2 !== null && seasonality.r2 !== undefined
                ? fmtPct(seasonality.r2 * 100, 0)
                : DASH
            }
          />
        </div>
        {seasonality.note ? (
          <p className="mt-2.5 text-[12px] leading-relaxed text-muted">{seasonality.note}</p>
        ) : null}
      </div>
    );
  }
  const needed = seasonality.daysNeeded ?? 0;
  const covered = needed > 0 ? clamp(((365 - needed) / 365) * 100, 0, 100) : 0;
  return (
    <div>
      <p className="text-[13px] font-medium text-ink">Seasonality is still calibrating</p>
      {needed > 0 ? (
        <>
          <p className="mt-1.5 text-[12.5px] leading-relaxed text-body">
            Needs {needed} more days for 12-month seasonal decomposition.
          </p>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/[0.05]">
            <span className="block h-full rounded-full" style={{ width: `${covered}%`, background: COLORS.violet }} />
          </div>
          <p className="mt-1 text-[11.5px] text-muted">{Math.round(covered)}% of a full year covered</p>
        </>
      ) : null}
      {seasonality.note ? (
        <p className="mt-2 text-[12px] leading-relaxed text-muted">{seasonality.note}</p>
      ) : null}
    </div>
  );
}

function SignalsPanel({
  query,
  onSelectDay,
}: {
  query: ReturnType<typeof useDeterministicInsights>;
  onSelectDay: (date: string) => void;
}) {
  const data = query.data;
  const [showAllCards, setShowAllCards] = useState(false);

  const cards = useMemo(() => prepareCards(data?.cards ?? []), [data?.cards]);
  const visibleCards = showAllCards ? cards : cards.slice(0, 4);

  const anomalies = data?.anomalies ?? [];
  const recentAnomalies = anomalies.filter((a) => a.recent !== false);
  const historicalAnomalies = anomalies.filter((a) => a.recent === false);
  const autonomic = data?.autonomic;
  const correlations = data?.correlations ?? [];
  const longitudinal = data?.longitudinal;
  const cohorts = longitudinal?.monthlyCohorts ?? [];
  const seasonality = longitudinal?.seasonality;
  const acwr = data?.acwr;
  const acwrMeta = ZONE_META[acwr?.current?.zone ?? ''];

  const recoveryTone: StatusTone = recentAnomalies.some((a) => a.severity === 'alert')
    ? 'attention'
    : recentAnomalies.some((a) => a.severity === 'warning')
      ? 'watch'
      : autonomic
        ? autonomicStateTone(autonomic.pattern, autonomic.calibrating)
        : 'learning';
  const recoverySummary = autonomic
    ? `${autonomic.headline || 'Recovery baseline'} · ${recentAnomalies.length} recent flag${
        recentAnomalies.length === 1 ? '' : 's'
      }${historicalAnomalies.length ? ` · ${historicalAnomalies.length} historical` : ''}`
    : `${anomalies.length} flagged day${anomalies.length === 1 ? '' : 's'} in this window`;

  const correlationsTone: StatusTone = correlations.some((c) => c.significant) ? 'good' : 'learning';
  const correlationsSummary = correlations.length
    ? correlations.find((c) => c.significant)?.plainMeaning ||
      correlations[0].plainMeaning ||
      correlations[0].interpretation
    : 'No paired relationships yet';

  const cohortsTone: StatusTone = seasonality?.available ? 'good' : 'learning';
  const cohortsSummary = `${cohorts.length} month${cohorts.length === 1 ? '' : 's'} tracked · ${
    seasonality?.available
      ? 'annual seasonality calibrated'
      : `seasonality needs ${seasonality?.daysNeeded ?? 0} more days`
  }`;

  const loadTone: StatusTone = acwrMeta?.tone ?? 'learning';
  const loadSummary = acwr?.current
    ? `Load ratio ${fmtNumber(acwr.current.ratio, 2)} · ${acwrMeta?.label ?? titleCase(acwr.current.zone)}`
    : 'No load balance history in this window yet';

  return (
    <div className="space-y-5">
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
            <div className="flex items-start gap-2.5 rounded-xl border border-line bg-surface px-4 py-3">
              <ShieldCheck size={14} className="mt-0.5 shrink-0 text-muted" />
              <p className="text-[12.5px] leading-relaxed text-dim">{data.dataQualityNote}</p>
            </div>
          ) : null}

          {/* Top priorities */}
          <section>
            <SectionHeader
              title="Top priorities"
              subtitle="What matters most right now, sorted by recency and urgency."
              action={
                <span className="tnum text-[12px] text-muted">
                  {cards.length} finding{cards.length === 1 ? '' : 's'}
                </span>
              }
            />
            {cards.length ? (
              <>
                <div className="grid gap-3 md:grid-cols-2">
                  {visibleCards.map((c) => (
                    <InsightCardView key={c.id} card={c} />
                  ))}
                </div>
                {cards.length > 4 ? (
                  <div className="mt-3">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setShowAllCards((v) => !v)}
                    >
                      {showAllCards ? 'Show fewer' : `Show all ${cards.length}`}
                    </Button>
                  </div>
                ) : null}
              </>
            ) : (
              <EmptyNote>No insight cards in this window yet.</EmptyNote>
            )}
          </section>

          {/* Four collapsed deep dives */}
          <div className="space-y-3">
            <DeepDiveAccordion
              title="Recovery & Early Warning"
              summary={recoverySummary}
              tone={recoveryTone}
            >
              <AutonomicRecovery
                autonomic={autonomic}
                allostatic={data.allostaticLoad}
                recentAnomalies={recentAnomalies}
                historicalAnomalies={historicalAnomalies}
                anomalies={anomalies}
                onSelectDay={onSelectDay}
              />
            </DeepDiveAccordion>

            <DeepDiveAccordion
              title="Correlations & Relationships"
              summary={correlationsSummary}
              tone={correlationsTone}
            >
              <CorrelationsBlock correlations={correlations} />
            </DeepDiveAccordion>

            <DeepDiveAccordion
              title="Monthly Cohorts, Slopes & Seasonality"
              summary={cohortsSummary}
              tone={cohortsTone}
            >
              <div className="space-y-5">
                <div>
                  <h4 className="text-[13px] font-medium text-ink">Recent shifts</h4>
                  <div className="mt-2">
                    <PeriodComparisonCards comparison={longitudinal?.periodComparison} />
                  </div>
                </div>
                <div className="border-t border-line pt-4">
                  <h4 className="text-[13px] font-medium text-ink">Monthly trends</h4>
                  <div className="mt-2">
                    <SlopesList slopes={longitudinal?.slopes ?? []} />
                  </div>
                </div>
                <div className="border-t border-line pt-4">
                  <h4 className="text-[13px] font-medium text-ink">Monthly cohorts</h4>
                  <div className="mt-2">
                    <MonthlyCohortsTable rows={cohorts} />
                  </div>
                </div>
                <div className="border-t border-line pt-4">
                  <h4 className="text-[13px] font-medium text-ink">Seasonality</h4>
                  <div className="mt-2">
                    <SeasonalityCard seasonality={seasonality} />
                  </div>
                </div>
              </div>
            </DeepDiveAccordion>

            <DeepDiveAccordion
              title="Training Load, Weekday Rhythm & Sensor Audit"
              summary={loadSummary}
              tone={loadTone}
            >
              <div className="space-y-5">
                <div>
                  <h4 className="text-[13px] font-medium text-ink">Training load balance</h4>
                  <div className="mt-2">
                    <AcwrPanel data={acwr} />
                  </div>
                </div>
                <div className="border-t border-line pt-4">
                  <h4 className="text-[13px] font-medium text-ink">Weekday rhythms</h4>
                  <p className="mt-1 text-[12px] text-muted">Sunday to Saturday averages across five signals.</p>
                  <div className="mt-3">
                    <WeekdayCharts rows={data.weekdayPatterns ?? []} />
                  </div>
                </div>
                <div className="border-t border-line pt-4">
                  <div className="flex items-center gap-1.5">
                    <Zap size={13} className="text-emerald" />
                    <h4 className="text-[13px] font-medium text-ink">Workout recovery impact</h4>
                  </div>
                  <p className="mt-1 text-[12px] text-muted">Which activities boost vs. tax the next morning.</p>
                  <div className="mt-3">
                    <WorkoutRanking rows={data.workoutImpacts ?? []} />
                  </div>
                </div>
                <div className="border-t border-line pt-4">
                  <div className="flex items-center gap-1.5">
                    <Waves size={13} className="text-teal" />
                    <h4 className="text-[13px] font-medium text-ink">Raw sensor audit</h4>
                  </div>
                  <p className="mt-1 text-[12px] text-muted">
                    Signal coverage and sensor extremes from 1 Hz band telemetry.
                  </p>
                  <div className="mt-3">
                    <RawAudit raw={data.rawTelemetryInsights} />
                  </div>
                </div>
              </div>
            </DeepDiveAccordion>
          </div>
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

function AnnotationImpactPanel({ id }: { id: string }) {
  const query = useAnnotationImpact(id);
  if (query.isLoading && !query.data) {
    return (
      <div className="mt-3 space-y-2 border-t border-line pt-3">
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
  return (
    <div className="mt-3 border-t border-line pt-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-[14px] font-semibold leading-snug text-ink">
            {impact.verdict || 'Evaluation ready'}
          </p>
          <p className="mt-1 text-[13px] leading-relaxed text-body">{impact.summary}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Pill color={annotationCategoryColor(impact.category)}>
            {impact.category ? titleCase(impact.category) : 'Annotation'}
          </Pill>
          <StatusBadge tone={verdictTone(impact.verdict ?? '')} size="sm" />
        </div>
      </div>

      {impact.regimeCrossed ? (
        <div
          role="alert"
          className="mt-3 flex items-start gap-2 rounded-lg border border-amber/30 bg-amber/[0.07] px-3 py-2 text-[12px] leading-relaxed text-amber"
        >
          <AlertTriangle size={12} className="mt-0.5 shrink-0" />
          <span>
            This evaluation crosses a sensor/provenance regime seam. Before/after differences may reflect a device or
            algorithm change rather than the annotation itself — interpret cautiously.
          </span>
        </div>
      ) : null}

      {metrics.length ? (
        <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {metrics.map((m) => (
            <div key={m.metric} className="min-w-0">
              <p className="text-[12px] text-muted">{humanMetricLabel(m.metric)}</p>
              <p className="tnum mt-1 flex flex-wrap items-baseline gap-x-1.5 text-[14px] font-medium text-ink">
                <span>{humanMetricValue(m.metric, m.beforeMean)}</span>
                <span className="text-muted">→</span>
                <span>{humanMetricValue(m.metric, m.afterMean)}</span>
              </p>
              <p className="tnum mt-1 text-[12px] text-dim">
                {humanSignedMetricDelta(m.metric, m.delta)}
                {m.deltaPct !== null ? ` (${fmtSigned(m.deltaPct, 1, '%')})` : ''}
              </p>
            </div>
          ))}
        </div>
      ) : (
        <p className="mt-3 text-[12px] text-muted">No metrics had paired before/after observations.</p>
      )}

      <p className="tnum mt-3 text-[12px] leading-relaxed text-muted">
        Before {impact.beforeFrom} → {impact.beforeTo} ({impact.beforeN} days) · After {impact.afterFrom} →{' '}
        {impact.afterTo} ({impact.afterN} days) · samples {impact.beforeN} / {impact.afterN} ·{' '}
        {impact.washoutDays}-day washout
      </p>

      {metrics.length ? (
        <MathDisclosure label="Show statistical test table" variant="plain" className="mt-3">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] border-collapse text-[11.5px]">
              <thead>
                <tr className="border-b border-line text-left text-[11.5px] text-muted">
                  <th className="py-2 pr-2 font-medium">Metric</th>
                  <th className="px-2 py-2 text-right font-medium">Before (n)</th>
                  <th className="px-2 py-2 text-right font-medium">After (n)</th>
                  <th className="px-2 py-2 text-right font-medium">Δ</th>
                  <th className="px-2 py-2 text-right font-medium">Δ%</th>
                  <th className="px-2 py-2 text-right font-medium">Hedges g</th>
                  <th className="px-2 py-2 text-right font-medium">Δ/SWC</th>
                  <th className="py-2 pl-2 text-right font-medium">Newey-West 95% CI</th>
                </tr>
              </thead>
              <tbody>
                {metrics.map((m) => {
                  const ciAvailable = m.ciLow !== null && m.ciHigh !== null;
                  return (
                    <tr key={m.metric} className="border-b border-line/50 last:border-b-0">
                      <td className="whitespace-nowrap py-2 pr-2 text-dim">{humanMetricLabel(m.metric)}</td>
                      <td className="tnum px-2 py-2 text-right text-muted">
                        {humanMetricValue(m.metric, m.beforeMean)}{' '}
                        <span className="text-muted">(n={m.beforeN})</span>
                      </td>
                      <td className="tnum px-2 py-2 text-right text-muted">
                        {humanMetricValue(m.metric, m.afterMean)}{' '}
                        <span className="text-muted">(n={m.afterN})</span>
                      </td>
                      <td className="tnum px-2 py-2 text-right text-ink">
                        {humanSignedMetricDelta(m.metric, m.delta)}
                      </td>
                      <td className="tnum px-2 py-2 text-right text-muted">
                        {m.deltaPct !== null ? fmtSigned(m.deltaPct, 1, '%') : DASH}
                      </td>
                      <td className="tnum px-2 py-2 text-right text-muted">{fmtNumber(m.hedgesG, 2)}</td>
                      <td className="tnum px-2 py-2 text-right text-muted">{fmtNumber(m.deltaSwc, 2)}</td>
                      <td className="tnum py-2 pl-2 text-right text-muted">
                        {ciAvailable
                          ? `[${humanSignedMetricDelta(m.metric, m.ciLow)}, ${humanSignedMetricDelta(
                              m.metric,
                              m.ciHigh,
                            )}]`
                          : DASH}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-[12px] leading-relaxed text-muted">
            95% CI uses an autocorrelation-aware (Newey-West) standard error for the before/after difference. Hedges g
            and Δ/SWC compare change against personal day-to-day noise. This is a personal experiment summary, not
            medical advice.
          </p>
        </MathDisclosure>
      ) : null}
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
      toast.push({
        title: 'Title required',
        message: 'Give this annotation a short plain-English title.',
        tone: 'error',
      });
      return;
    }
    if (endDate && endDate < date) {
      toast.push({
        title: 'End date must follow start',
        message: 'The optional end date must be on or after the start date.',
        tone: 'error',
      });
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
          onError: (e) =>
            toast.push({ title: 'Could not update annotation', message: (e as Error).message, tone: 'error' }),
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
      <section className="surface overflow-hidden">
        <div className="border-b border-line px-4 py-3">
          <h2 className="text-[15px] font-semibold text-ink">
            {editingId ? 'Edit entry' : 'Add an experiment, milestone or note'}
          </h2>
          <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
            Mark a date or range — travel, illness, a training block or supplement trial — then compare the days before
            and after using same-regime, autocorrelation-aware statistics.
          </p>
        </div>
        <form
          className="space-y-3 p-4 sm:p-5"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <label className="block">
              <span className="mb-1 block text-[11.5px] font-medium text-muted">Date</span>
              <input
                type="date"
                className="field font-mono text-[12px]"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                required
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-[11.5px] font-medium text-muted">
                End date <span className="font-normal text-muted">(optional)</span>
              </span>
              <input
                type="date"
                className="field font-mono text-[12px]"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-[11.5px] font-medium text-muted">Category</span>
              <select
                className="field text-[12.5px]"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
              >
                {ANNOTATION_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {titleCase(c)}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="mb-1 block text-[11.5px] font-medium text-muted">Tags</span>
              <input
                className="field text-[12.5px]"
                value={tags}
                onChange={(e) => setTags(e.target.value)}
                placeholder="caffeine, sleep, travel"
              />
            </label>
          </div>
          <label className="block">
            <span className="mb-1 block text-[11.5px] font-medium text-muted">Title</span>
            <input
              className="field text-[12.5px]"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Three-week alcohol-free experiment"
              required
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-[11.5px] font-medium text-muted">Notes</span>
            <textarea
              className="field min-h-[72px] resize-y text-[12.5px]"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="What changed, what you expect, and anything else that might confound the comparison."
            />
          </label>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11.5px] leading-relaxed text-muted">
              Tags are comma-separated. Impact analysis respects sensor periods and requires enough days in both
              before and after windows.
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
        <SectionHeader
          title="Timeline"
          subtitle="Experiments, milestones and notes, newest first."
          action={
            <div className="flex flex-wrap items-center gap-1">
              {['all', ...ANNOTATION_CATEGORIES].map((c) => {
                const active = categoryFilter === c;
                const color = c === 'all' ? COLORS.emerald : annotationCategoryColor(c);
                return (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setCategoryFilter(c)}
                    className="rounded-full border px-2.5 py-1 text-[11.5px] font-medium transition-colors"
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
          }
        />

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
          <div className="surface divide-y divide-line overflow-hidden">
            {filtered.map((a) => {
              const color = annotationCategoryColor(a.category);
              const isSelected = selectedId === a.id;
              return (
                <div key={a.id} className="p-4 sm:p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Pill color={color}>{titleCase(a.category)}</Pill>
                        <span className="tnum text-[12px] text-muted">
                          {a.date}
                          {a.endDate ? ` → ${a.endDate}` : ''}
                        </span>
                        {(a.tags ?? []).map((t) => (
                          <span key={t} className="text-[11.5px] text-muted">
                            #{t}
                          </span>
                        ))}
                      </div>
                      <p className="mt-2 text-[14px] font-medium leading-snug text-ink">{a.title}</p>
                      {a.notes ? <p className="mt-1 text-[13px] leading-relaxed text-body">{a.notes}</p> : null}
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
/* Offline briefs & optional AI                                        */
/* ------------------------------------------------------------------ */

const AI_PRESETS: { id: AiPreset; title: string; blurb: string; icon: LucideIcon; core?: boolean }[] = [
  {
    id: 'quarterly_review',
    title: '90-Day Longitudinal Review',
    blurb: 'A multi-month synthesis of recovery, sleep, load, sensor periods and experiments.',
    icon: Target,
    core: true,
  },
  {
    id: 'executive',
    title: 'Executive Summary',
    blurb: 'A concise recovery, sleep and load summary written for a busy human.',
    icon: Sparkles,
    core: true,
  },
  {
    id: 'sleep_circadian',
    title: 'Sleep & Body Clock',
    blurb: 'Sleep regularity, body-clock timing, weekend shifts and consistency.',
    icon: Moon,
    core: true,
  },
  {
    id: 'training_load',
    title: 'Training Load & Pacing',
    blurb: 'Load balance, training variety, strain distribution and early overreaching signals.',
    icon: TrendingUp,
    core: true,
  },
  {
    id: 'custom',
    title: 'Custom Question',
    blurb: 'Ask a specific question grounded only in your deterministic dossier.',
    icon: Brain,
    core: true,
  },
  {
    id: 'anomaly_audit',
    title: 'Anomaly Audit',
    blurb: 'Interrogate persistence-gated flagged days and the biometrics behind them.',
    icon: AlertTriangle,
  },
  {
    id: 'seasonality_drift',
    title: 'Seasonality & Drift',
    blurb: 'Annual rhythm, monthly shifts and robust longitudinal trends.',
    icon: Waves,
  },
  {
    id: 'experiment_review',
    title: 'Annotations & Experiments',
    blurb: 'Review your N-of-1 annotations, before/after changes and next tests.',
    icon: Cpu,
  },
  {
    id: 'sleep_recovery',
    title: 'Sleep & Recovery',
    blurb: 'Architecture, sleep balance, consistency and how they track readiness.',
    icon: Waves,
  },
];

const CORE_PRESETS = AI_PRESETS.filter((p) => p.core);
const MORE_PRESETS = AI_PRESETS.filter((p) => !p.core);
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
      toast.push({
        title: 'Model required',
        message: 'Enter the model identifier before testing the connection.',
        tone: 'error',
      });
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
        onError: (e) => setTestResult({ ok: false, latencyMs: 0, error: (e as Error).message }),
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
    <details className="surface group overflow-hidden">
      <summary className="ring-focus flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3.5 sm:px-5 [&::-webkit-details-marker]:hidden">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-white/[0.045] text-violet">
            <KeyRound size={14} />
          </span>
          <div className="min-w-0">
            <p className="text-[13px] font-medium text-ink">
              Connect optional AI provider (OpenAI / Anthropic / Ollama)
            </p>
            <p className="mt-0.5 text-[12px] leading-relaxed text-muted">
              {config?.configured
                ? `${providerDefaults(config.provider).label} · ${config.model ?? 'model'} — optional automated calls`
                : 'Not configured — offline briefs and copyable dossiers work with zero API keys.'}
            </p>
          </div>
        </div>
        <ChevronDown
          size={15}
          className="shrink-0 text-muted transition-transform group-open:rotate-180"
          aria-hidden="true"
        />
      </summary>

      <div className="border-t border-line px-4 py-4 sm:px-5">
        {configError ? (
          <p className="mb-3 flex items-start gap-1.5 rounded-lg border border-amber/25 bg-amber/[0.06] px-3 py-2 text-[12px] leading-relaxed text-amber">
            <AlertTriangle size={12} className="mt-0.5 shrink-0" />
            AI endpoints are not responding. You can still store a configuration for when the backend is available.
          </p>
        ) : null}

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1 block text-[11.5px] font-medium text-muted">Provider</span>
            <select
              className="field text-[12.5px]"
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
            <span className="mb-1 block text-[11.5px] font-medium text-muted">Model</span>
            <input
              className="field font-mono text-[12px]"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              placeholder={providerDefaults(provider).model || 'model id'}
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-[11.5px] font-medium text-muted">
              Base URL <span className="font-normal text-muted">(optional)</span>
            </span>
            <input
              className="field font-mono text-[12px]"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder={providerDefaults(provider).baseUrl || 'https://…'}
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-[11.5px] font-medium text-muted">
              API key{' '}
              <span className="font-normal text-muted">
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
        <p className="mt-2 text-[11.5px] leading-relaxed text-muted">
          Test connection checks the draft values above before saving. Clear / Disable AI removes the stored provider
          configuration and key.
        </p>
        <p className="mt-2 flex items-start gap-1.5 text-[11.5px] leading-relaxed text-muted">
          <Server size={11} className="mt-0.5 shrink-0" />
          The key is stored in the local metadata database and never leaves this machine. Ollama and OpenAI-compatible
          endpoints work fully offline.
        </p>
      </div>
    </details>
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
          <span className="text-[12.5px] font-medium text-ink">Building your brief locally…</span>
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
        description="Generate an offline brief or copy the dossier to use with your favourite AI chat. Saved reports appear in report history."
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
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[15px] font-semibold text-ink">{reportTitle(report)}</h2>
            <Pill color={badge.color}>{badge.label}</Pill>
          </div>
          <p className="mt-1 text-[12px] text-muted">
            {report.windowDays != null ? `${report.windowDays} days` : DASH} ·{' '}
            {stamp ? fmtRelative(stamp) : DASH}
            {report.snapshotId ? ` · snapshot ${report.snapshotId}` : ''}
          </p>
          {report.question ? (
            <p className="mt-1 text-[12.5px] italic leading-relaxed text-dim">Question: “{report.question}”</p>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void copyMarkdown()}
            icon={copied ? <CheckCircle2 size={12} /> : <Copy size={12} />}
          >
            {copied ? 'Copied' : 'Copy Markdown'}
          </Button>
          <Button variant="secondary" size="sm" onClick={downloadMarkdown} icon={<Download size={12} />}>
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

function BriefsPanel({
  windowKey,
  onWindowChange,
}: {
  windowKey: WindowKey;
  onWindowChange: (v: WindowKey) => void;
}) {
  const configQuery = useAiConfig();
  const reportsQuery = useAiReports();
  const analyze = useAnalyzeAi();
  const del = useDeleteAiReport();
  const toast = useToast();

  const [preset, setPreset] = useState<AiPreset>('executive');
  const [question, setQuestion] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [freshReport, setFreshReport] = useState<AiReport | null>(null);
  const [activeAction, setActiveAction] = useState<'offline' | 'byok' | null>(null);
  const [dossierCopied, setDossierCopied] = useState(false);
  const [moreTopicsOpen, setMoreTopicsOpen] = useState(false);

  const config = configQuery.data;
  const trimmedQuestion = question.trim();
  const selectedPreset = AI_PRESETS.find((p) => p.id === preset) ?? AI_PRESETS[1];

  const dossierQuery = useAiDossier({
    preset,
    window: windowKey,
    question: trimmedQuestion || undefined,
  });

  const reports = useMemo(() => {
    const list = [...(reportsQuery.data?.reports ?? [])];
    if (freshReport && !list.some((r) => r.id === freshReport.id)) list.unshift(freshReport);
    return list.sort((a, b) => reportTimeMs(b) - reportTimeMs(a));
  }, [reportsQuery.data, freshReport]);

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
        title: 'Custom question needed',
        message: 'Type a question in the optional question box, or choose another topic.',
        tone: 'error',
      });
      return 'A custom question is required for Custom Question.';
    }
    return null;
  };

  const run = (mode: 'offline' | 'byok') => {
    if (mode === 'byok' && !config?.configured) {
      toast.push({
        title: 'Optional AI provider is not configured',
        message: 'Offline briefs and copyable dossiers work with no API key. Expand the optional provider details to connect one.',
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
        `${dossierData.dossier.regimes.length} sensor periods`,
        `${dossierData.dossier.allSeams.length} sensor changes`,
        `${dossierData.dossier.monthlyCohorts.length} monthly summaries`,
        `${dossierData.dossier.weeklyCohorts.length} weekly summaries`,
        `${dossierData.dossier.annotations.length} notes`,
      ]
    : [];

  const providerLabel = config?.configured
    ? `${providerDefaults(config.provider).label} · ${config.model ?? 'model'}`
    : 'Not configured';

  return (
    <div className="space-y-4">
      {/* Brief settings first */}
      <section className="surface p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-[15px] font-semibold text-ink">Brief settings</h2>
            <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
              Pick a focus, window and optional question before generating.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[12px] text-muted">Window</span>
            <Segmented size="sm" value={windowKey} onChange={onWindowChange} options={WINDOW_OPTIONS} />
          </div>
        </div>

        <div className="mt-4">
          <p className="text-[12px] font-medium text-muted">Topic</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {CORE_PRESETS.map((p) => {
              const activePreset = preset === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={activePreset}
                  onClick={() => setPreset(p.id)}
                  className={`rounded-full border px-3 py-1.5 text-[12px] font-medium transition-colors ${
                    activePreset
                      ? 'border-violet/45 bg-violet/[0.10] text-violet'
                      : 'border-line text-muted hover:border-line-strong hover:text-dim'
                  }`}
                >
                  {p.title}
                </button>
              );
            })}
            {moreTopicsOpen
              ? MORE_PRESETS.map((p) => {
                  const activePreset = preset === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      aria-pressed={activePreset}
                      onClick={() => setPreset(p.id)}
                      className={`rounded-full border px-3 py-1.5 text-[12px] font-medium transition-colors ${
                        activePreset
                          ? 'border-violet/45 bg-violet/[0.10] text-violet'
                          : 'border-line text-muted hover:border-line-strong hover:text-dim'
                      }`}
                    >
                      {p.title}
                    </button>
                  );
                })
              : null}
          </div>
          <button
            type="button"
            onClick={() => setMoreTopicsOpen((v) => !v)}
            aria-expanded={moreTopicsOpen}
            className="ring-focus mt-2 inline-flex items-center gap-1 rounded-md text-[12px] font-medium text-muted transition-colors hover:text-ink"
          >
            {moreTopicsOpen ? 'Fewer topics' : 'More topics'}
            <ChevronDown
              size={13}
              className={`transition-transform ${moreTopicsOpen ? 'rotate-180' : ''}`}
              aria-hidden="true"
            />
          </button>
          <p className="mt-2 text-[12.5px] leading-relaxed text-dim">{selectedPreset.blurb}</p>
        </div>

        <div className="mt-4">
          <label className="mb-1 block text-[12px] font-medium text-muted">
            Optional question{' '}
            <span className="font-normal text-muted">· required only for Custom Question</span>
          </label>
          <textarea
            className="field min-h-[72px] resize-y text-[12.5px]"
            placeholder="e.g. Why did my readiness drop every Monday in the last 90 days?"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
          />
        </div>
      </section>

      {/* Actions */}
      <section className="surface p-4 sm:p-5" aria-label="Brief actions">
        <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
          <div className="min-w-0 flex-1 basis-[220px]">
            <Button
              variant="primary"
              size="md"
              className="w-full sm:w-auto"
              onClick={() => run('offline')}
              loading={activeAction === 'offline' && analyze.isPending}
              icon={<Play size={13} />}
            >
              Generate Offline Brief
            </Button>
            <p className="mt-1.5 text-[12px] leading-relaxed text-muted">
              No API key needed — free and instant. {presetTitle(preset)} · {windowLabel(windowKey)}.
            </p>
          </div>

          <div className="min-w-0 flex-1 basis-[260px]">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                size="md"
                onClick={() => void copyDossier()}
                loading={dossierQuery.isFetching && !dossierData}
                icon={dossierCopied ? <CheckCircle2 size={13} /> : <Copy size={13} />}
              >
                Copy Prompt + Dossier
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void downloadDossier('md')}
                icon={<Download size={12} />}
              >
                Download .md
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void downloadDossier('json')}
                icon={<Download size={12} />}
              >
                Download .json
              </Button>
            </div>
            <p className="mt-1.5 text-[12px] leading-relaxed text-muted">
              Paste into ChatGPT, Claude or Gemini web UI. Includes weekly and monthly summaries, sensor changes and
              recovery stats — no raw 1 Hz samples.
            </p>
            {dossierQuery.isError ? (
              <p className="mt-2 text-[12px] leading-relaxed text-rose">
                Could not prepare dossier:{' '}
                {dossierQuery.error instanceof Error ? dossierQuery.error.message : 'unknown error'}
              </p>
            ) : null}
            <details className="mt-2">
              <summary className="ring-focus inline-flex cursor-pointer items-center gap-1 list-none rounded-md text-[12px] font-medium text-muted transition-colors hover:text-ink [&::-webkit-details-marker]:hidden">
                Preview prompt + dossier
              </summary>
              {dossierQuery.isLoading && !dossierData ? (
                <p className="mt-2 text-[12px] text-muted">Preparing deterministic dossier…</p>
              ) : dossierData ? (
                <>
                  <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11.5px] text-muted">
                    {dossierCounts.map((c) => (
                      <span key={c}>{c}</span>
                    ))}
                  </div>
                  <pre className="mt-2 max-h-[220px] overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-muted">
                    {dossierData.promptMarkdown}
                  </pre>
                </>
              ) : (
                <p className="mt-2 text-[12px] text-muted">Dossier not loaded yet.</p>
              )}
            </details>
          </div>

          <div className="min-w-0 flex-1 basis-[220px]">
            <Button
              variant="secondary"
              size="md"
              className="w-full sm:w-auto"
              onClick={() => run('byok')}
              loading={activeAction === 'byok' && analyze.isPending}
              disabled={!config?.configured}
              title={
                config?.configured
                  ? 'Run analysis through your configured provider'
                  : 'Optional: expand “Connect optional AI provider” below to enable'
              }
              icon={<Sparkles size={13} />}
            >
              Generate with BYOK AI
            </Button>
            <p className="mt-1.5 text-[12px] leading-relaxed text-muted">
              {config?.configured
                ? `${providerLabel} · only aggregated summaries are sent.`
                : `Optional — ${providerLabel}. Offline brief and copyable dossier already work without it.`}
            </p>
          </div>
        </div>

        <div className="mt-4 flex items-start gap-2 border-t border-line pt-3 text-[12px] leading-relaxed text-muted">
          <ShieldCheck size={13} className="mt-0.5 shrink-0 text-emerald" />
          <span>
            Offline briefs and copyable dossiers work with no API key. Deterministic analysis runs entirely on this
            machine; a BYOK provider only ever receives the aggregated dossier.
          </span>
        </div>
      </section>

      <ConfigCard config={config} configError={configQuery.error} />

      <div className="grid gap-4 xl:grid-cols-[1fr_330px]">
        <div className="min-w-0 space-y-4">
          <ReportViewer
            report={active}
            loading={analyze.isPending && activeAction !== null}
            onDelete={remove}
            deleting={del.isPending}
          />
        </div>

        <aside className="space-y-2">
          <div className="flex items-center justify-between px-1">
            <div className="flex items-center gap-1.5">
              <Brain size={13} className="text-violet" />
              <h2 className="text-[13px] font-semibold text-ink">Report history</h2>
            </div>
            <span className="tnum text-[12px] text-muted">{reports.length}</span>
          </div>
          {reportsQuery.isLoading ? (
            <div className="space-y-2">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-[92px] rounded-xl" />
              ))}
            </div>
          ) : reportsQuery.isError ? (
            <div className="rounded-xl border border-amber/25 bg-amber/[0.05] p-3">
              <p className="text-[12px] font-medium text-amber">Could not load saved reports.</p>
              <p className="mt-0.5 break-words text-[11.5px] leading-relaxed text-muted">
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
            <p className="rounded-xl border border-dashed border-line px-3 py-6 text-center text-[12px] leading-relaxed text-muted">
              Reports you generate — offline or with BYOK AI — are stored locally and appear here.
            </p>
          ) : (
            <div className="space-y-2">
              {reports.map((r) => {
                const selected = r.id === active?.id;
                const badge = reportProviderBadge(r);
                return (
                  <div
                    key={r.id}
                    className={`rounded-xl border p-3 transition-colors ${
                      selected ? 'border-violet/40 bg-violet/[0.05]' : 'border-line bg-surface hover:border-line-strong'
                    }`}
                  >
                    <button type="button" onClick={() => setSelectedId(r.id)} className="block w-full text-left">
                      <p className="line-clamp-2 text-[12.5px] font-medium leading-snug text-ink">{reportTitle(r)}</p>
                      <p className="mt-1 text-[11.5px] text-muted">
                        {r.windowDays != null ? `${r.windowDays} days` : DASH} ·{' '}
                        {reportTimestamp(r) ? fmtRelative(reportTimestamp(r)) : DASH}
                      </p>
                    </button>
                    {r.question ? (
                      <p className="mt-1 line-clamp-2 text-[12px] italic leading-relaxed text-muted">“{r.question}”</p>
                    ) : null}
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5">
                      <Pill color={badge.color}>{badge.label}</Pill>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => downloadReport(r)}
                          className="ring-focus inline-flex items-center gap-1 rounded-md border border-line px-2 py-1 text-[11.5px] font-medium text-muted transition-colors hover:border-line-strong hover:text-ink"
                          aria-label={`Download ${reportTitle(r)} as Markdown`}
                          title="Download .md"
                        >
                          <Download size={11} /> Download .md
                        </button>
                        <button
                          type="button"
                          onClick={() => remove(r.id)}
                          disabled={del.isPending}
                          className="ring-focus rounded-md p-1.5 text-muted transition-colors hover:bg-rose/10 hover:text-rose disabled:opacity-30"
                          aria-label={`Delete report ${reportTitle(r)}`}
                          title="Delete report"
                        >
                          <Trash2 size={12} />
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

export function InsightsPage({
  onSelectDay,
  params,
}: {
  onSelectDay?: (date: string) => void;
  params?: URLSearchParams;
}) {
  const initialParams = useMemo(() => {
    if (params) return new URLSearchParams(params.toString());
    if (typeof window === 'undefined') return new URLSearchParams();
    const hash = window.location.hash;
    const queryStart = hash.indexOf('?');
    return new URLSearchParams(queryStart === -1 ? '' : hash.slice(queryStart + 1));
  }, [params]);
  const initialParamsKey = useMemo(() => initialParams.toString(), [initialParams]);

  const [tab, setTab] = useState<Tab>(() => parseInsightsTab(initialParams));
  const [windowKey, setWindowKey] = useState<WindowKey>('90');
  const appliedParamsKeyRef = useRef(initialParamsKey);

  useEffect(() => {
    if (appliedParamsKeyRef.current === initialParamsKey) return;
    appliedParamsKeyRef.current = initialParamsKey;
    setTab(parseInsightsTab(initialParams));
  }, [initialParams, initialParamsKey]);

  const signalsQuery = useDeterministicInsights(windowKey);

  return (
    <div className="anim-in space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: 'signals', label: 'Key Findings' },
            { value: 'experiments', label: 'Experiments & Notes' },
            { value: 'briefs', label: 'Offline Briefs & AI' },
          ]}
        />
        <div className="flex flex-wrap items-center gap-2">
          <Segmented size="sm" value={windowKey} onChange={setWindowKey} options={WINDOW_OPTIONS} />
          <Button
            size="sm"
            variant="ghost"
            onClick={() => void signalsQuery.refetch()}
            loading={signalsQuery.isFetching && !signalsQuery.isLoading}
            icon={<RefreshCw size={12} />}
          >
            Refresh
          </Button>
        </div>
      </div>

      {tab === 'signals' ? (
        <SignalsPanel query={signalsQuery} onSelectDay={onSelectDay ?? (() => {})} />
      ) : tab === 'experiments' ? (
        <ExperimentsPanel />
      ) : (
        <BriefsPanel windowKey={windowKey} onWindowChange={setWindowKey} />
      )}
    </div>
  );
}
