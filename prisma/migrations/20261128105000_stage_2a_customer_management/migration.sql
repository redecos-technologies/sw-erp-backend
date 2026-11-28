-- ================================================================
-- Stage 2A — Customer Master Data & Per-Tenant Sequences
-- Executed as sw_erp_migrator via MIGRATION_DATABASE_URL.
-- Note: CREATE SCHEMA IF NOT EXISTS "public" is omitted intentionally
-- because schema "public" exists and sw_erp_migrator has USAGE/CREATE
-- on public without database-level CREATE privilege on sw-erp.
-- ================================================================

-- CreateTable
CREATE TABLE "company_sequences" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "entity_key" TEXT NOT NULL,
    "last_value" BIGINT NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "company_sequences_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customers" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "customer_code" TEXT NOT NULL,
    "customer_name" TEXT NOT NULL,
    "customer_type" TEXT NOT NULL DEFAULT 'COMPANY',
    "display_name" TEXT,
    "contact_person" TEXT,
    "email" TEXT,
    "phone" TEXT,
    "alternate_phone" TEXT,
    "website" TEXT,
    "gstin" TEXT,
    "pan" TEXT,
    "billing_address_line1" TEXT,
    "billing_address_line2" TEXT,
    "billing_city" TEXT,
    "billing_district" TEXT,
    "billing_state" TEXT,
    "billing_state_code" TEXT,
    "billing_postal_code" TEXT,
    "billing_country" TEXT,
    "shipping_address_line1" TEXT,
    "shipping_address_line2" TEXT,
    "shipping_city" TEXT,
    "shipping_district" TEXT,
    "shipping_state" TEXT,
    "shipping_state_code" TEXT,
    "shipping_postal_code" TEXT,
    "shipping_country" TEXT,
    "notes" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "archived_at" TIMESTAMPTZ,
    "created_by_id" UUID,
    "updated_by_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "customers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "company_sequences_company_id_idx" ON "company_sequences"("company_id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_company_sequences_company_entity" ON "company_sequences"("company_id", "entity_key");

-- CreateIndex
CREATE INDEX "customers_company_id_idx" ON "customers"("company_id");

-- CreateIndex
CREATE INDEX "customers_company_id_status_idx" ON "customers"("company_id", "status");

-- CreateIndex
CREATE INDEX "customers_company_id_customer_type_idx" ON "customers"("company_id", "customer_type");

-- CreateIndex
CREATE INDEX "customers_company_id_customer_name_idx" ON "customers"("company_id", "customer_name");

-- CreateIndex
CREATE INDEX "customers_company_id_billing_city_idx" ON "customers"("company_id", "billing_city");

-- CreateIndex
CREATE INDEX "customers_company_id_billing_state_idx" ON "customers"("company_id", "billing_state");

-- CreateIndex
CREATE INDEX "customers_company_id_created_at_idx" ON "customers"("company_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "uq_customers_company_id_id" ON "customers"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_customers_company_code" ON "customers"("company_id", "customer_code");

-- AddForeignKey
ALTER TABLE "company_sequences" ADD CONSTRAINT "company_sequences_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customers" ADD CONSTRAINT "customers_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customers" ADD CONSTRAINT "customers_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customers" ADD CONSTRAINT "customers_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ── Custom Stage 2A Integrity, Uniqueness & RLS SQL ──────────────────────────

-- Per-company GSTIN uniqueness when provided
CREATE UNIQUE INDEX idx_customers_company_gstin_unique
  ON public.customers ("company_id", "gstin") WHERE "gstin" IS NOT NULL;

-- CHECK constraints on public.company_sequences and public.customers
ALTER TABLE public.company_sequences ADD CONSTRAINT chk_company_sequences_last_value CHECK (
  last_value >= 0
);

ALTER TABLE public.customers ADD CONSTRAINT chk_customers_type CHECK (
  customer_type IN ('COMPANY', 'INDIVIDUAL')
);

ALTER TABLE public.customers ADD CONSTRAINT chk_customers_status CHECK (
  status IN ('ACTIVE', 'INACTIVE')
);

ALTER TABLE public.customers ADD CONSTRAINT chk_customers_code_format CHECK (
  customer_code ~ '^CUST-[0-9]{6,}$'
);

ALTER TABLE public.customers ADD CONSTRAINT chk_customers_gstin_format CHECK (
  gstin IS NULL OR gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$'
);

ALTER TABLE public.customers ADD CONSTRAINT chk_customers_pan_format CHECK (
  pan IS NULL OR pan ~ '^[A-Z]{5}[0-9]{4}[A-Z]{1}$'
);

-- RLS on public.company_sequences
ALTER TABLE public.company_sequences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.company_sequences FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation_policy ON public.company_sequences
  FOR ALL TO sw_erp_app
  USING (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid);

-- RLS on public.customers
ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customers FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation_policy ON public.customers
  FOR ALL TO sw_erp_app
  USING (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid);

-- Post-creation DML-only privileges for runtime role sw_erp_app
GRANT SELECT, INSERT, UPDATE, DELETE ON public.company_sequences TO sw_erp_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.customers         TO sw_erp_app;
