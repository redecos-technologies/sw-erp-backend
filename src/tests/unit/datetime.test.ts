import { describe, expect, it } from 'vitest';
import {
  DEFAULT_COMPANY_TIMEZONE,
  formatUtcIsoTimestamp,
  getDateKeyInTimeZone,
  ianaTimeZoneSchema,
  isValidIanaTimeZone,
  parseExplicitIsoTimestamp,
  resolveDayRangeInTimeZoneToUtc,
  resolveEffectiveTimeZone,
  resolveLocalScheduleOccurrenceToUtc,
  userTimeFormatSchema,
  utcTimestampSchema,
  utcTimestampStringSchema,
  zonedWallTimeToUtc,
} from '../../shared/utils/datetime.js';

describe('Global Timezone & UTC Timestamp Standard (Backend Unit)', () => {
  describe('UTC creation and ISO-8601 explicit offset normalization', () => {
    it('formats instants as canonical UTC ISO-8601 strings ending in Z', () => {
      const instant = new Date('2026-12-09T05:00:00.123Z');
      expect(formatUtcIsoTimestamp(instant)).toBe('2026-12-09T05:00:00.123Z');
    });

    it('normalizes explicit +05:30 and -04:00 offsets to exact UTC instants', () => {
      const istParsed = utcTimestampSchema.parse('2026-12-09T10:30:00+05:30');
      expect(istParsed.toISOString()).toBe('2026-12-09T05:00:00.000Z');

      const edtParsed = parseExplicitIsoTimestamp('2026-07-15T09:00:00-04:00');
      expect(edtParsed.toISOString()).toBe('2026-07-15T13:00:00.000Z');
      expect(istParsed.getTime()).toBe(Date.UTC(2026, 11, 9, 5, 0, 0, 0));
    });

    it('rejects timezone-free datetime strings and date-only strings for event timestamps', () => {
      const invalidInputs = [
        '2026-12-09T10:30:00',
        '2026-12-09T10:30:00.000',
        '2026-12-09 10:30:00',
        '2026-12-09',
        'not-a-timestamp',
        '',
      ];

      for (const bad of invalidInputs) {
        expect(utcTimestampStringSchema.safeParse(bad).success).toBe(false);
        expect(() => parseExplicitIsoTimestamp(bad)).toThrow();
      }
    });
  });

  describe('Company IANA timezone validation and user fallback', () => {
    it('accepts supported IANA identifiers including Asia/Kolkata, Asia/Dubai, Europe/London, America/New_York, UTC', () => {
      for (const tz of [
        'Asia/Kolkata',
        'Asia/Dubai',
        'Europe/London',
        'America/New_York',
        'Asia/Tokyo',
        'UTC',
      ]) {
        expect(isValidIanaTimeZone(tz)).toBe(true);
        expect(ianaTimeZoneSchema.safeParse(tz).success).toBe(true);
      }
    });

    it('rejects numeric offsets, abbreviations, and invalid IANA names', () => {
      for (const bad of ['+05:30', '-05:00', 'UTC+5:30', 'IST', 'EST', 'Mars/Olympus', '', '   ']) {
        expect(isValidIanaTimeZone(bad)).toBe(false);
        expect(ianaTimeZoneSchema.safeParse(bad).success).toBe(false);
      }
    });

    it('resolves user timezone -> company timezone -> Asia/Kolkata default fallback', () => {
      expect(resolveEffectiveTimeZone('America/New_York', 'Asia/Dubai')).toBe('America/New_York');
      expect(resolveEffectiveTimeZone(null, 'Asia/Dubai')).toBe('Asia/Dubai');
      expect(resolveEffectiveTimeZone(undefined, 'Europe/London')).toBe('Europe/London');
      expect(resolveEffectiveTimeZone(null, null)).toBe(DEFAULT_COMPANY_TIMEZONE);
      expect(resolveEffectiveTimeZone('Invalid/Zone', 'Invalid/Zone')).toBe('Asia/Kolkata');
    });

    it('validates user timeFormat options (24h | 12h)', () => {
      expect(userTimeFormatSchema.parse('24h')).toBe('24h');
      expect(userTimeFormatSchema.parse('12h')).toBe('12h');
      expect(userTimeFormatSchema.safeParse('military').success).toBe(false);
    });
  });

  describe('Calendar date resolution & local shift schedule UTC resolution (including DST)', () => {
    it('computes calendar YYYY-MM-DD in company timezone across UTC midnight boundary', () => {
      // 2026-12-08T19:00:00Z is already 2026-12-09 00:30 in Asia/Kolkata,
      // but still 2026-12-08 14:00 in America/New_York
      const instant = new Date('2026-12-08T19:00:00.000Z');
      expect(getDateKeyInTimeZone('Asia/Kolkata', instant)).toBe('2026-12-09');
      expect(getDateKeyInTimeZone('America/New_York', instant)).toBe('2026-12-08');
      expect(getDateKeyInTimeZone('UTC', instant)).toBe('2026-12-08');
    });

    it('resolves Asia/Kolkata full-day filter range cleanly in UTC', () => {
      const range = resolveDayRangeInTimeZoneToUtc('2026-12-09', '2026-12-09', 'Asia/Kolkata');
      expect(range.gte?.toISOString()).toBe('2026-12-08T18:30:00.000Z');
      expect(range.lte?.toISOString()).toBe('2026-12-09T18:29:59.999Z');
    });

    it('resolves regular and overnight shifts using company timezone', () => {
      // Asia/Kolkata Shift A: 06:00 - 14:00 IST on 2026-12-09
      const shiftA = resolveLocalScheduleOccurrenceToUtc({
        scheduleDate: '2026-12-09',
        startTime: '06:00',
        endTime: '14:00',
        isOvernight: false,
        timeZone: 'Asia/Kolkata',
      });
      expect(shiftA.startAtUtc.toISOString()).toBe('2026-12-09T00:30:00.000Z');
      expect(shiftA.endAtUtc.toISOString()).toBe('2026-12-09T08:30:00.000Z');

      // Overnight Shift C: 22:00 on 2026-12-09 -> 06:00 on 2026-12-10 IST
      const shiftC = resolveLocalScheduleOccurrenceToUtc({
        scheduleDate: '2026-12-09',
        startTime: '22:00',
        endTime: '06:00',
        isOvernight: true,
        timeZone: 'Asia/Kolkata',
      });
      expect(shiftC.startAtUtc.toISOString()).toBe('2026-12-09T16:30:00.000Z');
      expect(shiftC.endAtUtc.toISOString()).toBe('2026-12-10T00:30:00.000Z');
    });

    it('handles America/New_York Spring Forward & Fall Back DST transitions accurately', () => {
      // 2026-03-08: clocks spring forward 02:00 EST (-05:00) -> 03:00 EDT (-04:00)
      const springShift = resolveLocalScheduleOccurrenceToUtc({
        scheduleDate: '2026-03-08',
        startTime: '00:00',
        endTime: '06:00',
        isOvernight: false,
        timeZone: 'America/New_York',
      });
      expect(springShift.startAtUtc.toISOString()).toBe('2026-03-08T05:00:00.000Z');
      expect(springShift.endAtUtc.toISOString()).toBe('2026-03-08T10:00:00.000Z');
      // 5 actual elapsed hours for wall-clock 00:00..06:00 across spring-forward
      expect((springShift.endAtUtc.getTime() - springShift.startAtUtc.getTime()) / 3_600_000).toBe(5);

      // 2026-11-01: clocks fall back 02:00 EDT (-04:00) -> 01:00 EST (-05:00)
      const fallShift = resolveLocalScheduleOccurrenceToUtc({
        scheduleDate: '2026-11-01',
        startTime: '00:00',
        endTime: '06:00',
        isOvernight: false,
        timeZone: 'America/New_York',
      });
      expect(fallShift.startAtUtc.toISOString()).toBe('2026-11-01T04:00:00.000Z');
      expect(fallShift.endAtUtc.toISOString()).toBe('2026-11-01T11:00:00.000Z');
      // 7 actual elapsed hours for wall-clock 00:00..06:00 across fall-back
      expect((fallShift.endAtUtc.getTime() - fallShift.startAtUtc.getTime()) / 3_600_000).toBe(7);
    });

    it('handles Europe/London BST <-> GMT DST transitions accurately', () => {
      // 2026-03-29: London moves 01:00 GMT (+00:00) -> 02:00 BST (+01:00)
      expect(zonedWallTimeToUtc('2026-03-29', '00:30', 'Europe/London').toISOString()).toBe(
        '2026-03-29T00:30:00.000Z',
      );
      expect(zonedWallTimeToUtc('2026-03-29', '02:30', 'Europe/London').toISOString()).toBe(
        '2026-03-29T01:30:00.000Z',
      );

      // 2026-10-25: London moves 02:00 BST (+01:00) -> 01:00 GMT (+00:00); 00:30 is still BST (+01:00)
      expect(zonedWallTimeToUtc('2026-10-25', '00:30', 'Europe/London').toISOString()).toBe(
        '2026-10-24T23:30:00.000Z',
      );
      expect(zonedWallTimeToUtc('2026-10-25', '03:00', 'Europe/London').toISOString()).toBe(
        '2026-10-25T03:00:00.000Z',
      );
    });
  });
});
