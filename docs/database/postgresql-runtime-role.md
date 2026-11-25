# PostgreSQL Dedicated Runtime Role Architecture

## 1. Overview & Security Imperative

In PostgreSQL, Row-Level Security (RLS) is evaluated on queries executed by database roles. However, PostgreSQL grants automatic RLS bypass under specific circumstances:

1. **Superusers**: Any role with `SUPERUSER` privileges **always bypasses RLS**, irrespective of whether `FORCE ROW LEVEL SECURITY` is declared on the table.
2. **Roles with `BYPASSRLS`**: Any role created with or granted `BYPASSRLS` bypasses all security policies.
3. **Table Owners**: By default, the owner of a table bypasses RLS on that table _unless_ `FORCE ROW LEVEL SECURITY` is explicitly set on that table.

> [!CAUTION]
> Normal application operations must **NEVER** connect to the database as the `postgres` superuser, table owner, or any role possessing `BYPASSRLS`. Doing so completely neutralises RLS and creates cross-tenant data leakage risks.

---

## 2. Dual-Role Architecture

To preserve strict separation of concerns, the database uses two distinct roles:

| Role Name         | Scope                 | Key Attributes                            | Used By                                     |
| :---------------- | :-------------------- | :---------------------------------------- | :------------------------------------------ |
| `sw_erp_migrator` | Migrations & DDL      | `NOSUPERUSER`, `NOBYPASSRLS`, owns tables | CI/CD pipeline during `prisma migrate`      |
| `sw_erp_app`      | Runtime application   | `NOSUPERUSER`, `NOBYPASSRLS`, DML only    | Express application process                 |

**Critical ownership rule**: Tables are created by — and therefore owned by — `sw_erp_migrator`. Because `sw_erp_app` does not own any table, it is fully subject to all RLS policies on those tables without needing `FORCE ROW LEVEL SECURITY`. The `FORCE` clause is still applied as defence-in-depth in case a future migration accidentally changes ownership.

**No role membership**: `sw_erp_app` is **not** a member of `sw_erp_migrator`. Role membership would inherit the owner's DDL capabilities and RLS bypass on owned objects, defeating the purpose of the separation.

---

## 3. Production Provisioning Script

Run the following SQL commands as the PostgreSQL cluster administrator (e.g. `postgres`) during initial database setup. The script is written to be **safe to rerun**: the `DO $$ … $$` blocks check for role existence before attempting to create them, and the `GRANT` statements are idempotent.

```sql
-- ============================================================
-- STEP 1: Create the Migrator Role (DDL owner)
-- ============================================================
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sw_erp_migrator') THEN
    CREATE ROLE sw_erp_migrator WITH
      LOGIN
      NOSUPERUSER
      NOBYPASSRLS
      INHERIT
      NOCREATEDB
      NOCREATEROLE
      NOREPLICATION
      PASSWORD '<STRONG_MIGRATOR_PASSWORD>';
  ELSE
    RAISE NOTICE 'Role sw_erp_migrator already exists — skipping CREATE.';
  END IF;
END
$$;

-- ============================================================
-- STEP 2: Create the Application Runtime Role (DML only)
-- ============================================================
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sw_erp_app') THEN
    CREATE ROLE sw_erp_app WITH
      LOGIN
      NOSUPERUSER
      NOBYPASSRLS
      INHERIT
      NOCREATEDB
      NOCREATEROLE
      NOREPLICATION
      PASSWORD '<STRONG_APP_PASSWORD>';
  ELSE
    RAISE NOTICE 'Role sw_erp_app already exists — skipping CREATE.';
  END IF;
END
$$;

-- ============================================================
-- STEP 3: Database-level CONNECT privileges
-- Both roles need to connect to the application database.
-- ============================================================
GRANT CONNECT ON DATABASE "sw-erp" TO sw_erp_migrator;
GRANT CONNECT ON DATABASE "sw-erp" TO sw_erp_app;

-- ============================================================
-- STEP 4: Schema-level privileges
--
-- sw_erp_migrator: USAGE + CREATE so it can create tables,
--   indexes, sequences, and other objects inside the schema.
--
-- sw_erp_app: USAGE only — allows referencing objects inside
--   the schema, but grants NO ability to create new objects.
-- ============================================================
GRANT USAGE, CREATE ON SCHEMA public TO sw_erp_migrator;
GRANT USAGE          ON SCHEMA public TO sw_erp_app;

-- ============================================================
-- STEP 5: Privileges on objects that already exist in the
-- schema (e.g. applied to a database that is not empty).
-- ============================================================
-- Migrator already owns its tables; it needs no explicit grant
-- on existing tables.  Grant DML to the app role on whatever
-- tables exist right now:
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES    IN SCHEMA public TO sw_erp_app;
GRANT USAGE, SELECT                  ON ALL SEQUENCES IN SCHEMA public TO sw_erp_app;

-- ============================================================
-- STEP 6: Default privileges for future objects
--
-- "FOR ROLE sw_erp_migrator" ensures these defaults apply to
-- objects created BY sw_erp_migrator in future migrations,
-- regardless of which session runs the migration.
-- ============================================================
ALTER DEFAULT PRIVILEGES FOR ROLE sw_erp_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES    TO sw_erp_app;

ALTER DEFAULT PRIVILEGES FOR ROLE sw_erp_migrator IN SCHEMA public
  GRANT USAGE, SELECT                  ON SEQUENCES TO sw_erp_app;
```

> [!IMPORTANT]
> `ALTER DEFAULT PRIVILEGES FOR ROLE sw_erp_migrator …` instructs PostgreSQL to automatically apply the specified grants to every future object that `sw_erp_migrator` creates. Without the `FOR ROLE` clause, default privileges apply to the _session user_ running the provisioning script (the administrator), not to the migrator — and newly created tables would be inaccessible to the app role until manually granted.

> [!NOTE]
> `sw_erp_app` is intentionally **not** granted `CREATE` on the `public` schema. The runtime application must never be able to create, alter, or drop database objects.

---

## 4. Table Ownership & RLS Interaction

```
Migration session  →  connects as sw_erp_migrator
                   →  CREATE TABLE … → table owner = sw_erp_migrator
                   →  ENABLE ROW LEVEL SECURITY on table
                   →  ALTER TABLE … FORCE ROW LEVEL SECURITY

Application session →  connects as sw_erp_app
                    →  sw_erp_app does NOT own the table
                    →  RLS policies are enforced (no bypass)
                    →  FORCE RLS also ensures migrator-owned
                       sessions respect policies during audits
```

Because `sw_erp_app` neither owns the tables nor possesses `BYPASSRLS`, it is subject to every RLS policy unconditionally. The `FORCE ROW LEVEL SECURITY` clause on each table ensures that even a future session connecting as `sw_erp_migrator` (the owner) cannot read across tenant boundaries during maintenance operations.

---

## 5. Environment Configuration

Maintain **two separate connection strings** — one per role. Never mix them.

### Application runtime (`src/config/env.ts` → `DATABASE_URL`)

The Express application always connects as `sw_erp_app`. This is the value read by `src/config/database.ts` and used by the Prisma client singleton at runtime.

```env
DATABASE_URL=postgresql://sw_erp_app:<STRONG_APP_PASSWORD>@db-host:5432/sw-erp?schema=public
```

### Migration pipeline (`MIGRATION_DATABASE_URL`)

Prisma migration commands (`prisma migrate dev`, `prisma migrate deploy`, `prisma migrate resolve`) must connect as `sw_erp_migrator` so that created tables are owned by the migrator role, not by the app role. Use a separate environment variable for this connection and **never** pass it to the runtime application.

```env
MIGRATION_DATABASE_URL=postgresql://sw_erp_migrator:<STRONG_MIGRATOR_PASSWORD>@db-host:5432/sw-erp?schema=public
```

Invoke migrations by overriding `DATABASE_URL` only within the migration command:

```sh
# In CI/CD or a local migration script — do NOT export this into the app environment
DATABASE_URL="$MIGRATION_DATABASE_URL" npx prisma migrate deploy
```

> [!WARNING]
> If Prisma migrations run using the `sw_erp_app` connection, the tables they create will be owned by `sw_erp_app`. That role would then bypass RLS on those tables by default (as the owner), silently defeating tenant isolation. Always migrate as `sw_erp_migrator`.

---

## 6. Verification SQL

Run after provisioning to confirm the role attributes, schema permissions, memberships, and table ownership are all correct.

```sql
-- ----------------------------------------------------------------
-- 6.1 Role attributes
-- Expected: both roles have rolsuper=f and rolbypassrls=f
-- ----------------------------------------------------------------
SELECT
  rolname,
  rolsuper      AS superuser,
  rolbypassrls  AS bypass_rls,
  rolcreatedb   AS createdb,
  rolcreaterole AS createrole,
  rolinherit    AS inherit,
  rolcanlogin   AS can_login
FROM pg_roles
WHERE rolname IN ('sw_erp_app', 'sw_erp_migrator')
ORDER BY rolname;

/*  Expected output:
    rolname          | superuser | bypass_rls | createdb | createrole | inherit | can_login
    -----------------+-----------+------------+----------+------------+---------+-----------
    sw_erp_app       | f         | f          | f        | f          | t       | t
    sw_erp_migrator  | f         | f          | f        | f          | t       | t
*/

-- ----------------------------------------------------------------
-- 6.2 Database CONNECT privilege
-- Expected: both roles appear with privilege_type = 'CONNECT'
-- ----------------------------------------------------------------
SELECT grantee, privilege_type
FROM information_schema.role_database_grants
WHERE table_catalog = 'sw-erp'
  AND grantee IN ('sw_erp_app', 'sw_erp_migrator')
ORDER BY grantee;

-- ----------------------------------------------------------------
-- 6.3 Schema privileges
-- Expected:
--   sw_erp_migrator → USAGE, CREATE
--   sw_erp_app      → USAGE only (no CREATE)
-- ----------------------------------------------------------------
SELECT
  r.rolname                           AS grantee,
  has_schema_privilege(r.rolname, 'public', 'USAGE')  AS usage,
  has_schema_privilege(r.rolname, 'public', 'CREATE') AS create
FROM pg_roles r
WHERE r.rolname IN ('sw_erp_app', 'sw_erp_migrator')
ORDER BY r.rolname;

/*  Expected output:
    grantee          | usage | create
    -----------------+-------+--------
    sw_erp_app       | t     | f
    sw_erp_migrator  | t     | t
*/

-- ----------------------------------------------------------------
-- 6.4 Role membership — confirm sw_erp_app is NOT a member of
-- sw_erp_migrator (no row should be returned)
-- ----------------------------------------------------------------
SELECT
  r.rolname  AS member,
  g.rolname  AS member_of
FROM pg_auth_members am
JOIN pg_roles r ON r.oid = am.member
JOIN pg_roles g ON g.oid = am.roleid
WHERE r.rolname = 'sw_erp_app'
  AND g.rolname = 'sw_erp_migrator';

-- Expected: 0 rows

-- ----------------------------------------------------------------
-- 6.5 Table ownership (run after at least one migration)
-- Expected: all application tables owned by sw_erp_migrator
-- ----------------------------------------------------------------
SELECT
  schemaname,
  tablename,
  tableowner
FROM pg_tables
WHERE schemaname = 'public'
  AND tableowner != 'sw_erp_migrator'
ORDER BY tablename;

-- Expected: 0 rows (all tables owned by sw_erp_migrator)

-- ----------------------------------------------------------------
-- 6.6 Default privileges — confirm future grants are configured
-- Expected: rows showing sw_erp_app as grantee for TABLES and
-- SEQUENCES with defaclobjtype IN ('r', 'S')
-- ----------------------------------------------------------------
SELECT
  pg_get_userbyid(d.defaclrole)   AS grantor,
  pg_get_userbyid(a.grantee)      AS grantee,
  d.defaclobjtype                  AS object_type,
  a.privilege_type
FROM pg_default_acl d
CROSS JOIN LATERAL aclexplode(d.defaclacl) AS a(grantor, grantee, privilege_type, is_grantable)
WHERE pg_get_userbyid(d.defaclrole) = 'sw_erp_migrator'
  AND pg_get_userbyid(a.grantee)    = 'sw_erp_app'
ORDER BY d.defaclobjtype, a.privilege_type;

/*  Expected output includes rows for:
    object_type = 'r' (tables)   → SELECT, INSERT, UPDATE, DELETE
    object_type = 'S' (sequences) → SELECT, USAGE
*/
```

---

## 7. Security Checklist

| Item | Expected State |
| :--- | :------------- |
| `sw_erp_app` has `SUPERUSER` | ❌ No |
| `sw_erp_app` has `BYPASSRLS` | ❌ No |
| `sw_erp_app` has `CREATE` on schema `public` | ❌ No |
| `sw_erp_app` owns any application table | ❌ No |
| `sw_erp_app` is a member of `sw_erp_migrator` | ❌ No |
| `sw_erp_migrator` has `SUPERUSER` | ❌ No |
| `sw_erp_migrator` has `BYPASSRLS` | ❌ No |
| Both roles can `CONNECT` to `sw-erp` | ✅ Yes |
| `sw_erp_migrator` has `USAGE, CREATE` on `public` | ✅ Yes |
| `sw_erp_app` has `USAGE` on `public` | ✅ Yes |
| `sw_erp_app` has `SELECT, INSERT, UPDATE, DELETE` on tables | ✅ Yes |
| `sw_erp_app` has `USAGE, SELECT` on sequences | ✅ Yes |
| Default privileges set `FOR ROLE sw_erp_migrator` | ✅ Yes |
| Prisma migrations connect as `sw_erp_migrator` | ✅ Yes |
| Express runtime connects as `sw_erp_app` | ✅ Yes |
