-- The rest of the Hub-only direct message SQL (built 2026-11-02, never launched; its code was removed in #2106 and its only
-- creator, chat_find_or_create_dm, in #2112; production holds no conversation with bridge_mode = 'app_only', read-only count
-- 2026-12-23). Contract step.
--
-- 1. chat_post_message goes back to its definition before 20270421000000_chat_hub_dms.sql. That migration added exactly five
--    things for app-only conversations (a v_hub_only flag, skipping the Slack checks, refusing files, letting a reply go under
--    a message with no Slack ts, and leaving slack_sync_status and posted_via null). For a bridged conversation, the only kind
--    that exists, the function behaves the same. The not_bridged guard (mirroring off, bridge disconnected, no Slack channel) stays but no longer tests bridge_mode: that clause is redundant, since an app-only conversation has no Slack channel and is refused by the last test.
-- 2. chat_channels.dm_key and its unique index (chat_channels_dm_key_key) only served chat_find_or_create_dm: nothing else
--    reads or writes it, and no production channel has it set (0 of 1,694 DMs and group DMs, read-only count 2026-12-23).
--
-- The 'app_only' value of the bridge_mode CHECK stays: it is part of the original chat design (20261010000000_chat_mirror.sql),
-- not of Hub DMs, and a native chat may want it.

set lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.chat_post_message(p_channel_id text, p_body text, p_thread_root_id text, p_files jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_member text := (SELECT current_member_id());
  v_channel chat_channels%ROWTYPE;
  v_body TEXT := btrim(COALESCE(p_body, ''), E' \t\r\n');
  v_root chat_messages%ROWTYPE;
  v_id text;
  v_has_files BOOLEAN := p_files IS NOT NULL AND jsonb_typeof(p_files) = 'array' AND jsonb_array_length(p_files) > 0;
BEGIN
  IF v_member IS NULL THEN
    RAISE EXCEPTION 'chat_post: no_member';
  END IF;

  SELECT * INTO v_channel FROM chat_channels WHERE id = p_channel_id;
  IF NOT FOUND OR NOT chat_is_channel_member(p_channel_id) THEN
    RAISE EXCEPTION 'chat_post: not_in_channel';
  END IF;
  IF v_channel.bridge_disabled OR v_channel.bridge_status <> 'ok' OR v_channel.slack_channel_id IS NULL THEN
    RAISE EXCEPTION 'chat_post: not_bridged';
  END IF;
  IF v_channel.archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'chat_post: archived';
  END IF;

  IF p_files IS NOT NULL AND (
       jsonb_typeof(p_files) <> 'array' OR jsonb_array_length(p_files) > 10
       OR EXISTS (
         SELECT 1 FROM jsonb_array_elements(p_files) f
         WHERE jsonb_typeof(f) <> 'object' OR COALESCE(f->>'id', '') NOT LIKE 'pending-%' OR COALESCE(f->>'name', '') = ''
       )
     ) THEN
    RAISE EXCEPTION 'chat_post: bad_files';
  END IF;

  IF v_body = '' AND NOT v_has_files THEN
    RAISE EXCEPTION 'chat_post: empty';
  END IF;
  IF char_length(v_body) > 4000 THEN
    RAISE EXCEPTION 'chat_post: too_long';
  END IF;

  IF p_thread_root_id IS NOT NULL THEN
    SELECT * INTO v_root FROM chat_messages WHERE id = p_thread_root_id AND channel_id = p_channel_id;
    IF NOT FOUND OR v_root.thread_root_id IS NOT NULL OR v_root.deleted_at IS NOT NULL OR v_root.slack_ts IS NULL THEN
      RAISE EXCEPTION 'chat_post: bad_thread';
    END IF;
  END IF;

  INSERT INTO chat_messages (channel_id, author_member_id, thread_root_id, origin, created_at, slack_sync_status, posted_via, has_files)
  VALUES (p_channel_id, v_member, p_thread_root_id, 'app', now(), 'pending', 'bot', v_has_files)
  RETURNING id INTO v_id;

  INSERT INTO chat_message_contents (message_id, body, files)
  VALUES (v_id, v_body, CASE WHEN v_has_files THEN p_files END);

  IF p_thread_root_id IS NOT NULL THEN
    UPDATE chat_messages SET reply_count = reply_count + 1, last_reply_at = now() WHERE id = p_thread_root_id;
  END IF;

  RETURN v_id;
END;
$function$;

-- Approved ban-drop-column ignore: the last caller of dm_key (chat_find_or_create_dm) was dropped in #2112, which is deployed (approved by the owner on 2026-12-23).
-- squawk-ignore ban-drop-column
ALTER TABLE public.chat_channels DROP COLUMN dm_key;
