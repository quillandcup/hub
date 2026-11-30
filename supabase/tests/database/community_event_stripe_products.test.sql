-- pgTAP tests for community_event_stripe_products (20271130000000): the Stripe-only products that sell
-- an event. Admin only (a member sees and changes nothing), one link per event and product, a product
-- may sell two events, and deleting the event removes its links. Rolled back. Run with `pnpm test:pgtap`.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = extensions, public;

SELECT plan(11);

INSERT INTO auth.users (id, instance_id, aud, role, email) VALUES
  ('00000000-0000-4000-a000-00000000e5a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'eventproduct-admin@example.test'),
  ('00000000-0000-4000-a000-00000000e5a2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'eventproduct-member@example.test');
INSERT INTO public.user_profiles (id, email) VALUES
  ('00000000-0000-4000-a000-00000000e5a1', 'eventproduct-admin@example.test'),
  ('00000000-0000-4000-a000-00000000e5a2', 'eventproduct-member@example.test')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.user_roles (user_id, role) VALUES
  ('00000000-0000-4000-a000-00000000e5a1', 'admin')
ON CONFLICT (user_id, role) DO NOTHING;

INSERT INTO public.prickles (id, source, type_id, title, start_time, end_time) VALUES
  ('prkl_EVPRODUCT001', 'calendar', (SELECT id FROM public.prickle_types WHERE normalized_name = 'event'), 'Product Event A', '2097-05-05 15:00:00+00', '2097-05-05 17:00:00+00'),
  ('prkl_EVPRODUCT002', 'calendar', (SELECT id FROM public.prickle_types WHERE normalized_name = 'event'), 'Product Event B', '2097-06-05 15:00:00+00', '2097-06-05 17:00:00+00');
INSERT INTO public.community_events (id, slug, event_type, prickle_id) VALUES
  ('evt_EVPRODUCTAA1', 'product-event-a', 'virtual_retreat', 'prkl_EVPRODUCT001'),
  ('evt_EVPRODUCTAA2', 'product-event-b', 'virtual_retreat', 'prkl_EVPRODUCT002');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-00000000e5a1", "role": "authenticated"}', true);

SELECT lives_ok(
  $$INSERT INTO public.community_event_stripe_products (event_id, stripe_product_id) VALUES ('evt_EVPRODUCTAA1', 'prod_1'), ('evt_EVPRODUCTAA1', 'prod_2')$$,
  'admin: an event can have several products'
);
SELECT matches(
  (SELECT id FROM public.community_event_stripe_products WHERE stripe_product_id = 'prod_1'),
  '^evsp_[1-9A-HJ-NP-Za-km-z]{12}$',
  'ids are evsp_ plus 12 base58 characters'
);
SELECT is((SELECT count(*)::int FROM public.community_event_stripe_products), 2, 'admin: sees the links');
SELECT throws_ok(
  $$INSERT INTO public.community_event_stripe_products (event_id, stripe_product_id) VALUES ('evt_EVPRODUCTAA1', 'prod_1')$$,
  '23505', NULL,
  'an event links a product once'
);
SELECT lives_ok(
  $$INSERT INTO public.community_event_stripe_products (event_id, stripe_product_id) VALUES ('evt_EVPRODUCTAA2', 'prod_1')$$,
  'admin: a product can sell a second event'
);

SELECT set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-00000000e5a2", "role": "authenticated"}', true);

SELECT is((SELECT count(*)::int FROM public.community_event_stripe_products), 0, 'member: sees none');
SELECT throws_ok(
  $$INSERT INTO public.community_event_stripe_products (event_id, stripe_product_id) VALUES ('evt_EVPRODUCTAA2', 'prod_9')$$,
  '42501', NULL,
  'member: cannot link a product'
);
DELETE FROM public.community_event_stripe_products WHERE stripe_product_id = 'prod_2';

SELECT set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-a000-00000000e5a1", "role": "authenticated"}', true);
SELECT is((SELECT count(*)::int FROM public.community_event_stripe_products WHERE stripe_product_id = 'prod_2'), 1, 'member: cannot unlink a product');

DELETE FROM public.community_event_stripe_products WHERE stripe_product_id = 'prod_2';
SELECT is((SELECT count(*)::int FROM public.community_event_stripe_products WHERE stripe_product_id = 'prod_2'), 0, 'admin: unlinks a product');

RESET ROLE;
SET LOCAL ROLE anon;
SELECT throws_ok(
  $$SELECT count(*) FROM public.community_event_stripe_products$$,
  '42501', NULL,
  'anon: no access at all'
);
RESET ROLE;

DELETE FROM public.community_events WHERE id = 'evt_EVPRODUCTAA1';
SELECT is((SELECT count(*)::int FROM public.community_event_stripe_products WHERE event_id = 'evt_EVPRODUCTAA1'), 0, 'deleting the event removes its links');

SELECT * FROM finish(true);
ROLLBACK;
