-- Six feature flags are retired and nothing in the code reads them any more: prickle_reminders, checkin_dropins,
-- chat_link_previews, chat_videos and slack_dm_bridge (on for everyone for five weeks or more; their code gates were removed
-- on 2026-12-22) and chat_dms (it gated nothing once the Slack DM bridge was on; its key was removed on 2026-12-23).
-- Contract step: the code that read these keys has deployed, and a missing flag row reads as off
-- (FeatureFlagRepository.isGloballyEnabled), which is what nothing depends on any more. This removes the rows so the admin
-- feature flags page stops listing them as unknown keys.
-- Production on 2026-12-23 (read-only count): 6 rows in feature_flags, 14 in feature_flag_segments, 6 in user_feature_previews.
DELETE FROM public.user_feature_previews
WHERE feature_key IN ('prickle_reminders', 'checkin_dropins', 'chat_link_previews', 'chat_videos', 'slack_dm_bridge', 'chat_dms');
DELETE FROM public.feature_flag_segments
WHERE feature_key IN ('prickle_reminders', 'checkin_dropins', 'chat_link_previews', 'chat_videos', 'slack_dm_bridge', 'chat_dms');
DELETE FROM public.feature_flags
WHERE feature_key IN ('prickle_reminders', 'checkin_dropins', 'chat_link_previews', 'chat_videos', 'slack_dm_bridge', 'chat_dms');
