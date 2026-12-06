-- ================================================================
-- Stage 3A — Work Orders & Work Order Parts (Tenant-Scoped + FORCE RLS)
-- Executed as sw_erp_migrator via MIGRATION_DATABASE_URL.
-- ================================================================

-- CreateTable
CREATE TABLE "work_orders" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "work_order_number" TEXT NOT NULL,
    "customer_id" UUID NOT NULL,
    "title" TEXT,
    "customer_po_number" TEXT,
    "customer_po_date" DATE,
    "order_date" DATE NOT NULL DEFAULT CURRENT_DATE,
    "due_date" DATE NOT NULL,
    "priority" TEXT NOT NULL DEFAULT 'FLEXIBLE',
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "notes" TEXT,
    "released_by_id" UUID,
    "released_at" TIMESTAMPTZ,
    "cancelled_by_id" UUID,
    "cancelled_at" TIMESTAMPTZ,
    "cancellation_reason" TEXT,
    "created_by_id" UUID,
    "updated_by_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "work_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "work_order_parts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "work_order_id" UUID NOT NULL,
    "position_number" INTEGER NOT NULL,
    "part_number" TEXT NOT NULL,
    "part_name" TEXT,
    "drawing_number" TEXT,
    "drawing_revision" TEXT,
    "material" TEXT NOT NULL,
    "required_quantity" DECIMAL(12,3) NOT NULL,
    "unit_of_measure" TEXT NOT NULL DEFAULT 'NOS',
    "technical_notes" TEXT,
    "archived_at" TIMESTAMPTZ,
    "created_by_id" UUID,
    "updated_by_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "work_order_parts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "work_orders_company_id_idx" ON "work_orders"("company_id");

-- CreateIndex
CREATE INDEX "work_orders_company_id_status_idx" ON "work_orders"("company_id", "status");

-- CreateIndex
CREATE INDEX "work_orders_company_id_priority_idx" ON "work_orders"("company_id", "priority");

-- CreateIndex
CREATE INDEX "work_orders_company_id_customer_id_idx" ON "work_orders"("company_id", "customer_id");

-- CreateIndex
CREATE INDEX "work_orders_company_id_due_date_idx" ON "work_orders"("company_id", "due_date");

-- CreateIndex
CREATE INDEX "work_orders_company_id_created_at_idx" ON "work_orders"("company_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "uq_work_orders_company_id_id" ON "work_orders"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_work_orders_company_number" ON "work_orders"("company_id", "work_order_number");

-- CreateIndex
CREATE INDEX "work_order_parts_company_id_idx" ON "work_order_parts"("company_id");

-- CreateIndex
CREATE INDEX "work_order_parts_company_id_work_order_id_position_number_idx" ON "work_order_parts"("company_id", "work_order_id", "position_number");

-- CreateIndex
CREATE INDEX "work_order_parts_company_id_part_number_idx" ON "work_order_parts"("company_id", "part_number");

-- CreateIndex
CREATE UNIQUE INDEX "uq_work_order_parts_company_id_id" ON "work_order_parts"("company_id", "id");

-- Partial unique index for active (non-archived) position numbers per Work Order
CREATE UNIQUE INDEX "idx_work_order_parts_unique_position"
  ON public.work_order_parts ("company_id", "work_order_id", "position_number")
  WHERE "archived_at" IS NULL;

-- AddForeignKey
ALTER TABLE "work_orders"
  ADD CONSTRAINT "work_orders_company_id_fkey"
  FOREIGN KEY ("company_id") REFERENCES "companies"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey (Tenant-safe composite Customer FK)
ALTER TABLE "work_orders"
  ADD CONSTRAINT "work_orders_company_customer_fkey"
  FOREIGN KEY ("company_id", "customer_id") REFERENCES "customers"("company_id", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_orders"
  ADD CONSTRAINT "work_orders_created_by_id_fkey"
  FOREIGN KEY ("created_by_id") REFERENCES "users"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_orders"
  ADD CONSTRAINT "work_orders_updated_by_id_fkey"
  FOREIGN KEY ("updated_by_id") REFERENCES "users"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_orders"
  ADD CONSTRAINT "work_orders_released_by_id_fkey"
  FOREIGN KEY ("released_by_id") REFERENCES "users"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_orders"
  ADD CONSTRAINT "work_orders_cancelled_by_id_fkey"
  FOREIGN KEY ("cancelled_by_id") REFERENCES "users"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_order_parts"
  ADD CONSTRAINT "work_order_parts_company_id_fkey"
  FOREIGN KEY ("company_id") REFERENCES "companies"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey (Tenant-safe composite Work Order FK)
ALTER TABLE "work_order_parts"
  ADD CONSTRAINT "work_order_parts_company_work_order_fkey"
  FOREIGN KEY ("company_id", "work_order_id") REFERENCES "work_orders"("company_id", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_order_parts"
  ADD CONSTRAINT "work_order_parts_created_by_id_fkey"
  FOREIGN KEY ("created_by_id") REFERENCES "users"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_order_parts"
  ADD CONSTRAINT "work_order_parts_updated_by_id_fkey"
  FOREIGN KEY ("updated_by_id") REFERENCES "users"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

-- ── Custom Stage 3A Domain Integrity CHECK Constraints ──────────────────────

ALTER TABLE public.work_orders ADD CONSTRAINT chk_work_orders_number_format CHECK (
  work_order_number ~ '^WO-[0-9]{6,}$'
);

ALTER TABLE public.work_orders ADD CONSTRAINT chk_work_orders_priority CHECK (
  priority IN ('STRICT', 'FLEXIBLE', 'URGENT')
);

ALTER TABLE public.work_orders ADD CONSTRAINT chk_work_orders_status CHECK (
  status IN ('DRAFT', 'RELEASED', 'CANCELLED')
);

ALTER TABLE public.work_orders ADD CONSTRAINT chk_work_orders_due_date CHECK (
  due_date >= order_date
);

ALTER TABLE public.work_orders ADD CONSTRAINT chk_work_orders_release_audit CHECK (
  (status = 'DRAFT' AND released_at IS NULL AND released_by_id IS NULL)
  OR (status = 'RELEASED' AND released_at IS NOT NULL)
  OR (status = 'CANCELLED')
);

ALTER TABLE public.work_orders ADD CONSTRAINT chk_work_orders_cancel_audit CHECK (
  (
    status = 'CANCELLED'
    AND cancelled_at IS NOT NULL
    AND cancellation_reason IS NOT NULL
    AND length(btrim(cancellation_reason)) > 0
  )
  OR (
    status <> 'CANCELLED'
    AND cancelled_at IS NULL
    AND cancelled_by_id IS NULL
    AND cancellation_reason IS NULL
  )
);

ALTER TABLE public.work_order_parts ADD CONSTRAINT chk_work_order_parts_position_positive CHECK (
  position_number >= 1
);

ALTER TABLE public.work_order_parts ADD CONSTRAINT chk_work_order_parts_quantity_uom CHECK (
  unit_of_measure IN ('NOS', 'PCS', 'SET', 'KG', 'M')
  AND required_quantity > 0
  AND (
    unit_of_measure NOT IN ('NOS', 'PCS', 'SET')
    OR required_quantity = trunc(required_quantity)
  )
);

-- ── RLS + FORCE RLS & Privilege Hardening ───────────────────────────────────

ALTER TABLE public.work_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.work_orders FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation_policy ON public.work_orders
  FOR ALL TO sw_erp_app
  USING (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid);

ALTER TABLE public.work_order_parts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.work_order_parts FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation_policy ON public.work_order_parts
  FOR ALL TO sw_erp_app
  USING (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid);

REVOKE ALL ON public.work_orders      FROM sw_erp_app;
REVOKE ALL ON public.work_order_parts FROM sw_erp_app;

GRANT SELECT, INSERT, UPDATE ON public.work_orders      TO sw_erp_app;
GRANT SELECT, INSERT, UPDATE ON public.work_order_parts TO sw_erp_app;
