# Tool Management API Documentation (Single Physical Tool Architecture)

Base path: `/api/v1/tools`

All endpoints require:
- Valid `Authorization: Bearer <accessToken>` (`tokenType: "erp_access"` from `/api/v1/devices/register/verify` or `/api/v1/devices/authenticate/verify`)
- Verified company access (`resolveCompany`)
- PostgreSQL `FORCE ROW LEVEL SECURITY` (`app.current_company_id`)

---

## 1. Architecture Overview

Every row in the `tools` table represents **one individual physical cutting tool** owned by the company (no separate Tool Definition -> Tool Instance hierarchy):

- **Owning multiple identical tools**: If a shop owns five identical 10 mm Carbide End Mills, `POST /api/v1/tools` is called once per physical tool, yielding five separate rows (`TOOL-000001` through `TOOL-000005`), each with independent `serialNumber`, `remainingLifeHours`, `toolCondition`, `status`, and audit history.
- **Physical specification columns**: `subType`, `d1Mm`, `rMm`, `flutes`, `apMaxMm`, `lReachMm`, `d2ShankMm`, `oalMm`, `substrate`, `coating`, `helixDeg`, `coolant`, `isoGroups` (`["P","M",...]`).
- **Prepared Allocation Schema (`tool_allocations`)**: Schema and tenant-isolated FK (`tools -> tool_allocations`) are prepared for future `production_operations` integration. No allocation endpoints are exposed yet.
- **Unified Append-Only Audit Log (`tool_history`)**: All lifecycle, life consumption/adjustment, condition, status, resharpening/refurbishment, and retirement events are recorded atomically in `tool_history` (DB privileges disallow runtime `UPDATE`/`DELETE`).

---

## 2. Role Access Matrix

| Role | `roleId` | Read Tools & History (`GET`) | Create / Manage / Life / Resharpening / Retire |
| :--- | :---: | :---: | :---: |
| **Owner** | `1` | Yes | Yes |
| **Admin** | `2` | Yes | Yes |
| **Programmer / Planner** | `3` | Yes | No (`403`) |
| **Shop Floor IC** | `4` | No (`403`) | No (`403`) |
| **QC** | `5` | No (`403`) | No (`403`) |
| **Dispatch** | `6` | No (`403`) | No (`403`) |

---

## 3. Enumerations

- **`subType`**: `END_MILL`, `FACE_MILL`, `BALL_NOSE`, `DRILL`, `REAMER`, `TAP`, `BORING_BAR`, `TURNING_INSERT`, `MILLING_INSERT`, `THREADING_TOOL`, `CHAMFER_MILL`, `OTHER`
- **`substrate`**: `CARBIDE`, `HSS`, `COBALT_HSS`, `CERMET`, `CERAMIC`, `CBN`, `PCD`, `OTHER`
- **`coating`**: `UNCOATED`, `TIN`, `TICN`, `TIALN`, `ALTIN`, `ALCRN`, `DLC`, `DIAMOND`, `OTHER`
- **`coolant`**: `YES`, `NO`, `THROUGH_SPINDLE`, `FLOOD`, `MIST`
- **`isoGroups`** (`string[]`): `P`, `M`, `K`, `N`, `S`, `H`
- **`toolCondition`**: `NEW`, `USED`, `RESHARPENED`, `REFURBISHED`, `DAMAGED`
- **`status`**: `AVAILABLE`, `IN_USE` *(reserved for future production allocation)*, `UNDER_RESHARPENING`, `DAMAGED`, `RETIRED`, `LOST`
- **`lifeStatus` (computed)**: `EXHAUSTED` (`<= 0`), `LOW` (`> 0` and `<= lowLifeHoursThreshold`, default `10.00h`), `HEALTHY`
- **`tool_history.eventType`**: `REGISTRATION`, `CONSUMPTION`, `ADJUSTMENT`, `RESET`, `CONDITION_CHANGE`, `STATUS_CHANGE`, `RESHARPENING`, `REFURBISHMENT`, `RETIREMENT`, `ALLOCATION`, `RELEASE`

---

## 4. Endpoints

### 4.1 `POST /api/v1/tools` — Create Physical Tool (`201 Created`)

Creates one physical tool record with concurrency-safe per-company `toolCode` (`TOOL-000001`), derives `companyId` and `createdBy` from the authenticated context, validates geometry (`apMaxMm <= lReachMm <= oalMm`, `flutes` disallowed for non-fluted turning/insert types), sets initial status to `AVAILABLE`, and logs a `REGISTRATION` event in `tool_history`.

Client-supplied `companyId`, `toolCode`, `createdBy`, `status` are rejected (`422`).

```json
{
  "toolName": "Carbide End Mill",
  "subType": "END_MILL",
  "serialNumber": "EM-001",
  "d1Mm": "10.000",
  "rMm": "0.000",
  "flutes": 4,
  "apMaxMm": "5.000",
  "lReachMm": "25.000",
  "d2ShankMm": "10.000",
  "oalMm": "75.000",
  "substrate": "CARBIDE",
  "coating": "TIALN",
  "helixDeg": "30.00",
  "coolant": "YES",
  "isoGroups": ["P", "M"],
  "remainingLifeHours": "100.00",
  "toolCondition": "NEW",
  "notes": "Main VMC roughing mill"
}
```

### 4.2 `GET /api/v1/tools` — List Physical Tools (`200 OK`)

Query filters: `page`, `limit`, `search` (matches `toolCode`, `toolName`, `serialNumber`), `subType`, `substrate`, `coating`, `coolant`, `isoGroup`, `toolCondition`, `status` (`ALL` or specific status), `lifeStatus` (`ALL | HEALTHY | LOW | EXHAUSTED`), `lowLifeHoursThreshold` (default `10`), `includeArchived` (`true | false`, default `false` excludes `RETIRED`/`LOST`), `sortBy` (`toolCode | toolName | subType | remainingLifeHours | toolCondition | status | createdAt | updatedAt`), `sortOrder` (`asc | desc`).

### 4.3 `GET /api/v1/tools/:id` — Get Physical Tool Details (`200 OK`)

Returns full physical specifications, remaining life, `lifeStatus`, condition, status, and audit timestamps (`404` if missing or owned by another tenant).

### 4.4 `PATCH /api/v1/tools/:id` — Update Physical Tool Metadata & Specifications (`200 OK`)

Partial update of name, serial number, physical specifications, coolant, ISO groups, and notes. Direct mutation of `remainingLifeHours`, `toolCondition`, `status`, `toolCode`, or `companyId` is rejected (`422`).

### 4.5 `DELETE /api/v1/tools/:id` — Soft-Retire Physical Tool (`200 OK`)

Sets `status = "RETIRED"` and `archivedAt = NOW()`, preserving the record and all `tool_history` rows. Appends a `RETIREMENT` history entry. Rejects `IN_USE` tools (`409`); idempotent if already `RETIRED`.

### 4.6 `PATCH /api/v1/tools/:id/condition` — Update Tool Condition (`200 OK`)

Body: `{ "toolCondition": "USED" | "RESHARPENED" | "REFURBISHED" | "DAMAGED", "remarks": "..." }` (`reason` accepted as alias). Validates allowed transitions and appends a `CONDITION_CHANGE` event. Does **not** alter `remainingLifeHours`.

### 4.7 `PATCH /api/v1/tools/:id/status` — Update Tool Status (`200 OK`)

Body: `{ "status": "AVAILABLE" | "UNDER_RESHARPENING" | "DAMAGED" | "RETIRED" | "LOST", "remarks": "..." }` (`reason` accepted as alias). Manual assignment to `IN_USE` is blocked (`409`). Appends a `STATUS_CHANGE` event.

### 4.8 `POST /api/v1/tools/:id/life/consume` — Consume Remaining Tool Life (`201 Created`)

Acquires a PostgreSQL `FOR UPDATE` row lock on `tools` to guarantee race-free atomic consumption on that individual tool only.

Body: `{ "actualUsageHours": "4.50", "reference": "OP-10", "sourceId": "<uuid>", "employeeId": "<uuid>", "remarks": "Roughing cycle" }` (`consumedHours` and `reason` aliases accepted).
- Rejects over-consumption (`actualUsageHours > remainingLifeHours` -> `409`).
- Rejects consumption while `RETIRED`, `LOST`, `DAMAGED`, or `UNDER_RESHARPENING` (`409`).
- Enforces optional `sourceId` idempotency (`409` on duplicate).
- Appends a `CONSUMPTION` row to `tool_history` with `remainingLifeBefore`, `remainingLifeAfter`, and `actualUsageHours`.

### 4.9 `POST /api/v1/tools/:id/life/adjustments` — Adjust Remaining Tool Life (`201 Created`)

Body: `{ "adjustmentType": "INCREASE" | "DECREASE" | "SET", "adjustmentHours": "10.00", "remarks": "..." }`. Rejects negative final balance (`409`). Logs `ADJUSTMENT` (`INCREASE`/`DECREASE`) or `RESET` (`SET`).

### 4.10 `GET /api/v1/tools/:id/life/history` — Get Tool Life History (`200 OK`)

Paginated `tool_history` filtered to life-affecting events (`REGISTRATION`, `CONSUMPTION`, `ADJUSTMENT`, `RESET`, `RESHARPENING`, `REFURBISHMENT`). Supports `fromDate`, `toDate`, `sortOrder`.

### 4.11 `POST /api/v1/tools/:id/resharpening` — Log Resharpening / Refurbishment (`201 Created`)

Body:
```json
{
  "serviceType": "RESHARPENING",
  "serviceDate": "2026-11-28",
  "serviceProvider": "Precision Regrind Co",
  "cost": "500.00",
  "currencyCode": "INR",
  "lifeRestoredHours": "60.00",
  "markAvailable": true,
  "remarks": "Flute regrind and PVD recoat"
}
```
- Preserves all prior usage history.
- Sets `toolCondition` to `RESHARPENED` (or `REFURBISHED`).
- Restores life additively (`remainingLifeAfter = remainingLifeBefore + lifeRestoredHours`) when provided.
- Transitions `UNDER_RESHARPENING` / `DAMAGED` -> `AVAILABLE` when `markAvailable: true`.

### 4.12 `GET /api/v1/tools/:id/resharpening-history` — Get Resharpening History (`200 OK`)

Paginated `tool_history` filtered to `RESHARPENING` and `REFURBISHMENT` events.

### 4.13 `GET /api/v1/tools/:id/history` — Get Unified Tool History (`200 OK`)

Paginated chronological audit stream of all events for `:id`. Supports `page`, `limit`, `eventType`, `fromDate`, `toDate`, `sortOrder`.
