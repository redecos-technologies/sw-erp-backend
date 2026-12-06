-- ================================================================
-- Stage 2B Extension — Dynamic Machine Filter Builder & Saved Filter Sets
-- Safe additive migration preserving all existing machine records,
-- custom attributes, history, and FORCE RLS isolation.
-- Executed as sw_erp_migrator via MIGRATION_DATABASE_URL.
-- ================================================================

-- 1. Additional performance indexes for dynamic Machine Master filtering
CREATE INDEX "machines_coolant_types_gin_idx"
  ON public.machines USING GIN ("coolant_types");

CREATE INDEX "machines_company_id_max_spindle_rpm_idx"
  ON public.machines ("company_id", "max_spindle_rpm");

CREATE INDEX "machines_company_id_hourly_rate_idx"
  ON public.machines ("company_id", "hourly_rate");

CREATE INDEX "machines_company_id_atc_capacity_idx"
  ON public.machines ("company_id", "atc_capacity");

CREATE INDEX "machines_company_id_max_weight_idx"
  ON public.machines ("company_id", "max_workpiece_weight_kg");

CREATE INDEX "machines_company_id_travel_idx"
  ON public.machines ("company_id", "x_travel_mm", "y_travel_mm", "z_travel_mm");

CREATE INDEX "machines_company_id_unarchived_status_idx"
  ON public.machines ("company_id", "operational_status")
  WHERE "archived_at" IS NULL;

-- 2. Saved machine filter sets table
CREATE TABLE public.machine_filter_sets (
  "id"            UUID NOT NULL DEFAULT gen_random_uuid(),
  "company_id"    UUID NOT NULL,
  "name"          TEXT NOT NULL,
  "description"   TEXT,
  "filter_config" JSONB NOT NULL,
  "created_by_id" UUID,
  "updated_by_id" UUID,
  "created_at"    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at"    TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT "machine_filter_sets_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "machine_filter_sets_company_id_fkey"
    FOREIGN KEY ("company_id") REFERENCES public.companies("id") ON DELETE RESTRICT,
  CONSTRAINT "machine_filter_sets_created_by_id_fkey"
    FOREIGN KEY ("created_by_id") REFERENCES public.users("id") ON DELETE SET NULL,
  CONSTRAINT "machine_filter_sets_updated_by_id_fkey"
    FOREIGN KEY ("updated_by_id") REFERENCES public.users("id") ON DELETE SET NULL,
  CONSTRAINT "chk_machine_filter_sets_name_non_empty"
    CHECK (btrim("name") <> ''),
  CONSTRAINT "chk_machine_filter_sets_config_shape"
    CHECK (
      jsonb_typeof("filter_config") = 'object'
      AND "filter_config" ->> 'logic' = 'AND'
      AND jsonb_typeof("filter_config" -> 'conditions') = 'array'
    )
);

CREATE UNIQUE INDEX "idx_machine_filter_sets_company_name_unique"
  ON public.machine_filter_sets ("company_id", LOWER(btrim("name")));

CREATE INDEX "machine_filter_sets_company_id_idx"
  ON public.machine_filter_sets ("company_id");

CREATE INDEX "machine_filter_sets_company_updated_idx"
  ON public.machine_filter_sets ("company_id", "updated_at" DESC);

-- 3. Enable & force PostgreSQL Row-Level Security on machine_filter_sets
ALTER TABLE public.machine_filter_sets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.machine_filter_sets FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation_policy
  ON public.machine_filter_sets
  FOR ALL
  TO sw_erp_app
  USING (
    "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid
  )
  WITH CHECK (
    "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON public.machine_filter_sets TO sw_erp_app;
