set lock_timeout = '5s';

-- Four feature flag keys have no code reading them: chat_link_cards (on for everyone from 2026-12-23; its code gates were removed
-- the same day), and three older ones that still have preview rows: hiatus_tracking and member_overrides (long gone from the code)
-- and writer_pages (the old name of writer_profiles, copied to the new key when it was renamed).
-- Contract step: the code that read chat_link_cards has deployed, and a missing flag row reads as off
-- (FeatureFlagRepository.isGloballyEnabled), which is what nothing depends on any more. This removes the rows so the admin
-- feature flags page stops listing them as unknown keys.
DELETE FROM public.user_feature_previews
WHERE feature_key IN ('chat_link_cards', 'hiatus_tracking', 'member_overrides', 'writer_pages');
DELETE FROM public.feature_flag_segments
WHERE feature_key IN ('chat_link_cards', 'hiatus_tracking', 'member_overrides', 'writer_pages');
DELETE FROM public.feature_flags
WHERE feature_key IN ('chat_link_cards', 'hiatus_tracking', 'member_overrides', 'writer_pages');
