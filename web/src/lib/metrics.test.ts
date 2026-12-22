import { describe, expect, it } from 'vitest';
import {
  METRICS,
  METRIC_GROUPS,
  METRIC_GROUP_ORDER,
  TREND_METRICS,
  metricDisplayValue,
  metricColor,
  readinessZone,
} from './metrics';
import { dayValue, toFiniteNumber } from './types';

describe('metric display transforms', () => {
  it('converts sleep TST minutes into display hours once', () => {
    expect(METRICS.tst_min.display).toBeTypeOf('function');
    expect(metricDisplayValue('tst_min', 420)).toBe(7);
    expect(metricDisplayValue('tst_min', 450)).toBe(7.5);
    expect(METRICS.tst_min.displayUnit).toBe('h');
  });

  it('leaves untransformed metrics unchanged', () => {
    expect(metricDisplayValue('readiness', 72)).toBe(72);
    expect(metricDisplayValue('rmssd', 55.4)).toBe(55.4);
    expect(metricDisplayValue('rhr', null)).toBeNull();
    expect(metricDisplayValue('tst_min', null)).toBeNull();
  });

  it('exposes a complete trend metric catalog and colors', () => {
    for (const key of TREND_METRICS) {
      expect(METRICS[key]).toBeDefined();
      expect(metricColor(key)).toMatch(/^#[0-9A-F]{6}$/i);
    }
  });

  it('maps readiness zones with honest null handling', () => {
    expect(readinessZone(null)).toMatchObject({ tone: 'none', label: 'No reading' });
    expect(readinessZone(80)).toMatchObject({ tone: 'good', label: 'Primed' });
    expect(readinessZone(50)).toMatchObject({ tone: 'warn', label: 'Moderate' });
    expect(readinessZone(20)).toMatchObject({ tone: 'bad', label: 'Under-recovered' });
  });

  it('covers all 30 backend extended trend metrics across four domain groups', () => {
    expect(TREND_METRICS).toHaveLength(30);
    expect(new Set(TREND_METRICS).size).toBe(30);
    expect(METRIC_GROUP_ORDER).toEqual([
      'Autonomic & HRV',
      'Sleep & Circadian',
      'Load & Fitness',
      'Native Gen5 Telemetry',
    ]);
    const grouped = METRIC_GROUPS.flatMap((g) => g.keys);
    expect(grouped).toHaveLength(30);
    expect(new Set(grouped)).toEqual(new Set(TREND_METRICS));
    for (const key of TREND_METRICS) {
      const meta = METRICS[key];
      expect(meta.key).toBe(key);
      expect(meta.label.length).toBeGreaterThan(0);
      expect(meta.description.length).toBeGreaterThan(0);
      expect(['up', 'down', 'neutral']).toContain(meta.betterDirection);
      expect(meta.color).toMatch(/^#[0-9A-F]{6}$/i);
      expect(METRIC_GROUP_ORDER).toContain(meta.group);
    }
  });

  it('marks clock metrics and native-only telemetry honestly', () => {
    expect(METRICS.sleep_onset_sec.format).toBe('clock');
    expect(METRICS.sleep_offset_sec.format).toBe('clock');
    expect(METRICS.midsleep_sec.format).toBe('clock');
    expect(METRICS.dip_pct.nativeOnly).toBe(true);
    expect(METRICS.prsa_dc.nativeOnly).toBe(true);
    expect(METRICS.skin_temp_z.nativeOnly).toBe(true);
    expect(METRICS.readiness.nativeOnly).toBeUndefined();
    expect(METRICS.rem_min.display?.(120)).toBe(2);
  });
});

describe('dayValue', () => {
  it('reads nested metrics from a DaySummary', () => {
    const day = {
      date: '2026-12-09',
      source: 'band',
      metrics: { readiness: 74, tst_min: 420, spo2: null },
    };
    expect(dayValue(day, 'readiness')).toBe(74);
    expect(dayValue(day, 'tst_min')).toBe(420);
    expect(dayValue(day, 'spo2')).toBeNull();
    expect(dayValue(day, 'missing')).toBeNull();
  });

  it('falls back to flat day fields when metrics is not nested', () => {
    const flat = { date: '2026-12-09', readiness: 68, rmssd: 51.2 };
    expect(dayValue(flat, 'readiness')).toBe(68);
    expect(dayValue(flat, 'rmssd')).toBe(51.2);
  });

  it('never coerces missing/invalid values to zero', () => {
    expect(dayValue(null, 'readiness')).toBeNull();
    expect(dayValue(undefined, 'readiness')).toBeNull();
    expect(dayValue({ date: '2026-12-09', metrics: { readiness: Number.NaN } }, 'readiness')).toBeNull();
    expect(dayValue({ date: '2026-12-09', metrics: { readiness: '74' as unknown as number } }, 'readiness')).toBeNull();
    expect(toFiniteNumber(undefined)).toBeNull();
    expect(toFiniteNumber(0)).toBe(0);
    expect(toFiniteNumber(Number.POSITIVE_INFINITY)).toBeNull();
  });
});
