import { z } from 'zod';

export const DEFAULT_COMPANY_TIMEZONE = 'Asia/Kolkata' as const;

export const USER_TIME_FORMATS = ['24h', '12h'] as const;
export type UserTimeFormat = (typeof USER_TIME_FORMATS)[number];

const IANA_TIMEZONE_PATTERN = /^(?:UTC|[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+)+)$/;
const ISO_OFFSET_OR_Z_SUFFIX = /(?:Z|[+-]\d{2}:\d{2})$/i;
const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const TIME_HHMM_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;

/**
 * Validates that a string is a recognized IANA timezone identifier (e.g. `Asia/Kolkata`,
 * `Europe/London`, `America/New_York`, `UTC`) and not a bare numeric offset or abbreviation.
 */
export function isValidIanaTimeZone(value: string): boolean {
  const trimmed = value.trim();
  if (!IANA_TIMEZONE_PATTERN.test(trimmed)) {
    return false;
  }
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: trimmed });
    return true;
  } catch {
    return false;
  }
}

export const ianaTimeZoneSchema = z
  .string()
  .trim()
  .min(1, { message: 'Timezone is required' })
  .max(100, { message: 'Timezone identifier is too long' })
  .refine(isValidIanaTimeZone, {
    message: 'Must be a valid IANA timezone identifier (e.g. Asia/Kolkata, Europe/London, UTC)',
  });

export const userTimeFormatSchema = z.enum(USER_TIME_FORMATS);

/**
 * Strict ISO-8601 timestamp validator requiring an explicit UTC suffix (`Z`)
 * or numeric UTC offset (`+05:30`, `-04:00`). Rejects ambiguous timezone-free strings.
 */
export const utcTimestampStringSchema = z
  .string()
  .trim()
  .refine((val) => ISO_OFFSET_OR_Z_SUFFIX.test(val), {
    message: 'Timestamp must include an explicit timezone offset (e.g. +05:30) or Z',
  })
  .pipe(
    z.string().datetime({
      offset: true,
      message: 'Timestamp must be a valid ISO-8601 datetime with timezone',
    }),
  );

export const utcTimestampSchema = utcTimestampStringSchema.transform((val) => new Date(val));

export function parseExplicitIsoTimestamp(value: string): Date {
  const parsed = utcTimestampSchema.safeParse(value);
  if (!parsed.success) {
    throw new Error(
      parsed.error.issues[0]?.message ??
        'Invalid ISO-8601 timestamp: explicit timezone offset or Z is required.',
    );
  }
  return parsed.data;
}

export function formatUtcIsoTimestamp(date: Date): string {
  return date.toISOString();
}

export function resolveEffectiveTimeZone(
  userTimezone?: string | null,
  companyTimezone?: string | null,
): string {
  if (userTimezone && isValidIanaTimeZone(userTimezone)) {
    return userTimezone;
  }
  if (companyTimezone && isValidIanaTimeZone(companyTimezone)) {
    return companyTimezone;
  }
  return DEFAULT_COMPANY_TIMEZONE;
}

export function getDateKeyInTimeZone(timeZone: string, now: Date = new Date()): string {
  const effectiveZone = isValidIanaTimeZone(timeZone) ? timeZone : DEFAULT_COMPANY_TIMEZONE;
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: effectiveZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

function getTimeZoneOffsetMs(timeZone: string, utcMs: number): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(utcMs));

  const getNum = (type: Intl.DateTimeFormatPartTypes): number => {
    const raw = parts.find((p) => p.type === type)?.value ?? '0';
    return Number(raw);
  };

  const hour = getNum('hour') % 24;
  const zonedAsUtc = Date.UTC(
    getNum('year'),
    getNum('month') - 1,
    getNum('day'),
    hour,
    getNum('minute'),
    getNum('second'),
    0,
  );
  const wholeSecUtc = Math.floor(utcMs / 1000) * 1000;
  return zonedAsUtc - wholeSecUtc;
}

/**
 * Resolves a wall-clock `YYYY-MM-DD` date + `HH:mm` time in an IANA timezone
 * into the corresponding UTC `Date` instant, honoring DST transitions.
 */
export function zonedWallTimeToUtc(
  dateStr: string,
  timeStr: string,
  timeZone: string,
  seconds = 0,
  ms = 0,
): Date {
  if (!DATE_ONLY_REGEX.test(dateStr)) {
    throw new Error(`Invalid YYYY-MM-DD date string: ${dateStr}`);
  }
  const timeMatch = TIME_HHMM_REGEX.exec(timeStr);
  if (!timeMatch) {
    throw new Error(`Invalid HH:mm time string: ${timeStr}`);
  }
  const [yStr, mStr, dStr] = dateStr.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const day = Number(dStr);
  const hour = Number(timeMatch[1]);
  const minute = Number(timeMatch[2]);

  const targetWallUtc = Date.UTC(year, month - 1, day, hour, minute, seconds, ms);
  const tz = isValidIanaTimeZone(timeZone) ? timeZone : DEFAULT_COMPANY_TIMEZONE;

  const offset1 = getTimeZoneOffsetMs(tz, targetWallUtc);
  const guess1 = targetWallUtc - offset1;
  const offset2 = getTimeZoneOffsetMs(tz, guess1);
  return new Date(targetWallUtc - offset2);
}

function addDaysToIsoDate(dateStr: string, offsetDays: number): string {
  const dt = new Date(`${dateStr}T00:00:00.000Z`);
  dt.setUTCDate(dt.getUTCDate() + offsetDays);
  return dt.toISOString().slice(0, 10);
}

/**
 * Converts inclusive YYYY-MM-DD filter bounds interpreted in `timeZone`
 * into exact UTC Date boundaries (`00:00:00.000` .. `23:59:59.999` local).
 */
export function resolveDayRangeInTimeZoneToUtc(
  fromDate: string | undefined,
  toDate: string | undefined,
  timeZone: string,
): { gte?: Date; lte?: Date } {
  const result: { gte?: Date; lte?: Date } = {};
  if (fromDate !== undefined) {
    result.gte = zonedWallTimeToUtc(fromDate, '00:00', timeZone, 0, 0);
  }
  if (toDate !== undefined) {
    result.lte = zonedWallTimeToUtc(toDate, '23:59', timeZone, 59, 999);
  }
  return result;
}

/**
 * Resolves a recurring local shift schedule (`scheduleDate` + local `startTime`..`endTime`)
 * inside `timeZone` into exact UTC instants (`startAtUtc`, `endAtUtc`), handling overnight
 * rollover and DST transitions accurately.
 */
export function resolveLocalScheduleOccurrenceToUtc(params: {
  scheduleDate: string;
  startTime: string;
  endTime: string;
  isOvernight: boolean;
  timeZone: string;
}): { startAtUtc: Date; endAtUtc: Date } {
  const startAtUtc = zonedWallTimeToUtc(params.scheduleDate, params.startTime, params.timeZone);
  const endDate = params.isOvernight
    ? addDaysToIsoDate(params.scheduleDate, 1)
    : params.scheduleDate;
  const endAtUtc = zonedWallTimeToUtc(endDate, params.endTime, params.timeZone);
  return { startAtUtc, endAtUtc };
}
