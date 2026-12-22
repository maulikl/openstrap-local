import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import * as hooks from '../lib/hooks';
import { DataManagerPage } from './DataManagerPage';

vi.mock('../lib/hooks', () => ({
  useStatus: vi.fn(),
  useUploads: vi.fn(),
  useScanInbox: vi.fn(),
  useCohorts: vi.fn(),
  useDeterministicInsights: vi.fn(),
  useDomain: vi.fn(),
  useRefreshAll: vi.fn(),
}));

const uploadWithDiff = {
  uploadId: 'up-1',
  status: 'complete',
  filename: 'latest.db',
  sha256: 'abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890',
  bytes: 1024 * 1024,
  schemaVersion: 4,
  duplicate: false,
  createdAt: '2026-12-19T12:00:00Z',
  stats: {
    daysUpserted: 16,
    sessionsUpserted: 4,
    oneHzRows: 1000,
    rrRows: 500,
    archiveBucketsDecoded: 2,
    quarantinedBuckets: 0,
    durationMs: 420,
  },
  diff: {
    previousSnapshotId: 'snap-prev',
    newDays: 12,
    updatedDays: 4,
    newDaysMin: '2026-12-08',
    newDaysMax: '2026-12-19',
    newSessions: 4,
    newOneHzRows: 1000,
    newRRRows: 500,
    newSeams: ['source_switch: whoop_export → band'],
    totalDaysAfter: 412,
    totalSessionsAfter: 88,
  },
};

const regime = {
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
};

const calibratingRegime = {
  ...regime,
  source: 'band',
  deviceFamily: 'gen5',
  algoVersion: 3,
  days: 14,
  from: '2026-12-06',
  to: '2026-12-19',
  calibrating: true,
  calibrationTarget: 28,
};

function setup() {
  vi.mocked(hooks.useStatus).mockReturnValue({
    data: {
      hasData: true,
      latestSnapshot: {
        id: 'snap-1',
        filename: 'latest.db',
        sha256: 'abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890',
        bytes: 1048576,
        schemaVersion: 4,
        createdAt: '2026-12-19T12:00:00Z',
      },
      counts: {
        days: 412,
        nativeDays: 12,
        importedDays: 400,
        sessions: 88,
        oneHzRows: 1000,
        rrRows: 500,
        archiveBuckets: 2,
        batteryRows: 10,
        bandEvents: 3,
        rawFrames: 4,
        quarantinedBuckets: 0,
      },
      dateRanges: {
        daily: { min: '2024-01-01', max: '2026-12-19' },
        oneHz: null,
        sessions: null,
      },
      storage: { snapshotsBytes: 1024, parquetBytes: 2048, metaBytes: 512 },
      algoVersions: [2, 3],
      schemaVersion: 4,
      inboxPath: '/data/inbox',
    },
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  } as any);
  vi.mocked(hooks.useUploads).mockReturnValue({
    data: { uploads: [uploadWithDiff] },
    isLoading: false,
    isError: false,
    isFetching: false,
    error: null,
    refetch: vi.fn(),
  } as any);
  vi.mocked(hooks.useScanInbox).mockReturnValue({
    mutate: vi.fn(),
    isPending: false,
    isError: false,
    data: undefined,
  } as any);
  vi.mocked(hooks.useCohorts).mockReturnValue({
    data: { regimes: [regime, calibratingRegime] },
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  } as any);
  vi.mocked(hooks.useDeterministicInsights).mockReturnValue({
    data: { longitudinal: { regimes: [] } },
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  } as any);
  vi.mocked(hooks.useDomain).mockReturnValue({
    data: { counts: { journal: 2, food_entry: 1 }, rows: [] },
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  } as any);
  vi.mocked(hooks.useRefreshAll).mockReturnValue(vi.fn());
}

describe('DataManagerPage Wave D3 surfaces', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setup();
  });

  it('leads with archive health and latest upload changelog beside upload/inbox', () => {
    render(<DataManagerPage />);

    expect(screen.getByText('Archive health')).toBeInTheDocument();
    expect(screen.getByText(/Healthy/)).toBeInTheDocument();
    expect(screen.getAllByText(/412 days/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/88 sessions/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('Latest upload changelog')).toBeInTheDocument();
    expect(screen.getAllByText('+12 new days').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('2026-12-08 → 2026-12-19')).toBeInTheDocument();
    expect(screen.getAllByText('+4 updated days').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('+4 sessions').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('+1,000').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('+500').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('source_switch: whoop_export → band')).toBeInTheDocument();

    expect(screen.getByText('Upload & inbox')).toBeInTheDocument();
    expect(screen.getByText('Inbox scan')).toBeInTheDocument();
  });

  it('presents plain-English sensor periods with raw identifiers inside disclosure', () => {
    render(<DataManagerPage />);

    expect(screen.getByText('Sensor periods & calibration')).toBeInTheDocument();
    expect(screen.getByText('WHOOP historical import · 400 days')).toBeInTheDocument();
    expect(screen.getByText('Native Gen5 band · Calibrating (14 of 28 nights)')).toBeInTheDocument();
    expect(screen.getByText('whoop_export / whoop4 / v2')).toBeInTheDocument();
    expect(screen.getByText('band / gen5 / v3')).toBeInTheDocument();
    expect(screen.queryByText(/SAME-SENSOR BASELINES/)).not.toBeInTheDocument();
  });

  it('collapses technical inventory and linked records inside a closed details section', () => {
    render(<DataManagerPage />);

    const summary = screen.getByText('Technical Inventory & Storage');
    const details = summary.closest('details');
    expect(details).not.toBeNull();
    expect(details).not.toHaveAttribute('open');
    expect(screen.getByText('Parquet store')).toBeInTheDocument();
    expect(screen.getByText('1 Hz rows')).toBeInTheDocument();
    expect(screen.getByText('Journal')).toBeInTheDocument();
    expect(screen.getByText('Food entries')).toBeInTheDocument();

    fireEvent.click(summary);
    expect(details).toHaveAttribute('open');
  });

  it('keeps upload history clean until technical details are expanded', () => {
    render(<DataManagerPage />);

    expect(screen.getByText('Upload history')).toBeInTheDocument();
    expect(screen.getByText('Complete')).toBeInTheDocument();
    expect(screen.getByText('1 seam')).toBeInTheDocument();
    expect(screen.queryByText('Upload ID')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Show details for latest.db' }));
    expect(screen.getByText('Upload ID')).toBeInTheDocument();
    expect(screen.getByText('SHA-256')).toBeInTheDocument();
    expect(screen.getByText('abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890')).toBeInTheDocument();
  });

  it('shows an honest empty message when no linked records exist', () => {
    vi.mocked(hooks.useDomain).mockReturnValue({
      data: { counts: {}, rows: [] },
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    } as any);
    render(<DataManagerPage />);

    expect(screen.getByText('No linked records in these exports yet.')).toBeInTheDocument();
  });
});
