# Single Window ERP — Complete Backend API Reference & Behavior Guide

This document describes every REST API endpoint currently implemented in the Single Window ERP backend (`src/modules/*` mounted under `/api/v1`), including its authentication/CSRF requirements, middleware & service behavior, exact Zod input schemas, expected JSON/cookie responses, and possible error statuses.

---

## Table of Contents

1. [Global API Conventions & Security Behavior](#1-global-api-conventions--security-behavior)
2. [Permanent Role Identifiers (`roleId`)](#2-permanent-role-identifiers-roleid)
3. [End-to-End Authentication & Session Flows](#3-end-to-end-authentication--session-flows)
4. [Health Endpoint](#4-health-endpoint)
5. [Authentication Endpoints (`/api/v1/auth`)](#5-authentication-endpoints-apiv1auth)
6. [Devices & WebAuthn Endpoints (`/api/v1/devices`)](#6-devices--webauthn-endpoints-apiv1devices)
7. [Sessions Endpoints (`/api/v1/sessions`)](#7-sessions-endpoints-apiv1sessions)
8. [Companies Endpoints (`/api/v1/companies`)](#8-companies-endpoints-apiv1companies)
9. [Users Endpoints (`/api/v1/users`)](#9-users-endpoints-apiv1users)
10. [Customers Endpoints (`/api/v1/customers`)](#10-customers-endpoints-apiv1customers)
11. [Machines & Maintenance Endpoints (`/api/v1/machines`)](#11-machines--maintenance-endpoints-apiv1machines)
12. [Tools Endpoints (`/api/v1/tools`)](#12-tools-endpoints-apiv1tools)
13. [Work Orders Endpoints (`/api/v1/work-orders`)](#13-work-orders-endpoints-apiv1work-orders)

---

## 1. Global API Conventions & Security Behavior

### Base URL & Prefixes
- All API endpoints are mounted under **`/api/v1`** (default local server: `http://localhost:5000/api/v1`).
- Tenant isolation (`company_id`) is **never** accepted from request headers (`X-Company-ID`), bodies, or query params. Authenticated ERP endpoints resolve `companyId` strictly from the verified JWT and run database queries inside PostgreSQL `FORCE ROW LEVEL SECURITY` transactions (`set_config('app.current_company_id', companyId, true)`).

### Standard Response Envelopes

**Success (`sendSuccess` / `sendCreated`)**:
```json
{
  "success": true,
  "message": "Optional human-readable status message",
  "data": {}
}
```
> Note: Endpoints that omit `message` omit the `"message"` key; endpoints passing `null` (such as `DELETE /api/v1/users/:id`) include `"data": null`.

**Operational Error (`AppError`)**:
```json
{
  "success": false,
  "error": {
    "message": "Human-readable error explanation",
    "details": { "code": "OPTIONAL_MACHINE_CODE" }
  }
}
```

**Zod Request Validation Error (`422 Unprocessable Entity`)**:
```json
{
  "success": false,
  "error": {
    "message": "Request validation failed",
    "details": [
      {
        "path": "bodyFieldOrParam",
        "message": "Validation rule message"
      }
    ]
  }
}
```

**Global Error Behaviors (`src/app.ts`, `src/middlewares/error-handler.ts`)**:
- **Malformed JSON**: Returns `400 Bad Request` (`"Malformed JSON payload in request body"`).
- **Unknown Route**: Catch-all handler returns `404 Not Found` (`"The requested endpoint was not found on this server"`).
- **CORS Rejection**: Requests with a disallowed `Origin` header fail with `403 Forbidden` (`"Origin <origin> not allowed by CORS"`). Allowed origins are `FRONTEND_URL`, plus `http://localhost:*` and `http://127.0.0.1:*` when `NODE_ENV` is `development` or `test`.
- **Rate Limiting (`429 Too Many Requests`)** *(skipped when `NODE_ENV === 'test'`)*:
  - Global limiter (`app.ts`): **100 requests / 15 minutes / IP** (`"Too many requests from this IP, please try again after 15 minutes."`).
  - Device & auth ceremony limiter (`deviceFlowRateLimiter`): **30 requests / 15 minutes / IP** (`"Too many authentication or device requests, please try again later."`) on `/auth/register`, `/auth/login`, `/auth/refresh`, `/devices/enrollment/session`, `/devices/register`, `/devices/register/options`, `/devices/register/verify`, `/devices/authenticate/options`, and `/devices/authenticate/verify`.

### Token Types (`HS256` JWTs)

| `tokenType` | TTL | Usage Scope | Rejected By |
|---|---|---|---|
| `device_enrollment` | `10m` | `POST /devices/register`, `/register/options`, `/register/verify` | Normal ERP routes (`401`), `/devices/authenticate/*` (`401`) |
| `device_authentication` | `5m` | `POST /devices/authenticate/options`, `/authenticate/verify` | Normal ERP routes (`401`), `/devices/register/*` (`401`) |
| `erp_access` | `15m` (`900s`) | All authenticated ERP routes + `/devices/register*` + `/auth/{logout,logout-all,change-password,me}` + `/sessions*` | `/devices/authenticate/*` (`401`) |

### Refresh & CSRF Cookies
When WebAuthn onboarding (first Owner device) or WebAuthn authentication succeeds, the server sets two cookies (and **never** includes the raw refresh token in JSON):
1. **`sw_erp_refresh_token`**: `HttpOnly`, `SameSite=<COOKIE_SAME_SITE>` (default `lax`), `Secure` (enabled when `NODE_ENV === 'production'`, `WEBAUTHN_ORIGIN` uses `https://`, or `COOKIE_SECURE === 'true'`), `Path=/api/v1/auth`, `Max-Age=<REFRESH_TOKEN_TTL_DAYS * 86400s>` (default `7` days). Format is `<companyId>.<48-byte-base64url-secret>`; only the 64-char SHA-256 hex digest (`token_hash`) is persisted in PostgreSQL.
2. **`sw_erp_csrf_token`**: Non-`HttpOnly` (`httpOnly: false`), `Path=/`, matching `SameSite`/`Secure`/`Max-Age`. Cookie-authenticated `POST` endpoints require:
   - Allowed `Origin` header (or `Referer` origin if `Origin` is absent), **and**
   - `X-CSRF-Token` request header matching `sw_erp_csrf_token` in constant time (`403 Forbidden` on mismatch or missing value).

### Active Session & Device Validation (`authenticate` middleware)
Every protected ERP route validates:
1. Valid `Authorization: Bearer <erp_access>` signature (`HS256`) and Zod claims (`sub`, `companyId`, `deviceId`, `sessionId`, `roleId`, `permissions[]`).
2. `validateApprovedDeviceSession` (15-second in-memory cache backed by PostgreSQL `user_sessions`): confirms `company.isActive === true`, `user.isActive === true`, `user.roleId === claims.roleId`, `device.status === 'APPROVED'`, `session.status === 'ACTIVE'`, and `session.expiresAt > now`. Cache is synchronously invalidated on device reject/revoke, session logout/revoke, refresh reuse detection, user deactivation/deletion, role change, password change, and ownership transfer.

---

## 2. Permanent Role Identifiers (`roleId`)

| `roleId` | Role Name | Primary Auth Identifier | Can Create Accounts | Can Approve Devices |
|---|---|---|---|---|
| `1` | Owner | Email (`role_id = 1`) | Admin (`2`) only | Yes (active Owner only) |
| `2` | Admin | Email (`role_id = 2`) | Employees (`3`–`6`) only | No (`403`) |
| `3` | Programmer / Planner | Username + Company Slug | None (`403`) | No (`403`) |
| `4` | Shop Floor IC | Username + Company Slug | None (`403`) | No (`403`) |
| `5` | QC | Username + Company Slug | None (`403`) | No (`403`) |
| `6` | Dispatch / Billing | Username + Company Slug | None (`403`) | No (`403`) |

---

## 3. End-to-End Authentication & Session Flows

1. **New Company Onboarding**:
   `POST /auth/register` -> receives `enrollmentToken` + `registrationOptions` -> client runs WebAuthn `navigator.credentials.create` -> `POST /devices/register/verify` -> backend auto-approves first Owner device (`trustedViaOnboarding: true`), creates `user_sessions` + `refresh_tokens`, returns `accessToken` + sets refresh/CSRF cookies.
2. **Existing User Login**:
   `POST /auth/login` -> verifies password -> if `0` devices exist, returns `enrollmentToken` (`DEVICE_REGISTRATION_REQUIRED`); if `>= 1` approved device exists, returns `authChallengeToken` + `authenticationOptions` (`WEBAUTHN_REQUIRED`) -> client runs `navigator.credentials.get` -> `POST /devices/authenticate/verify` -> returns `accessToken` + sets refresh/CSRF cookies.
3. **Additional Device Enrollment & Approval**:
   `POST /devices/enrollment/session` (or already authenticated `POST /devices/register/options`) -> `POST /devices/register/verify` creates a `PENDING` device (no `accessToken` or cookies) -> active Owner calls `PATCH /devices/:id/approve` -> user can now authenticate via `/auth/login` + `/devices/authenticate/verify`.
4. **Silent Session Refresh**:
   `POST /auth/refresh` (sending cookies + `X-CSRF-Token`) -> atomically rotates `sw_erp_refresh_token` and returns a new `15m` `accessToken`. Any replay of a previously used/revoked refresh token triggers `TOKEN_REUSE_DETECTED`, revokes the entire session family (`401`), and clears cookies.

---

## 4. Health Endpoint

### `GET /api/v1/health`
- **Purpose**: Liveness check confirming the Express server is reachable.
- **Auth / Roles**: Public (none). Subject to global rate limiter (`100 req / 15m / IP`).
- **Headers / Input**: None.
- **Success Response (`200 OK`)**:
```json
{
  "success": true,
  "message": "Single Window ERP API is running"
}
```
- **Errors**: `429` (rate limit exceeded).

---

## 5. Authentication Endpoints (`/api/v1/auth`)

### 5.1 `POST /api/v1/auth/register`
- **Purpose**: Registers a new tenant company and its initial Owner (`roleId: 1`). Never issues a normal `erp_access` JWT or session cookies directly; initiates mandatory initial WebAuthn enrollment.
- **Behavior**: Hashes password with Argon2id, generates company UUID, atomically creates `Company`, `User` (`roleId: 1`), and an `ONBOARDING_REGISTRATION` challenge (`5m` TTL) inside `executeCompanyOnboardingTransaction`, and signs a `10m` `device_enrollment` token.
- **Auth / Rate Limit**: Public. Subject to `deviceFlowRateLimiter`.
- **Headers**: `Content-Type: application/json`.
- **Request Body (`registerCompanyBodySchema`)**:
  - `companyName`: string, trimmed, `2–150` chars (**required**)
  - `companySlug`: string, trimmed, lowercase, `2–64` chars matching `/^[a-z0-9]+(?:-[a-z0-9]+)*$/` (**required**)
  - `industry`: string, trimmed, `1–100` chars (optional)
  - `address`: string, trimmed, `1–300` chars (optional)
  - `phone`: string, trimmed, `5–30` chars (optional)
  - `companyEmail`: valid email, trimmed, lowercase (optional)
  - `fullName`: string, trimmed, `2–120` chars (**required**)
  - `email`: valid email, trimmed, lowercase (**required**, Owner email)
  - `password`: string, `8–128` chars (**required**)
```json
{
  "companyName": "Precision Moulds Pvt Ltd",
  "companySlug": "precision-moulds",
  "industry": "CNC & Mould Manufacturing",
  "address": "Plot 42, Industrial Estate, Bengaluru",
  "phone": "+91-80-40001234",
  "companyEmail": "info@precisionmoulds.com",
  "fullName": "Rajesh Kumar",
  "email": "rajesh@precisionmoulds.com",
  "password": "StrongOwnerPassword1!"
}
```
- **Success Response (`201 Created`)**:
```json
{
  "success": true,
  "message": "Company registered. Complete initial WebAuthn device enrollment to continue.",
  "data": {
    "status": "DEVICE_ENROLLMENT_REQUIRED",
    "onboardingRequired": true,
    "enrollmentToken": "<jwt:device_enrollment>",
    "registrationOptions": {
      "challenge": "<base64url>",
      "rp": { "name": "Single Window ERP", "id": "localhost" },
      "user": { "id": "<base64url>", "name": "rajesh@precisionmoulds.com", "displayName": "Rajesh Kumar" },
      "pubKeyCredParams": [],
      "timeout": 60000,
      "attestation": "none",
      "excludeCredentials": [],
      "authenticatorSelection": {
        "authenticatorAttachment": "platform",
        "residentKey": "preferred",
        "userVerification": "required"
      }
    },
    "expiresAt": "2026-11-27T04:40:13.000Z",
    "company": {
      "id": "uuid",
      "name": "Precision Moulds Pvt Ltd",
      "slug": "precision-moulds"
    },
    "user": {
      "id": "uuid",
      "fullName": "Rajesh Kumar",
      "email": "rajesh@precisionmoulds.com",
      "roleId": 1
    }
  }
}
```
- **Errors**:
  - `409 Conflict`: Duplicate `companySlug` (`"A company with this identifier already exists..."`) or duplicate Owner `email` (`"An account with this email address already exists."`).
  - `422 Unprocessable Entity`: Schema validation failure.
  - `429 Too Many Requests`: Rate limit exceeded.

---

### 5.2 `POST /api/v1/auth/login`
- **Purpose**: Step 1 password authentication. Never issues `erp_access` JWTs or session cookies on password alone; inspects the user's `user_devices` and returns either WebAuthn registration options (when 0 devices exist) or WebAuthn authentication options.
- **Behavior**: Uses `SECURITY DEFINER` lookups (`auth_lookup_user_by_email` for roles `1–2`, `auth_lookup_user_by_username` for roles `3–6`), runs Argon2id verification (with dummy hash equalization on unknown accounts), checks `company.isActive` and `user.isActive`, then inspects `user_devices`:
  - `0` devices: creates WebAuthn registration options + `10m` `enrollmentToken` (`DEVICE_REGISTRATION_REQUIRED` — enables recovery if initial Owner onboarding failed).
  - `>0` devices, `0` `APPROVED`: rejects with `403` and `details.code` (`DEVICE_PENDING_APPROVAL`, `DEVICE_REVOKED`, or `DEVICE_REJECTED`).
  - `>=1` `APPROVED` device: creates `AUTHENTICATION` WebAuthn challenge (`allowCredentials` scoped to `APPROVED` devices) + `5m` `authChallengeToken` (`WEBAUTHN_REQUIRED`).
- **Auth / Rate Limit**: Public. Subject to `deviceFlowRateLimiter`.
- **Headers**: `Content-Type: application/json`.
- **Request Body (`loginBodySchema` — strict union; mixing fields fails with `422`)**:
  - **Owner / Admin (`emailLoginBodySchema`, `.strict()`)**: `{ "email": string, "password": string (1–128) }`
  - **Employees (`usernameLoginBodySchema`, `.strict()`)**: `{ "companySlug": string (1–64), "username": string (1–64), "password": string (1–128) }`
```json
{
  "email": "rajesh@precisionmoulds.com",
  "password": "StrongOwnerPassword1!"
}
```
```json
{
  "companySlug": "precision-moulds",
  "username": "qc.operator",
  "password": "EmployeePassword1!"
}
```
- **Success Response (`200 OK`)**:
  - When `status === "WEBAUTHN_REQUIRED"` (`message: "WebAuthn verification required to complete login"`):
```json
{
  "success": true,
  "message": "WebAuthn verification required to complete login",
  "data": {
    "status": "WEBAUTHN_REQUIRED",
    "authChallengeToken": "<jwt:device_authentication>",
    "authenticationOptions": {
      "challenge": "<base64url>",
      "rpId": "localhost",
      "timeout": 60000,
      "userVerification": "required",
      "allowCredentials": [{ "id": "<credentialId>", "type": "public-key", "transports": [] }]
    },
    "expiresAt": "2026-11-27T04:40:13.000Z",
    "user": { "id": "uuid", "fullName": "Rajesh Kumar", "roleId": 1 }
  }
}
```
  - When `status === "DEVICE_REGISTRATION_REQUIRED"` (`message: "Device enrollment required before accessing ERP"`):
```json
{
  "success": true,
  "message": "Device enrollment required before accessing ERP",
  "data": {
    "status": "DEVICE_REGISTRATION_REQUIRED",
    "enrollmentToken": "<jwt:device_enrollment>",
    "registrationOptions": { "...": "PublicKeyCredentialCreationOptionsJSON" },
    "expiresAt": "2026-11-27T04:40:13.000Z",
    "user": { "id": "uuid", "fullName": "Rajesh Kumar", "roleId": 1 }
  }
}
```
- **Errors**:
  - `401 Unauthorized`: Invalid email/username/password (`"Invalid credentials"`).
  - `403 Forbidden`: `"Company account is suspended"`, `"Account is deactivated"`, or device status blocks (`DEVICE_PENDING_APPROVAL`, `DEVICE_REVOKED`, `DEVICE_REJECTED` in `error.details.code`).
  - `422 Unprocessable Entity`: Invalid fields or mixed email + username payload.
  - `429 Too Many Requests`: Rate limit exceeded.

---

### 5.3 `POST /api/v1/auth/refresh`
- **Purpose**: Rotates the `HttpOnly` refresh token cookie and issues a fresh short-lived (`15m`) `erp_access` JWT without requiring re-authentication.
- **Behavior**:
  1. `verifyCsrfForCookieAuth` validates allowed `Origin`/`Referer` and double-submit `X-CSRF-Token` == `sw_erp_csrf_token`.
  2. Parses `<companyId>` prefix from `sw_erp_refresh_token`, hashes the token (`SHA-256`), opens `executeTenantTransaction(companyId)` under `FORCE RLS`, and locks `user_sessions` (`FOR UPDATE`).
  3. If `usedAt !== null || revokedAt !== null`, marks the entire `user_sessions` family `REVOKED` (`revokedReason = 'TOKEN_REUSE_DETECTED'`), invalidates cache, clears cookies, and throws `401`.
  4. Checks session active status, expiration, `company.isActive`, `user.isActive`, and `device.status === 'APPROVED'`.
  5. Creates a new hashed `refresh_tokens` row, marks the current token used (`replacedById`), extends session `expiresAt` / `lastActivityAt` / `userAgent` / `ipAddress`, sets rotated `sw_erp_refresh_token` and `sw_erp_csrf_token` cookies, and returns a new `15m` `accessToken`.
  - Clears auth cookies on `401` / `403` token/session failures.
- **Auth / Rate Limit**: Refresh cookie + CSRF header. Subject to `deviceFlowRateLimiter`.
- **Headers**:
  - `Cookie: sw_erp_refresh_token=<token>; sw_erp_csrf_token=<csrf>`
  - `X-CSRF-Token: <csrf>`
  - `Origin: http://localhost:5173` (when sent from browser / origin-checked client)
- **Request Body**: None.
- **Success Response (`200 OK`)** *(plus rotated `Set-Cookie` headers for `sw_erp_refresh_token` and `sw_erp_csrf_token`)*:
```json
{
  "success": true,
  "message": "Session refreshed successfully",
  "data": {
    "accessToken": "<jwt:erp_access>",
    "expiresIn": 900,
    "sessionId": "uuid",
    "deviceId": "uuid",
    "user": {
      "id": "uuid",
      "fullName": "Rajesh Kumar",
      "roleId": 1
    }
  }
}
```
- **Errors**:
  - `401 Unauthorized`: Missing/malformed/unknown/expired/revoked refresh cookie, reuse detected (`"Refresh token reuse detected; session has been revoked"`), or unapproved/revoked device.
  - `403 Forbidden`: Invalid/missing CSRF token or disallowed `Origin`/`Referer`; or `"Company account is suspended"` / `"Account is deactivated"`.
  - `429 Too Many Requests`: Rate limit exceeded.

---

### 5.4 `POST /api/v1/auth/logout`
- **Purpose**: Logs out the current session, revoking its `user_sessions` row (`revokedReason: 'LOGOUT'`) and all unrevoked `refresh_tokens` for that session, invalidating the session cache, and clearing auth cookies.
- **Behavior**:
  - Accepts **either** a valid `Authorization: Bearer <erp_access>` token (even without cookies), **or** cookie authentication (`sw_erp_refresh_token` + CSRF validation), **or** both.
  - Whenever `sw_erp_refresh_token` is present or no valid Bearer `erp_access` session is verified, `assertCsrfValidForRequest` is enforced.
- **Auth**: Valid `erp_access` Bearer token and/or `sw_erp_refresh_token` cookie + `X-CSRF-Token` header.
- **Headers**:
  - Either `Authorization: Bearer <accessToken>`
  - Or `Cookie: sw_erp_refresh_token=<token>; sw_erp_csrf_token=<csrf>` and `X-CSRF-Token: <csrf>`
- **Request Body**: None.
- **Success Response (`200 OK`)** *(also emits `Set-Cookie` headers clearing `sw_erp_refresh_token` and `sw_erp_csrf_token`)*:
```json
{
  "success": true,
  "message": "Logged out successfully",
  "data": {
    "loggedOut": true
  }
}
```
- **Errors**:
  - `401 Unauthorized`: Invalid/expired Bearer token when no refresh cookie is provided.
  - `403 Forbidden`: Invalid/missing CSRF token or disallowed `Origin`/`Referer` during cookie-based or unauthenticated logout.

---

### 5.5 `POST /api/v1/auth/logout-all`
- **Purpose**: Immediately revokes **all** active sessions (`revokedReason: 'LOGOUT_ALL'`) and refresh tokens for the authenticated user across all their devices in the active company, purges user cache entries, and clears cookies.
- **Auth**: `authenticate` + `resolveCompany` (`erp_access` JWT, roles `1–6`).
- **Headers**: `Authorization: Bearer <accessToken>`.
- **Request Body**: None.
- **Success Response (`200 OK`)** *(also emits `Set-Cookie` headers clearing auth cookies)*:
```json
{
  "success": true,
  "message": "All active sessions revoked",
  "data": {
    "loggedOutAll": true
  }
}
```
- **Errors**: `401 Unauthorized`, `403 Forbidden`.

---

### 5.6 `POST /api/v1/auth/change-password`
- **Purpose**: Allows the currently authenticated user to change their own password and immediately invalidates all active sessions across every device.
- **Behavior**:
  - Rejects if `newPassword === currentPassword` (`400`).
  - Inside `withTenantTransaction`: loads active user, verifies `currentPassword` against Argon2id hash (`401` on mismatch), hashes `newPassword` with Argon2id, updates `users.password_hash`, and revokes all active `user_sessions` + `refresh_tokens` (`revokedReason: 'PASSWORD_CHANGED'`).
  - Purges in-memory user session cache and clears cookies. Client must re-authenticate (password + WebAuthn).
- **Auth**: `authenticate` + `resolveCompany` (`erp_access` JWT, roles `1–6`).
- **Headers**: `Authorization: Bearer <accessToken>`, `Content-Type: application/json`.
- **Request Body (`changePasswordBodySchema`, `.strict()`)**:
  - `currentPassword`: string, `1–128` chars (**required**)
  - `newPassword`: string, `8–128` chars (**required**, must differ from `currentPassword`)
```json
{
  "currentPassword": "OldPassword123!",
  "newPassword": "NewStrongPassword456!"
}
```
- **Success Response (`200 OK`)** *(also emits `Set-Cookie` headers clearing auth cookies)*:
```json
{
  "success": true,
  "message": "Password changed successfully. Please authenticate again on your device.",
  "data": {
    "changed": true
  }
}
```
- **Errors**:
  - `400 Bad Request`: `"New password must be different from your current password."`
  - `401 Unauthorized`: `"Current password is incorrect."`, missing/invalid JWT, or deactivated session.
  - `403 Forbidden`: Suspended company / deactivated account.
  - `422 Unprocessable Entity`: Invalid body fields or unknown properties.

---

### 5.7 `GET /api/v1/auth/me`
- **Purpose**: Returns the authenticated user's resolved identity, permissions, device ID, and session ID from the verified `erp_access` JWT.
- **Auth**: `authenticate` + `resolveCompany` (`erp_access` JWT, roles `1–6`).
- **Headers**: `Authorization: Bearer <accessToken>`.
- **Input**: None.
- **Success Response (`200 OK`)**:
```json
{
  "success": true,
  "data": {
    "id": "uuid",
    "email": "rajesh@precisionmoulds.com",
    "companyId": "uuid",
    "roleId": 1,
    "permissions": ["company:read", "company:update"],
    "deviceId": "uuid",
    "sessionId": "uuid"
  }
}
```
> Note: `email` is `null` for employee accounts (`roleId` `3–6`).
- **Errors**: `401 Unauthorized`, `403 Forbidden`.

---

## 6. Devices & WebAuthn Endpoints (`/api/v1/devices`)

### 6.1 `POST /api/v1/devices/enrollment/session`
- **Purpose**: Creates a restricted device enrollment session for an existing user who wants to enroll a **new or additional device** (Owner, Admin, or Employee) without holding an approved device JWT yet.
- **Behavior**: Verifies password and active flags via `authenticatePasswordForDeviceFlow`, issues a `10m` `device_enrollment` token, and stores a `5m` WebAuthn registration challenge (`ONBOARDING_REGISTRATION` if Owner with `0` company devices, otherwise `DEVICE_REGISTRATION`, omitting any `APPROVED`/`PENDING` credentials via `excludeCredentials`).
- **Auth / Rate Limit**: Public (password authenticated in body). Subject to `deviceFlowRateLimiter`.
- **Headers**: `Content-Type: application/json`.
- **Request Body (`enrollmentSessionBodySchema` — strict union)**:
  - **Owner / Admin**: `{ "email": string, "password": string (1–128), "deviceName"?: string (1–100) }`
  - **Employees**: `{ "companySlug": string (1–64), "username": string (1–64), "password": string (1–128), "deviceName"?: string (1–100) }`
```json
{
  "email": "admin@precisionmoulds.com",
  "password": "AdminPassword1!",
  "deviceName": "Admin Office MacBook"
}
```
- **Success Response (`200 OK`)**:
```json
{
  "success": true,
  "message": "Device enrollment session created",
  "data": {
    "status": "DEVICE_ENROLLMENT_REQUIRED",
    "enrollmentToken": "<jwt:device_enrollment>",
    "registrationOptions": { "...": "PublicKeyCredentialCreationOptionsJSON" },
    "expiresAt": "2026-11-27T04:40:13.000Z",
    "user": {
      "id": "uuid",
      "fullName": "Shop Admin",
      "roleId": 2
    }
  }
}
```
- **Errors**: `401` (`Invalid credentials`), `403` (suspended company / deactivated account), `422` (validation), `429`.

---

### 6.2 `POST /api/v1/devices/register` & `POST /api/v1/devices/register/options`
- **Purpose**: Generates fresh WebAuthn registration options for the authenticated enrollment actor (both routes invoke the exact same handler; `/register` is an alias for `/register/options`).
- **Auth / Rate Limit**: `authenticateDeviceFlow` accepting `device_enrollment` OR `erp_access`. Subject to `deviceFlowRateLimiter`.
- **Headers**: `Authorization: Bearer <enrollmentToken | accessToken>`, `Content-Type: application/json`.
- **Request Body (`registrationOptionsBodySchema`, optional `.strict()`)**:
  - `deviceName`: string, trimmed, `1–100` chars (optional)
```json
{
  "deviceName": "Shop Floor QC Tablet"
}
```
- **Success Response (`200 OK`)**:
```json
{
  "success": true,
  "message": "WebAuthn registration options generated",
  "data": {
    "options": { "...": "PublicKeyCredentialCreationOptionsJSON" },
    "challengeType": "DEVICE_REGISTRATION",
    "expiresAt": "2026-11-27T04:40:13.000Z"
  }
}
```
- **Errors**: `401 Unauthorized` (invalid/wrong token type or inactive user), `403 Forbidden` (suspended/deactivated), `422`, `429`.

---

### 6.3 `POST /api/v1/devices/register/verify`
- **Purpose**: Verifies the WebAuthn attestation response and registers the device credential.
- **Behavior**:
  - Extracts challenge from `clientDataJSON` and **atomically consumes** the single-use `ONBOARDING_REGISTRATION` / `DEVICE_REGISTRATION` challenge (`consumed_at IS NULL AND expires_at > NOW()`) in its own committed transaction before cryptographic verification.
  - Runs `@simplewebauthn/server` `verifyRegistrationResponse` (`expectedOrigin`, `expectedRPID`, `requireUserPresence: true`, `requireUserVerification: true`).
  - Inside `executeTenantTransaction`, locks active company row (`FOR UPDATE`):
    - **First company device & Owner (`roleId === 1 && companyDeviceCount === 0`)**: creates device as `APPROVED` (`trustedViaOnboarding: true`), updates `user.lastLoginAt`, creates `user_sessions` + hashed `refresh_tokens`, signs `15m` `accessToken`, and sets `sw_erp_refresh_token` + `sw_erp_csrf_token` cookies (`201`).
    - **All other devices** (2nd+ Owner device, any Admin, any Employee): creates device as `PENDING` (`trustedViaOnboarding: false`); issues **no** `accessToken` and **no** cookies (`201`).
- **Auth / Rate Limit**: `authenticateDeviceFlow` (`device_enrollment` OR `erp_access`). Subject to `deviceFlowRateLimiter`.
- **Headers**: `Authorization: Bearer <enrollmentToken | accessToken>`, `Content-Type: application/json`.
- **Request Body (`registrationVerifyBodySchema`, `.strict()`)**:
```json
{
  "deviceName": "Owner MacBook Pro",
  "response": {
    "id": "<base64url_credential_id>",
    "rawId": "<base64url_credential_id>",
    "type": "public-key",
    "authenticatorAttachment": "platform",
    "clientExtensionResults": {},
    "response": {
      "clientDataJSON": "<base64url>",
      "attestationObject": "<base64url>",
      "transports": ["internal"]
    }
  }
}
```
- **Success Response (`201 Created`)**:
  - **Initial Owner onboarding device** (`Set-Cookie` headers issued; `rawRefreshToken` stripped from body):
```json
{
  "success": true,
  "message": "Initial Owner device verified and trusted",
  "data": {
    "status": "APPROVED",
    "trustedViaOnboarding": true,
    "device": {
      "id": "uuid",
      "companyId": "uuid",
      "userId": "uuid",
      "credentialId": "<base64url>",
      "counter": 0,
      "deviceName": "Owner MacBook Pro",
      "authenticatorType": "singleDevice",
      "credentialBackedUp": false,
      "transports": ["internal"],
      "status": "APPROVED",
      "trustedViaOnboarding": true,
      "approvedBy": "uuid",
      "approvedAt": "2026-11-27T04:36:00.000Z",
      "rejectedBy": null,
      "rejectedAt": null,
      "revokedBy": null,
      "revokedAt": null,
      "registeredAt": "2026-11-27T04:36:00.000Z",
      "lastUsedAt": null,
      "createdAt": "2026-11-27T04:36:00.000Z",
      "updatedAt": "2026-11-27T04:36:00.000Z",
      "user": {
        "id": "uuid",
        "fullName": "Rajesh Kumar",
        "email": "rajesh@precisionmoulds.com",
        "username": null,
        "roleId": 1,
        "isActive": true
      }
    },
    "accessToken": "<jwt:erp_access>",
    "expiresIn": 900,
    "sessionId": "uuid",
    "user": { "id": "uuid", "fullName": "Rajesh Kumar", "roleId": 1 }
  }
}
```
  - **Additional / Non-first-Owner device** (no `accessToken`, no cookies):
```json
{
  "success": true,
  "message": "Device registered and awaiting Owner approval",
  "data": {
    "status": "PENDING",
    "trustedViaOnboarding": false,
    "device": { "...": "DeviceSummaryDto with status: 'PENDING'" }
  }
}
```
- **Errors**: `400` (malformed `clientDataJSON`), `401` (invalid/consumed/expired challenge or failed WebAuthn signature), `403`, `404`, `409` (duplicate `credential_id` or concurrent initial-onboarding race), `422`, `429`.

---

### 6.4 `POST /api/v1/devices/authenticate/options`
- **Purpose**: Re-generates WebAuthn assertion challenge options (`AUTHENTICATION`) scoped to the user's `APPROVED` devices.
- **Auth / Rate Limit**: `authenticateDeviceFlow([TOKEN_TYPE.DEVICE_AUTHENTICATION])`. Subject to `deviceFlowRateLimiter`.
- **Headers**: `Authorization: Bearer <authChallengeToken>`.
- **Request Body**: None.
- **Success Response (`200 OK`)**:
```json
{
  "success": true,
  "message": "WebAuthn authentication options generated",
  "data": {
    "options": { "...": "PublicKeyCredentialRequestOptionsJSON" },
    "expiresAt": "2026-11-27T04:40:13.000Z"
  }
}
```
- **Errors**: `401 Unauthorized`, `403 Forbidden` (`DEVICE_PENDING_APPROVAL`, `DEVICE_REVOKED`, `DEVICE_REJECTED`, `DEVICE_REGISTRATION_REQUIRED`), `429`.

---

### 6.5 `POST /api/v1/devices/authenticate/verify`
- **Purpose**: Completes WebAuthn login verification, creates an active server-side session + hashed refresh token, returns a `15m` `erp_access` JWT, and sets refresh/CSRF cookies.
- **Behavior**:
  - Atomically consumes single-use `AUTHENTICATION` challenge before verification.
  - Verifies device belongs to user/company and is `APPROVED` (if `PENDING`/`REVOKED`/`REJECTED`, throws `403` with machine code).
  - Runs `@simplewebauthn/server` `verifyAuthenticationResponse` (checks origin, RP ID, `requireUserVerification: true`, stored COSE public key, and monotonic `counter` anti-clone check).
  - Updates `user_devices.counter`, `user_devices.last_used_at`, and `users.last_login_at`, creates `user_sessions` + `refresh_tokens`, sets `sw_erp_refresh_token` + `sw_erp_csrf_token` cookies, and returns `accessToken` + `expiresIn` + `sessionId` + `deviceId`.
- **Auth / Rate Limit**: `authenticateDeviceFlow([TOKEN_TYPE.DEVICE_AUTHENTICATION])`. Subject to `deviceFlowRateLimiter`.
- **Headers**: `Authorization: Bearer <authChallengeToken>`, `Content-Type: application/json`.
- **Request Body (`authenticationVerifyBodySchema`, `.strict()`)**:
```json
{
  "response": {
    "id": "<base64url_credential_id>",
    "rawId": "<base64url_credential_id>",
    "type": "public-key",
    "authenticatorAttachment": "platform",
    "clientExtensionResults": {},
    "response": {
      "clientDataJSON": "<base64url>",
      "authenticatorData": "<base64url>",
      "signature": "<base64url>"
    }
  }
}
```
- **Success Response (`200 OK`)** *(plus `Set-Cookie` headers for `sw_erp_refresh_token` and `sw_erp_csrf_token`)*:
```json
{
  "success": true,
  "message": "Device authenticated successfully",
  "data": {
    "accessToken": "<jwt:erp_access>",
    "expiresIn": 900,
    "sessionId": "uuid",
    "deviceId": "uuid",
    "user": {
      "id": "uuid",
      "fullName": "Rajesh Kumar",
      "roleId": 1
    }
  }
}
```
- **Errors**: `400`, `401` (invalid/consumed challenge, unregistered credential, signature/counter clone failure), `403` (`DEVICE_*` / deactivated / suspended), `422`, `429`.

---

### 6.6 `GET /api/v1/devices/pending`
- **Purpose**: Lists all `PENDING` devices across the company awaiting Owner review, ordered newest-first (`registeredAt desc`).
- **Auth / Roles**: `authenticate` + `resolveCompany` + `authorize([USER_ROLES.OWNER])` (`roleId: 1` only).
- **Headers**: `Authorization: Bearer <ownerAccessToken>`.
- **Input**: None.
- **Success Response (`200 OK`)**: `{ "success": true, "data": [ /* DeviceSummaryDto[] with status: "PENDING" */ ] }`
- **Errors**: `401 Unauthorized`, `403 Forbidden` (non-Owner).

---

### 6.7 `GET /api/v1/devices`
- **Purpose**: Lists company devices with optional `status` and `userId` filters.
- **Auth / Roles**: `authenticate` + `resolveCompany` + `authorize([USER_ROLES.OWNER])` (`roleId: 1` only).
- **Headers**: `Authorization: Bearer <ownerAccessToken>`.
- **Query Parameters (`listDevicesQuerySchema`)**:
  - `status` (optional): `'PENDING' | 'APPROVED' | 'REJECTED' | 'REVOKED'`
  - `userId` (optional): UUID
- **Success Response (`200 OK`)**: `{ "success": true, "data": [ /* DeviceSummaryDto[] */ ] }`
- **Errors**: `401`, `403` (non-Owner), `422` (invalid query value).

---

### 6.8 `GET /api/v1/devices/:id`
- **Purpose**: Retrieves details of a single device within the Owner's company.
- **Auth / Roles**: `authenticate` + `resolveCompany` + `authorize([USER_ROLES.OWNER])` (`roleId: 1` only).
- **Path Params (`deviceIdParamsSchema`)**: `id` (UUID).
- **Success Response (`200 OK`)**: `{ "success": true, "data": { /* DeviceSummaryDto */ } }`
- **Errors**: `401`, `403`, `404` (`"Device not found in this company."`, including cross-tenant IDs), `422`.

---

### 6.9 `PATCH /api/v1/devices/:id/approve`
- **Purpose**: Approves a `PENDING` device so its owner can authenticate via WebAuthn.
- **Behavior**: Locks active company row (`FOR UPDATE`), re-verifies active Owner identity, checks `existing.status === 'PENDING'`, sets `APPROVED`, `approvedBy`, `approvedAt`.
- **Auth / Roles**: Active Owner (`roleId: 1`).
- **Path Params**: `id` (UUID).
- **Request Body**: None.
- **Success Response (`200 OK`)**: `{ "success": true, "message": "Device approved successfully", "data": { /* updated DeviceSummaryDto */ } }`
- **Errors**: `400` (`REJECTED` or `REVOKED`), `401`, `403`, `404`, `409` (`"Device is already approved."`), `422`.

---

### 6.10 `PATCH /api/v1/devices/:id/reject`
- **Purpose**: Rejects a `PENDING` device and revokes any linked sessions (`DEVICE_REJECTED`) + cache.
- **Behavior**: Locks company row, re-verifies active Owner, ensures status is `PENDING`, updates to `REJECTED` (`rejectedBy`, `rejectedAt`), revokes sessions via `revokeSessionsByDeviceInTx`, and invalidates device cache.
- **Auth / Roles**: Active Owner (`roleId: 1`).
- **Path Params**: `id` (UUID).
- **Request Body**: None.
- **Success Response (`200 OK`)**: `{ "success": true, "message": "Device rejected successfully", "data": { /* updated DeviceSummaryDto */ } }`
- **Errors**: `400` (`APPROVED` or `REVOKED`), `401`, `403`, `404`, `409` (`"Device is already rejected."`), `422`.

---

### 6.11 `PATCH /api/v1/devices/:id/revoke`
- **Purpose**: Permanently revokes an `APPROVED` or `PENDING` device and immediately terminates all its active sessions, refresh tokens, and cached JWT sessions.
- **Behavior**: Locks company row, re-verifies active Owner, checks not already `REVOKED` (`409`) or `REJECTED` (`400`), sets `REVOKED`, revokes all `user_sessions` + `refresh_tokens` for that device (`revokedReason: 'DEVICE_REVOKED'`), and invalidates device session cache so active `erp_access` JWTs and refresh tokens fail immediately.
- **Auth / Roles**: Active Owner (`roleId: 1`).
- **Path Params**: `id` (UUID).
- **Request Body**: None.
- **Success Response (`200 OK`)**: `{ "success": true, "message": "Device revoked successfully", "data": { /* updated DeviceSummaryDto */ } }`
- **Errors**: `400` (`"Cannot revoke a device that was already rejected."`), `401`, `403`, `404`, `409` (`"Device is already revoked."`), `422`.

---

## 7. Sessions Endpoints (`/api/v1/sessions`)

### 7.1 `GET /api/v1/sessions`
- **Purpose**: Lists all currently active, non-expired sessions for the authenticated user within the current company, ordered by `lastActivityAt DESC`, flagging the caller's own session with `isCurrent`.
- **Auth / Roles**: `authenticate` + `resolveCompany` (`erp_access` JWT, roles `1–6`, own sessions only).
- **Headers**: `Authorization: Bearer <accessToken>`.
- **Input**: None.
- **Success Response (`200 OK`)**:
```json
{
  "success": true,
  "data": [
    {
      "id": "uuid",
      "deviceId": "uuid",
      "status": "ACTIVE",
      "userAgent": "Mozilla/5.0 ...",
      "ipAddress": "::1",
      "lastActivityAt": "2026-11-27T04:36:10.000Z",
      "expiresAt": "2026-12-04T04:36:10.000Z",
      "createdAt": "2026-11-27T04:36:10.000Z",
      "isCurrent": true,
      "device": {
        "id": "uuid",
        "deviceName": "Owner MacBook Pro",
        "authenticatorType": "singleDevice",
        "status": "APPROVED"
      }
    }
  ]
}
```
- **Errors**: `401 Unauthorized`, `403 Forbidden`.

---

### 7.2 `DELETE /api/v1/sessions/:id`
- **Purpose**: Revokes a specific active session belonging to the authenticated user (e.g., signing out another lost/remote device, or signing out the current session).
- **Behavior**: Verifies `user_sessions` row belongs to `(companyId, userId)` and is `ACTIVE` (`404` otherwise, preventing cross-user/cross-tenant enumeration). Marks session `REVOKED` (`revokedReason: 'USER_SESSION_REVOKED'`), revokes its refresh tokens, invalidates cache, and clears cookies if `isCurrentSession === true`.
- **Auth / Roles**: `authenticate` + `resolveCompany` (`erp_access` JWT, roles `1–6`, own sessions only).
- **Path Params (`sessionIdParamsSchema`)**: `id` (UUID).
- **Success Response (`200 OK`)**:
```json
{
  "success": true,
  "message": "Session revoked successfully",
  "data": {
    "revokedSessionId": "uuid",
    "isCurrentSession": false
  }
}
```
- **Errors**: `401 Unauthorized`, `403 Forbidden`, `404 Not Found` (`"Session not found for this user."` or `"Session is already revoked or expired."`), `422`.

---

## 8. Companies Endpoints (`/api/v1/companies`)

### 8.1 `GET /api/v1/companies/me`
- **Purpose**: Retrieves profile details of the authenticated user's verified company tenant.
- **Auth / Roles**: `authenticate` + `resolveCompany` (`erp_access` JWT, roles `1–6`).
- **Headers**: `Authorization: Bearer <accessToken>`.
- **Input**: None.
- **Success Response (`200 OK`)**:
```json
{
  "success": true,
  "data": {
    "id": "uuid",
    "name": "Precision Moulds Pvt Ltd",
    "slug": "precision-moulds",
    "industry": "CNC & Mould Manufacturing",
    "address": "Plot 42, Industrial Estate, Bengaluru",
    "phone": "+91-80-40001234",
    "email": "info@precisionmoulds.com",
    "isActive": true,
    "createdAt": "2026-11-27T04:30:00.000Z",
    "updatedAt": "2026-11-27T04:30:00.000Z"
  }
}
```
- **Errors**: `401 Unauthorized`, `403 Forbidden`, `404 Not Found`.

---

### 8.2 `PATCH /api/v1/companies/me`
- **Purpose**: Partially updates profile fields for the authenticated user's verified company. Note that `slug` and `isActive` cannot be modified here.
- **Auth / Roles**: `authenticate` + `resolveCompany` + `authorize([USER_ROLES.OWNER, USER_ROLES.ADMIN])` (`roleId` `1` or `2` only).
- **Headers**: `Authorization: Bearer <accessToken>`, `Content-Type: application/json`.
- **Request Body (`updateCompanyBodySchema`, `.strict()`, at least 1 field required)**:
  - `name`: string, trimmed, `2–150` chars (optional)
  - `industry`: string (`1–100`) or `null` (optional)
  - `address`: string (`1–300`) or `null` (optional)
  - `phone`: string (`5–30`) or `null` (optional)
  - `email`: valid email (lowercase) or `null` (optional)
```json
{
  "industry": "Precision Aerospace & Moulds",
  "phone": "+91-80-40009999"
}
```
- **Success Response (`200 OK`)**:
```json
{
  "success": true,
  "message": "Company details updated successfully",
  "data": {
    "id": "uuid",
    "name": "Precision Moulds Pvt Ltd",
    "slug": "precision-moulds",
    "industry": "Precision Aerospace & Moulds",
    "address": "Plot 42, Industrial Estate, Bengaluru",
    "phone": "+91-80-40009999",
    "email": "info@precisionmoulds.com",
    "isActive": true,
    "createdAt": "2026-11-27T04:30:00.000Z",
    "updatedAt": "2026-11-27T04:38:00.000Z"
  }
}
```
- **Errors**: `401`, `403` (Employees `3–6`), `404`, `422` (empty object `{}` or invalid/unknown keys).

---

## 9. Users Endpoints (`/api/v1/users`)

### 9.1 `GET /api/v1/users`
- **Purpose**: Lists all users within the active company, ordered by `roleId ASC, createdAt ASC` (`passwordHash` never returned).
- **Auth / Roles**: `authenticate` + `resolveCompany` + `authorize([USER_ROLES.OWNER, USER_ROLES.ADMIN])` (`roleId` `1` or `2`).
- **Headers**: `Authorization: Bearer <accessToken>`.
- **Input**: None.
- **Success Response (`200 OK`)**:
```json
{
  "success": true,
  "data": [
    {
      "id": "uuid",
      "companyId": "uuid",
      "roleId": 1,
      "email": "rajesh@precisionmoulds.com",
      "username": null,
      "fullName": "Rajesh Kumar",
      "isActive": true,
      "lastLoginAt": "2026-11-27T04:36:00.000Z",
      "createdAt": "2026-11-27T04:30:00.000Z",
      "updatedAt": "2026-11-27T04:36:00.000Z"
    }
  ]
}
```
- **Errors**: `401 Unauthorized`, `403 Forbidden`.

---

### 9.2 `GET /api/v1/users/:id`
- **Purpose**: Retrieves a single user record inside the active company.
- **Auth / Roles**: `authenticate` + `resolveCompany` + `authorize([USER_ROLES.OWNER, USER_ROLES.ADMIN])` (`roleId` `1` or `2`).
- **Path Params (`userIdParamsSchema`)**: `id` (UUID).
- **Success Response (`200 OK`)**: `{ "success": true, "data": { /* UserPublicRecord */ } }`
- **Errors**: `401`, `403`, `404` (`"User not found in this company."`), `422`.

---

### 9.3 `POST /api/v1/users`
- **Purpose**: Creates a new Admin or Employee user inside the caller's company according to the strict account creation hierarchy (`Owner -> Admin (2)` only; `Admin -> Employees (3–6)` only). Newly created users still require WebAuthn device enrollment + Owner approval before they can obtain an ERP session.
- **Auth / Roles**: `authenticate` + `resolveCompany` (`usersService` enforces `CREATION_PERMISSIONS`; `roleId` `1` creates `2`, `roleId` `2` creates `3–6`).
- **Headers**: `Authorization: Bearer <accessToken>`, `Content-Type: application/json`.
- **Request Body (`createUserBodySchema`, `.strict()`)**:
  - `roleId`: integer `1–6` (**required**; `1` always rejected with `403` by `CREATION_PERMISSIONS`)
  - `fullName`: string, trimmed, `2–120` chars (**required**)
  - `password`: string, `8–128` chars (**required**)
  - When `roleId === 2` (Admin): `email` (**required**, valid email lowercase) and `username` (**must be omitted**)
  - When `roleId` is `3–6` (Employee): `username` (**required**, `3–64` chars `/^[a-zA-Z0-9._-]+$/`) and `email` (**must be omitted**)
```json
{
  "roleId": 2,
  "fullName": "Anita Sharma",
  "email": "anita@precisionmoulds.com",
  "password": "AdminStrongPassword1!"
}
```
```json
{
  "roleId": 5,
  "fullName": "Karthik QC",
  "username": "karthik.qc",
  "password": "EmployeeStrongPassword1!"
}
```
- **Success Response (`201 Created`)**: `{ "success": true, "message": "User created successfully", "data": { /* UserPublicRecord */ } }`
- **Errors**: `400`, `401`, `403` (hierarchy violation, e.g., Owner creating employee directly or Admin creating Admin/Owner), `409` (duplicate global `email` or per-company `username`), `422`.

---

### 9.4 `PATCH /api/v1/users/:id/deactivate`
- **Purpose**: Deactivates a user (`isActive: false`) and immediately revokes all of that user's active sessions (`USER_DEACTIVATED`), refresh tokens, and cached JWT sessions.
- **Rules**: Active Owner cannot be deactivated directly (`403`); Admins cannot deactivate other Admins (`403`).
- **Auth / Roles**: `authenticate` + `resolveCompany` + `authorize([USER_ROLES.OWNER, USER_ROLES.ADMIN])`.
- **Path Params**: `id` (UUID).
- **Request Body**: None.
- **Success Response (`200 OK`)**: `{ "success": true, "message": "User deactivated successfully", "data": { /* UserPublicRecord with isActive: false */ } }`
- **Errors**: `401`, `403`, `404`, `422`.

---

### 9.5 `PATCH /api/v1/users/:id/role`
- **Purpose**: Updates a user's `roleId` (and switches identifier between `email` and `username` when moving between Admin `2` and Employee `3–6`) and immediately revokes all of the target user's active sessions (`ROLE_CHANGED`), refresh tokens, and cache entries.
- **Rules**:
  - Cannot assign `roleId: 1` (`403`) or change the active Owner's role (`403` — use `/transfer-ownership`).
  - Admins can only change employees among employee roles `3–6` (`403` if target is Admin or `input.roleId === 2`).
- **Auth / Roles**: `authenticate` + `resolveCompany` + `authorize([USER_ROLES.OWNER, USER_ROLES.ADMIN])`.
- **Path Params**: `id` (UUID).
- **Request Body (`updateUserRoleBodySchema`, `.strict()`)**:
  - `roleId`: integer `1–6` (**required**)
  - `email`: valid lowercase email (optional; **required** if promoting employee -> Admin and user has no `email`)
  - `username`: string `3–64` `/^[a-zA-Z0-9._-]+$/` (optional; **required** if demoting Admin -> employee and user has no `username`)
```json
{
  "roleId": 3,
  "username": "karthik.prog"
}
```
- **Success Response (`200 OK`)**: `{ "success": true, "message": "User role updated successfully", "data": { /* updated UserPublicRecord */ } }`
- **Errors**: `400` (missing email/username during Admin<->Employee transition), `401`, `403`, `404`, `409` (duplicate email/username), `422`.

---

### 9.6 `DELETE /api/v1/users/:id`
- **Purpose**: Permanently deletes a user record (cascading `user_devices`, `webauthn_challenges`, `user_sessions`, and `refresh_tokens` via foreign keys) and invalidates the user's in-memory session cache.
- **Rules**: Active Owner cannot be deleted directly (`403`); Admins cannot delete Admin accounts (`403`).
- **Auth / Roles**: `authenticate` + `resolveCompany` + `authorize([USER_ROLES.OWNER, USER_ROLES.ADMIN])`.
- **Path Params**: `id` (UUID).
- **Request Body**: None.
- **Success Response (`200 OK`)**:
```json
{
  "success": true,
  "message": "User deleted successfully",
  "data": null
}
```
- **Errors**: `401`, `403`, `404`, `422`.

---

### 9.7 `POST /api/v1/users/transfer-ownership`
- **Purpose**: Atomically transfers company ownership from the current active Owner (`roleId: 1`) to an active **Employee (`roleId` `3–6`)** inside the same verified company, preserving single-Owner invariants (`idx_users_one_owner_per_company`) and revoking all active sessions for **both** accounts (`OWNERSHIP_TRANSFER`).
- **Behavior**:
  1. Verifies caller `roleId === 1` (`403` otherwise) and `newOwnerId !== actorUserId` (`409` otherwise).
  2. Locks company row (`FOR UPDATE`), re-verifies caller is still active Owner (`403` on stale token race).
  3. Verifies target exists in same company (`404`), is active (`400`), is not already Owner (`409`), and is not Admin (`403` — Admin must be demoted to employee first).
  4. Checks `newOwnerEmail` availability (`409` if in use).
  5. Demotes current Owner to `roleId: 2` (`Admin`), promotes target employee to `roleId: 1` (`Owner`, `email: newOwnerEmail`, `username: null`), revokes all sessions & refresh tokens for both users, and invalidates caches for both users.
- **Auth / Roles**: Active Owner (`roleId: 1` verified in `usersService`).
- **Headers**: `Authorization: Bearer <ownerAccessToken>`, `Content-Type: application/json`.
- **Request Body (`transferOwnershipBodySchema`, `.strict()`)**:
  - `newOwnerId`: UUID (**required**)
  - `newOwnerEmail`: valid email, trimmed, lowercase (**required**)
```json
{
  "newOwnerId": "uuid-of-active-employee",
  "newOwnerEmail": "newowner@precisionmoulds.com"
}
```
- **Success Response (`200 OK`)**:
```json
{
  "success": true,
  "message": "Ownership transferred successfully",
  "data": {
    "previousOwnerId": "uuid",
    "newOwnerId": "uuid-of-active-employee",
    "roleId": 1
  }
}
```
- **Errors**: `400` (inactive target), `401`, `403` (caller not active Owner or target is Admin), `404` (target/company not found), `409` (self-transfer, target already Owner, email conflict), `422`.

---

## 10. Customers Endpoints (`/api/v1/customers`)

All customer endpoints require `authenticate` (`erp_access` JWT) + `resolveCompany` and enforce PostgreSQL `FORCE ROW LEVEL SECURITY` (`customers`, `company_sequences`). See [CUSTOMER_MODULE_API.md](file:///c:/single-window-erp/sw-erp-backend/docs/CUSTOMER_MODULE_API.md) for full schemas and examples.

- `POST /api/v1/customers` — Roles `1, 2` (`201 Created`): Creates a customer with concurrency-safe per-company `customerCode` (`CUST-000001`, ...), normalizes GSTIN/PAN/email, enforces per-company GSTIN uniqueness (`409`), and rejects client `companyId`/`customerCode` (`422`).
- `GET /api/v1/customers` — Roles `1, 2, 3, 6` (`200 OK`): Paginated list (`page`, `limit`, `search`, `status` default `ACTIVE` / `INACTIVE` / `ALL`, `customerType`, `city`, `state`, `gstin`, `sortBy`, `sortOrder`).
- `GET /api/v1/customers/:id` — Roles `1, 2, 3, 6` (`200 OK`): Full customer details including `billingAddress`, `shippingAddress`, and audit fields (`404` if missing or owned by another tenant).
- `PATCH /api/v1/customers/:id` — Roles `1, 2` (`200 OK`): Partial update (`400` on empty `{}` body, `409` on duplicate GSTIN, `422` on immutable fields like `customerCode`/`companyId`).
- `DELETE /api/v1/customers/:id` — Roles `1, 2` (`200 OK`): Soft-archives (`status = "INACTIVE"`, `archivedAt = NOW()`) without physical deletion; idempotent.

---

## 11. Machines & Maintenance Endpoints (`/api/v1/machines`)

All machine and maintenance endpoints require `authenticate` (`erp_access` JWT) + `resolveCompany` and enforce PostgreSQL `FORCE ROW LEVEL SECURITY` (`machines`, `machine_status_history`, `machine_maintenance_records`, `company_sequences`). See [MACHINE_MODULE_API.md](file:///c:/single-window-erp/sw-erp-backend/docs/MACHINE_MODULE_API.md) for full schemas, specification structure, and workflow rules.

- `POST /api/v1/machines` — Roles `1, 2` (`201 Created`): Registers a machine with concurrency-safe per-company `machineCode` (`MCH-000001`, ...), validated `specifications` JSONB, non-negative decimal `purchaseCost`, calendar date ordering checks, case-insensitive per-company `serialNumber` uniqueness (`409`), and initial `ACTIVE` status history entry.
- `GET /api/v1/machines` — Roles `1, 2, 3` (`200 OK`): Paginated machine list (`page`, `limit`, `search`, `machineType`, `machineCategory`, `manufacturer`, `locationName`, `status`, `includeArchived`, `sortBy`, `sortOrder`), excluding archived machines by default.
- `GET /api/v1/machines/:id` — Roles `1, 2, 3` (`200 OK`): Full machine details including specifications and `maintenanceSummary` (included only when actual maintenance records exist).
- `PATCH /api/v1/machines/:id` — Roles `1, 2` (`200 OK`): Partial metadata/specification update (merges `specifications` sub-keys; rejects `status`, `machineCode`, `companyId`).
- `DELETE /api/v1/machines/:id` — Roles `1, 2` (`200 OK`): Soft-archives (`status = "INACTIVE"`, `archivedAt = NOW()`), preserving `machineCode`, status history, and maintenance history; idempotent.
- `PATCH /api/v1/machines/:id/restore` — Roles `1, 2` (`200 OK`): Restores an archived/inactive machine to `ACTIVE` (`409` if `DECOMMISSIONED`).
- `PATCH /api/v1/machines/:id/status` — Roles `1, 2` (`200 OK`): Controlled lifecycle status workflow (`ACTIVE`, `INACTIVE`, `UNDER_MAINTENANCE`, `BREAKDOWN`, `DECOMMISSIONED`), requiring `reason` for `BREAKDOWN`, `UNDER_MAINTENANCE`, and `DECOMMISSIONED` and appending immutable `machine_status_history`.
- `GET /api/v1/machines/:id/status-history` — Roles `1, 2, 3` (`200 OK`): Paginated audit log of machine status changes.
- `POST /api/v1/machines/:id/maintenance` — Roles `1, 2` (`201 Created`): Logs `PREVENTIVE`, `BREAKDOWN`, `REPAIR`, `INSPECTION`, or `OTHER` maintenance without altering `machines.status` silently.
- `GET /api/v1/machines/:id/maintenance` — Roles `1, 2, 3` (`200 OK`): Paginated maintenance history with type, status, and date-range filters.
- `GET /api/v1/machines/:id/maintenance/:maintenanceId` — Roles `1, 2, 3` (`200 OK`): Single maintenance record scoped to both tenant and `:id`.
- `PATCH /api/v1/machines/:id/maintenance/:maintenanceId` — Roles `1, 2` (`200 OK`): Updates `OPEN` / `IN_PROGRESS` records (`COMPLETED` / `CANCELLED` records are immutable).

---

## 12. Tools Endpoints (`/api/v1/tools`)

All tool endpoints require `authenticate` (`erp_access` JWT) + `resolveCompany` and enforce PostgreSQL `FORCE ROW LEVEL SECURITY` across `tools`, `tool_allocations`, and `tool_history`. Each row in `tools` represents one individual physical cutting tool (`TOOL-000001`, ...). See [TOOL_MODULE_API.md](file:///c:/single-window-erp/sw-erp-backend/docs/TOOL_MODULE_API.md) for full schemas and lifecycle rules.

- `POST /api/v1/tools`, `GET /api/v1/tools`, `GET /api/v1/tools/:id`, `PATCH /api/v1/tools/:id`, `DELETE /api/v1/tools/:id` — Individual physical tool (`TOOL-000001`) CRUD, filterable search (`subType`, `isoGroup`, `lifeStatus`), and soft-retirement (`status = "RETIRED"`).
- `PATCH /api/v1/tools/:id/condition`, `PATCH /api/v1/tools/:id/status` — Audited condition and lifecycle status transitions (`IN_USE` blocked from manual assignment).
- `POST /api/v1/tools/:id/life/consume`, `POST /api/v1/tools/:id/life/adjustments`, `GET /api/v1/tools/:id/life/history` — Row-locked (`FOR UPDATE`) atomic decimal life consumption (with `sourceId` idempotency) and manual adjustments.
- `POST /api/v1/tools/:id/resharpening`, `GET /api/v1/tools/:id/resharpening-history`, `GET /api/v1/tools/:id/history` — Resharpening/refurbishment logs (with additive `lifeRestoredHours`) and unified paginated tool timeline (`tool_history`).

---

## 13. Work Orders Endpoints (`/api/v1/work-orders`)

All Work Order endpoints require `authenticate` (`erp_access` JWT) + `resolveCompany` and enforce PostgreSQL `FORCE ROW LEVEL SECURITY` (`work_orders`, `work_order_parts`, `customers`, `company_sequences`) alongside composite `(company_id, customer_id)` and `(company_id, work_order_id)` foreign keys. See [WORK_ORDER_MODULE_API.md](file:///c:/single-window-erp/sw-erp-backend/docs/WORK_ORDER_MODULE_API.md) and [WORK_ORDER_OPENAPI.yaml](file:///c:/single-window-erp/sw-erp-backend/docs/WORK_ORDER_OPENAPI.yaml).

- `POST /api/v1/work-orders`, `GET /api/v1/work-orders`, `GET /api/v1/work-orders/summary`, `GET /api/v1/work-orders/:id`, `PATCH /api/v1/work-orders/:id` — Roles `1, 2` write; `1–6` read. Atomic `WO-000001` sequencing, empty `DRAFT` supported (`dueDate` optional order-level reference), restricted edit (`dueDate`, `customerPoNumber`, `customerPoDate`, `notes`) in `RELEASED`, read-only in `CANCELLED`; `priority` and overdue metrics derive from active `work_order_parts`.
- `POST /api/v1/work-orders/:id/release`, `POST /api/v1/work-orders/:id/cancel` — Roles `1, 2`. Row-locked lifecycle transitions (`>= 1` active part + active customer required for release; `cancellationReason` required for cancel).
- `GET /api/v1/work-orders/:id/parts`, `GET /api/v1/work-orders/:id/parts/:partId`, `POST /api/v1/work-orders/:id/parts`, `PATCH /api/v1/work-orders/:id/parts/:partId`, `DELETE /api/v1/work-orders/:id/parts/:partId` — Parent-row-locked part line management with independent required per-part `priority` (`STRICT` | `FLEXIBLE` | `URGENT`) and `dueDate` (`>= orderDate`), unit-specific quantity checks, and `DRAFT`-only soft-archive on `DELETE`.

---

## 14. GSTIN Lookup Cache (`/api/v1/gst`) & Shift Management (`/api/v1/shifts`)

See [GST_AND_SHIFT_MANAGEMENT_API.md](file:///c:/single-window-erp/sw-erp-backend/docs/GST_AND_SHIFT_MANAGEMENT_API.md) and [GST_SHIFT_OPENAPI.yaml](file:///c:/single-window-erp/sw-erp-backend/docs/GST_SHIFT_OPENAPI.yaml).

- `GET /api/v1/gst/lookup/:gstin` — Roles `1, 2`. Validates & normalizes GSTIN (`trim().toUpperCase()`), queries tenant-scoped `gst_cache` (`FORCE ROW LEVEL SECURITY`), and leaves external paid provider integration disabled (`DisabledExternalGstProvider`). Creating/updating a Customer transactionally persists `MANUAL` / `UNVERIFIED` entries into `gst_cache` without overwriting `VERIFIED` entries.
- `GET/POST/PATCH /api/v1/shifts/definitions`, `GET/PUT /api/v1/shifts/templates`, `POST /api/v1/shifts/templates/apply`, `GET/POST /api/v1/shifts/schedules`, `PUT /api/v1/shifts/schedules/override`, `GET /api/v1/shifts/timeline` — Role `1` (Owner) read/monitor; Role `2` (Admin) manage. Supports overnight shifts (`endTime < startTime`), historical schedule snapshots, weekend rules, date overrides, midnight-aware overlap checks, and 24-hour machine timeline segmentation.
