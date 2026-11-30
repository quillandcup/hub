-- pgTAP tests for 20271201200001_sponsored_access.sql (who paid for a member's access):
--   * admins read, add, change and delete; a community manager, a member and a signed-out visitor see and change nothing
--   * the checks: what a row covers, who paid (scholarship reserved), dates in order, a membership period has a first day and
--     no purchase, a purchase has a reference, an event id only on an event, the giver is someone else
--   * a removed giver clears the link and keeps the row; a removed member takes their rows along
--   * the Activity Log: added, changed and removed as the admin, without what was typed
--   * the id prefix, the grants, the member data handling
-- Runs in one transaction that is rolled back, so it leaves the shared local DB untouched. Run with `pnpm test:pgtap`.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = extensions, public;

SELECT plan(17);

INSERT INTO auth.users (id, instance_id, aud, role, email) VALUES
  ('00000000-0000-4000-a000-00000005b0a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'spon-carol@example.test'),
  ('00000000-0000-4000-a000-00000005b0a2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'spon-cora@example.test'),
  ('00000000-0000-4000-a000-00000005b0a3', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'spon-dana@example.test');
INSERT INTO public.user_profiles (id, email) VALUES
  ('00000000-0000-4000-a000-00000005b0a1', 'spon-carol@example.test'),
  ('00000000-0000-4000-a000-00000005b0a2', 'spon-cora@example.test'),
  ('00000000-0000-4000-a000-00000005b0a3', 'spon-dana@example.test')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.user_roles (user_id, role) VALUES
  ('00000000-0000-4000-a000-00000005b0a2', 'community_manager'),
  ('00000000-0000-4000-a000-00000005b0a3', 'admin')
ON CONFLICT (user_id, role) DO NOTHING;
INSERT INTO public.members (id, name, email, joined_at, status, user_id) VALUES
  ('mbr_AAAAAAAAAs01', 'Spon Carol', 'spon-carol@example.test', now(), 'active', '00000000-0000-4000-a000-00000005b0a1'),
  ('mbr_AAAAAAAAAs02', 'Spon Ada', 'spon-ada@example.test', now(), 'active', NULL),
  ('mbr_AAAAAAAAAs03', 'Spon Bea', 'spon-bea@example.test', now(), 'active', NULL);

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

-- Dana (admin).
SELECT set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-00000005b0a3", "email": "spon-dana@example.test", "role": "authenticated"}', true);
SELECT pg_temp.try('admin_adds_period', $$INSERT INTO public.sponsored_access (id, member_id, covers, starts_on, ends_on, sponsor, in_exchange_for, note, created_by)
  VALUES ('spon_AAAAAAAAAs01', 'mbr_AAAAAAAAAs02', 'membership', '2026-06-01', NULL, 'quill_and_cup', 'hosting a retreat at her home', 'A private note', '00000000-0000-4000-a000-00000005b0a3')$$);
SELECT pg_temp.try('admin_adds_gift', $$INSERT INTO public.sponsored_access (id, member_id, covers, kajabi_purchase_id, sponsor, giver_member_id)
  VALUES ('spon_AAAAAAAAAs02', 'mbr_AAAAAAAAAs02', 'course', 'kp_1', 'member', 'mbr_AAAAAAAAAs03')$$);
SELECT pg_temp.try('admin_adds_scholarship', $$INSERT INTO public.sponsored_access (member_id, covers, kajabi_purchase_id, sponsor) VALUES ('mbr_AAAAAAAAAs02', 'program', 'kp_2', 'scholarship')$$);
SELECT pg_temp.try('bad_covers', $$INSERT INTO public.sponsored_access (member_id, covers, starts_on, sponsor) VALUES ('mbr_AAAAAAAAAs02', 'boat', '2026-06-01', 'quill_and_cup')$$);
SELECT pg_temp.try('bad_sponsor', $$INSERT INTO public.sponsored_access (member_id, covers, starts_on, sponsor) VALUES ('mbr_AAAAAAAAAs02', 'membership', '2026-06-01', 'pirates')$$);
SELECT pg_temp.try('dates_backwards', $$INSERT INTO public.sponsored_access (member_id, covers, starts_on, ends_on, sponsor) VALUES ('mbr_AAAAAAAAAs02', 'membership', '2026-06-01', '2026-05-31', 'quill_and_cup')$$);
SELECT pg_temp.try('period_without_start', $$INSERT INTO public.sponsored_access (member_id, covers, sponsor) VALUES ('mbr_AAAAAAAAAs02', 'membership', 'quill_and_cup')$$);
SELECT pg_temp.try('period_with_purchase', $$INSERT INTO public.sponsored_access (member_id, covers, starts_on, kajabi_purchase_id, sponsor) VALUES ('mbr_AAAAAAAAAs02', 'membership', '2026-06-01', 'kp_1', 'quill_and_cup')$$);
SELECT pg_temp.try('purchase_without_reference', $$INSERT INTO public.sponsored_access (member_id, covers, sponsor) VALUES ('mbr_AAAAAAAAAs02', 'course', 'quill_and_cup')$$);
SELECT pg_temp.try('blank_purchase_id', $$INSERT INTO public.sponsored_access (member_id, covers, kajabi_purchase_id, sponsor) VALUES ('mbr_AAAAAAAAAs02', 'course', '  ', 'quill_and_cup')$$);
SELECT pg_temp.try('own_giver', $$INSERT INTO public.sponsored_access (member_id, covers, starts_on, sponsor, giver_member_id) VALUES ('mbr_AAAAAAAAAs02', 'membership', '2026-06-01', 'member', 'mbr_AAAAAAAAAs02')$$);
SELECT pg_temp.try('admin_ends', $$UPDATE public.sponsored_access SET ends_on = '2026-08-31' WHERE id = 'spon_AAAAAAAAAs01'$$);
INSERT INTO result SELECT 'admin_sees', to_jsonb(count(*)) FROM public.sponsored_access WHERE member_id = 'mbr_AAAAAAAAAs02';

-- Cora (community manager) and Carol (a member): see and change nothing.
SELECT set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-00000005b0a2", "email": "spon-cora@example.test", "role": "authenticated"}', true);
INSERT INTO result SELECT 'manager_sees', to_jsonb(count(*)) FROM public.sponsored_access;
SELECT pg_temp.try('manager_adds', $$INSERT INTO public.sponsored_access (member_id, covers, starts_on, sponsor) VALUES ('mbr_AAAAAAAAAs02', 'membership', '2026-06-01', 'quill_and_cup')$$);
SELECT pg_temp.try('manager_changes', $$UPDATE public.sponsored_access SET ends_on = NULL WHERE id = 'spon_AAAAAAAAAs01'$$);
SELECT pg_temp.try('manager_deletes', $$DELETE FROM public.sponsored_access WHERE id = 'spon_AAAAAAAAAs01'$$);
SELECT set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-00000005b0a1", "email": "spon-carol@example.test", "role": "authenticated"}', true);
INSERT INTO result SELECT 'member_sees', to_jsonb(count(*)) FROM public.sponsored_access;
SELECT pg_temp.try('member_adds', $$INSERT INTO public.sponsored_access (member_id, covers, starts_on, sponsor) VALUES ('mbr_AAAAAAAAAs01', 'membership', '2026-06-01', 'quill_and_cup')$$);

RESET ROLE;
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims', '{"role": "anon"}', true);
SELECT pg_temp.try('anon_reads', 'SELECT * FROM public.sponsored_access');
RESET ROLE;

SELECT ok(
  (SELECT value = '1'::jsonb FROM result WHERE label = 'admin_adds_period')
  AND (SELECT value = '1'::jsonb FROM result WHERE label = 'admin_adds_gift')
  AND (SELECT value = '1'::jsonb FROM result WHERE label = 'admin_adds_scholarship'),
  'an admin adds an open-ended period, a gift of a course, and a scholarship (reserved in the check)');
SELECT ok(
  (SELECT value = '"23514"'::jsonb FROM result WHERE label = 'bad_covers')
  AND (SELECT value = '"23514"'::jsonb FROM result WHERE label = 'bad_sponsor'),
  'what it covers and who paid are from the fixed sets');
SELECT is((SELECT value FROM result WHERE label = 'dates_backwards'), '"23514"'::jsonb, 'the last day is not before the first');
SELECT ok(
  (SELECT value = '"23514"'::jsonb FROM result WHERE label = 'period_without_start')
  AND (SELECT value = '"23514"'::jsonb FROM result WHERE label = 'period_with_purchase'),
  'a membership period has a first day and no purchase');
SELECT ok(
  (SELECT value = '"23514"'::jsonb FROM result WHERE label = 'purchase_without_reference')
  AND (SELECT value = '"23514"'::jsonb FROM result WHERE label = 'blank_purchase_id'),
  'a purchase row names its purchase');
SELECT is((SELECT value FROM result WHERE label = 'own_giver'), '"23514"'::jsonb, 'the giver is someone else');
SELECT ok(
  (SELECT value = '1'::jsonb FROM result WHERE label = 'admin_ends')
  AND (SELECT value = '3'::jsonb FROM result WHERE label = 'admin_sees'),
  'an admin changes a row and reads them');
SELECT ok(
  (SELECT value = '0'::jsonb FROM result WHERE label = 'manager_sees')
  AND (SELECT value = '"42501"'::jsonb FROM result WHERE label = 'manager_adds')
  AND (SELECT value = '0'::jsonb FROM result WHERE label = 'manager_changes')
  AND (SELECT value = '0'::jsonb FROM result WHERE label = 'manager_deletes'),
  'a community manager sees nothing and adds, changes or deletes nothing');
SELECT ok(
  (SELECT value = '0'::jsonb FROM result WHERE label = 'member_sees')
  AND (SELECT value = '"42501"'::jsonb FROM result WHERE label = 'member_adds'),
  'a member sees nothing and adds nothing');
SELECT is((SELECT value FROM result WHERE label = 'anon_reads'), '"42501"'::jsonb, 'signed-out visitors read nothing');

SELECT is(
  (SELECT ends_on FROM public.sponsored_access WHERE id = 'spon_AAAAAAAAAs01'),
  '2026-08-31'::date,
  'the refused attempts left the row as the admin set it');

-- The Activity Log: one entry for the period (added, then ended, folded into it in this one transaction), as the admin,
-- never with what was typed.
SELECT ok(
  (SELECT count(*) = 1 FROM public.audit_log
    WHERE entity_type = 'sponsored_access' AND entity_id = 'spon_AAAAAAAAAs01' AND action = 'insert'
      AND changed_by = '00000000-0000-4000-a000-00000005b0a3' AND actor_kind = 'staff' AND member_id = 'mbr_AAAAAAAAAs02'),
  'the entry names the admin and the member');
SELECT ok(
  (SELECT NOT (changes::text LIKE '%private note%') AND NOT (changes::text LIKE '%her home%')
     AND changes->'note'->>'new' = '[redacted]' AND changes->'in_exchange_for'->>'new' = '[redacted]'
   FROM public.audit_log WHERE entity_type = 'sponsored_access' AND entity_id = 'spon_AAAAAAAAAs01' AND action = 'insert'),
  'the note and what it was in exchange for are logged as changed and never with their text');

-- A removed giver clears the link and keeps the gift; deleting a row is logged.
DELETE FROM public.members WHERE id = 'mbr_AAAAAAAAAs03';
SELECT ok(
  (SELECT giver_member_id IS NULL AND sponsor = 'member' FROM public.sponsored_access WHERE id = 'spon_AAAAAAAAAs02'),
  'removing the giver clears the link and keeps the row');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-00000005b0a3", "email": "spon-dana@example.test", "role": "authenticated"}', true);
SELECT pg_temp.try('admin_deletes', $$DELETE FROM public.sponsored_access WHERE id = 'spon_AAAAAAAAAs02'$$);
RESET ROLE;
SELECT ok(
  (SELECT value = '1'::jsonb FROM result WHERE label = 'admin_deletes')
  AND EXISTS (SELECT 1 FROM public.audit_log WHERE entity_type = 'sponsored_access' AND entity_id = 'spon_AAAAAAAAAs02' AND action = 'delete'),
  'an admin deletes a row, and the delete is logged');

-- Grants, ids, member data handling.
SELECT ok(
  has_table_privilege('authenticated', 'public.sponsored_access', 'SELECT')
  AND has_table_privilege('authenticated', 'public.sponsored_access', 'INSERT')
  AND has_table_privilege('authenticated', 'public.sponsored_access', 'UPDATE')
  AND has_table_privilege('authenticated', 'public.sponsored_access', 'DELETE')
  AND NOT has_table_privilege('anon', 'public.sponsored_access', 'SELECT')
  AND has_table_privilege('service_role', 'public.sponsored_access', 'SELECT')
  AND (SELECT id LIKE 'spon\_%' ESCAPE '\' FROM public.sponsored_access WHERE kajabi_purchase_id = 'kp_2')
  AND (obj_description('public.sponsored_access'::regclass, 'pg_class') ~ '\[id prefix: spon_\]'),
  'grants: signed-in users (row-level security limits them to admins and assistants) and the service role; nothing for anon; ids carry the spon_ prefix');

DELETE FROM public.members WHERE id = 'mbr_AAAAAAAAAs02';
SELECT ok(
  (SELECT count(*) = 0 FROM public.sponsored_access WHERE member_id = 'mbr_AAAAAAAAAs02')
  AND EXISTS (SELECT 1 FROM public.member_data_handling WHERE table_name = 'sponsored_access' AND column_name = 'member_id' AND action = 'delete')
  AND EXISTS (SELECT 1 FROM public.member_data_handling WHERE table_name = 'sponsored_access' AND column_name = 'giver_member_id' AND action = 'null'),
  'removing a member removes their rows; a giver is cleared (member_data_handling)');

SELECT * FROM finish(true);
ROLLBACK;
