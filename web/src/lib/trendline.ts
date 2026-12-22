/**
 * Outlier-resistant trend lines for time-series charts.
 *
 * Uses the Theil–Sen estimator (median of pairwise slopes) so a single bad
 * reading or sensor glitch cannot tilt the direction read. Strict about nulls:
 * if there are too few finite points or no X span, callers get `null` and no
 * line is drawn.
 */

import { fmtSigned } from './format';

export type BetterDirection = 'up' | 'down' | 'neutral';
export type TrendDirection = 'rising' | 'falling' | 'steady';
export type TrendTone = 'good' | 'watch' | 'neutral';
export type TrendXUnit = 'seconds' | 'index';

export const TREND_TONE_COLORS: Record<TrendTone, string> = {
  good: '#22C55E',
  watch: '#F59E0B',
  neutral: '#94A3B8',
};

/** Days per average Gregorian month — matches backend slope calculations. */
const DAYS_PER_MONTH = 30.4375;
const SECONDS_PER_DAY = 86_400;
/** Max direct Theil–Sen points before striding down to keep runtime < 2ms. */
const DIRECT_POINT_LIMIT = 180;
const STRIDED_POINT_TARGET = 160;

export interface TrendLineOptions {
  /** Which slope direction is helpful for this metric. */
  betterDirection?: BetterDirection;
  /** Minimum finite (x, y) pairs required. Default 3. */
  minPoints?: number;
  /** Whether x is epoch seconds (default) or a numeric index. */
  xUnit?: TrendXUnit;
  /** Absolute |totalChange| under which the direction reads as "steady". */
  steadyThreshold?: number;
}

export interface TrendLineResult {
  /** Fitted value aligned to the input `xs`; null outside the valid X range. */
  values: (number | null)[];
  /** Fitted slope per raw x unit (per second for epoch-second inputs). */
  slopePerSec: number;
  /** Fitted slope per 30.4375-day month (or per 30.4375 index units). */
  slopePerMonth: number;
  /** Fitted change from the first valid X to the last valid X. */
  totalChange: number;
  /** Span between first and last valid X, in days for epoch-second inputs. */
  spanDays: number;
  direction: TrendDirection;
  tone: TrendTone;
  strokeColor: string;
  /** Raw Theil–Sen slope and median intercept. */
  slope: number;
  intercept: number;
  startY: number;
  endY: number;
  firstValidX: number;
  lastValidX: number;
  pointCount: number;
  medianY: number;
  betterDirection: BetterDirection;
}

function median(sortedAscending: number[]): number {
  const n = sortedAscending.length;
  if (n === 0) return Number.NaN;
  const mid = Math.floor(n / 2);
  if (n % 2 === 1) return sortedAscending[mid]!;
  return (sortedAscending[mid - 1]! + sortedAscending[mid]!) / 2;
}

function medianOf(values: number[]): number {
  return median([...values].sort((a, b) => a - b));
}

function toneFor(direction: TrendDirection, betterDirection: BetterDirection): TrendTone {
  if (direction === 'steady') return 'neutral';
  if (betterDirection === 'neutral') return 'neutral';
  const improving = betterDirection === 'up' ? direction === 'rising' : direction === 'falling';
  return improving ? 'good' : 'watch';
}

function stridedIndices(n: number, target: number): number[] {
  if (n <= target) return Array.from({ length: n }, (_, i) => i);
  const out: number[] = [];
  let last = -1;
  for (let k = 0; k < target; k += 1) {
    const idx = Math.round((k * (n - 1)) / (target - 1));
    if (idx !== last) {
      out.push(idx);
      last = idx;
    }
  }
  return out;
}

/**
 * Fit an outlier-resistant Theil–Sen line over finite (x, y) pairs.
 * Returns null when there are fewer than `minPoints` finite pairs or no X span.
 */
export function computeTrendLine(
  xs: number[],
  ys: (number | null | undefined)[],
  opts: TrendLineOptions = {},
): TrendLineResult | null {
  const minPoints = Math.max(2, opts.minPoints ?? 3);
  const betterDirection = opts.betterDirection ?? 'neutral';
  const xUnit = opts.xUnit ?? 'seconds';

  const points: { x: number; y: number }[] = [];
  const len = Math.max(xs.length, ys.length);
  for (let i = 0; i < len; i += 1) {
    const x = xs[i];
    const y = ys[i];
    if (typeof x !== 'number' || !Number.isFinite(x)) continue;
    if (typeof y !== 'number' || !Number.isFinite(y)) continue;
    points.push({ x, y });
  }
  if (points.length < minPoints) return null;

  let firstValidX = Infinity;
  let lastValidX = -Infinity;
  for (const p of points) {
    if (p.x < firstValidX) firstValidX = p.x;
    if (p.x > lastValidX) lastValidX = p.x;
  }
  if (!(lastValidX > firstValidX)) return null;

  const fitPoints =
    points.length > DIRECT_POINT_LIMIT
      ? stridedIndices(points.length, STRIDED_POINT_TARGET).map((i) => points[i]!)
      : points;

  const slopes: number[] = [];
  for (let i = 0; i < fitPoints.length; i += 1) {
    const pi = fitPoints[i]!;
    for (let j = i + 1; j < fitPoints.length; j += 1) {
      const pj = fitPoints[j]!;
      const dx = pj.x - pi.x;
      if (dx === 0) continue;
      slopes.push((pj.y - pi.y) / dx);
    }
  }
  if (slopes.length === 0) return null;

  const slope = medianOf(slopes);
  if (!Number.isFinite(slope)) return null;

  const intercepts = points.map((p) => p.y - slope * p.x);
  const intercept = medianOf(intercepts);
  if (!Number.isFinite(intercept)) return null;

  const startY = slope * firstValidX + intercept;
  const endY = slope * lastValidX + intercept;
  const totalChange = endY - startY;

  const medianY = medianOf(points.map((p) => p.y));
  const spanRaw = lastValidX - firstValidX;
  const spanDays = xUnit === 'index' ? spanRaw : spanRaw / SECONDS_PER_DAY;
  const slopePerMonth = slope * (xUnit === 'index' ? DAYS_PER_MONTH : SECONDS_PER_DAY * DAYS_PER_MONTH);

  const steadyThreshold =
    opts.steadyThreshold !== undefined
      ? Math.abs(opts.steadyThreshold)
      : 0.02 * Math.max(1, Math.abs(medianY));
  const direction: TrendDirection =
    totalChange > steadyThreshold ? 'rising' : totalChange < -steadyThreshold ? 'falling' : 'steady';
  const tone = toneFor(direction, betterDirection);
  const strokeColor = TREND_TONE_COLORS[tone];

  const values: (number | null)[] = xs.map((x) => {
    if (typeof x !== 'number' || !Number.isFinite(x)) return null;
    if (x < firstValidX || x > lastValidX) return null;
    return slope * x + intercept;
  });

  return {
    values,
    slopePerSec: slope,
    slopePerMonth,
    totalChange,
    spanDays,
    direction,
    tone,
    strokeColor,
    slope,
    intercept,
    startY,
    endY,
    firstValidX,
    lastValidX,
    pointCount: points.length,
    medianY,
    betterDirection,
  };
}

export interface TrendPillOptions {
  unit?: string;
  formatRate?: (perMonth: number) => string;
  betterDirection?: BetterDirection;
  /** Custom verb for neutral metrics moving up (e.g. "Building"). */
  risingLabel?: string;
  /** Custom verb for neutral metrics moving down (e.g. "Easing"). */
  fallingLabel?: string;
}

export interface TrendPill {
  label: string;
  arrow: '↗' | '↘' | '→';
  tone: TrendTone;
  color: string;
}

function formatDefaultRate(perMonth: number, unit?: string): string {
  const abs = Math.abs(perMonth);
  const digits = abs >= 10 ? 0 : abs >= 1 ? 1 : 2;
  const number = fmtSigned(perMonth, digits);
  if (!unit) return `${number}/mo`;
  const tight = unit === '%' || unit === 'm' || unit === 'h';
  return `${number}${tight ? '' : ' '}${unit}/mo`;
}

/**
 * Format a trend into a compact semantic pill, e.g. "Improving · +2.6 ms/mo",
 * "Building · +3.4/mo" or "Steady".
 */
export function formatTrendPill(
  trend: TrendLineResult,
  opts: TrendPillOptions = {},
): TrendPill {
  const effectiveBetter = opts.betterDirection ?? trend.betterDirection;
  if (trend.direction === 'steady') {
    return { label: 'Steady', arrow: '→', tone: 'neutral', color: TREND_TONE_COLORS.neutral };
  }

  const arrow: '↗' | '↘' = trend.direction === 'rising' ? '↗' : '↘';
  const tone = toneFor(trend.direction, effectiveBetter);
  let verb: string;
  if (effectiveBetter === 'neutral') {
    verb =
      trend.direction === 'rising'
        ? opts.risingLabel ?? 'Rising'
        : opts.fallingLabel ?? 'Falling';
  } else {
    verb = tone === 'good' ? 'Improving' : 'Worsening';
  }
  const rate = opts.formatRate
    ? opts.formatRate(trend.slopePerMonth)
    : formatDefaultRate(trend.slopePerMonth, opts.unit);
  return {
    label: `${verb} · ${rate}`,
    arrow,
    tone,
    color: TREND_TONE_COLORS[tone],
  };
}
