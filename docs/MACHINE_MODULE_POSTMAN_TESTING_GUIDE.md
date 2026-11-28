# Machine Management Module — Postman Testing Guide

Base URL: `http://localhost:5000/api/v1`  
Required Headers for Authenticated Requests:
- `Authorization: Bearer <accessToken>`
- `Content-Type: application/json` (for `POST` / `PATCH`)

---

## Step 1: Create Machine (`POST /machines`) — Owner / Admin

```json
{
  "machineName": "VMC Machine 01",
  "machineType": "VMC",
  "machineCategory": "MILLING",
  "manufacturer": "Haas",
  "model": "VF-2",
  "serialNumber": "SN12345",
  "description": "Vertical machining center",
  "locationName": "Production Floor 1",
  "purchaseDate": "2024-12-20",
  "installationDate": "2025-01-10",
  "commissioningDate": "2025-01-15",
  "warrantyStartDate": "2025-01-15",
  "warrantyEndDate": "2027-01-14",
  "specifications": {
    "axes": 3,
    "xTravelMm": 762,
    "yTravelMm": 406,
    "zTravelMm": 508,
    "spindleMaxRpm": 8100,
    "toolMagazineCapacity": 20,
    "controllerModel": "Haas NGC"
  },
  "purchaseCost": "4500000.00",
  "currencyCode": "INR",
  "notes": "Primary production machine"
}
```
Expected: `201 Created`, `data.machineCode = "MCH-000001"`, `data.status = "ACTIVE"`.  
Save `data.id` as `{{machineId}}`.

---

## Step 2: List & Search Machines (`GET /machines`)

`GET {{baseUrl}}/machines?page=1&limit=20&machineType=VMC&status=ACTIVE&sortBy=machineCode&sortOrder=asc`

Expected: `200 OK` with `data[]` and `pagination`. Archived machines (`archivedAt != null`) are omitted by default.

---

## Step 3: Get Machine Detail (`GET /machines/{{machineId}}`)

Expected: `200 OK` with specifications, purchase details, and `maintenanceSummary` omitted when 0 maintenance logs exist.

---

## Step 4: Partial Update (`PATCH /machines/{{machineId}}`)

```json
{
  "locationName": "Production Floor 2",
  "specifications": {
    "toolMagazineCapacity": 24
  }
}
```
Expected: `200 OK`. `xTravelMm: 762` and other existing specification keys remain intact while `toolMagazineCapacity` updates to `24`.

---

## Step 5: Transition Machine Status (`PATCH /machines/{{machineId}}/status`)

```json
{
  "status": "UNDER_MAINTENANCE",
  "reason": "Scheduled spindle maintenance",
  "notes": "Maintenance planned for this shift"
}
```
Expected: `200 OK` with `data.status = "UNDER_MAINTENANCE"`.  
Verify audit trail: `GET {{baseUrl}}/machines/{{machineId}}/status-history`.

Return to `ACTIVE`:
```json
{
  "status": "ACTIVE",
  "reason": "Maintenance completed"
}
```

---

## Step 6: Maintenance Workflow

### 6a. Create Maintenance Record (`POST /machines/{{machineId}}/maintenance`)
```json
{
  "maintenanceType": "BREAKDOWN",
  "title": "Spindle vibration",
  "description": "Abnormal vibration observed during operation",
  "reportedAt": "2026-11-28T08:30:00.000Z",
  "startedAt": "2026-11-28T09:00:00.000Z",
  "status": "OPEN",
  "notes": "Machine stopped for inspection"
}
```
Save `data.id` as `{{maintenanceId}}`.

### 6b. List & Get Maintenance Records
- `GET {{baseUrl}}/machines/{{machineId}}/maintenance?maintenanceType=BREAKDOWN&status=OPEN`
- `GET {{baseUrl}}/machines/{{machineId}}/maintenance/{{maintenanceId}}`

### 6c. Complete Maintenance Record (`PATCH /machines/{{machineId}}/maintenance/{{maintenanceId}}`)
```json
{
  "status": "COMPLETED",
  "completedAt": "2026-11-28T10:30:00.000Z",
  "downtimeMinutes": 90,
  "cost": "8500.00",
  "currencyCode": "INR",
  "resolutionNotes": "Replaced spindle drawbar belleville springs."
}
```
Expected: `200 OK`. Subsequent `PATCH` attempts on this `COMPLETED` record return `409 Conflict`.

---

## Step 7: Soft-Archive & Restore

- `DELETE {{baseUrl}}/machines/{{machineId}}` -> `200 OK` (`"Machine archived successfully"`, `status = "INACTIVE"`, `archivedAt` populated).
- `PATCH {{baseUrl}}/machines/{{machineId}}/restore` -> `200 OK` (`status = "ACTIVE"`, `machineCode` and maintenance history intact).
