# Stage 3A Work Order Module — Postman Testing Guide

Import [WORK_ORDER_POSTMAN_COLLECTION.json](file:///c:/single-window-erp/sw-erp-backend/docs/WORK_ORDER_POSTMAN_COLLECTION.json) into Postman or execute the sequence manually using `baseUrl = http://localhost:5000/api/v1` and an Owner/Admin `accessToken`.

## End-to-End Test Sequence

1. **Precondition**: Ensure an `ACTIVE` customer exists (`customerId` via `GET {{baseUrl}}/customers`).
2. **Create DRAFT Work Order (`POST /work-orders`)**: Creates `WO-000001` (with `0` or more parts; `dueDate` is an optional order-level reference). Save `data.id` as `workOrderId`.
3. **Add Parts (`POST /work-orders/:id/parts`)**:
   - Add Position 1 (`unitOfMeasure: "NOS"`, integer `requiredQuantity: "25"`, `priority: "STRICT"`, `dueDate: "2026-12-20"`).
   - Add Position 2 (`unitOfMeasure: "KG"`, decimal `requiredQuantity: "14.750"`, `priority: "URGENT"`, `dueDate: "2026-12-12"`).
   - Negative check: sending `"10.5"` with `"NOS"` returns `422 Unprocessable Entity`, and omitting `priority`/`dueDate` returns `422`.
4. **Update & Soft-Delete DRAFT Part**:
   - `PATCH /work-orders/:id/parts/:partId` -> updates `drawingRevision`.
   - `DELETE /work-orders/:id/parts/:partId` -> soft-archives (`archivedAt`), hidden from `GET /work-orders/:id/parts`.
5. **Release Work Order (`POST /work-orders/:id/release`)**:
   - Negative check: releasing a WO with 0 active parts returns `409 Conflict`.
   - Releasing with >=1 active part sets `status = "RELEASED"`, `releasedById`, `releasedAt`.
6. **Restricted Post-Release Editing (`PATCH /work-orders/:id`)**:
   - Negative check: changing `title`, `customerId`, `orderDate`, or adding/editing/removing parts returns `409 Conflict`.
   - Allowed update: updating `dueDate` (optional reference), `customerPoNumber`, `customerPoDate`, or `notes` returns `200 OK`; sending header `priority` returns `422`.
7. **Summary & Search (`GET /work-orders/summary`, `GET /work-orders?search=...`)**: Verify KPIs and search by `partNumber` / `workOrderNumber`.
8. **Audited Cancellation (`POST /work-orders/:id/cancel`)**:
   - Negative check: `{}` returns `422`.
   - Providing `cancellationReason` transitions to `CANCELLED` (read-only afterwards -> `409` on any subsequent mutation).
