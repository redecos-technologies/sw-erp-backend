export const WORK_ORDER_PRIORITIES = ['STRICT', 'FLEXIBLE', 'URGENT'] as const;

export type WorkOrderPriority = (typeof WORK_ORDER_PRIORITIES)[number];

export const WORK_ORDER_PRIORITY = {
  STRICT: 'STRICT',
  FLEXIBLE: 'FLEXIBLE',
  URGENT: 'URGENT',
} as const;

export const WORK_ORDER_STATUSES = ['DRAFT', 'RELEASED', 'CANCELLED'] as const;

export type WorkOrderStatus = (typeof WORK_ORDER_STATUSES)[number];

export const WORK_ORDER_STATUS = {
  DRAFT: 'DRAFT',
  RELEASED: 'RELEASED',
  CANCELLED: 'CANCELLED',
} as const;

export const WORK_ORDER_UNIT_OF_MEASURES = ['NOS', 'PCS', 'SET', 'KG', 'M'] as const;

export type WorkOrderUnitOfMeasure = (typeof WORK_ORDER_UNIT_OF_MEASURES)[number];

export const INTEGER_UOMS = new Set<WorkOrderUnitOfMeasure>(['NOS', 'PCS', 'SET']);

export const WORK_ORDER_SORT_FIELDS = [
  'workOrderNumber',
  'orderDate',
  'dueDate',
  'status',
  'createdAt',
  'updatedAt',
] as const;

export type WorkOrderSortField = (typeof WORK_ORDER_SORT_FIELDS)[number];

export interface WorkOrderCustomerSummaryDto {
  id: string;
  customerCode: string;
  customerName: string;
  status: string;
}

export interface WorkOrderPartPrioritySummaryDto {
  strict: number;
  flexible: number;
  urgent: number;
}

export interface WorkOrderPartDto {
  id: string;
  companyId: string;
  workOrderId: string;
  positionNumber: number;
  partNumber: string;
  partName: string | null;
  drawingNumber: string | null;
  drawingRevision: string | null;
  material: string;
  requiredQuantity: string;
  unitOfMeasure: WorkOrderUnitOfMeasure;
  priority: WorkOrderPriority;
  dueDate: string;
  technicalNotes: string | null;
  createdById: string | null;
  updatedById: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface WorkOrderListItemDto {
  id: string;
  workOrderNumber: string;
  customerId: string | null;
  customer: WorkOrderCustomerSummaryDto | null;
  title: string | null;
  customerPoNumber: string | null;
  orderDate: string;
  dueDate: string | null;
  status: WorkOrderStatus;
  partCount: number;
  partPrioritySummary: WorkOrderPartPrioritySummaryDto;
  earliestPartDueDate: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface WorkOrderDetailDto {
  id: string;
  companyId: string;
  workOrderNumber: string;
  customerId: string | null;
  customer: WorkOrderCustomerSummaryDto | null;
  title: string | null;
  customerPoNumber: string | null;
  customerPoDate: string | null;
  orderDate: string;
  dueDate: string | null;
  status: WorkOrderStatus;
  notes: string | null;
  releasedById: string | null;
  releasedAt: Date | null;
  cancelledById: string | null;
  cancelledAt: Date | null;
  cancellationReason: string | null;
  createdById: string | null;
  updatedById: string | null;
  createdAt: Date;
  updatedAt: Date;
  parts: WorkOrderPartDto[];
}

export interface WorkOrderSummaryDto {
  total: number;
  byStatus: {
    draft: number;
    released: number;
    cancelled: number;
  };
  byPriority: {
    strict: number;
    flexible: number;
    urgent: number;
  };
  overdueCount: number;
}

export interface WorkOrderPagination {
  page: number;
  limit: number;
  totalItems: number;
  totalPages: number;
}

export interface ListWorkOrdersResult {
  items: WorkOrderListItemDto[];
  pagination: WorkOrderPagination;
}

export interface ListWorkOrderPartsResult {
  items: WorkOrderPartDto[];
  pagination: WorkOrderPagination;
}
