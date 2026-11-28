# Stage 2C Tool Management — Postman Testing Guide (Single Physical Tool Architecture)

Base URL: `http://localhost:4000/api/v1`

> Prerequisite: Authenticate as Owner (`roleId: 1`) or Admin (`roleId: 2`) to obtain `accessToken` (`erp_access`). Set Postman collection variables `baseUrl = http://localhost:4000/api/v1` and `token`.

---

## Step 1 — Create Two Identical Physical End Mills (`POST /tools`)

Every physical tool in the shop gets its own independent record in `tools`:

```http
POST {{baseUrl}}/tools
Authorization: Bearer {{token}}
Content-Type: application/json
```

**Request #1 (`EM-001`, save `data.id` as `tool1Id`):**
```json
{
  "toolName": "10 mm 4-Flute Carbide End Mill",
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
  "notes": "VMC #1 pocket roughing"
}
```
Expected: `201 Created`, `data.toolCode = "TOOL-000001"`, `data.status = "AVAILABLE"`.

**Request #2 (`EM-002`, save `data.id` as `tool2Id`):**
Send the same payload with `"serialNumber": "EM-002"`.
Expected: `201 Created`, `data.toolCode = "TOOL-000002"`.

**Negative Test — Duplicate Serial Number (`409`):**
Resend with `"serialNumber": "em-001"` -> Expected `409 Conflict`.

**Negative Test — Invalid Geometry (`422`):**
Send `"apMaxMm": "30.000", "lReachMm": "25.000"` -> Expected `422 Unprocessable Entity`.

---

## Step 2 — List & Inspect Tools (`GET /tools`, `GET /tools/:id`)

```http
GET {{baseUrl}}/tools?subType=END_MILL&isoGroup=P&lifeStatus=HEALTHY
Authorization: Bearer {{token}}
```

```http
GET {{baseUrl}}/tools/{{tool1Id}}
Authorization: Bearer {{token}}
```

---

## Step 3 — Update Specifications / Notes (`PATCH /tools/:id`)

```http
PATCH {{baseUrl}}/tools/{{tool1Id}}
Authorization: Bearer {{token}}
Content-Type: application/json

{
  "notes": "Moved to Drawer B-04"
}
```
Negative test: sending `{ "remainingLifeHours": "99.00" }` returns `422`.

---

## Step 4 — Consume Tool Life Independently (`POST /tools/:id/life/consume`)

```http
POST {{baseUrl}}/tools/{{tool1Id}}/life/consume
Authorization: Bearer {{token}}
Content-Type: application/json

{
  "actualUsageHours": "92.50",
  "reference": "OP-1042",
  "remarks": "Aluminum & P20 roughing batch"
}
```
Expected: `201 Created`, `data.tool.remainingLifeHours = "7.50"`, `data.tool.lifeStatus = "LOW"`.
Verify `GET {{baseUrl}}/tools/{{tool2Id}}` still shows `remainingLifeHours = "100.00"`.

Filter low-life tools:
```http
GET {{baseUrl}}/tools?lifeStatus=LOW&lowLifeHoursThreshold=10
Authorization: Bearer {{token}}
```

---

## Step 5 — Adjust Tool Life (`POST /tools/:id/life/adjustments`)

```http
POST {{baseUrl}}/tools/{{tool1Id}}/life/adjustments
Authorization: Bearer {{token}}
Content-Type: application/json

{
  "adjustmentType": "INCREASE",
  "adjustmentHours": "2.50",
  "remarks": "Operator double-logged previous shift"
}
```
Expected: `201 Created`, `remainingLifeHours = "10.00"`.

---

## Step 6 — Update Condition & Status (`PATCH /tools/:id/condition`, `PATCH /tools/:id/status`)

```http
PATCH {{baseUrl}}/tools/{{tool1Id}}/condition
Authorization: Bearer {{token}}
Content-Type: application/json

{
  "toolCondition": "USED",
  "remarks": "Normal flank wear after roughing"
}
```

```http
PATCH {{baseUrl}}/tools/{{tool1Id}}/status
Authorization: Bearer {{token}}
Content-Type: application/json

{
  "status": "UNDER_RESHARPENING",
  "remarks": "Sent to external regrind vendor"
}
```
Negative test: sending `{ "status": "IN_USE", "remarks": "test" }` returns `409 Conflict`.

---

## Step 7 — Log Resharpening (`POST /tools/:id/resharpening`)

```http
POST {{baseUrl}}/tools/{{tool1Id}}/resharpening
Authorization: Bearer {{token}}
Content-Type: application/json

{
  "serviceType": "RESHARPENING",
  "serviceDate": "2026-11-28",
  "serviceProvider": "Precision Grind Works",
  "cost": "650.00",
  "currencyCode": "INR",
  "lifeRestoredHours": "70.00",
  "markAvailable": true,
  "remarks": "Re-ground 4 flutes and re-coated TiAlN"
}
```
Expected: `201 Created`, `data.tool.toolCondition = "RESHARPENED"`, `data.tool.status = "AVAILABLE"`, `data.tool.remainingLifeHours = "80.00"`.

---

## Step 8 — Inspect Audit Trails & Retire (`GET ...history`, `DELETE /tools/:id`)

- `GET {{baseUrl}}/tools/{{tool1Id}}/life/history`
- `GET {{baseUrl}}/tools/{{tool1Id}}/resharpening-history`
- `GET {{baseUrl}}/tools/{{tool1Id}}/history`
- `DELETE {{baseUrl}}/tools/{{tool2Id}}` -> sets `status = "RETIRED"`, preserves history.
