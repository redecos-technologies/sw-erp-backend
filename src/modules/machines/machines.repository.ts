import { Prisma } from '../../generated/prisma/client.js';
import { resolveDayRangeInTimeZoneToUtc } from '../../shared/utils/datetime.js';
import { getCompanyTimeZoneInTx } from '../companies/companies.repository.js';
import type {
  ListMachinesQuery,
  ListMaintenanceQuery,
  ListStatusHistoryQuery,
} from './machines.schemas.js';
import {
  MAINTENANCE_STATUS,
  type MachineAxesConfiguration,
  type MachineControllerBrand,
  type MachineCoolantType,
  type MachineDetailDto,
  type MachineListItemDto,
  type MachineMaintenanceDto,
  type MachineMaintenanceSummaryDto,
  type MachineOperationalStatus,
  type MachineSpindleTaper,
  type MachineStatusHistoryDto,
  type MachineSubType,
  type MaintenanceStatus,
  type MaintenanceType,
} from './machines.types.js';

export const machineDetailSelect = {
  id: true,
  companyId: true,
  machineCode: true,
  machineName: true,
  machineSubtype: true,
  manufacturer: true,
  model: true,
  shopFloorBay: true,
  operationalStatus: true,
  axesConfiguration: true,
  xTravelMm: true,
  yTravelMm: true,
  zTravelMm: true,
  tableLengthMm: true,
  tableWidthMm: true,
  maxWorkpieceWeightKg: true,
  maxSpindleRpm: true,
  spindlePowerKw: true,
  spindleTaper: true,
  atcCapacity: true,
  coolantTypes: true,
  controllerBrand: true,
  controllerModel: true,
  hourlyRate: true,
  serialNumber: true,
  purchaseDate: true,
  installDate: true,
  warrantyStart: true,
  warrantyEnd: true,
  purchaseCost: true,
  currencyCode: true,
  notes: true,
  customAttributes: true,
  specIncomplete: true,
  archivedAt: true,
  createdById: true,
  updatedById: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.MachineSelect;

export const machineListSelect = {
  id: true,
  machineCode: true,
  machineName: true,
  machineSubtype: true,
  manufacturer: true,
  model: true,
  shopFloorBay: true,
  operationalStatus: true,
  axesConfiguration: true,
  xTravelMm: true,
  yTravelMm: true,
  zTravelMm: true,
  tableLengthMm: true,
  tableWidthMm: true,
  maxWorkpieceWeightKg: true,
  maxSpindleRpm: true,
  spindlePowerKw: true,
  spindleTaper: true,
  atcCapacity: true,
  coolantTypes: true,
  controllerBrand: true,
  controllerModel: true,
  hourlyRate: true,
  serialNumber: true,
  customAttributes: true,
  specIncomplete: true,
  archivedAt: true,
  createdAt: true,
} satisfies Prisma.MachineSelect;

export const machineStatusHistorySelect = {
  id: true,
  companyId: true,
  machineId: true,
  previousStatus: true,
  newStatus: true,
  reason: true,
  notes: true,
  changedById: true,
  changedAt: true,
} satisfies Prisma.MachineStatusHistorySelect;

export const machineMaintenanceSelect = {
  id: true,
  companyId: true,
  machineId: true,
  maintenanceType: true,
  title: true,
  description: true,
  reportedAt: true,
  startedAt: true,
  completedAt: true,
  reportedById: true,
  updatedById: true,
  downtimeMinutes: true,
  cost: true,
  currencyCode: true,
  nextMaintenanceDate: true,
  status: true,
  resolutionNotes: true,
  notes: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.MachineMaintenanceSelect;

type RawMachineDetail = Prisma.MachineGetPayload<{ select: typeof machineDetailSelect }>;
type RawMachineListItem = Prisma.MachineGetPayload<{ select: typeof machineListSelect }>;
type RawStatusHistory = Prisma.MachineStatusHistoryGetPayload<{
  select: typeof machineStatusHistorySelect;
}>;
type RawMaintenance = Prisma.MachineMaintenanceGetPayload<{
  select: typeof machineMaintenanceSelect;
}>;

function formatDateOnly(value: Date | null): string | null {
  return value ? value.toISOString().slice(0, 10) : null;
}

export function parseDateOnlyInput(value: string | null | undefined): Date | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  return new Date(`${value}T00:00:00.000Z`);
}

function formatDecimalString(value: Prisma.Decimal | null): string | null {
  return value !== null ? value.toString() : null;
}

function formatMoneyString(value: Prisma.Decimal | null): string | null {
  return value !== null ? value.toFixed(2) : null;
}

function normalizeCustomAttributes(value: unknown): Record<string, unknown> {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

export function serializeMachineDetail(
  row: RawMachineDetail,
  maintenanceSummary?: MachineMaintenanceSummaryDto,
): MachineDetailDto {
  return {
    id: row.id,
    companyId: row.companyId,
    machineCode: row.machineCode,
    machineName: row.machineName,
    machineSubtype: (row.machineSubtype as MachineSubType | null) ?? null,
    manufacturer: row.manufacturer,
    model: row.model,
    shopFloorBay: row.shopFloorBay,
    operationalStatus: row.operationalStatus as MachineOperationalStatus,
    axesConfiguration: (row.axesConfiguration as MachineAxesConfiguration | null) ?? null,
    xTravelMm: row.xTravelMm,
    yTravelMm: row.yTravelMm,
    zTravelMm: row.zTravelMm,
    tableLengthMm: row.tableLengthMm,
    tableWidthMm: row.tableWidthMm,
    maxWorkpieceWeightKg: row.maxWorkpieceWeightKg,
    maxSpindleRpm: row.maxSpindleRpm,
    spindlePowerKw: formatDecimalString(row.spindlePowerKw),
    spindleTaper: (row.spindleTaper as MachineSpindleTaper | null) ?? null,
    atcCapacity: row.atcCapacity,
    coolantTypes: row.coolantTypes as MachineCoolantType[],
    controllerBrand: (row.controllerBrand as MachineControllerBrand | null) ?? null,
    controllerModel: row.controllerModel,
    hourlyRate: formatMoneyString(row.hourlyRate),
    serialNumber: row.serialNumber,
    purchaseDate: formatDateOnly(row.purchaseDate),
    installDate: formatDateOnly(row.installDate),
    warrantyStart: formatDateOnly(row.warrantyStart),
    warrantyEnd: formatDateOnly(row.warrantyEnd),
    purchaseCost: formatMoneyString(row.purchaseCost),
    currencyCode: row.currencyCode,
    notes: row.notes,
    customAttributes: normalizeCustomAttributes(row.customAttributes),
    specIncomplete: row.specIncomplete,
    archivedAt: row.archivedAt,
    createdById: row.createdById,
    updatedById: row.updatedById,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    ...(maintenanceSummary !== undefined ? { maintenanceSummary } : {}),
  };
}

export function serializeMachineListItem(row: RawMachineListItem): MachineListItemDto {
  return {
    id: row.id,
    machineCode: row.machineCode,
    machineName: row.machineName,
    machineSubtype: (row.machineSubtype as MachineSubType | null) ?? null,
    manufacturer: row.manufacturer,
    model: row.model,
    shopFloorBay: row.shopFloorBay,
    operationalStatus: row.operationalStatus as MachineOperationalStatus,
    axesConfiguration: (row.axesConfiguration as MachineAxesConfiguration | null) ?? null,
    xTravelMm: row.xTravelMm,
    yTravelMm: row.yTravelMm,
    zTravelMm: row.zTravelMm,
    tableLengthMm: row.tableLengthMm,
    tableWidthMm: row.tableWidthMm,
    maxWorkpieceWeightKg: row.maxWorkpieceWeightKg,
    maxSpindleRpm: row.maxSpindleRpm,
    spindlePowerKw: formatDecimalString(row.spindlePowerKw),
    spindleTaper: (row.spindleTaper as MachineSpindleTaper | null) ?? null,
    atcCapacity: row.atcCapacity,
    coolantTypes: row.coolantTypes as MachineCoolantType[],
    controllerBrand: (row.controllerBrand as MachineControllerBrand | null) ?? null,
    controllerModel: row.controllerModel,
    hourlyRate: formatMoneyString(row.hourlyRate),
    serialNumber: row.serialNumber,
    customAttributes: normalizeCustomAttributes(row.customAttributes),
    specIncomplete: row.specIncomplete,
    archivedAt: row.archivedAt,
    createdAt: row.createdAt,
  };
}

export function serializeStatusHistory(row: RawStatusHistory): MachineStatusHistoryDto {
  return {
    id: row.id,
    companyId: row.companyId,
    machineId: row.machineId,
    previousStatus: (row.previousStatus as MachineOperationalStatus | null) ?? null,
    newStatus: row.newStatus as MachineOperationalStatus,
    reason: row.reason,
    notes: row.notes,
    changedById: row.changedById,
    changedAt: row.changedAt,
  };
}

export function serializeMaintenance(row: RawMaintenance): MachineMaintenanceDto {
  return {
    id: row.id,
    companyId: row.companyId,
    machineId: row.machineId,
    maintenanceType: row.maintenanceType as MaintenanceType,
    title: row.title,
    description: row.description,
    reportedAt: row.reportedAt,
    startedAt: row.startedAt,
    completedAt: row.completedAt,
    reportedById: row.reportedById,
    updatedById: row.updatedById,
    downtimeMinutes: row.downtimeMinutes,
    cost: row.cost ? row.cost.toFixed(2) : null,
    currencyCode: row.currencyCode,
    nextMaintenanceDate: formatDateOnly(row.nextMaintenanceDate),
    status: row.status as MaintenanceStatus,
    resolutionNotes: row.resolutionNotes,
    notes: row.notes,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * Checks whether another machine in the same company already uses the given machine_code
 * (compared case-insensitively after trimming whitespace), matching idx_machines_company_code_ci_unique.
 */
export async function findMachineCodeConflictInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  machineCode: string,
  excludeMachineId?: string,
): Promise<{ id: string; machineCode: string } | null> {
  const normalized = machineCode.trim().toLowerCase();
  const rows =
    excludeMachineId !== undefined
      ? await tx.$queryRaw<Array<{ id: string; machine_code: string }>>`
          SELECT id::text AS id, machine_code
          FROM public.machines
          WHERE company_id = ${companyId}::uuid
            AND LOWER(btrim(machine_code)) = ${normalized}
            AND id <> ${excludeMachineId}::uuid
          LIMIT 1
        `
      : await tx.$queryRaw<Array<{ id: string; machine_code: string }>>`
          SELECT id::text AS id, machine_code
          FROM public.machines
          WHERE company_id = ${companyId}::uuid
            AND LOWER(btrim(machine_code)) = ${normalized}
          LIMIT 1
        `;

  const match = rows[0];
  return match ? { id: match.id, machineCode: match.machine_code } : null;
}

export async function createMachineInTx(
  tx: Prisma.TransactionClient,
  data: Prisma.MachineUncheckedCreateInput,
): Promise<MachineDetailDto> {
  const created = await tx.machine.create({
    data,
    select: machineDetailSelect,
  });
  return serializeMachineDetail(created);
}

export async function recordMachineStatusHistoryInTx(
  tx: Prisma.TransactionClient,
  data: Prisma.MachineStatusHistoryUncheckedCreateInput,
): Promise<MachineStatusHistoryDto> {
  const created = await tx.machineStatusHistory.create({
    data,
    select: machineStatusHistorySelect,
  });
  return serializeStatusHistory(created);
}

export async function findMaintenanceSummaryInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  machineId: string,
): Promise<MachineMaintenanceSummaryDto | undefined> {
  const groups = await tx.machineMaintenance.groupBy({
    by: ['status'],
    where: { companyId, machineId },
    _count: { _all: true },
    _max: { reportedAt: true },
  });

  if (groups.length === 0) {
    return undefined;
  }

  let totalRecords = 0;
  let openCount = 0;
  let inProgressCount = 0;
  let completedCount = 0;
  let latestReportedAt: Date | null = null;

  for (const group of groups) {
    const count = group._count._all;
    totalRecords += count;
    if (group.status === MAINTENANCE_STATUS.OPEN) openCount += count;
    if (group.status === MAINTENANCE_STATUS.IN_PROGRESS) inProgressCount += count;
    if (group.status === MAINTENANCE_STATUS.COMPLETED) completedCount += count;

    const candidateMax = group._max.reportedAt;
    if (candidateMax && (!latestReportedAt || candidateMax > latestReportedAt)) {
      latestReportedAt = candidateMax;
    }
  }

  return {
    totalRecords,
    openCount,
    inProgressCount,
    completedCount,
    latestReportedAt,
  };
}

export async function findMachineByIdInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  machineId: string,
  includeMaintenanceSummary = false,
): Promise<MachineDetailDto | null> {
  const row = await tx.machine.findFirst({
    where: { id: machineId, companyId },
    select: machineDetailSelect,
  });
  if (!row) {
    return null;
  }

  const maintenanceSummary = includeMaintenanceSummary
    ? await findMaintenanceSummaryInTx(tx, companyId, machineId)
    : undefined;

  return serializeMachineDetail(row, maintenanceSummary);
}

export async function listMachinesInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  query: ListMachinesQuery,
): Promise<{ items: MachineListItemDto[]; totalItems: number }> {
  const archivedFilter = query.includeArchived !== true ? { archivedAt: null } : {};

  const statusFilter =
    query.operationalStatus !== undefined && query.operationalStatus !== 'ALL'
      ? { operationalStatus: query.operationalStatus }
      : {};

  const where: Prisma.MachineWhereInput = {
    companyId,
    ...archivedFilter,
    ...statusFilter,
    ...(query.machineSubtype !== undefined ? { machineSubtype: query.machineSubtype } : {}),
    ...(query.axesConfiguration !== undefined
      ? { axesConfiguration: query.axesConfiguration }
      : {}),
    ...(query.spindleTaper !== undefined ? { spindleTaper: query.spindleTaper } : {}),
    ...(query.controllerBrand !== undefined ? { controllerBrand: query.controllerBrand } : {}),
    ...(query.manufacturer !== undefined
      ? { manufacturer: { contains: query.manufacturer, mode: 'insensitive' } }
      : {}),
    ...(query.shopFloorBay !== undefined
      ? { shopFloorBay: { contains: query.shopFloorBay, mode: 'insensitive' } }
      : {}),
    ...(query.search !== undefined
      ? {
        OR: [
          { machineCode: { contains: query.search, mode: 'insensitive' } },
          { machineName: { contains: query.search, mode: 'insensitive' } },
          { manufacturer: { contains: query.search, mode: 'insensitive' } },
          { model: { contains: query.search, mode: 'insensitive' } },
          { shopFloorBay: { contains: query.search, mode: 'insensitive' } },
          { serialNumber: { contains: query.search, mode: 'insensitive' } },
          { controllerModel: { contains: query.search, mode: 'insensitive' } },
        ],
      }
      : {}),
  };

  const skip = (query.page - 1) * query.limit;
  const orderBy: Prisma.MachineOrderByWithRelationInput = {
    [query.sortBy]: query.sortOrder,
  };

  const [rows, totalItems] = await Promise.all([
    tx.machine.findMany({
      where,
      select: machineListSelect,
      orderBy: [orderBy, { id: 'asc' }],
      skip,
      take: query.limit,
    }),
    tx.machine.count({ where }),
  ]);

  return {
    items: rows.map(serializeMachineListItem),
    totalItems,
  };
}

export async function updateMachineByIdInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  machineId: string,
  data: Prisma.MachineUncheckedUpdateManyInput,
): Promise<MachineDetailDto | null> {
  const updated = await tx.machine.updateMany({
    where: { id: machineId, companyId },
    data,
  });

  if (updated.count === 0) {
    return null;
  }

  return findMachineByIdInTx(tx, companyId, machineId, false);
}

export async function listMachineStatusHistoryInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  machineId: string,
  query: ListStatusHistoryQuery,
): Promise<{ items: MachineStatusHistoryDto[]; totalItems: number }> {
  const where: Prisma.MachineStatusHistoryWhereInput = {
    companyId,
    machineId,
  };

  const skip = (query.page - 1) * query.limit;
  const [rows, totalItems] = await Promise.all([
    tx.machineStatusHistory.findMany({
      where,
      select: machineStatusHistorySelect,
      orderBy: [{ changedAt: query.sortOrder }, { id: 'asc' }],
      skip,
      take: query.limit,
    }),
    tx.machineStatusHistory.count({ where }),
  ]);

  return {
    items: rows.map(serializeStatusHistory),
    totalItems,
  };
}

export async function createMaintenanceInTx(
  tx: Prisma.TransactionClient,
  data: Prisma.MachineMaintenanceUncheckedCreateInput,
): Promise<MachineMaintenanceDto> {
  const created = await tx.machineMaintenance.create({
    data,
    select: machineMaintenanceSelect,
  });
  return serializeMaintenance(created);
}

export async function findMaintenanceByIdInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  machineId: string,
  maintenanceId: string,
): Promise<MachineMaintenanceDto | null> {
  const row = await tx.machineMaintenance.findFirst({
    where: {
      id: maintenanceId,
      machineId,
      companyId,
    },
    select: machineMaintenanceSelect,
  });
  return row ? serializeMaintenance(row) : null;
}

export async function listMaintenanceInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  machineId: string,
  query: ListMaintenanceQuery,
): Promise<{ items: MachineMaintenanceDto[]; totalItems: number }> {
  const companyTimeZone = await getCompanyTimeZoneInTx(tx, companyId);
  const resolvedRange = resolveDayRangeInTimeZoneToUtc(
    query.fromDate,
    query.toDate,
    companyTimeZone,
  );
  const reportedAtFilter: Prisma.DateTimeFilter = {
    ...(resolvedRange.gte !== undefined ? { gte: resolvedRange.gte } : {}),
    ...(resolvedRange.lte !== undefined ? { lte: resolvedRange.lte } : {}),
  };

  const where: Prisma.MachineMaintenanceWhereInput = {
    companyId,
    machineId,
    ...(query.maintenanceType !== undefined ? { maintenanceType: query.maintenanceType } : {}),
    ...(query.status !== undefined ? { status: query.status } : {}),
    ...(Object.keys(reportedAtFilter).length > 0 ? { reportedAt: reportedAtFilter } : {}),
  };

  const skip = (query.page - 1) * query.limit;
  const [rows, totalItems] = await Promise.all([
    tx.machineMaintenance.findMany({
      where,
      select: machineMaintenanceSelect,
      orderBy: [{ reportedAt: query.sortOrder }, { id: 'asc' }],
      skip,
      take: query.limit,
    }),
    tx.machineMaintenance.count({ where }),
  ]);

  return {
    items: rows.map(serializeMaintenance),
    totalItems,
  };
}

export async function updateMaintenanceByIdInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  machineId: string,
  maintenanceId: string,
  data: Prisma.MachineMaintenanceUncheckedUpdateManyInput,
): Promise<MachineMaintenanceDto | null> {
  const updated = await tx.machineMaintenance.updateMany({
    where: {
      id: maintenanceId,
      machineId,
      companyId,
    },
    data,
  });

  if (updated.count === 0) {
    return null;
  }

  return findMaintenanceByIdInTx(tx, companyId, machineId, maintenanceId);
}
