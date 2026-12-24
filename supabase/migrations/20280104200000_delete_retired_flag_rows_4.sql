set lock_timeout = '5s';

-- Two feature flags were switched on for everyone on 2026-12-23 and their code gates removed in the same change
-- (lesson_comments, lesson_comment_notifications). Contract step: nothing in the code reads these rows any more. This removes
-- them so the admin feature flags page stops listing them as unknown keys.
DELETE FROM public.user_feature_previews
WHERE feature_key IN ('lesson_comments', 'lesson_comment_notifications');
DELETE FROM public.feature_flag_segments
WHERE feature_key IN ('lesson_comments', 'lesson_comment_notifications');
DELETE FROM public.feature_flags
WHERE feature_key IN ('lesson_comments', 'lesson_comment_notifications');
