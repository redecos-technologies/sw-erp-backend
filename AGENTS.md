# SINGLE WINDOW ERP — ENGINEERING AND ARCHITECTURE RULES

## 1. Project Overview & Architecture

- **Product**: Single Window ERP — Multi-Tenant SaaS ERP for CNC Machine Shops & Mould Manufacturing.
- **Pattern**: Modular Monolith Architecture. Maintain strict boundaries between functional modules.
- **Microservices**: Do not introduce microservices or distributed systems; keep the backend cohesive, modular, and performant.
- **Separation of Concerns**:
  - Controllers must remain thin (request unpacking, response returning, error forwarding).
  - Business logic resides strictly in domain services.
  - Database access is encapsulated in repositories or organized service boundaries.
  - Shared utilities must never be duplicated across modules.

## 2. Multi-Tenant Security & Isolation

- **Tenant Context**: Multiple companies share the database. Tenant isolation is paramount and non-negotiable.
- **Untrusted Frontend Input**: Never trust `company_id` supplied in request bodies, query params, or client headers.
- **Membership Resolution**: Always resolve the tenant context from the authenticated user's verified company membership.
- **AsyncLocalStorage Context**: Propagate verified tenant context via `runWithTenantContext` and resolve via `withTenantTransaction` or `executeTenantTransaction`.
- **Database Access Boundaries**:
  - Ordinary business domain modules (`src/modules/*`) MUST NEVER import or execute queries using `systemPrisma`.
  - System-level access (`systemPrisma`) is strictly restricted to health checks, unauthenticated user lookup prior to tenant resolution, and platform-wide cron tasks.
  - All tenant operations MUST use `executeTenantTransaction` or `withTenantTransaction` which sets `app.current_company_id` with `is_local = true`.
- **Scoping**: Every tenant-owned database query and mutation MUST be scoped to the resolved `company_id`.
- **Cross-Tenant Prevention**: Validate relationships across entities to guarantee no cross-company data leakage or unauthorized access.
- **Database Defense-in-Depth**: Utilize PostgreSQL Row-Level Security (RLS) as configured in addition to application-level scoping.
- **Dedicated Runtime Role**: The application runtime must connect using a dedicated non-superuser role (`NOBYPASSRLS`) so RLS policies are strictly enforced. Table owners and superusers bypass RLS.

## 3. TypeScript & Code Standards

- **Strict Mode**: Strict TypeScript is mandatory (`strict: true`, `noImplicitAny: true`, `noUncheckedIndexedAccess: true`, `exactOptionalPropertyTypes: true`).
- **No `any`**: The TypeScript `any` type is strictly forbidden. Use properly typed interfaces, generics, or `unknown` with type narrowing.
- **Imports**: NodeNext module system with explicit `.js` extensions for relative imports.
- **Linters**: Adhere strictly to ESLint and Prettier formatting rules across all codebase files.

## 4. PostgreSQL & Prisma 7 Conventions

- **ORM**: Prisma ORM 7 with native PostgreSQL driver adapter (`@prisma/adapter-pg` and `pg.Pool`).
- **Configuration**: Use `prisma.config.ts` for database configuration and schema directory routing (`prisma/schema/`).
- **Database Changes**: Never modify existing schemas, run migrations, or alter tables without explicit human approval.
- **Destructive Commands**: Never run destructive commands (`prisma migrate reset`, `drop schema`, `truncate`) without explicit approval.
- **Transactions**: Critical multi-table operations and tenant mutations must be executed within atomic database transactions via `executeTenantTransaction`.
- **Primary Keys**: Use UUID primary keys for all application entities.

## 5. Authentication & Authorization

- **Separation**: Strictly decouple identity authentication from company authorization.
- **Passwords**: Hash passwords using Argon2id with recommended memory and iteration factors.
- **Tokens**: Use short-lived JWT access tokens and rotating refresh tokens. Never store raw refresh tokens in the database.
- **Roles & Permissions**: Roles belong to company memberships. Users cannot grant themselves elevated roles or access outside their active company context.

## 6. API Standards & Error Handling

- **Style**: RESTful APIs prefixed with `/api/v1`.
- **Validation**: Validate all incoming inputs (body, query, params) using Zod schemas before hitting service layers.
- **Centralized Errors**: Throw domain `AppError` subclasses (`BadRequestError`, `UnauthorizedError`, `ForbiddenError`, `NotFoundError`, `ConflictError`, `ValidationError`).
- **Consistent Response**: Maintain consistent JSON response envelopes (`{ success: true, data: ... }` and `{ success: false, error: ... }`).
- **Logging**: Use structured logging via Pino with ISO timestamps. Never log passwords, tokens, or sensitive tenant data.

## 7. Development Discipline & Git

- **Secrets**: Never commit `.env` files or hardcode secrets, API keys, or database credentials.
- **Quality Gates**: All features must pass `npm run typecheck`, `npm run lint`, `npm run test`, and `npm run build` prior to merging.
- **Testing**: Write unit, integration, and security/tenant-isolation tests for every module.
