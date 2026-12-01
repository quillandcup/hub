set lock_timeout = '5s';

-- Contract step of naming the table sponsored_access (docs/TODO.md, "Drop the supported_access table"). The expand step
-- (20271207100000_sponsored_access_name.sql) created sponsored_access, copied every row of supported_access with its id,
-- relabelled their Activity Log rows, and mirrored any write made to supported_access while the code live before that
-- deploy still wrote it. Nothing in src/, tests/, scripts/ or the latest SQL function definitions reads or writes
-- supported_access since then, and production held the same ids in both tables before this migration (checked read-only).
--
-- No last copy here: a row deleted through the new code since the deploy is still in the stale supported_access, and
-- copying it back would bring it back. The mirror covered the only window in which supported_access was written.
--
-- Goes with the table: its policies, its audit and mirror triggers, its indexes. Also dropped: the mirror function, which
-- only served it, and its member_data_handling rows (the removal on request reads that list).

-- Any Activity Log row still on the old name (the mirror moves them; none are expected).
UPDATE public.audit_log SET entity_type = 'sponsored_access' WHERE entity_type = 'supported_access';

DELETE FROM public.member_data_handling WHERE table_name = 'supported_access';

-- Approved ban-drop-table ignore: the owner approved dropping supported_access on 2026-12-01, once the rename to sponsored_access was live and verified; nothing reads it since that PR deployed.
-- squawk-ignore ban-drop-table
DROP TABLE public.supported_access;

-- Approved ban-drop-function ignore: the owner approved dropping supported_access and what only serves it on 2026-12-01; this trigger function ran only on that table.
-- squawk-ignore ban-drop-function
DROP FUNCTION IF EXISTS public.mirror_supported_access_to_sponsored_access();

NOTIFY pgrst, 'reload schema';
