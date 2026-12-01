-- pgTAP tests for 20271205100000_retire_status_overrides.sql:
--   * copy_status_overrides_to_supported_access copies gift and special overrides as comped membership periods, with their
--     dates, reason and notes, author and creation time; leaves direct_stripe overrides out; and copies nothing twice
--   * only the database owner runs it (not a signed-in person)
--   * reprocess_members_atomic Step 4: a supported access membership period covering today (an Eastern day) makes the
--     member active; one that is over, a purchase row, or one that has not started does not; a hiatus still wins
-- Runs in one transaction that is rolled back, so it leaves the shared local DB untouched. Run with `pnpm test:pgtap`.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = extensions, public;

SELECT plan(12);

INSERT INTO auth.users (id, instance_id, aud, role, email) VALUES
  ('00000000-0000-4000-a000-00000005c0a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'retire-staff@example.test');

INSERT INTO public.members (id, name, email, joined_at, status) VALUES
  ('mbr_AAAAAAAAAr01', 'Retire Ada', 'retire-ada@example.test', now(), 'cancelled'),
  ('mbr_AAAAAAAAAr02', 'Retire Bea', 'retire-bea@example.test', now(), 'cancelled'),
  ('mbr_AAAAAAAAAr03', 'Retire Cy', 'retire-cy@example.test', now(), 'cancelled'),
  ('mbr_AAAAAAAAAr04', 'Retire Dee', 'retire-dee@example.test', now(), 'cancelled'),
  ('mbr_AAAAAAAAAr05', 'Retire Eve', 'retire-eve@example.test', now(), 'cancelled'),
  ('mbr_AAAAAAAAAr06', 'Retire Fay', 'retire-fay@example.test', now(), 'cancelled');

INSERT INTO public.member_status_overrides (member_id, override_type, reason, notes, starts_at, expires_at, created_by, created_at) VALUES
  ('mbr_AAAAAAAAAr01', 'gift', 'Quill & Cup gives it', 'Since the launch', '2024-03-01', NULL, '00000000-0000-4000-a000-00000005c0a1', '2024-03-01T12:00:00Z'),
  ('mbr_AAAAAAAAAr02', 'special', 'A special arrangement', NULL, '2025-01-01', '2025-06-30', NULL, '2025-01-01T12:00:00Z'),
  ('mbr_AAAAAAAAAr03', 'direct_stripe', 'Pays in Stripe', NULL, '2025-01-01', NULL, NULL, '2025-01-01T12:00:00Z');

SELECT ok(public.copy_status_overrides_to_supported_access() >= 2, 'copies the gift and the special override (and any others the local database holds)');

SELECT results_eq(
  $$ SELECT member_id, covers, kind, starts_on, ends_on, created_by, created_at FROM public.supported_access
     WHERE member_id IN ('mbr_AAAAAAAAAr01', 'mbr_AAAAAAAAAr02', 'mbr_AAAAAAAAAr03') ORDER BY member_id $$,
  $$ VALUES ('mbr_AAAAAAAAAr01'::text, 'membership'::text, 'comped'::text, '2024-03-01'::date, NULL::date, '00000000-0000-4000-a000-00000005c0a1'::uuid, '2024-03-01T12:00:00Z'::timestamptz),
            ('mbr_AAAAAAAAAr02', 'membership', 'comped', '2025-01-01', '2025-06-30', NULL, '2025-01-01T12:00:00Z') $$,
  'each is a comped membership period with the override''s dates, author and creation time; direct_stripe is not copied'
);

SELECT ok(
  (SELECT note FROM public.supported_access WHERE member_id = 'mbr_AAAAAAAAAr01') LIKE 'Moved from status override % (gift): Quill & Cup gives it' || E'\n' || 'Since the launch',
  'the note names the override and keeps its reason and notes'
);

SELECT is(public.copy_status_overrides_to_supported_access(), 0, 'running it again copies nothing');
SELECT is((SELECT count(*)::int FROM public.supported_access WHERE member_id IN ('mbr_AAAAAAAAAr01', 'mbr_AAAAAAAAAr02')), 2, 'and leaves one row per override');

SELECT is(
  has_function_privilege('authenticated', 'public.copy_status_overrides_to_supported_access()', 'EXECUTE'),
  false,
  'a signed-in person cannot run the copy'
);

-- Step 4: what makes a member active. Today is an Eastern day.
INSERT INTO public.supported_access (member_id, covers, starts_on, ends_on, kind) VALUES
  ('mbr_AAAAAAAAAr04', 'membership', (now() AT TIME ZONE public.org_timezone())::date, (now() AT TIME ZONE public.org_timezone())::date, 'gifted'),
  ('mbr_AAAAAAAAAr05', 'membership', (now() AT TIME ZONE public.org_timezone())::date + 1, NULL, 'comped');
INSERT INTO public.supported_access (member_id, covers, kajabi_purchase_id, kind) VALUES
  ('mbr_AAAAAAAAAr06', 'course', 'kp_retire_1', 'comped');
INSERT INTO public.member_hiatus_history (member_id, start_date, reason) VALUES
  ('mbr_AAAAAAAAAr01', (now() AT TIME ZONE public.org_timezone())::date - 1, 'test hiatus');

SELECT lives_ok($$ SELECT public.reprocess_members_atomic('[]'::jsonb) $$, 'reprocess runs with no Kajabi rows');

SELECT is((SELECT status FROM public.members WHERE id = 'mbr_AAAAAAAAAr04'), 'active', 'a period that starts and ends today makes the member active (both ends inclusive)');
SELECT is((SELECT status FROM public.members WHERE id = 'mbr_AAAAAAAAAr02'), 'cancelled', 'a period that is over does not');
SELECT is((SELECT status FROM public.members WHERE id = 'mbr_AAAAAAAAAr05'), 'cancelled', 'a period that starts tomorrow does not yet');
SELECT is((SELECT status FROM public.members WHERE id = 'mbr_AAAAAAAAAr06'), 'cancelled', 'a supported purchase is not membership');
SELECT is((SELECT status FROM public.members WHERE id = 'mbr_AAAAAAAAAr01'), 'on_hiatus', 'a hiatus still wins over an open-ended comped period');

SELECT * FROM finish(true);
ROLLBACK;
