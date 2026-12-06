# Single Window ERP — Implemented Database Architecture & ER Diagram Reference

This document describes the **exact current PostgreSQL database implementation** of `sw-erp-backend` as defined in [schema.prisma](file:///c:/single-window-erp/sw-erp-backend/prisma/schema/schema.prisma) and applied via the `9` SQL migrations in `prisma/migrations/`. Use this as the source of truth for drawing ER diagrams, auditing cross-table connections, comparing against original ERDs, and planning upcoming modules (Production Planning, Operations, Work Orders, Quality, Dispatch, Invoices).

---

## 1. High-Level Database Implementation Overview

- **Database Engine**: PostgreSQL (`sw-erp`), UTF-8, UUID primary keys generated server-side via `gen_random_uuid()`, UTC timestamps (`timestamptz`).
- **ORM / Migration Tooling**: Prisma (`src/generated/prisma`) + custom SQL migrations for PostgreSQL-native security features (`FORCE ROW LEVEL SECURITY`, partial unique indexes, regex/domain `CHECK` constraints, `SECURITY DEFINER` pre-auth functions, and role-level `GRANT`/`REVOKE` hardening).
- **Total Active Tables**: **`16`** domain/security tables (plus Prisma's internal `_prisma_migrations` table):
  - **14 Tenant-Scoped Tables** with `ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY`
  - **2 Global Catalog Tables** (`permissions`, `role_permissions`) without RLS, `SELECT`-only for the runtime application role

### 1.1 PostgreSQL Roles & Privilege Separation

| PostgreSQL Role | `SUPERUSER` | `BYPASSRLS` | Purpose |
| :--- | :---: | :---: | :--- |
| `postgres` | Yes | Yes | Server administration only |
| `sw_erp_migrator` | No | No | Owns schema objects and executes Prisma SQL migrations |
| `sw_erp_app` | No | No | Runtime application connection pool role; strictly subject to `FORCE ROW LEVEL SECURITY` |
| `sw_erp_auth_fn` | No | No | Execution context for pre-tenant `SECURITY DEFINER` login lookup functions |

### 1.2 Pre-Tenant Authentication Lookup Functions (`SECURITY DEFINER`)

Before a user completes login (and before `app.current_company_id` can be set from a JWT), the backend cannot query `users` directly as `sw_erp_app` because `FORCE RLS` blocks reads without `app.current_company_id`. Two narrow `SECURITY DEFINER` functions resolve login credentials safely:

1. `auth_lookup_user_by_email(p_email text)` — Joins `companies` & `users` for Owner/Admin accounts (`role_id IN (1, 2)`).
2. `auth_lookup_user_by_username(p_company_slug text, p_username text)` — Joins `companies` & `users` for Employee accounts (`role_id NOT IN (1, 2)`).

Both rely on targeted RLS `SELECT` policies (`auth_fn_bypass_policy` for `sw_erp_auth_fn`) on `companies` and `users`.

### 1.3 Multi-Tenant Isolation & Composite Foreign Keys

Every tenant-scoped runtime query executes inside a database transaction (`withTenantTransaction`) that sets:
```sql
SELECT set_config('app.current_company_id', '<company-uuid>', true);
```
Every RLS policy evaluates:
- On `companies`: `id = NULLIF(current_setting('app.current_company_id', true), '')::uuid`
- On all `13` other tenant tables: `company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid`

**Tenant-Locked Composite Foreign Keys**:
In addition to RLS, master tables declare `UNIQUE (company_id, id)` (`uq_*_company_id_id`) so child tables reference `(company_id, parent_id)` instead of `parent_id` alone:
- `machine_status_history(company_id, machine_id)` → `machines(company_id, id)`
- `machine_maintenance_records(company_id, machine_id)` → `machines(company_id, id)`
- `tool_allocations(company_id, tool_id)` → `tools(company_id, id)`
- `tool_history(company_id, tool_id)` → `tools(company_id, id)`
- `tool_history(company_id, tool_allocation_id)` → `tool_allocations(company_id, id)`

`customers` also exposes `uq_customers_company_id_id (company_id, id)` ready for future Orders/Quotes/Invoices modules.

### 1.4 Applied Migrations Timeline

| Order | Migration Name | Scope Implemented |
| :---: | :--- | :--- |
| 1 | `20261125000000_stage_1a_company_access_control` | `companies`, `users`, `permissions`, `role_permissions`, RLS policies, auth lookup functions |
| 2 | `20261125233500_stage_1b_device_access_control` | `user_devices`, `webauthn_challenges`, onboarding trust constraints |
| 3 | `20261126153000_stage_1c_session_management` | `user_sessions`, rotating `refresh_tokens`, session revocation linkage |
| 4 | `20261128105000_stage_2a_customer_management` | `company_sequences`, `customers`, GSTIN/PAN checks |
| 5 | `20261128123000_stage_2b_machine_management` | `machines`, `machine_status_history`, `machine_maintenance_records` |
| 6 | `20261128124500_stage_2b_machine_privilege_hardening` | Revokes `DELETE` on machine tables and `UPDATE` on `machine_status_history` for `sw_erp_app` |
| 7 | `20261128140000_stage_2c_tool_management` | Initial two-table tool implementation (now superseded) |
| 8 | `20261128170000_stage_2c_single_tool_table_refactor` | Single physical tool table `tools`, `tool_allocations`, append-only `tool_history` |
| 9 | `20261128170500_stage_2c_retire_tool_instances` | Drops obsolete `tool_instances` and legacy split history tables; updates permissions |

---

## 2. Full Implemented ER Diagram (All 16 Tables)

```mermaid
erDiagram
    companies {
        uuid id PK
        text name
        text slug UK
        text industry
        boolean is_active
        timestamptz created_at
        timestamptz updated_at
    }

    users {
        uuid id PK
        uuid company_id FK
        smallint role_id
        text email UK
        text username UK
        text password_hash
        text full_name
        boolean is_active
        timestamptz last_login_at
    }

    user_devices {
        uuid id PK
        uuid company_id FK
        uuid user_id FK
        text credential_id UK
        bytea public_key
        bigint counter
        text authenticator_type
        text status
        boolean trusted_via_onboarding
        uuid approved_by FK
        uuid rejected_by FK
        uuid revoked_by FK
    }

    user_sessions {
        uuid id PK
        uuid company_id FK
        uuid user_id FK
        uuid device_id FK
        text status
        text revoked_reason
        timestamptz expires_at
    }

    refresh_tokens {
        uuid id PK
        uuid company_id FK
        uuid user_id FK
        uuid session_id FK
        text token_hash UK
        uuid replaced_by_id FK
        timestamptz expires_at
        timestamptz used_at
        timestamptz revoked_at
    }

    webauthn_challenges {
        uuid id PK
        uuid company_id FK
        uuid user_id FK
        text challenge UK
        text type
        timestamptz expires_at
        timestamptz consumed_at
    }

    permissions {
        uuid id PK
        text key UK
        text description
        text module
    }

    role_permissions {
        uuid id PK
        smallint role_id UK
        uuid permission_id FK
    }

    company_sequences {
        uuid id PK
        uuid company_id FK
        text entity_key UK
        bigint last_value
    }

    customers {
        uuid id PK
        uuid company_id FK
        text customer_code UK
        text customer_name
        text customer_type
        text gstin UK
        text pan
        text status
        uuid created_by_id FK
        uuid updated_by_id FK
    }

    machines {
        uuid id PK
        uuid company_id FK
        text machine_code UK
        text machine_name
        text machine_type
        text serial_number UK
        jsonb specifications
        text status
        uuid created_by_id FK
        uuid updated_by_id FK
    }

    machine_status_history {
        uuid id PK
        uuid company_id FK
        uuid machine_id FK
        text previous_status
        text new_status
        text reason
        uuid changed_by_id FK
        timestamptz changed_at
    }

    machine_maintenance_records {
        uuid id PK
        uuid company_id FK
        uuid machine_id FK
        text maintenance_type
        text title
        text status
        numeric cost
        uuid reported_by_id FK
        uuid updated_by_id FK
    }

    tools {
        uuid id PK
        uuid company_id FK
        text tool_code UK
        text tool_name
        text serial_number UK
        text sub_type
        numeric remaining_life_hours
        text tool_condition
        text status
        uuid created_by FK
        uuid updated_by FK
    }

    tool_allocations {
        uuid id PK
        uuid company_id FK
        uuid tool_id FK
        uuid production_operation_id "Future FK"
        uuid allocated_by_employee_id FK
        uuid allocated_to_employee_id FK
        text allocation_status
        timestamptz allocated_at
    }

    tool_history {
        uuid id PK
        uuid company_id FK
        uuid tool_id FK
        uuid tool_allocation_id FK
        text event_type
        timestamptz event_date
        numeric actual_usage_hours
        numeric remaining_life_before
        numeric remaining_life_after
        uuid employee_id FK
        uuid performed_by_employee_id FK
        uuid source_id UK
    }

    companies ||--o{ users : "employs"
    companies ||--o{ user_devices : "scopes"
    companies ||--o{ user_sessions : "scopes"
    companies ||--o{ refresh_tokens : "scopes"
    companies ||--o{ webauthn_challenges : "scopes"
    companies ||--o{ company_sequences : "tracks counters"
    companies ||--o{ customers : "owns"
    companies ||--o{ machines : "owns"
    companies ||--o{ machine_status_history : "scopes"
    companies ||--o{ machine_maintenance_records : "scopes"
    companies ||--o{ tools : "owns"
    companies ||--o{ tool_allocations : "scopes"
    companies ||--o{ tool_history : "scopes"

    users ||--o{ user_devices : "registers"
    users o|--o{ user_devices : "approves / rejects / revokes"
    users ||--o{ webauthn_challenges : "receives"
    users ||--o{ user_sessions : "opens"
    users ||--o{ refresh_tokens : "holds"
    user_devices ||--o{ user_sessions : "binds"
    user_sessions ||--o{ refresh_tokens : "issues"
    refresh_tokens o|--o| refresh_tokens : "replaced_by"

    permissions ||--o{ role_permissions : "assigned to role_id 1..6"

    users o|--o{ customers : "created / updated"
    users o|--o{ machines : "created / updated"
    users o|--o{ machine_status_history : "changed_by"
    users o|--o{ machine_maintenance_records : "reported / updated"
    users o|--o{ tools : "created / updated"
    users o|--o{ tool_allocations : "allocated_by / allocated_to"
    users o|--o{ tool_history : "employee / performed_by"

    machines ||--o{ machine_status_history : "composite (company_id, machine_id)"
    machines ||--o{ machine_maintenance_records : "composite (company_id, machine_id)"
    tools ||--o{ tool_allocations : "composite (company_id, tool_id)"
    tools ||--o{ tool_history : "composite (company_id, tool_id)"
    tool_allocations o|--o{ tool_history : "composite (company_id, tool_allocation_id)"
```

---

## 3. Focused Domain Sub-ERDs (For Schema Review)

### 3.1 Auth, RBAC, Devices & Sessions Sub-ERD

```mermaid
flowchart LR
    C["companies"] --> U["users (role_id 1..6)"]
    U --> D["user_devices (WebAuthn key + status)"]
    U --> WC["webauthn_challenges"]
    D --> S["user_sessions"]
    U --> S
    S --> RT["refresh_tokens (hash + rotation chain)"]
    RT -->|replaced_by_id| RT
    U -.->|approved_by / rejected_by / revoked_by| D
    P["permissions"] --> RP["role_permissions (role_id 1..6)"]
```

### 3.2 Manufacturing Master Data & Operations Sub-ERD

```mermaid
flowchart TD
    C["companies"] --> CS["company_sequences (CUST, MCH, TOOL)"]
    C --> CU["customers (CUST-000001)"]
    C --> M["machines (MCH-000001)"]
    C --> T["tools (TOOL-000001, 1 row = 1 physical tool)"]

    M -->|"composite (company_id, machine_id)"| MSH["machine_status_history (append-only)"]
    M -->|"composite (company_id, machine_id)"| MMR["machine_maintenance_records"]

    T -->|"composite (company_id, tool_id)"| TA["tool_allocations"]
    T -->|"composite (company_id, tool_id)"| TH["tool_history (append-only)"]
    TA -->|"composite (company_id, tool_allocation_id)"| TH
    PO["[Future] production_operations"] -.->|"prepared UUID col: production_operation_id"| TA
```

---

## 4. Complete Table-by-Table Schema, Constraints & Privileges

Below is every table, column, data type, `FORCE RLS` status, `sw_erp_app` runtime grant profile, unique index, and `CHECK` constraint verified directly against PostgreSQL.

### Summary Matrix (`16` Tables)

| Table | Columns | RLS & Force RLS | `sw_erp_app` Privileges | Primary Business Key / Code |
| :--- | :---: | :---: | :--- | :--- |
| `companies` | 10 | Yes / Yes | `SELECT, INSERT, UPDATE, DELETE` | `slug` (unique) |
| `users` | 11 | Yes / Yes | `SELECT, INSERT, UPDATE, DELETE` | `email` (1–2) or `(company_id, username)` (3–6) |
| `user_devices` | 22 | Yes / Yes | `SELECT, INSERT, UPDATE, DELETE` | `credential_id` |
| `user_sessions` | 13 | Yes / Yes | `SELECT, INSERT, UPDATE, DELETE` | `id` (UUID) |
| `refresh_tokens` | 10 | Yes / Yes | `SELECT, INSERT, UPDATE, DELETE` | `token_hash` |
| `webauthn_challenges` | 9 | Yes / Yes | `SELECT, INSERT, UPDATE, DELETE` | `challenge` |
| `permissions` | 5 | **No / No** (Global) | **`SELECT` only** | `key` |
| `role_permissions` | 3 | **No / No** (Global) | **`SELECT` only** | `(role_id, permission_id)` |
| `company_sequences` | 5 | Yes / Yes | `SELECT, INSERT, UPDATE, DELETE` | `(company_id, entity_key)` |
| `customers` | 36 | Yes / Yes | `SELECT, INSERT, UPDATE, DELETE` | `(company_id, customer_code)` (`CUST-######`) |
| `machines` | 27 | Yes / Yes | **`SELECT, INSERT, UPDATE`** (No `DELETE`) | `(company_id, machine_code)` (`MCH-######`) |
| `machine_status_history` | 9 | Yes / Yes | **`SELECT, INSERT` only** (Append-only) | `id` (UUID) |
| `machine_maintenance_records` | 20 | Yes / Yes | **`SELECT, INSERT, UPDATE`** (No `DELETE`) | `id` (UUID) |
| `tools` | 27 | Yes / Yes | **`SELECT, INSERT, UPDATE`** (No `DELETE`) | `(company_id, tool_code)` (`TOOL-######`) |
| `tool_allocations` | 13 | Yes / Yes | **`SELECT, INSERT, UPDATE`** (No `DELETE`) | `(company_id, id)` |
| `tool_history` | 22 | Yes / Yes | **`SELECT, INSERT` only** (Append-only) | `id` (UUID); idempotent `(company_id, event_type, source_id)` |

---

### 4.1 `companies`
Tenant root entity. RLS isolates via `id = current_setting('app.current_company_id')` (plus `SELECT` policy for `sw_erp_auth_fn`).
- **Columns**:
  - `id` `uuid` `PK` (`gen_random_uuid()`)
  - `name` `text` `NOT NULL`
  - `slug` `text` `NOT NULL UNIQUE` (`companies_slug_key`)
  - `industry`, `address`, `phone`, `email` `text` (nullable)
  - `is_active` `boolean` `NOT NULL DEFAULT true`
  - `created_at` `timestamptz` `NOT NULL DEFAULT now()`, `updated_at` `timestamptz` `NOT NULL`

### 4.2 `users`
Tenant employees & administrators across `6` numeric roles (`1=Owner`, `2=Admin`, `3=Programmer/Planner`, `4=Shop Floor IC`, `5=QC`, `6=Dispatch`).
- **Columns**:
  - `id` `uuid` `PK`, `company_id` `uuid` `NOT NULL FK -> companies(id) ON DELETE RESTRICT`
  - `role_id` `smallint` `NOT NULL`
  - `email` `text`, `username` `text`, `password_hash` `text` `NOT NULL`, `full_name` `text` `NOT NULL`
  - `is_active` `boolean` `NOT NULL DEFAULT true`, `last_login_at` `timestamptz`, `created_at` `timestamptz`, `updated_at` `timestamptz`
- **Constraints & Partial Unique Indexes**:
  - `chk_users_role_id`: `role_id BETWEEN 1 AND 6`
  - `chk_users_owner_admin_identifier`: Roles `1, 2` require `email IS NOT NULL AND username IS NULL`
  - `chk_users_employee_identifier`: Roles `3..6` require `username IS NOT NULL AND email IS NULL`
  - `idx_users_one_owner_per_company`: `UNIQUE (company_id) WHERE (role_id = 1)`
  - `idx_users_email_unique`: `UNIQUE (email) WHERE (email IS NOT NULL)`
  - `idx_users_username_company`: `UNIQUE (company_id, username) WHERE (username IS NOT NULL)`

### 4.3 `user_devices`
WebAuthn/passkey credentials bound to users and companies; supports Owner approval lifecycle.
- **Columns**: `id` (`PK`), `company_id` (`FK -> companies`), `user_id` (`FK -> users ON DELETE CASCADE`), `credential_id` (`UNIQUE`), `public_key` (`bytea`), `counter` (`bigint DEFAULT 0`), `device_name`, `authenticator_type`, `credential_backed_up` (`boolean`), `transports` (`text[]`), `status` (`DEFAULT 'PENDING'`), `trusted_via_onboarding` (`boolean`), `approved_by`/`approved_at`, `rejected_by`/`rejected_at`, `revoked_by`/`revoked_at`, `registered_at`, `last_used_at`, `created_at`, `updated_at`.
- **Constraints & Partial Unique Indexes**:
  - `chk_user_devices_status`: `status IN ('PENDING', 'APPROVED', 'REJECTED', 'REVOKED')`
  - `chk_user_devices_counter_non_negative`: `counter >= 0`
  - `idx_user_devices_one_onboarding_trusted_per_company`: `UNIQUE (company_id) WHERE (trusted_via_onboarding = true)`

### 4.4 `user_sessions`
Authenticated device-bound ERP sessions.
- **Columns**: `id` (`PK`), `company_id` (`FK -> companies`), `user_id` (`FK -> users ON DELETE CASCADE`), `device_id` (`FK -> user_devices ON DELETE CASCADE`), `status` (`DEFAULT 'ACTIVE'`), `revoked_reason`, `revoked_at`, `user_agent`, `ip_address`, `last_activity_at`, `expires_at`, `created_at`, `updated_at`.
- **Constraints**: `chk_user_sessions_status`: `status IN ('ACTIVE', 'REVOKED')`.

### 4.5 `refresh_tokens`
SHA-256 hashed rotating refresh tokens with reuse-detection self-reference.
- **Columns**: `id` (`PK`), `company_id` (`FK -> companies`), `user_id` (`FK -> users ON DELETE CASCADE`), `session_id` (`FK -> user_sessions ON DELETE CASCADE`), `token_hash` (`UNIQUE`), `replaced_by_id` (`FK -> refresh_tokens(id) ON DELETE SET NULL`), `expires_at`, `used_at`, `revoked_at`, `created_at`.

### 4.6 `webauthn_challenges`
Single-use short-lived WebAuthn registration & authentication challenges.
- **Columns**: `id` (`PK`), `company_id` (`FK -> companies ON DELETE CASCADE`), `user_id` (`FK -> users ON DELETE CASCADE`), `challenge` (`UNIQUE`), `type`, `device_name`, `expires_at`, `consumed_at`, `created_at`.
- **Constraints**: `chk_webauthn_challenges_type`: `type IN ('ONBOARDING_REGISTRATION', 'DEVICE_REGISTRATION', 'AUTHENTICATION')`.

### 4.7 `permissions` & `role_permissions`
Global RBAC permission catalog (32 seeded permissions across `company`, `users`, `devices`, `sessions`, `customers`, `machines`, `tools`). Read-only (`SELECT`) for `sw_erp_app`.
- **`permissions`**: `id` (`PK`), `key` (`UNIQUE`), `description`, `module`, `created_at`.
- **`role_permissions`**: `id` (`PK`), `role_id` (`smallint`), `permission_id` (`FK -> permissions ON DELETE CASCADE`), `UNIQUE (role_id, permission_id)` (`uq_role_permission`), `chk_role_permissions_role_id` (`1..6`).

### 4.8 `company_sequences`
Per-tenant gapless/atomic counter table used inside `withTenantTransaction` to allocate sequential business codes (`CUST-000001`, `MCH-000001`, `TOOL-000001`).
- **Columns**: `id` (`PK`), `company_id` (`FK -> companies ON DELETE RESTRICT`), `entity_key` (`text` e.g. `'CUSTOMER'`, `'MACHINE'`, `'TOOL'`), `last_value` (`bigint DEFAULT 0`), `updated_at`.
- **Constraints**: `uq_company_sequences_company_entity (company_id, entity_key)`, `chk_company_sequences_last_value (last_value >= 0)`.

### 4.9 `customers`
Tenant-isolated Customer master (soft-archival via `status = 'INACTIVE'` + `archived_at`).
- **Columns (36)**:
  - Identity: `id` (`PK`), `company_id` (`FK`), `customer_code`, `customer_name`, `customer_type`, `display_name`, `contact_person`, `email`, `phone`, `alternate_phone`, `website`, `gstin`, `pan`
  - Billing Address: `billing_address_line1`, `billing_address_line2`, `billing_city`, `billing_district`, `billing_state`, `billing_state_code`, `billing_postal_code`, `billing_country`
  - Shipping Address: `shipping_address_line1`, `shipping_address_line2`, `shipping_city`, `shipping_district`, `shipping_state`, `shipping_state_code`, `shipping_postal_code`, `shipping_country`
  - Lifecycle/Audit: `notes`, `status` (`DEFAULT 'ACTIVE'`), `archived_at`, `created_by_id` (`FK -> users`), `updated_by_id` (`FK -> users`), `created_at`, `updated_at`
- **Unique & Check Constraints**:
  - `uq_customers_company_id_id (company_id, id)` *(composite key for future downstream FKs)*
  - `uq_customers_company_code (company_id, customer_code)`
  - `idx_customers_company_gstin_unique`: `UNIQUE (company_id, gstin) WHERE gstin IS NOT NULL`
  - `chk_customers_code_format`: `^CUST-[0-9]{6,}$`
  - `chk_customers_type`: `('COMPANY', 'INDIVIDUAL')`
  - `chk_customers_status`: `('ACTIVE', 'INACTIVE')`
  - `chk_customers_gstin_format`: `^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$` (nullable)
  - `chk_customers_pan_format`: `^[A-Z]{5}[0-9]{4}[A-Z]{1}$` (nullable)

### 4.10 `machines`
Shop-floor manufacturing asset registry (`sw_erp_app` has `SELECT, INSERT, UPDATE`; `DELETE` revoked).
- **Columns (27)**:
  - Identity: `id` (`PK`), `company_id` (`FK`), `machine_code`, `machine_name`, `machine_type`, `machine_category`, `manufacturer`, `model`, `serial_number`, `description`
  - Specs & Location: `specifications` (`jsonb`), `location_name`
  - Lifecycle Dates & Purchase: `purchase_date`, `installation_date`, `commissioning_date`, `warranty_start_date`, `warranty_end_date` (`date`), `purchase_reference`, `purchase_cost` (`decimal(14,2)`), `currency_code`
  - Status & Audit: `status` (`DEFAULT 'ACTIVE'`), `notes`, `archived_at`, `created_by_id` (`FK -> users`), `updated_by_id` (`FK -> users`), `created_at`, `updated_at`
- **Unique & Check Constraints**:
  - `uq_machines_company_id_id (company_id, id)`
  - `uq_machines_company_code (company_id, machine_code)`
  - `idx_machines_company_serial_unique`: `UNIQUE (company_id, upper(serial_number)) WHERE serial_number IS NOT NULL`
  - `chk_machines_code_format`: `^MCH-[0-9]{6,}$`
  - `chk_machines_type`: `VMC`, `HMC`, `CNC_MILLING`, `CNC_LATHE`, `WIRE_EDM`, `EDM`, `SURFACE_GRINDING`, `CYLINDRICAL_GRINDING`, `DRILLING`, `BORING`, `LASER_CUTTING`, `OTHER`
  - `chk_machines_category`: `MILLING`, `TURNING`, `EDM`, `GRINDING`, `DRILLING`, `BORING`, `FABRICATION`, `OTHER` (nullable)
  - `chk_machines_status`: `ACTIVE`, `INACTIVE`, `UNDER_MAINTENANCE`, `BREAKDOWN`, `DECOMMISSIONED`
  - `chk_machines_currency_format` (`^[A-Z]{3}$`), `chk_machines_purchase_cost_non_negative` (`>= 0`), `chk_machines_warranty_dates` (`warranty_end_date >= warranty_start_date`), `chk_machines_commissioning_date` (`commissioning_date >= installation_date`)

### 4.11 `machine_status_history`
Append-only audit log of machine status transitions (`sw_erp_app` has `INSERT, SELECT` only).
- **Columns (9)**: `id` (`PK`), `company_id`, `machine_id`, `previous_status`, `new_status`, `reason`, `notes`, `changed_by_id` (`FK -> users`), `changed_at`.
- **Foreign Keys**: `company_id -> companies(id)`, composite `(company_id, machine_id) -> machines(company_id, id) ON DELETE RESTRICT`, `changed_by_id -> users(id) ON DELETE SET NULL`.

### 4.12 `machine_maintenance_records`
Maintenance & breakdown tickets (`sw_erp_app` has `SELECT, INSERT, UPDATE`; `DELETE` revoked).
- **Columns (20)**: `id` (`PK`), `company_id`, `machine_id`, `maintenance_type`, `title`, `description`, `reported_at`, `started_at`, `completed_at`, `reported_by_id` (`FK -> users`), `updated_by_id` (`FK -> users`), `downtime_minutes` (`integer`), `cost` (`decimal(14,2)`), `currency_code`, `next_maintenance_date` (`date`), `status` (`DEFAULT 'OPEN'`), `resolution_notes`, `notes`, `created_at`, `updated_at`.
- **Foreign Keys**: `company_id -> companies(id)`, composite `(company_id, machine_id) -> machines(company_id, id) ON DELETE RESTRICT`.
- **Check Constraints**: `chk_machine_maintenance_type` (`PREVENTIVE`, `BREAKDOWN`, `REPAIR`, `INSPECTION`, `OTHER`), `chk_machine_maintenance_status` (`OPEN`, `IN_PROGRESS`, `COMPLETED`, `CANCELLED`), `chk_machine_maintenance_cost` (`>= 0`), `chk_machine_maintenance_downtime` (`>= 0`), `chk_machine_maintenance_dates` (`completed_at >= started_at`), `chk_machine_maintenance_currency` (`^[A-Z]{3}$`).

### 4.13 `tools`
**Single physical tool architecture** matching `03D_Tool Management & Tool Allocation.pdf` (every row = 1 individual physical cutting tool; `sw_erp_app` has `SELECT, INSERT, UPDATE`, no `DELETE`).
- **Columns (27)**:
  - Identity: `id` (`PK`), `company_id` (`FK`), `tool_code`, `tool_name`, `serial_number`, `sub_type`
  - Physical Geometry & Specs: `d1_mm` (`decimal(10,3)`), `r_mm` (`decimal(10,3)`), `flutes` (`integer`), `ap_max_mm` (`decimal(10,3)`), `l_reach_mm` (`decimal(10,3)`), `d2_shank_mm` (`decimal(10,3)`), `oal_mm` (`decimal(10,3)`), `substrate`, `coating`, `helix_deg` (`decimal(5,2)`), `coolant`, `iso_groups` (`jsonb`)
  - Independent Life, Condition & Status: `remaining_life_hours` (`decimal(10,2) DEFAULT 0`), `tool_condition` (`DEFAULT 'NEW'`), `status` (`DEFAULT 'AVAILABLE'`)
  - Audit: `created_by` (`FK -> users`), `updated_by` (`FK -> users`), `notes`, `archived_at`, `created_at`, `updated_at`
- **Unique & Check Constraints**:
  - `uq_tools_company_id_id (company_id, id)`
  - `uq_tools_company_code (company_id, tool_code)`
  - `idx_tools_company_serial_unique`: `UNIQUE (company_id, upper(serial_number)) WHERE serial_number IS NOT NULL`
  - `chk_tools_code_format`: `^TOOL-[0-9]{6,}$`
  - `chk_tools_sub_type`: `END_MILL`, `FACE_MILL`, `BALL_NOSE`, `DRILL`, `REAMER`, `TAP`, `BORING_BAR`, `TURNING_INSERT`, `MILLING_INSERT`, `THREADING_TOOL`, `CHAMFER_MILL`, `OTHER`
  - `chk_tools_condition`: `NEW`, `USED`, `RESHARPENED`, `REFURBISHED`, `DAMAGED`
  - `chk_tools_status`: `AVAILABLE`, `IN_USE`, `UNDER_RESHARPENING`, `DAMAGED`, `RETIRED`, `LOST`
  - `chk_tools_dimensions_positive`: `d1_mm > 0`, `r_mm >= 0`, `flutes >= 1`, `ap_max_mm > 0`, `l_reach_mm > 0`, `d2_shank_mm > 0`, `oal_mm > 0`, `0 <= helix_deg <= 90`, `remaining_life_hours >= 0`

### 4.14 `tool_allocations`
Allocation bridge between `tools`, employees (`users`), and future `production_operations` (`sw_erp_app` has `SELECT, INSERT, UPDATE`, no `DELETE`).
- **Columns (13)**: `id` (`PK`), `company_id`, `tool_id`, `production_operation_id` (`uuid`, nullable, indexed), `allocated_by_employee_id` (`FK -> users`), `allocated_to_employee_id` (`FK -> users`), `allocated_at`, `allocation_status` (`DEFAULT 'ALLOCATED'`), `actual_start_time`, `actual_end_time`, `remarks`, `created_at`, `updated_at`.
- **Foreign Keys & Unique Keys**:
  - `uq_tool_allocations_company_id_id (company_id, id)`
  - `company_id -> companies(id)`, composite `(company_id, tool_id) -> tools(company_id, id) ON DELETE RESTRICT`
- **Check Constraints**: `chk_tool_allocations_status` (`ALLOCATED`, `ACTIVE`, `RETURNED`, `CANCELLED`), `chk_tool_allocations_times` (`actual_end_time >= actual_start_time`).

### 4.15 `tool_history`
Unified append-only audit log for every physical tool (`sw_erp_app` has `INSERT, SELECT` only — `UPDATE`/`DELETE` revoked).
- **Columns (22)**: `id` (`PK`), `company_id`, `tool_id`, `tool_allocation_id`, `event_type`, `event_date`, `actual_usage_hours` (`decimal(10,2)`), `remaining_life_before` (`decimal(10,2)`), `remaining_life_after` (`decimal(10,2)`), `employee_id` (`FK -> users`), `performed_by_employee_id` (`FK -> users`), `condition_before`, `condition_after`, `status_before`, `status_after`, `service_provider`, `cost` (`decimal(14,2)`), `currency_code`, `reference`, `source_id` (`uuid`), `remarks`, `created_at`.
- **Foreign Keys**: `company_id -> companies(id)`, composite `(company_id, tool_id) -> tools(company_id, id) ON DELETE RESTRICT`, composite `(company_id, tool_allocation_id) -> tool_allocations(company_id, id) ON DELETE RESTRICT`, `employee_id -> users(id)`, `performed_by_employee_id -> users(id)`.
- **Indexes & Checks**:
  - `idx_tool_history_company_source_idempotent`: `UNIQUE (company_id, event_type, source_id) WHERE source_id IS NOT NULL`
  - `chk_tool_history_event_type`: `REGISTRATION`, `CONSUMPTION`, `ADJUSTMENT`, `RESET`, `CONDITION_CHANGE`, `STATUS_CHANGE`, `RESHARPENING`, `REFURBISHMENT`, `RETIREMENT`, `ALLOCATION`, `RELEASE`
  - `chk_tool_history_life_non_negative`: usage/before/after life & cost `>= 0`, `currency_code ~ '^[A-Z]{3}$'`

---

## 5. Complete Foreign Key Reference Edge List (Every Connection Across Tables)

Use this edge table to draw or validate every relationship line in external ERD tools (dbdiagram, Draw.io, pgModeler, Lucidchart):

| # | Child Table | Child Column(s) | Parent Table | Parent Column(s) | `ON DELETE` | Notes / Cardinality |
| :-: | :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | `users` | `company_id` | `companies` | `id` | `RESTRICT` | 1 Company → N Users |
| 2 | `user_devices` | `company_id` | `companies` | `id` | `RESTRICT` | Tenant scope |
| 3 | `user_devices` | `user_id` | `users` | `id` | `CASCADE` | 1 User → N Devices |
| 4 | `user_devices` | `approved_by` | `users` | `id` | `SET NULL` | Nullable approver audit |
| 5 | `user_devices` | `rejected_by` | `users` | `id` | `SET NULL` | Nullable rejector audit |
| 6 | `user_devices` | `revoked_by` | `users` | `id` | `SET NULL` | Nullable revoker audit |
| 7 | `user_sessions` | `company_id` | `companies` | `id` | `RESTRICT` | Tenant scope |
| 8 | `user_sessions` | `user_id` | `users` | `id` | `CASCADE` | 1 User → N Sessions |
| 9 | `user_sessions` | `device_id` | `user_devices` | `id` | `CASCADE` | 1 Device → N Sessions |
| 10 | `refresh_tokens` | `company_id` | `companies` | `id` | `RESTRICT` | Tenant scope |
| 11 | `refresh_tokens` | `user_id` | `users` | `id` | `CASCADE` | 1 User → N Refresh Tokens |
| 12 | `refresh_tokens` | `session_id` | `user_sessions` | `id` | `CASCADE` | 1 Session → N Refresh Tokens |
| 13 | `refresh_tokens` | `replaced_by_id` | `refresh_tokens` | `id` | `SET NULL` | Self-referencing rotation link |
| 14 | `webauthn_challenges` | `company_id` | `companies` | `id` | `CASCADE` | Tenant scope |
| 15 | `webauthn_challenges` | `user_id` | `users` | `id` | `CASCADE` | 1 User → N Challenges |
| 16 | `role_permissions` | `permission_id` | `permissions` | `id` | `CASCADE` | 1 Permission → N Role bindings |
| 17 | `company_sequences` | `company_id` | `companies` | `id` | `RESTRICT` | 1 Company → N Entity counters |
| 18 | `customers` | `company_id` | `companies` | `id` | `RESTRICT` | 1 Company → N Customers |
| 19 | `customers` | `created_by_id` | `users` | `id` | `SET NULL` | Creator audit |
| 20 | `customers` | `updated_by_id` | `users` | `id` | `SET NULL` | Updater audit |
| 21 | `machines` | `company_id` | `companies` | `id` | `RESTRICT` | 1 Company → N Machines |
| 22 | `machines` | `created_by_id` | `users` | `id` | `SET NULL` | Creator audit |
| 23 | `machines` | `updated_by_id` | `users` | `id` | `SET NULL` | Updater audit |
| 24 | `machine_status_history` | `company_id` | `companies` | `id` | `RESTRICT` | Tenant scope |
| 25 | `machine_status_history` | `(company_id, machine_id)` | `machines` | `(company_id, id)` | `RESTRICT` | **Composite tenant FK** (`machine_status_history_company_machine_fkey`) |
| 26 | `machine_status_history` | `changed_by_id` | `users` | `id` | `SET NULL` | Actor audit |
| 27 | `machine_maintenance_records` | `company_id` | `companies` | `id` | `RESTRICT` | Tenant scope |
| 28 | `machine_maintenance_records` | `(company_id, machine_id)` | `machines` | `(company_id, id)` | `RESTRICT` | **Composite tenant FK** (`machine_maintenance_records_company_machine_fkey`) |
| 29 | `machine_maintenance_records` | `reported_by_id` | `users` | `id` | `SET NULL` | Reporter audit |
| 30 | `machine_maintenance_records` | `updated_by_id` | `users` | `id` | `SET NULL` | Updater audit |
| 31 | `tools` | `company_id` | `companies` | `id` | `RESTRICT` | 1 Company → N Physical Tools |
| 32 | `tools` | `created_by` | `users` | `id` | `SET NULL` | Creator audit |
| 33 | `tools` | `updated_by` | `users` | `id` | `SET NULL` | Updater audit |
| 34 | `tool_allocations` | `company_id` | `companies` | `id` | `RESTRICT` | Tenant scope |
| 35 | `tool_allocations` | `(company_id, tool_id)` | `tools` | `(company_id, id)` | `RESTRICT` | **Composite tenant FK** (`tool_allocations_company_tool_fkey`) |
| 36 | `tool_allocations` | `allocated_by_employee_id` | `users` | `id` | `SET NULL` | Issuer audit |
| 37 | `tool_allocations` | `allocated_to_employee_id` | `users` | `id` | `SET NULL` | Operator recipient |
| 38 | `tool_history` | `company_id` | `companies` | `id` | `RESTRICT` | Tenant scope |
| 39 | `tool_history` | `(company_id, tool_id)` | `tools` | `(company_id, id)` | `RESTRICT` | **Composite tenant FK** (`tool_history_company_tool_fkey`) |
| 40 | `tool_history` | `(company_id, tool_allocation_id)` | `tool_allocations` | `(company_id, id)` | `RESTRICT` | **Composite tenant FK** (`tool_history_company_allocation_fkey`) |
| 41 | `tool_history` | `employee_id` | `users` | `id` | `SET NULL` | Responsible employee |
| 42 | `tool_history` | `performed_by_employee_id` | `users` | `id` | `SET NULL` | Actor logging the event |

*(Note: All foreign keys carry `ON UPDATE CASCADE`.)*

---

## 6. Prepared Integration Hooks & Upcoming ERD Modules

When comparing this live implementation against your full ERP ER diagrams and planning next stages, note these intentional hooks already present in PostgreSQL:

1. **Production Operations → Tool Allocations**:
   - `tool_allocations.production_operation_id` (`uuid`, nullable, indexed `(company_id, production_operation_id)`) exists today without a foreign key constraint because `production_operations` has not yet been migrated.
   - When implementing `production_operations`, add `UNIQUE (company_id, id)` on `production_operations` and add `FOREIGN KEY (company_id, production_operation_id) REFERENCES production_operations(company_id, id)`.
2. **Customers → Commercial / Production Modules**:
   - `customers` already enforces `uq_customers_company_id_id (company_id, id)` so upcoming Quotations, Sales Orders, Work Orders, Invoices, and Dispatch tables can attach via composite tenant FKs.
3. **Machines → Production Planning / Machine Scheduling**:
   - `machines` already enforces `uq_machines_company_id_id (company_id, id)` for composite tenant FKs from `production_operations`, `machine_schedules`, or `apre` optimization tables.
4. **Master Modules Not Yet Implemented**:
   - Suppliers, Employees HR profile extensions (currently employee identity/roles live directly in `users`), Raw Materials/Inventory, Work Orders / Production Operations, Machine Scheduling, Quality Control, Invoices, Dispatch, Payments, Approvals, Audit Logs (system-wide).
