-- pgTAP tests for 20271208100000_drop_supported_access.sql (the contract step of naming the table sponsored_access):
--   * supported_access is gone, with its mirror function and its member_data_handling rows
--   * sponsored_access stays, with its member_data_handling rows, and nothing in the Activity Log is left on the old name
-- Runs in one transaction that is rolled back, so it leaves the shared local DB untouched. Run with `pnpm test:pgtap`.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = extensions, public;

SELECT plan(7);

SELECT has_column('public', 'sponsored_access', 'kind', 'sponsored_access says who paid in kind');
SELECT hasnt_column('public', 'sponsored_access', 'sponsor', 'the first version''s sponsor column is gone');

SELECT hasnt_table('public', 'supported_access', 'the old table is gone');
SELECT hasnt_function('public', 'mirror_supported_access_to_sponsored_access', 'and so is its mirror function');
SELECT has_table('public', 'sponsored_access', 'sponsored_access stays');
SELECT ok(
  NOT EXISTS (SELECT 1 FROM public.member_data_handling WHERE table_name = 'supported_access')
  AND EXISTS (SELECT 1 FROM public.member_data_handling WHERE table_name = 'sponsored_access' AND column_name = 'member_id'),
  'the removal list names sponsored_access and no longer the old table');
SELECT ok(
  NOT EXISTS (SELECT 1 FROM public.audit_log WHERE entity_type = 'supported_access'),
  'no Activity Log row is left on the old name');

SELECT * FROM finish(true);
ROLLBACK;
