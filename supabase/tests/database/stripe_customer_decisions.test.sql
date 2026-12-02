-- pgTAP tests for 20271212100001_stripe_customer_decisions.sql: what staff decided about a Stripe customer no member matched.
--   * the table's checks: a member decision has a member and no reason, a not-a-member decision has a reason and no member,
--     'other' needs a note, one decision per Stripe customer, a known kind and reason, a customer id that is not blank
--   * ids are scdc_ ids; the member link cascades on delete
--   * an admin and an assistant read, decide and undo; a community manager and a member see and change nothing; anon has no grant
--   * the Activity Log names the person, records the decision and its undo, and never shows the note
-- Stripe customer ids here are fake (cus_TEST...). Runs in one transaction that is rolled back, so it leaves the shared local DB
-- untouched. Run with `pnpm test:pgtap`.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = extensions, public;

SELECT plan(17);

INSERT INTO auth.users (id, instance_id, aud, role, email) VALUES
  ('00000000-0000-4000-a000-00000005d0a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'scd-ann@example.test'),
  ('00000000-0000-4000-a000-00000005d0a2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'scd-cora@example.test'),
  ('00000000-0000-4000-a000-00000005d0a3', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'scd-dana@example.test'),
  ('00000000-0000-4000-a000-00000005d0a4', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'scd-mel@example.test');
INSERT INTO public.user_profiles (id, email) VALUES
  ('00000000-0000-4000-a000-00000005d0a1', 'scd-ann@example.test'),
  ('00000000-0000-4000-a000-00000005d0a2', 'scd-cora@example.test'),
  ('00000000-0000-4000-a000-00000005d0a3', 'scd-dana@example.test'),
  ('00000000-0000-4000-a000-00000005d0a4', 'scd-mel@example.test')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.user_roles (user_id, role) VALUES
  ('00000000-0000-4000-a000-00000005d0a1', 'assistant'),
  ('00000000-0000-4000-a000-00000005d0a2', 'community_manager'),
  ('00000000-0000-4000-a000-00000005d0a3', 'admin')
ON CONFLICT (user_id, role) DO NOTHING;
INSERT INTO public.members (id, name, email, joined_at, status, user_id) VALUES
  ('mbr_AAAAAAAAAd01', 'Scd Mel', 'scd-mel@example.test', now(), 'active', '00000000-0000-4000-a000-00000005d0a4'),
  ('mbr_AAAAAAAAAd02', 'Scd Ada', 'scd-ada@example.test', now(), 'active', NULL);

-- The table's checks, as the table owner (RLS does not apply).
SELECT lives_ok(
  $$INSERT INTO public.stripe_customer_decisions (stripe_customer_id, kind, member_id) VALUES ('cus_TEST_m1', 'member', 'mbr_AAAAAAAAAd02')$$,
  'a member decision with a member is accepted');
SELECT lives_ok(
  $$INSERT INTO public.stripe_customer_decisions (stripe_customer_id, kind, reason) VALUES ('cus_TEST_n1', 'not_member', 'test')$$,
  'a not-a-member decision with a reason is accepted');
SELECT throws_ok(
  $$INSERT INTO public.stripe_customer_decisions (stripe_customer_id, kind) VALUES ('cus_TEST_m2', 'member')$$,
  '23514', NULL, 'a member decision needs a member');
SELECT throws_ok(
  $$INSERT INTO public.stripe_customer_decisions (stripe_customer_id, kind, member_id, reason) VALUES ('cus_TEST_m3', 'member', 'mbr_AAAAAAAAAd02', 'test')$$,
  '23514', NULL, 'a member decision has no reason');
SELECT throws_ok(
  $$INSERT INTO public.stripe_customer_decisions (stripe_customer_id, kind) VALUES ('cus_TEST_n2', 'not_member')$$,
  '23514', NULL, 'a not-a-member decision needs a reason');
SELECT throws_ok(
  $$INSERT INTO public.stripe_customer_decisions (stripe_customer_id, kind, member_id, reason) VALUES ('cus_TEST_n3', 'not_member', 'mbr_AAAAAAAAAd02', 'test')$$,
  '23514', NULL, 'a not-a-member decision has no member');
SELECT throws_ok(
  $$INSERT INTO public.stripe_customer_decisions (stripe_customer_id, kind, reason) VALUES ('cus_TEST_n4', 'not_member', 'other')$$,
  '23514', NULL, 'the reason other needs a note');
SELECT throws_ok(
  $$INSERT INTO public.stripe_customer_decisions (stripe_customer_id, kind, reason, note) VALUES ('cus_TEST_n5', 'not_member', 'other', '   ')$$,
  '23514', NULL, 'and not a blank one');
SELECT throws_ok(
  $$INSERT INTO public.stripe_customer_decisions (stripe_customer_id, kind, reason) VALUES ('cus_TEST_n1', 'not_member', 'test')$$,
  '23505', NULL, 'a Stripe customer has one decision');
SELECT throws_ok(
  $$INSERT INTO public.stripe_customer_decisions (stripe_customer_id, kind, reason) VALUES ('  ', 'not_member', 'test')$$,
  '23514', NULL, 'a blank customer id is refused');

SELECT matches(
  (SELECT id FROM public.stripe_customer_decisions WHERE stripe_customer_id = 'cus_TEST_n1'),
  '^scdc_[1-9A-HJ-NP-Za-km-z]{12}$',
  'the id is an scdc_ id');

-- Who may do what.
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

-- Ann (assistant): reads, decides and undoes.
SELECT set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-00000005d0a1", "email": "scd-ann@example.test", "role": "authenticated"}', true);
INSERT INTO result SELECT 'assistant_sees', to_jsonb(count(*)) FROM public.stripe_customer_decisions;
SELECT pg_temp.try('assistant_links', $$INSERT INTO public.stripe_customer_decisions (stripe_customer_id, kind, member_id, note, decided_by)
  VALUES ('cus_TEST_a1', 'member', 'mbr_AAAAAAAAAd02', 'Private words', '00000000-0000-4000-a000-00000005d0a1')$$);
SELECT pg_temp.try('assistant_sets_aside', $$INSERT INTO public.stripe_customer_decisions (stripe_customer_id, kind, reason) VALUES ('cus_TEST_a2', 'not_member', 'one_off_buyer')$$);
SELECT pg_temp.try('assistant_undoes', $$DELETE FROM public.stripe_customer_decisions WHERE stripe_customer_id = 'cus_TEST_a2'$$);

-- Dana (admin): reads, decides and undoes too.
SELECT set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-00000005d0a3", "email": "scd-dana@example.test", "role": "authenticated"}', true);
INSERT INTO result SELECT 'admin_sees', to_jsonb(count(*)) FROM public.stripe_customer_decisions WHERE stripe_customer_id LIKE 'cus_TEST_%';
SELECT pg_temp.try('admin_sets_aside', $$INSERT INTO public.stripe_customer_decisions (stripe_customer_id, kind, reason) VALUES ('cus_TEST_d1', 'not_member', 'test')$$);
SELECT pg_temp.try('admin_undoes', $$DELETE FROM public.stripe_customer_decisions WHERE stripe_customer_id = 'cus_TEST_d1'$$);

-- Cora (community manager) and Mel (a member): see and change nothing.
SELECT set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-00000005d0a2", "email": "scd-cora@example.test", "role": "authenticated"}', true);
INSERT INTO result SELECT 'manager_sees', to_jsonb(count(*)) FROM public.stripe_customer_decisions;
SELECT pg_temp.try('manager_adds', $$INSERT INTO public.stripe_customer_decisions (stripe_customer_id, kind, reason) VALUES ('cus_TEST_c1', 'not_member', 'test')$$);
SELECT set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-00000005d0a4", "email": "scd-mel@example.test", "role": "authenticated"}', true);
INSERT INTO result SELECT 'member_sees', to_jsonb(count(*)) FROM public.stripe_customer_decisions;
SELECT pg_temp.try('member_adds', $$INSERT INTO public.stripe_customer_decisions (stripe_customer_id, kind, reason) VALUES ('cus_TEST_e1', 'not_member', 'test')$$);
SELECT pg_temp.try('member_changes', $$UPDATE public.stripe_customer_decisions SET reason = 'one_off_buyer' WHERE stripe_customer_id = 'cus_TEST_n1'$$);
SELECT pg_temp.try('member_deletes', $$DELETE FROM public.stripe_customer_decisions WHERE stripe_customer_id = 'cus_TEST_n1'$$);

-- Signed out: no privilege on the table at all.
RESET ROLE;
SET LOCAL ROLE anon;
SELECT pg_temp.try('anon_reads', $$SELECT 1 FROM public.stripe_customer_decisions$$);
RESET ROLE;

SELECT ok(
  (SELECT value = '2'::jsonb FROM result WHERE label = 'assistant_sees')
  AND (SELECT value = '1'::jsonb FROM result WHERE label = 'assistant_links')
  AND (SELECT value = '1'::jsonb FROM result WHERE label = 'assistant_sets_aside')
  AND (SELECT value = '1'::jsonb FROM result WHERE label = 'assistant_undoes'),
  'an assistant reads, links, sets aside and undoes');
SELECT ok(
  (SELECT value = '3'::jsonb FROM result WHERE label = 'admin_sees')
  AND (SELECT value = '1'::jsonb FROM result WHERE label = 'admin_sets_aside')
  AND (SELECT value = '1'::jsonb FROM result WHERE label = 'admin_undoes'),
  'an admin reads, sets aside and undoes');
SELECT ok(
  (SELECT value = '0'::jsonb FROM result WHERE label = 'manager_sees')
  AND (SELECT value = '"42501"'::jsonb FROM result WHERE label = 'manager_adds')
  AND (SELECT value = '0'::jsonb FROM result WHERE label = 'member_sees')
  AND (SELECT value = '"42501"'::jsonb FROM result WHERE label = 'member_adds')
  AND (SELECT value = '0'::jsonb FROM result WHERE label = 'member_changes')
  AND (SELECT value = '0'::jsonb FROM result WHERE label = 'member_deletes')
  AND (SELECT value = '"42501"'::jsonb FROM result WHERE label = 'anon_reads'),
  'a community manager and a member see and change nothing, and anon has no access');

-- The Activity Log.
SELECT ok(
  (SELECT count(*) = 1 FROM public.audit_log
    WHERE entity_type = 'stripe_customer_decision' AND action = 'insert' AND member_id = 'mbr_AAAAAAAAAd02'
      AND changed_by = '00000000-0000-4000-a000-00000005d0a1' AND actor_kind = 'staff')
  AND (SELECT count(*) = 1 FROM public.audit_log
    WHERE entity_type = 'stripe_customer_decision' AND action = 'delete' AND changes -> 'kind' ->> 'old' = 'not_member'
      AND changed_by = '00000000-0000-4000-a000-00000005d0a1' AND actor_kind = 'staff' AND member_id IS NULL),
  'the Activity Log names the person for a decision and for its undo, with the member on a link');
SELECT ok(
  NOT EXISTS (SELECT 1 FROM public.audit_log WHERE entity_type = 'stripe_customer_decision' AND changes::text LIKE '%Private words%')
  AND (SELECT changes -> 'note' ->> 'new' FROM public.audit_log WHERE entity_type = 'stripe_customer_decision' AND action = 'insert' AND member_id = 'mbr_AAAAAAAAAd02' AND changed_by = '00000000-0000-4000-a000-00000005d0a1') = '[redacted]',
  'the note is logged as changed and never with its words');

-- A member's removal takes the decisions linked to them along.
DELETE FROM public.members WHERE id = 'mbr_AAAAAAAAAd02';
SELECT is((SELECT count(*)::int FROM public.stripe_customer_decisions WHERE stripe_customer_id IN ('cus_TEST_m1', 'cus_TEST_a1')), 0, 'deleting a member deletes the decisions that link a customer to them');

SELECT * FROM finish(true);
ROLLBACK;
