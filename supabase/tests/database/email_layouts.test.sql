-- pgTAP tests for 20271231100000_email_layouts.sql (email layouts staff save to start marketing emails from):
--   * the admin, the assistant and the conversion specialist read, add, edit and delete; a community manager, a member and a signed-out visitor do not
--   * a blank name, a name that is too long and a document that is not an object are refused
--   * the Activity Log: an entry for a layout saved, renamed and deleted, as the person, and never what is in the layout
--   * the id prefix and the grants (nothing for anon)
-- Runs in one transaction that is rolled back, so it leaves the shared local DB untouched. Run with `pnpm test:pgtap`.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = extensions, public;

SELECT plan(11);

INSERT INTO auth.users (id, instance_id, aud, role, email) VALUES
  ('00000000-0000-4000-a000-0000000bf0a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'blay-member@example.test'),
  ('00000000-0000-4000-a000-0000000bf0a2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'blay-manager@example.test'),
  ('00000000-0000-4000-a000-0000000bf0a3', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'blay-admin@example.test'),
  ('00000000-0000-4000-a000-0000000bf0a4', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'blay-marketing@example.test'),
  ('00000000-0000-4000-a000-0000000bf0a5', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'blay-assistant@example.test');
INSERT INTO public.user_profiles (id, email) VALUES
  ('00000000-0000-4000-a000-0000000bf0a1', 'blay-member@example.test'),
  ('00000000-0000-4000-a000-0000000bf0a2', 'blay-manager@example.test'),
  ('00000000-0000-4000-a000-0000000bf0a3', 'blay-admin@example.test'),
  ('00000000-0000-4000-a000-0000000bf0a4', 'blay-marketing@example.test'),
  ('00000000-0000-4000-a000-0000000bf0a5', 'blay-assistant@example.test')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.user_roles (user_id, role) VALUES
  ('00000000-0000-4000-a000-0000000bf0a2', 'community_manager'),
  ('00000000-0000-4000-a000-0000000bf0a3', 'admin'),
  ('00000000-0000-4000-a000-0000000bf0a4', 'conversion_specialist'),
  ('00000000-0000-4000-a000-0000000bf0a5', 'assistant')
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

-- The admin saves a layout, renames it and changes its description.
SELECT set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-0000000bf0a3", "email": "blay-admin@example.test", "role": "authenticated"}', true);
SELECT pg_temp.try('admin_adds', $$INSERT INTO public.email_layouts (id, name, description, content, created_by)
  VALUES ('blay_AAAAAAAAAb01', 'Spring offer', 'Secret description', '{"type":"doc","content":[{"type":"text","text":"Secret words"}]}', '00000000-0000-4000-a000-0000000bf0a3')$$);
SELECT pg_temp.try('admin_renames', $$UPDATE public.email_layouts SET name = 'Summer offer' WHERE id = 'blay_AAAAAAAAAb01'$$);
SELECT pg_temp.try('blank_name', $$INSERT INTO public.email_layouts (name, content) VALUES ('  ', '{"type":"doc"}')$$);
SELECT pg_temp.try('long_name', $$INSERT INTO public.email_layouts (name, content) VALUES (repeat('x', 81), '{"type":"doc"}')$$);
SELECT pg_temp.try('not_an_object', $$INSERT INTO public.email_layouts (name, content) VALUES ('List', '[]')$$);

-- The conversion specialist and the assistant read, and the specialist edits.
SELECT set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-0000000bf0a4", "email": "blay-marketing@example.test", "role": "authenticated"}', true);
INSERT INTO result SELECT 'specialist_sees', to_jsonb(count(*)) FROM public.email_layouts WHERE id = 'blay_AAAAAAAAAb01';
SELECT pg_temp.try('specialist_edits', $$UPDATE public.email_layouts SET description = 'Changed' WHERE id = 'blay_AAAAAAAAAb01'$$);
SELECT set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-0000000bf0a5", "email": "blay-assistant@example.test", "role": "authenticated"}', true);
INSERT INTO result SELECT 'assistant_sees', to_jsonb(count(*)) FROM public.email_layouts WHERE id = 'blay_AAAAAAAAAb01';

-- A community manager and a member see and change nothing.
SELECT set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-0000000bf0a2", "email": "blay-manager@example.test", "role": "authenticated"}', true);
INSERT INTO result SELECT 'manager_sees', to_jsonb(count(*)) FROM public.email_layouts WHERE id = 'blay_AAAAAAAAAb01';
SELECT pg_temp.try('manager_adds', $$INSERT INTO public.email_layouts (name, content) VALUES ('x', '{"type":"doc"}')$$);
SELECT pg_temp.try('manager_deletes', $$DELETE FROM public.email_layouts WHERE id = 'blay_AAAAAAAAAb01'$$);
SELECT set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-0000000bf0a1", "email": "blay-member@example.test", "role": "authenticated"}', true);
INSERT INTO result SELECT 'member_sees', to_jsonb(count(*)) FROM public.email_layouts WHERE id = 'blay_AAAAAAAAAb01';
SELECT pg_temp.try('member_edits', $$UPDATE public.email_layouts SET name = 'x' WHERE id = 'blay_AAAAAAAAAb01'$$);
SELECT pg_temp.try('member_deletes', $$DELETE FROM public.email_layouts WHERE id = 'blay_AAAAAAAAAb01'$$);

-- The assistant deletes it (a layout is a template, unlike a sent broadcast).
SELECT set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-0000000bf0a5", "email": "blay-assistant@example.test", "role": "authenticated"}', true);

RESET ROLE;
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims', '{"role": "anon"}', true);
SELECT pg_temp.try('anon_reads', 'SELECT * FROM public.email_layouts');
RESET ROLE;

-- Still there after all of that, so the delete below is the one that counts.
INSERT INTO result SELECT 'still_there', to_jsonb(count(*)) FROM public.email_layouts WHERE id = 'blay_AAAAAAAAAb01';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-0000000bf0a5", "email": "blay-assistant@example.test", "role": "authenticated"}', true);
SELECT pg_temp.try('assistant_deletes', $$DELETE FROM public.email_layouts WHERE id = 'blay_AAAAAAAAAb01'$$);
RESET ROLE;

SELECT ok(
  (SELECT value = '1'::jsonb FROM result WHERE label = 'admin_adds')
  AND (SELECT value = '1'::jsonb FROM result WHERE label = 'admin_renames'),
  'an admin saves a layout and renames it');
SELECT ok(
  (SELECT value = '"23514"'::jsonb FROM result WHERE label = 'blank_name')
  AND (SELECT value = '"23514"'::jsonb FROM result WHERE label = 'long_name')
  AND (SELECT value = '"23514"'::jsonb FROM result WHERE label = 'not_an_object'),
  'a blank name, a name over 80 characters and a document that is not an object are refused');
SELECT is(
  (SELECT jsonb_agg(value ORDER BY label) FROM result WHERE label IN ('specialist_sees', 'specialist_edits', 'assistant_sees')),
  '[1, 1, 1]'::jsonb,
  'the conversion specialist and the assistant read, and the specialist edits');
SELECT ok(
  (SELECT value = '0'::jsonb FROM result WHERE label = 'manager_sees')
  AND (SELECT value = '"42501"'::jsonb FROM result WHERE label = 'manager_adds')
  AND (SELECT value = '0'::jsonb FROM result WHERE label = 'manager_deletes')
  AND (SELECT value = '0'::jsonb FROM result WHERE label = 'member_sees')
  AND (SELECT value = '0'::jsonb FROM result WHERE label = 'member_edits')
  AND (SELECT value = '0'::jsonb FROM result WHERE label = 'member_deletes'),
  'a community manager and a member see, add, change and delete nothing');
SELECT is((SELECT value FROM result WHERE label = 'anon_reads'), '"42501"'::jsonb, 'signed-out visitors read nothing');
SELECT ok(
  (SELECT value = '1'::jsonb FROM result WHERE label = 'still_there')
  AND (SELECT value = '1'::jsonb FROM result WHERE label = 'assistant_deletes')
  AND NOT EXISTS (SELECT 1 FROM public.email_layouts WHERE id = 'blay_AAAAAAAAAb01'),
  'staff who write email delete a layout, and nobody else could');

SELECT ok(
  (SELECT count(*) = 3 FROM public.audit_log
    WHERE entity_type = 'email_layout' AND entity_id = 'blay_AAAAAAAAAb01' AND actor_kind = 'staff'),
  'the Activity Log has an entry for the layout saved (with its rename), the description changed and the layout deleted');
SELECT ok(
  (SELECT bool_and(changed_by IS NOT NULL) FROM public.audit_log WHERE entity_type = 'email_layout' AND entity_id = 'blay_AAAAAAAAAb01')
  AND EXISTS (SELECT 1 FROM public.audit_log WHERE entity_type = 'email_layout' AND entity_id = 'blay_AAAAAAAAAb01' AND action = 'delete' AND changed_by = '00000000-0000-4000-a000-0000000bf0a5'),
  'each entry is as the person, and the delete is the assistant''s');
SELECT ok(
  NOT EXISTS (SELECT 1 FROM public.audit_log WHERE entity_type = 'email_layout' AND entity_id = 'blay_AAAAAAAAAb01' AND (changes::text LIKE '%Secret%' OR coalesce(entity_label, '') LIKE '%Secret%')),
  'what staff wrote (the document and the description) is never in the log');
SELECT ok(
  EXISTS (SELECT 1 FROM public.audit_log WHERE entity_type = 'email_layout' AND entity_id = 'blay_AAAAAAAAAb01' AND action = 'delete' AND (entity_label = 'Summer offer' OR changes::text LIKE '%Summer offer%')),
  'the layout''s name is in its delete entry, so the feed can say which one');
SELECT ok(
  has_table_privilege('authenticated', 'public.email_layouts', 'SELECT')
  AND has_table_privilege('authenticated', 'public.email_layouts', 'DELETE')
  AND NOT has_table_privilege('anon', 'public.email_layouts', 'SELECT')
  AND (obj_description('public.email_layouts'::regclass, 'pg_class') ~ '\[id prefix: blay_\]'),
  'grants, and the blay_ prefix is recorded');

SELECT * FROM finish();
ROLLBACK;
