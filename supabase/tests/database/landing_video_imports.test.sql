-- pgTAP tests for 20280103100000_landing_video_imports.sql (the Mux asset the Kajabi page import made for a Wistia media):
--   * the service role reads and writes; signed-in users and signed-out visitors hold no privilege and see nothing
--   * one row per Wistia media (a second asset for the same media is refused), and a malformed media or playback id is refused
--   * the id prefix
-- Runs in one transaction that is rolled back, so it leaves the shared local DB untouched. Run with `pnpm test:pgtap`.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = extensions, public;

SELECT plan(7);

CREATE TEMP TABLE result(label text, value jsonb) ON COMMIT DROP;
GRANT INSERT ON result TO authenticated, anon, service_role;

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
GRANT EXECUTE ON FUNCTION pg_temp.try(text, text) TO authenticated, anon, service_role;

SET LOCAL ROLE service_role;
SELECT pg_temp.try('adds', $$INSERT INTO public.landing_video_imports (wistia_id, mux_asset_id, mux_playback_id, duration_seconds, kajabi_video_id)
  VALUES ('abcde12345', 'muxasset1', 'PlaybackId12345', 19.597, '111')$$);
SELECT pg_temp.try('same_media_twice', $$INSERT INTO public.landing_video_imports (wistia_id, mux_asset_id, mux_playback_id)
  VALUES ('abcde12345', 'muxasset2', 'PlaybackId67890')$$);
SELECT pg_temp.try('bad_media_id', $$INSERT INTO public.landing_video_imports (wistia_id, mux_asset_id, mux_playback_id)
  VALUES ('NOT-A-MEDIA', 'muxasset3', 'PlaybackId67890')$$);
SELECT pg_temp.try('bad_playback_id', $$INSERT INTO public.landing_video_imports (wistia_id, mux_asset_id, mux_playback_id)
  VALUES ('fghij67890', 'muxasset4', 'https://x.example/a')$$);
SELECT pg_temp.try('zero_length', $$INSERT INTO public.landing_video_imports (wistia_id, mux_asset_id, mux_playback_id, duration_seconds)
  VALUES ('klmno11111', 'muxasset5', 'PlaybackId67890', 0)$$);
INSERT INTO result SELECT 'service_reads', to_jsonb(count(*)) FROM public.landing_video_imports;
RESET ROLE;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-0000000cf0a1", "role": "authenticated"}', true);
SELECT pg_temp.try('signed_in_reads', 'SELECT * FROM public.landing_video_imports');
SELECT pg_temp.try('signed_in_adds', $$INSERT INTO public.landing_video_imports (wistia_id, mux_asset_id, mux_playback_id) VALUES ('pqrst22222', 'muxasset6', 'PlaybackId67890')$$);
RESET ROLE;

SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims', '{"role": "anon"}', true);
SELECT pg_temp.try('anon_reads', 'SELECT * FROM public.landing_video_imports');
RESET ROLE;

SELECT ok(
  (SELECT value = '1'::jsonb FROM result WHERE label = 'adds')
  AND (SELECT value = '1'::jsonb FROM result WHERE label = 'service_reads'),
  'the service role records a clip and reads it back');
SELECT is((SELECT value FROM result WHERE label = 'same_media_twice'), '"23505"'::jsonb, 'a second asset for the same Wistia media is refused');
SELECT ok(
  (SELECT value = '"23514"'::jsonb FROM result WHERE label = 'bad_media_id')
  AND (SELECT value = '"23514"'::jsonb FROM result WHERE label = 'bad_playback_id'),
  'a malformed media id or playback id is refused');
SELECT is((SELECT value FROM result WHERE label = 'zero_length'), '"23514"'::jsonb, 'a clip of no length is refused');
SELECT ok(
  (SELECT value = '"42501"'::jsonb FROM result WHERE label = 'signed_in_reads')
  AND (SELECT value = '"42501"'::jsonb FROM result WHERE label = 'signed_in_adds'),
  'a signed-in user holds no privilege on the table');
SELECT is((SELECT value FROM result WHERE label = 'anon_reads'), '"42501"'::jsonb, 'signed-out visitors read nothing');
SELECT matches((SELECT id FROM public.landing_video_imports WHERE wistia_id = 'abcde12345'), '^clip_[1-9A-HJ-NP-Za-km-z]{12}$', 'the id has its prefix');

SELECT * FROM finish();
ROLLBACK;
