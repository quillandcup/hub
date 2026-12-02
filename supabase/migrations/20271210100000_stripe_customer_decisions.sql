-- Staff decisions about a Stripe customer that the matcher could not place (/admin/hygiene/unmatched-stripe): the customer
-- belongs to this member (kind 'member'), or is not a member at all (kind 'not_member': a test purchase, a customer deleted in
-- Stripe with no activity, a one-off buyer who never joined). One row per Stripe customer id.
--
-- Why a table of its own: a customer deleted in Stripe has no email, so it cannot be mapped by an email alias, and
-- members.stripe_customer_id is rewritten on every members run and holds one customer per member while a member can pay under
-- several. The shared matcher (src/lib/stripe-customer-owners.ts) reads this table first: a 'member' row is the owner, a
-- 'not_member' row takes the customer off the unmatched list. docs/architecture/REVENUE_INSIGHT.md, "Unmatched Stripe customers".
--
-- Undo deletes the row (the audit trigger records who decided and who undid it). The customer id is an external id, never ours:
-- not Bronze-keyed, so a re-import of stripe_customers leaves the decision alone.
-- Expand only: a new table; nothing existing changes. Admin and assistant (permission data.hygiene.manage).

set lock_timeout = '5s';

CREATE TABLE public.stripe_customer_decisions (
  id text PRIMARY KEY DEFAULT public.new_id('scdc'),
  stripe_customer_id text NOT NULL CONSTRAINT stripe_customer_decisions_one_per_customer UNIQUE CHECK (btrim(stripe_customer_id) <> ''),
  kind text NOT NULL CHECK (kind IN ('member', 'not_member')),
  member_id text REFERENCES public.members(id) ON DELETE CASCADE,
  reason text CHECK (reason IS NULL OR reason IN ('test', 'deleted_no_activity', 'one_off_buyer', 'other')),
  note text CHECK (note IS NULL OR char_length(note) <= 500),
  decided_by uuid REFERENCES auth.users(id),
  decided_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT stripe_customer_decisions_member_has_a_member CHECK (kind <> 'member' OR (member_id IS NOT NULL AND reason IS NULL)),
  CONSTRAINT stripe_customer_decisions_not_member_has_a_reason CHECK (kind <> 'not_member' OR (member_id IS NULL AND reason IS NOT NULL)),
  CONSTRAINT stripe_customer_decisions_other_needs_note CHECK (reason IS DISTINCT FROM 'other' OR (note IS NOT NULL AND btrim(note) <> ''))
);

CREATE INDEX idx_stripe_customer_decisions_member_id ON public.stripe_customer_decisions (member_id) WHERE member_id IS NOT NULL;

COMMENT ON TABLE public.stripe_customer_decisions IS
  'Local: what staff decided about a Stripe customer no member matched: it belongs to a member, or it is not a member (test, deleted with no activity, one-off buyer, other). Read first by the Stripe customer matcher. Admin and assistant. [id prefix: scdc_]';
COMMENT ON COLUMN public.stripe_customer_decisions.stripe_customer_id IS 'The Stripe customer id (external, not ours). Unique: one decision per customer, undone by deleting the row.';
COMMENT ON COLUMN public.stripe_customer_decisions.member_id IS 'The owner, when kind = member; null when kind = not_member.';

ALTER TABLE public.stripe_customer_decisions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Admins can view stripe_customer_decisions" ON public.stripe_customer_decisions
  FOR SELECT TO authenticated USING ((SELECT public.is_admin()));
CREATE POLICY "Admins can insert stripe_customer_decisions" ON public.stripe_customer_decisions
  FOR INSERT TO authenticated WITH CHECK ((SELECT public.is_admin()));
CREATE POLICY "Admins can update stripe_customer_decisions" ON public.stripe_customer_decisions
  FOR UPDATE TO authenticated USING ((SELECT public.is_admin())) WITH CHECK ((SELECT public.is_admin()));
CREATE POLICY "Admins can delete stripe_customer_decisions" ON public.stripe_customer_decisions
  FOR DELETE TO authenticated USING ((SELECT public.is_admin()));
-- The assistant holds data.hygiene.manage (src/lib/permissions.ts), so her own client may decide and undo too (is_assistant(), 20271202000000).
CREATE POLICY "Assistants can view stripe_customer_decisions" ON public.stripe_customer_decisions
  FOR SELECT TO authenticated USING ((SELECT public.is_assistant()));
CREATE POLICY "Assistants can insert stripe_customer_decisions" ON public.stripe_customer_decisions
  FOR INSERT TO authenticated WITH CHECK ((SELECT public.is_assistant()));
CREATE POLICY "Assistants can update stripe_customer_decisions" ON public.stripe_customer_decisions
  FOR UPDATE TO authenticated USING ((SELECT public.is_assistant())) WITH CHECK ((SELECT public.is_assistant()));
CREATE POLICY "Assistants can delete stripe_customer_decisions" ON public.stripe_customer_decisions
  FOR DELETE TO authenticated USING ((SELECT public.is_assistant()));

-- The app makes a decision or undoes it and never edits one (to change it, undo it and decide again). UPDATE is there for
-- the member merge only, which moves a decision to the member that is kept.
REVOKE ALL ON public.stripe_customer_decisions FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.stripe_customer_decisions TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.stripe_customer_decisions TO service_role;

-- The Activity Log: the decision and its undo, one entry each. The note is staff's own words, so it is logged as changed and never with its value.
CREATE TRIGGER audit_row_change AFTER INSERT OR UPDATE OR DELETE ON public.stripe_customer_decisions
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('stripe_customer_decision', 'id', 'note');

INSERT INTO public.member_data_handling (table_name, column_name, action, why)
VALUES ('stripe_customer_decisions', 'member_id', 'delete', 'a staff decision that a Stripe customer''s payments are the member''s, with a free-text note that can name them');
