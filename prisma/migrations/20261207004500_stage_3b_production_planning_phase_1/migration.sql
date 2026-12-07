-- ================================================================
-- Stage 3B (Phase 1) — Programmer / Planner Module Foundation
--   Tables: production_plans, production_plan_revisions,
--           production_operations, production_operation_tool_requirements,
--           production_operation_attachments, production_batches,
--           production_plan_audit_events
--   Additive updates: tool_allocations, qc_submissions, permissions/RBAC
-- Executed as sw_erp_migrator via MIGRATION_DATABASE_URL.
-- ================================================================

-- 1. CreateTable: production_plans (1:1 per Work Order Part)
CREATE TABLE "production_plans" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "plan_number" TEXT NOT NULL,
    "work_order_part_id" UUID NOT NULL,
    "current_revision_id" UUID,
    "active_released_revision_id" UUID,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "created_by_id" UUID,
    "updated_by_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "production_plans_pkey" PRIMARY KEY ("id")
);

-- 2. CreateTable: production_plan_revisions (immutable once released)
CREATE TABLE "production_plan_revisions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "production_plan_id" UUID NOT NULL,
    "revision_number" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "planned_quantity" DECIMAL(12,3) NOT NULL,
    "quantity_increase_reason" TEXT,
    "stock_form" TEXT,
    "stock_length_mm" DECIMAL(10,2),
    "stock_width_mm" DECIMAL(10,2),
    "stock_height_mm" DECIMAL(10,2),
    "stock_weight_kg" DECIMAL(10,3),
    "stock_notes" TEXT,
    "supersedes_revision_id" UUID,
    "change_reason" TEXT,
    "notes" TEXT,
    "released_by_id" UUID,
    "released_at" TIMESTAMPTZ,
    "cancelled_by_id" UUID,
    "cancelled_at" TIMESTAMPTZ,
    "cancellation_reason" TEXT,
    "created_by_id" UUID,
    "updated_by_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "production_plan_revisions_pkey" PRIMARY KEY ("id")
);

-- 3. CreateTable: production_operations (ordered operations per revision)
CREATE TABLE "production_operations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "plan_revision_id" UUID NOT NULL,
    "sequence_order" INTEGER NOT NULL,
    "operation_number" TEXT NOT NULL,
    "operation_name" TEXT NOT NULL,
    "operation_category" TEXT NOT NULL DEFAULT 'CNC_MACHINING',
    "description" TEXT,
    "technical_instructions" TEXT,
    "assigned_machine_id" UUID,
    "maintenance_warning_acknowledged" BOOLEAN NOT NULL DEFAULT false,
    "maintenance_ack_notes" TEXT,
    "workpiece_length_mm" DECIMAL(10,2),
    "workpiece_width_mm" DECIMAL(10,2),
    "workpiece_height_mm" DECIMAL(10,2),
    "workpiece_weight_kg" DECIMAL(10,3),
    "estimated_setup_minutes" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "estimated_cycle_minutes_per_piece" DECIMAL(10,2) NOT NULL,
    "cnc_program_number" TEXT,
    "cnc_program_revision" TEXT,
    "cnc_program_reference" TEXT,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "archived_at" TIMESTAMPTZ,
    "created_by_id" UUID,
    "updated_by_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "production_operations_pkey" PRIMARY KEY ("id")
);

-- 4. CreateTable: production_operation_tool_requirements (planning-level tool specs)
CREATE TABLE "production_operation_tool_requirements" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "production_operation_id" UUID NOT NULL,
    "sequence_order" INTEGER NOT NULL,
    "pocket_number" TEXT,
    "is_required" BOOLEAN NOT NULL DEFAULT true,
    "tool_sub_type" TEXT NOT NULL,
    "d1_mm" DECIMAL(10,3),
    "r_mm" DECIMAL(10,3),
    "flutes" INTEGER,
    "min_ap_max_mm" DECIMAL(10,3),
    "min_l_reach_mm" DECIMAL(10,3),
    "d2_shank_mm" DECIMAL(10,3),
    "min_oal_mm" DECIMAL(10,3),
    "substrate" TEXT,
    "coating" TEXT,
    "coolant" TEXT,
    "iso_groups" JSONB,
    "estimated_cutting_minutes" DECIMAL(10,2),
    "technical_notes" TEXT,
    "preferred_tool_id" UUID,
    "archived_at" TIMESTAMPTZ,
    "created_by_id" UUID,
    "updated_by_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "production_operation_tool_requirements_pkey" PRIMARY KEY ("id")
);

-- 5. CreateTable: production_operation_attachments (S3-compatible metadata)
CREATE TABLE "production_operation_attachments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "production_operation_id" UUID NOT NULL,
    "attachment_type" TEXT NOT NULL,
    "file_name" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "file_size_bytes" BIGINT NOT NULL,
    "storage_provider" TEXT NOT NULL DEFAULT 'S3_COMPATIBLE',
    "storage_bucket" TEXT NOT NULL,
    "storage_key" TEXT NOT NULL,
    "checksum_sha256" TEXT,
    "upload_status" TEXT NOT NULL DEFAULT 'PENDING_UPLOAD',
    "notes" TEXT,
    "uploaded_by_id" UUID,
    "archived_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "production_operation_attachments_pkey" PRIMARY KEY ("id")
);

-- 6. CreateTable: production_batches (partial-quantity batch foundation)
CREATE TABLE "production_batches" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "batch_number" TEXT NOT NULL,
    "work_order_part_id" UUID NOT NULL,
    "production_plan_id" UUID NOT NULL,
    "plan_revision_id" UUID NOT NULL,
    "parent_batch_id" UUID,
    "batch_quantity" DECIMAL(12,3) NOT NULL,
    "good_quantity" DECIMAL(12,3) NOT NULL DEFAULT 0,
    "rejected_quantity" DECIMAL(12,3) NOT NULL DEFAULT 0,
    "rework_quantity" DECIMAL(12,3) NOT NULL DEFAULT 0,
    "scrap_quantity" DECIMAL(12,3) NOT NULL DEFAULT 0,
    "batch_type" TEXT NOT NULL DEFAULT 'STANDARD',
    "status" TEXT NOT NULL DEFAULT 'PLANNED',
    "notes" TEXT,
    "created_by_id" UUID,
    "updated_by_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "production_batches_pkey" PRIMARY KEY ("id")
);

-- 7. CreateTable: production_plan_audit_events (append-only)
CREATE TABLE "production_plan_audit_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "production_plan_id" UUID NOT NULL,
    "plan_revision_id" UUID,
    "event_type" TEXT NOT NULL,
    "previous_status" TEXT,
    "new_status" TEXT,
    "actor_user_id" UUID,
    "remarks" TEXT,
    "metadata" JSONB,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "production_plan_audit_events_pkey" PRIMARY KEY ("id")
);

-- 8. Additive columns on tool_allocations and qc_submissions
ALTER TABLE "tool_allocations"
  ADD COLUMN "operation_tool_requirement_id" UUID,
  ADD COLUMN "is_substitute" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "substitution_reason" TEXT;

ALTER TABLE "qc_submissions"
  ADD COLUMN "production_batch_id" UUID;

-- 9. Indexes & Unique Constraints
CREATE UNIQUE INDEX "uq_production_plans_company_id_id" ON "production_plans"("company_id", "id");
CREATE UNIQUE INDEX "uq_production_plans_company_number" ON "production_plans"("company_id", "plan_number");
CREATE UNIQUE INDEX "uq_production_plans_company_part" ON "production_plans"("company_id", "work_order_part_id");
CREATE INDEX "production_plans_company_id_idx" ON "production_plans"("company_id");
CREATE INDEX "production_plans_company_id_status_idx" ON "production_plans"("company_id", "status");
CREATE INDEX "production_plans_company_id_current_revision_id_idx" ON "production_plans"("company_id", "current_revision_id");
CREATE INDEX "production_plans_company_id_active_released_revision_id_idx" ON "production_plans"("company_id", "active_released_revision_id");

CREATE UNIQUE INDEX "uq_plan_revisions_company_id_id" ON "production_plan_revisions"("company_id", "id");
CREATE UNIQUE INDEX "uq_plan_revisions_plan_rev" ON "production_plan_revisions"("company_id", "production_plan_id", "revision_number");
CREATE INDEX "production_plan_revisions_company_id_idx" ON "production_plan_revisions"("company_id");
CREATE INDEX "plan_revisions_company_plan_status_idx" ON "production_plan_revisions"("company_id", "production_plan_id", "status");
CREATE UNIQUE INDEX "idx_plan_revisions_one_draft"
  ON public.production_plan_revisions ("company_id", "production_plan_id")
  WHERE "status" = 'DRAFT';
CREATE UNIQUE INDEX "idx_plan_revisions_one_released"
  ON public.production_plan_revisions ("company_id", "production_plan_id")
  WHERE "status" = 'RELEASED';

CREATE UNIQUE INDEX "uq_production_operations_company_id_id" ON "production_operations"("company_id", "id");
CREATE INDEX "production_operations_company_id_idx" ON "production_operations"("company_id");
CREATE INDEX "prod_ops_company_rev_seq_idx" ON "production_operations"("company_id", "plan_revision_id", "sequence_order");
CREATE INDEX "production_operations_company_id_assigned_machine_id_idx" ON "production_operations"("company_id", "assigned_machine_id");
CREATE INDEX "production_operations_company_id_status_idx" ON "production_operations"("company_id", "status");
CREATE UNIQUE INDEX "idx_prod_ops_rev_seq_active"
  ON public.production_operations ("company_id", "plan_revision_id", "sequence_order")
  WHERE "archived_at" IS NULL;
CREATE UNIQUE INDEX "idx_prod_ops_rev_opnum_active"
  ON public.production_operations ("company_id", "plan_revision_id", "operation_number")
  WHERE "archived_at" IS NULL;

CREATE UNIQUE INDEX "uq_op_tool_reqs_company_id_id" ON "production_operation_tool_requirements"("company_id", "id");
CREATE INDEX "production_operation_tool_requirements_company_id_idx" ON "production_operation_tool_requirements"("company_id");
CREATE INDEX "op_tool_reqs_company_op_seq_idx" ON "production_operation_tool_requirements"("company_id", "production_operation_id", "sequence_order");
CREATE INDEX "op_tool_reqs_company_pref_tool_idx" ON "production_operation_tool_requirements"("company_id", "preferred_tool_id");
CREATE UNIQUE INDEX "idx_op_tool_reqs_op_seq_active"
  ON public.production_operation_tool_requirements ("company_id", "production_operation_id", "sequence_order")
  WHERE "archived_at" IS NULL;

CREATE UNIQUE INDEX "uq_op_attachments_company_id_id" ON "production_operation_attachments"("company_id", "id");
CREATE UNIQUE INDEX "uq_op_attachments_company_storage_key" ON "production_operation_attachments"("company_id", "storage_key");
CREATE INDEX "production_operation_attachments_company_id_idx" ON "production_operation_attachments"("company_id");
CREATE INDEX "op_attachments_company_op_idx" ON "production_operation_attachments"("company_id", "production_operation_id");
CREATE INDEX "op_attachments_company_type_idx" ON "production_operation_attachments"("company_id", "attachment_type");

CREATE UNIQUE INDEX "uq_production_batches_company_id_id" ON "production_batches"("company_id", "id");
CREATE UNIQUE INDEX "uq_production_batches_company_number" ON "production_batches"("company_id", "batch_number");
CREATE INDEX "production_batches_company_id_idx" ON "production_batches"("company_id");
CREATE INDEX "production_batches_company_id_work_order_part_id_idx" ON "production_batches"("company_id", "work_order_part_id");
CREATE INDEX "production_batches_company_id_production_plan_id_idx" ON "production_batches"("company_id", "production_plan_id");
CREATE INDEX "production_batches_company_id_plan_revision_id_idx" ON "production_batches"("company_id", "plan_revision_id");
CREATE INDEX "production_batches_company_id_status_idx" ON "production_batches"("company_id", "status");

CREATE INDEX "production_plan_audit_events_company_id_idx" ON "production_plan_audit_events"("company_id");
CREATE INDEX "plan_audit_events_company_plan_created_idx" ON "production_plan_audit_events"("company_id", "production_plan_id", "created_at");
CREATE INDEX "production_plan_audit_events_company_id_plan_revision_id_idx" ON "production_plan_audit_events"("company_id", "plan_revision_id");
CREATE INDEX "production_plan_audit_events_company_id_event_type_idx" ON "production_plan_audit_events"("company_id", "event_type");

CREATE INDEX "tool_allocations_company_id_operation_tool_requirement_id_idx" ON "tool_allocations"("company_id", "operation_tool_requirement_id");
CREATE INDEX "qc_submissions_company_id_production_batch_id_idx" ON "qc_submissions"("company_id", "production_batch_id");

-- 10. Composite Tenant-Safe Foreign Keys
ALTER TABLE "production_plans"
  ADD CONSTRAINT "production_plans_company_id_fkey"
  FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "production_plans"
  ADD CONSTRAINT "production_plans_company_part_fkey"
  FOREIGN KEY ("company_id", "work_order_part_id") REFERENCES "work_order_parts"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "production_plans"
  ADD CONSTRAINT "production_plans_created_by_id_fkey"
  FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "production_plans"
  ADD CONSTRAINT "production_plans_updated_by_id_fkey"
  FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "production_plan_revisions"
  ADD CONSTRAINT "production_plan_revisions_company_id_fkey"
  FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "production_plan_revisions"
  ADD CONSTRAINT "production_plan_revisions_company_plan_fkey"
  FOREIGN KEY ("company_id", "production_plan_id") REFERENCES "production_plans"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "production_plan_revisions"
  ADD CONSTRAINT "production_plan_revisions_company_supersedes_fkey"
  FOREIGN KEY ("company_id", "supersedes_revision_id") REFERENCES "production_plan_revisions"("company_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "production_plan_revisions"
  ADD CONSTRAINT "production_plan_revisions_released_by_id_fkey"
  FOREIGN KEY ("released_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "production_plan_revisions"
  ADD CONSTRAINT "production_plan_revisions_cancelled_by_id_fkey"
  FOREIGN KEY ("cancelled_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "production_plan_revisions"
  ADD CONSTRAINT "production_plan_revisions_created_by_id_fkey"
  FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "production_plan_revisions"
  ADD CONSTRAINT "production_plan_revisions_updated_by_id_fkey"
  FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Circular revision pointers on production_plans (added after production_plan_revisions exists)
ALTER TABLE "production_plans"
  ADD CONSTRAINT "production_plans_company_current_rev_fkey"
  FOREIGN KEY ("company_id", "current_revision_id") REFERENCES "production_plan_revisions"("company_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "production_plans"
  ADD CONSTRAINT "production_plans_company_active_rel_rev_fkey"
  FOREIGN KEY ("company_id", "active_released_revision_id") REFERENCES "production_plan_revisions"("company_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE "production_operations"
  ADD CONSTRAINT "production_operations_company_id_fkey"
  FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "production_operations"
  ADD CONSTRAINT "production_operations_company_revision_fkey"
  FOREIGN KEY ("company_id", "plan_revision_id") REFERENCES "production_plan_revisions"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "production_operations"
  ADD CONSTRAINT "production_operations_company_machine_fkey"
  FOREIGN KEY ("company_id", "assigned_machine_id") REFERENCES "machines"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "production_operations"
  ADD CONSTRAINT "production_operations_created_by_id_fkey"
  FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "production_operations"
  ADD CONSTRAINT "production_operations_updated_by_id_fkey"
  FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "production_operation_tool_requirements"
  ADD CONSTRAINT "production_operation_tool_requirements_company_id_fkey"
  FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "production_operation_tool_requirements"
  ADD CONSTRAINT "op_tool_reqs_company_operation_fkey"
  FOREIGN KEY ("company_id", "production_operation_id") REFERENCES "production_operations"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "production_operation_tool_requirements"
  ADD CONSTRAINT "op_tool_reqs_company_preferred_tool_fkey"
  FOREIGN KEY ("company_id", "preferred_tool_id") REFERENCES "tools"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "production_operation_tool_requirements"
  ADD CONSTRAINT "production_operation_tool_requirements_created_by_id_fkey"
  FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "production_operation_tool_requirements"
  ADD CONSTRAINT "production_operation_tool_requirements_updated_by_id_fkey"
  FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "production_operation_attachments"
  ADD CONSTRAINT "production_operation_attachments_company_id_fkey"
  FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "production_operation_attachments"
  ADD CONSTRAINT "op_attachments_company_operation_fkey"
  FOREIGN KEY ("company_id", "production_operation_id") REFERENCES "production_operations"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "production_operation_attachments"
  ADD CONSTRAINT "production_operation_attachments_uploaded_by_id_fkey"
  FOREIGN KEY ("uploaded_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "production_batches"
  ADD CONSTRAINT "production_batches_company_id_fkey"
  FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "production_batches"
  ADD CONSTRAINT "production_batches_company_part_fkey"
  FOREIGN KEY ("company_id", "work_order_part_id") REFERENCES "work_order_parts"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "production_batches"
  ADD CONSTRAINT "production_batches_company_plan_fkey"
  FOREIGN KEY ("company_id", "production_plan_id") REFERENCES "production_plans"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "production_batches"
  ADD CONSTRAINT "production_batches_company_revision_fkey"
  FOREIGN KEY ("company_id", "plan_revision_id") REFERENCES "production_plan_revisions"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "production_batches"
  ADD CONSTRAINT "production_batches_company_parent_batch_fkey"
  FOREIGN KEY ("company_id", "parent_batch_id") REFERENCES "production_batches"("company_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE "production_batches"
  ADD CONSTRAINT "production_batches_created_by_id_fkey"
  FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "production_batches"
  ADD CONSTRAINT "production_batches_updated_by_id_fkey"
  FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "production_plan_audit_events"
  ADD CONSTRAINT "production_plan_audit_events_company_id_fkey"
  FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "production_plan_audit_events"
  ADD CONSTRAINT "plan_audit_events_company_plan_fkey"
  FOREIGN KEY ("company_id", "production_plan_id") REFERENCES "production_plans"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "production_plan_audit_events"
  ADD CONSTRAINT "plan_audit_events_company_revision_fkey"
  FOREIGN KEY ("company_id", "plan_revision_id") REFERENCES "production_plan_revisions"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "production_plan_audit_events"
  ADD CONSTRAINT "production_plan_audit_events_actor_user_id_fkey"
  FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Additive composite FKs on tool_allocations & qc_submissions
ALTER TABLE "tool_allocations"
  ADD CONSTRAINT "tool_allocations_company_operation_fkey"
  FOREIGN KEY ("company_id", "production_operation_id") REFERENCES "production_operations"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tool_allocations"
  ADD CONSTRAINT "tool_allocations_company_tool_req_fkey"
  FOREIGN KEY ("company_id", "operation_tool_requirement_id") REFERENCES "production_operation_tool_requirements"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "qc_submissions"
  ADD CONSTRAINT "qc_submissions_company_batch_fkey"
  FOREIGN KEY ("company_id", "production_batch_id") REFERENCES "production_batches"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 11. Domain Integrity CHECK Constraints
ALTER TABLE public.production_plans ADD CONSTRAINT chk_production_plans_number_format CHECK (
  plan_number ~ '^PLN-[0-9]{6,}$'
);
ALTER TABLE public.production_plans ADD CONSTRAINT chk_production_plans_status CHECK (
  status IN ('DRAFT', 'RELEASED', 'REVISION_IN_PROGRESS', 'CANCELLED')
);

ALTER TABLE public.production_plan_revisions ADD CONSTRAINT chk_plan_revisions_number_positive CHECK (
  revision_number >= 1
);
ALTER TABLE public.production_plan_revisions ADD CONSTRAINT chk_plan_revisions_status CHECK (
  status IN ('DRAFT', 'RELEASED', 'SUPERSEDED', 'CANCELLED')
);
ALTER TABLE public.production_plan_revisions ADD CONSTRAINT chk_plan_revisions_planned_qty_positive CHECK (
  planned_quantity > 0
);
ALTER TABLE public.production_plan_revisions ADD CONSTRAINT chk_plan_revisions_stock_form CHECK (
  stock_form IS NULL OR stock_form IN ('BAR', 'PLATE', 'BLOCK', 'BILLET', 'FORGING', 'CASTING', 'OTHER')
);
ALTER TABLE public.production_plan_revisions ADD CONSTRAINT chk_plan_revisions_stock_dims_positive CHECK (
  (stock_length_mm IS NULL OR stock_length_mm > 0)
  AND (stock_width_mm IS NULL OR stock_width_mm > 0)
  AND (stock_height_mm IS NULL OR stock_height_mm > 0)
  AND (stock_weight_kg IS NULL OR stock_weight_kg > 0)
);
ALTER TABLE public.production_plan_revisions ADD CONSTRAINT chk_plan_revisions_release_audit CHECK (
  (status = 'DRAFT' AND released_at IS NULL AND released_by_id IS NULL)
  OR (status IN ('RELEASED', 'SUPERSEDED') AND released_at IS NOT NULL)
  OR (status = 'CANCELLED')
);
ALTER TABLE public.production_plan_revisions ADD CONSTRAINT chk_plan_revisions_cancel_audit CHECK (
  (
    status = 'CANCELLED'
    AND cancelled_at IS NOT NULL
    AND cancellation_reason IS NOT NULL
    AND length(btrim(cancellation_reason)) > 0
  )
  OR (
    status <> 'CANCELLED'
    AND cancelled_at IS NULL
    AND cancelled_by_id IS NULL
    AND cancellation_reason IS NULL
  )
);

ALTER TABLE public.production_operations ADD CONSTRAINT chk_prod_ops_sequence_positive CHECK (
  sequence_order >= 1
);
ALTER TABLE public.production_operations ADD CONSTRAINT chk_prod_ops_op_number_non_empty CHECK (
  btrim(operation_number) <> ''
);
ALTER TABLE public.production_operations ADD CONSTRAINT chk_prod_ops_op_name_non_empty CHECK (
  btrim(operation_name) <> ''
);
ALTER TABLE public.production_operations ADD CONSTRAINT chk_prod_ops_category CHECK (
  operation_category IN ('CNC_MACHINING', 'NON_CNC_MANUAL')
);
ALTER TABLE public.production_operations ADD CONSTRAINT chk_prod_ops_status CHECK (
  status IN ('DRAFT', 'READY', 'RELEASED', 'CANCELLED')
);
ALTER TABLE public.production_operations ADD CONSTRAINT chk_prod_ops_times CHECK (
  estimated_setup_minutes >= 0 AND estimated_cycle_minutes_per_piece > 0
);
ALTER TABLE public.production_operations ADD CONSTRAINT chk_prod_ops_workpiece_dims CHECK (
  (workpiece_length_mm IS NULL OR workpiece_length_mm > 0)
  AND (workpiece_width_mm IS NULL OR workpiece_width_mm > 0)
  AND (workpiece_height_mm IS NULL OR workpiece_height_mm > 0)
  AND (workpiece_weight_kg IS NULL OR workpiece_weight_kg > 0)
);
ALTER TABLE public.production_operations ADD CONSTRAINT chk_prod_ops_machine_required_on_release CHECK (
  status <> 'RELEASED' OR assigned_machine_id IS NOT NULL
);
ALTER TABLE public.production_operations ADD CONSTRAINT chk_prod_ops_cnc_program_required_on_release CHECK (
  status <> 'RELEASED'
  OR operation_category <> 'CNC_MACHINING'
  OR (cnc_program_number IS NOT NULL AND btrim(cnc_program_number) <> '')
);

ALTER TABLE public.production_operation_tool_requirements ADD CONSTRAINT chk_op_tool_reqs_sequence_positive CHECK (
  sequence_order >= 1
);
ALTER TABLE public.production_operation_tool_requirements ADD CONSTRAINT chk_op_tool_reqs_sub_type CHECK (
  tool_sub_type IN (
    'END_MILL', 'FACE_MILL', 'BALL_NOSE', 'DRILL', 'REAMER', 'TAP',
    'BORING_BAR', 'TURNING_INSERT', 'MILLING_INSERT', 'THREADING_TOOL', 'CHAMFER_MILL', 'OTHER'
  )
);
ALTER TABLE public.production_operation_tool_requirements ADD CONSTRAINT chk_op_tool_reqs_dims_positive CHECK (
  (d1_mm IS NULL OR d1_mm > 0)
  AND (r_mm IS NULL OR r_mm >= 0)
  AND (flutes IS NULL OR flutes >= 1)
  AND (min_ap_max_mm IS NULL OR min_ap_max_mm > 0)
  AND (min_l_reach_mm IS NULL OR min_l_reach_mm > 0)
  AND (d2_shank_mm IS NULL OR d2_shank_mm > 0)
  AND (min_oal_mm IS NULL OR min_oal_mm > 0)
  AND (estimated_cutting_minutes IS NULL OR estimated_cutting_minutes >= 0)
);
ALTER TABLE public.production_operation_tool_requirements ADD CONSTRAINT chk_op_tool_reqs_substrate CHECK (
  substrate IS NULL OR substrate IN ('CARBIDE', 'HSS', 'COBALT_HSS', 'CERMET', 'CERAMIC', 'CBN', 'PCD', 'OTHER')
);
ALTER TABLE public.production_operation_tool_requirements ADD CONSTRAINT chk_op_tool_reqs_coating CHECK (
  coating IS NULL OR coating IN ('UNCOATED', 'TIN', 'TICN', 'TIALN', 'ALTIN', 'ALCRN', 'DLC', 'DIAMOND', 'OTHER')
);
ALTER TABLE public.production_operation_tool_requirements ADD CONSTRAINT chk_op_tool_reqs_coolant CHECK (
  coolant IS NULL OR coolant IN ('YES', 'NO', 'THROUGH_SPINDLE', 'FLOOD', 'MIST')
);

ALTER TABLE public.production_operation_attachments ADD CONSTRAINT chk_op_attachments_type CHECK (
  attachment_type IN ('DRAWING', 'SETUP_SHEET', 'CAM_PROGRAM', 'TOOL_LIST', 'FIXTURE_PHOTO', 'OTHER')
);
ALTER TABLE public.production_operation_attachments ADD CONSTRAINT chk_op_attachments_provider CHECK (
  storage_provider IN ('S3_COMPATIBLE')
);
ALTER TABLE public.production_operation_attachments ADD CONSTRAINT chk_op_attachments_upload_status CHECK (
  upload_status IN ('PENDING_UPLOAD', 'AVAILABLE', 'ARCHIVED')
);
ALTER TABLE public.production_operation_attachments ADD CONSTRAINT chk_op_attachments_size_positive CHECK (
  file_size_bytes > 0
);

ALTER TABLE public.production_batches ADD CONSTRAINT chk_production_batches_number_format CHECK (
  batch_number ~ '^BTH-[0-9]{6,}$'
);
ALTER TABLE public.production_batches ADD CONSTRAINT chk_production_batches_type CHECK (
  batch_type IN ('STANDARD', 'REWORK')
);
ALTER TABLE public.production_batches ADD CONSTRAINT chk_production_batches_status CHECK (
  status IN ('PLANNED', 'RELEASED_TO_FLOOR', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED')
);
ALTER TABLE public.production_batches ADD CONSTRAINT chk_production_batches_quantities CHECK (
  batch_quantity > 0
  AND good_quantity >= 0
  AND rejected_quantity >= 0
  AND rework_quantity >= 0
  AND scrap_quantity >= 0
  AND (good_quantity + rejected_quantity + rework_quantity + scrap_quantity) <= batch_quantity
);

ALTER TABLE public.production_plan_audit_events ADD CONSTRAINT chk_plan_audit_events_type CHECK (
  event_type IN (
    'PLAN_CREATED',
    'REVISION_CREATED',
    'PLAN_RELEASED',
    'REVISION_SUPERSEDED',
    'PLAN_CANCELLED',
    'BATCH_CREATED',
    'QUANTITY_INCREASED'
  )
);

ALTER TABLE public.tool_allocations ADD CONSTRAINT chk_tool_allocations_substitute_reason CHECK (
  is_substitute = false
  OR (substitution_reason IS NOT NULL AND length(btrim(substitution_reason)) > 0)
);

-- 12. RLS + FORCE ROW LEVEL SECURITY & Privilege Hardening
ALTER TABLE public.production_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.production_plans FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation_policy ON public.production_plans
  FOR ALL TO sw_erp_app
  USING (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid);

ALTER TABLE public.production_plan_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.production_plan_revisions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation_policy ON public.production_plan_revisions
  FOR ALL TO sw_erp_app
  USING (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid);

ALTER TABLE public.production_operations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.production_operations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation_policy ON public.production_operations
  FOR ALL TO sw_erp_app
  USING (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid);

ALTER TABLE public.production_operation_tool_requirements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.production_operation_tool_requirements FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation_policy ON public.production_operation_tool_requirements
  FOR ALL TO sw_erp_app
  USING (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid);

ALTER TABLE public.production_operation_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.production_operation_attachments FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation_policy ON public.production_operation_attachments
  FOR ALL TO sw_erp_app
  USING (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid);

ALTER TABLE public.production_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.production_batches FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation_policy ON public.production_batches
  FOR ALL TO sw_erp_app
  USING (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid);

ALTER TABLE public.production_plan_audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.production_plan_audit_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation_policy ON public.production_plan_audit_events
  FOR ALL TO sw_erp_app
  USING (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid);

REVOKE ALL ON public.production_plans                       FROM sw_erp_app;
REVOKE ALL ON public.production_plan_revisions              FROM sw_erp_app;
REVOKE ALL ON public.production_operations                  FROM sw_erp_app;
REVOKE ALL ON public.production_operation_tool_requirements FROM sw_erp_app;
REVOKE ALL ON public.production_operation_attachments       FROM sw_erp_app;
REVOKE ALL ON public.production_batches                     FROM sw_erp_app;
REVOKE ALL ON public.production_plan_audit_events           FROM sw_erp_app;

GRANT SELECT, INSERT, UPDATE ON public.production_plans                       TO sw_erp_app;
GRANT SELECT, INSERT, UPDATE ON public.production_plan_revisions              TO sw_erp_app;
GRANT SELECT, INSERT, UPDATE ON public.production_operations                  TO sw_erp_app;
GRANT SELECT, INSERT, UPDATE ON public.production_operation_tool_requirements TO sw_erp_app;
GRANT SELECT, INSERT, UPDATE ON public.production_operation_attachments       TO sw_erp_app;
GRANT SELECT, INSERT, UPDATE ON public.production_batches                     TO sw_erp_app;
GRANT SELECT, INSERT         ON public.production_plan_audit_events           TO sw_erp_app;

-- 13. Permission Seeds & RBAC Alignment (Phase 1)
INSERT INTO public.permissions (key, description, module) VALUES
  ('production_plan:read', 'View production plans, revisions, operations, and planning queue', 'production_plans'),
  ('production_batch:read', 'View production batches linked to released production plans', 'production_batches'),
  ('production_batch:create', 'Create partial-quantity production batches from released production plans', 'production_batches')
ON CONFLICT (key) DO UPDATE SET
  description = EXCLUDED.description,
  module = EXCLUDED.module;

-- production_plan:read -> Owner(1), Admin(2), Programmer/Planner(3), Shop Floor IC(4), QC(5)
INSERT INTO public.role_permissions (role_id, permission_id)
SELECT r.role_id, p.id
FROM public.permissions p
CROSS JOIN (VALUES (1), (2), (3), (4), (5)) AS r(role_id)
WHERE p.key = 'production_plan:read'
ON CONFLICT (role_id, permission_id) DO NOTHING;

-- production_batch:read -> All 6 roles
INSERT INTO public.role_permissions (role_id, permission_id)
SELECT r.role_id, p.id
FROM public.permissions p
CROSS JOIN (VALUES (1), (2), (3), (4), (5), (6)) AS r(role_id)
WHERE p.key = 'production_batch:read'
ON CONFLICT (role_id, permission_id) DO NOTHING;

-- production_batch:create -> Programmer/Planner(3), Shop Floor IC(4)
INSERT INTO public.role_permissions (role_id, permission_id)
SELECT r.role_id, p.id
FROM public.permissions p
CROSS JOIN (VALUES (3), (4)) AS r(role_id)
WHERE p.key = 'production_batch:create'
ON CONFLICT (role_id, permission_id) DO NOTHING;

-- Grant machine_filter_set:manage to Programmer/Planner(3)
INSERT INTO public.role_permissions (role_id, permission_id)
SELECT 3, p.id
FROM public.permissions p
WHERE p.key = 'machine_filter_set:manage'
ON CONFLICT (role_id, permission_id) DO NOTHING;

-- Revoke customer:read from Programmer/Planner(3)
DELETE FROM public.role_permissions rp
USING public.permissions p
WHERE rp.permission_id = p.id
  AND rp.role_id = 3
  AND p.key = 'customer:read';
