-- Identical course videos share one Mux asset (docs/product/COURSES.md, step D).
-- Kajabi can hold the same bytes under several media ids (a course duplicated inside Kajabi), and `videos` keys a row by media id
-- with a unique Mux asset, so each new media id was uploaded again. A `video_aliases` row says "this media id is the same
-- recording as that video": step C links the lessons that use the media id to the canonical video, and step D creates no asset
-- for it. Expand only: one new table; `videos` and every lesson link stay as they are.

set lock_timeout = '5s';

CREATE TABLE public.video_aliases (
  id TEXT PRIMARY KEY DEFAULT public.new_id('vali'),
  source_kind TEXT NOT NULL CHECK (source_kind IN ('kajabi', 'upload')),
  -- The media id that has no video of its own.
  source_key TEXT NOT NULL,
  video_id UUID NOT NULL REFERENCES public.videos(id) ON DELETE CASCADE,
  -- The hash that proved the two sources identical.
  source_sha256 TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (source_kind, source_key)
);
CREATE INDEX video_aliases_video_idx ON public.video_aliases (video_id);

COMMENT ON TABLE public.video_aliases IS
  'Local layer: a source media id that is the same recording as an existing video, so it shares that video''s Mux asset instead of being uploaded again. Service role writes; admins read. [id prefix: vali_]';

ALTER TABLE public.video_aliases ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.video_aliases FROM anon, authenticated;
GRANT SELECT ON public.video_aliases TO authenticated;
GRANT ALL ON public.video_aliases TO service_role;
CREATE POLICY "Admins read video_aliases" ON public.video_aliases
  FOR SELECT TO authenticated
  USING ((SELECT public.is_admin()));
