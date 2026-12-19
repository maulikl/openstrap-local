import { describe, expect, it } from 'vitest';
import { METRICS, TREND_METRICS, metricDisplayValue, metricColor, readinessZone } from './metrics';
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
