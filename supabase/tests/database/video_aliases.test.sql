-- pgTAP tests for video_aliases (20280105000000): a media id that shares another video's Mux asset. The table is
-- Local and service-role written, staff read it, members and visitors never do; one alias per media id; the
-- alias goes with its video. Runs in one transaction that is rolled back. Run with `pnpm test:pgtap`.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = extensions, public;

SELECT plan(10);

INSERT INTO auth.users (id, instance_id, aud, role, email) VALUES
  ('00000000-0000-4000-a000-00000000fa01', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'alias-alice@example.test'),
  ('00000000-0000-4000-a000-00000000fa04', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'alias-dana@example.test');
INSERT INTO public.user_profiles (id, email) VALUES
  ('00000000-0000-4000-a000-00000000fa01', 'alias-alice@example.test'),
  ('00000000-0000-4000-a000-00000000fa04', 'alias-dana@example.test')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.user_roles (user_id, role) VALUES
  ('00000000-0000-4000-a000-00000000fa04', 'admin')
ON CONFLICT (user_id, role) DO NOTHING;

INSERT INTO public.videos (id, mux_asset_id, status, source_kind, source_key) VALUES
  ('00000000-0000-4000-a000-00000000fb01', 'pgtap-alias-asset', 'ready', 'kajabi', 'pgtap-alias-canonical');
INSERT INTO public.video_aliases (source_kind, source_key, video_id, source_sha256) VALUES
  ('kajabi', 'pgtap-alias-copy', '00000000-0000-4000-a000-00000000fb01', 'sha-one');

SELECT matches((SELECT id FROM public.video_aliases WHERE source_key = 'pgtap-alias-copy'), '^vali_[1-9A-HJ-NP-Za-km-z]{12}$', 'an alias gets a vali_ id');
SELECT throws_ok(
  $$INSERT INTO public.video_aliases (source_kind, source_key, video_id, source_sha256) VALUES ('kajabi', 'pgtap-alias-copy', '00000000-0000-4000-a000-00000000fb01', 'sha-two')$$,
  '23505', NULL, 'a media id has one alias');
SELECT throws_ok(
  $$INSERT INTO public.video_aliases (source_kind, source_key, video_id, source_sha256) VALUES ('other', 'pgtap-alias-x', '00000000-0000-4000-a000-00000000fb01', 'sha-one')$$,
  '23514', NULL, 'only kajabi and upload media ids can be aliased');
SELECT throws_ok(
  $$INSERT INTO public.video_aliases (source_kind, source_key, video_id, source_sha256) VALUES ('kajabi', 'pgtap-alias-y', '00000000-0000-4000-a000-00000000fbff', 'sha-one')$$,
  '23503', NULL, 'an alias points at a video that exists');

CREATE TEMP TABLE result(label text, value jsonb) ON COMMIT DROP;
GRANT INSERT ON result TO authenticated, anon;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-00000000fa01", "email": "alias-alice@example.test", "role": "authenticated"}', true);
INSERT INTO result SELECT 'member_reads', to_jsonb(count(*)) FROM public.video_aliases;
SELECT set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-00000000fa04", "email": "alias-dana@example.test", "role": "authenticated"}', true);
INSERT INTO result SELECT 'staff_reads', to_jsonb(count(*)) FROM public.video_aliases WHERE source_key = 'pgtap-alias-copy';
RESET ROLE;

SELECT is((SELECT value FROM result WHERE label = 'member_reads'), '0'::jsonb, 'a member reads no aliases');
SELECT is((SELECT value FROM result WHERE label = 'staff_reads'), '1'::jsonb, 'staff read aliases');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-00000000fa04", "email": "alias-dana@example.test", "role": "authenticated"}', true);
SELECT throws_ok(
  $$INSERT INTO public.video_aliases (source_kind, source_key, video_id, source_sha256) VALUES ('kajabi', 'pgtap-alias-z', '00000000-0000-4000-a000-00000000fb01', 'sha-one')$$,
  '42501', NULL, 'not even staff write aliases from the browser');
RESET ROLE;

SET LOCAL ROLE anon;
SELECT throws_ok($$SELECT count(*) FROM public.video_aliases$$, '42501', NULL, 'visitors have no access to aliases');
RESET ROLE;

SET LOCAL ROLE service_role;
SELECT lives_ok(
  $$INSERT INTO public.video_aliases (source_kind, source_key, video_id, source_sha256) VALUES ('kajabi', 'pgtap-alias-service', '00000000-0000-4000-a000-00000000fb01', 'sha-one')$$,
  'the service role writes aliases');
RESET ROLE;

DELETE FROM public.videos WHERE id = '00000000-0000-4000-a000-00000000fb01';
SELECT is((SELECT count(*)::int FROM public.video_aliases WHERE source_key LIKE 'pgtap-alias-%'), 0, 'an alias goes with its video');

SELECT * FROM finish(true);
ROLLBACK;
