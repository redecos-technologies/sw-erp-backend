# Global Timezone-Aware Timestamp Architecture — Single Window ERP

**Status:** Implemented & Live PostgreSQL Verified (`20261209120000_global_timezone_standard`)  
**Applies to:** `sw-erp-backend` & `precision-works-erp` (all current and future modules)

---

## 1. Core Architectural Principles

1. **UTC Instant Storage:** Every actual event timestamp is stored as an unambiguous instant in PostgreSQL `TIMESTAMPTZ(3)` (Prisma `DateTime @db.Timestamptz(3)`).
2. **PostgreSQL Session Alignment:** The backend `pg.Pool` forces `options: '-c TimeZone=UTC'` (`src/infrastructure/prisma/prisma-client.ts`) so PostgreSQL session operations (`NOW()`, `CURRENT_TIMESTAMP`, `@default(now())`, `@updatedAt`) and JavaScript `Date` objects align deterministically on UTC regardless of OS/server local timezone.
3. **ISO-8601 Explicit API Contract:**
   - **API Responses:** Canonical UTC ISO-8601 strings with `Z` and millisecond precision (`2026-12-09T05:00:00.000Z`).
   - **API Inputs:** Must include explicit timezone (`Z` or `±HH:MM`, e.g. `2026-12-09T10:30:00+05:30`), validated with `utcTimestampStringSchema` / `utcTimestampSchema` and normalized to UTC instants before persistence. Ambiguous timezone-free datetime strings (e.g. `2026-12-09T10:30:00`) are rejected (`422`).
4. **IANA Company Timezone (`companies.timezone`):** Stored as an IANA identifier (e.g. `Asia/Kolkata`, `Asia/Dubai`, `Europe/London`, `America/New_York`, `UTC`), validated via `ianaTimeZoneSchema` (`Intl.DateTimeFormat`), defaulting to `Asia/Kolkata` when unspecified. Numeric offsets (`+05:30`) and abbreviations (`IST`, `EST`) are rejected.
5. **User Personal Display Preference (`users.timezone`, `users.time_format`):** Optional user-level IANA override and `24h` / `12h` clock preference, controlling **presentation only** without altering stored UTC instants.
   - **Precedence:** `user.timezone` (if valid IANA) → `company.timezone` (if valid IANA) → `'Asia/Kolkata'` fallback (`resolveEffectiveTimeZone` / `resolveDisplayTimezone`).
6. **Preserved Calendar `DATE` and Recurring Local `TIME`:** Pure calendar dates use PostgreSQL `DATE` (`@db.Date`, exchanged as `YYYY-MM-DD`) and recurring shift clock schedules use `HH:mm` text (`shift_definitions.start_time` / `end_time`, `shift_schedules.*_snapshot`) resolved dynamically against `company.timezone` (`resolveLocalScheduleOccurrenceToUtc`).
7. **Zero Historical Timestamp Distortion:** All prior migrations from Stage 1A forward already defined timestamp columns as `TIMESTAMPTZ` under `-c TimeZone=UTC`; migration `20261209120000_global_timezone_standard` narrowed precision cleanly to `TIMESTAMPTZ(3)` without reinterpreting or shifting historical instants.

---

## 2. Complete Database Timestamp, Date & Time Inventory (PostgreSQL `public` schema)

Verified directly against live PostgreSQL `information_schema.columns` and `prisma/schema/schema.prisma`.

| Table | Column | Prisma Field | PostgreSQL Type | Business Meaning | Classification | Treatment | Historical Timezone | Risk |
|---|---|---|---|---|---|---|---|---|
| `companies` | `timezone` | `timezone` | `text` | Company IANA timezone (`DEFAULT 'Asia/Kolkata'`) | Config | Validated IANA identifier | Known (`Asia/Kolkata` default) | Low |
| `companies` | `created_at`, `updated_at` | `createdAt`, `updatedAt` | `timestamptz(3)` | Tenant lifecycle instants | Instant | Standardized `TIMESTAMPTZ(3)` | Known (UTC) | Low |
| `users` | `timezone` | `timezone` | `text` | Optional user IANA display override | Config | Nullable validated IANA identifier | Known (`NULL` default) | Low |
| `users` | `time_format` | `timeFormat` | `text` | User clock preference (`'24h' \| '12h'`) | Config | CHECK `'12h' \| '24h'` | Known (`'24h'` default) | Low |
| `users` | `last_login_at`, `created_at`, `updated_at` | `lastLoginAt`, `createdAt`, `updatedAt` | `timestamptz(3)` | Auth login & record timestamps | Instant | Standardized `TIMESTAMPTZ(3)` | Known (UTC) | Low |
| `user_devices` | `approved_at`, `rejected_at`, `revoked_at`, `registered_at`, `last_used_at`, `created_at`, `updated_at` | `approvedAt`, `rejectedAt`, `revokedAt`, `registeredAt`, `lastUsedAt`, `createdAt`, `updatedAt` | `timestamptz(3)` | Device approval & usage lifecycle | Instant | Standardized `TIMESTAMPTZ(3)` | Known (UTC) | Low |
| `user_sessions` | `revoked_at`, `last_activity_at`, `expires_at`, `created_at`, `updated_at` | `revokedAt`, `lastActivityAt`, `expiresAt`, `createdAt`, `updatedAt` | `timestamptz(3)` | Session validity & revocation instants | Instant | Standardized `TIMESTAMPTZ(3)` | Known (UTC) | Low |
| `refresh_tokens` | `expires_at`, `used_at`, `revoked_at`, `created_at` | `expiresAt`, `usedAt`, `revokedAt`, `createdAt` | `timestamptz(3)` | Token rotation lifecycle instants | Instant | Standardized `TIMESTAMPTZ(3)` | Known (UTC) | Low |
| `webauthn_challenges` | `expires_at`, `consumed_at`, `created_at` | `expiresAt`, `consumedAt`, `createdAt` | `timestamptz(3)` | Ephemeral challenge expiry/use | Instant | Standardized `TIMESTAMPTZ(3)` | Known (UTC) | Low |
| `permissions` | `created_at` | `createdAt` | `timestamptz(3)` | Global RBAC catalog creation | Instant | Standardized `TIMESTAMPTZ(3)` | Known (UTC) | Low |
| `company_sequences` | `updated_at` | `updatedAt` | `timestamptz(3)` | Last sequence counter increment | Instant | Standardized `TIMESTAMPTZ(3)` | Known (UTC) | Low |
| `customers` | `archived_at`, `created_at`, `updated_at` | `archivedAt`, `createdAt`, `updatedAt` | `timestamptz(3)` | Customer master lifecycle | Instant | Standardized `TIMESTAMPTZ(3)` | Known (UTC) | Low |
| `gst_cache` | `last_verified_at`, `created_at`, `updated_at` | `lastVerifiedAt`, `createdAt`, `updatedAt` | `timestamptz(3)` | GSTIN cache verification instant | Instant | Standardized `TIMESTAMPTZ(3)` | Known (UTC) | Low |
| `machines` | `purchase_date`, `install_date`, `warranty_start`, `warranty_end` | `purchaseDate`, `installDate`, `warrantyStart`, `warrantyEnd` | `date` | Asset/warranty calendar dates | Date-only | Preserved `DATE` (`YYYY-MM-DD`) | N/A | Low |
| `machines` | `archived_at`, `created_at`, `updated_at` | `archivedAt`, `createdAt`, `updatedAt` | `timestamptz(3)` | Machine master lifecycle instants | Instant | Standardized `TIMESTAMPTZ(3)` | Known (UTC) | Low |
| `machine_attribute_definitions` | `created_at`, `updated_at` | `createdAt`, `updatedAt` | `timestamptz(3)` | Custom attribute schema lifecycle | Instant | Standardized `TIMESTAMPTZ(3)` | Known (UTC) | Low |
| `machine_filter_sets` | `created_at`, `updated_at` | `createdAt`, `updatedAt` | `timestamptz(3)` | Saved filter set lifecycle | Instant | Standardized `TIMESTAMPTZ(3)` | Known (UTC) | Low |
| `machine_status_history` | `changed_at` | `changedAt` | `timestamptz(3)` | Append-only machine status transition | Instant | Standardized `TIMESTAMPTZ(3)` | Known (UTC) | Low |
| `machine_maintenance_records` | `next_maintenance_date` | `nextMaintenanceDate` | `date` | Scheduled maintenance due calendar day | Date-only | Preserved `DATE` (`YYYY-MM-DD`) | N/A | Low |
| `machine_maintenance_records` | `reported_at`, `started_at`, `completed_at`, `created_at`, `updated_at` | `reportedAt`, `startedAt`, `completedAt`, `createdAt`, `updatedAt` | `timestamptz(3)` | Maintenance event timestamps | Instant | Standardized `TIMESTAMPTZ(3)` | Known (UTC) | Low |
| `tools` | `archived_at`, `created_at`, `updated_at` | `archivedAt`, `createdAt`, `updatedAt` | `timestamptz(3)` | Physical tool lifecycle instants | Instant | Standardized `TIMESTAMPTZ(3)` | Known (UTC) | Low |
| `tool_allocations` | `allocated_at`, `actual_start_time`, `actual_end_time`, `created_at`, `updated_at` | `allocatedAt`, `actualStartTime`, `actualEndTime`, `createdAt`, `updatedAt` | `timestamptz(3)` | Tool allocation & floor use instants | Instant | Standardized `TIMESTAMPTZ(3)` | Known (UTC) | Low |
| `tool_history` | `event_date`, `created_at` | `eventDate`, `createdAt` | `timestamptz(3)` | Append-only tool life/resharpening log | Instant | Standardized `TIMESTAMPTZ(3)` (`serviceDate` resolved via `zonedWallTimeToUtc` in company timezone) | Known (UTC) | Low |
| `work_orders` | `customer_po_date`, `order_date`, `due_date` | `customerPoDate`, `orderDate`, `dueDate` | `date` | Commercial & manufacturing calendar dates | Date-only | Preserved `DATE` (`YYYY-MM-DD`) | N/A | Low |
| `work_orders` | `released_at`, `cancelled_at`, `created_at`, `updated_at` | `releasedAt`, `cancelledAt`, `createdAt`, `updatedAt` | `timestamptz(3)` | Order release, cancellation, audit instants | Instant | Standardized `TIMESTAMPTZ(3)` | Known (UTC) | Low |
| `work_order_parts` | `due_date` | `dueDate` | `date` | Part due calendar date (`getDateKeyInTimeZone` used for overdue checks) | Date-only | Preserved `DATE` (`YYYY-MM-DD`) | N/A | Low |
| `work_order_parts` | `archived_at`, `created_at`, `updated_at` | `archivedAt`, `createdAt`, `updatedAt` | `timestamptz(3)` | Part lifecycle instants | Instant | Standardized `TIMESTAMPTZ(3)` | Known (UTC) | Low |
| `shift_definitions` | `start_time`, `end_time` | `startTime`, `endTime` | `text` (`HH:mm`) | Recurring local shop-floor wall clock times | Local time | Preserved `HH:mm` + `company.timezone` | N/A | Low |
| `shift_definitions` | `created_at`, `updated_at` | `createdAt`, `updatedAt` | `timestamptz(3)` | Shift definition lifecycle | Instant | Standardized `TIMESTAMPTZ(3)` | Known (UTC) | Low |
| `shift_weekly_template_slots` | `created_at`, `updated_at` | `createdAt`, `updatedAt` | `timestamptz(3)` | Weekly template lifecycle | Instant | Standardized `TIMESTAMPTZ(3)` | Known (UTC) | Low |
| `shift_schedules` | `schedule_date` | `scheduleDate` | `date` | Factory calendar day for shift occurrence | Date-only | Preserved `DATE` (`YYYY-MM-DD`) | N/A | Low |
| `shift_schedules` | `start_time_snapshot`, `end_time_snapshot` | `startTimeSnapshot`, `endTimeSnapshot` | `text` (`HH:mm`) | Snapshot of local shift wall clock times | Local time | Preserved `HH:mm` + `resolveLocalScheduleOccurrenceToUtc` | N/A | Low |
| `shift_schedules` | `created_at`, `updated_at` | `createdAt`, `updatedAt` | `timestamptz(3)` | Schedule assignment lifecycle | Instant | Standardized `TIMESTAMPTZ(3)` | Known (UTC) | Low |
| `qc_submissions` | `submission_date` | `submissionDate` | `date` | QC submission factory calendar date | Date-only | Preserved `DATE` (`YYYY-MM-DD`) | N/A | Low |
| `qc_submissions` | `created_at`, `updated_at` | `createdAt`, `updatedAt` | `timestamptz(3)` | Submission lifecycle instants | Instant | Standardized `TIMESTAMPTZ(3)` | Known (UTC) | Low |
| `qc_pieces` | `invoiced_at`, `last_inspected_at`, `created_at`, `updated_at` | `invoicedAt`, `lastInspectedAt`, `createdAt`, `updatedAt` | `timestamptz(3)` | Inspection & invoicing instants | Instant | Standardized `TIMESTAMPTZ(3)` | Known (UTC) | Low |
| `qc_piece_inspections` | `inspected_at` | `inspectedAt` | `timestamptz(3)` | Immutable QC piece inspection instant | Instant | Standardized `TIMESTAMPTZ(3)` | Known (UTC) | Low |
| `production_plans` | `created_at`, `updated_at` | `createdAt`, `updatedAt` | `timestamptz(3)` | Plan header lifecycle instants | Instant | Standardized `TIMESTAMPTZ(3)` | Known (UTC) | Low |
| `production_plan_revisions` | `released_at`, `cancelled_at`, `created_at`, `updated_at` | `releasedAt`, `cancelledAt`, `createdAt`, `updatedAt` | `timestamptz(3)` | Revision release/cancellation/audit instants | Instant | Standardized `TIMESTAMPTZ(3)` | Known (UTC) | Low |
| `production_operations` | `archived_at`, `created_at`, `updated_at` | `archivedAt`, `createdAt`, `updatedAt` | `timestamptz(3)` | Operation lifecycle instants | Instant | Standardized `TIMESTAMPTZ(3)` | Known (UTC) | Low |
| `production_operation_tool_requirements` | `archived_at`, `created_at`, `updated_at` | `archivedAt`, `createdAt`, `updatedAt` | `timestamptz(3)` | Requirement lifecycle instants | Instant | Standardized `TIMESTAMPTZ(3)` | Known (UTC) | Low |
| `production_operation_attachments` | `archived_at`, `created_at`, `updated_at` | `archivedAt`, `createdAt`, `updatedAt` | `timestamptz(3)` | Attachment metadata lifecycle | Instant | Standardized `TIMESTAMPTZ(3)` | Known (UTC) | Low |
| `production_batches` | `created_at`, `updated_at` | `createdAt`, `updatedAt` | `timestamptz(3)` | Batch creation/update instants | Instant | Standardized `TIMESTAMPTZ(3)` | Known (UTC) | Low |
| `production_plan_audit_events` | `created_at` | `createdAt` | `timestamptz(3)` | Immutable audit event timestamp | Instant | Standardized `TIMESTAMPTZ(3)` | Known (UTC) | Low |

*(Note: `_prisma_migrations` internal Prisma columns `started_at`, `finished_at`, `rolled_back_at` remain Prisma-managed `timestamptz(6)` and must not be altered.)*

**Zero `TIMESTAMP WITHOUT TIME ZONE` columns exist in `public`.** No columns require manual historical timezone inference or conversion.

---

## 3. Preserved `DATE` and Local `TIME` Exceptions

- **Calendar `DATE` columns (`@db.Date`, `YYYY-MM-DD`):**
  - `machines`: `purchase_date`, `install_date`, `warranty_start`, `warranty_end`
  - `machine_maintenance_records`: `next_maintenance_date`
  - `work_orders`: `customer_po_date`, `order_date`, `due_date`
  - `work_order_parts`: `due_date`
  - `shift_schedules`: `schedule_date`
  - `qc_submissions`: `submission_date`
  - **Rule:** Never pass `YYYY-MM-DD` through local timezone constructors (`new Date(y, m, d)`) or convert to `TIMESTAMPTZ`; "today" defaults and overdue checks compute the current calendar day in `company.timezone` (`getDateKeyInTimeZone` backend / `getTodayDateKeyInTimeZone` frontend).
- **Recurring Local `TIME` fields (`HH:mm` string):**
  - `shift_definitions`: `start_time`, `end_time`
  - `shift_schedules`: `start_time_snapshot`, `end_time_snapshot`
  - **Rule:** When resolving an actual shift occurrence (`GET /api/v1/shifts/timeline`), combine `scheduleDate` (`YYYY-MM-DD`), `startTime`/`endTime`, `isOvernight`, and `company.timezone` via `resolveLocalScheduleOccurrenceToUtc` to emit exact DST-safe `startAtUtc` / `endAtUtc` ISO instants.

---

## 4. Backend & Frontend Implementation Contracts

### Backend (`sw-erp-backend/src/shared/utils/datetime.ts`)
- `isValidIanaTimeZone` / `ianaTimeZoneSchema`: rejects offsets, abbreviations, and unknown zones.
- `utcTimestampStringSchema` / `utcTimestampSchema` / `parseExplicitIsoTimestamp`: accepts ISO-8601 strings with explicit `Z` or `±HH:MM`, converts to UTC `Date`, rejects timezone-free datetime strings.
- `getDateKeyInTimeZone`: returns `YYYY-MM-DD` in the company's timezone for overdue checks (`work-orders.repository.ts`, `production-plans.repository.ts`) and default calendar dates (`work-orders.service.ts`, `qc.service.ts`).
- `zonedWallTimeToUtc` & `resolveDayRangeInTimeZoneToUtc`: maps local day filters (`fromDate`..`toDate` on `reportedAt` / `eventDate`) and `serviceDate` (`tools.service.ts` `createResharpeningRecord`) accurately across DST boundaries.
- `resolveLocalScheduleOccurrenceToUtc`: computes DST-aware UTC occurrence bounds (`startAtUtc`, `endAtUtc`) for regular and overnight shifts.

### Tenant Security & Endpoints
- `companies.timezone` and `users.timezone` / `users.time_format` are enforced strictly via authenticated tenant context (`executeTenantTransaction` / `withTenantTransaction` + PostgreSQL RLS + `FORCE ROW LEVEL SECURITY`).
- `GET/PATCH /api/v1/companies/me`: Owner/Admin company timezone configuration (`updateCompanyBodySchema` + `ianaTimeZoneSchema`).
- `GET/PATCH /api/v1/users/me/preferences`: Personal `timezone` override (nullable) and `timeFormat` (`'24h' | '12h'`), computing `effectiveTimezone` server-side. Client-supplied `companyId` or unauthorized overrides are rejected.

### Frontend (`precision-works-erp/src/lib/datetime.ts` & `src/hooks/use-datetime-format.ts`)
- `resolveDisplayTimezone` / `resolveEffectiveTimeZone`: resolves `userTimezone ?? companyTimezone ?? 'Asia/Kolkata'`.
- `formatDateTime`, `formatDate`, `formatTime`, `formatTimestampWithTimezone`, `formatRelativeTime`, `formatDateOnly`, `getTodayDateKeyInTimeZone`, `compareTimestampsChronologically`.
- `parseUtcTimestamp` explicitly requires `Z` or `±HH:MM`; ambiguous timezone-free strings return `null` (`"—"`) rather than assuming browser local time.
- Components consume `useDateTimeFormatter()` backed by `ErpContext` (`userTimezone`, `companyTimezone`, `timeFormat`), ensuring Work Orders, Planning, Batches, QC, Machines, Tools, Sessions, Devices, Invoices, and Dispatch use one consistent formatting pipeline.

---

## 5. Historical Data Migration & Rollback Strategy

### Migration Applied: `prisma/migrations/20261209120000_global_timezone_standard/migration.sql`
- Executed as `sw_erp_migrator` via `MIGRATION_DATABASE_URL`:
  1. Added `companies.timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata'` + `CHECK (btrim("timezone") <> '')`.
  2. Added `users.timezone TEXT` + `users.time_format TEXT NOT NULL DEFAULT '24h'` + `CHECK` constraints.
  3. Standardized all actual event timestamp columns to `TIMESTAMPTZ(3)` via `ALTER TABLE ... ALTER COLUMN ... TYPE TIMESTAMPTZ(3)`.
  4. Preserved all RLS policies, `FORCE ROW LEVEL SECURITY`, indexes, foreign keys, `DATE` columns, and `HH:mm` shift time columns.
- **Data Integrity:** All tables were originally created with PostgreSQL `TIMESTAMPTZ` (default precision `6`) under session `TimeZone=UTC`. Narrowing precision to `(3)` preserves every existing instant without shifting offsets.

### Rollback & Recovery Strategy
Before running any forward migration in production, take a logical `pg_dump` snapshot. If rollback is ever required:
```sql
BEGIN;
ALTER TABLE "public"."users"
  DROP CONSTRAINT IF EXISTS "chk_users_time_format",
  DROP CONSTRAINT IF EXISTS "chk_users_timezone_non_empty",
  DROP COLUMN IF EXISTS "time_format",
  DROP COLUMN IF EXISTS "timezone";

ALTER TABLE "public"."companies"
  DROP CONSTRAINT IF EXISTS "chk_companies_timezone_non_empty",
  DROP COLUMN IF EXISTS "timezone";
-- TIMESTAMPTZ(3) -> TIMESTAMPTZ(6) restoration per table only if strict precision rollback is needed
COMMIT;
```

---

## 6. Developer Checklist for Future Modules

1. **New Event Timestamp Columns:** Always define `DateTime @db.Timestamptz(3)` (and `TIMESTAMPTZ(3)` in SQL migrations). Never use `TIMESTAMP` without `TIME ZONE` or string timestamps.
2. **New Calendar Dates / Local Schedules:** Use `@db.Date` for calendar dates and `HH:mm` strings for recurring local schedules paired with `getCompanyTimeZoneInTx` + `zonedWallTimeToUtc` / `getDateKeyInTimeZone`.
3. **New Request Schemas:** Use `utcTimestampStringSchema` / `utcTimestampSchema` for event timestamps and `ianaTimeZoneSchema` for timezones.
4. **Frontend Displays & Defaults:** Use `useDateTimeFormatter()` (`formatDateTime`, `formatDate`, `formatTime`, `formatTimestampWithTimezone`, `formatDateOnly`, `getTodayDateKey`) — never `.slice(0, 10)` on ISO instants or `new Date().toISOString().slice(0, 10)` for local business dates.
