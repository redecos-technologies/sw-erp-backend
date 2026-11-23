# PostgreSQL Dedicated Runtime Role Architecture

## 1. Overview & Security Imperative

In PostgreSQL, Row-Level Security (RLS) is evaluated on queries executed by database roles. However, PostgreSQL grants automatic RLS bypass under specific circumstances:

1. **Superusers**: Any role with `SUPERUSER` privileges **always bypasses RLS**, irrespective of whether `FORCE ROW LEVEL SECURITY` is declared on the table.
2. **Roles with `BYPASSRLS`**: Any role created with or granted `BYPASSRLS` bypasses all security policies.
3. **Table Owners**: By default, the owner of a table bypasses RLS on that table unless `FORCE ROW LEVEL SECURITY` is explicitly set.

> **CRITICAL SECURITY RULE**: Normal application operations must NEVER connect to the database as the `postgres` superuser, table owner, or any user possessing `BYPASSRLS`. Doing so completely disables RLS and creates cross-tenant data leakage risks.

---

## 2. Dual-Role Architecture

To preserve strict separation of concerns, the database utilizes two distinct roles:

| Role Name         | Scope                   | Privileges                             | Notes                                          |
| :---------------- | :---------------------- | :------------------------------------- | :--------------------------------------------- |
| `sw_erp_migrator` | Migrations & DDL        | Owns schema & tables, DDL execution    | Used strictly by CI/CD during `prisma migrate` |
| `sw_erp_app`      | Runtime Application DML | `NOBYPASSRLS`, `NOSUPERUSER`, DML only | Used by Express application runtime            |

---

## 3. Production Provisioning Script

Run the following SQL commands as the PostgreSQL cluster administrator (e.g. `postgres`) during database initialization:

```sql
-- 1. Create the Migrator Role (DDL Owner)
CREATE ROLE sw_erp_migrator WITH
  LOGIN
  NOSUPERUSER
  INHERIT
  NOCREATEDB
  NOCREATEROLE
  NOREPLICATION
  PASSWORD '<STRONG_MIGRATOR_PASSWORD>';

-- 2. Create the Application Runtime Role (DML Only)
CREATE ROLE sw_erp_app WITH
  LOGIN
  NOSUPERUSER
  NOBYPASSRLS
  INHERIT
  NOCREATEDB
  NOCREATEROLE
  NOREPLICATION
  PASSWORD '<STRONG_APP_PASSWORD>';

-- 3. Prepare the Database and Schema
GRANT CONNECT ON DATABASE "sw-erp" TO sw_erp_app;
GRANT USAGE ON SCHEMA public TO sw_erp_app;

-- 4. Grant DML-only privileges on all existing and future tables
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO sw_erp_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO sw_erp_app;

-- 5. Grant Sequence privileges (for IDs and serials)
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO sw_erp_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO sw_erp_app;
```

---

## 4. Environment Configuration

In production environments, maintain separate credentials:

- **Application `.env` (`DATABASE_URL`)**:
  ```env
  DATABASE_URL=postgresql://sw_erp_app:<STRONG_APP_PASSWORD>@db-host:5432/sw-erp?schema=public
  ```
- **Migration Pipeline (`MIGRATION_DATABASE_URL`)**:
  ```env
  DATABASE_URL=postgresql://sw_erp_migrator:<STRONG_MIGRATOR_PASSWORD>@db-host:5432/sw-erp?schema=public
  ```

---

## 5. Verification Checklist

To verify that the application runtime role cannot bypass RLS:

```sql
-- Check role attributes
SELECT rolname, rolsuper, rolbypassrls, rolinherit
FROM pg_roles
WHERE rolname IN ('sw_erp_app', 'sw_erp_migrator');

-- Expected Output:
-- sw_erp_app      | f | f | t
-- sw_erp_migrator | f | f | t
```
