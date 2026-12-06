-- Stage 2B — Replace Auto-Generated Machine Codes with Manual Company-Scoped Unique Machine Codes

-- 1. Pre-flight check: abort safely if duplicate normalized machine codes already exist within any company.
--    Never silently rename or overwrite existing machine identifiers.
DO $$
DECLARE
  v_dup RECORD;
BEGIN
  SELECT company_id, LOWER(btrim(machine_code)) AS normalized_code, COUNT(*) AS dup_count
    INTO v_dup
    FROM public.machines
   GROUP BY company_id, LOWER(btrim(machine_code))
  HAVING COUNT(*) > 1
   LIMIT 1;

  IF FOUND THEN
    RAISE EXCEPTION 'Cannot enforce case-insensitive machine_code uniqueness: duplicate normalized code "%" exists in company % (% rows). Resolve duplicates manually before retrying.',
      v_dup.normalized_code, v_dup.company_id, v_dup.dup_count;
  END IF;
END $$;

-- 2. Remove the old MCH-XXXXX regex CHECK constraint and enforce non-empty trimmed length instead.
ALTER TABLE public.machines
  DROP CONSTRAINT IF EXISTS chk_machines_code_format;

ALTER TABLE public.machines
  ADD CONSTRAINT chk_machines_code_non_empty CHECK (
    btrim(machine_code) <> '' AND char_length(btrim(machine_code)) <= 64
  );

-- 3. Enforce case-insensitive company-level uniqueness directly in PostgreSQL.
CREATE UNIQUE INDEX IF NOT EXISTS "idx_machines_company_code_ci_unique"
  ON public.machines ("company_id", LOWER(btrim("machine_code")));
