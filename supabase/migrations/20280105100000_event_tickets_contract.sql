set lock_timeout = '5s';

-- Contract step for event tickets (docs/TODO.md, "Sponsored access: the rest of the series", step 4). Comped and gifted event
-- tickets live in sponsored_access (covers = 'event'; 20271216100000_event_tickets_to_sponsored_access.sql copied them), and the
-- code that read or wrote them on the attendee row is gone (the previous PR, deployed). What is left on event_attendees:
--   * ticket_source holds only 'transferred' (with ticket_from_event_id) or nothing. The check allows nothing else.
--   * ticket_giver_id is dropped, with its index and its member_data_handling row (the removal on request reads that list):
--     the giver of a gift is sponsored_access.giver_member_id.
--
-- Approved by the owner: dropping the ticket_giver_id column (squawk ban-drop-column) and replacing the source check
-- (ban-drop-constraint). The last reads and writes were removed by the previous PR, which is deployed.
--
-- Nothing is lost: production, read-only, before this migration: every comped or gifted attendee row (14 comped, 11 gifted)
-- had its sponsored_access event row with the same member, event, kind and giver. Step 1 below still copies any attendee row
-- that has none (written by code that ran before the previous deploy), the same statement as the expand migration, so a row
-- cannot be lost whatever happened in between. Idempotent: a second run finds nothing to copy, nothing to clear and nothing
-- to drop. Safe on an empty table. The audit trigger on sponsored_access logs each copied row as added.

-- 1. Copy any comped or gifted attendee that has no sponsored row for the event. The statement names ticket_giver_id, so it
-- is built as text and only runs while that column exists (a second run, after it is dropped, skips it).
DO $copy$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'event_attendees' AND column_name = 'ticket_giver_id') THEN
    EXECUTE $sql$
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
      ORDER BY a.created_at, a.id
    $sql$;
  END IF;
END
$copy$;

-- 2. The check comes off first: the rewrite below sets a value the old check allowed, but the new check must not see old rows.
-- Approved ban-drop-constraint ignore: the owner approved replacing event_attendees_ticket_source_check with one that allows only transferred.
-- squawk-ignore ban-drop-constraint
ALTER TABLE public.event_attendees DROP CONSTRAINT IF EXISTS event_attendees_ticket_source_check;

-- 3. A comped or gifted source on the attendee row no longer means anything: its sponsored row is the record.
UPDATE public.event_attendees SET ticket_source = NULL WHERE ticket_source IS NOT NULL AND ticket_source <> 'transferred';

ALTER TABLE public.event_attendees
  ADD CONSTRAINT event_attendees_ticket_source_check CHECK (ticket_source = 'transferred') NOT VALID;
ALTER TABLE public.event_attendees VALIDATE CONSTRAINT event_attendees_ticket_source_check;

COMMENT ON COLUMN public.event_attendees.ticket_source IS
  'How the attendee got in when it was not a purchase: only transferred (with ticket_from_event_id), or null. Comped and gifted tickets are sponsored_access rows (covers = event). Staff only.';

-- 4. The giver column (its index goes with it) and its removal-on-request row.
DELETE FROM public.member_data_handling WHERE table_name = 'event_attendees' AND column_name = 'ticket_giver_id';

-- Approved ban-drop-column ignore: the owner approved dropping event_attendees.ticket_giver_id; the previous PR removed every read and write of it and is deployed.
-- squawk-ignore ban-drop-column
ALTER TABLE public.event_attendees DROP COLUMN IF EXISTS ticket_giver_id;

NOTIFY pgrst, 'reload schema';
