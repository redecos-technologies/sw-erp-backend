-- ================================================================
-- Stage 1A — Company & Access Control Migration (Stage 2)
-- Executed as sw_erp_migrator via MIGRATION_DATABASE_URL.
--
-- Prerequisites:
--   Run scripts/dba/stage-1a-pre-migration.sql (Stage 1) as postgres first.
--   Note: CREATE SCHEMA IF NOT EXISTS "public" is omitted intentionally
--   because schema "public" already exists and sw_erp_migrator holds
--   USAGE/CREATE on public without database-level CREATE on sw-erp.
--
-- Post-migration:
--   Run scripts/dba/stage-1a-post-migration.sql (Stage 3) as postgres
--   to transfer function ownership to sw_erp_auth_fn and grant EXECUTE
--   to sw_erp_app.
-- ================================================================

-- ── Prisma-generated DDL ─────────────────────────────────────────────────────

-- CreateTable
CREATE TABLE "companies" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "industry" TEXT,
    "address" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "companies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "role_id" SMALLINT NOT NULL,
    "email" TEXT,
    "username" TEXT,
    "password_hash" TEXT NOT NULL,
    "full_name" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "last_login_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "permissions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "key" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "module" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "permissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "role_permissions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "role_id" SMALLINT NOT NULL,
    "permission_id" UUID NOT NULL,

    CONSTRAINT "role_permissions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "companies_slug_key" ON "companies"("slug");

-- CreateIndex
CREATE INDEX "users_company_id_idx" ON "users"("company_id");

-- CreateIndex
CREATE UNIQUE INDEX "permissions_key_key" ON "permissions"("key");

-- CreateIndex
CREATE INDEX "permissions_module_idx" ON "permissions"("module");

-- CreateIndex
CREATE INDEX "role_permissions_permission_id_idx" ON "role_permissions"("permission_id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_role_permission" ON "role_permissions"("role_id", "permission_id");

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_permission_id_fkey" FOREIGN KEY ("permission_id") REFERENCES "permissions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ── Custom Stage 1A Security & Integrity SQL ─────────────────────────────────

-- 1. Partial unique indexes on public.users
CREATE UNIQUE INDEX idx_users_email_unique
  ON public.users (email) WHERE email IS NOT NULL;

CREATE UNIQUE INDEX idx_users_username_company
  ON public.users (company_id, username) WHERE username IS NOT NULL;

CREATE UNIQUE INDEX idx_users_one_owner_per_company
  ON public.users (company_id) WHERE role_id = 1;

-- 2. CHECK constraints on public.users and public.role_permissions
ALTER TABLE public.users ADD CONSTRAINT chk_users_role_id CHECK (
  role_id BETWEEN 1 AND 6
);

ALTER TABLE public.users ADD CONSTRAINT chk_users_owner_admin_identifier CHECK (
  (role_id IN (1, 2) AND email IS NOT NULL AND username IS NULL)
  OR role_id NOT IN (1, 2)
);

ALTER TABLE public.users ADD CONSTRAINT chk_users_employee_identifier CHECK (
  (role_id NOT IN (1, 2) AND username IS NOT NULL AND email IS NULL)
  OR role_id IN (1, 2)
);

ALTER TABLE public.role_permissions ADD CONSTRAINT chk_role_permissions_role_id CHECK (
  role_id BETWEEN 1 AND 6
);

-- 3. RLS on public.companies
ALTER TABLE public.companies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.companies FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation_policy ON public.companies
  FOR ALL TO sw_erp_app
  USING (id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (id = NULLIF(current_setting('app.current_company_id', true), '')::uuid);

CREATE POLICY auth_fn_bypass_policy ON public.companies
  FOR SELECT TO sw_erp_auth_fn
  USING (true);

-- 4. RLS on public.users
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation_policy ON public.users
  FOR ALL TO sw_erp_app
  USING (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid);

CREATE POLICY auth_fn_bypass_policy ON public.users
  FOR SELECT TO sw_erp_auth_fn
  USING (true);

-- 5. Post-creation table privileges
GRANT SELECT, INSERT, UPDATE, DELETE ON public.companies TO sw_erp_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.users     TO sw_erp_app;

GRANT  SELECT                 ON public.permissions      TO sw_erp_app;
REVOKE INSERT, UPDATE, DELETE ON public.permissions      FROM sw_erp_app;

GRANT  SELECT                 ON public.role_permissions TO sw_erp_app;
REVOKE INSERT, UPDATE, DELETE ON public.role_permissions FROM sw_erp_app;

GRANT SELECT ON public.companies TO sw_erp_auth_fn;
GRANT SELECT ON public.users     TO sw_erp_auth_fn;

-- 6. SECURITY DEFINER function definitions + immediate PUBLIC revoke
CREATE OR REPLACE FUNCTION public.auth_lookup_user_by_email(p_email TEXT)
RETURNS TABLE (
  user_id UUID, company_id UUID, role_id SMALLINT,
  password_hash TEXT, full_name TEXT,
  is_active BOOLEAN, company_active BOOLEAN
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF p_email IS NULL OR pg_catalog.length(pg_catalog.btrim(p_email)) = 0 THEN
    RETURN;
  END IF;
  RETURN QUERY
    SELECT u.id, u.company_id, u.role_id, u.password_hash, u.full_name,
           u.is_active, c.is_active
    FROM public.companies c
    JOIN public.users u ON u.company_id = c.id
    WHERE u.email = p_email
      AND u.role_id IN (1, 2)
    LIMIT 1;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.auth_lookup_user_by_email(TEXT) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.auth_lookup_user_by_username(
  p_company_slug TEXT, p_username TEXT
)
RETURNS TABLE (
  user_id UUID, company_id UUID, role_id SMALLINT,
  password_hash TEXT, full_name TEXT,
  is_active BOOLEAN, company_active BOOLEAN
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF p_company_slug IS NULL OR pg_catalog.length(pg_catalog.btrim(p_company_slug)) = 0 THEN
    RETURN;
  END IF;
  IF p_username IS NULL OR pg_catalog.length(pg_catalog.btrim(p_username)) = 0 THEN
    RETURN;
  END IF;
  RETURN QUERY
    SELECT u.id, u.company_id, u.role_id, u.password_hash, u.full_name,
           u.is_active, c.is_active
    FROM public.companies c
    JOIN public.users u ON u.company_id = c.id
    WHERE c.slug     = p_company_slug
      AND u.username = p_username
      AND u.role_id NOT IN (1, 2)
    LIMIT 1;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.auth_lookup_user_by_username(TEXT, TEXT) FROM PUBLIC;
