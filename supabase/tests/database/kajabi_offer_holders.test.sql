-- pgTAP tests for bronze.kajabi_offer_holders (20271201200000): who holds a course offer in Kajabi, bought or granted.
--   * admins read it, members and signed-out visitors do not, only the service role writes; one row per (offer, contact)
--   * it holds no address: a removal finds its rows through the contacts that hold the member's addresses (dry run counts,
--     the removal deletes, neither shows content), and leaves everyone else's
--   * a later write for a removed address's contact is skipped, and the sweep deletes a row whose contact was synced later
--   * course_access.origin accepts 'offer_holder' and still refuses anything else
-- Runs in one transaction that is rolled back, so it leaves the shared local DB untouched. Run with `pnpm test:pgtap`.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = extensions, public;

SELECT plan(15);

INSERT INTO auth.users (id, instance_id, aud, role, email) VALUES
  ('00000000-0000-4000-a000-0000000bb0b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'koh-member@example.test'),
  ('00000000-0000-4000-a000-0000000bb0b2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'koh-admin@example.test');
INSERT INTO public.user_profiles (id, email) VALUES
  ('00000000-0000-4000-a000-0000000bb0b1', 'koh-member@example.test'),
  ('00000000-0000-4000-a000-0000000bb0b2', 'koh-admin@example.test')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.user_roles (user_id, role) VALUES ('00000000-0000-4000-a000-0000000bb0b2', 'admin')
ON CONFLICT (user_id, role) DO NOTHING;

INSERT INTO public.members (id, name, display_name, email, joined_at, status) VALUES
  ('mbr_KOHAAAAAAA01', 'Ada Koh', NULL, 'ada-koh@example.test', now(), 'active'),
  ('mbr_KOHAAAAAAA02', 'Bea Koh', NULL, 'bea-koh@example.test', now(), 'active');
INSERT INTO public.member_email_aliases (member_id, canonical_email, alias_email, source, active) VALUES
  ('mbr_KOHAAAAAAA01', 'ada-koh@example.test', 'ada-old-koh@example.test', 'manual', true);

-- Kajabi contacts: Ada under her address and her old one, Bea, a stranger.
INSERT INTO bronze.kajabi_contacts (kajabi_contact_id, email, data) VALUES
  ('koh-c-ada', 'ada-koh@example.test', '{}'),
  ('koh-c-ada-old', 'ada-old-koh@example.test', '{}'),
  ('koh-c-bea', 'bea-koh@example.test', '{}'),
  ('koh-c-stranger', 'stranger-koh@example.test', '{}'),
  ('koh-c-new', 'new-koh@example.test', '{}');

INSERT INTO bronze.kajabi_offer_holders (offer_kajabi_id, contact_kajabi_id) VALUES
  ('koh-offer', 'koh-c-ada'),
  ('koh-offer', 'koh-c-ada-old'),
  ('koh-offer-2', 'koh-c-ada'),
  ('koh-offer', 'koh-c-bea'),
  ('koh-offer', 'koh-c-stranger');

SELECT throws_ok(
  $$INSERT INTO bronze.kajabi_offer_holders (offer_kajabi_id, contact_kajabi_id) VALUES ('koh-offer', 'koh-c-bea')$$,
  '23505', NULL, 'one row per offer and contact');

-- Anonymous: no access to the table at all.
SET LOCAL ROLE anon;
SELECT throws_ok($$SELECT count(*) FROM bronze.kajabi_offer_holders$$, '42501', NULL, 'anon cannot read');
RESET ROLE;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-0000000bb0b1","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM bronze.kajabi_offer_holders WHERE offer_kajabi_id LIKE 'koh-offer%'), 0::bigint, 'a member sees no rows');
RESET ROLE;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-0000000bb0b2","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM bronze.kajabi_offer_holders WHERE offer_kajabi_id LIKE 'koh-offer%'), 5::bigint, 'an admin sees the rows');
SELECT throws_ok(
  $$INSERT INTO bronze.kajabi_offer_holders (offer_kajabi_id, contact_kajabi_id) VALUES ('koh-offer', 'koh-c-new')$$,
  '42501', NULL, 'an admin cannot insert: the import writes with the service role');
RESET ROLE;

-- The dry run: counts only, by the contacts that hold the member's addresses (own and alias), in every offer.
CREATE TEMP TABLE ex ON COMMIT DROP AS SELECT * FROM public.member_removal_extras('mbr_KOHAAAAAAA01');
SELECT is((SELECT row_count FROM ex WHERE item = 'kajabi_offer_holders'), 3::bigint, 'the dry run counts the offers they hold, found through the contacts with their addresses');
SELECT is((SELECT cardinality(samples) FROM ex WHERE item = 'kajabi_offer_holders'), 0, 'with no labels, so nothing can show');
SELECT is((SELECT count(*)::int FROM bronze.kajabi_offer_holders WHERE offer_kajabi_id LIKE 'koh-offer%'), 5, 'and changes nothing');

-- The removal.
CREATE TEMP TABLE out(r jsonb) ON COMMIT DROP;
INSERT INTO out SELECT public.remove_member_data('mbr_KOHAAAAAAA01', false);
SELECT is((SELECT (r -> 'counts' ->> 'bronze.kajabi_offer_holders')::int FROM out), 3, 'the removal reports how many it deleted');
SELECT is((SELECT array_agg(contact_kajabi_id ORDER BY contact_kajabi_id) FROM bronze.kajabi_offer_holders WHERE offer_kajabi_id LIKE 'koh-offer%'),
  ARRAY['koh-c-bea', 'koh-c-stranger'], 'their holder rows are gone, under every address, and nobody else''s');

-- A later write for their contact is skipped, anyone else's goes through.
INSERT INTO bronze.kajabi_offer_holders (offer_kajabi_id, contact_kajabi_id) VALUES
  ('koh-offer', 'koh-c-ada'),
  ('koh-offer', 'koh-c-new');
SELECT is((SELECT array_agg(contact_kajabi_id ORDER BY contact_kajabi_id) FROM bronze.kajabi_offer_holders WHERE offer_kajabi_id LIKE 'koh-offer%'),
  ARRAY['koh-c-bea', 'koh-c-new', 'koh-c-stranger'], 'a later fetch can not bring them back, an upsert of it included');

-- The sweep: a holder stored before its contact was synced, whose contact turns out to be a removed address.
INSERT INTO bronze.kajabi_offer_holders (offer_kajabi_id, contact_kajabi_id) VALUES ('koh-offer', 'koh-c-late');
INSERT INTO bronze.kajabi_contacts (kajabi_contact_id, email, data) VALUES ('koh-c-late', 'ada-old-koh@example.test', '{}');
SELECT is((SELECT (public.purge_removed_member_bronze() -> 'counts' ->> 'bronze.kajabi_offer_holders')::int), 1, 'the sweep deletes a holder whose contact is a removed address');
SELECT is((SELECT (public.purge_removed_member_bronze() -> 'counts' ->> 'bronze.kajabi_offer_holders')::int), 0, 'and run again it finds nothing');

-- course_access.origin: the new value is allowed, others are not.
INSERT INTO public.courses (id, slug, title, source, source_key) VALUES ('crs_KOHAAAAAAC01', 'pgtap-koh-course', 'Koh Course', 'kajabi', 'koh-course');
SELECT lives_ok(
  $$INSERT INTO public.course_access (member_id, course_id, starts_at, ends_at, origin) VALUES ('mbr_KOHAAAAAAA02', 'crs_KOHAAAAAAC01', now(), NULL, 'offer_holder')$$,
  'a held offer is a valid way to have access');
SELECT throws_ok(
  $$INSERT INTO public.course_access (member_id, course_id, starts_at, ends_at, origin) VALUES ('mbr_KOHAAAAAAA01', 'crs_KOHAAAAAAC01', now(), NULL, 'guess')$$,
  '23514', NULL, 'any other origin is refused');

SELECT * FROM finish(true);
ROLLBACK;
