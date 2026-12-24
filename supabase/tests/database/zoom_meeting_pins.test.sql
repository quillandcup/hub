-- pgTAP tests for 20271222100000_zoom_meeting_pins.sql (staff pin a Zoom meeting link to a prickle):
--   * zoom_meeting_pins: admins read, add and remove; members and signed-out visitors see and change nothing; nobody updates a pin
--   * one pin per meeting id and prickle; the meeting id is digits only; the pin goes with its prickle
--   * one audit entry per pin added or removed, as the admin, labelled with the prickle; none for the server's own writes
--   * the id prefix and the grants
-- Runs in one transaction that is rolled back, so it leaves the shared local DB untouched. Run with `pnpm test:pgtap`.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = extensions, public;

SELECT plan(15);

-- Alice is a member, Dana is an admin.
INSERT INTO auth.users (id, instance_id, aud, role, email) VALUES
  ('00000000-0000-4000-a000-0000000d1a01', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'pin-alice@example.test'),
  ('00000000-0000-4000-a000-0000000d1a04', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'pin-dana@example.test');
INSERT INTO public.user_profiles (id, email) VALUES
  ('00000000-0000-4000-a000-0000000d1a01', 'pin-alice@example.test'),
  ('00000000-0000-4000-a000-0000000d1a04', 'pin-dana@example.test')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.user_roles (user_id, role) VALUES
  ('00000000-0000-4000-a000-0000000d1a04', 'admin')
ON CONFLICT (user_id, role) DO NOTHING;

INSERT INTO public.prickle_types (id, name, normalized_name) VALUES
  ('ptype_PinTypeAAAA', 'PgTAP Pin Type', 'pgtap-pin-type');
INSERT INTO public.prickles (id, type_id, title, start_time, end_time, source) VALUES
  ('prkl_PinAAAAAAA01', 'ptype_PinTypeAAAA', 'PgTAP Retreat', '2097-05-01T14:00:00Z', '2097-05-01T18:00:00Z', 'calendar'),
  ('prkl_PinAAAAAAA02', 'ptype_PinTypeAAAA', NULL, '2097-05-01T16:00:00Z', '2097-05-01T17:00:00Z', 'calendar');

-- A row made as the database owner (the server's service role does the same): no signed-in user, so no audit entry.
INSERT INTO public.zoom_meeting_pins (id, zoom_meeting_id, prickle_id) VALUES
  ('zpin_PinAAAAAAA01', '97700000001', 'prkl_PinAAAAAAA02');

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

-- Dana (admin): pins and unpins.
SELECT set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-0000000d1a04", "email": "pin-dana@example.test", "role": "authenticated"}', true);
SELECT pg_temp.try('admin_adds', $$INSERT INTO public.zoom_meeting_pins (id, zoom_meeting_id, prickle_id, created_by) VALUES ('zpin_PinAAAAAAA02', '97700000002', 'prkl_PinAAAAAAA01', '00000000-0000-4000-a000-0000000d1a04')$$);
SELECT pg_temp.try('admin_adds_twice', $$INSERT INTO public.zoom_meeting_pins (zoom_meeting_id, prickle_id) VALUES ('97700000002', 'prkl_PinAAAAAAA01')$$);
SELECT pg_temp.try('admin_bad_id', $$INSERT INTO public.zoom_meeting_pins (zoom_meeting_id, prickle_id) VALUES ('871 0000 0003', 'prkl_PinAAAAAAA01')$$);
SELECT pg_temp.try('admin_unknown_prickle', $$INSERT INTO public.zoom_meeting_pins (zoom_meeting_id, prickle_id) VALUES ('97700000004', 'prkl_PinNoSuchOne')$$);
INSERT INTO result SELECT 'admin_sees', to_jsonb(count(*)) FROM public.zoom_meeting_pins WHERE prickle_id IN ('prkl_PinAAAAAAA01', 'prkl_PinAAAAAAA02');
SELECT pg_temp.try('admin_edits', $$UPDATE public.zoom_meeting_pins SET zoom_meeting_id = '97700000009' WHERE id = 'zpin_PinAAAAAAA02'$$);
SELECT pg_temp.try('admin_removes', $$DELETE FROM public.zoom_meeting_pins WHERE id = 'zpin_PinAAAAAAA01'$$);

-- Alice (member): sees none, changes none.
SELECT set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-0000000d1a01", "email": "pin-alice@example.test", "role": "authenticated"}', true);
INSERT INTO result SELECT 'alice_sees', to_jsonb(count(*)) FROM public.zoom_meeting_pins;
SELECT pg_temp.try('alice_adds', $$INSERT INTO public.zoom_meeting_pins (zoom_meeting_id, prickle_id) VALUES ('97700000005', 'prkl_PinAAAAAAA01')$$);
SELECT pg_temp.try('alice_removes', $$DELETE FROM public.zoom_meeting_pins WHERE id = 'zpin_PinAAAAAAA02'$$);

-- Signed out.
RESET ROLE;
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims', '{"role": "anon"}', true);
SELECT pg_temp.try('anon_reads', 'SELECT * FROM public.zoom_meeting_pins');
RESET ROLE;

SELECT is((SELECT value FROM result WHERE label = 'admin_adds'), '1'::jsonb, 'an admin pins a Zoom link to a prickle');
SELECT is((SELECT value FROM result WHERE label = 'admin_adds_twice'), '"23505"'::jsonb, 'one pin per meeting id and prickle');
SELECT ok(
  (SELECT value = '"23514"'::jsonb FROM result WHERE label = 'admin_bad_id')
  AND (SELECT value = '"23503"'::jsonb FROM result WHERE label = 'admin_unknown_prickle'),
  'the meeting id is digits only, and the prickle has to exist');
SELECT is((SELECT value FROM result WHERE label = 'admin_sees'), '2'::jsonb, 'an admin reads the pins');
SELECT is((SELECT value FROM result WHERE label = 'admin_edits'), '"42501"'::jsonb, 'a pin is added or removed, never edited');
SELECT is((SELECT value FROM result WHERE label = 'admin_removes'), '1'::jsonb, 'an admin takes a pin back');
SELECT ok(
  (SELECT value = '0'::jsonb FROM result WHERE label = 'alice_sees')
  AND (SELECT value = '"42501"'::jsonb FROM result WHERE label = 'alice_adds')
  AND (SELECT value = '0'::jsonb FROM result WHERE label = 'alice_removes'),
  'a member sees no pin and neither adds nor removes one');
SELECT is((SELECT value FROM result WHERE label = 'anon_reads'), '"42501"'::jsonb, 'signed-out visitors read nothing');

-- The audit log: one entry for each pin the admin added or removed, labelled with the prickle (its title, else its type); none for the owner's own insert.
SELECT is(
  (SELECT count(*)::int FROM public.audit_log WHERE entity_type = 'zoom_meeting_pin'),
  2,
  'two entries: the admin''s pin and the admin''s removal, none for the row made without a signed-in user');
SELECT ok(
  (SELECT count(*) = 1 FROM public.audit_log
    WHERE entity_type = 'zoom_meeting_pin' AND entity_id = 'zpin_PinAAAAAAA02' AND action = 'insert'
      AND changed_by = '00000000-0000-4000-a000-0000000d1a04' AND actor_kind = 'staff' AND entity_label = 'PgTAP Retreat')
  AND (SELECT count(*) = 1 FROM public.audit_log
    WHERE entity_type = 'zoom_meeting_pin' AND entity_id = 'zpin_PinAAAAAAA01' AND action = 'delete'
      AND changed_by = '00000000-0000-4000-a000-0000000d1a04' AND entity_label = 'PgTAP Pin Type'),
  'each names the admin and the prickle');

-- Removing a prickle removes its pins, and the server's own cascade is not a person's action.
DELETE FROM public.prickles WHERE id = 'prkl_PinAAAAAAA01';
SELECT is((SELECT count(*)::int FROM public.zoom_meeting_pins WHERE prickle_id = 'prkl_PinAAAAAAA01'), 0, 'a pin goes with its prickle');

-- Grants, ids.
SELECT ok(
  NOT has_table_privilege('authenticated', 'public.zoom_meeting_pins', 'UPDATE')
  AND NOT has_table_privilege('anon', 'public.zoom_meeting_pins', 'SELECT')
  AND has_table_privilege('authenticated', 'public.zoom_meeting_pins', 'INSERT')
  AND has_table_privilege('authenticated', 'public.zoom_meeting_pins', 'DELETE'),
  'grants: signed-in users insert and delete (row-level security limits it to admins), never update; nothing for anon');
SELECT ok(
  has_table_privilege('service_role', 'public.zoom_meeting_pins', 'SELECT')
  AND has_table_privilege('service_role', 'public.zoom_meeting_pins', 'INSERT')
  AND has_table_privilege('service_role', 'public.zoom_meeting_pins', 'UPDATE')
  AND has_table_privilege('service_role', 'public.zoom_meeting_pins', 'DELETE'),
  'grants: the service role does everything');
SELECT matches(
  public.new_id('zpin'),
  '^zpin_[1-9A-HJ-NP-Za-km-z]{12}$',
  'ids carry the zpin_ prefix');
SELECT matches(
  obj_description('public.zoom_meeting_pins'::regclass, 'pg_class'),
  '\[id prefix: zpin_\]',
  'the table comment records the id prefix');

SELECT * FROM finish(true);
ROLLBACK;
