import { describe, expect, it } from "vitest";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos } from "@/lib/data/repos";
import { loadBillingOverview, loadMemberSchedules, loadOtherProductSchedules, monthsAgoStart, sponsoredInputs, toReconSubscription } from "@/lib/billing-reconciliation-loader";
import type { Row } from "@/lib/data/db";
import type { SponsoredAccess } from "@/lib/sponsored-access";
import { useFakeClock } from "@/tests/helpers/fake-clock";
import { eventSeed } from "@/tests/helpers/event-fixtures";

const ADA = "mbr_AAAAAAAAAAA1";
const BEA = "mbr_AAAAAAAAAAA2";
const unix = (iso: string) => Math.floor(Date.parse(iso) / 1000);

const NOW = () => Date.parse("2026-05-20T16:00:00Z");

const invoice = (id: string, customer: string, createdAt: string, extra: Record<string, unknown> = {}) => ({
  stripe_invoice_id: id,
  stripe_customer_id: customer,
  stripe_product_id: "prod_m",
  status: "paid",
  amount_paid: 4700,
  amount_due: 4700,
  created_at_stripe: createdAt,
  ...extra,
});

const dataset = () =>
  new InMemoryDataset({
    members: [
      { id: ADA, name: "Ada Example", displayName: "Ada E.", email: "ada@example.test", status: "active", stripeCustomerId: "cus_ada" },
      { id: BEA, name: "Bea Example", email: "bea@example.test", status: "active", stripeCustomerId: "cus_bea" },
    ],
    stripeProducts: [
      { stripe_product_id: "prod_m", name: "Quill & Cup Membership" },
      { stripe_product_id: "prod_x", name: "A Retreat" },
    ],
    stripeSubscriptions: [
      { stripe_subscription_id: "sub_ada", stripe_customer_id: "cus_ada", status: "active", created_at_stripe: "2026-03-09T15:00:00Z", data: { billing_cycle_anchor: unix("2026-03-09T15:00:00Z") } },
      { stripe_subscription_id: "sub_bea", stripe_customer_id: "cus_bea", status: "active", created_at_stripe: "2026-03-09T15:00:00Z", data: { billing_cycle_anchor: unix("2026-03-09T15:00:00Z") } },
    ],
    stripeInvoices: [
      invoice("in_a1", "cus_ada", "2026-03-09T15:00:00Z"),
      invoice("in_a2", "cus_ada", "2026-04-09T15:00:00Z"),
      invoice("in_a3", "cus_ada", "2026-05-09T15:00:00Z"),
      invoice("in_b1", "cus_bea", "2026-03-09T15:00:00Z"),
      invoice("in_bx", "cus_bea", "2026-04-09T15:00:00Z", { stripe_product_id: "prod_x" }),
    ],
    memberHiatuses: [{ id: "hia_AAAAAAAAAAA1", member_id: BEA, start_date: "2026-04-01", end_date: "2026-04-30", reason: null, notes: null, created_at: null, created_by: null, updated_at: "2026-04-01T00:00:00Z" }],
  } as never);

/** A `sponsored_access` row: a comped membership period for Bea from May, open-ended, unless told otherwise. */
const sponsoredRow = (extra: Partial<Row<"sponsored_access">> = {}): Row<"sponsored_access"> => ({
  id: "spon_AAAAAAAAAAA1",
  member_id: BEA,
  covers: "membership",
  starts_on: "2026-05-01",
  ends_on: null,
  kajabi_purchase_id: null,
  event_id: null,
  kind: "comped",
  giver_member_id: null,
  in_exchange_for: null,
  note: null,
  created_by: null,
  created_at: "2026-05-01T00:00:00Z",
  updated_at: "2026-05-01T00:00:00Z",
  ...extra,
});

describe("sponsored access in the loaders", () => {
  useFakeClock(NOW);

  it("covers Bea's missed May in the overview with a gift, naming the giver by display name", async () => {
    const data = dataset();
    data.sponsoredAccess.push(sponsoredRow({ kind: "gifted", giver_member_id: ADA, in_exchange_for: "editing her book" }));
    const bea = (await loadBillingOverview(createInMemoryRepos(data))).schedules.find((s) => s.memberId === BEA)!;
    expect(bea.rows.map((r) => [r.expectedDate, r.status])).toEqual([
      ["2026-03-09", "paid"],
      ["2026-04-09", "not_expected"],
      ["2026-05-09", "gifted"],
    ]);
    expect(bea.rows[2].reason).toBe("No payment, and none expected: Gifted by Ada E., open-ended, in exchange for editing her book.");
  });

  it("covers it on the member's own view too, reading the giver's name", async () => {
    const data = dataset();
    data.sponsoredAccess.push(sponsoredRow({ kind: "gifted", giver_member_id: ADA }));
    const repos = createInMemoryRepos(data);
    const invoices = await repos.billing.stripeInvoices({ customerIds: ["cus_bea"] });
    const [own] = await loadMemberSchedules(repos, { id: BEA, status: "active" }, ["cus_bea"], invoices, []);
    expect(own.rows.at(-1)).toMatchObject({ status: "gifted", reason: "No payment, and none expected: Gifted by Ada E., open-ended." });
  });

  it("leaves another member's schedule alone", async () => {
    const data = dataset();
    data.sponsoredAccess.push(sponsoredRow({ member_id: ADA }));
    const bea = (await loadBillingOverview(createInMemoryRepos(data))).schedules.find((s) => s.memberId === BEA)!;
    expect(bea.rows.at(-1)?.status).toBe("missed");
  });
});

describe("sponsoredInputs", () => {
  const record = (extra: Partial<SponsoredAccess> = {}): SponsoredAccess => ({
    id: "spon_AAAAAAAAAAA1",
    memberId: BEA,
    covers: "membership",
    startsOn: "2026-05-01",
    endsOn: "2026-06-30",
    kajabiPurchaseId: null,
    eventId: null,
    kind: "comped",
    giverMemberId: null,
    inExchangeFor: null,
    note: "never shown in a reason",
    createdBy: null,
    createdAt: "2026-05-01T00:00:00Z",
    ...extra,
  });

  it("splits periods from purchases, each with who paid in a few words", () => {
    const inputs = sponsoredInputs(
      [record(), record({ covers: "course", startsOn: null, endsOn: null, kajabiPurchaseId: "kp_1", kind: "gifted", giverMemberId: ADA }), record({ covers: "event", startsOn: null, endsOn: null, eventId: "evt_1", kind: "gifted", giverMemberId: "mbr_ZZZZZZZZZZZZ" })],
      (id) => (id === ADA ? "Ada E." : null)
    );
    expect(inputs.periods).toEqual([{ memberId: BEA, startDate: "2026-05-01", endDate: "2026-06-30", kind: "comped", phrase: "Comped through 2026-06-30" }]);
    expect(inputs.purchases).toEqual([
      { id: "spon_AAAAAAAAAAA1", covers: "course", giverId: ADA, memberId: BEA, kajabiPurchaseId: "kp_1", eventId: null, kind: "gifted", phrase: "Gifted by Ada E." },
      { id: "spon_AAAAAAAAAAA1", covers: "event", giverId: "mbr_ZZZZZZZZZZZZ", memberId: BEA, kajabiPurchaseId: null, eventId: "evt_1", kind: "gifted", phrase: "Gifted by a member" },
    ]);
  });

  it("skips a membership row with no first day (the database never holds one)", () => {
    expect(sponsoredInputs([record({ startsOn: null })], () => null)).toEqual({ periods: [], purchases: [] });
  });
});

describe("loadBillingOverview", () => {
  useFakeClock(NOW);

  it("builds each linked member's schedule from the repositories, naming only the members involved", async () => {
    const overview = await loadBillingOverview(createInMemoryRepos(dataset()));
    expect(overview.today).toBe("2026-05-20");
    expect(overview.counts).toEqual({ linkedMembers: 2, invoices: 5, charges: 0, subscriptions: 2, purchases: 0, unrecognisedKajabiCharges: 0 });
    const ada = overview.schedules.find((s) => s.memberId === ADA)!;
    expect(ada.rows.map((r) => [r.expectedDate, r.status])).toEqual([
      ["2026-03-09", "paid"],
      ["2026-04-09", "paid"],
      ["2026-05-09", "paid"],
    ]);
    const bea = overview.schedules.find((s) => s.memberId === BEA)!;
    // April is inside her hiatus: not expected, so the retreat invoice and the missing membership invoice are no problem; May was never billed.
    expect(bea.rows.map((r) => [r.expectedDate, r.status])).toEqual([
      ["2026-03-09", "paid"],
      ["2026-04-09", "not_expected"],
      ["2026-05-09", "missed"],
    ]);
    expect(overview.members.get(ADA)).toMatchObject({ name: "Ada Example", displayName: "Ada E." });
  });

  it("is empty when no member is linked to Stripe", async () => {
    const overview = await loadBillingOverview(createInMemoryRepos(new InMemoryDataset({ members: [{ id: ADA, name: "Ada Example", email: "ada@example.test", status: "active" }] } as never)));
    expect(overview.schedules).toEqual([]);
    expect(overview.counts.linkedMembers).toBe(0);
  });

  it("treats a program that includes membership as covering the months of its cohort", async () => {
    const data = dataset();
    data.programs.push({ id: "prg_1", name: "Ready Writers", slug: "rw", description: null, includes_membership: true, kajabi_offer_names: [], created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z" });
    data.programs.push({ id: "prg_2", name: "A Course", slug: "c", description: null, includes_membership: false, kajabi_offer_names: [], created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z" });
    for (const [i, programId] of [["1", "prg_1"], ["2", "prg_2"]] as const) {
      data.programCohorts.push({ id: `coh_${i}`, program_id: programId, name: i, starts_at: "2026-04-01", expires_at: "2026-04-30", notes: null, created_by: null, created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z" });
      data.programEnrollments.push({ id: `enrl_${i}`, member_id: ADA, cohort_id: `coh_${i}`, notes: null, created_by: null, created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z" });
    }
    const overview = await loadBillingOverview(createInMemoryRepos(data));
    expect(overview.schedules.find((s) => s.memberId === ADA)!.rows.find((r) => r.expectedDate === "2026-04-09")?.status).toBe("charged_when_not_expected");
  });
});

describe("loadMemberSchedules", () => {
  useFakeClock(NOW);

  it("builds one member's schedule from invoices already read, using their hiatuses and program cohorts", async () => {
    const repos = createInMemoryRepos(dataset());
    const invoices = await repos.billing.stripeInvoices({ customerIds: ["cus_bea"] });
    const schedules = await loadMemberSchedules(repos, { id: BEA, status: "active" }, ["cus_bea"], invoices, []);
    expect(schedules).toHaveLength(1);
    expect(schedules[0].rows.map((r) => r.status)).toEqual(["paid", "not_expected", "missed"]);
  });

  it("covers the member's whole history, where the overview looks back 12 months", async () => {
    const data = dataset();
    data.stripeInvoices.push(invoice("in_old", "cus_bea", "2024-06-09T15:00:00Z") as never);
    const repos = createInMemoryRepos(data);
    const invoices = await repos.billing.stripeInvoices({ customerIds: ["cus_bea"] });
    const [own] = await loadMemberSchedules(repos, { id: BEA, status: "active" }, ["cus_bea"], invoices, []);
    expect(own.rows.some((r) => r.transactions.some((t) => t.invoiceId === "in_old"))).toBe(true);
    expect(own.start).toBe("2024-06-09");
    const overview = (await loadBillingOverview(repos)).schedules.find((s) => s.memberId === BEA)!;
    expect(overview.rows.some((r) => r.transactions.some((t) => t.invoiceId === "in_old"))).toBe(false);
    expect(overview.notes[0]).toContain("1 earlier invoice is not listed");
  });

  it("builds nothing without a Stripe customer", async () => {
    expect(await loadMemberSchedules(createInMemoryRepos(dataset()), { id: ADA, status: "active" }, [], [], [])).toEqual([]);
  });
});

describe("helpers", () => {
  it("reads the anchor and pause from the raw subscription, and skips one without a creation time", () => {
    const row = { stripe_subscription_id: "s", stripe_customer_id: "c", status: "active", created_at_stripe: "2026-01-01T00:00:00Z", canceled_at: null } as never as Parameters<typeof toReconSubscription>[0];
    expect(toReconSubscription({ ...row, data: { billing_cycle_anchor: 1_767_225_600, pause_collection: { behavior: "void" } } })).toMatchObject({ billingAnchor: "2026-01-01T00:00:00.000Z", paused: true });
    // Paused with a resume date (Unix seconds) and without one.
    expect(toReconSubscription({ ...row, data: { pause_collection: { behavior: "void", resumes_at: 1_780_000_000 } } })).toMatchObject({
      paused: true,
      pauseBehavior: "void",
      pauseResumesAt: "2026-05-28T20:26:40.000Z",
    });
    expect(toReconSubscription({ ...row, data: { pause_collection: { behavior: "mark_uncollectible" } } })).toMatchObject({ paused: true, pauseBehavior: "mark_uncollectible", pauseResumesAt: null });
    expect(toReconSubscription({ ...row, data: { pause_collection: null } })).toMatchObject({ paused: false, pauseBehavior: null });
    expect(toReconSubscription({ ...row, data: null })).toMatchObject({ billingAnchor: null, paused: false });
    expect(toReconSubscription({ ...row, data: [] })).toMatchObject({ billingAnchor: null });
    expect(toReconSubscription({ ...row, created_at_stripe: null })).toBeNull();
  });

  it("carries the collection method from the raw subscription", () => {
    const row = { stripe_subscription_id: "s", stripe_customer_id: "c", status: "active", created_at_stripe: "2026-01-01T00:00:00Z", canceled_at: null } as never as Parameters<typeof toReconSubscription>[0];
    expect(toReconSubscription({ ...row, data: { collection_method: "send_invoice" } })).toMatchObject({ collectionMethod: "send_invoice" });
    expect(toReconSubscription({ ...row, data: { collection_method: "charge_automatically" } })).toMatchObject({ collectionMethod: "charge_automatically" });
    expect(toReconSubscription({ ...row, data: {} })).toMatchObject({ collectionMethod: null });
    expect(toReconSubscription({ ...row, data: { collection_method: 3 } })).toMatchObject({ collectionMethod: null });
  });

  it("counts months back from the first of the month", () => {
    expect(monthsAgoStart("2026-05-20", 24)).toBe("2024-05-01T00:00:00.000Z");
    expect(monthsAgoStart("2026-01-31", 1)).toBe("2025-12-01T00:00:00.000Z");
  });
});

describe("event purchases", () => {
  useFakeClock(NOW);
  const EVENT = "evt_AAAAAAAAAAA1";
  const purchaseDataset = () =>
    new InMemoryDataset({
      ...eventSeed([{ id: EVENT, title: "Spring Retreat", slug: "spring-retreat" }]),
      members: [
        { id: ADA, name: "Ada Example", email: "ada@example.test", status: "active", stripeCustomerId: "cus_ada" },
        { id: BEA, name: "Bea Example", email: "bea@example.test", status: "active" },
      ],
      kajabiOffers: [{ kajabi_offer_id: "o_ticket", name: "Spring Retreat", data: { attributes: { price_description: "$500.00 one time" } } }],
      kajabiCustomers: [
        { kajabi_customer_id: "kc_ada", email: "ada@example.test" },
        { kajabi_customer_id: "kc_bea", email: "bea@example.test" },
      ],
      kajabiPurchases: [
        { kajabi_purchase_id: "p_ada", kajabi_customer_id: "kc_ada", kajabi_offer_id: "o_ticket", amount_in_cents: 50000, created_at_kajabi: "2026-02-01T15:00:00Z", deactivated_at: null, data: { attributes: { payment_type: "single", quantity: 1 } } },
        { kajabi_purchase_id: "p_bea", kajabi_customer_id: "kc_bea", kajabi_offer_id: "o_ticket", amount_in_cents: 50000, created_at_kajabi: "2026-02-02T15:00:00Z", deactivated_at: null, data: { attributes: { payment_type: "single" } } },
      ],
      stripeCharges: [
        { stripe_charge_id: "ch_ada", stripe_customer_id: "cus_ada", amount: 50000, amount_refunded: 0, status: "succeeded", paid: true, created_at_stripe: "2026-02-01T15:00:05Z", description: "Spring Retreat", data: { metadata: { kjb_offer_id: "o_ticket" } } },
        // Bea paid under another email: a second Stripe customer, not linked to her, under an alias of hers.
        { stripe_charge_id: "ch_bea", stripe_customer_id: "cus_other", amount: 50000, amount_refunded: 0, status: "succeeded", paid: true, created_at_stripe: "2026-02-02T15:00:05Z", description: "Spring Retreat", data: { metadata: { kjb_offer_id: "o_ticket" } } },
      ],
      stripeCustomers: [
        { stripe_customer_id: "cus_ada", email: "ada@example.test" },
        { stripe_customer_id: "cus_other", email: "Bea.Old@Example.test" },
      ],
      emailAliases: [{ id: "ema_AAAAAAAAAAA1", memberId: BEA, alias_email: "bea.old@example.test", canonical_email: "bea@example.test", active: true }],
      eventOffers: [{ event_id: EVENT, kajabi_offer_id: "o_ticket" }],
      eventAttendees: [{ id: "a1", event_id: EVENT, member_id: ADA, created_at: "2026-02-03T00:00:00Z", created_by: null }],
      eventNotAttending: [],
    } as never);

  it("leaves a purchase missing its payment when the charge's Stripe customer belongs to no member", async () => {
    const data = purchaseDataset();
    data.emailAliases = [];
    const bea = (await loadBillingOverview(createInMemoryRepos(data))).schedules.find((s) => s.memberId === BEA && s.purchaseType === "event")!;
    expect(bea.rows.map((r) => r.status)).toEqual(["missing_payment"]);
  });

  describe("two members buy the same offer the same day, and only one pays", () => {
    // Bea was granted the ticket at the full price (no Stripe payment); Ada's charge is the only one that day.
    const sameDay = () => {
      const data = purchaseDataset();
      const purchases = data.kajabiPurchases as unknown as Array<{ kajabi_purchase_id: string; created_at_kajabi: string }>;
      purchases.find((p) => p.kajabi_purchase_id === "p_bea")!.created_at_kajabi = "2026-02-01T15:00:00Z";
      data.stripeCharges = data.stripeCharges.filter((c) => c.stripe_charge_id !== "ch_bea");
      return data;
    };
    const holders = (schedules: { memberId: string; rows: { transactions: { invoiceId: string }[] }[] }[]) =>
      schedules.filter((s) => s.rows.some((r) => r.transactions.some((t) => t.invoiceId === "ch_ada"))).map((s) => s.memberId);

    it("gives the charge to the payer only in the overview", async () => {
      const overview = await loadBillingOverview(createInMemoryRepos(sameDay()));
      expect(overview.schedules.find((s) => s.memberId === ADA && s.purchaseType === "event")!.rows.map((r) => r.status)).toEqual(["paid"]);
      expect(overview.schedules.find((s) => s.memberId === BEA && s.purchaseType === "event")!.rows.map((r) => r.status)).toEqual(["missing_payment"]);
      expect(holders(overview.schedules)).toEqual([ADA]);
    });

    it("never shows the payer's charge on the other member's own view", async () => {
      const repos = createInMemoryRepos(sameDay());
      const schedules = await loadMemberSchedules(repos, { id: BEA, status: "active" }, ["cus_bea_new"], [], []);
      const events = schedules.filter((s) => s.purchaseType === "event");
      expect(events.map((s) => [s.memberId, s.rows.map((r) => r.status)])).toEqual([[BEA, ["missing_payment"]]]);
      expect(holders(schedules)).toEqual([]);
    });

    it("drops a customer the view lists that is linked to another member", async () => {
      const repos = createInMemoryRepos(sameDay());
      const schedules = await loadMemberSchedules(repos, { id: BEA, status: "active" }, ["cus_ada"], [], []);
      expect(holders(schedules)).toEqual([]);
    });
  });

  it("lines each purchase up with the charge Kajabi made, when its Stripe customer is the member's (linked, or under one of her emails), in the overview", async () => {
    const overview = await loadBillingOverview(createInMemoryRepos(purchaseDataset()));
    expect(overview.counts.purchases).toBe(2);
    const ada = overview.schedules.find((s) => s.memberId === ADA && s.purchaseType === "event")!;
    expect(ada).toMatchObject({ label: "Spring Retreat", event: { slug: "spring-retreat" }, purchase: { offerName: "Spring Retreat", priceText: "$500.00 one time" } });
    expect(ada.rows.map((r) => r.status)).toEqual(["paid"]);
    // Bea bought but is not attending, and nothing explains the payment.
    const bea = overview.schedules.find((s) => s.memberId === BEA && s.purchaseType === "event")!;
    expect(bea.rows.map((r) => r.status).sort()).toEqual(["paid", "unexplained_payment"]);
    expect(overview.members.get(BEA)).toMatchObject({ name: "Bea Example" });
  });

  it("matches a purchase to a charge that carries only Kajabi's newer metadata (platform_product_ID), and still matches the older shape", async () => {
    const data = purchaseDataset();
    const rows = data.stripeCharges as unknown as Array<{ stripe_charge_id: string; data: unknown }>;
    const newShape = { metadata: { platform_product_ID: "o_ticket", platform_order_ID: "ord_1", platform_product_name: "Spring Retreat", kjb_order_checkout_id: "co_1" } };
    rows.find((c) => c.stripe_charge_id === "ch_ada")!.data = newShape;
    const overview = await loadBillingOverview(createInMemoryRepos(data));
    const ada = overview.schedules.find((s) => s.memberId === ADA && s.purchaseType === "event")!;
    expect(ada.rows.map((r) => r.status)).toEqual(["paid"]);
    expect(ada.rows.some((r) => r.status === "missing_payment")).toBe(false);
    // Bea's charge (old shape, her second customer, found by her alias email) is still found.
    const bea = overview.schedules.find((s) => s.memberId === BEA && s.purchaseType === "event")!;
    expect(bea.rows.map((r) => r.status)).toContain("paid");
    expect(overview.counts.unrecognisedKajabiCharges).toBe(0);
  });

  it("counts charges with Kajabi metadata but no offer id, so a new shape cannot go quiet", async () => {
    const data = purchaseDataset();
    const rows = data.stripeCharges as unknown as Array<{ stripe_charge_id: string; data: unknown }>;
    rows.find((c) => c.stripe_charge_id === "ch_ada")!.data = { metadata: { platform_product_name: "Spring Retreat", platform_order_ID: "ord_1" } };
    const overview = await loadBillingOverview(createInMemoryRepos(data));
    expect(overview.counts.unrecognisedKajabiCharges).toBe(1);
    const ada = overview.schedules.find((s) => s.memberId === ADA && s.purchaseType === "event")!;
    // The purchase cannot find that charge: this is the symptom the count warns about.
    expect(ada.rows.map((r) => r.status)).toEqual(["missing_payment"]);
  });

  it("reads a sponsored purchase: Ada's ticket with no payment is Comped, not Missing payment", async () => {
    const data = purchaseDataset();
    data.stripeCharges = data.stripeCharges.filter((c) => c.stripe_charge_id !== "ch_ada");
    expect((await loadBillingOverview(createInMemoryRepos(data))).schedules.find((s) => s.memberId === ADA && s.purchaseType === "event")!.rows.map((r) => r.status)).toEqual(["missing_payment"]);
    data.sponsoredAccess.push(sponsoredRow({ member_id: ADA, covers: "event", starts_on: null, kajabi_purchase_id: "p_ada" }));
    const ada = (await loadBillingOverview(createInMemoryRepos(data))).schedules.find((s) => s.memberId === ADA && s.purchaseType === "event")!;
    expect(ada.rows.map((r) => [r.status, r.needsAttention])).toEqual([["comped", false]]);
  });

  it("gives one member's view the same purchases, and only theirs", async () => {
    const repos = createInMemoryRepos(purchaseDataset());
    const schedules = await loadMemberSchedules(repos, { id: ADA, status: "active" }, ["cus_ada"], [], await repos.billing.stripeCharges({ customerIds: ["cus_ada"] }));
    const events = schedules.filter((s) => s.purchaseType === "event");
    expect(events).toHaveLength(1);
    expect(events[0].memberId).toBe(ADA);
  });
});

describe("other products' overdue invoices", () => {
  useFakeClock(NOW);
  const planInvoice = (id: string, createdAt: string, dueDate: string) =>
    invoice(id, "cus_bea", createdAt, { stripe_product_id: "prod_x", stripe_subscription_id: "sub_plan", status: "open", amount_paid: 0, amount_due: 15400, due_date: dueDate, collection_method: "send_invoice" });
  /** Bea also pays a retreat balance on a plan staff made by hand in Stripe: two emailed invoices, never paid, and one not due yet. */
  const withPlan = () => {
    const data = dataset();
    data.stripeSubscriptions.push({ stripe_subscription_id: "sub_plan", stripe_customer_id: "cus_bea", status: "past_due", created_at_stripe: "2026-02-01T15:00:00Z", data: { collection_method: "send_invoice" } } as never);
    data.stripeInvoices.push(
      planInvoice("in_p1", "2026-02-01T15:00:00Z", "2026-03-03T15:00:00Z") as never,
      planInvoice("in_p2", "2026-03-01T15:00:00Z", "2026-03-31T15:00:00Z") as never,
      planInvoice("in_p3", "2026-05-01T15:00:00Z", "2026-06-01T15:00:00Z") as never
    );
    return data;
  };

  it("adds a block for the plan to the overview, named after the Stripe product, and leaves the membership rows as they were", async () => {
    const overview = await loadBillingOverview(createInMemoryRepos(withPlan()));
    const bea = overview.schedules.filter((s) => s.memberId === BEA);
    expect(bea.map((s) => s.purchaseType)).toEqual(["membership", "other"]);
    // The membership rows are the same whether the plan's invoices are overdue or paid.
    const paid = withPlan();
    for (const i of paid.stripeInvoices) if (i.stripe_product_id === "prod_x") Object.assign(i, { status: "paid", amount_paid: 15400 });
    const settled = (await loadBillingOverview(createInMemoryRepos(paid))).schedules.filter((s) => s.memberId === BEA);
    expect(settled.map((s) => s.purchaseType)).toEqual(["membership"]);
    expect(bea[0].rows).toEqual(settled[0].rows);
    const plan = bea[1];
    expect(plan.label).toBe("A Retreat");
    expect(plan.rows).toHaveLength(1);
    expect(plan.rows[0]).toMatchObject({ status: "invoice_overdue", needsAttention: true, expectedAmountCents: 30800, expectedDate: "2026-03-03" });
    expect(plan.rows[0].transactions.map((t) => t.invoiceId)).toEqual(["in_p1", "in_p2"]);
    expect(plan.rows[0].reason).toContain("Stripe emails these invoices and never charges a card");
  });

  it("gives one member's view the same block", async () => {
    const repos = createInMemoryRepos(withPlan());
    const invoices = await repos.billing.stripeInvoices({ customerIds: ["cus_bea"] });
    const schedules = await loadMemberSchedules(repos, { id: BEA, status: "active" }, ["cus_bea"], invoices, []);
    expect(schedules.map((s) => [s.purchaseType, s.label])).toEqual([
      ["membership", "Membership"],
      ["other", "A Retreat"],
    ]);
  });

  it("leaves out membership invoices and invoices a Kajabi purchase already shows", async () => {
    const repos = createInMemoryRepos(withPlan());
    const open = { stripeCustomerId: "cus_bea", stripeSubscriptionId: null, status: "open", amountDueCents: 4700, amountPaidCents: 0, currency: "usd", createdAt: "2026-04-01T15:00:00Z", attemptCount: 1, stripeChargeId: null };
    const claimedTx = { invoiceId: "in_claimed", chargeIds: [], day: "2026-04-01", billedCents: 4700, keptCents: 0, refundedCents: 0, invoiceStatus: "open", failureCodes: [], attempts: 1 };
    const shown = [
      { purchaseType: "event" as const, label: "Spring Retreat", memberId: BEA, start: null, end: null, notes: [], rows: [{ key: "k", expectedDate: null, expectedAmountCents: null, month: "2026-04", status: "open" as const, reason: "", needsAttention: false, cause: null, currency: "usd", transactions: [claimedTx] }] },
    ];
    const scope = {
      today: "2026-05-20",
      members: [{ id: BEA, status: "active", stripeCustomerIds: ["cus_bea"] }],
      invoices: [
        { ...open, stripeInvoiceId: "in_member", stripeProductId: "prod_m" },
        { ...open, stripeInvoiceId: "in_claimed", stripeProductId: "prod_x" },
      ],
      charges: [],
      subscriptions: [],
      membershipProductIds: new Set(["prod_m"]),
      shown,
    };
    expect(await loadOtherProductSchedules(repos, scope)).toEqual([]);
    // The same invoice, not claimed by any purchase, is flagged.
    expect((await loadOtherProductSchedules(repos, { ...scope, shown: [] })).map((s) => s.label)).toEqual(["A Retreat"]);
  });
});

describe("a Stripe product linked to an event", () => {
  useFakeClock(NOW);
  const EVENT = "evt_AAAAAAAAAAA1";
  const planInvoice = (id: string, createdAt: string, dueDate: string, extra: Record<string, unknown> = {}) =>
    invoice(id, "cus_bea", createdAt, { stripe_product_id: "prod_x", stripe_subscription_id: "sub_plan", status: "open", amount_paid: 0, amount_due: 15400, due_date: dueDate, collection_method: "send_invoice", ...extra });
  /** Bea pays the retreat on a plan made by hand in Stripe and linked to the event: one paid instalment, two overdue. */
  const linked = (link = true) => {
    const base = dataset();
    return new InMemoryDataset({
      ...eventSeed([{ id: EVENT, title: "Spring Retreat", slug: "spring-retreat", starts_at: "2026-06-10" }]),
      members: base.members,
      stripeProducts: base.stripeProducts,
      stripeSubscriptions: [
        ...base.stripeSubscriptions,
        { stripe_subscription_id: "sub_plan", stripe_customer_id: "cus_bea", status: "past_due", created_at_stripe: "2026-02-01T15:00:00Z", data: { collection_method: "send_invoice" } },
      ],
      stripeInvoices: [
        ...base.stripeInvoices,
        planInvoice("in_p0", "2026-01-01T15:00:00Z", "2026-01-31T15:00:00Z", { status: "paid", amount_paid: 15400, stripe_charge_id: "ch_p0" }),
        planInvoice("in_p1", "2026-02-01T15:00:00Z", "2026-03-03T15:00:00Z"),
        planInvoice("in_p2", "2026-03-01T15:00:00Z", "2026-03-31T15:00:00Z"),
      ],
      stripeCharges: [{ stripe_charge_id: "ch_p0", stripe_customer_id: "cus_bea", stripe_invoice_id: "in_p0", amount: 15400, amount_refunded: 0, status: "succeeded", paid: true, created_at_stripe: "2026-01-01T15:00:00Z", description: null, data: {} }],
      eventStripeProducts: link ? [{ event_id: EVENT, stripe_product_id: "prod_x" }] : [],
      eventAttendees: [{ id: "a1", event_id: EVENT, member_id: BEA, created_at: "2026-02-03T00:00:00Z", created_by: null }],
      eventOffers: [],
      eventNotAttending: [],
    } as never);
  };

  it("shows the plan's invoices under the event in the overview, flags the overdue ones there, and not as an other product", async () => {
    const overview = await loadBillingOverview(createInMemoryRepos(linked()));
    const bea = overview.schedules.filter((s) => s.memberId === BEA);
    expect(bea.map((s) => s.purchaseType)).toEqual(["membership", "event"]);
    const event = bea[1];
    expect(event).toMatchObject({ label: "Spring Retreat", event: { slug: "spring-retreat" }, purchase: { offerName: "A Retreat", status: "past due" } });
    expect(event.rows.map((r) => [r.status, r.needsAttention, r.transactions.map((t) => t.invoiceId)])).toEqual([
      ["paid", false, ["in_p0"]],
      ["invoice_overdue", true, ["in_p1", "in_p2"]],
      // A one-off invoice for the same product (the dataset's in_bx) is a payment for the event too.
      ["paid", false, ["in_bx"]],
    ]);
    expect(event.rows[1]).toMatchObject({ cause: "event", expectedAmountCents: 30800 });
    // Bea attends and paid through the product: no "Missing payment".
    expect(event.rows.some((r) => r.status === "missing_payment")).toBe(false);
  });

  it("keeps the other-product behavior for the same product when it is linked to no event", async () => {
    const bea = (await loadBillingOverview(createInMemoryRepos(linked(false)))).schedules.filter((s) => s.memberId === BEA);
    expect(bea.map((s) => s.purchaseType)).toEqual(["membership", "other"]);
  });

  it("gives one member's view the same event block and no other product", async () => {
    const repos = createInMemoryRepos(linked());
    const invoices = await repos.billing.stripeInvoices({ customerIds: ["cus_bea"] });
    const charges = await repos.billing.stripeCharges({ customerIds: ["cus_bea"] });
    const schedules = await loadMemberSchedules(repos, { id: BEA, status: "active" }, ["cus_bea"], invoices, charges);
    expect(schedules.map((s) => [s.purchaseType, s.label])).toEqual([
      ["membership", "Membership"],
      ["event", "Spring Retreat"],
    ]);
  });

  it("leaves a linked product's invoices out of the other products even when no block shows them", async () => {
    const repos = createInMemoryRepos(linked());
    const open = { stripeCustomerId: "cus_bea", stripeSubscriptionId: null, status: "open", amountDueCents: 4700, amountPaidCents: 0, currency: "usd", createdAt: "2026-04-01T15:00:00Z", attemptCount: 1, stripeChargeId: null };
    const scope = { today: "2026-05-20", members: [{ id: BEA, status: "active", stripeCustomerIds: ["cus_bea"] }], invoices: [{ ...open, stripeInvoiceId: "in_x", stripeProductId: "prod_x" }], charges: [], subscriptions: [], membershipProductIds: new Set(["prod_m"]), shown: [] };
    expect(await loadOtherProductSchedules(repos, { ...scope, eventProductIds: new Set(["prod_x"]) })).toEqual([]);
    expect((await loadOtherProductSchedules(repos, scope)).map((s) => s.label)).toEqual(["A Retreat"]);
  });
});

describe("catch-up links in the loaders", () => {
  useFakeClock(NOW);

  // Ada's April invoice went unpaid; on May 14 a $47 invoice made by hand (no subscription) was paid.
  const withCatchUp = () => {
    const data = dataset();
    data.stripeInvoices = data.stripeInvoices.filter((i) => i.stripe_customer_id !== "cus_ada");
    data.stripeInvoices.push(
      ...([
        invoice("in_a1", "cus_ada", "2026-03-09T15:00:00Z", { stripe_subscription_id: "sub_ada" }),
        invoice("in_a2", "cus_ada", "2026-04-09T15:00:00Z", { stripe_subscription_id: "sub_ada", status: "open", amount_paid: 0 }),
        invoice("in_a3", "cus_ada", "2026-05-09T15:00:00Z", { stripe_subscription_id: "sub_ada" }),
        invoice("in_hand", "cus_ada", "2026-05-14T15:00:00Z", { stripe_subscription_id: null }),
      ] as never[])
    );
    return data;
  };
  const link = { id: "bset_AAAAAAAAAAA1", member_id: ADA, settling_invoice_id: "in_hand", settled_invoice_id: "in_a2", settling_amount_cents: 4700, settled_amount_cents: 4700, confirmed_by: null, confirmed_at: "2026-05-15T00:00:00Z", revoked_by: null, revoked_at: null };
  const catchUpRow = (rows: { transactions: { invoiceId: string }[] }[]) => rows.find((r) => r.transactions.some((t) => t.invoiceId === "in_hand")) as unknown as { status: string; catchUpSuggestion?: unknown; catchUpLink?: unknown };

  it("suggests the link in the overview until staff confirm it, then settles the month", async () => {
    const data = withCatchUp();
    const before = (await loadBillingOverview(createInMemoryRepos(data))).schedules.find((s) => s.memberId === ADA)!;
    expect(catchUpRow(before.rows)).toMatchObject({ status: "unexpected", catchUpSuggestion: { settlingInvoiceId: "in_hand" } });
    data.billingSettlements.push(link);
    const after = (await loadBillingOverview(createInMemoryRepos(data))).schedules.find((s) => s.memberId === ADA)!;
    expect(catchUpRow(after.rows)).toMatchObject({ status: "paid", catchUpLink: { settlingInvoiceId: "in_hand" } });
    expect(after.rows.find((r) => r.expectedDate === "2026-04-09")?.status).toBe("paid");
  });

  it("reads the member's own links on their view, and not a revoked one", async () => {
    const data = withCatchUp();
    const repos = createInMemoryRepos(data);
    const invoices = await repos.billing.stripeInvoices({ customerIds: ["cus_ada"] });
    data.billingSettlements.push(link);
    const [settled] = await loadMemberSchedules(repos, { id: ADA, status: "active" }, ["cus_ada"], invoices, []);
    expect(catchUpRow(settled.rows)).toMatchObject({ status: "paid" });
    data.billingSettlements[0] = { ...link, revoked_at: "2026-05-16T00:00:00Z", revoked_by: "user-1" };
    const [undone] = await loadMemberSchedules(repos, { id: ADA, status: "active" }, ["cus_ada"], invoices, []);
    expect(catchUpRow(undone.rows)).toMatchObject({ status: "unexpected" });
  });
});
