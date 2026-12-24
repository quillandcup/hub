-- pgTAP tests for 20280104100000_removal_tombstones_lesson_comments.sql: a member's removal request turns their lesson
-- comments into tombstones.
--   * the dry run counts their comments, the comments that mention them and the reports about their comments (counts only)
--   * after the removal their comments have no text and no author (the former-member placeholder) and count as removed, a
--     reply under one is still there and readable, a comment of someone else that mentioned them no longer holds their id,
--     the reasons of reports about their comments are cleared (the reports stay), their own follows and reports are gone
--   * the result's counts name no one
--   * an upsert like the Kajabi comments import's cannot put the text or the author back on a tombstone
--   * another member's comments, and a member who did not ask, are untouched
-- Runs in one transaction that is rolled back, so it leaves the shared local DB untouched. Run with `pnpm test:pgtap`.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = extensions, public;

SELECT plan(24);

INSERT INTO public.members (id, name, display_name, email, joined_at, status) VALUES
  ('mbr_AAAAAAAAtmA1', 'Ada Tm', NULL, 'ada-tm@example.test', now(), 'active'),
  ('mbr_AAAAAAAAtmA2', 'Bea Tm', NULL, 'bea-tm@example.test', now(), 'active'),
  ('mbr_AAAAAAAAtmA3', 'Cy Tm', NULL, 'cy-tm@example.test', now(), 'active');

INSERT INTO public.courses (id, slug, title, source, source_key) VALUES ('crs_AAAAAAAAtmC1', 'pgtap-tm-course', 'Tm Course', 'kajabi', 'tm-course');
INSERT INTO public.course_lessons (id, course_id, title, position, state, source, source_key, publishing_option) VALUES
  ('les_AAAAAAAAtmL1', 'crs_AAAAAAAAtmC1', 'Reflect', 1, 'open', 'kajabi', 'tm-lesson', 'published');

-- Ada: a held instructor-style comment she edited, an imported one, and a mention of her in Bea's comments (and in a second one
-- written as a bare id). Bea replies under Ada's comment. Cy has a comment that mentions Bea.
INSERT INTO public.lesson_comments (id, lesson_id, member_id, body, is_staff_reply, held_at, held_reason, edited_at) VALUES
  ('cmnt_AAAAAAAAtm01', 'les_AAAAAAAAtmL1', 'mbr_AAAAAAAAtmA1', 'Ada private words', true, now(), 'links', now());
INSERT INTO public.lesson_comments (id, lesson_id, member_id, body, source, source_key) VALUES
  ('cmnt_AAAAAAAAtm04', 'les_AAAAAAAAtmL1', 'mbr_AAAAAAAAtmA1', 'Ada imported words', 'kajabi', 'tm-lesson/k-1');
INSERT INTO public.lesson_comments (id, lesson_id, member_id, parent_id, body) VALUES
  ('cmnt_AAAAAAAAtm02', 'les_AAAAAAAAtmL1', 'mbr_AAAAAAAAtmA2', 'cmnt_AAAAAAAAtm01', 'Bea reply stays readable');
INSERT INTO public.lesson_comments (id, lesson_id, member_id, body) VALUES
  ('cmnt_AAAAAAAAtm03', 'les_AAAAAAAAtmL1', 'mbr_AAAAAAAAtmA2', 'Thanks @[mbr_AAAAAAAAtmA1] for that'),
  ('cmnt_AAAAAAAAtm05', 'les_AAAAAAAAtmL1', 'mbr_AAAAAAAAtmA2', 'Odd mbr_AAAAAAAAtmA1 here'),
  ('cmnt_AAAAAAAAtm06', 'les_AAAAAAAAtmL1', 'mbr_AAAAAAAAtmA3', 'Cy mentions @[mbr_AAAAAAAAtmA2] only');
-- A report about Ada's comment (its reason names her), one Ada filed about Bea's, and a follow and a read marker of Ada's.
INSERT INTO public.lesson_comment_reports (id, comment_id, reporter_id, reason) VALUES
  ('cmrp_AAAAAAAAtm01', 'cmnt_AAAAAAAAtm01', 'mbr_AAAAAAAAtmA2', 'Ada Tm wrote something unkind'),
  ('cmrp_AAAAAAAAtm02', 'cmnt_AAAAAAAAtm02', 'mbr_AAAAAAAAtmA1', 'Ada reports Bea');
INSERT INTO public.lesson_comment_follows (member_id, lesson_id) VALUES ('mbr_AAAAAAAAtmA1', 'les_AAAAAAAAtmL1');

-- The dry run: counts only.
CREATE TEMP TABLE ex ON COMMIT DROP AS SELECT * FROM public.member_removal_extras('mbr_AAAAAAAAtmA1');
SELECT is((SELECT row_count FROM ex WHERE item = 'lesson_comments'), 2::bigint, 'the dry run counts the comments that would become tombstones');
SELECT is((SELECT row_count FROM ex WHERE item = 'lesson_comment_mentions'), 2::bigint, 'and the comments of others that mention them');
SELECT is((SELECT row_count FROM ex WHERE item = 'lesson_comment_report_reasons'), 1::bigint, 'and the reports about their comments');
SELECT is((SELECT count(*)::int FROM ex WHERE item LIKE 'lesson_comment%' AND cardinality(samples) > 0), 0, 'these lines carry no labels, so no content can show');
SELECT is((SELECT body FROM public.lesson_comments WHERE id = 'cmnt_AAAAAAAAtm01'), 'Ada private words', 'the dry run changes nothing');

-- The removal.
CREATE TEMP TABLE out(r jsonb) ON COMMIT DROP;
INSERT INTO out SELECT public.remove_member_data('mbr_AAAAAAAAtmA1', false);

SELECT is((SELECT (r -> 'counts' ->> 'lesson_comments.tombstoned')::int FROM out), 2, 'the request log counts the comments made tombstones');
SELECT is((SELECT (r -> 'counts' ->> 'lesson_comments.mentions_cleared')::int FROM out), 2, 'the mentions cleared');
SELECT is((SELECT (r -> 'counts' ->> 'lesson_comment_reports.reasons_cleared')::int FROM out), 1, 'and the report reasons cleared');
SELECT is((SELECT count(*)::int FROM out WHERE (r -> 'counts')::text ~* '(ada|bea|mbr_|words)'), 0, 'the counts hold no name, id or text');

-- Their comments: no text, no author, removed.
SELECT is((SELECT body FROM public.lesson_comments WHERE id = 'cmnt_AAAAAAAAtm01'), 'This comment was removed', 'their comment has no text of its own');
SELECT is((SELECT count(*)::int FROM public.lesson_comments WHERE body LIKE '%Ada private%' OR body LIKE '%Ada imported%'), 0, 'their words are nowhere in the table');
SELECT is((SELECT m.name FROM public.lesson_comments c JOIN public.members m ON m.id = c.member_id WHERE c.id = 'cmnt_AAAAAAAAtm01'), 'Former member', 'its author is the former-member placeholder');
SELECT ok((SELECT deleted_at IS NOT NULL AND deleted_by IS NULL AND erased_at IS NOT NULL FROM public.lesson_comments WHERE id = 'cmnt_AAAAAAAAtm01'), 'it counts as removed (soft deleted, nobody''s delete) and is marked erased');
SELECT ok((SELECT NOT is_staff_reply AND held_at IS NULL AND held_reason IS NULL AND edited_at IS NULL FROM public.lesson_comments WHERE id = 'cmnt_AAAAAAAAtm01'), 'it is no instructor reply, not held, not shown as edited');
SELECT ok((SELECT erased_at IS NOT NULL AND body = 'This comment was removed' AND source_key = 'tm-lesson/k-1' FROM public.lesson_comments WHERE id = 'cmnt_AAAAAAAAtm04'), 'the imported comment is a tombstone too and keeps its source key');

-- The thread keeps its shape.
SELECT is((SELECT parent_id || '|' || body FROM public.lesson_comments WHERE id = 'cmnt_AAAAAAAAtm02'), 'cmnt_AAAAAAAAtm01|Bea reply stays readable', 'a reply under a tombstone is still there, readable, in its place');

-- Mentions of them in other comments.
SELECT is((SELECT body FROM public.lesson_comments WHERE id = 'cmnt_AAAAAAAAtm03'), 'Thanks @someone for that', 'a mention token becomes a neutral marker');
SELECT is((SELECT body FROM public.lesson_comments WHERE id = 'cmnt_AAAAAAAAtm05'), 'Odd someone here', 'and so does a bare id');
SELECT is((SELECT body FROM public.lesson_comments WHERE id = 'cmnt_AAAAAAAAtm06'), 'Cy mentions @[mbr_AAAAAAAAtmA2] only', 'a comment that mentions someone else is untouched');

-- Reports and follows.
SELECT is((SELECT reason FROM public.lesson_comment_reports WHERE id = 'cmrp_AAAAAAAAtm01'), 'Cleared when the author was removed', 'the reason of a report about their comment is cleared, the report stays');
SELECT is((SELECT count(*)::int FROM public.lesson_comment_reports WHERE id = 'cmrp_AAAAAAAAtm02') + (SELECT count(*)::int FROM public.lesson_comment_follows WHERE member_id = 'mbr_AAAAAAAAtmA1'), 0, 'the reports and follows they made are gone');

-- Nobody else is touched.
SELECT is((SELECT count(*)::int FROM public.lesson_comments WHERE member_id IN ('mbr_AAAAAAAAtmA2', 'mbr_AAAAAAAAtmA3') AND erased_at IS NULL AND deleted_at IS NULL), 4, 'other members'' comments are not removed');

-- An upsert like the Kajabi comments import's (by source and source key, service role) cannot restore text or author.
INSERT INTO public.lesson_comments (id, lesson_id, member_id, body, source, source_key, deleted_at)
VALUES ('cmnt_AAAAAAAAtm99', 'les_AAAAAAAAtmL1', 'mbr_AAAAAAAAtmA2', 'Ada imported words again', 'kajabi', 'tm-lesson/k-1', NULL)
ON CONFLICT (source, source_key) DO UPDATE SET body = EXCLUDED.body, member_id = EXCLUDED.member_id, deleted_at = EXCLUDED.deleted_at, is_staff_reply = true;
SELECT is((SELECT body || '|' || member_id || '|' || (deleted_at IS NOT NULL)::text || '|' || is_staff_reply::text FROM public.lesson_comments WHERE id = 'cmnt_AAAAAAAAtm04'), 'This comment was removed|mbr_AAAAAAAAtmA1|true|false', 'a re-import cannot put the text, the author or the live state back');
UPDATE public.lesson_comments SET erased_at = NULL WHERE id = 'cmnt_AAAAAAAAtm01';
SELECT ok((SELECT erased_at IS NOT NULL FROM public.lesson_comments WHERE id = 'cmnt_AAAAAAAAtm01'), 'nothing un-erases a tombstone');

SELECT * FROM finish(true);
ROLLBACK;
