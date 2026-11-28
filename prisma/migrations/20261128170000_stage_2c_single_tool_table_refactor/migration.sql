-- ================================================================
-- Stage 2C Refactor (Part 1) — Single Physical Tool Table (`tools`),
--   `tool_allocations`, and Unified Append-Only `tool_history`
-- Preserves existing records via explicit ID mapping & lossless copy
-- before retiring `tool_instances` and legacy history tables in Part 2.
-- ================================================================

-- 1. Move legacy tool definitions aside without losing data
ALTER TABLE "tools" RENAME TO "tools_legacy_definitions";
ALTER INDEX IF EXISTS "tools_pkey" RENAME TO "tools_legacy_definitions_pkey";
ALTER INDEX IF EXISTS "uq_tools_company_id_id" RENAME TO "uq_tools_legacy_def_company_id_id";
ALTER INDEX IF EXISTS "uq_tools_company_code" RENAME TO "uq_tools_legacy_def_company_code";
ALTER INDEX IF EXISTS "tools_company_id_idx" RENAME TO "tools_legacy_def_company_id_idx";
ALTER INDEX IF EXISTS "tools_company_id_status_idx" RENAME TO "tools_legacy_def_company_status_idx";
ALTER INDEX IF EXISTS "tools_company_id_created_at_idx" RENAME TO "tools_legacy_def_company_created_idx";

-- 2. Create target `tools` table (one row = one physical tool)
CREATE TABLE "tools" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "tool_code" TEXT NOT NULL,
    "tool_name" TEXT NOT NULL,
    "serial_number" TEXT,
    "sub_type" TEXT NOT NULL,
    "d1_mm" DECIMAL(10,3),
    "r_mm" DECIMAL(10,3),
    "flutes" INTEGER,
    "ap_max_mm" DECIMAL(10,3),
    "l_reach_mm" DECIMAL(10,3),
    "d2_shank_mm" DECIMAL(10,3),
    "oal_mm" DECIMAL(10,3),
    "substrate" TEXT,
    "coating" TEXT,
    "helix_deg" DECIMAL(5,2),
    "coolant" TEXT,
    "iso_groups" JSONB,
    "remaining_life_hours" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "tool_condition" TEXT NOT NULL DEFAULT 'NEW',
    "status" TEXT NOT NULL DEFAULT 'AVAILABLE',
    "created_by" UUID,
    "updated_by" UUID,
    "notes" TEXT,
    "archived_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "tools_pkey" PRIMARY KEY ("id")
);

-- 3. Create `tool_allocations` table referencing physical `tools`
CREATE TABLE "tool_allocations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "tool_id" UUID NOT NULL,
    "production_operation_id" UUID,
    "allocated_by_employee_id" UUID,
    "allocated_to_employee_id" UUID,
    "allocated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "allocation_status" TEXT NOT NULL DEFAULT 'ALLOCATED',
    "actual_start_time" TIMESTAMPTZ,
    "actual_end_time" TIMESTAMPTZ,
    "remarks" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "tool_allocations_pkey" PRIMARY KEY ("id")
);

-- 4. Create unified append-only `tool_history` table referencing `tools` and nullable `tool_allocations`
CREATE TABLE "tool_history" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "tool_id" UUID NOT NULL,
    "tool_allocation_id" UUID,
    "event_type" TEXT NOT NULL,
    "event_date" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actual_usage_hours" DECIMAL(10,2),
    "remaining_life_before" DECIMAL(10,2),
    "remaining_life_after" DECIMAL(10,2),
    "employee_id" UUID,
    "performed_by_employee_id" UUID,
    "condition_before" TEXT,
    "condition_after" TEXT,
    "status_before" TEXT,
    "status_after" TEXT,
    "service_provider" TEXT,
    "cost" DECIMAL(14,2),
    "currency_code" TEXT,
    "reference" TEXT,
    "source_id" UUID,
    "remarks" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tool_history_pkey" PRIMARY KEY ("id")
);

-- 5. Indexes and constraints matching Prisma schema
CREATE INDEX "tools_company_id_idx" ON "tools"("company_id");
CREATE INDEX "tools_company_id_status_idx" ON "tools"("company_id", "status");
CREATE INDEX "tools_company_id_tool_condition_idx" ON "tools"("company_id", "tool_condition");
CREATE INDEX "tools_company_id_sub_type_idx" ON "tools"("company_id", "sub_type");
CREATE INDEX "tools_company_id_remaining_life_hours_idx" ON "tools"("company_id", "remaining_life_hours");
CREATE INDEX "tools_company_id_created_at_idx" ON "tools"("company_id", "created_at");
CREATE UNIQUE INDEX "uq_tools_company_id_id" ON "tools"("company_id", "id");
CREATE UNIQUE INDEX "uq_tools_company_code" ON "tools"("company_id", "tool_code");

CREATE UNIQUE INDEX "idx_tools_company_serial_unique"
  ON public.tools ("company_id", UPPER("serial_number"))
  WHERE "serial_number" IS NOT NULL;

CREATE INDEX "tool_allocations_company_id_idx" ON "tool_allocations"("company_id");
CREATE INDEX "tool_allocations_company_id_tool_id_idx" ON "tool_allocations"("company_id", "tool_id");
CREATE INDEX "tool_allocations_company_id_allocation_status_idx" ON "tool_allocations"("company_id", "allocation_status");
CREATE INDEX "tool_allocations_company_id_production_operation_id_idx" ON "tool_allocations"("company_id", "production_operation_id");
CREATE UNIQUE INDEX "uq_tool_allocations_company_id_id" ON "tool_allocations"("company_id", "id");

CREATE INDEX "tool_history_company_id_idx" ON "tool_history"("company_id");
CREATE INDEX "tool_history_company_id_tool_id_event_date_idx" ON "tool_history"("company_id", "tool_id", "event_date");
CREATE INDEX "tool_history_company_id_tool_allocation_id_idx" ON "tool_history"("company_id", "tool_allocation_id");
CREATE INDEX "tool_history_company_id_event_type_idx" ON "tool_history"("company_id", "event_type");

CREATE UNIQUE INDEX "idx_tool_history_company_source_idempotent"
  ON public.tool_history ("company_id", "event_type", "source_id")
  WHERE "source_id" IS NOT NULL;

-- 6. Foreign keys
ALTER TABLE "tools" ADD CONSTRAINT "tools_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tools" ADD CONSTRAINT "tools_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "tools" ADD CONSTRAINT "tools_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "tool_allocations" ADD CONSTRAINT "tool_allocations_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tool_allocations" ADD CONSTRAINT "tool_allocations_company_tool_fkey" FOREIGN KEY ("company_id", "tool_id") REFERENCES "tools"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tool_allocations" ADD CONSTRAINT "tool_allocations_allocated_by_employee_id_fkey" FOREIGN KEY ("allocated_by_employee_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "tool_allocations" ADD CONSTRAINT "tool_allocations_allocated_to_employee_id_fkey" FOREIGN KEY ("allocated_to_employee_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "tool_history" ADD CONSTRAINT "tool_history_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tool_history" ADD CONSTRAINT "tool_history_company_tool_fkey" FOREIGN KEY ("company_id", "tool_id") REFERENCES "tools"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tool_history" ADD CONSTRAINT "tool_history_company_allocation_fkey" FOREIGN KEY ("company_id", "tool_allocation_id") REFERENCES "tool_allocations"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tool_history" ADD CONSTRAINT "tool_history_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "tool_history" ADD CONSTRAINT "tool_history_performed_by_employee_id_fkey" FOREIGN KEY ("performed_by_employee_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 7. CHECK constraints
ALTER TABLE public.tools ADD CONSTRAINT chk_tools_sub_type CHECK (
  sub_type IN (
    'END_MILL', 'FACE_MILL', 'BALL_NOSE', 'DRILL', 'REAMER', 'TAP',
    'BORING_BAR', 'TURNING_INSERT', 'MILLING_INSERT', 'THREADING_TOOL', 'CHAMFER_MILL', 'OTHER'
  )
);

ALTER TABLE public.tools ADD CONSTRAINT chk_tools_condition CHECK (
  tool_condition IN ('NEW', 'USED', 'RESHARPENED', 'REFURBISHED', 'DAMAGED')
);

ALTER TABLE public.tools ADD CONSTRAINT chk_tools_status CHECK (
  status IN ('AVAILABLE', 'IN_USE', 'UNDER_RESHARPENING', 'DAMAGED', 'RETIRED', 'LOST')
);

ALTER TABLE public.tools ADD CONSTRAINT chk_tools_code_format CHECK (
  tool_code ~ '^TOOL-[0-9]{6,}$'
);

ALTER TABLE public.tools ADD CONSTRAINT chk_tools_dimensions_positive CHECK (
  (d1_mm IS NULL OR d1_mm > 0)
  AND (r_mm IS NULL OR r_mm >= 0)
  AND (flutes IS NULL OR flutes >= 1)
  AND (ap_max_mm IS NULL OR ap_max_mm > 0)
  AND (l_reach_mm IS NULL OR l_reach_mm > 0)
  AND (d2_shank_mm IS NULL OR d2_shank_mm > 0)
  AND (oal_mm IS NULL OR oal_mm > 0)
  AND (helix_deg IS NULL OR (helix_deg >= 0 AND helix_deg <= 90))
  AND remaining_life_hours >= 0
);

ALTER TABLE public.tool_allocations ADD CONSTRAINT chk_tool_allocations_status CHECK (
  allocation_status IN ('ALLOCATED', 'ACTIVE', 'RETURNED', 'CANCELLED')
);

ALTER TABLE public.tool_allocations ADD CONSTRAINT chk_tool_allocations_times CHECK (
  actual_start_time IS NULL OR actual_end_time IS NULL OR actual_end_time >= actual_start_time
);

ALTER TABLE public.tool_history ADD CONSTRAINT chk_tool_history_event_type CHECK (
  event_type IN (
    'REGISTRATION', 'CONSUMPTION', 'ADJUSTMENT', 'RESET',
    'CONDITION_CHANGE', 'STATUS_CHANGE', 'RESHARPENING', 'REFURBISHMENT',
    'RETIREMENT', 'ALLOCATION', 'RELEASE'
  )
);

ALTER TABLE public.tool_history ADD CONSTRAINT chk_tool_history_life_non_negative CHECK (
  (actual_usage_hours IS NULL OR actual_usage_hours >= 0)
  AND (remaining_life_before IS NULL OR remaining_life_before >= 0)
  AND (remaining_life_after IS NULL OR remaining_life_after >= 0)
  AND (cost IS NULL OR cost >= 0)
  AND (currency_code IS NULL OR currency_code ~ '^[A-Z]{3}$')
);

-- 8. Lossless data migration from legacy `tool_instances` + `tools_legacy_definitions`
-- Preserves `tool_instances.id` as `tools.id` so every history link maps 1:1.
INSERT INTO public.tools (
  id, company_id, tool_code, tool_name, serial_number, sub_type,
  d1_mm, r_mm, flutes, ap_max_mm, l_reach_mm, d2_shank_mm, oal_mm,
  substrate, coating, coolant, remaining_life_hours, tool_condition, status,
  created_by, updated_by, notes, archived_at, created_at, updated_at
)
SELECT
  ti.id,
  ti.company_id,
  'TOOL-' || LPAD(
    ROW_NUMBER() OVER (PARTITION BY ti.company_id ORDER BY ti.created_at, ti.id)::text,
    6,
    '0'
  ) AS tool_code,
  tld.tool_name,
  ti.serial_number,
  tld.tool_type AS sub_type,
  (tld.specifications->>'diameterMm')::decimal(10,3),
  (tld.specifications->>'cornerRadiusMm')::decimal(10,3),
  (tld.specifications->>'numberOfFlutes')::integer,
  (tld.specifications->>'cuttingLengthMm')::decimal(10,3),
  (tld.specifications->>'fluteLengthMm')::decimal(10,3),
  (tld.specifications->>'shankDiameterMm')::decimal(10,3),
  (tld.specifications->>'overallLengthMm')::decimal(10,3),
  tld.specifications->>'material',
  UPPER(tld.specifications->>'coating'),
  NULL,
  COALESCE(ti.remaining_life_hours, 0),
  ti.condition,
  ti.status,
  ti.created_by_id,
  ti.updated_by_id,
  ti.notes,
  ti.archived_at,
  ti.created_at,
  ti.updated_at
FROM public.tool_instances ti
INNER JOIN public.tools_legacy_definitions tld
  ON tld.company_id = ti.company_id AND tld.id = ti.tool_id;

-- Migrate legacy life transactions, condition changes, status changes, and resharpening records into `tool_history`
INSERT INTO public.tool_history (
  id, company_id, tool_id, event_type, event_date,
  actual_usage_hours, remaining_life_before, remaining_life_after,
  performed_by_employee_id, reference, source_id, remarks, created_at
)
SELECT
  id,
  company_id,
  tool_instance_id,
  CASE WHEN transaction_type = 'INITIAL' THEN 'REGISTRATION' ELSE transaction_type END,
  created_at,
  quantity_hours,
  previous_remaining_life_hours,
  new_remaining_life_hours,
  actor_user_id,
  reference,
  source_id,
  COALESCE(reason, notes),
  created_at
FROM public.tool_life_transactions;

INSERT INTO public.tool_history (
  id, company_id, tool_id, event_type, event_date,
  condition_before, condition_after, performed_by_employee_id, remarks, created_at
)
SELECT
  id,
  company_id,
  tool_instance_id,
  'CONDITION_CHANGE',
  created_at,
  previous_condition,
  new_condition,
  actor_user_id,
  COALESCE(reason, notes),
  created_at
FROM public.tool_condition_history;

INSERT INTO public.tool_history (
  id, company_id, tool_id, event_type, event_date,
  status_before, status_after, performed_by_employee_id, remarks, created_at
)
SELECT
  id,
  company_id,
  tool_instance_id,
  'STATUS_CHANGE',
  created_at,
  previous_status,
  new_status,
  actor_user_id,
  COALESCE(reason, notes),
  created_at
FROM public.tool_status_history;

INSERT INTO public.tool_history (
  id, company_id, tool_id, event_type, event_date,
  actual_usage_hours, remaining_life_before, remaining_life_after,
  condition_after, service_provider, cost, currency_code,
  performed_by_employee_id, remarks, created_at
)
SELECT
  id,
  company_id,
  tool_instance_id,
  service_type,
  service_date::timestamptz,
  life_restored_hours,
  previous_remaining_life_hours,
  new_remaining_life_hours,
  condition_after,
  service_provider,
  cost,
  currency_code,
  actor_user_id,
  COALESCE(reason, notes),
  created_at
FROM public.tool_resharpening_records;

-- Sync per-company TOOL sequence counters so future creates never collide
INSERT INTO public.company_sequences (company_id, entity_key, last_value, updated_at)
SELECT company_id, 'TOOL', COUNT(*)::bigint, NOW()
FROM public.tools
GROUP BY company_id
ON CONFLICT (company_id, entity_key)
DO UPDATE SET
  last_value = GREATEST(public.company_sequences.last_value, EXCLUDED.last_value),
  updated_at = NOW();

-- 9. RLS & FORCE ROW LEVEL SECURITY on refactored tables
ALTER TABLE public.tools ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tools FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation_policy ON public.tools
  FOR ALL TO sw_erp_app
  USING (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid);

ALTER TABLE public.tool_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tool_allocations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation_policy ON public.tool_allocations
  FOR ALL TO sw_erp_app
  USING (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid);

ALTER TABLE public.tool_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tool_history FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation_policy ON public.tool_history
  FOR ALL TO sw_erp_app
  USING (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid);

-- 10. Runtime role sw_erp_app privileges
REVOKE DELETE         ON public.tools            FROM sw_erp_app;
REVOKE DELETE         ON public.tool_allocations FROM sw_erp_app;
REVOKE UPDATE, DELETE ON public.tool_history     FROM sw_erp_app;

GRANT SELECT, INSERT, UPDATE ON public.tools            TO sw_erp_app;
GRANT SELECT, INSERT, UPDATE ON public.tool_allocations TO sw_erp_app;
GRANT SELECT, INSERT         ON public.tool_history     TO sw_erp_app;
