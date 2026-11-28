export const CUSTOMER_TYPES = {
  COMPANY: 'COMPANY',
  INDIVIDUAL: 'INDIVIDUAL',
} as const;

export type CustomerType = (typeof CUSTOMER_TYPES)[keyof typeof CUSTOMER_TYPES];

export const CUSTOMER_STATUS = {
  ACTIVE: 'ACTIVE',
  INACTIVE: 'INACTIVE',
} as const;

export type CustomerStatus = (typeof CUSTOMER_STATUS)[keyof typeof CUSTOMER_STATUS];

export const CUSTOMER_SORT_FIELDS = [
  'customerName',
  'customerCode',
  'createdAt',
  'updatedAt',
] as const;

export type CustomerSortField = (typeof CUSTOMER_SORT_FIELDS)[number];

export interface CustomerAddressDto {
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  district: string | null;
  state: string | null;
  stateCode: string | null;
  postalCode: string | null;
  country: string | null;
}

export interface CustomerListItemDto {
  id: string;
  customerCode: string;
  customerName: string;
  displayName: string | null;
  customerType: CustomerType;
  contactPerson: string | null;
  phone: string | null;
  email: string | null;
  city: string | null;
  state: string | null;
  gstin: string | null;
  status: CustomerStatus;
  createdAt: Date;
}

export interface CustomerDetailDto {
  id: string;
  companyId: string;
  customerCode: string;
  customerName: string;
  customerType: CustomerType;
  displayName: string | null;
  contactPerson: string | null;
  email: string | null;
  phone: string | null;
  alternatePhone: string | null;
  website: string | null;
  gstin: string | null;
  pan: string | null;
  billingAddress: CustomerAddressDto;
  shippingAddress: CustomerAddressDto;
  notes: string | null;
  status: CustomerStatus;
  archivedAt: Date | null;
  createdById: string | null;
  updatedById: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface CustomerListPagination {
  page: number;
  limit: number;
  totalItems: number;
  totalPages: number;
}

export interface ListCustomersResult {
  items: CustomerListItemDto[];
  pagination: CustomerListPagination;
}
