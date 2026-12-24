-- pgTAP test for 20271211100000_sponsored_access_one_id_prefix.sql: rows recorded under the earlier table name (supa_ ids)
-- become spon_, with their Activity Log rows, and nothing else changes.
-- The rewrite statements below are the migration's, copied; keep them in step with it.
-- Runs in one transaction that is rolled back. Run with `pnpm test:pgtap`.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = extensions, public;

SELECT plan(8);

INSERT INTO public.members (id, name, email, joined_at, status) VALUES
  ('mbr_AAAAAAAAAr01', 'Rewrite Ada', 'rewrite-ada@example.test', now(), 'active');

-- One row from the old table name (supa_), one already spon_. The audit trigger logs both inserts, as it did in production.
INSERT INTO public.sponsored_access (id, member_id, covers, starts_on, kajabi_purchase_id, kind, created_at, updated_at) VALUES
  ('supa_AAAAAAAAAr01', 'mbr_AAAAAAAAAr01', 'membership', '2026-06-01', NULL, 'comped', '2026-01-01', '2026-01-02'),
  ('spon_AAAAAAAAAr02', 'mbr_AAAAAAAAAr01', 'course', NULL, 'kp_r', 'comped', '2026-01-01', '2026-01-02');

SELECT is(
  (SELECT count(*)::int FROM public.audit_log WHERE entity_type = 'sponsored_access' AND entity_id = 'supa_AAAAAAAAAr01'),
  1, 'before: the old row has an Activity Log row under its supa_ id');
SELECT ok(
  (SELECT changes::text LIKE '%"supa_AAAAAAAAAr01"%' FROM public.audit_log WHERE entity_type = 'sponsored_access' AND entity_id = 'supa_AAAAAAAAAr01'),
  'before: the recorded changes carry the supa_ id');

CREATE TEMP TABLE before_log ON COMMIT DROP AS
SELECT count(*)::int AS n, (SELECT updated_at FROM public.sponsored_access WHERE id = 'supa_AAAAAAAAAr01') AS u FROM public.audit_log WHERE entity_type = 'sponsored_access';

-- The migration's statements, run twice to show it is idempotent.
CREATE FUNCTION pg_temp.rewrite() RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  ALTER TABLE public.sponsored_access DISABLE TRIGGER audit_row_change;
  ALTER TABLE public.sponsored_access DISABLE TRIGGER sponsored_access_updated_at;

  UPDATE public.audit_log
  SET entity_id = 'spon_' || substr(entity_id, 6),
      changes = regexp_replace(changes::text, '"supa_([A-Za-z0-9]{12})"', '"spon_\1"', 'g')::jsonb
  WHERE entity_type = 'sponsored_access' AND entity_id LIKE 'supa\_%';

  UPDATE public.sponsored_access
  SET id = 'spon_' || substr(id, 6)
  WHERE id LIKE 'supa\_%';

  ALTER TABLE public.sponsored_access ENABLE TRIGGER audit_row_change;
  ALTER TABLE public.sponsored_access ENABLE TRIGGER sponsored_access_updated_at;
END
$f$;
SELECT pg_temp.rewrite();
SELECT pg_temp.rewrite();

SELECT is(
  (SELECT array_agg(id ORDER BY id) FROM public.sponsored_access WHERE member_id = 'mbr_AAAAAAAAAr01'),
  ARRAY['spon_AAAAAAAAAr01', 'spon_AAAAAAAAAr02'],
  'the supa_ row is spon_ with the rest of its id kept, and the spon_ row is untouched');
SELECT is(
  (SELECT count(*)::int FROM public.audit_log WHERE entity_id LIKE 'supa\_%'), 0,
  'no Activity Log row names a supa_ id any more');
SELECT ok(
  (SELECT bool_and(changes::text LIKE '%"spon_AAAAAAAAAr01"%' AND strpos(changes::text, 'supa_') = 0)
   FROM public.audit_log WHERE entity_type = 'sponsored_access' AND entity_id = 'spon_AAAAAAAAAr01'),
  'the id inside the recorded changes is rewritten too');
SELECT is(
  (SELECT count(*)::int FROM public.audit_log WHERE entity_type = 'sponsored_access'),
  (SELECT n FROM before_log),
  'the rewrite adds no Activity Log row of its own');
SELECT is(
  (SELECT updated_at FROM public.sponsored_access WHERE id = 'spon_AAAAAAAAAr01'),
  (SELECT u FROM before_log), 'updated_at is not moved by the rewrite');
SELECT is(
  (SELECT count(*)::int FROM pg_trigger WHERE tgrelid = 'public.sponsored_access'::regclass AND tgname IN ('audit_row_change', 'sponsored_access_updated_at') AND tgenabled = 'O'),
  2, 'both triggers are back on');

SELECT * FROM finish(true);
ROLLBACK;
