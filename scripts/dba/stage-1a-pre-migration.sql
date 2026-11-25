-- ================================================================
-- STAGE 1: PRE-MIGRATION DBA PROVISIONING SCRIPT
-- Run ONCE as postgres superuser BEFORE Stage 2 Prisma migration.
-- Prerequisites: sw_erp_migrator and sw_erp_app already created per
-- docs/database/postgresql-runtime-role.md.
-- No table-level GRANT statements appear here (tables do not exist yet).
-- ================================================================

-- 1. Create the dedicated NOLOGIN auth-function owner role
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'sw_erp_auth_fn') THEN
    CREATE ROLE sw_erp_auth_fn WITH
      NOLOGIN
      NOSUPERUSER
      NOBYPASSRLS
      NOCREATEDB
      NOCREATEROLE
      NOREPLICATION
      INHERIT;
  ELSE
    RAISE NOTICE 'Role sw_erp_auth_fn already exists — skipping.';
  END IF;
END
$$;

-- 2. Schema access
GRANT USAGE ON SCHEMA public TO sw_erp_app;
GRANT USAGE ON SCHEMA public TO sw_erp_auth_fn;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;

-- 3. Default privileges for future objects created by sw_erp_migrator
ALTER DEFAULT PRIVILEGES FOR ROLE sw_erp_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO sw_erp_app;

ALTER DEFAULT PRIVILEGES FOR ROLE sw_erp_migrator IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO sw_erp_app;
