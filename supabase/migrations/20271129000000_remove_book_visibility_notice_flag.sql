-- The one-time heads-up that a member's published books are on the public Hedgie Bookshelf was never sent and is not needed
-- (the old list was already public). Its code is gone, so nothing reads the flag; this removes the flag's rows.
-- Contract step of 20271122000000_member_books_visibility.sql, which inserted the flag (off). Safe in one step with the code
-- removal: a missing flag row reads as off (FeatureFlagRepository.isGloballyEnabled), and the only reader was the admin-run,
-- unscheduled route that is deleted in the same change.
DELETE FROM public.user_feature_previews WHERE feature_key = 'book_visibility_notice';
DELETE FROM public.feature_flag_segments WHERE feature_key = 'book_visibility_notice';
DELETE FROM public.feature_flags WHERE feature_key = 'book_visibility_notice';
