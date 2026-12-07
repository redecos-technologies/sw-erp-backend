import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Prisma } from '../../generated/prisma/client.js';
import { runWithTenantContext } from '../../infrastructure/context/request-context.js';
import { USER_ROLES, type UserRoleId } from '../../shared/constants/roles.js';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../../shared/errors/index.js';

const hoistedMocks = vi.hoisted(() => ({
  withTenantTransaction: vi.fn(),
  executeTenantTransaction: vi.fn(),
}));

vi.mock('../../infrastructure/prisma/tenant-transaction.js', () => ({
  withTenantTransaction: hoistedMocks.withTenantTransaction,
  executeTenantTransaction: hoistedMocks.executeTenantTransaction,
}));

import {
  createCustomerBodySchema,
  customerIdParamsSchema,
  listCustomersQuerySchema,
  updateCustomerBodySchema,
} from '../../modules/customers/customers.schemas.js';
import * as customersService from '../../modules/customers/customers.service.js';

function makeCustomerRow(overrides: Partial<Record<string, unknown>> = {}) {
  const now = new Date('2026-11-28T10:00:00.000Z');
  return {
    id: randomUUID(),
    companyId: randomUUID(),
    customerCode: 'CUST-000001',
    customerName: 'ABC Precision Components Pvt Ltd',
    customerType: 'COMPANY',
    displayName: 'ABC Precision',
    contactPerson: 'Rahul Menon',
    email: 'rahul@example.com',
    phone: '+91 9876543210',
    alternatePhone: null,
    website: 'https://example.com',
    gstin: '32ABCDE1234F1Z5',
    pan: 'ABCDE1234F',
    billingAddressLine1: 'Industrial Estate',
    billingAddressLine2: null,
    billingCity: 'Kochi',
    billingDistrict: 'Ernakulam',
    billingState: 'Kerala',
    billingStateCode: '32',
    billingPostalCode: '682001',
    billingCountry: 'India',
    shippingAddressLine1: null,
    shippingAddressLine2: null,
    shippingCity: null,
    shippingDistrict: null,
    shippingState: null,
    shippingStateCode: null,
    shippingPostalCode: null,
    shippingCountry: null,
    notes: null,
    status: 'ACTIVE',
    archivedAt: null,
    createdById: randomUUID(),
    updatedById: randomUUID(),
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe('Customer Module — Schemas, RBAC & Service Logic', () => {
  const companyId = randomUUID();
  const userId = randomUUID();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('Zod validation & mass-assignment protection', () => {
    it('normalizes GSTIN/PAN/email and preserves phone leading zeroes/country code', () => {
      const parsed = createCustomerBodySchema.parse({
        customerName: '  Precision Moulds  ',
        email: '  Accounts@Example.COM ',
        phone: '+91 0484-123456',
        gstin: '32abcde1234f1z5',
        pan: 'abcde1234f',
      });

      expect(parsed.customerName).toBe('Precision Moulds');
      expect(parsed.customerType).toBe('COMPANY');
      expect(parsed.email).toBe('accounts@example.com');
      expect(parsed.phone).toBe('+91 0484-123456');
      expect(parsed.gstin).toBe('32ABCDE1234F1Z5');
      expect(parsed.pan).toBe('ABCDE1234F');
    });

    it('rejects invalid GSTIN, PAN, email, website, and client-supplied protected fields', () => {
      expect(() =>
        createCustomerBodySchema.parse({
          customerName: 'Test Co',
          gstin: 'INVALID-GSTIN',
        }),
      ).toThrow();

      expect(() =>
        createCustomerBodySchema.parse({
          customerName: 'Test Co',
          pan: '12345ABCDE',
        }),
      ).toThrow();

      expect(() =>
        createCustomerBodySchema.parse({
          customerName: 'Test Co',
          website: 'javascript:alert(1)',
        }),
      ).toThrow();

      expect(() =>
        createCustomerBodySchema.parse({
          customerName: 'Test Co',
          companyId: randomUUID(),
        }),
      ).toThrow();

      expect(() =>
        createCustomerBodySchema.parse({
          customerName: 'Test Co',
          customerCode: 'CUST-999999',
        }),
      ).toThrow();

      expect(() =>
        updateCustomerBodySchema.parse({
          customerCode: 'CUST-000002',
        }),
      ).toThrow();

      expect(() => customerIdParamsSchema.parse({ id: 'not-a-uuid' })).toThrow();
    });

    it('applies list query defaults and enforces pagination/sort allowlists', () => {
      const defaults = listCustomersQuerySchema.parse({});
      expect(defaults).toEqual({
        page: 1,
        limit: 20,
        status: 'ACTIVE',
        sortBy: 'createdAt',
        sortOrder: 'desc',
      });

      expect(() => listCustomersQuerySchema.parse({ limit: 101 })).toThrow();
      expect(() => listCustomersQuerySchema.parse({ sortBy: 'passwordHash' })).toThrow();
      expect(() => listCustomersQuerySchema.parse({ companyId: randomUUID() })).toThrow();
    });
  });

  describe('RBAC matrix & service behavior', () => {
    it('enforces read access for roles 1, 2, 6 and denies roles 3, 4, 5', async () => {
      const readAllowed: UserRoleId[] = [
        USER_ROLES.OWNER,
        USER_ROLES.ADMIN,
        USER_ROLES.DISPATCH_BILLING,
      ];
      const readDenied: UserRoleId[] = [
        USER_ROLES.PROGRAMMER_PLANNER,
        USER_ROLES.SHOP_FLOOR_IC,
        USER_ROLES.QC,
      ];

      hoistedMocks.withTenantTransaction.mockImplementation(
        async (cb: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
          const tx = {
            customer: {
              findMany: vi.fn().mockResolvedValue([]),
              count: vi.fn().mockResolvedValue(0),
            },
          } as unknown as Prisma.TransactionClient;
          return cb(tx);
        },
      );

      for (const roleId of readAllowed) {
        const res = await runWithTenantContext({ companyId, userId, roleId }, () =>
          customersService.listCustomers(listCustomersQuerySchema.parse({})),
        );
        expect(res.items).toEqual([]);
      }

      for (const roleId of readDenied) {
        await expect(
          runWithTenantContext({ companyId, userId, roleId }, () =>
            customersService.listCustomers(listCustomersQuerySchema.parse({})),
          ),
        ).rejects.toThrow(ForbiddenError);
      }
    });

    it('restricts create, update, and archive to Owner and Admin only', async () => {
      const writeDenied: UserRoleId[] = [
        USER_ROLES.PROGRAMMER_PLANNER,
        USER_ROLES.SHOP_FLOOR_IC,
        USER_ROLES.QC,
        USER_ROLES.DISPATCH_BILLING,
      ];

      for (const roleId of writeDenied) {
        await expect(
          runWithTenantContext({ companyId, userId, roleId }, () =>
            customersService.createCustomer(
              createCustomerBodySchema.parse({ customerName: 'Acme Corp' }),
            ),
          ),
        ).rejects.toThrow(ForbiddenError);

        await expect(
          runWithTenantContext({ companyId, userId, roleId }, () =>
            customersService.updateCustomer(randomUUID(), { customerName: 'Updated' }),
          ),
        ).rejects.toThrow(ForbiddenError);

        await expect(
          runWithTenantContext({ companyId, userId, roleId }, () =>
            customersService.archiveCustomer(randomUUID()),
          ),
        ).rejects.toThrow(ForbiddenError);
      }
    });

    it('rejects empty PATCH updates with BadRequestError (400)', async () => {
      await expect(
        runWithTenantContext({ companyId, userId, roleId: USER_ROLES.OWNER }, () =>
          customersService.updateCustomer(randomUUID(), {}),
        ),
      ).rejects.toThrow(BadRequestError);
    });

    it('allocates sequential customer codes via company_sequences and maps duplicate GSTIN to ConflictError', async () => {
      const row = makeCustomerRow({ companyId, createdById: userId, updatedById: userId });

      hoistedMocks.withTenantTransaction.mockImplementationOnce(
        async (cb: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
          const tx = {
            $queryRaw: vi.fn().mockResolvedValue([{ last_value: 1n }]),
            customer: {
              create: vi.fn().mockResolvedValue(row),
            },
            gstCache: {
              findFirst: vi.fn().mockResolvedValue(null),
              create: vi.fn().mockResolvedValue({ id: randomUUID() }),
            },
          } as unknown as Prisma.TransactionClient;
          return cb(tx);
        },
      );

      const created = await runWithTenantContext(
        { companyId, userId, roleId: USER_ROLES.ADMIN },
        () =>
          customersService.createCustomer(
            createCustomerBodySchema.parse({ customerName: 'ABC Precision Components Pvt Ltd' }),
          ),
      );
      expect(created.customerCode).toBe('CUST-000001');
      expect(created.companyId).toBe(companyId);

      // Duplicate GSTIN conflict simulation
      const { Prisma: PrismaRuntime } = await import('../../generated/prisma/client.js');
      const p2002 = new PrismaRuntime.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: '7.10.1',
        meta: { target: ['company_id', 'gstin'] },
      });

      hoistedMocks.withTenantTransaction.mockImplementationOnce(
        async (cb: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
          const tx = {
            $queryRaw: vi.fn().mockResolvedValue([{ last_value: 2n }]),
            customer: {
              create: vi.fn().mockRejectedValue(p2002),
            },
          } as unknown as Prisma.TransactionClient;
          return cb(tx);
        },
      );

      await expect(
        runWithTenantContext({ companyId, userId, roleId: USER_ROLES.OWNER }, () =>
          customersService.createCustomer(
            createCustomerBodySchema.parse({
              customerName: 'Duplicate GSTIN Co',
              gstin: '32ABCDE1234F1Z5',
            }),
          ),
        ),
      ).rejects.toThrow(ConflictError);
    });

    it('throws NotFoundError when customer does not exist in tenant and handles archive idempotently', async () => {
      hoistedMocks.withTenantTransaction.mockImplementationOnce(
        async (cb: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
          const tx = {
            customer: {
              findFirst: vi.fn().mockResolvedValue(null),
            },
          } as unknown as Prisma.TransactionClient;
          return cb(tx);
        },
      );

      await expect(
        runWithTenantContext({ companyId, userId, roleId: USER_ROLES.OWNER }, () =>
          customersService.getCustomerById(randomUUID()),
        ),
      ).rejects.toThrow(NotFoundError);

      const updateManyMock = vi.fn();
      hoistedMocks.withTenantTransaction.mockImplementationOnce(
        async (cb: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
          const tx = {
            customer: {
              findFirst: vi.fn().mockResolvedValue({ id: 'c-1', status: 'INACTIVE' }),
              updateMany: updateManyMock,
            },
          } as unknown as Prisma.TransactionClient;
          return cb(tx);
        },
      );

      const archiveRes = await runWithTenantContext(
        { companyId, userId, roleId: USER_ROLES.ADMIN },
        () => customersService.archiveCustomer(randomUUID()),
      );
      expect(archiveRes.alreadyArchived).toBe(true);
      expect(updateManyMock).not.toHaveBeenCalled();
    });
  });
});
