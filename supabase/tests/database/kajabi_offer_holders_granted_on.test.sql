-- pgTAP tests for bronze.kajabi_offer_holders.granted_on (20271204000000): the real day an offer was granted.
--   * a nullable date, empty until the capture fills it; nobody but the service role can write it
--   * it is a column of the holder row, so the removal on request that deletes the row deletes the day with it
-- Runs in one transaction that is rolled back, so it leaves the shared local DB untouched. Run with `pnpm test:pgtap`.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = extensions, public;

SELECT plan(8);

INSERT INTO auth.users (id, instance_id, aud, role, email) VALUES
  ('00000000-0000-4000-a000-0000000cc0c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'kog-admin@example.test');
INSERT INTO public.user_profiles (id, email) VALUES ('00000000-0000-4000-a000-0000000cc0c1', 'kog-admin@example.test')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.user_roles (user_id, role) VALUES ('00000000-0000-4000-a000-0000000cc0c1', 'admin')
ON CONFLICT (user_id, role) DO NOTHING;

INSERT INTO public.members (id, name, display_name, email, joined_at, status) VALUES
  ('mbr_KOGAAAAAAA01', 'Ada Kog', NULL, 'ada-kog@example.test', now(), 'active'),
  ('mbr_KOGAAAAAAA02', 'Bea Kog', NULL, 'bea-kog@example.test', now(), 'active');
INSERT INTO bronze.kajabi_contacts (kajabi_contact_id, email, data) VALUES
  ('kog-c-ada', 'ada-kog@example.test', '{}'),
  ('kog-c-bea', 'bea-kog@example.test', '{}');

SELECT has_column('bronze', 'kajabi_offer_holders', 'granted_on', 'the holder row has a granted_on column');
SELECT col_type_is('bronze', 'kajabi_offer_holders', 'granted_on', 'date', 'it is a calendar date, not an instant');
SELECT col_is_null('bronze', 'kajabi_offer_holders', 'granted_on', 'and may be empty');

INSERT INTO bronze.kajabi_offer_holders (offer_kajabi_id, contact_kajabi_id) VALUES ('kog-offer', 'kog-c-ada');
INSERT INTO bronze.kajabi_offer_holders (offer_kajabi_id, contact_kajabi_id, granted_on) VALUES ('kog-offer', 'kog-c-bea', '2026-10-31');
SELECT is((SELECT granted_on FROM bronze.kajabi_offer_holders WHERE contact_kajabi_id = 'kog-c-ada'), NULL::date, 'a holder the sync stored has no day until the capture sets one');
UPDATE bronze.kajabi_offer_holders SET granted_on = '2026-09-02' WHERE contact_kajabi_id = 'kog-c-ada';
SELECT is((SELECT granted_on FROM bronze.kajabi_offer_holders WHERE contact_kajabi_id = 'kog-c-ada'), '2026-09-02'::date, 'the service role sets it');

-- Only the service role writes: an admin reads the table and cannot update it.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-0000000cc0c1","role":"authenticated"}', true);
SELECT is((SELECT granted_on FROM bronze.kajabi_offer_holders WHERE contact_kajabi_id = 'kog-c-bea'), '2026-10-31'::date, 'an admin can read the day');
SELECT throws_ok(
  $$UPDATE bronze.kajabi_offer_holders SET granted_on = '2020-01-01' WHERE contact_kajabi_id = 'kog-c-bea'$$,
  '42501', NULL, 'but cannot change it');
RESET ROLE;

-- The removal deletes the row, and with it the day.
CREATE TEMP TABLE out(r jsonb) ON COMMIT DROP;
INSERT INTO out SELECT public.remove_member_data('mbr_KOGAAAAAAA02', false);
SELECT is((SELECT count(*)::int FROM bronze.kajabi_offer_holders WHERE contact_kajabi_id = 'kog-c-bea'), 0, 'a removal on request deletes the holder row, the day included');

SELECT * FROM finish(true);
ROLLBACK;
