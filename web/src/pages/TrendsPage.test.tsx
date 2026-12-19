import { describe, expect, it } from 'vitest';
import { METRICS } from '../lib/metrics';
import type { DaySummary } from '../lib/types';
import { buildTrendChart, formatTrendDisplay, movingAverage, trendTooltipFor } from './TrendsPage';

describe('TrendsPage movingAverage helper', () => {
  it('averages only present values and requires enough samples', () => {
    expect(movingAverage([1, null, 3, 5], 3)).toEqual([null, null, 2, 4]);
  });

  it('returns null for every point when the window lacks samples', () => {
    expect(movingAverage([null, null, 2], 7)).toEqual([null, null, null]);
  });

  it('handles a 7-day window without treating nulls as zero', () => {
    // Once 3 non-null samples are present, the average uses only those 3 (not 27/7).
    expect(movingAverage([7, null, 9, 11], 7)).toEqual([null, null, null, 9]);
    expect(movingAverage([7, 8, 9, 10], 7)).toEqual([null, null, 8, 8.5]);
  });
});

describe('TrendsPage sleep display (no minutes->hours double conversion)', () => {
  const days: DaySummary[] = [
    { date: '2026-12-08', source: 'band', metrics: { tst_min: 420 } },
    { date: '2026-12-09', source: 'band', metrics: { tst_min: 480 } },
    { date: '2026-12-10', source: 'band', metrics: { tst_min: 540 } },
  ];

  it('converts raw TST minutes to hours exactly once in chart values', () => {
    const chart = buildTrendChart(days, 'tst_min', '7');
    expect(chart.values).toEqual([7, 8, 9]);
    expect(chart.avg).toEqual([null, null, 8]);
  });

  it('formats already-converted chart values and moving average directly in the tooltip', () => {
    const chart = buildTrendChart(days, 'tst_min', '7');
    const meta = METRICS.tst_min;
    expect(formatTrendDisplay(chart.values[0], meta, true)).toBe('7.0 h');
    expect(formatTrendDisplay(chart.values[2], meta, true)).toBe('9.0 h');

    const tip = trendTooltipFor(days, chart, meta, '7', 2);
    expect(tip).not.toBeNull();
    expect(tip!.rows[0]).toMatchObject({ label: 'Sleep (TST)', value: '9.0 h' });
    expect(tip!.rows[1]).toMatchObject({ label: '7D average', value: '8.0 h' });
    // Guard against the historical double conversion (9h -> 0.2h).
    expect(tip!.rows[0].value).not.toBe('0.2 h');
  });

  it('formats nulls as em dash and handles no moving average', () => {
    const sparse: DaySummary[] = [{ date: '2026-12-08', metrics: { tst_min: null } }];
    const chart = buildTrendChart(sparse, 'tst_min', 'none');
    const tip = trendTooltipFor(sparse, chart, METRICS.tst_min, 'none', 0);
    expect(chart.avg).toBeNull();
    expect(tip!.rows).toHaveLength(1);
    expect(tip!.rows[0].value).toBe('—');
  });
});
