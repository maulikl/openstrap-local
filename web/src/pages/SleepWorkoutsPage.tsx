import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Activity,
  Bike,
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
import UPlotChart, { type ChartSeries } from '../components/UPlotChart';
import TrendPill from '../components/TrendPill';
import { SourceBadge } from '../components/SourceBadge';
import { SessionDetailDrawer } from '../components/SessionDetailDrawer';
import {
  EmptyState,
  ErrorState,
  MathDisclosure,
  SectionHeader,
  Segmented,
  Skeleton,
  StatusBadge,
  type StatusTone,
} from '../components/ui';
import { useInsights, useSessions, useStatus } from '../lib/hooks';
import { COLORS } from '../lib/metrics';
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
  fmtSignedHoursMin,
  mean,
  parseDay,
  titleCase,
} from '../lib/format';
import { computeTrendLine, type TrendLineResult } from '../lib/trendline';
import type { SessionTypeSummary, SleepTrendRow } from '../lib/types';

type WindowKey = '30' | '90' | '365' | 'all';

const WINDOW_OPTIONS: { value: WindowKey; label: string }[] = [
  { value: '30', label: '30d' },
  { value: '90', label: '90d' },
  { value: '365', label: '365d' },
  { value: 'all', label: 'All' },
];

/** Parse `?window=30d|90d|365d|all` with a default of 90 days. */
export function parseSleepWindow(params?: URLSearchParams | string | null): WindowKey {
  let raw: string | null = null;
  if (typeof params === 'string') {
    raw = params;
  } else if (params) {
    raw = params.get('window');
  } else if (typeof window !== 'undefined') {
    const hash = window.location.hash;
    const idx = hash.indexOf('?');
    raw = idx === -1 ? null : new URLSearchParams(hash.slice(idx + 1)).get('window');
  }
  const normalized = (raw ?? '').trim().toLowerCase().replace(/d$/, '');
  if (normalized === '30' || normalized === '90' || normalized === '365') return normalized;
  if (normalized === 'all') return 'all';
  return '90';
}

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
  tone,
  icon,
}: {
  label: string;
  value: string;
  unit?: string;
  sub: ReactNode;
  tone: StatusTone;
  icon: ReactNode;
}) {
  return (
    <article className="surface p-4 sm:p-5">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 text-[12px] text-muted">
          <span className="text-muted">{icon}</span>
          <span>{label}</span>
        </div>
        <StatusBadge tone={tone} size="sm" />
      </div>
      <p className="tnum mt-2.5 flex items-baseline gap-1 text-[26px] font-semibold leading-none tracking-[-0.02em] text-ink">
        <span>{value}</span>
        {unit ? <span className="text-[13px] font-normal text-muted">{unit}</span> : null}
      </p>
      <p className="mt-2 text-[12px] leading-relaxed text-dim">{sub}</p>
    </article>
  );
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

function fmtWeekendShift(min: number): string {
  const rounded = Math.round(min);
  const sign = rounded > 0 ? '+' : rounded < 0 ? '−' : '';
  return `${sign}${Math.abs(rounded)}m`;
}

function humanSleepNeedSource(source: string | undefined): string | undefined {
  switch (source) {
    case 'sleep_need_min':
      return 'From your recorded sleep-need values';
    case 'personal_28d_median':
      return 'Personal 28-day median';
    case 'default_8h':
      return '8-hour default';
    default:
      return source ? titleCase(source) : undefined;
  }
}

function humanLoadZone(zone: string | undefined): string {
  switch (zone) {
    case 'optimal':
      return 'Balanced';
    case 'building':
      return 'Building';
    case 'overreaching':
      return 'Straining';
    case 'undertraining':
      return 'Below base';
    case 'calibrating':
    default:
      return 'Calibrating';
  }
}

function loadZoneTone(zone: string | undefined): StatusTone {
  switch (zone) {
    case 'optimal':
      return 'good';
    case 'building':
    case 'undertraining':
      return 'watch';
    case 'overreaching':
      return 'attention';
    default:
      return 'learning';
  }
}

function fmtStageMin(v: number | null): string {
  return v === null ? DASH : `${fmtNumber(v, 0)}m`;
}

function SleepStages({
  trend,
  sleepTrend,
  onSelectDay,
  granularity,
}: {
  trend: SleepTrendRow[];
  sleepTrend: TrendLineResult | null;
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
  const plotHeight = 178;
  const linePoints = parsed.map((p, i) => {
    const raw = rows[i]?.tstMin;
    const value = typeof raw === 'number' && Number.isFinite(raw) ? raw : p.total;
    if (value === null || !Number.isFinite(value)) return null;
    const x = ((i + 0.5) / rows.length) * 100;
    const y = Math.max(0, plotHeight - (value / maxTotal) * plotHeight);
    return `${x.toFixed(2)},${y.toFixed(2)}`;
  });
  const lineSegments: string[] = [];
  let currentSegment: string[] = [];
  for (const pt of linePoints) {
    if (pt) {
      currentSegment.push(pt);
    } else {
      if (currentSegment.length >= 2) lineSegments.push(currentSegment.join(' '));
      currentSegment = [];
    }
  }
  if (currentSegment.length >= 2) lineSegments.push(currentSegment.join(' '));
  const sleepLineColor = sleepTrend?.strokeColor ?? '#94A3B8';

  if (rows.length === 0) {
    return (
      <EmptyState
        icon={<Moon size={16} />}
        title="No sleep architecture yet"
        description="Once sleep stages are present in your snapshot, nightly REM, deep and light composition appears here."
      />
    );
  }

  return (
    <div>
      <div className="relative">
      <div className={`flex items-end ${rows.length > 60 ? 'gap-[1px]' : 'gap-[3px]'}`} style={{ height: plotHeight }}>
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
              <div className="pointer-events-none absolute bottom-full left-1/2 z-20 mb-2 hidden min-w-[140px] -translate-x-1/2 whitespace-nowrap rounded-lg border border-line bg-[#0A0D13] px-2.5 py-1.5 text-left shadow-xl group-hover:block group-focus-visible:block">
                <p className="mb-1 text-[11px] font-medium text-dim">
                  {fmtDayShort(r.date)}
                  <span className="ml-1 text-[11px] text-muted">
                    {granularity === 'week' ? 'weekly avg' : 'night'}
                  </span>
                </p>
                {rem === null && deep === null && light === null ? (
                  <p className="text-[11px] text-muted">Stage detail unavailable</p>
                ) : null}
                <div className="space-y-0.5 text-[11px]">
                  <p className="flex items-center justify-between gap-3 text-muted">
                    <span>REM</span>
                    <span className="tnum" style={{ color: COLORS.rem }}>
                      {fmtStageMin(rem)}
                    </span>
                  </p>
                  <p className="flex items-center justify-between gap-3 text-muted">
                    <span>Deep</span>
                    <span className="tnum" style={{ color: COLORS.deep }}>
                      {fmtStageMin(deep)}
                    </span>
                  </p>
                  <p className="flex items-center justify-between gap-3 text-muted">
                    <span>Light</span>
                    <span className="tnum" style={{ color: COLORS.light }}>
                      {fmtStageMin(light)}
                    </span>
                  </p>
                  <p className="flex items-center justify-between gap-3 border-t border-line pt-0.5 text-dim">
                    <span>Total</span>
                    <span className="tnum">{fmtDurationMin(total)}</span>
                  </p>
                </div>
              </div>
            </button>
          );
        })}
      </div>
      {lineSegments.length > 0 ? (
        <svg
          className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
          viewBox={`0 0 100 ${plotHeight}`}
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          {lineSegments.map((points, idx) => (
            <polyline
              key={idx}
              points={points}
              fill="none"
              stroke={sleepLineColor}
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          ))}
        </svg>
      ) : null}
      </div>
      <div className="mt-2 flex items-center justify-between border-t border-line pt-2 text-[11px] text-muted">
        <span className="tnum">{fmtDay(rows[0]?.date)}</span>
        <div className="flex flex-wrap items-center gap-3">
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
          {lineSegments.length > 0 ? (
            <span className="inline-flex items-center gap-1">
              <span className="h-[2px] w-3 rounded-full" style={{ background: sleepLineColor }} />
              Sleep trend
            </span>
          ) : null}
        </div>
        <span className="tnum">{fmtDay(rows[rows.length - 1]?.date)}</span>
      </div>
    </div>
  );
}

export function SleepWorkoutsPage({
  onSelectDay,
  params,
}: {
  onSelectDay: (date: string) => void;
  params?: URLSearchParams;
}) {
  const statusQuery = useStatus();
  const status = statusQuery.data;
  const daily = status?.dateRanges?.daily ?? null;

  const initialParams = useMemo(() => {
    if (params) return new URLSearchParams(params.toString());
    if (typeof window === 'undefined') return new URLSearchParams();
    const hash = window.location.hash;
    const queryStart = hash.indexOf('?');
    return new URLSearchParams(queryStart === -1 ? '' : hash.slice(queryStart + 1));
  }, [params]);
  const initialParamsKey = useMemo(() => initialParams.toString(), [initialParams]);

  const [windowKey, setWindowKey] = useState<WindowKey>(() => parseSleepWindow(initialParams));
  const appliedParamsKeyRef = useRef(initialParamsKey);

  useEffect(() => {
    if (appliedParamsKeyRef.current === initialParamsKey) return;
    appliedParamsKeyRef.current = initialParamsKey;
    setWindowKey(parseSleepWindow(initialParams));
  }, [initialParams, initialParamsKey]);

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

  const sleepTrend = useMemo(
    () =>
      computeTrendLine(
        trend.map((r) => dayToSec(r.date)),
        trend.map((r) => r.tstMin ?? null),
        { betterDirection: 'up' },
      ),
    [trend],
  );

  const efficiencyTrend = useMemo(
    () => computeTrendLine(efficiencyData[0], efficiencyData[1], { betterDirection: 'up' }),
    [efficiencyData],
  );

  const efficiencySeries = useMemo<ChartSeries[]>(
    () => [
      { label: 'Efficiency', color: COLORS.violet, width: 1.8, fill: `${COLORS.violet}12` },
      ...(efficiencyTrend
        ? [{ label: 'Trend', color: efficiencyTrend.strokeColor, width: 2, dash: [6, 4] }]
        : []),
    ],
    [efficiencyTrend],
  );

  const efficiencyDataWithTrend = useMemo(
    () =>
      [
        efficiencyData[0],
        efficiencyData[1],
        ...(efficiencyTrend ? [efficiencyTrend.values] : []),
      ] as [number[], ...(number | null)[][]],
    [efficiencyData, efficiencyTrend],
  );

  const byType: SessionTypeSummary[] = sessionsQuery.data?.byType ?? [];
  const sessions = sessionsQuery.data?.sessions ?? [];
  const weeklyVolume = sessionsQuery.data?.weeklyVolume ?? [];

  const weeklyChart = useMemo(() => {
    const loadSeries = (load?.weeklySeries ?? []).filter((p) => p.load !== null);
    if (loadSeries.length > 0) {
      return {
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
        label: 'Weekly session strain',
        rows: weeklyVolume.map((p) => ({
          week: p.week,
          value: p.totalStrain,
          meta: `${p.sessions} session${p.sessions === 1 ? '' : 's'} · ${fmtDurationMin(p.totalMin)}`,
        })),
      };
    }
    return { label: 'Weekly strain load', rows: [] as { week: string; value: number | null; meta: string }[] };
  }, [load, weeklyVolume]);

  const weeklyData = useMemo(
    () =>
      [
        weeklyChart.rows.map((r) => dayToSec(r.week)),
        weeklyChart.rows.map((r) => r.value),
      ] as [number[], (number | null)[]],
    [weeklyChart],
  );

  const weeklyTrend = useMemo(
    () => computeTrendLine(weeklyData[0], weeklyData[1], { betterDirection: 'neutral' }),
    [weeklyData],
  );

  const weeklySeries = useMemo<ChartSeries[]>(
    () => [
      { label: weeklyChart.label, color: COLORS.orange, width: 1.8, fill: `${COLORS.orange}12` },
      ...(weeklyTrend
        ? [{ label: 'Trend', color: weeklyTrend.strokeColor, width: 2, dash: [6, 4] }]
        : []),
    ],
    [weeklyChart.label, weeklyTrend],
  );

  const weeklyDataWithTrend = useMemo(
    () =>
      [
        weeklyData[0],
        weeklyData[1],
        ...(weeklyTrend ? [weeklyTrend.values] : []),
      ] as [number[], ...(number | null)[][]],
    [weeklyData, weeklyTrend],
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
  const needMin = architecture?.sleepNeedMin ?? null;
  const avgVsNeed = avgSleep !== null && needMin !== null ? avgSleep - needMin : null;
  const grossDebt = architecture?.grossDebt7dMin ?? architecture?.sleepDebt7dMin ?? null;
  const netBalance14 = architecture?.netBalance14dMin ?? null;
  const windowLabel = windowKey === 'all' ? 'All-time' : `${windowKey}d`;
  const statusLoading = statusQuery.isLoading && !status;
  const sessionsPending = statusLoading || (Boolean(sessionsFrom && sessionsTo) && sessionsQuery.isLoading);

  const sri = architecture?.intervalSri ?? null;
  const socialJetlag = architecture?.socialJetlagMin ?? null;
  const onsetSd = architecture?.onsetSdMin ?? null;
  const offsetSd = architecture?.offsetSdMin ?? null;
  const nightsInWindow = trend.filter(
    (r) => r.tstMin !== null && r.tstMin !== undefined && Number.isFinite(r.tstMin),
  ).length;

  const nightlyTone: StatusTone =
    avgSleep === null || avgVsNeed === null
      ? 'learning'
      : avgVsNeed >= -20
        ? 'good'
        : avgVsNeed >= -60
          ? 'watch'
          : 'attention';
  const nightlySub = [
    `${nightsInWindow} ${granularity === 'week' ? 'weekly averages' : 'nights'} in ${windowLabel} window`,
    avgVsNeed !== null
      ? `${fmtSignedHoursMin(avgVsNeed)} vs personal need ${fmtDurationMin(needMin)}`
      : needMin !== null
        ? `Personal need ${fmtDurationMin(needMin)}`
        : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const scheduleTone: StatusTone =
    sri === null ? 'learning' : sri >= 80 ? 'good' : sri >= 65 ? 'watch' : 'attention';
  const scheduleSub =
    socialJetlag !== null
      ? `Weekend shift: ${fmtWeekendShift(socialJetlag)}`
      : architecture
        ? `${architecture.sriPairs} consecutive night pairs in ${windowLabel} window`
        : 'Needs consecutive nights of sleep';

  const balanceTone: StatusTone =
    grossDebt === null ? 'learning' : grossDebt < 60 ? 'good' : grossDebt < 120 ? 'watch' : 'attention';
  const balanceSub =
    grossDebt === null
      ? 'Needs recent sleep nights'
      : `7-day debt · 14-day balance ${fmtSignedHoursMin(netBalance14)}${
          needMin !== null ? ` · need ${fmtDurationMin(needMin)}` : ''
        }`;

  const zone = load?.zonePolarization;
  const hrr = load?.hrr;
  const vo2 = load?.vo2max;
  const nativeAvailable = Boolean(zone?.available || hrr?.available || vo2?.available);

  const weeklyTone: StatusTone =
    load?.weeklyLoad == null ? 'learning' : (load.weeklyLoadDeltaPct ?? 0) > 25 ? 'watch' : 'good';
  const weeklySub =
    load?.weeklyLoad == null
      ? 'Needs 5+ strain days this week'
      : [
          `${fmtCount(sessions.length)} sessions in ${windowLabel} window`,
          load.weeklyLoadDeltaPct != null ? `${fmtSigned(load.weeklyLoadDeltaPct, 0, '%')} vs prior week` : null,
          load.weeklyLoadPercentile != null ? `p${fmtNumber(load.weeklyLoadPercentile, 0)} of your weeks` : null,
        ]
          .filter(Boolean)
          .join(' · ');

  const ewmaRatio = load?.uncoupledEwma ?? load?.ewmaRatio ?? null;
  const simpleRatio = load?.uncoupledRatio ?? null;
  const balanceRatio = ewmaRatio ?? simpleRatio;
  const loadBalanceTone: StatusTone =
    balanceRatio === null || ewmaRatio === null || load?.ewmaWarmupOk === false
      ? 'learning'
      : loadZoneTone(load?.uncoupledZone);
  const loadBalanceSub =
    balanceRatio === null
      ? 'Needs 28 days of same-sensor strain history'
      : ewmaRatio === null || load?.ewmaWarmupOk === false
        ? 'EWMA still warming up · simple 7-day vs 28-day ratio shown'
        : `${humanLoadZone(load?.uncoupledZone)} · acute ${fmtNumber(load?.ewmaAcute ?? null, 1)} vs chronic ${fmtNumber(
            load?.ewmaChronic ?? null,
            1,
          )}`;

  const monotony = load?.monotony ?? null;
  const varietyValue =
    monotony === null ? DASH : load?.monotonyFlagged ? 'Repetitive' : monotony <= 1.5 ? 'Varied' : 'Steady';
  const varietyTone: StatusTone =
    monotony === null ? 'learning' : load?.monotonyFlagged ? 'watch' : 'good';
  const varietySub =
    monotony === null
      ? 'Needs 5+ strain days this week'
      : load?.monotonyFlagged
        ? `Similar days · above your usual p75 (${fmtNumber(load?.monotonyP75 ?? null, 2)})`
        : monotony <= 1.5
          ? 'Easy and hard days are well mixed'
          : 'Similar day-to-day training load';

  const selectedTypeSummary = typeFilter !== 'all' ? (byType.find((t) => t.type === typeFilter) ?? null) : null;
  const filteredDuration = filtered.reduce(
    (acc, s) => acc + (typeof s.durationMin === 'number' && Number.isFinite(s.durationMin) ? s.durationMin : 0),
    0,
  );

  return (
    <div className="anim-in space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[12px] text-muted">Analysis window</span>
          <Segmented size="sm" value={windowKey} onChange={setWindowKey} options={WINDOW_OPTIONS} />
        </div>
        <span className="text-[12px] text-muted">
          {insights.isFetching && !insights.isLoading
            ? 'Updating window…'
            : `Charts and workouts follow the ${windowLabel} window · recent sleep balance uses rolling 7/14-day windows`}
        </span>
      </div>

      {/* Sleep KPIs */}
      <section>
        <SectionHeader
          title={`Sleep · ${windowLabel}`}
          subtitle="How long you sleep, how regular your body clock is, and your recent sleep balance."
        />
        <div className="grid gap-4 sm:grid-cols-3">
          <Kpi
            label="Nightly Sleep"
            value={fmtDurationMin(avgSleep)}
            tone={nightlyTone}
            icon={<Moon size={13} />}
            sub={nightlySub}
          />
          <Kpi
            label="Schedule Consistency"
            value={fmtNumber(sri, 0)}
            unit={sri === null ? undefined : '/100'}
            tone={scheduleTone}
            icon={<Gauge size={13} />}
            sub={scheduleSub}
          />
          <Kpi
            label="Sleep Balance"
            value={grossDebt === null ? DASH : fmtDurationMin(grossDebt)}
            tone={balanceTone}
            icon={<Activity size={13} />}
            sub={balanceSub}
          />
        </div>
      </section>

      {/* Sleep takeaway */}
      <section className="surface p-4 sm:p-5">
        <div className="flex items-start gap-3">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-white/[0.045] text-violet">
            <Sparkles size={14} />
          </span>
          <div className="min-w-0 flex-1">
            <h3 className="text-[15px] font-semibold leading-snug text-ink">
              {architecture?.headline || 'Sleep regularity and body clock'}
            </h3>
            <p className="mt-1.5 text-[13px] leading-relaxed text-body">
              {architecture?.whatItMeans ||
                'Not enough nights yet to describe your sleep regularity, social jetlag or body-clock variability.'}
            </p>
            <p className="mt-2 text-[13px] leading-relaxed text-dim">
              <span className="font-medium text-emerald">Try:</span>{' '}
              {architecture?.whatToTry ||
                'Wear your band overnight consistently and keep a steady bedtime/wake window for two weeks.'}
            </p>
            <MathDisclosure label="Show sleep timing, stage medians & method" className="mt-3">
              <div className="grid grid-cols-2 gap-x-5 gap-y-3 sm:grid-cols-4">
                <StatBlock
                  label="Bedtime SD (28d rolling)"
                  value={onsetSd === null ? DASH : `${fmtNumber(onsetSd, 0)} min`}
                />
                <StatBlock
                  label="Wake-time SD (28d rolling)"
                  value={offsetSd === null ? DASH : `${fmtNumber(offsetSd, 0)} min`}
                />
                <StatBlock
                  label="Deep sleep median (28d rolling)"
                  value={fmtPct(architecture?.deepPct28d ?? null, 1)}
                />
                <StatBlock
                  label="REM median (28d rolling)"
                  value={fmtPct(architecture?.remPct28d ?? null, 1)}
                />
                <StatBlock
                  label="Sleep need"
                  value={fmtDurationMin(needMin)}
                  sub={humanSleepNeedSource(architecture?.sleepNeedSource)}
                />
                <StatBlock
                  label="Duration consistency (28d rolling)"
                  value={
                    architecture?.consistencyScore == null
                      ? DASH
                      : `${fmtNumber(architecture.consistencyScore, 0)}/100`
                  }
                  sub={architecture ? `${architecture.consistencyDays} of 28 nights` : undefined}
                />
                <StatBlock
                  label="Interval-SRI (28d rolling)"
                  value={fmtNumber(architecture?.intervalSri28d ?? null, 0)}
                  sub={`${architecture?.sriPairs28d ?? 0} night pairs`}
                />
                <StatBlock
                  label="SRI method"
                  value={architecture?.sriMethod ? titleCase(architecture.sriMethod) : 'Interval'}
                />
              </div>
              <p className="mt-3 text-[12px] leading-relaxed text-muted">
                {architecture?.stageCaveat ||
                  'Wearable sleep-stage percentages are lower-confidence estimates than total sleep time; treat proportions as directional.'}
              </p>
            </MathDisclosure>
          </div>
        </div>
      </section>

      {/* Visuals */}
      <section className="grid gap-4 xl:grid-cols-[1.45fr_0.55fr]">
        <div className="surface p-4 sm:p-5">
          <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="text-[15px] font-semibold text-ink">
                {granularity === 'week' ? 'Weekly average stage composition' : 'Nightly stage composition'} ·{' '}
                {windowLabel}
              </h3>
              <p className="mt-1 text-[12px] text-muted">
                REM, deep and light sleep stacked per {granularity === 'week' ? 'week' : 'night'} across the selected
                window.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <TrendPill
                trend={sleepTrend}
                options={{
                  betterDirection: 'up',
                  formatRate: (v) => `${fmtSigned(v, 0)}m/mo`,
                }}
              />
              <span className="text-[11.5px] text-muted">
                {granularity === 'week' ? 'Weekly averages' : 'Daily nights'}
              </span>
            </div>
          </div>
          {insights.isLoading && !insights.data ? (
            <Skeleton className="h-[210px] w-full rounded-xl" />
          ) : insights.isError ? (
            <ErrorState error={insights.error} onRetry={() => void insights.refetch()} />
          ) : (
            <SleepStages
              trend={trend}
              sleepTrend={sleepTrend}
              onSelectDay={onSelectDay}
              granularity={granularity}
            />
          )}
        </div>

        <div className="surface p-4 sm:p-5">
          <div className="mb-3 flex items-start justify-between gap-2">
            <div>
              <h3 className="text-[15px] font-semibold text-ink">Sleep efficiency</h3>
              <p className="mt-1 text-[12px] text-muted">
                {granularityLabel} · {windowLabel} window
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <TrendPill
                trend={efficiencyTrend}
                options={{
                  betterDirection: 'up',
                  unit: '%',
                  formatRate: (v) => `${fmtSigned(v, 1)}%/mo`,
                }}
              />
              <span className="tnum text-[13px] font-medium text-ink">
                {fmtPct(mean(trend.map((t) => t.efficiency)), 0)}
              </span>
            </div>
          </div>
          {trend.length > 0 ? (
            <UPlotChart
              data={efficiencyDataWithTrend}
              series={efficiencySeries}
              height={178}
              xTick="day"
              showLegend={false}
              yDomain={[60, 100]}
              yFmt={(v) => `${fmtNumber(v, 0)}%`}
              tooltip={(idx) => {
                const row = trend[idx];
                if (!row) return null;
                const trendValue = efficiencyTrend?.values[idx] ?? null;
                return {
                  title: fmtDayShort(row.date),
                  subtitle: granularity === 'week' ? 'weekly avg' : 'night',
                  rows: [
                    { label: 'Efficiency', value: fmtPct(row.efficiency, 0), color: COLORS.violet },
                    { label: 'Sleep', value: fmtDurationMin(row.tstMin), color: COLORS.light },
                    ...(trendValue !== null
                      ? [
                          {
                            label: 'Trend',
                            value: fmtPct(trendValue, 0),
                            color: efficiencyTrend!.strokeColor,
                          },
                        ]
                      : []),
                  ],
                };
              }}
            />
          ) : (
            <div className="flex h-[178px] items-center justify-center text-[12px] text-muted">
              No efficiency data in the {windowLabel} window.
            </div>
          )}
          <div className="mt-3 space-y-1.5 border-t border-line pt-3">
            <div className="flex items-center justify-between gap-3 text-[12px]">
              <span className="text-muted">Average sleep</span>
              <span className="tnum text-ink">{fmtDurationMin(avgSleep)}</span>
            </div>
            <div className="flex items-center justify-between gap-3 text-[12px]">
              <span className="text-muted">{granularity === 'week' ? 'Weeks' : 'Nights'} in window</span>
              <span className="tnum text-ink">{trend.length}</span>
            </div>
            <div className="flex items-center justify-between gap-3 text-[12px]">
              <span className="text-muted">Window average stages</span>
              <span className="tnum text-ink">
                {fmtPct(architecture?.avgDeepPct ?? null, 0)} deep · {fmtPct(architecture?.avgRemPct ?? null, 0)} REM
              </span>
            </div>
            <div className="flex items-center justify-between gap-3 text-[12px]">
              <span className="text-muted">Duration consistency (28d rolling)</span>
              <span className="tnum text-ink">{fmtNumber(architecture?.consistencyScore ?? null, 0)}/100</span>
            </div>
          </div>
        </div>
      </section>

      {/* Training load */}
      <section className="space-y-4">
        <SectionHeader
          title="Training load"
          subtitle="Weekly strain, acute-versus-chronic balance, and how varied your training days are."
        />

        <div className="grid gap-4 sm:grid-cols-3">
          <Kpi
            label="Weekly Load"
            value={fmtNumber(load?.weeklyLoad ?? null, 1)}
            unit={load?.weeklyLoad != null ? '7-day strain' : undefined}
            tone={weeklyTone}
            icon={<TrendingUp size={13} />}
            sub={weeklySub}
          />
          <Kpi
            label="Load Balance"
            value={fmtNumber(balanceRatio, 2)}
            unit={balanceRatio != null ? 'ratio' : undefined}
            tone={loadBalanceTone}
            icon={<Gauge size={13} />}
            sub={loadBalanceSub}
          />
          <Kpi
            label="Training Variety"
            value={varietyValue}
            tone={varietyTone}
            icon={<Waves size={13} />}
            sub={varietySub}
          />
        </div>

        <section className="surface p-4 sm:p-5">
          <div className="flex items-start gap-3">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-white/[0.045] text-orange">
              <Sparkles size={14} />
            </span>
            <div className="min-w-0 flex-1">
              <h3 className="text-[15px] font-semibold leading-snug text-ink">
                {load?.headline || 'Training load is calibrating'}
              </h3>
              <p className="mt-1.5 text-[13px] leading-relaxed text-body">
                {load?.whatItMeans ||
                  'Not enough same-sensor strain history yet to judge acute-versus-chronic balance or monotony.'}
              </p>
              <p className="mt-2 text-[13px] leading-relaxed text-dim">
                <span className="font-medium text-emerald">Try:</span>{' '}
                {load?.whatToTry ||
                  'Keep wearing your band during the day so training load can accumulate across a stable sensor period.'}
              </p>
              <MathDisclosure label="Show load balance method & numbers" className="mt-3">
                <div className="grid grid-cols-2 gap-x-5 gap-y-3 sm:grid-cols-4">
                  <StatBlock label="7-day average strain" value={fmtNumber(load?.acute7d ?? null, 1)} />
                  <StatBlock label="28-day average strain" value={fmtNumber(load?.chronic28d ?? null, 1)} />
                  <StatBlock label="Simple 7:28 ratio" value={fmtNumber(simpleRatio, 2)} />
                  <StatBlock label="EWMA ratio" value={fmtNumber(ewmaRatio, 2)} />
                  <StatBlock label="EWMA acute (7-day)" value={fmtNumber(load?.ewmaAcute ?? null, 1)} />
                  <StatBlock label="EWMA chronic (28-day)" value={fmtNumber(load?.ewmaChronic ?? null, 1)} />
                  <StatBlock
                    label="EWMA window"
                    value={load?.ewmaWarmupOk ? 'Warmed up' : 'Warming up'}
                  />
                  <StatBlock label="Load zone" value={humanLoadZone(load?.uncoupledZone)} />
                  <StatBlock label="Foster monotony" value={fmtNumber(monotony, 2)} />
                  <StatBlock label="Personal p75" value={fmtNumber(load?.monotonyP75 ?? null, 2)} />
                  <StatBlock label="Foster strain index" value={fmtNumber(load?.fosterStrain ?? null, 0)} />
                  <StatBlock
                    label="Monotony status"
                    value={
                      load?.monotonyStatus
                        ? load.monotonyStatus === 'above_personal_p75'
                          ? 'Above your usual p75'
                          : titleCase(load.monotonyStatus)
                        : DASH
                    }
                  />
                </div>
                <p className="mt-3 text-[12px] leading-relaxed text-muted">
                  Acute load is a 7-day average and chronic load is a 28-day average, both within the same sensor
                  period. The EWMA variant smooths strain and lags the chronic term by 7 days.
                </p>
              </MathDisclosure>
            </div>
          </div>
        </section>

        <div className="surface p-4 sm:p-5">
          <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="text-[15px] font-semibold text-ink">Weekly load progression</h3>
              <p className="mt-1 text-[12px] text-muted">
                {weeklyChart.rows.length > 0
                  ? `Weekly total strain across the ${windowLabel} window.`
                  : `No weekly strain points in the ${windowLabel} window.`}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <TrendPill
                trend={weeklyTrend}
                options={{
                  betterDirection: 'neutral',
                  risingLabel: 'Building',
                  fallingLabel: 'Easing',
                }}
              />
              <span className="tnum text-[11.5px] text-muted">
                {weeklyChart.rows.length} week{weeklyChart.rows.length === 1 ? '' : 's'}
              </span>
            </div>
          </div>
          {weeklyChart.rows.length > 0 ? (
            <UPlotChart
              data={weeklyDataWithTrend}
              series={weeklySeries}
              height={214}
              xTick="day"
              showLegend={false}
              yFmt={(v) => fmtNumber(v, 1)}
              tooltip={(idx) => {
                const row = weeklyChart.rows[idx];
                if (!row) return null;
                const trendValue = weeklyTrend?.values[idx] ?? null;
                return {
                  title: `Week of ${fmtDayShort(row.week)}`,
                  subtitle: row.meta,
                  rows: [
                    { label: weeklyChart.label, value: fmtNumber(row.value, 1), color: COLORS.orange },
                    ...(trendValue !== null
                      ? [
                          {
                            label: 'Trend',
                            value: fmtNumber(trendValue, 1),
                            color: weeklyTrend!.strokeColor,
                          },
                        ]
                      : []),
                  ],
                };
              }}
            />
          ) : (
            <div className="flex h-[214px] items-center justify-center rounded-xl border border-dashed border-line text-[12px] text-muted">
              No weekly strain load in this window yet.
            </div>
          )}
        </div>
      </section>

      {/* Native-only intensity block */}
      {nativeAvailable ? (
        <section>
          <SectionHeader
            title="Intensity & aerobic signals"
            subtitle={`Recorded in native sessions within the ${windowLabel} window.`}
          />
          <div className="grid gap-4 md:grid-cols-3">
            {zone?.available ? (
              <article className="surface p-4 sm:p-5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-[13px] font-semibold text-ink">HR zone distribution</h3>
                  <span className="text-[11.5px] text-muted">
                    {zone.sessions} session{zone.sessions === 1 ? '' : 's'}
                  </span>
                </div>
                <div className="mt-3 grid grid-cols-3 gap-2">
                  <StatBlock label="Low Z1–2" value={fmtDurationMin(zone.lowIntensityMin)} />
                  <StatBlock label="Moderate Z3" value={fmtDurationMin(zone.moderateMin)} />
                  <StatBlock label="High Z4–5" value={fmtDurationMin(zone.highIntensityMin)} />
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
                <p className="mt-2.5 text-[12px] text-muted">
                  Polarized index {fmtNumber(zone.polarizedIndex, 2)}
                </p>
              </article>
            ) : null}
            {hrr?.available ? (
              <article className="surface p-4 sm:p-5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-[13px] font-semibold text-ink">Heart-rate recovery (1 min)</h3>
                  <span className="text-[11.5px] text-muted">
                    {hrr.n} session{hrr.n === 1 ? '' : 's'}
                  </span>
                </div>
                <p className="tnum mt-3 text-[24px] font-semibold leading-none text-ink">
                  {fmtNumber(hrr.avgBpm, 0)}
                  <span className="ml-1.5 text-[12px] font-normal text-muted">bpm average drop</span>
                </p>
                <p className="mt-2 text-[12px] leading-relaxed text-muted">
                  Measured one minute after each session ends.
                </p>
              </article>
            ) : null}
            {vo2?.available ? (
              <article className="surface p-4 sm:p-5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-[13px] font-semibold text-ink">VO₂max estimate</h3>
                  <span className="text-[11.5px] text-muted">
                    {vo2.n} session{vo2.n === 1 ? '' : 's'}
                  </span>
                </div>
                <p className="tnum mt-3 text-[24px] font-semibold leading-none text-ink">
                  {fmtNumber(vo2.latest, 1)}
                  <span className="ml-1.5 text-[12px] font-normal text-muted">mL/kg/min latest</span>
                </p>
                <p className="mt-2 text-[12px] leading-relaxed text-muted">
                  Average {fmtNumber(vo2.avg, 1)} mL/kg/min across recorded estimates.
                </p>
              </article>
            ) : null}
          </div>
        </section>
      ) : (
        <p className="flex items-start gap-2 text-[12.5px] leading-relaxed text-muted">
          <HeartPulse size={14} className="mt-0.5 shrink-0" />
          <span>
            Heart-rate zones, heart-rate recovery, and VO₂max aren't in these exports yet — they'll appear
            automatically once recorded by your band.
          </span>
        </p>
      )}

      {/* Workouts */}
      <section>
        <SectionHeader
          title="Workouts"
          subtitle={
            sessionsFrom && sessionsTo
              ? `${sessionsFrom} to ${sessionsTo} · synchronized with the ${windowLabel} window`
              : `Synchronized with the ${windowLabel} window`
          }
          action={
            <span className="tnum text-[12px] text-muted">
              {fmtCount(sessionsQuery.data?.totalCount ?? sessions.length)} sessions
            </span>
          }
        />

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
        ) : sessions.length === 0 ? (
          <EmptyState
            icon={<Dumbbell size={16} />}
            title={`No workouts in ${windowLabel} window`}
            description="Try a wider analysis window or import a snapshot with workout sessions."
          />
        ) : (
          <div className="surface overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setTypeFilter('all')}
                  className={`rounded-full border px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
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
                    className={`rounded-full border px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                      typeFilter === t.type
                        ? 'border-orange/40 bg-orange/10 text-orange'
                        : 'border-line text-muted hover:text-dim'
                    }`}
                  >
                    {titleCase(t.type)}
                    <span className="tnum ml-1 text-[11px] text-muted">{t.count}</span>
                  </button>
                ))}
              </div>
              <div className="relative w-full sm:w-[230px]">
                <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  aria-label="Search workouts"
                  placeholder="Search type or date…"
                  className="field h-8 py-0 pl-7 text-[12px]"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-4 py-2 text-[12px] text-muted">
              <span className="tnum">
                {filtered.length} of {sessions.length} sessions
              </span>
              <span className="tnum">· {fmtDurationMin(filteredDuration)} total</span>
              {selectedTypeSummary ? (
                <span className="tnum">
                  · {titleCase(selectedTypeSummary.type)} average strain{' '}
                  {fmtNumber(selectedTypeSummary.avgStrain, 1)} · next-day readiness{' '}
                  {selectedTypeSummary.nextDayReadinessDelta == null
                    ? DASH
                    : fmtNumber(selectedTypeSummary.nextDayReadinessDelta, 1)}{' '}
                  · HRV{' '}
                  {selectedTypeSummary.nextDayHrvPctDelta == null
                    ? DASH
                    : `${fmtNumber(selectedTypeSummary.nextDayHrvPctDelta, 1)}%`}
                </span>
              ) : null}
            </div>

            <div className="max-h-[540px] overflow-auto">
              <table className="w-full min-w-[720px] border-collapse text-[12px]">
                <thead className="sticky top-0 z-10 bg-[#0B0F16] text-left">
                  <tr className="border-b border-line text-[11px] text-muted">
                    <th className="px-4 py-2.5 font-medium">Date</th>
                    <th className="px-3 py-2.5 font-medium">Activity</th>
                    <th className="px-3 py-2.5 text-right font-medium">Duration</th>
                    <th className="px-3 py-2.5 text-right font-medium">Strain</th>
                    <th className="px-3 py-2.5 text-right font-medium">Avg / Max HR</th>
                    <th className="px-3 py-2.5 text-right font-medium">Calories</th>
                    <th className="px-3 py-2.5 font-medium">Source</th>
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
                        <td className="tnum px-4 py-2.5 text-dim">{fmtDay(s.date)}</td>
                        <td className="px-3 py-2.5">
                          <span className="inline-flex items-center gap-1.5">
                            <Icon size={12} className="text-orange" />
                            <span className="text-dim">{titleCase(s.type)}</span>
                          </span>
                        </td>
                        <td className="tnum px-3 py-2.5 text-right text-muted">{fmtDurationMin(s.durationMin)}</td>
                        <td className="tnum px-3 py-2.5 text-right text-ink">{fmtNumber(s.strain, 1)}</td>
                        <td className="tnum px-3 py-2.5 text-right text-muted">
                          {fmtNumber(s.avgHr, 0)} / {fmtNumber(s.maxHr, 0)}
                        </td>
                        <td className="tnum px-3 py-2.5 text-right text-muted">{fmtNumber(s.calories, 0)}</td>
                        <td className="px-3 py-2.5">
                          <SourceBadge source={s.source} compact />
                        </td>
                      </tr>
                    );
                  })}
                  {filtered.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-10 text-center text-[12px] text-muted">
                        No sessions match this filter.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </div>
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
