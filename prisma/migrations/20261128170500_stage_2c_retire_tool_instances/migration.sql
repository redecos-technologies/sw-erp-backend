-- ================================================================
-- Stage 2C Refactor (Part 2) — Retire Obsolete ToolInstance & Legacy
--   Definition/Split History Tables after Verified Data Migration
-- ================================================================

DROP TABLE IF EXISTS public.tool_resharpening_records;
DROP TABLE IF EXISTS public.tool_status_history;
DROP TABLE IF EXISTS public.tool_condition_history;
DROP TABLE IF EXISTS public.tool_life_transactions;
DROP TABLE IF EXISTS public.tool_instances;
DROP TABLE IF EXISTS public.tools_legacy_definitions;

DELETE FROM public.company_sequences WHERE entity_key = 'TOOL_INSTANCE';
DELETE FROM public.permissions WHERE key = 'tool:manage-instances';
