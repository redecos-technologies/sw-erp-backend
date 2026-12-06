-- ================================================================
-- Stage 2B Extension — Machine Master Custom Attributes
-- Safe additive migration preserving all existing machine rows,
-- standardized columns, history, and FORCE RLS isolation.
-- Executed as sw_erp_migrator via MIGRATION_DATABASE_URL.
-- ================================================================

-- 1. Enum for custom machine attribute data types
CREATE TYPE "machine_attribute_data_type" AS ENUM (
  'TEXT',
  'NUMBER',
  'DECIMAL',
  'BOOLEAN',
  'DATE',
  'SINGLE_SELECT',
  'MULTI_SELECT'
);

-- 2. Tenant-scoped custom machine attribute definitions
CREATE TABLE public.machine_attribute_definitions (
  "id"               UUID NOT NULL DEFAULT gen_random_uuid(),
  "company_id"       UUID NOT NULL,
  "label"            TEXT NOT NULL,
  "key"              TEXT NOT NULL,
  "description"      TEXT,
  "data_type"        "machine_attribute_data_type" NOT NULL,
  "unit"             TEXT,
  "is_required"      BOOLEAN NOT NULL DEFAULT false,
  "default_value"    JSONB,
  "options"          JSONB,
  "validation_rules" JSONB,
  "is_searchable"    BOOLEAN NOT NULL DEFAULT false,
  "is_filterable"    BOOLEAN NOT NULL DEFAULT false,
  "is_visible"       BOOLEAN NOT NULL DEFAULT true,
  "is_active"        BOOLEAN NOT NULL DEFAULT true,
  "display_order"    INTEGER NOT NULL DEFAULT 0,
  "created_by_id"    UUID,
  "updated_by_id"    UUID,
  "created_at"       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at"       TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT "machine_attribute_definitions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "machine_attribute_definitions_company_id_fkey"
    FOREIGN KEY ("company_id") REFERENCES public.companies("id") ON DELETE RESTRICT,
  CONSTRAINT "machine_attribute_definitions_created_by_id_fkey"
    FOREIGN KEY ("created_by_id") REFERENCES public.users("id") ON DELETE SET NULL,
  CONSTRAINT "machine_attribute_definitions_updated_by_id_fkey"
    FOREIGN KEY ("updated_by_id") REFERENCES public.users("id") ON DELETE SET NULL,
  CONSTRAINT "uq_machine_attribute_definitions_company_key"
    UNIQUE ("company_id", "key"),
  CONSTRAINT "chk_machine_attr_defs_key_format"
    CHECK ("key" ~ '^[a-z][a-z0-9_]{1,63}$'),
  CONSTRAINT "chk_machine_attr_defs_reserved_key"
    CHECK ("key" NOT IN (
      'id', 'company_id', 'companyid',
      'machine_code', 'machinecode',
      'machine_name', 'machinename',
      'machine_subtype', 'machinesubtype',
      'manufacturer', 'model',
      'shop_floor_bay', 'shopfloorbay',
      'operational_status', 'operationalstatus',
      'axes_configuration', 'axesconfiguration',
      'x_travel_mm', 'xtravelmm',
      'y_travel_mm', 'ytravelmm',
      'z_travel_mm', 'ztravelmm',
      'table_length_mm', 'tablelengthmm',
      'table_width_mm', 'tablewidthmm',
      'max_workpiece_weight_kg', 'maxworkpieceweightkg',
      'max_spindle_rpm', 'maxspindlerpm',
      'spindle_power_kw', 'spindlepowerkw',
      'spindle_taper', 'spindletaper',
      'atc_capacity', 'atccapacity',
      'coolant_types', 'coolanttypes',
      'controller_brand', 'controllerbrand',
      'controller_model', 'controllermodel',
      'hourly_rate', 'hourlyrate',
      'serial_number', 'serialnumber',
      'purchase_date', 'purchasedate',
      'install_date', 'installdate',
      'warranty_start', 'warrantystart',
      'warranty_end', 'warrantyend',
      'purchase_cost', 'purchasecost',
      'currency_code', 'currencycode',
      'notes',
      'spec_incomplete', 'specincomplete',
      'archived_at', 'archivedat',
      'custom_attributes', 'customattributes',
      'created_by_id', 'createdbyid',
      'updated_by_id', 'updatedbyid',
      'created_at', 'createdat',
      'updated_at', 'updatedat'
    )),
  CONSTRAINT "chk_machine_attr_defs_display_order"
    CHECK ("display_order" >= 0),
  CONSTRAINT "chk_machine_attr_defs_options_array"
    CHECK ("options" IS NULL OR jsonb_typeof("options") = 'array'),
  CONSTRAINT "chk_machine_attr_defs_validation_object"
    CHECK ("validation_rules" IS NULL OR jsonb_typeof("validation_rules") = 'object')
);

CREATE INDEX "machine_attribute_definitions_company_id_idx"
  ON public.machine_attribute_definitions ("company_id");

CREATE INDEX "machine_attr_defs_company_active_order_idx"
  ON public.machine_attribute_definitions ("company_id", "is_active", "display_order");

CREATE INDEX "machine_attr_defs_company_filterable_idx"
  ON public.machine_attribute_definitions ("company_id", "is_filterable");

-- 3. Enable & force PostgreSQL Row-Level Security on machine_attribute_definitions
ALTER TABLE public.machine_attribute_definitions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.machine_attribute_definitions FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation_policy
  ON public.machine_attribute_definitions
  FOR ALL
  TO sw_erp_app
  USING (
    "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid
  )
  WITH CHECK (
    "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid
  );

GRANT SELECT, INSERT, UPDATE ON public.machine_attribute_definitions TO sw_erp_app;
REVOKE DELETE ON public.machine_attribute_definitions FROM sw_erp_app;

-- 4. Additive custom_attributes JSONB column + GIN index on machines
ALTER TABLE public.machines
  ADD COLUMN "custom_attributes" JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.machines
  ADD CONSTRAINT "chk_machines_custom_attributes_object"
  CHECK (jsonb_typeof("custom_attributes") = 'object');

CREATE INDEX "machines_custom_attributes_gin_idx"
  ON public.machines USING GIN ("custom_attributes");
