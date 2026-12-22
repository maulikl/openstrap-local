import { useMemo, type ReactNode } from 'react';
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  BatteryMedium,
  BedDouble,
  Brain,
  ChevronRight,
  Dumbbell,
  HeartPulse,
  Moon,
  Radio,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  UploadCloud,
  Wind,
} from 'lucide-react';
import UPlotChart, { type ChartSeries, type TooltipContent } from '../components/UPlotChart';
import { SourceBadge } from '../components/SourceBadge';
import { UploadPanel } from '../components/UploadPanel';
import { Button, DeltaBadge, ErrorState, Pill, SectionHeading, Skeleton } from '../components/ui';
import { useCohorts, useDeterministicInsights, useOverview, useStatus } from '../lib/hooks';
import { COLORS, METRICS, readinessZone, severityTone, type MetricKey } from '../lib/metrics';
import {
  DASH,
  dayToSec,
  fmtCount,
  fmtDayLong,
  fmtDayShort,
  fmtDurationMin,
  fmtNumber,
  fmtPct,
  fmtRelative,
  fmtSigned,
  fmtSignedMin,
  fmtSleepHours,
  fmtSpan,
} from '../lib/format';
import {
  dayValue,
  type CohortRow,
  type InsightCard,
  type Numeric,
  type RegimeSummary,
  type SlopeResult,
} from '../lib/types';
import type { Route } from '../lib/routes';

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
    <div className="space-y-5">
      <Skeleton className="h-[58px] w-full rounded-xl" />
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-[190px] rounded-xl" />
        ))}
      </div>
      <Skeleton className="h-[320px] w-full rounded-2xl" />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Small presentational helpers                                        */
/* ------------------------------------------------------------------ */

function autonomicState(pattern: string | undefined, calibrating?: boolean) {
  if (calibrating || !pattern || pattern === 'calibrating') {
    return { label: 'Calibrating', color: '#6B7488' };
  }
  switch (pattern) {
    case 'adapted':
      return { label: 'Adapted', color: COLORS.emerald };
    case 'overload_watch':
      return { label: 'Overload Watch', color: COLORS.amber };
    case 'maladaptation_watch':
      return { label: 'Maladaptation Watch', color: COLORS.rose };
    default:
      return { label: pattern.replace(/_/g, ' '), color: COLORS.cyan };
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

function slopeText(metricKey: string, slope: number | null): string {
  if (slope === null) return DASH;
  const digits = metricKey === 'strain' ? 2 : 1;
  const meta = METRICS[metricKey as MetricKey];
  const unit = metricKey === 'tst_min' ? 'min/mo' : meta?.unit ? `${meta.unit}/mo` : '/mo';
  return fmtSigned(slope, digits, unit);
}

function slopeGood(metricKey: string, slope: number | null): boolean | null {
  if (slope === null) return null;
  const dir = METRICS[metricKey as MetricKey]?.betterDirection ?? 'neutral';
  if (dir === 'neutral') return null;
  return dir === 'up' ? slope > 0 : slope < 0;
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

function MiniStat({
  label,
  value,
  sub,
  accent,
}: {
  label: string;
  value: string;
  sub?: ReactNode;
  accent?: string;
}) {
  return (
    <div className="min-w-0">
      <p className="text-[8.5px] font-medium uppercase tracking-[0.1em] text-faint">{label}</p>
      <p className="tnum mt-0.5 truncate font-mono text-[12px]" style={{ color: accent ?? '#C6CEDB' }}>
        {value}
      </p>
      {sub ? <p className="truncate font-mono text-[8.5px] text-faint">{sub}</p> : null}
    </div>
  );
}

function BriefCard({
  icon,
  eyebrow,
  headline,
  badge,
  metrics,
  whatItMeans,
  whatToTry,
  children,
}: {
  icon: ReactNode;
  eyebrow: string;
  headline: string;
  badge?: ReactNode;
  metrics: ReactNode;
  whatItMeans?: string;
  whatToTry?: string;
  children?: ReactNode;
}) {
  return (
    <section className="surface flex flex-col p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="grid h-7 w-7 place-items-center rounded-lg border border-line bg-raised text-dim">
            {icon}
          </span>
          <div>
            <p className="text-[8.5px] font-semibold uppercase tracking-[0.12em] text-faint">{eyebrow}</p>
            <h3 className="mt-0.5 text-[12.5px] font-semibold leading-snug text-ink">{headline}</h3>
          </div>
        </div>
        {badge}
      </div>
      <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2.5 border-y border-line py-2.5">{metrics}</div>
      {children}
      {whatItMeans ? (
        <div className="mt-2.5">
          <p className="text-[8.5px] font-semibold uppercase tracking-[0.1em] text-faint">What this means</p>
          <p className="mt-0.5 text-[10.5px] leading-relaxed text-muted">{whatItMeans}</p>
        </div>
      ) : null}
      {whatToTry ? (
        <div className="mt-2">
          <p className="text-[8.5px] font-semibold uppercase tracking-[0.1em] text-emerald/80">What to try</p>
          <p className="mt-0.5 text-[10.5px] leading-relaxed text-dim">{whatToTry}</p>
        </div>
      ) : null}
    </section>
  );
}

function LongitudinalInsightCard({
  card,
  onOpen,
}: {
  card: InsightCard;
  onOpen?: () => void;
}) {
  const tone = severityTone(card.severity);
  return (
    <article className="surface relative overflow-hidden p-4">
      <span className="absolute inset-y-0 left-0 w-[2px]" style={{ background: tone.color }} />
      <div className="flex items-start gap-3">
        <span
          className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg"
          style={{ background: tone.bg, color: tone.color, border: `1px solid ${tone.border}` }}
        >
          <Brain size={13} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[9px] font-semibold uppercase tracking-[0.12em]" style={{ color: tone.color }}>
              {card.severity}
            </span>
            <span className="text-[9px] uppercase tracking-[0.12em] text-faint">· {card.category}</span>
            {card.metric ? (
              <span className="ml-auto rounded border border-line bg-raised px-1.5 py-px font-mono text-[9px] text-faint">
                {card.metric}
              </span>
            ) : null}
          </div>
          <p className="mt-1 text-[13px] font-medium leading-snug text-ink">{card.title}</p>
          <p className="mt-1 text-[11.5px] leading-relaxed text-muted">{card.detail}</p>
          {card.whatItMeans ? (
            <div className="mt-2.5 rounded-lg border border-line/70 bg-[#0A0D13] px-2.5 py-2">
              <p className="text-[8.5px] font-semibold uppercase tracking-[0.1em] text-faint">What this means</p>
              <p className="mt-0.5 text-[10.5px] leading-relaxed text-dim">{card.whatItMeans}</p>
            </div>
          ) : null}
          {card.whatToTry ? (
            <div className="mt-1.5 rounded-lg border border-emerald/20 bg-emerald/[0.035] px-2.5 py-2">
              <p className="text-[8.5px] font-semibold uppercase tracking-[0.1em] text-emerald/80">What to try</p>
              <p className="mt-0.5 text-[10.5px] leading-relaxed text-dim">{card.whatToTry}</p>
            </div>
          ) : null}
          {card.evidence ? (
            <p className="mt-2 truncate rounded border border-line/70 bg-[#0A0D13] px-2 py-1 font-mono text-[9.5px] text-faint">
              {card.evidence}
            </p>
          ) : null}
          {onOpen ? (
            <button
              type="button"
              onClick={onOpen}
              className="ring-focus mt-2 inline-flex items-center gap-1 text-[10px] font-medium text-muted transition-colors hover:text-ink"
            >
              Open in Insights Studio <ChevronRight size={11} />
            </button>
          ) : null}
        </div>
      </div>
    </article>
  );
}

/* ------------------------------------------------------------------ */
/* Main page                                                           */
/* ------------------------------------------------------------------ */

export function OverviewPage({
  onNavigate,
  onSelectDay,
}: {
  onNavigate: (r: Route) => void;
  onSelectDay: (date: string) => void;
}) {
  const statusQuery = useStatus();
  const overviewQuery = useOverview();
  const insightsQuery = useDeterministicInsights('90');
  const cohortsQuery = useCohorts('month');

  const overview = overviewQuery.data;
  const days = useMemo(() => overview?.recentDays ?? [], [overview]);
  const det = insightsQuery.data;
  const cohorts = cohortsQuery.data;

  const recentDesc = useMemo(
    () => [...days].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 14),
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
    const toDay = (period: string) => (period.length === 7 ? `${period}-01` : period);
    const x = rows.map((r) => dayToSec(toDay(r.period)));
    const data = [
      x,
      rows.map((r) => r.readiness),
      rows.map((r) => r.rmssd),
      rows.map((r) => r.rhr),
    ] as [number[], (number | null)[], (number | null)[], (number | null)[]];
    return { rows, data };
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
  const zone = readinessZone(readiness);
  const baselines = overview.baselines28d ?? {};
  const deltas = overview.deltas ?? {};
  const band = overview.bandStatus;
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
  const comparisonMetrics = ['readiness', 'rmssd', 'rhr', 'tst_min', 'strain'];

  const autoPattern = autonomic?.pattern ?? brief?.autonomicPattern;
  const autoState = autonomicState(autoPattern, autonomic?.calibrating || brief?.calibrating);
  const autoHeadline = autonomic?.headline || brief?.headline || 'Recovery baseline is calibrating';
  const autoMeaning =
    autonomic?.whatItMeans ||
    brief?.whatItMeans ||
    'Same-sensor HRV and resting-HR baselines are still building.';
  const autoTry = autonomic?.whatToTry || brief?.whatToTry || 'Keep wearing your band consistently overnight.';

  const sleepHeadline = sleepArch?.headline || 'Sleep regularity is building';
  const sleepMeaning = sleepArch?.whatItMeans || 'Not enough nights yet to describe sleep regularity and body clock.';
  const sleepTry = sleepArch?.whatToTry || 'Keep a steady bedtime and wake window for the next two weeks.';

  const loadHeadline = load?.headline || 'Training load is still calibrating';
  const loadMeaning =
    load?.whatItMeans || brief?.summary90d || 'Not enough same-sensor strain history yet to judge load balance.';
  const loadTry = load?.whatToTry || 'Keep progressing gradually and aim for a steady weekly load.';

  const insights = overview.topInsights?.length ? overview.topInsights.slice(0, 4) : det?.cards?.slice(0, 4) ?? [];

  const trajectorySeries: ChartSeries[] = [
    { label: 'Readiness', color: COLORS.emerald, width: 1.9 },
    { label: 'HRV (RMSSD)', color: COLORS.cyan, width: 1.6 },
    { label: 'Resting HR', color: COLORS.coral, width: 1.6, scale: 'y2' },
  ];

  const trajectoryTooltip = (idx: number): TooltipContent | null => {
    const row = trajectory.rows[idx];
    if (!row) return null;
    return {
      title: row.period,
      subtitle: `${row.days} days · ${fmtPct(row.coveragePct, 0)} coverage`,
      rows: [
        { label: 'Readiness', value: fmtNumber(row.readiness, 0), color: COLORS.emerald },
        { label: 'HRV', value: `${fmtNumber(row.rmssd, 1)} ms`, color: COLORS.cyan },
        { label: 'Resting HR', value: `${fmtNumber(row.rhr, 0)} bpm`, color: COLORS.coral },
        { label: 'Sleep', value: fmtSleepHours(row.tstMin), color: COLORS.violet },
        { label: 'Strain', value: fmtNumber(row.strain, 1), color: COLORS.orange },
        { label: 'Interval-SRI', value: fmtNumber(row.sri, 0), color: COLORS.teal },
        { label: 'Sessions', value: fmtCount(row.sessions), color: '#98A2B3' },
      ],
    };
  };

  return (
    <div className="anim-in space-y-5">
      {/* Since last upload */}
      {diff ? (
        <section className="surface flex flex-wrap items-center gap-x-4 gap-y-2 border-emerald/20 bg-emerald/[0.025] px-4 py-2.5">
          <Pill color={COLORS.emerald}>
            <UploadCloud size={10} /> SINCE LAST UPLOAD
          </Pill>
          <span className="tnum font-mono text-[11px] text-dim">
            +{fmtCount(diff.newDays)} new {diff.newDays === 1 ? 'day' : 'days'}
            {diff.newDaysMin && diff.newDaysMax
              ? ` · ${fmtDayShort(diff.newDaysMin)} → ${fmtDayShort(diff.newDaysMax)}`
              : ''}
          </span>
          {diff.updatedDays > 0 ? (
            <span className="tnum font-mono text-[10.5px] text-muted">{diff.updatedDays} updated</span>
          ) : null}
          <span className="tnum font-mono text-[10.5px] text-muted">
            +{fmtCount(diff.newSessions)} sessions
          </span>
          {diff.newOneHzRows > 0 ? (
            <span className="tnum font-mono text-[10.5px] text-faint">
              +{fmtCount(diff.newOneHzRows)} 1 Hz rows
            </span>
          ) : null}
          {diff.newSeams?.length ? (
            <Pill color={COLORS.amber}>{diff.newSeams.length} new provenance seam(s)</Pill>
          ) : brief?.calibrating ? (
            <Pill color={COLORS.cyan}>Baseline calibrating</Pill>
          ) : null}
          <span className="ml-auto flex items-center gap-2">
            {uploadRun?.filename ? (
              <span className="hidden truncate font-mono text-[9.5px] text-faint sm:inline">{uploadRun.filename}</span>
            ) : null}
            <Button variant="ghost" size="sm" onClick={() => onNavigate('data')} icon={<ArrowUpRight size={12} />}>
              Data Manager
            </Button>
          </span>
        </section>
      ) : null}

      {/* Compact latest-day context strip */}
      <section className="surface flex flex-wrap items-center gap-x-5 gap-y-3 px-4 py-3">
        <div className="flex min-w-[210px] items-center gap-2.5">
          <span
            className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border font-mono text-[15px] font-semibold"
            style={{ color: zone.color, borderColor: `${zone.color}38`, background: `${zone.color}10` }}
          >
            {fmtNumber(readiness, 0)}
          </span>
          <div className="min-w-0">
            <p className="truncate text-[12px] font-medium text-ink">
              {latest ? fmtDayLong(latest.date) : 'No daily reading'}
            </p>
            <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
              {latest ? (
                <SourceBadge
                  source={latest.source}
                  deviceFamily={latest.deviceFamily}
                  imported={latest.imported}
                  algoVersion={latest.algoVersion}
                  compact
                />
              ) : null}
              <span className="text-[9.5px] text-faint">{zone.label} · latest day context</span>
            </div>
          </div>
        </div>

        <div className="flex flex-1 flex-wrap items-center gap-x-5 gap-y-2 border-l border-line pl-4">
          <MiniStat
            label="HRV"
            value={`${fmtNumber(latest ? dayValue(latest, 'rmssd') : null, 1)} ms`}
            sub={<DeltaBadge delta={deltas.rmssd} digits={1} compact suffix="" />}
            accent={METRICS.rmssd.color}
          />
          <div className="min-w-[92px]">
            <p className="text-[8.5px] font-medium uppercase tracking-[0.1em] text-faint">Resting HR</p>
            <p className="tnum mt-0.5 font-mono text-[12px]" style={{ color: METRICS.rhr.color }}>
              {fmtNumber(latest ? dayValue(latest, 'rhr') : null, 0)} bpm
            </p>
            <DeltaBadge delta={deltas.rhr} digits={1} positiveIsGood={false} compact suffix="" />
          </div>
          <MiniStat
            label="Sleep"
            value={fmtSleepHours(latestTst)}
            sub={latestTst !== null ? `${fmtNumber(latestTst, 0)} min · eff ${fmtPct(latest ? dayValue(latest, 'efficiency') : null, 0)}` : undefined}
            accent={METRICS.tst_min.color}
          />
          <MiniStat
            label="Strain"
            value={fmtNumber(latest ? dayValue(latest, 'strain') : null, 1)}
            sub={`28d base ${fmtNumber(baselines.strain, 1)}`}
            accent={METRICS.strain.color}
          />
          <MiniStat
            label="Gen5 band"
            value={band?.latestBatteryPct != null ? fmtPct(band.latestBatteryPct, 0) : DASH}
            sub={band ? `${fmtSpan(band.oneHzSpanHours)} 1 Hz · ${fmtRelative(band.lastSeenTsMs)}` : 'no band telemetry'}
            accent={COLORS.teal}
          />
        </div>

        <Button variant="secondary" size="sm" onClick={() => onNavigate('trends')} icon={<ArrowUpRight size={13} />}>
          Explore Trends
        </Button>
      </section>

      {/* Longitudinal status brief */}
      <section>
        <SectionHeading
          eyebrow="Longitudinal status brief"
          title="Recovery patterns, body clock, pacing & provenance"
          subtitle="Plain-English synthesis of your 90-day deterministic engine — baselines stay within the same sensor regime."
        />
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          <BriefCard
            icon={<HeartPulse size={13} className="text-cyan" />}
            eyebrow="Autonomic & recovery"
            headline={autoHeadline}
            badge={<Pill color={autoState.color}>{autoState.label.toUpperCase()}</Pill>}
            metrics={
              <>
                <MiniStat
                  label="lnRMSSD 7d"
                  value={fmtNumber(autonomic?.lnRmssd7d ?? null, 2)}
                  sub={`60d base ${fmtNumber(autonomic?.baseline60d ?? null, 2)}`}
                  accent={METRICS.ln_rmssd.color}
                />
                <MiniStat
                  label="SWC"
                  value={autonomic?.swc != null ? `±${fmtNumber(autonomic.swc, 3)}` : DASH}
                  sub="smallest worthwhile change"
                />
                <MiniStat
                  label="HRV CV7"
                  value={fmtPct(autonomic?.cv7 ?? null, 1)}
                  sub={`base ${fmtPct(autonomic?.baselineCv ?? null, 1)}`}
                  accent={COLORS.amber}
                />
                <MiniStat
                  label="RHR 7d"
                  value={`${fmtNumber(autonomic?.rhr7 ?? null, 1)} bpm`}
                  sub={`60d base ${fmtNumber(autonomic?.rhrBaseline60d ?? null, 1)}`}
                  accent={METRICS.rhr.color}
                />
              </>
            }
            whatItMeans={autoMeaning}
            whatToTry={autoTry}
          />

          <BriefCard
            icon={<Moon size={13} className="text-violet" />}
            eyebrow="Sleep & body clock"
            headline={sleepHeadline}
            badge={
              <Pill color={COLORS.violet}>
                SRI {fmtNumber(sleepArch?.intervalSri ?? brief?.sri ?? null, 0)}
              </Pill>
            }
            metrics={
              <>
                <MiniStat
                  label="Interval-SRI"
                  value={fmtNumber(sleepArch?.intervalSri ?? brief?.sri ?? null, 0)}
                  sub={`${sleepArch?.sriPairs ?? 0} consecutive pairs`}
                  accent={COLORS.teal}
                />
                <MiniStat
                  label="Social jetlag"
                  value={fmtSignedMin(sleepArch?.socialJetlagMin ?? brief?.socialJetlagMin ?? null, 0)}
                  sub={`${sleepArch?.socialJetlagFreeNights ?? 0} free / ${sleepArch?.socialJetlagWorkNights ?? 0} work nights`}
                  accent={COLORS.amber}
                />
                <MiniStat
                  label="Bedtime SD"
                  value={sleepArch?.onsetSdMin != null ? `±${fmtNumber(sleepArch.onsetSdMin, 0)} min` : DASH}
                  sub="28d circular SD"
                />
                <MiniStat
                  label="Wake SD"
                  value={sleepArch?.offsetSdMin != null ? `±${fmtNumber(sleepArch.offsetSdMin, 0)} min` : DASH}
                  sub="28d circular SD"
                />
              </>
            }
            whatItMeans={sleepMeaning}
            whatToTry={sleepTry}
          />

          <BriefCard
            icon={<TrendingUp size={13} className="text-orange" />}
            eyebrow="Training load & pacing"
            headline={loadHeadline}
            badge={
              <Pill
                color={
                  load?.uncoupledZone === 'overreaching'
                    ? COLORS.rose
                    : load?.uncoupledZone === 'optimal'
                      ? COLORS.emerald
                      : load?.uncoupledZone === 'building'
                        ? COLORS.sky
                        : '#6B7488'
                }
              >
                {(load?.uncoupledZone || 'calibrating').replace(/_/g, ' ').toUpperCase()}
              </Pill>
            }
            metrics={
              <>
                <MiniStat
                  label="EWMA load ratio"
                  value={fmtNumber(load?.uncoupledEwma ?? load?.ewmaRatio ?? load?.uncoupledRatio ?? brief?.loadRatio ?? null, 2)}
                  sub={load?.ewmaWarmupOk === false ? 'warm-up < 28d' : 'uncoupled 7d : lagged chronic'}
                  accent={COLORS.orange}
                />
                <MiniStat
                  label="Foster monotony"
                  value={fmtNumber(load?.monotony ?? brief?.monotony ?? null, 2)}
                  sub={load?.monotonyFlagged ? 'above personal p75' : load?.monotonyStatus || 'normal range'}
                  accent={load?.monotonyFlagged ? COLORS.amber : undefined}
                />
                <MiniStat
                  label="Weekly load Δ"
                  value={fmtSigned(load?.weeklyLoadDeltaPct ?? null, 0, '%')}
                  sub={`week load ${fmtNumber(load?.weeklyLoad ?? null, 1)}`}
                  accent={
                    load?.weeklyLoadDeltaPct != null && load.weeklyLoadDeltaPct > 25 ? COLORS.amber : undefined
                  }
                />
                <MiniStat
                  label="Foster strain"
                  value={fmtNumber(load?.fosterStrain ?? null, 0)}
                  sub="load × monotony"
                />
              </>
            }
            whatItMeans={loadMeaning}
            whatToTry={loadTry}
          />

          <BriefCard
            icon={<ShieldCheck size={13} className="text-teal" />}
            eyebrow="Sensor regimes & calibration"
            headline={
              regimes.length > 0
                ? `${regimes.length} provenance regime${regimes.length === 1 ? '' : 's'}`
                : 'No provenance regimes yet'
            }
            badge={
              <Pill color={brief?.calibrating || regimes.some((r) => r.calibrating) ? COLORS.amber : COLORS.emerald}>
                {brief?.calibrating || regimes.some((r) => r.calibrating) ? 'CALIBRATING' : 'CALIBRATED'}
              </Pill>
            }
            metrics={
              regimes.length === 0 ? (
                <p className="col-span-2 text-[10.5px] leading-relaxed text-muted">
                  Import history to see source/device/algorithm regimes. Baselines never blend across devices.
                </p>
              ) : (
                <div className="col-span-2 space-y-2.5">
                  {regimes.map((r, idx) => {
                    const color = regimeColor(r, idx);
                    const target = r.calibrationTarget > 0 ? r.calibrationTarget : 28;
                    const pct = Math.max(0, Math.min(100, (r.days / target) * 100));
                    return (
                      <div key={`${r.source}-${r.deviceFamily}-${r.algoVersion}-${idx}`}>
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-[10.5px] font-medium text-dim">
                            <span className="h-1.5 w-1.5 rounded-full" style={{ background: color }} />
                            {regimeLabel(r)}
                          </span>
                          <Pill color={r.calibrating ? COLORS.amber : COLORS.emerald} className="!text-[8.5px]">
                            {r.calibrating ? `${r.days}/${target}d calibrating` : `${r.days}d calibrated`}
                          </Pill>
                        </div>
                        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-white/[0.05]">
                          <span
                            className="block h-full rounded-full"
                            style={{ width: `${pct}%`, background: r.calibrating ? COLORS.amber : color }}
                          />
                        </div>
                        <p className="mt-1 font-mono text-[8.5px] text-faint">
                          {r.from && r.to ? `${fmtDayShort(r.from)} → ${fmtDayShort(r.to)} · ` : ''}
                          {r.source}/{r.deviceFamily || 'unknown'}/v{r.algoVersion}
                        </p>
                      </div>
                    );
                  })}
                </div>
              )
            }
            whatItMeans="Baselines and load ratios are computed inside each source/device/algorithm regime so historical WHOOP exports and native Gen5 capture are never blended silently."
            whatToTry="Let the newest sensor regime reach its 28-day calibration target before comparing it directly with older history."
          />
        </div>
      </section>

      {/* Multi-month trajectory & period comparison */}
      <section>
        <SectionHeading
          eyebrow="Multi-month trajectory"
          title="90-day shift, monthly cohorts & Theil-Sen slopes"
          subtitle={
            comparison?.currentFrom && comparison?.currentTo
              ? `Current ${comparison.currentFrom} → ${comparison.currentTo} vs prior ${comparison.priorFrom} → ${comparison.priorTo}`
              : 'Comparing the most recent 90 days against the prior 90 days.'
          }
          action={
            <Button variant="secondary" size="sm" onClick={() => onNavigate('trends')} icon={<ArrowUpRight size={13} />}>
              Open Trends
            </Button>
          }
        />

        <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-5">
          {comparisonMetrics.map((key) => {
            const meta = METRICS[key as MetricKey];
            const delta = comparison?.deltas?.[key] ?? null;
            const pct = comparison?.pctDeltas?.[key] ?? null;
            const slope = slopes.find((s) => s.metric === key) ?? null;
            const slopeValue = slope?.slopePerMonth ?? null;
            const good = slopeGood(key, slopeValue);
            const slopeColor = good === null ? '#6B7488' : good ? COLORS.emerald : COLORS.rose;
            const df = deltaFormat(key);
            const Arrow = slopeValue != null && slopeValue < 0 ? ArrowDownRight : ArrowUpRight;
            return (
              <div key={key} className="surface p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[9.5px] font-medium uppercase tracking-[0.09em] text-muted">
                    <span className="h-1.5 w-1.5 rounded-full" style={{ background: meta.color }} />
                    {meta.short}
                  </span>
                  {slope?.meaningful ? <Pill color={COLORS.cyan} className="!text-[8px]">MEANINGFUL</Pill> : null}
                </div>
                <p className="tnum mt-2 font-mono text-[20px] font-semibold leading-none text-ink">
                  {fmtSigned(delta, df.digits, df.unit)}
                </p>
                <p className="tnum mt-1 font-mono text-[10px] text-muted">
                  {pct !== null ? `${fmtSigned(pct, 1, '%')} vs prior 90d` : 'No paired prior window'}
                </p>
                <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-line pt-2">
                  <span className="inline-flex items-center gap-1 font-mono text-[10px]" style={{ color: slopeColor }}>
                    {slopeValue != null ? <Arrow size={11} /> : null}
                    {slopeText(key, slopeValue)}
                  </span>
                  <span className="font-mono text-[8.5px] text-faint">
                    {slope ? `n=${slope.n} · ${slope.meaningful ? '> SWC' : 'within noise'}` : 'needs 45d'}
                  </span>
                </div>
                {slope?.interpretation ? (
                  <p className="mt-1.5 line-clamp-2 text-[9.5px] leading-relaxed text-faint" title={slope.interpretation}>
                    {slope.interpretation}
                  </p>
                ) : null}
              </div>
            );
          })}
        </div>

        <div className="mt-3 grid gap-4 xl:grid-cols-[1.35fr_0.65fr]">
          <div className="surface p-4 sm:p-5">
            <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="label">Monthly cohorts</p>
                <h3 className="mt-0.5 text-[14px] font-semibold text-ink">Readiness, HRV & resting HR trajectory</h3>
                <p className="mt-0.5 text-[10.5px] text-muted">
                  Monthly means across your full history · click a row to open the full explorer
                </p>
              </div>
              <Pill color={COLORS.indigo}>{trajectory.rows.length} months</Pill>
            </div>
            {cohortsQuery.isLoading && !cohorts ? (
              <Skeleton className="h-[250px] w-full rounded-xl" />
            ) : trajectory.rows.length > 0 ? (
              <UPlotChart
                data={trajectory.data}
                series={trajectorySeries}
                height={248}
                xTick="day"
                tooltip={trajectoryTooltip}
                showY2
                yFmt={(v) => fmtNumber(v, 0)}
                y2Fmt={(v) => fmtNumber(v, 0)}
              />
            ) : (
              <div className="flex h-[248px] items-center justify-center rounded-xl border border-dashed border-line text-[11px] text-muted">
                No monthly cohorts yet — import at least a few weeks of daily history.
              </div>
            )}
          </div>

          <div className="surface overflow-hidden">
            <div className="flex items-center justify-between border-b border-line px-4 py-3">
              <div>
                <p className="label">Cohort table</p>
                <h3 className="mt-0.5 text-[12.5px] font-semibold text-ink">Monthly rollup</h3>
              </div>
              <Pill color={COLORS.violet}>
                {comparison ? `${comparison.currentDays}/${comparison.priorDays}d` : DASH}
              </Pill>
            </div>
            <div className="max-h-[248px] overflow-auto">
              <table className="w-full border-collapse text-[10.5px]">
                <thead className="sticky top-0 z-10 bg-[#0B0F16] text-left">
                  <tr className="border-b border-line text-[8.5px] uppercase tracking-[0.08em] text-faint">
                    <th className="px-3 py-2 font-medium">Month</th>
                    <th className="px-2 py-2 text-right font-medium">Ready</th>
                    <th className="px-2 py-2 text-right font-medium">HRV</th>
                    <th className="px-2 py-2 text-right font-medium">RHR</th>
                    <th className="px-2 py-2 text-right font-medium">Sleep</th>
                    <th className="px-2 py-2 text-right font-medium">SRI</th>
                  </tr>
                </thead>
                <tbody>
                  {[...trajectory.rows].reverse().map((row) => (
                    <tr
                      key={row.period}
                      tabIndex={0}
                      onClick={() => onNavigate('trends')}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onNavigate('trends');
                        }
                      }}
                      className="ring-focus cursor-pointer border-b border-line/60 transition-colors last:border-b-0 hover:bg-white/[0.025]"
                      title="Open monthly trends"
                    >
                      <td className="whitespace-nowrap px-3 py-1.5 font-mono text-dim">
                        {row.period}
                        <span className="ml-1 text-[8.5px] text-faint">{row.days}d</span>
                      </td>
                      <td className="tnum px-2 py-1.5 text-right font-mono" style={{ color: COLORS.emerald }}>
                        {fmtNumber(row.readiness, 0)}
                      </td>
                      <td className="tnum px-2 py-1.5 text-right font-mono" style={{ color: COLORS.cyan }}>
                        {fmtNumber(row.rmssd, 1)}
                      </td>
                      <td className="tnum px-2 py-1.5 text-right font-mono" style={{ color: COLORS.coral }}>
                        {fmtNumber(row.rhr, 0)}
                      </td>
                      <td className="tnum px-2 py-1.5 text-right font-mono text-dim">{fmtSleepHours(row.tstMin)}</td>
                      <td className="tnum px-2 py-1.5 text-right font-mono text-dim">{fmtNumber(row.sri, 0)}</td>
                    </tr>
                  ))}
                  {trajectory.rows.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-3 py-8 text-center text-[10.5px] text-muted">
                        No monthly cohorts yet.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </section>

      {/* Top deterministic insights with plain-English meaning */}
      <section>
        <SectionHeading
          eyebrow="Deterministic engine · 90d"
          title="What the data means & what to try"
          subtitle="Evidence-backed local math with plain-English interpretation — no model, no cloud."
          action={
            <Button variant="secondary" size="sm" onClick={() => onNavigate('insights')} icon={<ArrowUpRight size={13} />}>
              Insights Studio
            </Button>
          }
        />
        {insightsQuery.isLoading && !det && insights.length === 0 ? (
          <div className="grid gap-3 md:grid-cols-2">
            {[0, 1].map((i) => (
              <Skeleton key={i} className="h-[180px] rounded-xl" />
            ))}
          </div>
        ) : insights.length > 0 ? (
          <div className="grid gap-3 md:grid-cols-2">
            {insights.map((card) => (
              <LongitudinalInsightCard key={card.id} card={card} onOpen={() => onNavigate('insights')} />
            ))}
          </div>
        ) : (
          <div className="surface flex items-center gap-3 p-5 text-[12px] text-muted">
            <Sparkles size={15} className="text-emerald" />
            Not enough history yet for deterministic insights. Keep importing snapshots.
          </div>
        )}
      </section>

      {/* Recent days */}
      {recentDesc.length > 0 ? (
        <section>
          <SectionHeading
            eyebrow="Daily log"
            title="Recent days"
            subtitle="Click any day to inspect scalars, sleep architecture and intraday curves."
          />
          <div className="flex gap-2 overflow-x-auto pb-1 no-scrollbar">
            {recentDesc.map((d) => {
              const r = dayValue(d, 'readiness');
              const dayZone = readinessZone(r);
              return (
                <button
                  key={d.date}
                  type="button"
                  onClick={() => onSelectDay(d.date)}
                  className="ring-focus group flex min-w-[116px] shrink-0 flex-col gap-1.5 rounded-xl border border-line bg-[#0B0F16]/80 px-3 py-2.5 text-left transition-colors hover:border-line-strong hover:bg-[#10161f]"
                  aria-label={`Open day detail for ${d.date}`}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[10px] text-muted">{fmtDayShort(d.date)}</span>
                    <ChevronRight size={11} className="text-faint transition-colors group-hover:text-dim" />
                  </span>
                  <span className="flex items-baseline gap-1.5">
                    <span
                      className="tnum font-mono text-[17px] font-semibold"
                      style={{ color: r === null ? '#4A5266' : dayZone.color }}
                    >
                      {fmtNumber(r, 0)}
                    </span>
                    <span className="text-[8.5px] uppercase tracking-wide text-faint">Ready</span>
                  </span>
                  <span className="truncate font-mono text-[9px] text-faint">
                    HRV {fmtNumber(dayValue(d, 'rmssd'), 1)} · RHR {fmtNumber(dayValue(d, 'rhr'), 0)}
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      ) : null}

      {/* Workout + band context footer cards (kept compact) */}
      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="surface flex items-center gap-3 p-3.5">
          <span className="grid h-8 w-8 place-items-center rounded-lg bg-orange/10 text-orange">
            <Dumbbell size={14} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[9px] uppercase tracking-[0.1em] text-faint">Workouts · 30d</p>
            <p className="tnum font-mono text-[13px] text-ink">
              {overview.workoutSummary30d ? fmtCount(overview.workoutSummary30d.count) : DASH}{' '}
              <span className="text-[9.5px] text-muted">sessions</span>
            </p>
          </div>
          <div className="text-right font-mono text-[9.5px] text-faint">
            <p>{overview.workoutSummary30d ? fmtDurationMin(overview.workoutSummary30d.totalMin) : DASH}</p>
            <p className="text-orange">{fmtNumber(overview.workoutSummary30d?.totalStrain ?? null, 1)} strain</p>
          </div>
        </div>
        <div className="surface flex items-center gap-3 p-3.5">
          <span className="grid h-8 w-8 place-items-center rounded-lg bg-violet/10 text-violet">
            <BedDouble size={14} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[9px] uppercase tracking-[0.1em] text-faint">Sleep · 28d median stages</p>
            <p className="tnum font-mono text-[13px] text-ink">
              {fmtPct(sleepArch?.deepPct28d ?? null, 0)} deep · {fmtPct(sleepArch?.remPct28d ?? null, 0)} REM
            </p>
          </div>
        </div>
        <div className="surface flex items-center gap-3 p-3.5">
          <span className="grid h-8 w-8 place-items-center rounded-lg bg-cyan/10 text-cyan">
            <Wind size={14} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[9px] uppercase tracking-[0.1em] text-faint">Autonomic native trackers</p>
            <p className="truncate font-mono text-[10px] text-dim">
              Dip {autonomic?.dipPct?.available ? `${fmtNumber(autonomic.dipPct.median7d ?? null, 1)}%` : `calibrating ${autonomic?.dipPct?.nights ?? 0}/${autonomic?.dipPct?.required ?? 14}`}
            </p>
            <p className="truncate font-mono text-[9px] text-faint">
              PRSA-DC {autonomic?.prsaDc?.available ? `${fmtNumber(autonomic.prsaDc.median ?? null, 1)} ms` : `calibrating ${autonomic?.prsaDc?.nights ?? 0}/${autonomic?.prsaDc?.required ?? 28}`}
            </p>
          </div>
        </div>
        <div className="surface flex items-center gap-3 p-3.5">
          <span className="grid h-8 w-8 place-items-center rounded-lg bg-teal/10 text-teal">
            <BatteryMedium size={14} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[9px] uppercase tracking-[0.1em] text-faint">Allostatic load proxy</p>
            <p className="tnum font-mono text-[13px] text-ink">
              {fmtNumber(det?.allostaticLoad?.score ?? null, 0)}
              <span className="text-[9.5px] text-muted"> /100 · {det?.allostaticLoad?.status || 'calibrating'}</span>
            </p>
          </div>
          <Activity size={14} className="text-teal" />
        </div>
      </section>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[10px] text-faint">
        <span className="inline-flex items-center gap-1.5">
          <UploadCloud size={11} /> Snapshot: {statusQuery.data?.latestSnapshot?.filename ?? 'local archive'}
        </span>
        <span className="font-mono">
          {statusQuery.data
            ? `${statusQuery.data.counts.nativeDays} native · ${statusQuery.data.counts.importedDays} imported days`
            : DASH}
        </span>
      </div>
    </div>
  );
}
