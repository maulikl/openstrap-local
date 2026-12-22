import { describe, expect, it } from 'vitest';
import { computeTrendLine, formatTrendPill, TREND_TONE_COLORS, type TrendLineResult } from './trendline';

const DAY = 86_400;
const MONTH_DAYS = 30.4375;

describe('computeTrendLine strict null-honesty', () => {
  it('returns null when fewer than 3 finite points exist', () => {
    expect(computeTrendLine([0, 1], [1, 2])).toBeNull();
    expect(computeTrendLine([0, 1, 2], [1, null, undefined])).toBeNull();
    expect(computeTrendLine([0, 1, 2], [1, Number.NaN, Number.POSITIVE_INFINITY])).toBeNull();
    expect(computeTrendLine([], [])).toBeNull();
  });

  it('respects a custom minPoints', () => {
    expect(computeTrendLine([0, 1], [5, 7], { minPoints: 2 })).not.toBeNull();
    expect(computeTrendLine([0, 1], [5, 7], { minPoints: 4 })).toBeNull();
  });

  it('returns null when the valid points have zero X span', () => {
    expect(computeTrendLine([100, 100, 100], [1, 2, 3])).toBeNull();
    expect(computeTrendLine([100, 100, 100, 100], [1, 2, 3, 9])).toBeNull();
  });

  it('filters missing y values and aligns output to the original xs', () => {
    const xs = [0, 1, 2, 3, 4, 5];
    const ys = [null, 12, 14, undefined, 18, null];
    const t = computeTrendLine(xs, ys);
    expect(t).not.toBeNull();
    expect(t!.pointCount).toBe(3);
    expect(t!.values).toEqual([null, 12, 14, 16, 18, null]);
    expect(t!.slope).toBeCloseTo(2, 10);
    expect(t!.intercept).toBeCloseTo(10, 10);
  });

  it('handles unsorted finite pairs without yielding null', () => {
    const t = computeTrendLine([2, 0, 1], [14, 10, 12]);
    expect(t).not.toBeNull();
    expect(t!.slope).toBeCloseTo(2, 10);
    expect(t!.firstValidX).toBe(0);
    expect(t!.lastValidX).toBe(2);
    expect(t!.values.every((v) => v !== null)).toBe(true);
  });
});

describe('computeTrendLine direction, slope & tone', () => {
  it('detects a rising linear trend and converts slope to per-month units', () => {
    const xs = Array.from({ length: 10 }, (_, i) => i * DAY);
    const ys = xs.map((x) => 50 + (2 * x) / DAY); // +2/day
    const t = computeTrendLine(xs, ys)!;
    expect(t.direction).toBe('rising');
    expect(t.slopePerSec).toBeCloseTo(2 / DAY, 12);
    expect(t.slopePerMonth).toBeCloseTo(2 * MONTH_DAYS, 8);
    expect(t.totalChange).toBeCloseTo(18, 8); // 9 days * 2/day
    expect(t.spanDays).toBeCloseTo(9, 10);
    expect(t.startY).toBeCloseTo(50, 10);
    expect(t.endY).toBeCloseTo(68, 10);
  });

  it('detects a falling trend', () => {
    const xs = [0, DAY, 2 * DAY, 3 * DAY, 4 * DAY];
    const ys = [100, 98, 96, 94, 92];
    const t = computeTrendLine(xs, ys)!;
    expect(t.direction).toBe('falling');
    expect(t.slopePerMonth).toBeCloseTo(-2 * MONTH_DAYS, 8);
    expect(t.totalChange).toBeLessThan(0);
  });

  it('reads small flat drift as steady, with neutral tone and slate stroke', () => {
    const xs = [0, DAY, 2 * DAY, 3 * DAY];
    // Tiny wobble around 60; total fitted change ~0.0.
    const ys = [60, 60.01, 59.99, 60];
    const t = computeTrendLine(xs, ys, { betterDirection: 'up' })!;
    expect(t.direction).toBe('steady');
    expect(t.tone).toBe('neutral');
    expect(t.strokeColor).toBe('#94A3B8');
  });

  it('allows callers to pass an explicit steadyThreshold', () => {
    const xs = [0, DAY, 2 * DAY, 3 * DAY];
    const ys = [100, 105, 110, 115]; // totalChange 15 on median 105
    expect(computeTrendLine(xs, ys)!.direction).toBe('rising');
    expect(computeTrendLine(xs, ys, { steadyThreshold: 20 })!.direction).toBe('steady');
  });

  it('maps betterDirection to semantic tone and colors', () => {
    const up = [0, DAY, 2 * DAY, 3 * DAY, 4 * DAY].map((_, i) => 10 + i * 5);
    // Rising values with betterDirection 'up' -> good / emerald.
    const risingUp = computeTrendLine([0, 1, 2, 3, 4], up, { betterDirection: 'up' })!;
    expect(risingUp.direction).toBe('rising');
    expect(risingUp.tone).toBe('good');
    expect(risingUp.strokeColor).toBe(TREND_TONE_COLORS.good);
    expect(risingUp.strokeColor).toBe('#22C55E');

    // Rising values with betterDirection 'down' (e.g. RHR) -> watch / amber.
    const risingDown = computeTrendLine([0, 1, 2, 3, 4], up, { betterDirection: 'down' })!;
    expect(risingDown.tone).toBe('watch');
    expect(risingDown.strokeColor).toBe('#F59E0B');

    // Falling values with betterDirection 'down' -> good.
    const falling = [90, 88, 86, 84, 82];
    const fallingDown = computeTrendLine([0, 1, 2, 3, 4], falling, { betterDirection: 'down' })!;
    expect(fallingDown.direction).toBe('falling');
    expect(fallingDown.tone).toBe('good');
    expect(fallingDown.strokeColor).toBe('#22C55E');

    // Neutral metrics never get a good/watch judgment.
    const neutral = computeTrendLine([0, 1, 2, 3, 4], up, { betterDirection: 'neutral' })!;
    expect(neutral.tone).toBe('neutral');
    expect(neutral.strokeColor).toBe('#94A3B8');
    expect(TREND_TONE_COLORS.watch).toBe('#F59E0B');
  });

  it('supports index-based x arrays', () => {
    const t = computeTrendLine([0, 1, 2, 3, 4], [1, 1.5, 2, 2.5, 3], { xUnit: 'index' })!;
    expect(t.slopePerSec).toBeCloseTo(0.5, 10);
    expect(t.slopePerMonth).toBeCloseTo(0.5 * MONTH_DAYS, 10);
    expect(t.spanDays).toBeCloseTo(4, 10);
  });
});

describe('computeTrendLine outlier resistance (Theil–Sen)', () => {
  it('is not tilted by a single extreme outlier', () => {
    const xs = [0, 1, 2, 3, 4, 5, 6];
    const ys = [10, 11, 12, 13, 14, 15, 1000];
    const t = computeTrendLine(xs, ys, { steadyThreshold: 0 })!;
    // True majority trend is +1 per unit; a least-squares fit would be ~140/unit.
    expect(t.slope).toBeCloseTo(1, 8);
    expect(Math.abs(t.values[3]! - 13)).toBeLessThan(0.5);
    expect(t.totalChange).toBeLessThan(10);
  });

  it('strides very long series and still recovers a clean slope', () => {
    const n = 500;
    const xs = Array.from({ length: n }, (_, i) => i * DAY);
    const ys = xs.map((x) => 40 + (0.5 * x) / DAY + (iMod(x, 7) === 0 ? 6 : 0));
    const t = computeTrendLine(xs, ys)!;
    expect(t).not.toBeNull();
    expect(t.pointCount).toBe(n);
    expect(t.direction).toBe('rising');
    expect(t.slopePerMonth).toBeGreaterThan(0.45 * MONTH_DAYS);
    expect(t.slopePerMonth).toBeLessThan(0.7 * MONTH_DAYS);
    expect(t.values[0]).not.toBeNull();
    expect(t.values[n - 1]).not.toBeNull();
  });

  it('runs quickly on a 5-year daily series', () => {
    const n = 1825;
    const xs = Array.from({ length: n }, (_, i) => i * DAY);
    const ys = xs.map((x, i) => 55 + Math.sin(i / 14) * 4 + (0.01 * x) / DAY);
    const start = performance.now();
    const t = computeTrendLine(xs, ys);
    const elapsed = performance.now() - start;
    expect(t).not.toBeNull();
    expect(elapsed).toBeLessThan(50);
  });
});

function iMod(x: number, mod: number): number {
  return Math.round(x / DAY) % mod;
}

describe('formatTrendPill', () => {
  const rising = (betterDirection: 'up' | 'down' | 'neutral', slopePerMonth: number): TrendLineResult => {
    const xs = [0, DAY, 2 * DAY, 3 * DAY, 4 * DAY];
    const ys = xs.map((x) => 60 + (slopePerMonth / MONTH_DAYS) * (x / DAY));
    return computeTrendLine(xs, ys, { betterDirection, steadyThreshold: 0 })!;
  };

  it('formats semantic improving pills for up and down metrics', () => {
    const hrv = formatTrendPill(rising('up', 2.6), { unit: 'ms' });
    expect(hrv.arrow).toBe('↗');
    expect(hrv.tone).toBe('good');
    expect(hrv.color).toBe('#22C55E');
    expect(hrv.label).toBe('Improving · +2.6 ms/mo');

    const rhr = formatTrendPill(rising('down', -1.7), { unit: 'bpm' });
    expect(rhr.arrow).toBe('↘');
    expect(rhr.tone).toBe('good');
    expect(rhr.label).toBe('Improving · −1.7 bpm/mo');
  });

  it('marks worsening directions as watch/amber', () => {
    const rhrRising = formatTrendPill(rising('down', 1.7), { unit: 'bpm' });
    expect(rhrRising.arrow).toBe('↗');
    expect(rhrRising.tone).toBe('watch');
    expect(rhrRising.color).toBe('#F59E0B');
    expect(rhrRising.label).toBe('Worsening · +1.7 bpm/mo');

    const hrvFalling = formatTrendPill(rising('up', -2.6), { unit: 'ms' });
    expect(hrvFalling.tone).toBe('watch');
    expect(hrvFalling.label).toBe('Worsening · −2.6 ms/mo');
  });

  it('formats neutral metrics with Rising/Falling and custom verbs', () => {
    const strain = formatTrendPill(rising('neutral', 3.4));
    expect(strain.arrow).toBe('↗');
    expect(strain.tone).toBe('neutral');
    expect(strain.color).toBe('#94A3B8');
    expect(strain.label).toBe('Rising · +3.4/mo');

    const building = formatTrendPill(rising('neutral', 3.4), {
      risingLabel: 'Building',
      fallingLabel: 'Easing',
    });
    expect(building.label).toBe('Building · +3.4/mo');

    const easing = formatTrendPill(rising('neutral', -3.4), {
      risingLabel: 'Building',
      fallingLabel: 'Easing',
    });
    expect(easing.arrow).toBe('↘');
    expect(easing.label).toBe('Easing · −3.4/mo');
  });

  it('formats steady trends with a neutral right arrow and no rate', () => {
    const steady = computeTrendLine([0, DAY, 2 * DAY, 3 * DAY], [60, 60.01, 59.99, 60], {
      betterDirection: 'up',
    })!;
    const pill = formatTrendPill(steady, { unit: 'ms' });
    expect(pill).toEqual({
      label: 'Steady',
      arrow: '→',
      tone: 'neutral',
      color: '#94A3B8',
    });
  });

  it('supports tight units and custom rate formatters', () => {
    const t = rising('up', 14);
    expect(formatTrendPill(t, { unit: 'm' }).label).toBe('Improving · +14m/mo');
    expect(formatTrendPill(t, { unit: '%' }).label).toBe('Improving · +14%/mo');
    expect(formatTrendPill(t, { formatRate: (v) => `${Math.round(v)} pts` }).label).toBe(
      'Improving · 14 pts',
    );
  });

  it('honors a betterDirection override at formatting time', () => {
    const t = rising('up', 2.6);
    expect(formatTrendPill(t, { unit: 'ms' }).tone).toBe('good');
    const overridden = formatTrendPill(t, { unit: 'ms', betterDirection: 'neutral' });
    expect(overridden.tone).toBe('neutral');
    expect(overridden.label).toBe('Rising · +2.6 ms/mo');
  });
});
