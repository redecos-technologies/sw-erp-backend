-- ================================================================
-- Stage 3A Extension — Tenant-Scoped GSTIN Lookup Cache &
--   Shift Definitions / Weekly Templates / Shift Schedules
-- Executed as sw_erp_migrator via MIGRATION_DATABASE_URL.
-- ================================================================

-- 1. CreateTable: gst_cache
CREATE TABLE "gst_cache" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "gstin" TEXT NOT NULL,
    "legal_name" TEXT NOT NULL,
    "trade_name" TEXT,
    "registered_address" TEXT,
    "city" TEXT,
    "district" TEXT,
    "state" TEXT,
    "state_code" TEXT,
    "pincode" TEXT,
    "registration_status" TEXT,
    "source" TEXT NOT NULL DEFAULT 'MANUAL',
    "verification_status" TEXT NOT NULL DEFAULT 'UNVERIFIED',
    "last_verified_at" TIMESTAMPTZ,
    "created_by_id" UUID,
    "updated_by_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "gst_cache_pkey" PRIMARY KEY ("id")
);

-- 2. CreateTable: shift_definitions
CREATE TABLE "shift_definitions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "shift_code" TEXT NOT NULL,
    "shift_name" TEXT NOT NULL,
    "start_time" TEXT NOT NULL,
    "end_time" TEXT NOT NULL,
    "is_overnight" BOOLEAN NOT NULL DEFAULT false,
    "duration_minutes" INTEGER NOT NULL,
    "color_hex" TEXT NOT NULL DEFAULT '#2563EB',
    "description" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by_id" UUID,
    "updated_by_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "shift_definitions_pkey" PRIMARY KEY ("id")
);

-- 3. CreateTable: shift_weekly_template_slots
CREATE TABLE "shift_weekly_template_slots" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "template_name" TEXT NOT NULL DEFAULT 'DEFAULT',
    "day_of_week" SMALLINT NOT NULL,
    "shift_definition_id" UUID NOT NULL,
    "is_working_day" BOOLEAN NOT NULL DEFAULT true,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by_id" UUID,
    "updated_by_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "shift_weekly_template_slots_pkey" PRIMARY KEY ("id")
);

-- 4. CreateTable: shift_schedules
CREATE TABLE "shift_schedules" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "schedule_date" DATE NOT NULL,
    "shift_definition_id" UUID NOT NULL,
    "shift_code_snapshot" TEXT NOT NULL,
    "shift_name_snapshot" TEXT NOT NULL,
    "start_time_snapshot" TEXT NOT NULL,
    "end_time_snapshot" TEXT NOT NULL,
    "is_overnight_snapshot" BOOLEAN NOT NULL DEFAULT false,
    "duration_minutes_snapshot" INTEGER NOT NULL,
    "color_hex_snapshot" TEXT NOT NULL,
    "source_type" TEXT NOT NULL DEFAULT 'MANUAL',
    "is_override" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'SCHEDULED',
    "notes" TEXT,
    "created_by_id" UUID,
    "updated_by_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "shift_schedules_pkey" PRIMARY KEY ("id")
);

-- 5. Indexes
CREATE INDEX "gst_cache_company_id_idx" ON "gst_cache"("company_id");
CREATE INDEX "gst_cache_company_id_verification_status_idx" ON "gst_cache"("company_id", "verification_status");
CREATE UNIQUE INDEX "uq_gst_cache_company_gstin" ON "gst_cache"("company_id", "gstin");

CREATE INDEX "shift_definitions_company_id_idx" ON "shift_definitions"("company_id");
CREATE INDEX "shift_definitions_company_id_is_active_idx" ON "shift_definitions"("company_id", "is_active");
CREATE UNIQUE INDEX "uq_shift_definitions_company_id_id" ON "shift_definitions"("company_id", "id");
CREATE UNIQUE INDEX "uq_shift_definitions_company_code" ON "shift_definitions"("company_id", "shift_code");

CREATE INDEX "shift_weekly_template_slots_company_id_idx" ON "shift_weekly_template_slots"("company_id");
CREATE INDEX "shift_template_slots_company_tpl_day_idx" ON "shift_weekly_template_slots"("company_id", "template_name", "day_of_week");
CREATE UNIQUE INDEX "idx_shift_template_slots_active_unique"
  ON public.shift_weekly_template_slots ("company_id", "template_name", "day_of_week", "shift_definition_id")
  WHERE "is_active" = true;

CREATE INDEX "shift_schedules_company_id_idx" ON "shift_schedules"("company_id");
CREATE INDEX "shift_schedules_company_id_schedule_date_idx" ON "shift_schedules"("company_id", "schedule_date");
CREATE INDEX "shift_schedules_company_id_schedule_date_status_idx" ON "shift_schedules"("company_id", "schedule_date", "status");
CREATE UNIQUE INDEX "idx_shift_schedules_active_slot_unique"
  ON public.shift_schedules ("company_id", "schedule_date", "shift_definition_id")
  WHERE "status" = 'SCHEDULED';

-- 6. Foreign keys (tenant-safe composite FKs for Shift references)
ALTER TABLE "gst_cache" ADD CONSTRAINT "gst_cache_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "gst_cache" ADD CONSTRAINT "gst_cache_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "gst_cache" ADD CONSTRAINT "gst_cache_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "shift_definitions" ADD CONSTRAINT "shift_definitions_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "shift_definitions" ADD CONSTRAINT "shift_definitions_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "shift_definitions" ADD CONSTRAINT "shift_definitions_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "shift_weekly_template_slots" ADD CONSTRAINT "shift_weekly_template_slots_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "shift_weekly_template_slots" ADD CONSTRAINT "shift_weekly_template_slots_company_shift_fkey" FOREIGN KEY ("company_id", "shift_definition_id") REFERENCES "shift_definitions"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "shift_weekly_template_slots" ADD CONSTRAINT "shift_weekly_template_slots_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "shift_weekly_template_slots" ADD CONSTRAINT "shift_weekly_template_slots_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "shift_schedules" ADD CONSTRAINT "shift_schedules_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "shift_schedules" ADD CONSTRAINT "shift_schedules_company_shift_fkey" FOREIGN KEY ("company_id", "shift_definition_id") REFERENCES "shift_definitions"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "shift_schedules" ADD CONSTRAINT "shift_schedules_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "shift_schedules" ADD CONSTRAINT "shift_schedules_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 7. Domain CHECK constraints
ALTER TABLE public.gst_cache ADD CONSTRAINT chk_gst_cache_gstin_format CHECK (
  gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$'
);
ALTER TABLE public.gst_cache ADD CONSTRAINT chk_gst_cache_source CHECK (
  source IN ('MANUAL', 'API')
);
ALTER TABLE public.gst_cache ADD CONSTRAINT chk_gst_cache_verification_status CHECK (
  verification_status IN ('UNVERIFIED', 'VERIFIED')
);
ALTER TABLE public.gst_cache ADD CONSTRAINT chk_gst_cache_state_code CHECK (
  state_code IS NULL OR state_code ~ '^[0-9]{2}$'
);

ALTER TABLE public.shift_definitions ADD CONSTRAINT chk_shift_definitions_code CHECK (
  length(btrim(shift_code)) >= 1 AND shift_code ~ '^[A-Z0-9_-]{1,32}$'
);
ALTER TABLE public.shift_definitions ADD CONSTRAINT chk_shift_definitions_start_time CHECK (
  start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
);
ALTER TABLE public.shift_definitions ADD CONSTRAINT chk_shift_definitions_end_time CHECK (
  end_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
);
ALTER TABLE public.shift_definitions ADD CONSTRAINT chk_shift_definitions_duration CHECK (
  duration_minutes > 0 AND duration_minutes <= 1440
);
ALTER TABLE public.shift_definitions ADD CONSTRAINT chk_shift_definitions_color_hex CHECK (
  color_hex ~ '^#[0-9A-Fa-f]{6}$'
);

ALTER TABLE public.shift_weekly_template_slots ADD CONSTRAINT chk_shift_template_day_of_week CHECK (
  day_of_week BETWEEN 0 AND 6
);

ALTER TABLE public.shift_schedules ADD CONSTRAINT chk_shift_schedules_times CHECK (
  start_time_snapshot ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
  AND end_time_snapshot ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
);
ALTER TABLE public.shift_schedules ADD CONSTRAINT chk_shift_schedules_duration CHECK (
  duration_minutes_snapshot > 0 AND duration_minutes_snapshot <= 1440
);
ALTER TABLE public.shift_schedules ADD CONSTRAINT chk_shift_schedules_source_type CHECK (
  source_type IN ('MANUAL', 'WEEKLY_TEMPLATE', 'OVERRIDE')
);
ALTER TABLE public.shift_schedules ADD CONSTRAINT chk_shift_schedules_status CHECK (
  status IN ('SCHEDULED', 'CANCELLED')
);

-- 8. Seed RBAC Permissions & Role Grants (Owner=1, Admin=2)
INSERT INTO public.permissions (key, description, module) VALUES
  ('gst:lookup', 'Look up tenant GSTIN cache entries for customer workflows', 'customers'),
  ('shift:read', 'View shift definitions, schedules, and machine timeline shifts', 'shifts'),
  ('shift:manage', 'Create, update, override, and configure shift definitions and schedules', 'shifts')
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.role_permissions (role_id, permission_id)
SELECT r.role_id, p.id
FROM public.permissions p
CROSS JOIN (VALUES (1), (2)) AS r(role_id)
WHERE p.key IN ('gst:lookup', 'shift:read')
ON CONFLICT (role_id, permission_id) DO NOTHING;

INSERT INTO public.role_permissions (role_id, permission_id)
SELECT 2, p.id
FROM public.permissions p
WHERE p.key = 'shift:manage'
ON CONFLICT (role_id, permission_id) DO NOTHING;

-- 9. RLS + FORCE RLS & Privilege Hardening (no DELETE for sw_erp_app)
ALTER TABLE public.gst_cache ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gst_cache FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation_policy ON public.gst_cache
  FOR ALL TO sw_erp_app
  USING (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid);

ALTER TABLE public.shift_definitions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shift_definitions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation_policy ON public.shift_definitions
  FOR ALL TO sw_erp_app
  USING (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid);

ALTER TABLE public.shift_weekly_template_slots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shift_weekly_template_slots FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation_policy ON public.shift_weekly_template_slots
  FOR ALL TO sw_erp_app
  USING (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid);

ALTER TABLE public.shift_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shift_schedules FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation_policy ON public.shift_schedules
  FOR ALL TO sw_erp_app
  USING (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid);

REVOKE ALL ON public.gst_cache                   FROM sw_erp_app;
REVOKE ALL ON public.shift_definitions           FROM sw_erp_app;
REVOKE ALL ON public.shift_weekly_template_slots FROM sw_erp_app;
REVOKE ALL ON public.shift_schedules             FROM sw_erp_app;

GRANT SELECT, INSERT, UPDATE ON public.gst_cache                   TO sw_erp_app;
GRANT SELECT, INSERT, UPDATE ON public.shift_definitions           TO sw_erp_app;
GRANT SELECT, INSERT, UPDATE ON public.shift_weekly_template_slots TO sw_erp_app;
GRANT SELECT, INSERT, UPDATE ON public.shift_schedules             TO sw_erp_app;
