import { useMemo } from 'react';
import { AlertCircle, Clock, Flame, Moon, Sparkles, Waves } from 'lucide-react';
import { Drawer } from './Drawer';
import { UPlotMini } from './DaySeriesChart';
import { SourceBadge } from './SourceBadge';
import { EmptyState, ErrorState, Pill, Skeleton } from './ui';
import { useDayDetail } from '../lib/hooks';
import { SLEEP_STAGE_COLORS, COLORS } from '../lib/metrics';
import {
  DASH,
  fmtClock,
  fmtDateTime,
  fmtDurationMin,
  fmtNumber,
  prettyKey,
  titleCase,
} from '../lib/format';
import type { DayDetail, HypnogramSegment, SeriesData } from '../lib/types';

const SCALAR_META: Record<string, { label: string; unit?: string; digits?: number }> = {
  readiness: { label: 'Readiness', digits: 0 },
  rmssd: { label: 'HRV (RMSSD)', unit: 'ms', digits: 1 },
  rhr: { label: 'Resting HR', unit: 'bpm', digits: 0 },
  strain: { label: 'Strain', digits: 1 },
  tst_min: { label: 'Total sleep', unit: 'min', digits: 0 },
  rem_min: { label: 'REM', unit: 'min', digits: 0 },
  deep_min: { label: 'Deep', unit: 'min', digits: 0 },
  light_min: { label: 'Light', unit: 'min', digits: 0 },
  awake_min: { label: 'Awake', unit: 'min', digits: 0 },
  efficiency: { label: 'Sleep efficiency', unit: '%', digits: 0 },
  resp_rate: { label: 'Respiratory rate', unit: '/min', digits: 1 },
  spo2: { label: 'SpO₂', unit: '%', digits: 1 },
  skin_temp_c: { label: 'Skin temp', unit: '°C', digits: 1 },
  calories_total: { label: 'Calories', unit: 'kcal', digits: 0 },
  active_calories: { label: 'Active calories', unit: 'kcal', digits: 0 },
  basal_calories: { label: 'Basal calories', unit: 'kcal', digits: 0 },
  steps: { label: 'Steps', digits: 0 },
  sleep_latency_min: { label: 'Sleep latency', unit: 'min', digits: 0 },
  disturbances: { label: 'Disturbances', digits: 0 },
  cycle_count: { label: 'Sleep cycles', digits: 0 },
  recovery_score: { label: 'Recovery', digits: 0 },
  day_strain: { label: 'Day strain', digits: 1 },
};

const STAGE_LABEL: Record<string, string> = {
  awake: 'Awake',
  wake: 'Awake',
  rem: 'REM',
  deep: 'Deep',
  sws: 'Deep',
  light: 'Light',
};

type SeriesCardMeta = { title: string; color: string; unit: string; digits: number };

const KNOWN_SERIES: Record<string, SeriesCardMeta> = {
  hr_curve: { title: 'Heart rate', color: COLORS.coral, unit: 'bpm', digits: 0 },
  hrv_timeline: { title: 'HRV timeline', color: COLORS.cyan, unit: 'ms', digits: 1 },
  skin_temp_day: { title: 'Skin temperature', color: COLORS.teal, unit: '°C', digits: 1 },
};

function inferSeriesMeta(key: string, series: SeriesData): SeriesCardMeta {
  const known = KNOWN_SERIES[key];
  if (known) return known;
  const lower = key.toLowerCase();
  const present = (series.v ?? []).filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  const allInt = present.length > 0 && present.every((v) => Number.isInteger(v));
  const title = prettyKey(key);
  if (lower.includes('hrv') || lower.includes('rmssd')) return { title, color: COLORS.cyan, unit: 'ms', digits: 1 };
  if (lower.includes('temp')) return { title, color: COLORS.teal, unit: '°C', digits: 1 };
  if (lower.includes('hr') || lower.includes('heart')) return { title, color: COLORS.coral, unit: 'bpm', digits: 0 };
  if (lower.includes('spo2')) return { title, color: COLORS.sky, unit: '%', digits: 1 };
  if (lower.includes('step')) return { title, color: COLORS.sky, unit: 'steps', digits: 0 };
  if (lower.includes('accel') || lower.includes('motion')) return { title, color: COLORS.orange, unit: 'g', digits: 2 };
  if (lower.includes('sleep')) return { title, color: COLORS.rem, unit: '', digits: 0 };
  return { title, color: COLORS.violet, unit: '', digits: allInt ? 0 : 1 };
}

function stageKey(raw: string): string {
  const s = raw.toLowerCase();
  if (s.includes('wake') || s === 'awake' || s === 'a') return 'awake';
  if (s.includes('rem') || s === 'r') return 'rem';
  if (s.includes('deep') || s.includes('sws')) return 'deep';
  if (s.includes('light')) return 'light';
  return s;
}

function scalarDigits(value: number): number {
  return Number.isInteger(value) ? 0 : 2;
}

function Hypnogram({ segments, sleepWindow }: { segments: HypnogramSegment[]; sleepWindow?: unknown }) {
  const stages = useMemo(() => {
    const set = new Set<string>();
    for (const s of segments) set.add(stageKey(s.stage));
    const ordered = ['awake', 'rem', 'light', 'deep'].filter((s) => set.has(s));
    for (const s of set) if (!ordered.includes(s)) ordered.push(s);
    return ordered;
  }, [segments]);

  const start = Math.min(...segments.map((s) => s.start));
  const end = Math.max(...segments.map((s) => s.end));
  const total = Math.max(1, end - start);

  const win = (sleepWindow ?? {}) as Record<string, unknown>;
  const bedMs = typeof win.startTsMs === 'number' ? win.startTsMs : typeof win.start === 'number' ? win.start : null;
  const wakeMs = typeof win.endTsMs === 'number' ? win.endTsMs : typeof win.end === 'number' ? win.end : null;

  return (
    <div>
      <div className="mb-2 flex items-center justify-between text-[10px] text-faint">
        <span className="inline-flex items-center gap-1">
          <Clock size={10} /> {bedMs ? fmtClock(bedMs) : DASH}
        </span>
        <span className="font-mono">{fmtDurationMin(total / 60000)}</span>
        <span className="inline-flex items-center gap-1">
          {wakeMs ? fmtClock(wakeMs) : DASH} <Clock size={10} />
        </span>
      </div>
      <div className="space-y-1.5">
        {stages.map((stage) => (
          <div key={stage} className="flex items-center gap-2">
            <span className="w-11 shrink-0 text-right text-[9.5px] font-medium text-faint">
              {STAGE_LABEL[stage] ?? titleCase(stage)}
            </span>
            <div className="relative h-4 flex-1 overflow-hidden rounded-[4px] bg-white/[0.03]">
              {segments
                .filter((s) => stageKey(s.stage) === stage)
                .map((s, i) => {
                  const left = ((s.start - start) / total) * 100;
                  const width = Math.max(0.25, ((s.end - s.start) / total) * 100);
                  return (
                    <div
                      key={i}
                      title={`${STAGE_LABEL[stage] ?? stage} · ${fmtClock(s.start)}–${fmtClock(s.end)}`}
                      className="absolute inset-y-0"
                      style={{
                        left: `${left}%`,
                        width: `${width}%`,
                        background: SLEEP_STAGE_COLORS[stage] ?? '#64748B',
                        opacity: 0.85,
                      }}
                    />
                  );
                })}
            </div>
          </div>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap gap-3">
        {stages.map((stage) => (
          <span key={stage} className="inline-flex items-center gap-1.5 text-[10px] text-muted">
            <span
              className="h-2 w-2 rounded-[2px]"
              style={{ background: SLEEP_STAGE_COLORS[stage] ?? '#64748B' }}
            />
            {STAGE_LABEL[stage] ?? titleCase(stage)}
          </span>
        ))}
      </div>
    </div>
  );
}

function DaySeriesChart({ title, series, color, unit, digits }: {
  title: string;
  series: SeriesData;
  color: string;
  unit: string;
  digits: number;
}) {
  const prepared = useMemo(() => {
    const pairs = (series.t ?? [])
      .map((t, i) => ({ t, v: series.v?.[i] ?? null }))
      .filter((p) => Number.isFinite(p.t))
      .sort((a, b) => a.t - b.t);
    let ts = pairs.map((p) => p.t);
    const max = ts.length ? ts.reduce((m, v) => (v > m ? v : m), -Infinity) : 0;
    let relative = false;
    if (max > 1e12) {
      ts = ts.map((v) => Math.floor(v / 1000));
    } else if (max < 1e8) {
      // Relative seconds from the start of the day — not epoch time.
      relative = true;
    }
    return { data: [ts, pairs.map((p) => p.v)] as [number[], (number | null)[]], relative };
  }, [series]);

  if (!series.t?.length) return null;

  return (
    <div className="rounded-xl border border-line bg-[#0B0F16] p-3">
      <div className="mb-1 flex items-center justify-between">
        <span className="text-[10.5px] font-medium text-dim">{title}</span>
        <span className="font-mono text-[9px] text-faint">
          {series.t.length} samples · {unit || 'value'}
        </span>
      </div>
      <UPlotMini
        data={prepared.data}
        color={color}
        height={132}
        unit={unit}
        digits={digits}
        metricLabel={title}
        relativeX={prepared.relative}
      />
    </div>
  );
}

export function DayDetailDrawer({ date, onClose }: { date: string | null; onClose: () => void }) {
  const query = useDayDetail(date);

  return (
    <Drawer
      open={Boolean(date)}
      onClose={onClose}
      width={680}
      title={
        query.data ? (
          <>
            <span className="text-[15px] font-semibold text-ink">
              {new Date(`${query.data.date}T12:00:00`).toLocaleDateString('en-US', {
                weekday: 'long',
                month: 'long',
                day: 'numeric',
                year: 'numeric',
              })}
            </span>
            <SourceBadge
              source={query.data.source}
              deviceFamily={query.data.deviceFamily}
              imported={query.data.imported}
              algoVersion={query.data.algoVersion}
            />
            {query.data.finalized === false ? <Pill color="#F59E0B">Provisional</Pill> : null}
          </>
        ) : (
          <span className="text-[15px] font-semibold text-ink">{date ?? 'Day detail'}</span>
        )
      }
      subtitle={query.data ? `${Object.keys(query.data.scalars ?? {}).length} scalars · ${query.data.hasOneHz ? 'raw 1 Hz available' : 'no 1 Hz data'}` : 'Loading day…'}
    >
      {query.isLoading ? (
        <div className="space-y-3">
          <Skeleton className="h-28 w-full rounded-xl" />
          <Skeleton className="h-44 w-full rounded-xl" />
          <Skeleton className="h-36 w-full rounded-xl" />
        </div>
      ) : query.isError ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : query.data ? (
        <DayBody day={query.data} />
      ) : null}
    </Drawer>
  );
}

function DayBody({ day }: { day: DayDetail }) {
  const scalars = day.scalars ?? {};
  const known = Object.keys(SCALAR_META).filter((k) => k in scalars);
  const rest = Object.keys(scalars)
    .filter((k) => !known.includes(k))
    .sort();
  const ordered = [...known, ...rest];

  const accounting = (day.sleep?.accounting ?? {}) as Record<string, unknown>;
  const accountingKeys = ['tst_min', 'rem_min', 'deep_min', 'light_min', 'awake_min', 'efficiency', 'sleep_latency_min'];
  const accountingPresent = accountingKeys.filter((k) => typeof accounting[k] === 'number');

  const hypnogram = day.sleep?.hypnogram ?? [];
  const series = day.series ?? {};

  const knownSeriesOrder = Object.keys(KNOWN_SERIES);
  const seriesKeys = [
    ...knownSeriesOrder.filter((k) => series[k]?.t?.length),
    ...Object.keys(series)
      .filter((k) => !knownSeriesOrder.includes(k) && series[k]?.t?.length)
      .sort(),
  ];
  const seriesCards = seriesKeys.map((key) => ({
    key,
    series: series[key],
    ...inferSeriesMeta(key, series[key]),
  }));

  const sessions = day.sessions ?? [];

  return (
    <div className="space-y-6">
      {/* Scalars */}
      <section>
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-[11px] font-semibold uppercase tracking-[0.1em] text-faint">Daily scalars</h3>
          <span className="font-mono text-[9.5px] text-faint">
            {day.algoVersion != null ? `algo v${day.algoVersion}` : 'algo —'}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-3">
          {ordered.map((key) => {
            const meta = SCALAR_META[key];
            const value = scalars[key];
            const digits = meta?.digits ?? (value == null ? 0 : scalarDigits(value));
            const unit = meta?.unit ?? '';
            return (
              <div key={key} className="bg-[#0B0F16] px-3 py-2.5">
                <p className="truncate text-[9.5px] uppercase tracking-[0.06em] text-faint">
                  {meta?.label ?? prettyKey(key)}
                </p>
                <p className="tnum mt-0.5 font-mono text-[13px] text-ink">
                  {value == null ? <span className="italic text-faint">{DASH}</span> : fmtNumber(value, digits)}
                  {value != null && unit ? <span className="ml-1 text-[9.5px] text-muted">{unit}</span> : null}
                </p>
              </div>
            );
          })}
          {ordered.length === 0 ? (
            <div className="col-span-full bg-[#0B0F16] px-3 py-4 text-[11px] text-muted">No scalars recorded.</div>
          ) : null}
        </div>
      </section>

      {/* Sleep */}
      <section>
        <div className="mb-2 flex items-center gap-1.5">
          <Moon size={12} className="text-violet" />
          <h3 className="text-[11px] font-semibold uppercase tracking-[0.1em] text-faint">Sleep architecture</h3>
        </div>
        {hypnogram.length > 0 ? (
          <div className="rounded-xl border border-line bg-[#0B0F16] p-4">
            <Hypnogram segments={hypnogram} sleepWindow={day.sleep?.window} />
            {accountingPresent.length > 0 ? (
              <div className="mt-4 grid grid-cols-3 gap-2 border-t border-line pt-3 sm:grid-cols-4">
                {accountingPresent.map((k) => (
                  <div key={k}>
                    <p className="text-[9px] uppercase tracking-[0.06em] text-faint">{SCALAR_META[k]?.label ?? prettyKey(k)}</p>
                    <p className="tnum mt-0.5 font-mono text-[12px] text-dim">
                      {fmtNumber(accounting[k] as number, SCALAR_META[k]?.digits ?? 0)}
                      <span className="ml-0.5 text-[9px] text-faint">{SCALAR_META[k]?.unit ?? ''}</span>
                    </p>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        ) : (
          <EmptyState
            icon={<Moon size={16} />}
            title="No hypnogram for this day"
            description="Import a snapshot that includes sleep staging, or select a native band day."
          />
        )}
      </section>

      {/* Intraday series */}
      {seriesCards.length > 0 ? (
        <section>
          <div className="mb-2 flex items-center gap-1.5">
            <Waves size={12} className="text-cyan" />
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.1em] text-faint">Intraday curves</h3>
          </div>
          <div className="space-y-2.5">
            {seriesCards.map((s) => (
              <DaySeriesChart
                key={s.key}
                title={s.title}
                series={s.series}
                color={s.color}
                unit={s.unit}
                digits={s.digits}
              />
            ))}
          </div>
        </section>
      ) : null}

      {/* Sessions */}
      <section>
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <Flame size={12} className="text-orange" />
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.1em] text-faint">Workouts</h3>
          </div>
          <span className="font-mono text-[9.5px] text-faint">{sessions.length} session(s)</span>
        </div>
        {sessions.length > 0 ? (
          <div className="space-y-1.5">
            {sessions.map((s) => (
              <div
                key={String(s.id)}
                className="flex items-center gap-3 rounded-lg border border-line bg-[#0B0F16] px-3 py-2"
              >
                <span className="grid h-7 w-7 place-items-center rounded-md bg-orange/10 text-orange">
                  <Flame size={12} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[11.5px] font-medium text-ink">{titleCase(s.type)}</p>
                  <p className="font-mono text-[9.5px] text-faint">
                    {fmtDateTime(s.startTsMs)} · {fmtDurationMin(s.durationMin)}
                  </p>
                </div>
                <div className="flex items-center gap-3 font-mono text-[10px]">
                  <span className="text-orange">{fmtNumber(s.strain, 1)}</span>
                  <span className="text-muted">{fmtNumber(s.avgHr, 0)} bpm</span>
                  <span className="text-faint">{fmtNumber(s.calories, 0)} kcal</span>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="flex items-center gap-1.5 rounded-lg border border-line bg-[#0B0F16] px-3 py-2.5 text-[11px] text-muted">
            <AlertCircle size={12} /> No workouts recorded on this day.
          </p>
        )}
      </section>

      <div className="flex items-center gap-1.5 border-t border-line pt-3 text-[9.5px] text-faint">
        <Sparkles size={10} />
        Null scalars are shown as {DASH} — never filled with zero.
      </div>
    </div>
  );
}
