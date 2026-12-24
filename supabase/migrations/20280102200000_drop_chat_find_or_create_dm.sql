-- Hub-only direct messages were built on 2026-11-02 and never launched (the Slack DM bridge went on for everyone first, so the
-- profile Message button always opens the member's Slack DM). chat_find_or_create_dm was the only thing that created one; the
-- last caller was removed in #2106 (deployed), and production holds no conversation with bridge_mode = 'app_only'. Contract step.

set lock_timeout = '5s';

-- Approved ban-drop-function ignore: the last caller was removed in #2106, which is deployed (approved by the owner on 2026-12-23).
-- squawk-ignore ban-drop-function
DROP FUNCTION IF EXISTS public.chat_find_or_create_dm(text);
