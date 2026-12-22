import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import * as hooks from '../lib/hooks';
import { METRICS } from '../lib/metrics';
import type { DaySummary, MetricSummary } from '../lib/types';
import {
  buildScatterGeometry,
  buildTrendChart,
  DEFAULT_TREND_METRIC,
  formatMetricDelta,
  formatTrendDisplay,
  movingAverage,
  parseTrendsParams,
  pickDefaultMetric,
  trendTooltipFor,
  TrendsPage,
} from './TrendsPage';

vi.mock('../lib/hooks', () => ({
  useStatus: vi.fn(),
  useTrends: vi.fn(),
  useAnnotations: vi.fn(),
  useCreateAnnotation: vi.fn(),
  useDeleteAnnotation: vi.fn(),
  useScatter: vi.fn(),
}));

const metricSummary = (count: number, mean: number): MetricSummary => ({
  count,
  mean,
  min: mean - 20,
  max: mean + 20,
  p10: mean - 15,
  p50: mean,
  p90: mean + 15,
  latest: mean,
  baseline28d: mean,
});

const trendsFixture = {
  from: '2026-09-23',
  to: '2026-12-21',
  bucket: 'day',
  days: [
    {
      date: '2026-12-20',
      source: 'band',
      metrics: { rmssd: 60, rhr: 52, tst_min: 420, strain: 10 },
    },
  ],
  seams: [],
  summary: {
    rmssd: metricSummary(90, 61.2),
    rhr: metricSummary(90, 52.4),
    tst_min: metricSummary(90, 440),
    strain: metricSummary(90, 10.2),
    readiness: metricSummary(0, null as unknown as number),
  },
  baseline28d: {},
  regimeSummaries: [],
  slopes: [],
  comparison: null,
} as any;

function setupHooks() {
  vi.mocked(hooks.useStatus).mockReturnValue({
    data: {
      hasData: true,
      dateRanges: { daily: { min: '2026-01-01', max: '2026-12-21' } },
    },
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  } as any);
  vi.mocked(hooks.useTrends).mockReturnValue({
    data: trendsFixture,
    isLoading: false,
    isFetching: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  } as any);
  vi.mocked(hooks.useAnnotations).mockReturnValue({
    data: { annotations: [], count: 0 },
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  } as any);
  vi.mocked(hooks.useScatter).mockReturnValue({
    data: undefined,
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  } as any);
  vi.mocked(hooks.useCreateAnnotation).mockReturnValue({
    mutate: vi.fn(),
    isPending: false,
    isError: false,
    error: null,
  } as any);
  vi.mocked(hooks.useDeleteAnnotation).mockReturnValue({
    mutate: vi.fn(),
    isPending: false,
    isError: false,
    error: null,
  } as any);
}

describe('TrendsPage deep links and defaults', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupHooks();
    window.location.hash = '#/trends';
  });

  it('parses metric, range and bucket deep-link params with aliases and validation', () => {
    expect(parseTrendsParams(new URLSearchParams('metric=rhr&range=90d&bucket=weekly'))).toEqual({
      metric: 'rhr',
      range: '90',
      bucket: 'week',
    });
    expect(parseTrendsParams(new URLSearchParams('metric=rmssd&range=all&bucket=day'))).toEqual({
      metric: 'rmssd',
      range: 'all',
      bucket: 'day',
    });
    expect(parseTrendsParams(new URLSearchParams('metric=bogus&range=zzz&bucket=nope'))).toEqual({
      metric: null,
      range: null,
      bucket: null,
    });
    expect(DEFAULT_TREND_METRIC).toBe('rmssd');
  });

  it('falls back from HRV only when it has no readings in the window', () => {
    expect(pickDefaultMetric({ rmssd: metricSummary(30, 60), rhr: metricSummary(30, 52) })).toBe('rmssd');
    expect(pickDefaultMetric({ rmssd: metricSummary(0, 0), rhr: metricSummary(12, 52) })).toBe('rhr');
    expect(
      pickDefaultMetric({ rmssd: metricSummary(0, 0), rhr: metricSummary(0, 0), tst_min: metricSummary(5, 420) }),
    ).toBe('tst_min');
  });

  it('defaults to HRV (rmssd) and renders the plain-English takeaway', () => {
    render(<TrendsPage onSelectDay={() => {}} />);

    expect(screen.getByRole('button', { name: 'HRV' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Resting HR' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByText(/HRV averaged 61\.2 ms over the last 90 days/)).toBeInTheDocument();
  });

  it('reads metric, range and bucket from URL deep links on load', () => {
    window.location.hash = '#/trends?metric=rhr&range=all&bucket=week';
    render(<TrendsPage onSelectDay={() => {}} />);

    expect(screen.getByRole('button', { name: 'Resting HR' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(/Resting HR averaged 52 bpm over your full history/)).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'All' })).toHaveAttribute('aria-selected', 'true');
    const call = vi
      .mocked(hooks.useTrends)
      .mock.calls.find((c) => c[0] === '2026-01-01' && c[1] === '2026-12-21');
    expect(call).toBeTruthy();
    expect(call?.[3]).toEqual({ bucket: 'week', compare: 'prev' });
  });

  it('honors a metric deep link passed through props', () => {
    render(<TrendsPage onSelectDay={() => {}} params={new URLSearchParams('metric=tst_min&range=30d')} />);
    expect(screen.getByRole('button', { name: 'Sleep' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(/Sleep averaged 7\.3 h over the last 30 days/)).toBeInTheDocument();
  });
});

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

describe('TrendsPage longitudinal helpers', () => {
  it('formats clock metrics in the chart tooltip and summary as 12-hour times', () => {
    const days: DaySummary[] = [
      { date: '2026-12-08', source: 'band', metrics: { midsleep_sec: 24300 } },
      { date: '2026-12-09', source: 'band', metrics: { midsleep_sec: 83700 } },
    ];
    const chart = buildTrendChart(days, 'midsleep_sec', 'none');
    expect(chart.values).toEqual([24300, 83700]);
    const meta = METRICS.midsleep_sec;
    expect(formatTrendDisplay(chart.values[0], meta)).toBe('6:45 AM');
    expect(formatTrendDisplay(chart.values[1], meta)).toBe('11:15 PM');
    const tip = trendTooltipFor(days, chart, meta, 'none', 0);
    expect(tip!.rows[0]).toMatchObject({ label: 'Midsleep', value: '6:45 AM' });
  });

  it('converts period delta displays through metric display transforms', () => {
    expect(formatMetricDelta(90, METRICS.tst_min)).toBe('+1.5 h');
    expect(formatMetricDelta(-30, METRICS.tst_min)).toBe('−0.5 h');
    expect(formatMetricDelta(2.25, METRICS.rmssd)).toBe('+2.3 ms');
    expect(formatMetricDelta(null, METRICS.readiness)).toBe('—');
  });

  it('builds scatter geometry with mapped bounds and a clipped linear fit line', () => {
    const geo = buildScatterGeometry(
      [
        { x: 0, y: 1 },
        { x: 10, y: 5 },
        { x: 5, y: 3 },
      ],
      0.4,
      1,
      480,
      260,
      36,
    );
    expect(geo).not.toBeNull();
    expect(geo!.xMin).toBeLessThan(0);
    expect(geo!.xMax).toBeGreaterThan(10);
    expect(geo!.yMin).toBeLessThan(1);
    expect(geo!.yMax).toBeGreaterThan(5);
    expect(geo!.px(5)).toBeGreaterThan(geo!.pad);
    expect(geo!.px(5)).toBeLessThan(geo!.width - geo!.pad);
    expect(geo!.py(5)).toBeLessThan(geo!.py(1));
    expect(geo!.fit).not.toBeNull();
    expect(Number.isFinite(geo!.fit!.x1)).toBe(true);
    expect(Number.isFinite(geo!.fit!.y2)).toBe(true);
    expect(buildScatterGeometry([], null, null)).toBeNull();
    expect(buildScatterGeometry([{ x: 1, y: 2 }], null, null)?.fit).toBeNull();
  });
});
