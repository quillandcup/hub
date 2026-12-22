-- The year in review is called Penned (docs/decisions/0002-year-in-review-is-called-penned.md). Its stored names
-- change from the old ones: flags `wrapped` -> `penned` and `wrapped_notifications` -> `penned_notifications`,
-- notification kind `wrapped_ready` -> `penned_ready`.
--
-- Expand step only (migrations.md): migrations run before the new code deploys, so for a few minutes the old code,
-- which reads the old names, runs against this database. Every old row stays where it is; the new names get a copy of
-- the same settings. Deleting the old rows is a second migration, after this has deployed (docs/TODO.md, "Penned:
-- remove the old Wrapped rows"). Idempotent: running it again changes nothing.

-- The flags, with the same global switch as the old ones.
INSERT INTO feature_flags (feature_key, enabled_globally)
SELECT 'penned', COALESCE((SELECT enabled_globally FROM feature_flags WHERE feature_key = 'wrapped'), false)
ON CONFLICT (feature_key) DO NOTHING;

INSERT INTO feature_flags (feature_key, enabled_globally)
SELECT 'penned_notifications', COALESCE((SELECT enabled_globally FROM feature_flags WHERE feature_key = 'wrapped_notifications'), false)
ON CONFLICT (feature_key) DO NOTHING;

-- The segments each flag is switched on for.
INSERT INTO feature_flag_segments (feature_key, segment_id, created_at)
SELECT 'penned', segment_id, created_at FROM feature_flag_segments WHERE feature_key = 'wrapped'
ON CONFLICT (feature_key, segment_id) DO NOTHING;

INSERT INTO feature_flag_segments (feature_key, segment_id, created_at)
SELECT 'penned_notifications', segment_id, created_at FROM feature_flag_segments WHERE feature_key = 'wrapped_notifications'
ON CONFLICT (feature_key, segment_id) DO NOTHING;

-- The admins' own previews.
INSERT INTO user_feature_previews (user_id, feature_key, enabled_at)
SELECT user_id, 'penned', enabled_at FROM user_feature_previews WHERE feature_key = 'wrapped'
ON CONFLICT (user_id, feature_key) DO NOTHING;

INSERT INTO user_feature_previews (user_id, feature_key, enabled_at)
SELECT user_id, 'penned_notifications', enabled_at FROM user_feature_previews WHERE feature_key = 'wrapped_notifications'
ON CONFLICT (user_id, feature_key) DO NOTHING;

-- A member's own channel choices for the message, and the record of who was sent it (so a member who was sent it is
-- not sent it again under the new name). The in-app notifications themselves are not copied: a copy would show the
-- same message twice.
INSERT INTO public.notification_preferences (member_id, kind, channel, enabled, created_at, updated_at)
SELECT member_id, 'penned_ready', channel, enabled, created_at, updated_at
FROM public.notification_preferences WHERE kind = 'wrapped_ready'
ON CONFLICT (member_id, kind, channel) DO NOTHING;

INSERT INTO public.notification_log (kind, member_id, place, dedup_key, sent_at)
SELECT 'penned_ready', member_id, place, dedup_key, sent_at
FROM public.notification_log WHERE kind = 'wrapped_ready'
ON CONFLICT (recipient, kind, dedup_key) DO NOTHING;
