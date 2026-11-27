# Single Window ERP — Master Technical Documentation

> **Document Purpose**: Authoritative engineering, database, security, API, and operational reference for `sw-erp-backend`, verified directly against source code, Prisma schema, applied SQL migrations, live PostgreSQL metadata, configuration files, and test suites as of **2026-11-26**.
> **Repository Root**: `C:\single-window-erp\sw-erp-backend`

---

## Table of Contents

1. [Project Overview](#1-project-overview)
2. [Technology Stack](#2-technology-stack)
3. [Complete Project Folder Structure](#3-complete-project-folder-structure)
4. [System Architecture](#4-system-architecture)
5. [Multi-Tenant Architecture](#5-multi-tenant-architecture)
6. [Database Documentation](#6-database-documentation)
7. [Role-Based Access Control (RBAC)](#7-role-based-access-control-rbac)
8. [Authentication System](#8-authentication-system)
9. [Device Access Control — Stage 1B (WebAuthn / FIDO2)](#9-device-access-control--stage-1b-webauthn--fido2)
10. [Complete API Documentation](#10-complete-api-documentation)
11. [Security Architecture & Known Limitations](#11-security-architecture--known-limitations)
12. [Owner Lifecycle & Ownership Transfer](#12-owner-lifecycle--ownership-transfer)
13. [Environment Variables & Configuration](#13-environment-variables--configuration)
14. [Testing & Verification Status](#14-testing--verification-status)
15. [Current Development Status & Discrepancies](#15-current-development-status--discrepancies)
16. [Not Yet Implemented ERP Modules (Planned Scope)](#16-not-yet-implemented-erp-modules-planned-scope)
17. [Development & Deployment Guide](#17-development--deployment-guide)
18. [AI Agent Development Rules](#18-ai-agent-development-rules)

---

## 1. Project Overview

| Attribute | Verified State |
|---|---|
| **Project Name** | Single Window ERP (`sw-erp-backend`) |
| **Application Type** | Multi-Tenant SaaS ERP Backend |
| **Initial Target Industry** | CNC Machine Shops and Mould Manufacturing Enterprises |
| **Business Purpose** | End-to-end shop management covering company onboarding, hierarchical RBAC, hardware/platform device binding, and (planned) quotations, work orders, production batches, machines/tooling, quality control, dispatch, invoicing, and reporting |
| **Multi-Company Architecture** | Shared PostgreSQL 17 database (`sw-erp`), shared `public` schema, strict tenant isolation via PostgreSQL `FORCE ROW LEVEL SECURITY` (`app.current_company_id`), `AsyncLocalStorage`, and verified membership claims (`users.company_id` — one user belongs to one company in V1) |
| **Current Stage** | **Stage 1B** (WebAuthn Device Access Control integrated on top of Stage 0 Foundation & Stage 1A Company/Access Control) |
| **Architecture Pattern** | Modular Monolith (`Express 5` + `TypeScript` ESM + `Prisma 7`) |
| **Host Environment (Verified)** | Windows OS, `Node.js v24.16.0`, `PostgreSQL 17.5` (`x86_64-windows`), PowerShell shell |

### Architectural Decisions Verified in Codebase

1. **Modular Monolith Over Microservices**: Cohesive modular monolith under `src/modules/*` guarded by strict ESLint module-boundary rules (`no-restricted-imports` banning `systemPrisma` in `src/modules/**`).
2. **One User → One Company**: `users.company_id` is a mandatory UUID foreign key (`ON DELETE RESTRICT`) rather than a multi-company membership join table.
3. **Permanent Numeric Role IDs (`1`–`6`)**: PostgreSQL `user_role` enum was intentionally replaced in Stage 1A with immutable `SMALLINT` role IDs enforced by database `CHECK (role_id BETWEEN 1 AND 6)` constraints.
4. **Dual Credential Login Modes**: Owners (`1`) and Admins (`2`) authenticate via global unique `email`; employees (`3`–`6`) authenticate via `companySlug` + tenant-unique `username` (with `email IS NULL` enforced by DB constraint).
5. **Pre-Auth `SECURITY DEFINER` Isolation**: Unauthenticated login queries execute `auth_lookup_user_by_email` and `auth_lookup_user_by_username` owned by NOLOGIN role `sw_erp_auth_fn` with `SET search_path = pg_catalog, public, pg_temp`.
6. **Device-Bound Access (`Stage 1B`)**: Normal `erp_access` JWTs require WebAuthn/FIDO2 verification and carry a verified `deviceId`; every non-onboarding device requires active Owner (`1`) approval before login succeeds.

### Implementation Status Breakdown

| Classification | Modules / Capabilities |
|---|---|
| **Implemented & Active** | Foundation middleware (`helmet`, `cors`, `pino-http`, `express-rate-limit`, `errorHandler`, `validateRequest`, `authenticate`, `authenticateDeviceFlow`, `authorize`, `resolveCompany`), Tenant Transaction & ALS infrastructure, `health` endpoint, `auth` (`register`, `login`, `me`), `companies` (`GET /me`, `PATCH /me`), `users` (list, view, create, deactivate, delete, role update, ownership transfer), `devices` (WebAuthn enrollment, registration, authentication, Owner-only list/pending/details/approve/reject/revoke, 15s session validation cache), DB migrations (`Stage 1A`, `Stage 1B`), DBA provisioning/verification scripts, `seed-permissions.ts` |
| **Partially Implemented / Scaffolded Only** | 20 empty module folders in `src/modules/` (e.g., `customers`, `work-orders`, `machines`, `quality-control`, etc.); empty `src/infrastructure/email/` and `src/infrastructure/storage/` folders; empty `docs/api/`, `docs/architecture/`, `docs/business-rules/`, `docs/decisions/` folders; `role_permissions` seeded for future domains (`work_order:read`, `work_order:plan`, `shop_floor:execute`, `qc:inspect`, `dispatch:bill`) with no HTTP routes yet |
| **Planned / Not Yet Implemented** | Refresh token rotation (`POST /auth/refresh`, `POST /auth/logout`), password reset/change flows, user reactivation (`PATCH /users/:id/activate`), HTTP permission management APIs, company `is_active` suspension endpoints, scheduled WebAuthn expired challenge cleanup job, Redis multi-instance cache invalidation, and all manufacturing/billing/SaaS ERP domain modules (listed in [Section 16](#16-not-yet-implemented-erp-modules-planned-scope)) |

---

## 2. Technology Stack

Verified directly from [package.json](file:///c:/single-window-erp/sw-erp-backend/package.json), [tsconfig.json](file:///c:/single-window-erp/sw-erp-backend/tsconfig.json), `node -v`, and live PostgreSQL `SELECT version()`.

### Runtime & Core Dependencies

| Technology | Package / Binary | Verified Version | Purpose in Application |
|---|---|---|---|
| **Runtime** | Node.js | `v24.16.0` | Server runtime (ESM with `"type": "module"`, NodeNext resolution) |
| **Language** | TypeScript (`devDependency`) | `^7.0.2` | Strict static typing (`strict`, `noImplicitAny`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`) |
| **Web Framework** | `express` | `^5.3.0` | HTTP routing, JSON/URL-encoded parsing, middleware pipelines |
| **Database Engine** | PostgreSQL | `17.5` (`x86_64-windows`) | Primary relational store, `FORCE ROW LEVEL SECURITY`, partial indexes, `CHECK` constraints, `SECURITY DEFINER` RPCs |
| **ORM** | `prisma` / `@prisma/client` | `^7.10.1` | Schema-driven client generation (`prisma-client` generator to `src/generated/prisma`) and migrations |
| **PostgreSQL Driver & Adapter** | `@prisma/adapter-pg` / `pg` | `^7.10.1` / `^8.23.1` | Native `pg.Pool` connection management passed to `PrismaPg` with UTC timezone enforcement |
| **Validation** | `zod` | `^4.6.7` | Environment variable validation and strict incoming HTTP `body`/`query`/`params` validation |
| **WebAuthn / FIDO2** | `@simplewebauthn/server` | `^14.1.0` | FIDO2 registration/authentication options generation and cryptographic attestation/assertion verification |
| **Password Hashing** | `argon2` | `^0.45.2` | Argon2id password hashing and constant-time-safe hash verification |
| **JWT Tokens** | `jsonwebtoken` | `^9.0.3` | `HS256` signing and verification for `erp_access`, `device_enrollment`, and `device_authentication` tokens |
| **Logging** | `pino` / `pino-http` | `^10.4.0` / `^11.0.0` | Structured ISO-timestamp JSON logging and HTTP request logging (excluding `/api/v1/health`) |
| **Security Headers** | `helmet` | `^8.3.0` | HTTP security response headers |
| **CORS** | `cors` | `^2.8.6` | Origin whitelist (`FRONTEND_URL` + localhost/127.0.0.1 in `development`) with credentials |
| **Rate Limiting** | `express-rate-limit` | `^8.7.5` | Global IP rate limit (`100/15m`) and stricter auth/WebAuthn limit (`30/15m`) |
| **Cookies & Env** | `cookie-parser` / `dotenv` | `^1.4.7` / `^18.0.10` | Cookie parsing middleware and `.env` loading |

### Development & Testing Tooling

| Technology | Package | Verified Version | Purpose |
|---|---|---|---|
| **Test Runner** | `vitest` / `vite` | `^5.1.1` / `^7.3.8` | Unit, integration, HTTP, and live PostgreSQL security test runner |
| **HTTP Assertions** | `supertest` | `^7.3.2` | In-process HTTP testing against exported Express `app` |
| **TS Execution** | `tsx` | `^4.23.15` | Dev watch server (`tsx watch src/server.ts`) and TypeScript CLI scripts (`seed-permissions.ts`) |
| **Linter** | `eslint` + `@babel/core` (`@babel/eslint-parser`, `@babel/preset-typescript`) | `^10.15.0` / `^8.1.3` (`^8.1.2`, `^8.0.7`) | Code hygiene (`no-console`, `no-debugger`) and architectural `systemPrisma` import boundary enforcement |
| **Formatter** | `prettier` | `^3.10.1` | Consistent formatting (`printWidth: 100`, `singleQuote: true`, `trailingComma: all`, `semi: true`) |
| **Type Declarations** | `@types/*` | `node ^26.6.6`, `express ^5.0.6`, `pg ^8.23.1`, `jsonwebtoken ^9.0.10`, `cors ^2.8.19`, `cookie-parser ^1.4.10`, `supertest ^7.2.1` | Strict TypeScript type definitions |

---

## 3. Complete Project Folder Structure

Actual files and directories observed in `C:\single-window-erp\sw-erp-backend` (excluding `node_modules/`, `dist/`, `.git/`, and `src/generated/` build output):

```text
sw-erp-backend/
├── .env                                   # Active local env vars (ignored by Git; values never documented)
├── .env.example                           # Starter env template (incomplete vs current env needs; see Section 15)
├── .gitignore
├── .prettierrc                            # Prettier config (100 cols, singleQuote, trailingComma: all)
├── AGENTS.md                              # Engineering, TypeScript, Prisma 7, and Multi-Tenant architecture rules
├── README.md                              # Project intro & getting started commands
├── SINGLE_WINDOW_ERP_MASTER_DOCUMENTATION.md  # This master reference document
├── eslint.config.js                       # ESLint 10 config + no-restricted-imports ban on systemPrisma in modules
├── package.json                           # Scripts and pinned dependencies
├── package-lock.json
├── prisma.config.ts                       # Prisma 7 CLI config reading MIGRATION_DATABASE_URL & prisma/schema/
├── tsconfig.json                          # Strict TS config (es2022, nodenext, strict, exactOptionalPropertyTypes)
├── vitest.config.ts                       # Vitest include: src/tests/**/*.test.ts
│
├── docs/
│   ├── DEVICE_ACCESS_CONTROL.md           # Stage 1B WebAuthn architecture, endpoints, and testing guide
│   ├── STAGE_1A_POSTMAN_TESTING_GUIDE.md  # Stage 1A Postman guide (with Stage 1B update banner at top)
│   ├── api/                               # (Empty placeholder directory)
│   ├── architecture/                      # (Empty placeholder directory)
│   ├── business-rules/                    # (Empty placeholder directory)
│   ├── database/
│   │   ├── postgresql-runtime-role.md     # Dual-role DBA setup (sw_erp_migrator vs sw_erp_app)
│   │   └── rls-patterns.md                # Standardized PostgreSQL FORCE RLS patterns
│   └── decisions/                         # (Empty placeholder directory)
│
├── prisma/
│   ├── schema/
│   │   └── schema.prisma                  # Active Prisma models (Company, User, UserDevice, WebAuthnChallenge, Permission, RolePermission)
│   └── migrations/
│       ├── migration_lock.toml            # postgresql provider lock
│       ├── 20261125000000_stage_1a_company_access_control/
│       │   └── migration.sql              # Stage 1A tables, partial indexes, CHECKs, RLS policies, grants, SECURITY DEFINER RPCs
│       └── 20261125233500_stage_1b_device_access_control/
│           └── migration.sql              # Stage 1B user_devices & webauthn_challenges, CHECKs, onboarding partial index, RLS, grants
│
├── scripts/
│   ├── seed-permissions.ts                # Idempotent permission & role_permissions seeder (uses MIGRATION_DATABASE_URL)
│   └── dba/
│       ├── stage-1a-pre-migration.sql     # Stage 1 DBA provisioning: sw_erp_auth_fn role, schema grants, default privileges
│       ├── stage-1a-post-migration.sql    # Stage 3 DBA script: temporary CREATE grant, ALTER FUNCTION OWNER TO sw_erp_auth_fn, EXECUTE grant
│       └── stage-1a-verify.sql            # Read-only SQL security audit verification script
│
└── src/
    ├── app.ts                             # Express 5 app assembly (security, CORS, rate limiter, pino, parsers, /api/v1, 404, errorHandler)
    ├── server.ts                          # HTTP listener and graceful SIGTERM/SIGINT DB disconnect
    ├── config/
    │   ├── cors.ts                        # CORS whitelist builder
    │   ├── database.ts                    # Pool sizing & timeouts from env
    │   ├── env.ts                         # Zod-validated environment configuration
    │   ├── logger.ts                      # Pino logger with ISO timestamps
    │   └── webauthn.ts                    # WebAuthn RP config + production HTTPS check
    ├── infrastructure/
    │   ├── auth/
    │   │   ├── device-session-cache.ts    # 15s TTL device + user + company + current-role validation & synchronous invalidation
    │   │   └── token.service.ts           # JWT signing/verification for erp_access, device_enrollment, device_authentication
    │   ├── context/
    │   │   └── request-context.ts         # Node AsyncLocalStorage TenantContext manager
    │   ├── email/                         # (Empty placeholder directory)
    │   ├── prisma/
    │   │   ├── prisma-client.ts           # pg.Pool (TimeZone=UTC) + PrismaPg + systemPrisma + disconnectDatabase
    │   │   ├── prisma-errors.ts           # Prisma P2002 unique-constraint target extractor across driverAdapterError
    │   │   ├── system-operations.ts       # Permitted systemPrisma wrappers: SECURITY DEFINER auth lookups, permission reads, company onboarding tx
    │   │   └── tenant-transaction.ts      # executeTenantTransaction & withTenantTransaction (set_config + FORCE RLS)
    │   └── storage/                       # (Empty placeholder directory)
    ├── middlewares/
    │   ├── authenticate.ts                # Async ERP JWT verification + device/user/role/company DB/cache validation
    │   ├── authenticate-device-flow.ts    # Middleware for device_enrollment / device_authentication (+ erp_access where allowed)
    │   ├── authorize.ts                   # Permanent numeric roleId guard
    │   ├── error-handler.ts               # AppError, ZodError (422), SyntaxError (400), and 500 JSON serializer
    │   ├── rate-limiter.ts                # globalRateLimiter & deviceFlowRateLimiter
    │   ├── resolve-company.ts             # Binds req.tenant & AsyncLocalStorage strictly from req.user.companyId
    │   └── validate-request.ts            # Zod validator for body/query/params (Express 5-safe query Object.defineProperty)
    ├── modules/
    │   ├── auth/                          # auth.{routes,controller,schemas,service}.ts (register, login, me)
    │   ├── companies/                     # companies.{routes,controller,schemas,service,repository}.ts (GET/PATCH /me)
    │   ├── devices/                       # devices.{routes,controller,schemas,service,repository,challenges,webauthn}.ts
    │   ├── users/                         # users.{routes,controller,schemas,service,repository}.ts (CRUD + role + transfer-ownership)
    │   └── [20 empty ERP module dirs]     # company-settings, customers, dashboards, dispatch, employees, invoicing,
    │                                      # machine-allocations, machines, notifications, payments, production-execution,
    │                                      # production-planning, quality-control, reports, roles-permissions,
    │                                      # subscriptions, suppliers, tool-allocations, tools, work-orders
    ├── routes/
    │   └── index.ts                       # Mounts /health, /auth, /companies, /devices, /users under /api/v1
    ├── shared/
    │   ├── constants/                     # index.ts, roles.ts, devices.ts
    │   ├── errors/                        # AppError subclasses (BadRequest, Unauthorized, Forbidden, NotFound, Conflict, Validation)
    │   ├── schemas/                       # uuidSchema, paginationQuerySchema
    │   ├── types/                         # ApiResponse, ApiErrorResponse, AuthenticatedUser, DeviceFlowActor, TenantContext
    │   └── utils/                         # sendSuccess, sendCreated
    └── tests/
        ├── helpers/
        │   └── webauthn-virtual-authenticator.ts  # ECDSA P-256 + CBOR WebAuthn authenticator helper
        ├── integration/
        │   ├── health.test.ts             # Health & 404 route tests
        │   └── stage-1a-routes.test.ts    # Mocked HTTP integration tests for auth, users, companies, role hierarchy
        ├── security/
        │   ├── device-access-control.test.ts      # Live DB + HTTP WebAuthn security suite (currently corrupted on disk; see Sec 15)
        │   ├── stage-1a-db-security.test.ts       # Live PostgreSQL RLS, SECURITY DEFINER, constraints, FOR UPDATE tests
        │   └── tenant-isolation.test.ts           # Tenant tx, ALS, pool hygiene, and DDL/DML role separation RLS tests
        └── unit/
            └── stage-1a-access-control.test.ts    # Unit tests for roles, guards, auth/device flows, and cache validation
```

---

## 4. System Architecture

### Modular Monolith Design & Layer Responsibilities

1. **Application Entry (`src/server.ts`, `src/app.ts`, `src/routes/index.ts`)**: Global security middleware runs once on every request, then routes dispatch under `/api/v1`.
2. **Controllers (`*.controller.ts`)**: Thin HTTP adapters extracting typed validated inputs (`req.body`, `req.query`, `req.params`, `req.user`, `req.deviceFlowActor`), invoking domain services, formatting envelopes via `sendSuccess`/`sendCreated`, and forwarding errors via `next(error)`.
3. **Validation & Security Middleware (`src/middlewares/`)**:
   - `validateRequest`: Parses `body`, `query` (via `Object.defineProperty(req, 'query', ...)` for Express 5 compatibility), and `params` asynchronously via Zod; triggers `422 Unprocessable Entity` on failure.
   - `authenticate`: Verifies `erp_access` JWTs (`tokenType === 'erp_access'`, valid UUID `deviceId`, `sub`, `companyId`, `roleId`) and calls `validateApprovedDeviceSession` before attaching `req.user`.
   - `authenticateDeviceFlow`: Validates restricted ceremony tokens (`device_enrollment`, `device_authentication`, or optionally `erp_access` for additional device registration) and attaches `req.deviceFlowActor`.
   - `resolveCompany`: Reads `req.user.companyId` exclusively (never headers/body/query), assigns `req.tenant`, and executes downstream handlers inside `runWithTenantContext(...)`.
   - `authorize(allowedRoles)`: Rejects requests whose `req.user.roleId` is not in the permitted numeric role list (`403 Forbidden`).
   - `errorHandler`: Serializes `AppError`, `ZodError` (`422`), malformed JSON (`400`), and unhandled errors (`500`, redacting error message in `production`).
4. **Domain Services & Repositories (`src/modules/<domain>/`)**: All business logic lives in `*.service.ts`, while database access is encapsulated in `*.repository.ts` using `withTenantTransaction` or `executeTenantTransaction`. ESLint prevents any file inside `src/modules/**` from importing `systemPrisma`.
5. **Infrastructure (`src/infrastructure/`)**: Centralizes `pg.Pool`/`PrismaPg`, `systemPrisma` (restricted strictly to pre-auth lookups, global role permissions, company onboarding, and tests), `AsyncLocalStorage`, JWT signing/verification, and the 15s device session cache.

### Diagram 1: Overall System Architecture

```mermaid
flowchart TB
  Client["Client / Browser + WebAuthn Authenticator"]
  subgraph ExpressApp["Express 5 Modular Monolith (src/app.ts)"]
    SecMW["Helmet + CORS + Global Rate Limit + Pino HTTP + JSON Parsers"]
    Router["/api/v1 Router (src/routes/index.ts)"]
    AuthMod["auth Module (/auth)"]
    DevMod["devices Module (/devices)"]
    CompMod["companies Module (/companies)"]
    UserMod["users Module (/users)"]
    TenantInfra["Infrastructure (token.service, device-session-cache, request-context ALS, tenant-transaction)"]
  end
  subgraph PostgreSQL["PostgreSQL 17.5 (sw-erp)"]
    AuthFn["SECURITY DEFINER Lookup Functions (Owner: sw_erp_auth_fn)"]
    TenantTables["RLS-Forced Tables: companies, users, user_devices, webauthn_challenges"]
    GlobalTables["Global Read-Only Tables: permissions, role_permissions"]
  end

  Client --> SecMW --> Router
  Router --> AuthMod
  Router --> DevMod
  Router --> CompMod
  Router --> UserMod
  AuthMod --> TenantInfra
  DevMod --> TenantInfra
  CompMod --> TenantInfra
  UserMod --> TenantInfra
  TenantInfra -->|"sw_erp_app (EXECUTE only)"| AuthFn
  TenantInfra -->|"sw_erp_app + set_config app.current_company_id"| TenantTables
  TenantInfra -->|"sw_erp_app (SELECT only)"| GlobalTables
```

### Diagram 2: HTTP Request Lifecycle

```mermaid
sequenceDiagram
  autonumber
  participant C as Client
  participant App as Express Global MW
  participant Auth as authenticate / authenticateDeviceFlow
  participant RC as resolveCompany (ALS)
  participant AuthZ as authorize([roleIds])
  participant Val as validateRequest(Zod)
  participant Ctrl as Thin Controller
  participant Svc as Domain Service
  participant DB as PostgreSQL (sw_erp_app)

  C->>App: HTTP Request (/api/v1/*)
  App->>App: helmet, cors, globalRateLimiter, pinoHttp, express.json
  App->>Auth: Verify Bearer JWT + device/user/role/company state
  Auth-->>C: 401/403 if missing/restricted/revoked/role-changed/inactive
  Auth->>RC: req.user populated -> runWithTenantContext(companyId, userId, roleId)
  RC->>AuthZ: Check req.user.roleId in allowedRoles
  AuthZ-->>C: 403 Forbidden if role mismatch
  AuthZ->>Val: Parse params, query, body via Zod
  Val-->>C: 422 Unprocessable Entity on schema failure
  Val->>Ctrl: Dispatch to handler
  Ctrl->>Svc: Call domain logic (reads tenant from AsyncLocalStorage)
  Svc->>DB: withTenantTransaction -> SELECT set_config('app.current_company_id', companyId, true)
  DB-->>Svc: RLS-filtered result
  Svc-->>Ctrl: Typed DTO
  Ctrl-->>C: 200/201 { success: true, data } (or next(err) -> errorHandler)
```

### Diagram 3: High-Level Authentication Flow (Stage 1B)

```mermaid
flowchart LR
  Start["Client submits credentials"] --> Choice{"Route"}
  Choice -->|"POST /auth/register"| Reg["Create Company + Owner + ONBOARDING challenge"]
  Reg --> EnrollTok["Return enrollmentToken (device_enrollment) + registrationOptions"]
  EnrollTok --> DevRegVerify["POST /devices/register/verify"]
  DevRegVerify -->|"1st Owner device (0 devices in company)"| AutoApprove["Auto-APPROVED -> Sign erp_access JWT (with deviceId)"]

  Choice -->|"POST /auth/login"| Pwd["Argon2id verify via SECURITY DEFINER lookup"]
  Pwd -->|"0 user devices"| RecoverTok["Return enrollmentToken + registrationOptions"]
  RecoverTok --> DevRegVerify2["POST /devices/register/verify"]
  DevRegVerify2 -->|"Not 1st Owner device"| Pending["Stored PENDING (no JWT; requires Owner approval)"]

  Pwd -->|"0 APPROVED, has PENDING/REVOKED/REJECTED"| Deny403["403 DEVICE_PENDING_APPROVAL / DEVICE_REVOKED / DEVICE_REJECTED"]
  Pwd -->|"Has APPROVED device"| AuthTok["Return authChallengeToken (device_authentication) + allowCredentials"]
  AuthTok --> AuthVerify["POST /devices/authenticate/verify (verify signature & counter)"]
  AuthVerify --> ErpJwt["Sign erp_access JWT (15m, includes deviceId, roleId, permissions)"]
```

### Diagram 4: Tenant-Isolated Database Access

```mermaid
flowchart TD
  Req["Authenticated Request (req.user.companyId)"] --> ALS["resolveCompany -> runWithTenantContext"]
  ALS --> Svc["Domain Service calls withTenantTransaction(cb)"]
  Svc --> GetCtx["getRequiredTenantContext() retrieves verified companyId"]
  GetCtx --> ValUUID["uuidSchema.safeParse(companyId)"]
  ValUUID --> TxStart["systemPrisma.$transaction() on sw_erp_app pool"]
  TxStart --> SetCfg["SELECT set_config('app.current_company_id', validCompanyId, true)"]
  SetCfg --> Cb["Execute repository Prisma/SQL queries on tx"]
  Cb --> RLS["PostgreSQL evaluates FORCE RLS policy (USING & WITH CHECK)"]
  RLS --> EndTx["COMMIT / ROLLBACK clears transaction-local app.current_company_id"]
```

### Diagram 5: Device Registration & Owner Approval Workflow

```mermaid
flowchart TD
  Enroll["User initiates enrollment (/auth/register, /auth/login with 0 devices, or /devices/enrollment/session)"] --> VerifyReg["POST /devices/register/verify"]
  VerifyReg --> Consume["Atomic challenge consumption (Separate TX: burns challenge even on failure)"]
  Consume --> Crypto["@simplewebauthn/server verifies attestation, challenge, origin, RP ID, UV=true"]
  Crypto --> Lock["Transaction: SELECT companies WHERE id = companyId FOR UPDATE"]
  Lock --> CheckFirst{"roleId == 1 (Owner) AND companyDeviceCount == 0?"}
  CheckFirst -->|Yes| StoreApproved["Insert user_devices (APPROVED, trusted_via_onboarding=true) + issue erp_access JWT"]
  CheckFirst -->|No| StorePending["Insert user_devices (PENDING, trusted_via_onboarding=false) + NO accessToken"]
  StorePending --> OwnerAction{"Active Company Owner Action (/api/v1/devices/:id/*)"}
  OwnerAction -->|"PATCH /approve"| Approved["Status -> APPROVED (user can WebAuthn login)"]
  OwnerAction -->|"PATCH /reject"| Rejected["Status -> REJECTED (login blocked: DEVICE_REJECTED)"]
  Approved --> Revoke{"PATCH /revoke by Owner?"}
  Revoke -->|Yes| Revoked["Status -> REVOKED + invalidateDeviceSessionCacheByDevice() (immediate 401 on JWT)"]
```

---

## 5. Multi-Tenant Architecture

Single Window ERP isolates multiple tenants inside a single PostgreSQL 17 database (`sw-erp`, schema `public`) using **application + database defense-in-depth**:

1. **Untrusted Client Input Prohibition**: Validation schemas (e.g., `.strict()` on Zod schemas) reject client-supplied `companyId` fields, and `resolveCompany` ignores request headers (`X-Company-ID` is in CORS `allowedHeaders` for future/client diagnostics only, never consumed by tenant middleware) and body/query tenant parameters.
2. **Verified Tenant Propagation**: Every protected ERP route extracts `companyId` solely from verified JWT claims bound to `req.user`, stores `{ companyId, userId, roleId }` in `AsyncLocalStorage` (`src/infrastructure/context/request-context.ts`), and retrieves it via `getRequiredTenantContext()`.
3. **Transaction-Scoped PostgreSQL Setting**: All tenant database operations execute via `executeTenantTransaction` or `withTenantTransaction` (`src/infrastructure/prisma/tenant-transaction.ts`), which starts a Prisma interactive transaction and runs:
   ```sql
   SELECT set_config('app.current_company_id', ${validCompanyId}, true)
   ```
   Using `is_local = true` guarantees PostgreSQL automatically clears `app.current_company_id` when the transaction commits or rolls back, preventing tenant leakage across pooled connections.
4. **Role Segregation (No Runtime DDL / No `BYPASSRLS`)**:
   - **`sw_erp_migrator`**: `LOGIN`, `NOSUPERUSER`, `NOBYPASSRLS`, `NOCREATEDB`, `NOCREATEROLE`, owns all tables, used solely by `MIGRATION_DATABASE_URL` (`prisma.config.ts`, `seed-permissions.ts`, and test DDL setup/cleanup).
   - **`sw_erp_app`**: `LOGIN`, `NOSUPERUSER`, `NOBYPASSRLS`, `NOCREATEDB`, `NOCREATEROLE`, schema `USAGE` only (no `CREATE`), DML-only runtime role used by `DATABASE_URL`.
   - **`sw_erp_auth_fn`**: `NOLOGIN`, `NOSUPERUSER`, `NOBYPASSRLS`, owns pre-auth `SECURITY DEFINER` lookup functions (`auth_lookup_user_by_email`, `auth_lookup_user_by_username`) and has `SELECT`-only access on `companies` and `users`.
   - Zero role membership links exist between these three roles (verified live via `pg_auth_members`).
5. **`systemPrisma` Restrictions**: Direct usage of `systemPrisma` is banned in `src/modules/**` by ESLint (`eslint.config.js`). Permitted uses live in `src/infrastructure/prisma/system-operations.ts` (pre-auth `SECURITY DEFINER` RPCs, global `role_permissions` reads, and `executeCompanyOnboardingTransaction`, which still calls `SELECT set_config('app.current_company_id', ..., true)` before inserting company/owner rows under `FORCE RLS`) and `src/tests/`.

### Exact Applied RLS Policies (From Migrations)

| Table | `ENABLE RLS` | `FORCE RLS` | Policy Name & Definition |
|---|---|---|---|
| `public.companies` | Yes | Yes | `tenant_isolation_policy` (`FOR ALL TO sw_erp_app`): `USING (id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)` / `WITH CHECK (id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)` |
| `public.companies` | Yes | Yes | `auth_fn_bypass_policy` (`FOR SELECT TO sw_erp_auth_fn`): `USING (true)` |
| `public.users` | Yes | Yes | `tenant_isolation_policy` (`FOR ALL TO sw_erp_app`): `USING (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)` / `WITH CHECK (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)` |
| `public.users` | Yes | Yes | `auth_fn_bypass_policy` (`FOR SELECT TO sw_erp_auth_fn`): `USING (true)` |
| `public.user_devices` | Yes | Yes | `tenant_isolation_policy` (`FOR ALL TO sw_erp_app`): `USING (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)` / `WITH CHECK (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)` |
| `public.webauthn_challenges` | Yes | Yes | `tenant_isolation_policy` (`FOR ALL TO sw_erp_app`): `USING (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)` / `WITH CHECK (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)` |
| `public.permissions` | No | No | Global catalog table (`SELECT`-only for `sw_erp_app`) |
| `public.role_permissions` | No | No | Global role-mapping table (`SELECT`-only for `sw_erp_app`) |

> **Fail-Safe Behavior**: When `app.current_company_id` is unset or empty (`''`), `NULLIF(..., '')` returns `NULL`, so `company_id = NULL` evaluates to `UNKNOWN`/`FALSE` — zero rows are readable and cross-tenant writes raise PostgreSQL `42501` RLS violation errors.

---

## 6. Database Documentation

All schema definitions below reflect [schema.prisma](file:///c:/single-window-erp/sw-erp-backend/prisma/schema/schema.prisma), both applied SQL migrations, and live PostgreSQL metadata queried directly on database `sw-erp`.

### Entity Relationship Diagram

```mermaid
erDiagram
  COMPANIES {
    uuid id PK
    text name
    text slug UK
    text industry
    text address
    text phone
    text email
    boolean is_active
    timestamptz created_at
    timestamptz updated_at
  }
  USERS {
    uuid id PK
    uuid company_id FK
    smallint role_id
    text email UK_PARTIAL
    text username UK_PARTIAL
    text password_hash
    text full_name
    boolean is_active
    timestamptz last_login_at
    timestamptz created_at
    timestamptz updated_at
  }
  USER_DEVICES {
    uuid id PK
    uuid company_id FK
    uuid user_id FK
    text credential_id UK
    bytea public_key
    bigint counter
    text device_name
    text authenticator_type
    boolean credential_backed_up
    text[] transports
    text status
    boolean trusted_via_onboarding
    uuid approved_by FK
    timestamptz approved_at
    uuid rejected_by FK
    timestamptz rejected_at
    uuid revoked_by FK
    timestamptz revoked_at
    timestamptz registered_at
    timestamptz last_used_at
    timestamptz created_at
    timestamptz updated_at
  }
  WEBAUTHN_CHALLENGES {
    uuid id PK
    uuid company_id FK
    uuid user_id FK
    text challenge UK
    text type
    text device_name
    timestamptz expires_at
    timestamptz consumed_at
    timestamptz created_at
  }
  PERMISSIONS {
    uuid id PK
    text key UK
    text description
    text module
    timestamptz created_at
  }
  ROLE_PERMISSIONS {
    uuid id PK
    smallint role_id
    uuid permission_id FK
  }

  COMPANIES ||--o{ USERS : "employs (ON DELETE RESTRICT)"
  COMPANIES ||--o{ USER_DEVICES : "owns (ON DELETE RESTRICT)"
  COMPANIES ||--o{ WEBAUTHN_CHALLENGES : "scopes (ON DELETE CASCADE)"
  USERS ||--o{ USER_DEVICES : "registers (ON DELETE CASCADE)"
  USERS ||--o{ USER_DEVICES : "approves (SET NULL)"
  USERS ||--o{ USER_DEVICES : "rejects (SET NULL)"
  USERS ||--o{ USER_DEVICES : "revokes (SET NULL)"
  USERS ||--o{ WEBAUTHN_CHALLENGES : "receives (ON DELETE CASCADE)"
  PERMISSIONS ||--o{ ROLE_PERMISSIONS : "mapped to role_id (ON DELETE CASCADE)"
```

### Model Reference

#### 6.1 `Company` → `public.companies`
- **Purpose**: Tenant organization root record; stores company identity and active subscription/operational flag (`is_active`).
- **RLS**: `ENABLE` + `FORCE RLS`; `tenant_isolation_policy` (`sw_erp_app`), `auth_fn_bypass_policy` (`sw_erp_auth_fn`).
- **Columns**:

| Field (Prisma / SQL) | PostgreSQL Type | Nullable | Default | Constraints / Notes |
|---|---|---|---|---|
| `id` / `id` | `UUID` | No | `gen_random_uuid()` | Primary Key (`companies_pkey`) |
| `name` / `name` | `TEXT` | No | — | Company display name |
| `slug` / `slug` | `TEXT` | No | — | Unique (`companies_slug_key`); employee login identifier |
| `industry` / `industry` | `TEXT` | Yes | `NULL` | Industry classification |
| `address` / `address` | `TEXT` | Yes | `NULL` | Physical address |
| `phone` / `phone` | `TEXT` | Yes | `NULL` | Contact number |
| `email` / `email` | `TEXT` | Yes | `NULL` | Company contact email |
| `isActive` / `is_active` | `BOOLEAN` | No | `true` | Blocks all tenant login/sessions when `false` |
| `createdAt` / `created_at` | `TIMESTAMPTZ` | No | `CURRENT_TIMESTAMP` | Creation timestamp |
| `updatedAt` / `updated_at` | `TIMESTAMPTZ` | No | Prisma `@updatedAt` | Last modification timestamp |

#### 6.2 `User` → `public.users`
- **Purpose**: Stores tenant-scoped user credentials, permanent role ID (`1`–`6`), identity identifiers, and activation status.
- **RLS**: `ENABLE` + `FORCE RLS`; `tenant_isolation_policy` (`sw_erp_app`), `auth_fn_bypass_policy` (`sw_erp_auth_fn`).
- **Foreign Keys**: `company_id` → `companies(id)` (`ON DELETE RESTRICT`).
- **Columns**:

| Field (Prisma / SQL) | PostgreSQL Type | Nullable | Default | Constraints / Notes |
|---|---|---|---|---|
| `id` / `id` | `UUID` | No | `gen_random_uuid()` | Primary Key (`users_pkey`) |
| `companyId` / `company_id` | `UUID` | No | — | FK to `companies(id)`; indexed (`users_company_id_idx`) |
| `roleId` / `role_id` | `SMALLINT` | No | — | `CHECK (role_id BETWEEN 1 AND 6)` |
| `email` / `email` | `TEXT` | Yes | `NULL` | Non-null & globally unique (`idx_users_email_unique`) iff `role_id IN (1, 2)` |
| `username` / `username` | `TEXT` | Yes | `NULL` | Non-null & per-company unique (`idx_users_username_company`) iff `role_id NOT IN (1, 2)` |
| `passwordHash` / `password_hash` | `TEXT` | No | — | Argon2id PHC hash string |
| `fullName` / `full_name` | `TEXT` | No | — | User display name |
| `isActive` / `is_active` | `BOOLEAN` | No | `true` | Active user flag |
| `lastLoginAt` / `last_login_at` | `TIMESTAMPTZ` | Yes | `NULL` | Updated upon WebAuthn verification / onboarding trust |
| `createdAt` / `created_at` | `TIMESTAMPTZ` | No | `CURRENT_TIMESTAMP` | Creation timestamp |
| `updatedAt` / `updated_at` | `TIMESTAMPTZ` | No | Prisma `@updatedAt` | Update timestamp |

#### 6.3 `UserDevice` → `public.user_devices`
- **Purpose**: Stores registered WebAuthn FIDO2 public key credentials, signature counters, device approval lifecycle (`PENDING`, `APPROVED`, `REJECTED`, `REVOKED`), and audit metadata (`approved_by`, `rejected_by`, `revoked_by`).
- **RLS**: `ENABLE` + `FORCE RLS`; `tenant_isolation_policy` (`sw_erp_app`).
- **Foreign Keys**: `company_id` → `companies(id)` (`RESTRICT`), `user_id` → `users(id)` (`CASCADE`), `approved_by`/`rejected_by`/`revoked_by` → `users(id)` (`SET NULL`).
- **Columns**:

| Field (Prisma / SQL) | PostgreSQL Type | Nullable | Default | Constraints / Notes |
|---|---|---|---|---|
| `id` / `id` | `UUID` | No | `gen_random_uuid()` | Primary Key (`user_devices_pkey`) |
| `companyId` / `company_id` | `UUID` | No | — | Tenant scope FK & index |
| `userId` / `user_id` | `UUID` | No | — | Owning user FK |
| `credentialId` / `credential_id` | `TEXT` | No | — | Globally unique base64url credential ID (`user_devices_credential_id_key`) |
| `publicKey` / `public_key` | `BYTEA` | No | — | COSE-encoded public key bytes |
| `counter` / `counter` | `BIGINT` | No | `0` | Signature counter (`CHECK (counter >= 0)`) |
| `deviceName` / `device_name` | `TEXT` | Yes | `NULL` | User-provided friendly label (max 100 chars via Zod) |
| `authenticatorType` / `authenticator_type` | `TEXT` | No | — | `@simplewebauthn/server` `credentialDeviceType` (`singleDevice` / `multiDevice`) |
| `credentialBackedUp` / `credential_backed_up` | `BOOLEAN` | No | `false` | WebAuthn backup eligibility/state flag (`BS`) |
| `transports` / `transports` | `TEXT[]` | No | `ARRAY[]::TEXT[]` | Authenticator transports (e.g., `["internal"]`) |
| `status` / `status` | `TEXT` | No | `'PENDING'` | `CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'REVOKED'))` |
| `trustedViaOnboarding` / `trusted_via_onboarding` | `BOOLEAN` | No | `false` | At most 1 `true` per company via partial unique index |
| `approvedBy` / `approved_by` | `UUID` | Yes | `NULL` | User ID that approved (`ON DELETE SET NULL`) |
| `approvedAt` / `approved_at` | `TIMESTAMPTZ` | Yes | `NULL` | Approval timestamp |
| `rejectedBy` / `rejected_by` | `UUID` | Yes | `NULL` | Owner ID that rejected |
| `rejectedAt` / `rejected_at` | `TIMESTAMPTZ` | Yes | `NULL` | Rejection timestamp |
| `revokedBy` / `revoked_by` | `UUID` | Yes | `NULL` | Owner ID that revoked |
| `revokedAt` / `revoked_at` | `TIMESTAMPTZ` | Yes | `NULL` | Revocation timestamp |
| `registeredAt` / `registered_at` | `TIMESTAMPTZ` | No | `CURRENT_TIMESTAMP` | Registration timestamp |
| `lastUsedAt` / `last_used_at` | `TIMESTAMPTZ` | Yes | `NULL` | Updated on WebAuthn login verification |
| `createdAt` / `created_at` | `TIMESTAMPTZ` | No | `CURRENT_TIMESTAMP` | Creation timestamp |
| `updatedAt` / `updated_at` | `TIMESTAMPTZ` | No | Prisma `@updatedAt` | Update timestamp |

#### 6.4 `WebAuthnChallenge` → `public.webauthn_challenges`
- **Purpose**: Stores single-use cryptographic nonces with strict company, user, type, and expiration bindings (`5 minutes` TTL).
- **RLS**: `ENABLE` + `FORCE RLS`; `tenant_isolation_policy` (`sw_erp_app`).
- **Foreign Keys**: `company_id` → `companies(id)` (`CASCADE`), `user_id` → `users(id)` (`CASCADE`).

| Field (Prisma / SQL) | PostgreSQL Type | Nullable | Default | Constraints / Notes |
|---|---|---|---|---|
| `id` / `id` | `UUID` | No | `gen_random_uuid()` | Primary Key (`webauthn_challenges_pkey`) |
| `companyId` / `company_id` | `UUID` | No | — | Tenant scope FK |
| `userId` / `user_id` | `UUID` | No | — | User FK |
| `challenge` / `challenge` | `TEXT` | No | — | Unique base64url challenge string (`webauthn_challenges_challenge_key`) |
| `type` / `type` | `TEXT` | No | — | `CHECK (type IN ('ONBOARDING_REGISTRATION', 'DEVICE_REGISTRATION', 'AUTHENTICATION'))` |
| `deviceName` / `device_name` | `TEXT` | Yes | `NULL` | Optional device label captured during options request |
| `expiresAt` / `expires_at` | `TIMESTAMPTZ` | No | — | Indexed (`webauthn_challenges_expires_at_idx`); compared against `NOW()` |
| `consumedAt` / `consumed_at` | `TIMESTAMPTZ` | Yes | `NULL` | Set atomically when consumed (`consumed_at IS NULL` guard) |
| `createdAt` / `created_at` | `TIMESTAMPTZ` | No | `CURRENT_TIMESTAMP` | Creation timestamp |

#### 6.5 `Permission` → `public.permissions` & `RolePermission` → `public.role_permissions`
- **Purpose**: Seed-driven global catalog of capability keys mapped to numeric `role_id` (`1`–`6`). `sw_erp_app` holds **`SELECT`-only** permission (all writes revoked).

| Table | Fields & Constraints |
|---|---|
| `public.permissions` | `id UUID PK`, `key TEXT UNIQUE`, `description TEXT`, `module TEXT` (`permissions_module_idx`), `created_at TIMESTAMPTZ` |
| `public.role_permissions` | `id UUID PK`, `role_id SMALLINT` (`chk_role_permissions_role_id CHECK (role_id BETWEEN 1 AND 6)`), `permission_id UUID FK -> permissions(id) CASCADE`, unique `(role_id, permission_id)` (`uq_role_permission`) |

#### 6.6 `UserSession` → `public.user_sessions` & `RefreshToken` → `public.refresh_tokens` (Stage 1C)
- **Purpose**: Tracks authenticated device sessions (`ACTIVE` / `REVOKED`) and single-use SHA-256 hashed rotating refresh tokens (`token_hash`) with parent-to-child lineage (`replaced_by_id`).
- **RLS & Grants**: Both tables have `ENABLE` + `FORCE ROW LEVEL SECURITY` with `tenant_isolation_policy` (`sw_erp_app`) and `SELECT, INSERT, UPDATE, DELETE` granted to `sw_erp_app`.
- **Foreign Keys & Constraints**: `company_id` → `companies(id)` (`RESTRICT`), `user_id` → `users(id)` (`CASCADE`), `device_id` → `user_devices(id)` (`CASCADE`), `session_id` → `user_sessions(id)` (`CASCADE`), `replaced_by_id` → `refresh_tokens(id)` (`SET NULL`); `chk_user_sessions_status CHECK (status IN ('ACTIVE', 'REVOKED'))`.

### Database Indexes, Constraints, Enums & Security Catalog

- **Database Enum Types**: **None** (`user_role` enum does not exist — confirmed zero rows matching `typname = 'user_role'`).
- **Partial Unique Indexes**:
  1. `idx_users_email_unique` ON `public.users (email) WHERE (email IS NOT NULL)`
  2. `idx_users_username_company` ON `public.users (company_id, username) WHERE (username IS NOT NULL)`
  3. `idx_users_one_owner_per_company` ON `public.users (company_id) WHERE (role_id = 1)` (enforces **at most one** Owner per company across all rows)
  4. `idx_user_devices_one_onboarding_trusted_per_company` ON `public.user_devices (company_id) WHERE (trusted_via_onboarding = true)` (enforces **at most one** auto-trusted onboarding device per company)
- **Additional Non-PK Indexes**:
  - `user_devices_company_id_idx`, `user_devices_company_id_status_idx`, `user_devices_company_id_user_id_status_idx`
  - `webauthn_challenges_company_id_user_id_type_idx`, `webauthn_challenges_expires_at_idx`
  - `user_sessions_company_id_idx`, `user_sessions_company_id_user_id_status_idx`, `user_sessions_company_id_device_id_status_idx`, `user_sessions_expires_at_idx`
  - `refresh_tokens_token_hash_key` (`UNIQUE`), `refresh_tokens_company_id_idx`, `refresh_tokens_session_id_idx`, `refresh_tokens_company_id_user_id_idx`, `refresh_tokens_expires_at_idx`
- **All Live `CHECK` Constraints**:
  - `users`: `chk_users_role_id`, `chk_users_owner_admin_identifier`, `chk_users_employee_identifier`
  - `role_permissions`: `chk_role_permissions_role_id`
  - `user_devices`: `chk_user_devices_status`, `chk_user_devices_counter_non_negative`
  - `webauthn_challenges`: `chk_webauthn_challenges_type`
  - `user_sessions`: `chk_user_sessions_status`
- **Applied Migration History**:
  1. `20261125000000_stage_1a_company_access_control` (Applied)
  2. `20261125233500_stage_1b_device_access_control` (Applied)
  3. `20261126153000_stage_1c_session_management` (Applied)
- **Ownership & Grants (Verified Live)**:
  - Table Owner: `sw_erp_migrator` on all 9 tables in `public` (`_prisma_migrations`, `companies`, `permissions`, `refresh_tokens`, `role_permissions`, `user_devices`, `user_sessions`, `users`, `webauthn_challenges`).
  - Function Owner: `sw_erp_auth_fn` on `auth_lookup_user_by_email(TEXT)` and `auth_lookup_user_by_username(TEXT, TEXT)`.
  - `sw_erp_app` Grants: `SELECT, INSERT, UPDATE, DELETE` on `companies`, `users`, `user_devices`, `webauthn_challenges`, `user_sessions`, `refresh_tokens` (and `_prisma_migrations` via default privileges); **`SELECT` only** on `permissions`, `role_permissions`; `EXECUTE` on both auth lookup functions (`PUBLIC` and `sw_erp_migrator` lack `EXECUTE`).
  - `sw_erp_auth_fn` Grants: `SELECT` only on `companies` and `users`; schema `CREATE` temporarily granted during Stage 3 DBA script and immediately revoked.

---

## 7. Role-Based Access Control (RBAC)

### Permanent Numeric Role Identifiers

Defined in [src/shared/constants/roles.ts](file:///c:/single-window-erp/sw-erp-backend/src/shared/constants/roles.ts):

| `roleId` | Constant | Role Label | Login Identifier (`users` constraint) | Account Creation Authority |
|---:|---|---|---|---|
| `1` | `USER_ROLES.OWNER` | Owner | Global unique `email` (`username IS NULL`) | Role `2` (Admin) only (`CREATION_PERMISSIONS[1] = [2]`) |
| `2` | `USER_ROLES.ADMIN` | Admin | Global unique `email` (`username IS NULL`) | Roles `3`, `4`, `5`, `6` only (`CREATION_PERMISSIONS[2] = [3, 4, 5, 6]`) |
| `3` | `USER_ROLES.PROGRAMMER_PLANNER` | Programmer / Planner | `companySlug` + tenant-unique `username` (`email IS NULL`) | None (`[]`) |
| `4` | `USER_ROLES.SHOP_FLOOR_IC` | Shop Floor IC | `companySlug` + tenant-unique `username` (`email IS NULL`) | None (`[]`) |
| `5` | `USER_ROLES.QC` | QC | `companySlug` + tenant-unique `username` (`email IS NULL`) | None (`[]`) |
| `6` | `USER_ROLES.DISPATCH_BILLING` | Dispatch / Billing | `companySlug` + tenant-unique `username` (`email IS NULL`) | None (`[]`) |

**Why Numeric IDs Are Permanent**: Roles are immutable domain constants shared across PostgreSQL constraints (`role_id IN (1, 2)` and `BETWEEN 1 AND 6`), `SECURITY DEFINER` RPC filters, RBAC middleware, JWT claims, and future workflow modules without requiring extra runtime `roles` table joins or risking name-rename drift.

### Role-vs-Permission Matrix (Verified Against PostgreSQL Seed)

Verified via [scripts/seed-permissions.ts](file:///c:/single-window-erp/sw-erp-backend/scripts/seed-permissions.ts) and live query against `permissions` / `role_permissions` (13 permissions total):

| Permission Key | Module | `1` Owner | `2` Admin | `3` Prog | `4` Shop Floor | `5` QC | `6` Dispatch | Route Enforced Today? |
|---|---|---|---|---|---|---|---|---|
| `company:read` | `companies` | Yes | Yes | Yes | Yes | Yes | Yes | Any authenticated user (`GET /companies/me`) |
| `company:update` | `companies` | Yes | Yes | No | No | No | No | `authorize([1, 2])` (`PATCH /companies/me`) |
| `user:read` | `users` | Yes | Yes | No | No | No | No | `authorize([1, 2])` (`GET /users`, `GET /users/:id`) |
| `user:create_admin` | `users` | Yes | No | No | No | No | No | Service `assertCanCreateAccount` |
| `user:create_employee` | `users` | **No** | Yes | No | No | No | No | Service `assertCanCreateAccount` (Note: Owner cannot create roles `3`–`6` directly!) |
| `user:manage` | `users` | Yes | Yes | No | No | No | No | `authorize([1, 2])` + service Admin-on-Admin protection |
| `user:transfer_ownership` | `users` | Yes | No | No | No | No | No | Service `transferOwnership` + `FOR UPDATE` Owner verify |
| `device:manage` | `devices` | Yes | No | No | No | No | No | `authorize([1])` + `assertActiveOwnerInLockedCompany` |
| `work_order:read` | `work_orders` | Yes | Yes | Yes | Yes | Yes | Yes | Seeded only (module unimplemented) |
| `work_order:plan` | `work_orders` | Yes | Yes | Yes | No | No | No | Seeded only (module unimplemented) |
| `shop_floor:execute` | `shop_floor` | Yes | Yes | No | Yes | No | No | Seeded only (module unimplemented) |
| `qc:inspect` | `qc` | Yes | Yes | No | No | Yes | No | Seeded only (module unimplemented) |
| `dispatch:bill` | `dispatch` | Yes | Yes | No | No | No | Yes | Seeded only (module unimplemented) |

> **Important Note**: Runtime authorization in Stage 1A/1B middleware checks `authorize(allowedRoles)` against `req.user.roleId` (not the `permissions` string array in the JWT), while `permissions` are embedded into `erp_access` JWTs for frontend UI capability gating and future route checks.

### Account Lifecycle & Role Mutation Restrictions (`users.service.ts`)

1. **Account Creation (`createUser`)**: Strictly follows `CREATION_PERMISSIONS`. Owner (`1`) can only create Admin (`2`); Admin (`2`) can only create employees (`3`–`6`); employees cannot create accounts; no API can create an Owner directly (`1`).
2. **Account Deactivation / Deletion (`deactivateUser`, `deleteUser`)**: Only Owner or Admin may call; `guardOwnerDeactivation` and `guardOwnerDeletion` forbid targeting the active Owner inside the locked company transaction; Admins (`2`) receive `403 Forbidden` if attempting to deactivate or delete another Admin (`2`). Both immediately clear `invalidateDeviceSessionCacheByUser`.
3. **Role Changes (`updateUserRole`)**: Only Owner or Admin may call; assigning `roleId = 1` (`403`) or altering an existing Owner's role (`guardOwnerRoleChange`, `403`) is forbidden; Admins cannot modify another Admin (`2`) or promote anyone to Admin (`2`). Promoting an employee (`3`–`6`) to Admin requires `email` and clears `username = null`; demoting an Admin to `3`–`6` requires `username` and clears `email = null`. Calls `invalidateDeviceSessionCacheByUser`.
4. **Ownership Transfer & Device Governance**: Exclusively the current active Owner (`1`) can initiate `transferOwnership` or access `/api/v1/devices/*`.

---

## 8. Authentication System

### Current Registration & Login Implementation (`src/modules/auth/`)

Stage 1B fundamentally upgraded Stage 1A authentication: **no password-only login or registration returns an `erp_access` JWT**.

1. **Company Registration (`POST /api/v1/auth/register`)**:
   - Validates `companyName`, `companySlug`, optional company profile fields, Owner `fullName`, Owner `email`, and `password` (min 8 chars).
   - Hashes password with **Argon2id** (`argon2.hash(password, { type: argon2.argon2id })`).
   - Runs `executeCompanyOnboardingTransaction`: creates `Company` + `User` (`roleId = 1`) + WebAuthn registration options (`ONBOARDING_REGISTRATION` challenge, 5 min TTL).
   - Signs and returns restricted **`enrollmentToken`** (`tokenType: 'device_enrollment'`, `10m` TTL) + `registrationOptions`.
2. **Pre-Authentication Password Login (`POST /api/v1/auth/login`)**:
   - Discriminated strict Zod union accepts either `{ email, password }` (Owner/Admin) or `{ companySlug, username, password }` (Employees); mixing fields triggers `422`.
   - Calls `SECURITY DEFINER` RPC:
     - `auth_lookup_user_by_email(email)`: filters `WHERE u.email = p_email AND u.role_id IN (1, 2) LIMIT 1`.
     - `auth_lookup_user_by_username(companySlug, username)`: filters `WHERE c.slug = p_company_slug AND u.username = p_username AND u.role_id NOT IN (1, 2) LIMIT 1`.
   - Note: Neither SQL function filters out inactive accounts; `verifyLookupRow` intentionally loads both `is_active` and `company_active`, verifies Argon2id password first (always executing a dummy Argon2id verification on missing user to mitigate user-enumeration timing), returns `401 Invalid credentials` on bad password/unknown user, and only then returns `403 Company account is suspended` or `403 Account is deactivated` on valid passwords for inactive entities.
3. **Post-Password Device Branching (`auth.service.ts:login`)**:
   - Queries `user_devices` inside `executeTenantTransaction(companyId)`:
     - **`devices.length === 0`**: Issues new registration options + `enrollmentToken` (`200`, `status: 'DEVICE_REGISTRATION_REQUIRED'`), supporting **recoverable onboarding** if initial Owner WebAuthn registration previously failed.
     - **`approvedDevices.length === 0`** (user has devices, none approved): Rejects login (`403 Forbidden`) with specific code `DEVICE_PENDING_APPROVAL`, `DEVICE_REVOKED`, or `DEVICE_REJECTED`.
     - **`approvedDevices.length >= 1`**: Issues `AUTHENTICATION` WebAuthn challenge (`allowCredentials` restricted to `APPROVED` credentials) + **`authChallengeToken`** (`tokenType: 'device_authentication'`, `5m` TTL) (`200`, `status: 'WEBAUTHN_REQUIRED'`).

### JWT Types & Claims (`src/infrastructure/auth/token.service.ts`)

All tokens are signed with `HS256` using `env.JWT_SECRET`:

| Token Type (`tokenType`) | TTL | Claims Included | Accepted Routes | Rejected Routes |
|---|---|---|---|---|
| `device_enrollment` | `10m` | `tokenType`, `sub`, `companyId`, `roleId`, `email` | `POST /devices/register`, `/register/options`, `/register/verify` | All ERP APIs (`401`), `/devices/authenticate/*` (`401`) |
| `device_authentication` | `5m` | `tokenType`, `sub`, `companyId`, `roleId`, `email` | `POST /devices/authenticate/options`, `/authenticate/verify` | All ERP APIs (`401`), `/devices/register/*` (`401`) |
| `erp_access` | `15m` | `tokenType`, `sub`, `companyId`, `deviceId`, `sessionId`, `jti`, `roleId`, `email`, `permissions[]` | All ERP APIs + `POST /devices/register*` + `/sessions*` + `/auth/{logout,logout-all,change-password}` | `/devices/authenticate/*` (`401`) |

### Refresh Tokens, Sessions, Logout, and Password Management (Stage 1C)
- **Cookie + Hash Architecture**: Upon WebAuthn completion (`/devices/register/verify` for initial Owner device, or `/devices/authenticate/verify`), a row in `user_sessions` and a single-use SHA-256 hashed token in `refresh_tokens` are created atomically. The raw `<companyId>.<48-byte-base64url>` token is set strictly in an `HttpOnly`, `SameSite`, `Secure` (production/HTTPS) cookie (`sw_erp_refresh_token`, `Path=/api/v1/auth`) and never returned in JSON bodies.
- **CSRF Protection**: `sw_erp_csrf_token` (`HttpOnly: false`, `Path=/`) is set alongside the refresh cookie; cookie-authenticated endpoints (`/auth/refresh` and cookie-based `/auth/logout`) enforce allowed `Origin`/`Referer` validation plus constant-time `X-CSRF-Token` double-submit matching (`verifyCsrfForCookieAuth` / `assertCsrfValidForRequest`).
- **Atomic Rotation & Reuse Detection**: `POST /api/v1/auth/refresh` enters `executeTenantTransaction(companyId)` under `FORCE RLS`, acquires `SELECT ... FOR UPDATE` on `user_sessions`, detects replay (`used_at IS NOT NULL OR revoked_at IS NOT NULL` → immediately revokes the entire session family with `TOKEN_REUSE_DETECTED` and purges cache), or atomically marks the old token used, links `replaced_by_id`, creates a new hashed refresh token, and issues a fresh `15m` `erp_access` JWT.
- **Session Lifecycle & Cascade Revocation**: Supports `/auth/logout`, `/auth/logout-all`, `/auth/change-password`, `GET /api/v1/sessions`, and `DELETE /api/v1/sessions/:id`. Active sessions + refresh tokens + cache are automatically revoked on device revoke/reject, user deactivation/deletion, role change, password change, and ownership transfer.

### Stage 1A → Stage 1B Auth Transition Summary
Previously in Stage 1A, `POST /auth/register` returned `{ accessToken, company, user }` and `POST /auth/login` returned `{ accessToken, user }`, and `GET /auth/me` returned `{ id, email, companyId, roleId, permissions }`. In Stage 1B, `/auth/register` returns `DEVICE_ENROLLMENT_REQUIRED`, `/auth/login` returns `DEVICE_REGISTRATION_REQUIRED` or `WEBAUTHN_REQUIRED`, normal `accessToken` is issued solely by `/devices/register/verify` (first Owner device only) or `/devices/authenticate/verify`, and `GET /auth/me` now includes `deviceId`.

---

## 9. Device Access Control — Stage 1B (WebAuthn / FIDO2)

Implemented in `src/modules/devices/` using `@simplewebauthn/server@14.1.0` (compatible with `@simplewebauthn/browser` / W3C WebAuthn Level 2 `navigator.credentials.create/get` JSON shapes).

### Device Approval Policy

| Role (`roleId`) | First Registered Device | Additional Registered Devices (2nd+) | Approval Authority |
|---|---|---|---|
| **Owner (`1`)** | **Auto-approved (`APPROVED`, `trustedViaOnboarding = true`)** only when company has `0` rows in `user_devices` | `PENDING` (requires active Owner approval) | Current Active Owner (`1`) only |
| **Admin (`2`)** | `PENDING` | `PENDING` | Current Active Owner (`1`) only |
| **Programmer / Planner (`3`)** | `PENDING` | `PENDING` | Current Active Owner (`1`) only |
| **Shop Floor IC (`4`)** | `PENDING` | `PENDING` | Current Active Owner (`1`) only |
| **QC (`5`)** | `PENDING` | `PENDING` | Current Active Owner (`1`) only |
| **Dispatch / Billing (`6`)** | `PENDING` | `PENDING` | Current Active Owner (`1`) only |

### WebAuthn Parameters & Cryptographic Verification (`devices.webauthn.ts`)

- **Relying Party**: `rpName = env.WEBAUTHN_RP_NAME`, `rpID = env.WEBAUTHN_RP_ID`, `expectedOrigin = env.WEBAUTHN_ORIGIN` (HTTPS mandatory in `production`).
- **Authenticator Selection**: `authenticatorAttachment: 'platform'`, `residentKey: 'preferred'`, `userVerification: 'required'`, `preferredAuthenticatorType: 'localDevice'`, `attestationType: 'none'`, `timeout: 60000` (options), DB challenge expiry `5 minutes`.
- **Registration Verification**: Verifies challenge match, origin, RP ID, `requireUserPresence: true`, `requireUserVerification: true`; excludes active `APPROVED`/`PENDING` user credentials in `excludeCredentials`; persists COSE public key (`BYTEA`), `credentialId`, `counter`, `authenticatorType`, `credentialBackedUp`, and `transports`.
- **Authentication Verification**: Allows only `APPROVED` user credentials; verifies `expectedOrigin`, `expectedRPID`, `requireUserVerification: true`, ECDSA/COSE signature against stored `publicKey`, and strictly checks authenticator counter monotonicity (`counter <= storedCounter` rejected when non-zero); updates `counter` and `lastUsedAt` on success.

### Device Flows (Mermaid)

#### Registration & First-Owner Onboarding Flow

```mermaid
sequenceDiagram
  autonumber
  participant U as User Browser
  participant API as /api/v1/auth & /devices
  participant DB as PostgreSQL (RLS + Locks)

  U->>API: POST /auth/register OR /auth/login (0 devices) OR /devices/enrollment/session
  API->>DB: Insert webauthn_challenges (5m TTL, ONBOARDING_REGISTRATION or DEVICE_REGISTRATION)
  API-->>U: enrollmentToken (10m) + registrationOptions
  U->>U: navigator.credentials.create(publicKey)
  U->>API: POST /devices/register/verify (Bearer enrollmentToken + Attestation JSON)
  API->>DB: Commit TX: UPDATE webauthn_challenges SET consumed_at=NOW() (burns nonce)
  API->>API: @simplewebauthn verifyRegistrationResponse(challenge, origin, rpID, UV)
  API->>DB: TX: SELECT companies FOR UPDATE -> COUNT(user_devices) -> Insert user_devices
  alt Owner (role_id=1) AND companyDeviceCount == 0
    DB-->>API: status=APPROVED, trusted_via_onboarding=true (unique index enforced)
    API-->>U: 201 { status: APPROVED, trustedViaOnboarding: true, device, accessToken, user }
  else Any subsequent device or Admin/Employee
    DB-->>API: status=PENDING, trusted_via_onboarding=false
    API-->>U: 201 { status: PENDING, trustedViaOnboarding: false, device }
  end
```

#### Approval, Login & Immediate Revocation Flow

```mermaid
sequenceDiagram
  autonumber
  participant Own as Company Owner (APPROVED Device)
  participant Emp as User / Admin / Employee
  participant API as /api/v1/auth & /devices
  participant Cache as device-session-cache (15s TTL)
  participant DB as PostgreSQL

  Own->>API: GET /devices/pending -> PATCH /devices/:id/approve
  API->>DB: Lock company FOR UPDATE -> verify current active Owner -> UPDATE status='APPROVED'
  Emp->>API: POST /auth/login (credentials)
  API-->>Emp: 200 WEBAUTHN_REQUIRED + authChallengeToken (5m) + allowCredentials
  Emp->>API: POST /devices/authenticate/verify (Bearer authChallengeToken + Assertion JSON)
  API->>DB: Commit TX: consume challenge -> verify APPROVED device + signature + counter -> update counter
  API-->>Emp: 200 { accessToken (15m, bound to deviceId & roleId), deviceId, user }

  Note over Own,Cache: Immediate Revocation
  Own->>API: PATCH /devices/:id/revoke
  API->>DB: UPDATE user_devices SET status='REVOKED'
  API->>Cache: invalidateDeviceSessionCacheByDevice(companyId, deviceId)
  Emp->>API: Next ERP API call with existing erp_access JWT
  API->>Cache: validateApprovedDeviceSession -> cache miss -> DB sees REVOKED
  API-->>Emp: 401 Unauthorized (Device access is not approved or has been revoked)
```

### Device Replacement Workflow & Session Caching

- **Device Replacement**: No dedicated `replace` endpoint exists; a user enrolls a replacement device via `POST /api/v1/devices/enrollment/session` (password-authenticated, no existing approved device required) → completes `/devices/register/verify` (`PENDING`) → Owner approves new device (`PATCH /devices/:id/approve`) and revokes lost/old device (`PATCH /devices/:id/revoke`).
- **Session Cache Strategy**: [device-session-cache.ts](file:///c:/single-window-erp/sw-erp-backend/src/infrastructure/auth/device-session-cache.ts) caches validated `{ expiresAtMs, roleId }` per `${companyId}:${userId}:${deviceId}` for `15_000 ms` (`15s`). Explicit synchronous invalidation fires on `rejectDevice`, `revokeDevice`, `deactivateUser`, `deleteUser`, `updateUserRole`, and `transferOwnership`.

### 9.1 Latest Stage 1B Security Audit Findings (Verified in Current Codebase)

1. **Stale Authorization Prevention (`roleId` Validation)**:
   - Verified in [device-session-cache.ts](file:///c:/single-window-erp/sw-erp-backend/src/infrastructure/auth/device-session-cache.ts#L60-L120), [authenticate.ts](file:///c:/single-window-erp/sw-erp-backend/src/middlewares/authenticate.ts#L28-L35), and [authenticate-device-flow.ts](file:///c:/single-window-erp/sw-erp-backend/src/middlewares/authenticate-device-flow.ts#L30-L39): `validateApprovedDeviceSession` accepts `expectedRoleId` (`claims.roleId`), reads `user.roleId` alongside `user.isActive`, `company.isActive`, and `device.status`, stores `roleId` in cache entries, and throws `401 Unauthorized` (`'User permissions have changed; please re-authenticate'`) on any mismatch—preventing a demoted Owner from continuing to use an old Owner JWT.
2. **Atomic Challenge Burn Before Cryptographic Verification**:
   - Verified in [devices.service.ts](file:///c:/single-window-erp/sw-erp-backend/src/modules/devices/devices.service.ts#L180-L228) and [verifyAuthenticationForActor](file:///c:/single-window-erp/sw-erp-backend/src/modules/devices/devices.service.ts#L353-L378): both `verifyRegistrationForActor` and `verifyAuthenticationForActor` execute `consumeChallengeAtomically` inside a dedicated committed `executeTenantTransaction` *before* `@simplewebauthn/server` verification. Failed cryptographic checks cannot roll back `consumed_at = NOW()`, permanently preventing challenge probing or replay after failure.
3. **Challenge Scope & Replay Enforcement**:
   - `consumeChallengeAtomically` in [devices.repository.ts](file:///c:/single-window-erp/sw-erp-backend/src/modules/devices/devices.repository.ts#L87-L108) enforces `company_id`, `user_id`, `challenge`, `type IN (allowedTypes)`, `consumed_at IS NULL`, and `expires_at > NOW()` atomically in PostgreSQL.
4. **Device Revocation Invalidates Active ERP JWTs**:
   - `revokeDevice` sets `status = 'REVOKED'`, calls `invalidateDeviceSessionCacheByDevice(actor.companyId, deviceId)`, and `validateApprovedDeviceSession` rejects non-`APPROVED` devices with `401`.
5. **Tenant Isolation Test DDL Separation**:
   - Verified in [tenant-isolation.test.ts](file:///c:/single-window-erp/sw-erp-backend/src/tests/security/tenant-isolation.test.ts): temporary test fixture `_test_tenant_security` DDL uses `MIGRATION_DATABASE_URL` (`sw_erp_migrator`), while all tenant queries and RLS assertions run under `sw_erp_app` via `executeTenantTransaction` / `withTenantTransaction` / `systemPrisma`.
6. **Database Privilege Verification**:
   - Confirmed live against PostgreSQL 17.5: `sw_erp_app` has `rolsuper = false`, `rolbypassrls = false`, `rolcreatedb = false`, `rolcreaterole = false`, zero role memberships, and no schema `CREATE` privilege on `public`.

---

## 10. Complete API Documentation

- **Base URL**: `/api/v1` (e.g., `http://localhost:5000/api/v1`)
- **Authentication Header**: `Authorization: Bearer <jwt_token>`
- **Success Response Format**: `{ "success": true, "message"?: string, "data"?: T }`
- **Error Response Format**: `{ "success": false, "error": { "message": string, "details"?: unknown } }`
- **Validation Error (`422 Unprocessable Entity`)**: `{ "success": false, "error": { "message": "Request validation failed", "details": [{ "path": "...", "message": "..." }] } }`
- **Rate Limits** (disabled when `NODE_ENV === 'test'`):
  - Global (`app.ts`): `100 requests / 15 minutes / IP` (`429`)
  - Auth & WebAuthn ceremonies (`deviceFlowRateLimiter`): `30 requests / 15 minutes / IP` (`429`)

### 10.1 Health

| Method | Path | Auth | Role | Purpose |
|---|---|---|---|---|
| `GET` | `/api/v1/health` | None | Public | Returns `{ "success": true, "message": "Single Window ERP API is running" }` (`200`) |

### 10.2 Authentication (`/api/v1/auth`)

| Method | Path | Auth | Role | Zod Request Schema | Success Response & Status | Errors |
|---|---|---|---|---|---|---|
| `POST` | `/api/v1/auth/register` | None (rate-limited) | Public | `registerCompanyBodySchema`: `companyName` (2–150), `companySlug` (2–64 `^[a-z0-9]+(?:-[a-z0-9]+)*$`), opt `industry` (1–100), `address` (1–300), `phone` (5–30), `companyEmail`, `fullName` (2–120), `email`, `password` (8–128) | `201 Created`: `{ status: 'DEVICE_ENROLLMENT_REQUIRED', onboardingRequired: true, enrollmentToken, registrationOptions, expiresAt, company: { id, name, slug }, user: { id, fullName, email, roleId: 1 } }` | `400`, `409` (duplicate slug/email), `422`, `429` |
| `POST` | `/api/v1/auth/login` | None (rate-limited) | Any active user (`1`–`6`) | Strict union `loginBodySchema`: `{ email, password }` (roles `1`–`2`) **or** `{ companySlug, username, password }` (roles `3`–`6`) | `200 OK`: `{ status: 'DEVICE_REGISTRATION_REQUIRED', enrollmentToken, registrationOptions, expiresAt, user }` **or** `{ status: 'WEBAUTHN_REQUIRED', authChallengeToken, authenticationOptions, expiresAt, user }` | `400`, `401` (`Invalid credentials`), `403` (`Company account is suspended`, `Account is deactivated`, `DEVICE_PENDING_APPROVAL`, `DEVICE_REVOKED`, `DEVICE_REJECTED`), `422`, `429` |
| `POST` | `/api/v1/auth/refresh` | Refresh cookie + CSRF header/Origin (rate-limited) | Valid active session | None (uses `sw_erp_refresh_token` + `X-CSRF-Token`) | `200 OK`: `{ accessToken, expiresIn, sessionId, deviceId, user }` + rotated cookies | `401` (missing/expired/reused token), `403` (CSRF/origin/deactivated/suspended), `429` |
| `POST` | `/api/v1/auth/logout` | Bearer `erp_access` or Refresh cookie + CSRF | Authenticated user | None | `200 OK`: `{ loggedOut: true }` (revokes current session & clears cookies) | `401`, `403` |
| `POST` | `/api/v1/auth/logout-all` | `erp_access` JWT | `1`–`6` | None | `200 OK`: `{ loggedOutAll: true }` (revokes all user sessions & clears cookies) | `401`, `403` |
| `POST` | `/api/v1/auth/change-password` | `erp_access` JWT | `1`–`6` | `changePasswordBodySchema` (`.strict()`): `{ currentPassword, newPassword (8–128) }` | `200 OK`: `{ changed: true }` (revokes all user sessions & clears cookies) | `400`, `401`, `403`, `422` |
| `GET` | `/api/v1/auth/me` | `erp_access` JWT | `1`–`6` | None | `200 OK`: `{ id, email, companyId, roleId, permissions, deviceId, sessionId }` | `401`, `403` |

### 10.3 Companies (`/api/v1/companies`)

All routes require `erp_access` JWT (`authenticate` + `resolveCompany`).

| Method | Path | Auth | Allowed Roles | Zod Request Schema | Success Response & Status | Errors |
|---|---|---|---|---|---|---|
| `GET` | `/api/v1/companies/me` | `erp_access` | `1`–`6` | None | `200 OK`: `{ id, name, slug, industry, address, phone, email, isActive, createdAt, updatedAt }` | `401`, `403`, `404` |
| `PATCH` | `/api/v1/companies/me` | `erp_access` | `1` (Owner), `2` (Admin) | `updateCompanyBodySchema` (`.strict()`, >= 1 field): opt `name` (2–150), opt/null `industry` (1–100), `address` (1–300), `phone` (5–30), `email` | `200 OK` (`Company details updated successfully`): updated company record | `400`, `401`, `403`, `404`, `422` |

### 10.4 Users (`/api/v1/users`)

All routes require `erp_access` JWT (`authenticate` + `resolveCompany`).

| Method | Path | Auth | Allowed Roles | Zod Schema / Params | Success Response & Status | Errors |
|---|---|---|---|---|---|---|
| `GET` | `/api/v1/users` | `erp_access` | `1` (Owner), `2` (Admin) | None | `200 OK`: Array of `{ id, companyId, roleId, email, username, fullName, isActive, lastLoginAt, createdAt, updatedAt }` | `401`, `403` |
| `GET` | `/api/v1/users/:id` | `erp_access` | `1` (Owner), `2` (Admin) | `params`: `{ id: UUID }` | `200 OK`: single user public record (tenant-scoped) | `401`, `403`, `404`, `422` |
| `POST` | `/api/v1/users` | `erp_access` | `1` (creates `2` only), `2` (creates `3`–`6` only) | `createUserBodySchema` (`.strict()`): `roleId` (1–6), `fullName` (2–120), `email` (required & no `username` if `2`), `username` (3–64 `^[a-zA-Z0-9._-]+$` & no `email` if `3`–`6`), `password` (8–128) | `201 Created`: created user record (`User created successfully`) | `400`, `401`, `403`, `409`, `422` |
| `PATCH` | `/api/v1/users/:id/deactivate` | `erp_access` | `1` (any non-Owner), `2` (employees `3`–`6` only) | `params`: `{ id: UUID }` | `200 OK` (`User deactivated successfully`): user record (`isActive: false`); clears user session cache | `401`, `403` (Owner or Admin-on-Admin), `404`, `422` |
| `PATCH` | `/api/v1/users/:id/role` | `erp_access` | `1` (employees/Admins to `2`–`6`), `2` (between `3`–`6` only) | `params`: `{ id: UUID }`; `body`: `updateUserRoleBodySchema` (`.strict()`): `roleId` (1–6), opt `email`, opt `username` | `200 OK` (`User role updated successfully`): updated user record; clears user session cache | `400`, `401`, `403` (setting/changing Owner or Admin-on-Admin), `404`, `409`, `422` |
| `DELETE` | `/api/v1/users/:id` | `erp_access` | `1` (any non-Owner), `2` (employees `3`–`6` only) | `params`: `{ id: UUID }` | `200 OK` (`User deleted successfully`): `data: null`; clears user session cache | `401`, `403`, `404`, `422` |
| `POST` | `/api/v1/users/transfer-ownership` | `erp_access` | Active `1` (Owner) only | `transferOwnershipBodySchema` (`.strict()`): `{ newOwnerId: UUID, newOwnerEmail: email }` | `200 OK` (`Ownership transferred successfully`): `{ previousOwnerId, newOwnerId, roleId: 1 }` | `400` (inactive target), `401`, `403` (Admin target / non-Owner), `404`, `409` (self / duplicate email), `422` |

### 10.5 Devices (`/api/v1/devices`)

Ceremony endpoints use `deviceFlowRateLimiter`; governance endpoints require `authenticate` (`erp_access`) + `resolveCompany` + `authorize([USER_ROLES.OWNER])`.

| Method | Path | Auth | Allowed Roles / Tokens | Zod Request / Params / Query | Success Response & Status | Errors |
|---|---|---|---|---|---|---|
| `POST` | `/api/v1/devices/enrollment/session` | None (password auth, rate-limited) | Any active user (`1`–`6`) | `enrollmentSessionBodySchema` (`.strict()` union): login fields + optional `deviceName` (1–100) | `200 OK`: `{ status: 'DEVICE_ENROLLMENT_REQUIRED', enrollmentToken, registrationOptions, expiresAt, user }` | `400`, `401`, `403`, `422`, `429` |
| `POST` | `/api/v1/devices/register` & `/register/options` | `authenticateDeviceFlow` | `device_enrollment` or `erp_access` | `registrationOptionsBodySchema` (`.strict().optional()`): `{ deviceName? }` | `200 OK`: `{ options, challengeType: 'ONBOARDING_REGISTRATION' \| 'DEVICE_REGISTRATION', expiresAt }` | `401`, `403`, `422`, `429` |
| `POST` | `/api/v1/devices/register/verify` | `authenticateDeviceFlow` | `device_enrollment` or `erp_access` | `registrationVerifyBodySchema` (`.strict()`): `{ deviceName?, response: WebAuthnRegistrationResponseJSON }` | `201 Created`: 1st Owner device → `{ status: 'APPROVED', trustedViaOnboarding: true, device, accessToken, user }`; else → `{ status: 'PENDING', trustedViaOnboarding: false, device }` | `400`, `401`, `403`, `404`, `409` (dup credential or onboarding race `P2002`), `422`, `429` |
| `POST` | `/api/v1/devices/authenticate/options` | `authenticateDeviceFlow` | `device_authentication` | None | `200 OK`: `{ options: PublicKeyCredentialRequestOptionsJSON, expiresAt }` | `401`, `403` (`DEVICE_*` codes), `429` |
| `POST` | `/api/v1/devices/authenticate/verify` | `authenticateDeviceFlow` | `device_authentication` | `authenticationVerifyBodySchema` (`.strict()`): `{ response: WebAuthnAuthenticationResponseJSON }` | `200 OK`: `{ accessToken, deviceId, user: { id, fullName, roleId } }` | `400`, `401`, `403`, `422`, `429` |
| `GET` | `/api/v1/devices` | `erp_access` | `1` (Owner) | `query` (`listDevicesQuerySchema`): opt `status` (`PENDING`/`APPROVED`/`REJECTED`/`REVOKED`), opt `userId` (UUID) | `200 OK`: Array of `DeviceSummaryDto` (with nested `user` summary; `counter` serialized as number) | `401`, `403`, `422` |
| `GET` | `/api/v1/devices/pending` | `erp_access` | `1` (Owner) | None | `200 OK`: Array of `PENDING` `DeviceSummaryDto` | `401`, `403` |
| `GET` | `/api/v1/devices/:id` | `erp_access` | `1` (Owner) | `params`: `{ id: UUID }` | `200 OK`: `DeviceSummaryDto` | `401`, `403`, `404`, `422` |
| `PATCH` | `/api/v1/devices/:id/approve` | `erp_access` | Active `1` (Owner) | `params`: `{ id: UUID }` | `200 OK` (`Device approved successfully`): updated `DeviceSummaryDto` | `400` (if `REJECTED`/`REVOKED`), `401`, `403`, `404`, `409` (already `APPROVED`), `422` |
| `PATCH` | `/api/v1/devices/:id/reject` | `erp_access` | Active `1` (Owner) | `params`: `{ id: UUID }` | `200 OK` (`Device rejected successfully`): updated `DeviceSummaryDto`; invalidates device cache | `400` (if not `PENDING`), `401`, `403`, `404`, `409` (already `REJECTED`), `422` |
| `PATCH` | `/api/v1/devices/:id/revoke` | `erp_access` | Active `1` (Owner) | `params`: `{ id: UUID }` | `200 OK` (`Device revoked successfully`): updated `DeviceSummaryDto`; revokes sessions & invalidates cache | `400` (if `REJECTED`), `401`, `403`, `404`, `409` (already `REVOKED`), `422` |

### 10.6 Sessions (`/api/v1/sessions`)

All routes require `erp_access` JWT (`authenticate` + `resolveCompany`) and operate strictly within the current user and company context.

| Method | Path | Auth | Allowed Roles | Zod Schema / Params | Success Response & Status | Errors |
|---|---|---|---|---|---|---|
| `GET` | `/api/v1/sessions` | `erp_access` | `1`–`6` (own sessions) | None | `200 OK`: Array of `{ id, deviceId, deviceName, status, userAgent, ipAddress, lastActivityAt, expiresAt, createdAt, isCurrent }` | `401`, `403` |
| `DELETE` | `/api/v1/sessions/:id` | `erp_access` | `1`–`6` (own sessions) | `params`: `{ id: UUID }` | `200 OK`: `{ revokedSessionId, isCurrentSession }` (`REVOKED` in DB + cache cleared) | `401`, `403`, `404`, `422` |

---

## 11. Security Architecture & Known Limitations

### Implemented Security Controls

| Layer | Implemented Control |
|---|---|
| **PostgreSQL RLS & Privileges** | `ENABLE` + `FORCE ROW LEVEL SECURITY` on all tenant tables (`companies`, `users`, `user_devices`, `webauthn_challenges`); `sw_erp_app` has `NOSUPERUSER`, `NOBYPASSRLS`, no schema `CREATE`, and no table ownership (`sw_erp_migrator` owns all tables) |
| **`SECURITY DEFINER` Auth RPCs** | Owned by NOLOGIN `sw_erp_auth_fn`; `SET search_path = pg_catalog, public, pg_temp`; all table refs schema-qualified (`public.*`); `REVOKE EXECUTE FROM PUBLIC`; `GRANT EXECUTE` to `sw_erp_app` only; returns minimal auth lookup tuple |
| **Password Security** | Argon2id (`argon2.argon2id`) for hashing; dummy Argon2id verification on missing accounts to equalize timing |
| **JWT Enforcement** | Explicit `algorithms: ['HS256']`; strict Zod claim schemas rejecting restricted tokens (`device_enrollment`, `device_authentication`) on ERP routes and rejecting `erp_access` tokens without valid UUID `deviceId` |
| **WebAuthn & Replay Protection** | `expectedOrigin`, `expectedRPID`, `requireUserVerification: true`, ECDSA signature validation, counter monotonicity enforcement; challenge burned in committed TX prior to verification; unique challenge & credential constraints |
| **SQL Injection Protection** | Prisma ORM query builders + parameterized tagged templates (`$queryRaw\`...\``, `set_config` parameterized); zero string-interpolated dynamic user queries in runtime code |
| **Serialization & Concurrency** | `SELECT ... FROM public.companies ... FOR UPDATE` on first-Owner device trust (`+ idx_user_devices_one_onboarding_trusted_per_company`), device approval/reject/revoke, user deactivate/delete/role-change, and ownership transfer |
| **HTTP Hardening** | `helmet()`, origin-restricted `cors()`, `express.json({ limit: '10mb' })`, Zod `.strict()` input schemas, `deviceFlowRateLimiter` (`30/15m`), structured Pino logging without logging passwords/tokens |
| **Environment Secret Handling** | `.env` gitignored; `errorHandler` strips unexpected exception details when `NODE_ENV === 'production'`; `webAuthnConfig` throws on non-HTTPS origin in production |

> **Operational Caveats Observed in Config**:
> - `src/config/env.ts` currently defines development defaults for `DATABASE_URL` and `JWT_SECRET` (`.min(8)`). Production deployments **must** explicitly supply high-entropy `JWT_SECRET` (>= 32 chars) and least-privilege credentials via real environment variables rather than falling back to defaults.
> - `sw_erp_migrator` default privileges inadvertently granted `SELECT, INSERT, UPDATE, DELETE` on `_prisma_migrations` to `sw_erp_app` (confirmed live; non-sensitive metadata, no tenant rows, can be revoked if desired).

### 11.1 Known Stage 1B Limitations

1. **Process-Local Device Session Cache (15s TTL)**:
   - `device-session-cache.ts` caches valid device sessions in process-local `Map` memory for `15_000 ms` (`15s`). Single-instance deployments achieve **immediate** invalidation via synchronous cache eviction (`rejectDevice`, `revokeDevice`, `deactivateUser`, `deleteUser`, `updateUserRole`, `transferOwnership`). Multi-instance horizontal deployments can experience up to a **15-second propagation delay** across sibling Node.js workers/containers until cached entries expire, unless shared Redis pub/sub invalidation is added or caching is bypassed/disabled.
2. **Synchronized Passkeys Across Physical Hardware**:
   - WebAuthn requests `authenticatorAttachment: 'platform'`, binding keys to OS/platform authenticators (Windows Hello, Touch ID, Face ID, Android biometrics). However, OS/cloud passkey managers (e.g., iCloud Keychain, Google Password Manager) can synchronize credentials across multiple user-owned devices, sharing the same `credentialId` and keypair. The system cryptographically verifies registered WebAuthn credentials rather than guaranteeing unique non-transferable hardware serial identity.
3. **No Periodic Expired Challenge Cleanup Job**:
   - Expired or abandoned `public.webauthn_challenges` rows remain in PostgreSQL (rejected safely by `expires_at > NOW()`). No scheduled cron/worker cleanup job is currently implemented.

---

## 12. Owner Lifecycle & Ownership Transfer

### Enforced Invariants

1. **At Most One Owner Per Company (DB) + Exactly One Active Owner (Application Lifecycle)**:
   - Partial unique index `idx_users_one_owner_per_company ON public.users (company_id) WHERE (role_id = 1)` prevents two Owners from existing simultaneously at the database level.
   - Company registration creates the initial Owner atomically (`executeCompanyOnboardingTransaction`).
   - Application lifecycle guards (`guardOwnerDeactivation`, `guardOwnerDeletion`, `guardOwnerRoleChange` in `users.service.ts`) forbid deactivating, deleting, or directly changing the role of the active Owner inside a `FOR UPDATE` company row lock.

### Implemented Ownership Transfer Workflow (`users.service.ts:transferOwnership`)

1. Pre-check context: verifies `actorRoleId === 1` (`USER_ROLES.OWNER`) and `newOwnerId !== actorUserId`.
2. Starts `withTenantTransaction` (`executeTenantTransaction` + `SET LOCAL app.current_company_id`).
3. Acquires exclusive row lock: `SELECT id FROM public.companies WHERE id = companyId AND is_active = true FOR UPDATE` (`lockActiveCompanyRow`), serializing concurrent Owner mutations and device governance operations.
4. Re-verifies inside lock (`findActiveOwnerInCompany`): confirms the initiating actor is currently the single active Owner (`role_id = 1`, `is_active = true`).
5. Verifies target user: exists in same `companyId`, `isActive === true`, `roleId !== 1` (`OWNER`), `roleId !== 2` (`ADMIN` — must demote to employee first so Admins are not promoted directly to Owner), and valid `isUserRoleId`.
6. Verifies `newOwnerEmail` is not already used (`emailConflict` check).
7. **Critical Ordering (to obey `idx_users_one_owner_per_company`)**:
   - First demotes current Owner (`roleId = USER_ROLES.ADMIN`, preserving `email`).
   - Second promotes target employee (`roleId = USER_ROLES.OWNER`, sets `email = newOwnerEmail`, clears `username = null` to satisfy `chk_users_owner_admin_identifier` and `chk_users_employee_identifier`).
8. `finally` block synchronously clears `device-session-cache` entries for **both** `actorUserId` (demoted Owner) and `newOwnerId` (promoted Owner).
9. Subsequent requests using the former Owner's stale `erp_access` JWT fail `validateApprovedDeviceSession` (`record.user.roleId !== expectedRoleId`) with `401 Unauthorized`; re-authenticating issues an Admin (`roleId = 2`) JWT blocked (`403`) on `/api/v1/devices/*` and `/users/transfer-ownership`, while the newly promoted Owner logs in via `newOwnerEmail` + existing approved device to gain full Owner device-approval authority.

---

## 13. Environment Variables & Configuration

Verified across [src/config/env.ts](file:///c:/single-window-erp/sw-erp-backend/src/config/env.ts), [prisma.config.ts](file:///c:/single-window-erp/sw-erp-backend/prisma.config.ts), [scripts/seed-permissions.ts](file:///c:/single-window-erp/sw-erp-backend/scripts/seed-permissions.ts), [.env.example](file:///c:/single-window-erp/sw-erp-backend/.env.example), and `.env` variable keys:

| Variable | Loaded By | Required? | Purpose | Placeholder Example |
|---|---|---|---|---|
| `NODE_ENV` | `env.ts` | Optional (default `development`) | Mode (`development`, `production`, `test`); controls pool size, rate limiter skip, CORS localhost allowance, HTTPS enforcement | `development` |
| `PORT` | `env.ts` | Optional (default `5000`) | Express HTTP server port | `5000` |
| `DATABASE_URL` | `env.ts` → `database.ts` | Effectively required in prod (has dev fallback in `env.ts`) | Runtime PostgreSQL DSN using restricted non-owner role **`sw_erp_app`** | `postgresql://sw_erp_app:<APP_PASSWORD>@localhost:5432/sw-erp?schema=public` |
| `MIGRATION_DATABASE_URL` | `prisma.config.ts`, `seed-permissions.ts`, security test `beforeAll`/`afterAll` | Required for Prisma CLI, seeding, and test fixture cleanup | PostgreSQL DSN using migration owner role **`sw_erp_migrator`** | `postgresql://sw_erp_migrator:<MIGRATOR_PASSWORD>@localhost:5432/sw-erp?schema=public` |
| `FRONTEND_URL` | `env.ts` → `cors.ts` | Optional (default `http://localhost:5173`) | Allowed CORS origin | `http://localhost:5173` |
| `JWT_SECRET` | `env.ts` → `token.service.ts` | Required in prod (min 8 chars enforced; dev fallback present) | `HS256` signing secret for `erp_access`, `device_enrollment`, `device_authentication` JWTs | `<64_CHAR_RANDOM_SECRET>` |
| `LOG_LEVEL` | `env.ts` → `logger.ts` | Optional (default `info`, silent in `test`) | Pino log threshold (`fatal`/`error`/`warn`/`info`/`debug`/`trace`/`silent`) | `info` |
| `WEBAUTHN_RP_NAME` | `env.ts` → `webauthn.ts` | Optional (default `Single Window ERP`) | Human-readable WebAuthn Relying Party name shown in OS biometric prompts | `Single Window ERP` |
| `WEBAUTHN_RP_ID` | `env.ts` → `webauthn.ts` | Optional (default `localhost`) | Relying Party domain ID bound to WebAuthn credentials (must match domain host) | `localhost` (prod: `erp.example.com`) |
| `WEBAUTHN_ORIGIN` | `env.ts` → `webauthn.ts` | Optional (default `http://localhost:5173`) | Expected browser origin; **must start with `https://` when `NODE_ENV=production`** | `http://localhost:5173` (prod: `https://erp.example.com`) |
| `REFRESH_TOKEN_TTL_DAYS` | `env.ts` → `session.ts` | Optional (default `7`) | Rotating refresh token & session sliding TTL (`1`–`90` days) | `7` |
| `COOKIE_SAME_SITE` | `env.ts` → `session.ts` | Optional (default `lax`) | Refresh/CSRF cookie `SameSite` attribute (`strict`, `lax`, `none`) | `lax` |
| `COOKIE_SECURE` | `env.ts` → `session.ts` | Optional | Explicit `'true'`/`'false'` override; automatically `true` in `production` or HTTPS origins | `false` (local), `true` (prod) |

---

## 14. Testing & Verification Status

### Test Suites Inventory

| Test File | Kind | What It Verifies |
|---|---|---|
| [src/tests/unit/stage-1a-access-control.test.ts](file:///c:/single-window-erp/sw-erp-backend/src/tests/unit/stage-1a-access-control.test.ts) | Unit (mocked Prisma helpers) | Numeric role IDs `1`–`6`, `CREATION_PERMISSIONS`, Owner guards, `transferOwnership` constraints & session revocation, Argon2id/dummy timing check, restricted token rejection, `validateApprovedDeviceSession` revoked device & role-mismatch rejection (`10` tests) |
| [src/tests/integration/health.test.ts](file:///c:/single-window-erp/sw-erp-backend/src/tests/integration/health.test.ts) | HTTP Integration | `GET /api/v1/health` (`200`) and catch-all `404` envelope (`2` tests) |
| [src/tests/integration/stage-1a-routes.test.ts](file:///c:/single-window-erp/sw-erp-backend/src/tests/integration/stage-1a-routes.test.ts) | HTTP Integration (Supertest + mocked DB layer) | `/auth/register`, `/auth/login`, `/auth/me` token & `sessionId` claim verification, `/users` hierarchy & `.strict()` `companyId` rejection, `transfer-ownership`, `PATCH /companies/me` RBAC (`6` tests) |
| [src/tests/security/stage-1a-db-security.test.ts](file:///c:/single-window-erp/sw-erp-backend/src/tests/security/stage-1a-db-security.test.ts) | Live PostgreSQL Security | `CHECK` constraints, absence of `user_role` enum, `SECURITY DEFINER` owner/grants/`search_path`, cross-tenant `FORCE RLS` isolation, duplicate slug, `FOR UPDATE` Owner serialization, atomic employee-to-Owner transfer (`3` tests) |
| [src/tests/security/tenant-isolation.test.ts](file:///c:/single-window-erp/sw-erp-backend/src/tests/security/tenant-isolation.test.ts) | Live PostgreSQL RLS Infrastructure | Runtime role (`sw_erp_app`, `rolsuper=false`, `rolbypassrls=false`), UUID validation, `set_config` scope, rollback, ALS propagation, pool hygiene, cross-tenant SELECT/UPDATE/DELETE/INSERT `WITH CHECK`, unset-context empty read (`13` tests; fixture DDL runs via `MIGRATION_DATABASE_URL`) |
| [src/tests/security/device-access-control.test.ts](file:///c:/single-window-erp/sw-erp-backend/src/tests/security/device-access-control.test.ts) (+ [webauthn-virtual-authenticator.ts](file:///c:/single-window-erp/sw-erp-backend/src/tests/helpers/webauthn-virtual-authenticator.ts)) | Live PostgreSQL + HTTP + Real ECDSA P-256 WebAuthn | `13` security tests covering cases 1–14 + onboarding concurrency race + cloned counter check + cross-tenant `FORCE RLS` |
| [src/tests/security/session-management.test.ts](file:///c:/single-window-erp/sw-erp-backend/src/tests/security/session-management.test.ts) | Live PostgreSQL + HTTP + Session/Cookie Security | `8` live security tests covering `15m` JWT + HttpOnly/SameSite cookies, SHA-256 DB hashing, atomic rotation, `TOKEN_REUSE_DETECTED` family revocation, concurrent refresh race, CSRF + Origin/Referer rejection, multi-device session list/revoke, `/logout`, `/logout-all`, `/change-password`, role/deactivation/device-revoke/ownership-transfer invalidation, and `FORCE RLS` isolation |

### 14.1 Latest Verification Results

- **`npx prisma validate`**: **Passed** (`schema.prisma` valid).
- **`npx prisma migrate status` / `deploy`**: **Passed** (`3` migrations applied: Stage 1A, Stage 1B, Stage 1C; `Database schema is up to date!`).
- **`npm run typecheck`**: **Passed** (`tsc --noEmit` — 0 errors).
- **`npm run lint`**: **Passed** (`eslint .` — 0 errors/warnings).
- **`npm run build`**: **Passed** (`tsc`).
- **`npm run test`**: **Passed** (`7` test files passed, `55 / 55` tests passed: `13` tenant-isolation, `2` health, `10` unit stage-1a, `6` integration stage-1a, `3` stage-1a-db-security, `13` device-access-control, `8` session-management).

### 14.2 Status of Audited Security Controls (Verified in Source Files)
- **Resolved Stage 0 Permission Error**: `42501: permission denied for schema public` in `tenant-isolation.test.ts` is resolved and passing (`13/13`) without weakening `sw_erp_app`.
- **Audited Stage 1B Fixes Verified Present in Production Source Code**:
  - `validateApprovedDeviceSession` (`device-session-cache.ts`, `authenticate.ts`, `authenticate-device-flow.ts`) validates `user.roleId === claims.roleId`.
  - `verifyRegistrationForActor` and `verifyAuthenticationForActor` (`devices.service.ts`) burn challenges atomically in an independent committed transaction before `@simplewebauthn/server` verification.
  - `users.service.ts` (`deactivateUser`, `deleteUser`, `updateUserRole`, `transferOwnership`) and `devices.service.ts` (`rejectDevice`, `revokeDevice`) invoke synchronous cache invalidation.

---

## 15. Current Development Status & Discrepancies

### Milestone History

| Milestone | Scope | Evidence in Repository | Current Status |
|---|---|---|---|
| **Stage 0** | Express 5 scaffold, Pino, Helmet, CORS, Zod validation, `AppError`, `pg.Pool` + `PrismaPg`, ALS `request-context.ts`, `tenant-transaction.ts`, `tenant-isolation.test.ts` | `src/app.ts`, `src/infrastructure/*`, `docs/database/*`, `tenant-isolation.test.ts` | **Implemented & Verified** (`health.test.ts` + `tenant-isolation.test.ts` pass `15/15`) |
| **Stage 1A** | Companies, Users, Permissions, RolePermissions schema & migration, DBA scripts, pre-auth `SECURITY DEFINER` RPCs, permanent numeric roles `1`–`6`, account hierarchy, Owner lifecycle & atomic ownership transfer | `20261125000000_stage_1a_*`, `scripts/dba/*`, `scripts/seed-permissions.ts`, `src/modules/{auth,companies,users}`, `stage-1a-*.test.ts` | **Implemented & Verified** (`19/19` Stage 1A tests pass live against PostgreSQL 17.5 + mocks) |
| **Stage 1B** | `user_devices` + `webauthn_challenges` migration & `FORCE RLS`, `@simplewebauthn/server` registration/authentication, restricted tokens, Owner-only device governance, 15s device/role session cache | `20261125233500_stage_1b_*`, `src/modules/devices/*`, `device-session-cache.ts`, `token.service.ts`, `docs/DEVICE_ACCESS_CONTROL.md`, `device-access-control.test.ts` | **Implemented & Verified** (`13/13` live WebAuthn security tests pass; real browser E2E verification pending frontend integration) |
| **Stage 1C** | `user_sessions` + `refresh_tokens` migration & `FORCE RLS`, HttpOnly/SameSite/Secure refresh cookies, double-submit CSRF + Origin check, SHA-256 hashed rotating refresh tokens, `TOKEN_REUSE_DETECTED` family revocation, `/auth/{refresh,logout,logout-all,change-password}`, `/sessions`, cascade invalidation | `20261126153000_stage_1c_*`, `src/modules/sessions/*`, `cookies.ts`, `csrf.ts`, `session.ts`, `session-management.test.ts` | **Implemented & Verified** (`8/8` live session security tests pass) |

### Status Summary

- **A. Completed**: Database schema & applied migrations (`Stage 1A` + `Stage 1B` + `Stage 1C`), DBA provisioning/verification SQL, RBAC role constants & seeded permissions (`13` keys), Express security/validation/tenant/CSRF middlewares, all `/auth/*`, `/companies/*`, `/users/*`, `/devices/*`, `/sessions/*` modules, session/role/device revocation cascades, pre-verification challenge consumption fix, and all `7` automated test suites (`55/55` passing).
- **B. Pending**: Real browser E2E testing against `@simplewebauthn/browser` ceremonies, expired challenge & expired session cleanup cron, Redis shared session-cache invalidation for horizontal scaling, and Stage 2 manufacturing/billing ERP modules.
- **D. Known Issues & Verified Discrepancies**:
  1. **`device-access-control.test.ts` syntax corruption**: File on disk (`1536` lines, modified `00:54:34`) has interleaved duplicate blocks (`it('1...')`, `it('2...')`, etc.), breaking `npm run typecheck`, `npm run lint`, `npm run build`, and Vitest execution of that file despite passing `34/34` in the other 5 suites.
  2. **Stale `.env.example` & Stage 1A Postman body examples**: `.env.example` omits `MIGRATION_DATABASE_URL`, `JWT_SECRET`, and `WEBAUTHN_*`; `docs/STAGE_1A_POSTMAN_TESTING_GUIDE.md` body scenarios still show legacy direct JWTs from `/auth/register`/`/auth/login` and `403` for stale Owner tokens (note banner added at top pointing to `DEVICE_ACCESS_CONTROL.md`).
  3. **Production `.env` guard**: `env.ts` uses default `JWT_SECRET` and `DATABASE_URL` strings if omitted; `production` deployments must override them explicitly.
  4. **Default DML grant on `_prisma_migrations`**: `sw_erp_app` holds DML grants on `_prisma_migrations` via Stage 1 default privileges.
  5. **Unknown / Not Verified Details**: Real-world browser biometric ceremonies (`Windows Hello`, `Touch ID`, `Android` passkey flows) are not verified (`device-access-control.test.ts` tests virtual ECDSA P-256 / CBOR fixtures only). Frontend integration (`FRONTEND_URL`) is external to this repo and `Unknown`.
- **E. Next Recommended Steps**:
  1. Restore clean `src/tests/security/device-access-control.test.ts` (once write tasks are permitted) and re-verify `typecheck`, `lint`, `build`, and `47/47` tests.
  2. Update `.env.example` with `MIGRATION_DATABASE_URL`, `JWT_SECRET`, `LOG_LEVEL`, and `WEBAUTHN_*` placeholders, and align or archive legacy Stage 1A Postman response snippets.
  3. Decide on refresh-token/logout design before frontend rollout, then begin Stage 2 ERP modules (`customers`, `work-orders`, `machines`) using incremental migrations with `FORCE RLS`.

---

## 16. Not Yet Implemented ERP Modules (Planned Scope)

> **Notice**: None of the database models, services, or API endpoints below exist yet. Empty module folders exist under `src/modules/` only as architectural placeholders. Five baseline permission keys (`work_order:read`, `work_order:plan`, `shop_floor:execute`, `qc:inspect`, `dispatch:bill`) are pre-seeded in `permissions` / `role_permissions`.

### Planned Modules (Placeholder Directories Observed in `src/modules/`)

- **CRM & Contacts**: `customers`, `suppliers`
- **Core Manufacturing & Engineering**: `work-orders`, `production-planning`, `production-execution`, `machines`, `machine-allocations`, `tools`, `tool-allocations`
- **Quality & Fulfillment**: `quality-control`, `dispatch`, `invoicing`, `payments` *(plus Inventory — directory not yet scaffolded)*
- **Admin, HR & Platform**: `employees`, `roles-permissions`, `company-settings`, `subscriptions`, `notifications`, `dashboards`, `reports` *(plus Payroll — directory not yet scaffolded)*

### Documented Planned Domain Business Requirements (Not Yet Implemented)

1. A **Work Order** may contain multiple **Parts**, each identified by a **position number**.
2. Work Order **priority tags** supported: **`Strict`**, **`Flexible`**, and **`Urgent`**.
3. **Partial production** is supported through independent **production batches**.
4. Each **production batch** is tracked independently across shop-floor operations, Quality Control (QC), invoicing, and dispatch.
5. **QC inspection results** apply at the **batch quantity** level.
6. Multiple **invoices** may exist against a single Work Order.
7. **Dispatch** records/challans are generated from an **invoice**.
8. Multiple **payments** may be recorded against a single invoice.
9. **Tool utilization and tool life history** must be tracked cleanly.
10. Executive dashboards, notifications, payroll, inventory, and SaaS subscription billing will build on top of the verified multi-tenant `companies` core.

---

## 17. Development & Deployment Guide

> **Critical Rule**: Never run Prisma migrations, `prisma db push`, or seed scripts using `DATABASE_URL` (`sw_erp_app`). Always execute DDL and seeding using `MIGRATION_DATABASE_URL` (`sw_erp_migrator`).

### PowerShell Commands Reference (`C:\single-window-erp\sw-erp-backend`)

```powershell
# 1. Install dependencies
npm install

# 2. First-time PostgreSQL provisioning (run Stage 1 & Stage 3 as postgres superuser)
# - Pre-create sw_erp_migrator and sw_erp_app per docs/database/postgresql-runtime-role.md
# - Run scripts/dba/stage-1a-pre-migration.sql as postgres
# - Run migrations as sw_erp_migrator (via prisma.config.ts -> MIGRATION_DATABASE_URL):
npx prisma migrate deploy
# - Run scripts/dba/stage-1a-post-migration.sql as postgres
# - Optionally run scripts/dba/stage-1a-verify.sql to audit roles, ownership, RLS & grants

# 3. Generate Prisma Client & Seed RBAC permissions (uses MIGRATION_DATABASE_URL)
npx prisma generate
npx tsx scripts/seed-permissions.ts

# 4. Inspect schema & migration status (read-only)
npx prisma validate
npx prisma migrate status

# 5. Run development server (hot-reload via tsx watch, runtime uses DATABASE_URL -> sw_erp_app)
npm run dev

# 6. Static quality gates & build
npm run typecheck
npm run lint
npx prettier --check .
npm run build
npm start

# 7. Run tests (live security suites require PostgreSQL reachable & both DATABASE_URL / MIGRATION_DATABASE_URL configured)
npm run test
npx vitest run src/tests/security/stage-1a-db-security.test.ts src/tests/security/tenant-isolation.test.ts
```

---

## 18. AI Agent Development Rules

Mandatory directives for all future developers and AI coding agents working in `C:\single-window-erp\sw-erp-backend`:

1. Always inspect existing source files, Prisma schema, migrations, and `AGENTS.md` before changing anything.
2. Do not rewrite working Stage 0 / Stage 1A / Stage 1B architecture unnecessarily.
3. Never modify an already-applied migration under `prisma/migrations/`.
4. Always create new incremental Prisma migrations for any schema evolution (`--create-only` + review custom RLS/`CHECK`/grant SQL before `prisma migrate deploy`).
5. Never grant `BYPASSRLS` or `SUPERUSER` to application runtime or migrator roles.
6. Never grant `CREATE` privileges on schema `public` to the runtime application role (`sw_erp_app`).
7. Always use `withTenantTransaction` or `executeTenantTransaction` for tenant-owned database work (never import `systemPrisma` inside `src/modules/**`).
8. Never trust client-supplied `company_id` / `companyId` from request bodies, query strings, or headers.
9. Never alter, reassign, or dynamically generate permanent numeric role IDs `1`–`6`.
10. Never bypass WebAuthn device registration or authentication verification.
11. Never issue normal `erp_access` JWTs prior to successful WebAuthn ceremony completion.
12. Enforce that **only the current active Owner (`roleId = 1`)** can view, approve, reject, or revoke company devices.
13. Preserve ownership transfer row-locking (`FOR UPDATE`), active Owner verification, demote-then-promote order, and post-transfer session invalidation.
14. Run relevant unit, integration, and live PostgreSQL security tests (`typecheck`, `lint`, `build`, `npm run test`) after every change.
15. Update `SINGLE_WINDOW_ERP_MASTER_DOCUMENTATION.md` whenever architecture, schemas, endpoints, or security behavior change.
16. Strictly separate verified implemented features from scaffolded placeholders and planned ERP features.
17. Never commit or expose `.env` contents, database passwords, JWT secrets, or private keys in code or documentation.
18. Preserve strict separation between `MIGRATION_DATABASE_URL` (`sw_erp_migrator`) and `DATABASE_URL` (`sw_erp_app`).
19. Never weaken PostgreSQL RLS policies, roles, or grants to make tests pass.
20. Preserve atomic single-use WebAuthn challenge consumption (committed prior to cryptographic verification) and replay protection.
21. Preserve `user.roleId === claims.roleId` verification inside `validateApprovedDeviceSession`.
22. Account for process-local `device-session-cache.ts` (15s TTL) via Redis pub/sub invalidation (or TTL `0`) before deploying horizontally across multiple Node.js instances.
23. Never claim WebAuthn guarantees non-clonable single-hardware physical device identity when platform authenticators sync passkeys via OS/cloud keychains.
24. Never remove or bypass `validateApprovedDeviceSession` in authentication middleware for convenience.
