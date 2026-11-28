import type { Prisma } from '../../generated/prisma/client.js';
import type { CustomerAddressInput, ListCustomersQuery } from './customers.schemas.js';
import {
  CUSTOMER_STATUS,
  type CustomerAddressDto,
  type CustomerDetailDto,
  type CustomerListItemDto,
  type CustomerStatus,
  type CustomerType,
} from './customers.types.js';

const CUSTOMER_SEQUENCE_ENTITY = 'CUSTOMER';

export const customerDetailSelect = {
  id: true,
  companyId: true,
  customerCode: true,
  customerName: true,
  customerType: true,
  displayName: true,
  contactPerson: true,
  email: true,
  phone: true,
  alternatePhone: true,
  website: true,
  gstin: true,
  pan: true,
  billingAddressLine1: true,
  billingAddressLine2: true,
  billingCity: true,
  billingDistrict: true,
  billingState: true,
  billingStateCode: true,
  billingPostalCode: true,
  billingCountry: true,
  shippingAddressLine1: true,
  shippingAddressLine2: true,
  shippingCity: true,
  shippingDistrict: true,
  shippingState: true,
  shippingStateCode: true,
  shippingPostalCode: true,
  shippingCountry: true,
  notes: true,
  status: true,
  archivedAt: true,
  createdById: true,
  updatedById: true,
  createdAt: true,
  updatedAt: true,
} as const;

export const customerListSelect = {
  id: true,
  customerCode: true,
  customerName: true,
  displayName: true,
  customerType: true,
  contactPerson: true,
  phone: true,
  email: true,
  billingCity: true,
  billingState: true,
  gstin: true,
  status: true,
  createdAt: true,
} as const;

type RawCustomerDetail = Prisma.CustomerGetPayload<{ select: typeof customerDetailSelect }>;
type RawCustomerListItem = Prisma.CustomerGetPayload<{ select: typeof customerListSelect }>;

function toAddressDto(
  prefix: 'billing' | 'shipping',
  row: RawCustomerDetail,
): CustomerAddressDto {
  if (prefix === 'billing') {
    return {
      addressLine1: row.billingAddressLine1,
      addressLine2: row.billingAddressLine2,
      city: row.billingCity,
      district: row.billingDistrict,
      state: row.billingState,
      stateCode: row.billingStateCode,
      postalCode: row.billingPostalCode,
      country: row.billingCountry,
    };
  }
  return {
    addressLine1: row.shippingAddressLine1,
    addressLine2: row.shippingAddressLine2,
    city: row.shippingCity,
    district: row.shippingDistrict,
    state: row.shippingState,
    stateCode: row.shippingStateCode,
    postalCode: row.shippingPostalCode,
    country: row.shippingCountry,
  };
}

export function serializeCustomerDetail(row: RawCustomerDetail): CustomerDetailDto {
  return {
    id: row.id,
    companyId: row.companyId,
    customerCode: row.customerCode,
    customerName: row.customerName,
    customerType: row.customerType as CustomerType,
    displayName: row.displayName,
    contactPerson: row.contactPerson,
    email: row.email,
    phone: row.phone,
    alternatePhone: row.alternatePhone,
    website: row.website,
    gstin: row.gstin,
    pan: row.pan,
    billingAddress: toAddressDto('billing', row),
    shippingAddress: toAddressDto('shipping', row),
    notes: row.notes,
    status: row.status as CustomerStatus,
    archivedAt: row.archivedAt,
    createdById: row.createdById,
    updatedById: row.updatedById,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function serializeCustomerListItem(row: RawCustomerListItem): CustomerListItemDto {
  return {
    id: row.id,
    customerCode: row.customerCode,
    customerName: row.customerName,
    displayName: row.displayName,
    customerType: row.customerType as CustomerType,
    contactPerson: row.contactPerson,
    phone: row.phone,
    email: row.email,
    city: row.billingCity,
    state: row.billingState,
    gstin: row.gstin,
    status: row.status as CustomerStatus,
    createdAt: row.createdAt,
  };
}

const ADDRESS_COLUMN_MAP = {
  billing: {
    addressLine1: 'billingAddressLine1',
    addressLine2: 'billingAddressLine2',
    city: 'billingCity',
    district: 'billingDistrict',
    state: 'billingState',
    stateCode: 'billingStateCode',
    postalCode: 'billingPostalCode',
    country: 'billingCountry',
  },
  shipping: {
    addressLine1: 'shippingAddressLine1',
    addressLine2: 'shippingAddressLine2',
    city: 'shippingCity',
    district: 'shippingDistrict',
    state: 'shippingState',
    stateCode: 'shippingStateCode',
    postalCode: 'shippingPostalCode',
    country: 'shippingCountry',
  },
} as const;

export function mapAddressInputToColumns(
  prefix: 'billing' | 'shipping',
  input: CustomerAddressInput | null | undefined,
): Record<string, string | null> {
  if (input === undefined) {
    return {};
  }

  const colMap = ADDRESS_COLUMN_MAP[prefix];
  const result: Record<string, string | null> = {};

  if (input === null) {
    for (const col of Object.values(colMap)) {
      result[col] = null;
    }
    return result;
  }

  for (const [field, col] of Object.entries(colMap) as Array<
    [keyof CustomerAddressInput, string]
  >) {
    const val = input[field];
    if (val !== undefined) {
      result[col] = val;
    }
  }

  return result;
}

/**
 * Atomically allocates the next sequential per-company customer code (`CUST-000001`, ...).
 * Uses INSERT ... ON CONFLICT DO UPDATE so concurrent creations serialize at the row lock
 * on (company_id, entity_key) and never reuse previously allocated numbers.
 */
export async function allocateNextCustomerCodeInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
): Promise<string> {
  const rows = await tx.$queryRaw<Array<{ last_value: bigint }>>`
    INSERT INTO public.company_sequences (company_id, entity_key, last_value, updated_at)
    VALUES (${companyId}::uuid, ${CUSTOMER_SEQUENCE_ENTITY}, 1, NOW())
    ON CONFLICT (company_id, entity_key)
    DO UPDATE SET
      last_value = public.company_sequences.last_value + 1,
      updated_at = NOW()
    RETURNING last_value
  `;

  const nextValue = rows[0]?.last_value ?? 1n;
  return `CUST-${String(nextValue).padStart(6, '0')}`;
}

export async function createCustomerInTx(
  tx: Prisma.TransactionClient,
  data: Prisma.CustomerUncheckedCreateInput,
): Promise<CustomerDetailDto> {
  const created = await tx.customer.create({
    data,
    select: customerDetailSelect,
  });
  return serializeCustomerDetail(created);
}

export async function findCustomerByIdInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  customerId: string,
): Promise<CustomerDetailDto | null> {
  const row = await tx.customer.findFirst({
    where: {
      id: customerId,
      companyId,
    },
    select: customerDetailSelect,
  });
  return row ? serializeCustomerDetail(row) : null;
}

export async function listCustomersInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  query: ListCustomersQuery,
): Promise<{ items: CustomerListItemDto[]; totalItems: number }> {
  const where: Prisma.CustomerWhereInput = {
    companyId,
    ...(query.status !== 'ALL' ? { status: query.status } : {}),
    ...(query.customerType !== undefined ? { customerType: query.customerType } : {}),
    ...(query.city !== undefined
      ? { billingCity: { contains: query.city, mode: 'insensitive' } }
      : {}),
    ...(query.state !== undefined
      ? { billingState: { contains: query.state, mode: 'insensitive' } }
      : {}),
    ...(query.gstin !== undefined
      ? { gstin: { contains: query.gstin, mode: 'insensitive' } }
      : {}),
    ...(query.search !== undefined
      ? {
          OR: [
            { customerCode: { contains: query.search, mode: 'insensitive' } },
            { customerName: { contains: query.search, mode: 'insensitive' } },
            { displayName: { contains: query.search, mode: 'insensitive' } },
            { contactPerson: { contains: query.search, mode: 'insensitive' } },
            { email: { contains: query.search, mode: 'insensitive' } },
            { phone: { contains: query.search, mode: 'insensitive' } },
            { gstin: { contains: query.search, mode: 'insensitive' } },
          ],
        }
      : {}),
  };

  const skip = (query.page - 1) * query.limit;
  const orderBy: Prisma.CustomerOrderByWithRelationInput = {
    [query.sortBy]: query.sortOrder,
  };

  const [rows, totalItems] = await Promise.all([
    tx.customer.findMany({
      where,
      select: customerListSelect,
      orderBy: [orderBy, { id: 'asc' }],
      skip,
      take: query.limit,
    }),
    tx.customer.count({ where }),
  ]);

  return {
    items: rows.map(serializeCustomerListItem),
    totalItems,
  };
}

export async function updateCustomerByIdInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  customerId: string,
  data: Prisma.CustomerUncheckedUpdateManyInput,
): Promise<CustomerDetailDto | null> {
  const updated = await tx.customer.updateMany({
    where: {
      id: customerId,
      companyId,
    },
    data,
  });

  if (updated.count === 0) {
    return null;
  }

  return findCustomerByIdInTx(tx, companyId, customerId);
}

export async function archiveCustomerByIdInTx(
  tx: Prisma.TransactionClient,
  companyId: string,
  customerId: string,
  actorUserId: string,
): Promise<{ found: boolean; alreadyArchived: boolean }> {
  const existing = await tx.customer.findFirst({
    where: { id: customerId, companyId },
    select: { id: true, status: true },
  });

  if (!existing) {
    return { found: false, alreadyArchived: false };
  }

  if (existing.status === CUSTOMER_STATUS.INACTIVE) {
    return { found: true, alreadyArchived: true };
  }

  await tx.customer.updateMany({
    where: {
      id: customerId,
      companyId,
      status: CUSTOMER_STATUS.ACTIVE,
    },
    data: {
      status: CUSTOMER_STATUS.INACTIVE,
      archivedAt: new Date(),
      updatedById: actorUserId,
    },
  });

  return { found: true, alreadyArchived: false };
}
