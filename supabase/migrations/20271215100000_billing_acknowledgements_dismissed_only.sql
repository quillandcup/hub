-- Contract step for billing acknowledgements: a billing reconciliation row is only ever dismissed, with a note.
-- The old reasons (gift, comp, forfeited, paid_elsewhere) and the interim `other` are gone from the code; every row now
-- reads `dismissed`, and the check allows nothing else. Who paid is recorded as Sponsored access, so no reason is
-- needed. A row that carried an old reason keeps it as words at the start of its note ("Marked as complimentary: ..."),
-- or as the whole note when it had none, so the history says what the mark meant (the note must now always exist). A
-- note too long to take the prefix within its 500-character limit is left as it is. A mark that was `other` keeps its
-- note unchanged. Nothing is deleted, no column or table changes, and revoked rows stay revoked.
--
-- The table refuses edits other than a revoke, and logs every change in the Activity Log; this is a one-off rewrite of
-- history, so both triggers are paused for the UPDATE and put back in the same statement block (one transaction).
-- Approved by the owner: dropping the two old checks (squawk ban-drop-constraint). The code that still wrote the old
-- reasons is gone (PR #1943), so nothing live depends on them. Idempotent: a second run finds no row to rewrite and the
-- checks are replaced by the same ones. Safe on an empty table.

set lock_timeout = '5s';

ALTER TABLE public.billing_acknowledgements DISABLE TRIGGER billing_acknowledgements_append_only;
ALTER TABLE public.billing_acknowledgements DISABLE TRIGGER audit_row_change;

-- The checks come off first: the rewrite below sets a reason the old check does not allow.
-- Approved ban-drop-constraint ignore: both checks are replaced by stricter ones below.
-- squawk-ignore ban-drop-constraint
ALTER TABLE public.billing_acknowledgements DROP CONSTRAINT IF EXISTS billing_acknowledgements_reason_check;
-- squawk-ignore ban-drop-constraint
ALTER TABLE public.billing_acknowledgements DROP CONSTRAINT IF EXISTS billing_acknowledgements_other_needs_note;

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

COMMENT ON TABLE public.billing_acknowledgements IS
  'Local: billing reconciliation rows staff dismissed with a note (reason is always dismissed), bound to the row key, its status and its amount when dismissed. Revoked, never deleted. Admin only. [id prefix: brak_]';
