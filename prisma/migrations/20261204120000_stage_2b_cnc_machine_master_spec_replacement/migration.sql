-- ================================================================
-- Stage 2B Replacement — CNC Milling Machine Master Specification
-- Safe additive migration preserving machine IDs, relations,
-- maintenance history, status history, and FORCE RLS isolation.
-- Executed as sw_erp_migrator via MIGRATION_DATABASE_URL.
-- ================================================================

-- 1. Create PostgreSQL enums for the new CNC Machine Specification
CREATE TYPE "machine_sub_type" AS ENUM (
  'VMC',
  'HMC',
  'FIVE_AXIS_MACHINING_CENTER',
  'GANTRY_DOUBLE_COLUMN'
);

CREATE TYPE "machine_operational_status" AS ENUM (
  'ACTIVE',
  'MAINTENANCE',
  'BREAKDOWN'
);

CREATE TYPE "machine_axes_configuration" AS ENUM (
  'THREE_AXIS',
  'THREE_PLUS_ONE',
  'FIVE_AXIS_SIMULTANEOUS'
);

CREATE TYPE "machine_spindle_taper" AS ENUM (
  'BT30',
  'BT40',
  'BT50',
  'HSK_A63',
  'HSK_A100',
  'HSK_E40',
  'CAT40',
  'ISO30'
);

CREATE TYPE "machine_coolant_type" AS ENUM (
  'FLOOD',
  'THROUGH_SPINDLE_TSC',
  'AIR_BLAST',
  'MQL_MIST'
);

CREATE TYPE "machine_controller_brand" AS ENUM (
  'FANUC',
  'SIEMENS',
  'MITSUBISHI',
  'HAAS',
  'HEIDENHAIN',
  'BROTHER',
  'OTHER'
);

-- 2. Add new specification columns cleanly alongside existing columns
ALTER TABLE public.machines
  ADD COLUMN "machine_subtype" "machine_sub_type",
  ADD COLUMN "shop_floor_bay" TEXT,
  ADD COLUMN "operational_status" "machine_operational_status" NOT NULL DEFAULT 'ACTIVE',
  ADD COLUMN "axes_configuration" "machine_axes_configuration",
  ADD COLUMN "x_travel_mm" INTEGER,
  ADD COLUMN "y_travel_mm" INTEGER,
  ADD COLUMN "z_travel_mm" INTEGER,
  ADD COLUMN "table_length_mm" INTEGER,
  ADD COLUMN "table_width_mm" INTEGER,
  ADD COLUMN "max_workpiece_weight_kg" INTEGER,
  ADD COLUMN "max_spindle_rpm" INTEGER,
  ADD COLUMN "spindle_power_kw" DECIMAL(8,2),
  ADD COLUMN "spindle_taper" "machine_spindle_taper",
  ADD COLUMN "atc_capacity" INTEGER,
  ADD COLUMN "coolant_types" "machine_coolant_type"[] NOT NULL DEFAULT ARRAY[]::"machine_coolant_type"[],
  ADD COLUMN "controller_brand" "machine_controller_brand",
  ADD COLUMN "controller_model" TEXT,
  ADD COLUMN "hourly_rate" DECIMAL(12,2),
  ADD COLUMN "install_date" DATE,
  ADD COLUMN "warranty_start" DATE,
  ADD COLUMN "warranty_end" DATE,
  ADD COLUMN "spec_incomplete" BOOLEAN NOT NULL DEFAULT false;

-- 3. Safely assess & migrate any existing machine rows without inventing defaults
-- Temporarily pause FORCE RLS within migration transaction for sw_erp_migrator backfill
ALTER TABLE public.machines NO FORCE ROW LEVEL SECURITY;
ALTER TABLE public.machine_status_history NO FORCE ROW LEVEL SECURITY;

UPDATE public.machines
SET
  "shop_floor_bay" = "location_name",
  "install_date" = CASE
    WHEN "purchase_date" IS NOT NULL AND "installation_date" IS NOT NULL AND "installation_date" < "purchase_date"
      THEN NULL
    ELSE "installation_date"
  END,
  "warranty_start" = "warranty_start_date",
  "warranty_end" = "warranty_end_date",
  "operational_status" = CASE
    WHEN "status" = 'UNDER_MAINTENANCE' THEN 'MAINTENANCE'::"machine_operational_status"
    WHEN "status" = 'BREAKDOWN' THEN 'BREAKDOWN'::"machine_operational_status"
    WHEN "status" = 'ACTIVE' THEN 'ACTIVE'::"machine_operational_status"
    ELSE 'MAINTENANCE'::"machine_operational_status"
  END,
  "archived_at" = CASE
    WHEN "status" IN ('INACTIVE', 'DECOMMISSIONED') THEN COALESCE("archived_at", NOW())
    ELSE "archived_at"
  END,
  "machine_subtype" = CASE
    WHEN "machine_type" = 'VMC' THEN 'VMC'::"machine_sub_type"
    WHEN "machine_type" = 'HMC' THEN 'HMC'::"machine_sub_type"
    ELSE NULL
  END,
  "x_travel_mm" = CASE
    WHEN ("specifications"->>'xTravelMm') ~ '^[0-9]+$' AND ("specifications"->>'xTravelMm')::INTEGER > 0
      THEN ("specifications"->>'xTravelMm')::INTEGER
    ELSE NULL
  END,
  "y_travel_mm" = CASE
    WHEN ("specifications"->>'yTravelMm') ~ '^[0-9]+$' AND ("specifications"->>'yTravelMm')::INTEGER > 0
      THEN ("specifications"->>'yTravelMm')::INTEGER
    ELSE NULL
  END,
  "z_travel_mm" = CASE
    WHEN ("specifications"->>'zTravelMm') ~ '^[0-9]+$' AND ("specifications"->>'zTravelMm')::INTEGER > 0
      THEN ("specifications"->>'zTravelMm')::INTEGER
    ELSE NULL
  END,
  "max_workpiece_weight_kg" = CASE
    WHEN ("specifications"->>'maxWorkpieceWeightKg') ~ '^[0-9]+$' AND ("specifications"->>'maxWorkpieceWeightKg')::INTEGER > 0
      THEN ("specifications"->>'maxWorkpieceWeightKg')::INTEGER
    ELSE NULL
  END,
  "max_spindle_rpm" = CASE
    WHEN ("specifications"->>'spindleMaxRpm') ~ '^[0-9]+$' AND ("specifications"->>'spindleMaxRpm')::INTEGER > 0
      THEN ("specifications"->>'spindleMaxRpm')::INTEGER
    ELSE NULL
  END,
  "spindle_power_kw" = CASE
    WHEN ("specifications"->>'powerRatingKw') ~ '^[0-9]+(\.[0-9]+)?$' AND ("specifications"->>'powerRatingKw')::DECIMAL(8,2) > 0
      THEN ("specifications"->>'powerRatingKw')::DECIMAL(8,2)
    ELSE NULL
  END,
  "atc_capacity" = CASE
    WHEN ("specifications"->>'toolMagazineCapacity') ~ '^[0-9]+$' AND ("specifications"->>'toolMagazineCapacity')::INTEGER >= 1
      THEN ("specifications"->>'toolMagazineCapacity')::INTEGER
    ELSE NULL
  END,
  "controller_model" = NULLIF(btrim("specifications"->>'controllerModel'), ''),
  "controller_brand" = CASE
    WHEN UPPER(btrim(COALESCE("specifications"->>'controllerBrand', ''))) = 'FANUC' THEN 'FANUC'::"machine_controller_brand"
    WHEN UPPER(btrim(COALESCE("specifications"->>'controllerBrand', ''))) = 'SIEMENS' THEN 'SIEMENS'::"machine_controller_brand"
    WHEN UPPER(btrim(COALESCE("specifications"->>'controllerBrand', ''))) = 'MITSUBISHI' THEN 'MITSUBISHI'::"machine_controller_brand"
    WHEN UPPER(btrim(COALESCE("specifications"->>'controllerBrand', ''))) = 'HAAS' THEN 'HAAS'::"machine_controller_brand"
    WHEN UPPER(btrim(COALESCE("specifications"->>'controllerBrand', ''))) = 'HEIDENHAIN' THEN 'HEIDENHAIN'::"machine_controller_brand"
    WHEN UPPER(btrim(COALESCE("specifications"->>'controllerBrand', ''))) = 'BROTHER' THEN 'BROTHER'::"machine_controller_brand"
    WHEN NULLIF(btrim("specifications"->>'controllerBrand'), '') IS NOT NULL THEN 'OTHER'::"machine_controller_brand"
    ELSE NULL
  END,
  "notes" = NULLIF(
    concat_ws(
      E'\n',
      NULLIF(btrim("notes"), ''),
      CASE
        WHEN "machine_type" NOT IN ('VMC', 'HMC')
          OR "machine_category" IS NOT NULL
          OR "description" IS NOT NULL
          OR "commissioning_date" IS NOT NULL
          OR "purchase_reference" IS NOT NULL
          OR "status" IN ('INACTIVE', 'DECOMMISSIONED')
          OR "specifications" IS NOT NULL
          OR ("purchase_date" IS NOT NULL AND "installation_date" IS NOT NULL AND "installation_date" < "purchase_date")
        THEN '[Legacy Machine Spec Preserved] ' || concat_ws('; ',
          CASE WHEN "machine_type" IS NOT NULL THEN 'legacy_machine_type=' || "machine_type" END,
          CASE WHEN "machine_category" IS NOT NULL THEN 'legacy_category=' || "machine_category" END,
          CASE WHEN "status" IN ('INACTIVE', 'DECOMMISSIONED') THEN 'legacy_status=' || "status" END,
          CASE WHEN "description" IS NOT NULL THEN 'legacy_description=' || "description" END,
          CASE WHEN "installation_date" IS NOT NULL AND "purchase_date" IS NOT NULL AND "installation_date" < "purchase_date"
               THEN 'legacy_installation_date=' || "installation_date"::TEXT END,
          CASE WHEN "commissioning_date" IS NOT NULL THEN 'legacy_commissioning_date=' || "commissioning_date"::TEXT END,
          CASE WHEN "purchase_reference" IS NOT NULL THEN 'legacy_purchase_ref=' || "purchase_reference" END,
          CASE WHEN "specifications" IS NOT NULL THEN 'legacy_specifications=' || "specifications"::TEXT END
        )
        ELSE NULL
      END
    ),
    ''
  );

-- Flag any migrated legacy records lacking mandatory new fields for admin completion
UPDATE public.machines
SET "spec_incomplete" = true
WHERE
  "machine_subtype" IS NULL
  OR "axes_configuration" IS NULL
  OR "x_travel_mm" IS NULL
  OR "y_travel_mm" IS NULL
  OR "z_travel_mm" IS NULL
  OR "max_workpiece_weight_kg" IS NULL
  OR "max_spindle_rpm" IS NULL
  OR "spindle_power_kw" IS NULL
  OR "spindle_taper" IS NULL
  OR "atc_capacity" IS NULL
  OR cardinality("coolant_types") < 1
  OR "hourly_rate" IS NULL;

-- Normalize any historical machine_status_history rows cleanly to new operational statuses
UPDATE public.machine_status_history
SET
  "notes" = CASE
    WHEN "previous_status" IN ('UNDER_MAINTENANCE', 'INACTIVE', 'DECOMMISSIONED')
      OR "new_status" IN ('UNDER_MAINTENANCE', 'INACTIVE', 'DECOMMISSIONED')
    THEN NULLIF(concat_ws(E'\n', NULLIF(btrim("notes"), ''),
      '[Legacy Status Migrated] prev=' || COALESCE("previous_status", 'NULL') || ', new=' || "new_status"), '')
    ELSE "notes"
  END,
  "previous_status" = CASE
    WHEN "previous_status" IN ('UNDER_MAINTENANCE', 'INACTIVE', 'DECOMMISSIONED') THEN 'MAINTENANCE'
    ELSE "previous_status"
  END,
  "new_status" = CASE
    WHEN "new_status" IN ('UNDER_MAINTENANCE', 'INACTIVE', 'DECOMMISSIONED') THEN 'MAINTENANCE'
    ELSE "new_status"
  END;

ALTER TABLE public.machines FORCE ROW LEVEL SECURITY;
ALTER TABLE public.machine_status_history FORCE ROW LEVEL SECURITY;

-- 4. Drop obsolete CHECK constraints, indexes, and legacy columns
ALTER TABLE public.machines
  DROP CONSTRAINT IF EXISTS chk_machines_type,
  DROP CONSTRAINT IF EXISTS chk_machines_category,
  DROP CONSTRAINT IF EXISTS chk_machines_status,
  DROP CONSTRAINT IF EXISTS chk_machines_code_format,
  DROP CONSTRAINT IF EXISTS chk_machines_warranty_dates,
  DROP CONSTRAINT IF EXISTS chk_machines_commissioning_date;

ALTER TABLE public.machine_status_history
  DROP CONSTRAINT IF EXISTS chk_machine_status_history_prev_status,
  DROP CONSTRAINT IF EXISTS chk_machine_status_history_new_status;

DROP INDEX IF EXISTS "machines_company_id_status_idx";
DROP INDEX IF EXISTS "machines_company_id_machine_type_idx";
DROP INDEX IF EXISTS "machines_company_id_location_name_idx";

ALTER TABLE public.machines
  DROP COLUMN "machine_type",
  DROP COLUMN "machine_category",
  DROP COLUMN "description",
  DROP COLUMN "specifications",
  DROP COLUMN "location_name",
  DROP COLUMN "installation_date",
  DROP COLUMN "commissioning_date",
  DROP COLUMN "warranty_start_date",
  DROP COLUMN "warranty_end_date",
  DROP COLUMN "purchase_reference",
  DROP COLUMN "status";

-- 5. Add new indexes & strict CHECK constraints
CREATE INDEX "machines_company_id_operational_status_idx" ON public.machines ("company_id", "operational_status");
CREATE INDEX "machines_company_id_machine_subtype_idx" ON public.machines ("company_id", "machine_subtype");
CREATE INDEX "machines_company_id_axes_configuration_idx" ON public.machines ("company_id", "axes_configuration");
CREATE INDEX "machines_company_id_spindle_taper_idx" ON public.machines ("company_id", "spindle_taper");
CREATE INDEX "machines_company_id_controller_brand_idx" ON public.machines ("company_id", "controller_brand");
CREATE INDEX "machines_company_id_shop_floor_bay_idx" ON public.machines ("company_id", "shop_floor_bay");

ALTER TABLE public.machines ADD CONSTRAINT chk_machines_code_format CHECK (
  machine_code ~ '^MCH-[0-9]{5,}$'
);

ALTER TABLE public.machines ADD CONSTRAINT chk_machines_x_travel_positive CHECK (
  x_travel_mm IS NULL OR x_travel_mm > 0
);

ALTER TABLE public.machines ADD CONSTRAINT chk_machines_y_travel_positive CHECK (
  y_travel_mm IS NULL OR y_travel_mm > 0
);

ALTER TABLE public.machines ADD CONSTRAINT chk_machines_z_travel_positive CHECK (
  z_travel_mm IS NULL OR z_travel_mm > 0
);

ALTER TABLE public.machines ADD CONSTRAINT chk_machines_table_length_positive CHECK (
  table_length_mm IS NULL OR table_length_mm > 0
);

ALTER TABLE public.machines ADD CONSTRAINT chk_machines_table_width_positive CHECK (
  table_width_mm IS NULL OR table_width_mm > 0
);

ALTER TABLE public.machines ADD CONSTRAINT chk_machines_max_weight_positive CHECK (
  max_workpiece_weight_kg IS NULL OR max_workpiece_weight_kg > 0
);

ALTER TABLE public.machines ADD CONSTRAINT chk_machines_max_rpm_positive CHECK (
  max_spindle_rpm IS NULL OR max_spindle_rpm > 0
);

ALTER TABLE public.machines ADD CONSTRAINT chk_machines_spindle_power_positive CHECK (
  spindle_power_kw IS NULL OR spindle_power_kw > 0
);

ALTER TABLE public.machines ADD CONSTRAINT chk_machines_atc_capacity_min CHECK (
  atc_capacity IS NULL OR atc_capacity >= 1
);

ALTER TABLE public.machines ADD CONSTRAINT chk_machines_hourly_rate_non_negative CHECK (
  hourly_rate IS NULL OR hourly_rate >= 0
);

ALTER TABLE public.machines ADD CONSTRAINT chk_machines_warranty_dates CHECK (
  warranty_start IS NULL
  OR warranty_end IS NULL
  OR warranty_end >= warranty_start
);

ALTER TABLE public.machines ADD CONSTRAINT chk_machines_install_after_purchase CHECK (
  purchase_date IS NULL
  OR install_date IS NULL
  OR install_date >= purchase_date
);

ALTER TABLE public.machines ADD CONSTRAINT chk_machines_required_spec_complete CHECK (
  spec_incomplete = true
  OR (
    machine_subtype IS NOT NULL
    AND axes_configuration IS NOT NULL
    AND x_travel_mm IS NOT NULL
    AND y_travel_mm IS NOT NULL
    AND z_travel_mm IS NOT NULL
    AND max_workpiece_weight_kg IS NOT NULL
    AND max_spindle_rpm IS NOT NULL
    AND spindle_power_kw IS NOT NULL
    AND spindle_taper IS NOT NULL
    AND atc_capacity IS NOT NULL
    AND cardinality(coolant_types) >= 1
    AND hourly_rate IS NOT NULL
  )
);

ALTER TABLE public.machine_status_history ADD CONSTRAINT chk_machine_status_history_prev_status CHECK (
  previous_status IS NULL OR previous_status IN ('ACTIVE', 'MAINTENANCE', 'BREAKDOWN')
);

ALTER TABLE public.machine_status_history ADD CONSTRAINT chk_machine_status_history_new_status CHECK (
  new_status IN ('ACTIVE', 'MAINTENANCE', 'BREAKDOWN')
);

-- 6. Ensure runtime role privileges remain locked down cleanly
GRANT SELECT, INSERT, UPDATE ON public.machines TO sw_erp_app;
REVOKE DELETE ON public.machines FROM sw_erp_app;
