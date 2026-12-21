-- A second source for the Kajabi lesson comments capture: Kajabi's admin comments list (docs/product/COURSES.md,
-- "Lesson comments"). Expand only: two nullable columns, nothing is removed or changed for the member-page capture.
-- RLS, grants and the admin-read policy of the table are unchanged (they are per table, not per column).

set lock_timeout = '5s';

ALTER TABLE bronze.kajabi_lesson_comments
  -- Kajabi's contact id of the author, when the capture saw one (the admin list links the author's contact). Null for rows
  -- from the member page, which shows only a name, and for a comment whose author has no contact link.
  ADD COLUMN IF NOT EXISTS author_contact_kajabi_id TEXT,
  -- Which capture wrote the row: 'member_page' or 'admin_list'. Null for rows written before this column existed (member page).
  ADD COLUMN IF NOT EXISTS captured_from TEXT;

ALTER TABLE bronze.kajabi_lesson_comments
  ADD CONSTRAINT kajabi_lesson_comments_captured_from_check CHECK (captured_from IS NULL OR captured_from IN ('member_page', 'admin_list')) NOT VALID;

COMMENT ON COLUMN bronze.kajabi_lesson_comments.author_contact_kajabi_id IS
  'Kajabi contact id of the author (admin list capture only); the Hub import matches the member by it before falling back to the name.';
COMMENT ON COLUMN bronze.kajabi_lesson_comments.captured_from IS
  'member_page or admin_list: which capture wrote the row. Null on rows from before the column existed (member page).';
