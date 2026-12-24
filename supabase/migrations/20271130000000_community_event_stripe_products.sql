-- Which Stripe products sell an event when they were never in Kajabi: a retreat balance or payment
-- plan staff created by hand in the Stripe Dashboard. Linking one lets the event page find its buyers
-- (Stripe customers with invoices for it) and show what each paid and still owes.
--
-- The product is named by Stripe's own id, not its name, which can be edited. Products Kajabi made
-- for its own offers are refused by the app (link the Kajabi offer instead), so one payment is never
-- reached by both kinds of link. One link per event and product.
--
-- No foreign key to bronze.stripe_products: Bronze is re-imported and its rows are not ours.
-- Admin only (staff configuration; members have no use for it).

set lock_timeout = '5s';

CREATE TABLE public.community_event_stripe_products (
  id text PRIMARY KEY DEFAULT public.new_id('evsp'),
  event_id text NOT NULL REFERENCES public.community_events(id) ON DELETE CASCADE,
  stripe_product_id text NOT NULL,
  created_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT community_event_stripe_products_event_product_key UNIQUE (event_id, stripe_product_id)
);
CREATE INDEX idx_community_event_stripe_products_product ON public.community_event_stripe_products (stripe_product_id);

COMMENT ON TABLE public.community_event_stripe_products IS
  'Local: a Stripe-only product (bronze.stripe_products.stripe_product_id, never a Kajabi-made one) that sells tickets to an event. Admin only. [id prefix: evsp_]';

ALTER TABLE public.community_event_stripe_products ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Admins can view community_event_stripe_products" ON public.community_event_stripe_products
  FOR SELECT TO authenticated USING ((SELECT public.is_admin()));
CREATE POLICY "Admins can insert community_event_stripe_products" ON public.community_event_stripe_products
  FOR INSERT TO authenticated WITH CHECK ((SELECT public.is_admin()));
CREATE POLICY "Admins can delete community_event_stripe_products" ON public.community_event_stripe_products
  FOR DELETE TO authenticated USING ((SELECT public.is_admin()));

REVOKE ALL ON public.community_event_stripe_products FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, DELETE ON public.community_event_stripe_products TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.community_event_stripe_products TO service_role;
