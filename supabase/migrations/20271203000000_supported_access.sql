-- Supported access: who paid for a member's access when the member did not, under the names Quill & Cup uses. It replaces
-- sponsored_access (20271201200001, 20271202000000), whose name and values were never theirs: the table is supported_access,
-- and who paid is `kind`:
--   comped       Quill & Cup paid
--   gifted       another member paid (giver_member_id names them)
--   scholarship  the scholarship fund (reserved: docs/TODO.md, "Scholarship fund"; the app does not offer it yet)
-- Everything else is as before. One row is either a membership period (starts_on, and ends_on or open-ended) or one purchase
-- (an event, a course or a program), with optionally what it was in exchange for (a barter) and a note. The billing
-- reconciliation reads it: a billing day inside a supported period expects no payment, and a supported purchase expects none
-- either. docs/architecture/BILLING_RECONCILIATION.md, "Supported access".
--
-- How a purchase is referenced: by what the billing reconciliation already keys a purchase on (src/lib/billing-purchases.ts).
--   kajabi_purchase_id  the Kajabi purchase (bronze.kajabi_purchases.kajabi_purchase_id): stable, and courses, programs and
--                       events bought in Kajabi all have one. Not a foreign key: Bronze is reloaded by the import.
--   event_id            the event, for an attendee who has no purchase at all (a ticket given in the Kajabi admin, or a
--                       Stripe-only retreat).
-- A membership row has neither. A purchase row has at least one; event_id only on an event row.
--
-- giver_member_id is required by the app when kind = 'gifted', not by a CHECK: the link is ON DELETE SET NULL (a removed or
-- merged giver clears it), and a CHECK would make that delete fail (the same choice as event_attendees.ticket_giver_id).
--
-- Expand only: a new table beside the old one, which stays until the code live in production no longer reads it (migrations
-- run before the deploy). The old table is empty in production; the contract migration that drops it is docs/TODO.md,
-- "Drop the old sponsored_access table". Any row the old code wrote in between is copied here first, with its kind renamed.
-- Admin and assistant only (permissions members.supported_access.read / .write).

set lock_timeout = '5s';

CREATE TABLE public.supported_access (
  id text PRIMARY KEY DEFAULT public.new_id('supa'),
  member_id text NOT NULL REFERENCES public.members(id) ON DELETE CASCADE,
  covers text NOT NULL CHECK (covers IN ('membership', 'event', 'course', 'program')),
  starts_on date,
  ends_on date,
  kajabi_purchase_id text CHECK (kajabi_purchase_id IS NULL OR btrim(kajabi_purchase_id) <> ''),
  event_id text REFERENCES public.community_events(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('comped', 'gifted', 'scholarship')),
  giver_member_id text REFERENCES public.members(id) ON DELETE SET NULL,
  in_exchange_for text CHECK (in_exchange_for IS NULL OR char_length(in_exchange_for) <= 300),
  note text CHECK (note IS NULL OR char_length(note) <= 1000),
  created_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT supported_access_dates_in_order CHECK (ends_on IS NULL OR starts_on IS NULL OR ends_on >= starts_on),
  CONSTRAINT supported_access_membership_is_a_period CHECK (covers <> 'membership' OR (starts_on IS NOT NULL AND kajabi_purchase_id IS NULL AND event_id IS NULL)),
  CONSTRAINT supported_access_purchase_has_a_reference CHECK (covers = 'membership' OR kajabi_purchase_id IS NOT NULL OR event_id IS NOT NULL),
  CONSTRAINT supported_access_event_id_on_events CHECK (event_id IS NULL OR covers = 'event'),
  CONSTRAINT supported_access_giver_is_someone_else CHECK (giver_member_id IS NULL OR giver_member_id <> member_id)
);

CREATE INDEX idx_supported_access_member_id ON public.supported_access (member_id);
CREATE INDEX idx_supported_access_giver_member_id ON public.supported_access (giver_member_id) WHERE giver_member_id IS NOT NULL;
CREATE INDEX idx_supported_access_event_id ON public.supported_access (event_id) WHERE event_id IS NOT NULL;

COMMENT ON TABLE public.supported_access IS
  'Local: who paid for a member''s access when the member did not (comped: Quill & Cup; gifted: another member; scholarship: reserved), for a membership period or one purchase (Kajabi purchase id or event). Read by the billing reconciliation. Admin and assistant only. [id prefix: supa_]';
COMMENT ON COLUMN public.supported_access.kind IS 'Who paid: comped (Quill & Cup), gifted (another member, giver_member_id), scholarship (the scholarship fund; reserved, not offered yet).';
COMMENT ON COLUMN public.supported_access.ends_on IS 'Last day covered (Eastern), inclusive; null on a membership period is open-ended.';
COMMENT ON COLUMN public.supported_access.giver_member_id IS 'Who gave it, when kind = gifted. Required by the app, not by a CHECK (ON DELETE SET NULL).';

CREATE TRIGGER supported_access_updated_at BEFORE UPDATE ON public.supported_access
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- Row-level security follows the permissions: the admin, and the assistant through is_assistant() (20271202000000), never a widened is_admin().
ALTER TABLE public.supported_access ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Admins can view supported_access" ON public.supported_access
  FOR SELECT TO authenticated USING ((SELECT public.is_admin()));
CREATE POLICY "Admins can insert supported_access" ON public.supported_access
  FOR INSERT TO authenticated WITH CHECK ((SELECT public.is_admin()));
CREATE POLICY "Admins can update supported_access" ON public.supported_access
  FOR UPDATE TO authenticated USING ((SELECT public.is_admin())) WITH CHECK ((SELECT public.is_admin()));
CREATE POLICY "Admins can delete supported_access" ON public.supported_access
  FOR DELETE TO authenticated USING ((SELECT public.is_admin()));
CREATE POLICY "Assistants can view supported_access" ON public.supported_access
  FOR SELECT TO authenticated USING ((SELECT public.is_assistant()));
CREATE POLICY "Assistants can insert supported_access" ON public.supported_access
  FOR INSERT TO authenticated WITH CHECK ((SELECT public.is_assistant()));
CREATE POLICY "Assistants can update supported_access" ON public.supported_access
  FOR UPDATE TO authenticated USING ((SELECT public.is_assistant())) WITH CHECK ((SELECT public.is_assistant()));
CREATE POLICY "Assistants can delete supported_access" ON public.supported_access
  FOR DELETE TO authenticated USING ((SELECT public.is_assistant()));

REVOKE ALL ON public.supported_access FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.supported_access TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.supported_access TO service_role;

-- The Activity Log: added, changed, removed. What staff typed (the note, what it was in exchange for) is logged as changed and never with its value.
CREATE TRIGGER audit_row_change AFTER INSERT OR UPDATE OR DELETE ON public.supported_access
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('supported_access', 'id', 'note,in_exchange_for');

INSERT INTO public.member_data_handling (table_name, column_name, action, why) VALUES
  ('supported_access', 'member_id', 'delete', 'a staff record of who paid for the member''s access, with free text that can name them'),
  ('supported_access', 'giver_member_id', 'null', 'who gave another member their access: the receiver keeps the row and loses the link');

-- Whatever the old table holds (nothing in production when this was written), under the new kinds.
INSERT INTO public.supported_access (member_id, covers, starts_on, ends_on, kajabi_purchase_id, event_id, kind, giver_member_id, in_exchange_for, note, created_by, created_at, updated_at)
SELECT member_id, covers, starts_on, ends_on, kajabi_purchase_id, event_id,
  CASE sponsor WHEN 'quill_and_cup' THEN 'comped' WHEN 'member' THEN 'gifted' ELSE 'scholarship' END,
  giver_member_id, in_exchange_for, note, created_by, created_at, updated_at
FROM public.sponsored_access;
