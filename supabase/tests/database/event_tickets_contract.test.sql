-- pgTAP test for the event tickets contract migration (event_tickets_contract): event_attendees.ticket_source allows only
-- transferred (or null), ticket_giver_id and its index and member_data_handling row are gone, and the migration's two data
-- statements behave: a comped or gifted attendee without a sponsored row is copied (a gift keeps its giver, a blank note gets
-- the default, a row staff already recorded is left alone, running it twice adds nothing), then every source that is not
-- transferred is cleared. The statements below run on a temp table shaped like the old attendee list (the columns are gone
-- from the real one); they are the migration's, copied (the runner copies this file alone, so it can't \i the migration);
-- keep them in step. Runs in one transaction that is rolled back. Run with `pnpm test:pgtap`.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = extensions, public;

SELECT plan(18);

-- The new shape of the real table.
SELECT hasnt_column('public', 'event_attendees', 'ticket_giver_id', 'the giver column is dropped (a gift names its giver in sponsored_access)');
SELECT has_column('public', 'event_attendees', 'ticket_source', 'ticket_source stays, for transferred');
SELECT has_column('public', 'event_attendees', 'ticket_from_event_id', 'and so does the origin event');
SELECT hasnt_index('public', 'event_attendees', 'event_attendees_ticket_giver_id_idx', 'the giver index is gone');
SELECT is((SELECT count(*)::int FROM public.member_data_handling WHERE table_name = 'event_attendees' AND column_name = 'ticket_giver_id'), 0, 'the giver has no removal-on-request row any more');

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
INSERT INTO public.event_attendees (id, event_id, member_id) VALUES
  ('00000000-0000-4000-a000-00000000f531', 'evt_AAAAAAAAAt01', 'mbr_AAAAAAAAAt01');

-- The source check: transferred or nothing.
SELECT lives_ok($$UPDATE public.event_attendees SET ticket_source = 'transferred', ticket_from_event_id = 'evt_AAAAAAAAAt02' WHERE id = '00000000-0000-4000-a000-00000000f531'$$, 'transferred is allowed');
SELECT lives_ok($$UPDATE public.event_attendees SET ticket_source = NULL, ticket_from_event_id = NULL WHERE id = '00000000-0000-4000-a000-00000000f531'$$, 'so is nothing');
SELECT throws_ok($$UPDATE public.event_attendees SET ticket_source = 'comped' WHERE id = '00000000-0000-4000-a000-00000000f531'$$, '23514', NULL, 'comped is a sponsored access row, not an attendee source');
SELECT throws_ok($$UPDATE public.event_attendees SET ticket_source = 'gifted' WHERE id = '00000000-0000-4000-a000-00000000f531'$$, '23514', NULL, 'and so is gifted');

-- The migration's data statements, on a temp table shaped like the old attendee list.
CREATE TEMP TABLE old_attendees (
  id serial PRIMARY KEY,
  event_id text,
  member_id text,
  created_by uuid,
  created_at timestamptz DEFAULT now(),
  ticket_source text,
  ticket_note text,
  ticket_giver_id text
);

CREATE FUNCTION pg_temp.contract_tickets() RETURNS int LANGUAGE plpgsql AS $f$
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
  FROM old_attendees a
  WHERE a.ticket_source IN ('comped', 'gifted')
    AND a.member_id IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM public.sponsored_access s
      WHERE s.covers = 'event' AND s.event_id = a.event_id AND s.member_id = a.member_id
    )
  ORDER BY a.created_at, a.id;
  GET DIAGNOSTICS n = ROW_COUNT;
  UPDATE old_attendees SET ticket_source = NULL WHERE ticket_source IS NOT NULL AND ticket_source <> 'transferred';
  RETURN n;
END
$f$;

SELECT is(pg_temp.contract_tickets(), 0, 'with no attendees it does nothing');

INSERT INTO old_attendees (event_id, member_id, created_by, ticket_source, ticket_note, ticket_giver_id) VALUES
  ('evt_AAAAAAAAAt01', 'mbr_AAAAAAAAAt01', '00000000-0000-4000-a000-0000000e7a01', 'comped', 'organizer guest', NULL),
  ('evt_AAAAAAAAAt01', 'mbr_AAAAAAAAAt02', NULL, 'gifted', NULL, 'mbr_AAAAAAAAAt03'),
  ('evt_AAAAAAAAAt01', 'mbr_AAAAAAAAAt04', NULL, 'gifted', '   ', NULL),
  ('evt_AAAAAAAAAt01', 'mbr_AAAAAAAAAt05', NULL, 'transferred', NULL, NULL),
  ('evt_AAAAAAAAAt01', 'mbr_AAAAAAAAAt06', NULL, NULL, NULL, NULL),
  ('evt_AAAAAAAAAt02', 'mbr_AAAAAAAAAt07', NULL, 'comped', NULL, NULL);

-- Staff already recorded one of them as sponsored access: it is skipped, and what they entered stays.
INSERT INTO public.sponsored_access (member_id, covers, event_id, kind, note) VALUES
  ('mbr_AAAAAAAAAt07', 'event', 'evt_AAAAAAAAAt02', 'gifted', 'recorded by hand');

SELECT is(pg_temp.contract_tickets(), 3, 'three comped or gifted attendees without a row are copied (a transferred, a plain one, and one already recorded are not)');
SELECT is((SELECT count(*)::int FROM public.sponsored_access WHERE covers = 'event'), 4, 'four event rows now exist, with the one staff recorded');
SELECT is(pg_temp.contract_tickets(), 0, 'running it again copies nothing');
SELECT results_eq(
  $$SELECT kind, giver_member_id, note FROM public.sponsored_access WHERE member_id = 'mbr_AAAAAAAAAt02'$$,
  $$VALUES ('gifted'::text, 'mbr_AAAAAAAAAt03'::text, 'Moved from the ticket list'::text)$$,
  'a gift keeps its giver and gets the default note when there was none');
SELECT results_eq(
  $$SELECT kind, giver_member_id, note FROM public.sponsored_access WHERE member_id = 'mbr_AAAAAAAAAt04'$$,
  $$VALUES ('gifted'::text, NULL::text, 'Moved from the ticket list'::text)$$,
  'a gift whose giver is gone still copies, as gifted with no giver, and a blank note is the default');
SELECT is((SELECT note FROM public.sponsored_access WHERE member_id = 'mbr_AAAAAAAAAt07' AND event_id = 'evt_AAAAAAAAAt02'), 'recorded by hand', 'a row staff already recorded is not overwritten');
SELECT results_eq(
  $$SELECT ticket_source FROM old_attendees ORDER BY id$$,
  $$VALUES (NULL::text), (NULL), (NULL), ('transferred'), (NULL), (NULL)$$,
  'every source that is not transferred is cleared, and transferred stays');
SELECT is((SELECT count(*)::int FROM public.audit_log WHERE entity_type = 'sponsored_access' AND action = 'insert' AND entity_id IN (SELECT id FROM public.sponsored_access WHERE covers = 'event')), 4, 'the Activity Log has an added entry for each row');

SELECT * FROM finish(true);
ROLLBACK;
