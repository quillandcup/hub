-- pgTAP tests for 20271215100000_billing_acknowledgements_dismissed_only.sql: marks made with an old reason are
-- rewritten to `dismissed` (the old reason kept as words in the note, revoked marks staying revoked), and the table then
-- accepts only a dismissal with a note. The migration has already run by the time the tests do, so the test puts the old
-- checks back inside its own transaction, adds old-style rows, repeats the migration's statements on them, and puts the
-- new checks back. Runs in one transaction that is rolled back. Run with `pnpm test:pgtap`.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = extensions, public;

SELECT plan(9);

INSERT INTO auth.users (id, instance_id, aud, role, email) VALUES
  ('00000000-0000-4000-a000-0000000d1501', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'dm-dana@example.test');
INSERT INTO public.members (id, name, email, joined_at, status) VALUES
  ('mbr_AAAAAAAAAd01', 'Dismissed Ada', 'dm-ada@example.test', now(), 'active');

-- Back to the old checks, and the triggers paused, to build rows as they were.
ALTER TABLE public.billing_acknowledgements DISABLE TRIGGER billing_acknowledgements_append_only;
ALTER TABLE public.billing_acknowledgements DISABLE TRIGGER audit_row_change;
ALTER TABLE public.billing_acknowledgements DROP CONSTRAINT billing_acknowledgements_reason_check;
ALTER TABLE public.billing_acknowledgements DROP CONSTRAINT billing_acknowledgements_needs_note;

INSERT INTO public.billing_acknowledgements (id, row_key, member_id, purchase_type, reason, note, status_at_ack, acknowledged_by, revoked_at, revoked_by) VALUES
  ('brak_AAAAAAAAAd01', 'mbr_AAAAAAAAAd01:membership:2026-01', 'mbr_AAAAAAAAAd01', 'membership', 'comp', NULL, 'missed', '00000000-0000-4000-a000-0000000d1501', now(), '00000000-0000-4000-a000-0000000d1501'),
  ('brak_AAAAAAAAAd02', 'mbr_AAAAAAAAAd01:membership:2026-02', 'mbr_AAAAAAAAAd01', 'membership', 'gift', 'A gifted month', 'missed', '00000000-0000-4000-a000-0000000d1501', NULL, NULL),
  ('brak_AAAAAAAAAd03', 'mbr_AAAAAAAAAd01:membership:2026-03', 'mbr_AAAAAAAAAd01', 'membership', 'other', 'Looked, nothing fits', 'missed', '00000000-0000-4000-a000-0000000d1501', NULL, NULL),
  ('brak_AAAAAAAAAd04', 'mbr_AAAAAAAAAd01:membership:2026-04', 'mbr_AAAAAAAAAd01', 'membership', 'paid_elsewhere', repeat('x', 490), 'missed', '00000000-0000-4000-a000-0000000d1501', NULL, NULL),
  ('brak_AAAAAAAAAd05', 'mbr_AAAAAAAAAd01:membership:2026-05', 'mbr_AAAAAAAAAd01', 'membership', 'forfeited', '   ', 'missed', NULL, NULL, NULL);

-- The migration's statements.
UPDATE public.billing_acknowledgements
SET
  note = CASE
    WHEN reason = 'other' THEN note
    WHEN note IS NULL OR btrim(note) = '' THEN
      'Marked as ' || CASE reason WHEN 'gift' THEN 'a gift' WHEN 'comp' THEN 'complimentary' WHEN 'forfeited' THEN 'forfeited' ELSE 'paid outside Stripe' END || '.'
    WHEN char_length(note) + char_length('Marked as complimentary: ') <= 500 THEN
      'Marked as ' || CASE reason WHEN 'gift' THEN 'a gift' WHEN 'comp' THEN 'complimentary' WHEN 'forfeited' THEN 'forfeited' ELSE 'paid outside Stripe' END || ': ' || note
    ELSE note
  END,
  reason = 'dismissed'
WHERE reason <> 'dismissed';

ALTER TABLE public.billing_acknowledgements ENABLE TRIGGER billing_acknowledgements_append_only;
ALTER TABLE public.billing_acknowledgements ENABLE TRIGGER audit_row_change;
ALTER TABLE public.billing_acknowledgements ADD CONSTRAINT billing_acknowledgements_reason_check CHECK (reason = 'dismissed');
ALTER TABLE public.billing_acknowledgements ADD CONSTRAINT billing_acknowledgements_needs_note CHECK (note IS NOT NULL AND btrim(note) <> '');

SELECT is((SELECT count(*)::int FROM public.billing_acknowledgements WHERE reason <> 'dismissed'), 0, 'every mark now reads dismissed');
SELECT is((SELECT note FROM public.billing_acknowledgements WHERE id = 'brak_AAAAAAAAAd01'), 'Marked as complimentary.', 'a mark with no note says what it was');
SELECT ok((SELECT revoked_at IS NOT NULL FROM public.billing_acknowledgements WHERE id = 'brak_AAAAAAAAAd01'), 'a revoked mark stays revoked');
SELECT is((SELECT note FROM public.billing_acknowledgements WHERE id = 'brak_AAAAAAAAAd02'), 'Marked as a gift: A gifted month', 'a note gets the old reason in front');
SELECT is((SELECT note FROM public.billing_acknowledgements WHERE id = 'brak_AAAAAAAAAd03'), 'Looked, nothing fits', 'a mark that was other keeps its note as it was');
SELECT is((SELECT char_length(note) FROM public.billing_acknowledgements WHERE id = 'brak_AAAAAAAAAd04'), 490, 'a note with no room for the prefix is left alone');
SELECT is((SELECT note FROM public.billing_acknowledgements WHERE id = 'brak_AAAAAAAAAd05'), 'Marked as forfeited.', 'a blank note is replaced, so every row meets the new check');

SELECT throws_ok(
  $$INSERT INTO public.billing_acknowledgements (row_key, member_id, purchase_type, reason, note, status_at_ack)
    VALUES ('mbr_AAAAAAAAAd01:membership:2026-06', 'mbr_AAAAAAAAAd01', 'membership', 'comp', 'A note', 'missed')$$,
  '23514', NULL, 'an old reason is refused');
SELECT throws_ok(
  $$INSERT INTO public.billing_acknowledgements (row_key, member_id, purchase_type, reason, status_at_ack)
    VALUES ('mbr_AAAAAAAAAd01:membership:2026-07', 'mbr_AAAAAAAAAd01', 'membership', 'dismissed', 'missed')$$,
  '23514', NULL, 'a dismissal without a note is refused');

SELECT * FROM finish();
ROLLBACK;
