import { Prisma } from '../../generated/prisma/client.js';
import type {
  ListMachinesQuery,
  ListMaintenanceQuery,
  ListStatusHistoryQuery,
} from './machines.schemas.js';
import {
  MAINTENANCE_STATUS,
  type MachineCategory,
  type MachineDetailDto,
  type MachineListItemDto,
  type MachineMaintenanceDto,
  type MachineMaintenanceSummaryDto,
  type MachineSpecificationsDto,
  type MachineStatus,
  type MachineStatusHistoryDto,
  type MachineType,
  type MaintenanceStatus,
  type MaintenanceType,
} from './machines.types.js';

const MACHINE_SEQUENCE_ENTITY = 'MACHINE';

export const machineDetailSelect = {
  id: true,
  companyId: true,
  machineCode: true,
  machineName: true,
  machineType: true,
  machineCategory: true,
  manufacturer: true,
  model: true,
  serialNumber: true,
  description: true,
  specifications: true,
  locationName: true,
  purchaseDate: true,
  installationDate: true,
  commissioningDate: true,
  warrantyStartDate: true,
  warrantyEndDate: true,
  purchaseReference: true,
  purchaseCost: true,
  currencyCode: true,
  status: true,
  notes: true,
  archivedAt: true,
  createdById: true,
  updatedById: true,
  createdAt: true,
  updatedAt: true,
} as const;

export const machineListSelect = {
  id: true,
  machineCode: true,
  machineName: true,
  machineType: true,
  machineCategory: true,
  manufacturer: true,
  model: true,
  serialNumber: true,
  locationName: true,
  specifications: true,
  status: true,
  createdAt: true,
} as const;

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
} as const;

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
} as const;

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

function serializeSpecs(value: Prisma.JsonValue | null): MachineSpecificationsDto | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  return value as unknown as MachineSpecificationsDto;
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
    machineType: row.machineType as MachineType,
    machineCategory: (row.machineCategory as MachineCategory | null) ?? null,
    manufacturer: row.manufacturer,
    model: row.model,
    serialNumber: row.serialNumber,
    description: row.description,
    specifications: serializeSpecs(row.specifications),
    locationName: row.locationName,
    purchaseDate: formatDateOnly(row.purchaseDate),
    installationDate: formatDateOnly(row.installationDate),
    commissioningDate: formatDateOnly(row.commissioningDate),
    warrantyStartDate: formatDateOnly(row.warrantyStartDate),
    warrantyEndDate: formatDateOnly(row.warrantyEndDate),
    purchaseReference: row.purchaseReference,
    purchaseCost: row.purchaseCost ? row.purchaseCost.toFixed(2) : null,
    currencyCode: row.currencyCode,
    status: row.status as MachineStatus,
    notes: row.notes,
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
    machineType: row.machineType as MachineType,
    machineCategory: (row.machineCategory as MachineCategory | null) ?? null,
    manufacturer: row.manufacturer,
    model: row.model,
    serialNumber: row.serialNumber,
    locationName: row.locationName,
    specifications: serializeSpecs(row.specifications),
    status: row.status as MachineStatus,
    createdAt: row.createdAt,
  };
}

export function serializeStatusHistory(row: RawStatusHistory): MachineStatusHistoryDto {
  return {
    id: row.id,
    companyId: row.companyId,
    machineId: row.machineId,
    previousStatus: (row.previousStatus as MachineStatus | null) ?? null,
    newStatus: row.newStatus as MachineStatus,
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
 * Atomically allocates the next sequential per-company machine code (`MCH-000001`, ...).
 * Uses INSERT ... ON CONFLICT DO UPDATE so concurrent creations serialize cleanly
 * without ever reusing previously issued codes.
 */
export async function allocateNextMachineCodeInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
): Promise<string> {
  const rows = await tx.$queryRaw<Array<{ last_value: bigint }>>`
    INSERT INTO public.company_sequences (company_id, entity_key, last_value, updated_at)
    VALUES (${companyId}::uuid, ${MACHINE_SEQUENCE_ENTITY}, 1, NOW())
    ON CONFLICT (company_id, entity_key)
    DO UPDATE SET
      last_value = public.company_sequences.last_value + 1,
      updated_at = NOW()
    RETURNING last_value
  `;

  const nextValue = rows[0]?.last_value ?? 1n;
  return `MCH-${String(nextValue).padStart(6, '0')}`;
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
  const archivedFilter =
    query.status === undefined && query.includeArchived !== true ? { archivedAt: null } : {};

  const statusFilter =
    query.status !== undefined && query.status !== 'ALL' ? { status: query.status } : {};

  const where: Prisma.MachineWhereInput = {
    companyId,
    ...archivedFilter,
    ...statusFilter,
    ...(query.machineType !== undefined ? { machineType: query.machineType } : {}),
    ...(query.machineCategory !== undefined ? { machineCategory: query.machineCategory } : {}),
    ...(query.manufacturer !== undefined
      ? { manufacturer: { contains: query.manufacturer, mode: 'insensitive' } }
      : {}),
    ...(query.locationName !== undefined
      ? { locationName: { contains: query.locationName, mode: 'insensitive' } }
      : {}),
    ...(query.search !== undefined
      ? {
          OR: [
            { machineCode: { contains: query.search, mode: 'insensitive' } },
            { machineName: { contains: query.search, mode: 'insensitive' } },
            { manufacturer: { contains: query.search, mode: 'insensitive' } },
            { model: { contains: query.search, mode: 'insensitive' } },
            { serialNumber: { contains: query.search, mode: 'insensitive' } },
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
  const reportedAtFilter: Prisma.DateTimeFilter = {};
  if (query.fromDate !== undefined) {
    reportedAtFilter.gte = new Date(`${query.fromDate}T00:00:00.000Z`);
  }
  if (query.toDate !== undefined) {
    reportedAtFilter.lte = new Date(`${query.toDate}T23:59:59.999Z`);
  }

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
