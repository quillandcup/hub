-- pgTAP tests for retiring the status overrides (20271205100000, contract 20271206100000):
--   * the old table and its one-off copy function are gone
--   * reprocess_members_atomic Step 4: a supported access membership period covering today (an Eastern day) makes the
--     member active; one that is over, a purchase row, or one that has not started does not; a hiatus still wins
-- Runs in one transaction that is rolled back, so it leaves the shared local DB untouched. Run with `pnpm test:pgtap`.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = extensions, public;

SELECT plan(9);

SELECT hasnt_table('public', 'member_status_overrides', 'the status overrides table is gone');
SELECT hasnt_function('public', 'copy_status_overrides_to_supported_access', 'and so is its one-off copy function');
SELECT is((SELECT count(*)::int FROM public.member_data_handling WHERE table_name = 'member_status_overrides'), 0, 'the removal on request no longer lists it');

INSERT INTO public.members (id, name, email, joined_at, status) VALUES
  ('mbr_AAAAAAAAAr01', 'Retire Ada', 'retire-ada@example.test', now(), 'cancelled'),
  ('mbr_AAAAAAAAAr02', 'Retire Bea', 'retire-bea@example.test', now(), 'cancelled'),
  ('mbr_AAAAAAAAAr04', 'Retire Dee', 'retire-dee@example.test', now(), 'cancelled'),
  ('mbr_AAAAAAAAAr05', 'Retire Eve', 'retire-eve@example.test', now(), 'cancelled'),
  ('mbr_AAAAAAAAAr06', 'Retire Fay', 'retire-fay@example.test', now(), 'cancelled');

-- Step 4: what makes a member active. Today is an Eastern day.
INSERT INTO public.supported_access (member_id, covers, starts_on, ends_on, kind) VALUES
  ('mbr_AAAAAAAAAr01', 'membership', '2024-03-01', NULL, 'comped'),
  ('mbr_AAAAAAAAAr02', 'membership', '2025-01-01', '2025-06-30', 'comped'),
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
