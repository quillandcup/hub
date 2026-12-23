set lock_timeout = '5s';

-- Eight feature flags were switched on for everyone on 2026-12-23 and their code gates removed the same day (penned,
-- penned_notifications, changelog_digest, mux_playback_restriction, hedgieversaries, work_queue, program_cohorts,
-- slack_admin_sign_in). Contract step: the code that read them has deployed, so nothing reads these rows any more. This removes
-- them so the admin feature flags page stops listing them as unknown keys.
DELETE FROM public.user_feature_previews
WHERE feature_key IN ('penned', 'penned_notifications', 'changelog_digest', 'mux_playback_restriction', 'hedgieversaries', 'work_queue', 'program_cohorts', 'slack_admin_sign_in');
DELETE FROM public.feature_flag_segments
WHERE feature_key IN ('penned', 'penned_notifications', 'changelog_digest', 'mux_playback_restriction', 'hedgieversaries', 'work_queue', 'program_cohorts', 'slack_admin_sign_in');
DELETE FROM public.feature_flags
WHERE feature_key IN ('penned', 'penned_notifications', 'changelog_digest', 'mux_playback_restriction', 'hedgieversaries', 'work_queue', 'program_cohorts', 'slack_admin_sign_in');
