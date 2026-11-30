-- Sponsored access: who paid for a member's access when the member did not, the way member_hiatus_history records time
-- away. One row is either a membership period (starts_on, and ends_on or open-ended) or one purchase (an event, a course or
-- a program), and says who paid: Quill & Cup ("complimentary") or another member ("gift", with the giver). Optional: what
-- it was in exchange for (a barter, such as hosting a retreat) and a note. The billing reconciliation reads it: a billing
-- day inside a sponsored period expects no payment, and a sponsored purchase expects none either.
-- docs/architecture/BILLING_RECONCILIATION.md, "Sponsored access".
--
-- How a purchase is referenced: by what the billing reconciliation already keys a purchase on (src/lib/billing-purchases.ts).
--   kajabi_purchase_id  the Kajabi purchase (bronze.kajabi_purchases.kajabi_purchase_id): stable, it is in every purchase
--                       row's key, and courses, programs and events bought in Kajabi all have one. Not a foreign key: Bronze
--                       is reloaded by the import and a purchase can be re-imported.
--   event_id            the event, for an attendee who has no purchase at all (a ticket given in the Kajabi admin, or a
--                       Stripe-only retreat): the reconciliation's attendee check is keyed by event and member.
-- A membership row has neither. A purchase row has at least one; event_id only on an event row.
--
-- giver_member_id is required by the app when sponsor = 'member', not by a CHECK: the link is ON DELETE SET NULL (a removed or
-- merged giver clears it), and a CHECK would make that delete fail (the same choice as event_attendees.ticket_giver_id).
-- 'scholarship' is reserved in the sponsor CHECK for the scholarship fund (docs/TODO.md, "Scholarship fund"); the app does
-- not offer it yet. Reserving it now saves dropping and re-adding the constraint later.
--
-- Expand only: a new table; nothing existing changes. Admin only (permissions members.sponsorship.read / .write).

set lock_timeout = '5s';

CREATE TABLE public.sponsored_access (
  id text PRIMARY KEY DEFAULT public.new_id('spon'),
  member_id text NOT NULL REFERENCES public.members(id) ON DELETE CASCADE,
  covers text NOT NULL CHECK (covers IN ('membership', 'event', 'course', 'program')),
  starts_on date,
  ends_on date,
  kajabi_purchase_id text CHECK (kajabi_purchase_id IS NULL OR btrim(kajabi_purchase_id) <> ''),
  event_id text REFERENCES public.community_events(id) ON DELETE CASCADE,
  sponsor text NOT NULL CHECK (sponsor IN ('quill_and_cup', 'member', 'scholarship')),
  giver_member_id text REFERENCES public.members(id) ON DELETE SET NULL,
  in_exchange_for text CHECK (in_exchange_for IS NULL OR char_length(in_exchange_for) <= 300),
  note text CHECK (note IS NULL OR char_length(note) <= 1000),
  created_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT sponsored_access_dates_in_order CHECK (ends_on IS NULL OR starts_on IS NULL OR ends_on >= starts_on),
  CONSTRAINT sponsored_access_membership_is_a_period CHECK (covers <> 'membership' OR (starts_on IS NOT NULL AND kajabi_purchase_id IS NULL AND event_id IS NULL)),
  CONSTRAINT sponsored_access_purchase_has_a_reference CHECK (covers = 'membership' OR kajabi_purchase_id IS NOT NULL OR event_id IS NOT NULL),
  CONSTRAINT sponsored_access_event_id_on_events CHECK (event_id IS NULL OR covers = 'event'),
  CONSTRAINT sponsored_access_giver_is_someone_else CHECK (giver_member_id IS NULL OR giver_member_id <> member_id)
);

CREATE INDEX idx_sponsored_access_member_id ON public.sponsored_access (member_id);
CREATE INDEX idx_sponsored_access_giver_member_id ON public.sponsored_access (giver_member_id) WHERE giver_member_id IS NOT NULL;
CREATE INDEX idx_sponsored_access_event_id ON public.sponsored_access (event_id) WHERE event_id IS NOT NULL;

COMMENT ON TABLE public.sponsored_access IS
  'Local: who paid for a member''s access when the member did not (complimentary: Quill & Cup; gift: another member), for a membership period or one purchase (Kajabi purchase id or event). Read by the billing reconciliation. Admin only. [id prefix: spon_]';
COMMENT ON COLUMN public.sponsored_access.ends_on IS 'Last day covered (Eastern), inclusive; null on a membership period is open-ended.';
COMMENT ON COLUMN public.sponsored_access.giver_member_id IS 'Who gave it, when sponsor = member. Required by the app, not by a CHECK (ON DELETE SET NULL).';

CREATE TRIGGER sponsored_access_updated_at BEFORE UPDATE ON public.sponsored_access
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

ALTER TABLE public.sponsored_access ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Admins can view sponsored_access" ON public.sponsored_access
  FOR SELECT TO authenticated USING ((SELECT public.is_admin()));
CREATE POLICY "Admins can insert sponsored_access" ON public.sponsored_access
  FOR INSERT TO authenticated WITH CHECK ((SELECT public.is_admin()));
CREATE POLICY "Admins can update sponsored_access" ON public.sponsored_access
  FOR UPDATE TO authenticated USING ((SELECT public.is_admin())) WITH CHECK ((SELECT public.is_admin()));
CREATE POLICY "Admins can delete sponsored_access" ON public.sponsored_access
  FOR DELETE TO authenticated USING ((SELECT public.is_admin()));

REVOKE ALL ON public.sponsored_access FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.sponsored_access TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.sponsored_access TO service_role;

-- The Activity Log: added, changed, removed. What staff typed (the note, what it was in exchange for) is logged as changed and never with its value.
CREATE TRIGGER audit_row_change AFTER INSERT OR UPDATE OR DELETE ON public.sponsored_access
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('sponsored_access', 'id', 'note,in_exchange_for');

INSERT INTO public.member_data_handling (table_name, column_name, action, why) VALUES
  ('sponsored_access', 'member_id', 'delete', 'a staff record of who paid for the member''s access, with free text that can name them'),
  ('sponsored_access', 'giver_member_id', 'null', 'who gave another member their access: the receiver keeps the row and loses the link');
