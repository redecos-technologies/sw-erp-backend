-- ================================================================
-- STAGE 1A SECURITY VERIFICATION CHECKLIST
-- Run after Stage 1 (Pre-Migration), Stage 2 (Prisma Migration),
-- and Stage 3 (Post-Migration DBA Script) have all completed.
-- ================================================================

-- 16.1 Role attributes
SELECT rolname, rolsuper AS superuser, rolbypassrls AS bypass_rls,
       rolcanlogin AS can_login, rolcreatedb, rolcreaterole
FROM pg_roles
WHERE rolname IN ('sw_erp_app', 'sw_erp_migrator', 'sw_erp_auth_fn')
ORDER BY rolname;

-- 16.2 No unintended role memberships (expected: 0 rows)
SELECT r.rolname AS member, g.rolname AS member_of
FROM pg_auth_members am
JOIN pg_roles r ON r.oid = am.member
JOIN pg_roles g ON g.oid = am.roleid
WHERE r.rolname IN ('sw_erp_app', 'sw_erp_auth_fn', 'sw_erp_migrator')
   OR g.rolname IN ('sw_erp_app', 'sw_erp_auth_fn', 'sw_erp_migrator');

-- 16.3 Schema privileges
SELECT r.rolname,
  has_schema_privilege(r.rolname, 'public', 'USAGE')  AS usage,
  has_schema_privilege(r.rolname, 'public', 'CREATE') AS create
FROM pg_roles r
WHERE r.rolname IN ('sw_erp_app', 'sw_erp_auth_fn', 'sw_erp_migrator')
ORDER BY r.rolname;

-- 16.4 Table privileges
SELECT table_name, grantee, privilege_type
FROM information_schema.role_table_grants
WHERE grantee IN ('sw_erp_app', 'sw_erp_auth_fn')
  AND table_schema = 'public'
  AND table_name IN ('companies', 'users', 'permissions', 'role_permissions')
ORDER BY table_name, grantee, privilege_type;

-- 16.5 Function ownership & return type
SELECT p.proname, r.rolname AS owner, pg_get_function_result(p.oid) AS result_type,
       p.proconfig AS config
FROM pg_proc p
JOIN pg_roles r ON r.oid = p.proowner
WHERE p.proname IN ('auth_lookup_user_by_email', 'auth_lookup_user_by_username')
  AND p.pronamespace = 'public'::regnamespace
ORDER BY p.proname;

-- 16.6 Function EXECUTE grants
SELECT
  p.proname,
  CASE
    WHEN p.proacl IS NULL THEN 'PUBLIC'
    ELSE COALESCE(r.rolname::text, 'PUBLIC')
  END AS grantee,
  COALESCE(a.privilege_type, 'EXECUTE (default ACL)') AS privilege_type
FROM pg_proc p
LEFT JOIN LATERAL aclexplode(p.proacl) a(grantor, grantee, privilege_type, is_grantable) ON TRUE
LEFT JOIN pg_roles r ON r.oid = a.grantee
WHERE p.proname IN ('auth_lookup_user_by_email', 'auth_lookup_user_by_username')
  AND p.pronamespace = 'public'::regnamespace
ORDER BY p.proname, grantee;

SELECT
  has_function_privilege('public', 'public.auth_lookup_user_by_email(text)', 'EXECUTE')               AS public_exec_email,
  has_function_privilege('public', 'public.auth_lookup_user_by_username(text, text)', 'EXECUTE')      AS public_exec_username,
  has_function_privilege('sw_erp_migrator', 'public.auth_lookup_user_by_email(text)', 'EXECUTE')      AS migrator_exec_email,
  has_function_privilege('sw_erp_migrator', 'public.auth_lookup_user_by_username(text, text)', 'EXECUTE') AS migrator_exec_username,
  has_function_privilege('sw_erp_app', 'public.auth_lookup_user_by_email(text)', 'EXECUTE')           AS app_exec_email,
  has_function_privilege('sw_erp_app', 'public.auth_lookup_user_by_username(text, text)', 'EXECUTE')  AS app_exec_username;

-- 16.7 RLS configuration
SELECT schemaname, tablename, policyname, roles, cmd, qual
FROM pg_policies
WHERE schemaname = 'public' AND tablename IN ('companies', 'users')
ORDER BY tablename, policyname;

SELECT relname, relrowsecurity AS rls_enabled, relforcerowsecurity AS rls_forced
FROM pg_class
WHERE relname IN ('companies', 'users')
  AND relnamespace = 'public'::regnamespace;

-- 16.8 Table ownership (expected: 0 rows)
SELECT schemaname, tablename, tableowner
FROM pg_tables
WHERE schemaname = 'public' AND tableowner != 'sw_erp_migrator';

-- 16.9 Constraints, unique indexes, and absence of user_role enum
SELECT typname FROM pg_type
WHERE typnamespace = 'public'::regnamespace AND typname = 'user_role';

SELECT conrelid::regclass AS table_name, conname, pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE conrelid IN ('public.users'::regclass, 'public.role_permissions'::regclass)
  AND contype = 'c'
ORDER BY conrelid::regclass::text, conname;

SELECT tablename, indexname, indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND indexname IN (
    'idx_users_email_unique',
    'idx_users_username_company',
    'idx_users_one_owner_per_company',
    'uq_role_permission'
  )
ORDER BY tablename, indexname;
