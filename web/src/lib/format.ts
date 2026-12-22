/**
 * Formatting primitives. Two hard rules:
 *  1. `null` renders as an em dash — never as 0.
 *  2. Numbers use tabular figures at the call site (`.tnum`).
 */

export const DASH = '—';

export function fmtNumber(v: number | null | undefined, digits = 0): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return DASH;
  return v.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function fmtSigned(v: number | null | undefined, digits = 1, unit = ''): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return DASH;
  const abs = Math.abs(v).toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  const sign = v > 0 ? '+' : v < 0 ? '−' : '±';
  return `${sign}${abs}${unit ? ` ${unit}` : ''}`;
}

export function fmtPct(v: number | null | undefined, digits = 0): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return DASH;
  return `${fmtNumber(v, digits)}%`;
}

export function fmtBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return DASH;
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / 1024 ** i;
  const digits = value >= 100 || i === 0 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(digits)} ${units[i]}`;
}

export function fmtCount(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return DASH;
  return v.toLocaleString('en-US');
}

export function fmtDurationMin(min: number | null | undefined): string {
  if (min === null || min === undefined || !Number.isFinite(min)) return DASH;
  const rounded = Math.round(min);
  const h = Math.floor(rounded / 60);
  const m = rounded % 60;
  if (h <= 0) return `${m}m`;
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

export function fmtSleepHours(min: number | null | undefined): string {
  if (min === null || min === undefined || !Number.isFinite(min)) return DASH;
  const hours = min / 60;
  return `${hours.toFixed(1)}h`;
}

/** Parse a `YYYY-MM-DD` day id into a local-noon Date (avoids TZ day shifts). */
export function parseDay(date: string | null | undefined): Date | null {
  if (!date) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) {
    const d = new Date(date);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0, 0);
}

/** Epoch seconds at local noon for a day id — stable daily-chart x positions. */
export function dayToSec(date: string): number {
  const d = parseDay(date);
  return d ? Math.floor(d.getTime() / 1000) : 0;
}

export function dayToMs(date: string): number {
  const d = parseDay(date);
  return d ? d.getTime() : 0;
}

export function fmtDay(date: string | null | undefined, opts?: Intl.DateTimeFormatOptions): string {
  const d = parseDay(date);
  if (!d) return DASH;
  return d.toLocaleDateString('en-US', opts ?? { month: 'short', day: 'numeric' });
}

export function fmtDayLong(date: string | null | undefined): string {
  return fmtDay(date, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
}

export function fmtDayShort(date: string | null | undefined): string {
  return fmtDay(date, { weekday: 'short', month: 'short', day: 'numeric' });
}

export function fmtClock(tsMs: number | null | undefined): string {
  if (tsMs === null || tsMs === undefined || !Number.isFinite(tsMs)) return DASH;
  return new Date(tsMs).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
}

/**
 * Format local seconds-since-midnight (0..86399) as a 12-hour clock time,
 * e.g. 82800 -> "11:15 PM", 24300 -> "6:45 AM". Null-safe.
 */
export function fmtClockSec(sec: number | null | undefined): string {
  if (sec === null || sec === undefined || !Number.isFinite(sec)) return DASH;
  let s = Math.round(sec) % 86400;
  if (s < 0) s += 86400;
  const hours24 = Math.floor(s / 3600);
  const minutes = Math.floor((s % 3600) / 60);
  const suffix = hours24 >= 12 ? 'PM' : 'AM';
  const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
  return `${hours12}:${String(minutes).padStart(2, '0')} ${suffix}`;
}

/** Format a signed duration in minutes (social jetlag / sleep balance). */
export function fmtSignedMin(min: number | null | undefined, digits = 0): string {
  if (min === null || min === undefined || !Number.isFinite(min)) return DASH;
  const abs = Math.abs(min).toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  const sign = min > 0 ? '+' : min < 0 ? '−' : '±';
  return `${sign}${abs} min`;
}

/** Signed duration in human hours/minutes, e.g. -3947 -> "−65h 47m", +810 -> "+13h 30m". */
export function fmtSignedHoursMin(min: number | null | undefined): string {
  if (min === null || min === undefined || !Number.isFinite(min)) return DASH;
  const rounded = Math.round(min);
  if (rounded === 0) return '0m';
  const abs = Math.abs(rounded);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  const sign = rounded > 0 ? '+' : '−';
  const body = h > 0 ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m`;
  return `${sign}${body}`;
}

export function fmtDateTime(tsMs: number | null | undefined): string {
  if (tsMs === null || tsMs === undefined || !Number.isFinite(tsMs)) return DASH;
  return new Date(tsMs).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function fmtRelative(iso: string | number | null | undefined): string {
  if (iso === null || iso === undefined || iso === '') return DASH;
  const ms = typeof iso === 'number' ? iso : Date.parse(iso);
  if (!Number.isFinite(ms)) return DASH;
  const diff = Date.now() - ms;
  const abs = Math.abs(diff);
  const mins = Math.round(abs / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.round(hrs / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export function fmtSpan(hours: number | null | undefined): string {
  if (hours === null || hours === undefined || !Number.isFinite(hours)) return DASH;
  if (hours < 1) return `${Math.round(hours * 60)}m`;
  if (hours < 48) return `${hours.toFixed(1)}h`;
  return `${(hours / 24).toFixed(1)}d`;
}

export function titleCase(s: string | null | undefined): string {
  if (!s) return DASH;
  return s
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function prettyKey(key: string): string {
  return key
    .replace(/_/g, ' ')
    .replace(/\b(hr|hrv|rhr|rmssd|sdnn|spo2|tst|rem|pnn50|id)\b/gi, (m) => m.toUpperCase())
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

export function sum(values: (number | null)[]): number {
  return values.reduce<number>((acc, v) => (v !== null ? acc + v : acc), 0);
}

export function mean(values: (number | null)[]): number | null {
  const present = values.filter((v): v is number => v !== null && Number.isFinite(v));
  if (present.length === 0) return null;
  return present.reduce((a, b) => a + b, 0) / present.length;
}

export function percentOf(value: number | null | undefined, total: number | null | undefined): number | null {
  if (value === null || value === undefined || !total) return null;
  return (value / total) * 100;
}
