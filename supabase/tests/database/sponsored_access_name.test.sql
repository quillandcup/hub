-- pgTAP tests for the move from supported_access to sponsored_access (20271207100000_sponsored_access_name.sql):
--   * sponsored_access has today's shape (kind, not the first version's sponsor) and the old shape is gone
--   * the copy keeps ids, is idempotent, and copies every row
--   * until supported_access is dropped, a write to it (the code live during the deploy) is mirrored into sponsored_access
--     with the same id, logged once in the Activity Log as sponsored_access, by the person who made it
--   * a stale supported_access row never overwrites a newer sponsored_access row: a merge-moved row stays when the old
--     member goes, and a column changed since keeps its value
--   * the mirror function is not callable by signed-in users; no Activity Log row is left on supported_access
-- Runs in one transaction that is rolled back, so it leaves the shared local DB untouched. Run with `pnpm test:pgtap`.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = extensions, public;

SELECT plan(11);

SELECT has_column('public', 'sponsored_access', 'kind', 'sponsored_access says who paid in kind');
SELECT hasnt_column('public', 'sponsored_access', 'sponsor', 'the first version''s sponsor column is gone with its table');

INSERT INTO auth.users (id, instance_id, aud, role, email) VALUES
  ('00000000-0000-4000-a000-00000005d0a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'spnm-dana@example.test');
INSERT INTO public.user_profiles (id, email) VALUES
  ('00000000-0000-4000-a000-00000005d0a1', 'spnm-dana@example.test')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.user_roles (user_id, role) VALUES ('00000000-0000-4000-a000-00000005d0a1', 'admin')
ON CONFLICT (user_id, role) DO NOTHING;
INSERT INTO public.members (id, name, email, joined_at, status) VALUES
  ('mbr_AAAAAAAAAt01', 'Spnm Ada', 'spnm-ada@example.test', now(), 'active'),
  ('mbr_AAAAAAAAAt02', 'Spnm Bea', 'spnm-bea@example.test', now(), 'active'),
  ('mbr_AAAAAAAAAt03', 'Spnm Cleo', 'spnm-cleo@example.test', now(), 'active'),
  ('mbr_AAAAAAAAAt04', 'Spnm Dot', 'spnm-dot@example.test', now(), 'active');

-- The copy: rows that reached supported_access without the mirror (as before the migration), copied twice.
ALTER TABLE public.supported_access DISABLE TRIGGER sponsored_access_mirror;
INSERT INTO public.supported_access (id, member_id, covers, starts_on, kind, note, created_at) VALUES
  ('supa_AAAAAAAAAt01', 'mbr_AAAAAAAAAt01', 'membership', '2026-01-01', 'comped', 'copied note', '2026-01-02T00:00:00Z'),
  ('supa_AAAAAAAAAt02', 'mbr_AAAAAAAAAt02', 'membership', '2026-02-01', 'gifted', NULL, '2026-02-02T00:00:00Z');
ALTER TABLE public.supported_access ENABLE TRIGGER sponsored_access_mirror;
INSERT INTO public.sponsored_access (id, member_id, covers, starts_on, ends_on, kajabi_purchase_id, event_id, kind, giver_member_id, in_exchange_for, note, created_by, created_at, updated_at)
SELECT id, member_id, covers, starts_on, ends_on, kajabi_purchase_id, event_id, kind, giver_member_id, in_exchange_for, note, created_by, created_at, updated_at
FROM public.supported_access
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.sponsored_access (id, member_id, covers, starts_on, ends_on, kajabi_purchase_id, event_id, kind, giver_member_id, in_exchange_for, note, created_by, created_at, updated_at)
SELECT id, member_id, covers, starts_on, ends_on, kajabi_purchase_id, event_id, kind, giver_member_id, in_exchange_for, note, created_by, created_at, updated_at
FROM public.supported_access
ON CONFLICT (id) DO NOTHING;
-- Their history, relabelled as the migration does.
UPDATE public.audit_log SET entity_type = 'sponsored_access' WHERE entity_type = 'supported_access';

SELECT ok(
  (SELECT count(*) FROM public.sponsored_access WHERE id IN ('supa_AAAAAAAAAt01', 'supa_AAAAAAAAAt02')) = 2
  AND (SELECT note = 'copied note' AND created_at = '2026-01-02T00:00:00Z' FROM public.sponsored_access WHERE id = 'supa_AAAAAAAAAt01')
  AND NOT EXISTS (SELECT id FROM public.supported_access EXCEPT SELECT id FROM public.sponsored_access),
  'the copy keeps ids, values and timestamps, runs twice without duplicating, and leaves no id behind');

-- The deploy window: the admin writes supported_access, as the code live before the deploy does.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-00000005d0a1", "email": "spnm-dana@example.test", "role": "authenticated"}', true);
INSERT INTO public.supported_access (id, member_id, covers, starts_on, kind, in_exchange_for, created_by)
  VALUES ('supa_AAAAAAAAAt03', 'mbr_AAAAAAAAAt03', 'membership', '2026-03-01', 'comped', 'hosting', '00000000-0000-4000-a000-00000005d0a1');
RESET ROLE;

SELECT ok(
  (SELECT member_id = 'mbr_AAAAAAAAAt03' AND kind = 'comped' AND in_exchange_for = 'hosting' AND created_by = '00000000-0000-4000-a000-00000005d0a1'
     FROM public.sponsored_access WHERE id = 'supa_AAAAAAAAAt03'),
  'a row added to supported_access appears in sponsored_access with the same id and values');
SELECT ok(
  (SELECT count(*) FROM public.audit_log WHERE entity_id = 'supa_AAAAAAAAAt03') = 1
  AND (SELECT entity_type = 'sponsored_access' AND action = 'insert' AND actor_kind = 'staff'
         AND changed_by = '00000000-0000-4000-a000-00000005d0a1' AND changes #>> '{in_exchange_for,new}' = '[redacted]'
       FROM public.audit_log WHERE entity_id = 'supa_AAAAAAAAAt03'),
  'it is logged once, as sponsored access, by the admin, without what was typed');

SET LOCAL ROLE authenticated;
UPDATE public.supported_access SET ends_on = '2026-05-31' WHERE id = 'supa_AAAAAAAAAt03';
RESET ROLE;
SELECT ok(
  (SELECT ends_on = '2026-05-31' FROM public.sponsored_access WHERE id = 'supa_AAAAAAAAAt03')
  AND (SELECT count(*) FROM public.audit_log WHERE entity_id = 'supa_AAAAAAAAAt03' AND entity_type = 'sponsored_access') = 1
  AND NOT EXISTS (SELECT 1 FROM public.audit_log WHERE entity_type = 'supported_access'),
  'a change is mirrored too, folded into the same Activity Log row in its transaction');

SET LOCAL ROLE authenticated;
DELETE FROM public.supported_access WHERE id = 'supa_AAAAAAAAAt03';
RESET ROLE;
SELECT ok(
  NOT EXISTS (SELECT 1 FROM public.sponsored_access WHERE id = 'supa_AAAAAAAAAt03')
  AND NOT EXISTS (SELECT 1 FROM public.audit_log WHERE entity_type = 'supported_access'),
  'a delete is mirrored, and nothing is left logged under supported_access');

-- After the deploy: the new code edits sponsored_access and supported_access goes stale.
-- A merge moved Ada's row to Dot; then Ada (the duplicate) is deleted, cascading to her stale supported_access row.
UPDATE public.sponsored_access SET member_id = 'mbr_AAAAAAAAAt04' WHERE id = 'supa_AAAAAAAAAt01';
DELETE FROM public.members WHERE id = 'mbr_AAAAAAAAAt01';
SELECT ok(
  (SELECT member_id = 'mbr_AAAAAAAAAt04' FROM public.sponsored_access WHERE id = 'supa_AAAAAAAAAt01')
  AND NOT EXISTS (SELECT 1 FROM public.supported_access WHERE id = 'supa_AAAAAAAAAt01'),
  'a row moved to another member stays when the stale copy of it goes with the old member');

-- Staff changed Bea's row in sponsored_access; a stale write to another column of supported_access keeps that change.
UPDATE public.sponsored_access SET ends_on = '2026-09-30', note = 'newer note' WHERE id = 'supa_AAAAAAAAAt02';
UPDATE public.supported_access SET note = 'stale note', in_exchange_for = 'editing' WHERE id = 'supa_AAAAAAAAAt02';
SELECT ok(
  (SELECT ends_on = '2026-09-30' AND note = 'newer note' AND in_exchange_for = 'editing' FROM public.sponsored_access WHERE id = 'supa_AAAAAAAAAt02'),
  'a stale update changes only the columns sponsored_access still holds as they were');

-- A stale delete of a row changed since is not mirrored.
DELETE FROM public.supported_access WHERE id = 'supa_AAAAAAAAAt02';
SELECT ok(
  EXISTS (SELECT 1 FROM public.sponsored_access WHERE id = 'supa_AAAAAAAAAt02'),
  'a stale delete leaves a row that was changed in sponsored_access');

SELECT ok(
  NOT has_function_privilege('authenticated', 'public.mirror_supported_access_to_sponsored_access()', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.mirror_supported_access_to_sponsored_access()', 'EXECUTE'),
  'the mirror function runs only as a trigger');

SELECT * FROM finish(true);
ROLLBACK;
