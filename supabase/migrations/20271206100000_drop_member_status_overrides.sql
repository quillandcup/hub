set lock_timeout = '5s';

-- Contract step of retiring the status overrides (docs/TODO.md, "Drop member_status_overrides"). The expand step
-- (20271205100000_retire_status_overrides.sql, PR #1911) copied the gift and special overrides into supported_access as
-- comped membership periods and moved every reader and writer off the table: supported access and memberships paid directly
-- in Stripe are the membership coverage now (src/lib/membership-coverage.ts). Nothing in src/, tests/, scripts/ or the latest
-- SQL function definitions reads or writes it; reprocess_members_atomic reads supported_access since 20271205100000.
--
-- Goes with the table: its policies, its audit trigger, its indexes. Also dropped: the one-off copy function, which only
-- served it, and the table's member_data_handling row (the removal on request reads that list). The audit label for old
-- 'member_status_override' rows (audit_entity_label) stays, so the history already logged still reads.

-- Approved ban-drop-function ignore: the owner approved dropping member_status_overrides and what only serves it on 2026-12-01; this one-off copy reads only that table and nothing calls it since PR #1911.
-- squawk-ignore ban-drop-function
DROP FUNCTION IF EXISTS public.copy_status_overrides_to_supported_access();

DELETE FROM public.member_data_handling WHERE table_name = 'member_status_overrides';

-- Approved ban-drop-table ignore: the owner approved dropping member_status_overrides on 2026-12-01; nothing reads it since PR #1911.
-- squawk-ignore ban-drop-table
DROP TABLE public.member_status_overrides;

NOTIFY pgrst, 'reload schema';
