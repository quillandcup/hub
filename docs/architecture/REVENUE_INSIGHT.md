# Revenue & Churn

> **Status:** living. **Last reviewed:** 2026-12-01. Review: yearly. Kept up to date with the code; if it is wrong, fix it.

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
| Gross and net churn, members and dollars (pure) | `src/lib/recurring-revenue.ts`; the value sources are built by `buildRecurringSources` in the loader |

## Two sources, on purpose

- **Now** is money, so it comes from the Stripe subscriptions as they are today.
- **Month by month** is people, so it comes from each member's **membership timeline**, the engine the member page and the cached `members.status` use (`buildMembershipTimeline`, `src/lib/membership-timeline.ts`): active while a membership stint, a gift or direct-Stripe override, or a cohort of a program that includes membership covers her; on hiatus while a hiatus does (it wins); otherwise gone. Stripe subscriptions are not used for churn: a member who moves into The Ready Writer has her $47 membership paused or cancelled, and a retreat or course payment plan ending is not leaving.

## Now: where Stripe's figure differs

- **Paused memberships.** A paused subscription (`pause_collection` set; SQL NULL or JSON `null` means not paused) is charged nothing, but Stripe counts it in MRR. It is paused either for a hiatus or because a program that includes membership covers it. Which one comes from the Hub, by the member linked to the Stripe customer (`members.stripe_customer_id`): a hiatus covering today, else a cohort covering today, else neither. A pause with neither is covered when the Hub records why no payment is expected: an active membership comp in the billing reconciliation (`billing_acknowledgements`, reason `comp`, purchase type `membership`, not revoked), a supported access membership period covering today (`supported_access`), or a gift status override covering today (`member_status_overrides`). Covered pauses are only part of the paused total in the sentence on Stripe's figure. The rest, unexplained, are one line on the page (how many, what they list a month) with a link to the billing reconciliation: this page is an overview and names nobody for investigation, and the reconciliation already lists each of them (`hubStripeDisagreement` in `src/lib/billing-reconciliation.ts`: "paused, but no hiatus covering today", "Hub says cancelled but the subscription is live", or a short pause read as a possibly gifted month). Prod, 2026-12-01: 8 pauses with neither; 5 are membership comps, 3 unexplained, and all 3 are on the reconciliation (two needing attention as Hub and Stripe disagree, one as a short pause beside a flagged hiatus mismatch).
- **Payment plans.** Only the membership products count (`MEMBERSHIP_PRODUCT_NAMES`, matched to Stripe products by name). Retreat, course and program payment plans are subscriptions too and Stripe counts them in MRR, but they are instalments that end; the page shows their total apart, and lists the running plans (`runningPaymentPlans`) with their price a month, the instalments paid (succeeded charges of its invoices) and the expected end: Stripe's `cancel_at` when set, else the start plus one interval for each instalment after the first. The number of instalments is read from the Kajabi offer's price description ("6 monthly payments of ..."), else, for a plan made by hand in Stripe, counted from its billing anchor (`billing_cycle_anchor`, else the start) one interval at a time up to `cancel_at` (`instalmentsUntil`). Neither: "not set", and the paid column says "4 so far". A past-due plan says so ("0 of 7, past due"); its open invoices are the billing reconciliation's "Invoice overdue" rows. Prod, 2026-12-01: every running plan has an end and a total.
- **One row per plan.** Plans are per subscription and show no person, so two people who bought the same plan the same day looked like a duplicate. `groupPaymentPlans` makes one row of the plans with the same name, price, instalments, and Eastern start and end month, with how many people (Stripe customers) hold it and the total a month; when their days or payments differ, it shows the month and a range ("5–6 of 10"). Prod, 2026-12-01: the one plan held twice is two people, two customers and two members, not a double import.
- **Price per month**: each item's unit price times its quantity over the months its interval covers (a yearly plan is a twelfth), less a lasting coupon (`discount`, or `discounts` when expanded; a one-time, ended or unexpanded one is ignored).

## Month by month

- **Months** are Eastern calendar months (`ORG_TIMEZONE`). The timeline's DATE columns (hiatuses, cohorts, overrides) begin at Eastern midnight here (`buildMembershipTimeline`'s `dayStart` option), so the counts don't depend on the server's zone; "on the 1st" is Eastern midnight.
- **Joined**: the start of a person's first stretch. **Left**: the end of a stretch with nothing after it. **Came back**: a stretch after a time gone, with the days away. **Went on hiatus** and **back from hiatus**: the switches between the two.
- **Short breaks are not leaving.** A time gone shorter than 14 days (`GAP_GRACE_DAYS`) between two stretches is bridged: a cancellation days before a cohort starts, or a new subscription days after the old one ended.
- **Leaving from a hiatus** counts at the end of the hiatus. When the subscription is cancelled a few days after the hiatus ends, the short active stretch between is not "back from hiatus".
- **Staff** are left out of every count (the Hub has them always active).
- **The yearly churn** is the members who left over the 12 complete months, divided by the average number active on the 1st of those months; the counts are shown next to it because one or two departures move a rate on about fifty members a lot.
- **Who left and came back** is listed per month, by `getMemberDisplayName`, linking to the member's page.

## Gross and net churn

`src/lib/recurring-revenue.ts`, per Eastern month (this one to date, and the 12 complete months) and over the 12 complete months. Staff are left out. Counts are shown beside every rate.

- **Members.** Gross: members who left over those active on the 1st of the period (for the 12 months, the 1st of the oldest). Net: (left − came back) over the same. New members are growth, shown apart, never netted. Net can be below zero. "Left" and "came back" are the month-by-month counts above, so a member who leaves from a hiatus is counted at its end, though she was not active on the 1st. The yearly churn on the *average* active stays for the lifetime value estimate, labelled as such.
- **A person's recurring value at an instant** (cents a month). Nothing unless the timeline has her active, so on hiatus or gone is nothing. Then the sum of: each **membership subscription paid for at that instant**, at its price per month after a lasting discount (`monthlyAmountCents`, as "Now" reads it; a subscription's price as it stands now or when it ended), counted once per subscription; and each **cohort of a program that includes membership** covering the instant, at what she paid for that program (net of refunds) over the cohort's months (rounded, at least one), pay in full or payment plan alike, so an upgrade to The Ready Writer is expansion.
- **Paid for at an instant**: a succeeded membership charge (through its invoice's subscription, `stripeInvoiceSubscriptions`) counts from the charge until the billing interval it paid for ends (in average months), plus 14 days (`GAP_GRACE_DAYS`) for a card Stripe retries. So a paused membership (draft or void invoices), a comp (a $0 invoice, no charge) and a trial count as nothing, whatever today's pause says: the payments decide, not the subscription's current state. Prod, 2026-11-30: every succeeded membership charge since October 2025 has its invoice.
- **A program's payments**: charges whose Kajabi offer (on the charge, else on the subscription its invoice billed) is one of the program's `kajabi_offer_names`. One purchase (a one-time charge, or every charge of one payment plan) goes to her earliest cohort of that program still running when it began, else her latest.
- **Not recurring**: retreat, course and other payment plans, and one-time purchases, are not counted (they stay in the payment plan list).
- **Each person's change in a month** (value on the 1st against value on the next 1st, or now) is exactly one of: **new** (gone on the 1st and never a member before; or active on the 1st with no payment yet, after a trial), **reactivation** (on hiatus on the 1st, or gone after having been a member: came back), **expansion** (worth more and already worth something, or a first payment after a comp), **lost** (worth something and gone at the end), **contraction** (worth less and still a member: went on hiatus, pays less). So start + new + expansion + reactivation − lost − contraction = end, always (tested). A hiatus that ends in gone was already contracted when it began, so its end loses nothing more.
- **Gross dollar churn** = (lost + contraction) / start. **Net dollar churn** = (lost + contraction − expansion − reactivation) / start; below zero means growth from members already here outgrew the losses, and the page says so.
- **Assumptions**: a price change or an ended coupon on a running subscription is read at today's price; a program's value counts only what has been paid so far, so a running payment plan raises its cohort's value as instalments come in (past months can move a little); a membership charged while a program also covers her counts both.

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
