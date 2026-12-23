import { logger } from '../../config/logger.js';
import { getRequiredTenantContext } from '../../infrastructure/context/request-context.js';
import { isUniqueConstraintError } from '../../infrastructure/prisma/prisma-errors.js';
import { withTenantTransaction } from '../../infrastructure/prisma/tenant-transaction.js';
import { USER_ROLES, type UserRoleId } from '../../shared/constants/roles.js';
import { resolveLocalScheduleOccurrenceToUtc } from '../../shared/utils/datetime.js';
import { getCompanyTimeZoneInTx } from '../companies/companies.repository.js';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '../../shared/errors/index.js';
import {
  createShiftDefinitionInTx,
  findShiftDefinitionByIdInTx,
  findShiftDefinitionsByIdsInTx,
  listActiveTemplateSlotsInTx,
  listExplicitUnscheduledOverrideDatesInTx,
  listScheduledShiftsInRangeInTx,
  listShiftDefinitionsInTx,
  serializeShiftSchedule,
  shiftScheduleSelect,
  updateShiftDefinitionByIdInTx,
} from './shifts.repository.js';
import {
  computeShiftTiming,
  minutesToTime,
  timeToMinutes,
  type ApplyWeeklyTemplateInput,
  type AssignShiftScheduleInput,
  type CreateShiftDefinitionInput,
  type GetWeeklyTemplateQuery,
  type ListShiftDefinitionsQuery,
  type ListShiftSchedulesQuery,
  type OverrideDateScheduleInput,
  type PutWeeklyTemplateInput,
  type ShiftTimelineQuery,
  type UpdateShiftDefinitionInput,
} from './shifts.schemas.js';
import {
  SHIFT_SCHEDULE_SOURCES,
  SHIFT_SCHEDULE_STATUS,
  type ShiftDefinitionDto,
  type ShiftScheduleDaySummaryDto,
  type ShiftScheduleDto,
  type ShiftScheduleRangeResult,
  type ShiftTimelineLegendItemDto,
  type ShiftTimelineResponseDto,
  type ShiftTimelineSegmentDto,
  type ShiftWeeklyTemplateDayDto,
} from './shifts.types.js';

const SHIFT_READ_ROLES: readonly UserRoleId[] = [USER_ROLES.OWNER, USER_ROLES.ADMIN];
const SHIFT_WRITE_ROLES: readonly UserRoleId[] = [USER_ROLES.ADMIN];

const MAX_SCHEDULE_RANGE_DAYS = 93;
const DAY_LABELS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;

function assertShiftReadRole(roleId: UserRoleId): void {
  if (!SHIFT_READ_ROLES.includes(roleId)) {
    throw new ForbiddenError('Only Owner and Admin can view shift definitions and schedules.');
  }
}

function assertShiftWriteRole(roleId: UserRoleId): void {
  if (!SHIFT_WRITE_ROLES.includes(roleId)) {
    throw new ForbiddenError('Only Admin can configure shift definitions and schedules.');
  }
}

function toUtcDate(dateStr: string): Date {
  return new Date(`${dateStr}T00:00:00.000Z`);
}

function addDaysUtc(dateStr: string, offsetDays: number): string {
  const date = toUtcDate(dateStr);
  date.setUTCDate(date.getUTCDate() + offsetDays);
  return date.toISOString().slice(0, 10);
}

function enumerateDatesInclusive(startDate: string, endDate: string): string[] {
  const dates: string[] = [];
  let cursor = startDate;
  while (cursor <= endDate) {
    dates.push(cursor);
    if (dates.length > MAX_SCHEDULE_RANGE_DAYS) {
      throw new BadRequestError(`Date range cannot exceed ${MAX_SCHEDULE_RANGE_DAYS} days.`);
    }
    cursor = addDaysUtc(cursor, 1);
  }
  return dates;
}

function dayEpochMinutes(dateStr: string): number {
  return Math.floor(toUtcDate(dateStr).getTime() / 60000);
}

interface ShiftInterval {
  label: string;
  absStart: number;
  absEnd: number;
  scheduleDate: string;
}

function toScheduleInterval(
  scheduleDate: string,
  shiftName: string,
  startTime: string,
  durationMinutes: number,
): ShiftInterval {
  const absStart = dayEpochMinutes(scheduleDate) + timeToMinutes(startTime);
  return {
    label: `${shiftName} (${scheduleDate} ${startTime})`,
    absStart,
    absEnd: absStart + durationMinutes,
    scheduleDate,
  };
}

function intervalsOverlap(a: ShiftInterval, b: ShiftInterval): boolean {
  return a.absStart < b.absEnd && b.absStart < a.absEnd;
}

/**
 * Validates candidate schedule intervals against both themselves and existing active intervals
 * across adjacent calendar days (so overnight shifts crossing midnight are caught accurately).
 */
function assertNoIntervalConflicts(
  candidates: readonly ShiftInterval[],
  existing: readonly ShiftInterval[],
): void {
  for (let i = 0; i < candidates.length; i += 1) {
    const a = candidates[i]!;
    for (let j = i + 1; j < candidates.length; j += 1) {
      const b = candidates[j]!;
      if (intervalsOverlap(a, b)) {
        throw new ConflictError(`Overlapping shift timing detected: ${a.label} overlaps with ${b.label}.`);
      }
    }
    for (const ex of existing) {
      if (intervalsOverlap(a, ex)) {
        throw new ConflictError(`Shift schedule conflict: ${a.label} overlaps with existing ${ex.label}.`);
      }
    }
  }
}

function mapShiftConflictError(error: unknown): never {
  if (
    isUniqueConstraintError(error, 'shift_code') ||
    isUniqueConstraintError(error, 'uq_shift_definitions_company_code')
  ) {
    throw new ConflictError('A shift with this shiftCode already exists in your company.');
  }
  if (isUniqueConstraintError(error)) {
    throw new ConflictError('Shift operation violates a uniqueness constraint.');
  }
  throw error;
}

export async function createShiftDefinition(
  input: CreateShiftDefinitionInput,
): Promise<ShiftDefinitionDto> {
  const actor = getRequiredTenantContext();
  assertShiftWriteRole(actor.roleId);

  const timing = computeShiftTiming(input.startTime, input.endTime);

  try {
    const created = await withTenantTransaction((tx) =>
      createShiftDefinitionInTx(tx, {
        companyId: actor.companyId,
        shiftCode: input.shiftCode,
        shiftName: input.shiftName,
        startTime: input.startTime,
        endTime: input.endTime,
        isOvernight: timing.isOvernight,
        durationMinutes: timing.durationMinutes,
        colorHex: input.colorHex,
        description: input.description ?? null,
        isActive: true,
        createdById: actor.userId,
        updatedById: actor.userId,
      }),
    );

    logger.info(
      { companyId: actor.companyId, shiftId: created.id, shiftCode: created.shiftCode, actorUserId: actor.userId },
      'Shift definition created',
    );
    return created;
  } catch (error) {
    mapShiftConflictError(error);
  }
}

export async function listShiftDefinitions(
  query: ListShiftDefinitionsQuery,
): Promise<ShiftDefinitionDto[]> {
  const actor = getRequiredTenantContext();
  assertShiftReadRole(actor.roleId);

  return withTenantTransaction((tx) => listShiftDefinitionsInTx(tx, actor.companyId, query));
}

export async function updateShiftDefinition(
  shiftId: string,
  input: UpdateShiftDefinitionInput,
): Promise<ShiftDefinitionDto> {
  const actor = getRequiredTenantContext();
  assertShiftWriteRole(actor.roleId);

  if (Object.keys(input).length === 0) {
    throw new BadRequestError('At least one shift definition field must be provided for update.');
  }

  const updated = await withTenantTransaction(async (tx) => {
    const existing = await findShiftDefinitionByIdInTx(tx, actor.companyId, shiftId);
    if (!existing) {
      throw new NotFoundError('Shift definition not found.');
    }

    const nextStart = input.startTime ?? existing.startTime;
    const nextEnd = input.endTime ?? existing.endTime;
    if (nextStart === nextEnd) {
      throw new BadRequestError('End time must differ from start time.');
    }
    const timing = computeShiftTiming(nextStart, nextEnd);

    const saved = await updateShiftDefinitionByIdInTx(tx, actor.companyId, shiftId, {
      ...(input.shiftName !== undefined ? { shiftName: input.shiftName } : {}),
      ...(input.startTime !== undefined ? { startTime: input.startTime } : {}),
      ...(input.endTime !== undefined ? { endTime: input.endTime } : {}),
      isOvernight: timing.isOvernight,
      durationMinutes: timing.durationMinutes,
      ...(input.colorHex !== undefined ? { colorHex: input.colorHex } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      updatedById: actor.userId,
    });

    if (!saved) {
      throw new NotFoundError('Shift definition not found.');
    }
    return saved;
  });

  logger.info(
    { companyId: actor.companyId, shiftId: updated.id, actorUserId: actor.userId },
    'Shift definition updated (historical schedules preserved via snapshots)',
  );
  return updated;
}

export async function getWeeklyTemplate(
  query: GetWeeklyTemplateQuery,
): Promise<ShiftWeeklyTemplateDayDto[]> {
  const actor = getRequiredTenantContext();
  assertShiftReadRole(actor.roleId);

  const slots = await withTenantTransaction((tx) =>
    listActiveTemplateSlotsInTx(tx, actor.companyId, query.templateName),
  );

  const days: ShiftWeeklyTemplateDayDto[] = [];
  for (let dayOfWeek = 0; dayOfWeek <= 6; dayOfWeek += 1) {
    const daySlots = slots.filter((s) => s.dayOfWeek === dayOfWeek);
    days.push({
      dayOfWeek,
      dayLabel: DAY_LABELS[dayOfWeek] ?? 'Day',
      isWeekend: dayOfWeek === 0 || dayOfWeek === 6,
      isWorkingDay: daySlots.some((s) => s.isWorkingDay),
      shifts: daySlots,
    });
  }
  return days;
}

export async function putWeeklyTemplate(
  input: PutWeeklyTemplateInput,
): Promise<ShiftWeeklyTemplateDayDto[]> {
  const actor = getRequiredTenantContext();
  assertShiftWriteRole(actor.roleId);

  await withTenantTransaction(async (tx) => {
    const uniqueShiftIds = Array.from(
      new Set(input.days.flatMap((d) => d.shiftDefinitionIds)),
    );
    const defs = await findShiftDefinitionsByIdsInTx(tx, actor.companyId, uniqueShiftIds);
    const defMap = new Map(defs.map((d) => [d.id, d]));

    for (const id of uniqueShiftIds) {
      const def = defMap.get(id);
      if (!def) {
        throw new NotFoundError(`Shift definition ${id} not found.`);
      }
      if (!def.isActive) {
        throw new ConflictError(`Cannot use inactive shift "${def.shiftName}" in a weekly template.`);
      }
    }

    // Validate overlaps across a 14-day cyclic projection (captures day 6 overnight spillover into day 0!)
    const dayMap = new Map<number, string[]>();
    const existingSlots = await listActiveTemplateSlotsInTx(tx, actor.companyId, input.templateName);
    for (let dow = 0; dow <= 6; dow += 1) {
      dayMap.set(
        dow,
        existingSlots.filter((s) => s.dayOfWeek === dow).map((s) => s.shiftDefinitionId),
      );
    }
    for (const d of input.days) {
      const uniqueForDay = Array.from(new Set(d.shiftDefinitionIds));
      if (uniqueForDay.length !== d.shiftDefinitionIds.length) {
        throw new ConflictError(`Duplicate shift selected on ${DAY_LABELS[d.dayOfWeek]}.`);
      }
      dayMap.set(d.dayOfWeek, uniqueForDay);
    }

    const projectedIntervals: ShiftInterval[] = [];
    const baseSunday = '2026-11-29'; // Sunday = dayOfWeek 0
    for (let offset = 0; offset < 14; offset += 1) {
      const dow = offset % 7;
      const dateStr = addDaysUtc(baseSunday, offset);
      const shiftIds = dayMap.get(dow) ?? [];
      for (const sid of shiftIds) {
        const def = defMap.get(sid) ?? (await findShiftDefinitionByIdInTx(tx, actor.companyId, sid));
        if (!def) continue;
        projectedIntervals.push(
          toScheduleInterval(
            dateStr,
            `${DAY_LABELS[dow]} ${def.shiftName}`,
            def.startTime,
            def.durationMinutes,
          ),
        );
      }
    }
    assertNoIntervalConflicts(projectedIntervals, []);

    const daysBeingUpdated = input.days.map((d) => d.dayOfWeek);
    await tx.shiftWeeklyTemplateSlot.updateMany({
      where: {
        companyId: actor.companyId,
        templateName: input.templateName,
        dayOfWeek: { in: daysBeingUpdated },
        isActive: true,
      },
      data: {
        isActive: false,
        updatedById: actor.userId,
      },
    });

    for (const dayInput of input.days) {
      for (const shiftId of dayInput.shiftDefinitionIds) {
        await tx.shiftWeeklyTemplateSlot.create({
          data: {
            companyId: actor.companyId,
            templateName: input.templateName,
            dayOfWeek: dayInput.dayOfWeek,
            shiftDefinitionId: shiftId,
            isWorkingDay: true,
            isActive: true,
            createdById: actor.userId,
            updatedById: actor.userId,
          },
        });
      }
    }
  });

  return getWeeklyTemplate({ templateName: input.templateName });
}

export async function applyWeeklyTemplate(
  input: ApplyWeeklyTemplateInput,
): Promise<ShiftScheduleRangeResult> {
  const actor = getRequiredTenantContext();
  assertShiftWriteRole(actor.roleId);

  const dates = enumerateDatesInclusive(input.startDate, input.endDate);

  await withTenantTransaction(async (tx) => {
    const slots = await listActiveTemplateSlotsInTx(tx, actor.companyId, input.templateName);
    if (slots.length === 0) {
      throw new BadRequestError(
        `Weekly template "${input.templateName}" has no configured shifts yet.`,
      );
    }

    const shiftIds = Array.from(new Set(slots.map((s) => s.shiftDefinitionId)));
    const defs = await findShiftDefinitionsByIdsInTx(tx, actor.companyId, shiftIds);
    const defMap = new Map(defs.map((d) => [d.id, d]));

    const queryStart = toUtcDate(addDaysUtc(input.startDate, -1));
    const queryEnd = toUtcDate(addDaysUtc(input.endDate, 1));
    const existingInRange = await listScheduledShiftsInRangeInTx(tx, actor.companyId, queryStart, queryEnd);
    const unscheduledOverrideDates = await listExplicitUnscheduledOverrideDatesInTx(
      tx,
      actor.companyId,
      queryStart,
      queryEnd,
    );

    const overriddenDates = new Set([
      ...existingInRange.filter((s) => s.isOverride).map((s) => s.scheduleDate),
      ...unscheduledOverrideDates,
    ]);
    const datesToReplace = dates.filter(
      (dateStr) => !(input.preserveOverrides && overriddenDates.has(dateStr)),
    );
    const replaceSet = new Set(datesToReplace);

    // Keep existing schedules outside replacement dates (plus boundary days -1 and +1)
    const survivingExisting = existingInRange
      .filter((s) => !replaceSet.has(s.scheduleDate))
      .map((s) => toScheduleInterval(s.scheduleDate, s.shiftName, s.startTime, s.durationMinutes));

    const candidates: Array<{
      dateStr: string;
      def: ShiftDefinitionDto;
      interval: ShiftInterval;
    }> = [];

    for (const dateStr of datesToReplace) {
      const dow = toUtcDate(dateStr).getUTCDay();
      const daySlots = slots.filter((s) => s.dayOfWeek === dow && s.isWorkingDay);
      for (const slot of daySlots) {
        const def = defMap.get(slot.shiftDefinitionId);
        if (!def || !def.isActive) continue;
        candidates.push({
          dateStr,
          def,
          interval: toScheduleInterval(dateStr, def.shiftName, def.startTime, def.durationMinutes),
        });
      }
    }

    assertNoIntervalConflicts(
      candidates.map((c) => c.interval),
      survivingExisting,
    );

    if (datesToReplace.length > 0) {
      await tx.shiftSchedule.updateMany({
        where: {
          companyId: actor.companyId,
          status: { in: [SHIFT_SCHEDULE_STATUS.SCHEDULED, SHIFT_SCHEDULE_STATUS.UNSCHEDULED] },
          scheduleDate: { in: datesToReplace.map(toUtcDate) },
        },
        data: {
          status: SHIFT_SCHEDULE_STATUS.CANCELLED,
          updatedById: actor.userId,
        },
      });
    }

    for (const item of candidates) {
      await tx.shiftSchedule.create({
        data: {
          companyId: actor.companyId,
          scheduleDate: toUtcDate(item.dateStr),
          shiftDefinitionId: item.def.id,
          shiftCodeSnapshot: item.def.shiftCode,
          shiftNameSnapshot: item.def.shiftName,
          startTimeSnapshot: item.def.startTime,
          endTimeSnapshot: item.def.endTime,
          isOvernightSnapshot: item.def.isOvernight,
          durationMinutesSnapshot: item.def.durationMinutes,
          colorHexSnapshot: item.def.colorHex,
          sourceType: SHIFT_SCHEDULE_SOURCES.WEEKLY_TEMPLATE,
          isOverride: false,
          status: SHIFT_SCHEDULE_STATUS.SCHEDULED,
          notes: `Applied template ${input.templateName}`,
          createdById: actor.userId,
          updatedById: actor.userId,
        },
      });
    }
  });

  return listShiftSchedules({ startDate: input.startDate, endDate: input.endDate });
}

export async function assignShiftSchedules(
  input: AssignShiftScheduleInput,
): Promise<ShiftScheduleRangeResult> {
  const actor = getRequiredTenantContext();
  assertShiftWriteRole(actor.roleId);

  const endDate = input.endDate ?? input.startDate;
  const dates = enumerateDatesInclusive(input.startDate, endDate);
  const uniqueShiftIds = Array.from(new Set(input.shiftDefinitionIds));
  if (uniqueShiftIds.length !== input.shiftDefinitionIds.length) {
    throw new ConflictError('Duplicate shiftDefinitionIds provided in assignment request.');
  }

  await withTenantTransaction(async (tx) => {
    const defs = await findShiftDefinitionsByIdsInTx(tx, actor.companyId, uniqueShiftIds);
    const defMap = new Map(defs.map((d) => [d.id, d]));

    for (const id of uniqueShiftIds) {
      const def = defMap.get(id);
      if (!def) throw new NotFoundError(`Shift definition ${id} not found.`);
      if (!def.isActive) {
        throw new ConflictError(`Cannot assign inactive shift "${def.shiftName}".`);
      }
    }

    const queryStart = toUtcDate(addDaysUtc(input.startDate, -1));
    const queryEnd = toUtcDate(addDaysUtc(endDate, 1));
    const existing = await listScheduledShiftsInRangeInTx(tx, actor.companyId, queryStart, queryEnd);

    const existingIntervals = existing.map((s) =>
      toScheduleInterval(s.scheduleDate, s.shiftName, s.startTime, s.durationMinutes),
    );

    const candidateItems: Array<{ dateStr: string; def: ShiftDefinitionDto; interval: ShiftInterval }> = [];
    for (const dateStr of dates) {
      for (const sid of uniqueShiftIds) {
        const def = defMap.get(sid)!;
        candidateItems.push({
          dateStr,
          def,
          interval: toScheduleInterval(dateStr, def.shiftName, def.startTime, def.durationMinutes),
        });
      }
    }

    assertNoIntervalConflicts(
      candidateItems.map((c) => c.interval),
      existingIntervals,
    );

    await tx.shiftSchedule.updateMany({
      where: {
        companyId: actor.companyId,
        status: SHIFT_SCHEDULE_STATUS.UNSCHEDULED,
        scheduleDate: { in: dates.map(toUtcDate) },
      },
      data: {
        status: SHIFT_SCHEDULE_STATUS.CANCELLED,
        updatedById: actor.userId,
      },
    });

    for (const item of candidateItems) {
      await tx.shiftSchedule.create({
        data: {
          companyId: actor.companyId,
          scheduleDate: toUtcDate(item.dateStr),
          shiftDefinitionId: item.def.id,
          shiftCodeSnapshot: item.def.shiftCode,
          shiftNameSnapshot: item.def.shiftName,
          startTimeSnapshot: item.def.startTime,
          endTimeSnapshot: item.def.endTime,
          isOvernightSnapshot: item.def.isOvernight,
          durationMinutesSnapshot: item.def.durationMinutes,
          colorHexSnapshot: item.def.colorHex,
          sourceType: SHIFT_SCHEDULE_SOURCES.MANUAL,
          isOverride: false,
          status: SHIFT_SCHEDULE_STATUS.SCHEDULED,
          notes: input.notes ?? null,
          createdById: actor.userId,
          updatedById: actor.userId,
        },
      });
    }
  });

  return listShiftSchedules({ startDate: input.startDate, endDate });
}

export async function overrideDateSchedule(
  input: OverrideDateScheduleInput,
): Promise<ShiftScheduleDaySummaryDto> {
  const actor = getRequiredTenantContext();
  assertShiftWriteRole(actor.roleId);

  const uniqueShiftIds = Array.from(new Set(input.shiftDefinitionIds));
  if (uniqueShiftIds.length !== input.shiftDefinitionIds.length) {
    throw new ConflictError('Duplicate shiftDefinitionIds provided for date override.');
  }

  await withTenantTransaction(async (tx) => {
    const defs = await findShiftDefinitionsByIdsInTx(tx, actor.companyId, uniqueShiftIds);
    const defMap = new Map(defs.map((d) => [d.id, d]));

    for (const id of uniqueShiftIds) {
      const def = defMap.get(id);
      if (!def) throw new NotFoundError(`Shift definition ${id} not found.`);
      if (!def.isActive) {
        throw new ConflictError(`Cannot assign inactive shift "${def.shiftName}".`);
      }
    }

    const prevDate = addDaysUtc(input.date, -1);
    const nextDate = addDaysUtc(input.date, 1);
    const adjacent = await listScheduledShiftsInRangeInTx(
      tx,
      actor.companyId,
      toUtcDate(prevDate),
      toUtcDate(nextDate),
    );
    const survivingAdjacentIntervals = adjacent
      .filter((s) => s.scheduleDate !== input.date)
      .map((s) => toScheduleInterval(s.scheduleDate, s.shiftName, s.startTime, s.durationMinutes));

    const candidates = uniqueShiftIds.map((sid) => {
      const def = defMap.get(sid)!;
      return {
        def,
        interval: toScheduleInterval(input.date, def.shiftName, def.startTime, def.durationMinutes),
      };
    });

    assertNoIntervalConflicts(
      candidates.map((c) => c.interval),
      survivingAdjacentIntervals,
    );

    await tx.shiftSchedule.updateMany({
      where: {
        companyId: actor.companyId,
        scheduleDate: toUtcDate(input.date),
        status: { in: [SHIFT_SCHEDULE_STATUS.SCHEDULED, SHIFT_SCHEDULE_STATUS.UNSCHEDULED] },
      },
      data: {
        status: SHIFT_SCHEDULE_STATUS.CANCELLED,
        updatedById: actor.userId,
      },
    });

    if (candidates.length === 0) {
      await tx.shiftSchedule.create({
        data: {
          companyId: actor.companyId,
          scheduleDate: toUtcDate(input.date),
          shiftDefinitionId: null,
          shiftCodeSnapshot: null,
          shiftNameSnapshot: null,
          startTimeSnapshot: null,
          endTimeSnapshot: null,
          isOvernightSnapshot: false,
          durationMinutesSnapshot: null,
          colorHexSnapshot: null,
          sourceType: SHIFT_SCHEDULE_SOURCES.OVERRIDE,
          isOverride: true,
          status: SHIFT_SCHEDULE_STATUS.UNSCHEDULED,
          notes: input.notes ?? null,
          createdById: actor.userId,
          updatedById: actor.userId,
        },
      });
    } else {
      for (const { def } of candidates) {
        await tx.shiftSchedule.create({
          data: {
            companyId: actor.companyId,
            scheduleDate: toUtcDate(input.date),
            shiftDefinitionId: def.id,
            shiftCodeSnapshot: def.shiftCode,
            shiftNameSnapshot: def.shiftName,
            startTimeSnapshot: def.startTime,
            endTimeSnapshot: def.endTime,
            isOvernightSnapshot: def.isOvernight,
            durationMinutesSnapshot: def.durationMinutes,
            colorHexSnapshot: def.colorHex,
            sourceType: SHIFT_SCHEDULE_SOURCES.OVERRIDE,
            isOverride: true,
            status: SHIFT_SCHEDULE_STATUS.SCHEDULED,
            notes: input.notes ?? null,
            createdById: actor.userId,
            updatedById: actor.userId,
          },
        });
      }
    }
  });

  const rangeRes = await listShiftSchedules({ startDate: input.date, endDate: input.date });
  return rangeRes.days[0]!;
}

export async function listShiftSchedules(
  query: ListShiftSchedulesQuery,
): Promise<ShiftScheduleRangeResult> {
  const actor = getRequiredTenantContext();
  assertShiftReadRole(actor.roleId);

  const dates = enumerateDatesInclusive(query.startDate, query.endDate);
  const { schedules, unscheduledOverrideDates } = await withTenantTransaction(async (tx) => {
    const startDate = toUtcDate(query.startDate);
    const endDate = toUtcDate(query.endDate);
    const [scheduledRows, unscheduledDates] = await Promise.all([
      listScheduledShiftsInRangeInTx(tx, actor.companyId, startDate, endDate),
      listExplicitUnscheduledOverrideDatesInTx(tx, actor.companyId, startDate, endDate),
    ]);
    return { schedules: scheduledRows, unscheduledOverrideDates: unscheduledDates };
  });

  const byDate = new Map<string, ShiftScheduleDto[]>();
  for (const s of schedules) {
    const arr = byDate.get(s.scheduleDate) ?? [];
    arr.push(s);
    byDate.set(s.scheduleDate, arr);
  }

  const days: ShiftScheduleDaySummaryDto[] = dates.map((dateStr) => {
    const dow = toUtcDate(dateStr).getUTCDay();
    const dayShifts = byDate.get(dateStr) ?? [];
    return {
      date: dateStr,
      dayOfWeek: dow,
      isWeekend: dow === 0 || dow === 6,
      hasOverride: dayShifts.some((s) => s.isOverride) || unscheduledOverrideDates.has(dateStr),
      isUnscheduled: dayShifts.length === 0,
      shifts: dayShifts,
    };
  });

  return {
    startDate: query.startDate,
    endDate: query.endDate,
    days,
    schedules,
  };
}

export async function getShiftTimelineForDate(
  query: ShiftTimelineQuery,
): Promise<ShiftTimelineResponseDto> {
  const actor = getRequiredTenantContext();
  assertShiftReadRole(actor.roleId);

  const prevDate = addDaysUtc(query.date, -1);

  const { rawRows, companyTimeZone } = await withTenantTransaction(async (tx) => {
    const [rows, tz] = await Promise.all([
      tx.shiftSchedule.findMany({
        where: {
          companyId: actor.companyId,
          status: SHIFT_SCHEDULE_STATUS.SCHEDULED,
          scheduleDate: {
            gte: toUtcDate(prevDate),
            lte: toUtcDate(query.date),
          },
        },
        orderBy: [{ scheduleDate: 'asc' }, { startTimeSnapshot: 'asc' }],
        select: shiftScheduleSelect,
      }),
      getCompanyTimeZoneInTx(tx, actor.companyId),
    ]);
    return { rawRows: rows, companyTimeZone: tz };
  });

  const schedules = rawRows.map(serializeShiftSchedule);
  const activeSegments: ShiftTimelineSegmentDto[] = [];
  const legendMap = new Map<string, ShiftTimelineLegendItemDto>();

  const registerLegend = (s: ShiftScheduleDto) => {
    if (!legendMap.has(s.shiftDefinitionId)) {
      legendMap.set(s.shiftDefinitionId, {
        shiftDefinitionId: s.shiftDefinitionId,
        shiftCode: s.shiftCode,
        shiftName: s.shiftName,
        startTime: s.startTime,
        endTime: s.endTime,
        isOvernight: s.isOvernight,
        colorHex: s.colorHex,
      });
    }
  };

  for (const s of schedules) {
    if (s.scheduleDate === prevDate && s.isOvernight) {
      const endMin = timeToMinutes(s.endTime);
      if (endMin > 0) {
        registerLegend(s);
        const occ = resolveLocalScheduleOccurrenceToUtc({
          scheduleDate: s.scheduleDate,
          startTime: s.startTime,
          endTime: s.endTime,
          isOvernight: s.isOvernight,
          timeZone: companyTimeZone,
        });
        activeSegments.push({
          id: `${s.id}-carry`,
          shiftDefinitionId: s.shiftDefinitionId,
          shiftCode: s.shiftCode,
          shiftName: s.shiftName,
          startTime: '00:00',
          endTime: s.endTime,
          startMinute: 0,
          endMinute: endMin,
          colorHex: s.colorHex,
          isOvernightCarryOver: true,
          isOvernight: true,
          isUnscheduled: false,
          sourceScheduleDate: s.scheduleDate,
          isOverride: s.isOverride,
          startAtUtc: occ.startAtUtc.toISOString(),
          endAtUtc: occ.endAtUtc.toISOString(),
        });
      }
    } else if (s.scheduleDate === query.date) {
      const startMin = timeToMinutes(s.startTime);
      const endMin = s.isOvernight ? 1440 : timeToMinutes(s.endTime);
      registerLegend(s);
      const occ = resolveLocalScheduleOccurrenceToUtc({
        scheduleDate: s.scheduleDate,
        startTime: s.startTime,
        endTime: s.endTime,
        isOvernight: s.isOvernight,
        timeZone: companyTimeZone,
      });
      activeSegments.push({
        id: s.id,
        shiftDefinitionId: s.shiftDefinitionId,
        shiftCode: s.shiftCode,
        shiftName: s.shiftName,
        startTime: s.startTime,
        endTime: s.isOvernight ? '24:00' : s.endTime,
        startMinute: startMin,
        endMinute: endMin,
        colorHex: s.colorHex,
        isOvernightCarryOver: false,
        isOvernight: s.isOvernight,
        isUnscheduled: false,
        sourceScheduleDate: s.scheduleDate,
        isOverride: s.isOverride,
        startAtUtc: occ.startAtUtc.toISOString(),
        endAtUtc: occ.endAtUtc.toISOString(),
      });
    }
  }

  activeSegments.sort((a, b) => a.startMinute - b.startMinute);

  // Partition [0, 1440) explicitly labeling any gap as Unscheduled
  const fullTimelineSegments: ShiftTimelineSegmentDto[] = [];
  let cursor = 0;
  let gapIndex = 0;

  for (const seg of activeSegments) {
    if (seg.startMinute > cursor) {
      gapIndex += 1;
      fullTimelineSegments.push({
        id: `unscheduled-${query.date}-${gapIndex}`,
        shiftDefinitionId: null,
        shiftCode: null,
        shiftName: 'Unscheduled',
        startTime: minutesToTime(cursor),
        endTime: minutesToTime(seg.startMinute),
        startMinute: cursor,
        endMinute: seg.startMinute,
        colorHex: null,
        isOvernightCarryOver: false,
        isOvernight: false,
        isUnscheduled: true,
        sourceScheduleDate: null,
        isOverride: false,
      });
    }
    fullTimelineSegments.push(seg);
    cursor = Math.max(cursor, seg.endMinute);
  }

  if (cursor < 1440) {
    gapIndex += 1;
    fullTimelineSegments.push({
      id: `unscheduled-${query.date}-${gapIndex}`,
      shiftDefinitionId: null,
      shiftCode: null,
      shiftName: 'Unscheduled',
      startTime: minutesToTime(cursor),
      endTime: '24:00',
      startMinute: cursor,
      endMinute: 1440,
      colorHex: null,
      isOvernightCarryOver: false,
      isOvernight: false,
      isUnscheduled: true,
      sourceScheduleDate: null,
      isOverride: false,
    });
  }

  return {
    date: query.date,
    companyTimezone: companyTimeZone,
    hasScheduledShifts: activeSegments.length > 0,
    shifts: schedules.filter((s) => s.scheduleDate === query.date),
    segments: fullTimelineSegments,
    legend: Array.from(legendMap.values()),
  };
}
