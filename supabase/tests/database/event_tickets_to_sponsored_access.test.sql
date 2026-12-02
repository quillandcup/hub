-- pgTAP test for 20271216100000_event_tickets_to_sponsored_access.sql: comped and gifted attendees become sponsored access rows
-- for the event; transferred and plain attendees do not; the attendee rows are left as they were; running it again adds nothing;
-- an attendee who already has a row for the event is skipped; a gift with no giver still copies; an empty table is a no-op.
-- The INSERT below is the migration's, copied (the runner copies this file alone, so it can't \i the migration); keep it in step.
-- Runs in one transaction that is rolled back. Run with `pnpm test:pgtap`.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = extensions, public;

SELECT plan(13);

INSERT INTO auth.users (id, instance_id, aud, role, email) VALUES
  ('00000000-0000-4000-a000-0000000e7a01', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'tickets-staff@example.test');

INSERT INTO public.members (id, name, email, joined_at, status) VALUES
  ('mbr_AAAAAAAAAt01', 'Ticket Ada', 'ticket-ada@example.test', now(), 'active'),
  ('mbr_AAAAAAAAAt02', 'Ticket Bea', 'ticket-bea@example.test', now(), 'active'),
  ('mbr_AAAAAAAAAt03', 'Ticket Cy', 'ticket-cy@example.test', now(), 'active'),
  ('mbr_AAAAAAAAAt04', 'Ticket Dee', 'ticket-dee@example.test', now(), 'active'),
  ('mbr_AAAAAAAAAt05', 'Ticket Eve', 'ticket-eve@example.test', now(), 'active'),
  ('mbr_AAAAAAAAAt06', 'Ticket Fay', 'ticket-fay@example.test', now(), 'active'),
  ('mbr_AAAAAAAAAt07', 'Ticket Gus', 'ticket-gus@example.test', now(), 'active');
INSERT INTO public.prickles (id, source, start_time, end_time, title) VALUES
  ('prkl_TICKETS0001', 'calendar', now(), now() + interval '1 hour', 'Ticket Event A'),
  ('prkl_TICKETS0002', 'calendar', now(), now() + interval '1 hour', 'Ticket Event B');
INSERT INTO public.community_events (id, slug, event_type, prickle_id) VALUES
  ('evt_AAAAAAAAAt01', 'ticket-event-a', 'other', 'prkl_TICKETS0001'),
  ('evt_AAAAAAAAAt02', 'ticket-event-b', 'other', 'prkl_TICKETS0002');

-- Before any attendee: the statement does nothing.
CREATE FUNCTION pg_temp.move_tickets() RETURNS int LANGUAGE plpgsql AS $f$
DECLARE n int;
BEGIN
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
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END
$f$;

SELECT is(pg_temp.move_tickets(), 0, 'with no attendees it does nothing');

INSERT INTO public.event_attendees (event_id, member_id, created_by, ticket_source, ticket_note, ticket_giver_id) VALUES
  ('evt_AAAAAAAAAt01', 'mbr_AAAAAAAAAt01', '00000000-0000-4000-a000-0000000e7a01', 'comped', 'organizer guest', NULL),
  ('evt_AAAAAAAAAt01', 'mbr_AAAAAAAAAt02', NULL, 'gifted', NULL, 'mbr_AAAAAAAAAt03'),
  ('evt_AAAAAAAAAt01', 'mbr_AAAAAAAAAt04', NULL, 'gifted', '   ', NULL),
  ('evt_AAAAAAAAAt01', 'mbr_AAAAAAAAAt05', NULL, 'transferred', NULL, NULL),
  ('evt_AAAAAAAAAt01', 'mbr_AAAAAAAAAt06', NULL, NULL, NULL, NULL),
  ('evt_AAAAAAAAAt02', 'mbr_AAAAAAAAAt07', NULL, 'comped', NULL, NULL),
  ('evt_AAAAAAAAAt02', 'mbr_AAAAAAAAAt01', NULL, 'comped', NULL, NULL);

-- Staff already recorded one of them as sponsored access: it is skipped, and what they entered stays.
INSERT INTO public.sponsored_access (member_id, covers, event_id, kind, note) VALUES
  ('mbr_AAAAAAAAAt07', 'event', 'evt_AAAAAAAAAt02', 'gifted', 'recorded by hand');

SELECT is(pg_temp.move_tickets(), 4, 'four comped or gifted attendees without a row are copied (a transferred, a plain one, and one already recorded are not)');
SELECT is((SELECT count(*)::int FROM public.sponsored_access WHERE covers = 'event'), 5, 'five event rows now exist, with the one staff recorded');
SELECT is(pg_temp.move_tickets(), 0, 'running it again copies nothing');
SELECT is((SELECT count(*)::int FROM public.sponsored_access WHERE covers = 'event'), 5, 'and the rows are not duplicated');

SELECT results_eq(
  $$SELECT kind, giver_member_id, note FROM public.sponsored_access WHERE member_id = 'mbr_AAAAAAAAAt01' AND event_id = 'evt_AAAAAAAAAt01'$$,
  $$VALUES ('comped'::text, NULL::text, 'organizer guest'::text)$$,
  'a comped ticket keeps its note');
SELECT is((SELECT created_by::text FROM public.sponsored_access WHERE member_id = 'mbr_AAAAAAAAAt01' AND event_id = 'evt_AAAAAAAAAt01'), '00000000-0000-4000-a000-0000000e7a01', 'created_by is the person who added the attendee');
SELECT results_eq(
  $$SELECT kind, giver_member_id, note FROM public.sponsored_access WHERE member_id = 'mbr_AAAAAAAAAt02'$$,
  $$VALUES ('gifted'::text, 'mbr_AAAAAAAAAt03'::text, 'Moved from the ticket list'::text)$$,
  'a gift keeps its giver and gets the default note when there was none');
SELECT results_eq(
  $$SELECT kind, giver_member_id, note FROM public.sponsored_access WHERE member_id = 'mbr_AAAAAAAAAt04'$$,
  $$VALUES ('gifted'::text, NULL::text, 'Moved from the ticket list'::text)$$,
  'a gift whose giver is gone still copies, as gifted with no giver, and a blank note is the default');
SELECT is((SELECT note FROM public.sponsored_access WHERE member_id = 'mbr_AAAAAAAAAt07' AND event_id = 'evt_AAAAAAAAAt02'), 'recorded by hand', 'a row staff already recorded is not overwritten');
SELECT is((SELECT count(*)::int FROM public.sponsored_access WHERE member_id IN ('mbr_AAAAAAAAAt05', 'mbr_AAAAAAAAAt06')), 0, 'transferred and plain attendees get no row');
SELECT is((SELECT count(*)::int FROM public.event_attendees WHERE ticket_source IN ('comped', 'gifted')), 5, 'the attendee rows keep their source: nothing was changed or dropped');
SELECT is((SELECT count(*)::int FROM public.audit_log WHERE entity_type = 'sponsored_access' AND action = 'insert' AND entity_id IN (SELECT id FROM public.sponsored_access WHERE covers = 'event')), 5, 'the Activity Log has an added entry for each row');

SELECT * FROM finish(true);
ROLLBACK;
