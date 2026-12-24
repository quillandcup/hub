set lock_timeout = '5s';

-- Who can see a page (docs/product/LANDING_PAGES.md, "Who can see a page"): everyone at /p/<address>, or signed-in members only, inside the
-- member area at /<address>. It belongs to the page, not to a version: it is not part of the draft or published documents and takes effect
-- at once when changed. Expand only: the default keeps every existing page public, and the public route reads it only to refuse a
-- members-only page. The audit trigger already records a change to it (the Activity Log sentence names the new audience, never content).
ALTER TABLE public.landing_pages ADD COLUMN audience text NOT NULL DEFAULT 'public' CHECK (audience IN ('public', 'members'));
COMMENT ON COLUMN public.landing_pages.audience IS
  'public: served to anyone at /p/<address>; members: served only to signed-in members inside the member area at /<address>, and 404 at /p/<address>. Changed from the page details, at once, for the whole page (never per version).';

NOTIFY pgrst, 'reload schema';
