-- A removal request turns the member's lesson comments into tombstones (docs/product/COURSES.md, "Privacy and retention";
-- docs/TODO.md, "Removal on request: lesson comments keep their text"). Before this the comments stayed under the former-member
-- placeholder WITH their text, which a person can be recognised by. Now, on a removal request:
--   * every comment the member wrote keeps its row, so replies keep their place in the thread, but has no text and no author:
--     body becomes a neutral line (the column must hold 1 to 4000 characters), the row is soft deleted (deleted_at, no
--     deleted_by) so the thread shows "Comment removed", and member_id is the former-member placeholder as before;
--   * erased_at (new) marks it, and a trigger keeps an erased row's text, author and deleted state whoever writes it, so a
--     re-run of the Kajabi comments import can never put the words or the author back (the import skips it as well);
--   * the reasons of reports filed about those comments are replaced by a neutral line (a reason is free text that can name or
--     quote the member); the report rows and their resolved state stay for staff;
--   * the member's mention token (@[mbr_...]) inside OTHER members' comments is replaced by "@someone";
--   * the Kajabi capture copies of those comments are deleted and fingerprinted by the earlier removal code (unchanged here);
--   * counts only, in the result and the dry run: never a word, a name or an id.
-- Expand only: one nullable column, one trigger, CREATE OR REPLACE of the two removal functions (same signatures and result
-- shape; the counts gain keys, the dry run gains three lines) and a changed reason text in the catalog.

set lock_timeout = '5s';

ALTER TABLE public.lesson_comments ADD COLUMN erased_at timestamptz;

COMMENT ON COLUMN public.lesson_comments.erased_at IS
  'Set by a member removal on request: the comment is a tombstone (no author, no text, soft deleted) kept only so replies keep their place. Never cleared; a trigger keeps its body, author and deleted state fixed, so an import cannot restore them.';

-- A tombstone stays one, whoever writes: the Kajabi comments import upserts by (source, source_key) with the service role and
-- would otherwise overwrite the text and author from a Bronze row that came back.
CREATE OR REPLACE FUNCTION public.lesson_comments_keep_erased()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $function$
BEGIN
  NEW.erased_at := OLD.erased_at;
  NEW.body := OLD.body;
  NEW.member_id := OLD.member_id;
  NEW.is_staff_reply := false;
  NEW.edited_at := OLD.edited_at;
  NEW.held_at := NULL;
  NEW.held_reason := NULL;
  NEW.deleted_at := OLD.deleted_at;
  NEW.deleted_by := OLD.deleted_by;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.lesson_comments_keep_erased() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER lesson_comments_keep_erased
  BEFORE UPDATE ON public.lesson_comments
  FOR EACH ROW WHEN (OLD.erased_at IS NOT NULL)
  EXECUTE FUNCTION public.lesson_comments_keep_erased();

UPDATE public.member_data_handling
   SET why = 'a removal request clears the comment''s text and keeps the row as a tombstone (no author, no text, soft deleted) so replies keep their place; the member row stays as the former-member placeholder. A member who only left keeps their comments under it'
 WHERE table_name = 'lesson_comments' AND column_name = 'member_id';

------------------------------------------------------------------------------------------------
-- The dry run and the removal
------------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.member_removal_extras(p_member_id text)
 RETURNS TABLE(item text, action text, row_count bigint, samples text[])
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
DECLARE
  m public.members%ROWTYPE;
  v_user uuid;
  nm text;
  names text[] := ARRAY[]::text[];
  emails text[];
  comment_keys text[];
BEGIN
  SELECT * INTO m FROM public.members WHERE id = p_member_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'no member %', p_member_id;
  END IF;
  v_user := m.user_id;

  -- Sign-in side, keyed by the auth user.
  item := 'auth_user'; action := 'delete'; samples := ARRAY[]::text[];
  row_count := CASE WHEN v_user IS NULL THEN 0 ELSE 1 END; RETURN NEXT;

  item := 'user_profiles'; action := 'delete';
  SELECT count(*), COALESCE(array_agg('Profile, role ' || COALESCE((SELECT r.role FROM public.user_roles r WHERE r.user_id = up.id ORDER BY public.staff_role_rank(r.role) LIMIT 1), 'member')), ARRAY[]::text[]) INTO row_count, samples
    FROM public.user_profiles up WHERE v_user IS NOT NULL AND up.id = v_user; RETURN NEXT;
  item := 'slack_identities'; action := 'delete';
  SELECT count(*), COALESCE(array_agg('Slack sign-in link, connected ' || to_char(created_at, 'DD Mon YYYY')), ARRAY[]::text[]) INTO row_count, samples
    FROM public.slack_identities WHERE v_user IS NOT NULL AND user_id = v_user; RETURN NEXT;
  item := 'user_feature_previews'; action := 'delete';
  SELECT count(*), COALESCE(array_agg('Preview turned on: ' || feature_key), ARRAY[]::text[]) INTO row_count, samples
    FROM public.user_feature_previews WHERE v_user IS NOT NULL AND user_id = v_user; RETURN NEXT;
  item := 'access_events'; action := 'delete'; samples := ARRAY[]::text[];
  SELECT count(*) INTO row_count FROM public.access_events WHERE v_user IS NOT NULL AND user_id = v_user; RETURN NEXT;
  item := 'analytics_events'; action := 'delete';
  SELECT count(*) INTO row_count FROM public.analytics_events WHERE v_user IS NOT NULL AND user_id = v_user; RETURN NEXT;

  -- Stored files deleted after the commit (a kept book's cover stays when the member keeps their public work).
  item := 'media_files'; action := 'delete';
  SELECT count(*) INTO row_count FROM public.media_assets WHERE owner_member_id = p_member_id AND storage_path IS NOT NULL;
  SELECT COALESCE(array_agg(label), ARRAY[]::text[]) INTO samples FROM (
    SELECT kind || ': ' || left(title, 60) AS label FROM public.media_assets
     WHERE owner_member_id = p_member_id AND storage_path IS NOT NULL ORDER BY created_at LIMIT 10) q; RETURN NEXT;

  item := 'feedback_screenshots'; action := 'delete';
  SELECT count(*) INTO row_count FROM public.feedback
   WHERE (member_id = p_member_id OR (v_user IS NOT NULL AND user_id = v_user)) AND screenshot_path IS NOT NULL;
  SELECT COALESCE(array_agg(label), ARRAY[]::text[]) INTO samples FROM (
    SELECT 'Screenshot with ' || feedback_type || ' feedback, ' || to_char(created_at, 'DD Mon YYYY') AS label FROM public.feedback
     WHERE (member_id = p_member_id OR (v_user IS NOT NULL AND user_id = v_user)) AND screenshot_path IS NOT NULL ORDER BY created_at LIMIT 10) q; RETURN NEXT;

  -- Free text cleared on rows that stay.
  item := 'mentorship_notes'; action := 'clear';
  SELECT count(*) INTO row_count FROM public.mentorships WHERE new_member_id = p_member_id AND outcome_note IS NOT NULL;
  SELECT COALESCE(array_agg(label), ARRAY[]::text[]) INTO samples FROM (
    SELECT 'Outcome note, mentorship started ' || to_char(started_on, 'DD Mon YYYY') AS label FROM public.mentorships
     WHERE new_member_id = p_member_id AND outcome_note IS NOT NULL ORDER BY started_on LIMIT 10) q; RETURN NEXT;

  item := 'hiatus_notes'; action := 'clear';
  SELECT count(*) INTO row_count FROM public.member_hiatus_history WHERE member_id = p_member_id AND (notes IS NOT NULL OR reason IS NOT NULL);
  SELECT COALESCE(array_agg(label), ARRAY[]::text[]) INTO samples FROM (
    SELECT 'Hiatus from ' || to_char(start_date, 'DD Mon YYYY') || ' (' ||
           concat_ws(' and ', CASE WHEN notes IS NOT NULL THEN 'note' END, CASE WHEN reason IS NOT NULL THEN 'reason' END) || ')' AS label
      FROM public.member_hiatus_history
     WHERE member_id = p_member_id AND (notes IS NOT NULL OR reason IS NOT NULL) ORDER BY start_date LIMIT 10) q; RETURN NEXT;

  item := 'enrolment_notes'; action := 'clear';
  SELECT count(*) INTO row_count FROM public.member_program_enrollments WHERE member_id = p_member_id AND notes IS NOT NULL;
  SELECT COALESCE(array_agg(label), ARRAY[]::text[]) INTO samples FROM (
    SELECT 'Enrolment note, enrolled ' || to_char(created_at, 'DD Mon YYYY') AS label FROM public.member_program_enrollments
     WHERE member_id = p_member_id AND notes IS NOT NULL ORDER BY created_at LIMIT 10) q; RETURN NEXT;

  item := 'feedback_details'; action := 'clear';
  SELECT count(*) INTO row_count FROM public.feedback
   WHERE (member_id = p_member_id OR (v_user IS NOT NULL AND user_id = v_user)) AND (user_agent IS NOT NULL OR screenshot_path IS NOT NULL);
  SELECT COALESCE(array_agg(label), ARRAY[]::text[]) INTO samples FROM (
    SELECT 'Browser details on ' || feedback_type || ' feedback, ' || to_char(created_at, 'DD Mon YYYY') AS label FROM public.feedback
     WHERE (member_id = p_member_id OR (v_user IS NOT NULL AND user_id = v_user)) AND (user_agent IS NOT NULL OR screenshot_path IS NOT NULL)
     ORDER BY created_at LIMIT 10) q; RETURN NEXT;

  -- What they wrote in course quizzes (the attempts themselves are counted by the catalog's quiz_attempts line), and the Kajabi
  -- capture copies keyed by their email addresses. Counts only, never a word of it. Keep in step with remove_member_data.
  emails := ARRAY(SELECT public.member_removal_emails(p_member_id));
  comment_keys := ARRAY(SELECT l.source_key FROM public.lesson_comments l WHERE l.member_id = p_member_id AND l.source = 'kajabi');

  item := 'quiz_answers'; action := 'delete'; samples := ARRAY[]::text[];
  SELECT count(*) INTO row_count FROM public.quiz_attempt_answers qa JOIN public.quiz_attempts qt ON qt.id = qa.attempt_id WHERE qt.member_id = p_member_id; RETURN NEXT;
  item := 'quiz_answer_files'; action := 'delete';
  SELECT count(*) INTO row_count FROM public.quiz_attempt_answers qa JOIN public.quiz_attempts qt ON qt.id = qa.attempt_id
   WHERE qt.member_id = p_member_id AND qa.file_path IS NOT NULL; RETURN NEXT;
  item := 'kajabi_quiz_responses'; action := 'delete';
  SELECT count(*) INTO row_count FROM bronze.kajabi_quiz_responses WHERE email = ANY (emails); RETURN NEXT;
  item := 'kajabi_quiz_response_files'; action := 'delete';
  SELECT count(*) INTO row_count FROM bronze.kajabi_quiz_responses r, LATERAL jsonb_array_elements(r.answers) ans
   WHERE r.email = ANY (emails) AND ans #>> '{file,storage_path}' IS NOT NULL; RETURN NEXT;
  item := 'kajabi_lesson_progress'; action := 'delete';
  SELECT count(*) INTO row_count FROM bronze.kajabi_lesson_progress WHERE email = ANY (emails); RETURN NEXT;
  item := 'kajabi_product_progress'; action := 'delete';
  SELECT count(*) INTO row_count FROM bronze.kajabi_product_progress WHERE email = ANY (emails); RETURN NEXT;
  item := 'kajabi_offer_holders'; action := 'delete';
  SELECT count(*) INTO row_count FROM bronze.kajabi_offer_holders h
   WHERE h.contact_kajabi_id IN (SELECT c.kajabi_contact_id FROM bronze.kajabi_contacts c WHERE lower(btrim(c.email)) = ANY (emails)); RETURN NEXT;
  -- Comments are captured with only the name Kajabi shows. The ones the import matched to them are theirs for certain (the Hub
  -- comment names its capture row); a row that merely carries the same name could be anyone, so it is counted and kept.
  item := 'kajabi_lesson_comments'; action := 'delete';
  SELECT count(*) INTO row_count FROM bronze.kajabi_lesson_comments c
   WHERE (c.lesson_kajabi_id || '/' || c.comment_key) = ANY (comment_keys); RETURN NEXT;
  item := 'kajabi_comments_same_name'; action := 'keep';
  SELECT count(*) INTO row_count FROM bronze.kajabi_lesson_comments c
   WHERE NOT ((c.lesson_kajabi_id || '/' || c.comment_key) = ANY (comment_keys))
     AND regexp_replace(lower(btrim(c.author_name)), '\s+', ' ', 'g')
       = ANY (ARRAY[regexp_replace(lower(btrim(m.name)), '\s+', ' ', 'g'), regexp_replace(lower(btrim(COALESCE(m.display_name, m.name))), '\s+', ' ', 'g')]); RETURN NEXT;
  -- An address another member also holds is not theirs alone: its rows stay.
  item := 'shared_emails'; action := 'keep';
  SELECT count(*) INTO row_count FROM public.member_removal_emails(p_member_id, false) e WHERE NOT (e = ANY (emails)); RETURN NEXT;
  -- What is kept so a later import can't bring it back: a one-way fingerprint of each address and comment key.
  item := 'removal_fingerprints'; action := 'keep';
  row_count := cardinality(emails) + cardinality(comment_keys); RETURN NEXT;

  -- Lesson comments: their own stay as tombstones (no author, no text, so replies keep their place), the reasons of reports about
  -- them are replaced, and their mention token inside other members' comments is replaced by "@someone". Counts only.
  item := 'lesson_comments'; action := 'clear'; samples := ARRAY[]::text[];
  SELECT count(*) INTO row_count FROM public.lesson_comments WHERE member_id = p_member_id AND erased_at IS NULL; RETURN NEXT;
  item := 'lesson_comment_mentions'; action := 'clear';
  SELECT count(*) INTO row_count FROM public.lesson_comments WHERE member_id <> p_member_id AND position(p_member_id in body) > 0; RETURN NEXT;
  item := 'lesson_comment_report_reasons'; action := 'clear';
  SELECT count(*) INTO row_count FROM public.lesson_comment_reports r JOIN public.lesson_comments c ON c.id = r.comment_id WHERE c.member_id = p_member_id; RETURN NEXT;

  -- Audit log: entries about them are deleted (grouped by kind); their name and email are replaced inside the others.
  item := 'audit_entries'; action := 'delete';
  SELECT count(*) INTO row_count FROM public.audit_log
   WHERE member_id = p_member_id OR acting_as_member_id = p_member_id OR (entity_type = 'member' AND entity_id = p_member_id);
  SELECT COALESCE(array_agg(label), ARRAY[]::text[]) INTO samples FROM (
    SELECT entity_type || ' (' || count(*) || ')' AS label FROM public.audit_log
     WHERE member_id = p_member_id OR acting_as_member_id = p_member_id OR (entity_type = 'member' AND entity_id = p_member_id)
     GROUP BY entity_type ORDER BY count(*) DESC, entity_type LIMIT 10) q; RETURN NEXT;

  FOREACH nm IN ARRAY ARRAY[m.name, m.display_name, m.email] LOOP
    IF nm IS NOT NULL AND length(nm) >= 3 THEN names := names || nm; END IF;
  END LOOP;
  item := 'audit_mentions'; action := 'replace'; row_count := 0; samples := ARRAY[]::text[];
  IF cardinality(names) > 0 THEN
    -- The audit log is scanned once: each row's changes are cast to text once and the escaped names are computed once
    -- (about 0.45s for 22k rows in production, a third of the per-row version).
    WITH n AS (
      SELECT substr(to_jsonb(v)::text, 2, length(to_jsonb(v)::text) - 2) AS esc, v AS raw FROM unnest(names) AS v
    ), hits AS (
      SELECT a.entity_type FROM public.audit_log a
       CROSS JOIN LATERAL (SELECT a.changes::text AS t) c
       WHERE a.member_id IS DISTINCT FROM p_member_id AND a.acting_as_member_id IS DISTINCT FROM p_member_id
         AND NOT COALESCE(a.entity_type = 'member' AND a.entity_id = p_member_id, false)
         AND EXISTS (SELECT 1 FROM n WHERE strpos(c.t, n.esc) > 0 OR strpos(COALESCE(a.entity_label, ''), n.raw) > 0)
    ), g AS (
      SELECT entity_type, count(*) AS c FROM hits GROUP BY entity_type ORDER BY count(*) DESC, entity_type LIMIT 10
    )
    SELECT (SELECT count(*) FROM hits), COALESCE((SELECT array_agg(entity_type || ' (' || c || ')' ORDER BY c DESC, entity_type) FROM g), ARRAY[]::text[])
      INTO row_count, samples;
  END IF;
  RETURN NEXT;
END;
$function$;

CREATE OR REPLACE FUNCTION public.remove_member_data(p_member_id text, p_keep_public boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
DECLARE
  m public.members%ROWTYPE;
  h record;
  fk record;
  v_user uuid;
  n bigint;
  counts jsonb := '{}'::jsonb;
  media_paths text[] := ARRAY[]::text[];
  feedback_paths text[] := ARRAY[]::text[];
  names text[] := ARRAY[]::text[];
  emails text[];
  comment_keys text[];
  erased_ids text[];
  quiz_import_paths text[] := ARRAY[]::text[];
  nm text;
  esc text;
  todo text[];
  still text[];
  progressed boolean;
  entry text;
  t text;
  c text;
  a text;
BEGIN
  SELECT * INTO m FROM public.members WHERE id = p_member_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'no member %', p_member_id;
  END IF;
  IF m.email LIKE '%@removed.invalid' THEN
    RAISE EXCEPTION 'member % was already removed', p_member_id;
  END IF;
  v_user := m.user_id;

  -- Everything that says who they were, to replace inside other records later.
  FOREACH nm IN ARRAY ARRAY[m.name, m.display_name, m.email] LOOP
    IF nm IS NOT NULL AND length(nm) >= 3 THEN names := names || nm; END IF;
  END LOOP;

  -- The Kajabi capture copies of their course data (Bronze), keyed by their email addresses (their own and every alias, taken
  -- before the catalog pass deletes the aliases) and, for comments, by the key of each comment the import matched to them.
  -- A fingerprint of each is kept first, so a later capture can't bring it back (the triggers on those tables). An address
  -- another member also holds is left alone, never guessed. Their files in the import folder of the bucket are listed here and
  -- deleted by the caller after the commit.
  emails := ARRAY(SELECT public.member_removal_emails(p_member_id));
  comment_keys := ARRAY(SELECT l.source_key FROM public.lesson_comments l WHERE l.member_id = p_member_id AND l.source = 'kajabi');
  INSERT INTO public.removal_tombstones (kind, key_hash)
    SELECT 'email', public.removal_hash(e) FROM unnest(emails) e
    UNION SELECT 'kajabi_comment', public.removal_hash(k) FROM unnest(comment_keys) k
    ON CONFLICT DO NOTHING;
  quiz_import_paths := COALESCE((SELECT array_agg(DISTINCT ans #>> '{file,storage_path}') FROM bronze.kajabi_quiz_responses r, LATERAL jsonb_array_elements(r.answers) ans
    WHERE r.email = ANY (emails) AND ans #>> '{file,storage_path}' IS NOT NULL), ARRAY[]::text[]);
  DELETE FROM bronze.kajabi_quiz_responses WHERE email = ANY (emails);
  GET DIAGNOSTICS n = ROW_COUNT;
  counts := counts || jsonb_build_object('bronze.kajabi_quiz_responses', n);
  DELETE FROM bronze.kajabi_lesson_progress WHERE email = ANY (emails);
  GET DIAGNOSTICS n = ROW_COUNT;
  counts := counts || jsonb_build_object('bronze.kajabi_lesson_progress', n);
  DELETE FROM bronze.kajabi_product_progress WHERE email = ANY (emails);
  GET DIAGNOSTICS n = ROW_COUNT;
  counts := counts || jsonb_build_object('bronze.kajabi_product_progress', n);
  DELETE FROM bronze.kajabi_offer_holders oh
   WHERE oh.contact_kajabi_id IN (SELECT c.kajabi_contact_id FROM bronze.kajabi_contacts c WHERE lower(btrim(c.email)) = ANY (emails));
  GET DIAGNOSTICS n = ROW_COUNT;
  counts := counts || jsonb_build_object('bronze.kajabi_offer_holders', n);
  DELETE FROM bronze.kajabi_lesson_comments bc
   WHERE (bc.lesson_kajabi_id || '/' || bc.comment_key) = ANY (comment_keys);
  GET DIAGNOSTICS n = ROW_COUNT;
  counts := counts || jsonb_build_object('bronze.kajabi_lesson_comments', n);

  -- Their lesson comments become tombstones: the row stays so the replies under it keep their place, but it has no text (the
  -- column needs one line, so a neutral one) and no author (member_id stays the former-member placeholder this function makes
  -- below), and it is soft deleted without a deleted_by, which is how the thread already shows "Comment removed". erased_at
  -- marks it, so the Kajabi import and the trigger keep it that way. Not held, not an instructor reply, never edited.
  WITH erased AS (
    UPDATE public.lesson_comments
       SET body = 'This comment was removed', erased_at = now(), deleted_at = COALESCE(deleted_at, now()), deleted_by = NULL,
           edited_at = NULL, held_at = NULL, held_reason = NULL, is_staff_reply = false
     WHERE member_id = p_member_id AND erased_at IS NULL
     RETURNING id
  )
  SELECT COALESCE(array_agg(id), ARRAY[]::text[]) INTO erased_ids FROM erased;
  counts := counts || jsonb_build_object('lesson_comments.tombstoned', cardinality(erased_ids));
  -- What others reported about them is free text that can name or quote them: the reason is replaced, the report stays for staff.
  UPDATE public.lesson_comment_reports SET reason = 'Cleared when the author was removed'
   WHERE comment_id = ANY (erased_ids);
  GET DIAGNOSTICS n = ROW_COUNT;
  counts := counts || jsonb_build_object('lesson_comment_reports.reasons_cleared', n);
  -- Their mention token inside other members' comments (the id, never a name): replaced, so no id is left in anyone's text.
  UPDATE public.lesson_comments
     SET body = replace(replace(body, '@[' || p_member_id || ']', '@someone'), p_member_id, 'someone')
   WHERE member_id <> p_member_id AND position(p_member_id in body) > 0;
  GET DIAGNOSTICS n = ROW_COUNT;
  counts := counts || jsonb_build_object('lesson_comments.mentions_cleared', n);

  -- Files in storage that belong to rows about to go (the caller deletes them after the commit).
  media_paths := COALESCE((SELECT array_agg(storage_path) FROM public.media_assets
    WHERE owner_member_id = p_member_id AND storage_path IS NOT NULL
      AND NOT (p_keep_public AND id IN (SELECT cover_asset_id FROM public.member_books
        WHERE member_id = p_member_id AND deleted_at IS NULL AND cover_asset_id IS NOT NULL))), ARRAY[]::text[]);
  feedback_paths := COALESCE((SELECT array_agg(screenshot_path) FROM public.feedback
    WHERE (member_id = p_member_id OR (v_user IS NOT NULL AND user_id = v_user)) AND screenshot_path IS NOT NULL), ARRAY[]::text[]);

  -- Public work they chose to keep is signed with the byline they use, since their name is about to go.
  IF p_keep_public THEN
    UPDATE public.member_books
       SET pen_name = COALESCE(NULLIF(pen_name, ''), NULLIF(m.display_name, ''), m.name)
     WHERE member_id = p_member_id AND deleted_at IS NULL;
  END IF;

  -- Free text on the rows that stay.
  UPDATE public.mentorships SET outcome_note = NULL WHERE new_member_id = p_member_id AND outcome_note IS NOT NULL;
  UPDATE public.member_hiatus_history SET notes = NULL, reason = NULL WHERE member_id = p_member_id;
  UPDATE public.member_program_enrollments SET notes = NULL WHERE member_id = p_member_id;
  UPDATE public.feedback SET user_agent = NULL, screenshot_path = NULL, user_id = NULL
   WHERE member_id = p_member_id OR (v_user IS NOT NULL AND user_id = v_user);

  -- The catalog's choices. Deletes are retried until none is blocked by a row that points at another one that is
  -- also going (a book by its awards, a project by its books), in whatever order the catalog lists them.
  todo := ARRAY[]::text[];
  FOR h IN SELECT * FROM public.member_data_handling ORDER BY table_name, column_name LOOP
    IF h.action = 'null' THEN
      EXECUTE format('UPDATE public.%I SET %I = NULL WHERE %I = $1', h.table_name, h.column_name, h.column_name) USING p_member_id;
      GET DIAGNOSTICS n = ROW_COUNT;
      counts := counts || jsonb_build_object(h.table_name || '.' || h.column_name, n);
    ELSIF h.action IN ('delete', 'ask') THEN
      todo := todo || (h.table_name || '.' || h.column_name || '.' || h.action);
    END IF;
  END LOOP;

  LOOP
    still := ARRAY[]::text[];
    progressed := false;
    FOREACH entry IN ARRAY todo LOOP
      t := split_part(entry, '.', 1); c := split_part(entry, '.', 2); a := split_part(entry, '.', 3);
      BEGIN
        IF a = 'ask' AND p_keep_public THEN
          EXECUTE format('DELETE FROM public.%I WHERE %I = $1 AND deleted_at IS NOT NULL', t, c) USING p_member_id;
        ELSE
          EXECUTE format('DELETE FROM public.%I WHERE %I = $1', t, c) USING p_member_id;
        END IF;
        GET DIAGNOSTICS n = ROW_COUNT;
        counts := counts || jsonb_build_object(t || '.' || c, n);
        progressed := true;
      EXCEPTION WHEN foreign_key_violation THEN
        still := still || entry;
      END;
    END LOOP;
    EXIT WHEN cardinality(still) = 0;
    IF NOT progressed THEN
      RAISE EXCEPTION 'could not remove % for member %: rows still point at them', still, p_member_id;
    END IF;
    todo := still;
  END LOOP;

  -- Their sign-in side in the database.
  IF v_user IS NOT NULL THEN
    DELETE FROM public.slack_identities WHERE user_id = v_user;
    DELETE FROM public.user_feature_previews WHERE user_id = v_user;
    DELETE FROM public.access_events WHERE user_id = v_user;
    DELETE FROM public.analytics_events WHERE user_id = v_user;
    DELETE FROM public.user_profiles WHERE id = v_user;
    -- Rows others own that name this user as who made or changed them: clear it, so deleting the user isn't blocked.
    FOR fk IN
      SELECT c2.conrelid::regclass::text AS tbl, a2.attname AS col
        FROM pg_constraint c2
        JOIN pg_attribute a2 ON a2.attrelid = c2.conrelid AND a2.attnum = c2.conkey[1]
       WHERE c2.contype = 'f' AND c2.confrelid = 'auth.users'::regclass AND c2.confdeltype = 'a'
         AND NOT a2.attnotnull AND c2.connamespace = 'public'::regnamespace
    LOOP
      EXECUTE format('UPDATE %s SET %I = NULL WHERE %I = $1', fk.tbl, fk.col, fk.col) USING v_user;
    END LOOP;
    UPDATE public.audit_log SET changed_by = NULL WHERE changed_by = v_user;
  END IF;

  -- The member row becomes the placeholder.
  UPDATE public.members SET
    name = 'Former member', display_name = NULL,
    email = 'removed-' || p_member_id || '@removed.invalid',
    bio = NULL, birthday_day = NULL, birthday_month = NULL,
    facebook_url = NULL, instagram_url = NULL, twitter_url = NULL, photo_url = NULL,
    kajabi_id = NULL, stripe_customer_id = NULL, kajabi_tags = '{}', plan = NULL, raw_payload = NULL,
    staff_role = NULL, user_id = NULL, status = 'cancelled', is_trial = false
  WHERE id = p_member_id;

  -- audit_log: entries about them go; their name and email are replaced inside everyone else's.
  DELETE FROM public.audit_log
   WHERE member_id = p_member_id OR acting_as_member_id = p_member_id OR (entity_type = 'member' AND entity_id = p_member_id);
  FOREACH nm IN ARRAY names LOOP
    esc := substr(to_jsonb(nm)::text, 2, length(to_jsonb(nm)::text) - 2);
    UPDATE public.audit_log
       SET changes = replace(changes::text, esc, 'Former member')::jsonb,
           entity_label = replace(entity_label, nm, 'Former member')
     WHERE position(esc in changes::text) > 0 OR position(nm in COALESCE(entity_label, '')) > 0;
  END LOOP;

  RETURN jsonb_build_object('member_id', p_member_id, 'auth_user_id', v_user, 'media_paths', to_jsonb(media_paths), 'feedback_paths', to_jsonb(feedback_paths), 'quiz_import_paths', to_jsonb(quiz_import_paths), 'counts', counts);
END;
$function$;
