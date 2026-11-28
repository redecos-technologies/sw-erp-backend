# Single Window ERP — Machine Management & Maintenance API Specification

**Base Path**: `/api/v1/machines`  
**Stage**: 2B — Machine Master Data, Lifecycle Status Workflow & Maintenance History

---

## 1. Access Control & Permissions

All endpoints require:
1. Valid `erp_access` JWT (`authenticate`)
2. Resolved active tenant context (`resolveCompany`)
3. Role-based authorization (`authorize`) enforced at route and service layers

| Permission Key | Owner (`1`) | Admin (`2`) | Planner (`3`) | Shop Floor (`4`) | QC (`5`) | Dispatch (`6`) |
|---|---|---|---|---|---|---|
| `machine:read` | Yes | Yes | Yes | No (by default) | No | No |
| `machine:create` | Yes | Yes | No | No | No | No |
| `machine:update` | Yes | Yes | No | No | No | No |
| `machine:archive` | Yes | Yes | No | No | No | No |
| `machine:manage-status` | Yes | Yes | No | No | No | No |
| `machine:manage-maintenance` | Yes | Yes | No | No | No | No |

> **Note**: Numeric role IDs (`1`–`6`) remain unchanged. Shop Floor IC write/breakdown access is intentionally withheld until explicitly approved in a dedicated workflow.

---

## 2. Database Schema & Tenant Isolation

- Tables: `public.machines`, `public.machine_status_history`, `public.machine_maintenance_records`
- PostgreSQL **RLS + `FORCE ROW LEVEL SECURITY`** enabled with `tenant_isolation_policy` bound to `app.current_company_id`.
- Runtime database role `sw_erp_app` grants:
  - `machines`: `SELECT, INSERT, UPDATE` (physical `DELETE` denied at database privilege level)
  - `machine_status_history`: `SELECT, INSERT` (append-only audit trail; `UPDATE`/`DELETE` denied)
  - `machine_maintenance_records`: `SELECT, INSERT, UPDATE` (`DELETE` denied)
- Composite foreign keys `(company_id, machine_id)` referencing `machines(company_id, id)` prevent cross-tenant linking at the database level.

---

## 3. Machine Code Generation & Duplicate Policy

- **Code Generation**: Atomically generated on the backend inside the tenant transaction via `public.company_sequences` (`entity_key = 'MACHINE'`) using `INSERT ... ON CONFLICT DO UPDATE` row serialization.
  - Format: `MCH-000001`, `MCH-000002`, ...
  - Client-supplied `machineCode` is rejected (`422`).
  - Codes are permanent and never reused even after archiving or decommissioning.
- **Duplicate Policy**:
  - `machineCode`: unique per company (`uq_machines_company_code`).
  - `serialNumber`: unique per company (case-insensitive via `idx_machines_company_serial_unique` on `(company_id, UPPER(serial_number)) WHERE serial_number IS NOT NULL`). Returns `409 Conflict` within the same company; identical serial numbers across different companies are allowed.
  - `machineName`, `manufacturer`, `model`: non-unique.

---

## 4. Machine Lifecycle Status Model

| Status | Meaning | Transition Targets |
|---|---|---|
| `ACTIVE` | Registered and eligible for future scheduling | `INACTIVE`, `UNDER_MAINTENANCE`, `BREAKDOWN`, `DECOMMISSIONED` |
| `INACTIVE` | Intentionally unavailable / archived | `ACTIVE`, `UNDER_MAINTENANCE`, `DECOMMISSIONED` |
| `UNDER_MAINTENANCE` | Undergoing planned maintenance | `ACTIVE`, `INACTIVE`, `BREAKDOWN`, `DECOMMISSIONED` |
| `BREAKDOWN` | Unavailable due to fault | `ACTIVE`, `UNDER_MAINTENANCE`, `INACTIVE`, `DECOMMISSIONED` |
| `DECOMMISSIONED` | Permanently retired (terminal) | *(none — irreversible)* |

- `reason` is **required** when transitioning to `BREAKDOWN`, `UNDER_MAINTENANCE`, or `DECOMMISSIONED`.
- `PATCH /machines/:id` cannot modify `status`; all lifecycle transitions go through `PATCH /machines/:id/status`, `DELETE /machines/:id`, or `PATCH /machines/:id/restore`.
- Every status transition appends an immutable row to `machine_status_history` recording `previousStatus`, `newStatus`, `reason`, `notes`, `changedById`, and `changedAt`.
- Creating or updating a maintenance record does **not** implicitly change `machines.status`.

---

## 5. Specifications JSONB Schema (`schemaVersion: 1`)

Validated strictly via `machineSpecificationsSchema` (unknown keys rejected with `422`, consistent units: lengths in `mm`, speeds in `RPM`, weight in `kg`, power in `kW`):

```json
{
  "schemaVersion": 1,
  "axes": 3,
  "xTravelMm": 762,
  "yTravelMm": 406,
  "zTravelMm": 508,
  "spindleMaxRpm": 8100,
  "tableSizeMm": "914 x 356",
  "maxWorkpieceWeightKg": 1361,
  "controllerBrand": "Haas",
  "controllerModel": "NGC",
  "toolMagazineCapacity": 20,
  "chuckSizeMm": 210,
  "swingDiameterMm": 400,
  "maxTurningLengthMm": 600,
  "wireDiameterMm": 0.25,
  "powerRatingKw": 22.4,
  "coolantType": "Flood + TSC",
  "notes": "20-pocket side-mount tool changer"
}
```

- **PATCH semantics for `specifications`**: Sending an object merges provided sub-keys onto existing `specifications`; passing `null` for a specific key removes that key; passing `specifications: null` clears all specifications.

---

## 6. Implemented Endpoints

### 6.1 `POST /api/v1/machines`
- **Roles**: Owner (`1`), Admin (`2`)
- **Validations**:
  - `machineName` required (1–150 trimmed chars)
  - `machineType`: `VMC | HMC | CNC_MILLING | CNC_LATHE | WIRE_EDM | EDM | SURFACE_GRINDING | CYLINDRICAL_GRINDING | DRILLING | BORING | LASER_CUTTING | OTHER`
  - `machineCategory` (optional): `MILLING | TURNING | EDM | GRINDING | DRILLING | BORING | FABRICATION | OTHER`
  - Strict `YYYY-MM-DD` calendar dates (`commissioningDate >= installationDate`, `warrantyEndDate >= warrantyStartDate`)
  - `purchaseCost`: non-negative decimal string (`^\d{1,12}(\.\d{1,2})?$`), stored as PostgreSQL `DECIMAL(14,2)`
  - `currencyCode`: 3-letter ISO-4217 uppercase (`INR`, `USD`, ...)
- **Response (`201 Created`)**: Full `MachineDetailDto` with generated `machineCode` and `status: "ACTIVE"`.

### 6.2 `GET /api/v1/machines`
- **Roles**: Owner (`1`), Admin (`2`), Planner (`3`)
- **Query Params**: `page` (`1`), `limit` (`20`, max `100`), `search` (`machineCode | machineName | manufacturer | model | serialNumber`), `machineType`, `machineCategory`, `manufacturer`, `locationName`, `status` (`ACTIVE | INACTIVE | UNDER_MAINTENANCE | BREAKDOWN | DECOMMISSIONED | ALL`), `includeArchived` (`true | false`), `sortBy` (`machineCode | machineName | machineType | createdAt | updatedAt`), `sortOrder` (`asc | desc`).
- **Default Behavior**: Excludes archived machines (`archivedAt IS NOT NULL`) unless `status` or `includeArchived=true` requests them.
- **Response (`200 OK`)**: `{ success: true, data: MachineListItemDto[], pagination: { page, limit, totalItems, totalPages } }`.

### 6.3 `GET /api/v1/machines/:id`
- **Roles**: Owner (`1`), Admin (`2`), Planner (`3`)
- **Response (`200 OK`)**: Full `MachineDetailDto`. Includes `maintenanceSummary` (`totalRecords`, `openCount`, `inProgressCount`, `completedCount`, `latestReportedAt`) **only** when at least one maintenance record exists. Returns `404` if missing or owned by another company, `422` if `:id` is not a UUID.

### 6.4 `PATCH /api/v1/machines/:id`
- **Roles**: Owner (`1`), Admin (`2`)
- **Behavior**: Partial update; rejects empty `{}` (`400`) and protected fields (`id`, `companyId`, `machineCode`, `status`, `archivedAt`, audit fields -> `422`). Validates combined date rules against persisted fields.

### 6.5 `DELETE /api/v1/machines/:id`
- **Roles**: Owner (`1`), Admin (`2`)
- **Behavior**: Soft-archives the machine (`archivedAt = NOW()`, transitions non-decommissioned machines to `INACTIVE` and logs `MachineStatusHistory`). Preserves `machineCode`, status logs, and maintenance history. Idempotent on already-archived records.
- **Response (`200 OK`)**: `{ success: true, message: "Machine archived successfully" }`.

### 6.6 `PATCH /api/v1/machines/:id/restore`
- **Roles**: Owner (`1`), Admin (`2`)
- **Request Body (optional)**: `{ "reason": "...", "notes": "..." }`
- **Behavior**: Restores an archived/inactive machine to `ACTIVE` and clears `archivedAt`, preserving `machineCode` and appending `MachineStatusHistory`. Rejects restoring `DECOMMISSIONED` machines (`409`).

### 6.7 `PATCH /api/v1/machines/:id/status`
- **Roles**: Owner (`1`), Admin (`2`)
- **Request Body**: `{ "status": "UNDER_MAINTENANCE", "reason": "Scheduled spindle maintenance", "notes": "..." }`
- **Behavior**: Validates lifecycle state transition matrix, enforces required `reason` for `BREAKDOWN`, `UNDER_MAINTENANCE`, and `DECOMMISSIONED`, updates `machines.status`, and writes immutable `MachineStatusHistory`.

### 6.8 `GET /api/v1/machines/:id/status-history`
- **Roles**: Owner (`1`), Admin (`2`), Planner (`3`)
- **Query Params**: `page`, `limit`, `sortOrder` (`asc | desc`, default `desc`).
- **Response (`200 OK`)**: Paginated list of status transitions for the tenant machine.

### 6.9 `POST /api/v1/machines/:id/maintenance`
- **Roles**: Owner (`1`), Admin (`2`)
- **Request Body**: `maintenanceType` (`PREVENTIVE | BREAKDOWN | REPAIR | INSPECTION | OTHER`), `title`, `description`, `reportedAt` (ISO datetime), `startedAt`, `completedAt`, `downtimeMinutes`, `cost` (decimal string), `currencyCode`, `nextMaintenanceDate` (`YYYY-MM-DD`), `status` (`OPEN | IN_PROGRESS | COMPLETED | CANCELLED`, default `OPEN`), `resolutionNotes`, `notes`.
- **Rules**: Rejects logging maintenance on `DECOMMISSIONED` machines (`409`); requires `resolutionNotes` when `status = "COMPLETED"`; enforces `completedAt >= startedAt`; preserves `machines.status` unless explicitly transitioned via `/status`.

### 6.10 `GET /api/v1/machines/:id/maintenance`
- **Roles**: Owner (`1`), Admin (`2`), Planner (`3`)
- **Query Params**: `page`, `limit`, `maintenanceType`, `status`, `fromDate`, `toDate`, `sortOrder` (`asc | desc`).

### 6.11 `GET /api/v1/machines/:id/maintenance/:maintenanceId`
- **Roles**: Owner (`1`), Admin (`2`), Planner (`3`)
- **Behavior**: Verifies tenant ownership and that `maintenanceId` belongs to `:id`; returns `404` otherwise.

### 6.12 `PATCH /api/v1/machines/:id/maintenance/:maintenanceId`
- **Roles**: Owner (`1`), Admin (`2`)
- **Rules**: Rejects empty `{}` (`400`) and protected fields (`reportedById`, `reportedAt`, `companyId`, `machineId` -> `422`). `COMPLETED` and `CANCELLED` records are immutable (`409`). Transitioning to `COMPLETED` requires `resolutionNotes` and sets `completedAt` (must be `>= startedAt`).
