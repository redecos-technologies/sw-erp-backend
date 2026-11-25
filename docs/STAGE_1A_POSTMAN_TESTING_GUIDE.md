# Single Window ERP — Stage 1A Postman API Testing Guide

> **Stage 1B Update Notice**: With the Stage 1B WebAuthn Device Access Control implementation, `POST /api/v1/auth/register` and `POST /api/v1/auth/login` no longer issue normal `erp_access` JWTs directly; they return restricted `enrollmentToken` / `authChallengeToken` payloads alongside WebAuthn options, and `GET /api/v1/auth/me` includes `deviceId`. See [DEVICE_ACCESS_CONTROL.md](file:///c:/single-window-erp/sw-erp-backend/docs/DEVICE_ACCESS_CONTROL.md) for the complete Stage 1B WebAuthn and `/api/v1/devices/*` API reference.

> **Scope**: Verified documentation of all Stage 1A APIs currently implemented in `src/app.ts`, `src/routes/index.ts`, `src/modules/auth/`, `src/modules/companies/`, and `src/modules/users/`.
> **Base URL (local development)**: `http://localhost:5000/api/v1` (controlled by `PORT` in `.env`, default `5000`).

---

## 1. Prerequisites & Environment Setup

Before sending Postman requests against the running Express server (`npm run dev` or `npm start`):

1. **Database provisioning & migration applied (in exact order)**:
   - Stage 1: [scripts/dba/stage-1a-pre-migration.sql](file:///c:/single-window-erp/sw-erp-backend/scripts/dba/stage-1a-pre-migration.sql) executed as `postgres` superuser.
   - Stage 2: `npx prisma migrate deploy` executed as `sw_erp_migrator` (`MIGRATION_DATABASE_URL`).
   - Stage 3: [scripts/dba/stage-1a-post-migration.sql](file:///c:/single-window-erp/sw-erp-backend/scripts/dba/stage-1a-post-migration.sql) executed as `postgres` superuser.
   - Permissions seed: `npx tsx scripts/seed-permissions.ts` executed as `sw_erp_migrator` so `login` / `register` populate non-empty `permissions` arrays in JWTs.
2. **Server running**: `npm run dev` (connects as `sw_erp_app` via `DATABASE_URL`).
3. **Rate limiting awareness**: Outside `NODE_ENV=test`, [rate-limiter.ts](file:///c:/single-window-erp/sw-erp-backend/src/middlewares/rate-limiter.ts) allows **100 requests per 15 minutes per IP** (`429 Too Many Requests` thereafter).

### Recommended Postman Environment Variables

| Variable | Purpose |
|---|---|
| `baseUrl` | `http://localhost:5000/api/v1` |
| `companyASlug` | `precision-cnc-a` |
| `companyAId` | Populated from Company A registration response |
| `ownerAToken` | Access token for Company A Owner (`roleId = 1`) |
| `adminAToken` | Access token for Company A Admin (`roleId = 2`) |
| `programmerAToken` | Access token for Company A Programmer / Planner (`roleId = 3`) |
| `shopFloorAToken` | Access token for Company A Shop Floor IC (`roleId = 4`) |
| `qcAToken` | Access token for Company A QC (`roleId = 5`) |
| `dispatchAToken` | Access token for Company A Dispatch / Billing (`roleId = 6`) |
| `adminAId` | UUID of created Admin A |
| `programmerAId` | UUID of created Programmer / Planner A |
| `qcAId` | UUID of created QC A |
| `ownerBToken` | Access token for Company B Owner (`roleId = 1`) |
| `companyBId` | Populated from Company B registration response |
| `employeeBId` | UUID of an employee inside Company B |

### Permanent Numeric Role Reference (`USER_ROLES`)

Defined in [roles.ts](file:///c:/single-window-erp/sw-erp-backend/src/shared/constants/roles.ts):

| `roleId` | Role Name | Login Method | Can Create |
|---:|---|---|---|
| `1` | Owner | Email + Password | Role `2` (Admin) only |
| `2` | Admin | Email + Password | Roles `3`, `4`, `5`, `6` only |
| `3` | Programmer / Planner | `companySlug` + `username` + Password | None |
| `4` | Shop Floor IC | `companySlug` + `username` + Password | None |
| `5` | QC | `companySlug` + `username` + Password | None |
| `6` | Dispatch / Billing | `companySlug` + `username` + Password | None |

---

## 2. Standard Response Envelopes & Error Format

**Success Envelope** ([utils/index.ts](file:///c:/single-window-erp/sw-erp-backend/src/shared/utils/index.ts)):
```json
{
  "success": true,
  "message": "Optional status message",
  "data": {}
}
```

**Error Envelope** ([error-handler.ts](file:///c:/single-window-erp/sw-erp-backend/src/middlewares/error-handler.ts)):
```json
{
  "success": false,
  "error": {
    "message": "Human-readable error description",
    "details": []
  }
}
```

- Zod validation failures (`validateRequest`) return **`422 Unprocessable Entity`** with `error.message = "Request validation failed"` and `error.details = [{ path, message }]`.
- JWT access tokens issued on `/auth/register` and `/auth/login` use `HS256` with a **`15m`** TTL.
- Protected endpoints validate `Authorization: Bearer <token>` in [authenticate.ts](file:///c:/single-window-erp/sw-erp-backend/src/middlewares/authenticate.ts) and bind tenant context strictly from `req.user.companyId` in [resolve-company.ts](file:///c:/single-window-erp/sw-erp-backend/src/middlewares/resolve-company.ts) (never trusting client-supplied `companyId` or `X-Company-ID`).

---

## 3. Endpoint Reference

### 3.1 Health Check

- **Method & Path**: `GET {{baseUrl}}/health`
- **Source**: [routes/index.ts](file:///c:/single-window-erp/sw-erp-backend/src/routes/index.ts)
- **Purpose**: Verify that the Express API server is running.
- **Authentication**: None (public).
- **Required Role / Permissions**: None.
- **Headers**: None required.
- **Request Body**: None.
- **Prerequisites**: Backend server running.

**Expected Success Response (`200 OK`)**:
```json
{
  "success": true,
  "message": "Single Window ERP API is running"
}
```

**Possible Error Responses**:
- `429 Too Many Requests`: Global IP rate limit exceeded (when `NODE_ENV !== 'test'`).

---

### 3.2 Register Company & Initial Owner

- **Method & Path**: `POST {{baseUrl}}/auth/register`
- **Source**: [auth.routes.ts](file:///c:/single-window-erp/sw-erp-backend/src/modules/auth/auth.routes.ts), [auth.schemas.ts](file:///c:/single-window-erp/sw-erp-backend/src/modules/auth/auth.schemas.ts), [auth.service.ts](file:///c:/single-window-erp/sw-erp-backend/src/modules/auth/auth.service.ts)
- **Purpose**: Atomically creates a new tenant company and its initial Owner (`roleId = 1`), and issues an access token.
- **Authentication**: None (public).
- **Required Role / Permissions**: None.
- **Headers**:
  - `Content-Type: application/json`
- **Prerequisites**: Stage 1A migration applied; `companySlug` and owner `email` must not already exist.

**Zod Request Body Rules (`registerCompanyBodySchema`)**:
- `companyName`: string, trimmed, 2–150 chars (**required**)
- `companySlug`: string, trimmed, lowercased, 2–64 chars, matches `/^[a-z0-9]+(?:-[a-z0-9]+)*$/` (**required**)
- `industry`: string, trimmed, 1–100 chars (*optional*)
- `address`: string, trimmed, 1–300 chars (*optional*)
- `phone`: string, trimmed, 5–30 chars (*optional*)
- `companyEmail`: valid email, trimmed, lowercased (*optional*)
- `fullName`: string, trimmed, 2–120 chars (**required**)
- `email`: valid email, trimmed, lowercased (**required**)
- `password`: string, 8–128 chars (**required**)

**Example Request Body**:
```json
{
  "companyName": "Precision CNC Works Pvt Ltd",
  "companySlug": "precision-cnc-a",
  "industry": "CNC & Mould Manufacturing",
  "address": "Plot 42, Peenya Industrial Area, Bengaluru",
  "phone": "+91-80-28391234",
  "companyEmail": "info@precisioncnc-a.com",
  "fullName": "Aswin Kumar",
  "email": "owner.a@precisioncnc-a.com",
  "password": "OwnerPass@2026"
}
```

**Expected Success Response (`201 Created`)**:
```json
{
  "success": true,
  "message": "Company registered successfully",
  "data": {
    "accessToken": "<jwt_access_token>",
    "company": {
      "id": "b6d9f1a0-7218-4f41-9c9c-2189f4e7f210",
      "name": "Precision CNC Works Pvt Ltd",
      "slug": "precision-cnc-a"
    },
    "user": {
      "id": "51d0e899-9a0b-4f7c-8e44-1f90c3b63a11",
      "fullName": "Aswin Kumar",
      "email": "owner.a@precisioncnc-a.com",
      "roleId": 1
    }
  }
}
```

**Possible Error Responses**:
- `400 Bad Request`: Malformed JSON body.
- `409 Conflict`: Duplicate `companySlug` (`"A company with this identifier already exists. Please choose a different one."`) or duplicate `email` (`"An account with this email address already exists."`).
- `422 Unprocessable Entity`: Invalid slug format, invalid email, missing required fields, or password shorter than 8 characters.

---

### 3.3 Login — Owner & Admin (Email + Password)

- **Method & Path**: `POST {{baseUrl}}/auth/login`
- **Source**: [auth.routes.ts](file:///c:/single-window-erp/sw-erp-backend/src/modules/auth/auth.routes.ts), `emailLoginBodySchema` in [auth.schemas.ts](file:///c:/single-window-erp/sw-erp-backend/src/modules/auth/auth.schemas.ts)
- **Purpose**: Authenticates an Owner (`roleId = 1`) or Admin (`roleId = 2`) using `auth_lookup_user_by_email` and returns a 15-minute access token.
- **Authentication**: None (public).
- **Required Role / Permissions**: Account must have `role_id IN (1, 2)`.
- **Headers**:
  - `Content-Type: application/json`
- **Prerequisites**: Company and Owner/Admin user exist in database.

**Zod Request Body Rules (`emailLoginBodySchema`, `.strict()`)**:
- `email`: valid email, trimmed, lowercased (**required**)
- `password`: string, 1–128 chars (**required**)
- Note: Sending extra fields (such as `companySlug` or `username`) causes `.strict()` validation to fail with `422`.

**Example Request Body**:
```json
{
  "email": "owner.a@precisioncnc-a.com",
  "password": "OwnerPass@2026"
}
```

**Expected Success Response (`200 OK`)**:
```json
{
  "success": true,
  "message": "Login successful",
  "data": {
    "accessToken": "<jwt_access_token>",
    "user": {
      "id": "51d0e899-9a0b-4f7c-8e44-1f90c3b63a11",
      "fullName": "Aswin Kumar",
      "roleId": 1
    }
  }
}
```

**Possible Error Responses**:
- `401 Unauthorized`: Unknown email, email belonging to a non-Owner/Admin user, or wrong password (`"Invalid credentials"`).
- `403 Forbidden`: Password matches, but company is suspended (`"Company account is suspended"`) or user is deactivated (`"Account is deactivated"`).
- `422 Unprocessable Entity`: Invalid email format, empty password, or extra unknown keys.

---

### 3.4 Login — Employees (Company Slug + Username + Password)

- **Method & Path**: `POST {{baseUrl}}/auth/login`
- **Source**: [auth.routes.ts](file:///c:/single-window-erp/sw-erp-backend/src/modules/auth/auth.routes.ts), `usernameLoginBodySchema` in [auth.schemas.ts](file:///c:/single-window-erp/sw-erp-backend/src/modules/auth/auth.schemas.ts)
- **Purpose**: Authenticates employee roles (`roleId` `3`, `4`, `5`, `6`) via `auth_lookup_user_by_username` and returns a 15-minute access token.
- **Authentication**: None (public).
- **Required Role / Permissions**: Account must have `role_id NOT IN (1, 2)`.
- **Headers**:
  - `Content-Type: application/json`
- **Prerequisites**: Company exists and employee account was created by an Admin (`POST /users`).

**Zod Request Body Rules (`usernameLoginBodySchema`, `.strict()`)**:
- `companySlug`: string, trimmed, lowercased, 1–64 chars (**required**)
- `username`: string, trimmed, 1–64 chars (**required**)
- `password`: string, 1–128 chars (**required**)
- Note: Sending `email` alongside `username` fails `.strict()` union validation with `422`.

**Example Request Body**:
```json
{
  "companySlug": "precision-cnc-a",
  "username": "ravi.cam",
  "password": "EmpPass@2026"
}
```

**Expected Success Response (`200 OK`)**:
```json
{
  "success": true,
  "message": "Login successful",
  "data": {
    "accessToken": "<jwt_access_token>",
    "user": {
      "id": "84f1d22c-3d44-4b2f-a319-7098ab112233",
      "fullName": "Ravi Programmer",
      "roleId": 3
    }
  }
}
```

**Possible Error Responses**:
- `401 Unauthorized`: Unknown `companySlug`, unknown `username`, Owner/Admin attempting username login, or wrong password (`"Invalid credentials"`).
- `403 Forbidden`: Password matches, but `"Company account is suspended"` or `"Account is deactivated"`.
- `422 Unprocessable Entity`: Missing fields or extra unknown keys.

---

### 3.5 Current Authenticated User Profile (`/auth/me`)

- **Method & Path**: `GET {{baseUrl}}/auth/me`
- **Source**: [auth.routes.ts](file:///c:/single-window-erp/sw-erp-backend/src/modules/auth/auth.routes.ts), [auth.controller.ts](file:///c:/single-window-erp/sw-erp-backend/src/modules/auth/auth.controller.ts)
- **Purpose**: Returns the decoded `req.user` object extracted from the verified JWT access token (`id`, `email`, `companyId`, `roleId`, `permissions`).
- **Authentication**: Required (`Bearer <accessToken>`).
- **Required Role / Permissions**: Any authenticated user (`roleId` `1`–`6`).
- **Headers**:
  - `Authorization: Bearer <accessToken>`
- **Request Body**: None.
- **Prerequisites**: Valid, non-expired access token obtained from `/auth/register` or `/auth/login`.

**Expected Success Response (`200 OK`)** (Owner/Admin example):
```json
{
  "success": true,
  "data": {
    "id": "51d0e899-9a0b-4f7c-8e44-1f90c3b63a11",
    "email": "owner.a@precisioncnc-a.com",
    "companyId": "b6d9f1a0-7218-4f41-9c9c-2189f4e7f210",
    "roleId": 1,
    "permissions": [
      "company:read",
      "company:update",
      "user:read",
      "user:create_admin",
      "user:manage",
      "user:transfer_ownership"
    ]
  }
}
```
*(For employee roles `3`–`6`, `email` is `null`.)*

**Possible Error Responses**:
- `401 Unauthorized`: Missing `Authorization` header, empty Bearer token, expired/invalid JWT, or malformed token claims.
- `403 Forbidden`: Authenticated user missing `companyId` in token claims.

---

### 3.6 Get Current Company Details

- **Method & Path**: `GET {{baseUrl}}/companies/me`
- **Source**: [companies.routes.ts](file:///c:/single-window-erp/sw-erp-backend/src/modules/companies/companies.routes.ts), [companies.service.ts](file:///c:/single-window-erp/sw-erp-backend/src/modules/companies/companies.service.ts)
- **Purpose**: Retrieves full profile details of the authenticated user's own tenant company (tenant-isolated via `withTenantTransaction` and PostgreSQL RLS).
- **Authentication**: Required (`Bearer <accessToken>`).
- **Required Role / Permissions**: Any authenticated user (`roleId` `1`–`6`). No extra `authorize` guard is applied on `GET /companies/me`.
- **Headers**:
  - `Authorization: Bearer <accessToken>`
- **Request Body**: None.
- **Prerequisites**: Valid access token for a company user.

**Expected Success Response (`200 OK`)**:
```json
{
  "success": true,
  "data": {
    "id": "b6d9f1a0-7218-4f41-9c9c-2189f4e7f210",
    "name": "Precision CNC Works Pvt Ltd",
    "slug": "precision-cnc-a",
    "industry": "CNC & Mould Manufacturing",
    "address": "Plot 42, Peenya Industrial Area, Bengaluru",
    "phone": "+91-80-28391234",
    "email": "info@precisioncnc-a.com",
    "isActive": true,
    "createdAt": "2026-11-25T10:00:00.000Z",
    "updatedAt": "2026-11-25T10:00:00.000Z"
  }
}
```

**Possible Error Responses**:
- `401 Unauthorized`: Missing or invalid Bearer token.
- `404 Not Found`: Company record not found (`"Company record not found"`).

---

### 3.7 Update Current Company Details

- **Method & Path**: `PATCH {{baseUrl}}/companies/me`
- **Source**: [companies.routes.ts](file:///c:/single-window-erp/sw-erp-backend/src/modules/companies/companies.routes.ts), [companies.schemas.ts](file:///c:/single-window-erp/sw-erp-backend/src/modules/companies/companies.schemas.ts), [companies.service.ts](file:///c:/single-window-erp/sw-erp-backend/src/modules/companies/companies.service.ts)
- **Purpose**: Partially updates profile fields of the authenticated user's company (`slug` and `isActive` cannot be modified here).
- **Authentication**: Required (`Bearer <accessToken>`).
- **Required Role / Permissions**: `USER_ROLES.OWNER` (`1`) or `USER_ROLES.ADMIN` (`2`).
- **Headers**:
  - `Authorization: Bearer <accessToken>`
  - `Content-Type: application/json`
- **Prerequisites**: Valid access token for Owner or Admin.

**Zod Request Body Rules (`updateCompanyBodySchema`, `.strict()`)**:
- `name`: string, trimmed, 2–150 chars (*optional*)
- `industry`: string (1–100 chars) or `null` (*optional*)
- `address`: string (1–300 chars) or `null` (*optional*)
- `phone`: string (5–30 chars) or `null` (*optional*)
- `email`: valid email or `null` (*optional*)
- At least one of the five fields must be provided; unknown keys (e.g., `slug`, `id`) are rejected.

**Example Request Body**:
```json
{
  "industry": "5-Axis CNC & Injection Moulds",
  "phone": "+91-80-40998877"
}
```

**Expected Success Response (`200 OK`)**:
```json
{
  "success": true,
  "message": "Company details updated successfully",
  "data": {
    "id": "b6d9f1a0-7218-4f41-9c9c-2189f4e7f210",
    "name": "Precision CNC Works Pvt Ltd",
    "slug": "precision-cnc-a",
    "industry": "5-Axis CNC & Injection Moulds",
    "address": "Plot 42, Peenya Industrial Area, Bengaluru",
    "phone": "+91-80-40998877",
    "email": "info@precisioncnc-a.com",
    "isActive": true,
    "createdAt": "2026-11-25T10:00:00.000Z",
    "updatedAt": "2026-11-25T10:05:12.000Z"
  }
}
```

**Possible Error Responses**:
- `401 Unauthorized`: Missing or invalid Bearer token.
- `403 Forbidden`: Caller is an employee role (`3`–`6`) (`"You do not have permission to perform this action"`).
- `404 Not Found`: Company record not found.
- `422 Unprocessable Entity`: Empty body `{}` or disallowed field (such as `slug`).

---

### 3.8 List Company Users

- **Method & Path**: `GET {{baseUrl}}/users`
- **Source**: [users.routes.ts](file:///c:/single-window-erp/sw-erp-backend/src/modules/users/users.routes.ts), [users.service.ts](file:///c:/single-window-erp/sw-erp-backend/src/modules/users/users.service.ts)
- **Purpose**: Lists all users within the authenticated actor's company (`passwordHash` is never selected or returned), ordered by `roleId ASC, createdAt ASC`.
- **Authentication**: Required (`Bearer <accessToken>`).
- **Required Role / Permissions**: `USER_ROLES.OWNER` (`1`) or `USER_ROLES.ADMIN` (`2`).
- **Headers**:
  - `Authorization: Bearer <accessToken>`
- **Request Body**: None.
- **Prerequisites**: Valid Owner or Admin access token.

**Expected Success Response (`200 OK`)**:
```json
{
  "success": true,
  "data": [
    {
      "id": "51d0e899-9a0b-4f7c-8e44-1f90c3b63a11",
      "companyId": "b6d9f1a0-7218-4f41-9c9c-2189f4e7f210",
      "roleId": 1,
      "email": "owner.a@precisioncnc-a.com",
      "username": null,
      "fullName": "Aswin Kumar",
      "isActive": true,
      "lastLoginAt": "2026-11-25T10:02:00.000Z",
      "createdAt": "2026-11-25T10:00:00.000Z",
      "updatedAt": "2026-11-25T10:02:00.000Z"
    }
  ]
}
```

**Possible Error Responses**:
- `401 Unauthorized`: Missing or invalid Bearer token.
- `403 Forbidden`: Caller holds an employee role (`3`–`6`).

---

### 3.9 Get User by ID

- **Method & Path**: `GET {{baseUrl}}/users/:id`
- **Source**: [users.routes.ts](file:///c:/single-window-erp/sw-erp-backend/src/modules/users/users.routes.ts), [users.schemas.ts](file:///c:/single-window-erp/sw-erp-backend/src/modules/users/users.schemas.ts)
- **Purpose**: Retrieves a single user by UUID within the actor's company. Cross-company UUIDs are invisible due to RLS and `companyId` scoping.
- **Authentication**: Required (`Bearer <accessToken>`).
- **Required Role / Permissions**: `USER_ROLES.OWNER` (`1`) or `USER_ROLES.ADMIN` (`2`).
- **Headers**:
  - `Authorization: Bearer <accessToken>`
- **Path Parameters**: `id` — valid UUID (`userIdParamsSchema`).
- **Request Body**: None.

**Expected Success Response (`200 OK`)**:
```json
{
  "success": true,
  "data": {
    "id": "84f1d22c-3d44-4b2f-a319-7098ab112233",
    "companyId": "b6d9f1a0-7218-4f41-9c9c-2189f4e7f210",
    "roleId": 3,
    "email": null,
    "username": "ravi.cam",
    "fullName": "Ravi Programmer",
    "isActive": true,
    "lastLoginAt": null,
    "createdAt": "2026-11-25T10:06:00.000Z",
    "updatedAt": "2026-11-25T10:06:00.000Z"
  }
}
```

**Possible Error Responses**:
- `401 Unauthorized`: Missing or invalid Bearer token.
- `403 Forbidden`: Caller holds an employee role (`3`–`6`).
- `404 Not Found`: User does not exist or belongs to a different company (`"User not found in this company."`).
- `422 Unprocessable Entity`: `:id` path param is not a valid UUID.

---

### 3.10 Create User Account

- **Method & Path**: `POST {{baseUrl}}/users`
- **Source**: [users.routes.ts](file:///c:/single-window-erp/sw-erp-backend/src/modules/users/users.routes.ts), [users.schemas.ts](file:///c:/single-window-erp/sw-erp-backend/src/modules/users/users.schemas.ts), [users.service.ts](file:///c:/single-window-erp/sw-erp-backend/src/modules/users/users.service.ts)
- **Purpose**: Creates a new Admin (`roleId = 2`) or Employee (`roleId = 3..6`) inside the actor's verified `companyId`.
- **Authentication**: Required (`Bearer <accessToken>`).
- **Required Role / Permissions**:
  - `Owner` (`1`) may create **only** `Admin` (`2`).
  - `Admin` (`2`) may create **only** employee roles `3`, `4`, `5`, `6`.
  - Employees (`3`–`6`) cannot create any account (`403`).
- **Headers**:
  - `Authorization: Bearer <accessToken>`
  - `Content-Type: application/json`

**Zod Request Body Rules (`createUserBodySchema`, `.strict()`)**:
- `roleId`: integer `1`–`6` (**required**)
- `fullName`: string, trimmed, 2–120 chars (**required**)
- `password`: string, 8–128 chars (**required**)
- When `roleId = 2` (Admin): `email` is **required**; `username` must **not** be provided.
- When `roleId` in `3..6` (Employee): `username` (3–64 chars, `/^[a-zA-Z0-9._-]+$/`) is **required**; `email` must **not** be provided.
- Unknown fields (such as `companyId`) fail `.strict()` validation (`422`).

**Example A — Owner Creating Admin (`roleId = 2`)**:
```json
{
  "roleId": 2,
  "fullName": "Priya Admin",
  "email": "admin.a@precisioncnc-a.com",
  "password": "AdminPass@2026"
}
```

**Example B — Admin Creating Employee (`roleId = 3`)**:
```json
{
  "roleId": 3,
  "fullName": "Ravi Programmer",
  "username": "ravi.cam",
  "password": "EmpPass@2026"
}
```

**Expected Success Response (`201 Created`)**:
```json
{
  "success": true,
  "message": "User created successfully",
  "data": {
    "id": "84f1d22c-3d44-4b2f-a319-7098ab112233",
    "companyId": "b6d9f1a0-7218-4f41-9c9c-2189f4e7f210",
    "roleId": 3,
    "email": null,
    "username": "ravi.cam",
    "fullName": "Ravi Programmer",
    "isActive": true,
    "lastLoginAt": null,
    "createdAt": "2026-11-25T10:06:00.000Z",
    "updatedAt": "2026-11-25T10:06:00.000Z"
  }
}
```

**Possible Error Responses**:
- `400 Bad Request`: Malformed JSON.
- `401 Unauthorized`: Missing or invalid Bearer token.
- `403 Forbidden`: Hierarchy rule violated (e.g., Owner creating role `1` or `3`, Admin creating role `1` or `2`, or Employee creating any account).
- `409 Conflict`: Global email already exists or username already exists in the same company.
- `422 Unprocessable Entity`: Invalid `roleId`, missing `email` on Admin, missing `username` on employee, `email` sent for employee, `username` sent for Admin, or extra unknown fields.

---

### 3.11 Deactivate User Account

- **Method & Path**: `PATCH {{baseUrl}}/users/:id/deactivate`
- **Source**: [users.routes.ts](file:///c:/single-window-erp/sw-erp-backend/src/modules/users/users.routes.ts), [users.service.ts](file:///c:/single-window-erp/sw-erp-backend/src/modules/users/users.service.ts)
- **Purpose**: Sets `isActive = false` on a target user inside a company `SELECT ... FOR UPDATE` lock. Active Owner cannot be deactivated directly.
- **Authentication**: Required (`Bearer <accessToken>`).
- **Required Role / Permissions**: `USER_ROLES.OWNER` (`1`) or `USER_ROLES.ADMIN` (`2`). Only the Owner may deactivate Admin accounts.
- **Headers**:
  - `Authorization: Bearer <accessToken>`
- **Path Parameters**: `id` — target user UUID.
- **Request Body**: None.

**Expected Success Response (`200 OK`)**:
```json
{
  "success": true,
  "message": "User deactivated successfully",
  "data": {
    "id": "84f1d22c-3d44-4b2f-a319-7098ab112233",
    "companyId": "b6d9f1a0-7218-4f41-9c9c-2189f4e7f210",
    "roleId": 3,
    "email": null,
    "username": "ravi.cam",
    "fullName": "Ravi Programmer",
    "isActive": false,
    "lastLoginAt": null,
    "createdAt": "2026-11-25T10:06:00.000Z",
    "updatedAt": "2026-11-25T10:12:00.000Z"
  }
}
```

**Possible Error Responses**:
- `401 Unauthorized`: Missing or invalid Bearer token.
- `403 Forbidden`: Caller is an employee (`3`–`6`), target is active Owner (`"Cannot deactivate the company owner. Transfer ownership before deactivating."`), or Admin tries to deactivate another Admin (`"Admin accounts can only be deactivated by the company owner."`).
- `404 Not Found`: Company inactive/missing or target user not found in caller's company.
- `422 Unprocessable Entity`: Invalid UUID path parameter.

---

### 3.12 Update User Role

- **Method & Path**: `PATCH {{baseUrl}}/users/:id/role`
- **Source**: [users.routes.ts](file:///c:/single-window-erp/sw-erp-backend/src/modules/users/users.routes.ts), [users.schemas.ts](file:///c:/single-window-erp/sw-erp-backend/src/modules/users/users.schemas.ts), [users.service.ts](file:///c:/single-window-erp/sw-erp-backend/src/modules/users/users.service.ts)
- **Purpose**: Changes a non-Owner user's `roleId` inside a company `FOR UPDATE` lock while preserving PostgreSQL identifier constraints (`email` vs `username`).
- **Authentication**: Required (`Bearer <accessToken>`).
- **Required Role / Permissions**: `USER_ROLES.OWNER` (`1`) or `USER_ROLES.ADMIN` (`2`). Only Owner can modify an Admin or promote an employee to Admin; nobody can set `roleId = 1` or alter the Owner directly here.
- **Headers**:
  - `Authorization: Bearer <accessToken>`
  - `Content-Type: application/json`
- **Path Parameters**: `id` — target user UUID.

**Zod Request Body Rules (`updateUserRoleBodySchema`, `.strict()`)**:
- `roleId`: integer `1`–`6` (**required**)
- `email`: valid email, trimmed, lowercased (*optional*; required when promoting an employee to `roleId = 2` since employee had `email = null`)
- `username`: string 3–64 chars, `/^[a-zA-Z0-9._-]+$/` (*optional*; required when demoting `roleId = 2` Admin to an employee role `3`–`6` since Admin had `username = null`)

**Example Request Body (Reassign Employee from Role `3` to Role `5`)**:
```json
{
  "roleId": 5
}
```

**Example Request Body (Owner Demoting Admin to Employee Role `3`)**:
```json
{
  "roleId": 3,
  "username": "priya.planner"
}
```

**Expected Success Response (`200 OK`)**:
```json
{
  "success": true,
  "message": "User role updated successfully",
  "data": {
    "id": "84f1d22c-3d44-4b2f-a319-7098ab112233",
    "companyId": "b6d9f1a0-7218-4f41-9c9c-2189f4e7f210",
    "roleId": 5,
    "email": null,
    "username": "ravi.cam",
    "fullName": "Ravi Programmer",
    "isActive": true,
    "lastLoginAt": null,
    "createdAt": "2026-11-25T10:06:00.000Z",
    "updatedAt": "2026-11-25T10:15:00.000Z"
  }
}
```

**Possible Error Responses**:
- `400 Bad Request`: Missing `email` when promoting to Admin (`"Email is required when assigning the Admin role."`), or missing `username` when assigning an employee role (`"Username is required when assigning an employee role."`).
- `401 Unauthorized`: Missing or invalid Bearer token.
- `403 Forbidden`: Target is Owner (`"Cannot change the owner role directly. Use the ownership transfer workflow."`), `roleId = 1` requested (`"Cannot assign the owner role directly. Use the ownership transfer workflow."`), employee caller, or Admin modifying/assigning role `2`.
- `404 Not Found`: Active company or target user not found.
- `409 Conflict`: New `email` or `username` conflicts with an existing user.
- `422 Unprocessable Entity`: Invalid UUID or invalid field formats.

---

### 3.13 Delete User Account

- **Method & Path**: `DELETE {{baseUrl}}/users/:id`
- **Source**: [users.routes.ts](file:///c:/single-window-erp/sw-erp-backend/src/modules/users/users.routes.ts), [users.service.ts](file:///c:/single-window-erp/sw-erp-backend/src/modules/users/users.service.ts)
- **Purpose**: Permanently deletes a non-Owner user inside a company `FOR UPDATE` lock.
- **Authentication**: Required (`Bearer <accessToken>`).
- **Required Role / Permissions**: `USER_ROLES.OWNER` (`1`) or `USER_ROLES.ADMIN` (`2`). Only Owner can delete an Admin; active Owner cannot be deleted.
- **Headers**:
  - `Authorization: Bearer <accessToken>`
- **Path Parameters**: `id` — target user UUID.
- **Request Body**: None.

**Expected Success Response (`200 OK`)**:
```json
{
  "success": true,
  "message": "User deleted successfully",
  "data": null
}
```

**Possible Error Responses**:
- `401 Unauthorized`: Missing or invalid Bearer token.
- `403 Forbidden`: Target is active Owner (`"Cannot delete the company owner. Transfer ownership before deletion."`), employee caller, or Admin trying to delete an Admin.
- `404 Not Found`: Active company or target user not found in caller's company.
- `422 Unprocessable Entity`: Invalid UUID path parameter.

---

### 3.14 Transfer Company Ownership

- **Method & Path**: `POST {{baseUrl}}/users/transfer-ownership`
- **Source**: [users.routes.ts](file:///c:/single-window-erp/sw-erp-backend/src/modules/users/users.routes.ts), [users.schemas.ts](file:///c:/single-window-erp/sw-erp-backend/src/modules/users/users.schemas.ts), [users.service.ts](file:///c:/single-window-erp/sw-erp-backend/src/modules/users/users.service.ts)
- **Purpose**: Atomically transfers company ownership inside a company `FOR UPDATE` lock: verifies the initiating actor is the current active Owner, verifies `newOwnerId` is an active employee (`roleId` `3`–`6`) in the same company, demotes the current Owner to Admin (`roleId = 2`), and promotes the target employee to Owner (`roleId = 1`, assigns `newOwnerEmail`, clears `username` to `null`).
- **Authentication**: Required (`Bearer <accessToken>`).
- **Required Role / Permissions**: Strictly current active `USER_ROLES.OWNER` (`1`) of the verified company.
- **Headers**:
  - `Authorization: Bearer <accessToken>`
  - `Content-Type: application/json`
- **Prerequisites**: Target user must be an **active employee** (`roleId` `3`–`6`, `isActive = true`) in the same company; `newOwnerEmail` must be globally unique. *(If you intend to transfer to an Admin, demote the Admin to an employee via `PATCH /users/:id/role` first.)*

**Zod Request Body Rules (`transferOwnershipBodySchema`, `.strict()`)**:
- `newOwnerId`: valid UUID (**required**)
- `newOwnerEmail`: valid email, trimmed, lowercased (**required**)

**Example Request Body**:
```json
{
  "newOwnerId": "84f1d22c-3d44-4b2f-a319-7098ab112233",
  "newOwnerEmail": "ravi.newowner@precisioncnc-a.com"
}
```

**Expected Success Response (`200 OK`)**:
```json
{
  "success": true,
  "message": "Ownership transferred successfully",
  "data": {
    "previousOwnerId": "51d0e899-9a0b-4f7c-8e44-1f90c3b63a11",
    "newOwnerId": "84f1d22c-3d44-4b2f-a319-7098ab112233",
    "roleId": 1
  }
}
```

**Possible Error Responses**:
- `400 Bad Request`: Target employee is inactive (`"Target employee is inactive and cannot receive ownership."`) or holds an invalid role ID.
- `401 Unauthorized`: Missing or invalid Bearer token.
- `403 Forbidden`: Caller is not current active Owner (`"Only the current active company owner can initiate an ownership transfer."`) or target is Admin (`"Cannot promote Admin directly to Owner. Demote to employee first if intended."`).
- `404 Not Found`: Active company or target user not found in company.
- `409 Conflict`: `newOwnerId` equals caller (`"Cannot transfer ownership to yourself."`), target is already Owner, or `newOwnerEmail` is already in use (`"Email address is already in use by another account."`).
- `422 Unprocessable Entity`: Invalid UUID, invalid email, or extra fields.

---

## 4. End-to-End Postman Testing Scenarios

Run these scenarios in order to exercise the complete Stage 1A flow:

### Scenario 1 — Register Company A
1. `POST {{baseUrl}}/auth/register` with `companySlug: "precision-cnc-a"`, `email: "owner.a@precisioncnc-a.com"`.
2. **Verify**: `201 Created`, `data.user.roleId === 1`, `data.company.slug === "precision-cnc-a"`, `accessToken` present, no `passwordHash` in response. Save `companyAId` and `ownerAToken`.
3. *(Optional negative check)* Re-send exact same payload → **Verify** `409 Conflict`.

### Scenario 2 — Owner Login
1. `POST {{baseUrl}}/auth/login` with `{ "email": "owner.a@precisioncnc-a.com", "password": "OwnerPass@2026" }`.
2. **Verify**: `200 OK`, `data.user.roleId === 1`. Save `ownerAToken`.
3. Call `GET {{baseUrl}}/auth/me` and `GET {{baseUrl}}/companies/me` with `ownerAToken` → **Verify** `200 OK` matching Company A.

### Scenario 3 — Owner Creates an Admin
1. `POST {{baseUrl}}/users` with `Authorization: Bearer {{ownerAToken}}` and `{ "roleId": 2, "fullName": "Priya Admin", "email": "admin.a@precisioncnc-a.com", "password": "AdminPass@2026" }`.
2. **Verify**: `201 Created`, `data.roleId === 2`, `data.email === "admin.a@precisioncnc-a.com"`, `data.username === null`, `data.companyId === {{companyAId}}`. Save `adminAId`.

### Scenario 4 — Admin Login
1. `POST {{baseUrl}}/auth/login` with `{ "email": "admin.a@precisioncnc-a.com", "password": "AdminPass@2026" }`.
2. **Verify**: `200 OK`, `data.user.roleId === 2`. Save `adminAToken`.

### Scenario 5 — Admin Creates All Four Employee Roles & Employee Logins
Send 4 requests to `POST {{baseUrl}}/users` with `Authorization: Bearer {{adminAToken}}`:
1. `roleId: 3` (`Programmer / Planner`): `username: "ravi.cam"` → save `programmerAId`.
2. `roleId: 4` (`Shop Floor IC`): `username: "suresh.shop"`.
3. `roleId: 5` (`QC`): `username: "meera.qc"` → save `qcAId`.
4. `roleId: 6` (`Dispatch / Billing`): `username: "kiran.dispatch"`.
- **Verify** each returns `201 Created` with `email: null` and `companyId === {{companyAId}}`.
- Log in each employee via `POST {{baseUrl}}/auth/login` with `{ "companySlug": "precision-cnc-a", "username": "<username>", "password": "..." }` → **Verify** `200 OK` and matching `roleId` (`3`, `4`, `5`, `6`). Save `programmerAToken` and `qcAToken`.

### Scenario 6 — Invalid Login Credentials
1. Wrong password for existing Owner (`owner.a@precisioncnc-a.com`) → **Verify** `401 Unauthorized` (`"Invalid credentials"`).
2. Non-existent email (`unknown@precisioncnc-a.com`) → **Verify** `401 Unauthorized` (`"Invalid credentials"`).
3. Wrong `companySlug` or non-existent `username` → **Verify** `401 Unauthorized` (`"Invalid credentials"`).
4. Owner attempting username login or Employee attempting email login → **Verify** `401` / `422` (`auth_lookup` filters `role_id IN (1, 2)` vs `NOT IN (1, 2)`).

### Scenario 7 — Inactive User Login
1. Deactivate QC user via `PATCH {{baseUrl}}/users/{{qcAId}}/deactivate` using `adminAToken` → **Verify** `200 OK`, `data.isActive === false`.
2. Attempt login via `POST {{baseUrl}}/auth/login` with `{ "companySlug": "precision-cnc-a", "username": "meera.qc", "password": "..." }`:
   - Wrong password on inactive user → **Verify** `401 Unauthorized`.
   - Correct password on inactive user → **Verify** `403 Forbidden` (`"Account is deactivated"`).

### Scenario 8 — Unauthorized Role Access
1. **Owner creating forbidden roles**: Using `ownerAToken`, call `POST {{baseUrl}}/users` with `roleId: 1` (Owner) and again with `roleId: 3` (Programmer/Planner) → **Verify** `403 Forbidden` on both.
2. **Admin creating Admin or Owner**: Using `adminAToken`, call `POST {{baseUrl}}/users` with `roleId: 1` or `roleId: 2` → **Verify** `403 Forbidden` on both.
3. **Employee creating user / managing users / updating company**: Using `programmerAToken`:
   - `POST {{baseUrl}}/users` (with `roleId: 4`) → **Verify** `403 Forbidden`.
   - `GET {{baseUrl}}/users` → **Verify** `403 Forbidden`.
   - `PATCH {{baseUrl}}/companies/me` → **Verify** `403 Forbidden`.
4. **Admin modifying another Admin**: Using `adminAToken`, call `PATCH {{baseUrl}}/users/{{adminAId}}/deactivate` → **Verify** `403 Forbidden`.

### Scenario 9 — Company A vs. Company B Tenant Isolation
1. Register Company B via `POST {{baseUrl}}/auth/register` (`companySlug: "alpha-moulds-b"`, `email: "owner.b@alphamoulds-b.com"`) → save `companyBId`, `ownerBToken`.
2. As Company B Owner (`ownerBToken`), create an Admin (`POST /users`) → log in as Admin B → create an employee (`employeeBId`).
3. Using Company A Owner (`ownerAToken`):
   - `GET {{baseUrl}}/companies/me` → **Verify** returns ONLY Company A (`id === {{companyAId}}`).
   - `GET {{baseUrl}}/users` → **Verify** zero Company B users appear.
   - `GET {{baseUrl}}/users/{{employeeBId}}` → **Verify** `404 Not Found` (`"User not found in this company."`).
   - `PATCH {{baseUrl}}/users/{{employeeBId}}/deactivate` & `DELETE {{baseUrl}}/users/{{employeeBId}}` → **Verify** `404 Not Found` (RLS prevents cross-tenant visibility/mutation).
   - Send `POST {{baseUrl}}/users` with extra `"companyId": "{{companyBId}}"` in JSON body → **Verify** `422 Unprocessable Entity` (`.strict()` rejects untrusted `companyId`).

### Scenario 10 — Owner Lifecycle Restrictions
1. Using `ownerAToken`, call `PATCH {{baseUrl}}/users/<ownerAId>/deactivate` → **Verify** `403 Forbidden` (`"Cannot deactivate the company owner. Transfer ownership before deactivating."`).
2. Using `ownerAToken`, call `DELETE {{baseUrl}}/users/<ownerAId>` → **Verify** `403 Forbidden` (`"Cannot delete the company owner. Transfer ownership before deletion."`).
3. Using `ownerAToken`, call `PATCH {{baseUrl}}/users/<ownerAId>/role` with `{ "roleId": 2 }` → **Verify** `403 Forbidden` (`"Cannot change the owner role directly. Use the ownership transfer workflow."`).
4. Using `adminAToken`, call `PATCH {{baseUrl}}/users/{{programmerAId}}/role` with `{ "roleId": 1 }` → **Verify** `403 Forbidden`.

### Scenario 11 — Ownership Transfer
1. **Negative checks**:
   - Using `adminAToken`, call `POST {{baseUrl}}/users/transfer-ownership` → **Verify** `403 Forbidden`.
   - Using `ownerAToken`, transfer to `adminAId` (role `2`) → **Verify** `403 Forbidden` (`"Cannot promote Admin directly to Owner. Demote to employee first if intended."`).
   - Using `ownerAToken`, transfer to deactivated `qcAId` (`isActive = false`) → **Verify** `400 Bad Request`.
   - Using `ownerAToken`, transfer to `employeeBId` (Company B) → **Verify** `404 Not Found`.
2. **Valid transfer to active employee (`programmerAId`, `ravi.cam`)**:
   - Using `ownerAToken`, call `POST {{baseUrl}}/users/transfer-ownership` with `{ "newOwnerId": "{{programmerAId}}", "newOwnerEmail": "ravi.newowner@precisioncnc-a.com" }`.
   - **Verify**: `200 OK`, `data.previousOwnerId === <ownerAId>`, `data.newOwnerId === {{programmerAId}}`, `data.roleId === 1`.
3. **Post-transfer authentication verification**:
   - Attempt username login for `ravi.cam` (`companySlug: "precision-cnc-a"`) → **Verify** `401 Unauthorized` (`username` was cleared to `null` and `roleId` is now `1`).
   - Log in with `{ "email": "ravi.newowner@precisioncnc-a.com", "password": "EmpPass@2026" }` → **Verify** `200 OK`, `data.user.roleId === 1`.
   - Log in as former Owner `{ "email": "owner.a@precisioncnc-a.com", "password": "OwnerPass@2026" }` → **Verify** `200 OK`, `data.user.roleId === 2` (demoted to Admin).
   - Attempt another `POST {{baseUrl}}/users/transfer-ownership` using the old `ownerAToken` → **Verify** `403 Forbidden` (`currentOwner.id !== actorUserId` check rejects stale Owner tokens).

---

## 5. Endpoints Not Implemented Yet

The following capabilities are **not** present in the current codebase (verified against `src/routes/index.ts` and `src/modules/`):

- **Stage 1B Auth / Session Lifecycle**:
  - Refresh token issuance, rotation, and storage (`POST /api/v1/auth/refresh`, `refresh_tokens` table deferred to Stage 1B).
  - Logout / token revocation (`POST /api/v1/auth/logout`).
  - Password reset / forgot password / change own password endpoints.
- **Additional User & Role Endpoints**:
  - Reactivating a deactivated user (`PATCH /api/v1/users/:id/activate`) or editing user profile fields (`fullName`, `email`, `username` outside role change).
  - Listing or managing `permissions` and `role_permissions` via HTTP API (`/api/v1/permissions`, `/api/v1/role-permissions`).
- **Company Lifecycle Endpoints**:
  - Company soft-disable / suspension or deletion endpoints (`is_active` toggle is DB-level only right now).
- **Future ERP Domain Modules** (outside Stage 1A):
  - Customers, Parts/Drawings, Quotations, Work Orders, Production Planning, Machines/Tooling, Shop Floor Execution, QC Inspections, Dispatch, and Billing/Invoicing routes.
