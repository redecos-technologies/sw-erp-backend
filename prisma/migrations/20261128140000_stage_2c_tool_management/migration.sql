-- ================================================================
-- Stage 2C — Tool Definitions, Physical Tool Instances, Life Ledger,
--            Condition/Status Audit Trails & Resharpening History
-- Executed as sw_erp_migrator via MIGRATION_DATABASE_URL.
-- ================================================================

-- CreateTable
CREATE TABLE "tools" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "tool_code" TEXT NOT NULL,
    "tool_name" TEXT NOT NULL,
    "tool_type" TEXT NOT NULL,
    "tool_category" TEXT,
    "manufacturer" TEXT,
    "manufacturer_part_number" TEXT,
    "description" TEXT,
    "specifications" JSONB,
    "specification_version" INTEGER NOT NULL DEFAULT 1,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "notes" TEXT,
    "archived_at" TIMESTAMPTZ,
    "created_by_id" UUID,
    "updated_by_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "tools_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tool_instances" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "tool_id" UUID NOT NULL,
    "instance_code" TEXT NOT NULL,
    "serial_number" TEXT,
    "batch_number" TEXT,
    "purchase_date" DATE,
    "purchase_cost" DECIMAL(14,2),
    "currency_code" TEXT,
    "condition" TEXT NOT NULL DEFAULT 'NEW',
    "condition_notes" TEXT,
    "life_tracking_enabled" BOOLEAN NOT NULL DEFAULT true,
    "life_unit" TEXT NOT NULL DEFAULT 'HOURS',
    "expected_life_hours" DECIMAL(10,2),
    "remaining_life_hours" DECIMAL(10,2),
    "used_life_hours" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "last_life_updated_at" TIMESTAMPTZ,
    "last_used_at" TIMESTAMPTZ,
    "status" TEXT NOT NULL DEFAULT 'AVAILABLE',
    "storage_location" TEXT,
    "notes" TEXT,
    "archived_at" TIMESTAMPTZ,
    "created_by_id" UUID,
    "updated_by_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "tool_instances_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tool_life_transactions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "tool_instance_id" UUID NOT NULL,
    "transaction_type" TEXT NOT NULL,
    "quantity_hours" DECIMAL(10,2) NOT NULL,
    "previous_remaining_life_hours" DECIMAL(10,2) NOT NULL,
    "new_remaining_life_hours" DECIMAL(10,2) NOT NULL,
    "reason" TEXT,
    "reference" TEXT,
    "source_type" TEXT NOT NULL,
    "source_id" UUID,
    "notes" TEXT,
    "actor_user_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tool_life_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tool_condition_history" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "tool_instance_id" UUID NOT NULL,
    "previous_condition" TEXT,
    "new_condition" TEXT NOT NULL,
    "reason" TEXT,
    "notes" TEXT,
    "actor_user_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tool_condition_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tool_status_history" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "tool_instance_id" UUID NOT NULL,
    "previous_status" TEXT,
    "new_status" TEXT NOT NULL,
    "reason" TEXT,
    "notes" TEXT,
    "actor_user_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tool_status_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tool_resharpening_records" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "tool_instance_id" UUID NOT NULL,
    "service_type" TEXT NOT NULL,
    "service_date" DATE NOT NULL,
    "service_provider" TEXT,
    "cost" DECIMAL(14,2),
    "currency_code" TEXT,
    "life_restored_hours" DECIMAL(10,2),
    "previous_remaining_life_hours" DECIMAL(10,2),
    "new_remaining_life_hours" DECIMAL(10,2),
    "condition_after" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "notes" TEXT,
    "actor_user_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tool_resharpening_records_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "tools_company_id_idx" ON "tools"("company_id");
CREATE INDEX "tools_company_id_status_idx" ON "tools"("company_id", "status");
CREATE INDEX "tools_company_id_tool_type_idx" ON "tools"("company_id", "tool_type");
CREATE INDEX "tools_company_id_tool_category_idx" ON "tools"("company_id", "tool_category");
CREATE INDEX "tools_company_id_manufacturer_idx" ON "tools"("company_id", "manufacturer");
CREATE INDEX "tools_company_id_created_at_idx" ON "tools"("company_id", "created_at");
CREATE UNIQUE INDEX "uq_tools_company_id_id" ON "tools"("company_id", "id");
CREATE UNIQUE INDEX "uq_tools_company_code" ON "tools"("company_id", "tool_code");

CREATE INDEX "tool_instances_company_id_idx" ON "tool_instances"("company_id");
CREATE INDEX "tool_instances_company_id_tool_id_idx" ON "tool_instances"("company_id", "tool_id");
CREATE INDEX "tool_instances_company_id_status_idx" ON "tool_instances"("company_id", "status");
CREATE INDEX "tool_instances_company_id_condition_idx" ON "tool_instances"("company_id", "condition");
CREATE INDEX "tool_instances_company_id_storage_location_idx" ON "tool_instances"("company_id", "storage_location");
CREATE INDEX "tool_instances_company_id_created_at_idx" ON "tool_instances"("company_id", "created_at");
CREATE UNIQUE INDEX "uq_tool_instances_company_id_id" ON "tool_instances"("company_id", "id");
CREATE UNIQUE INDEX "uq_tool_instances_company_code" ON "tool_instances"("company_id", "instance_code");

CREATE INDEX "tool_life_transactions_company_id_idx" ON "tool_life_transactions"("company_id");
CREATE INDEX "tool_life_transactions_company_id_tool_instance_id_created__idx" ON "tool_life_transactions"("company_id", "tool_instance_id", "created_at");
CREATE INDEX "tool_life_transactions_company_id_transaction_type_idx" ON "tool_life_transactions"("company_id", "transaction_type");

CREATE INDEX "tool_condition_history_company_id_idx" ON "tool_condition_history"("company_id");
CREATE INDEX "tool_condition_history_company_id_tool_instance_id_created__idx" ON "tool_condition_history"("company_id", "tool_instance_id", "created_at");

CREATE INDEX "tool_status_history_company_id_idx" ON "tool_status_history"("company_id");
CREATE INDEX "tool_status_history_company_id_tool_instance_id_created_at_idx" ON "tool_status_history"("company_id", "tool_instance_id", "created_at");

CREATE INDEX "tool_resharpening_records_company_id_idx" ON "tool_resharpening_records"("company_id");
CREATE INDEX "tool_resharpening_records_company_id_tool_instance_id_creat_idx" ON "tool_resharpening_records"("company_id", "tool_instance_id", "created_at");

-- AddForeignKey
ALTER TABLE "tools" ADD CONSTRAINT "tools_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tools" ADD CONSTRAINT "tools_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "tools" ADD CONSTRAINT "tools_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "tool_instances" ADD CONSTRAINT "tool_instances_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tool_instances" ADD CONSTRAINT "tool_instances_company_tool_fkey" FOREIGN KEY ("company_id", "tool_id") REFERENCES "tools"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tool_instances" ADD CONSTRAINT "tool_instances_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "tool_instances" ADD CONSTRAINT "tool_instances_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "tool_life_transactions" ADD CONSTRAINT "tool_life_transactions_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tool_life_transactions" ADD CONSTRAINT "tool_life_tx_company_instance_fkey" FOREIGN KEY ("company_id", "tool_instance_id") REFERENCES "tool_instances"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tool_life_transactions" ADD CONSTRAINT "tool_life_transactions_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "tool_condition_history" ADD CONSTRAINT "tool_condition_history_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tool_condition_history" ADD CONSTRAINT "tool_cond_hist_company_instance_fkey" FOREIGN KEY ("company_id", "tool_instance_id") REFERENCES "tool_instances"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tool_condition_history" ADD CONSTRAINT "tool_condition_history_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "tool_status_history" ADD CONSTRAINT "tool_status_history_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tool_status_history" ADD CONSTRAINT "tool_stat_hist_company_instance_fkey" FOREIGN KEY ("company_id", "tool_instance_id") REFERENCES "tool_instances"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tool_status_history" ADD CONSTRAINT "tool_status_history_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "tool_resharpening_records" ADD CONSTRAINT "tool_resharpening_records_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tool_resharpening_records" ADD CONSTRAINT "tool_resharp_company_instance_fkey" FOREIGN KEY ("company_id", "tool_instance_id") REFERENCES "tool_instances"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tool_resharpening_records" ADD CONSTRAINT "tool_resharpening_records_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ── Custom Stage 2C Uniqueness, Constraints, RLS & Privilege Hardening ───────

-- Case-insensitive per-company serial number uniqueness on tool instances
CREATE UNIQUE INDEX idx_tool_instances_company_serial_unique
  ON public.tool_instances ("company_id", UPPER("serial_number"))
  WHERE "serial_number" IS NOT NULL;

-- Idempotent source event protection per company
CREATE UNIQUE INDEX idx_tool_life_tx_company_source_idempotent
  ON public.tool_life_transactions ("company_id", "source_type", "source_id")
  WHERE "source_id" IS NOT NULL;

-- CHECK constraints on public.tools
ALTER TABLE public.tools ADD CONSTRAINT chk_tools_type CHECK (
  tool_type IN (
    'END_MILL',
    'FACE_MILL',
    'BALL_NOSE',
    'DRILL',
    'REAMER',
    'TAP',
    'BORING_BAR',
    'TURNING_INSERT',
    'MILLING_INSERT',
    'THREADING_TOOL',
    'CHAMFER_MILL',
    'OTHER'
  )
);

ALTER TABLE public.tools ADD CONSTRAINT chk_tools_category CHECK (
  tool_category IS NULL OR tool_category IN (
    'MILLING',
    'DRILLING',
    'TURNING',
    'THREADING',
    'BORING',
    'REAMING',
    'FINISHING',
    'OTHER'
  )
);

ALTER TABLE public.tools ADD CONSTRAINT chk_tools_status CHECK (
  status IN ('ACTIVE', 'INACTIVE')
);

ALTER TABLE public.tools ADD CONSTRAINT chk_tools_code_format CHECK (
  tool_code ~ '^TOOL-[0-9]{6,}$'
);

ALTER TABLE public.tools ADD CONSTRAINT chk_tools_spec_version CHECK (
  specification_version >= 1
);

-- CHECK constraints on public.tool_instances
ALTER TABLE public.tool_instances ADD CONSTRAINT chk_tool_instances_code_format CHECK (
  instance_code ~ '^TINST-[0-9]{6,}$'
);

ALTER TABLE public.tool_instances ADD CONSTRAINT chk_tool_instances_condition CHECK (
  condition IN ('NEW', 'USED', 'RESHARPENED', 'REFURBISHED', 'DAMAGED')
);

ALTER TABLE public.tool_instances ADD CONSTRAINT chk_tool_instances_status CHECK (
  status IN ('AVAILABLE', 'IN_USE', 'UNDER_RESHARPENING', 'DAMAGED', 'RETIRED', 'LOST')
);

ALTER TABLE public.tool_instances ADD CONSTRAINT chk_tool_instances_life_unit CHECK (
  life_unit IN ('HOURS', 'NONE')
);

ALTER TABLE public.tool_instances ADD CONSTRAINT chk_tool_instances_currency_format CHECK (
  currency_code IS NULL OR currency_code ~ '^[A-Z]{3}$'
);

ALTER TABLE public.tool_instances ADD CONSTRAINT chk_tool_instances_purchase_cost CHECK (
  purchase_cost IS NULL OR purchase_cost >= 0
);

ALTER TABLE public.tool_instances ADD CONSTRAINT chk_tool_instances_life_non_negative CHECK (
  (expected_life_hours IS NULL OR expected_life_hours > 0)
  AND (remaining_life_hours IS NULL OR remaining_life_hours >= 0)
  AND used_life_hours >= 0
);

ALTER TABLE public.tool_instances ADD CONSTRAINT chk_tool_instances_life_consistency CHECK (
  (life_tracking_enabled = false AND life_unit = 'NONE' AND expected_life_hours IS NULL AND remaining_life_hours IS NULL)
  OR
  (life_tracking_enabled = true AND life_unit = 'HOURS' AND expected_life_hours IS NOT NULL AND remaining_life_hours IS NOT NULL)
);

-- CHECK constraints on append-only history tables
ALTER TABLE public.tool_life_transactions ADD CONSTRAINT chk_tool_life_tx_type CHECK (
  transaction_type IN ('INITIAL', 'CONSUMPTION', 'ADJUSTMENT', 'RESET', 'RESHARPENING')
);

ALTER TABLE public.tool_life_transactions ADD CONSTRAINT chk_tool_life_tx_source CHECK (
  source_type IN ('REGISTRATION', 'MANUAL', 'PRODUCTION', 'RESHARPENING', 'ADJUSTMENT')
);

ALTER TABLE public.tool_life_transactions ADD CONSTRAINT chk_tool_life_tx_non_negative CHECK (
  quantity_hours >= 0
  AND previous_remaining_life_hours >= 0
  AND new_remaining_life_hours >= 0
);

ALTER TABLE public.tool_condition_history ADD CONSTRAINT chk_tool_cond_hist_prev CHECK (
  previous_condition IS NULL OR previous_condition IN ('NEW', 'USED', 'RESHARPENED', 'REFURBISHED', 'DAMAGED')
);

ALTER TABLE public.tool_condition_history ADD CONSTRAINT chk_tool_cond_hist_new CHECK (
  new_condition IN ('NEW', 'USED', 'RESHARPENED', 'REFURBISHED', 'DAMAGED')
);

ALTER TABLE public.tool_status_history ADD CONSTRAINT chk_tool_stat_hist_prev CHECK (
  previous_status IS NULL OR previous_status IN ('AVAILABLE', 'IN_USE', 'UNDER_RESHARPENING', 'DAMAGED', 'RETIRED', 'LOST')
);

ALTER TABLE public.tool_status_history ADD CONSTRAINT chk_tool_stat_hist_new CHECK (
  new_status IN ('AVAILABLE', 'IN_USE', 'UNDER_RESHARPENING', 'DAMAGED', 'RETIRED', 'LOST')
);

ALTER TABLE public.tool_resharpening_records ADD CONSTRAINT chk_tool_resharp_service_type CHECK (
  service_type IN ('RESHARPENING', 'REFURBISHMENT')
);

ALTER TABLE public.tool_resharpening_records ADD CONSTRAINT chk_tool_resharp_condition_after CHECK (
  condition_after IN ('RESHARPENED', 'REFURBISHED')
);

ALTER TABLE public.tool_resharpening_records ADD CONSTRAINT chk_tool_resharp_values CHECK (
  (cost IS NULL OR cost >= 0)
  AND (currency_code IS NULL OR currency_code ~ '^[A-Z]{3}$')
  AND (life_restored_hours IS NULL OR life_restored_hours > 0)
  AND (previous_remaining_life_hours IS NULL OR previous_remaining_life_hours >= 0)
  AND (new_remaining_life_hours IS NULL OR new_remaining_life_hours >= 0)
);

-- RLS & FORCE ROW LEVEL SECURITY on all 6 tables
ALTER TABLE public.tools ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tools FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation_policy ON public.tools
  FOR ALL TO sw_erp_app
  USING (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid);

ALTER TABLE public.tool_instances ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tool_instances FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation_policy ON public.tool_instances
  FOR ALL TO sw_erp_app
  USING (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid);

ALTER TABLE public.tool_life_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tool_life_transactions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation_policy ON public.tool_life_transactions
  FOR ALL TO sw_erp_app
  USING (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid);

ALTER TABLE public.tool_condition_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tool_condition_history FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation_policy ON public.tool_condition_history
  FOR ALL TO sw_erp_app
  USING (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid);

ALTER TABLE public.tool_status_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tool_status_history FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation_policy ON public.tool_status_history
  FOR ALL TO sw_erp_app
  USING (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid);

ALTER TABLE public.tool_resharpening_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tool_resharpening_records FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation_policy ON public.tool_resharpening_records
  FOR ALL TO sw_erp_app
  USING (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid);

-- Runtime role sw_erp_app privilege hardening:
-- No DELETE on any tool table; all 4 history/audit tables are strictly append-only (SELECT, INSERT only).
REVOKE DELETE         ON public.tools                     FROM sw_erp_app;
REVOKE DELETE         ON public.tool_instances            FROM sw_erp_app;
REVOKE UPDATE, DELETE ON public.tool_life_transactions    FROM sw_erp_app;
REVOKE UPDATE, DELETE ON public.tool_condition_history    FROM sw_erp_app;
REVOKE UPDATE, DELETE ON public.tool_status_history       FROM sw_erp_app;
REVOKE UPDATE, DELETE ON public.tool_resharpening_records FROM sw_erp_app;

GRANT SELECT, INSERT, UPDATE ON public.tools                     TO sw_erp_app;
GRANT SELECT, INSERT, UPDATE ON public.tool_instances            TO sw_erp_app;
GRANT SELECT, INSERT         ON public.tool_life_transactions    TO sw_erp_app;
GRANT SELECT, INSERT         ON public.tool_condition_history    TO sw_erp_app;
GRANT SELECT, INSERT         ON public.tool_status_history       TO sw_erp_app;
GRANT SELECT, INSERT         ON public.tool_resharpening_records TO sw_erp_app;
