set lock_timeout = '5s';

-- Sponsored access, step 2: comped and gifted event tickets. A ticket an attendee got without paying (event_attendees.ticket_source
-- 'comped' or 'gifted', with ticket_giver_id for a gift) is who-paid information, so it belongs in sponsored_access beside the
-- membership comps: one row that covers the event (covers = 'event', event_id), with the member, the kind and, for a gift, the giver.
-- 'transferred' is not sponsored access (nobody paid for it twice: it is the same purchase moved to another event) and stays on the
-- attendee row, as does the free-text ticket_note. docs/architecture/BILLING_RECONCILIATION.md, "Sponsored access".
--
-- Expand only. Nothing is dropped or changed on event_attendees: the app reads the sponsored row first and falls back to the
-- attendee row's own comped or gifted source until the contract step (docs/TODO.md, "Sponsored access: the rest of the series",
-- step 4), and the code live while this migration runs (migrations run before the deploy) still reads those columns.
--
-- Each comped or gifted attendee becomes one row:
--   member_id, event_id   the attendee and the event
--   kind                  the ticket source (comped or gifted)
--   giver_member_id       the ticket giver, for a gift (a gift whose giver was deleted or merged away has none: the app asks for one
--                         when it is edited, and the column allows null because the link is ON DELETE SET NULL)
--   note                  the attendee's ticket note when there is one, else 'Moved from the ticket list'
--   created_by            who added the attendee, the only person the attendee row records
-- Idempotent: an attendee who already has a row for the event (this migration run before, or staff who recorded the comp in the
-- meantime) is skipped, so running it again changes nothing, and it does nothing on an empty table. Rows are never matched to people
-- by name or email here: only by the attendee row's own ids. The audit trigger on sponsored_access logs each as added.

INSERT INTO public.sponsored_access (member_id, covers, event_id, kind, giver_member_id, note, created_by)
SELECT
  a.member_id,
  'event',
  a.event_id,
  a.ticket_source,
  CASE WHEN a.ticket_source = 'gifted' AND a.ticket_giver_id IS DISTINCT FROM a.member_id THEN a.ticket_giver_id END,
  left(coalesce(nullif(btrim(a.ticket_note), ''), 'Moved from the ticket list'), 1000),
  a.created_by
FROM public.event_attendees a
WHERE a.ticket_source IN ('comped', 'gifted')
  AND a.member_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM public.sponsored_access s
    WHERE s.covers = 'event' AND s.event_id = a.event_id AND s.member_id = a.member_id
  )
ORDER BY a.created_at, a.id;

COMMENT ON COLUMN public.event_attendees.ticket_source IS
  'How the attendee got in when it was not a purchase. comped and gifted now live in sponsored_access (covers = event) and this column is only the fallback until the contract step drops them; transferred stays here (with ticket_from_event_id). Staff only.';
COMMENT ON COLUMN public.event_attendees.ticket_giver_id IS
  'The member who gave this attendee their ticket. Superseded by sponsored_access.giver_member_id (a gifted event row); kept as the fallback until the contract step. Deleting the giver clears the link and keeps the attendee. Staff only.';
