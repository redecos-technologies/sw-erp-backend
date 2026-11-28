# Single Window ERP — Customer Management API (`Stage 2A`)

Base path: `/api/v1/customers`  
Authentication: `Authorization: Bearer <erp_access_jwt>` (`authenticate` + `resolveCompany`)  
Tenant Isolation: Strictly derived from verified JWT `companyId` via `withTenantTransaction` + PostgreSQL `FORCE ROW LEVEL SECURITY`.

---

## 1. Permissions & Role Matrix

| Role ID | Role | `customer:read` (`GET`) | `customer:create` (`POST`) | `customer:update` (`PATCH`) | `customer:archive` (`DELETE`) |
|---:|---|:---:|:---:|:---:|:---:|
| `1` | Owner | Yes | Yes | Yes | Yes |
| `2` | Admin | Yes | Yes | Yes | Yes |
| `3` | Programmer / Planner | Yes | No (`403`) | No (`403`) | No (`403`) |
| `4` | Shop Floor IC | No (`403`) | No (`403`) | No (`403`) | No (`403`) |
| `5` | QC | No (`403`) | No (`403`) | No (`403`) | No (`403`) |
| `6` | Dispatch / Billing | Yes | No (`403`) | No (`403`) | No (`403`) |

Permission keys are seeded in [scripts/seed-permissions.ts](file:///c:/single-window-erp/sw-erp-backend/scripts/seed-permissions.ts).

---

## 2. Data Model, Customer Code Generation & Duplicate Policy

- **Table**: `public.customers` (UUID PK `id`, `company_id` FK -> `companies(id) ON DELETE RESTRICT`, composite unique `(company_id, id)` for future tenant-consistent foreign keys, flat `billing_*` and `shipping_*` columns exposed as structured `billingAddress` / `shippingAddress` objects in JSON).
- **Per-Company Sequence (`public.company_sequences`)**:
  - Format: `CUST-000001`, `CUST-000002`, ...
  - Allocated atomically inside the customer creation transaction via `INSERT ... ON CONFLICT (company_id, entity_key) DO UPDATE SET last_value = last_value + 1 RETURNING last_value`.
  - Concurrency-safe, strictly per-company, never counts rows, never accepts client codes, never changes on update, and never reuses codes of archived customers.
- **Duplicate Prevention Policy**:
  - `customerCode`: Always unique per company (`uq_customers_company_code`).
  - `gstin`: Unique per company when non-null (`idx_customers_company_gstin_unique` partial unique index). Duplicate GSTIN within the same company returns `409 Conflict`. Same GSTIN across different companies is allowed.
  - `customerName`, `email`, `phone`: Not unique (duplicates permitted).
- **GSTIN / PAN Validation**:
  - Basic Indian format validation only (`GSTIN`: `^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$`, `PAN`: `^[A-Z]{5}[0-9]{4}[A-Z]{1}$`), normalized to uppercase. Format validation does not verify government registration status.

---

## 3. Endpoints

### 3.1 `POST /api/v1/customers`
- **Roles**: Owner (`1`), Admin (`2`)
- **Request Body (`createCustomerBodySchema`, `.strict()`)**:
  - `customerName` (string, trimmed `1–150`, **required**)
  - `customerType` (`"COMPANY" | "INDIVIDUAL"`, default `"COMPANY"`)
  - `displayName`, `contactPerson`, `email`, `phone` (`5–30` chars, preserves leading `0` / `+`), `alternatePhone`, `website` (`http://`/`https://`), `gstin`, `pan`, `notes` (all optional/nullable)
  - `billingAddress`, `shippingAddress`: optional/nullable objects with optional/nullable `addressLine1`, `addressLine2`, `city`, `district`, `state`, `stateCode` (2 digits), `postalCode` (`3–12` chars), `country`.
  - Rejects `companyId`, `customerCode`, `createdById`, `updatedById`, `id` with `422`.
- **Response (`201 Created`)**: `{ "success": true, "message": "Customer created successfully", "data": <CustomerDetailDto> }`

### 3.2 `GET /api/v1/customers`
- **Roles**: Owner (`1`), Admin (`2`), Programmer / Planner (`3`), Dispatch / Billing (`6`)
- **Query Params (`listCustomersQuerySchema`, `.strict()`)**:
  - `page` (int `>= 1`, default `1`), `limit` (int `1–100`, default `20`)
  - `search` (matches `customerCode`, `customerName`, `displayName`, `contactPerson`, `email`, `phone`, `gstin`)
  - `status`: `"ACTIVE" | "INACTIVE" | "ALL"` (default `"ACTIVE"` — archived customers excluded by default)
  - `customerType`: `"COMPANY" | "INDIVIDUAL"`
  - `city` (matches `billingCity`), `state` (matches `billingState`), `gstin`
  - `sortBy`: `"customerName" | "customerCode" | "createdAt" | "updatedAt"` (default `"createdAt"`)
  - `sortOrder`: `"asc" | "desc"` (default `"desc"`)
- **Response (`200 OK`)**: `{ "success": true, "data": CustomerListItemDto[], "pagination": { page, limit, totalItems, totalPages } }`

### 3.3 `GET /api/v1/customers/:id`
- **Roles**: Owner (`1`), Admin (`2`), Programmer / Planner (`3`), Dispatch / Billing (`6`)
- **Path Param**: `id` (UUID)
- **Response (`200 OK`)**: `{ "success": true, "data": <CustomerDetailDto> }`
- **Errors**: `401`, `403`, `404` (absent in tenant or belongs to another tenant), `422` (invalid UUID).

### 3.4 `PATCH /api/v1/customers/:id`
- **Roles**: Owner (`1`), Admin (`2`)
- **Behavior**:
  - Omitted fields remain unchanged; `null` clears nullable scalar fields or clears all 8 fields of `billingAddress`/`shippingAddress` when the address object itself is `null`. Passing partial `{ billingAddress: { addressLine1: "..." } }` updates only the supplied address subfields.
  - Rejects empty `{}` body with `400 Bad Request`.
  - Rejects `id`, `companyId`, `customerCode`, `createdAt`, `createdById`, `updatedById`, `archivedAt` with `422`.
  - Setting `status: "INACTIVE"` archives (`archivedAt` set); setting `status: "ACTIVE"` restores (`archivedAt = null`).
- **Response (`200 OK`)**: `{ "success": true, "message": "Customer updated successfully", "data": <CustomerDetailDto> }`

### 3.5 `DELETE /api/v1/customers/:id`
- **Roles**: Owner (`1`), Admin (`2`)
- **Behavior**: Soft-archive only (never physically deletes). Sets `status = "INACTIVE"`, `archivedAt = NOW()`, `updatedById = actor.userId`, preserving all customer data and `customerCode`. Idempotent if already `INACTIVE`.
- **Response (`200 OK`)**: `{ "success": true, "message": "Customer archived successfully" }`

---

## 4. Test Coverage
- Unit/RBAC/schema tests: [src/tests/unit/customers.test.ts](file:///c:/single-window-erp/sw-erp-backend/src/tests/unit/customers.test.ts)
- Live PostgreSQL + RLS + concurrency + HTTP suite: [src/tests/security/customers-security.test.ts](file:///c:/single-window-erp/sw-erp-backend/src/tests/security/customers-security.test.ts)
