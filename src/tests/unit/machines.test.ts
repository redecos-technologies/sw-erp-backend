import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '../../generated/prisma/client.js';
import { runWithTenantContext } from '../../infrastructure/context/request-context.js';
import { USER_ROLES, type UserRoleId } from '../../shared/constants/roles.js';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '../../shared/errors/index.js';

const hoistedMocks = vi.hoisted(() => ({
  withTenantTransaction: vi.fn(),
  executeTenantTransaction: vi.fn(),
}));

vi.mock('../../infrastructure/prisma/tenant-transaction.js', () => ({
  withTenantTransaction: hoistedMocks.withTenantTransaction,
  executeTenantTransaction: hoistedMocks.executeTenantTransaction,
}));

import {
  createMachineBodySchema,
  createMaintenanceBodySchema,
  listMachinesQuerySchema,
  listMaintenanceQuerySchema,
  machineIdParamsSchema,
  updateMachineBodySchema,
  updateMachineStatusBodySchema,
  updateMaintenanceBodySchema,
} from '../../modules/machines/machines.schemas.js';
import * as machinesService from '../../modules/machines/machines.service.js';

function makeMachineRow(overrides: Partial<Record<string, unknown>> = {}) {
  const now = new Date('2026-11-28T10:00:00.000Z');
  return {
    id: randomUUID(),
    companyId: randomUUID(),
    machineCode: 'MCH-000001',
    machineName: 'VMC Machine 01',
    machineType: 'VMC',
    machineCategory: 'MILLING',
    manufacturer: 'Haas',
    model: 'VF-2',
    serialNumber: 'SN12345',
    description: 'Vertical machining center',
    specifications: {
      schemaVersion: 1,
      axes: 3,
      xTravelMm: 762,
      yTravelMm: 406,
      zTravelMm: 508,
      spindleMaxRpm: 8100,
    },
    locationName: 'Production Floor 1',
    purchaseDate: new Date('2024-12-20T00:00:00.000Z'),
    installationDate: new Date('2025-01-10T00:00:00.000Z'),
    commissioningDate: new Date('2025-01-15T00:00:00.000Z'),
    warrantyStartDate: new Date('2025-01-15T00:00:00.000Z'),
    warrantyEndDate: new Date('2027-01-14T00:00:00.000Z'),
    purchaseReference: 'PO-2024-009',
    purchaseCost: new Prisma.Decimal('4500000.00'),
    currencyCode: 'INR',
    status: 'ACTIVE',
    notes: 'Primary production machine',
    archivedAt: null,
    createdById: randomUUID(),
    updatedById: randomUUID(),
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeMaintenanceRow(overrides: Partial<Record<string, unknown>> = {}) {
  const now = new Date('2026-11-28T10:00:00.000Z');
  return {
    id: randomUUID(),
    companyId: randomUUID(),
    machineId: randomUUID(),
    maintenanceType: 'BREAKDOWN',
    title: 'Spindle vibration',
    description: 'Abnormal vibration observed during operation',
    reportedAt: now,
    startedAt: null,
    completedAt: null,
    reportedById: randomUUID(),
    updatedById: randomUUID(),
    downtimeMinutes: 45,
    cost: new Prisma.Decimal('12500.00'),
    currencyCode: 'INR',
    nextMaintenanceDate: null,
    status: 'OPEN',
    resolutionNotes: null,
    notes: 'Machine stopped for inspection',
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe('Machine Module — Schemas, RBAC & Service Logic', () => {
  const companyId = randomUUID();
  const userId = randomUUID();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  function runAs(roleId: UserRoleId, fn: () => Promise<unknown>) {
    return runWithTenantContext(
      {
        companyId,
        userId,
        roleId,
      },
      fn,
    );
  }

  describe('Zod schemas', () => {
    it('validates and normalizes createMachine payload cleanly', () => {
      const parsed = createMachineBodySchema.parse({
        machineName: '  Haas VF-2SS  ',
        machineType: 'VMC',
        currencyCode: 'inr',
        purchaseCost: '4500000.00',
        installationDate: '2025-01-10',
        commissioningDate: '2025-01-15',
        specifications: {
          axes: 3,
          spindleMaxRpm: 12000,
        },
      });

      expect(parsed.machineName).toBe('Haas VF-2SS');
      expect(parsed.currencyCode).toBe('INR');
      expect(parsed.purchaseCost).toBe('4500000.00');
      expect(parsed.specifications?.axes).toBe(3);
    });

    it('rejects invalid machine types, unknown specs, bad dates, invalid ordering, and mass assignment', () => {
      expect(() =>
        createMachineBodySchema.parse({
          machineName: 'M1',
          machineType: 'ROCKET_PRINTER',
        }),
      ).toThrow();

      expect(() =>
        createMachineBodySchema.parse({
          machineName: 'M1',
          machineType: 'VMC',
          specifications: { unknownSpec: 99 },
        }),
      ).toThrow();

      expect(() =>
        createMachineBodySchema.parse({
          machineName: 'M1',
          machineType: 'VMC',
          purchaseCost: '-100.00',
        }),
      ).toThrow();

      expect(() =>
        createMachineBodySchema.parse({
          machineName: 'M1',
          machineType: 'VMC',
          purchaseDate: '2025-02-30',
        }),
      ).toThrow();

      expect(() =>
        createMachineBodySchema.parse({
          machineName: 'M1',
          machineType: 'VMC',
          installationDate: '2025-02-10',
          commissioningDate: '2025-02-01',
        }),
      ).toThrow();

      expect(() =>
        createMachineBodySchema.parse({
          machineName: 'M1',
          machineType: 'VMC',
          warrantyStartDate: '2026-01-10',
          warrantyEndDate: '2025-12-31',
        }),
      ).toThrow();

      expect(() =>
        createMachineBodySchema.parse({
          machineName: 'M1',
          machineType: 'VMC',
          companyId: randomUUID(),
        }),
      ).toThrow();

      expect(() =>
        updateMachineBodySchema.parse({
          status: 'BREAKDOWN',
        }),
      ).toThrow();
    });

    it('enforces reason for BREAKDOWN/UNDER_MAINTENANCE/DECOMMISSIONED status transitions', () => {
      expect(() =>
        updateMachineStatusBodySchema.parse({ status: 'BREAKDOWN' }),
      ).toThrow();
      expect(() =>
        updateMachineStatusBodySchema.parse({ status: 'UNDER_MAINTENANCE', reason: '  ' }),
      ).toThrow();
      expect(() =>
        updateMachineStatusBodySchema.parse({ status: 'DECOMMISSIONED' }),
      ).toThrow();

      const valid = updateMachineStatusBodySchema.parse({
        status: 'ACTIVE',
      });
      expect(valid.status).toBe('ACTIVE');
    });

    it('validates maintenance payloads, date ranges, UUIDs, and list sorting allowlists', () => {
      expect(() =>
        createMaintenanceBodySchema.parse({
          maintenanceType: 'REPAIR',
          title: 'Bearing replacement',
          startedAt: '2026-11-28T10:00:00.000Z',
          completedAt: '2026-11-28T09:00:00.000Z',
        }),
      ).toThrow();

      expect(() =>
        createMaintenanceBodySchema.parse({
          maintenanceType: 'REPAIR',
          title: 'Bearing replacement',
          status: 'COMPLETED',
        }),
      ).toThrow();

      expect(() =>
        listMaintenanceQuerySchema.parse({
          fromDate: '2026-11-10',
          toDate: '2026-11-01',
        }),
      ).toThrow();

      expect(() => listMachinesQuerySchema.parse({ sortBy: 'purchaseCost' })).toThrow();
      expect(() => machineIdParamsSchema.parse({ id: 'not-a-uuid' })).toThrow();
      expect(() =>
        updateMaintenanceBodySchema.parse({ reportedById: randomUUID() }),
      ).toThrow();
    });
  });

  describe('Service RBAC & business rules', () => {
    it('enforces read and write roles accurately', async () => {
      await expect(
        runAs(USER_ROLES.PROGRAMMER_PLANNER, () =>
          machinesService.createMachine({ machineName: 'New VMC', machineType: 'VMC' }),
        ),
      ).rejects.toBeInstanceOf(ForbiddenError);

      await expect(
        runAs(USER_ROLES.SHOP_FLOOR_IC, () =>
          machinesService.listMachines({
            page: 1,
            limit: 20,
            sortBy: 'createdAt',
            sortOrder: 'desc',
          }),
        ),
      ).rejects.toBeInstanceOf(ForbiddenError);

      await expect(
        runAs(USER_ROLES.QC, () => machinesService.getMachineById(randomUUID())),
      ).rejects.toBeInstanceOf(ForbiddenError);

      await expect(
        runAs(USER_ROLES.DISPATCH_BILLING, () =>
          machinesService.createMaintenanceRecord(randomUUID(), {
            maintenanceType: 'BREAKDOWN',
            title: 'Fault',
            status: 'OPEN',
          }),
        ),
      ).rejects.toBeInstanceOf(ForbiddenError);
    });

    it('allocates MCH-000001 code, records initial status history, and maps duplicate serial number to ConflictError', async () => {
      const createdRow = makeMachineRow({ companyId });
      const txMock = {
        $queryRaw: vi.fn().mockResolvedValue([{ last_value: 1n }]),
        machine: {
          create: vi.fn().mockResolvedValue(createdRow),
        },
        machineStatusHistory: {
          create: vi.fn().mockResolvedValue({
            id: randomUUID(),
            companyId,
            machineId: createdRow.id,
            previousStatus: null,
            newStatus: 'ACTIVE',
            reason: 'Initial machine registration',
            notes: null,
            changedById: userId,
            changedAt: new Date(),
          }),
        },
      };

      hoistedMocks.withTenantTransaction.mockImplementation(
        async (cb: (tx: typeof txMock) => Promise<unknown>) => cb(txMock),
      );

      const created = await runAs(USER_ROLES.OWNER, () =>
        machinesService.createMachine({
          machineName: 'VMC Machine 01',
          machineType: 'VMC',
          serialNumber: 'SN12345',
        }),
      );

      expect((created as { machineCode: string }).machineCode).toBe('MCH-000001');
      expect(txMock.machineStatusHistory.create).toHaveBeenCalledTimes(1);

      const p2002 = new Prisma.PrismaClientKnownRequestError('Unique violation', {
        code: 'P2002',
        clientVersion: '7.10.1',
        meta: { target: ['company_id', 'serial_number'] },
      });
      hoistedMocks.withTenantTransaction.mockRejectedValueOnce(p2002);

      await expect(
        runAs(USER_ROLES.ADMIN, () =>
          machinesService.createMachine({
            machineName: 'Duplicate Serial VMC',
            machineType: 'VMC',
            serialNumber: 'SN12345',
          }),
        ),
      ).rejects.toThrow(ConflictError);
    });

    it('rejects empty update, merges specifications, and checks combined DB dates on PATCH', async () => {
      await expect(
        runAs(USER_ROLES.OWNER, () => machinesService.updateMachine(randomUUID(), {})),
      ).rejects.toBeInstanceOf(BadRequestError);

      const existingRow = makeMachineRow({
        companyId,
        installationDate: new Date('2025-01-10T00:00:00.000Z'),
      });
      const updatedRow = makeMachineRow({
        ...existingRow,
        specifications: {
          schemaVersion: 1,
          xTravelMm: 762,
          yTravelMm: 406,
          zTravelMm: 508,
          spindleMaxRpm: 8100,
          toolMagazineCapacity: 24,
        },
      });

      const txMock = {
        machine: {
          findFirst: vi
            .fn()
            .mockResolvedValueOnce(existingRow)
            .mockResolvedValueOnce(existingRow)
            .mockResolvedValueOnce(updatedRow),
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        },
      };
      hoistedMocks.withTenantTransaction.mockImplementation(
        async (cb: (tx: typeof txMock) => Promise<unknown>) => cb(txMock),
      );

      // Trying to set commissioningDate earlier than DB installationDate fails
      await expect(
        runAs(USER_ROLES.OWNER, () =>
          machinesService.updateMachine(existingRow.id, {
            commissioningDate: '2025-01-01',
          }),
        ),
      ).rejects.toBeInstanceOf(BadRequestError);

      // Merging specifications keeps existing travel dims, removes axes (null), sets toolMagazineCapacity
      await runAs(USER_ROLES.OWNER, () =>
        machinesService.updateMachine(existingRow.id, {
          specifications: { axes: null, toolMagazineCapacity: 24 },
        }),
      );

      const updateCall = txMock.machine.updateMany.mock.calls[0]?.[0] as {
        data: { specifications: Record<string, unknown> };
      };
      expect(updateCall.data.specifications).toEqual({
        schemaVersion: 1,
        xTravelMm: 762,
        yTravelMm: 406,
        zTravelMm: 508,
        spindleMaxRpm: 8100,
        toolMagazineCapacity: 24,
      });
    });

    it('enforces lifecycle transition rules and blocks restoring DECOMMISSIONED machines', async () => {
      const inactiveRow = makeMachineRow({ companyId, status: 'INACTIVE', archivedAt: new Date() });
      const decommRow = makeMachineRow({ companyId, status: 'DECOMMISSIONED' });

      const txMock = {
        machine: {
          findFirst: vi.fn().mockResolvedValueOnce(inactiveRow).mockResolvedValueOnce(decommRow),
        },
      };
      hoistedMocks.withTenantTransaction.mockImplementation(
        async (cb: (tx: typeof txMock) => Promise<unknown>) => cb(txMock),
      );

      await expect(
        runAs(USER_ROLES.OWNER, () =>
          machinesService.updateMachineStatus(inactiveRow.id, {
            status: 'BREAKDOWN',
            reason: 'Invalid direct transition',
          }),
        ),
      ).rejects.toBeInstanceOf(ConflictError);

      await expect(
        runAs(USER_ROLES.OWNER, () => machinesService.restoreMachine(decommRow.id)),
      ).rejects.toBeInstanceOf(ConflictError);
    });

    it('blocks editing COMPLETED maintenance records and creating maintenance on DECOMMISSIONED machines', async () => {
      const decommRow = makeMachineRow({ companyId, status: 'DECOMMISSIONED' });
      const completedMaint = makeMaintenanceRow({ companyId, status: 'COMPLETED' });

      const txMock = {
        machine: {
          findFirst: vi.fn().mockResolvedValueOnce(decommRow).mockResolvedValueOnce(null),
        },
        machineMaintenance: {
          findFirst: vi.fn().mockResolvedValueOnce(completedMaint),
        },
      };
      hoistedMocks.withTenantTransaction.mockImplementation(
        async (cb: (tx: typeof txMock) => Promise<unknown>) => cb(txMock),
      );

      await expect(
        runAs(USER_ROLES.OWNER, () =>
          machinesService.createMaintenanceRecord(decommRow.id, {
            maintenanceType: 'REPAIR',
            title: 'Should fail',
            status: 'OPEN',
          }),
        ),
      ).rejects.toBeInstanceOf(ConflictError);

      await expect(
        runAs(USER_ROLES.OWNER, () =>
          machinesService.getMachineById(randomUUID()),
        ),
      ).rejects.toBeInstanceOf(NotFoundError);

      await expect(
        runAs(USER_ROLES.OWNER, () =>
          machinesService.updateMaintenanceRecord(completedMaint.machineId, completedMaint.id, {
            notes: 'Tampering with closed log',
          }),
        ),
      ).rejects.toBeInstanceOf(ConflictError);
    });
  });
});
