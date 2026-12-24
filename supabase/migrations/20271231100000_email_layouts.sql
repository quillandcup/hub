-- Email layouts: an email staff saved as a starting point for the next ones (Admin -> Email, "Save as layout"). The built-in layouts
-- live in code (src/components/email-editor/layouts.ts); these are the team's own, and appear beside them in the layout picker.
-- docs/product/EMAIL_BROADCASTS.md, "Layouts".
--
-- A layout keeps the editor's document only (`content`): the words and blocks staff chose to reuse. It never holds who an email
-- was sent to, the subject, or anything per member; the Activity Log entry says that a layout was saved, renamed or deleted and
-- never what it contains.
--
-- Expand only: a new table; nothing existing changes.

set lock_timeout = '5s';

CREATE TABLE public.email_layouts (
  id text PRIMARY KEY DEFAULT public.new_id('blay'),
  name text NOT NULL CHECK (btrim(name) <> '' AND length(name) <= 80),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 200),
  -- The editor's own document (TipTap JSON), the same shape as email_broadcasts.content.
  content jsonb NOT NULL CHECK (jsonb_typeof(content) = 'object' AND pg_column_size(content) <= 500000),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.email_layouts IS
  'Local: an email layout staff saved to start new marketing emails from (the editor document only; no subject, audience or member data). Tier 2: the id is never shown. [id prefix: blay_]';

ALTER TABLE public.email_layouts ENABLE ROW LEVEL SECURITY;

-- Row-level security follows the email.send permission, like email_broadcasts: the admin, the assistant and the conversion specialist.
CREATE POLICY "Email staff read email_layouts" ON public.email_layouts
  FOR SELECT TO authenticated USING ((SELECT public.is_admin()) OR (SELECT public.is_assistant()) OR (SELECT public.is_conversion_specialist()));
CREATE POLICY "Email staff add email_layouts" ON public.email_layouts
  FOR INSERT TO authenticated WITH CHECK ((SELECT public.is_admin()) OR (SELECT public.is_assistant()) OR (SELECT public.is_conversion_specialist()));
CREATE POLICY "Email staff update email_layouts" ON public.email_layouts
  FOR UPDATE TO authenticated
  USING ((SELECT public.is_admin()) OR (SELECT public.is_assistant()) OR (SELECT public.is_conversion_specialist()))
  WITH CHECK ((SELECT public.is_admin()) OR (SELECT public.is_assistant()) OR (SELECT public.is_conversion_specialist()));
-- Unlike a broadcast (the record of what was sent), a layout is a template: staff may delete one they no longer want.
CREATE POLICY "Email staff delete email_layouts" ON public.email_layouts
  FOR DELETE TO authenticated USING ((SELECT public.is_admin()) OR (SELECT public.is_assistant()) OR (SELECT public.is_conversion_specialist()));

REVOKE ALL ON public.email_layouts FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.email_layouts TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.email_layouts TO service_role;

-- The Activity Log: one entry for a layout saved, renamed or changed, and one for a layout deleted, as the person who did it.
-- What staff wrote (the document and the description) is redacted: the entry names the layout and never says what is in it.
CREATE TRIGGER audit_row_change AFTER INSERT OR UPDATE OR DELETE ON public.email_layouts
  FOR EACH ROW WHEN (auth.uid() IS NOT NULL)
  EXECUTE FUNCTION public.audit_row_change('email_layout', 'id', 'content,description');
