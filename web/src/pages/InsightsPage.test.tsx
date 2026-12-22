import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import * as hooks from '../lib/hooks';
import { InsightsPage } from './InsightsPage';

vi.mock('../lib/hooks', () => ({
  useAiConfig: vi.fn(),
  useAiReports: vi.fn(),
  useAiDossier: vi.fn(),
  useAnalyzeAi: vi.fn(),
  useAnnotations: vi.fn(),
  useAnnotationImpact: vi.fn(),
  useClearAiConfig: vi.fn(),
  useCreateAnnotation: vi.fn(),
  useDeleteAiReport: vi.fn(),
  useDeleteAnnotation: vi.fn(),
  useDeterministicInsights: vi.fn(),
  useSaveAiConfig: vi.fn(),
  useTestAi: vi.fn(),
  useUpdateAnnotation: vi.fn(),
}));

function mutation(impl?: (...args: any[]) => void) {
  return {
    mutate: vi.fn(impl ?? (() => undefined)),
    mutateAsync: vi.fn(),
    isPending: false,
    isError: false,
    isSuccess: false,
    error: null,
    data: undefined,
    reset: vi.fn(),
  } as any;
}

const deterministicFixture = {
  generatedAt: new Date().toISOString(),
  windowDays: 90,
  dataQualityNote: 'Baseline computations use same-regime days only.',
  cards: [
    {
      id: 'card-1',
      category: 'recovery',
      severity: 'positive',
      title: 'Recovery is steady',
      detail: '7-day HRV is within your usual band.',
      evidence: 'lnRMSSD 4.12 vs 4.08 baseline',
      whatItMeans: 'Your recovery looks stable right now.',
      whatToTry: 'Keep your usual routine steady.',
    },
  ],
  acwr: { current: null, series: [] },
  anomalies: [
    {
      date: '2026-12-10',
      severity: 'warning',
      score: 3.4,
      source: 'band',
      signals: [{ metric: 'rhr', value: 58, baseline: 52, zScore: 2.4 }],
      summary: 'Resting HR and respiration moved together for three days.',
      persistedDays: 3,
      sustained: true,
    },
  ],
  correlations: [
    {
      xMetric: 'rhr',
      yMetric: 'readiness',
      lagDays: 1,
      r: -0.52,
      n: 72,
      strength: 'moderate',
      direction: 'negative',
      interpretation: 'Higher resting HR tracks lower next-day readiness.',
      spearmanR: -0.55,
      nEff: 44.2,
      pValue: 0.0004,
      qValue: 0.002,
      significant: true,
      plainMeaning: 'Higher resting HR tends to precede lower next-day readiness.',
    },
  ],
  weekdayPatterns: [],
  workoutImpacts: [
    {
      type: 'run',
      count: 6,
      avgStrain: 12.4,
      nextDayReadinessDelta: -4.2,
      nextDayHrvPctDelta: -8,
      nextDayRhrDelta: 2.1,
    },
  ],
  rawTelemetryInsights: null,
  autonomic: {
    date: '2026-12-19',
    regime: 'Native Gen5',
    lnRmssd7d: 4.12,
    baseline60d: 4.08,
    baseline90d: 4.02,
    baseline60Sd: 0.28,
    swc: 0.14,
    zScore: 0.14,
    cv7: 5.2,
    baselineCv: 4.8,
    rhr7: 51.2,
    rhrBaseline60d: 52,
    rhrBaseline60Sd: 2.1,
    rhrZScore: -0.4,
    pattern: 'adapted',
    calibrating: false,
    n7: 7,
    n60: 48,
    n90: 70,
    dipPct: {
      available: false,
      nights: 1,
      required: 14,
      median7d: null,
      median: null,
      dipper: false,
      status: 'calibrating',
      note: 'Calibrating: 1 of 14 native nights with dip_pct.',
    },
    prsaDc: {
      available: false,
      nights: 3,
      required: 28,
      median: null,
      status: 'calibrating',
      note: 'Calibrating: 3 of 28 native nights with PRSA-DC.',
    },
    headline: 'HRV is steady and within your normal range',
    whatItMeans: 'Your nervous system is tolerating current training and life stress.',
    whatToTry: 'Keep your current routine steady and protect sleep.',
  },
  allostaticLoad: {
    date: '2026-12-19',
    score: 42,
    percentile90d: 68,
    status: 'moderate',
    days: 28,
    note: '28-day rolling hostile-signal proxy from 28 days with data.',
    whatItMeans: 'Several recovery signals are mildly above your usual range.',
  },
  longitudinal: {
    regimes: [
      {
        source: 'whoop_export',
        deviceFamily: 'whoop4',
        algoVersion: 2,
        days: 400,
        from: '2024-01-01',
        to: '2025-02-04',
        calibrating: false,
        calibrationTarget: 28,
        readiness: 71,
        readinessMean: 71,
        readinessMedian: 70,
        rmssd: 62,
        rmssdMean: 62,
        rmssdMedian: 61,
        rhr: 54,
        rhrMean: 54,
        rhrMedian: 54,
        tstMin: 420,
        tstMinMean: 420,
        tstMinMedian: 420,
        strain: 10.1,
        strainMean: 10.1,
        strainMedian: 10.1,
      },
      {
        source: 'band',
        deviceFamily: 'gen5',
        algoVersion: 3,
        days: 12,
        from: '2026-12-08',
        to: '2026-12-19',
        calibrating: true,
        calibrationTarget: 28,
        readiness: 68,
        readinessMean: 68,
        readinessMedian: 68,
        rmssd: 58,
        rmssdMean: 58,
        rmssdMedian: 58,
        rhr: 52,
        rhrMean: 52,
        rhrMedian: 52,
        tstMin: 400,
        tstMinMean: 400,
        tstMinMedian: 400,
        strain: 9.8,
        strainMean: 9.8,
        strainMedian: 9.8,
      },
    ],
    monthlyCohorts: [
      {
        month: '2026-11',
        days: 30,
        coveragePct: 100,
        readiness: 72,
        rmssd: 60,
        rhr: 53,
        tstMin: 430,
        strain: 11,
        sri: 86,
        sessions: 14,
        sessionMin: 620,
      },
    ],
    periodComparison: {
      last30dVsPrior30d: {
        label: 'Last 30 days vs prior 30 days',
        currentFrom: '2026-11-20',
        currentTo: '2026-12-19',
        priorFrom: '2026-10-21',
        priorTo: '2026-11-19',
        currentDays: 30,
        priorDays: 30,
        readiness: 2.1,
        rmssd: 1.8,
        rhr: -0.7,
        tstMin: 12,
        strain: 0.4,
        deltas: { readiness: 2.1, rmssd: 1.8, rhr: -0.7, tst_min: 12, strain: 0.4 },
        pctDeltas: { readiness: 3, rmssd: 3, rhr: -1.3, tst_min: 2.8, strain: 4 },
        note: 'Readiness up 2.1 points.',
      },
      last90dVsPrior90d: {
        label: 'Last 90 days vs prior 90 days',
        currentFrom: '2026-09-21',
        currentTo: '2026-12-19',
        priorFrom: '2026-06-23',
        priorTo: '2026-09-20',
        currentDays: 90,
        priorDays: 90,
        readiness: 1.1,
        rmssd: 0.9,
        rhr: -0.3,
        tstMin: 5,
        strain: 0.2,
        deltas: { readiness: 1.1, rmssd: 0.9, rhr: -0.3, tst_min: 5, strain: 0.2 },
        pctDeltas: { readiness: 1.5, rmssd: 1.5, rhr: -0.6, tst_min: 1.2, strain: 2 },
        note: 'Steady 90-day shift.',
      },
      days: 90,
      note: 'Positive deltas mean current higher.',
    },
    slopes: [
      {
        metric: 'rmssd',
        slopePerMonth: 1.42,
        ciLow: 0.5,
        ciHigh: 2.3,
        swcPerMonth: 0.6,
        n: 74,
        meaningful: true,
        interpretation: 'Rising by about 1.42 per month',
      },
    ],
    seasonality: {
      available: false,
      daysNeeded: 320,
      note: 'Calibrating — needs 12+ months for seasonal decomposition',
    },
  },
} as any;

const offlineReport = {
  id: 'rep-offline-1',
  preset: 'executive',
  provider: 'offline',
  model: 'deterministic-v2',
  windowDays: 90,
  generatedAt: new Date().toISOString(),
  title: 'Executive Health Brief',
  markdown: '# Executive Health Brief\n\nYour recovery baseline is steady.',
  question: 'How am I doing?',
  snapshotId: 'snap-123',
} as any;

const annotation = {
  id: 'ann_1',
  date: '2026-11-01',
  endDate: '2026-11-21',
  category: 'experiment',
  title: 'Three-week alcohol-free experiment',
  notes: 'No alcohol for three weeks.',
  tags: ['sleep', 'experiment'],
  createdAt: '2026-11-01T00:00:00Z',
  updatedAt: '2026-11-01T00:00:00Z',
} as any;

const impactFixture = {
  annotationId: 'ann_1',
  category: 'experiment',
  title: 'Three-week alcohol-free experiment',
  date: '2026-11-01',
  endDate: '2026-11-21',
  washoutDays: 2,
  beforeFrom: '2026-10-03',
  beforeTo: '2026-10-31',
  afterFrom: '2026-11-03',
  afterTo: '2026-11-21',
  beforeN: 14,
  afterN: 14,
  regimeCrossed: true,
  metrics: {
    readiness: {
      metric: 'readiness',
      beforeMean: 50,
      afterMean: 55,
      delta: 5,
      deltaPct: 10,
      hedgesG: 0.82,
      deltaSwc: 1.4,
      ciLow: 1.2,
      ciHigh: 8.8,
      beforeN: 14,
      afterN: 14,
    },
    rhr: {
      metric: 'rhr',
      beforeMean: 56,
      afterMean: 53,
      delta: -3,
      deltaPct: -5.4,
      hedgesG: -0.55,
      deltaSwc: -0.9,
      ciLow: -5.2,
      ciHigh: -0.8,
      beforeN: 14,
      afterN: 14,
    },
  },
  verdict: 'Meaningful improvement above personal noise',
  summary: 'Meaningful improvement above personal noise. Largest changes: readiness +5.0.',
} as any;

function defaultHookReturns() {
  vi.mocked(hooks.useAiConfig).mockReturnValue({
    data: { configured: false, provider: null, baseUrl: null, model: null, hasApiKey: false },
    error: null,
    isLoading: false,
  } as any);
  vi.mocked(hooks.useAiReports).mockReturnValue({
    data: { reports: [] },
    isLoading: false,
    isError: false,
    isFetching: false,
    error: null,
    refetch: vi.fn(),
  } as any);
  vi.mocked(hooks.useAiDossier).mockReturnValue({
    data: {
      dossier: {
        recentDays: [{}, {}],
        regimes: [{}],
        allSeams: [{}, {}],
        monthlyCohorts: [{}],
        weeklyCohorts: [{}, {}],
        annotations: [],
      },
      promptMarkdown: '# OpenStrap Prompt\n\nCopy this dossier.',
      summaryStats: {},
    },
    isLoading: false,
    isFetching: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  } as any);
  vi.mocked(hooks.useAnalyzeAi).mockReturnValue(mutation());
  vi.mocked(hooks.useClearAiConfig).mockReturnValue(mutation());
  vi.mocked(hooks.useSaveAiConfig).mockReturnValue(mutation());
  vi.mocked(hooks.useTestAi).mockReturnValue(mutation());
  vi.mocked(hooks.useDeleteAiReport).mockReturnValue(mutation());
  vi.mocked(hooks.useDeterministicInsights).mockReturnValue({
    data: deterministicFixture,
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
  vi.mocked(hooks.useAnnotationImpact).mockReturnValue({
    data: impactFixture,
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  } as any);
  vi.mocked(hooks.useCreateAnnotation).mockReturnValue(mutation());
  vi.mocked(hooks.useUpdateAnnotation).mockReturnValue(mutation());
  vi.mocked(hooks.useDeleteAnnotation).mockReturnValue(mutation());
}

describe('InsightsPage longitudinal studio', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    defaultHookReturns();
  });

  it('renders deterministic longitudinal panels, calibration and plain-English conclusions', async () => {
    render(<InsightsPage />);

    expect(await screen.findByText('HRV is steady and within your normal range')).toBeInTheDocument();
    expect(screen.getAllByText('Adapted').length).toBeGreaterThan(0);
    expect(screen.getByText('Your nervous system is tolerating current training and life stress.')).toBeInTheDocument();
    expect(screen.getByText(/1\/14 · calibrating/)).toBeInTheDocument();
    expect(screen.getByText(/3\/28 · calibrating/)).toBeInTheDocument();

    expect(screen.getByText('SUSTAINED · 3d')).toBeInTheDocument();
    expect(screen.getByText(/z \+2\.4/)).toBeInTheDocument();
    expect(screen.getByText('28-day allostatic load proxy')).toBeInTheDocument();
    expect(screen.getByText('Several recovery signals are mildly above your usual range.')).toBeInTheDocument();

    expect(screen.getByText('Significant (FDR)')).toBeInTheDocument();
    expect(screen.getByText('Higher resting HR tends to precede lower next-day readiness.')).toBeInTheDocument();
    expect(screen.getByText(/calendar-aligned lag 1d · n=72 · n_eff=44\.2/)).toBeInTheDocument();

    expect(screen.getByText('WHOOP export')).toBeInTheDocument();
    expect(screen.getByText('Native Gen5')).toBeInTheDocument();
    expect(screen.getByText('2026-11')).toBeInTheDocument();
    expect(screen.getByText('Rising by about 1.42 per month')).toBeInTheDocument();
    expect(screen.getByText('Needs 320 more days for 12-month seasonal decomposition.')).toBeInTheDocument();
    expect(screen.getByText(/vs\. trailing 28-day same-regime baseline/)).toBeInTheDocument();
    expect(screen.getByText('Your recovery looks stable right now.')).toBeInTheDocument();
    expect(screen.getByText('Keep your usual routine steady.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: '30D' }));
    await waitFor(() => {
      expect(vi.mocked(hooks.useDeterministicInsights).mock.calls.some((c) => c[0] === '30')).toBe(true);
    });
  });

  it('keeps offline briefs and copyable dossier first-class with zero BYOK config', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    const mutate = vi.fn((_vars: any, opts: any) => {
      opts?.onSuccess?.(offlineReport);
    });
    vi.mocked(hooks.useAnalyzeAi).mockReturnValue({ ...mutation(), mutate } as any);

    render(<InsightsPage onSelectDay={() => {}} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Briefs & AI Analyst' }));

    expect(
      screen.getByText('Zero-BYOK first: offline briefs and copyable dossiers work with no AI key.'),
    ).toBeInTheDocument();
    const offlineButton = screen.getByRole('button', { name: /Generate Offline Brief \(No AI Needed/i });
    expect(offlineButton).toBeEnabled();
    expect(screen.getByRole('button', { name: /Generate with BYOK AI/i })).toBeDisabled();
    expect(
      screen.getByText('Includes weekly/monthly cohorts, seams, autonomic & sleep regularity stats — zero raw 1 Hz samples'),
    ).toBeInTheDocument();
    expect(screen.getByText('Quarterly Review')).toBeInTheDocument();
    expect(screen.getByText('Seasonality & Drift')).toBeInTheDocument();
    expect(screen.getByText('Experiment Review')).toBeInTheDocument();
    expect(screen.getByText('Custom Question')).toBeInTheDocument();

    fireEvent.click(offlineButton);
    expect(mutate).toHaveBeenCalledTimes(1);
    expect(mutate.mock.calls[0][0]).toEqual(
      expect.objectContaining({ mode: 'offline', window: '90', preset: 'executive' }),
    );
    expect(await screen.findByText('Your recovery baseline is steady.')).toBeInTheDocument();
    expect(screen.getAllByText('Offline').length).toBeGreaterThan(0);
    expect(screen.getByText(/Question: “How am I doing\?”/)).toBeInTheDocument();
    expect(screen.getAllByText(/snap-123/).length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: /^Copy Prompt \+ Dossier$/ }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith('# OpenStrap Prompt\n\nCopy this dossier.');
    });

    const byokPanel = screen.getByRole('button', { name: /Connect Optional BYOK API \/ Ollama/i });
    expect(byokPanel).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(byokPanel);
    expect(byokPanel).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Save configuration')).toBeInTheDocument();
  });

  it('manages annotations and renders inline N-of-1 impact with regime warning', async () => {
    vi.mocked(hooks.useAnnotations).mockReturnValue({
      data: { annotations: [annotation], count: 1 },
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    } as any);
    const create = mutation((_input: any, opts: any) => opts?.onSuccess?.({ ...annotation, id: 'ann_2' }));
    vi.mocked(hooks.useCreateAnnotation).mockReturnValue(create as any);

    render(<InsightsPage />);
    fireEvent.click(screen.getByRole('tab', { name: 'Experiments & Notes' }));

    expect(screen.getByText('Three-week alcohol-free experiment')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Magnesium trial' } });
    fireEvent.change(screen.getByLabelText('Tags'), { target: { value: 'sleep, supplement' } });
    fireEvent.change(screen.getByLabelText('Notes'), { target: { value: 'Evening magnesium.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add annotation' }));

    expect(create.mutate).toHaveBeenCalledWith(
      expect.objectContaining({
        category: 'experiment',
        title: 'Magnesium trial',
        notes: 'Evening magnesium.',
        tags: ['sleep', 'supplement'],
      }),
      expect.anything(),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Analyze Impact' }));
    expect(vi.mocked(hooks.useAnnotationImpact)).toHaveBeenCalledWith('ann_1');
    expect(await screen.findByText('Meaningful improvement above personal noise')).toBeInTheDocument();
    expect(screen.getByText('Meaningful improvement above personal noise. Largest changes: readiness +5.0.')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(/crosses a sensor\/provenance regime seam/i);
    expect(screen.getByText('Hedges g')).toBeInTheDocument();
    expect(screen.getByText('samples 14 / 14')).toBeInTheDocument();
    expect(screen.getByText('Δ/SWC')).toBeInTheDocument();
    expect(screen.getByText('Readiness')).toBeInTheDocument();
  });
});
