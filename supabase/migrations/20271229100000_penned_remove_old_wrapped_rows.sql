-- The year in review was renamed from Wrapped to Penned (docs/decisions/0002-year-in-review-is-called-penned.md).
-- The previous migration copied the settings under the new names while the old code was still live; the new code has been
-- deployed since, and reads only the new names, so the old rows are dead. This is the contract step (migrations.md).
-- The audit log and usage events keep the old name as history.

DELETE FROM feature_flag_segments WHERE feature_key IN ('wrapped', 'wrapped_notifications');
DELETE FROM user_feature_previews WHERE feature_key IN ('wrapped', 'wrapped_notifications');
DELETE FROM feature_flags WHERE feature_key IN ('wrapped', 'wrapped_notifications');
DELETE FROM public.notification_preferences WHERE kind = 'wrapped_ready';
DELETE FROM public.notification_log WHERE kind = 'wrapped_ready';
DELETE FROM public.in_app_notifications WHERE kind = 'wrapped_ready';
