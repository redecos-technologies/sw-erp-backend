-- ================================================================
-- Stage 2B Follow-up — Runtime Role Privilege Hardening
-- Schema default privileges on public grant DML to sw_erp_app;
-- explicitly revoke UPDATE/DELETE where immutability/soft-archive applies.
-- ================================================================

REVOKE UPDATE, DELETE ON public.machine_status_history      FROM sw_erp_app;
REVOKE DELETE         ON public.machines                    FROM sw_erp_app;
REVOKE DELETE         ON public.machine_maintenance_records FROM sw_erp_app;
