-- ================================================================
-- Stage 3A — Move Priority & Authoritative Due Date to Work Order Parts
-- Executed as sw_erp_migrator via MIGRATION_DATABASE_URL.
-- Additive lossless migration:
--   1) Add priority & due_date to work_order_parts
--   2) Backfill from parent work_orders before dropping header priority
--   3) Verify zero NULL backfills, then enforce NOT NULL + CHECK + indexes
--   4) Drop work_orders.priority; retain work_orders.due_date as optional reference
-- ================================================================

-- 1. Add nullable columns first
ALTER TABLE public.work_order_parts
  ADD COLUMN "priority" TEXT,
  ADD COLUMN "due_date" DATE;

-- 2. Allow table owner (sw_erp_migrator) to read/backfill across all tenants inside this transaction
ALTER TABLE public.work_orders NO FORCE ROW LEVEL SECURITY;
ALTER TABLE public.work_order_parts NO FORCE ROW LEVEL SECURITY;

-- 3. Backfill existing part rows from parent work_orders (preserving all historical/archived rows too)
UPDATE public.work_order_parts AS p
SET
  priority = w.priority,
  due_date = w.due_date
FROM public.work_orders AS w
WHERE p.company_id = w.company_id
  AND p.work_order_id = w.id;

-- 4. Verify backfill completeness across all tenants before enforcing NOT NULL
DO $$
DECLARE
  v_missing_count INTEGER;
BEGIN
  SELECT count(*)::int
  INTO v_missing_count
  FROM public.work_order_parts
  WHERE priority IS NULL
     OR due_date IS NULL;

  IF v_missing_count > 0 THEN
    RAISE EXCEPTION 'Backfill verification failed: % work_order_parts rows remain NULL for priority or due_date', v_missing_count;
  END IF;
END $$;

-- 5. Restore FORCE ROW LEVEL SECURITY before finalizing constraints
ALTER TABLE public.work_orders FORCE ROW LEVEL SECURITY;
ALTER TABLE public.work_order_parts FORCE ROW LEVEL SECURITY;

-- 6. Enforce NOT NULL, CHECK constraints, and indexes on work_order_parts
ALTER TABLE public.work_order_parts
  ALTER COLUMN "priority" SET NOT NULL,
  ALTER COLUMN "due_date" SET NOT NULL;

ALTER TABLE public.work_order_parts
  ADD CONSTRAINT chk_work_order_parts_priority CHECK (
    priority IN ('STRICT', 'FLEXIBLE', 'URGENT')
  );

CREATE INDEX "work_order_parts_company_id_work_order_id_priority_idx"
  ON public.work_order_parts ("company_id", "work_order_id", "priority");

CREATE INDEX "work_order_parts_company_id_priority_idx"
  ON public.work_order_parts ("company_id", "priority");

CREATE INDEX "work_order_parts_company_id_due_date_idx"
  ON public.work_order_parts ("company_id", "due_date");

-- 5. Remove priority from work_orders and make header due_date optional reference
ALTER TABLE public.work_orders
  DROP CONSTRAINT chk_work_orders_priority,
  DROP CONSTRAINT chk_work_orders_due_date;

DROP INDEX IF EXISTS public."work_orders_company_id_priority_idx";

ALTER TABLE public.work_orders
  DROP COLUMN "priority",
  ALTER COLUMN "due_date" DROP NOT NULL;

ALTER TABLE public.work_orders
  ADD CONSTRAINT chk_work_orders_due_date CHECK (
    due_date IS NULL OR due_date >= order_date
  );
