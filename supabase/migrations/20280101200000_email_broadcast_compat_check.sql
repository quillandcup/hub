-- Email broadcasts: the compatibility check saved with the draft, and the real-inbox checklist staff tick.
-- docs/product/EMAIL_BROADCASTS.md, "Compatibility check".
--
-- `compat_check` is the last result of the check (issues with severity and the mail apps affected, the hash of what was checked, the
-- data version, when) so the compose screen shows it on reload and a send re-runs the check only when the hash no longer matches.
-- `compat_checklist` is the list of apps someone opened a test in: who ticked, when. Both are plain JSON read by the app; neither is
-- member data.
--
-- Expand only: two nullable or defaulted columns; nothing existing changes.

set lock_timeout = '5s';

ALTER TABLE public.email_broadcasts
  ADD COLUMN compat_check jsonb,
  ADD COLUMN compat_checklist jsonb NOT NULL DEFAULT '[]'::jsonb;

COMMENT ON COLUMN public.email_broadcasts.compat_check IS
  'Local: the compatibility check of the written email as of its last save or send (issues, hash of what was checked, data version, checked_at). Null until first saved.';
COMMENT ON COLUMN public.email_broadcasts.compat_checklist IS
  'Local: the real-inbox checklist: an array of {id, by, at} for each mail app a test was opened in.';

-- The Activity Log entry for a change says that it changed, never what: the check holds short excerpts of the email, so it is redacted too.
DROP TRIGGER audit_row_change ON public.email_broadcasts;
CREATE TRIGGER audit_row_change AFTER INSERT OR UPDATE ON public.email_broadcasts
  FOR EACH ROW WHEN (auth.uid() IS NOT NULL)
  EXECUTE FUNCTION public.audit_row_change('email_broadcast', 'id', 'subject,preheader,content,html,text,compat_check');
