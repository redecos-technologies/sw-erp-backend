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

function makeValidCreatePayload(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    machineCode: 'VMC-01',
    machineName: 'VMC-01 (Haas VF-2SS)',
    machineSubtype: 'VMC' as const,
    manufacturer: 'Haas',
    model: 'VF-2SS',
    shopFloorBay: 'Floor 1 - Bay A',
    operationalStatus: 'ACTIVE' as const,
    axesConfiguration: 'THREE_AXIS' as const,
    xTravelMm: 762,
    yTravelMm: 406,
    zTravelMm: 508,
    maxWorkpieceWeightKg: 1361,
    maxSpindleRpm: 12000,
    spindlePowerKw: 22.4,
    spindleTaper: 'BT40' as const,
    atcCapacity: 30,
    coolantTypes: ['FLOOD', 'THROUGH_SPINDLE_TSC'] as const,
    controllerBrand: 'HAAS' as const,
    controllerModel: 'NGC',
    hourlyRate: 1350,
    ...overrides,
  };
}

function makeMachineRow(overrides: Partial<Record<string, unknown>> = {}) {
  const now = new Date('2026-12-04T10:00:00.000Z');
  return {
    id: randomUUID(),
    companyId: randomUUID(),
    machineCode: 'MCH-00001',
    machineName: 'VMC-01 (Haas VF-2SS)',
    machineSubtype: 'VMC',
    manufacturer: 'Haas',
    model: 'VF-2SS',
    shopFloorBay: 'Floor 1 - Bay A',
    operationalStatus: 'ACTIVE',
    axesConfiguration: 'THREE_AXIS',
    xTravelMm: 762,
    yTravelMm: 406,
    zTravelMm: 508,
    tableLengthMm: 914,
    tableWidthMm: 457,
    maxWorkpieceWeightKg: 1361,
    maxSpindleRpm: 12000,
    spindlePowerKw: new Prisma.Decimal('22.40'),
    spindleTaper: 'BT40',
    atcCapacity: 30,
    coolantTypes: ['FLOOD', 'THROUGH_SPINDLE_TSC'],
    controllerBrand: 'HAAS',
    controllerModel: 'NGC',
    hourlyRate: new Prisma.Decimal('1350.00'),
    serialNumber: 'SN-VF2SS-01',
    purchaseDate: new Date('2024-12-20T00:00:00.000Z'),
    installDate: new Date('2025-01-10T00:00:00.000Z'),
    warrantyStart: new Date('2025-01-15T00:00:00.000Z'),
    warrantyEnd: new Date('2027-01-14T00:00:00.000Z'),
    purchaseCost: new Prisma.Decimal('4500000.00'),
    currencyCode: 'INR',
    notes: 'Primary production machine',
    customAttributes: {},
    specIncomplete: false,
    archivedAt: null,
    createdById: randomUUID(),
    updatedById: randomUUID(),
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeMaintenanceRow(overrides: Partial<Record<string, unknown>> = {}) {
  const now = new Date('2026-12-04T10:00:00.000Z');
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

describe('CNC Machine Master Module — Schemas, RBAC & Service Logic', () => {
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
    it('validates and normalizes 5-group createMachine payload cleanly', () => {
      const parsed = createMachineBodySchema.parse(
        makeValidCreatePayload({
          machineName: '  VMC-01 (Haas VF-2SS)  ',
          coolantTypes: ['FLOOD', 'THROUGH_SPINDLE_TSC', 'FLOOD'],
          serialNumber: '   ',
          currencyCode: 'inr',
          purchaseCost: '4500000.00',
          purchaseDate: '2024-12-20',
          installDate: '2025-01-10',
          warrantyStart: '2025-01-15',
          warrantyEnd: '2027-01-14',
        }),
      );

      expect(parsed.machineName).toBe('VMC-01 (Haas VF-2SS)');
      expect(parsed.coolantTypes).toEqual(['FLOOD', 'THROUGH_SPINDLE_TSC']);
      expect(parsed.serialNumber).toBeNull();
      expect(parsed.spindlePowerKw).toBe('22.4');
      expect(parsed.hourlyRate).toBe('1350');
      expect(parsed.currencyCode).toBe('INR');
      expect(parsed.purchaseCost).toBe('4500000.00');
    });

    it('rejects invalid enums, missing coolants, negative/zero numbers, bad dates, and mass assignment', () => {
      expect(() =>
        createMachineBodySchema.parse(makeValidCreatePayload({ machineSubtype: 'CNC_LATHE' })),
      ).toThrow();

      expect(() =>
        createMachineBodySchema.parse(makeValidCreatePayload({ axesConfiguration: 'SIX_AXIS' })),
      ).toThrow();

      expect(() =>
        createMachineBodySchema.parse(makeValidCreatePayload({ spindleTaper: 'BT60' })),
      ).toThrow();

      expect(() =>
        createMachineBodySchema.parse(makeValidCreatePayload({ coolantTypes: [] })),
      ).toThrow();

      expect(() =>
        createMachineBodySchema.parse(makeValidCreatePayload({ xTravelMm: 0 })),
      ).toThrow();

      expect(() =>
        createMachineBodySchema.parse(makeValidCreatePayload({ xTravelMm: 762.5 })),
      ).toThrow();

      expect(() =>
        createMachineBodySchema.parse(makeValidCreatePayload({ spindlePowerKw: 0 })),
      ).toThrow();

      expect(() =>
        createMachineBodySchema.parse(makeValidCreatePayload({ atcCapacity: 0 })),
      ).toThrow();

      expect(() =>
        createMachineBodySchema.parse(makeValidCreatePayload({ hourlyRate: -10 })),
      ).toThrow();

      expect(() =>
        createMachineBodySchema.parse(
          makeValidCreatePayload({ purchaseDate: '2025-02-10', installDate: '2025-02-01' }),
        ),
      ).toThrow();

      expect(() =>
        createMachineBodySchema.parse(
          makeValidCreatePayload({ warrantyStart: '2026-01-10', warrantyEnd: '2025-12-31' }),
        ),
      ).toThrow();

      // Missing, empty, or whitespace-only machineCode must be rejected
      expect(() =>
        createMachineBodySchema.parse(makeValidCreatePayload({ machineCode: undefined })),
      ).toThrow();
      expect(() =>
        createMachineBodySchema.parse(makeValidCreatePayload({ machineCode: '   ' })),
      ).toThrow();

      // Custom shop-floor codes (any convention/casing) are accepted without prefix restriction and trimmed cleanly
      const customParsed = createMachineBodySchema.parse(
        makeValidCreatePayload({ machineCode: '  makino-A51  ' }),
      );
      expect(customParsed.machineCode).toBe('makino-A51');

      expect(() =>
        createMachineBodySchema.parse(
          makeValidCreatePayload({ companyId: randomUUID() }),
        ),
      ).toThrow();

      // PATCH accepts non-empty machineCode and rejects whitespace-only machineCode
      expect(updateMachineBodySchema.parse({ machineCode: 'CNC-02' }).machineCode).toBe('CNC-02');
      expect(() => updateMachineBodySchema.parse({ machineCode: '   ' })).toThrow();
    });

    it('enforces reason for BREAKDOWN and MAINTENANCE status transitions', () => {
      expect(() =>
        updateMachineStatusBodySchema.parse({ operationalStatus: 'BREAKDOWN' }),
      ).toThrow();
      expect(() =>
        updateMachineStatusBodySchema.parse({
          operationalStatus: 'MAINTENANCE',
          reason: '  ',
        }),
      ).toThrow();

      const valid = updateMachineStatusBodySchema.parse({
        operationalStatus: 'ACTIVE',
      });
      expect(valid.operationalStatus).toBe('ACTIVE');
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
          machinesService.createMachine(
            createMachineBodySchema.parse(makeValidCreatePayload()),
          ),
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

    it('stores manual machineCode, checks case-insensitive conflict, records status history, and maps conflicts to ConflictError', async () => {
      const createdRow = makeMachineRow({ companyId, machineCode: 'MAKINO-A51' });
      const txMock = {
        $queryRaw: vi.fn().mockResolvedValue([]),
        machineAttributeDefinition: {
          findMany: vi.fn().mockResolvedValue([]),
        },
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
        machinesService.createMachine(
          createMachineBodySchema.parse(
            makeValidCreatePayload({ machineCode: 'MAKINO-A51', serialNumber: 'SN-VF2SS-01' }),
          ),
        ),
      );

      expect((created as { machineCode: string }).machineCode).toBe('MAKINO-A51');
      expect(txMock.machineStatusHistory.create).toHaveBeenCalledTimes(1);

      // Case-insensitive conflict pre-check
      txMock.$queryRaw.mockResolvedValueOnce([{ id: createdRow.id, machine_code: 'MAKINO-A51' }]);
      await expect(
        runAs(USER_ROLES.ADMIN, () =>
          machinesService.createMachine(
            createMachineBodySchema.parse(makeValidCreatePayload({ machineCode: 'makino-a51' })),
          ),
        ),
      ).rejects.toThrow(ConflictError);

      // P2002 race fallback maps both machine_code index and serial_number
      const p2002Code = new Prisma.PrismaClientKnownRequestError('Unique violation', {
        code: 'P2002',
        clientVersion: '7.10.1',
        meta: { target: ['idx_machines_company_code_ci_unique'] },
      });
      hoistedMocks.withTenantTransaction.mockRejectedValueOnce(p2002Code);

      await expect(
        runAs(USER_ROLES.ADMIN, () =>
          machinesService.createMachine(
            createMachineBodySchema.parse(makeValidCreatePayload({ machineCode: 'MAKINO-A51' })),
          ),
        ),
      ).rejects.toThrow(ConflictError);

      const p2002 = new Prisma.PrismaClientKnownRequestError('Unique violation', {
        code: 'P2002',
        clientVersion: '7.10.1',
        meta: { target: ['company_id', 'serial_number'] },
      });
      hoistedMocks.withTenantTransaction.mockRejectedValueOnce(p2002);

      await expect(
        runAs(USER_ROLES.ADMIN, () =>
          machinesService.createMachine(
            createMachineBodySchema.parse(makeValidCreatePayload({ serialNumber: 'SN-VF2SS-01' })),
          ),
        ),
      ).rejects.toThrow(ConflictError);
    });

    it('rejects empty update, checks combined DB dates and code conflicts on PATCH, and preserves fields', async () => {
      await expect(
        runAs(USER_ROLES.OWNER, () => machinesService.updateMachine(randomUUID(), {})),
      ).rejects.toBeInstanceOf(BadRequestError);

      const existingRow = makeMachineRow({
        companyId,
        machineCode: 'VMC-01',
        purchaseDate: new Date('2025-01-10T00:00:00.000Z'),
      });
      const updatedRow = makeMachineRow({
        ...existingRow,
        machineCode: 'CNC-02',
        atcCapacity: 40,
      });

      const txMock = {
        $queryRaw: vi
          .fn()
          .mockResolvedValueOnce([{ id: randomUUID(), machine_code: 'CONFLICT-99' }])
          .mockResolvedValueOnce([]),
        machine: {
          findFirst: vi
            .fn()
            .mockResolvedValueOnce(existingRow)
            .mockResolvedValueOnce(existingRow)
            .mockResolvedValueOnce(existingRow)
            .mockResolvedValueOnce(updatedRow),
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        },
      };
      hoistedMocks.withTenantTransaction.mockImplementation(
        async (cb: (tx: typeof txMock) => Promise<unknown>) => cb(txMock),
      );

      await expect(
        runAs(USER_ROLES.OWNER, () =>
          machinesService.updateMachine(existingRow.id, {
            installDate: '2025-01-01',
          }),
        ),
      ).rejects.toBeInstanceOf(BadRequestError);

      await expect(
        runAs(USER_ROLES.OWNER, () =>
          machinesService.updateMachine(existingRow.id, {
            machineCode: 'conflict-99',
          }),
        ),
      ).rejects.toThrow(ConflictError);

      const saved = await runAs(USER_ROLES.OWNER, () =>
        machinesService.updateMachine(existingRow.id, {
          machineCode: 'CNC-02',
          atcCapacity: 40,
        }),
      );
      expect((saved as { atcCapacity: number }).atcCapacity).toBe(40);
      expect((saved as { machineCode: string }).machineCode).toBe('CNC-02');
    });

    it('rejects restoring unarchived machines and rejects same-status updates', async () => {
      const activeRow = makeMachineRow({ companyId, operationalStatus: 'ACTIVE', archivedAt: null });

      const txMock = {
        machine: {
          findFirst: vi.fn().mockResolvedValueOnce(activeRow).mockResolvedValueOnce(activeRow),
        },
      };
      hoistedMocks.withTenantTransaction.mockImplementation(
        async (cb: (tx: typeof txMock) => Promise<unknown>) => cb(txMock),
      );

      await expect(
        runAs(USER_ROLES.OWNER, () =>
          machinesService.updateMachineStatus(activeRow.id, {
            operationalStatus: 'ACTIVE',
            reason: 'No-op',
          }),
        ),
      ).rejects.toBeInstanceOf(BadRequestError);

      await expect(
        runAs(USER_ROLES.OWNER, () => machinesService.restoreMachine(activeRow.id)),
      ).rejects.toBeInstanceOf(ConflictError);
    });

    it('blocks editing COMPLETED maintenance records and returns NotFound for missing machines', async () => {
      const completedMaint = makeMaintenanceRow({ companyId, status: 'COMPLETED' });

      const txMock = {
        machine: {
          findFirst: vi.fn().mockResolvedValueOnce(null),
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
