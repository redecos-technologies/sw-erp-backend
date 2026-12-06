-- ================================================================
-- Stage 3C — Individual-Piece Quality Control Inspection &
--   Append-Only Piece History
-- Executed as sw_erp_migrator via MIGRATION_DATABASE_URL.
-- ================================================================

-- 1. CreateTable: qc_submissions
CREATE TABLE "qc_submissions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "work_order_id" UUID NOT NULL,
    "work_order_part_id" UUID NOT NULL,
    "submitted_quantity" INTEGER NOT NULL,
    "submission_date" DATE NOT NULL DEFAULT CURRENT_DATE,
    "notes" TEXT,
    "created_by_id" UUID,
    "updated_by_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "qc_submissions_pkey" PRIMARY KEY ("id")
);

-- 2. CreateTable: qc_pieces
CREATE TABLE "qc_pieces" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "qc_submission_id" UUID NOT NULL,
    "work_order_id" UUID NOT NULL,
    "work_order_part_id" UUID NOT NULL,
    "piece_sequence" INTEGER NOT NULL,
    "piece_code" TEXT NOT NULL,
    "current_status" TEXT NOT NULL DEFAULT 'PENDING',
    "inspection_count" INTEGER NOT NULL DEFAULT 0,
    "is_invoiced" BOOLEAN NOT NULL DEFAULT false,
    "invoiced_at" TIMESTAMPTZ,
    "invoice_reference" TEXT,
    "last_inspected_by_id" UUID,
    "last_inspected_at" TIMESTAMPTZ,
    "last_remarks" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "qc_pieces_pkey" PRIMARY KEY ("id")
);

-- 3. CreateTable: qc_piece_inspections (strict append-only history)
CREATE TABLE "qc_piece_inspections" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "qc_submission_id" UUID NOT NULL,
    "qc_piece_id" UUID NOT NULL,
    "work_order_id" UUID NOT NULL,
    "work_order_part_id" UUID NOT NULL,
    "cycle_number" INTEGER NOT NULL,
    "previous_status" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "remarks" TEXT,
    "inspected_by_id" UUID,
    "inspected_by_name" TEXT NOT NULL,
    "inspected_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "qc_piece_inspections_pkey" PRIMARY KEY ("id")
);

-- 4. Indexes
CREATE INDEX "qc_submissions_company_id_idx" ON "qc_submissions"("company_id");
CREATE INDEX "qc_submissions_company_id_work_order_id_idx" ON "qc_submissions"("company_id", "work_order_id");
CREATE INDEX "qc_submissions_company_id_work_order_part_id_idx" ON "qc_submissions"("company_id", "work_order_part_id");
CREATE INDEX "qc_submissions_company_id_submission_date_idx" ON "qc_submissions"("company_id", "submission_date");
CREATE UNIQUE INDEX "uq_qc_submissions_company_id_id" ON "qc_submissions"("company_id", "id");

CREATE INDEX "qc_pieces_company_id_idx" ON "qc_pieces"("company_id");
CREATE INDEX "qc_pieces_company_id_qc_submission_id_current_status_idx" ON "qc_pieces"("company_id", "qc_submission_id", "current_status");
CREATE INDEX "qc_pieces_company_id_work_order_part_id_current_status_idx" ON "qc_pieces"("company_id", "work_order_part_id", "current_status");
CREATE INDEX "qc_pieces_company_id_work_order_part_id_is_invoiced_idx" ON "qc_pieces"("company_id", "work_order_part_id", "is_invoiced");
CREATE UNIQUE INDEX "uq_qc_pieces_company_id_id" ON "qc_pieces"("company_id", "id");
CREATE UNIQUE INDEX "uq_qc_pieces_part_seq" ON "qc_pieces"("company_id", "work_order_part_id", "piece_sequence");
CREATE UNIQUE INDEX "uq_qc_pieces_part_code" ON "qc_pieces"("company_id", "work_order_part_id", "piece_code");

CREATE INDEX "qc_piece_inspections_company_id_idx" ON "qc_piece_inspections"("company_id");
CREATE INDEX "qc_piece_inspections_company_id_qc_submission_id_inspected_at_idx" ON "qc_piece_inspections"("company_id", "qc_submission_id", "inspected_at");
CREATE INDEX "qc_piece_inspections_company_id_qc_piece_id_cycle_number_idx" ON "qc_piece_inspections"("company_id", "qc_piece_id", "cycle_number");
CREATE UNIQUE INDEX "uq_qc_piece_inspections_piece_cycle" ON "qc_piece_inspections"("company_id", "qc_piece_id", "cycle_number");

-- 5. Tenant-safe composite Foreign Keys
ALTER TABLE "qc_submissions" ADD CONSTRAINT "qc_submissions_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "qc_submissions" ADD CONSTRAINT "qc_submissions_company_work_order_fkey" FOREIGN KEY ("company_id", "work_order_id") REFERENCES "work_orders"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "qc_submissions" ADD CONSTRAINT "qc_submissions_company_part_fkey" FOREIGN KEY ("company_id", "work_order_part_id") REFERENCES "work_order_parts"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "qc_submissions" ADD CONSTRAINT "qc_submissions_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "qc_submissions" ADD CONSTRAINT "qc_submissions_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "qc_pieces" ADD CONSTRAINT "qc_pieces_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "qc_pieces" ADD CONSTRAINT "qc_pieces_company_submission_fkey" FOREIGN KEY ("company_id", "qc_submission_id") REFERENCES "qc_submissions"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "qc_pieces" ADD CONSTRAINT "qc_pieces_company_work_order_fkey" FOREIGN KEY ("company_id", "work_order_id") REFERENCES "work_orders"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "qc_pieces" ADD CONSTRAINT "qc_pieces_company_part_fkey" FOREIGN KEY ("company_id", "work_order_part_id") REFERENCES "work_order_parts"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "qc_pieces" ADD CONSTRAINT "qc_pieces_last_inspected_by_id_fkey" FOREIGN KEY ("last_inspected_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "qc_piece_inspections" ADD CONSTRAINT "qc_piece_inspections_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "qc_piece_inspections" ADD CONSTRAINT "qc_piece_inspections_company_submission_fkey" FOREIGN KEY ("company_id", "qc_submission_id") REFERENCES "qc_submissions"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "qc_piece_inspections" ADD CONSTRAINT "qc_piece_inspections_company_piece_fkey" FOREIGN KEY ("company_id", "qc_piece_id") REFERENCES "qc_pieces"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "qc_piece_inspections" ADD CONSTRAINT "qc_piece_inspections_company_work_order_fkey" FOREIGN KEY ("company_id", "work_order_id") REFERENCES "work_orders"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "qc_piece_inspections" ADD CONSTRAINT "qc_piece_inspections_company_part_fkey" FOREIGN KEY ("company_id", "work_order_part_id") REFERENCES "work_order_parts"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "qc_piece_inspections" ADD CONSTRAINT "qc_piece_inspections_inspected_by_id_fkey" FOREIGN KEY ("inspected_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 6. Domain CHECK constraints
ALTER TABLE public.qc_submissions ADD CONSTRAINT chk_qc_submissions_qty CHECK (submitted_quantity > 0);

ALTER TABLE public.qc_pieces ADD CONSTRAINT chk_qc_pieces_seq CHECK (piece_sequence > 0);
ALTER TABLE public.qc_pieces ADD CONSTRAINT chk_qc_pieces_status CHECK (
  current_status IN ('PENDING', 'ACCEPTED', 'REJECTED', 'REWORK')
);
ALTER TABLE public.qc_pieces ADD CONSTRAINT chk_qc_pieces_inspection_count CHECK (inspection_count >= 0);
ALTER TABLE public.qc_pieces ADD CONSTRAINT chk_qc_pieces_invoiced_only_accepted CHECK (
  is_invoiced = false OR current_status = 'ACCEPTED'
);

ALTER TABLE public.qc_piece_inspections ADD CONSTRAINT chk_qc_piece_inspections_cycle CHECK (cycle_number >= 1);
ALTER TABLE public.qc_piece_inspections ADD CONSTRAINT chk_qc_piece_inspections_prev_status CHECK (
  previous_status IN ('PENDING', 'REWORK')
);
ALTER TABLE public.qc_piece_inspections ADD CONSTRAINT chk_qc_piece_inspections_outcome CHECK (
  outcome IN ('ACCEPTED', 'REJECTED', 'REWORK')
);

-- 7. Seed qc:read permission (Owner=1, Admin=2, QC=5)
INSERT INTO public.permissions (key, description, module) VALUES
  ('qc:read', 'View QC inspection queues, individual pieces, and piece inspection logs', 'qc')
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.role_permissions (role_id, permission_id)
SELECT r.role_id, p.id
FROM public.permissions p
CROSS JOIN (VALUES (1), (2), (5)) AS r(role_id)
WHERE p.key = 'qc:read'
ON CONFLICT (role_id, permission_id) DO NOTHING;

-- 8. Enable RLS + FORCE RLS & append-only hardening
ALTER TABLE public.qc_submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qc_submissions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation_policy ON public.qc_submissions
  FOR ALL TO sw_erp_app
  USING (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid);

ALTER TABLE public.qc_pieces ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qc_pieces FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation_policy ON public.qc_pieces
  FOR ALL TO sw_erp_app
  USING (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid);

ALTER TABLE public.qc_piece_inspections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qc_piece_inspections FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation_policy ON public.qc_piece_inspections
  FOR ALL TO sw_erp_app
  USING (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid);

REVOKE ALL ON public.qc_submissions        FROM sw_erp_app;
REVOKE ALL ON public.qc_pieces             FROM sw_erp_app;
REVOKE ALL ON public.qc_piece_inspections  FROM sw_erp_app;

GRANT SELECT, INSERT, UPDATE ON public.qc_submissions       TO sw_erp_app;
GRANT SELECT, INSERT, UPDATE ON public.qc_pieces            TO sw_erp_app;
GRANT SELECT, INSERT         ON public.qc_piece_inspections TO sw_erp_app;
