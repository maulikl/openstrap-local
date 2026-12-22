import { useMemo, useState } from 'react';
import {
  Activity,
  BedDouble,
  Bike,
  Clock,
  Dumbbell,
  Footprints,
  Gauge,
  HeartPulse,
  Moon,
  Search,
  Sparkles,
  TrendingUp,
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
  fmtSigned,
  fmtSignedMin,
  fmtSleepHours,
  mean,
  parseDay,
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

function isoDay(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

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
      <p className="mt-1.5 text-[10.5px] leading-snug text-faint">{sub}</p>
    </div>
  );
}

function fmtStageMin(v: number | null): string {
  return v === null ? DASH : `${fmtNumber(v, 0)}m`;
}

function SleepStages({
  trend,
  onSelectDay,
  granularity,
}: {
  trend: SleepTrendRow[];
  onSelectDay: (date: string) => void;
  granularity: string;
}) {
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
                <p className="mb-1 text-[9.5px] font-medium text-dim">
                  {fmtDayShort(r.date)}
                  <span className="ml-1 font-mono text-[8px] text-faint">
                    {granularity === 'week' ? 'weekly avg' : 'night'}
                  </span>
                </p>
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

  const maxDate = daily?.max ?? null;
  const sessionsFrom = useMemo(() => {
    if (!maxDate) return null;
    if (windowKey === 'all') return daily?.min ?? null;
    const d = parseDay(maxDate);
    if (!d) return null;
    d.setDate(d.getDate() - (Number(windowKey) - 1));
    return isoDay(d);
  }, [windowKey, maxDate, daily?.min]);
  const sessionsTo = maxDate;
  const sessionsQuery = useSessions(sessionsFrom, sessionsTo);

  const [typeFilter, setTypeFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);

  const architecture = insights.data?.sleepArchitecture ?? null;
  const load = insights.data?.loadAnalysis ?? null;
  const trend = useMemo(() => architecture?.trend ?? [], [architecture]);
  const granularity = architecture?.trendGranularity || 'day';
  const granularityLabel = granularity === 'week' ? 'Weekly averages' : 'Daily nights';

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
  const weeklyVolume = sessionsQuery.data?.weeklyVolume ?? [];

  const weeklyChart = useMemo(() => {
    const loadSeries = (load?.weeklySeries ?? []).filter((p) => p.load !== null);
    if (loadSeries.length > 0) {
      return {
        source: 'loadAnalysis.weeklySeries',
        label: 'Weekly strain load',
        rows: loadSeries.map((p) => ({
          week: p.week,
          value: p.load,
          meta: `${p.days} day${p.days === 1 ? '' : 's'}`,
        })),
      };
    }
    if (weeklyVolume.length > 0) {
      return {
        source: 'sessions.weeklyVolume',
        label: 'Weekly session strain',
        rows: weeklyVolume.map((p) => ({
          week: p.week,
          value: p.totalStrain,
          meta: `${p.sessions} session${p.sessions === 1 ? '' : 's'} · ${fmtDurationMin(p.totalMin)}`,
        })),
      };
    }
    return { source: '', label: 'Weekly strain load', rows: [] as { week: string; value: number | null; meta: string }[] };
  }, [load, weeklyVolume]);

  const weeklyData = useMemo(
    () =>
      [
        weeklyChart.rows.map((r) => dayToSec(r.week)),
        weeklyChart.rows.map((r) => r.value),
      ] as [number[], (number | null)[]],
    [weeklyChart],
  );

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
  const grossDebt = architecture?.grossDebt7dMin ?? architecture?.sleepDebt7dMin ?? null;
  const netBalance28 = architecture?.netBalance28dMin ?? null;
  const windowLabel = windowKey === 'all' ? 'All' : `${windowKey}d`;
  const statusLoading = statusQuery.isLoading && !status;
  const sessionsPending = statusLoading || (Boolean(sessionsFrom && sessionsTo) && sessionsQuery.isLoading);
  const hasAnyAvgHr = sessions.some((s) => s.avgHr !== null && s.avgHr !== undefined);

  const sri = architecture?.intervalSri ?? null;
  const socialJetlag = architecture?.socialJetlagMin ?? null;
  const onsetSd = architecture?.onsetSdMin ?? null;
  const offsetSd = architecture?.offsetSdMin ?? null;

  const loadZoneColor =
    load?.uncoupledZone === 'overreaching'
      ? COLORS.rose
      : load?.uncoupledZone === 'optimal'
        ? COLORS.emerald
        : load?.uncoupledZone === 'building'
          ? COLORS.sky
          : '#6B7488';

  const zone = load?.zonePolarization;
  const hrr = load?.hrr;
  const vo2 = load?.vo2max;

  return (
    <div className="anim-in space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[9.5px] font-medium uppercase tracking-[0.1em] text-faint">Analysis window</span>
          <Segmented size="sm" value={windowKey} onChange={setWindowKey} options={WINDOW_OPTIONS} />
        </div>
        <span className="font-mono text-[9.5px] text-faint">
          {insights.isFetching && !insights.isLoading
            ? 'updating window…'
            : `KPIs, charts and workouts share the ${windowLabel} window`}
        </span>
      </div>

      {/* Circadian & sleep regularity panel */}
      <section>
        <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
          <div>
            <p className="label">Circadian & sleep regularity</p>
            <h2 className="mt-0.5 text-[16px] font-semibold tracking-[-0.01em] text-ink">
              Body-clock consistency · {windowLabel}
            </h2>
            <p className="mt-0.5 text-[11.5px] text-muted">
              Interval-SRI compares consecutive sleep windows; social jetlag compares free vs work-day midsleep.
            </p>
          </div>
          <Pill color={COLORS.teal}>{architecture?.sriMethod ? `SRI METHOD: ${architecture.sriMethod.toUpperCase()}` : 'SRI METHOD: INTERVAL'}</Pill>
        </div>

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Kpi
            label="Sleep Regularity Index"
            value={fmtNumber(sri, 0)}
            unit="/100"
            sub={
              architecture
                ? `${architecture.sriPairs} consecutive pairs · 28d ${fmtNumber(architecture.intervalSri28d, 0)}`
                : 'needs consecutive nights'
            }
            accent={COLORS.teal}
            icon={<Gauge size={14} />}
          />
          <Kpi
            label="Social jetlag"
            value={socialJetlag === null ? DASH : fmtNumber(socialJetlag, 0)}
            unit={socialJetlag === null ? undefined : 'min'}
            sub={
              architecture
                ? `free ${architecture.socialJetlagFreeNights} vs work ${architecture.socialJetlagWorkNights} nights`
                : 'free vs work midsleep'
            }
            accent={socialJetlag !== null && socialJetlag >= 60 ? COLORS.amber : COLORS.emerald}
            icon={<Clock size={14} />}
          />
          <Kpi
            label="Bedtime / wake regularity"
            value={
              onsetSd === null && offsetSd === null
                ? DASH
                : `${fmtNumber(onsetSd, 0)} / ${fmtNumber(offsetSd, 0)}`
            }
            unit={onsetSd === null && offsetSd === null ? undefined : 'min SD'}
            sub="circular SD · bedtime / wake time (28d)"
            accent={COLORS.violet}
            icon={<BedDouble size={14} />}
          />
          <Kpi
            label="Sleep debt"
            value={grossDebt === null ? DASH : fmtNumber(grossDebt, 0)}
            unit={grossDebt === null ? undefined : 'min'}
            sub={
              architecture
                ? `7d gross · 28d net ${fmtSignedMin(netBalance28)} · need ${fmtNumber(architecture.sleepNeedMin, 0)}m`
                : '7d gross · 28d net balance'
            }
            accent={grossDebt !== null && grossDebt >= 120 ? COLORS.amber : COLORS.emerald}
            icon={<Activity size={14} />}
          />
        </div>

        <div className="surface mt-3 border-violet/20 bg-violet/[0.025] p-4">
          <div className="flex items-start gap-3">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-violet/25 bg-violet/10 text-violet">
              <Sparkles size={14} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[12.5px] font-semibold text-ink">
                {architecture?.headline || 'Sleep regularity and body clock'}
              </p>
              <div className="mt-2 grid gap-3 md:grid-cols-2">
                <div>
                  <p className="text-[8.5px] font-semibold uppercase tracking-[0.1em] text-faint">What this means</p>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-muted">
                    {architecture?.whatItMeans ||
                      'Not enough nights yet to describe your sleep regularity, social jetlag or body-clock variability.'}
                  </p>
                </div>
                <div>
                  <p className="text-[8.5px] font-semibold uppercase tracking-[0.1em] text-emerald/80">What to try</p>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-dim">
                    {architecture?.whatToTry ||
                      'Wear your band overnight consistently and keep a steady bedtime/wake window for two weeks.'}
                  </p>
                </div>
              </div>
              {architecture?.sleepNeedSource ? (
                <p className="mt-2 font-mono text-[9px] text-faint">
                  Sleep need source: {architecture.sleepNeedSource} · duration consistency{' '}
                  {fmtNumber(architecture.consistencyScore, 0)}/100 across {architecture.consistencyDays} of 28 days
                  {architecture.consistencyCoveragePct !== null
                    ? ` (${fmtPct(architecture.consistencyCoveragePct, 0)} coverage)`
                    : ''}
                </p>
              ) : null}
            </div>
          </div>
        </div>
      </section>

      {/* Architecture */}
      <section className="grid gap-4 xl:grid-cols-[1.45fr_0.55fr]">
        <div className="surface p-4 sm:p-5">
          <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
            <div>
              <p className="label">Sleep architecture</p>
              <h2 className="mt-0.5 text-[15px] font-semibold text-ink">
                {granularity === 'week' ? 'Weekly average stage composition' : 'Nightly stage composition'} · {windowLabel}
              </h2>
              <p className="mt-0.5 text-[11px] text-muted">
                REM, deep and light minutes stacked per {granularity === 'week' ? 'week' : 'night'} across the full
                selected window
              </p>
            </div>
            <Pill color="#A78BFA">{granularity === 'week' ? 'WEEKLY AVERAGES' : 'DAILY NIGHTS'}</Pill>
          </div>
          {insights.isLoading && !insights.data ? (
            <Skeleton className="h-[210px] w-full rounded-xl" />
          ) : insights.isError ? (
            <ErrorState error={insights.error} onRetry={() => void insights.refetch()} />
          ) : (
            <SleepStages trend={trend} onSelectDay={onSelectDay} granularity={granularity} />
          )}
        </div>

        <div className="surface p-4 sm:p-5">
          <div className="mb-3 flex items-start justify-between">
            <div>
              <p className="label">Efficiency</p>
              <h2 className="mt-0.5 text-[15px] font-semibold text-ink">
                {windowLabel} trend · {granularityLabel}
              </h2>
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
                  subtitle: granularity === 'week' ? 'weekly avg' : 'night',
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
              <span className="text-faint">{granularity === 'week' ? 'Weeks' : 'Nights'} in window</span>
              <span className="tnum font-mono text-dim">{trend.length}</span>
            </div>
            <div className="flex items-center justify-between text-[10.5px]">
              <span className="text-faint">Duration consistency</span>
              <span className="tnum font-mono text-dim">
                {fmtNumber(architecture?.consistencyScore ?? null, 0)}/100
              </span>
            </div>
            <div className="flex items-center justify-between text-[10.5px]">
              <span className="text-faint">Window average stages</span>
              <span className="tnum font-mono text-dim">
                {fmtPct(architecture?.avgDeepPct ?? null, 0)} deep · {fmtPct(architecture?.avgRemPct ?? null, 0)} REM
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Stage medians & guardrail */}
      <section className="surface flex flex-wrap items-center gap-x-5 gap-y-2 px-4 py-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="text-[9px] font-semibold uppercase tracking-[0.11em] text-faint">28-day stage medians</span>
          <span className="inline-flex items-center gap-1.5 text-[10.5px] text-dim">
            <span className="h-1.5 w-1.5 rounded-full" style={{ background: COLORS.deep }} />
            Deep <span className="tnum font-mono">{fmtPct(architecture?.deepPct28d ?? null, 1)}</span>
          </span>
          <span className="inline-flex items-center gap-1.5 text-[10.5px] text-dim">
            <span className="h-1.5 w-1.5 rounded-full" style={{ background: COLORS.rem }} />
            REM <span className="tnum font-mono">{fmtPct(architecture?.remPct28d ?? null, 1)}</span>
          </span>
          <span className="font-mono text-[9px] text-faint">
            avg TST {fmtSleepHours(avgSleep)} · efficiency {fmtPct(architecture?.avgEfficiency ?? null, 0)}
          </span>
        </div>
        <p className="ml-auto max-w-[640px] text-[9.5px] leading-relaxed text-faint">
          {architecture?.stageCaveat ||
            'Wearable sleep-stage percentages are lower-confidence estimates than total sleep time; treat proportions as directional.'}
        </p>
      </section>

      {/* Upgraded training load & periodization panel */}
      <section>
        <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
          <div>
            <p className="label">Training load & periodization</p>
            <h2 className="mt-0.5 text-[16px] font-semibold tracking-[-0.01em] text-ink">
              Uncoupled EWMA ratio, monotony & weekly progression
            </h2>
            <p className="mt-0.5 text-[11.5px] text-muted">
              Acute vs lagged chronic load within the same provenance regime — ratios stay honest when calibration is
              incomplete.
            </p>
          </div>
          <Pill color={loadZoneColor}>{(load?.uncoupledZone || 'calibrating').replace(/_/g, ' ').toUpperCase()}</Pill>
        </div>

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Kpi
            label="Uncoupled EWMA ratio"
            value={fmtNumber(load?.uncoupledEwma ?? load?.ewmaRatio ?? load?.uncoupledRatio ?? null, 2)}
            sub={
              load?.ewmaWarmupOk === false
                ? 'EWMA warm-up needs 28d of same-regime strain'
                : `7d acute ${fmtNumber(load?.ewmaAcute ?? load?.acute7d ?? null, 1)} · chronic ${fmtNumber(load?.ewmaChronic ?? load?.chronic28d ?? null, 1)}`
            }
            accent={loadZoneColor}
            icon={<TrendingUp size={14} />}
          />
          <Kpi
            label="Foster monotony"
            value={fmtNumber(load?.monotony ?? null, 2)}
            sub={
              load?.monotonyFlagged
                ? `above personal p75 ${fmtNumber(load?.monotonyP75 ?? null, 2)} · break up similar days`
                : `p75 ${fmtNumber(load?.monotonyP75 ?? null, 2)} · ${(load?.monotonyStatus || 'calibrating').replace(/_/g, ' ')}`
            }
            accent={load?.monotonyFlagged ? COLORS.amber : COLORS.cyan}
            icon={<Activity size={14} />}
          />
          <Kpi
            label="Weekly load Δ"
            value={fmtSigned(load?.weeklyLoadDeltaPct ?? null, 0, '%')}
            sub={
              load?.weeklyLoad != null
                ? `7d load ${fmtNumber(load.weeklyLoad, 1)}${
                    load.weeklyLoadPercentile !== null ? ` · p${fmtNumber(load.weeklyLoadPercentile, 0)}` : ''
                  }`
                : 'needs 5+ strain days this week'
            }
            accent={
              load?.weeklyLoadDeltaPct != null && load.weeklyLoadDeltaPct > 25 ? COLORS.amber : COLORS.orange
            }
            icon={<Gauge size={14} />}
          />
          <Kpi
            label="Foster strain index"
            value={fmtNumber(load?.fosterStrain ?? null, 0)}
            sub="weekly load × monotony"
            accent={load?.monotonyFlagged ? COLORS.amber : COLORS.orange}
            icon={<HeartPulse size={14} />}
          />
        </div>

        <div className="mt-3 grid gap-4 xl:grid-cols-[1.3fr_0.7fr]">
          <div className="surface p-4 sm:p-5">
            <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="label">Weekly load progression</p>
                <h3 className="mt-0.5 text-[14px] font-semibold text-ink">{weeklyChart.label}</h3>
                <p className="mt-0.5 text-[10.5px] text-muted">
                  {weeklyChart.source
                    ? `Source: ${weeklyChart.source} · ${windowLabel} window`
                    : `No weekly strain points in ${windowLabel}`}
                </p>
              </div>
              <Pill color={COLORS.orange}>{weeklyChart.rows.length} weeks</Pill>
            </div>
            {weeklyChart.rows.length > 0 ? (
              <UPlotChart
                data={weeklyData}
                series={[{ label: weeklyChart.label, color: COLORS.orange, width: 1.8, fill: `${COLORS.orange}12` }]}
                height={214}
                xTick="day"
                showLegend={false}
                yFmt={(v) => fmtNumber(v, 1)}
                tooltip={(idx) => {
                  const row = weeklyChart.rows[idx];
                  if (!row) return null;
                  return {
                    title: `Week of ${fmtDayShort(row.week)}`,
                    subtitle: row.meta,
                    rows: [{ label: weeklyChart.label, value: fmtNumber(row.value, 1), color: COLORS.orange }],
                  };
                }}
              />
            ) : (
              <div className="flex h-[214px] items-center justify-center rounded-xl border border-dashed border-line text-[11px] text-muted">
                No weekly strain load in this window yet.
              </div>
            )}
          </div>

          <div className="surface border-orange/20 bg-orange/[0.025] p-4">
            <div className="flex items-start gap-2.5">
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-orange/25 bg-orange/10 text-orange">
                <Sparkles size={14} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[12.5px] font-semibold text-ink">{load?.headline || 'Training load is calibrating'}</p>
                <div className="mt-2">
                  <p className="text-[8.5px] font-semibold uppercase tracking-[0.1em] text-faint">What this means</p>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-muted">
                    {load?.whatItMeans ||
                      'Not enough same-sensor strain history yet to judge acute:chronic balance or monotony.'}
                  </p>
                </div>
                <div className="mt-2.5">
                  <p className="text-[8.5px] font-semibold uppercase tracking-[0.1em] text-emerald/80">What to try</p>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-dim">
                    {load?.whatToTry ||
                      'Keep wearing your band during the day so training load can accumulate across a stable regime.'}
                  </p>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2 border-t border-line pt-2.5 font-mono text-[9px] text-faint">
                  <span>acute 7d {fmtNumber(load?.acute7d ?? null, 1)}</span>
                  <span>chronic 28d {fmtNumber(load?.chronic28d ?? null, 1)}</span>
                  <span>uncoupled ratio {fmtNumber(load?.uncoupledRatio ?? null, 2)}</span>
                  <span>EWMA {load?.ewmaWarmupOk ? 'warmed up' : 'warm-up'}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* HR zones / HRR / VO2max ready-when-populated */}
      <section className="surface p-4 sm:p-5">
        <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
          <div>
            <p className="label">Intensity & aerobic signals</p>
            <h2 className="mt-0.5 text-[14px] font-semibold text-ink">HR zones, heart-rate recovery & VO2max</h2>
            <p className="mt-0.5 text-[10.5px] text-muted">
              Ready-when-populated from native session columns; historical WHOOP exports often lack these fields.
            </p>
          </div>
          <Pill
            color={
              zone?.available || hrr?.available || vo2?.available ? COLORS.emerald : '#6B7488'
            }
          >
            {zone?.available || hrr?.available || vo2?.available ? 'PARTIAL / NATIVE READY' : 'NOT POPULATED'}
          </Pill>
        </div>

        <div className="grid gap-3 md:grid-cols-3">
          <div className="rounded-xl border border-line bg-[#0A0D13] p-3.5">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-[10.5px] font-medium text-dim">
                <TrendingUp size={12} className="text-orange" /> HR zone polarization
              </span>
              <Pill color={zone?.available ? COLORS.emerald : '#6B7488'} className="!text-[8px]">
                {zone?.available ? `${zone.sessions} sessions` : 'UNAVAILABLE'}
              </Pill>
            </div>
            {zone?.available ? (
              <>
                <div className="mt-3 grid grid-cols-3 gap-2">
                  <div>
                    <p className="text-[8px] uppercase tracking-[0.08em] text-faint">Low Z1–2</p>
                    <p className="tnum font-mono text-[14px]" style={{ color: COLORS.teal }}>
                      {fmtNumber(zone.lowIntensityMin, 0)}m
                    </p>
                  </div>
                  <div>
                    <p className="text-[8px] uppercase tracking-[0.08em] text-faint">Moderate Z3</p>
                    <p className="tnum font-mono text-[14px]" style={{ color: COLORS.amber }}>
                      {fmtNumber(zone.moderateMin, 0)}m
                    </p>
                  </div>
                  <div>
                    <p className="text-[8px] uppercase tracking-[0.08em] text-faint">High Z4–5</p>
                    <p className="tnum font-mono text-[14px]" style={{ color: COLORS.rose }}>
                      {fmtNumber(zone.highIntensityMin, 0)}m
                    </p>
                  </div>
                </div>
                <div className="mt-2.5 flex h-1.5 overflow-hidden rounded-full bg-white/[0.05]">
                  {(() => {
                    const total = zone.lowIntensityMin + zone.moderateMin + zone.highIntensityMin || 1;
                    return (
                      <>
                        <span style={{ width: `${(zone.lowIntensityMin / total) * 100}%`, background: COLORS.teal }} />
                        <span style={{ width: `${(zone.moderateMin / total) * 100}%`, background: COLORS.amber }} />
                        <span style={{ width: `${(zone.highIntensityMin / total) * 100}%`, background: COLORS.rose }} />
                      </>
                    );
                  })()}
                </div>
                <p className="mt-2 font-mono text-[9px] text-faint">
                  Polarized index {fmtNumber(zone.polarizedIndex, 2)} · {zone.note}
                </p>
              </>
            ) : (
              <p className="mt-3 rounded-lg border border-dashed border-line px-3 py-3 text-[10.5px] leading-relaxed text-muted">
                {zone?.note || 'Historical sessions lack zone-minute data (zone_min_json is empty).'}
              </p>
            )}
          </div>

          <div className="rounded-xl border border-line bg-[#0A0D13] p-3.5">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-[10.5px] font-medium text-dim">
                <HeartPulse size={12} className="text-coral" /> Heart-rate recovery (1 min)
              </span>
              <Pill color={hrr?.available ? COLORS.emerald : '#6B7488'} className="!text-[8px]">
                {hrr?.available ? `${hrr.n} sessions` : 'UNAVAILABLE'}
              </Pill>
            </div>
            {hrr?.available ? (
              <>
                <p className="tnum mt-3 font-mono text-[24px] font-semibold text-ink">
                  {fmtNumber(hrr.avgBpm, 0)}
                  <span className="ml-1 text-[10px] font-normal text-muted">bpm avg drop</span>
                </p>
                <p className="mt-1 font-mono text-[9px] text-faint">{hrr.note}</p>
              </>
            ) : (
              <p className="mt-3 rounded-lg border border-dashed border-line px-3 py-3 text-[10.5px] leading-relaxed text-muted">
                {hrr?.note || 'Historical sessions lack heart-rate recovery (hrr_bpm) values.'}
              </p>
            )}
          </div>

          <div className="rounded-xl border border-line bg-[#0A0D13] p-3.5">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-[10.5px] font-medium text-dim">
                <Gauge size={12} className="text-teal" /> VO₂max estimate
              </span>
              <Pill color={vo2?.available ? COLORS.emerald : '#6B7488'} className="!text-[8px]">
                {vo2?.available ? `${vo2.n} sessions` : 'UNAVAILABLE'}
              </Pill>
            </div>
            {vo2?.available ? (
              <>
                <p className="tnum mt-3 font-mono text-[24px] font-semibold text-ink">
                  {fmtNumber(vo2.latest, 1)}
                  <span className="ml-1 text-[10px] font-normal text-muted">mL/kg/min latest</span>
                </p>
                <p className="mt-1 font-mono text-[9px] text-faint">
                  avg {fmtNumber(vo2.avg, 1)} · {vo2.note}
                </p>
              </>
            ) : (
              <p className="mt-3 rounded-lg border border-dashed border-line px-3 py-3 text-[10.5px] leading-relaxed text-muted">
                {vo2?.note || 'No VO2max estimates recorded in sessions yet.'}
              </p>
            )}
          </div>
        </div>

        {!hasAnyAvgHr && sessions.length > 0 ? (
          <p className="mt-3 rounded-lg border border-amber/20 bg-amber/[0.04] px-3 py-2 text-[10px] leading-relaxed text-amber">
            Historical WHOOP sessions in this window have no average-HR values (shown as —), so zone and recovery
            metrics stay unavailable rather than being zero-filled.
          </p>
        ) : null}
      </section>

      {/* Sessions */}
      <section>
        <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
          <div>
            <p className="label">Sessions & workouts · {windowLabel}</p>
            <h2 className="mt-0.5 text-[16px] font-semibold tracking-[-0.01em] text-ink">
              Workout types & next-day recovery impact
            </h2>
            <p className="mt-0.5 text-[11.5px] text-muted">
              {sessionsFrom && sessionsTo
                ? `${sessionsFrom} → ${sessionsTo} · synchronized with the ${windowLabel} window`
                : `Synchronized with the ${windowLabel} window`}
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
            title={`No workouts in ${windowLabel} window`}
            description="Try a wider analysis window or import a snapshot with workout sessions."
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
