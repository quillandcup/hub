-- Videos the Kajabi page import moved to Mux (docs/product/LANDING_PAGES.md, "Importing from Kajabi", "Videos").
-- Kajabi plays its videos through Wistia; the import reads a clip's public embed data and has Mux fetch one MP4 file. Mux storage and
-- encoding cost money, so a clip is made once: this table remembers, per Wistia media, the Mux asset the import made for it, and a
-- re-import (or another page that shows the same clip) reuses it instead of creating a second one.
--
-- Local data, never shown: only the playback id ends up in a page. Service role only (the import route writes it after the
-- staff permission check); no policies, nothing for anon or authenticated.
--
-- Expand only: a new table; nothing existing changes.

set lock_timeout = '5s';

CREATE TABLE public.landing_video_imports (
  id text PRIMARY KEY DEFAULT public.new_id('clip'),
  -- Wistia's public id of the media (ten lower-case letters and digits): what makes the import idempotent.
  wistia_id text NOT NULL UNIQUE CHECK (wistia_id ~ '^[a-z0-9]{10}$'),
  -- The Mux asset and its PUBLIC playback id (Mux's own ids; not ours).
  mux_asset_id text NOT NULL CHECK (btrim(mux_asset_id) <> ''),
  mux_playback_id text NOT NULL CHECK (mux_playback_id ~ '^[A-Za-z0-9]{8,100}$'),
  -- The clip's length as Wistia reports it, and Kajabi's id of the video the export named (to trace which page asked for it).
  duration_seconds numeric(10, 3) CHECK (duration_seconds IS NULL OR duration_seconds > 0),
  kajabi_video_id text,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.landing_video_imports IS
  'Local: the Mux asset the Kajabi page import made for a Wistia media (one per media, so a re-import creates no second asset). Public playback id for a landing page clip. Service role only. Tier 2: the id is never shown. [id prefix: clip_]';

ALTER TABLE public.landing_video_imports ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.landing_video_imports FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.landing_video_imports TO service_role;
