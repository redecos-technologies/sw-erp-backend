# Customer Management Module — Postman Testing Guide

Base URL: `http://localhost:5000/api/v1`  
Headers on all requests: `Authorization: Bearer {{accessToken}}`

---

## 1. Prerequisites
1. Apply migrations (`npx prisma migrate deploy` using `MIGRATION_DATABASE_URL`) and seed permissions (`npx tsx scripts/seed-permissions.ts`).
2. Obtain an `erp_access` token for an Owner (`roleId=1`) or Admin (`roleId=2`) via `/auth/register` or `/auth/login` + `/devices/*/verify`.

---

## 2. Postman Requests

### 1. Create Customer (`POST {{baseUrl}}/customers`)
```json
{
  "customerName": "ABC Precision Components Pvt Ltd",
  "customerType": "COMPANY",
  "displayName": "ABC Precision",
  "contactPerson": "Rahul Menon",
  "email": "rahul@example.com",
  "phone": "+91 9876543210",
  "alternatePhone": "+91 4841234567",
  "website": "https://example.com",
  "gstin": "32ABCDE1234F1Z5",
  "pan": "ABCDE1234F",
  "billingAddress": {
    "addressLine1": "Industrial Estate",
    "addressLine2": "Building 4",
    "city": "Kochi",
    "district": "Ernakulam",
    "state": "Kerala",
    "stateCode": "32",
    "postalCode": "682001",
    "country": "India"
  },
  "shippingAddress": {
    "addressLine1": "Factory Road",
    "city": "Kochi",
    "district": "Ernakulam",
    "state": "Kerala",
    "stateCode": "32",
    "postalCode": "682002",
    "country": "India"
  },
  "notes": "Primary manufacturing customer"
}
```
- Expected: `201 Created`, backend assigns `customerCode: "CUST-000001"`.
- Negative tests:
  - Resend same `gstin` in same company -> `409 Conflict`.
  - Send `"companyId": "<uuid>"` or `"customerCode": "CUST-999"` -> `422 Unprocessable Entity`.
  - Send with Employee token (`roleId` 3–6) -> `403 Forbidden`.

### 2. List & Search Customers (`GET {{baseUrl}}/customers`)
- Example: `GET {{baseUrl}}/customers?page=1&limit=20&search=precision&status=ACTIVE&sortBy=createdAt&sortOrder=desc`
- Allowed roles: `1, 2, 3, 6` (`200 OK`); roles `4, 5` -> `403 Forbidden`.
- Use `status=INACTIVE` for archived only, or `status=ALL` for both active and archived.

### 3. Get Customer Details (`GET {{baseUrl}}/customers/{{customerId}}`)
- Expected: `200 OK` with `billingAddress`, `shippingAddress`, audit fields (`createdById`, `updatedById`, `archivedAt`).
- Invalid UUID -> `422`; another company's customer UUID -> `404`.

### 4. Update Customer (`PATCH {{baseUrl}}/customers/{{customerId}}`)
```json
{
  "customerName": "ABC Precision Components Private Limited",
  "email": "accounts@example.com",
  "billingAddress": {
    "addressLine1": "New Industrial Estate"
  }
}
```
- Expected: `200 OK`. `billingAddress.city` and `shippingAddress` remain unchanged; `customerCode` never changes.
- Empty `{}` body -> `400 Bad Request`.

### 5. Archive Customer (`DELETE {{baseUrl}}/customers/{{customerId}}`)
- Expected: `200 OK`, `{ "success": true, "message": "Customer archived successfully" }`.
- Record stays in database with `status: "INACTIVE"` and `archivedAt` populated; excluded from default `GET /customers` (`status=ACTIVE`).
- To restore: `PATCH {{baseUrl}}/customers/{{customerId}}` with `{ "status": "ACTIVE" }`.
