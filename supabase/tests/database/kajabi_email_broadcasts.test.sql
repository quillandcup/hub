-- pgTAP test for bronze.kajabi_email_broadcasts and bronze.kajabi_email_events (20280101100000_kajabi_email_broadcasts.sql):
-- service role only, one row per natural key, event types limited. Rolled back; run with `pnpm test:pgtap`.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = extensions, public;

SELECT plan(12);

SELECT ok(
  has_table_privilege('service_role', 'bronze.kajabi_email_broadcasts', 'INSERT')
    AND has_table_privilege('service_role', 'bronze.kajabi_email_events', 'INSERT')
    AND has_table_privilege('service_role', 'bronze.kajabi_email_events', 'SELECT'),
  'service role can write and read both tables');
SELECT ok(
  NOT has_table_privilege('authenticated', 'bronze.kajabi_email_broadcasts', 'SELECT')
    AND NOT has_table_privilege('authenticated', 'bronze.kajabi_email_events', 'SELECT'),
  'signed-in users cannot read either (they hold the emails'' text and recipients'' addresses)');
SELECT ok(
  NOT has_table_privilege('authenticated', 'bronze.kajabi_email_events', 'INSERT')
    AND NOT has_table_privilege('authenticated', 'bronze.kajabi_email_broadcasts', 'INSERT'),
  'signed-in users cannot write either');
SELECT ok(
  NOT has_table_privilege('anon', 'bronze.kajabi_email_broadcasts', 'SELECT')
    AND NOT has_table_privilege('anon', 'bronze.kajabi_email_events', 'SELECT'),
  'signed-out visitors cannot read either');
SELECT ok(
  (SELECT relrowsecurity FROM pg_class WHERE oid = 'bronze.kajabi_email_broadcasts'::regclass)
    AND (SELECT relrowsecurity FROM pg_class WHERE oid = 'bronze.kajabi_email_events'::regclass),
  'row level security is on for both');

INSERT INTO bronze.kajabi_email_broadcasts (kajabi_id, status, content_hash) VALUES ('900001', 'sent', 'h');

SELECT is(
  (SELECT raw_payload FROM bronze.kajabi_email_broadcasts WHERE kajabi_id = '900001'),
  '{}'::jsonb,
  'the raw payload defaults to an empty object');
SELECT throws_ok(
  $$INSERT INTO bronze.kajabi_email_broadcasts (kajabi_id, status, content_hash) VALUES ('900001', 'sent', 'h')$$,
  '23505', NULL, 'a broadcast is stored once, by its Kajabi id');

INSERT INTO bronze.kajabi_email_events (broadcast_kajabi_id, email, event_type, occurred_at, content_hash)
VALUES ('900001', 'ada@example.test', 'sent', now(), 'h');

SELECT is(
  (SELECT link FROM bronze.kajabi_email_events WHERE broadcast_kajabi_id = '900001'),
  '',
  'an event with no link has an empty one, so the key stays unique');
SELECT throws_ok(
  $$INSERT INTO bronze.kajabi_email_events (broadcast_kajabi_id, email, event_type, occurred_at, content_hash)
    VALUES ('900001', 'ada@example.test', 'sent', now(), 'h')$$,
  '23505', NULL, 'an event is stored once per broadcast, address, type and link');
SELECT lives_ok(
  $$INSERT INTO bronze.kajabi_email_events (broadcast_kajabi_id, email, event_type, link, occurred_at, content_hash)
    VALUES ('900001', 'ada@example.test', 'clicked', 'https://example.test/a', now(), 'h'),
           ('900001', 'ada@example.test', 'clicked', 'https://example.test/b', now(), 'h')$$,
  'one address can click several links of the same broadcast');
SELECT throws_ok(
  $$INSERT INTO bronze.kajabi_email_events (broadcast_kajabi_id, email, event_type, occurred_at, content_hash)
    VALUES ('900001', 'ada@example.test', 'replied', now(), 'h')$$,
  '23514', NULL, 'an event type outside the known ones is refused');

SELECT ok(
  EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'idx_member_activities_kajabi_related'),
  'a broadcast''s member timeline rows can be found by their related id without a scan');

SELECT * FROM finish(true);
ROLLBACK;
