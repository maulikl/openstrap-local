import { useMemo, useState, type ReactNode } from 'react';
import {
  ArrowUpRight,
  ChevronRight,
  Dumbbell,
  HeartPulse,
  Moon,
  Radio,
  Sparkles,
  UploadCloud,
  X,
} from 'lucide-react';
import UPlotChart, { type ChartSeries, type TooltipContent } from '../components/UPlotChart';
import TrendPill from '../components/TrendPill';
import { SourceBadge } from '../components/SourceBadge';
import { UploadPanel } from '../components/UploadPanel';
import {
  Button,
  ErrorState,
  MathDisclosure,
  Pill,
  SectionHeader,
  Skeleton,
  StatusBadge,
  statusToneFromSeverity,
  type StatusTone,
} from '../components/ui';
import { useCohorts, useDeterministicInsights, useOverview, useStatus } from '../lib/hooks';
import { COLORS, METRICS } from '../lib/metrics';
import {
  DASH,
  dayToSec,
  fmtCount,
  fmtDay,
  fmtDayShort,
  fmtDurationMin,
  fmtNumber,
  fmtPct,
  fmtSigned,
  mean,
} from '../lib/format';
import {
  dayValue,
  type AutonomicSummary,
  type CohortRow,
  type InsightCard,
  type LoadAnalysis,
  type LongitudinalBrief,
  type Numeric,
  type PeriodWindowDelta,
  type RegimeSummary,
  type SleepArchitecture,
  type SlopeResult,
} from '../lib/types';
import { computeTrendLine } from '../lib/trendline';
import type { NavigateOptions, Route } from '../lib/routes';

type OverviewNavigate = (r: Route, opts?: NavigateOptions) => void;

/* ------------------------------------------------------------------ */
/* Onboarding & loading                                                */
/* ------------------------------------------------------------------ */

function Onboarding({ onNavigate }: { onNavigate: (r: Route) => void }) {
  const { data: status } = useStatus();
  return (
    <div className="anim-in space-y-6">
      <section className="surface sheen relative overflow-hidden">
        <div className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-emerald/[0.07] blur-3xl" />
        <div className="pointer-events-none absolute -bottom-32 left-1/3 h-64 w-64 rounded-full bg-indigo/[0.06] blur-3xl" />
        <div className="relative grid gap-8 p-6 sm:p-9 lg:grid-cols-[1.05fr_0.95fr] lg:gap-10">
          <div className="flex flex-col justify-center">
            <div className="flex items-center gap-2">
              <Pill color="#10B981">
                <span className="h-1 w-1 rounded-full bg-emerald" /> FIRST RUN
              </Pill>
              <Pill color="#6B7488">100% local</Pill>
            </div>
            <h2 className="mt-4 text-[30px] font-semibold leading-[1.08] tracking-[-0.035em] text-ink sm:text-[36px]">
              Bring your
              <br />
              biometrics home.
            </h2>
            <p className="mt-3 max-w-[430px] text-[13px] leading-relaxed text-muted">
              OpenStrap Local turns your WHOOP export and Gen5 band telemetry into a private longitudinal lab. No cloud,
              no accounts, no telemetry — just your data on your machine.
            </p>

            <ol className="mt-6 space-y-3">
              {[
                {
                  title: 'Export from OpenStrap Edge',
                  body: 'On iPhone open Settings › Your data › Export the database.',
                  code: '.db',
                },
                {
                  title: 'Drop the snapshot here',
                  body: 'Drag the .db or .db.gz file anywhere, or use the ingest card.',
                  code: 'UPLOAD',
                },
                {
                  title: 'Watch the signal appear',
                  body: 'Days, workouts, 1 Hz and beat-to-beat RR are parsed into local DuckDB.',
                  code: 'INGEST',
                },
              ].map((step, i) => (
                <li key={step.title} className="flex gap-3">
                  <span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-md border border-line bg-raised font-mono text-[10px] text-emerald">
                    {i + 1}
                  </span>
                  <div>
                    <p className="text-[12.5px] font-medium text-ink">{step.title}</p>
                    <p className="mt-0.5 text-[11.5px] leading-relaxed text-muted">{step.body}</p>
                  </div>
                </li>
              ))}
            </ol>

            <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line pt-4 font-mono text-[9.5px] tracking-wide text-faint">
              <span className="inline-flex items-center gap-1.5">
                <Radio size={10} className="text-teal" /> NATIVE GEN5 1HZ · RR
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Sparkles size={10} className="text-emerald" /> HONEST NULLS · NO ZERO-FILL
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Dumbbell size={10} className="text-orange" /> WORKOUTS · RECOVERY IMPACT
              </span>
            </div>
          </div>

          <div className="rounded-2xl border border-line bg-[#0A0E15]/90 p-4 shadow-[0_30px_80px_-40px_rgba(0,0,0,0.9)]">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-[9.5px] font-semibold uppercase tracking-[0.13em] text-faint">Ingest snapshot</span>
              <span className="font-mono text-[9px] text-faint">SHA-256 VERIFIED</span>
            </div>
            <UploadPanel />
            <button
              type="button"
              onClick={() => onNavigate('data')}
              className="mt-4 flex w-full items-center justify-between rounded-lg border border-line bg-raised px-3 py-2 text-left transition-colors hover:border-line-strong"
            >
              <span>
                <span className="block text-[11px] font-medium text-dim">Prefer an inbox drop?</span>
                <span className="block font-mono text-[9.5px] text-faint">
                  {status?.inboxPath || 'SMB / home-server inbox'} · scan on demand
                </span>
              </span>
              <ChevronRight size={14} className="text-muted" />
            </button>
          </div>
        </div>
      </section>

      <div className="grid gap-3 sm:grid-cols-3">
        {[
          { label: 'Longitudinal-first', body: 'Multi-month baselines, Theil-Sen slopes and period comparisons — never a single-day guess.' },
          { label: 'Provenance visible', body: 'WHOOP exports and native band data stay visually distinct, always.' },
          { label: 'Optional AI, BYOK', body: 'Deterministic insights run locally. AI is off until you bring a key.' },
        ].map((f) => (
          <div key={f.label} className="surface p-4">
            <p className="text-[12px] font-medium text-ink">{f.label}</p>
            <p className="mt-1 text-[11px] leading-relaxed text-muted">{f.body}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

function PageSkeleton() {
  return (
    <div className="space-y-4">
      <Skeleton className="h-[36px] w-full rounded-lg" />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)]">
        <Skeleton className="h-[380px] rounded-2xl" />
        <Skeleton className="h-[380px] rounded-2xl" />
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-[190px] rounded-2xl" />
        ))}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Small presentational helpers                                        */
/* ------------------------------------------------------------------ */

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

function plainMetricLabel(key: string): string {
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
      return key;
  }
}

function metricDeltaText(key: string, value: number | null): string {
  if (value === null) return DASH;
  switch (key) {
    case 'rmssd':
      return fmtSigned(value, 1, 'ms');
    case 'rhr':
      return fmtSigned(value, 1, 'bpm');
    case 'tst_min':
      return fmtSigned(value, 0, 'min');
    case 'strain':
      return fmtSigned(value, 2);
    case 'readiness':
      return fmtSigned(value, 1);
    default:
      return fmtSigned(value, 1);
  }
}

function fmtSignedCompactMin(min: number | null): string {
  if (min === null || !Number.isFinite(min)) return DASH;
  const abs = Math.abs(Math.round(min));
  const sign = min > 0 ? '+' : min < 0 ? '−' : '±';
  return `${sign}${abs}m`;
}

function humanZone(zone: string | undefined): string {
  if (!zone) return 'calibrating';
  const clean = zone.replace(/_/g, ' ');
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

type TrajectoryMetricKey = 'rmssd' | 'rhr' | 'tst_min' | 'strain';

const TRAJECTORY_METRICS: { key: TrajectoryMetricKey; label: string }[] = [
  { key: 'rmssd', label: 'HRV' },
  { key: 'rhr', label: 'Resting HR' },
  { key: 'tst_min', label: 'Sleep' },
  { key: 'strain', label: 'Strain' },
];

function fmtTrajectoryValue(key: TrajectoryMetricKey, raw: number | null, withUnit = false): string {
  if (raw === null) return DASH;
  const meta = METRICS[key];
  const shown = meta.display ? meta.display(raw) : raw;
  const unit = meta.displayUnit ?? meta.unit;
  return `${fmtNumber(shown, meta.digits)}${withUnit && unit ? ` ${unit}` : ''}`;
}

function monthLabel(period: string): string {
  const date = period.length === 7 ? `${period}-01` : period;
  return fmtDay(date, { month: 'short', year: 'numeric' });
}

interface PriorityItem {
  id: string;
  tone: StatusTone;
  title: string;
  body: string;
  action?: string;
  score: number;
}

function buildPriorities({
  cards,
  autonomic,
  sleepArch,
  load,
  brief,
  regimes,
  comparison,
  slopes,
}: {
  cards: InsightCard[];
  autonomic: AutonomicSummary | undefined;
  sleepArch: SleepArchitecture | null | undefined;
  load: LoadAnalysis | undefined;
  brief: LongitudinalBrief | undefined;
  regimes: RegimeSummary[];
  comparison: PeriodWindowDelta | null;
  slopes: SlopeResult[];
}): PriorityItem[] {
  const items: PriorityItem[] = [];
  const add = (item: PriorityItem) => {
    const key = item.title.trim().toLowerCase();
    if (!key || items.some((x) => x.title.trim().toLowerCase() === key)) return;
    items.push(item);
  };

  for (const card of cards) {
    const tone = statusToneFromSeverity(card.severity);
    const base = tone === 'attention' ? 100 : tone === 'watch' ? 90 : 40;
    add({
      id: `card-${card.id}`,
      tone,
      title: card.title,
      body: card.whatItMeans ?? card.detail,
      action: card.whatToTry,
      score: base + (card.recent ? 12 : 0),
    });
  }

  const calibratingRegime = [...regimes].reverse().find((r) => r.calibrating);
  if (calibratingRegime) {
    const target = calibratingRegime.calibrationTarget > 0 ? calibratingRegime.calibrationTarget : 28;
    const rawName = regimeLabel(calibratingRegime);
    const shortName = /native|gen5/i.test(rawName) ? 'Gen5 band' : rawName;
    add({
      id: 'calibrating-regime',
      tone: 'learning',
      title: `${shortName} is still calibrating`,
      body: `${calibratingRegime.days} of ${target} nights collected. Historical trends are analyzed separately until this sensor settles.`,
      action: 'Keep wearing the band overnight so your personal baseline can lock in.',
      score: 72,
    });
  } else if (brief?.calibrating || autonomic?.calibrating) {
    add({
      id: 'calibrating-baseline',
      tone: 'learning',
      title: 'Recovery baseline is still calibrating',
      body: 'Same-sensor HRV and resting HR are still building a personal baseline.',
      action: 'Keep wearing your band consistently overnight.',
      score: 68,
    });
  }

  const sjl = sleepArch?.socialJetlagMin ?? brief?.socialJetlagMin ?? null;
  if (sjl !== null && Number.isFinite(sjl)) {
    const abs = Math.abs(sjl);
    add({
      id: 'weekend-shift',
      tone: abs >= 45 ? 'watch' : 'good',
      title: abs >= 45 ? 'Weekend sleep shift is worth watching' : 'Sleep schedule stays steady all week',
      body:
        abs >= 45
          ? `Weekend sleep timing drifts by ${fmtSignedCompactMin(sjl)} compared with workdays.`
          : `Weekend sleep timing differs by only ${fmtSignedCompactMin(sjl)} from workdays.`,
      action: sleepArch?.whatToTry || 'Keep wake time within about 30 minutes on weekends.',
      score: abs >= 45 ? 68 : 54,
    });
  }

  const shiftCandidates: PriorityItem[] = [];
  for (const key of ['rmssd', 'rhr', 'tst_min', 'readiness', 'strain'] as const) {
    const delta = comparison?.deltas?.[key] ?? null;
    if (delta === null || !Number.isFinite(delta) || Math.abs(delta) < 0.05) continue;
    const pct = comparison?.pctDeltas?.[key] ?? null;
    const slope = slopes.find((s) => s.metric === key);
    const meta = METRICS[key];
    const meaningful = Boolean(slope?.meaningful) || Math.abs(pct ?? 0) >= 3;
    if (!meaningful) continue;
    const good = meta.betterDirection === 'neutral' ? true : meta.betterDirection === 'up' ? delta > 0 : delta < 0;
    shiftCandidates.push({
      id: `shift-${key}`,
      tone: good ? 'good' : 'watch',
      title: `${plainMetricLabel(key)} ${delta > 0 ? 'rose' : 'eased'} over the last 90 days`,
      body: `${plainMetricLabel(key)} moved ${metricDeltaText(key, delta)} compared with the prior 90 days.`,
      action: good
        ? 'Your current routine is moving this in a helpful direction — keep it steady.'
        : 'Check sleep and training load in this window to see what shifted.',
      score: 60 + Math.min(10, Math.abs(pct ?? 0)),
    });
  }
  shiftCandidates.sort((a, b) => b.score - a.score);
  if (shiftCandidates.length > 0) add(shiftCandidates[0]);

  if (autonomic) {
    const calibrating = autonomic.calibrating || autonomic.pattern === 'calibrating';
    const tone: StatusTone = calibrating
      ? 'learning'
      : autonomic.pattern === 'adapted'
        ? 'good'
        : autonomic.pattern === 'maladaptation_watch'
          ? 'attention'
          : autonomic.pattern === 'overload_watch'
            ? 'watch'
            : 'learning';
    add({
      id: 'autonomic',
      tone,
      title: autonomic.headline || 'Recovery baseline',
      body: autonomic.whatItMeans || 'Same-sensor HRV and resting HR are still building a baseline.',
      action: autonomic.whatToTry,
      score: calibrating ? 66 : 56,
    });
  }

  if (sleepArch?.headline) {
    const score = sleepArch.consistencyScore;
    const watch = (score !== null && score < 65) || Math.abs(sjl ?? 0) >= 45;
    add({
      id: 'sleep-architecture',
      tone: score === null ? 'learning' : watch ? 'watch' : 'good',
      title: sleepArch.headline,
      body: sleepArch.whatItMeans || 'Sleep regularity and body clock summary.',
      action: sleepArch.whatToTry,
      score: 54,
    });
  }

  if (load?.headline) {
    const zone = (load.uncoupledZone || '').toLowerCase();
    const tone: StatusTone =
      !zone || zone === 'calibrating' || zone === 'unknown'
        ? 'learning'
        : zone === 'overreaching'
          ? 'attention'
          : load.monotonyFlagged || zone === 'building' || zone === 'overload_watch'
            ? 'watch'
            : 'good';
    add({
      id: 'training-load',
      tone,
      title: load.headline,
      body: load.whatItMeans || 'Training load balance across recent weeks.',
      action: load.whatToTry,
      score: 52,
    });
  }

  if (brief?.headline) {
    add({
      id: 'brief-headline',
      tone: brief.calibrating ? 'learning' : 'good',
      title: brief.headline,
      body: brief.whatItMeans || brief.summary90d || 'Longitudinal summary across your recent history.',
      action: brief.whatToTry,
      score: 45,
    });
  }

  return items.sort((a, b) => b.score - a.score).slice(0, 3);
}

function Stat({
  label,
  value,
  unit,
  sub,
}: {
  label: string;
  value: string;
  unit?: string;
  sub?: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <p className="text-[12px] leading-snug text-muted">{label}</p>
      <p className="mt-1.5 flex items-baseline gap-1">
        <span className="tnum text-[20px] font-semibold leading-none tracking-tight text-ink">{value}</span>
        {unit ? <span className="text-[12px] text-muted">{unit}</span> : null}
      </p>
      {sub ? <p className="mt-1.5 text-[11.5px] leading-relaxed text-dim">{sub}</p> : null}
    </div>
  );
}

function MathRow({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="min-w-0">
      <p className="text-[11.5px] text-muted">{label}</p>
      <p className="tnum mt-0.5 text-[13px] font-medium text-ink">{value}</p>
      {sub ? <p className="mt-0.5 text-[11.5px] leading-relaxed text-muted">{sub}</p> : null}
    </div>
  );
}

function DomainCard({
  title,
  icon,
  tone,
  children,
  note,
  linkLabel,
  onOpen,
}: {
  title: string;
  icon: ReactNode;
  tone: StatusTone;
  children: ReactNode;
  note?: string;
  linkLabel: string;
  onOpen: () => void;
}) {
  return (
    <section className="surface flex flex-col p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-white/[0.045] text-dim">
            {icon}
          </span>
          <h3 className="text-[15px] font-semibold text-ink">{title}</h3>
        </div>
        <StatusBadge tone={tone} />
      </div>

      <div className="mt-4 flex-1">{children}</div>

      {note ? <p className="mt-3 line-clamp-2 text-[12.5px] leading-relaxed text-dim">{note}</p> : null}

      <div className="mt-4 border-t border-line pt-3">
        <button
          type="button"
          onClick={onOpen}
          className="ring-focus inline-flex items-center gap-1 rounded-md text-[12.5px] font-medium text-dim transition-colors hover:text-ink"
        >
          {linkLabel} <ChevronRight size={13} />
        </button>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Main page                                                           */
/* ------------------------------------------------------------------ */

export function OverviewPage({
  onNavigate,
}: {
  onNavigate: OverviewNavigate;
  onSelectDay: (date: string) => void;
}) {
  const statusQuery = useStatus();
  const overviewQuery = useOverview();
  const insightsQuery = useDeterministicInsights('90');
  const cohortsQuery = useCohorts('month');
  const [contextDismissed, setContextDismissed] = useState(false);
  const [trajectoryMetric, setTrajectoryMetric] = useState<TrajectoryMetricKey>('rmssd');

  const overview = overviewQuery.data;
  const days = useMemo(() => overview?.recentDays ?? [], [overview]);
  const det = insightsQuery.data;
  const cohorts = cohortsQuery.data;

  const recentSorted = useMemo(
    () => [...days].sort((a, b) => b.date.localeCompare(a.date)),
    [days],
  );

  const trajectory = useMemo(() => {
    const cohortRows = cohorts?.cohorts ?? [];
    const rows: {
      period: string;
      days: number;
      coveragePct: Numeric;
      readiness: Numeric;
      rmssd: Numeric;
      rhr: Numeric;
      tstMin: Numeric;
      strain: Numeric;
      sri: Numeric;
      sessions: number;
    }[] = cohortRows.length
      ? cohortRows.map((c: CohortRow) => ({
          period: c.month ?? c.period,
          days: c.days,
          coveragePct: c.coveragePct,
          readiness: c.readiness,
          rmssd: c.rmssd,
          rhr: c.rhr,
          tstMin: c.tstMin,
          strain: c.strain,
          sri: c.sri,
          sessions: c.sessions,
        }))
      : (det?.longitudinal?.monthlyCohorts ?? []).map((m) => ({
          period: m.month,
          days: m.days,
          coveragePct: m.coveragePct,
          readiness: m.readiness,
          rmssd: m.rmssd,
          rhr: m.rhr,
          tstMin: m.tstMin,
          strain: m.strain,
          sri: m.sri,
          sessions: m.sessions,
        }));
    return rows.sort((a, b) => a.period.localeCompare(b.period));
  }, [cohorts, det]);

  if (statusQuery.isError) {
    return (
      <ErrorState
        title="Backend status unavailable"
        error={statusQuery.error}
        onRetry={() => void statusQuery.refetch()}
      />
    );
  }
  if (overviewQuery.isError) {
    return (
      <ErrorState
        title="Overview unavailable"
        error={overviewQuery.error}
        onRetry={() => void overviewQuery.refetch()}
      />
    );
  }
  if (statusQuery.isLoading && !statusQuery.data) return <PageSkeleton />;
  if (overviewQuery.isLoading && !overviewQuery.data) return <PageSkeleton />;

  const hasData = statusQuery.data?.hasData ?? overview?.hasData ?? false;
  if (!hasData) return <Onboarding onNavigate={onNavigate} />;
  if (!overview) return <PageSkeleton />;

  const latest = overview.latestDay;
  const readiness = latest ? dayValue(latest, 'readiness') : null;
  const latestTst = latest ? dayValue(latest, 'tst_min') : null;
  const brief = overview.longitudinalBrief;
  const uploadRun = overview.latestUploadDiff;
  const diff = uploadRun?.diff;

  const autonomic = det?.autonomic;
  const sleepArch = det?.sleepArchitecture;
  const load = det?.loadAnalysis;
  const regimes: RegimeSummary[] = det?.longitudinal?.regimes ?? cohorts?.regimes ?? [];
  const periodCompare = det?.longitudinal?.periodComparison;
  const comparison = periodCompare?.last90dVsPrior90d ?? null;
  const slopes: SlopeResult[] = det?.longitudinal?.slopes ?? [];

  const priorities = buildPriorities({
    cards: overview.topInsights?.length ? overview.topInsights : det?.cards ?? [],
    autonomic,
    sleepArch: sleepArch ?? null,
    load,
    brief,
    regimes,
    comparison,
    slopes,
  });

  /* Context bar */
  const updatedDate = uploadRun?.createdAt
    ? fmtDay(uploadRun.createdAt)
    : diff?.newDaysMax
      ? fmtDay(diff.newDaysMax)
      : null;
  const uploadSummary = diff
    ? `${updatedDate ? `Updated ${updatedDate} · ` : ''}+${fmtCount(diff.newDays)} ${diff.newDays === 1 ? 'day' : 'days'}`
    : null;
  const calibratingRegime = [...regimes].reverse().find((r) => r.calibrating);
  const calibrationNotice = calibratingRegime
    ? `${/native|gen5/i.test(regimeLabel(calibratingRegime)) ? 'Gen5 band' : regimeLabel(calibratingRegime)} calibrating: ${calibratingRegime.days} of ${
        calibratingRegime.calibrationTarget > 0 ? calibratingRegime.calibrationTarget : 28
      } nights — historical WHOOP trends shown separately`
    : brief?.calibrating
      ? 'Newest sensor is calibrating — historical trends shown separately'
      : null;

  /* Trajectory chart */
  const trajMeta = METRICS[trajectoryMetric];
  const trajRaw = (row: (typeof trajectory)[number]): Numeric =>
    trajectoryMetric === 'tst_min'
      ? row.tstMin
      : trajectoryMetric === 'strain'
        ? row.strain
        : trajectoryMetric === 'rhr'
          ? row.rhr
          : row.rmssd;
  const trajValues = trajectory.map((row) => {
    const raw = trajRaw(row);
    return raw === null ? null : trajMeta.display ? trajMeta.display(raw) : raw;
  });
  const trajX = trajectory.map((row) => dayToSec(row.period.length === 7 ? `${row.period}-01` : row.period));
  const trajTrend = computeTrendLine(trajX, trajValues, { betterDirection: trajMeta.betterDirection });
  const trajUnit = trajMeta.displayUnit ?? trajMeta.unit;
  const trajTrendRate = (v: number) => `${fmtSigned(v, trajMeta.digits, trajUnit)}/mo`;
  const trajData = [trajX, trajValues, ...(trajTrend ? [trajTrend.values] : [])] as [
    number[],
    ...(number | null)[][],
  ];
  const trajSeries: ChartSeries[] = [
    {
      label: plainMetricLabel(trajectoryMetric),
      color: trajMeta.color,
      width: 2,
      fill: `${trajMeta.color}12`,
    },
    ...(trajTrend
      ? [{ label: 'Trend', color: trajTrend.strokeColor, width: 2, dash: [6, 4] as number[] }]
      : []),
  ];
  const trajTooltip = (idx: number): TooltipContent | null => {
    const row = trajectory[idx];
    if (!row) return null;
    const raw = trajRaw(row);
    const trendValue = trajTrend?.values[idx] ?? null;
    return {
      title: monthLabel(row.period),
      subtitle: `${row.days} days · ${fmtPct(row.coveragePct, 0)} coverage`,
      rows: [
        {
          label: plainMetricLabel(trajectoryMetric),
          value: fmtTrajectoryValue(trajectoryMetric, raw, true),
          color: trajMeta.color,
        },
        ...(trendValue !== null
          ? [
              {
                label: 'Trend',
                value: `${fmtNumber(trendValue, trajMeta.digits)}${trajUnit ? ` ${trajUnit}` : ''}`,
                color: trajTrend!.strokeColor,
              },
            ]
          : []),
        { label: 'Sessions', value: fmtCount(row.sessions), color: '#9BA7B8' },
      ],
    };
  };
  const trajDelta = comparison?.deltas?.[trajectoryMetric] ?? null;

  /* Domain cards */
  const last7 = recentSorted.slice(0, 7);
  const hrv7d = mean(last7.map((d) => dayValue(d, 'rmssd')));
  const rhr7d = mean(last7.map((d) => dayValue(d, 'rhr')));
  const recoveryHrv = hrv7d ?? (latest ? dayValue(latest, 'rmssd') : null);
  const recoveryRhr = rhr7d ?? autonomic?.rhr7 ?? (latest ? dayValue(latest, 'rhr') : null);

  const autoPattern = autonomic?.pattern ?? brief?.autonomicPattern;
  const autoCalibrating = autonomic?.calibrating ?? brief?.calibrating ?? !autonomic;
  const recoveryTone: StatusTone = autoCalibrating || !autoPattern || autoPattern === 'calibrating'
    ? 'learning'
    : autoPattern === 'adapted'
      ? 'good'
      : autoPattern === 'maladaptation_watch'
        ? 'attention'
        : autoPattern === 'overload_watch'
          ? 'watch'
          : 'learning';

  const sleepAverage = sleepArch?.avgTstMin ?? mean(last7.map((d) => dayValue(d, 'tst_min'))) ?? latestTst;
  const sleepConsistency = sleepArch?.consistencyScore ?? null;
  const weekendShift = sleepArch?.socialJetlagMin ?? brief?.socialJetlagMin ?? null;
  const sleepTone: StatusTone =
    !sleepArch || sleepAverage === null
      ? 'learning'
      : (sleepConsistency !== null && sleepConsistency < 65) || Math.abs(weekendShift ?? 0) >= 60
        ? 'watch'
        : 'good';

  const loadZone = (load?.uncoupledZone ?? '').toLowerCase();
  const variety = load?.zonePolarization;
  const varietyStatus = variety?.available
    ? variety.note || 'Mixed training intensities'
    : null;
  const trainingTone: StatusTone = !load || !loadZone || loadZone === 'calibrating' || loadZone === 'unknown'
    ? 'learning'
    : loadZone === 'overreaching'
      ? 'attention'
      : load.monotonyFlagged || loadZone === 'building' || loadZone === 'overload_watch'
        ? 'watch'
        : 'good';
  const workoutImpacts = det?.workoutImpacts ?? [];
  const workoutTotal90d = workoutImpacts.reduce(
    (acc, w) => acc + (Number.isFinite(w.count) ? w.count : 0),
    0,
  );
  const workouts90d = workoutTotal90d > 0 ? workoutTotal90d : null;

  return (
    <div className="anim-in space-y-4">
      {/* Subtle single-line context bar */}
      {!contextDismissed && (uploadSummary || calibrationNotice) ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border border-line/70 bg-surface/50 px-3 py-2 text-[12px] text-dim">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {uploadSummary ? (
              <span className="tnum inline-flex items-center gap-1.5">
                <UploadCloud size={12} className="text-muted" />
                {uploadSummary}
              </span>
            ) : null}
            {uploadSummary && calibrationNotice ? <span className="hidden h-3 w-px bg-line sm:inline-block" /> : null}
            {calibrationNotice ? (
              <span className="inline-flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 rounded-full bg-amber" aria-hidden="true" />
                {calibrationNotice}
              </span>
            ) : null}
          </div>
          <div className="ml-auto flex items-center gap-1">
            <button
              type="button"
              onClick={() => onNavigate('data')}
              className="ring-focus inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[12px] font-medium text-dim transition-colors hover:text-ink"
            >
              Data &amp; Uploads <ChevronRight size={12} />
            </button>
            <button
              type="button"
              onClick={() => setContextDismissed(true)}
              aria-label="Dismiss context bar"
              className="ring-focus grid h-6 w-6 place-items-center rounded-md text-muted transition-colors hover:bg-white/5 hover:text-ink"
            >
              <X size={13} />
            </button>
          </div>
        </div>
      ) : null}

      {/* Above-the-fold hero split */}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)]">
        {/* Left: What to focus on */}
        <section className="surface flex flex-col p-4 sm:p-5">
          <div>
            <h2 className="text-[15px] font-semibold text-ink">What to focus on</h2>
            <p className="mt-1 text-[12.5px] text-muted">Ranked from your latest 90-day signals.</p>
          </div>

          {priorities.length > 0 ? (
            <div className="mt-3 flex-1 divide-y divide-line">
              {priorities.map((item) => (
                <div key={item.id} className="py-3.5 first:pt-1.5 last:pb-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge tone={item.tone} size="sm" />
                    <h3 className="text-[14px] font-semibold leading-snug text-ink">{item.title}</h3>
                  </div>
                  <p className="mt-1.5 line-clamp-2 text-[13px] leading-relaxed text-body">{item.body}</p>
                  {item.action ? (
                    <p className="mt-1 text-[12.5px] leading-relaxed text-dim">
                      <span className="font-medium text-emerald">Try:</span> {item.action}
                    </p>
                  ) : null}
                </div>
              ))}
            </div>
          ) : (
            <div className="mt-4 flex-1 space-y-3">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-[64px] rounded-lg" />
              ))}
            </div>
          )}

          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-4">
            <Button
              variant="primary"
              size="sm"
              onClick={() => onNavigate('insights', { params: { tab: 'briefs' } })}
            >
              Open Offline Brief
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => onNavigate('trends', { params: { metric: 'rmssd', range: '90d' } })}
              icon={<ArrowUpRight size={13} />}
            >
              Explore Trends
            </Button>
          </div>
        </section>

        {/* Right: Long-term trajectory chart */}
        <section className="surface flex flex-col p-4 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-[15px] font-semibold text-ink">Long-term trajectory</h2>
              <p className="mt-1 text-[12.5px] text-muted">Monthly averages across your full history.</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <TrendPill
                trend={trajTrend}
                options={{ formatRate: trajTrendRate, betterDirection: trajMeta.betterDirection }}
              />
              <span className="tnum inline-flex items-center gap-1 rounded-full border border-line bg-raised/60 px-2.5 py-1 text-[11.5px] text-dim">
                90d vs prior 90d
                {trajDelta !== null ? ` · ${metricDeltaText(trajectoryMetric, trajDelta)}` : ''}
              </span>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => onNavigate('trends', { params: { metric: trajectoryMetric, range: 'all' } })}
                icon={<ArrowUpRight size={13} />}
              >
                Open in Trends
              </Button>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-1.5" role="group" aria-label="Trajectory metric">
            {TRAJECTORY_METRICS.map((m) => {
              const active = m.key === trajectoryMetric;
              return (
                <button
                  key={m.key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setTrajectoryMetric(m.key)}
                  className={`ring-focus inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12px] font-medium transition-colors ${
                    active
                      ? 'border-line-strong bg-elevated text-ink'
                      : 'border-line bg-transparent text-muted hover:text-ink'
                  }`}
                >
                  <span
                    className="h-1.5 w-1.5 rounded-full"
                    style={{ background: active ? METRICS[m.key].color : '#4A5266' }}
                  />
                  {m.label}
                </button>
              );
            })}
          </div>

          <div className="mt-4 flex-1">
            {cohortsQuery.isLoading && !cohorts && trajectory.length === 0 ? (
              <Skeleton className="h-[270px] w-full rounded-xl" />
            ) : trajectory.length > 0 ? (
              <UPlotChart
                data={trajData}
                series={trajSeries}
                height={270}
                xTick="day"
                tooltip={trajTooltip}
                showLegend={false}
                yFmt={(v) => fmtNumber(v, trajMeta.digits)}
              />
            ) : (
              <div className="flex h-[270px] items-center justify-center rounded-xl border border-dashed border-line text-[12.5px] text-muted">
                No monthly history yet — import at least a few weeks of daily data.
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Below the fold: three domain cards */}
      <section>
        <SectionHeader
          title="Recovery, sleep & training"
          subtitle="Where things stand across your three main domains."
        />
        <div className="grid gap-4 md:grid-cols-3">
          <DomainCard
            title="Recovery"
            icon={<HeartPulse size={15} />}
            tone={recoveryTone}
            note={autonomic?.whatItMeans || brief?.whatItMeans}
            linkLabel="Open HRV trends"
            onOpen={() => onNavigate('trends', { params: { metric: 'rmssd', range: '90d' } })}
          >
            <div className="grid grid-cols-2 gap-4">
              <Stat
                label="HRV (7-day avg)"
                value={fmtNumber(recoveryHrv, 1)}
                unit="ms"
                sub={
                  comparison?.deltas?.rmssd != null
                    ? `${metricDeltaText('rmssd', comparison.deltas.rmssd)} vs prior 90d`
                    : 'No prior 90-day window'
                }
              />
              <Stat
                label="Resting HR (7-day avg)"
                value={fmtNumber(recoveryRhr, 0)}
                unit="bpm"
                sub={
                  comparison?.deltas?.rhr != null
                    ? `${metricDeltaText('rhr', comparison.deltas.rhr)} vs prior 90d`
                    : 'No prior 90-day window'
                }
              />
            </div>
          </DomainCard>

          <DomainCard
            title="Sleep"
            icon={<Moon size={15} />}
            tone={sleepTone}
            note={sleepArch?.whatItMeans}
            linkLabel="Open sleep details"
            onOpen={() => onNavigate('sleep', { params: { window: '90d' } })}
          >
            <div className="grid grid-cols-3 gap-3">
              <Stat label="Nightly average" value={fmtDurationMin(sleepAverage)} />
              <Stat
                label="Schedule consistency"
                value={fmtNumber(sleepConsistency, 0)}
                unit={sleepConsistency !== null ? '/100' : undefined}
              />
              <Stat label="Weekend shift" value={fmtSignedCompactMin(weekendShift)} />
            </div>
          </DomainCard>

          <DomainCard
            title="Training"
            icon={<Dumbbell size={15} />}
            tone={trainingTone}
            note={load?.whatItMeans || brief?.summary90d}
            linkLabel="Open training details"
            onOpen={() => onNavigate('sleep', { params: { window: '90d' } })}
          >
            <div className="grid grid-cols-3 gap-3">
              <Stat
                label="Weekly load"
                value={fmtNumber(load?.weeklyLoad ?? null, 1)}
                sub={load ? `Balance: ${humanZone(load.uncoupledZone)}` : 'Calibrating'}
              />
              <Stat
                label="Workouts (30d)"
                value={fmtCount(overview.workoutSummary30d?.count ?? null)}
                unit="sessions"
              />
              <Stat label="Workouts (90d)" value={fmtCount(workouts90d)} unit="sessions" />
            </div>
            {load ? (
              <p className="mt-3 truncate text-[12px] text-dim">
                Load balance: <span className="text-ink">{humanZone(load.uncoupledZone)}</span>
                {varietyStatus ? (
                  <>
                    {' '}
                    · Variety: <span className="text-ink">{varietyStatus}</span>
                  </>
                ) : null}
              </p>
            ) : null}
          </DomainCard>
        </div>
      </section>

      <MathDisclosure label="Show underlying math, latest day snapshot & sensor calibration">
        <div className="space-y-5">
          {latest ? (
            <div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <p className="text-[13px] font-medium text-ink">
                  {fmtDay(latest.date, { weekday: 'long', month: 'short', day: 'numeric' })}
                </p>
                <SourceBadge
                  source={latest.source}
                  deviceFamily={latest.deviceFamily}
                  imported={latest.imported}
                  algoVersion={latest.algoVersion}
                  compact
                />
              </div>
              <p className="tnum mt-1.5 text-[12px] leading-relaxed text-dim">
                Readiness {fmtNumber(readiness, 0)} · HRV {fmtNumber(latest ? dayValue(latest, 'rmssd') : null, 1)} ms ·
                Resting HR {fmtNumber(latest ? dayValue(latest, 'rhr') : null, 0)} bpm · Sleep {fmtDurationMin(latestTst)} ·
                Strain {fmtNumber(latest ? dayValue(latest, 'strain') : null, 1)}
              </p>
            </div>
          ) : null}

          <div className="grid gap-x-5 gap-y-3.5 sm:grid-cols-2 lg:grid-cols-3">
            <MathRow
              label="lnRMSSD (7-day)"
              value={fmtNumber(autonomic?.lnRmssd7d ?? null, 2)}
              sub={`60-day baseline ${fmtNumber(autonomic?.baseline60d ?? null, 2)}`}
            />
            <MathRow
              label="Smallest worthwhile change (SWC)"
              value={autonomic?.swc != null ? `±${fmtNumber(autonomic.swc, 3)}` : DASH}
              sub="Half of baseline standard deviation"
            />
            <MathRow
              label="HRV CV7"
              value={fmtPct(autonomic?.cv7 ?? null, 1)}
              sub={`Baseline ${fmtPct(autonomic?.baselineCv ?? null, 1)}`}
            />
            <MathRow
              label="EWMA load ratio"
              value={fmtNumber(
                load?.uncoupledEwma ?? load?.ewmaRatio ?? load?.uncoupledRatio ?? brief?.loadRatio ?? null,
                2,
              )}
              sub={load?.ewmaWarmupOk === false ? 'Warm-up under 28 days' : '7-day acute vs lagged chronic'}
            />
            <MathRow
              label="Foster monotony"
              value={fmtNumber(load?.monotony ?? brief?.monotony ?? null, 2)}
              sub={load?.monotonyFlagged ? 'Above personal 75th percentile' : load?.monotonyStatus || 'Normal range'}
            />
            <MathRow
              label="RHR (7-day)"
              value={`${fmtNumber(autonomic?.rhr7 ?? recoveryRhr, 1)} bpm`}
              sub={`60-day baseline ${fmtNumber(autonomic?.rhrBaseline60d ?? null, 1)}`}
            />
          </div>

          {regimes.length > 0 ? (
            <div>
              <p className="mb-3 text-[12.5px] font-medium text-ink">Sensor calibration</p>
              <div className="space-y-3.5">
                {regimes.map((r, idx) => {
                  const color = regimeColor(r, idx);
                  const target = r.calibrationTarget > 0 ? r.calibrationTarget : 28;
                  const pct = Math.max(0, Math.min(100, (r.days / target) * 100));
                  const name = /native|gen5/i.test(regimeLabel(r)) ? 'Gen5 band' : regimeLabel(r);
                  return (
                    <div key={`${r.source}-${r.deviceFamily}-${r.algoVersion}-${idx}`}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-ink">
                          <span className="h-1.5 w-1.5 rounded-full" style={{ background: color }} />
                          {name}
                        </span>
                        <StatusBadge
                          tone={r.calibrating ? 'learning' : 'good'}
                          size="sm"
                          label={r.calibrating ? `${r.days}/${target} nights` : `${r.days} days calibrated`}
                        />
                      </div>
                      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-white/[0.05]">
                        <span
                          className="block h-full rounded-full"
                          style={{ width: `${pct}%`, background: r.calibrating ? '#9BA7B8' : color }}
                        />
                      </div>
                      <p className="tnum mt-1.5 font-mono text-[11px] text-muted">
                        {r.from && r.to ? `${fmtDayShort(r.from)} → ${fmtDayShort(r.to)} · ` : ''}
                        {r.source}/{r.deviceFamily || 'unknown'}/v{r.algoVersion}
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}
        </div>
      </MathDisclosure>
    </div>
  );
}
