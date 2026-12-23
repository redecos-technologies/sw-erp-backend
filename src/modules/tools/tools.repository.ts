import { Prisma } from '../../generated/prisma/client.js';
import { resolveDayRangeInTimeZoneToUtc } from '../../shared/utils/datetime.js';
import { getCompanyTimeZoneInTx } from '../companies/companies.repository.js';
import {
  DEFAULT_LOW_LIFE_HOURS_THRESHOLD,
  type ListToolHistoryQuery,
  type ListToolsQuery,
} from './tools.schemas.js';
import type {
  ComputedLifeStatus,
  IsoGroup,
  ToolCoating,
  ToolCondition,
  ToolCoolant,
  ToolDto,
  ToolHistoryDto,
  ToolHistoryEventType,
  ToolListItemDto,
  ToolStatus,
  ToolSubType,
  ToolSubstrate,
} from './tools.types.js';

const TOOL_SEQUENCE_ENTITY = 'TOOL';

export const toolDetailSelect = {
  id: true,
  companyId: true,
  toolCode: true,
  toolName: true,
  serialNumber: true,
  subType: true,
  d1Mm: true,
  rMm: true,
  flutes: true,
  apMaxMm: true,
  lReachMm: true,
  d2ShankMm: true,
  oalMm: true,
  substrate: true,
  coating: true,
  helixDeg: true,
  coolant: true,
  isoGroups: true,
  remainingLifeHours: true,
  toolCondition: true,
  status: true,
  createdBy: true,
  updatedBy: true,
  notes: true,
  archivedAt: true,
  createdAt: true,
  updatedAt: true,
} as const;

export const toolListSelect = {
  id: true,
  toolCode: true,
  toolName: true,
  serialNumber: true,
  subType: true,
  d1Mm: true,
  rMm: true,
  flutes: true,
  apMaxMm: true,
  lReachMm: true,
  d2ShankMm: true,
  oalMm: true,
  substrate: true,
  coating: true,
  coolant: true,
  isoGroups: true,
  remainingLifeHours: true,
  toolCondition: true,
  status: true,
  createdAt: true,
} as const;

export const toolHistorySelect = {
  id: true,
  companyId: true,
  toolId: true,
  toolAllocationId: true,
  eventType: true,
  eventDate: true,
  actualUsageHours: true,
  remainingLifeBefore: true,
  remainingLifeAfter: true,
  employeeId: true,
  performedByEmployeeId: true,
  conditionBefore: true,
  conditionAfter: true,
  statusBefore: true,
  statusAfter: true,
  serviceProvider: true,
  cost: true,
  currencyCode: true,
  reference: true,
  sourceId: true,
  remarks: true,
  createdAt: true,
} as const;

type RawToolDetail = Prisma.ToolGetPayload<{ select: typeof toolDetailSelect }>;
type RawToolListItem = Prisma.ToolGetPayload<{ select: typeof toolListSelect }>;
type RawToolHistory = Prisma.ToolHistoryGetPayload<{ select: typeof toolHistorySelect }>;

export interface LockedToolRow {
  id: string;
  company_id: string;
  remaining_life_hours: string;
  tool_condition: string;
  status: string;
  archived_at: Date | null;
}

function serializeDecimal(value: Prisma.Decimal | null, scale: number): string | null {
  return value ? value.toFixed(scale) : null;
}

function serializeIsoGroups(value: Prisma.JsonValue | null): IsoGroup[] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  return value as IsoGroup[];
}

export function computeLifeStatus(
  remainingLifeHours: Prisma.Decimal,
  threshold = DEFAULT_LOW_LIFE_HOURS_THRESHOLD,
): ComputedLifeStatus {
  if (remainingLifeHours.lte(0)) {
    return 'EXHAUSTED';
  }
  if (remainingLifeHours.lte(new Prisma.Decimal(threshold))) {
    return 'LOW';
  }
  return 'HEALTHY';
}

export function serializeTool(
  row: RawToolDetail,
  lowLifeThreshold = DEFAULT_LOW_LIFE_HOURS_THRESHOLD,
): ToolDto {
  return {
    id: row.id,
    companyId: row.companyId,
    toolCode: row.toolCode,
    toolName: row.toolName,
    serialNumber: row.serialNumber,
    subType: row.subType as ToolSubType,
    d1Mm: serializeDecimal(row.d1Mm, 3),
    rMm: serializeDecimal(row.rMm, 3),
    flutes: row.flutes,
    apMaxMm: serializeDecimal(row.apMaxMm, 3),
    lReachMm: serializeDecimal(row.lReachMm, 3),
    d2ShankMm: serializeDecimal(row.d2ShankMm, 3),
    oalMm: serializeDecimal(row.oalMm, 3),
    substrate: (row.substrate as ToolSubstrate | null) ?? null,
    coating: (row.coating as ToolCoating | null) ?? null,
    helixDeg: serializeDecimal(row.helixDeg, 2),
    coolant: (row.coolant as ToolCoolant | null) ?? null,
    isoGroups: serializeIsoGroups(row.isoGroups),
    remainingLifeHours: row.remainingLifeHours.toFixed(2),
    lifeStatus: computeLifeStatus(row.remainingLifeHours, lowLifeThreshold),
    toolCondition: row.toolCondition as ToolCondition,
    status: row.status as ToolStatus,
    createdBy: row.createdBy,
    updatedBy: row.updatedBy,
    notes: row.notes,
    archivedAt: row.archivedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function serializeToolListItem(
  row: RawToolListItem,
  lowLifeThreshold = DEFAULT_LOW_LIFE_HOURS_THRESHOLD,
): ToolListItemDto {
  return {
    id: row.id,
    toolCode: row.toolCode,
    toolName: row.toolName,
    serialNumber: row.serialNumber,
    subType: row.subType as ToolSubType,
    d1Mm: serializeDecimal(row.d1Mm, 3),
    rMm: serializeDecimal(row.rMm, 3),
    flutes: row.flutes,
    apMaxMm: serializeDecimal(row.apMaxMm, 3),
    lReachMm: serializeDecimal(row.lReachMm, 3),
    d2ShankMm: serializeDecimal(row.d2ShankMm, 3),
    oalMm: serializeDecimal(row.oalMm, 3),
    substrate: (row.substrate as ToolSubstrate | null) ?? null,
    coating: (row.coating as ToolCoating | null) ?? null,
    coolant: (row.coolant as ToolCoolant | null) ?? null,
    isoGroups: serializeIsoGroups(row.isoGroups),
    remainingLifeHours: row.remainingLifeHours.toFixed(2),
    lifeStatus: computeLifeStatus(row.remainingLifeHours, lowLifeThreshold),
    toolCondition: row.toolCondition as ToolCondition,
    status: row.status as ToolStatus,
    createdAt: row.createdAt,
  };
}

export function serializeToolHistory(row: RawToolHistory): ToolHistoryDto {
  return {
    id: row.id,
    companyId: row.companyId,
    toolId: row.toolId,
    toolAllocationId: row.toolAllocationId,
    eventType: row.eventType as ToolHistoryEventType,
    eventDate: row.eventDate,
    actualUsageHours: serializeDecimal(row.actualUsageHours, 2),
    remainingLifeBefore: serializeDecimal(row.remainingLifeBefore, 2),
    remainingLifeAfter: serializeDecimal(row.remainingLifeAfter, 2),
    employeeId: row.employeeId,
    performedByEmployeeId: row.performedByEmployeeId,
    conditionBefore: (row.conditionBefore as ToolCondition | null) ?? null,
    conditionAfter: (row.conditionAfter as ToolCondition | null) ?? null,
    statusBefore: (row.statusBefore as ToolStatus | null) ?? null,
    statusAfter: (row.statusAfter as ToolStatus | null) ?? null,
    serviceProvider: row.serviceProvider,
    cost: serializeDecimal(row.cost, 2),
    currencyCode: row.currencyCode,
    reference: row.reference,
    sourceId: row.sourceId,
    remarks: row.remarks,
    createdAt: row.createdAt,
  };
}

export async function allocateNextToolCodeInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
): Promise<string> {
  const rows = await tx.$queryRaw<Array<{ last_value: bigint }>>`
    INSERT INTO public.company_sequences (company_id, entity_key, last_value, updated_at)
    VALUES (${companyId}::uuid, ${TOOL_SEQUENCE_ENTITY}, 1, NOW())
    ON CONFLICT (company_id, entity_key)
    DO UPDATE SET
      last_value = public.company_sequences.last_value + 1,
      updated_at = NOW()
    RETURNING last_value
  `;

  const nextValue = rows[0]?.last_value ?? 1n;
  return `TOOL-${String(nextValue).padStart(6, '0')}`;
}

export async function createToolInTx(
  tx: Prisma.TransactionClient,
  data: Prisma.ToolUncheckedCreateInput,
): Promise<ToolDto> {
  const created = await tx.tool.create({
    data,
    select: toolDetailSelect,
  });
  return serializeTool(created);
}

export async function findToolByIdInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  toolId: string,
): Promise<ToolDto | null> {
  const row = await tx.tool.findFirst({
    where: { id: toolId, companyId },
    select: toolDetailSelect,
  });
  return row ? serializeTool(row) : null;
}

export async function lockToolForUpdateInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  toolId: string,
): Promise<LockedToolRow | null> {
  const rows = await tx.$queryRaw<LockedToolRow[]>`
    SELECT
      id::text,
      company_id::text,
      remaining_life_hours::text,
      tool_condition,
      status,
      archived_at
    FROM public.tools
    WHERE id = ${toolId}::uuid
      AND company_id = ${companyId}::uuid
    FOR UPDATE
  `;

  return rows[0] ?? null;
}

export async function listToolsInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  query: ListToolsQuery,
): Promise<{ items: ToolListItemDto[]; totalItems: number }> {
  const threshold = query.lowLifeHoursThreshold;

  const archivedFilter =
    query.status === undefined && query.includeArchived !== true ? { archivedAt: null } : {};

  const statusFilter =
    query.status !== undefined && query.status !== 'ALL' ? { status: query.status } : {};

  let lifeFilter: Prisma.ToolWhereInput = {};
  if (query.lifeStatus === 'EXHAUSTED') {
    lifeFilter = { remainingLifeHours: { lte: new Prisma.Decimal(0) } };
  } else if (query.lifeStatus === 'LOW') {
    lifeFilter = {
      remainingLifeHours: {
        gt: new Prisma.Decimal(0),
        lte: new Prisma.Decimal(threshold),
      },
    };
  }

  const where: Prisma.ToolWhereInput = {
    companyId,
    ...archivedFilter,
    ...statusFilter,
    ...lifeFilter,
    ...(query.subType !== undefined ? { subType: query.subType } : {}),
    ...(query.toolCondition !== undefined ? { toolCondition: query.toolCondition } : {}),
    ...(query.substrate !== undefined ? { substrate: query.substrate } : {}),
    ...(query.coating !== undefined ? { coating: query.coating } : {}),
    ...(query.coolant !== undefined ? { coolant: query.coolant } : {}),
    ...(query.isoGroup !== undefined
      ? { isoGroups: { array_contains: [query.isoGroup] } }
      : {}),
    ...(query.search !== undefined
      ? {
          OR: [
            { toolCode: { contains: query.search, mode: 'insensitive' } },
            { toolName: { contains: query.search, mode: 'insensitive' } },
            { serialNumber: { contains: query.search, mode: 'insensitive' } },
            { substrate: { contains: query.search, mode: 'insensitive' } },
            { coating: { contains: query.search, mode: 'insensitive' } },
          ],
        }
      : {}),
  };

  const skip = (query.page - 1) * query.limit;
  const orderBy: Prisma.ToolOrderByWithRelationInput = {
    [query.sortBy]: query.sortOrder,
  };

  const [rows, totalItems] = await Promise.all([
    tx.tool.findMany({
      where,
      select: toolListSelect,
      orderBy: [orderBy, { id: 'asc' }],
      skip,
      take: query.limit,
    }),
    tx.tool.count({ where }),
  ]);

  return {
    items: rows.map((row) => serializeToolListItem(row, threshold)),
    totalItems,
  };
}

export async function updateToolByIdInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  toolId: string,
  data: Prisma.ToolUncheckedUpdateManyInput,
): Promise<ToolDto | null> {
  const updated = await tx.tool.updateMany({
    where: { id: toolId, companyId },
    data,
  });

  if (updated.count === 0) {
    return null;
  }

  return findToolByIdInTx(tx, companyId, toolId);
}

export async function createToolHistoryInTx(
  tx: Prisma.TransactionClient,
  data: Prisma.ToolHistoryUncheckedCreateInput,
): Promise<ToolHistoryDto> {
  const created = await tx.toolHistory.create({
    data,
    select: toolHistorySelect,
  });
  return serializeToolHistory(created);
}

export async function findToolHistoryBySourceInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  eventType: ToolHistoryEventType,
  sourceId: string,
): Promise<ToolHistoryDto | null> {
  const row = await tx.toolHistory.findFirst({
    where: { companyId, eventType, sourceId },
    select: toolHistorySelect,
  });
  return row ? serializeToolHistory(row) : null;
}

export async function listToolHistoryInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  toolId: string,
  query: ListToolHistoryQuery,
  forcedEventTypes?: readonly ToolHistoryEventType[],
): Promise<{ items: ToolHistoryDto[]; totalItems: number }> {
  const companyTimeZone = await getCompanyTimeZoneInTx(tx, companyId);
  const resolvedRange = resolveDayRangeInTimeZoneToUtc(
    query.fromDate,
    query.toDate,
    companyTimeZone,
  );
  const eventDateFilter: Prisma.DateTimeFilter = {
    ...(resolvedRange.gte !== undefined ? { gte: resolvedRange.gte } : {}),
    ...(resolvedRange.lte !== undefined ? { lte: resolvedRange.lte } : {}),
  };

  let eventTypeCondition: Prisma.ToolHistoryWhereInput = {};
  if (forcedEventTypes && forcedEventTypes.length > 0) {
    if (query.eventType !== undefined) {
      eventTypeCondition = forcedEventTypes.includes(query.eventType)
        ? { eventType: query.eventType }
        : { eventType: '__NONE__' };
    } else {
      eventTypeCondition = { eventType: { in: [...forcedEventTypes] } };
    }
  } else if (query.eventType !== undefined) {
    eventTypeCondition = { eventType: query.eventType };
  }

  const where: Prisma.ToolHistoryWhereInput = {
    companyId,
    toolId,
    ...eventTypeCondition,
    ...(Object.keys(eventDateFilter).length > 0 ? { eventDate: eventDateFilter } : {}),
  };

  const skip = (query.page - 1) * query.limit;
  const [rows, totalItems] = await Promise.all([
    tx.toolHistory.findMany({
      where,
      select: toolHistorySelect,
      orderBy: [{ eventDate: query.sortOrder }, { id: 'asc' }],
      skip,
      take: query.limit,
    }),
    tx.toolHistory.count({ where }),
  ]);

  return {
    items: rows.map(serializeToolHistory),
    totalItems,
  };
}
