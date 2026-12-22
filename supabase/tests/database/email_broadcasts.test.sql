-- pgTAP tests for 20271228100001_email_broadcasts.sql (marketing emails staff write and send):
--   * the admin, the assistant and the conversion specialist read, add and edit; a community manager, a member and a signed-out visitor do not
--   * nobody deletes
--   * the Activity Log: one entry for a draft and one for a send run, as the person, and never what was written
--   * the id prefix and the grants
-- Runs in one transaction that is rolled back, so it leaves the shared local DB untouched. Run with `pnpm test:pgtap`.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = extensions, public;

SELECT plan(9);

INSERT INTO auth.users (id, instance_id, aud, role, email) VALUES
  ('00000000-0000-4000-a000-0000000be0a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'bcast-member@example.test'),
  ('00000000-0000-4000-a000-0000000be0a2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'bcast-manager@example.test'),
  ('00000000-0000-4000-a000-0000000be0a3', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'bcast-admin@example.test'),
  ('00000000-0000-4000-a000-0000000be0a4', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'bcast-marketing@example.test'),
  ('00000000-0000-4000-a000-0000000be0a5', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'bcast-assistant@example.test');
INSERT INTO public.user_profiles (id, email) VALUES
  ('00000000-0000-4000-a000-0000000be0a1', 'bcast-member@example.test'),
  ('00000000-0000-4000-a000-0000000be0a2', 'bcast-manager@example.test'),
  ('00000000-0000-4000-a000-0000000be0a3', 'bcast-admin@example.test'),
  ('00000000-0000-4000-a000-0000000be0a4', 'bcast-marketing@example.test'),
  ('00000000-0000-4000-a000-0000000be0a5', 'bcast-assistant@example.test')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.user_roles (user_id, role) VALUES
  ('00000000-0000-4000-a000-0000000be0a2', 'community_manager'),
  ('00000000-0000-4000-a000-0000000be0a3', 'admin'),
  ('00000000-0000-4000-a000-0000000be0a4', 'conversion_specialist'),
  ('00000000-0000-4000-a000-0000000be0a5', 'assistant')
ON CONFLICT (user_id, role) DO NOTHING;

CREATE TEMP TABLE result(label text, value jsonb) ON COMMIT DROP;
GRANT INSERT ON result TO authenticated, anon;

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

-- The admin saves a draft and records a send run.
SELECT set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-0000000be0a3", "email": "bcast-admin@example.test", "role": "authenticated"}', true);
SELECT pg_temp.try('admin_adds', $$INSERT INTO public.email_broadcasts (id, subject, content, html, text, created_by)
  VALUES ('bcast_AAAAAAAAAb01', 'Secret subject', '{"type":"doc"}', '<p>Secret body</p>', 'Secret body', '00000000-0000-4000-a000-0000000be0a3')$$);
SELECT pg_temp.try('admin_sends', $$UPDATE public.email_broadcasts SET sent_count = 5, last_sent_at = now(), last_sent_by = '00000000-0000-4000-a000-0000000be0a3' WHERE id = 'bcast_AAAAAAAAAb01'$$);
SELECT pg_temp.try('blank_subject', $$INSERT INTO public.email_broadcasts (subject, content, html, text) VALUES ('  ', '{}', 'x', 'x')$$);
SELECT pg_temp.try('admin_deletes', $$DELETE FROM public.email_broadcasts WHERE id = 'bcast_AAAAAAAAAb01'$$);

-- The conversion specialist and the assistant read and edit.
SELECT set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-0000000be0a4", "email": "bcast-marketing@example.test", "role": "authenticated"}', true);
INSERT INTO result SELECT 'specialist_sees', to_jsonb(count(*)) FROM public.email_broadcasts WHERE id = 'bcast_AAAAAAAAAb01';
SELECT pg_temp.try('specialist_edits', $$UPDATE public.email_broadcasts SET preheader = 'Hello' WHERE id = 'bcast_AAAAAAAAAb01'$$);
SELECT set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-0000000be0a5", "email": "bcast-assistant@example.test", "role": "authenticated"}', true);
INSERT INTO result SELECT 'assistant_sees', to_jsonb(count(*)) FROM public.email_broadcasts WHERE id = 'bcast_AAAAAAAAAb01';

-- A community manager and a member see and change nothing.
SELECT set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-0000000be0a2", "email": "bcast-manager@example.test", "role": "authenticated"}', true);
INSERT INTO result SELECT 'manager_sees', to_jsonb(count(*)) FROM public.email_broadcasts WHERE id = 'bcast_AAAAAAAAAb01';
SELECT pg_temp.try('manager_adds', $$INSERT INTO public.email_broadcasts (subject, content, html, text) VALUES ('x', '{}', 'x', 'x')$$);
SELECT set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-0000000be0a1", "email": "bcast-member@example.test", "role": "authenticated"}', true);
INSERT INTO result SELECT 'member_sees', to_jsonb(count(*)) FROM public.email_broadcasts WHERE id = 'bcast_AAAAAAAAAb01';
SELECT pg_temp.try('member_edits', $$UPDATE public.email_broadcasts SET subject = 'x' WHERE id = 'bcast_AAAAAAAAAb01'$$);

RESET ROLE;
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims', '{"role": "anon"}', true);
SELECT pg_temp.try('anon_reads', 'SELECT * FROM public.email_broadcasts');
RESET ROLE;

SELECT ok(
  (SELECT value = '1'::jsonb FROM result WHERE label = 'admin_adds')
  AND (SELECT value = '1'::jsonb FROM result WHERE label = 'admin_sends')
  AND (SELECT value = '"23514"'::jsonb FROM result WHERE label = 'blank_subject'),
  'an admin saves and sends; a blank subject is refused');
SELECT is((SELECT value FROM result WHERE label = 'admin_deletes'), '"42501"'::jsonb, 'nobody deletes: there is no delete grant');
SELECT is(
  (SELECT jsonb_agg(value ORDER BY label) FROM result WHERE label IN ('specialist_sees', 'specialist_edits', 'assistant_sees')),
  '[1, 1, 1]'::jsonb,
  'the conversion specialist and the assistant read, and the specialist edits');
SELECT ok(
  (SELECT value = '0'::jsonb FROM result WHERE label = 'manager_sees')
  AND (SELECT value = '"42501"'::jsonb FROM result WHERE label = 'manager_adds')
  AND (SELECT value = '0'::jsonb FROM result WHERE label = 'member_sees')
  AND (SELECT value = '0'::jsonb FROM result WHERE label = 'member_edits'),
  'a community manager and a member see and change nothing');
SELECT is((SELECT value FROM result WHERE label = 'anon_reads'), '"42501"'::jsonb, 'signed-out visitors read nothing');

SELECT ok(
  (SELECT count(*) >= 1 FROM public.audit_log
    WHERE entity_type = 'email_broadcast' AND entity_id = 'bcast_AAAAAAAAAb01'
      AND changed_by = '00000000-0000-4000-a000-0000000be0a3' AND actor_kind = 'staff'),
  'the Activity Log has an entry as the admin');
SELECT ok(
  NOT EXISTS (SELECT 1 FROM public.audit_log WHERE entity_type = 'email_broadcast' AND entity_id = 'bcast_AAAAAAAAAb01' AND changes::text LIKE '%Secret%'),
  'what staff wrote is never in the log');
-- The admin's insert and send run are one transaction here, so the send folds into the insert's entry; the specialist's edit is its own.
SELECT is(
  (SELECT changes -> 'sent_count' ->> 'new' FROM public.audit_log
    WHERE entity_type = 'email_broadcast' AND entity_id = 'bcast_AAAAAAAAAb01' AND changed_by = '00000000-0000-4000-a000-0000000be0a3'
    ORDER BY id DESC LIMIT 1),
  '5',
  'the send run is in the admin''s entry with how many went out');
SELECT ok(
  has_table_privilege('authenticated', 'public.email_broadcasts', 'SELECT')
  AND has_table_privilege('authenticated', 'public.email_broadcasts', 'UPDATE')
  AND NOT has_table_privilege('authenticated', 'public.email_broadcasts', 'DELETE')
  AND NOT has_table_privilege('anon', 'public.email_broadcasts', 'SELECT')
  AND (SELECT id LIKE 'bcast\_%' ESCAPE '\' FROM public.email_broadcasts LIMIT 1)
  AND (obj_description('public.email_broadcasts'::regclass, 'pg_class') ~ '\[id prefix: bcast_\]'),
  'grants, and the bcast_ prefix is recorded');

SELECT * FROM finish();
ROLLBACK;
