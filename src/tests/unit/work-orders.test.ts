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
  ValidationError,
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
  cancelWorkOrderBodySchema,
  createWorkOrderBodySchema,
  createWorkOrderPartBodySchema,
  updateWorkOrderBodySchema,
  updateWorkOrderPartBodySchema,
} from '../../modules/work-orders/work-orders.schemas.js';
import * as workOrdersService from '../../modules/work-orders/work-orders.service.js';

function makeWorkOrderRow(overrides: Partial<Record<string, unknown>> = {}) {
  const now = new Date('2026-11-28T10:00:00.000Z');
  const customerId = randomUUID();
  return {
    id: randomUUID(),
    companyId: randomUUID(),
    workOrderNumber: 'WO-000001',
    customerId,
    customer: {
      id: customerId,
      customerCode: 'CUST-000001',
      customerName: 'Apex Aerospace',
      status: 'ACTIVE',
    },
    title: 'Titanium Bracket Lot',
    customerPoNumber: 'PO-2026-100',
    customerPoDate: new Date('2026-11-25T00:00:00.000Z'),
    orderDate: new Date('2026-11-28T00:00:00.000Z'),
    dueDate: new Date('2026-12-15T00:00:00.000Z'),
    status: 'DRAFT',
    notes: null,
    releasedById: null,
    releasedAt: null,
    cancelledById: null,
    cancelledAt: null,
    cancellationReason: null,
    createdById: randomUUID(),
    updatedById: randomUUID(),
    createdAt: now,
    updatedAt: now,
    parts: [],
    ...overrides,
  };
}

function makePartRow(overrides: Partial<Record<string, unknown>> = {}) {
  const now = new Date('2026-11-28T10:00:00.000Z');
  return {
    id: randomUUID(),
    companyId: randomUUID(),
    workOrderId: randomUUID(),
    positionNumber: 1,
    partNumber: 'BRK-101-A',
    partName: 'Mounting Bracket',
    drawingNumber: 'DRW-101',
    drawingRevision: 'R02',
    material: 'Ti-6Al-4V',
    requiredQuantity: new Prisma.Decimal('25.000'),
    unitOfMeasure: 'NOS',
    priority: 'STRICT',
    dueDate: new Date('2026-12-15T00:00:00.000Z'),
    technicalNotes: 'Deburr all sharp edges',
    createdById: randomUUID(),
    updatedById: randomUUID(),
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe('Stage 3A Work Orders — Schemas, RBAC & Lifecycle Business Rules', () => {
  const companyId = randomUUID();
  const userId = randomUUID();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  function runAs<T>(roleId: UserRoleId, fn: () => Promise<T>): Promise<T> {
    return runWithTenantContext({ companyId, userId, roleId }, fn);
  }

  describe('Zod validation', () => {
    it('validates part-level priority & dueDate, optional empty draft header, strict dates, and UOM-specific quantities', () => {
      const emptyDraft = createWorkOrderBodySchema.parse({
        customerId: randomUUID(),
        orderDate: '2026-11-28',
      });
      expect(emptyDraft.dueDate).toBeUndefined();
      expect(emptyDraft.parts).toBeUndefined();

      const valid = createWorkOrderBodySchema.parse({
        customerId: randomUUID(),
        orderDate: '2026-11-28',
        dueDate: '2026-12-15',
        parts: [
          {
            partNumber: 'P-001',
            material: 'SS316L',
            requiredQuantity: '10',
            unitOfMeasure: 'PCS',
            priority: 'URGENT',
            dueDate: '2026-12-05',
          },
          {
            partNumber: 'BAR-002',
            material: 'EN24',
            requiredQuantity: '12.500',
            unitOfMeasure: 'KG',
            priority: 'FLEXIBLE',
            dueDate: '2026-12-20',
          },
        ],
      });
      expect(valid.parts).toHaveLength(2);
      expect(valid.parts?.[0]?.priority).toBe('URGENT');
      expect(valid.parts?.[1]?.priority).toBe('FLEXIBLE');

      // Header priority must be rejected on create & update (no automatic priority)
      expect(() =>
        createWorkOrderBodySchema.parse({
          customerId: randomUUID(),
          priority: 'URGENT',
        }),
      ).toThrow();
      expect(() =>
        updateWorkOrderBodySchema.parse({
          priority: 'STRICT',
        }),
      ).toThrow();

      // Part without explicit priority or dueDate must fail
      expect(() =>
        createWorkOrderPartBodySchema.parse({
          partNumber: 'P-NO-PRIO',
          material: 'Al 6061',
          requiredQuantity: '10',
          unitOfMeasure: 'NOS',
          dueDate: '2026-12-10',
        }),
      ).toThrow();
      expect(() =>
        createWorkOrderPartBodySchema.parse({
          partNumber: 'P-NO-DUE',
          material: 'Al 6061',
          requiredQuantity: '10',
          unitOfMeasure: 'NOS',
          priority: 'STRICT',
        }),
      ).toThrow();

      // Integer-only UOMs (NOS, PCS, SET) must reject decimals
      expect(() =>
        createWorkOrderPartBodySchema.parse({
          partNumber: 'P-002',
          material: 'Al 6061',
          requiredQuantity: '10.50',
          unitOfMeasure: 'NOS',
          priority: 'STRICT',
          dueDate: '2026-12-10',
        }),
      ).toThrow();

      expect(() =>
        createWorkOrderPartBodySchema.parse({
          partNumber: 'P-003',
          material: 'Al 6061',
          requiredQuantity: '2.5',
          unitOfMeasure: 'SET',
          priority: 'FLEXIBLE',
          dueDate: '2026-12-10',
        }),
      ).toThrow();

      // Invalid calendar date
      expect(() =>
        createWorkOrderBodySchema.parse({
          customerId: randomUUID(),
          dueDate: '2026-02-30',
        }),
      ).toThrow();

      // Header dueDate < orderDate
      expect(() =>
        createWorkOrderBodySchema.parse({
          customerId: randomUUID(),
          orderDate: '2026-12-10',
          dueDate: '2026-12-01',
        }),
      ).toThrow();

      // Inline part dueDate < orderDate
      expect(() =>
        createWorkOrderBodySchema.parse({
          customerId: randomUUID(),
          orderDate: '2026-12-10',
          parts: [
            {
              partNumber: 'EARLY-PART',
              material: 'MS',
              requiredQuantity: '5',
              unitOfMeasure: 'NOS',
              priority: 'URGENT',
              dueDate: '2026-12-05',
            },
          ],
        }),
      ).toThrow();

      // Duplicate inline position numbers
      expect(() =>
        createWorkOrderBodySchema.parse({
          customerId: randomUUID(),
          dueDate: '2026-12-20',
          parts: [
            {
              positionNumber: 1,
              partNumber: 'A',
              material: 'MS',
              requiredQuantity: '5',
              unitOfMeasure: 'NOS',
              priority: 'STRICT',
              dueDate: '2026-12-20',
            },
            {
              positionNumber: 1,
              partNumber: 'B',
              material: 'MS',
              requiredQuantity: '5',
              unitOfMeasure: 'NOS',
              priority: 'FLEXIBLE',
              dueDate: '2026-12-22',
            },
          ],
        }),
      ).toThrow();
    });

    it('rejects mass assignment and empty cancellation reasons', () => {
      expect(() =>
        createWorkOrderBodySchema.parse({
          customerId: randomUUID(),
          dueDate: '2026-12-20',
          companyId: randomUUID(),
        }),
      ).toThrow();

      expect(() =>
        createWorkOrderBodySchema.parse({
          customerId: randomUUID(),
          dueDate: '2026-12-20',
          workOrderNumber: 'WO-999999',
        }),
      ).toThrow();

      expect(() =>
        updateWorkOrderBodySchema.parse({
          status: 'RELEASED',
        }),
      ).toThrow();

      expect(() =>
        updateWorkOrderPartBodySchema.parse({
          archivedAt: '2026-11-28T00:00:00.000Z',
        }),
      ).toThrow();

      expect(() =>
        cancelWorkOrderBodySchema.parse({
          cancellationReason: 'no',
        }),
      ).toThrow();
    });
  });

  describe('RBAC & lifecycle business rules', () => {
    it('allows read roles (3-6) to read work orders but denies write/release/cancel/part mutations', async () => {
      const wo = makeWorkOrderRow({ companyId });
      const txMock = {
        workOrder: {
          findFirst: vi.fn().mockResolvedValue(wo),
        },
      };
      hoistedMocks.withTenantTransaction.mockImplementation(
        async (cb: (tx: typeof txMock) => Promise<unknown>) => cb(txMock),
      );

      for (const roleId of [
        USER_ROLES.PROGRAMMER_PLANNER,
        USER_ROLES.SHOP_FLOOR_IC,
        USER_ROLES.QC,
        USER_ROLES.DISPATCH_BILLING,
      ]) {
        const fetched = await runAs(roleId, () => workOrdersService.getWorkOrderById(wo.id));
        expect(fetched.id).toBe(wo.id);
        if (roleId === USER_ROLES.DISPATCH_BILLING) {
          expect(fetched.customer).not.toBeNull();
          expect(fetched.customerId).toBe(wo.customerId);
        } else {
          expect(fetched.customer).toBeNull();
          expect(fetched.customerId).toBeNull();
          expect(fetched.customerPoNumber).toBeNull();
          expect(fetched.customerPoDate).toBeNull();
        }

        await expect(
          runAs(roleId, () =>
            workOrdersService.createWorkOrder(
              createWorkOrderBodySchema.parse({
                customerId: randomUUID(),
                dueDate: '2026-12-20',
              }),
            ),
          ),
        ).rejects.toBeInstanceOf(ForbiddenError);

        await expect(
          runAs(roleId, () => workOrdersService.releaseWorkOrder(wo.id, {})),
        ).rejects.toBeInstanceOf(ForbiddenError);

        await expect(
          runAs(roleId, () =>
            workOrdersService.cancelWorkOrder(wo.id, { cancellationReason: 'Test deny' }),
          ),
        ).rejects.toBeInstanceOf(ForbiddenError);
      }
    });

    it('rejects release when customer is inactive or zero active parts exist', async () => {
      const woId = randomUUID();
      const customerId = randomUUID();

      const txMock = {
        $queryRaw: vi.fn().mockResolvedValue([
          {
            id: woId,
            company_id: companyId,
            work_order_number: 'WO-000001',
            customer_id: customerId,
            order_date: new Date('2026-11-28T00:00:00.000Z'),
            due_date: new Date('2026-12-15T00:00:00.000Z'),
            status: 'DRAFT',
          },
        ]),
        customer: {
          findFirst: vi
            .fn()
            .mockResolvedValueOnce({ id: customerId, status: 'INACTIVE' })
            .mockResolvedValueOnce({ id: customerId, status: 'ACTIVE' }),
        },
        workOrderPart: {
          count: vi.fn().mockResolvedValueOnce(0),
        },
      };
      hoistedMocks.withTenantTransaction.mockImplementation(
        async (cb: (tx: typeof txMock) => Promise<unknown>) => cb(txMock),
      );

      await expect(
        runAs(USER_ROLES.OWNER, () => workOrdersService.releaseWorkOrder(woId, {})),
      ).rejects.toBeInstanceOf(ConflictError);

      await expect(
        runAs(USER_ROLES.ADMIN, () => workOrdersService.releaseWorkOrder(woId, {})),
      ).rejects.toBeInstanceOf(ConflictError);
    });

    it('enforces restricted editing on RELEASED work orders and full lock on CANCELLED work orders', async () => {
      const woId = randomUUID();
      const partId = randomUUID();
      const customerId = randomUUID();

      const releasedUpdated = makeWorkOrderRow({
        id: woId,
        companyId,
        customerId,
        status: 'RELEASED',
        dueDate: new Date('2026-12-20T00:00:00.000Z'),
        notes: 'Expedited per customer call',
      });

      const txMock = {
        $queryRaw: vi
          .fn()
          .mockResolvedValueOnce([
            {
              id: woId,
              company_id: companyId,
              work_order_number: 'WO-000001',
              customer_id: customerId,
              order_date: new Date('2026-11-28T00:00:00.000Z'),
              due_date: new Date('2026-12-15T00:00:00.000Z'),
              status: 'RELEASED',
            },
          ])
          .mockResolvedValueOnce([
            {
              id: woId,
              company_id: companyId,
              work_order_number: 'WO-000001',
              customer_id: customerId,
              order_date: new Date('2026-11-28T00:00:00.000Z'),
              due_date: new Date('2026-12-15T00:00:00.000Z'),
              status: 'RELEASED',
            },
          ])
          .mockResolvedValueOnce([
            {
              id: woId,
              company_id: companyId,
              work_order_number: 'WO-000001',
              customer_id: customerId,
              order_date: new Date('2026-11-28T00:00:00.000Z'),
              due_date: new Date('2026-12-15T00:00:00.000Z'),
              status: 'RELEASED',
            },
          ])
          .mockResolvedValueOnce([
            {
              id: woId,
              company_id: companyId,
              work_order_number: 'WO-000001',
              customer_id: customerId,
              order_date: new Date('2026-11-28T00:00:00.000Z'),
              due_date: new Date('2026-12-15T00:00:00.000Z'),
              status: 'CANCELLED',
            },
          ]),
        workOrder: {
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
          findFirst: vi.fn().mockResolvedValue(releasedUpdated),
        },
      };
      hoistedMocks.withTenantTransaction.mockImplementation(
        async (cb: (tx: typeof txMock) => Promise<unknown>) => cb(txMock),
      );

      // RELEASED blocks modifying customerId/orderDate/title
      await expect(
        runAs(USER_ROLES.ADMIN, () =>
          workOrdersService.updateWorkOrder(woId, { title: 'Changed Title' }),
        ),
      ).rejects.toBeInstanceOf(ConflictError);

      // RELEASED blocks part mutations
      await expect(
        runAs(USER_ROLES.OWNER, () => workOrdersService.removeWorkOrderPart(woId, partId)),
      ).rejects.toBeInstanceOf(ConflictError);

      // RELEASED allows dueDate & notes
      const saved = await runAs(USER_ROLES.ADMIN, () =>
        workOrdersService.updateWorkOrder(woId, {
          dueDate: '2026-12-20',
          notes: 'Expedited per customer call',
        }),
      );
      expect(saved.dueDate).toBe('2026-12-20');

      // CANCELLED rejects updates
      await expect(
        runAs(USER_ROLES.OWNER, () =>
          workOrdersService.updateWorkOrder(woId, { dueDate: '2026-12-25' }),
        ),
      ).rejects.toBeInstanceOf(ConflictError);
    });

    it('rejects orderDate update when active part dueDates precede it, and validates part dueDate on add/update', async () => {
      const woId = randomUUID();
      const txMock = {
        $queryRaw: vi.fn().mockResolvedValue([
          {
            id: woId,
            company_id: companyId,
            work_order_number: 'WO-000001',
            customer_id: randomUUID(),
            order_date: new Date('2026-11-28T00:00:00.000Z'),
            due_date: null,
            status: 'DRAFT',
          },
        ]),
        workOrderPart: {
          findMany: vi.fn().mockResolvedValue([
            {
              id: randomUUID(),
              positionNumber: 2,
              partNumber: 'SHAFT-202',
              dueDate: new Date('2026-12-03T00:00:00.000Z'),
            },
          ]),
        },
      };
      hoistedMocks.withTenantTransaction.mockImplementation(
        async (cb: (tx: typeof txMock) => Promise<unknown>) => cb(txMock),
      );

      await expect(
        runAs(USER_ROLES.ADMIN, () =>
          workOrdersService.updateWorkOrder(woId, { orderDate: '2026-12-05' }),
        ),
      ).rejects.toThrow(/#2 \(SHAFT-202, due 2026-12-03\)/);

      await expect(
        runAs(USER_ROLES.ADMIN, () =>
          workOrdersService.addWorkOrderPart(woId, {
            partNumber: 'EARLY-PART',
            material: 'MS',
            requiredQuantity: '5',
            unitOfMeasure: 'NOS',
            priority: 'URGENT',
            dueDate: '2026-11-20',
          }),
        ),
      ).rejects.toBeInstanceOf(BadRequestError);
    });

    it('rejects switching UOM to NOS when existing part quantity is fractional, and throws NotFound/BadRequest appropriately', async () => {
      const woId = randomUUID();
      const partId = randomUUID();
      const kgPart = makePartRow({
        id: partId,
        companyId,
        workOrderId: woId,
        requiredQuantity: new Prisma.Decimal('12.500'),
        unitOfMeasure: 'KG',
      });

      const txMock = {
        $queryRaw: vi.fn().mockResolvedValue([
          {
            id: woId,
            company_id: companyId,
            work_order_number: 'WO-000001',
            customer_id: randomUUID(),
            order_date: new Date('2026-11-28T00:00:00.000Z'),
            due_date: new Date('2026-12-15T00:00:00.000Z'),
            status: 'DRAFT',
          },
        ]),
        workOrderPart: {
          findFirst: vi.fn().mockResolvedValueOnce(kgPart).mockResolvedValueOnce(null),
        },
      };
      hoistedMocks.withTenantTransaction.mockImplementation(
        async (cb: (tx: typeof txMock) => Promise<unknown>) => cb(txMock),
      );

      await expect(
        runAs(USER_ROLES.OWNER, () =>
          workOrdersService.updateWorkOrderPart(woId, partId, {
            unitOfMeasure: 'NOS',
          }),
        ),
      ).rejects.toBeInstanceOf(ValidationError);

      await expect(
        runAs(USER_ROLES.OWNER, () =>
          workOrdersService.updateWorkOrderPart(woId, randomUUID(), { material: 'Brass' }),
        ),
      ).rejects.toBeInstanceOf(NotFoundError);

      await expect(
        runAs(USER_ROLES.OWNER, () => workOrdersService.updateWorkOrder(woId, {})),
      ).rejects.toBeInstanceOf(BadRequestError);
    });
  });
});
