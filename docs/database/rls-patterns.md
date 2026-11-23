# Row-Level Security (RLS) Migration Patterns

This document defines the standardized, reusable pattern for implementing multi-tenant Row-Level Security (RLS) across all tenant-owned tables in Single Window ERP.

---

## 1. Tenant Table Requirements

Every table containing tenant-specific data must adhere to the following foundational rules:

1. **Mandatory Tenant Foreign Key**:
   - Column `company_id UUID NOT NULL REFERENCES companies(id) ON DELETE RESTRICT`.
2. **Tenant Index**:
   - Every table must index `company_id` to guarantee fast policy filtering:
     ```sql
     CREATE INDEX idx_<table>_company_id ON <table>(company_id);
     ```
3. **Enable and Force RLS**:
   - Both `ENABLE` and `FORCE` must be executed. `FORCE` guarantees that even table owners (such as migration roles) are subject to RLS policies:
     ```sql
     ALTER TABLE <table> ENABLE ROW LEVEL SECURITY;
     ALTER TABLE <table> FORCE ROW LEVEL SECURITY;
     ```

---

## 2. Reusable RLS Policy Definition

Each tenant table must be protected by a unified policy covering `SELECT`, `INSERT`, `UPDATE`, and `DELETE` operations using both `USING` and `WITH CHECK`:

```sql
CREATE POLICY tenant_isolation_policy ON <table_name>
  FOR ALL
  USING (
    company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid
  )
  WITH CHECK (
    company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid
  );
```

### Clause Mechanics:

- `USING (...)`: Evaluated for `SELECT`, `UPDATE`, and `DELETE`. Filters rows visible to the tenant.
- `WITH CHECK (...)`: Evaluated for `INSERT` and `UPDATE`. Prevents a tenant from inserting or modifying rows with a different `company_id`.

---

## 3. Fail-Safe Context Handling

The policy expression handles missing or uninitialized session settings defensively:

```sql
NULLIF(current_setting('app.current_company_id', true), '')::uuid
```

1. **`current_setting('app.current_company_id', true)`**:
   - The second parameter `true` (`missing_ok`) instructs PostgreSQL to return `NULL` if `app.current_company_id` is unset in the current transaction, rather than throwing a runtime error.
2. **`NULLIF(..., '')`**:
   - Converts an empty string `''` to SQL `NULL`.
3. **`::uuid`**:
   - Casts the string setting to a native UUID.
4. **Denial on NULL**:
   - In SQL boolean logic, `company_id = NULL` evaluates to `UNKNOWN` (falsy in predicates).
   - If a query executes without setting `app.current_company_id`, **zero rows are returned, updated, or deleted, and all inserts are rejected**.

---

## 4. Reusable Migration Template for Future Modules

When creating database migrations for new business domains, use this template:

```sql
-- Migration: Add <table_name> with RLS
CREATE TABLE <table_name> (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID NOT NULL,
    -- Domain columns...
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_<table_name>_company FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE RESTRICT
);

-- Index tenant column
CREATE INDEX idx_<table_name>_company_id ON <table_name>(company_id);

-- Enforce RLS
ALTER TABLE <table_name> ENABLE ROW LEVEL SECURITY;
ALTER TABLE <table_name> FORCE ROW LEVEL SECURITY;

-- Apply Tenant Isolation Policy
CREATE POLICY tenant_isolation_policy ON <table_name>
    FOR ALL
    USING (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
    WITH CHECK (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid);
```
