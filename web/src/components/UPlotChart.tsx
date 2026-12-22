import { useEffect, useMemo, useRef, useState } from 'react';
import uPlot from 'uplot';

export interface ChartSeries {
  label: string;
  color: string;
  /** Line width in CSS px. Default 1.75. */
  width?: number;
  dash?: number[];
  /** Render individual points (scatter / beats). */
  points?: boolean;
  pointSize?: number;
  /** Area fill color under the line. */
  fill?: string;
  /** Draw a stepped line (categorical / hold-last-value channels). */
  step?: boolean;
  /** Attach to the secondary right-hand axis. */
  scale?: 'y' | 'y2';
  /** Data-only helper series (e.g. min/max band edges) — no legend. */
  hidden?: boolean;
}

export interface ChartBand {
  /** 0-based indices into the `series` prop (excluding x). */
  between: [number, number];
  color: string;
  /** Opacity of the band fill, 0..1. Default 0.14. */
  opacity?: number;
}

export interface ChartSeam {
  x: number;
  label?: string;
}

export interface TooltipRow {
  label: string;
  value: string;
  color?: string;
}

export interface TooltipContent {
  title?: string;
  subtitle?: string;
  rows: TooltipRow[];
}

export type XTickMode = 'day' | 'auto' | 'time';

const AXIS_STROKE = '#4A5266';
const GRID_STROKE = 'rgba(255,255,255,0.045)';
const FONT = '10.5px ui-monospace, SFMono-Regular, Menlo, monospace';

function hexA(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return hex;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

function compact(v: number): string {
  const abs = Math.abs(v);
  if (abs >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`;
  if (abs >= 10_000) return `${(v / 1000).toFixed(0)}k`;
  if (abs >= 1000) return `${(v / 1000).toFixed(1)}k`;
  if (abs >= 100) return v.toFixed(0);
  if (abs >= 10) return String(Math.round(v * 10) / 10);
  if (abs >= 1) return String(Math.round(v * 100) / 100);
  if (abs === 0) return '0';
  return v.toFixed(2);
}

export default function UPlotChart({
  data,
  series,
  height = 220,
  xTick = 'auto',
  bands = [],
  seams = [],
  tooltip,
  onZoom,
  onResetZoom,
  zoomable = false,
  xRelative = false,
  yFmt,
  y2Fmt,
  yDomain,
  y2Domain,
  showLegend = true,
  showY2 = false,
  className = '',
  emptyMessage = 'No data in this window',
  syncKey,
}: {
  data: uPlot.AlignedData;
  series: ChartSeries[];
  height?: number;
  xTick?: XTickMode;
  bands?: ChartBand[];
  seams?: ChartSeam[];
  tooltip?: (idx: number) => TooltipContent | null;
  onZoom?: (min: number, max: number) => void;
  /** Invoked when the user double-clicks to reset the zoomed view. */
  onResetZoom?: () => void;
  zoomable?: boolean;
  /** Format the X axis as relative elapsed seconds instead of epoch time. */
  xRelative?: boolean;
  yFmt?: (v: number) => string;
  y2Fmt?: (v: number) => string;
  yDomain?: [number | null, number | null];
  y2Domain?: [number | null, number | null];
  showLegend?: boolean;
  showY2?: boolean;
  className?: string;
  emptyMessage?: string;
  /** Group key — charts with the same key share a synchronized crosshair. */
  syncKey?: string;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<uPlot | null>(null);
  const readyRef = useRef(false);
  const programmaticRef = useRef(false);
  const [width, setWidth] = useState(0);
  const [ready, setReady] = useState(false);

  const tooltipRef = useRef(tooltip);
  tooltipRef.current = tooltip;
  const onZoomRef = useRef(onZoom);
  onZoomRef.current = onZoom;
  const onResetZoomRef = useRef(onResetZoom);
  onResetZoomRef.current = onResetZoom;
  const yFmtRef = useRef(yFmt);
  yFmtRef.current = yFmt;
  const y2FmtRef = useRef(y2Fmt);
  y2FmtRef.current = y2Fmt;
  const xTickRef = useRef(xTick);
  xTickRef.current = xTick;
  const xRelativeRef = useRef(xRelative);
  xRelativeRef.current = xRelative;
  const widthRef = useRef(width);
  widthRef.current = width;
  const heightRef = useRef(height);
  heightRef.current = height;

  const hasData = useMemo(() => {
    if (!data || data.length < 2) return false;
    const x = data[0];
    if (!x || x.length === 0) return false;
    for (let si = 1; si < data.length; si += 1) {
      const col = data[si] as unknown as (number | null | undefined)[] | undefined;
      if (!col || typeof col.length !== 'number') continue;
      for (let i = 0; i < col.length; i += 1) {
        const v = col[i];
        if (typeof v === 'number' && Number.isFinite(v)) return true;
      }
    }
    return false;
  }, [data]);

  /* ---------------------------- measure ---------------------------- */
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => {
      const w = Math.max(0, Math.floor(el.clientWidth));
      setWidth((prev) => (Math.abs(prev - w) >= 1 ? w : prev));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    setReady(width > 0 && hasData);
  }, [width, hasData]);

  const structuralKey = useMemo(
    () =>
      JSON.stringify({
        series,
        bands,
        seams,
        xTick,
        xRelative,
        zoomable,
        yDomain,
        y2Domain,
        showY2,
        syncKey,
      }),
    [series, bands, seams, xTick, xRelative, zoomable, yDomain, y2Domain, showY2, syncKey],
  );

  /* ---------------------------- lifecycle --------------------------- */
  useEffect(() => {
    if (!ready) return;
    const host = hostRef.current;
    if (!host || width <= 0) return;

    const y2Enabled = showY2 || series.some((s) => s.scale === 'y2');

    const uSeries: uPlot.Series[] = [{ label: 'Time', value: (_u, v) => (v == null ? '—' : String(v)) }];
    for (const s of series) {
      const stepPath = s.step ? uPlot.paths.stepped?.({ align: 1 }) : undefined;
      uSeries.push({
        label: s.label,
        stroke: s.color,
        width: s.width ?? 1.75,
        dash: s.dash,
        scale: s.scale ?? 'y',
        fill: s.fill,
        paths: stepPath,
        points: s.points
          ? {
              show: true,
              size: s.pointSize ?? 3,
              width: 0,
              stroke: s.color,
              fill: s.color,
            }
          : { show: false },
      });
    }

    const uBands: uPlot.Band[] = bands.map((b) => ({
      series: [b.between[0] + 1, b.between[1] + 1] as [number, number],
      fill: hexA(b.color, b.opacity ?? 0.14),
    }));

    const xValues = (_u: uPlot, splits: number[]): (string | null)[] => {
      if (xRelativeRef.current) {
        return splits.map((v) => {
          const total = Math.max(0, Math.round(v));
          const h = Math.floor(total / 3600);
          const m = Math.floor((total % 3600) / 60);
          return `+${h}:${String(m).padStart(2, '0')}`;
        });
      }
      if (xTickRef.current === 'day') {
        return splits.map((v) => {
          const d = new Date(v * 1000);
          return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
        });
      }
      const span = splits.length > 1 ? splits[splits.length - 1] - splits[0] : 0;
      return splits.map((v) => {
        const d = new Date(v * 1000);
        if (xTickRef.current === 'time' || span <= 60 * 60 * 30) {
          return d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false });
        }
        if (xTickRef.current === 'auto' && span <= 60 * 60 * 24 * 5) {
          const hh = String(d.getHours()).padStart(2, '0');
          const mm = String(d.getMinutes()).padStart(2, '0');
          return `${d.toLocaleDateString('en-US', { month: 'short' })} ${d.getDate()} ${hh}:${mm}`;
        }
        return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
      });
    };

    const yValues = (_u: uPlot, splits: number[]): (string | null)[] =>
      splits.map((v) => (yFmtRef.current ? yFmtRef.current(v) : compact(v)));

    const axes: uPlot.Axis[] = [
      {
        scale: 'x',
        stroke: AXIS_STROKE,
        font: FONT,
        size: 28,
        gap: 6,
        grid: { show: true, stroke: GRID_STROKE, width: 1 },
        ticks: { show: true, stroke: 'rgba(255,255,255,0.07)', width: 1, size: 4 },
        values: xValues,
      },
      {
        scale: 'y',
        stroke: AXIS_STROKE,
        font: FONT,
        size: 44,
        gap: 6,
        grid: { show: true, stroke: GRID_STROKE, width: 1 },
        ticks: { show: true, stroke: 'rgba(255,255,255,0.07)', width: 1, size: 4 },
        values: yValues,
      },
    ];
    if (y2Enabled) {
      axes.push({
        scale: 'y2',
        side: 1,
        stroke: AXIS_STROKE,
        font: FONT,
        size: 52,
        gap: 6,
        grid: { show: false },
        ticks: { show: true, stroke: 'rgba(255,255,255,0.07)', width: 1, size: 4 },
        values: (_u, splits) => splits.map((v) => (y2FmtRef.current ? y2FmtRef.current(v) : compact(v))),
      });
    }

    const opts: uPlot.Options = {
      width,
      height,
      padding: [10, 12, 0, 0],
      legend: { show: false },
      cursor: {
        y: false,
        x: true,
        ...(syncKey ? { sync: { key: syncKey, setSeries: false } } : {}),
        points: {
          show: true,
          size: 6,
          width: 2,
          stroke: (_u, si) => series[si - 1]?.color ?? '#fff',
          fill: '#07090E',
        },
        drag: zoomable
          ? { x: true, y: false, setScale: true, dist: 6, uni: 40 }
          : { x: false, y: false, setScale: false },
      },
      scales: {
        x: { time: true },
        y: {
          auto: true,
          range:
            yDomain && (yDomain[0] !== null || yDomain[1] !== null)
              ? (_u, min, max) => [yDomain[0] ?? min, yDomain[1] ?? max]
              : undefined,
        },
        ...(y2Enabled
          ? {
              y2: {
                auto: true,
                range:
                  y2Domain && (y2Domain[0] !== null || y2Domain[1] !== null)
                    ? (_u, min, max) => [y2Domain[0] ?? min, y2Domain[1] ?? max]
                    : undefined,
              },
            }
          : {}),
      },
      series: uSeries,
      bands: uBands,
      axes,
      hooks: {
        draw: [
          (u) => {
            if (seams.length === 0) return;
            const ctx = u.ctx;
            const { left, top, width: pw, height: ph } = u.bbox;
            ctx.save();
            const visible = seams
              .map((seam) => ({ seam, x: u.valToPos(seam.x, 'x') }))
              .filter(({ x }) => x >= left && x <= left + pw)
              .sort((a, b) => a.x - b.x);

            for (const { x } of visible) {
              ctx.beginPath();
              ctx.setLineDash([3, 4]);
              ctx.lineWidth = 1;
              ctx.strokeStyle = 'rgba(255,255,255,0.24)';
              ctx.moveTo(x, top);
              ctx.lineTo(x, top + ph);
              ctx.stroke();
              ctx.setLineDash([]);
              ctx.beginPath();
              ctx.arc(x, top + 3, 1.8, 0, Math.PI * 2);
              ctx.fillStyle = 'rgba(255,255,255,0.55)';
              ctx.fill();
            }

            // Stagger labels into lanes so nearby seams never collide.
            ctx.font = '11px ui-sans-serif, system-ui, -apple-system, sans-serif';
            ctx.fillStyle = 'rgba(255,255,255,0.5)';
            const laneBoxes: { x1: number; x2: number }[][] = [[], [], []];
            for (const { seam, x } of visible) {
              if (!seam.label) continue;
              const raw = seam.label.length > 28 ? `${seam.label.slice(0, 27)}…` : seam.label;
              const textW = ctx.measureText(raw).width;
              const alignRight = x - left > pw * 0.72;
              const x1 = alignRight ? x - 4 - textW : x + 4;
              const x2 = x1 + textW;
              let placedLane = -1;
              for (let lane = 0; lane < laneBoxes.length; lane += 1) {
                const y = top + 15 + lane * 13;
                if (y > top + ph - 2) break;
                const collides = laneBoxes[lane].some((box) => x1 < box.x2 + 6 && x2 > box.x1 - 6);
                if (!collides) {
                  placedLane = lane;
                  break;
                }
              }
              if (placedLane === -1) continue;
              laneBoxes[placedLane].push({ x1, x2 });
              const y = top + 15 + placedLane * 13;
              ctx.textAlign = alignRight ? 'right' : 'left';
              ctx.fillText(raw, alignRight ? x - 4 : x + 4, y);
              ctx.textAlign = 'left';
            }
            ctx.restore();
          },
        ],
        setCursor: [
          (u) => {
            const tip = tipRef.current;
            if (!tip) return;
            const idx = u.cursor.idx;
            const cx = u.cursor.left;
            const cy = u.cursor.top;
            if (idx == null || cx == null || cx < 0 || !tooltipRef.current) {
              tip.style.display = 'none';
              return;
            }
            const content = tooltipRef.current(idx);
            if (!content) {
              tip.style.display = 'none';
              return;
            }
            const rows = content.rows
              .map(
                (r) =>
                  `<div class="tt-row"><span class="tt-label">${
                    r.color ? `<span class="tt-swatch" style="background:${esc(r.color)}"></span>` : ''
                  }${esc(r.label)}</span><span class="tt-value">${esc(r.value)}</span></div>`,
              )
              .join('');
            const title = content.title
              ? `<div class="tt-title"><span>${esc(content.title)}</span>${
                  content.subtitle ? `<span style="color:#5B6478;font-family:var(--font-mono)">${esc(content.subtitle)}</span>` : ''
                }</div>`
              : '';
            tip.innerHTML = title + rows;
            tip.style.display = 'block';

            const rootLeft = u.root.offsetLeft;
            const rootTop = u.root.offsetTop;
            const overLeft = parseFloat(u.over.style.left || '0');
            const overTop = parseFloat(u.over.style.top || '0');
            const tw = tip.offsetWidth;
            const th = tip.offsetHeight;
            const px = rootLeft + overLeft + cx;
            const py = rootTop + overTop + (cy ?? 0);
            const flip = px + 16 + tw > widthRef.current;
            const left = flip ? px - tw - 16 : px + 16;
            const top = Math.max(6, Math.min(py - 12, heightRef.current - th - 6));
            tip.style.transform = `translate(${Math.max(4, left)}px, ${top}px)`;
          },
        ],
        setScale: [
          (u, key) => {
            if (key !== 'x' || !zoomable) return;
            if (!readyRef.current || programmaticRef.current) return;
            const { min, max } = u.scales.x;
            if (min != null && max != null) onZoomRef.current?.(min, max);
          },
        ],
      },
    };

    const u = new uPlot(opts, data, host);
    chartRef.current = u;
    // uPlot commits its first auto-ranged scale through a microtask. Keep the
    // zoom listener disarmed until after that commit so opening a page never
    // looks like a user zoom.
    readyRef.current = false;
    const arm = window.requestAnimationFrame(() => {
      readyRef.current = true;
    });

    const onDblClick = () => {
      programmaticRef.current = true;
      try {
        u.setData(u.data);
      } finally {
        programmaticRef.current = false;
      }
      onResetZoomRef.current?.();
    };
    u.over.addEventListener('dblclick', onDblClick);

    return () => {
      readyRef.current = false;
      window.cancelAnimationFrame(arm);
      u.over.removeEventListener('dblclick', onDblClick);
      u.destroy();
      chartRef.current = null;
    };
    // `data` is applied through the imperative effect below; recreating the
    // chart on every data tick would reset a user's zoom. Height-only changes
    // are applied via setSize in the resize effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, structuralKey]);

  /* keep the chart in step with width changes without losing zoom */
  useEffect(() => {
    const u = chartRef.current;
    if (!u || width <= 0) return;
    u.setSize({ width, height });
  }, [width, height]);

  /* push new data, resetting scales only when the caller intends a new view */
  useEffect(() => {
    const u = chartRef.current;
    if (!u) return;
    if (data.length < 2 || data[0]?.length === 0) return;
    programmaticRef.current = true;
    try {
      u.setData(data, true);
    } finally {
      programmaticRef.current = false;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  const legendSeries = series.filter((s) => !s.hidden);

  return (
    <div
      ref={wrapRef}
      className={`relative w-full ${className}`}
      style={{ minHeight: ready ? undefined : height }}
    >
      {showLegend && legendSeries.length > 0 ? (
        <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1">
          {legendSeries.map((s) => (
            <span key={s.label} className="inline-flex items-center gap-1.5 text-[11.5px] text-muted">
              <span className="h-[3px] w-3 rounded-full" style={{ background: s.color }} />
              {s.label}
            </span>
          ))}
          {seams.length > 0 ? (
            <span className="inline-flex items-center gap-1.5 text-[11.5px] text-muted">
              <span className="h-3 border-l border-dashed border-white/30" />
              sensor period / milestone
            </span>
          ) : null}
        </div>
      ) : null}

      {hasData ? (
        <>
          <div ref={hostRef} />
          {!ready ? <div className="skeleton absolute inset-x-0 top-0" style={{ height }} /> : null}
          <div ref={tipRef} className="chart-tooltip" style={{ display: 'none' }} />
        </>
      ) : (
        <div
          className="flex flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-line bg-surface/30"
          style={{ height }}
        >
          <span className="text-[12px] font-medium text-muted">{emptyMessage}</span>
          <span className="text-[11.5px] text-faint">Nothing to chart for this range</span>
        </div>
      )}
    </div>
  );
}
