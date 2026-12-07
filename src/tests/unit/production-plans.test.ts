import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '../../generated/prisma/client.js';
import { runWithTenantContext } from '../../infrastructure/context/request-context.js';
import { USER_ROLES, type UserRoleId } from '../../shared/constants/roles.js';
import {
  ConflictError,
  ForbiddenError,
  ValidationError,
} from '../../shared/errors/index.js';

const hoistedMocks = vi.hoisted(() => ({
  withTenantTransaction: vi.fn(),
  lockWorkOrderPartForPlanningInTx: vi.fn(),
  lockProductionPlanForUpdateInTx: vi.fn(),
  lockPlanRevisionForUpdateInTx: vi.fn(),
  findProductionPlanByIdInTx: vi.fn(),
  listPlanningQueueInTx: vi.fn(),
}));

vi.mock('../../infrastructure/prisma/tenant-transaction.js', () => ({
  withTenantTransaction: hoistedMocks.withTenantTransaction,
}));

vi.mock('../../modules/production-plans/production-plans.repository.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../modules/production-plans/production-plans.repository.js')
    >();
  return {
    ...actual,
    lockWorkOrderPartForPlanningInTx: hoistedMocks.lockWorkOrderPartForPlanningInTx,
    lockProductionPlanForUpdateInTx: hoistedMocks.lockProductionPlanForUpdateInTx,
    lockPlanRevisionForUpdateInTx: hoistedMocks.lockPlanRevisionForUpdateInTx,
    findProductionPlanByIdInTx: hoistedMocks.findProductionPlanByIdInTx,
    listPlanningQueueInTx: hoistedMocks.listPlanningQueueInTx,
  };
});

import {
  createProductionPlanBodySchema,
  createToolRequirementBodySchema,
  reorderOperationsBodySchema,
} from '../../modules/production-plans/production-plans.schemas.js';
import * as productionPlansService from '../../modules/production-plans/production-plans.service.js';

const companyId = randomUUID();
const actorUserId = randomUUID();

function runAs<T>(roleId: UserRoleId, fn: () => Promise<T>): Promise<T> {
  return runWithTenantContext({ companyId, userId: actorUserId, roleId }, fn);
}

describe('Production Plans Module — Unit Tests', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('Zod Schema Validation', () => {
    it('rejects unknown fields due to .strict() schemas', () => {
      const parsed = createProductionPlanBodySchema.safeParse({
        workOrderPartId: randomUUID(),
        companyId: randomUUID(),
      });
      expect(parsed.success).toBe(false);
    });

    it('rejects duplicate operation IDs in reorderOperationsBodySchema', () => {
      const opId = randomUUID();
      const parsed = reorderOperationsBodySchema.safeParse({
        orderedOperationIds: [opId, opId],
      });
      expect(parsed.success).toBe(false);
    });

    it('enforces tool requirement geometric invariants and subType flute constraints', () => {
      const badReach = createToolRequirementBodySchema.safeParse({
        toolSubType: 'END_MILL',
        minApMaxMm: '30',
        minLReachMm: '25',
      });
      expect(badReach.success).toBe(false);

      const badFlute = createToolRequirementBodySchema.safeParse({
        toolSubType: 'BORING_BAR',
        flutes: 4,
      });
      expect(badFlute.success).toBe(false);
    });
  });

  describe('RBAC Role Guards', () => {
    it('rejects non-Planner roles on plan writes and DISPATCH_BILLING on planning queue', async () => {
      for (const role of [
        USER_ROLES.OWNER,
        USER_ROLES.ADMIN,
        USER_ROLES.SHOP_FLOOR_IC,
        USER_ROLES.QC,
        USER_ROLES.DISPATCH_BILLING,
      ]) {
        await expect(
          runAs(role, () =>
            productionPlansService.createProductionPlan({
              workOrderPartId: randomUUID(),
            }),
          ),
        ).rejects.toBeInstanceOf(ForbiddenError);
      }

      await expect(
        runAs(USER_ROLES.DISPATCH_BILLING, () =>
          productionPlansService.listPlanningQueue({
            page: 1,
            limit: 20,
            planningStatus: 'ALL',
            sortBy: 'dueDate',
            sortOrder: 'asc',
          }),
        ),
      ).rejects.toBeInstanceOf(ForbiddenError);

      await expect(
        runAs(USER_ROLES.OWNER, () =>
          productionPlansService.createProductionBatch(randomUUID(), {
            batchQuantity: '5',
          }),
        ),
      ).rejects.toBeInstanceOf(ForbiddenError);
    });
  });

  describe('Planned Quantity & Work Order Precondition Rules', () => {
    it('rejects plan creation for non-RELEASED Work Order, below requiredQuantity, missing increase reason, or fractional PCS', async () => {
      const partId = randomUUID();
      const txMock = {
        productionPlan: { findFirst: vi.fn().mockResolvedValue(null) },
      };
      hoistedMocks.withTenantTransaction.mockImplementation(
        async (cb: (tx: typeof txMock) => Promise<unknown>) => cb(txMock),
      );

      hoistedMocks.lockWorkOrderPartForPlanningInTx.mockResolvedValueOnce({
        part_id: partId,
        company_id: companyId,
        work_order_id: randomUUID(),
        work_order_status: 'DRAFT',
        part_number: 'PART-DRAFT',
        required_quantity: new Prisma.Decimal('10'),
        unit_of_measure: 'PCS',
        archived_at: null,
      });
      await expect(
        runAs(USER_ROLES.PROGRAMMER_PLANNER, () =>
          productionPlansService.createProductionPlan({ workOrderPartId: partId }),
        ),
      ).rejects.toBeInstanceOf(ConflictError);

      hoistedMocks.lockWorkOrderPartForPlanningInTx.mockResolvedValue({
        part_id: partId,
        company_id: companyId,
        work_order_id: randomUUID(),
        work_order_status: 'RELEASED',
        part_number: 'PART-REL',
        required_quantity: new Prisma.Decimal('10'),
        unit_of_measure: 'PCS',
        archived_at: null,
      });

      await expect(
        runAs(USER_ROLES.PROGRAMMER_PLANNER, () =>
          productionPlansService.createProductionPlan({
            workOrderPartId: partId,
            plannedQuantity: '9',
          }),
        ),
      ).rejects.toBeInstanceOf(ValidationError);

      await expect(
        runAs(USER_ROLES.PROGRAMMER_PLANNER, () =>
          productionPlansService.createProductionPlan({
            workOrderPartId: partId,
            plannedQuantity: '12',
          }),
        ),
      ).rejects.toBeInstanceOf(ValidationError);

      await expect(
        runAs(USER_ROLES.PROGRAMMER_PLANNER, () =>
          productionPlansService.createProductionPlan({
            workOrderPartId: partId,
            plannedQuantity: '10.5',
            quantityIncreaseReason: 'Setup allowance',
          }),
        ),
      ).rejects.toBeInstanceOf(ValidationError);
    });
  });

  describe('MAINTENANCE Machine Acknowledgement & Notes Enforcement (Service Layer)', () => {
    it('rejects missing ack, missing notes, empty notes, and whitespace-only notes on addOperation, and blocks BREAKDOWN/archived regardless of ack', async () => {
      const planId = randomUUID();
      const revId = randomUUID();
      const machineId = randomUUID();

      hoistedMocks.lockProductionPlanForUpdateInTx.mockResolvedValue({
        id: planId,
        company_id: companyId,
        plan_number: 'PLN-000001',
        work_order_part_id: randomUUID(),
        current_revision_id: revId,
        active_released_revision_id: null,
        status: 'DRAFT',
        work_order_id: randomUUID(),
        work_order_status: 'RELEASED',
        required_quantity: new Prisma.Decimal('10'),
        unit_of_measure: 'NOS',
        part_archived_at: null,
      });
      hoistedMocks.lockPlanRevisionForUpdateInTx.mockResolvedValue({
        id: revId,
        company_id: companyId,
        production_plan_id: planId,
        revision_number: 1,
        status: 'DRAFT',
        planned_quantity: new Prisma.Decimal('10'),
        quantity_increase_reason: null,
        stock_length_mm: null,
        stock_width_mm: null,
        stock_height_mm: null,
        stock_weight_kg: null,
      });

      const txMock = {
        machine: {
          findFirst: vi.fn().mockResolvedValue({
            id: machineId,
            machineCode: 'VMC-MNT-1',
            machineName: 'Maint Mill',
            operationalStatus: 'MAINTENANCE',
            archivedAt: null,
            axesConfiguration: 'THREE_AXIS',
            xTravelMm: 500,
            yTravelMm: 400,
            zTravelMm: 350,
            maxWorkpieceWeightKg: 300,
          }),
        },
      };
      hoistedMocks.withTenantTransaction.mockImplementation(
        async (cb: (tx: typeof txMock) => Promise<unknown>) => cb(txMock),
      );

      // Missing acknowledgement
      await expect(
        runAs(USER_ROLES.PROGRAMMER_PLANNER, () =>
          productionPlansService.addOperation(planId, revId, {
            operationName: 'Op 1',
            operationCategory: 'NON_CNC_MANUAL',
            assignedMachineId: machineId,
            maintenanceWarningAcknowledged: false,
            maintenanceAckNotes: 'Some note',
            estimatedSetupMinutes: '5',
            estimatedCycleMinutesPerPiece: '3',
          }),
        ),
      ).rejects.toBeInstanceOf(ConflictError);

      // Whitespace-only & empty notes bypass Zod if called directly at service boundary
      for (const badNotes of [undefined, null, '', '   \t  ']) {
        await expect(
          runAs(USER_ROLES.PROGRAMMER_PLANNER, () =>
            productionPlansService.addOperation(planId, revId, {
              operationName: 'Op 1',
              operationCategory: 'NON_CNC_MANUAL',
              assignedMachineId: machineId,
              maintenanceWarningAcknowledged: true,
              maintenanceAckNotes: badNotes,
              estimatedSetupMinutes: '5',
              estimatedCycleMinutesPerPiece: '3',
            }),
          ),
        ).rejects.toBeInstanceOf(ValidationError);
      }

      // BREAKDOWN and archived machines blocked even with ack + valid notes
      txMock.machine.findFirst.mockResolvedValueOnce({
        id: machineId,
        machineCode: 'VMC-BRK',
        machineName: 'Down Mill',
        operationalStatus: 'BREAKDOWN',
        archivedAt: null,
        axesConfiguration: 'THREE_AXIS',
        xTravelMm: 500,
        yTravelMm: 400,
        zTravelMm: 350,
        maxWorkpieceWeightKg: 300,
      });
      await expect(
        runAs(USER_ROLES.PROGRAMMER_PLANNER, () =>
          productionPlansService.addOperation(planId, revId, {
            operationName: 'Op 1',
            operationCategory: 'NON_CNC_MANUAL',
            assignedMachineId: machineId,
            maintenanceWarningAcknowledged: true,
            maintenanceAckNotes: 'Trying to override breakdown',
            estimatedSetupMinutes: '5',
            estimatedCycleMinutesPerPiece: '3',
          }),
        ),
      ).rejects.toBeInstanceOf(ConflictError);

      txMock.machine.findFirst.mockResolvedValueOnce({
        id: machineId,
        machineCode: 'VMC-ARC',
        machineName: 'Archived Mill',
        operationalStatus: 'ACTIVE',
        archivedAt: new Date(),
        axesConfiguration: 'THREE_AXIS',
        xTravelMm: 500,
        yTravelMm: 400,
        zTravelMm: 350,
        maxWorkpieceWeightKg: 300,
      });
      await expect(
        runAs(USER_ROLES.PROGRAMMER_PLANNER, () =>
          productionPlansService.addOperation(planId, revId, {
            operationName: 'Op 1',
            operationCategory: 'NON_CNC_MANUAL',
            assignedMachineId: machineId,
            maintenanceWarningAcknowledged: true,
            maintenanceAckNotes: 'Trying to override archived',
            estimatedSetupMinutes: '5',
            estimatedCycleMinutesPerPiece: '3',
          }),
        ),
      ).rejects.toBeInstanceOf(ConflictError);
    });
  });
});
