-- pgTAP tests for 20271230000000_member_awards_visibility.sql (the same three levels and the same default as a book):
--   * the column: private, community or public, not null, public by default (a new award is one the author says may be published);
--   * who reads an award through the table: another member sees live awards that are not private, the owner sees every one of
--     theirs, an admin keeps the access an admin has, a visitor sees none;
--   * only the owner changes the level.
-- Runs in one transaction that is rolled back, so it leaves the shared local DB untouched.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = extensions, public;

SELECT plan(13);

INSERT INTO auth.users (id, instance_id, aud, role, email) VALUES
  ('00000000-0000-4000-a000-00000000fa01', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'av-quinn@example.test'),
  ('00000000-0000-4000-a000-00000000fa02', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'av-pia@example.test'),
  ('00000000-0000-4000-a000-00000000fa03', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'av-dana@example.test');
INSERT INTO public.user_profiles (id, email) VALUES
  ('00000000-0000-4000-a000-00000000fa01', 'av-quinn@example.test'),
  ('00000000-0000-4000-a000-00000000fa02', 'av-pia@example.test'),
  ('00000000-0000-4000-a000-00000000fa03', 'av-dana@example.test')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.user_roles (user_id, role) VALUES
  ('00000000-0000-4000-a000-00000000fa03', 'admin')
ON CONFLICT (user_id, role) DO NOTHING;
INSERT INTO public.members (id, name, email, joined_at, status, user_id) VALUES
  ('mbr_avQuinn00001', 'Quinn Prize', 'av-quinn@example.test', now(), 'active', '00000000-0000-4000-a000-00000000fa01'),
  ('mbr_avPia000001a', 'Pia Prize', 'av-pia@example.test', now(), 'active', '00000000-0000-4000-a000-00000000fa02'),
  ('mbr_avDana00001a', 'Dana Prize', 'av-dana@example.test', now(), 'active', '00000000-0000-4000-a000-00000000fa03');

-- The column.
SELECT col_not_null('public', 'member_awards', 'visibility', 'visibility is not null');
SELECT col_default_is('public', 'member_awards', 'visibility', 'public', 'and an award starts at the globe');
SELECT throws_ok(
  $$INSERT INTO public.member_awards (member_id, award_name, work_title, award_date, visibility) VALUES ('mbr_avPia000001a', 'Bad Fake Level', 'A Work', '2026-01-01', 'everyone')$$,
  '23514', NULL, 'a level that is not private, community or public is refused');

INSERT INTO public.member_awards (id, member_id, award_name, work_title, award_date, visibility) VALUES
  ('00000000-0000-4000-a000-0000000a0001', 'mbr_avPia000001a', 'Pia Private Fake Prize', 'A Work', '2026-01-01', 'private'),
  ('00000000-0000-4000-a000-0000000a0002', 'mbr_avPia000001a', 'Pia House Fake Prize', 'A Work', '2026-02-01', 'community'),
  ('00000000-0000-4000-a000-0000000a0003', 'mbr_avPia000001a', 'Pia Globe Fake Prize', 'A Work', '2026-03-01', 'public');
INSERT INTO public.member_awards (id, member_id, award_name, work_title, award_date) VALUES
  ('00000000-0000-4000-a000-0000000a0004', 'mbr_avPia000001a', 'Pia Default Fake Prize', 'A Work', '2026-04-01');
INSERT INTO public.member_awards (id, member_id, award_name, work_title, award_date, deleted_at) VALUES
  ('00000000-0000-4000-a000-0000000a0005', 'mbr_avPia000001a', 'Pia Deleted Fake Prize', 'A Work', '2026-05-01', now());
SELECT is((SELECT visibility FROM public.member_awards WHERE id = '00000000-0000-4000-a000-0000000a0004'), 'public', 'an award that names no level is at the globe');

-- Another member: live awards that are not private.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-00000000fa01", "email": "av-quinn@example.test", "role": "authenticated"}', true);
SELECT results_eq(
  $$SELECT award_name FROM public.member_awards WHERE member_id = 'mbr_avPia000001a' ORDER BY award_date$$,
  $$VALUES ('Pia House Fake Prize'::text), ('Pia Globe Fake Prize'::text), ('Pia Default Fake Prize'::text)$$,
  'another member reads a live award at the house or the globe, not a private or a deleted one');
SELECT is((SELECT count(*)::int FROM public.member_awards WHERE id = '00000000-0000-4000-a000-0000000a0001'), 0, 'a private award is not there by its id either');
UPDATE public.member_awards SET visibility = 'private' WHERE id = '00000000-0000-4000-a000-0000000a0003';
RESET ROLE;
SELECT is((SELECT visibility FROM public.member_awards WHERE id = '00000000-0000-4000-a000-0000000a0003'), 'public', 'another member cannot change an award''s level: it is still at the globe');

-- The owner sees every live one and changes the level.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-00000000fa02", "email": "av-pia@example.test", "role": "authenticated"}', true);
SELECT is((SELECT count(*)::int FROM public.member_awards WHERE member_id = 'mbr_avPia000001a' AND deleted_at IS NULL), 4, 'the owner reads all four live awards, the private one too');
UPDATE public.member_awards SET visibility = 'private' WHERE id = '00000000-0000-4000-a000-0000000a0004';
SELECT is((SELECT visibility FROM public.member_awards WHERE id = '00000000-0000-4000-a000-0000000a0004'), 'private', 'the owner can make an award private');
RESET ROLE;

-- Back to the other member: the one the owner just made private is gone from their view.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-00000000fa01", "email": "av-quinn@example.test", "role": "authenticated"}', true);
SELECT is((SELECT count(*)::int FROM public.member_awards WHERE member_id = 'mbr_avPia000001a'), 2, 'an award the owner makes private leaves the other member''s view');
RESET ROLE;

-- An admin keeps the access an admin has to a member's own rows (sudo writes as the admin); the app asks for the member's view itself.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-00000000fa03", "email": "av-dana@example.test", "role": "authenticated"}', true);
SELECT is((SELECT count(*)::int FROM public.member_awards WHERE member_id = 'mbr_avPia000001a' AND deleted_at IS NULL), 4, 'an admin reads every live award, as for every other member-owned row');
RESET ROLE;

-- A visitor reads nothing.
SET LOCAL ROLE anon;
SELECT throws_ok($$SELECT count(*) FROM public.member_awards$$, '42501', NULL, 'a visitor who is not signed in reads no award through the table');
RESET ROLE;

-- The column carries its meaning.
SELECT matches(col_description('public.member_awards'::regclass, (SELECT attnum FROM pg_attribute WHERE attrelid = 'public.member_awards'::regclass AND attname = 'visibility')), 'private.*community.*public', 'the column says what the three levels mean');

SELECT * FROM finish();
ROLLBACK;
