-- ================================================================
-- Stage 1B — Device Access Control & WebAuthn Migration
-- Executed as sw_erp_migrator via MIGRATION_DATABASE_URL.
-- Note: CREATE SCHEMA IF NOT EXISTS "public" is intentionally omitted
-- because schema "public" exists and sw_erp_migrator has USAGE/CREATE
-- on public without database-level CREATE privilege on sw-erp.
-- ================================================================

-- CreateTable
CREATE TABLE "user_devices" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "credential_id" TEXT NOT NULL,
    "public_key" BYTEA NOT NULL,
    "counter" BIGINT NOT NULL DEFAULT 0,
    "device_name" TEXT,
    "authenticator_type" TEXT NOT NULL,
    "credential_backed_up" BOOLEAN NOT NULL DEFAULT false,
    "transports" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "trusted_via_onboarding" BOOLEAN NOT NULL DEFAULT false,
    "approved_by" UUID,
    "approved_at" TIMESTAMPTZ,
    "rejected_by" UUID,
    "rejected_at" TIMESTAMPTZ,
    "revoked_by" UUID,
    "revoked_at" TIMESTAMPTZ,
    "registered_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_used_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "user_devices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "webauthn_challenges" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "challenge" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "device_name" TEXT,
    "expires_at" TIMESTAMPTZ NOT NULL,
    "consumed_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "webauthn_challenges_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "user_devices_credential_id_key" ON "user_devices"("credential_id");

-- CreateIndex
CREATE INDEX "user_devices_company_id_idx" ON "user_devices"("company_id");

-- CreateIndex
CREATE INDEX "user_devices_company_id_user_id_status_idx" ON "user_devices"("company_id", "user_id", "status");

-- CreateIndex
CREATE INDEX "user_devices_company_id_status_idx" ON "user_devices"("company_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "webauthn_challenges_challenge_key" ON "webauthn_challenges"("challenge");

-- CreateIndex
CREATE INDEX "webauthn_challenges_company_id_user_id_type_idx" ON "webauthn_challenges"("company_id", "user_id", "type");

-- CreateIndex
CREATE INDEX "webauthn_challenges_expires_at_idx" ON "webauthn_challenges"("expires_at");

-- AddForeignKey
ALTER TABLE "user_devices" ADD CONSTRAINT "user_devices_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_devices" ADD CONSTRAINT "user_devices_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_devices" ADD CONSTRAINT "user_devices_approved_by_fkey" FOREIGN KEY ("approved_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_devices" ADD CONSTRAINT "user_devices_rejected_by_fkey" FOREIGN KEY ("rejected_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_devices" ADD CONSTRAINT "user_devices_revoked_by_fkey" FOREIGN KEY ("revoked_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "webauthn_challenges" ADD CONSTRAINT "webauthn_challenges_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "webauthn_challenges" ADD CONSTRAINT "webauthn_challenges_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ── Custom Stage 1B Integrity, Concurrency & RLS SQL ─────────────────────────

-- 1. Database-level guard: at most ONE auto-trusted initial Owner device per company
CREATE UNIQUE INDEX idx_user_devices_one_onboarding_trusted_per_company
  ON public.user_devices (company_id)
  WHERE trusted_via_onboarding = true;

-- 2. CHECK constraints
ALTER TABLE public.user_devices ADD CONSTRAINT chk_user_devices_status CHECK (
  status IN ('PENDING', 'APPROVED', 'REJECTED', 'REVOKED')
);

ALTER TABLE public.user_devices ADD CONSTRAINT chk_user_devices_counter_non_negative CHECK (
  counter >= 0
);

ALTER TABLE public.webauthn_challenges ADD CONSTRAINT chk_webauthn_challenges_type CHECK (
  type IN ('ONBOARDING_REGISTRATION', 'DEVICE_REGISTRATION', 'AUTHENTICATION')
);

-- 3. RLS on public.user_devices
ALTER TABLE public.user_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_devices FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation_policy ON public.user_devices
  FOR ALL TO sw_erp_app
  USING (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid);

-- 4. RLS on public.webauthn_challenges
ALTER TABLE public.webauthn_challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.webauthn_challenges FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation_policy ON public.webauthn_challenges
  FOR ALL TO sw_erp_app
  USING (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid);

-- 5. Post-creation table privileges for runtime role sw_erp_app
GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_devices        TO sw_erp_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.webauthn_challenges TO sw_erp_app;
