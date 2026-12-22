-- Email broadcasts: one marketing email staff write in the editor and send to a list of members (the first is the win-back
-- email to former members). docs/product/EMAIL_BROADCASTS.md. The saved row is the draft and the history of the send:
-- the editor's document (`content`) and the email rendered from it (`html`, `text`) are what is sent, with each recipient's
-- own unsubscribe footer added at send time. Who got it is not kept here: every send is claimed in `notification_log`
-- (kind 'marketing', dedup key 'broadcast:<id>'), which is what makes a re-run send nothing twice.
--
-- Expand only: a new table; nothing existing changes.

set lock_timeout = '5s';

CREATE TABLE public.email_broadcasts (
  id text PRIMARY KEY DEFAULT public.new_id('bcast'),
  subject text NOT NULL CHECK (btrim(subject) <> '' AND length(subject) <= 200),
  preheader text NOT NULL DEFAULT '' CHECK (length(preheader) <= 300),
  -- The editor's own document (TipTap JSON), so the draft can be opened and edited again.
  content jsonb NOT NULL,
  -- What the editor rendered it to for email (unformatted HTML and plain text), saved with the content.
  html text NOT NULL CHECK (length(html) <= 1000000),
  text text NOT NULL CHECK (length(text) <= 200000),
  -- Real sends so far: how many emails went out over all runs, and the last run.
  sent_count integer NOT NULL DEFAULT 0 CHECK (sent_count >= 0),
  last_sent_at timestamptz,
  last_sent_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.email_broadcasts IS
  'Local: a marketing email staff wrote (editor document plus the rendered html and text), its send count and last run. Who received it is in notification_log (kind marketing, dedup key broadcast:<id>). Tier 2: the id is never shown. [id prefix: bcast_]';

ALTER TABLE public.email_broadcasts ENABLE ROW LEVEL SECURITY;

-- Row-level security follows the email.send permission: the admin, the assistant and the conversion specialist, each by its own helper.
CREATE POLICY "Email staff read email_broadcasts" ON public.email_broadcasts
  FOR SELECT TO authenticated USING ((SELECT public.is_admin()) OR (SELECT public.is_assistant()) OR (SELECT public.is_conversion_specialist()));
CREATE POLICY "Email staff add email_broadcasts" ON public.email_broadcasts
  FOR INSERT TO authenticated WITH CHECK ((SELECT public.is_admin()) OR (SELECT public.is_assistant()) OR (SELECT public.is_conversion_specialist()));
CREATE POLICY "Email staff update email_broadcasts" ON public.email_broadcasts
  FOR UPDATE TO authenticated
  USING ((SELECT public.is_admin()) OR (SELECT public.is_assistant()) OR (SELECT public.is_conversion_specialist()))
  WITH CHECK ((SELECT public.is_admin()) OR (SELECT public.is_assistant()) OR (SELECT public.is_conversion_specialist()));

-- No DELETE for anyone: a broadcast that went out stays as the record of what was sent.
REVOKE ALL ON public.email_broadcasts FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON public.email_broadcasts TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.email_broadcasts TO service_role;

-- The Activity Log: one entry for a draft saved or edited and one for each real send run (sent_count and last_sent_at change).
-- What staff wrote (subject, preheader, document, html, text) is redacted: the entry says that it changed, never what it says.
CREATE TRIGGER audit_row_change AFTER INSERT OR UPDATE ON public.email_broadcasts
  FOR EACH ROW WHEN (auth.uid() IS NOT NULL)
  EXECUTE FUNCTION public.audit_row_change('email_broadcast', 'id', 'subject,preheader,content,html,text');

-- The pictures staff put in a broadcast. Public on purpose: a mail app fetches them from the web with no sign-in, so a private bucket would
-- show every reader a broken image. Only JPEG, PNG and GIF (Outlook for Windows cannot show WebP or AVIF); each is stored at
-- <sha256>.<ext>, so a URL never changes under an email already sent. Uploads go through /api/admin/email/images (service role),
-- which needs email.send; nothing here lets a signed-in user write to the bucket directly.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('broadcast-images', 'broadcast-images', true, 5242880, ARRAY['image/jpeg', 'image/png', 'image/gif'])
ON CONFLICT (id) DO NOTHING;
