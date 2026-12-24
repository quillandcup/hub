-- pgTAP tests for 20271221 (docs/product/LANDING_PAGES.md, "Who can see a page"): a landing page is public unless set to members, the column
-- takes only those two values, and a change of audience is an Activity Log entry that carries the audience and none of the page's content.
-- Runs in one transaction that is rolled back. Run with `pnpm test:pgtap`.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = extensions, public;

SELECT plan(5);

INSERT INTO auth.users (id, instance_id, aud, role, email) VALUES
  ('00000000-0000-4000-a000-00000000e8a3', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'audience-admin@example.test');
INSERT INTO public.user_profiles (id, email) VALUES
  ('00000000-0000-4000-a000-00000000e8a3', 'audience-admin@example.test')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.user_roles (user_id, role) VALUES
  ('00000000-0000-4000-a000-00000000e8a3', 'admin')
ON CONFLICT (user_id, role) DO NOTHING;

CREATE TEMP TABLE result(label text, value jsonb) ON COMMIT DROP;
GRANT INSERT ON result TO authenticated, service_role;

CREATE FUNCTION pg_temp.refused(sql text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE sql;
  RETURN false;
EXCEPTION WHEN insufficient_privilege OR check_violation OR unique_violation OR foreign_key_violation THEN
  RETURN true;
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.refused(text) TO authenticated, service_role;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-00000000e8a3", "email": "audience-admin@example.test", "role": "authenticated"}', true);

INSERT INTO public.landing_pages (id, slug, title, draft_data) VALUES
  ('lpg_AudienceT0001', 'pgtap-audience-page', 'A page', '{"content": [{"type": "Heading", "props": {"text": "Zzcodes"}}], "root": {}}');
INSERT INTO result SELECT 'default_audience', to_jsonb(audience) FROM public.landing_pages WHERE id = 'lpg_AudienceT0001';
INSERT INTO result SELECT 'bad_audience_refused', to_jsonb(pg_temp.refused($$UPDATE public.landing_pages SET audience = 'friends' WHERE id = 'lpg_AudienceT0001'$$));
INSERT INTO result SELECT 'bad_audience_unchanged', to_jsonb(audience) FROM public.landing_pages WHERE id = 'lpg_AudienceT0001';
UPDATE public.landing_pages SET audience = 'members' WHERE id = 'lpg_AudienceT0001';
INSERT INTO result SELECT 'members_audience', to_jsonb(audience) FROM public.landing_pages WHERE id = 'lpg_AudienceT0001';
RESET ROLE;

SELECT is((SELECT value FROM result WHERE label = 'default_audience'), '"public"'::jsonb, 'a page made without an audience is open to everyone');
SELECT is((SELECT value FROM result WHERE label = 'bad_audience_refused'), 'true'::jsonb, 'an audience is public or members');
SELECT is((SELECT value FROM result WHERE label = 'bad_audience_unchanged'), '"public"'::jsonb, 'a refused change leaves the audience as it was');
SELECT is((SELECT value FROM result WHERE label = 'members_audience'), '"members"'::jsonb, 'an admin can limit a page to members');
SELECT is(
  (SELECT jsonb_build_object('audience', bool_or(changes #>> '{audience,new}' = 'members'), 'leak', bool_or(changes::text LIKE '%Zz%'))
     FROM public.audit_log WHERE entity_id = 'lpg_AudienceT0001' AND entity_type = 'landing_page'),
  jsonb_build_object('audience', true, 'leak', false),
  'the change of audience is in the Activity Log without the page''s content');

SELECT * FROM finish(true);
ROLLBACK;
