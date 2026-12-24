-- Billing reconciliation settlements: staff confirm that one invoice made by hand (a catch-up invoice) collected the
-- unpaid invoices of earlier months. Stripe records no link between them, so the reconciliation only SUGGESTS one (the
-- exact total fits); a settlement is the human's confirmation, and only a confirmed one changes the schedule.
-- docs/architecture/BILLING_RECONCILIATION.md, "Catch-up invoices".
--
-- One row per settled invoice (the catch-up invoice that paid is `settling_invoice_id`, the same on every row of one
-- confirmation). Stripe invoice ids are soft references: no foreign key into the Bronze tables. Bound to what staff saw
-- (the amounts); the app ignores a link whose invoices have changed since. Never deleted: undoing sets revoked_at and
-- revoked_by, and a new confirmation is a new row (one ACTIVE one per settled invoice).
-- Expand only: a new table; nothing existing changes. Admin only (permission billing.reconciliation.acknowledge).

set lock_timeout = '5s';

CREATE TABLE public.billing_settlements (
  id text PRIMARY KEY DEFAULT public.new_id('bset'),
  member_id text NOT NULL REFERENCES public.members(id) ON DELETE CASCADE,
  settling_invoice_id text NOT NULL CHECK (btrim(settling_invoice_id) <> ''),
  settled_invoice_id text NOT NULL CHECK (btrim(settled_invoice_id) <> ''),
  settling_amount_cents bigint NOT NULL CHECK (settling_amount_cents > 0),
  settled_amount_cents bigint NOT NULL CHECK (settled_amount_cents > 0),
  confirmed_by uuid REFERENCES auth.users(id),
  confirmed_at timestamptz NOT NULL DEFAULT now(),
  revoked_by uuid REFERENCES auth.users(id),
  revoked_at timestamptz,
  CONSTRAINT billing_settlements_distinct_invoices CHECK (settling_invoice_id <> settled_invoice_id),
  CONSTRAINT billing_settlements_revoked_together CHECK ((revoked_at IS NULL) = (revoked_by IS NULL))
);

-- An invoice is settled by one catch-up invoice at a time; the revoked rows are history.
CREATE UNIQUE INDEX billing_settlements_one_active ON public.billing_settlements (settled_invoice_id) WHERE revoked_at IS NULL;
CREATE INDEX idx_billing_settlements_member_id ON public.billing_settlements (member_id);
CREATE INDEX idx_billing_settlements_settling ON public.billing_settlements (settling_invoice_id) WHERE revoked_at IS NULL;

COMMENT ON TABLE public.billing_settlements IS
  'Local: staff confirmed that a paid invoice made by hand (settling_invoice_id) collected an earlier unpaid invoice (settled_invoice_id); one row per settled invoice, bound to the amounts staff saw. Stripe ids are soft references. Revoked, never deleted. Admin only. [id prefix: bset_]';

-- The confirmation is history: once written, only a revoke (revoked_at, revoked_by) may change it, and only once.
CREATE FUNCTION public.billing_settlements_append_only()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF OLD.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'A revoked settlement cannot be changed';
  END IF;
  IF (to_jsonb(NEW) - 'revoked_at' - 'revoked_by') IS DISTINCT FROM (to_jsonb(OLD) - 'revoked_at' - 'revoked_by') THEN
    RAISE EXCEPTION 'A settlement can only be revoked, not edited';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER billing_settlements_append_only BEFORE UPDATE ON public.billing_settlements
  FOR EACH ROW EXECUTE FUNCTION public.billing_settlements_append_only();

ALTER TABLE public.billing_settlements ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Admins can view billing_settlements" ON public.billing_settlements
  FOR SELECT TO authenticated USING ((SELECT public.is_admin()));
CREATE POLICY "Admins can insert billing_settlements" ON public.billing_settlements
  FOR INSERT TO authenticated WITH CHECK ((SELECT public.is_admin()));
CREATE POLICY "Admins can update billing_settlements" ON public.billing_settlements
  FOR UPDATE TO authenticated USING ((SELECT public.is_admin())) WITH CHECK ((SELECT public.is_admin()));

-- No DELETE for anyone: a settlement is revoked, never removed (a deleted member takes theirs along through the foreign key).
REVOKE ALL ON public.billing_settlements FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON public.billing_settlements TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.billing_settlements TO service_role;

-- The Activity Log: the confirmation and the undo, one entry per settled invoice. Nothing typed is stored, so nothing is redacted.
CREATE TRIGGER audit_row_change AFTER INSERT OR UPDATE ON public.billing_settlements
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('billing_settlement', 'id');

INSERT INTO public.member_data_handling (table_name, column_name, action, why)
VALUES ('billing_settlements', 'member_id', 'delete', 'a staff decision about which of the member''s Stripe invoices a hand-made invoice collected');
