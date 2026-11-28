import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '../../generated/prisma/client.js';
import { runWithTenantContext } from '../../infrastructure/context/request-context.js';
import { USER_ROLES, type UserRoleId } from '../../shared/constants/roles.js';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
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
  adjustToolLifeBodySchema,
  consumeToolLifeBodySchema,
  createResharpeningBodySchema,
  createToolBodySchema,
  listToolsQuerySchema,
  updateToolBodySchema,
  updateToolConditionBodySchema,
  updateToolStatusBodySchema,
} from '../../modules/tools/tools.schemas.js';
import * as toolsService from '../../modules/tools/tools.service.js';

function makePhysicalToolRow(overrides: Partial<Record<string, unknown>> = {}) {
  const now = new Date('2026-11-28T10:00:00.000Z');
  return {
    id: randomUUID(),
    companyId: randomUUID(),
    toolCode: 'TOOL-000001',
    toolName: 'Carbide End Mill',
    serialNumber: 'EM-001',
    subType: 'END_MILL',
    d1Mm: new Prisma.Decimal('10.000'),
    rMm: new Prisma.Decimal('0.000'),
    flutes: 4,
    apMaxMm: new Prisma.Decimal('5.000'),
    lReachMm: new Prisma.Decimal('25.000'),
    d2ShankMm: new Prisma.Decimal('10.000'),
    oalMm: new Prisma.Decimal('75.000'),
    substrate: 'CARBIDE',
    coating: 'TIALN',
    helixDeg: new Prisma.Decimal('30.00'),
    coolant: 'YES',
    isoGroups: ['P', 'M'],
    remainingLifeHours: new Prisma.Decimal('100.00'),
    toolCondition: 'NEW',
    status: 'AVAILABLE',
    createdBy: randomUUID(),
    updatedBy: randomUUID(),
    notes: null,
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeHistoryRow(overrides: Partial<Record<string, unknown>> = {}) {
  const now = new Date('2026-11-28T10:00:00.000Z');
  return {
    id: randomUUID(),
    companyId: randomUUID(),
    toolId: randomUUID(),
    toolAllocationId: null,
    eventType: 'CONSUMPTION',
    eventDate: now,
    actualUsageHours: new Prisma.Decimal('10.00'),
    remainingLifeBefore: new Prisma.Decimal('100.00'),
    remainingLifeAfter: new Prisma.Decimal('90.00'),
    employeeId: randomUUID(),
    performedByEmployeeId: randomUUID(),
    conditionBefore: null,
    conditionAfter: null,
    statusBefore: null,
    statusAfter: null,
    serviceProvider: null,
    cost: null,
    currencyCode: null,
    reference: null,
    sourceId: null,
    remarks: 'Operation 10 roughing',
    createdAt: now,
    ...overrides,
  };
}

describe('Single-Table Tool Module — Schemas, RBAC & Service Business Logic', () => {
  const companyId = randomUUID();
  const userId = randomUUID();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  function runAs<T>(roleId: UserRoleId, fn: () => Promise<T>): Promise<T> {
    return runWithTenantContext({ companyId, userId, roleId }, fn);
  }

  describe('Zod validation', () => {
    it('validates physical tool creation and rejects impossible geometry or mass-assigned fields', () => {
      const valid = createToolBodySchema.parse({
        toolName: 'Carbide End Mill',
        subType: 'END_MILL',
        serialNumber: 'EM-001',
        d1Mm: '10.000',
        rMm: '0.000',
        flutes: 4,
        apMaxMm: '5.000',
        lReachMm: '25.000',
        d2ShankMm: '10.000',
        oalMm: '75.000',
        substrate: 'CARBIDE',
        coating: 'TIALN',
        helixDeg: '30.00',
        coolant: 'YES',
        isoGroups: ['P', 'M', 'P'],
        remainingLifeHours: '100.00',
        toolCondition: 'NEW',
      });
      expect(valid.toolName).toBe('Carbide End Mill');
      expect(valid.isoGroups).toEqual(['P', 'M']);
      expect(valid.remainingLifeHours).toBe('100.00');
      expect(valid.toolCondition).toBe('NEW');

      // apMaxMm > lReachMm is physically impossible
      expect(() =>
        createToolBodySchema.parse({
          toolName: 'Bad Reach Tool',
          subType: 'END_MILL',
          apMaxMm: '30.000',
          lReachMm: '25.000',
          oalMm: '75.000',
        }),
      ).toThrow();

      // lReachMm > oalMm is physically impossible
      expect(() =>
        createToolBodySchema.parse({
          toolName: 'Bad OAL Tool',
          subType: 'END_MILL',
          lReachMm: '80.000',
          oalMm: '75.000',
        }),
      ).toThrow();

      // flutes on TURNING_INSERT is invalid
      expect(() =>
        createToolBodySchema.parse({
          toolName: 'Turning Insert With Flutes',
          subType: 'TURNING_INSERT',
          flutes: 4,
        }),
      ).toThrow();

      // Mass assignment of companyId / toolCode / status must be rejected by .strict()
      expect(() =>
        createToolBodySchema.parse({
          toolName: 'Mass Assign Code',
          subType: 'END_MILL',
          toolCode: 'TOOL-999999',
        }),
      ).toThrow();

      expect(() =>
        createToolBodySchema.parse({
          toolName: 'Mass Assign Company',
          subType: 'END_MILL',
          companyId: randomUUID(),
        }),
      ).toThrow();

      expect(() =>
        createToolBodySchema.parse({
          toolName: 'Mass Assign Status',
          subType: 'END_MILL',
          status: 'IN_USE',
        }),
      ).toThrow();
    });

    it('rejects direct life/condition/status mutations via PATCH /tools/:id', () => {
      expect(() =>
        updateToolBodySchema.parse({
          remainingLifeHours: '50.00',
        }),
      ).toThrow();

      expect(() =>
        updateToolBodySchema.parse({
          toolCondition: 'DAMAGED',
        }),
      ).toThrow();

      expect(() =>
        updateToolBodySchema.parse({
          status: 'RETIRED',
        }),
      ).toThrow();
    });

    it('validates condition, status, life consumption, adjustments, resharpening dates, and queries', () => {
      expect(() =>
        updateToolConditionBodySchema.parse({
          toolCondition: 'DAMAGED',
        }),
      ).toThrow();

      expect(() =>
        updateToolStatusBodySchema.parse({
          status: 'DAMAGED',
        }),
      ).toThrow();

      expect(() =>
        consumeToolLifeBodySchema.parse({
          actualUsageHours: '0.00',
          remarks: 'Zero usage invalid',
        }),
      ).toThrow();

      expect(() =>
        adjustToolLifeBodySchema.parse({
          adjustmentType: 'INCREASE',
          adjustmentHours: '0.00',
          remarks: 'Must be positive',
        }),
      ).toThrow();

      expect(() =>
        createResharpeningBodySchema.parse({
          serviceDate: '2026-02-30',
          remarks: 'Invalid calendar date',
        }),
      ).toThrow();

      const query = listToolsQuerySchema.parse({
        subType: 'END_MILL',
        isoGroup: 'P',
        lifeStatus: 'LOW',
      });
      expect(query.page).toBe(1);
      expect(query.lifeStatus).toBe('LOW');
    });
  });

  describe('Service RBAC & lifecycle rules', () => {
    it('denies mutations and restricted reads according to RBAC roles', async () => {
      await expect(
        runAs(USER_ROLES.PROGRAMMER_PLANNER, () =>
          toolsService.createTool(
            createToolBodySchema.parse({ toolName: 'Drill', subType: 'DRILL' }),
          ),
        ),
      ).rejects.toBeInstanceOf(ForbiddenError);

      await expect(
        runAs(USER_ROLES.SHOP_FLOOR_IC, () => toolsService.getToolById(randomUUID())),
      ).rejects.toBeInstanceOf(ForbiddenError);

      await expect(
        runAs(USER_ROLES.QC, () =>
          toolsService.listToolHistory(randomUUID(), { page: 1, limit: 20, sortOrder: 'desc' }),
        ),
      ).rejects.toBeInstanceOf(ForbiddenError);
    });

    it('prevents retiring an IN_USE physical tool and rejects invalid manual IN_USE status assignment', async () => {
      const toolId = randomUUID();
      const txMock = {
        $queryRaw: vi
          .fn()
          .mockResolvedValueOnce([
            {
              id: toolId,
              company_id: companyId,
              remaining_life_hours: '80.00',
              tool_condition: 'USED',
              status: 'IN_USE',
              archived_at: null,
            },
          ])
          .mockResolvedValueOnce([
            {
              id: toolId,
              company_id: companyId,
              remaining_life_hours: '80.00',
              tool_condition: 'USED',
              status: 'AVAILABLE',
              archived_at: null,
            },
          ]),
      };
      hoistedMocks.withTenantTransaction.mockImplementation(
        async (cb: (tx: typeof txMock) => Promise<unknown>) => cb(txMock),
      );

      await expect(
        runAs(USER_ROLES.ADMIN, () => toolsService.retireTool(toolId)),
      ).rejects.toBeInstanceOf(ConflictError);

      await expect(
        runAs(USER_ROLES.OWNER, () =>
          toolsService.updateToolStatus(toolId, {
            status: 'IN_USE',
            remarks: 'Manual override attempt',
          }),
        ),
      ).rejects.toBeInstanceOf(ConflictError);
    });

    it('tracks independent tool life and rejects over-consumption or below-zero adjustment', async () => {
      const toolAId = randomUUID();
      const toolBId = randomUUID();

      const updatedToolA = makePhysicalToolRow({
        id: toolAId,
        companyId,
        toolCode: 'TOOL-000001',
        remainingLifeHours: new Prisma.Decimal('35.00'),
      });
      const historyA = makeHistoryRow({
        companyId,
        toolId: toolAId,
        actualUsageHours: new Prisma.Decimal('10.00'),
        remainingLifeBefore: new Prisma.Decimal('45.00'),
        remainingLifeAfter: new Prisma.Decimal('35.00'),
      });

      const txMock = {
        $queryRaw: vi
          .fn()
          .mockResolvedValueOnce([
            {
              id: toolAId,
              company_id: companyId,
              remaining_life_hours: '45.00',
              tool_condition: 'USED',
              status: 'AVAILABLE',
              archived_at: null,
            },
          ])
          .mockResolvedValueOnce([
            {
              id: toolBId,
              company_id: companyId,
              remaining_life_hours: '5.00',
              tool_condition: 'USED',
              status: 'AVAILABLE',
              archived_at: null,
            },
          ])
          .mockResolvedValueOnce([
            {
              id: toolBId,
              company_id: companyId,
              remaining_life_hours: '5.00',
              tool_condition: 'USED',
              status: 'AVAILABLE',
              archived_at: null,
            },
          ]),
        tool: {
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
          findFirst: vi.fn().mockResolvedValue(updatedToolA),
        },
        toolHistory: {
          create: vi.fn().mockResolvedValue(historyA),
        },
      };
      hoistedMocks.withTenantTransaction.mockImplementation(
        async (cb: (tx: typeof txMock) => Promise<unknown>) => cb(txMock),
      );

      // Consume 10.00h on T1 (45 -> 35)
      const resultA = await runAs(USER_ROLES.OWNER, () =>
        toolsService.consumeToolLife(toolAId, {
          actualUsageHours: '10.00',
          remarks: 'Pocket milling pass 1',
        }),
      );
      expect(resultA.tool.id).toBe(toolAId);
      expect(resultA.tool.remainingLifeHours).toBe('35.00');
      const updateArgs = txMock.tool.updateMany.mock.calls[0]?.[0] as {
        where: { id: string; companyId: string };
      };
      expect(updateArgs.where.id).toBe(toolAId);

      // T2 with 5.00h rejects consuming 6.00h
      await expect(
        runAs(USER_ROLES.OWNER, () =>
          toolsService.consumeToolLife(toolBId, {
            actualUsageHours: '6.00',
            remarks: 'Over-draw attempt',
          }),
        ),
      ).rejects.toBeInstanceOf(ConflictError);

      // T2 rejects decreasing by 6.00h below zero
      await expect(
        runAs(USER_ROLES.OWNER, () =>
          toolsService.adjustToolLife(toolBId, {
            adjustmentType: 'DECREASE',
            adjustmentHours: '6.00',
            remarks: 'Negative life attempt',
          }),
        ),
      ).rejects.toBeInstanceOf(ConflictError);
    });

    it('does not reset remaining life on condition RESHARPENED alone, and restores life only on POST resharpening', async () => {
      const toolId = randomUUID();
      const unchangedLifeTool = makePhysicalToolRow({
        id: toolId,
        companyId,
        toolCondition: 'RESHARPENED',
        remainingLifeHours: new Prisma.Decimal('20.00'),
      });
      const resharpenedTool = makePhysicalToolRow({
        id: toolId,
        companyId,
        toolCondition: 'RESHARPENED',
        status: 'AVAILABLE',
        remainingLifeHours: new Prisma.Decimal('80.00'),
      });

      const txMock = {
        $queryRaw: vi
          .fn()
          .mockResolvedValueOnce([
            {
              id: toolId,
              company_id: companyId,
              remaining_life_hours: '20.00',
              tool_condition: 'USED',
              status: 'UNDER_RESHARPENING',
              archived_at: null,
            },
          ])
          .mockResolvedValueOnce([
            {
              id: toolId,
              company_id: companyId,
              remaining_life_hours: '20.00',
              tool_condition: 'USED',
              status: 'UNDER_RESHARPENING',
              archived_at: null,
            },
          ]),
        tool: {
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
          findFirst: vi
            .fn()
            .mockResolvedValueOnce(unchangedLifeTool)
            .mockResolvedValueOnce(resharpenedTool),
        },
        toolHistory: {
          create: vi
            .fn()
            .mockResolvedValueOnce(makeHistoryRow({ toolId, eventType: 'CONDITION_CHANGE' }))
            .mockResolvedValueOnce(
              makeHistoryRow({
                toolId,
                eventType: 'RESHARPENING',
                remainingLifeBefore: new Prisma.Decimal('20.00'),
                remainingLifeAfter: new Prisma.Decimal('80.00'),
                conditionBefore: 'USED',
                conditionAfter: 'RESHARPENED',
                statusBefore: 'UNDER_RESHARPENING',
                statusAfter: 'AVAILABLE',
              }),
            ),
        },
      };
      hoistedMocks.withTenantTransaction.mockImplementation(
        async (cb: (tx: typeof txMock) => Promise<unknown>) => cb(txMock),
      );

      await runAs(USER_ROLES.OWNER, () =>
        toolsService.updateToolCondition(toolId, {
          toolCondition: 'RESHARPENED',
          remarks: 'Condition flag only',
        }),
      );
      const conditionUpdateArgs = txMock.tool.updateMany.mock.calls[0]?.[0] as {
        data: Record<string, unknown>;
      };
      expect(conditionUpdateArgs.data['remainingLifeHours']).toBeUndefined();

      const resharpResult = await runAs(USER_ROLES.OWNER, () =>
        toolsService.createResharpeningRecord(toolId, {
          serviceType: 'RESHARPENING',
          serviceDate: '2026-11-28',
          serviceProvider: 'Precision Regrind Co',
          cost: '450.00',
          currencyCode: 'INR',
          lifeRestoredHours: '60.00',
          markAvailable: true,
          remarks: 'Flute regrind completed',
        }),
      );
      expect(resharpResult.tool.remainingLifeHours).toBe('80.00');
      expect(resharpResult.tool.status).toBe('AVAILABLE');

      const resharpUpdateArgs = txMock.tool.updateMany.mock.calls[1]?.[0] as {
        data: { remainingLifeHours: Prisma.Decimal; status: string };
      };
      expect(resharpUpdateArgs.data.remainingLifeHours.toFixed(2)).toBe('80.00');
      expect(resharpUpdateArgs.data.status).toBe('AVAILABLE');
    });

    it('rejects duplicate condition transition to the same value', async () => {
      const toolId = randomUUID();
      const txMock = {
        $queryRaw: vi.fn().mockResolvedValue([
          {
            id: toolId,
            company_id: companyId,
            remaining_life_hours: '100.00',
            tool_condition: 'NEW',
            status: 'AVAILABLE',
            archived_at: null,
          },
        ]),
      };
      hoistedMocks.withTenantTransaction.mockImplementation(
        async (cb: (tx: typeof txMock) => Promise<unknown>) => cb(txMock),
      );

      await expect(
        runAs(USER_ROLES.OWNER, () =>
          toolsService.updateToolCondition(toolId, {
            toolCondition: 'NEW',
            remarks: 'No change',
          }),
        ),
      ).rejects.toBeInstanceOf(BadRequestError);
    });
  });
});
