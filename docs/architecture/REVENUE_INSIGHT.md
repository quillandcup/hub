# Revenue & Churn

> **Status:** living. **Last reviewed:** 2026-11-30. Review: yearly. Kept up to date with the code; if it is wrong, fix it.

How `/admin/insights/revenue` counts what the membership brings in now, how membership moves month by month, and what members actually paid over time, and why it does not match Stripe's Billing analytics.

| Piece | Where |
|---|---|
| The page (permission `analytics.revenue.read`, admin and assistant only, like `billing.reconciliation.read`) | `src/app/(admin)/admin/insights/revenue/page.tsx` |
| The reads (service role, after the permission check), in one batch | `src/lib/revenue-metrics-loader.ts`, `src/lib/membership-timelines-batch.ts` |
| Now, from Stripe subscriptions (pure) | `src/lib/revenue-metrics.ts` |
| Month by month, from the membership timeline (pure) | `src/lib/membership-movement.ts` |
| From what members paid: retention, lifetime value, Stripe coverage (pure) | `src/lib/revenue-retention.ts` |
| Which member a Stripe customer's payments belong to (pure, shared with the Unmatched Stripe Customers page) | `src/lib/stripe-customer-owners.ts` |
| Stripe customers who paid but match no member, and mapping them | `src/lib/unmatched-stripe-customers.ts`, `src/app/(admin)/admin/hygiene/unmatched-stripe/` |

## Two sources, on purpose

- **Now** is money, so it comes from the Stripe subscriptions as they are today.
- **Month by month** is people, so it comes from each member's **membership timeline**, the engine the member page and the cached `members.status` use (`buildMembershipTimeline`, `src/lib/membership-timeline.ts`): active while a membership stint, a gift or direct-Stripe override, or a cohort of a program that includes membership covers her; on hiatus while a hiatus does (it wins); otherwise gone. Stripe subscriptions are not used for churn: a member who moves into The Ready Writer has her $47 membership paused or cancelled, and a retreat or course payment plan ending is not leaving.

## Now: where Stripe's figure differs

- **Paused memberships.** A paused subscription (`pause_collection` set; SQL NULL or JSON `null` means not paused) is charged nothing, but Stripe counts it in MRR. It is paused either for a hiatus or because a program that includes membership covers it. Which one comes from the Hub, by the member linked to the Stripe customer (`members.stripe_customer_id`): a hiatus covering today, else a cohort covering today, else neither. "Neither" is shown apart as worth a look (prod, 2026-11-30: 7 such pauses on members the Hub has as active, and 1 on a cancelled member).
- **Payment plans.** Only the membership products count (`MEMBERSHIP_PRODUCT_NAMES`, matched to Stripe products by name). Retreat, course and program payment plans are subscriptions too and Stripe counts them in MRR, but they are instalments that end; the page shows their total apart.
- **Price per month**: each item's unit price times its quantity over the months its interval covers (a yearly plan is a twelfth), less a lasting coupon (`discount`, or `discounts` when expanded; a one-time, ended or unexpanded one is ignored).

## Month by month

- **Months** are Eastern calendar months (`ORG_TIMEZONE`). The timeline's DATE columns (hiatuses, cohorts, overrides) begin at Eastern midnight here (`buildMembershipTimeline`'s `dayStart` option), so the counts don't depend on the server's zone; "on the 1st" is Eastern midnight.
- **Joined**: the start of a person's first stretch. **Left**: the end of a stretch with nothing after it. **Came back**: a stretch after a time gone, with the days away. **Went on hiatus** and **back from hiatus**: the switches between the two.
- **Short breaks are not leaving.** A time gone shorter than 14 days (`GAP_GRACE_DAYS`) between two stretches is bridged: a cancellation days before a cohort starts, or a new subscription days after the old one ended.
- **Leaving from a hiatus** counts at the end of the hiatus. When the subscription is cancelled a few days after the hiatus ends, the short active stretch between is not "back from hiatus".
- **Staff** are left out of every count (the Hub has them always active).
- **The yearly churn** is the members who left over the 12 complete months, divided by the average number active on the 1st of those months; the counts are shown next to it because one or two departures move a rate on about fifty members a lot.
- **Who left and came back** is listed per month, by `getMemberDisplayName`, linking to the member's page.

## From what members paid

`src/lib/revenue-retention.ts`, from every Stripe charge that succeeded (`succeededStripePayments`), less what was refunded, for every product: membership, courses, programs, retreats. A payment is counted at the time of the charge, refund included.

- **Whose payment.** The member linked to the Stripe customer (`members.stripe_customer_id`), else the member whose email, through the email aliases, is the customer's (a retreat bought under a second Stripe customer). One matcher does this, `matchStripeCustomersToMembers` (`src/lib/stripe-customer-owners.ts`), shared with the Unmatched Stripe Customers page. A payment matching no member is left out and its total shown, with a link to that page (`/admin/hygiene/unmatched-stripe`, `data.hygiene.manage`), where staff map each customer to a member: mapping adds the customer's email as an email alias of the member, so the money counts here at once (an alias, not `members.stripe_customer_id`, which the members pipeline rewrites on every run). The mapping writes a `stripe_customer_mapped` line in the member's Activity Log (staff, no address) and records its outcome. Staff are left out.
- **Net revenue retention**: the people who were members (active or on hiatus) on the 1st twelve complete months ago; what they paid in those 12 months over what they paid in the 12 before. Upgrades (a program's own payments) push it above 100%, people who left pull it down.
- **Lifetime value so far** by the Eastern year of a person's first membership: members, how many are still members, and the average paid. This year's and last year's are marked as early.
- **Lifetime value, estimated**: what an active member brings in a month (members' payments over the last 12 complete months, over 12, over the average active) divided by the monthly churn (the trailing churn over 12). Labelled as an estimate; none when nobody left.
- **Is the money all in Stripe?** Kajabi takes payment through Stripe and writes the offer's id on the charge (`kajabiOfferIdOf`). The page checks each priced Kajabi one-time purchase of the last 24 months for a Stripe payment of its offer within a day and says how many have none. Checked in prod on 2026-11-30: every one of the 528 priced one-time purchases since 2022 has one; payment plans and the membership are Stripe subscriptions. Money taken outside both Kajabi and Stripe can't be seen.

## Invoices

Stripe keeps only today's `pause_collection`, but every membership invoice is imported (since 2022), and a paused period leaves its invoice as a draft (`keep_as_draft`), void or uncollectible. Checked in prod on 2026-11-30: for every running membership subscription, the newest invoice agreed with today's pause. The page does not use this for state, because a pause is a hiatus or program coverage and only the Hub knows which; the timeline decides. It is the way to see past pauses for the billing reconciliation (`docs/TODO.md`, "Revenue & Churn: follow-ups").

## Limits

- A member who pays under two Stripe customers is matched by the linked one only (`docs/TODO.md`, "Support several Stripe customers per member").
- Customer acquisition cost is not shown: marketing spend has no source in the Hub (`docs/TODO.md`, "Customer acquisition cost on Revenue & Churn").
