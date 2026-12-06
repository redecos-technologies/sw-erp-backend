-- ================================================================
-- Stage 3A Additive Fix — Explicit Empty-Day (Unscheduled) Override
-- Marker Support in shift_schedules
-- Executed as sw_erp_migrator via MIGRATION_DATABASE_URL.
-- ================================================================

-- 1. Drop previous constraints on shift_schedules before relaxing nullability
ALTER TABLE public.shift_schedules
  DROP CONSTRAINT IF EXISTS chk_shift_schedules_status,
  DROP CONSTRAINT IF EXISTS chk_shift_schedules_times,
  DROP CONSTRAINT IF EXISTS chk_shift_schedules_duration;

-- 2. Allow shift reference and snapshot fields to be NULL only for UNSCHEDULED override markers
ALTER TABLE public.shift_schedules
  ALTER COLUMN shift_definition_id DROP NOT NULL,
  ALTER COLUMN shift_code_snapshot DROP NOT NULL,
  ALTER COLUMN shift_name_snapshot DROP NOT NULL,
  ALTER COLUMN start_time_snapshot DROP NOT NULL,
  ALTER COLUMN end_time_snapshot DROP NOT NULL,
  ALTER COLUMN duration_minutes_snapshot DROP NOT NULL,
  ALTER COLUMN color_hex_snapshot DROP NOT NULL;

-- 3. Enforce strict invariants across SCHEDULED, CANCELLED, and UNSCHEDULED rows
ALTER TABLE public.shift_schedules
  ADD CONSTRAINT chk_shift_schedules_status CHECK (
    status IN ('SCHEDULED', 'CANCELLED', 'UNSCHEDULED')
  ),
  ADD CONSTRAINT chk_shift_schedules_times CHECK (
    (start_time_snapshot IS NULL AND end_time_snapshot IS NULL)
    OR (
      start_time_snapshot ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
      AND end_time_snapshot ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    )
  ),
  ADD CONSTRAINT chk_shift_schedules_duration CHECK (
    duration_minutes_snapshot IS NULL
    OR (duration_minutes_snapshot > 0 AND duration_minutes_snapshot <= 1440)
  ),
  ADD CONSTRAINT chk_shift_schedules_row_shape CHECK (
    (
      status = 'SCHEDULED'
      AND shift_definition_id IS NOT NULL
      AND shift_code_snapshot IS NOT NULL
      AND shift_name_snapshot IS NOT NULL
      AND start_time_snapshot IS NOT NULL
      AND end_time_snapshot IS NOT NULL
      AND duration_minutes_snapshot IS NOT NULL
      AND color_hex_snapshot IS NOT NULL
    )
    OR (
      status = 'UNSCHEDULED'
      AND shift_definition_id IS NULL
      AND source_type = 'OVERRIDE'
      AND is_override = true
      AND shift_code_snapshot IS NULL
      AND shift_name_snapshot IS NULL
      AND start_time_snapshot IS NULL
      AND end_time_snapshot IS NULL
      AND duration_minutes_snapshot IS NULL
      AND color_hex_snapshot IS NULL
    )
    OR (
      status = 'CANCELLED'
      AND (
        (
          shift_definition_id IS NOT NULL
          AND shift_code_snapshot IS NOT NULL
          AND shift_name_snapshot IS NOT NULL
          AND start_time_snapshot IS NOT NULL
          AND end_time_snapshot IS NOT NULL
          AND duration_minutes_snapshot IS NOT NULL
          AND color_hex_snapshot IS NOT NULL
        )
        OR (
          shift_definition_id IS NULL
          AND source_type = 'OVERRIDE'
          AND shift_code_snapshot IS NULL
          AND shift_name_snapshot IS NULL
          AND start_time_snapshot IS NULL
          AND end_time_snapshot IS NULL
          AND duration_minutes_snapshot IS NULL
          AND color_hex_snapshot IS NULL
        )
      )
    )
  );

-- 4. Allow at most one active empty-day UNSCHEDULED override marker per (company_id, schedule_date)
CREATE UNIQUE INDEX idx_shift_schedules_unscheduled_date_unique
  ON public.shift_schedules (company_id, schedule_date)
  WHERE status = 'UNSCHEDULED';
