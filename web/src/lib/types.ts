/**
 * Wire types for the OpenStrap Local API (docs/API_CONTRACT.md).
 *
 * Missing measurements are always `null` — never `0`. Everything here is
 * intentionally defensive: the UI must survive additive backend fields and
 * partially-populated days without masking absence as zero.
 */

export type Numeric = number | null;
export type MetricValue = number | null | undefined;

export interface HealthResponse {
  ok: boolean;
  version: string;
  hasData: boolean;
  duckdbReady: boolean;
  /** True when the backend is configured to require a bearer token. */
  authRequired?: boolean;
}

export interface LatestSnapshot {
  id: string;
  filename: string;
  sha256: string;
  bytes: number;
  schemaVersion: number;
  createdAt: string;
}

export interface StatusCounts {
  days: number;
  nativeDays: number;
  importedDays: number;
  sessions: number;
  oneHzRows: number;
  rrRows: number;
  archiveBuckets: number;
  batteryRows: number;
  bandEvents: number;
  rawFrames: number;
  quarantinedBuckets: number;
}

export interface DateRanges {
  daily: { min: string; max: string } | null;
  oneHz: { minTsMs: number; maxTsMs: number } | null;
  sessions: { minTsMs: number; maxTsMs: number } | null;
}

export interface StorageInfo {
  snapshotsBytes: number;
  parquetBytes: number;
  metaBytes: number;
}

export interface StatusResponse {
  hasData: boolean;
  latestSnapshot: LatestSnapshot | null;
  counts: StatusCounts;
  dateRanges: DateRanges;
  storage: StorageInfo;
  algoVersions: number[];
  schemaVersion: number;
  inboxPath: string;
}

export interface DayMetrics {
  readiness?: MetricValue;
  rmssd?: MetricValue;
  rhr?: MetricValue;
  strain?: MetricValue;
  tst_min?: MetricValue;
  efficiency?: MetricValue;
  resp_rate?: MetricValue;
  spo2?: MetricValue;
  calories_total?: MetricValue;
  [key: string]: MetricValue;
}

export interface DaySummary {
  date: string;
  source?: string;
  deviceFamily?: string;
  algoVersion?: number | null;
  imported?: boolean;
  finalized?: boolean;
  metrics?: DayMetrics;
  [key: string]: unknown;
}

export interface SeamMarker {
  date: string;
  reason: string;
  fromSource?: string;
  toSource?: string;
  fromAlgo?: number | null;
  toAlgo?: number | null;
}

export interface MetricSummary {
  count: number;
  mean: Numeric;
  min: Numeric;
  max: Numeric;
  p10: Numeric;
  p50: Numeric;
  p90: Numeric;
  latest: Numeric;
  baseline28d: Numeric;
}

export interface TrendsResponse {
  from: string;
  to: string;
  days: DaySummary[];
  seams: SeamMarker[];
  summary: Record<string, MetricSummary>;
}

export interface BandStatus {
  deviceFamily: string;
  lastSeenTsMs: number;
  latestBatteryPct: number;
  oneHzSpanHours: number;
  oneHzRows: number;
  rrRows: number;
}

export interface WorkoutSummary30d {
  count: number;
  totalMin: number;
  totalStrain: Numeric;
  totalCalories: Numeric;
}

export interface OverviewResponse {
  hasData: boolean;
  latestDay: DaySummary | null;
  baselines28d: Record<string, Numeric>;
  deltas: Record<string, Numeric>;
  recentDays: DaySummary[];
  topInsights: InsightCard[];
  bandStatus: BandStatus | null;
  workoutSummary30d: WorkoutSummary30d | null;
}

export interface InsightCard {
  id: string;
  category: 'load' | 'recovery' | 'sleep' | 'anomaly' | 'correlation' | 'raw' | string;
  severity: 'positive' | 'info' | 'warning' | 'alert' | string;
  title: string;
  metric?: string;
  detail: string;
  evidence?: string;
}

export interface HypnogramSegment {
  start: number;
  end: number;
  stage: string;
}

export interface SleepDetail {
  window?: Record<string, unknown> | null;
  accounting?: Record<string, unknown> | null;
  hypnogram?: HypnogramSegment[];
}

export interface SeriesData {
  t: number[];
  v: (number | null)[];
}

export interface SessionRow {
  id: string | number;
  date: string;
  startTsMs: number;
  endTsMs: number;
  type: string;
  status?: string;
  durationMin: number;
  strain: Numeric;
  calories: Numeric;
  maxHr: Numeric;
  avgHr: Numeric;
  source?: string;
  [key: string]: unknown;
}

export interface DayDetail {
  date: string;
  algoVersion?: number | null;
  source?: string;
  deviceFamily?: string;
  imported?: boolean;
  finalized?: boolean;
  scalars: Record<string, number | null>;
  sleep?: SleepDetail | null;
  series?: Record<string, SeriesData>;
  sessions?: SessionRow[];
  hasOneHz?: boolean;
}

export interface RawDayInfo {
  utcDay: number;
  date: string;
  oneHzRows: number;
  rrRows: number;
  fromArchive: boolean;
}

export interface RawRangesResponse {
  hasRaw: boolean;
  minTsMs: number;
  maxTsMs: number;
  totalOneHzRows: number;
  totalRrRows: number;
  devices: string[];
  availableDays: RawDayInfo[];
}

export interface BucketField {
  min: Numeric[];
  max: Numeric[];
  mean: Numeric[];
  count: number[];
}

export interface RawFieldStats {
  min: Numeric;
  max: Numeric;
  mean: Numeric;
  p50: Numeric;
  p95: Numeric;
  nonNullCount: number;
}

export interface RawSeriesResponse {
  mode: 'raw' | 'bucketed';
  from: number;
  to: number;
  bucketMs: number;
  totalRows: number;
  ts: number[];
  raw: Record<string, (number | null)[]>;
  buckets: Record<string, BucketField>;
  stats: Record<string, RawFieldStats>;
}

export interface RrBucketField {
  p05: Numeric[];
  p50: Numeric[];
  p95: Numeric[];
  rmssd: Numeric[];
  count: number[];
}

export interface RrStats {
  count: number;
  meanRrMs: Numeric;
  rmssdMs: Numeric;
  sdnnMs: Numeric;
  pnn50Pct: Numeric;
  minRrMs: Numeric;
  maxRrMs: Numeric;
}

export interface RawRrResponse {
  mode: 'beats' | 'bucketed';
  bucketMs: number;
  ts: number[];
  rrMs: (number | null)[];
  buckets: RrBucketField;
  stats: RrStats;
}

export interface BandEvent {
  tsMs: number;
  name: string;
  payload?: string;
}

export interface RawBandResponse {
  battery: { tsMs: number; pct: number }[];
  events: BandEvent[];
  eventCounts: Record<string, number>;
  rawArchiveSummary: { count: number; reasons: Record<string, number> };
}

export interface SessionTypeSummary {
  type: string;
  count: number;
  totalMin: number;
  avgDurationMin: number;
  avgStrain: Numeric;
  avgMaxHr: Numeric;
  avgCalories: Numeric;
  nextDayReadinessDelta: Numeric;
  nextDayHrvPctDelta: Numeric;
}

/** Response from GET /api/v1/sessions/{id}. */
export interface SessionDetailResponse {
  session: SessionRow;
  day: DayDetail | null;
  hasOneHz: boolean;
}

export interface SessionsResponse {
  totalCount: number;
  sessions: SessionRow[];
  byType: SessionTypeSummary[];
}

export interface AcwrPoint {
  date: string;
  strain: Numeric;
  acute7d: Numeric;
  chronic28d: Numeric;
  ratio: Numeric;
}

export interface AcwrBlock {
  current: AcwrPoint & { zone: string };
  series: AcwrPoint[];
}

export interface AnomalySignal {
  metric: string;
  value: Numeric;
  baseline: Numeric;
  zScore: Numeric;
}

export interface AnomalyRow {
  date: string;
  severity: 'watch' | 'alert' | string;
  score: Numeric;
  source?: string;
  signals: AnomalySignal[];
  summary: string;
}

export interface CorrelationRow {
  xMetric: string;
  yMetric: string;
  lagDays: number;
  r: number;
  n: number;
  strength: string;
  direction: string;
  interpretation: string;
}

export interface WeekdayRow {
  weekday: number;
  label: string;
  count: number;
  avgReadiness: Numeric;
  avgHrv: Numeric;
  avgRhr: Numeric;
  avgStrain: Numeric;
  avgSleepMin: Numeric;
}

export interface WorkoutImpact {
  type: string;
  count: number;
  avgStrain: Numeric;
  nextDayReadinessDelta: Numeric;
  nextDayHrvPctDelta: Numeric;
  nextDayRhrDelta: Numeric;
}

export interface SleepTrendRow {
  date: string;
  tstMin: Numeric;
  remMin: Numeric;
  deepMin: Numeric;
  lightMin: Numeric;
  efficiency: Numeric;
}

export interface SleepArchitecture {
  avgTstMin: Numeric;
  avgRemPct: Numeric;
  avgDeepPct: Numeric;
  avgEfficiency: Numeric;
  sleepDebt7dMin: Numeric;
  consistencyScore: Numeric;
  trend: SleepTrendRow[];
}

export interface RawTelemetryInsights {
  available: boolean;
  spanHours: Numeric;
  nocturnalHrNadir: Numeric;
  meanRmssdMs: Numeric;
  skinTempMinC: Numeric;
  skinTempMaxC: Numeric;
  skinTempAvgC: Numeric;
  goodSignalPct: Numeric;
  missingHrPct: Numeric;
  bandEventsCount: Numeric;
}

export interface DeterministicInsightsResponse {
  generatedAt: string;
  windowDays: number;
  dataQualityNote?: string;
  cards: InsightCard[];
  acwr: AcwrBlock | null;
  anomalies: AnomalyRow[];
  correlations: CorrelationRow[];
  weekdayPatterns: WeekdayRow[];
  workoutImpacts: WorkoutImpact[];
  sleepArchitecture: SleepArchitecture | null;
  rawTelemetryInsights: RawTelemetryInsights | null;
}

export type AiProvider = 'openai' | 'anthropic' | 'openrouter' | 'ollama' | 'openai_compat';

export interface AiConfig {
  configured: boolean;
  provider: AiProvider | string | null;
  baseUrl: string | null;
  model: string | null;
  hasApiKey: boolean;
}

export interface AiConfigInput {
  provider: AiProvider;
  baseUrl?: string;
  model: string;
  apiKey?: string;
}

export interface AiTestInput {
  provider: AiProvider;
  baseUrl?: string;
  model: string;
  apiKey?: string;
}

export interface AiTestResult {
  ok: boolean;
  latencyMs: number;
  model?: string;
  error?: string;
}

export type AiPreset = 'executive' | 'training_load' | 'sleep_recovery' | 'anomaly_audit' | 'custom';

export interface AiReport {
  id: string;
  preset?: AiPreset | string;
  title?: string;
  windowDays?: number;
  generatedAt?: string;
  createdAt?: string;
  provider?: string;
  model?: string;
  latencyMs?: number;
  content?: string;
  markdown?: string;
  report?: string;
  body?: string;
  [key: string]: unknown;
}

export interface SqlColumn {
  name: string;
  type: string;
}

export interface SqlTable {
  name: string;
  kind: string;
  rowCount: number;
  columns: SqlColumn[];
}

export interface SqlPreset {
  id: string;
  title: string;
  description: string;
  sql: string;
}

export interface SqlSchemaResponse {
  tables: SqlTable[];
  presets: SqlPreset[];
}

export interface SqlQueryResult {
  columns: string[];
  rows: unknown[][];
  rowCount: number;
  truncated: boolean;
  durationMs: number;
}

export interface UploadStats {
  daysUpserted: number;
  sessionsUpserted: number;
  oneHzRows: number;
  rrRows: number;
  archiveBucketsDecoded: number;
  quarantinedBuckets: number;
  durationMs: number;
}

export interface UploadRun {
  uploadId?: string;
  status?: string;
  filename: string;
  sha256?: string;
  bytes?: number;
  schemaVersion?: number;
  duplicate?: boolean;
  createdAt?: string;
  error?: string;
  stats?: Partial<UploadStats>;
  [key: string]: unknown;
}

export interface UploadResponse extends UploadRun {
  uploadId: string;
  status: string;
  filename: string;
  stats: UploadStats;
}

export interface ScanInboxResponse {
  scanned: number;
  ingested: UploadRun[];
  inboxPath?: string;
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

/** Read a metric from a DaySummary regardless of whether the backend nests it. */
export function dayValue(day: DaySummary | null | undefined, key: string): number | null {
  if (!day) return null;
  const bag = (day.metrics ?? day) as Record<string, unknown>;
  const v = bag?.[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

export function toFiniteNumber(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}
