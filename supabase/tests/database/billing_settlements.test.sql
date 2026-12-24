-- pgTAP tests for 20271220100000_billing_settlements.sql (links staff confirmed between a hand-made invoice and the invoices it collected):
--   * admins read, add and revoke; a community manager, a member and a signed-out visitor see and change nothing
--   * one ACTIVE link per settled invoice; a revoked one is history and the invoice can be linked again
--   * the link is append-only: only a revoke may change a row, once; nobody deletes; an invoice is not linked to itself
--   * the Activity Log: one entry per confirmed invoice, as the admin
--   * the id prefix, the grants, the member data handling
-- Runs in one transaction that is rolled back, so it leaves the shared local DB untouched. Run with `pnpm test:pgtap`.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = extensions, public;

SELECT plan(15);

INSERT INTO auth.users (id, instance_id, aud, role, email) VALUES
  ('00000000-0000-4000-a000-0000000bd0a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'settle-carol@example.test'),
  ('00000000-0000-4000-a000-0000000bd0a2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'settle-cora@example.test'),
  ('00000000-0000-4000-a000-0000000bd0a3', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'settle-dana@example.test');
INSERT INTO public.user_profiles (id, email) VALUES
  ('00000000-0000-4000-a000-0000000bd0a1', 'settle-carol@example.test'),
  ('00000000-0000-4000-a000-0000000bd0a2', 'settle-cora@example.test'),
  ('00000000-0000-4000-a000-0000000bd0a3', 'settle-dana@example.test')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.user_roles (user_id, role) VALUES
  ('00000000-0000-4000-a000-0000000bd0a2', 'community_manager'),
  ('00000000-0000-4000-a000-0000000bd0a3', 'admin')
ON CONFLICT (user_id, role) DO NOTHING;
INSERT INTO public.members (id, name, email, joined_at, status, user_id) VALUES
  ('mbr_AAAAAAAAAs01', 'Settle Carol', 'settle-carol@example.test', now(), 'active', '00000000-0000-4000-a000-0000000bd0a1'),
  ('mbr_AAAAAAAAAs02', 'Settle Ada', 'settle-ada@example.test', now(), 'active', NULL);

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
SELECT set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-0000000bd0a3", "email": "settle-dana@example.test", "role": "authenticated"}', true);
SELECT pg_temp.try('admin_confirms', $$INSERT INTO public.billing_settlements (id, member_id, settling_invoice_id, settled_invoice_id, settling_amount_cents, settled_amount_cents, confirmed_by) VALUES
  ('bset_AAAAAAAAAs01', 'mbr_AAAAAAAAAs02', 'in_catch', 'in_may', 9400, 4700, '00000000-0000-4000-a000-0000000bd0a3'),
  ('bset_AAAAAAAAAs02', 'mbr_AAAAAAAAAs02', 'in_catch', 'in_jun', 9400, 4700, '00000000-0000-4000-a000-0000000bd0a3')$$);
SELECT pg_temp.try('admin_links_again', $$INSERT INTO public.billing_settlements (member_id, settling_invoice_id, settled_invoice_id, settling_amount_cents, settled_amount_cents)
  VALUES ('mbr_AAAAAAAAAs02', 'in_other', 'in_may', 4700, 4700)$$);
SELECT pg_temp.try('links_itself', $$INSERT INTO public.billing_settlements (member_id, settling_invoice_id, settled_invoice_id, settling_amount_cents, settled_amount_cents)
  VALUES ('mbr_AAAAAAAAAs02', 'in_same', 'in_same', 4700, 4700)$$);
SELECT pg_temp.try('zero_amount', $$INSERT INTO public.billing_settlements (member_id, settling_invoice_id, settled_invoice_id, settling_amount_cents, settled_amount_cents)
  VALUES ('mbr_AAAAAAAAAs02', 'in_x', 'in_y', 0, 4700)$$);
SELECT pg_temp.try('edit_amount', $$UPDATE public.billing_settlements SET settled_amount_cents = 1 WHERE id = 'bset_AAAAAAAAAs01'$$);
SELECT pg_temp.try('admin_delete', $$DELETE FROM public.billing_settlements WHERE id = 'bset_AAAAAAAAAs01'$$);
INSERT INTO result SELECT 'admin_sees', to_jsonb(count(*)) FROM public.billing_settlements;

-- Cora (community manager) and Carol (a member): see and change nothing.
SELECT set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-0000000bd0a2", "email": "settle-cora@example.test", "role": "authenticated"}', true);
INSERT INTO result SELECT 'manager_sees', to_jsonb(count(*)) FROM public.billing_settlements;
SELECT pg_temp.try('manager_confirms', $$INSERT INTO public.billing_settlements (member_id, settling_invoice_id, settled_invoice_id, settling_amount_cents, settled_amount_cents)
  VALUES ('mbr_AAAAAAAAAs02', 'in_m', 'in_n', 4700, 4700)$$);
SELECT pg_temp.try('manager_revokes', $$UPDATE public.billing_settlements SET revoked_at = now(), revoked_by = '00000000-0000-4000-a000-0000000bd0a2' WHERE id = 'bset_AAAAAAAAAs01'$$);
SELECT set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-0000000bd0a1", "email": "settle-carol@example.test", "role": "authenticated"}', true);
INSERT INTO result SELECT 'member_sees', to_jsonb(count(*)) FROM public.billing_settlements;
SELECT pg_temp.try('member_confirms', $$INSERT INTO public.billing_settlements (member_id, settling_invoice_id, settled_invoice_id, settling_amount_cents, settled_amount_cents)
  VALUES ('mbr_AAAAAAAAAs01', 'in_p', 'in_q', 4700, 4700)$$);

-- Signed out.
RESET ROLE;
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims', '{"role": "anon"}', true);
SELECT pg_temp.try('anon_reads', 'SELECT * FROM public.billing_settlements');
RESET ROLE;

SELECT is((SELECT value FROM result WHERE label = 'admin_confirms'), '2'::jsonb, 'an admin confirms a link of two invoices');
SELECT is((SELECT value FROM result WHERE label = 'admin_links_again'), '"23505"'::jsonb, 'one active link per settled invoice');
SELECT ok(
  (SELECT value = '"23514"'::jsonb FROM result WHERE label = 'links_itself')
  AND (SELECT value = '"23514"'::jsonb FROM result WHERE label = 'zero_amount'),
  'an invoice is not linked to itself, and amounts are positive');
SELECT is((SELECT value FROM result WHERE label = 'edit_amount'), '"P0001"'::jsonb, 'a link can only be revoked, not edited');
SELECT is((SELECT value FROM result WHERE label = 'admin_delete'), '"42501"'::jsonb, 'nobody deletes one: there is no delete grant');
SELECT is((SELECT value FROM result WHERE label = 'admin_sees'), '2'::jsonb, 'an admin reads them');
SELECT ok(
  (SELECT value = '0'::jsonb FROM result WHERE label = 'manager_sees')
  AND (SELECT value = '"42501"'::jsonb FROM result WHERE label = 'manager_confirms')
  AND (SELECT value = '0'::jsonb FROM result WHERE label = 'manager_revokes'),
  'a community manager sees nothing and neither confirms nor revokes');
SELECT ok(
  (SELECT value = '0'::jsonb FROM result WHERE label = 'member_sees')
  AND (SELECT value = '"42501"'::jsonb FROM result WHERE label = 'member_confirms'),
  'a member sees nothing and confirms nothing');
SELECT is((SELECT value FROM result WHERE label = 'anon_reads'), '"42501"'::jsonb, 'signed-out visitors read nothing');

-- Revoking: as the admin, once; then the invoice can be linked again and the revoked one stays as history.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-0000000bd0a3", "email": "settle-dana@example.test", "role": "authenticated"}', true);
UPDATE public.billing_settlements SET revoked_at = now(), revoked_by = '00000000-0000-4000-a000-0000000bd0a3' WHERE id = 'bset_AAAAAAAAAs01';
SELECT pg_temp.try('revoke_again', $$UPDATE public.billing_settlements SET revoked_at = now() + interval '1 day' WHERE id = 'bset_AAAAAAAAAs01'$$);
SELECT pg_temp.try('link_after_revoke', $$INSERT INTO public.billing_settlements (member_id, settling_invoice_id, settled_invoice_id, settling_amount_cents, settled_amount_cents, confirmed_by)
  VALUES ('mbr_AAAAAAAAAs02', 'in_other', 'in_may', 4700, 4700, '00000000-0000-4000-a000-0000000bd0a3')$$);
RESET ROLE;
SELECT is((SELECT value FROM result WHERE label = 'revoke_again'), '"P0001"'::jsonb, 'a revoked link cannot be changed again');
SELECT is((SELECT value FROM result WHERE label = 'link_after_revoke'), '1'::jsonb, 'after a revoke the invoice can be linked again, and the revoked row stays as history');

-- The audit log: an entry for each confirmed invoice, as the admin (the revoke folds into the first entry here, since all of
-- this is one transaction; in the app it is its own transaction and its own entry), and none for the refused attempts.
SELECT is(
  (SELECT count(*)::int FROM public.audit_log WHERE entity_type = 'billing_settlement' AND member_id IN ('mbr_AAAAAAAAAs01', 'mbr_AAAAAAAAAs02')),
  3,
  'an entry for each confirmed invoice, and none for the refused attempts');
SELECT ok(
  (SELECT count(*) = 1 FROM public.audit_log
    WHERE entity_type = 'billing_settlement' AND entity_id = 'bset_AAAAAAAAAs01' AND action = 'insert'
      AND changed_by = '00000000-0000-4000-a000-0000000bd0a3' AND actor_kind = 'staff' AND member_id = 'mbr_AAAAAAAAAs02'),
  'the entry names the admin and the member');

-- Grants, ids, member data handling.
SELECT ok(
  has_table_privilege('authenticated', 'public.billing_settlements', 'SELECT')
  AND has_table_privilege('authenticated', 'public.billing_settlements', 'INSERT')
  AND has_table_privilege('authenticated', 'public.billing_settlements', 'UPDATE')
  AND NOT has_table_privilege('authenticated', 'public.billing_settlements', 'DELETE')
  AND NOT has_table_privilege('anon', 'public.billing_settlements', 'SELECT')
  AND has_table_privilege('service_role', 'public.billing_settlements', 'SELECT')
  AND NOT has_table_privilege('service_role', 'public.billing_settlements', 'DELETE')
  AND (SELECT id LIKE 'bset\_%' ESCAPE '\' FROM public.billing_settlements ORDER BY id LIMIT 1)
  AND (obj_description('public.billing_settlements'::regclass, 'pg_class') ~ '\[id prefix: bset_\]'),
  'grants (signed-in users select, insert and update under row-level security, nobody deletes, nothing for anon), and the bset_ prefix is recorded');

DELETE FROM public.members WHERE id = 'mbr_AAAAAAAAAs02';
SELECT ok(
  (SELECT count(*) = 0 FROM public.billing_settlements WHERE member_id = 'mbr_AAAAAAAAAs02')
  AND EXISTS (SELECT 1 FROM public.member_data_handling WHERE table_name = 'billing_settlements' AND column_name = 'member_id' AND action = 'delete'),
  'removing a member removes their links (member_data_handling: delete)');

SELECT * FROM finish();
ROLLBACK;
