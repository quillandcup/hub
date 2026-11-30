-- pgTAP tests for 20271202000000_sponsored_access_assistant.sql (the assistant's access to sponsored access):
--   * is_assistant(): true for the assistant role only, callable by signed-in users and not by anon
--   * an assistant reads, adds, changes and deletes sponsored access, and the Activity Log names her as staff
--   * an admin still does; a member and a community manager still see and change nothing
-- Runs in one transaction that is rolled back, so it leaves the shared local DB untouched. Run with `pnpm test:pgtap`.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = extensions, public;

SELECT plan(9);

INSERT INTO auth.users (id, instance_id, aud, role, email) VALUES
  ('00000000-0000-4000-a000-00000005c0a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'spona-ann@example.test'),
  ('00000000-0000-4000-a000-00000005c0a2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'spona-cora@example.test'),
  ('00000000-0000-4000-a000-00000005c0a3', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'spona-dana@example.test'),
  ('00000000-0000-4000-a000-00000005c0a4', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'spona-mel@example.test');
INSERT INTO public.user_profiles (id, email) VALUES
  ('00000000-0000-4000-a000-00000005c0a1', 'spona-ann@example.test'),
  ('00000000-0000-4000-a000-00000005c0a2', 'spona-cora@example.test'),
  ('00000000-0000-4000-a000-00000005c0a3', 'spona-dana@example.test'),
  ('00000000-0000-4000-a000-00000005c0a4', 'spona-mel@example.test')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.user_roles (user_id, role) VALUES
  ('00000000-0000-4000-a000-00000005c0a1', 'assistant'),
  ('00000000-0000-4000-a000-00000005c0a2', 'community_manager'),
  ('00000000-0000-4000-a000-00000005c0a3', 'admin')
ON CONFLICT (user_id, role) DO NOTHING;
INSERT INTO public.members (id, name, email, joined_at, status, user_id) VALUES
  ('mbr_AAAAAAAAAt01', 'Spona Mel', 'spona-mel@example.test', now(), 'active', '00000000-0000-4000-a000-00000005c0a4'),
  ('mbr_AAAAAAAAAt02', 'Spona Ada', 'spona-ada@example.test', now(), 'active', NULL);

CREATE TEMP TABLE result(label text, value jsonb) ON COMMIT DROP;
GRANT INSERT ON result TO authenticated, anon;

-- Runs one statement as the current role and records how many rows it touched, or the error code.
CREATE FUNCTION pg_temp.try(p_label text, p_stmt text) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE n int;
BEGIN
  EXECUTE p_stmt;
  GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO result VALUES (p_label, to_jsonb(n));
EXCEPTION WHEN others THEN
  INSERT INTO result VALUES (p_label, to_jsonb(SQLSTATE));
END
$f$;
GRANT EXECUTE ON FUNCTION pg_temp.try(text, text) TO authenticated, anon;

SET LOCAL ROLE authenticated;

-- Ann (assistant).
SELECT set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-00000005c0a1", "email": "spona-ann@example.test", "role": "authenticated"}', true);
INSERT INTO result SELECT 'assistant_is_assistant', to_jsonb(public.is_assistant());
INSERT INTO result SELECT 'assistant_is_admin', to_jsonb(public.is_admin());
SELECT pg_temp.try('assistant_adds', $$INSERT INTO public.sponsored_access (id, member_id, covers, starts_on, sponsor, created_by)
  VALUES ('spon_AAAAAAAAAt01', 'mbr_AAAAAAAAAt02', 'membership', '2026-06-01', 'quill_and_cup', '00000000-0000-4000-a000-00000005c0a1')$$);
SELECT pg_temp.try('assistant_adds_second', $$INSERT INTO public.sponsored_access (id, member_id, covers, kajabi_purchase_id, sponsor)
  VALUES ('spon_AAAAAAAAAt02', 'mbr_AAAAAAAAAt02', 'course', 'kp_assist_1', 'quill_and_cup')$$);
SELECT pg_temp.try('assistant_ends', $$UPDATE public.sponsored_access SET ends_on = '2026-08-31' WHERE id = 'spon_AAAAAAAAAt01'$$);
INSERT INTO result SELECT 'assistant_sees', to_jsonb(count(*)) FROM public.sponsored_access WHERE member_id = 'mbr_AAAAAAAAAt02';
SELECT pg_temp.try('assistant_deletes', $$DELETE FROM public.sponsored_access WHERE id = 'spon_AAAAAAAAAt02'$$);

-- Dana (admin): still reads and changes.
SELECT set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-00000005c0a3", "email": "spona-dana@example.test", "role": "authenticated"}', true);
INSERT INTO result SELECT 'admin_is_assistant', to_jsonb(public.is_assistant());
INSERT INTO result SELECT 'admin_sees', to_jsonb(count(*)) FROM public.sponsored_access WHERE member_id = 'mbr_AAAAAAAAAt02';
SELECT pg_temp.try('admin_adds', $$INSERT INTO public.sponsored_access (member_id, covers, starts_on, sponsor) VALUES ('mbr_AAAAAAAAAt02', 'membership', '2025-01-01', 'quill_and_cup')$$);
SELECT pg_temp.try('admin_changes', $$UPDATE public.sponsored_access SET note = 'Checked' WHERE id = 'spon_AAAAAAAAAt01'$$);

-- Cora (community manager) and Mel (a member): see and change nothing.
SELECT set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-00000005c0a2", "email": "spona-cora@example.test", "role": "authenticated"}', true);
INSERT INTO result SELECT 'manager_is_assistant', to_jsonb(public.is_assistant());
INSERT INTO result SELECT 'manager_sees', to_jsonb(count(*)) FROM public.sponsored_access;
SELECT set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-00000005c0a4", "email": "spona-mel@example.test", "role": "authenticated"}', true);
INSERT INTO result SELECT 'member_is_assistant', to_jsonb(public.is_assistant());
INSERT INTO result SELECT 'member_sees', to_jsonb(count(*)) FROM public.sponsored_access;
SELECT pg_temp.try('member_adds', $$INSERT INTO public.sponsored_access (member_id, covers, starts_on, sponsor) VALUES ('mbr_AAAAAAAAAt01', 'membership', '2026-06-01', 'quill_and_cup')$$);
SELECT pg_temp.try('member_changes', $$UPDATE public.sponsored_access SET ends_on = NULL WHERE id = 'spon_AAAAAAAAAt01'$$);
SELECT pg_temp.try('member_deletes', $$DELETE FROM public.sponsored_access WHERE id = 'spon_AAAAAAAAAt01'$$);

RESET ROLE;

SELECT ok(
  (SELECT value = 'true'::jsonb FROM result WHERE label = 'assistant_is_assistant')
  AND (SELECT value = 'false'::jsonb FROM result WHERE label = 'assistant_is_admin')
  AND (SELECT value = 'false'::jsonb FROM result WHERE label = 'admin_is_assistant')
  AND (SELECT value = 'false'::jsonb FROM result WHERE label = 'manager_is_assistant')
  AND (SELECT value = 'false'::jsonb FROM result WHERE label = 'member_is_assistant'),
  'is_assistant() is true for the assistant only, and is_admin() is not widened');
SELECT ok(
  has_function_privilege('authenticated', 'public.is_assistant()', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.is_assistant()', 'EXECUTE'),
  'signed-in users may call is_assistant(); anon may not');
SELECT ok(
  (SELECT value = '1'::jsonb FROM result WHERE label = 'assistant_adds')
  AND (SELECT value = '1'::jsonb FROM result WHERE label = 'assistant_adds_second'),
  'an assistant adds sponsored access');
SELECT ok(
  (SELECT value = '1'::jsonb FROM result WHERE label = 'assistant_ends')
  AND (SELECT value = '2'::jsonb FROM result WHERE label = 'assistant_sees'),
  'an assistant changes a row and reads them');
SELECT ok(
  (SELECT value = '1'::jsonb FROM result WHERE label = 'assistant_deletes')
  AND NOT EXISTS (SELECT 1 FROM public.sponsored_access WHERE id = 'spon_AAAAAAAAAt02'),
  'an assistant deletes a row');
SELECT ok(
  (SELECT count(*) = 1 FROM public.audit_log
    WHERE entity_type = 'sponsored_access' AND entity_id = 'spon_AAAAAAAAAt01' AND action = 'insert'
      AND changed_by = '00000000-0000-4000-a000-00000005c0a1' AND actor_kind = 'staff'),
  'the Activity Log names the assistant as staff');
SELECT ok(
  (SELECT value = '1'::jsonb FROM result WHERE label = 'admin_sees')
  AND (SELECT value = '1'::jsonb FROM result WHERE label = 'admin_adds')
  AND (SELECT value = '1'::jsonb FROM result WHERE label = 'admin_changes'),
  'an admin still reads, adds and changes');
SELECT ok(
  (SELECT value = '0'::jsonb FROM result WHERE label = 'manager_sees')
  AND (SELECT value = '0'::jsonb FROM result WHERE label = 'member_sees')
  AND (SELECT value = '"42501"'::jsonb FROM result WHERE label = 'member_adds')
  AND (SELECT value = '0'::jsonb FROM result WHERE label = 'member_changes')
  AND (SELECT value = '0'::jsonb FROM result WHERE label = 'member_deletes'),
  'a community manager and a member see nothing, and a member adds, changes or deletes nothing');
SELECT is(
  (SELECT ends_on FROM public.sponsored_access WHERE id = 'spon_AAAAAAAAAt01'),
  '2026-08-31'::date,
  'the member''s attempts left the row as the assistant set it');

SELECT * FROM finish(true);
ROLLBACK;
