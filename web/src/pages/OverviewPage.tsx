import { useMemo, useState, type ReactNode } from 'react';
import {
  ArrowUpRight,
  BatteryMedium,
  BedDouble,
  ChevronRight,
  Dumbbell,
  Radio,
  Sparkles,
  UploadCloud,
  Wind,
} from 'lucide-react';
import UPlotChart, { type ChartSeam, type TooltipContent } from '../components/UPlotChart';
import { RadialGauge } from '../components/RadialGauge';
import { Sparkline } from '../components/Sparkline';
import { InsightCardView } from '../components/InsightCard';
import { SourceBadge } from '../components/SourceBadge';
import { UploadPanel } from '../components/UploadPanel';
import { Button, DeltaBadge, ErrorState, Pill, SectionHeading, Segmented, Skeleton } from '../components/ui';
import { useOverview, useStatus } from '../lib/hooks';
import { METRICS, readinessZone, type MetricKey } from '../lib/metrics';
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
  fmtSleepHours,
  fmtSpan,
} from '../lib/format';
import { dayValue, type DaySummary } from '../lib/types';
import type { Route } from '../lib/routes';

function sourceSeams(days: DaySummary[]): ChartSeam[] {
  const out: ChartSeam[] = [];
  for (let i = 1; i < days.length; i += 1) {
    const prev = days[i - 1];
    const cur = days[i];
    const sourceChanged = (prev.source ?? '') !== (cur.source ?? '');
    const algoChanged =
      prev.algoVersion != null && cur.algoVersion != null && prev.algoVersion !== cur.algoVersion;
    if (sourceChanged || algoChanged) {
      const x = dayToSec(cur.date);
      if (x > 0) out.push({ x });
    }
  }
  return out;
}

function HeroStat({
  metricKey,
  value,
  delta,
  baseline,
  spark,
}: {
  metricKey: MetricKey;
  value: number | null;
  delta: number | null;
  baseline?: number | null;
  spark: (number | null)[];
}) {
  const meta = METRICS[metricKey];
  return (
    <div className="group relative overflow-hidden rounded-xl border border-line bg-[#0B0F16]/70 p-3.5 transition-colors hover:border-line-strong">
      <div className="flex items-center gap-1.5">
        <span className="h-1.5 w-1.5 rounded-full" style={{ background: meta.color }} />
        <span className="text-[9.5px] font-medium uppercase tracking-[0.11em] text-muted">{meta.short}</span>
      </div>
      <div className="mt-2 flex items-baseline gap-1">
        <span className="tnum text-[24px] font-semibold leading-none tracking-[-0.02em] text-ink">
          {fmtNumber(value, meta.digits)}
        </span>
        {meta.unit ? <span className="text-[10.5px] text-muted">{meta.unit}</span> : null}
      </div>
      <div className="mt-1.5">
        {value === null && baseline != null ? (
          <span className="tnum font-mono text-[10px] text-faint">
            28d avg {fmtNumber(baseline, meta.digits)} · pending
          </span>
        ) : (
          <DeltaBadge delta={delta} digits={1} positiveIsGood={meta.positiveIsGood} suffix="vs 28d" />
        )}
      </div>
      <div className="-mx-1 mt-1.5 opacity-80">
        <Sparkline data={spark} color={meta.color} height={24} strokeWidth={1.4} />
      </div>
    </div>
  );
}

function SecondaryCard({
  icon,
  label,
  color,
  value,
  unit,
  children,
}: {
  icon: ReactNode;
  label: string;
  color: string;
  value: string;
  unit?: string;
  children?: ReactNode;
}) {
  return (
    <div className="surface card-hover flex flex-col p-4">
      <div className="flex items-center justify-between">
        <span className="text-[9.5px] font-medium uppercase tracking-[0.11em] text-muted">{label}</span>
        <span style={{ color }}>{icon}</span>
      </div>
      <div className="mt-2 flex items-baseline gap-1">
        <span className="tnum text-[22px] font-semibold leading-none tracking-[-0.02em] text-ink">{value}</span>
        {unit ? <span className="text-[10.5px] text-muted">{unit}</span> : null}
      </div>
      <div className="mt-2.5 space-y-1.5 border-t border-line pt-2.5">{children}</div>
    </div>
  );
}

function Row({ label, value, accent }: { label: string; value: ReactNode; accent?: string }) {
  return (
    <div className="flex items-center justify-between gap-2 text-[10.5px]">
      <span className="text-faint">{label}</span>
      <span className="tnum font-mono text-[10.5px]" style={{ color: accent ?? '#98A2B3' }}>
        {value}
      </span>
    </div>
  );
}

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
              OpenStrap Local turns your WHOOP export and Gen5 band telemetry into a private command center. No cloud, no
              accounts, no telemetry — just your data on your machine.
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
          { label: 'Readiness-first', body: 'Recovery, HRV, RHR and strain with honest nulls — never zero-filled.' },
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
      <Skeleton className="h-[300px] w-full rounded-2xl" />
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-[112px] rounded-xl" />
        ))}
      </div>
      <Skeleton className="h-[340px] w-full rounded-2xl" />
    </div>
  );
}

export function OverviewPage({
  onNavigate,
  onSelectDay,
}: {
  onNavigate: (r: Route) => void;
  onSelectDay: (date: string) => void;
}) {
  const statusQuery = useStatus();
  const overviewQuery = useOverview();
  const [chartMode, setChartMode] = useState<'rs' | 'hv'>('rs');

  const overview = overviewQuery.data;
  const days = useMemo(() => overview?.recentDays ?? [], [overview]);

  const chart = useMemo(() => {
    const x = days.map((d) => dayToSec(d.date));
    if (chartMode === 'rs') {
      return {
        data: [x, days.map((d) => dayValue(d, 'readiness')), days.map((d) => dayValue(d, 'strain'))] as [
          number[],
          (number | null)[],
          (number | null)[],
        ],
      };
    }
    return {
      data: [x, days.map((d) => dayValue(d, 'rmssd')), days.map((d) => dayValue(d, 'rhr'))] as [
        number[],
        (number | null)[],
        (number | null)[],
      ],
    };
  }, [days, chartMode]);

  const recentDesc = useMemo(
    () => [...days].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 14),
    [days],
  );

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
  const workouts = overview.workoutSummary30d;
  const latestTst = latest ? dayValue(latest, 'tst_min') : null;

  const primary: { key: MetricKey; value: number | null; delta: number | null }[] = [
    { key: 'readiness', value: readiness, delta: deltas.readiness ?? null },
    { key: 'rmssd', value: latest ? dayValue(latest, 'rmssd') : null, delta: deltas.rmssd ?? null },
    { key: 'rhr', value: latest ? dayValue(latest, 'rhr') : null, delta: deltas.rhr ?? null },
    { key: 'strain', value: latest ? dayValue(latest, 'strain') : null, delta: deltas.strain ?? null },
  ];

  const seriesForMode =
    chartMode === 'rs'
      ? [
          { label: 'Readiness', color: METRICS.readiness.color, width: 2, scale: 'y' as const },
          { label: 'Strain', color: METRICS.strain.color, width: 1.75, scale: 'y2' as const },
        ]
      : [
          { label: 'HRV (RMSSD)', color: METRICS.rmssd.color, width: 2, scale: 'y' as const },
          { label: 'Resting HR', color: METRICS.rhr.color, width: 1.75, scale: 'y2' as const },
        ];

  const tooltip = (idx: number): TooltipContent | null => {
    const day = days[idx];
    if (!day) return null;
    if (chartMode === 'rs') {
      return {
        title: fmtDayShort(day.date),
        subtitle: day.source ?? undefined,
        rows: [
          { label: 'Readiness', value: fmtNumber(dayValue(day, 'readiness'), 0), color: METRICS.readiness.color },
          { label: 'Strain', value: fmtNumber(dayValue(day, 'strain'), 1), color: METRICS.strain.color },
        ],
      };
    }
    return {
      title: fmtDayShort(day.date),
      subtitle: day.source ?? undefined,
      rows: [
        { label: 'HRV', value: `${fmtNumber(dayValue(day, 'rmssd'), 1)} ms`, color: METRICS.rmssd.color },
        { label: 'RHR', value: `${fmtNumber(dayValue(day, 'rhr'), 0)} bpm`, color: METRICS.rhr.color },
      ],
    };
  };

  return (
    <div className="anim-in space-y-5">
      {/* Hero */}
      <section className="surface sheen overflow-hidden">
        <div className="grid lg:grid-cols-[280px_1fr]">
          <div
            className="relative flex flex-col items-center justify-center gap-2 border-b border-line px-6 py-7 lg:border-b-0 lg:border-r"
            style={{
              background: `radial-gradient(120% 90% at 50% 0%, ${zone.color}12, transparent 68%)`,
            }}
          >
            <div className="absolute left-5 top-5 flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full" style={{ background: zone.color }} />
              <span className="text-[9px] font-semibold uppercase tracking-[0.14em] text-faint">Today</span>
            </div>
            <RadialGauge
              score={readiness}
              label={zone.label}
              color={zone.color}
              delta={deltas.readiness ?? null}
              size={212}
            />
          </div>

          <div className="p-5 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-[19px] font-semibold tracking-[-0.02em] text-ink">
                    {latest ? fmtDayLong(latest.date) : 'No daily reading'}
                  </h2>
                  {latest ? (
                    <SourceBadge
                      source={latest.source}
                      deviceFamily={latest.deviceFamily}
                      imported={latest.imported}
                      algoVersion={latest.algoVersion}
                    />
                  ) : null}
                  {latest && latest.finalized === false ? (
                    <Pill color="#F59E0B" title="This day is still being finalized by the device">
                      Provisional
                    </Pill>
                  ) : null}
                </div>
                <p className="mt-1 text-[11.5px] text-muted">
                  {latest
                    ? `${fmtNumber(latestTst, 0)} min sleep · efficiency ${fmtPct(
                        dayValue(latest, 'efficiency'),
                        0,
                      )} · resp ${fmtNumber(dayValue(latest, 'resp_rate'), 1)}/min`
                    : 'Import a snapshot to begin.'}
                </p>
              </div>
              <Button variant="ghost" size="sm" onClick={() => onNavigate('trends')} icon={<ArrowUpRight size={13} />}>
                Trends
              </Button>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
              {primary.map((p) => (
                <HeroStat
                  key={p.key}
                  metricKey={p.key}
                  value={p.value}
                  delta={p.delta}
                  baseline={baselines[p.key] ?? null}
                  spark={days.map((d) => dayValue(d, p.key))}
                />
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Secondary metrics */}
      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <SecondaryCard
          icon={<BedDouble size={14} />}
          label="Sleep · last night"
          color={METRICS.tst_min.color}
          value={fmtSleepHours(latestTst)}
          unit={latestTst !== null ? `${fmtNumber(latestTst, 0)} min` : undefined}
        >
          <Row
            label="Efficiency"
            value={fmtPct(latest ? dayValue(latest, 'efficiency') : null, 0)}
            accent="#A78BFA"
          />
          <Row label="28d baseline" value={fmtSleepHours(baselines.tst_min)} />
          <Row
            label="Delta"
            value={
              <DeltaBadge
                delta={deltas.tst_min}
                digits={1}
                unit="min"
                positiveIsGood
                compact
                suffix=""
              />
            }
          />
        </SecondaryCard>

        <SecondaryCard
          icon={<Wind size={14} />}
          label="Respiratory rate"
          color={METRICS.resp_rate.color}
          value={fmtNumber(latest ? dayValue(latest, 'resp_rate') : null, 1)}
          unit="/min"
        >
          <Row label="28d baseline" value={fmtNumber(baselines.resp_rate, 2)} />
          <Row
            label="Delta"
            value={
              <DeltaBadge
                delta={deltas.resp_rate}
                digits={2}
                positiveIsGood={false}
                compact
                suffix=""
              />
            }
          />
          <Row
            label="SpO₂"
            value={fmtPct(latest ? dayValue(latest, 'spo2') : null, 1)}
            accent="#38BDF8"
          />
        </SecondaryCard>

        <SecondaryCard
          icon={<Dumbbell size={14} />}
          label="Workouts · 30d"
          color={METRICS.strain.color}
          value={workouts ? fmtCount(workouts.count) : DASH}
          unit="sessions"
        >
          <Row label="Time" value={workouts ? fmtDurationMin(workouts.totalMin) : DASH} />
          <Row label="Total strain" value={fmtNumber(workouts?.totalStrain ?? null, 1)} accent="#F97316" />
          <Row label="Calories" value={`${fmtNumber(workouts?.totalCalories ?? null, 0)}`} accent="#F59E0B" />
        </SecondaryCard>

        <SecondaryCard
          icon={<BatteryMedium size={14} />}
          label="Gen5 band telemetry"
          color="#2DD4BF"
          value={fmtPct(band?.latestBatteryPct ?? null, 0)}
          unit={band ? 'battery' : 'no band'}
        >
          <Row label="Span" value={band ? fmtSpan(band.oneHzSpanHours) : DASH} accent="#2DD4BF" />
          <Row label="1 Hz rows" value={band ? fmtCount(band.oneHzRows) : DASH} />
          <Row label="RR rows" value={band ? fmtCount(band.rrRows) : DASH} />
          <Row
            label="Last seen"
            value={band?.lastSeenTsMs ? fmtRelative(band.lastSeenTsMs) : DASH}
            accent="#2DD4BF"
          />
        </SecondaryCard>
      </section>

      {/* Chart */}
      <section className="surface p-4 sm:p-5">
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="label">Trajectory</p>
            <h2 className="mt-0.5 text-[15px] font-semibold text-ink">Last 30 days</h2>
            <p className="mt-0.5 text-[11px] text-muted">
              Hover for exact values · vertical lines mark provenance transitions
            </p>
          </div>
          <Segmented
            value={chartMode}
            onChange={setChartMode}
            options={[
              { value: 'rs', label: 'Readiness & Strain' },
              { value: 'hv', label: 'HRV & RHR' },
            ]}
          />
        </div>
        <UPlotChart
          data={chart.data}
          series={seriesForMode}
          height={272}
          xTick="day"
          seams={sourceSeams(days)}
          tooltip={tooltip}
          showY2
          yFmt={(v) => fmtNumber(v, 0)}
          y2Fmt={(v) => fmtNumber(v, 0)}
        />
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

      {/* Insights */}
      <section>
        <SectionHeading
          eyebrow="Deterministic engine"
          title="Top insights"
          subtitle="Computed locally from your history — no model, no cloud."
          action={
            <Button variant="secondary" size="sm" onClick={() => onNavigate('insights')} icon={<ArrowUpRight size={13} />}>
              Insights Studio
            </Button>
          }
        />
        {overview.topInsights?.length ? (
          <div className="grid gap-3 md:grid-cols-2">
            {overview.topInsights.slice(0, 4).map((card) => (
              <InsightCardView
                key={card.id}
                card={card}
                dense
                onOpen={() => {
                  if (latest?.date) onSelectDay(latest.date);
                  else onNavigate('insights');
                }}
              />
            ))}
          </div>
        ) : (
          <div className="surface flex items-center gap-3 p-5 text-[12px] text-muted">
            <Sparkles size={15} className="text-emerald" />
            Not enough history yet for deterministic insights. Keep importing snapshots.
          </div>
        )}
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
