# Revenue & Churn

> **Status:** living. **Last reviewed:** 2026-11-30. Review: yearly. Kept up to date with the code; if it is wrong, fix it.

How `/admin/insights/revenue` counts paying members, membership revenue and churn from the Stripe data in Bronze, and why it does not match Stripe's Billing analytics.

| Piece | Where |
|---|---|
| The page (permission `analytics.revenue.read`, admin and assistant only, like `billing.reconciliation.read`) | `src/app/(admin)/admin/insights/revenue/page.tsx` |
| The reads (service role, after the permission check) and the names of who left | `src/lib/revenue-metrics-loader.ts` |
| The calculation (pure, tested in `tests/lib/revenue-metrics.test.ts`) | `src/lib/revenue-metrics.ts` |

## Why not Stripe's numbers

- **Hiatus.** A member on hiatus keeps a Stripe subscription with status `active` and `pause_collection` set: nothing is charged, but Stripe counts her in MRR and active subscribers. Here she is "on hiatus", with her plan's price shown apart.
- **Payment plans.** Event and program payment plans are Stripe subscriptions too and Stripe counts them in MRR. Only the membership products (`MEMBERSHIP_PRODUCT_NAMES`, matched to Stripe products by name) count here; the page names the payment plans' total so Stripe's figure can be reconciled.
- **Plan switches.** A cancellation followed by a new subscription for the same Stripe customer within 14 days (`PLAN_SWITCH_DAYS`), or a new one started up to 14 days before the old one ends, is a plan switch: neither churn nor a new member. It is counted on its own.
- **Per customer.** A customer leaves when her last membership subscription ends (Stripe's `ended_at`, not `canceled_at`, which is when a cancellation at the period end was asked for).
- **Small numbers.** With about fifty paying members one or two departures move the rate a lot, so the table shows the counts next to it.

## The past: read from invoices

`pause_collection` holds only today's state, and a subscription holds only today's price. So:

- **Whether someone was paying at a moment in the past** comes from the subscription's newest invoice at that moment: paid with money, or `open` (still being collected, like `past_due` today), is paying; `draft` (Stripe keeps invoices as drafts while paused with `keep_as_draft`), `void` or `uncollectible` is a hiatus; paid with nothing is a trial or free period. A subscription with no invoice counts as free. Checked against production on 2026-11-30: for every running membership subscription, the newest invoice agreed with today's `pause_collection`.
- **Past revenue is not shown**, only counts: the price at the time is not kept on the subscription. Invoice amounts could give it (see `docs/TODO.md`, "Revenue & Churn: monthly collected revenue from invoices").

## Months and matching

- Months are Eastern calendar months (`ORG_TIMEZONE`); "paying on the 1st" is at Eastern midnight.
- Who left is matched to a member by `members.stripe_customer_id`, as the billing reconciliation does; an unlinked customer shows Stripe's name and "not linked to a member". A member paying under two Stripe customers is counted twice (`docs/TODO.md`, "Support several Stripe customers per member").
- Discounts: a lasting coupon (`discount`, or `discounts` when expanded) lowers the monthly price; an unexpanded discount id cannot be read and is ignored.
