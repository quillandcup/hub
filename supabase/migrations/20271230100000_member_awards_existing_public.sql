-- The awards recorded before the visibility column existed started at community, so none was published without a choice
-- (20271230000000_member_awards_visibility.sql). The owner has decided they become public, like a new award and like books.
-- Only rows from before the column existed (created before 2026-12-22) that nobody has changed since: a level a member picked
-- afterwards is left alone.
UPDATE member_awards
SET visibility = 'public'
WHERE visibility = 'community'
  AND created_at < '2026-12-22T00:00:00Z';
