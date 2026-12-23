set lock_timeout = '5s';

-- Contract step: chat_channels.bridge_mode is 'bridged' only. 'app_only' belonged to the Hub-only direct messages that were never
-- launched; all their code and SQL are gone (#2106, #2112, #2116), and production holds no conversation with
-- bridge_mode = 'app_only' (read-only count 2026-12-23: 1,740 bridged, 0 app_only). A native chat design that needs it again can add
-- it back then.
--
-- The new CHECK is added NOT VALID and validated afterwards (validation takes only a SHARE UPDATE EXCLUSIVE lock, so writes go on),
-- then the old one, chat_channels_bridge_mode_check (the name Postgres gave the inline CHECK in 20261010000000_chat_mirror.sql), goes.
ALTER TABLE public.chat_channels
  ADD CONSTRAINT chat_channels_bridge_mode_bridged CHECK (bridge_mode = 'bridged') NOT VALID;
ALTER TABLE public.chat_channels VALIDATE CONSTRAINT chat_channels_bridge_mode_bridged;
-- Approved ban-drop-constraint ignore: the last write of 'app_only' is gone (#2106, #2112, #2116, deployed); the new CHECK above replaces it.
-- squawk-ignore ban-drop-constraint
ALTER TABLE public.chat_channels DROP CONSTRAINT chat_channels_bridge_mode_check;
