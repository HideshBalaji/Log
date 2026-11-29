// Date helpers. A journal "day" is a YYYY-MM-DD string in the writer's own timezone.
import type { Clock, Day } from './types.ts';

const formatters = new Map<string, Intl.DateTimeFormat>();

function zonedParts(date: Date, timeZone: string): Record<string, string> {
  let fmt = formatters.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    formatters.set(timeZone, fmt);
  }
  const parts: Record<string, string> = {};
  for (const { type, value } of fmt.formatToParts(date)) parts[type] = value;
  return parts;
}

export function isValidTimeZone(timeZone: unknown): timeZone is string {
  if (!timeZone || typeof timeZone !== 'string') return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** All IANA timezone names this runtime knows, plus UTC. */
export function allTimeZones(): string[] {
  const zones = Intl.supportedValuesOf('timeZone');
  return zones.includes('UTC') ? zones : ['UTC', ...zones];
}

/** The calendar day (YYYY-MM-DD) that `date` falls on in `timeZone`. */
export function localDay(date: Date, timeZone: string): Day {
  const p = zonedParts(date, timeZone);
  return `${p.year}-${p.month}-${p.day}`;
}

/** The wall-clock time (HH:MM, 24h) of `date` in `timeZone`. */
export function localTime(date: Date, timeZone: string): Clock {
  const p = zonedParts(date, timeZone);
  return `${p.hour}:${p.minute}`;
}

function dayToDate(day: Day): Date {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d));
}

export function isValidDay(day: unknown): day is Day {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

/** Move a YYYY-MM-DD day by `n` days (negative goes back). */
export function shiftDay(day: Day, n: number): Day {
  const t = dayToDate(day);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}

/**
 * Turn user input into a day. Accepts "today", "yesterday", "-3" (three days ago),
 * "YYYY-MM-DD" and "YYYY/MM/DD". Returns null when it can't make sense of it.
 */
export function parseDayInput(input: string | null | undefined, today: Day): Day | null {
  const s = (input ?? '').trim().toLowerCase();
  if (s === '' || s === 'today') return today;
  if (s === 'yesterday') return shiftDay(today, -1);
  const ago = s.match(/^-(\d{1,4})$/);
  if (ago) return shiftDay(today, -Number(ago[1]));
  const normalized = s.replaceAll('/', '-');
  return isValidDay(normalized) ? normalized : null;
}

/** Parse "21:30", "9:30", "9pm" or "9:30 pm" into "HH:MM". Returns null if invalid. */
export function parseClock(input: string | null | undefined): Clock | null {
  const s = (input ?? '').trim().toLowerCase();
  const m = s.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/);
  if (!m) return null;
  let hour = Number(m[1]);
  const minute = m[2] === undefined ? 0 : Number(m[2]);
  const meridiem = m[3];
  if (minute > 59) return null;
  if (meridiem) {
    if (hour < 1 || hour > 12) return null;
    if (meridiem === 'am' && hour === 12) hour = 0;
    if (meridiem === 'pm' && hour !== 12) hour += 12;
  } else if (hour > 23) {
    return null;
  }
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

const longDay = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'UTC',
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});

const shortDay = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' });

/** "Sunday, 29 November 2026" for "2026-11-29". */
export function formatDay(day: Day): string {
  return longDay.format(dayToDate(day));
}

/** "29 Nov" for "2026-11-29". */
export function formatShortDay(day: Day): string {
  return shortDay.format(dayToDate(day));
}

/** 0 for Sunday through 6 for Saturday. */
export function weekday(day: Day): number {
  return dayToDate(day).getUTCDay();
}
