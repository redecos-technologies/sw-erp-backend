-- ================================================================
-- Global Timezone-Aware Timestamp Standard
--   1. Add IANA company timezone configuration (`companies.timezone`, default `Asia/Kolkata`)
--   2. Add optional user timezone override (`users.timezone`) and time format preference (`users.time_format`)
--   3. Standardize all actual event timestamp columns to TIMESTAMPTZ(3)
--      (All existing event timestamps in this database were already created as TIMESTAMPTZ
--       with -c TimeZone=UTC; narrowing precision from 6 to 3 preserves all UTC instants.)
--   4. Preserve calendar DATE and local HH:mm time-of-day columns unchanged.
-- Executed as sw_erp_migrator via MIGRATION_DATABASE_URL.
-- ================================================================

-- 1. Company timezone (IANA identifier, default 'Asia/Kolkata')
ALTER TABLE "public"."companies"
  ADD COLUMN "timezone" TEXT NOT NULL DEFAULT 'Asia/Kolkata';

ALTER TABLE "public"."companies"
  ADD CONSTRAINT "chk_companies_timezone_non_empty"
  CHECK (btrim("timezone") <> '');

-- 2. User personal timezone override (nullable) and 12h/24h time format preference
ALTER TABLE "public"."users"
  ADD COLUMN "timezone" TEXT,
  ADD COLUMN "time_format" TEXT NOT NULL DEFAULT '24h';

ALTER TABLE "public"."users"
  ADD CONSTRAINT "chk_users_timezone_non_empty"
  CHECK ("timezone" IS NULL OR btrim("timezone") <> ''),
  ADD CONSTRAINT "chk_users_time_format"
  CHECK ("time_format" IN ('12h', '24h'));

-- 3. Standardize all event timestamp columns to TIMESTAMPTZ(3)
ALTER TABLE "public"."companies"
  ALTER COLUMN "created_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "updated_at" TYPE TIMESTAMPTZ(3);

ALTER TABLE "public"."users"
  ALTER COLUMN "last_login_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "created_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "updated_at" TYPE TIMESTAMPTZ(3);

ALTER TABLE "public"."user_devices"
  ALTER COLUMN "approved_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "rejected_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "revoked_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "registered_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "last_used_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "created_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "updated_at" TYPE TIMESTAMPTZ(3);

ALTER TABLE "public"."user_sessions"
  ALTER COLUMN "revoked_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "last_activity_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "expires_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "created_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "updated_at" TYPE TIMESTAMPTZ(3);

ALTER TABLE "public"."refresh_tokens"
  ALTER COLUMN "expires_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "used_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "revoked_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "created_at" TYPE TIMESTAMPTZ(3);

ALTER TABLE "public"."webauthn_challenges"
  ALTER COLUMN "expires_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "consumed_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "created_at" TYPE TIMESTAMPTZ(3);

ALTER TABLE "public"."permissions"
  ALTER COLUMN "created_at" TYPE TIMESTAMPTZ(3);

ALTER TABLE "public"."company_sequences"
  ALTER COLUMN "updated_at" TYPE TIMESTAMPTZ(3);

ALTER TABLE "public"."customers"
  ALTER COLUMN "archived_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "created_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "updated_at" TYPE TIMESTAMPTZ(3);

ALTER TABLE "public"."gst_cache"
  ALTER COLUMN "last_verified_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "created_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "updated_at" TYPE TIMESTAMPTZ(3);

ALTER TABLE "public"."machines"
  ALTER COLUMN "archived_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "created_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "updated_at" TYPE TIMESTAMPTZ(3);

ALTER TABLE "public"."machine_attribute_definitions"
  ALTER COLUMN "created_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "updated_at" TYPE TIMESTAMPTZ(3);

ALTER TABLE "public"."machine_filter_sets"
  ALTER COLUMN "created_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "updated_at" TYPE TIMESTAMPTZ(3);

ALTER TABLE "public"."machine_status_history"
  ALTER COLUMN "changed_at" TYPE TIMESTAMPTZ(3);

ALTER TABLE "public"."machine_maintenance_records"
  ALTER COLUMN "reported_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "started_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "completed_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "created_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "updated_at" TYPE TIMESTAMPTZ(3);

ALTER TABLE "public"."tools"
  ALTER COLUMN "archived_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "created_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "updated_at" TYPE TIMESTAMPTZ(3);

ALTER TABLE "public"."tool_allocations"
  ALTER COLUMN "allocated_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "actual_start_time" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "actual_end_time" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "created_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "updated_at" TYPE TIMESTAMPTZ(3);

ALTER TABLE "public"."tool_history"
  ALTER COLUMN "event_date" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "created_at" TYPE TIMESTAMPTZ(3);

ALTER TABLE "public"."work_orders"
  ALTER COLUMN "released_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "cancelled_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "created_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "updated_at" TYPE TIMESTAMPTZ(3);

ALTER TABLE "public"."work_order_parts"
  ALTER COLUMN "archived_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "created_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "updated_at" TYPE TIMESTAMPTZ(3);

ALTER TABLE "public"."shift_definitions"
  ALTER COLUMN "created_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "updated_at" TYPE TIMESTAMPTZ(3);

ALTER TABLE "public"."shift_weekly_template_slots"
  ALTER COLUMN "created_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "updated_at" TYPE TIMESTAMPTZ(3);

ALTER TABLE "public"."shift_schedules"
  ALTER COLUMN "created_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "updated_at" TYPE TIMESTAMPTZ(3);

ALTER TABLE "public"."qc_submissions"
  ALTER COLUMN "created_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "updated_at" TYPE TIMESTAMPTZ(3);

ALTER TABLE "public"."qc_pieces"
  ALTER COLUMN "invoiced_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "last_inspected_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "created_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "updated_at" TYPE TIMESTAMPTZ(3);

ALTER TABLE "public"."qc_piece_inspections"
  ALTER COLUMN "inspected_at" TYPE TIMESTAMPTZ(3);

ALTER TABLE "public"."production_plans"
  ALTER COLUMN "created_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "updated_at" TYPE TIMESTAMPTZ(3);

ALTER TABLE "public"."production_plan_revisions"
  ALTER COLUMN "released_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "cancelled_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "created_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "updated_at" TYPE TIMESTAMPTZ(3);

ALTER TABLE "public"."production_operations"
  ALTER COLUMN "archived_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "created_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "updated_at" TYPE TIMESTAMPTZ(3);

ALTER TABLE "public"."production_operation_tool_requirements"
  ALTER COLUMN "archived_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "created_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "updated_at" TYPE TIMESTAMPTZ(3);

ALTER TABLE "public"."production_operation_attachments"
  ALTER COLUMN "archived_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "created_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "updated_at" TYPE TIMESTAMPTZ(3);

ALTER TABLE "public"."production_batches"
  ALTER COLUMN "created_at" TYPE TIMESTAMPTZ(3),
  ALTER COLUMN "updated_at" TYPE TIMESTAMPTZ(3);

ALTER TABLE "public"."production_plan_audit_events"
  ALTER COLUMN "created_at" TYPE TIMESTAMPTZ(3);
