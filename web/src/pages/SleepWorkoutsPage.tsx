import { useMemo, useState } from 'react';
import {
  Activity,
  Bike,
  Dumbbell,
  Footprints,
  Gauge,
  Moon,
  Search,
  Waves,
  type LucideIcon,
} from 'lucide-react';
import UPlotChart from '../components/UPlotChart';
import { SourceBadge } from '../components/SourceBadge';
import { SessionDetailDrawer } from '../components/SessionDetailDrawer';
import { DeltaBadge, EmptyState, ErrorState, Pill, Segmented, Skeleton } from '../components/ui';
import { useInsights, useSessions, useStatus } from '../lib/hooks';
import { COLORS } from '../lib/metrics';
import {
  DASH,
  dayToSec,
  fmtDay,
  fmtDayShort,
  fmtCount,
  fmtDurationMin,
  fmtNumber,
  fmtPct,
  fmtSleepHours,
  mean,
  titleCase,
} from '../lib/format';
import type { SessionTypeSummary, SleepTrendRow } from '../lib/types';

type WindowKey = '30' | '90' | '365' | 'all';

const WINDOW_OPTIONS: { value: WindowKey; label: string }[] = [
  { value: '30', label: '30d' },
  { value: '90', label: '90d' },
  { value: '365', label: '365d' },
  { value: 'all', label: 'All' },
];

function activityIcon(type: string): LucideIcon {
  const t = type.toLowerCase();
  if (t.includes('run') || t.includes('walk') || t.includes('hike')) return Footprints;
  if (t.includes('cycl') || t.includes('bike') || t.includes('ride')) return Bike;
  if (t.includes('strength') || t.includes('weight') || t.includes('lift')) return Dumbbell;
  if (t.includes('swim')) return Waves;
  if (t.includes('yoga') || t.includes('pilates')) return Activity;
  if (t.includes('hiit') || t.includes('functional')) return Gauge;
  return Dumbbell;
}

function Kpi({
  label,
  value,
  unit,
  sub,
  accent,
  icon,
}: {
  label: string;
  value: string;
  unit?: string;
  sub: string;
  accent: string;
  icon: React.ReactNode;
}) {
  return (
    <div className="surface card-hover p-4">
      <div className="flex items-center justify-between">
        <span className="text-[9.5px] font-medium uppercase tracking-[0.1em] text-muted">{label}</span>
        <span style={{ color: accent }}>{icon}</span>
      </div>
      <div className="mt-2 flex items-baseline gap-1">
        <span className="tnum text-[24px] font-semibold leading-none tracking-[-0.02em] text-ink">{value}</span>
        {unit ? <span className="text-[10.5px] text-muted">{unit}</span> : null}
      </div>
      <p className="mt-1.5 text-[10.5px] text-faint">{sub}</p>
    </div>
  );
}

function fmtStageMin(v: number | null): string {
  return v === null ? DASH : `${fmtNumber(v, 0)}m`;
}

function SleepStages({ trend, onSelectDay }: { trend: SleepTrendRow[]; onSelectDay: (date: string) => void }) {
  const rows = trend;
  const parsed = rows.map((r) => {
    const present = [r.remMin, r.deepMin, r.lightMin].filter(
      (v): v is number => typeof v === 'number' && Number.isFinite(v),
    );
    return {
      rem: r.remMin,
      deep: r.deepMin,
      light: r.lightMin,
      total: present.length > 0 ? present.reduce((a, b) => a + b, 0) : null,
    };
  });
  const maxTotal = Math.max(1, ...parsed.map((p) => p.total ?? 0));

  if (rows.length === 0) {
    return (
      <EmptyState
        icon={<Moon size={16} />}
        title="No sleep architecture yet"
        description="Once sleep stages are present in your snapshot, nightly REM / deep / light composition appears here."
      />
    );
  }

  return (
    <div>
      <div className={`flex items-end ${rows.length > 60 ? 'gap-[1px]' : 'gap-[3px]'}`} style={{ height: 178 }}>
        {rows.map((r, i) => {
          const { rem, deep, light, total } = parsed[i];
          const hasStages = total !== null && total > 0;
          return (
            <button
              key={r.date}
              type="button"
              onClick={() => onSelectDay(r.date)}
              aria-label={`Inspect sleep for ${r.date}`}
              className="group relative flex h-full min-w-0 flex-1 flex-col justify-end rounded-[2px] text-left focus:outline-none focus-visible:ring-1 focus-visible:ring-emerald/60"
            >
              {hasStages ? (
                <div
                  className="relative flex w-full flex-col-reverse overflow-hidden rounded-[3px] transition-opacity group-hover:opacity-90"
                  style={{ height: `${Math.max(2, (total / maxTotal) * 100)}%` }}
                >
                  {light !== null && light > 0 ? (
                    <div style={{ height: `${(light / total) * 100}%`, background: COLORS.light }} />
                  ) : null}
                  {deep !== null && deep > 0 ? (
                    <div style={{ height: `${(deep / total) * 100}%`, background: COLORS.deep }} />
                  ) : null}
                  {rem !== null && rem > 0 ? (
                    <div style={{ height: `${(rem / total) * 100}%`, background: COLORS.rem }} />
                  ) : null}
                </div>
              ) : total === 0 ? (
                <div className="w-full rounded-[3px] border border-line bg-white/[0.04]" style={{ height: '4%' }} />
              ) : (
                <div
                  className="w-full rounded-[3px] border border-dashed border-line-strong bg-white/[0.015]"
                  style={{ height: '10%' }}
                  aria-hidden="true"
                />
              )}
              <div className="pointer-events-none absolute bottom-full left-1/2 z-20 mb-2 hidden min-w-[132px] -translate-x-1/2 whitespace-nowrap rounded-lg border border-line bg-[#0A0D13] px-2.5 py-1.5 text-left shadow-xl group-hover:block group-focus-visible:block">
                <p className="mb-1 text-[9.5px] font-medium text-dim">{fmtDayShort(r.date)}</p>
                {rem === null && deep === null && light === null ? (
                  <p className="font-mono text-[9px] text-faint">Stage detail unavailable</p>
                ) : null}
                <div className="space-y-0.5 font-mono text-[9px]">
                  <p className="flex items-center justify-between gap-3 text-muted">
                    <span>REM</span>
                    <span style={{ color: COLORS.rem }}>{fmtStageMin(rem)}</span>
                  </p>
                  <p className="flex items-center justify-between gap-3 text-muted">
                    <span>Deep</span>
                    <span style={{ color: COLORS.deep }}>{fmtStageMin(deep)}</span>
                  </p>
                  <p className="flex items-center justify-between gap-3 text-muted">
                    <span>Light</span>
                    <span style={{ color: COLORS.light }}>{fmtStageMin(light)}</span>
                  </p>
                  <p className="flex items-center justify-between gap-3 border-t border-line pt-0.5 text-dim">
                    <span>Total</span>
                    <span>{fmtDurationMin(total)}</span>
                  </p>
                </div>
              </div>
            </button>
          );
        })}
      </div>
      <div className="mt-2 flex items-center justify-between border-t border-line pt-2 text-[9px] text-faint">
        <span className="font-mono">{fmtDay(rows[0]?.date)}</span>
        <div className="flex items-center gap-3">
          {[
            { label: 'REM', color: COLORS.rem },
            { label: 'Deep', color: COLORS.deep },
            { label: 'Light', color: COLORS.light },
          ].map((l) => (
            <span key={l.label} className="inline-flex items-center gap-1">
              <span className="h-1.5 w-1.5 rounded-[1px]" style={{ background: l.color }} />
              {l.label}
            </span>
          ))}
        </div>
        <span className="font-mono">{fmtDay(rows[rows.length - 1]?.date)}</span>
      </div>
    </div>
  );
}

export function SleepWorkoutsPage({ onSelectDay }: { onSelectDay: (date: string) => void }) {
  const statusQuery = useStatus();
  const status = statusQuery.data;
  const daily = status?.dateRanges?.daily ?? null;
  const [windowKey, setWindowKey] = useState<WindowKey>('30');
  const insights = useInsights(windowKey);
  const sessionsQuery = useSessions(daily?.min ?? null, daily?.max ?? null);

  const [typeFilter, setTypeFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);

  const architecture = insights.data?.sleepArchitecture ?? null;
  const trend = useMemo(() => architecture?.trend ?? [], [architecture]);

  const efficiencyData = useMemo(
    () =>
      [
        trend.map((r) => dayToSec(r.date)),
        trend.map((r) => r.efficiency ?? null),
      ] as [number[], (number | null)[]],
    [trend],
  );

  const byType: SessionTypeSummary[] = sessionsQuery.data?.byType ?? [];
  const sessions = sessionsQuery.data?.sessions ?? [];

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sessions.filter((s) => {
      const typeOk = typeFilter === 'all' || s.type === typeFilter;
      const textOk =
        !q ||
        s.type.toLowerCase().includes(q) ||
        s.date.includes(q) ||
        (s.status ?? '').toLowerCase().includes(q);
      return typeOk && textOk;
    });
  }, [sessions, typeFilter, search]);

  const avgSleep = architecture?.avgTstMin ?? null;
  const debt = architecture?.sleepDebt7dMin ?? null;
  const windowLabel = windowKey === 'all' ? 'All' : `${windowKey}d`;
  const statusLoading = statusQuery.isLoading && !status;
  const sessionsPending = statusLoading || (Boolean(daily) && sessionsQuery.isLoading);

  return (
    <div className="anim-in space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[9.5px] font-medium uppercase tracking-[0.1em] text-faint">Analysis window</span>
          <Segmented size="sm" value={windowKey} onChange={setWindowKey} options={WINDOW_OPTIONS} />
        </div>
        <span className="font-mono text-[9.5px] text-faint">
          {insights.isFetching && !insights.isLoading ? 'updating window…' : `KPIs and charts share ${windowLabel} window`}
        </span>
      </div>

      {/* Sleep KPIs */}
      <section className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
        <Kpi
          label="Avg sleep"
          value={fmtSleepHours(avgSleep)}
          sub={`7-day debt ${debt === null ? DASH : `${fmtNumber(debt, 0)} min`}`}
          accent={COLORS.violet}
          icon={<Moon size={14} />}
        />
        <Kpi
          label="REM"
          value={fmtPct(architecture?.avgRemPct ?? null, 1)}
          sub="of total sleep time"
          accent={COLORS.rem}
          icon={<Waves size={14} />}
        />
        <Kpi
          label="Deep"
          value={fmtPct(architecture?.avgDeepPct ?? null, 1)}
          sub="slow-wave restoration"
          accent={COLORS.deep}
          icon={<Waves size={14} />}
        />
        <Kpi
          label="Efficiency"
          value={fmtPct(architecture?.avgEfficiency ?? null, 0)}
          sub="time asleep / in bed"
          accent={COLORS.violet}
          icon={<Gauge size={14} />}
        />
        <Kpi
          label="Sleep debt"
          value={debt === null ? DASH : `${fmtNumber(debt, 0)}`}
          unit={debt === null ? undefined : 'min'}
          sub="rolling 7-day balance"
          accent={debt !== null && debt > 60 ? COLORS.amber : COLORS.emerald}
          icon={<Activity size={14} />}
        />
        <Kpi
          label="Consistency"
          value={fmtNumber(architecture?.consistencyScore ?? null, 0)}
          unit="/100"
          sub="bed / wake regularity"
          accent={COLORS.teal}
          icon={<Gauge size={14} />}
        />
      </section>

      {/* Architecture */}
      <section className="grid gap-4 xl:grid-cols-[1.45fr_0.55fr]">
        <div className="surface p-4 sm:p-5">
          <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
            <div>
              <p className="label">Sleep architecture</p>
              <h2 className="mt-0.5 text-[15px] font-semibold text-ink">
                Nightly stage composition · {windowLabel}
              </h2>
              <p className="mt-0.5 text-[11px] text-muted">REM, deep and light minutes stacked per night</p>
            </div>
            <Pill color="#A78BFA">SLEEP STAGES</Pill>
          </div>
          {insights.isLoading && !insights.data ? (
            <Skeleton className="h-[210px] w-full rounded-xl" />
          ) : insights.isError ? (
            <ErrorState error={insights.error} onRetry={() => void insights.refetch()} />
          ) : (
            <SleepStages trend={trend} onSelectDay={onSelectDay} />
          )}
        </div>

        <div className="surface p-4 sm:p-5">
          <div className="mb-3 flex items-start justify-between">
            <div>
              <p className="label">Efficiency</p>
              <h2 className="mt-0.5 text-[15px] font-semibold text-ink">{windowLabel} trend</h2>
            </div>
            <span className="tnum font-mono text-[12px]" style={{ color: COLORS.violet }}>
              {fmtPct(mean(trend.map((t) => t.efficiency)), 0)}
            </span>
          </div>
          {trend.length > 0 ? (
            <UPlotChart
              data={efficiencyData}
              series={[{ label: 'Efficiency', color: COLORS.violet, width: 1.8, fill: `${COLORS.violet}12` }]}
              height={178}
              xTick="day"
              showLegend={false}
              yDomain={[60, 100]}
              yFmt={(v) => `${fmtNumber(v, 0)}%`}
              tooltip={(idx) => {
                const row = trend[idx];
                if (!row) return null;
                return {
                  title: fmtDayShort(row.date),
                  rows: [
                    { label: 'Efficiency', value: fmtPct(row.efficiency, 0), color: COLORS.violet },
                    { label: 'TST', value: fmtSleepHours(row.tstMin), color: COLORS.light },
                  ],
                };
              }}
            />
          ) : (
            <div className="flex h-[178px] items-center justify-center text-[11px] text-muted">No efficiency data</div>
          )}
          <div className="mt-3 space-y-1.5 border-t border-line pt-2.5">
            <div className="flex items-center justify-between text-[10.5px]">
              <span className="text-faint">Avg TST</span>
              <span className="tnum font-mono text-dim">{fmtSleepHours(avgSleep)}</span>
            </div>
            <div className="flex items-center justify-between text-[10.5px]">
              <span className="text-faint">Nights in window</span>
              <span className="tnum font-mono text-dim">{trend.length}</span>
            </div>
          </div>
        </div>
      </section>

      {/* Sessions */}
      <section>
        <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
          <div>
            <p className="label">Training load</p>
            <h2 className="mt-0.5 text-[16px] font-semibold tracking-[-0.01em] text-ink">Sessions & workouts</h2>
            <p className="mt-0.5 text-[11.5px] text-muted">
              Next-day recovery impact computed from the following morning’s readiness and HRV
            </p>
          </div>
          <span className="rounded-lg border border-line bg-raised px-2.5 py-1 font-mono text-[10px] text-muted">
            {fmtCount(sessionsQuery.data?.totalCount ?? sessions.length)} sessions
          </span>
        </div>

        {sessionsPending ? (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-[128px] rounded-xl" />
            ))}
          </div>
        ) : statusQuery.isError && !daily ? (
          <ErrorState
            title="Could not load workout range"
            error={statusQuery.error}
            onRetry={() => void statusQuery.refetch()}
          />
        ) : sessionsQuery.isError ? (
          <ErrorState error={sessionsQuery.error} onRetry={() => void sessionsQuery.refetch()} />
        ) : byType.length === 0 ? (
          <EmptyState
            icon={<Dumbbell size={16} />}
            title="No workouts in this archive"
            description="Workout sessions and per-type next-day recovery impact will appear here after an import."
          />
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {byType.slice(0, 8).map((t) => {
                const Icon = activityIcon(t.type);
                const hrvDelta = t.nextDayHrvPctDelta;
                const hrvColor = hrvDelta === null ? '#6B7488' : hrvDelta >= 0 ? COLORS.emerald : COLORS.rose;
                return (
                  <button
                    key={t.type}
                    type="button"
                    onClick={() => setTypeFilter(typeFilter === t.type ? 'all' : t.type)}
                    className={`surface card-hover flex flex-col p-3.5 text-left ${
                      typeFilter === t.type ? 'border-orange/40 bg-orange/[0.03]' : ''
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <span className="grid h-7 w-7 place-items-center rounded-lg bg-orange/10 text-orange">
                        <Icon size={13} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[11.5px] font-medium text-ink">{titleCase(t.type)}</p>
                        <p className="font-mono text-[9px] text-faint">
                          {fmtCount(t.count)}× · {fmtDurationMin(t.totalMin)}
                        </p>
                      </div>
                    </div>
                    <div className="mt-2 flex items-baseline gap-1">
                      <span className="tnum text-[19px] font-semibold text-ink">{fmtNumber(t.avgStrain, 1)}</span>
                      <span className="text-[9px] text-muted">avg strain</span>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line pt-2">
                      <span className="inline-flex items-center gap-1 text-[9.5px] text-faint">
                        <span className="text-faint">next-day</span>
                        <DeltaBadge
                          delta={t.nextDayReadinessDelta}
                          digits={1}
                          positiveIsGood
                          compact
                          suffix=""
                        />
                      </span>
                      <span className="text-[9.5px] text-faint">
                        HRV{' '}
                        <span className="tnum font-mono" style={{ color: hrvColor }}>
                          {hrvDelta === null
                            ? DASH
                            : `${hrvDelta > 0 ? '+' : ''}${fmtNumber(hrvDelta, 1)}%`}
                        </span>
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="surface mt-4 overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setTypeFilter('all')}
                    className={`rounded-full border px-2.5 py-[3px] text-[10.5px] font-medium transition-colors ${
                      typeFilter === 'all'
                        ? 'border-orange/40 bg-orange/10 text-orange'
                        : 'border-line text-muted hover:text-dim'
                    }`}
                  >
                    All activities
                  </button>
                  {byType.map((t) => (
                    <button
                      key={t.type}
                      type="button"
                      onClick={() => setTypeFilter(typeFilter === t.type ? 'all' : t.type)}
                      className={`rounded-full border px-2.5 py-[3px] text-[10.5px] font-medium transition-colors ${
                        typeFilter === t.type
                          ? 'border-orange/40 bg-orange/10 text-orange'
                          : 'border-line text-muted hover:text-dim'
                      }`}
                    >
                      {titleCase(t.type)}
                      <span className="ml-1 font-mono text-[9px] text-faint">{t.count}</span>
                    </button>
                  ))}
                </div>
                <div className="relative w-full sm:w-[230px]">
                  <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
                  <input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search type or date…"
                    className="field h-8 py-0 pl-7 text-[11px]"
                  />
                </div>
              </div>

              <div className="max-h-[540px] overflow-auto">
                <table className="w-full min-w-[720px] border-collapse text-[11.5px]">
                  <thead className="sticky top-0 z-10 bg-[#0B0F16] text-left">
                    <tr className="border-b border-line text-[9px] uppercase tracking-[0.08em] text-faint">
                      <th className="px-4 py-2 font-medium">Date</th>
                      <th className="px-3 py-2 font-medium">Activity</th>
                      <th className="px-3 py-2 text-right font-medium">Duration</th>
                      <th className="px-3 py-2 text-right font-medium">Strain</th>
                      <th className="px-3 py-2 text-right font-medium">Avg / Max HR</th>
                      <th className="px-3 py-2 text-right font-medium">Calories</th>
                      <th className="px-3 py-2 font-medium">Source</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((s) => {
                      const Icon = activityIcon(s.type);
                      return (
                        <tr
                          key={String(s.id)}
                          tabIndex={0}
                          onClick={() => setSelectedSessionId(String(s.id))}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              setSelectedSessionId(String(s.id));
                            }
                          }}
                          aria-label={`Open workout details for ${titleCase(s.type)} on ${s.date}`}
                          className="ring-focus cursor-pointer border-b border-line/60 transition-colors last:border-b-0 hover:bg-white/[0.025] focus-visible:bg-white/[0.04]"
                        >
                          <td className="px-4 py-2 font-mono text-[10.5px] text-dim">{fmtDay(s.date)}</td>
                          <td className="px-3 py-2">
                            <span className="inline-flex items-center gap-1.5">
                              <Icon size={11} className="text-orange" />
                              <span className="text-dim">{titleCase(s.type)}</span>
                            </span>
                          </td>
                          <td className="tnum px-3 py-2 text-right font-mono text-muted">{fmtDurationMin(s.durationMin)}</td>
                          <td className="tnum px-3 py-2 text-right font-mono text-orange">{fmtNumber(s.strain, 1)}</td>
                          <td className="tnum px-3 py-2 text-right font-mono text-muted">
                            {fmtNumber(s.avgHr, 0)} / {fmtNumber(s.maxHr, 0)}
                          </td>
                          <td className="tnum px-3 py-2 text-right font-mono text-muted">{fmtNumber(s.calories, 0)}</td>
                          <td className="px-3 py-2">
                            <SourceBadge source={s.source} compact />
                          </td>
                        </tr>
                      );
                    })}
                    {filtered.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-4 py-10 text-center text-[11.5px] text-muted">
                          No sessions match this filter.
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}
      </section>

      <SessionDetailDrawer
        sessionId={selectedSessionId}
        onClose={() => setSelectedSessionId(null)}
        onOpenDay={(date) => {
          setSelectedSessionId(null);
          onSelectDay(date);
        }}
      />
    </div>
  );
}
