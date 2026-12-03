set lock_timeout = '5s';

-- Contract step: drop staff.role (owner, staff, contractor). It was typed in by hand, nothing in the Hub wrote it, and it
-- duplicated the login roles in user_roles. The step before (PR #1955) made members.staff_role derived from the login
-- roles (src/lib/team-roles.ts) and stopped reading the column; that code is deployed. Read-only on production, before
-- this migration: no function (staff_member_ids() reads member_id only), view or policy mentions the column, and the
-- table has 4 rows, so there is no timeout concern. The check constraint and the index on it go with the column; they
-- are dropped first so the migration says so.

DROP INDEX IF EXISTS public.idx_staff_role;

-- squawk-ignore ban-drop-constraint
ALTER TABLE public.staff DROP CONSTRAINT IF EXISTS staff_role_check;

-- squawk-ignore ban-drop-column
ALTER TABLE public.staff DROP COLUMN IF EXISTS role;
