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
  fromDeviceFamily?: string;
  toDeviceFamily?: string;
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

export interface TrendComparison {
  mode: string;
  available: boolean;
  currentFrom: string;
  currentTo: string;
  priorFrom: string;
  priorTo: string;
  currentDays: number;
  priorDays: number;
  deltas: Record<string, Numeric> | null;
  pctDeltas: Record<string, Numeric> | null;
  note: string;
}

export interface TrendsResponse {
  from: string;
  to: string;
  bucket: string;
  days: DaySummary[];
  seams: SeamMarker[];
  summary: Record<string, MetricSummary>;
  baseline28d: Record<string, Numeric>;
  regimeSummaries: RegimeSummary[];
  slopes: SlopeResult[];
  comparison: TrendComparison | null;
}

/* ------------------------- Uploads & diffs ------------------------- */

export interface UploadDiff {
  previousSnapshotId?: string;
  newDays: number;
  updatedDays: number;
  newDaysMin?: string;
  newDaysMax?: string;
  newSessions: number;
  newOneHzRows: number;
  newRRRows: number;
  newSeams: string[];
  totalDaysAfter: number;
  totalSessionsAfter: number;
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

export interface LongitudinalBrief {
  headline: string;
  whatItMeans: string;
  whatToTry: string;
  autonomicState: string;
  autonomicPattern: string;
  autonomic: string;
  sri: Numeric;
  socialJetlagMin: Numeric;
  sjl: Numeric;
  loadRatio: Numeric;
  load: Numeric;
  monotony: Numeric;
  regimeStatus: string;
  regimeCalibration: string;
  calibrating: boolean;
  summary90d: string;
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
  latestUploadDiff: UploadRun | null;
  longitudinalBrief: LongitudinalBrief;
}

export interface InsightCard {
  id: string;
  category: 'load' | 'recovery' | 'sleep' | 'anomaly' | 'correlation' | 'raw' | string;
  severity: 'positive' | 'info' | 'warning' | 'alert' | string;
  title: string;
  metric?: string;
  detail: string;
  evidence?: string;
  whatItMeans?: string;
  whatToTry?: string;
  recent?: boolean;
}

/* --------------------------- Day detail ---------------------------- */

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
  endTsMs: number | null;
  type: string;
  status?: string;
  durationMin: number;
  strain: Numeric;
  calories: Numeric;
  maxHr: Numeric;
  avgHr: Numeric;
  source?: string;
  zoneMin?: Record<string, number>;
  steps?: Numeric;
  cadenceSpm?: Numeric;
  hrrBpm?: Numeric;
  vo2maxEstimate?: Numeric;
  rpe?: Numeric;
  deviceFamily?: string;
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

/* ------------------------------ Raw -------------------------------- */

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

/* ---------------------------- Sessions ----------------------------- */

export interface SessionTypeSummary {
  type: string;
  count: number;
  totalMin: number;
  avgDurationMin: Numeric;
  avgStrain: Numeric;
  avgMaxHr: Numeric;
  avgCalories: Numeric;
  nextDayReadinessDelta: Numeric;
  nextDayHrvPctDelta: Numeric;
}

export interface WeeklyVolumePoint {
  week: string;
  startDate: string;
  endDate: string;
  sessions: number;
  totalMin: number;
  totalStrain: number;
  totalCalories: number;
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
  weeklyVolume: WeeklyVolumePoint[];
}

/* --------------------- Deterministic insights ---------------------- */

export interface AcwrPoint {
  date: string;
  strain: Numeric;
  acute7d: Numeric;
  chronic28d: Numeric;
  ratio: Numeric;
}

export interface AcwrBlock {
  current: (AcwrPoint & { zone: string }) | null;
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
  persistedDays: number;
  sustained: boolean;
  recent?: boolean;
  daysAgo?: number;
}

/** Shared anomaly shape used by cards and lists. */
export type Anomaly = AnomalyRow;

export interface CorrelationRow {
  xMetric: string;
  yMetric: string;
  lagDays: number;
  r: number;
  n: number;
  strength: string;
  direction: string;
  interpretation: string;
  spearmanR: Numeric;
  nEff: Numeric;
  pValue: Numeric;
  qValue: Numeric;
  significant: boolean;
  plainMeaning: string;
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

export interface DipTracker {
  available: boolean;
  nights: number;
  required: number;
  median7d: Numeric;
  median: Numeric;
  dipper: boolean;
  status: string;
  note: string;
}

export interface PRSATracker {
  available: boolean;
  nights: number;
  required: number;
  median: Numeric;
  status: string;
  note: string;
}

export interface AutonomicSummary {
  date: string;
  regime: string;
  lnRmssd7d: Numeric;
  baseline60d: Numeric;
  baseline90d: Numeric;
  baseline60Sd: Numeric;
  swc: Numeric;
  zScore: Numeric;
  cv7: Numeric;
  baselineCv: Numeric;
  rhr7: Numeric;
  rhrBaseline60d: Numeric;
  rhrBaseline60Sd: Numeric;
  rhrZScore: Numeric;
  pattern: string;
  calibrating: boolean;
  n7: number;
  n60: number;
  n90: number;
  dipPct: DipTracker;
  prsaDc: PRSATracker;
  headline: string;
  whatItMeans: string;
  whatToTry: string;
}

export interface SleepArchitecture {
  avgTstMin: Numeric;
  avgRemPct: Numeric;
  avgDeepPct: Numeric;
  avgEfficiency: Numeric;
  sleepDebt7dMin: Numeric;
  consistencyScore: Numeric;
  consistencyDays: number;
  consistencyCoveragePct: Numeric;
  trend: SleepTrendRow[];
  trendGranularity: string;
  intervalSri: Numeric;
  sriPairs: number;
  sriMethod: string;
  intervalSri28d: Numeric;
  sriPairs28d: number;
  socialJetlagMin: Numeric;
  socialJetlagFreeNights: number;
  socialJetlagWorkNights: number;
  onsetSdMin: Numeric;
  offsetSdMin: Numeric;
  grossDebt7dMin: Numeric;
  netBalance14dMin: Numeric;
  netBalance28dMin: Numeric;
  sleepNeedMin: Numeric;
  sleepNeedSource: string;
  deepPct28d: Numeric;
  remPct28d: Numeric;
  stageCaveat: string;
  headline: string;
  whatItMeans: string;
  whatToTry: string;
}

export interface WeeklyLoadPoint {
  week: string;
  startDate: string;
  endDate: string;
  load: Numeric;
  days: number;
}

export interface ZonePolarizationStatus {
  available: boolean;
  note: string;
  sessions: number;
  lowIntensityMin: number;
  moderateMin: number;
  highIntensityMin: number;
  polarizedIndex: Numeric;
}

export interface HRRStatus {
  available: boolean;
  note: string;
  n: number;
  avgBpm: Numeric;
}

export interface VO2MaxStatus {
  available: boolean;
  note: string;
  n: number;
  latest: Numeric;
  avg: Numeric;
}

export interface LoadAnalysis {
  date: string;
  ratio: Numeric;
  uncoupledRatio: Numeric;
  uncoupledZone: string;
  acute7d: Numeric;
  chronic28d: Numeric;
  uncoupledEwma: Numeric;
  ewmaAcute: Numeric;
  ewmaChronic: Numeric;
  ewmaRatio: Numeric;
  ewmaWarmupOk: boolean;
  weeklyLoad: Numeric;
  weeklyLoadPercentile: Numeric;
  weeklyLoadDeltaPct: Numeric;
  monotony: Numeric;
  fosterStrain: Numeric;
  monotonyP75: Numeric;
  monotonyFlagged: boolean;
  monotonyFlag: boolean;
  monotonyStatus: string;
  weeklySeries: WeeklyLoadPoint[];
  zonePolarization: ZonePolarizationStatus;
  hrr: HRRStatus;
  vo2max: VO2MaxStatus;
  headline: string;
  whatItMeans: string;
  whatToTry: string;
}

export interface AllostaticLoad {
  date: string;
  score: Numeric;
  percentile90d: Numeric;
  status: string;
  days: number;
  note: string;
  whatItMeans: string;
}

export interface RegimeSummary {
  source: string;
  deviceFamily: string;
  algoVersion: number;
  days: number;
  from: string;
  to: string;
  calibrating: boolean;
  calibrationTarget: number;
  readiness: Numeric;
  readinessMean: Numeric;
  readinessMedian: Numeric;
  rmssd: Numeric;
  rmssdMean: Numeric;
  rmssdMedian: Numeric;
  rhr: Numeric;
  rhrMean: Numeric;
  rhrMedian: Numeric;
  tstMin: Numeric;
  tstMinMean: Numeric;
  tstMinMedian: Numeric;
  strain: Numeric;
  strainMean: Numeric;
  strainMedian: Numeric;
}

export interface MonthlyCohort {
  month: string;
  days: number;
  coveragePct: Numeric;
  readiness: Numeric;
  rmssd: Numeric;
  rhr: Numeric;
  tstMin: Numeric;
  strain: Numeric;
  sri: Numeric;
  sessions: number;
  sessionMin: Numeric;
}

export interface WeeklyCohort {
  week: string;
  startDate: string;
  endDate: string;
  days: number;
  coveragePct: Numeric;
  readiness: Numeric;
  rmssd: Numeric;
  rhr: Numeric;
  tstMin: Numeric;
  strain: Numeric;
  sri: Numeric;
  sessions: number;
  sessionMin: Numeric;
}

export interface CohortRow {
  period: string;
  week?: string;
  month?: string;
  startDate: string;
  endDate: string;
  days: number;
  coveragePct: Numeric;
  readiness: Numeric;
  rmssd: Numeric;
  rhr: Numeric;
  tstMin: Numeric;
  strain: Numeric;
  sri: Numeric;
  sessions: number;
  sessionMin: Numeric;
}

export interface PeriodWindowDelta {
  label: string;
  currentFrom: string;
  currentTo: string;
  priorFrom: string;
  priorTo: string;
  currentDays: number;
  priorDays: number;
  readiness: Numeric;
  rmssd: Numeric;
  rhr: Numeric;
  tstMin: Numeric;
  strain: Numeric;
  deltas: Record<string, Numeric> | null;
  pctDeltas: Record<string, Numeric> | null;
  note: string;
}

export interface PeriodComparison {
  last30dVsPrior30d: PeriodWindowDelta;
  last90dVsPrior90d: PeriodWindowDelta;
  last30d: PeriodWindowDelta;
  last90d: PeriodWindowDelta;
  yearOverYear?: PeriodWindowDelta;
  yoy?: PeriodWindowDelta;
  days: number;
  note: string;
}

export interface SlopeResult {
  metric: string;
  slopePerMonth: Numeric;
  ciLow: Numeric;
  ciHigh: Numeric;
  swcPerMonth: Numeric;
  n: number;
  meaningful: boolean;
  interpretation: string;
}

export interface Seasonality {
  available: boolean;
  daysNeeded: number;
  note: string;
  metric?: string;
  amplitude?: Numeric;
  phase?: Numeric;
  peakDayOfYear?: Numeric;
  r2?: Numeric;
}

export interface LongitudinalSummary {
  regimes: RegimeSummary[];
  monthlyCohorts: MonthlyCohort[];
  periodComparison: PeriodComparison;
  slopes: SlopeResult[];
  seasonality: Seasonality;
}

export interface AdherenceSummary {
  days: number;
  expectedDays: number;
  coveragePct: Numeric;
  sleepAdherencePct: Numeric;
  trainingDays: number;
  note: string;
}

export interface CohortsResponse {
  granularity: string;
  cohorts: CohortRow[];
  regimes: RegimeSummary[];
  periodComparison: PeriodComparison;
  adherence: AdherenceSummary;
}

export interface ScatterPoint {
  date: string;
  yDate: string;
  x: number;
  y: number;
}

export interface ScatterResponse {
  x: string;
  y: string;
  lag: number;
  points: ScatterPoint[];
  n: number;
  nEff: Numeric;
  spearmanR: Numeric;
  pearsonR: Numeric;
  pValue: Numeric;
  slope: Numeric;
  intercept: Numeric;
  plainMeaning: string;
  regimeWarning: string;
}

export interface RawTelemetryInsights {
  available: boolean;
  spanHours: Numeric;
  nocturnalHrNadir: Numeric;
  meanRmssdMs: Numeric;
  sdnnMs?: Numeric;
  pnn50Pct?: Numeric;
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
  autonomic: AutonomicSummary;
  loadAnalysis: LoadAnalysis;
  allostaticLoad: AllostaticLoad;
  longitudinal: LongitudinalSummary;
  rawTelemetryInsights: RawTelemetryInsights | null;
}

/* -------------------------- Annotations ---------------------------- */

export interface Annotation {
  id: string;
  date: string;
  endDate?: string;
  category: string;
  title: string;
  notes: string;
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

export interface AnnotationInput {
  date: string;
  endDate?: string;
  category: string;
  title: string;
  notes?: string;
  tags?: string[];
}

export interface AnnotationsResponse {
  annotations: Annotation[];
  count: number;
}

export interface MetricImpact {
  metric: string;
  beforeMean: Numeric;
  afterMean: Numeric;
  delta: Numeric;
  deltaPct: Numeric;
  hedgesG: Numeric;
  deltaSwc: Numeric;
  ciLow: Numeric;
  ciHigh: Numeric;
  beforeN: number;
  afterN: number;
}

export interface AnnotationImpact {
  annotationId: string;
  category: string;
  title: string;
  date: string;
  endDate?: string;
  washoutDays: number;
  beforeFrom: string;
  beforeTo: string;
  afterFrom: string;
  afterTo: string;
  beforeN: number;
  afterN: number;
  regimeCrossed: boolean;
  metrics: Record<string, MetricImpact>;
  verdict: string;
  summary: string;
}

/* ------------------------------- AI -------------------------------- */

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

export type AiPreset =
  | 'executive'
  | 'training_load'
  | 'sleep_recovery'
  | 'anomaly_audit'
  | 'custom'
  | 'quarterly_review'
  | 'sleep_circadian'
  | 'seasonality_drift'
  | 'experiment_review';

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
  tokens?: number;
  summary?: string;
  error?: string;
  question?: string;
  snapshotId?: string;
  content?: string;
  markdown?: string;
  report?: string;
  body?: string;
  [key: string]: unknown;
}

export interface AnalyzeAIRequest {
  preset: string;
  windowDays?: number;
  /** Alias accepted by the client and mapped to `windowDays` before POST. */
  window?: string | number;
  question?: string;
  mode?: 'offline' | 'byok';
  allowOffline?: boolean;
}

export interface SleepRegularitySummary {
  intervalSri: Numeric;
  sri: Numeric;
  sriPairs: number;
  sriMethod: string;
  intervalSri28d: Numeric;
  socialJetlagMin: Numeric;
  onsetSdMin: Numeric;
  offsetSdMin: Numeric;
  consistencyScore: Numeric;
  consistencyDays: number;
  consistencyCoveragePct: Numeric;
  grossDebt7dMin: Numeric;
  netBalance14dMin: Numeric;
  netBalance28dMin: Numeric;
  sleepNeedMin: Numeric;
  sleepNeedSource: string;
  deepPct28d: Numeric;
  remPct28d: Numeric;
  headline: string;
  whatItMeans: string;
  whatToTry: string;
}

export interface SessionMonthSummary {
  month: string;
  sessions: number;
  totalMin: Numeric;
  totalStrain: Numeric;
  totalCalories: Numeric;
  byType: Record<string, number>;
}

export interface DossierDay {
  date: string;
  source: string;
  deviceFamily?: string;
  algoVersion?: number;
  imported: boolean;
  readiness: Numeric;
  rmssd: Numeric;
  rhr: Numeric;
  strain: Numeric;
  tstMin: Numeric;
  efficiency: Numeric;
  respRate: Numeric;
}

export interface DossierSeam {
  date: string;
  fromSource: string;
  toSource: string;
  fromAlgo: number;
  toAlgo: number;
  fromDeviceFamily?: string;
  toDeviceFamily?: string;
}

export interface Dossier {
  generatedAt: string;
  windowDays: number;
  dataQuality: string;
  acwr: unknown;
  anomalies: unknown;
  correlations: unknown;
  workoutImpacts: unknown;
  sleepArchitecture: SleepArchitecture;
  rawTelemetry: RawTelemetryInsights | null;
  recentDays: DossierDay[];
  provenanceSeams: DossierSeam[];
  weeklyCohorts: WeeklyCohort[];
  monthlyCohorts: MonthlyCohort[];
  allSeams: DossierSeam[];
  regimes: RegimeSummary[];
  autonomic: AutonomicSummary;
  sleepRegularity: SleepRegularitySummary;
  loadAnalysis: LoadAnalysis;
  allostaticLoad: AllostaticLoad;
  slopes: SlopeResult[];
  periodComparison: PeriodComparison;
  sessionSummaryByMonth: SessionMonthSummary[];
  annotations: Annotation[];
}

export interface PromptBundleResponse {
  dossier: Dossier;
  promptMarkdown: string;
  summaryStats: Record<string, unknown>;
}

/* ------------------------------ SQL -------------------------------- */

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

export interface SavedQuery {
  id: string;
  title: string;
  description: string;
  sql: string;
  createdAt: string;
  updatedAt: string;
}

export interface SavedQueryInput {
  title?: string;
  description?: string;
  sql: string;
}

export interface SavedQueriesResponse {
  queries: SavedQuery[];
  saved: SavedQuery[];
}

/* ----------------------------- Domain ------------------------------ */

export interface DomainRow {
  tableName: string;
  rowKey: string;
  snapshotId: string;
  payload: unknown;
}

export interface DomainResponse {
  counts: Record<string, number>;
  rows: DomainRow[];
}

/* ----------------------------- Uploads ----------------------------- */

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
  diff?: UploadDiff;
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
