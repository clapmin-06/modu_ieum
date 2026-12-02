-- Run AFTER applying the real migration. Expect 7 tables, RLS on for all, and no anon write grants.
select c.relname as table_name, c.relrowsecurity as rls_enabled
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relname like 'moduieum\_survey\_%' order by 1;

select table_name, grantee, privilege_type
from information_schema.role_table_grants
where table_schema = 'public' and table_name like 'moduieum\_survey\_%' and grantee in ('anon','authenticated')
order by 1, 2, 3;
