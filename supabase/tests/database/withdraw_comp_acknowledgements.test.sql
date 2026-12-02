-- pgTAP tests for 20271212100002_withdraw_comp_acknowledgements.sql: the old Complimentary billing marks are revoked
-- (kept as history, never deleted), the other reasons stay as they are, and a dismissal (reason other, with a note) is
-- still accepted and still needs one. The migration's own UPDATE is repeated here on test rows, since the migration has
-- already run by the time the tests do. Runs in one transaction that is rolled back. Run with `pnpm test:pgtap`.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = extensions, public;

SELECT plan(7);

INSERT INTO auth.users (id, instance_id, aud, role, email) VALUES
  ('00000000-0000-4000-a000-0000000cb0a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'wd-dana@example.test');
INSERT INTO public.members (id, name, email, joined_at, status) VALUES
  ('mbr_AAAAAAAAAw01', 'Withdraw Ada', 'wd-ada@example.test', now(), 'active');

INSERT INTO public.billing_acknowledgements (id, row_key, member_id, purchase_type, reason, note, status_at_ack, acknowledged_by) VALUES
  ('brak_AAAAAAAAAw01', 'mbr_AAAAAAAAAw01:membership:2026-01', 'mbr_AAAAAAAAAw01', 'membership', 'comp', NULL, 'missed', '00000000-0000-4000-a000-0000000cb0a1'),
  ('brak_AAAAAAAAAw02', 'mbr_AAAAAAAAAw01:membership:2026-02', 'mbr_AAAAAAAAAw01', 'membership', 'gift', NULL, 'missed', '00000000-0000-4000-a000-0000000cb0a1'),
  ('brak_AAAAAAAAAw03', 'mbr_AAAAAAAAAw01:membership:2026-03', 'mbr_AAAAAAAAAw01', 'membership', 'comp', NULL, 'missed', NULL);

-- The migration's statement.
UPDATE public.billing_acknowledgements
SET revoked_at = now(), revoked_by = acknowledged_by
WHERE reason = 'comp'
  AND revoked_at IS NULL
  AND acknowledged_by IS NOT NULL;

SELECT ok(
  (SELECT revoked_at IS NOT NULL AND revoked_by = '00000000-0000-4000-a000-0000000cb0a1'::uuid FROM public.billing_acknowledgements WHERE id = 'brak_AAAAAAAAAw01'),
  'a comp mark is revoked, naming the person who made it');
SELECT is((SELECT count(*)::int FROM public.billing_acknowledgements WHERE id = 'brak_AAAAAAAAAw01' AND reason = 'comp'), 1, 'and kept as history, not deleted');
SELECT is((SELECT revoked_at FROM public.billing_acknowledgements WHERE id = 'brak_AAAAAAAAAw02'), NULL, 'a gift mark is left alone (a plain dismissal now)');
SELECT is((SELECT revoked_at FROM public.billing_acknowledgements WHERE id = 'brak_AAAAAAAAAw03'), NULL, 'a comp mark with no known maker cannot be revoked and is left alone');
SELECT is((SELECT count(*)::int FROM public.billing_acknowledgements WHERE reason = 'comp' AND revoked_at IS NULL AND acknowledged_by IS NOT NULL), 0, 'no comp mark with a maker is active, so running it again changes nothing');

-- A new dismissal: reason other with a note.
SELECT lives_ok(
  $$INSERT INTO public.billing_acknowledgements (row_key, member_id, purchase_type, reason, note, status_at_ack, acknowledged_by)
    VALUES ('mbr_AAAAAAAAAw01:membership:2026-04', 'mbr_AAAAAAAAAw01', 'membership', 'other', 'Looked at Stripe and Kajabi, nothing fits', 'missed', '00000000-0000-4000-a000-0000000cb0a1')$$,
  'a dismissal (reason other with a note) is accepted');
SELECT throws_ok(
  $$INSERT INTO public.billing_acknowledgements (row_key, member_id, purchase_type, reason, status_at_ack)
    VALUES ('mbr_AAAAAAAAAw01:membership:2026-05', 'mbr_AAAAAAAAAw01', 'membership', 'other', 'missed')$$,
  '23514', NULL, 'and a dismissal without a note is refused by the table too');

SELECT * FROM finish();
ROLLBACK;
