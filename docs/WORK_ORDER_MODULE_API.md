# Stage 3A Work Order Management API Documentation

Base path: `/api/v1/work-orders`

All endpoints require:
- Valid `Authorization: Bearer <accessToken>` (`tokenType: "erp_access"`)
- Verified company access (`resolveCompany`)
- PostgreSQL `FORCE ROW LEVEL SECURITY` (`work_orders`, `work_order_parts`, `customers`, `company_sequences`)

---

## 1. Architecture & Data Model Summary

- **`work_orders`**: Tenant-scoped manufacturing order linked via composite tenant foreign key `(company_id, customer_id) -> customers(company_id, id)`.
  - Sequential code: `WO-000001`, allocated atomically inside the creation transaction via `company_sequences` (`entity_key = 'WORK_ORDER'`).
  - Priorities: `STRICT`, `FLEXIBLE`, `URGENT`.
  - Lifecycle statuses: `DRAFT`, `RELEASED`, `CANCELLED` (Stage 3B `IN_PROGRESS` / `COMPLETED` deferred to Production Execution).
- **`work_order_parts`**: Line items linked via composite FK `(company_id, work_order_id) -> work_orders(company_id, id)`.
  - Fields: `positionNumber`, `partNumber`, `partName`, `drawingNumber`, `drawingRevision`, `material`, `requiredQuantity` (`Decimal(12,3)`), `unitOfMeasure` (`NOS | PCS | SET | KG | M`), `technicalNotes`.
  - Unit-specific quantity rule (enforced in Zod, Service, and PostgreSQL `CHECK`):
    - `NOS`, `PCS`, `SET`: **integer values only** (`> 0`).
    - `KG`, `M`: **decimals up to 3 places allowed** (`> 0`).
  - Draft part removal sets `archived_at` (soft-delete; `DELETE` privilege is revoked from `sw_erp_app`). Active position uniqueness uses partial unique index `(company_id, work_order_id, position_number) WHERE archived_at IS NULL`.
  - Concurrency locking: `PATCH`, `release`, `cancel`, and all part mutations acquire `FOR UPDATE` on the parent `work_orders` row so position numbering and status transitions never race.

---

## 2. Role-Permission Matrix

| Endpoint / Action | Permission Key | `1` Owner | `2` Admin | `3` Planner | `4` Shop Floor | `5` QC | `6` Dispatch |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| List, Search, Summary, Get WO & Parts | `work_order:read` | Yes | Yes | Yes | Yes | Yes | Yes |
| Create `DRAFT` Work Order | `work_order:create` | Yes | Yes | No (`403`) | No | No | No |
| Update Work Order / Manage `DRAFT` Parts | `work_order:update` | Yes | Yes | No (`403`) | No | No | No |
| Release (`DRAFT -> RELEASED`) | `work_order:release` | Yes | Yes | No (`403`) | No | No | No |
| Cancel (`DRAFT / RELEASED -> CANCELLED`) | `work_order:cancel` | Yes | Yes | No (`403`) | No | No | No |
| Stage 3B Production Planning *(deferred)* | `work_order:plan` | Reserved | Reserved | Yes *(Stage 3B)* | No | No | No |

---

## 3. Endpoints (All 12 Stage 3A Routes)

### 3.1 `POST /api/v1/work-orders` (`201 Created`)
Creates a `DRAFT` Work Order (and optional initial `parts[]`) in one atomic transaction.
- Rejects `INACTIVE` customer (`409 Conflict`) or foreign customer (`404 Not Found`).
- Validates `dueDate >= orderDate` (`orderDate` defaults to UTC today).
- Client-supplied `companyId`, `workOrderNumber`, `status`, actor IDs are rejected (`422`).

### 3.2 `GET /api/v1/work-orders` (`200 OK`)
Query params: `page`, `limit`, `search` (`workOrderNumber`, `title`, `customerPoNumber`, `customerName`, or active `partNumber`), `status` (`DRAFT | RELEASED | CANCELLED | ALL`), `priority`, `customerId`, `dueFrom`, `dueTo`, `sortBy`, `sortOrder`.

### 3.3 `GET /api/v1/work-orders/summary` (`200 OK`)
Returns `{ total, byStatus: { draft, released, cancelled }, byPriority: { strict, flexible, urgent }, overdueCount }`.

### 3.4 `GET /api/v1/work-orders/:id` (`200 OK`)
Returns full Work Order detail, `customer` summary, release/cancellation audit fields, and active `parts[]` ordered by `positionNumber ASC`.

### 3.5 `PATCH /api/v1/work-orders/:id` (`200 OK`)
- **`DRAFT`**: All header fields (`customerId`, `title`, `customerPoNumber`, `customerPoDate`, `orderDate`, `dueDate`, `priority`, `notes`).
- **`RELEASED`**: Restricted editing — allows only `priority`, `dueDate` (`>= existing.orderDate`), `customerPoNumber`, `customerPoDate`, `notes`. Rejects `customerId`, `orderDate`, `title` (`409`).
- **`CANCELLED`**: Read-only (`409`).

### 3.6 `POST /api/v1/work-orders/:id/release` (`200 OK`)
Body: `{ notes? }`. Locks parent row (`FOR UPDATE`), verifies `status === "DRAFT"`, verifies customer is `ACTIVE`, verifies active part count `>= 1`, transitions to `RELEASED` with `releasedById` and `releasedAt`.

### 3.7 `POST /api/v1/work-orders/:id/cancel` (`200 OK`)
Body: `{ cancellationReason }` (`3–1000` chars). Locks parent row (`FOR UPDATE`), transitions `DRAFT | RELEASED -> CANCELLED` with `cancelledById`, `cancelledAt`, and `cancellationReason`.

### 3.8 `GET /api/v1/work-orders/:id/parts` (`200 OK`)
Paginated active parts (`archivedAt IS NULL`) ordered by `positionNumber ASC` (`page`, `limit`, `search`, `unitOfMeasure`).

### 3.9 `GET /api/v1/work-orders/:id/parts/:partId` (`200 OK`)
Single active part scoped to `(companyId, workOrderId)` (`404` if missing or soft-archived).

### 3.10 `POST /api/v1/work-orders/:id/parts` (`201 Created`)
Locks parent row (`FOR UPDATE`), rejects non-`DRAFT` (`409`), assigns `positionNumber` automatically (`MAX + 1`) when omitted or enforces uniqueness (`409`).

### 3.11 `PATCH /api/v1/work-orders/:id/parts/:partId` (`200 OK`)
Locks parent row (`FOR UPDATE`), rejects non-`DRAFT` (`409`), validates UOM-quantity compatibility (`422`), updates part fields.

### 3.12 `DELETE /api/v1/work-orders/:id/parts/:partId` (`200 OK`)
Locks parent row (`FOR UPDATE`), rejects non-`DRAFT` (`409`), soft-archives part (`archivedAt = NOW()`) without physical `DELETE`.
