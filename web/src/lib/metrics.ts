/** Central biometric metric catalog: labels, units, colors, formatting. */

export type MetricKey =
  | 'readiness'
  | 'rmssd'
  | 'rhr'
  | 'strain'
  | 'tst_min'
  | 'efficiency'
  | 'resp_rate'
  | 'spo2'
  | 'calories_total';

export interface MetricMeta {
  key: MetricKey;
  label: string;
  short: string;
  unit: string;
  color: string;
  digits: number;
  positiveIsGood: boolean;
  /** Human-facing transform for display (default identity). */
  display?: (v: number) => number;
  displayUnit?: string;
  /** Fixed chart domain, when meaningful. */
  domain?: [number, number];
}

export const METRICS: Record<MetricKey, MetricMeta> = {
  readiness: {
    key: 'readiness',
    label: 'Readiness',
    short: 'Readiness',
    unit: '',
    color: '#10B981',
    digits: 0,
    positiveIsGood: true,
    domain: [0, 100],
  },
  rmssd: {
    key: 'rmssd',
    label: 'HRV (RMSSD)',
    short: 'HRV',
    unit: 'ms',
    color: '#22D3EE',
    digits: 1,
    positiveIsGood: true,
  },
  rhr: {
    key: 'rhr',
    label: 'Resting HR',
    short: 'RHR',
    unit: 'bpm',
    color: '#FB7185',
    digits: 0,
    positiveIsGood: false,
  },
  strain: {
    key: 'strain',
    label: 'Strain',
    short: 'Strain',
    unit: '',
    color: '#F97316',
    digits: 1,
    positiveIsGood: true,
  },
  tst_min: {
    key: 'tst_min',
    label: 'Sleep (TST)',
    short: 'Sleep',
    unit: 'h',
    color: '#A78BFA',
    digits: 1,
    positiveIsGood: true,
    display: (v) => v / 60,
    displayUnit: 'h',
  },
  efficiency: {
    key: 'efficiency',
    label: 'Efficiency',
    short: 'Efficiency',
    unit: '%',
    color: '#A78BFA',
    digits: 0,
    positiveIsGood: true,
    domain: [0, 100],
  },
  resp_rate: {
    key: 'resp_rate',
    label: 'Resp Rate',
    short: 'Resp',
    unit: '/min',
    color: '#2DD4BF',
    digits: 1,
    positiveIsGood: false,
  },
  spo2: {
    key: 'spo2',
    label: 'SpO₂',
    short: 'SpO₂',
    unit: '%',
    color: '#38BDF8',
    digits: 1,
    positiveIsGood: true,
    domain: [80, 100],
  },
  calories_total: {
    key: 'calories_total',
    label: 'Calories',
    short: 'Calories',
    unit: 'kcal',
    color: '#F59E0B',
    digits: 0,
    positiveIsGood: true,
  },
};

export const TREND_METRICS: MetricKey[] = [
  'readiness',
  'rmssd',
  'rhr',
  'strain',
  'tst_min',
  'efficiency',
  'resp_rate',
  'spo2',
  'calories_total',
];

export const ALL_TREND_QUERY_METRICS = TREND_METRICS.join(',');

export function metricDisplayValue(key: MetricKey, raw: number | null): number | null {
  if (raw === null) return null;
  return METRICS[key].display ? METRICS[key].display(raw) : raw;
}

export function metricColor(key: MetricKey): string {
  return METRICS[key].color;
}

export const COLORS = {
  emerald: '#10B981',
  amber: '#F59E0B',
  rose: '#F43F5E',
  cyan: '#22D3EE',
  coral: '#FB7185',
  orange: '#F97316',
  violet: '#A78BFA',
  indigo: '#6366F1',
  sky: '#38BDF8',
  teal: '#2DD4BF',
  rem: '#818CF8',
  deep: '#6366F1',
  light: '#38BDF8',
  awake: '#F43F5E',
} as const;

export const SLEEP_STAGE_COLORS: Record<string, string> = {
  rem: COLORS.rem,
  deep: COLORS.deep,
  light: COLORS.light,
  awake: COLORS.awake,
  wake: COLORS.awake,
};

/** Readiness zone semantics used by gauge, badges and cards. */
export function readinessZone(score: number | null): {
  label: string;
  color: string;
  tone: 'good' | 'warn' | 'bad' | 'none';
} {
  if (score === null) return { label: 'No reading', color: '#6B7488', tone: 'none' };
  if (score >= 67) return { label: 'Primed', color: COLORS.emerald, tone: 'good' };
  if (score >= 34) return { label: 'Moderate', color: COLORS.amber, tone: 'warn' };
  return { label: 'Under-recovered', color: COLORS.rose, tone: 'bad' };
}

export function severityTone(severity: string | undefined): {
  color: string;
  bg: string;
  border: string;
  label: string;
} {
  switch (severity) {
    case 'positive':
      return { color: '#10B981', bg: 'rgba(16,185,129,0.09)', border: 'rgba(16,185,129,0.28)', label: 'Positive' };
    case 'warning':
      return { color: '#F59E0B', bg: 'rgba(245,158,11,0.09)', border: 'rgba(245,158,11,0.28)', label: 'Watch' };
    case 'alert':
      return { color: '#F43F5E', bg: 'rgba(244,63,94,0.09)', border: 'rgba(244,63,94,0.28)', label: 'Alert' };
    case 'info':
    default:
      return { color: '#22D3EE', bg: 'rgba(34,211,238,0.08)', border: 'rgba(34,211,238,0.24)', label: 'Info' };
  }
}
