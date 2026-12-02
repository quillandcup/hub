-- import_quiz_attempt() never drops an answer. Until now a second answer for a question the attempt already had was skipped by
-- ON CONFLICT DO NOTHING, silently: one real attempt lost an answer that way (two answers matched one question). The function now
-- keeps the first and appends the later one to the attempt's unlinked answers (the answer's own `fallback` wording when the caller
-- sent one, else what it has), so answers stored + unlinked always equals the answers given. The application already splits such
-- answers before calling (`claimAnswers` in src/lib/data/quizzes.ts); this is the backstop for any other caller.
-- Same signature, expand only (CREATE OR REPLACE).

set lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.import_quiz_attempt(p_attempt jsonb)
  RETURNS text
  LANGUAGE plpgsql
  SECURITY INVOKER
  SET search_path = public
AS $$
DECLARE
  v_id text;
  v_answer jsonb;
  v_rows integer;
  v_moved jsonb := '[]'::jsonb;
BEGIN
  INSERT INTO quiz_attempts (quiz_id, member_id, question_count, correct_count, score_percent, passed, submitted_at, imported_from, source_key, unlinked_answers)
  VALUES (
    p_attempt ->> 'quiz_id', p_attempt ->> 'member_id', 0, 0, 0, true,
    coalesce((p_attempt ->> 'submitted_at')::timestamptz, now()), 'kajabi', p_attempt ->> 'source_key',
    CASE WHEN jsonb_typeof(p_attempt -> 'unlinked') = 'array' AND jsonb_array_length(p_attempt -> 'unlinked') > 0 THEN p_attempt -> 'unlinked' END
  )
  ON CONFLICT (quiz_id, source_key) DO NOTHING
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    RETURN 'exists';
  END IF;

  FOR v_answer IN SELECT * FROM jsonb_array_elements(coalesce(p_attempt -> 'answers', '[]'::jsonb)) LOOP
    INSERT INTO quiz_attempt_answers (attempt_id, question_id, selected_option_ids, is_correct, answer_text, prompt_snapshot, file_path, file_name, file_bytes)
    VALUES (
      v_id,
      v_answer ->> 'question_id',
      coalesce(ARRAY(SELECT jsonb_array_elements_text(coalesce(v_answer -> 'selected_option_ids', '[]'::jsonb))), '{}'),
      NULL,
      v_answer ->> 'answer_text',
      v_answer ->> 'prompt_snapshot',
      v_answer ->> 'file_path',
      v_answer ->> 'file_name',
      (v_answer ->> 'file_bytes')::integer
    )
    ON CONFLICT (attempt_id, question_id) DO NOTHING;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    IF v_rows = 0 THEN
      -- The question already has an answer in this attempt: keep this one with its own wording instead of dropping it.
      v_moved := v_moved || jsonb_build_array(
        CASE WHEN jsonb_typeof(v_answer -> 'fallback') = 'object' THEN v_answer -> 'fallback'
        ELSE jsonb_build_object(
          'position', 0,
          'prompt', v_answer -> 'prompt_snapshot',
          'kind', NULL,
          'text', v_answer -> 'answer_text',
          'labels', '[]'::jsonb,
          'file', CASE WHEN v_answer ->> 'file_path' IS NULL THEN NULL
                  ELSE jsonb_build_object('path', v_answer ->> 'file_path', 'name', v_answer ->> 'file_name', 'bytes', coalesce((v_answer ->> 'file_bytes')::integer, 0)) END
        ) END
      );
    END IF;
  END LOOP;

  IF jsonb_array_length(v_moved) > 0 THEN
    UPDATE quiz_attempts
      SET unlinked_answers = coalesce(unlinked_answers, '[]'::jsonb) || v_moved
      WHERE id = v_id;
  END IF;
  RETURN 'inserted';
END $$;

NOTIFY pgrst, 'reload schema';
