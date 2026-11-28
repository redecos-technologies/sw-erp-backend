-- ================================================================
-- Stage 2B — Machine Management & Maintenance History
-- Executed as sw_erp_migrator via MIGRATION_DATABASE_URL.
-- ================================================================

-- CreateTable
CREATE TABLE "machines" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "machine_code" TEXT NOT NULL,
    "machine_name" TEXT NOT NULL,
    "machine_type" TEXT NOT NULL,
    "machine_category" TEXT,
    "manufacturer" TEXT,
    "model" TEXT,
    "serial_number" TEXT,
    "description" TEXT,
    "specifications" JSONB,
    "location_name" TEXT,
    "purchase_date" DATE,
    "installation_date" DATE,
    "commissioning_date" DATE,
    "warranty_start_date" DATE,
    "warranty_end_date" DATE,
    "purchase_reference" TEXT,
    "purchase_cost" DECIMAL(14,2),
    "currency_code" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "notes" TEXT,
    "archived_at" TIMESTAMPTZ,
    "created_by_id" UUID,
    "updated_by_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "machines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "machine_status_history" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "machine_id" UUID NOT NULL,
    "previous_status" TEXT,
    "new_status" TEXT NOT NULL,
    "reason" TEXT,
    "notes" TEXT,
    "changed_by_id" UUID,
    "changed_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "machine_status_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "machine_maintenance_records" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "machine_id" UUID NOT NULL,
    "maintenance_type" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "reported_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMPTZ,
    "completed_at" TIMESTAMPTZ,
    "reported_by_id" UUID,
    "updated_by_id" UUID,
    "downtime_minutes" INTEGER,
    "cost" DECIMAL(14,2),
    "currency_code" TEXT,
    "next_maintenance_date" DATE,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "resolution_notes" TEXT,
    "notes" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "machine_maintenance_records_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "machines_company_id_idx" ON "machines"("company_id");

-- CreateIndex
CREATE INDEX "machines_company_id_status_idx" ON "machines"("company_id", "status");

-- CreateIndex
CREATE INDEX "machines_company_id_machine_type_idx" ON "machines"("company_id", "machine_type");

-- CreateIndex
CREATE INDEX "machines_company_id_manufacturer_idx" ON "machines"("company_id", "manufacturer");

-- CreateIndex
CREATE INDEX "machines_company_id_location_name_idx" ON "machines"("company_id", "location_name");

-- CreateIndex
CREATE INDEX "machines_company_id_created_at_idx" ON "machines"("company_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "uq_machines_company_id_id" ON "machines"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_machines_company_code" ON "machines"("company_id", "machine_code");

-- CreateIndex
CREATE INDEX "machine_status_history_company_id_idx" ON "machine_status_history"("company_id");

-- CreateIndex
CREATE INDEX "machine_status_history_company_id_machine_id_changed_at_idx" ON "machine_status_history"("company_id", "machine_id", "changed_at");

-- CreateIndex
CREATE INDEX "machine_maintenance_records_company_id_idx" ON "machine_maintenance_records"("company_id");

-- CreateIndex
CREATE INDEX "machine_maintenance_records_company_id_machine_id_reported__idx" ON "machine_maintenance_records"("company_id", "machine_id", "reported_at");

-- CreateIndex
CREATE INDEX "machine_maintenance_records_company_id_machine_id_status_idx" ON "machine_maintenance_records"("company_id", "machine_id", "status");

-- CreateIndex
CREATE INDEX "machine_maintenance_records_company_id_maintenance_type_idx" ON "machine_maintenance_records"("company_id", "maintenance_type");

-- AddForeignKey
ALTER TABLE "machines" ADD CONSTRAINT "machines_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "machines" ADD CONSTRAINT "machines_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "machines" ADD CONSTRAINT "machines_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "machine_status_history" ADD CONSTRAINT "machine_status_history_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "machine_status_history" ADD CONSTRAINT "machine_status_history_company_machine_fkey" FOREIGN KEY ("company_id", "machine_id") REFERENCES "machines"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "machine_status_history" ADD CONSTRAINT "machine_status_history_changed_by_id_fkey" FOREIGN KEY ("changed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "machine_maintenance_records" ADD CONSTRAINT "machine_maintenance_records_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "machine_maintenance_records" ADD CONSTRAINT "machine_maintenance_records_company_machine_fkey" FOREIGN KEY ("company_id", "machine_id") REFERENCES "machines"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "machine_maintenance_records" ADD CONSTRAINT "machine_maintenance_records_reported_by_id_fkey" FOREIGN KEY ("reported_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "machine_maintenance_records" ADD CONSTRAINT "machine_maintenance_records_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ── Custom Stage 2B Integrity, Uniqueness & RLS SQL ──────────────────────────

-- Case-insensitive per-company serial number uniqueness when provided
CREATE UNIQUE INDEX idx_machines_company_serial_unique
  ON public.machines ("company_id", UPPER("serial_number"))
  WHERE "serial_number" IS NOT NULL;

-- CHECK constraints on public.machines
ALTER TABLE public.machines ADD CONSTRAINT chk_machines_type CHECK (
  machine_type IN (
    'VMC',
    'HMC',
    'CNC_MILLING',
    'CNC_LATHE',
    'WIRE_EDM',
    'EDM',
    'SURFACE_GRINDING',
    'CYLINDRICAL_GRINDING',
    'DRILLING',
    'BORING',
    'LASER_CUTTING',
    'OTHER'
  )
);

ALTER TABLE public.machines ADD CONSTRAINT chk_machines_category CHECK (
  machine_category IS NULL OR machine_category IN (
    'MILLING',
    'TURNING',
    'EDM',
    'GRINDING',
    'DRILLING',
    'BORING',
    'FABRICATION',
    'OTHER'
  )
);

ALTER TABLE public.machines ADD CONSTRAINT chk_machines_status CHECK (
  status IN ('ACTIVE', 'INACTIVE', 'UNDER_MAINTENANCE', 'BREAKDOWN', 'DECOMMISSIONED')
);

ALTER TABLE public.machines ADD CONSTRAINT chk_machines_code_format CHECK (
  machine_code ~ '^MCH-[0-9]{6,}$'
);

ALTER TABLE public.machines ADD CONSTRAINT chk_machines_currency_format CHECK (
  currency_code IS NULL OR currency_code ~ '^[A-Z]{3}$'
);

ALTER TABLE public.machines ADD CONSTRAINT chk_machines_purchase_cost_non_negative CHECK (
  purchase_cost IS NULL OR purchase_cost >= 0
);

ALTER TABLE public.machines ADD CONSTRAINT chk_machines_warranty_dates CHECK (
  warranty_start_date IS NULL
  OR warranty_end_date IS NULL
  OR warranty_end_date >= warranty_start_date
);

ALTER TABLE public.machines ADD CONSTRAINT chk_machines_commissioning_date CHECK (
  installation_date IS NULL
  OR commissioning_date IS NULL
  OR commissioning_date >= installation_date
);

-- CHECK constraints on public.machine_status_history
ALTER TABLE public.machine_status_history ADD CONSTRAINT chk_machine_status_history_prev_status CHECK (
  previous_status IS NULL OR previous_status IN ('ACTIVE', 'INACTIVE', 'UNDER_MAINTENANCE', 'BREAKDOWN', 'DECOMMISSIONED')
);

ALTER TABLE public.machine_status_history ADD CONSTRAINT chk_machine_status_history_new_status CHECK (
  new_status IN ('ACTIVE', 'INACTIVE', 'UNDER_MAINTENANCE', 'BREAKDOWN', 'DECOMMISSIONED')
);

-- CHECK constraints on public.machine_maintenance_records
ALTER TABLE public.machine_maintenance_records ADD CONSTRAINT chk_machine_maintenance_type CHECK (
  maintenance_type IN ('PREVENTIVE', 'BREAKDOWN', 'REPAIR', 'INSPECTION', 'OTHER')
);

ALTER TABLE public.machine_maintenance_records ADD CONSTRAINT chk_machine_maintenance_status CHECK (
  status IN ('OPEN', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED')
);

ALTER TABLE public.machine_maintenance_records ADD CONSTRAINT chk_machine_maintenance_downtime CHECK (
  downtime_minutes IS NULL OR downtime_minutes >= 0
);

ALTER TABLE public.machine_maintenance_records ADD CONSTRAINT chk_machine_maintenance_cost CHECK (
  cost IS NULL OR cost >= 0
);

ALTER TABLE public.machine_maintenance_records ADD CONSTRAINT chk_machine_maintenance_currency CHECK (
  currency_code IS NULL OR currency_code ~ '^[A-Z]{3}$'
);

ALTER TABLE public.machine_maintenance_records ADD CONSTRAINT chk_machine_maintenance_dates CHECK (
  started_at IS NULL OR completed_at IS NULL OR completed_at >= started_at
);

-- RLS on public.machines
ALTER TABLE public.machines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.machines FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation_policy ON public.machines
  FOR ALL TO sw_erp_app
  USING (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid);

-- RLS on public.machine_status_history
ALTER TABLE public.machine_status_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.machine_status_history FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation_policy ON public.machine_status_history
  FOR ALL TO sw_erp_app
  USING (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid);

-- RLS on public.machine_maintenance_records
ALTER TABLE public.machine_maintenance_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.machine_maintenance_records FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation_policy ON public.machine_maintenance_records
  FOR ALL TO sw_erp_app
  USING (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid);

-- Post-creation runtime privileges for sw_erp_app (no physical deletes; status history is append-only)
GRANT SELECT, INSERT, UPDATE ON public.machines                    TO sw_erp_app;
GRANT SELECT, INSERT         ON public.machine_status_history      TO sw_erp_app;
GRANT SELECT, INSERT, UPDATE ON public.machine_maintenance_records TO sw_erp_app;
