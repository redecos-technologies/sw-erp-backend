-- ================================================================
-- STAGE 3: POST-MIGRATION DBA PROVISIONING SCRIPT
-- Run ONCE as postgres superuser AFTER Stage 2 Prisma migration succeeds.
-- ================================================================

-- Step 1: Temporarily grant CREATE on public schema to sw_erp_auth_fn
-- so PostgreSQL allows transferring function ownership to that role.
GRANT CREATE ON SCHEMA public TO sw_erp_auth_fn;

-- Step 2: Transfer SECURITY DEFINER function ownership to sw_erp_auth_fn
ALTER FUNCTION public.auth_lookup_user_by_email(TEXT)
  OWNER TO sw_erp_auth_fn;

ALTER FUNCTION public.auth_lookup_user_by_username(TEXT, TEXT)
  OWNER TO sw_erp_auth_fn;

-- Step 3: Immediately revoke CREATE from sw_erp_auth_fn
REVOKE CREATE ON SCHEMA public FROM sw_erp_auth_fn;

-- Step 4: Grant EXECUTE exclusively to sw_erp_app after ownership transfer
-- (EXECUTE from PUBLIC was revoked immediately after function creation in Stage 2.)
GRANT EXECUTE ON FUNCTION public.auth_lookup_user_by_email(TEXT) TO sw_erp_app;
GRANT EXECUTE ON FUNCTION public.auth_lookup_user_by_username(TEXT, TEXT) TO sw_erp_app;

-- Step 5: Verification
SELECT
  p.proname                     AS function_name,
  r.rolname                     AS owner,
  pg_get_function_result(p.oid) AS result_type,
  p.proconfig                   AS config
FROM pg_proc p
JOIN pg_roles r ON r.oid = p.proowner
WHERE p.proname IN ('auth_lookup_user_by_email', 'auth_lookup_user_by_username')
  AND p.pronamespace = 'public'::regnamespace
ORDER BY p.proname;

SELECT
  has_schema_privilege('sw_erp_auth_fn', 'public', 'CREATE')                                          AS auth_fn_has_create,
  has_function_privilege('public', 'public.auth_lookup_user_by_email(text)', 'EXECUTE')               AS public_exec_email,
  has_function_privilege('public', 'public.auth_lookup_user_by_username(text, text)', 'EXECUTE')      AS public_exec_username,
  has_function_privilege('sw_erp_migrator', 'public.auth_lookup_user_by_email(text)', 'EXECUTE')      AS migrator_exec_email,
  has_function_privilege('sw_erp_migrator', 'public.auth_lookup_user_by_username(text, text)', 'EXECUTE') AS migrator_exec_username,
  has_function_privilege('sw_erp_app', 'public.auth_lookup_user_by_email(text)', 'EXECUTE')           AS app_exec_email,
  has_function_privilege('sw_erp_app', 'public.auth_lookup_user_by_username(text, text)', 'EXECUTE')  AS app_exec_username;
