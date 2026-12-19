import { useMemo } from 'react';
import { Activity, CalendarDays, ChevronRight, Clock, Flame, HeartPulse, Moon, Timer } from 'lucide-react';
import { Drawer } from './Drawer';
import UPlotChart, { type ChartBand, type ChartSeries, type TooltipContent } from './UPlotChart';
import { SourceBadge } from './SourceBadge';
import { Button, EmptyState, ErrorState, Pill, Skeleton } from './ui';
import { useSessionDetail, useSessionHr } from '../lib/hooks';
import { COLORS, readinessZone } from '../lib/metrics';
import {
  DASH,
  fmtClock,
  fmtCount,
  fmtDateTime,
  fmtDayLong,
  fmtDurationMin,
  fmtNumber,
  fmtPct,
  fmtSleepHours,
  titleCase,
} from '../lib/format';
import { toFiniteNumber, type RawSeriesResponse, type SessionDetailResponse, type SessionRow } from '../lib/types';

function align(arr: (number | null)[] | undefined, len: number): (number | null)[] {
  if (!arr) return new Array(len).fill(null);
  if (arr.length === len) return arr;
  return Array.from({ length: len }, (_, i) => arr[i] ?? null);
}

interface HrChartModel {
  data: [number[], ...(number | null)[][]];
  series: ChartSeries[];
  bands: ChartBand[];
  tooltip: (idx: number) => TooltipContent | null;
}

function buildHrChart(res: RawSeriesResponse | undefined): HrChartModel | null {
  if (!res || !res.ts?.length) return null;
  const n = res.ts.length;
  const x = res.ts.map((t) => t / 1000);
  const rawHr = align(res.raw?.hr, n);
  const bucket = res.buckets?.hr;
  const rawPresent = rawHr.some((v) => v !== null);

  const rawModel = (): HrChartModel => ({
    data: [x, rawHr],
    series: [{ label: 'Heart rate', color: COLORS.coral, width: 1.35, fill: `${COLORS.coral}12` }],
    bands: [],
    tooltip: (idx) => {
      const t = res.ts[idx];
      if (t == null) return null;
      return {
        title: fmtDateTime(t),
        subtitle: '1 Hz raw',
        rows: [{ label: 'HR', value: `${fmtNumber(rawHr[idx], 0)} bpm`, color: COLORS.coral }],
      };
    },
  });

  if (rawPresent && (res.mode === 'raw' || !bucket)) return rawModel();
  if (!bucket) return rawPresent ? rawModel() : null;

  const mins = align(bucket.min, n);
  const maxs = align(bucket.max, n);
  const means = align(bucket.mean, n);
  if (!means.some((v) => v !== null)) return rawPresent ? rawModel() : null;

  return {
    data: [x, mins, maxs, means],
    series: [
      { label: 'min', color: 'transparent', hidden: true, width: 0 },
      { label: 'max', color: 'transparent', hidden: true, width: 0 },
      { label: 'Mean HR', color: COLORS.coral, width: 1.6 },
    ],
    bands: [{ between: [0, 1], color: COLORS.coral, opacity: 0.16 }],
    tooltip: (idx) => {
      const t = res.ts[idx];
      if (t == null) return null;
      return {
        title: fmtDateTime(t),
        subtitle: `${Math.round((res.bucketMs ?? 0) / 1000)}s buckets`,
        rows: [
          { label: 'Max', value: `${fmtNumber(maxs[idx], 0)} bpm`, color: COLORS.coral },
          { label: 'Mean', value: `${fmtNumber(means[idx], 0)} bpm`, color: COLORS.coral },
          { label: 'Min', value: `${fmtNumber(mins[idx], 0)} bpm`, color: `${COLORS.coral}99` },
        ],
      };
    },
  };
}

function MetricTile({
  label,
  value,
  unit,
  accent,
}: {
  label: string;
  value: string;
  unit?: string;
  accent?: string;
}) {
  return (
    <div className="bg-[#0B0F16] px-3 py-2.5">
      <p className="text-[8.5px] font-medium uppercase tracking-[0.09em] text-faint">{label}</p>
      <p className="tnum mt-0.5 font-mono text-[13px]" style={{ color: accent ?? '#C6CEDB' }}>
        {value}
        {unit ? <span className="ml-1 text-[9.5px] text-muted">{unit}</span> : null}
      </p>
    </div>
  );
}

const KNOWN_SESSION_KEYS = new Set([
  'id',
  'date',
  'startTsMs',
  'endTsMs',
  'type',
  'status',
  'durationMin',
  'strain',
  'calories',
  'maxHr',
  'avgHr',
  'source',
]);

function dayMetric(day: SessionDetailResponse['day'], key: string): number | null {
  if (!day) return null;
  const scalars = day.scalars ?? {};
  const extra = day as unknown as Record<string, unknown>;
  const nested = extra.metrics && typeof extra.metrics === 'object' ? (extra.metrics as Record<string, unknown>) : {};
  return toFiniteNumber(scalars[key]) ?? toFiniteNumber(nested[key]) ?? toFiniteNumber(extra[key]);
}

function SessionBody({
  detail,
  hrChart,
  hrLoading,
  hrError,
  hrRefetch,
  onOpenDay,
}: {
  detail: SessionDetailResponse;
  hrChart: HrChartModel | null;
  hrLoading: boolean;
  hrError: unknown;
  hrRefetch: () => void;
  onOpenDay: (date: string) => void;
}) {
  const session: SessionRow = detail.session;
  const day = detail.day;
  const dayDate = day?.date ?? session.date;

  const extras = Object.entries(session).filter(
    ([key, value]) =>
      !KNOWN_SESSION_KEYS.has(key) &&
      value !== null &&
      value !== undefined &&
      (typeof value === 'number' || typeof value === 'string'),
  );

  const readiness = dayMetric(day, 'readiness');
  const zone = readinessZone(readiness);

  return (
    <div className="space-y-6">
      <section>
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-[11px] font-semibold uppercase tracking-[0.1em] text-faint">Workout metrics</h3>
          <span className="font-mono text-[9.5px] text-faint">id {String(session.id)}</span>
        </div>
        <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-4">
          <MetricTile label="Duration" value={fmtDurationMin(session.durationMin)} />
          <MetricTile label="Strain" value={fmtNumber(session.strain, 1)} accent={COLORS.orange} />
          <MetricTile label="Avg HR" value={fmtNumber(session.avgHr, 0)} unit="bpm" accent={COLORS.coral} />
          <MetricTile label="Max HR" value={fmtNumber(session.maxHr, 0)} unit="bpm" accent={COLORS.coral} />
          <MetricTile label="Calories" value={fmtNumber(session.calories, 0)} unit="kcal" accent={COLORS.amber} />
          <MetricTile
            label="Next-day readiness"
            value={day ? fmtNumber(readiness, 0) : DASH}
            accent={day ? zone.color : undefined}
          />
          <MetricTile label="Status" value={session.status ? titleCase(session.status) : DASH} />
          <MetricTile label="Date" value={session.date || DASH} />
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-lg border border-line bg-[#0B0F16] px-3 py-2 text-[10px] text-muted">
          <span className="inline-flex items-center gap-1.5">
            <CalendarDays size={11} className="text-faint" /> {session.date}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Clock size={11} className="text-faint" /> {fmtDateTime(session.startTsMs)} → {fmtClock(session.endTsMs)}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Timer size={11} className="text-faint" /> {fmtCount(Math.round(Number.isFinite(session.durationMin) ? session.durationMin : 0))} min
          </span>
          <SourceBadge source={session.source} compact />
        </div>
        {extras.length > 0 ? (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {extras.map(([key, value]) => (
              <span
                key={key}
                className="inline-flex items-center gap-1.5 rounded-md border border-line bg-raised px-2 py-1 font-mono text-[9.5px]"
              >
                <span className="text-faint">{titleCase(key)}</span>
                <span className="text-dim">{typeof value === 'number' ? fmtNumber(value, Number.isInteger(value) ? 0 : 2) : String(value)}</span>
              </span>
            ))}
          </div>
        ) : null}
      </section>

      <section>
        <div className="mb-2 flex items-center gap-1.5">
          <HeartPulse size={12} className="text-rose" />
          <h3 className="text-[11px] font-semibold uppercase tracking-[0.1em] text-faint">Workout heart rate</h3>
        </div>
        {!detail.hasOneHz ? (
          <p className="rounded-xl border border-line bg-[#0B0F16] px-3 py-3 text-[11px] text-muted">
            No 1 Hz heart-rate capture is linked to this workout.
          </p>
        ) : hrLoading ? (
          <Skeleton className="h-[210px] w-full rounded-xl" />
        ) : hrError ? (
          <ErrorState title="Heart-rate trace unavailable" error={hrError} onRetry={hrRefetch} />
        ) : hrChart ? (
          <div className="rounded-xl border border-line bg-[#0B0F16] p-3">
            <UPlotChart
              data={hrChart.data}
              series={hrChart.series}
              bands={hrChart.bands}
              height={210}
              xTick="auto"
              tooltip={hrChart.tooltip}
              yFmt={(v) => fmtNumber(v, 0)}
              showLegend={false}
              emptyMessage="No heart-rate samples during this workout"
            />
            <p className="mt-2 text-[9.5px] text-faint">
              Embedded 1 Hz heart-rate trace fetched for the session window {fmtClock(session.startTsMs)}–{fmtClock(session.endTsMs)}.
            </p>
          </div>
        ) : (
          <p className="rounded-xl border border-line bg-[#0B0F16] px-3 py-3 text-[11px] text-muted">
            No heart-rate samples were captured during this workout window.
          </p>
        )}
      </section>

      <section>
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Activity size={12} className="text-cyan" />
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.1em] text-faint">Linked day context</h3>
          </div>
          {day ? (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => onOpenDay(dayDate)}
              icon={<ChevronRight size={12} />}
            >
              Open full day
            </Button>
          ) : null}
        </div>
        {!day ? (
          <EmptyState
            icon={<Moon size={16} />}
            title="No daily context linked"
            description="This session is not attached to a daily record in the current archive."
          />
        ) : (
          <div className="rounded-xl border border-line bg-[#0B0F16] p-3">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <span className="text-[12px] font-medium text-ink">{fmtDayLong(dayDate)}</span>
              <SourceBadge
                source={day.source}
                deviceFamily={day.deviceFamily}
                imported={day.imported}
                algoVersion={day.algoVersion}
                compact
              />
              {day.finalized === false ? <Pill color="#F59E0B">Provisional</Pill> : null}
            </div>
            <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-3">
              <MetricTile label="Readiness" value={fmtNumber(readiness, 0)} accent={zone.color} />
              <MetricTile label="HRV (RMSSD)" value={fmtNumber(dayMetric(day, 'rmssd'), 1)} unit="ms" accent={COLORS.cyan} />
              <MetricTile label="Resting HR" value={fmtNumber(dayMetric(day, 'rhr'), 0)} unit="bpm" accent={COLORS.coral} />
              <MetricTile label="Sleep" value={fmtSleepHours(dayMetric(day, 'tst_min'))} />
              <MetricTile label="Efficiency" value={fmtPct(dayMetric(day, 'efficiency'), 0)} accent={COLORS.violet} />
              <MetricTile label="Day strain" value={fmtNumber(dayMetric(day, 'strain'), 1)} accent={COLORS.orange} />
            </div>
          </div>
        )}
      </section>

      <div className="flex items-center gap-1.5 border-t border-line pt-3 text-[9.5px] text-faint">
        <Flame size={10} />
        Missing measurements stay as {DASH} — never zero-filled.
      </div>
    </div>
  );
}

export function SessionDetailDrawer({
  sessionId,
  onClose,
  onOpenDay,
}: {
  sessionId: string | null;
  onClose: () => void;
  onOpenDay: (date: string) => void;
}) {
  const detailQuery = useSessionDetail(sessionId);
  const detail = detailQuery.data;
  const hrQuery = useSessionHr(detail?.hasOneHz ? detail.session : null);
  const hrChart = useMemo(() => buildHrChart(hrQuery.data), [hrQuery.data]);
  const session = detail?.session;

  return (
    <Drawer
      open={Boolean(sessionId)}
      onClose={onClose}
      width={640}
      title={
        session ? (
          <>
            <span className="text-[15px] font-semibold text-ink">{titleCase(session.type)}</span>
            <SourceBadge source={session.source} compact />
            <Pill color="#F97316">{fmtDayLong(session.date)}</Pill>
          </>
        ) : (
          <span className="text-[15px] font-semibold text-ink">Workout session</span>
        )
      }
      subtitle={
        session
          ? `${fmtDateTime(session.startTsMs)} → ${fmtClock(session.endTsMs)} · ${fmtDurationMin(session.durationMin)} · ${fmtDayLong(session.date)}`
          : 'Loading session details…'
      }
    >
      {detailQuery.isLoading ? (
        <div className="space-y-3">
          <Skeleton className="h-28 w-full rounded-xl" />
          <Skeleton className="h-52 w-full rounded-xl" />
          <Skeleton className="h-36 w-full rounded-xl" />
        </div>
      ) : detailQuery.isError ? (
        <ErrorState
          title="Could not load workout details"
          error={detailQuery.error}
          onRetry={() => void detailQuery.refetch()}
        />
      ) : detail ? (
        <SessionBody
          detail={detail}
          hrChart={hrChart}
          hrLoading={hrQuery.isLoading}
          hrError={hrQuery.isError ? hrQuery.error : null}
          hrRefetch={() => void hrQuery.refetch()}
          onOpenDay={onOpenDay}
        />
      ) : null}
    </Drawer>
  );
}
