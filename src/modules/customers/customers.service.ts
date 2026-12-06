import { logger } from '../../config/logger.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { getRequiredTenantContext } from '../../infrastructure/context/request-context.js';
import { isUniqueConstraintError } from '../../infrastructure/prisma/prisma-errors.js';
import { withTenantTransaction } from '../../infrastructure/prisma/tenant-transaction.js';
import { USER_ROLES, type UserRoleId } from '../../shared/constants/roles.js';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '../../shared/errors/index.js';
import {
  allocateNextCustomerCodeInTx,
  archiveCustomerByIdInTx,
  createCustomerInTx,
  findCustomerByIdInTx,
  listCustomersInTx,
  mapAddressInputToColumns,
  updateCustomerByIdInTx,
} from './customers.repository.js';
import type {
  CreateCustomerInput,
  ListCustomersQuery,
  UpdateCustomerInput,
} from './customers.schemas.js';
import {
  CUSTOMER_STATUS,
  type CustomerDetailDto,
  type ListCustomersResult,
} from './customers.types.js';
import { syncManualGstCacheFromCustomerInTx } from '../gst/gst.repository.js';

const READ_ALLOWED_ROLES: readonly UserRoleId[] = [
  USER_ROLES.OWNER,
  USER_ROLES.ADMIN,
  USER_ROLES.PROGRAMMER_PLANNER,
  USER_ROLES.DISPATCH_BILLING,
];

const WRITE_ALLOWED_ROLES: readonly UserRoleId[] = [USER_ROLES.OWNER, USER_ROLES.ADMIN];

function assertCustomerReadRole(roleId: UserRoleId): void {
  if (!READ_ALLOWED_ROLES.includes(roleId)) {
    throw new ForbiddenError('You do not have permission to view customers.');
  }
}

function assertCustomerWriteRole(roleId: UserRoleId): void {
  if (!WRITE_ALLOWED_ROLES.includes(roleId)) {
    throw new ForbiddenError('Only Owner or Admin can create, update, or archive customers.');
  }
}

function mapCustomerConflictError(error: unknown): never {
  if (
    isUniqueConstraintError(error, 'gstin') ||
    isUniqueConstraintError(error, 'idx_customers_company_gstin_unique')
  ) {
    throw new ConflictError('A customer with this GSTIN already exists in your company.');
  }
  if (
    isUniqueConstraintError(error, 'customer_code') ||
    isUniqueConstraintError(error, 'uq_customers_company_code')
  ) {
    throw new ConflictError('Customer code conflict occurred; please retry.');
  }
  if (isUniqueConstraintError(error)) {
    throw new ConflictError('Customer violates a unique constraint.');
  }
  throw error;
}

export async function createCustomer(input: CreateCustomerInput): Promise<CustomerDetailDto> {
  const actor = getRequiredTenantContext();
  assertCustomerWriteRole(actor.roleId);

  try {
    const created = await withTenantTransaction(async (tx) => {
      const customerCode = await allocateNextCustomerCodeInTx(tx, actor.companyId);

      const data: Prisma.CustomerUncheckedCreateInput = {
        companyId: actor.companyId,
        customerCode,
        customerName: input.customerName,
        customerType: input.customerType,
        displayName: input.displayName ?? null,
        contactPerson: input.contactPerson ?? null,
        email: input.email ?? null,
        phone: input.phone ?? null,
        alternatePhone: input.alternatePhone ?? null,
        website: input.website ?? null,
        gstin: input.gstin ?? null,
        pan: input.pan ?? null,
        ...mapAddressInputToColumns('billing', input.billingAddress),
        ...mapAddressInputToColumns('shipping', input.shippingAddress),
        notes: input.notes ?? null,
        status: CUSTOMER_STATUS.ACTIVE,
        createdById: actor.userId,
        updatedById: actor.userId,
      };

      const customer = await createCustomerInTx(tx, data);
      if (customer.gstin) {
        await syncManualGstCacheFromCustomerInTx(tx, actor.companyId, actor.userId, {
          gstin: customer.gstin,
          legalName: customer.customerName,
          tradeName: customer.displayName,
          addressLine1: customer.billingAddress.addressLine1,
          addressLine2: customer.billingAddress.addressLine2,
          city: customer.billingAddress.city,
          district: customer.billingAddress.district,
          state: customer.billingAddress.state,
          stateCode: customer.billingAddress.stateCode,
          pincode: customer.billingAddress.postalCode,
        });
      }
      return customer;
    });

    logger.info(
      {
        companyId: actor.companyId,
        customerId: created.id,
        customerCode: created.customerCode,
        actorUserId: actor.userId,
      },
      'Customer created',
    );

    return created;
  } catch (error) {
    mapCustomerConflictError(error);
  }
}

export async function listCustomers(query: ListCustomersQuery): Promise<ListCustomersResult> {
  const actor = getRequiredTenantContext();
  assertCustomerReadRole(actor.roleId);

  const { items, totalItems } = await withTenantTransaction((tx) =>
    listCustomersInTx(tx, actor.companyId, query),
  );

  const totalPages = totalItems === 0 ? 0 : Math.ceil(totalItems / query.limit);

  return {
    items,
    pagination: {
      page: query.page,
      limit: query.limit,
      totalItems,
      totalPages,
    },
  };
}

export async function getCustomerById(customerId: string): Promise<CustomerDetailDto> {
  const actor = getRequiredTenantContext();
  assertCustomerReadRole(actor.roleId);

  return withTenantTransaction(async (tx) => {
    const customer = await findCustomerByIdInTx(tx, actor.companyId, customerId);
    if (!customer) {
      throw new NotFoundError('Customer not found.');
    }
    return customer;
  });
}

export async function updateCustomer(
  customerId: string,
  input: UpdateCustomerInput,
): Promise<CustomerDetailDto> {
  const actor = getRequiredTenantContext();
  assertCustomerWriteRole(actor.roleId);

  if (Object.keys(input).length === 0) {
    throw new BadRequestError('At least one customer field must be provided for update.');
  }

  try {
    const updated = await withTenantTransaction(async (tx) => {
      const existing = await findCustomerByIdInTx(tx, actor.companyId, customerId);
      if (!existing) {
        throw new NotFoundError('Customer not found.');
      }

      const data: Prisma.CustomerUncheckedUpdateManyInput = {
        ...(input.customerName !== undefined ? { customerName: input.customerName } : {}),
        ...(input.customerType !== undefined ? { customerType: input.customerType } : {}),
        ...(input.displayName !== undefined ? { displayName: input.displayName } : {}),
        ...(input.contactPerson !== undefined ? { contactPerson: input.contactPerson } : {}),
        ...(input.email !== undefined ? { email: input.email } : {}),
        ...(input.phone !== undefined ? { phone: input.phone } : {}),
        ...(input.alternatePhone !== undefined ? { alternatePhone: input.alternatePhone } : {}),
        ...(input.website !== undefined ? { website: input.website } : {}),
        ...(input.gstin !== undefined ? { gstin: input.gstin } : {}),
        ...(input.pan !== undefined ? { pan: input.pan } : {}),
        ...mapAddressInputToColumns('billing', input.billingAddress),
        ...mapAddressInputToColumns('shipping', input.shippingAddress),
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
        ...(input.status !== undefined
          ? {
              status: input.status,
              archivedAt:
                input.status === CUSTOMER_STATUS.INACTIVE
                  ? (existing.archivedAt ?? new Date())
                  : null,
            }
          : {}),
        updatedById: actor.userId,
      };

      const saved = await updateCustomerByIdInTx(tx, actor.companyId, customerId, data);
      if (!saved) {
        throw new NotFoundError('Customer not found.');
      }
      if (
        saved.gstin &&
        (input.gstin !== undefined ||
          input.customerName !== undefined ||
          input.displayName !== undefined ||
          input.billingAddress !== undefined)
      ) {
        await syncManualGstCacheFromCustomerInTx(tx, actor.companyId, actor.userId, {
          gstin: saved.gstin,
          legalName: saved.customerName,
          tradeName: saved.displayName,
          addressLine1: saved.billingAddress.addressLine1,
          addressLine2: saved.billingAddress.addressLine2,
          city: saved.billingAddress.city,
          district: saved.billingAddress.district,
          state: saved.billingAddress.state,
          stateCode: saved.billingAddress.stateCode,
          pincode: saved.billingAddress.postalCode,
        });
      }
      return saved;
    });

    logger.info(
      {
        companyId: actor.companyId,
        customerId: updated.id,
        actorUserId: actor.userId,
      },
      'Customer updated',
    );

    return updated;
  } catch (error) {
    mapCustomerConflictError(error);
  }
}

export async function archiveCustomer(customerId: string): Promise<{ alreadyArchived: boolean }> {
  const actor = getRequiredTenantContext();
  assertCustomerWriteRole(actor.roleId);

  const result = await withTenantTransaction((tx) =>
    archiveCustomerByIdInTx(tx, actor.companyId, customerId, actor.userId),
  );

  if (!result.found) {
    throw new NotFoundError('Customer not found.');
  }

  logger.info(
    {
      companyId: actor.companyId,
      customerId,
      alreadyArchived: result.alreadyArchived,
      actorUserId: actor.userId,
    },
    'Customer archived',
  );

  return { alreadyArchived: result.alreadyArchived };
}
