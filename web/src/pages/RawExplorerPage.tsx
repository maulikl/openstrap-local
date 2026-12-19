import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BatteryMedium,
  ChevronRight,
  Cpu,
  Gauge,
  Radio,
  RotateCcw,
  Thermometer,
  Waves,
} from 'lucide-react';
import UPlotChart, { type ChartBand, type ChartSeries, type TooltipContent } from '../components/UPlotChart';
import { EmptyState, ErrorState, Pill, Segmented, Skeleton } from '../components/ui';
import { useRawBand, useRawRanges, useRawRr, useRawSeries } from '../lib/hooks';
import { COLORS } from '../lib/metrics';
import {
  DASH,
  fmtClock,
  fmtCount,
  fmtDateTime,
  fmtNumber,
  fmtSpan,
  titleCase,
} from '../lib/format';
import type { BucketField, RawDayInfo } from '../lib/types';

type Preset = 'full' | '24' | '12' | '6' | 'zoom';
type ChannelKey = 'skin_temp_c' | 'dyn_accel_g' | 'signal_quality_logvar' | 'band_sleep_state' | 'step_count';

const HOUR = 3_600_000;
const DAY = 86_400_000;

const CHANNELS: { key: ChannelKey; label: string; color: string; unit: string; digits: number; step?: boolean; icon: typeof Thermometer }[] = [
  { key: 'skin_temp_c', label: 'Skin temp', color: COLORS.teal, unit: '°C', digits: 1, icon: Thermometer },
  { key: 'dyn_accel_g', label: 'Dynamic accel', color: COLORS.orange, unit: 'g', digits: 2, icon: Waves },
  { key: 'signal_quality_logvar', label: 'Signal quality', color: COLORS.violet, unit: 'logvar', digits: 2, icon: Radio },
  { key: 'band_sleep_state', label: 'Sleep state', color: COLORS.rem, unit: 'enum', digits: 0, step: true, icon: Activity },
  { key: 'step_count', label: 'Steps', color: COLORS.sky, unit: 'steps', digits: 0, step: true, icon: ChevronRight },
];

function align(arr: (number | null)[] | undefined, len: number): (number | null)[] {
  if (!arr) return new Array(len).fill(null);
  if (arr.length === len) return arr;
  return Array.from({ length: len }, (_, i) => arr[i] ?? null);
}

function rollingRmssd(rr: (number | null)[], window = 60): (number | null)[] {
  const n = rr.length;
  const out: (number | null)[] = new Array(n).fill(null);
  const queue: number[] = [];
  let sumSq = 0;
  for (let i = 0; i < n; i += 1) {
    if (i > 0) {
      const a = rr[i];
      const b = rr[i - 1];
      if (a !== null && b !== null) {
        const diff = a - b;
        if (Math.abs(diff) < 500) {
          queue.push(diff * diff);
          sumSq += diff * diff;
        }
      }
    }
    if (queue.length > window) {
      const removed = queue.shift();
      if (removed !== undefined) sumSq -= removed;
    }
    if (queue.length >= Math.min(10, window)) out[i] = Math.sqrt(sumSq / queue.length);
  }
  return out;
}

function Panel({
  title,
  subtitle,
  right,
  children,
}: {
  title: string;
  subtitle?: string;
  right?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="surface overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-line px-4 py-3">
        <div>
          <h2 className="text-[12.5px] font-medium text-ink">{title}</h2>
          {subtitle ? <p className="mt-0.5 text-[10.5px] text-muted">{subtitle}</p> : null}
        </div>
        {right}
      </div>
      <div className="p-3 sm:p-4">{children}</div>
    </section>
  );
}

function StatStrip({ items }: { items: { label: string; value: string; accent?: string }[] }) {
  return (
    <div
      className="mt-3 grid gap-px overflow-hidden rounded-lg border border-line bg-line"
      style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(112px, 1fr))' }}
    >
      {items.map((s) => (
        <div key={s.label} className="bg-[#0B0F16] px-3 py-2">
          <p className="text-[8.5px] font-medium uppercase tracking-[0.1em] text-faint">{s.label}</p>
          <p className="tnum mt-0.5 font-mono text-[12px]" style={{ color: s.accent ?? '#C6CEDB' }}>
            {s.value}
          </p>
        </div>
      ))}
    </div>
  );
}

function ModeBadge({ raw, bucketMs }: { raw: boolean; bucketMs?: number }) {
  return raw ? (
    <Pill color="#F43F5E">
      <span className="h-1 w-1 rounded-full bg-rose live-dot" /> RAW 1 HZ
    </Pill>
  ) : (
    <Pill color="#F59E0B">
      BUCKETED · {bucketMs ? `${Math.round(bucketMs / 1000)}s` : 'min/max/mean'}
    </Pill>
  );
}

export function RawExplorerPage() {
  const ranges = useRawRanges();
  const [preset, setPreset] = useState<Preset>('full');
  const [windowRange, setWindowRange] = useState<{ from: number; to: number } | null>(null);
  const [device, setDevice] = useState('');
  const [channel, setChannel] = useState<ChannelKey>('skin_temp_c');
  const [eventFilter, setEventFilter] = useState<string | null>(null);
  const areaRef = useRef<HTMLDivElement>(null);
  const [px, setPx] = useState(900);

  const min = ranges.data?.minTsMs ?? null;
  const max = ranges.data?.maxTsMs ?? null;

  useEffect(() => {
    if (!min || !max) return;
    setWindowRange((prev) => {
      if (!prev) return { from: min, to: max };
      const invalid =
        !Number.isFinite(prev.from) ||
        !Number.isFinite(prev.to) ||
        prev.to <= prev.from ||
        prev.to < min ||
        prev.from > max;
      return invalid ? { from: min, to: max } : prev;
    });
  }, [min, max]);

  useEffect(() => {
    const el = areaRef.current;
    if (!el) return;
    const measure = () => {
      const w = Math.round(el.clientWidth / 64) * 64;
      setPx(Math.max(320, Math.min(3600, w)));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const query = windowRange ? { from: windowRange.from, to: windowRange.to, px, device } : null;
  const seriesQ = useRawSeries(query);
  const rrQ = useRawRr(query);
  const bandQ = useRawBand(windowRange);

  const applyPreset = (p: Preset) => {
    setPreset(p);
    if (!min || !max) return;
    if (p === 'full') {
      setWindowRange({ from: min, to: max });
      return;
    }
    const hours = p === '24' ? 24 : p === '12' ? 12 : 6;
    setWindowRange({ from: Math.max(min, max - hours * HOUR), to: max });
  };

  const zoomTo = (fromSec: number, toSec: number) => {
    const from = Math.round(fromSec * 1000);
    const to = Math.round(toSec * 1000);
    if (to - from < 60_000) return;
    setPreset('zoom');
    setWindowRange({ from, to });
  };

  const dayWindow = (d: RawDayInfo): { from: number; to: number } => {
    const dayFrom = d.utcDay * DAY;
    const dayTo = dayFrom + DAY;
    const from = min !== null && max !== null ? Math.max(dayFrom, min) : dayFrom;
    const to = min !== null && max !== null ? Math.min(dayTo, max) : dayTo;
    return { from, to };
  };

  const applyDay = (d: RawDayInfo) => {
    const range = dayWindow(d);
    if (range.to <= range.from) return;
    setPreset('zoom');
    setWindowRange(range);
  };

  const isDayActive = (d: RawDayInfo): boolean => {
    if (!windowRange) return false;
    const range = dayWindow(d);
    return windowRange.from === range.from && windowRange.to === range.to;
  };

  const resetToFull = () => applyPreset('full');

  const availableDays = useMemo(
    () => [...(ranges.data?.availableDays ?? [])].sort((a, b) => b.utcDay - a.utcDay),
    [ranges.data?.availableDays],
  );

  const spanning = windowRange ? windowRange.to - windowRange.from : max && min ? max - min : 0;
  const series = seriesQ.data;
  const rr = rrQ.data;

  /* ------------------------------- HR ------------------------------- */
  const hr = useMemo(() => {
    if (!series) return null;
    const n = series.ts.length;
    const x = series.ts.map((t) => t / 1000);
    const isRaw = series.mode === 'raw';
    const rawHr = align(series.raw?.hr, n);
    const bucket = series.buckets?.hr;

    let defs: ChartSeries[];
    let bands: ChartBand[] = [];
    let data: [number[], ...(number | null)[][]];
    let minVals: (number | null)[] = [];
    let maxVals: (number | null)[] = [];
    let meanVals: (number | null)[] = [];

    if (isRaw || !bucket) {
      defs = [{ label: 'Heart rate', color: COLORS.coral, width: 1.15, fill: `${COLORS.coral}0E` }];
      data = [x, rawHr];
    } else {
      minVals = align(bucket.min, n);
      maxVals = align(bucket.max, n);
      meanVals = align(bucket.mean, n);
      defs = [
        { label: 'min', color: 'transparent', hidden: true, width: 0 },
        { label: 'max', color: 'transparent', hidden: true, width: 0 },
        { label: 'Mean HR', color: COLORS.coral, width: 1.6 },
      ];
      bands = [{ between: [0, 1], color: COLORS.coral, opacity: 0.16 }];
      data = [x, minVals, maxVals, meanVals];
    }

    const tooltip = (idx: number): TooltipContent | null => {
      const t = series.ts[idx];
      if (t == null) return null;
      const rows =
        isRaw || !bucket
          ? [{ label: 'HR', value: `${fmtNumber(rawHr[idx], 0)} bpm`, color: COLORS.coral }]
          : [
              { label: 'Max', value: `${fmtNumber(maxVals[idx], 0)} bpm`, color: COLORS.coral },
              { label: 'Mean', value: `${fmtNumber(meanVals[idx], 0)} bpm`, color: COLORS.coral },
              { label: 'Min', value: `${fmtNumber(minVals[idx], 0)} bpm`, color: `${COLORS.coral}99` },
            ];
      return {
        title: fmtDateTime(t),
        subtitle: isRaw || !bucket ? '1 Hz raw' : `${series.bucketMs / 1000}s buckets`,
        rows,
      };
    };

    return { x, defs, bands, data, tooltip, mode: series.mode, bucketMs: series.bucketMs, stats: series.stats?.hr, totalRows: series.totalRows };
  }, [series]);

  /* ------------------------------- RR ------------------------------- */
  const rrChart = useMemo(() => {
    if (!rr) return null;
    const n = rr.ts.length;
    const x = rr.ts.map((t) => t / 1000);
    const beats = rr.mode === 'beats';
    const bucket = rr.buckets;

    if (beats) {
      const values = align(rr.rrMs, n);
      const rmssd = rollingRmssd(values, 60);
      const defs: ChartSeries[] = [
        { label: 'RR interval', color: COLORS.cyan, width: 1, points: true, pointSize: 2.2 },
        { label: 'Rolling RMSSD', color: COLORS.violet, width: 1.5, scale: 'y2' },
      ];
      const data: [number[], ...(number | null)[][]] = [x, values, rmssd];
      const tooltip = (idx: number): TooltipContent | null => {
        const t = rr.ts[idx];
        if (t == null) return null;
        return {
          title: fmtDateTime(t),
          subtitle: 'beat-to-beat',
          rows: [
            { label: 'RR', value: `${fmtNumber(values[idx], 0)} ms`, color: COLORS.cyan },
            { label: 'RMSSD (60b)', value: `${fmtNumber(rmssd[idx], 1)} ms`, color: COLORS.violet },
          ],
        };
      };
      return { defs, data, bands: [] as ChartBand[], tooltip, showY2: true, mode: rr.mode, bucketMs: rr.bucketMs } as const;
    }

    const p05 = align(bucket.p05, n);
    const p50 = align(bucket.p50, n);
    const p95 = align(bucket.p95, n);
    const rmssd = align(bucket.rmssd, n);
    const defs: ChartSeries[] = [
      { label: 'p05', color: 'transparent', hidden: true, width: 0 },
      { label: 'p95', color: 'transparent', hidden: true, width: 0 },
      { label: 'Median RR', color: COLORS.cyan, width: 1.5 },
      { label: 'RMSSD', color: COLORS.violet, width: 1.4, scale: 'y2' },
    ];
    const bands: ChartBand[] = [{ between: [0, 1], color: COLORS.cyan, opacity: 0.15 }];
    const data: [number[], ...(number | null)[][]] = [x, p05, p95, p50, rmssd];
    const tooltip = (idx: number): TooltipContent | null => {
      const t = rr.ts[idx];
      if (t == null) return null;
      return {
        title: fmtDateTime(t),
        subtitle: `${rr.bucketMs / 1000}s buckets`,
        rows: [
          { label: 'p95', value: `${fmtNumber(p95[idx], 0)} ms`, color: `${COLORS.cyan}99` },
          { label: 'Median', value: `${fmtNumber(p50[idx], 0)} ms`, color: COLORS.cyan },
          { label: 'p05', value: `${fmtNumber(p05[idx], 0)} ms`, color: `${COLORS.cyan}99` },
          { label: 'RMSSD', value: `${fmtNumber(rmssd[idx], 1)} ms`, color: COLORS.violet },
        ],
      };
    };
    return { defs, data, bands, tooltip, showY2: true, mode: rr.mode, bucketMs: rr.bucketMs } as const;
  }, [rr]);

  /* ---------------------------- channel ----------------------------- */
  const channelChart = useMemo(() => {
    const meta = CHANNELS.find((c) => c.key === channel) ?? CHANNELS[0];
    if (!series)
      return {
        meta,
        defs: [] as ChartSeries[],
        bands: [] as ChartBand[],
        data: null as [number[], ...(number | null)[][]] | null,
        tooltip: undefined,
      };
    const n = series.ts.length;
    const x = series.ts.map((t) => t / 1000);
    const rawVals = align(series.raw?.[channel], n);
    const bucket: BucketField | undefined = series.buckets?.[channel];

    let defs: ChartSeries[];
    let bands: ChartBand[] = [];
    let data: [number[], ...(number | null)[][]];
    let bucketed = false;
    let mins: (number | null)[] = [];
    let maxs: (number | null)[] = [];
    let means: (number | null)[] = [];

    if (series.mode === 'raw' || !bucket) {
      defs = [{ label: meta.label, color: meta.color, width: 1.2, step: meta.step, fill: `${meta.color}0D` }];
      data = [x, rawVals];
    } else {
      mins = align(bucket.min, n);
      maxs = align(bucket.max, n);
      means = align(bucket.mean, n);
      bucketed = true;
      defs = [
        { label: 'min', color: 'transparent', hidden: true, width: 0 },
        { label: 'max', color: 'transparent', hidden: true, width: 0 },
        { label: meta.label, color: meta.color, width: 1.5, step: meta.step },
      ];
      bands = [{ between: [0, 1], color: meta.color, opacity: 0.15 }];
      data = [x, mins, maxs, means];
    }

    const fmtChannel = (v: number | null) => `${fmtNumber(v, meta.digits)}${meta.unit ? ` ${meta.unit}` : ''}`;

    const tooltip = (idx: number): TooltipContent | null => {
      const t = series.ts[idx];
      if (t == null) return null;
      const rows = bucketed
        ? [
            { label: 'Max', value: fmtChannel(maxs[idx] ?? null), color: meta.color },
            { label: 'Mean', value: fmtChannel(means[idx] ?? null), color: meta.color },
            { label: 'Min', value: fmtChannel(mins[idx] ?? null), color: `${meta.color}99` },
          ]
        : [{ label: meta.label, value: fmtChannel(rawVals[idx] ?? null), color: meta.color }];
      return {
        title: fmtDateTime(t),
        subtitle: bucketed ? `${series.bucketMs / 1000}s buckets` : '1 Hz raw',
        rows,
      };
    };

    return { meta, defs, bands, data, tooltip };
  }, [series, channel]);

  if (ranges.isLoading && !ranges.data) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-[150px] w-full rounded-2xl" />
        <Skeleton className="h-[320px] w-full rounded-2xl" />
        <Skeleton className="h-[280px] w-full rounded-2xl" />
      </div>
    );
  }

  if (ranges.isError) {
    return <ErrorState title="Raw telemetry unavailable" error={ranges.error} onRetry={() => void ranges.refetch()} />;
  }

  if (!ranges.data?.hasRaw) {
    return (
      <EmptyState
        icon={<Radio size={18} />}
        title="No 1 Hz raw telemetry in this archive"
        description="Import a snapshot from the native Gen5 band to unlock high-resolution 1 Hz sensor streams and beat-to-beat RR intervals."
      />
    );
  }

  const band = bandQ.data;
  const eventCounts = Object.entries(band?.eventCounts ?? {}).sort((a, b) => b[1] - a[1]);
  const events = (band?.events ?? [])
    .filter((e) => !eventFilter || e.name === eventFilter)
    .slice(-16)
    .reverse();

  const rrStats = rr?.stats;

  return (
    <div className="anim-in space-y-4" ref={areaRef}>
      {/* Control bar */}
      <section className="surface p-3.5 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <Segmented
              value={preset}
              onChange={(v) => applyPreset(v)}
              options={
                [
                  { value: 'full', label: 'Full capture' },
                  { value: '24', label: 'Last 24h' },
                  { value: '12', label: 'Last 12h' },
                  { value: '6', label: 'Last 6h' },
                ] as { value: Preset; label: string }[]
              }
            />
            <div className="flex items-center gap-1.5">
              {series ? <ModeBadge raw={series.mode === 'raw'} bucketMs={series.bucketMs} /> : null}
              {preset === 'zoom' ? (
                <button
                  type="button"
                  onClick={() => applyPreset('full')}
                  className="inline-flex items-center gap-1 rounded-full border border-line bg-raised px-2.5 py-1 text-[10px] font-medium text-dim transition-colors hover:text-ink"
                >
                  <RotateCcw size={10} /> Reset zoom
                </button>
              ) : null}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {ranges.data.devices.length > 1 ? (
              <select
                className="field h-8 w-auto py-0 text-[11px]"
                value={device}
                onChange={(e) => setDevice(e.target.value)}
                aria-label="Device"
              >
                <option value="">Primary band</option>
                {ranges.data.devices.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            ) : null}
            <span className="font-mono text-[10px] text-faint">
              {windowRange ? `${fmtDateTime(windowRange.from)} → ${fmtDateTime(windowRange.to)}` : '—'}
            </span>
          </div>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-4">
          {[
            { label: 'Capture span', value: fmtSpan(spanning / HOUR), icon: <Gauge size={11} /> },
            { label: '1 Hz rows', value: fmtCount(ranges.data.totalOneHzRows), icon: <Activity size={11} /> },
            { label: 'RR rows', value: fmtCount(ranges.data.totalRrRows), icon: <Waves size={11} /> },
            {
              label: 'Battery',
              value: band?.battery?.length ? `${fmtNumber(band.battery[band.battery.length - 1]?.pct, 0)}%` : DASH,
              icon: <BatteryMedium size={11} />,
            },
          ].map((k) => (
            <div key={k.label} className="flex items-center justify-between bg-[#0B0F16] px-3.5 py-2.5">
              <div>
                <p className="text-[8.5px] uppercase tracking-[0.1em] text-faint">{k.label}</p>
                <p className="tnum mt-0.5 font-mono text-[13px] text-ink">{k.value}</p>
              </div>
              <span className="text-faint">{k.icon}</span>
            </div>
          ))}
        </div>
        <p className="mt-2 flex items-center gap-1.5 text-[10px] text-faint">
          <Cpu size={10} /> Drag any chart to zoom · every zoom re-queries the server with the visible{" "}
          <span className="mono">[from, to]</span> and chart pixel width. Double-click a chart to reset to full capture.
        </p>

        {availableDays.length > 0 ? (
          <div className="mt-3 border-t border-line pt-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="text-[9px] font-semibold uppercase tracking-[0.11em] text-faint">Jump to raw day</span>
              <span className="font-mono text-[9px] text-faint">
                {availableDays.length} day{availableDays.length === 1 ? '' : 's'} with 1 Hz / RR capture
              </span>
            </div>
            <div className="flex gap-1.5 overflow-x-auto pb-1 no-scrollbar">
              {availableDays.map((d) => {
                const active = isDayActive(d);
                return (
                  <button
                    key={d.date}
                    type="button"
                    onClick={() => applyDay(d)}
                    aria-pressed={active}
                    title={`${d.date} · ${fmtCount(d.oneHzRows)} 1 Hz rows · ${fmtCount(d.rrRows)} RR rows${d.fromArchive ? ' · from archive buckets' : ''}`}
                    className={`ring-focus shrink-0 rounded-lg border px-2.5 py-1.5 text-left transition-colors ${
                      active
                        ? 'border-emerald/45 bg-emerald/10'
                        : 'border-line bg-[#0B0F16] hover:border-line-strong hover:bg-[#10161f]'
                    }`}
                  >
                    <span className="flex items-center gap-1.5">
                      <span className={`font-mono text-[9.5px] ${active ? 'text-emerald' : 'text-dim'}`}>{d.date}</span>
                      {d.fromArchive ? (
                        <span className="rounded border border-violet/30 bg-violet/10 px-1 py-px font-mono text-[7.5px] uppercase tracking-wide text-violet">
                          Archive
                        </span>
                      ) : null}
                    </span>
                    <span className="mt-0.5 block font-mono text-[8.5px] text-faint">
                      {fmtCount(d.oneHzRows)} 1Hz · {fmtCount(d.rrRows)} RR
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}
      </section>

      {/* HR */}
      <Panel
        title="Heart rate · 1 Hz"
        subtitle={
          hr?.stats
            ? `${fmtCount(hr.stats.nonNullCount)} valid samples · ${hr.mode === 'raw' ? 'crisp trace' : 'min / max / mean envelope'}`
            : 'Loading stream…'
        }
        right={hr ? <ModeBadge raw={hr.mode === 'raw'} bucketMs={hr.bucketMs} /> : null}
      >
        {seriesQ.isError ? (
          <ErrorState error={seriesQ.error} onRetry={() => void seriesQ.refetch()} />
        ) : hr && hr.data ? (
          <>
            <UPlotChart
              data={hr.data}
              series={hr.defs}
              bands={hr.bands}
              height={236}
              xTick="auto"
              tooltip={hr.tooltip}
              onZoom={zoomTo}
              onResetZoom={resetToFull}
              zoomable
              yFmt={(v) => fmtNumber(v, 0)}
              syncKey="raw-telemetry"
              emptyMessage="No heart-rate samples in this window"
            />
            <StatStrip
              items={[
                { label: 'Min', value: `${fmtNumber(hr.stats?.min ?? null, 0)} bpm` },
                { label: 'P50', value: `${fmtNumber(hr.stats?.p50 ?? null, 0)} bpm` },
                { label: 'Mean', value: `${fmtNumber(hr.stats?.mean ?? null, 1)} bpm`, accent: COLORS.coral },
                { label: 'P95', value: `${fmtNumber(hr.stats?.p95 ?? null, 0)} bpm` },
                { label: 'Max', value: `${fmtNumber(hr.stats?.max ?? null, 0)} bpm` },
                { label: 'Valid samples', value: fmtCount(hr.stats?.nonNullCount ?? null) },
              ]}
            />
          </>
        ) : (
          <Skeleton className="h-[236px] w-full rounded-xl" />
        )}
      </Panel>

      {/* RR */}
      <Panel
        title="Beat-to-beat RR & rolling RMSSD"
        subtitle={
          rr
            ? rr.mode === 'beats'
              ? `${fmtCount(rr.stats?.count ?? 0)} beats · RMSSD 60-beat window`
              : `p05 / p50 / p95 envelope · ${Math.round((rr.bucketMs ?? 0) / 1000)}s buckets`
            : 'Loading RR intervals…'
        }
        right={rr ? <ModeBadge raw={rr.mode === 'beats'} bucketMs={rr.bucketMs} /> : null}
      >
        {rrQ.isError ? (
          <ErrorState error={rrQ.error} onRetry={() => void rrQ.refetch()} />
        ) : rrChart && rrChart.data ? (
          <>
            <UPlotChart
              data={rrChart.data}
              series={rrChart.defs}
              bands={rrChart.bands ?? []}
              height={228}
              xTick="auto"
              tooltip={rrChart.tooltip}
              onZoom={zoomTo}
              onResetZoom={resetToFull}
              zoomable
              showY2
              yFmt={(v) => fmtNumber(v, 0)}
              y2Fmt={(v) => fmtNumber(v, 0)}
              syncKey="raw-telemetry"
              emptyMessage="No RR intervals in this window"
            />
            <StatStrip
              items={[
                { label: 'RMSSD', value: `${fmtNumber(rrStats?.rmssdMs ?? null, 1)} ms`, accent: COLORS.cyan },
                { label: 'SDNN', value: `${fmtNumber(rrStats?.sdnnMs ?? null, 1)} ms` },
                { label: 'pNN50', value: rrStats?.pnn50Pct == null ? DASH : `${fmtNumber(rrStats.pnn50Pct, 1)}%` },
                { label: 'Mean RR', value: `${fmtNumber(rrStats?.meanRrMs ?? null, 0)} ms` },
                { label: 'Min RR', value: `${fmtNumber(rrStats?.minRrMs ?? null, 0)} ms` },
                { label: 'Max RR', value: `${fmtNumber(rrStats?.maxRrMs ?? null, 0)} ms` },
                { label: 'Beats', value: fmtCount(rrStats?.count ?? null) },
              ]}
            />
          </>
        ) : (
          <Skeleton className="h-[228px] w-full rounded-xl" />
        )}
      </Panel>

      {/* Channels */}
      <section className="grid items-start gap-4 xl:grid-cols-[1.35fr_0.65fr]">
        <Panel
          title="Secondary sensor channels"
          subtitle="Skin temp, motion, signal quality, sleep state and step counter"
          right={
            <div className="flex flex-wrap gap-1">
              {CHANNELS.map((c) => {
                const active = c.key === channel;
                return (
                  <button
                    key={c.key}
                    type="button"
                    onClick={() => setChannel(c.key)}
                    className="rounded-full border px-2 py-[3px] text-[10px] font-medium transition-all"
                    style={{
                      color: active ? c.color : '#6B7488',
                      borderColor: active ? `${c.color}45` : 'rgba(255,255,255,0.07)',
                      background: active ? `${c.color}12` : 'transparent',
                    }}
                  >
                    {c.label}
                  </button>
                );
              })}
            </div>
          }
        >
          {channelChart.data ? (
            <UPlotChart
              key={channel}
              data={channelChart.data}
              series={channelChart.defs}
              bands={channelChart.bands ?? []}
              height={216}
              xTick="auto"
              tooltip={channelChart.tooltip}
              onZoom={zoomTo}
              onResetZoom={resetToFull}
              zoomable
              syncKey="raw-telemetry"
              yFmt={(v) => fmtNumber(v, channelChart.meta.digits)}
              emptyMessage={`No ${channelChart.meta.label.toLowerCase()} samples in this window`}
            />
          ) : (
            <Skeleton className="h-[216px] w-full rounded-xl" />
          )}
          <p className="mt-2 text-[10px] leading-relaxed text-faint">
            {channel === 'band_sleep_state'
              ? 'Device sleep-state enum rendered as a step trace — values are reported exactly as recorded.'
              : `Aggregated min/max/mean when zoomed out; raw device samples when the window resolves under the backend bucket threshold.`}
          </p>
        </Panel>

        <div className="space-y-4">
          <Panel
            title="Battery discharge"
            subtitle={bandQ.isError ? 'Band telemetry error' : 'band_battery · sampled pct'}
            right={<BatteryMedium size={13} className="text-teal" />}
          >
            {bandQ.isError ? (
              <ErrorState
                title="Band telemetry unavailable"
                error={bandQ.error}
                onRetry={() => void bandQ.refetch()}
              />
            ) : band?.battery?.length ? (
              <UPlotChart
                data={[
                  band.battery.map((b) => b.tsMs / 1000),
                  band.battery.map((b) => b.pct),
                ]}
                series={[{ label: 'Battery', color: COLORS.teal, width: 1.6, step: true, fill: `${COLORS.teal}14` }]}
                height={148}
                xTick="auto"
                showLegend={false}
                yDomain={[0, 100]}
                yFmt={(v) => `${fmtNumber(v, 0)}%`}
                tooltip={(idx) => {
                  const b = band.battery[idx];
                  if (!b) return null;
                  return {
                    title: fmtDateTime(b.tsMs),
                    rows: [{ label: 'Battery', value: `${fmtNumber(b.pct, 0)}%`, color: COLORS.teal }],
                  };
                }}
              />
            ) : bandQ.isLoading ? (
              <Skeleton className="h-[148px] w-full rounded-xl" />
            ) : (
              <p className="py-6 text-center text-[11px] text-muted">No battery samples in this window.</p>
            )}
          </Panel>

          <Panel
            title="Firmware events"
            subtitle={
              bandQ.isError
                ? 'Band telemetry error'
                : band
                  ? `${fmtCount(Object.values(band.eventCounts).reduce((a, b) => a + b, 0))} events captured`
                  : '—'
            }
            right={<Radio size={13} className="text-violet" />}
          >
            {bandQ.isError ? (
              <ErrorState
                title="Band events unavailable"
                error={bandQ.error}
                onRetry={() => void bandQ.refetch()}
              />
            ) : (
              <>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setEventFilter(null)}
                    className={`rounded-full border px-2 py-[3px] font-mono text-[9.5px] transition-colors ${
                      eventFilter === null ? 'border-violet/50 bg-violet/10 text-violet' : 'border-line text-muted hover:text-dim'
                    }`}
                  >
                    all
                  </button>
                  {eventCounts.slice(0, 8).map(([name, count]) => (
                    <button
                      key={name}
                      type="button"
                      onClick={() => setEventFilter((prev) => (prev === name ? null : name))}
                      className={`rounded-full border px-2 py-[3px] font-mono text-[9.5px] transition-colors ${
                        eventFilter === name
                          ? 'border-violet/50 bg-violet/10 text-violet'
                          : 'border-line text-muted hover:text-dim'
                      }`}
                    >
                      {name} <span className="text-faint">{count}</span>
                    </button>
                  ))}
                </div>

                <div className="mt-3 max-h-[170px] space-y-1 overflow-y-auto">
                  {events.length ? (
                    events.map((e, i) => (
                      <div
                        key={`${e.tsMs}-${i}`}
                        className="flex items-center justify-between gap-2 rounded-md border border-line/60 bg-[#0B0F16] px-2 py-1.5"
                      >
                        <span className="font-mono text-[9.5px] text-dim">{e.name}</span>
                        <span className="font-mono text-[9px] text-faint">{fmtClock(e.tsMs)}</span>
                      </div>
                    ))
                  ) : (
                    <p className="py-4 text-center text-[10.5px] text-muted">No events for this filter.</p>
                  )}
                </div>

                {band?.rawArchiveSummary ? (
                  <div className="mt-3 border-t border-line pt-2.5">
                    <p className="flex items-center justify-between text-[9.5px] text-faint">
                      <span>raw_archive_frames</span>
                      <span className="font-mono text-dim">{fmtCount(band.rawArchiveSummary.count)}</span>
                    </p>
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {Object.entries(band.rawArchiveSummary.reasons ?? {}).map(([reason, count]) => (
                        <span
                          key={reason}
                          className="rounded border border-line bg-raised px-1.5 py-px font-mono text-[8.5px] text-faint"
                        >
                          {reason} · {count}
                        </span>
                      ))}
                    </div>
                  </div>
                ) : null}
              </>
            )}
          </Panel>
        </div>
      </section>

      <p className="text-[10px] text-faint">
        {series
          ? `${fmtCount(series.totalRows)} rows in window · ${titleCase(series.mode)} mode · px=${px} · device=${
              device || 'primary'
            }`
          : 'Waiting for raw stream…'}
      </p>
    </div>
  );
}
