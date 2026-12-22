/** Central biometric metric catalog: labels, units, colors, formatting. */

export type MetricKey =
  | 'readiness'
  | 'rmssd'
  | 'ln_rmssd'
  | 'hrv_cv'
  | 'sdnn'
  | 'prsa_dc'
  | 'rhr'
  | 'dip_pct'
  | 'strain'
  | 'trimp'
  | 'tst_min'
  | 'efficiency'
  | 'rem_min'
  | 'deep_min'
  | 'light_min'
  | 'resp_rate'
  | 'brv_cv'
  | 'spo2'
  | 'skin_temp_z'
  | 'skin_temp_adc'
  | 'calories_total'
  | 'stress'
  | 'sleep_need_min'
  | 'sleep_onset_sec'
  | 'sleep_offset_sec'
  | 'midsleep_sec'
  | 'steps'
  | 'active_min'
  | 'awakenings'
  | 'worn_min';

export type MetricGroup =
  | 'Autonomic & HRV'
  | 'Sleep & Circadian'
  | 'Load & Fitness'
  | 'Native Gen5 Telemetry';

export type BetterDirection = 'up' | 'down' | 'neutral';

export interface MetricMeta {
  key: MetricKey;
  group: MetricGroup;
  label: string;
  short: string;
  /** Short plain-English description of what the metric represents. */
  description: string;
  unit: string;
  color: string;
  digits: number;
  betterDirection: BetterDirection;
  positiveIsGood: boolean;
  /** Human-facing numeric transform for display (default identity). */
  display?: (v: number) => number;
  displayUnit?: string;
  /** Special axis formatter (clock metrics use local seconds-since-midnight). */
  format?: 'number' | 'clock';
  /** Native Gen5-only metric; imported WHOOP history may be null. */
  nativeOnly?: boolean;
  /** Fixed chart domain, when meaningful. */
  domain?: [number, number];
}

const minToHours = (v: number) => v / 60;

export const METRICS: Record<MetricKey, MetricMeta> = {
  /* ------------------------- Autonomic & HRV ------------------------ */
  readiness: {
    key: 'readiness',
    group: 'Autonomic & HRV',
    label: 'Readiness',
    short: 'Readiness',
    description: 'Composite daily recovery score balancing HRV, resting HR, sleep and load.',
    unit: '',
    color: '#10B981',
    digits: 0,
    betterDirection: 'up',
    positiveIsGood: true,
    domain: [0, 100],
  },
  rmssd: {
    key: 'rmssd',
    group: 'Autonomic & HRV',
    label: 'HRV (RMSSD)',
    short: 'HRV',
    description: 'Beat-to-beat parasympathetic HRV in milliseconds.',
    unit: 'ms',
    color: '#22D3EE',
    digits: 1,
    betterDirection: 'up',
    positiveIsGood: true,
  },
  ln_rmssd: {
    key: 'ln_rmssd',
    group: 'Autonomic & HRV',
    label: 'lnRMSSD',
    short: 'lnRMSSD',
    description: 'Natural-log RMSSD — the scale used for Plews/Buchheit baselines.',
    unit: '',
    color: '#06B6D4',
    digits: 2,
    betterDirection: 'up',
    positiveIsGood: true,
  },
  hrv_cv: {
    key: 'hrv_cv',
    group: 'Autonomic & HRV',
    label: 'HRV CV',
    short: 'HRV CV',
    description: 'Day-to-day coefficient of variation of HRV; lower means steadier recovery.',
    unit: '%',
    color: '#F59E0B',
    digits: 1,
    betterDirection: 'down',
    positiveIsGood: false,
  },
  sdnn: {
    key: 'sdnn',
    group: 'Autonomic & HRV',
    label: 'SDNN',
    short: 'SDNN',
    description: 'Overall heart-rate variability across the recording window.',
    unit: 'ms',
    color: '#38BDF8',
    digits: 1,
    betterDirection: 'up',
    positiveIsGood: true,
  },
  brv_cv: {
    key: 'brv_cv',
    group: 'Autonomic & HRV',
    label: 'Breathing Rate Variability',
    short: 'BRV CV',
    description: 'Variation in breathing rate — native Gen5-only signal.',
    unit: '%',
    color: '#14B8A6',
    digits: 1,
    betterDirection: 'neutral',
    positiveIsGood: false,
    nativeOnly: true,
  },
  rhr: {
    key: 'rhr',
    group: 'Autonomic & HRV',
    label: 'Resting HR',
    short: 'RHR',
    description: 'Overnight resting heart rate; lower usually means better recovery.',
    unit: 'bpm',
    color: '#FB7185',
    digits: 0,
    betterDirection: 'down',
    positiveIsGood: false,
  },
  resp_rate: {
    key: 'resp_rate',
    group: 'Autonomic & HRV',
    label: 'Resp Rate',
    short: 'Resp',
    description: 'Breaths per minute during sleep; spikes can precede illness or strain.',
    unit: '/min',
    color: '#2DD4BF',
    digits: 1,
    betterDirection: 'down',
    positiveIsGood: false,
  },
  spo2: {
    key: 'spo2',
    group: 'Autonomic & HRV',
    label: 'SpO₂',
    short: 'SpO₂',
    description: 'Estimated blood-oxygen saturation during sleep.',
    unit: '%',
    color: '#0EA5E9',
    digits: 1,
    betterDirection: 'up',
    positiveIsGood: true,
    domain: [80, 100],
  },
  stress: {
    key: 'stress',
    group: 'Autonomic & HRV',
    label: 'Stress',
    short: 'Stress',
    description: 'Daily autonomic stress load estimate.',
    unit: '',
    color: '#E879F9',
    digits: 0,
    betterDirection: 'down',
    positiveIsGood: false,
    domain: [0, 100],
  },

  /* ------------------------ Sleep & Circadian ----------------------- */
  tst_min: {
    key: 'tst_min',
    group: 'Sleep & Circadian',
    label: 'Sleep (TST)',
    short: 'Sleep',
    description: 'Total time asleep each night, shown in hours.',
    unit: 'h',
    color: '#A78BFA',
    digits: 1,
    betterDirection: 'up',
    positiveIsGood: true,
    display: minToHours,
    displayUnit: 'h',
  },
  efficiency: {
    key: 'efficiency',
    group: 'Sleep & Circadian',
    label: 'Efficiency',
    short: 'Efficiency',
    description: 'Share of time in bed actually spent asleep.',
    unit: '%',
    color: '#A78BFA',
    digits: 0,
    betterDirection: 'up',
    positiveIsGood: true,
    domain: [0, 100],
  },
  rem_min: {
    key: 'rem_min',
    group: 'Sleep & Circadian',
    label: 'REM Sleep',
    short: 'REM',
    description: 'REM sleep duration (wearable stage estimate).',
    unit: 'h',
    color: '#818CF8',
    digits: 1,
    betterDirection: 'neutral',
    positiveIsGood: true,
    display: minToHours,
    displayUnit: 'h',
  },
  deep_min: {
    key: 'deep_min',
    group: 'Sleep & Circadian',
    label: 'Deep Sleep',
    short: 'Deep',
    description: 'Slow-wave sleep duration (wearable stage estimate).',
    unit: 'h',
    color: '#6366F1',
    digits: 1,
    betterDirection: 'neutral',
    positiveIsGood: true,
    display: minToHours,
    displayUnit: 'h',
  },
  light_min: {
    key: 'light_min',
    group: 'Sleep & Circadian',
    label: 'Light Sleep',
    short: 'Light',
    description: 'Light sleep duration (wearable stage estimate).',
    unit: 'h',
    color: '#38BDF8',
    digits: 1,
    betterDirection: 'neutral',
    positiveIsGood: true,
    display: minToHours,
    displayUnit: 'h',
  },
  sleep_need_min: {
    key: 'sleep_need_min',
    group: 'Sleep & Circadian',
    label: 'Sleep Need',
    short: 'Need',
    description: 'Personal nightly sleep need estimate.',
    unit: 'h',
    color: '#C4B5FD',
    digits: 1,
    betterDirection: 'neutral',
    positiveIsGood: true,
    display: minToHours,
    displayUnit: 'h',
  },
  sleep_onset_sec: {
    key: 'sleep_onset_sec',
    group: 'Sleep & Circadian',
    label: 'Sleep Onset',
    short: 'Onset',
    description: 'Local clock time you fell asleep.',
    unit: '',
    color: '#C084FC',
    digits: 0,
    betterDirection: 'neutral',
    positiveIsGood: true,
    format: 'clock',
  },
  sleep_offset_sec: {
    key: 'sleep_offset_sec',
    group: 'Sleep & Circadian',
    label: 'Wake Time',
    short: 'Wake',
    description: 'Local clock time you woke up.',
    unit: '',
    color: '#F0ABFC',
    digits: 0,
    betterDirection: 'neutral',
    positiveIsGood: true,
    format: 'clock',
  },
  midsleep_sec: {
    key: 'midsleep_sec',
    group: 'Sleep & Circadian',
    label: 'Midsleep',
    short: 'Midsleep',
    description: 'Midpoint between sleep onset and wake — the body-clock anchor.',
    unit: '',
    color: '#A855F7',
    digits: 0,
    betterDirection: 'neutral',
    positiveIsGood: true,
    format: 'clock',
  },
  awakenings: {
    key: 'awakenings',
    group: 'Sleep & Circadian',
    label: 'Awakenings',
    short: 'Awakenings',
    description: 'Number of wake bouts during the night.',
    unit: '',
    color: '#F43F5E',
    digits: 0,
    betterDirection: 'down',
    positiveIsGood: false,
  },

  /* -------------------------- Load & Fitness ------------------------ */
  strain: {
    key: 'strain',
    group: 'Load & Fitness',
    label: 'Strain',
    short: 'Strain',
    description: 'Cardiovascular load accumulated across the day or workout.',
    unit: '',
    color: '#F97316',
    digits: 1,
    betterDirection: 'neutral',
    positiveIsGood: true,
  },
  trimp: {
    key: 'trimp',
    group: 'Load & Fitness',
    label: 'TRIMP',
    short: 'TRIMP',
    description: 'Training impulse — heart-rate-weighted training load.',
    unit: '',
    color: '#FB923C',
    digits: 1,
    betterDirection: 'neutral',
    positiveIsGood: true,
  },
  calories_total: {
    key: 'calories_total',
    group: 'Load & Fitness',
    label: 'Calories',
    short: 'Calories',
    description: 'Total daily energy expenditure estimate.',
    unit: 'kcal',
    color: '#F59E0B',
    digits: 0,
    betterDirection: 'up',
    positiveIsGood: true,
  },
  steps: {
    key: 'steps',
    group: 'Load & Fitness',
    label: 'Steps',
    short: 'Steps',
    description: 'Daily step count from movement telemetry.',
    unit: 'steps',
    color: '#84CC16',
    digits: 0,
    betterDirection: 'up',
    positiveIsGood: true,
  },
  active_min: {
    key: 'active_min',
    group: 'Load & Fitness',
    label: 'Active Minutes',
    short: 'Active',
    description: 'Minutes spent in moderate or higher activity.',
    unit: 'min',
    color: '#22C55E',
    digits: 0,
    betterDirection: 'up',
    positiveIsGood: true,
  },

  /* --------------------- Native Gen5 Telemetry ---------------------- */
  dip_pct: {
    key: 'dip_pct',
    group: 'Native Gen5 Telemetry',
    label: 'Nocturnal Dip',
    short: 'Dip %',
    description: 'Overnight heart-rate dip percentage — native Gen5-only metric.',
    unit: '%',
    color: '#10B981',
    digits: 1,
    betterDirection: 'up',
    positiveIsGood: true,
    nativeOnly: true,
  },
  prsa_dc: {
    key: 'prsa_dc',
    group: 'Native Gen5 Telemetry',
    label: 'PRSA-DC',
    short: 'PRSA-DC',
    description: 'Phase-rectified signal averaging deceleration capacity — native only.',
    unit: 'ms',
    color: '#14B8A6',
    digits: 1,
    betterDirection: 'up',
    positiveIsGood: true,
    nativeOnly: true,
  },
  skin_temp_z: {
    key: 'skin_temp_z',
    group: 'Native Gen5 Telemetry',
    label: 'Skin Temp Z',
    short: 'Temp Z',
    description: 'Standardized overnight skin-temperature deviation — native only.',
    unit: 'z',
    color: '#F472B6',
    digits: 2,
    betterDirection: 'neutral',
    positiveIsGood: false,
    nativeOnly: true,
  },
  skin_temp_adc: {
    key: 'skin_temp_adc',
    group: 'Native Gen5 Telemetry',
    label: 'Skin Temp ADC',
    short: 'Temp ADC',
    description: 'Raw optical skin-temperature sensor reading — native only.',
    unit: 'adc',
    color: '#FB7185',
    digits: 0,
    betterDirection: 'neutral',
    positiveIsGood: false,
    nativeOnly: true,
  },
  worn_min: {
    key: 'worn_min',
    group: 'Native Gen5 Telemetry',
    label: 'Worn Time',
    short: 'Worn',
    description: 'Minutes the band was worn — native Gen5-only coverage signal.',
    unit: 'min',
    color: '#2DD4BF',
    digits: 0,
    betterDirection: 'up',
    positiveIsGood: true,
    nativeOnly: true,
  },
};

export const TREND_METRICS: MetricKey[] = Object.keys(METRICS) as MetricKey[];

export const METRIC_GROUP_ORDER: MetricGroup[] = [
  'Autonomic & HRV',
  'Sleep & Circadian',
  'Load & Fitness',
  'Native Gen5 Telemetry',
];

export const METRIC_GROUPS: { id: MetricGroup; keys: MetricKey[] }[] = METRIC_GROUP_ORDER.map((id) => ({
  id,
  keys: TREND_METRICS.filter((key) => METRICS[key].group === id),
}));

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
