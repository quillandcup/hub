set lock_timeout = '5s';

-- A level for each award a member records: private (only the member), community (signed-in members) or public (the author
-- says it may be published), the same three levels and the same default as a book (20271122000000_member_books_visibility.sql).
--
-- EXPAND only. Every award that exists today was readable by every signed-in member, so it becomes community: nothing is
-- published retroactively. The column is added with the default 'community', which fills the existing rows (a constant default is
-- not a table rewrite), and the default is then moved to 'public' for rows written from now on. The code live during the deploy,
-- which never names the column, therefore keeps inserting public awards, as it would for a book.
--
-- Who reads what changes with it: the "view member_awards" policy shows other members only live awards that are not private (the
-- owner and staff keep "Members manage their own member_awards", which covers every row). A visitor who is not signed in reads
-- nothing through the table, as before; the public pages that will show public awards read through their own functions.
ALTER TABLE public.member_awards ADD COLUMN IF NOT EXISTS visibility text NOT NULL DEFAULT 'community';
ALTER TABLE public.member_awards ALTER COLUMN visibility SET DEFAULT 'public';

DO $do$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'member_awards_visibility_check' AND conrelid = 'public.member_awards'::regclass) THEN
    ALTER TABLE public.member_awards
      ADD CONSTRAINT member_awards_visibility_check CHECK (visibility IN ('private', 'community', 'public')) NOT VALID;
  END IF;
END
$do$;
ALTER TABLE public.member_awards VALIDATE CONSTRAINT member_awards_visibility_check;

COMMENT ON COLUMN public.member_awards.visibility IS
  'Who can see the award: private (only the member and staff), community (signed-in members) or public (the member says it may be published). New awards start public, like books; awards recorded before this column existed started community.';

DROP POLICY "Authenticated users can view member_awards" ON public.member_awards;
CREATE POLICY "Authenticated users can view member_awards" ON public.member_awards
  FOR SELECT USING (auth.role() = 'authenticated' AND deleted_at IS NULL AND visibility <> 'private');
