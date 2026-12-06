import type { Prisma } from '../../generated/prisma/client.js';
import type { ListShiftDefinitionsQuery } from './shifts.schemas.js';
import type {
  ShiftDefinitionDto,
  ShiftScheduleDto,
  ShiftScheduleSource,
  ShiftScheduleStatus,
  ShiftWeeklyTemplateSlotDto,
} from './shifts.types.js';

export const shiftDefinitionSelect = {
  id: true,
  companyId: true,
  shiftCode: true,
  shiftName: true,
  startTime: true,
  endTime: true,
  isOvernight: true,
  durationMinutes: true,
  colorHex: true,
  description: true,
  isActive: true,
  createdById: true,
  updatedById: true,
  createdAt: true,
  updatedAt: true,
} as const;

export const shiftScheduleSelect = {
  id: true,
  companyId: true,
  scheduleDate: true,
  shiftDefinitionId: true,
  shiftCodeSnapshot: true,
  shiftNameSnapshot: true,
  startTimeSnapshot: true,
  endTimeSnapshot: true,
  isOvernightSnapshot: true,
  durationMinutesSnapshot: true,
  colorHexSnapshot: true,
  sourceType: true,
  isOverride: true,
  status: true,
  notes: true,
  createdAt: true,
  updatedAt: true,
} as const;

export const shiftTemplateSlotSelect = {
  id: true,
  companyId: true,
  templateName: true,
  dayOfWeek: true,
  shiftDefinitionId: true,
  isWorkingDay: true,
  updatedAt: true,
  shiftDefinition: {
    select: {
      shiftCode: true,
      shiftName: true,
      startTime: true,
      endTime: true,
      isOvernight: true,
      durationMinutes: true,
      colorHex: true,
    },
  },
} as const;

type RawShiftDef = Prisma.ShiftDefinitionGetPayload<{ select: typeof shiftDefinitionSelect }>;
type RawShiftSchedule = Prisma.ShiftScheduleGetPayload<{ select: typeof shiftScheduleSelect }>;
type RawTemplateSlot = Prisma.ShiftWeeklyTemplateSlotGetPayload<{
  select: typeof shiftTemplateSlotSelect;
}>;

export function toIsoDateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function serializeShiftDefinition(row: RawShiftDef): ShiftDefinitionDto {
  return {
    id: row.id,
    companyId: row.companyId,
    shiftCode: row.shiftCode,
    shiftName: row.shiftName,
    startTime: row.startTime,
    endTime: row.endTime,
    isOvernight: row.isOvernight,
    durationMinutes: row.durationMinutes,
    colorHex: row.colorHex,
    description: row.description,
    isActive: row.isActive,
    createdById: row.createdById,
    updatedById: row.updatedById,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function serializeShiftSchedule(row: RawShiftSchedule): ShiftScheduleDto {
  if (
    !row.shiftDefinitionId ||
    !row.shiftCodeSnapshot ||
    !row.shiftNameSnapshot ||
    !row.startTimeSnapshot ||
    !row.endTimeSnapshot ||
    row.durationMinutesSnapshot === null ||
    !row.colorHexSnapshot
  ) {
    throw new Error(`ShiftSchedule row ${row.id} (${row.status}) is missing shift snapshot data.`);
  }
  return {
    id: row.id,
    companyId: row.companyId,
    scheduleDate: toIsoDateOnly(row.scheduleDate),
    shiftDefinitionId: row.shiftDefinitionId,
    shiftCode: row.shiftCodeSnapshot,
    shiftName: row.shiftNameSnapshot,
    startTime: row.startTimeSnapshot,
    endTime: row.endTimeSnapshot,
    isOvernight: row.isOvernightSnapshot,
    durationMinutes: row.durationMinutesSnapshot,
    colorHex: row.colorHexSnapshot,
    sourceType: row.sourceType as ShiftScheduleSource,
    isOverride: row.isOverride,
    status: row.status as ShiftScheduleStatus,
    notes: row.notes,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function serializeTemplateSlot(row: RawTemplateSlot): ShiftWeeklyTemplateSlotDto {
  return {
    id: row.id,
    companyId: row.companyId,
    templateName: row.templateName,
    dayOfWeek: row.dayOfWeek,
    shiftDefinitionId: row.shiftDefinitionId,
    shiftCode: row.shiftDefinition.shiftCode,
    shiftName: row.shiftDefinition.shiftName,
    startTime: row.shiftDefinition.startTime,
    endTime: row.shiftDefinition.endTime,
    isOvernight: row.shiftDefinition.isOvernight,
    durationMinutes: row.shiftDefinition.durationMinutes,
    colorHex: row.shiftDefinition.colorHex,
    isWorkingDay: row.isWorkingDay,
    updatedAt: row.updatedAt,
  };
}

export async function createShiftDefinitionInTx(
  tx: Prisma.TransactionClient,
  data: Prisma.ShiftDefinitionUncheckedCreateInput,
): Promise<ShiftDefinitionDto> {
  const row = await tx.shiftDefinition.create({
    data,
    select: shiftDefinitionSelect,
  });
  return serializeShiftDefinition(row);
}

export async function findShiftDefinitionByIdInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  id: string,
): Promise<ShiftDefinitionDto | null> {
  const row = await tx.shiftDefinition.findFirst({
    where: { id, companyId },
    select: shiftDefinitionSelect,
  });
  return row ? serializeShiftDefinition(row) : null;
}

export async function findShiftDefinitionsByIdsInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  ids: readonly string[],
): Promise<ShiftDefinitionDto[]> {
  if (ids.length === 0) return [];
  const rows = await tx.shiftDefinition.findMany({
    where: {
      companyId,
      id: { in: [...ids] },
    },
    select: shiftDefinitionSelect,
  });
  return rows.map(serializeShiftDefinition);
}

export async function listShiftDefinitionsInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  query: ListShiftDefinitionsQuery,
): Promise<ShiftDefinitionDto[]> {
  const where: Prisma.ShiftDefinitionWhereInput = {
    companyId,
    ...(query.activeOnly ? { isActive: true } : {}),
    ...(query.search
      ? {
          OR: [
            { shiftCode: { contains: query.search, mode: 'insensitive' } },
            { shiftName: { contains: query.search, mode: 'insensitive' } },
          ],
        }
      : {}),
  };

  const rows = await tx.shiftDefinition.findMany({
    where,
    orderBy: [{ isActive: 'desc' }, { startTime: 'asc' }, { shiftCode: 'asc' }],
    select: shiftDefinitionSelect,
  });
  return rows.map(serializeShiftDefinition);
}

export async function updateShiftDefinitionByIdInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  id: string,
  data: Prisma.ShiftDefinitionUncheckedUpdateManyInput,
): Promise<ShiftDefinitionDto | null> {
  const res = await tx.shiftDefinition.updateMany({
    where: { id, companyId },
    data,
  });
  if (res.count === 0) return null;
  return findShiftDefinitionByIdInTx(tx, companyId, id);
}

export async function listActiveTemplateSlotsInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  templateName: string,
): Promise<ShiftWeeklyTemplateSlotDto[]> {
  const rows = await tx.shiftWeeklyTemplateSlot.findMany({
    where: {
      companyId,
      templateName,
      isActive: true,
    },
    orderBy: [{ dayOfWeek: 'asc' }],
    select: shiftTemplateSlotSelect,
  });
  return rows
    .map(serializeTemplateSlot)
    .sort((a, b) => a.dayOfWeek - b.dayOfWeek || a.startTime.localeCompare(b.startTime));
}

export async function listScheduledShiftsInRangeInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  startDate: Date,
  endDate: Date,
): Promise<ShiftScheduleDto[]> {
  const rows = await tx.shiftSchedule.findMany({
    where: {
      companyId,
      status: 'SCHEDULED',
      scheduleDate: {
        gte: startDate,
        lte: endDate,
      },
    },
    orderBy: [{ scheduleDate: 'asc' }, { startTimeSnapshot: 'asc' }],
    select: shiftScheduleSelect,
  });
  return rows.map(serializeShiftSchedule);
}

export async function listExplicitUnscheduledOverrideDatesInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  startDate: Date,
  endDate: Date,
): Promise<Set<string>> {
  const rows = await tx.shiftSchedule.findMany({
    where: {
      companyId,
      status: 'UNSCHEDULED',
      isOverride: true,
      scheduleDate: {
        gte: startDate,
        lte: endDate,
      },
    },
    select: {
      scheduleDate: true,
    },
  });
  return new Set(rows.map((r) => toIsoDateOnly(r.scheduleDate)));
}
