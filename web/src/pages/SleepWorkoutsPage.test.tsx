import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import * as hooks from '../lib/hooks';
import { parseSleepWindow, SleepWorkoutsPage } from './SleepWorkoutsPage';

vi.mock('../lib/hooks', () => ({
  useStatus: vi.fn(),
  useInsights: vi.fn(),
  useSessions: vi.fn(),
  useSessionDetail: vi.fn(),
  useSessionHr: vi.fn(),
}));

vi.mock('../components/UPlotChart', () => ({
  default: () => <div data-testid="uplot-chart" />,
}));

vi.mock('../components/SessionDetailDrawer', () => ({
  SessionDetailDrawer: () => null,
}));

const insightsFixture = {
  generatedAt: new Date().toISOString(),
  windowDays: 90,
  cards: [],
  acwr: null,
  anomalies: [],
  correlations: [],
  weekdayPatterns: [],
  workoutImpacts: [],
  rawTelemetryInsights: null,
  sleepArchitecture: {
    avgTstMin: 474,
    avgRemPct: 21,
    avgDeepPct: 19,
    avgEfficiency: 91,
    sleepDebt7dMin: 810,
    consistencyScore: 84,
    consistencyDays: 26,
    consistencyCoveragePct: 92.9,
    trend: [
      { date: '2026-12-18', tstMin: 465, remMin: 98, deepMin: 90, lightMin: 277, efficiency: 90 },
      { date: '2026-12-19', tstMin: 483, remMin: 102, deepMin: 92, lightMin: 289, efficiency: 92 },
    ],
    trendGranularity: 'day',
    intervalSri: 81,
    sriPairs: 60,
    sriMethod: 'interval',
    intervalSri28d: 83,
    sriPairs28d: 26,
    socialJetlagMin: 39,
    socialJetlagFreeNights: 18,
    socialJetlagWorkNights: 60,
    onsetSdMin: 42,
    offsetSdMin: 51,
    grossDebt7dMin: 810,
    netBalance14dMin: -3947,
    netBalance28dMin: -3200,
    sleepNeedMin: 474,
    sleepNeedSource: 'personal_28d_median',
    deepPct28d: 21.4,
    remPct28d: 22.1,
    stageCaveat: 'Wearable sleep-stage percentages are estimates from movement and heart-rate proxies.',
    headline: 'Average sleep is 7h 54m per night',
    whatItMeans: 'You average 7h 54m asleep against a personal need of 7h 54m.',
    whatToTry: 'Keep your current sleep schedule steady and re-check after another two weeks.',
  },
  autonomic: null,
  loadAnalysis: {
    date: '2026-12-19',
    ratio: 1.02,
    uncoupledRatio: 1.02,
    uncoupledZone: 'optimal',
    acute7d: 12.1,
    chronic28d: 11.9,
    uncoupledEwma: 1.02,
    ewmaAcute: 12.1,
    ewmaChronic: 11.9,
    ewmaRatio: 1.02,
    ewmaWarmupOk: true,
    weeklyLoad: 120.5,
    weeklyLoadPercentile: 70,
    weeklyLoadDeltaPct: 12,
    monotony: 1.3,
    fosterStrain: 156.6,
    monotonyP75: 1.8,
    monotonyFlagged: false,
    monotonyFlag: false,
    monotonyStatus: 'normal',
    weeklySeries: [{ week: '2026-12-14', startDate: '2026-12-14', endDate: '2026-12-20', load: 100, days: 7 }],
    zonePolarization: {
      available: false,
      note: 'No session zone-minute data recorded yet (zone_min_json is empty).',
      sessions: 0,
      lowIntensityMin: 0,
      moderateMin: 0,
      highIntensityMin: 0,
      polarizedIndex: null,
    },
    hrr: { available: false, note: 'No heart-rate recovery (hrr_bpm) values recorded in sessions yet.', n: 0, avgBpm: null },
    vo2max: { available: false, note: 'No VO2max estimates recorded in sessions yet.', n: 0, latest: null, avg: null },
    headline: 'Training load is in a balanced range',
    whatItMeans: 'Your 7-day training load is in a healthy range compared with your usual 28-day level.',
    whatToTry: 'Keep progressing gradually and aim to keep your 7-day load near your recent 28-day average.',
  },
  allostaticLoad: null,
  longitudinal: null,
} as any;

const sessionsFixture = {
  totalCount: 1,
  sessions: [
    {
      id: 's1',
      date: '2026-12-18',
      startTsMs: 0,
      endTsMs: 0,
      type: 'run',
      durationMin: 45,
      strain: 12.4,
      calories: 420,
      maxHr: 165,
      avgHr: 142,
      source: 'band',
    },
  ],
  byType: [
    {
      type: 'run',
      count: 1,
      totalMin: 45,
      avgDurationMin: 45,
      avgStrain: 12.4,
      avgMaxHr: 165,
      avgCalories: 420,
      nextDayReadinessDelta: -2.1,
      nextDayHrvPctDelta: -5,
    },
  ],
  weeklyVolume: [],
} as any;

function setup() {
  vi.mocked(hooks.useStatus).mockReturnValue({
    data: {
      hasData: true,
      dateRanges: { daily: { min: '2026-01-01', max: '2026-12-19' } },
    },
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  } as any);
  vi.mocked(hooks.useInsights).mockReturnValue({
    data: insightsFixture,
    isLoading: false,
    isFetching: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  } as any);
  vi.mocked(hooks.useSessions).mockReturnValue({
    data: sessionsFixture,
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  } as any);
  vi.mocked(hooks.useSessionDetail).mockReturnValue({
    data: undefined,
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  } as any);
  vi.mocked(hooks.useSessionHr).mockReturnValue({
    data: undefined,
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  } as any);
}

describe('SleepWorkoutsPage Wave D3', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setup();
    window.location.hash = '#/sleep';
  });

  it('parses window deep links with a 90d default', () => {
    expect(parseSleepWindow(new URLSearchParams('window=90d'))).toBe('90');
    expect(parseSleepWindow(new URLSearchParams('window=30d'))).toBe('30');
    expect(parseSleepWindow(new URLSearchParams('window=365d'))).toBe('365');
    expect(parseSleepWindow(new URLSearchParams('window=all'))).toBe('all');
    expect(parseSleepWindow(new URLSearchParams('window=bogus'))).toBe('90');
    expect(parseSleepWindow(new URLSearchParams(''))).toBe('90');
    expect(parseSleepWindow(null)).toBe('90');
  });

  it('defaults to the 90d window and renders human-hour sleep KPIs and a single takeaway', () => {
    render(<SleepWorkoutsPage onSelectDay={() => {}} />);

    expect(vi.mocked(hooks.useInsights)).toHaveBeenCalledWith('90');
    expect(screen.getByText('Nightly Sleep')).toBeInTheDocument();
    expect(screen.getAllByText('7h 54m').length).toBeGreaterThan(0);
    expect(screen.getByText('Schedule Consistency')).toBeInTheDocument();
    expect(screen.getByText('Weekend shift: +39m')).toBeInTheDocument();
    expect(screen.getByText('Sleep Balance')).toBeInTheDocument();
    expect(screen.getAllByText(/13h 30m/).length).toBeGreaterThan(0);
    expect(screen.getByText(/14-day balance −65h 47m/)).toBeInTheDocument();
    expect(screen.queryByText(/810 min/)).not.toBeInTheDocument();
    expect(screen.queryByText(/-3,947 min/)).not.toBeInTheDocument();

    expect(screen.getByText('Average sleep is 7h 54m per night')).toBeInTheDocument();
    expect(screen.getByText('You average 7h 54m asleep against a personal need of 7h 54m.')).toBeInTheDocument();
    expect(screen.getByText('Show sleep timing, stage medians & method')).toBeInTheDocument();
    expect(screen.getByText('Deep sleep median (28d rolling)')).toBeInTheDocument();
    expect(screen.getAllByText('Duration consistency (28d rolling)').length).toBeGreaterThan(0);

    expect(screen.getByText('Weekly Load')).toBeInTheDocument();
    expect(screen.getByText('Load Balance')).toBeInTheDocument();
    expect(screen.getByText('Training Variety')).toBeInTheDocument();
    expect(screen.getByText('Varied')).toBeInTheDocument();

    expect(
      screen.getByText(
        "Heart-rate zones, heart-rate recovery, and VO₂max aren't in these exports yet — they'll appear automatically once recorded by your band.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/PARTIAL \/ NATIVE READY/)).not.toBeInTheDocument();
    expect(screen.queryByText(/zone_min_json/)).not.toBeInTheDocument();
    expect(screen.queryByText(/hrr_bpm/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Source: loadAnalysis/)).not.toBeInTheDocument();
  });

  it('reads ?window=30d from props and keeps one workout filter bar', () => {
    render(<SleepWorkoutsPage onSelectDay={() => {}} params={new URLSearchParams('window=30d')} />);

    expect(vi.mocked(hooks.useInsights)).toHaveBeenCalledWith('30');
    expect(screen.getByText(/Charts and workouts follow the 30d window/)).toBeInTheDocument();
    expect(screen.getByLabelText('Search workouts')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /Run/ })).toHaveLength(1);
    expect(screen.getByText(/1 of 1 sessions/)).toBeInTheDocument();
  });
});
