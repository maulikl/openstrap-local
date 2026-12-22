import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DASH,
  fmtClockSec,
  fmtNumber,
  fmtRelative,
  fmtSigned,
  fmtSignedMin,
  fmtSleepHours,
  mean,
  parseDay,
} from './format';

describe('parseDay', () => {
  it('parses YYYY-MM-DD into a local-noon Date without timezone shifts', () => {
    const d = parseDay('2026-12-09');
    expect(d).not.toBeNull();
    expect(d!.getFullYear()).toBe(2026);
    expect(d!.getMonth()).toBe(11);
    expect(d!.getDate()).toBe(9);
    expect(d!.getHours()).toBe(12);
    expect(d!.getMinutes()).toBe(0);
  });

  it('returns null for empty or invalid values', () => {
    expect(parseDay(null)).toBeNull();
    expect(parseDay(undefined)).toBeNull();
    expect(parseDay('')).toBeNull();
    expect(parseDay('not-a-date')).toBeNull();
  });
});

describe('fmtNumber', () => {
  it('formats finite numbers with digits and thousands separators', () => {
    expect(fmtNumber(1234.5, 2)).toBe('1,234.50');
    expect(fmtNumber(72, 0)).toBe('72');
  });

  it('renders null/undefined/NaN as an em dash — never 0', () => {
    expect(fmtNumber(null)).toBe(DASH);
    expect(fmtNumber(undefined, 2)).toBe(DASH);
    expect(fmtNumber(Number.NaN)).toBe(DASH);
    expect(fmtNumber(Number.POSITIVE_INFINITY)).toBe(DASH);
  });
});

describe('fmtSigned', () => {
  it('adds + / − / ± signs and optional units', () => {
    expect(fmtSigned(1.25, 1)).toBe('+1.3');
    expect(fmtSigned(-1.25, 1, 'ms')).toBe('−1.3 ms');
    expect(fmtSigned(0, 1)).toBe('±0.0');
    expect(fmtSigned(null, 1)).toBe(DASH);
  });
});

describe('fmtSleepHours', () => {
  it('converts minutes to hours with one decimal', () => {
    expect(fmtSleepHours(420)).toBe('7.0h');
    expect(fmtSleepHours(450)).toBe('7.5h');
  });

  it('honours null as em dash', () => {
    expect(fmtSleepHours(null)).toBe(DASH);
    expect(fmtSleepHours(undefined)).toBe(DASH);
  });
});

describe('fmtRelative', () => {
  const NOW = new Date('2026-12-19T12:00:00.000Z');

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('formats minutes, hours and days relative to now', () => {
    expect(fmtRelative(new Date(NOW.getTime() - 20_000).toISOString())).toBe('just now');
    expect(fmtRelative(new Date(NOW.getTime() - 5 * 60_000).toISOString())).toBe('5m ago');
    expect(fmtRelative(new Date(NOW.getTime() - 3 * 3_600_000).toISOString())).toBe('3h ago');
    expect(fmtRelative(new Date(NOW.getTime() - 2 * 86_400_000).toISOString())).toBe('2d ago');
  });

  it('accepts numeric epoch ms and renders DASH for missing/invalid input', () => {
    expect(fmtRelative(NOW.getTime() - 10 * 60_000)).toBe('10m ago');
    expect(fmtRelative(null)).toBe(DASH);
    expect(fmtRelative('')).toBe(DASH);
    expect(fmtRelative('not-a-date')).toBe(DASH);
  });
});

describe('fmtClockSec', () => {
  it('formats local seconds-since-midnight as 12-hour clock times', () => {
    expect(fmtClockSec(0)).toBe('12:00 AM');
    expect(fmtClockSec(24300)).toBe('6:45 AM');
    expect(fmtClockSec(12 * 3600)).toBe('12:00 PM');
    expect(fmtClockSec(82800)).toBe('11:00 PM');
    expect(fmtClockSec(83700)).toBe('11:15 PM');
    expect(fmtClockSec(86399)).toBe('11:59 PM');
  });

  it('wraps negative / overflowing seconds and is null-safe', () => {
    expect(fmtClockSec(86400 + 24300)).toBe('6:45 AM');
    expect(fmtClockSec(-3600)).toBe('11:00 PM');
    expect(fmtClockSec(null)).toBe(DASH);
    expect(fmtClockSec(undefined)).toBe(DASH);
    expect(fmtClockSec(Number.NaN)).toBe(DASH);
  });
});

describe('fmtSignedMin', () => {
  it('formats signed minutes for social jetlag / sleep balance', () => {
    expect(fmtSignedMin(45)).toBe('+45 min');
    expect(fmtSignedMin(-30)).toBe('−30 min');
    expect(fmtSignedMin(0)).toBe('±0 min');
    expect(fmtSignedMin(90.5, 1)).toBe('+90.5 min');
    expect(fmtSignedMin(null)).toBe(DASH);
  });
});

describe('mean', () => {
  it('averages present numeric values while ignoring nulls', () => {
    expect(mean([2, null, 4])).toBe(3);
    expect(mean([0, -2, 4])).toBeCloseTo(2 / 3, 6);
  });

  it('returns null when nothing is present', () => {
    expect(mean([])).toBeNull();
    expect(mean([null, null])).toBeNull();
  });
});
