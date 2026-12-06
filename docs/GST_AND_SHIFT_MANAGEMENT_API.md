# GSTIN Lookup Cache & Shift Management API Documentation

## 1. Internal GSTIN Cache (`/api/v1/gst`)

- **Authorization**: Authenticated (`erp_access`) + `resolveCompany` + Owner (1) / Admin (2) only (`403` for Roles 3–6, `401` when unauthenticated).
- **Tenant Isolation**: `gst_cache` enforces `FORCE ROW LEVEL SECURITY` (`company_id = current_setting('app.current_company_id')`). No cross-tenant cache leakage exists for manually entered customer details.
- **External Provider Status**: Disabled (`DisabledExternalGstProvider`); zero paid API calls occur.

### `GET /api/v1/gst/lookup/:gstin`
- Normalizes `gstin` (`trim`, strip spaces, uppercase) and validates against Indian 15-character GSTIN format (`422` on malformed input).
- Searches `gst_cache` inside `withTenantTransaction`.
- Returns `{ found: true, normalizedGstin, message, record }` on hit, or `{ found: false, normalizedGstin, message, record: null }` on miss.
- Creating/updating a Customer (`POST /api/v1/customers`, `PATCH /api/v1/customers/:id`) transactionally upserts `MANUAL` / `UNVERIFIED` GST records into `gst_cache` and never overwrites `VERIFIED` entries.

---

## 2. Shift Management & Scheduling (`/api/v1/shifts`)

- **Authorization**:
  - Read endpoints (`GET`): Owner (1), Admin (2).
  - Write/configure endpoints (`POST`, `PUT`, `PATCH`): Admin (2) only (`403` for Owner and Roles 3–6).
- **Tables**: `shift_definitions`, `shift_weekly_template_slots`, `shift_schedules` (all `FORCE ROW LEVEL SECURITY`, no `DELETE` granted to `sw_erp_app`).

### Endpoints
1. `GET /api/v1/shifts/definitions?activeOnly=true&search=...` — List shift definitions.
2. `POST /api/v1/shifts/definitions` — Create shift definition (`shiftCode`, `shiftName`, `startTime`, `endTime`, `colorHex`, `description`). Supports overnight shifts (`endTime < startTime`).
3. `PATCH /api/v1/shifts/definitions/:id` — Edit shift definition or activate/deactivate without mutating historical `shift_schedules` snapshots.
4. `GET /api/v1/shifts/templates?templateName=DEFAULT` — Read 7-day weekly & weekend template.
5. `PUT /api/v1/shifts/templates` — Configure weekday/weekend template slots; validates midnight spillover overlaps across day boundaries.
6. `POST /api/v1/shifts/templates/apply` — Materialize weekly template across `[startDate, endDate]` (`preserveOverrides` defaults `true`).
7. `GET /api/v1/shifts/schedules?startDate=YYYY-MM-DD&endDate=YYYY-MM-DD` — Retrieve scheduled shifts and `isUnscheduled` day flags.
8. `POST /api/v1/shifts/schedules` — Assign shifts directly to a date or range with cross-midnight conflict checks.
9. `PUT /api/v1/shifts/schedules/override` — Override shifts (or pass empty array `[]` to clear/mark off) for a single date without affecting recurring template or other dates.
10. `GET /api/v1/shifts/timeline?date=YYYY-MM-DD` — Return full 24-hour (`00:00`–`24:00`) timeline segments (including overnight carry-over from `date - 1` and explicit `Unscheduled` gaps) + shift legend.
