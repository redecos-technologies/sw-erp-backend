# Machine Master Custom Attributes & Future Planner Filter Foundation

## 1. Hybrid Specification Architecture

Single Window ERP uses a **hybrid architecture** for CNC Machining Center specifications:

1. **Standardized Core Columns (`public.machines`)** — All five standardized groups (Identity & Status, Kinematics & Envelope, Spindle/Tooling/Control, Commercial Costing, Asset & Admin) remain strongly typed PostgreSQL columns (`ENUM`, `INTEGER`, `DECIMAL`, `DATE`, `TEXT`) with composite tenant indexes and `CHECK` constraints. Future Planner filtering and ranking queries will filter and sort directly on these typed columns without parsing JSONB.
2. **Configurable Tenant Custom Attributes (`public.machine_attribute_definitions` + `machines.custom_attributes`)** — Each tenant can define custom machine fields (`TEXT`, `NUMBER`, `DECIMAL`, `BOOLEAN`, `DATE`, `SINGLE_SELECT`, `MULTI_SELECT`) stored in `machines.custom_attributes JSONB NOT NULL DEFAULT '{}'`. Every key written into `custom_attributes` is strictly validated against the tenant's registered `machine_attribute_definitions`.

---

## 2. Query-Performance & Indexing Trade-Offs

- **Single GIN Index (`machines_custom_attributes_gin_idx`)**:
  - Uses PostgreSQL `GIN ("custom_attributes")` (`jsonb_ops`).
  - Accelerates key-existence checks (`custom_attributes ? 'rotary_table_diameter'` for attribute usage counting) and exact containment/equality filters (`custom_attributes @> '{"pallet_changer": true}'::jsonb`).
- **Why Automatic Per-Field Indexes Are NOT Created**:
  - Creating a B-tree or expression index dynamically per custom field would cause DDL lock contention during definition creation, bloat write amplification on every `machines` insert/update, and risk tenant-cross-pollution of schema DDL.
- **When Targeted Expression Indexes Are Justified**:
  - Note that `GIN` does **not** accelerate numeric range comparisons (`>`, `<`, `BETWEEN`) inside JSONB. If a future Planner or analytics feature runs frequent cross-machine range queries on a specific high-volume numeric custom key, a targeted partial B-tree expression index such as:
    `CREATE INDEX ... ON public.machines (company_id, ((custom_attributes->>'rotary_table_diameter')::numeric)) WHERE custom_attributes ? 'rotary_table_diameter';`
    should be evaluated based on actual `EXPLAIN ANALYZE` query plans.

---

## 3. Custom Machine Attribute Endpoints (`/api/v1/machine-attributes`)

All endpoints require:
- Validated `erp_access` JWT (`authenticate`)
- Resolved tenant context (`resolveCompany`)
- Role + explicit permission checks (`machine_attribute:read` for `OWNER`, `ADMIN`, `PROGRAMMER_PLANNER`; `machine_attribute:manage` for `OWNER`, `ADMIN`)
- PostgreSQL `FORCE ROW LEVEL SECURITY` scoped to `sw_erp_app`

| Method | Path | Permission | Purpose |
|---|---|---|---|
| `GET` | `/api/v1/machine-attributes` | `machine_attribute:read` | List tenant attribute definitions ordered by `displayOrder`, with `usageCount`. Supports `includeInactive`, `dataType`, `isFilterable`, `isSearchable`, `isVisible`. |
| `POST` | `/api/v1/machine-attributes` | `machine_attribute:manage` | Create a custom attribute definition (validates key format, reserved standardized keys, data type rules, options, and default value). |
| `GET` | `/api/v1/machine-attributes/:id` | `machine_attribute:read` | Fetch a single attribute definition with `usageCount`. |
| `PATCH` | `/api/v1/machine-attributes/:id` | `machine_attribute:manage` | Update label, description, validation rules, options, visibility, or order. Rejects changing `key` or `dataType` with `409 Conflict` if `usageCount > 0`. |
| `PATCH` | `/api/v1/machine-attributes/:id/status` | `machine_attribute:manage` | Activate or deactivate a custom attribute (`{ isActive: boolean }`) without discarding existing machine values. |
| `PATCH` | `/api/v1/machine-attributes/reorder` | `machine_attribute:manage` | Atomically update `displayOrder` from `{ orderedIds: string[] }`. |

### Machine Endpoints Integration (`/api/v1/machines`)

- `GET /api/v1/machines` and `GET /api/v1/machines/:id` return `customAttributes` alongside all 17 structured Planner columns (`tableLengthMm` and `tableWidthMm` are included in both list and detail responses).
- `POST /api/v1/machines` and `PATCH /api/v1/machines/:id` accept `customAttributes?: Record<string, unknown>`, validate every key/value against tenant definitions, reject unknown keys, preserve existing values when `customAttributes` is omitted on `PATCH`, and preserve existing historical values on inactive definitions or deactivated dropdown options.

---

## 4. Documented Future Planner Machine Finder Specification (NOT Active Yet)

Preserved from `REDECOS_CNC_Milling_Machine_Schema_and_Ranking(1).xlsx` as a future engineering specification in `src/modules/machines/planner-reference.ts`. **Do not activate scoring until mathematical sub-scoring formulas are formally approved.**

### Structured Machine Columns Preserved for Filtering
`machine_subtype`, `operational_status`, `axes_configuration`, `x_travel_mm`, `y_travel_mm`, `z_travel_mm`, `table_length_mm`, `table_width_mm`, `max_workpiece_weight_kg`, `max_spindle_rpm`, `spindle_power_kw`, `spindle_taper`, `atc_capacity`, `coolant_types`, `controller_brand`, `controller_model`, `hourly_rate`.

### Hard Eligibility Filters (Future)
1. Machine must have sufficient `x_travel_mm`, `y_travel_mm`, `z_travel_mm` for `partLengthMm + clearanceXMm`, `partWidthMm + clearanceYMm`, `partHeightMm + clearanceZMm` (default clearances: X = `50` mm, Y = `50` mm, Z = `80` mm).
2. Check 90-degree X/Y part rotation as an alternative orientation.
3. Machine `max_workpiece_weight_kg` >= part weight (+ fixture weight when modeled).
4. Axis hierarchy:
   - `FIVE_AXIS_SIMULTANEOUS` satisfies `FIVE_AXIS_SIMULTANEOUS`, `THREE_PLUS_ONE`, and `THREE_AXIS`.
   - `THREE_PLUS_ONE` satisfies `THREE_PLUS_ONE` and `THREE_AXIS`.
   - `THREE_AXIS` satisfies `THREE_AXIS` only.
5. Preferred subtype: `ANY` allows all eligible subtypes; a specific `MachineSubType` filters to that class.
6. If `requiresTsc` is true, `coolant_types` must include `THROUGH_SPINDLE_TSC`.
7. If `minToolsRequired` is provided, `atc_capacity >= minToolsRequired`.
8. Exclude `BREAKDOWN` machines by default.
9. When `includeUnavailable` is enabled, include unavailable machines with explicit availability warnings; never silently treat `MAINTENANCE` machines as ready.

### Ranking Weights (Future — Formulas Pending Approval)
- **Envelope Fit**: `35` points (workbook identifies `25%–85%` travel-volume utilization as the optimal range)
- **Material Fit**: `30` points (per ISO 513 reference table: `ISO_P`, `ISO_M`, `ISO_K`, `ISO_N`, `ISO_S`, `ISO_H`)
- **Surface Finish Fit**: `20` points (`ROUGHING`, `STANDARD`, `FINE_FINISH`, `MIRROR_PRECISION`)
- **Cost Efficiency**: `15` points (lowest `hourly_rate` among eligible machines receives maximum score; higher rates scale down proportionally)
