import { describe, it, expect, beforeEach } from "vitest";
import type {
  BillingRepository,
  KajabiContactSeed,
  KajabiCustomerSeed,
  KajabiOfferSeed,
  KajabiPurchaseSeed,
  StripeCustomerSeed,
  StripeProductSeed,
  StripeSubscriptionSeed,
  StripeInvoiceSeed,
  StripeChargeSeed,
} from "@/lib/data/billing";

export type BillingSeed = {
  kajabiContacts?: KajabiContactSeed[];
  kajabiCustomers?: KajabiCustomerSeed[];
  kajabiPurchases?: KajabiPurchaseSeed[];
  kajabiOffers?: KajabiOfferSeed[];
  stripeCustomers?: StripeCustomerSeed[];
  stripeProducts?: StripeProductSeed[];
  stripeSubscriptions?: StripeSubscriptionSeed[];
  stripeInvoices?: StripeInvoiceSeed[];
  stripeCharges?: StripeChargeSeed[];
};

/** The tables the imports write to, by name. */
export type BillingTable =
  | "kajabi_contacts"
  | "kajabi_customers"
  | "kajabi_purchases"
  | "kajabi_offers"
  | "kajabi_members"
  | "stripe_customers"
  | "stripe_products"
  | "stripe_subscriptions"
  | "stripe_invoices"
  | "stripe_charges"
  | "subscription_history";

export type BillingContractContext = {
  repo: () => BillingRepository;
  /** A string no other run has used (ids, emails and names are unique across the tables). */
  unique: (label: string) => string;
  /** Replaces the rows this context made with these. */
  seed: (rows: BillingSeed) => Promise<void>;
  /** The stored rows of a table whose `column` is one of `values` (what a write left behind), read without the repository. */
  stored: (table: BillingTable, column: string, values: string[]) => Promise<Record<string, unknown>[]>;
  /** Removes what the writes in this context stored (rows whose `column` is one of `values`). */
  removeStored: (table: BillingTable, column: string, values: string[]) => Promise<void>;
};

const at = (iso: string) => Date.parse(iso);

/** Behavior every `BillingRepository` must have; run against the in-memory twin (unit) and Supabase (db). */
export function defineBillingContract(name: string, setup: () => BillingContractContext) {
  describe(`${name} (BillingRepository contract)`, () => {
    let ctx: BillingContractContext;
    beforeEach(() => {
      ctx = setup();
    });

    const email = (label: string) => `${ctx.unique(label).toLowerCase()}@example.test`;
    const mine = <T>(rows: T[], key: (row: T) => string, seeded: string[]) => rows.filter((r) => seeded.includes(key(r)));

    it("reads contacts as references and as full rows, and one contact's record", async () => {
      const a: KajabiContactSeed = { kajabi_contact_id: ctx.unique("c-a"), email: email("a"), name: "Ada Example", data: { attributes: { bio: "hi" } } };
      const b: KajabiContactSeed = { kajabi_contact_id: ctx.unique("c-b"), email: email("b"), name: null };
      await ctx.seed({ kajabiContacts: [b, a] });
      const ids = [a.kajabi_contact_id, b.kajabi_contact_id];

      expect(mine(await ctx.repo().kajabiContacts(), (r) => r.kajabi_contact_id, ids)).toEqual(
        [a, b].sort((x, y) => (x.kajabi_contact_id < y.kajabi_contact_id ? -1 : 1)).map((c) => ({ kajabi_contact_id: c.kajabi_contact_id, email: c.email, name: c.name ?? null }))
      );
      const rows = mine(await ctx.repo().kajabiContactRows(), (r) => r.kajabi_contact_id, ids);
      expect(rows.map((r) => r.kajabi_contact_id)).toEqual([...ids].sort());
      expect(rows.find((r) => r.kajabi_contact_id === a.kajabi_contact_id)?.data).toEqual(a.data);
      expect(await ctx.repo().kajabiContactData(a.kajabi_contact_id)).toEqual(a.data);
      expect(await ctx.repo().kajabiContactsByIds([b.kajabi_contact_id, ctx.unique("nobody"), a.kajabi_contact_id])).toEqual(
        [a, b].sort((x, y) => (x.kajabi_contact_id < y.kajabi_contact_id ? -1 : 1)).map((c) => ({ kajabi_contact_id: c.kajabi_contact_id, email: c.email, name: c.name ?? null }))
      );
      expect(await ctx.repo().kajabiContactsByIds([])).toEqual([]);
      expect(await ctx.repo().kajabiContactData(ctx.unique("nobody"))).toBeNull();
    });

    it("reads every contact past a thousand", async () => {
      const contacts: KajabiContactSeed[] = Array.from({ length: 1050 }, (_, i) => ({
        kajabi_contact_id: ctx.unique(`many-${i}`),
        email: email(`many-${i}`),
      }));
      await ctx.seed({ kajabiContacts: contacts });

      const ids = contacts.map((c) => c.kajabi_contact_id);
      expect(mine(await ctx.repo().kajabiContacts(), (r) => r.kajabi_contact_id, ids)).toHaveLength(1050);
      expect(mine(await ctx.repo().kajabiContactRows(), (r) => r.kajabi_contact_id, ids)).toHaveLength(1050);
    });

    it("says when the newest contact, purchase and subscription was imported", async () => {
      await ctx.seed({
        kajabiContacts: [
          { kajabi_contact_id: ctx.unique("old"), email: email("old"), imported_at: "2090-01-01T00:00:00.000Z" },
          { kajabi_contact_id: ctx.unique("new"), email: email("new"), imported_at: "2091-01-01T00:00:00.000Z" },
        ],
        kajabiPurchases: [{ kajabi_purchase_id: ctx.unique("p"), imported_at: "2091-02-01T00:00:00.000Z" }],
        stripeSubscriptions: [{ stripe_subscription_id: ctx.unique("s"), stripe_customer_id: ctx.unique("cus"), status: "active", imported_at: "2091-03-01T00:00:00.000Z" }],
      });

      expect(at((await ctx.repo().lastKajabiContactImportAt())!)).toBeGreaterThanOrEqual(at("2091-01-01T00:00:00.000Z"));
      expect(at((await ctx.repo().lastKajabiPurchaseImportAt())!)).toBeGreaterThanOrEqual(at("2091-02-01T00:00:00.000Z"));
      expect(at((await ctx.repo().lastStripeSubscriptionImportAt())!)).toBeGreaterThanOrEqual(at("2091-03-01T00:00:00.000Z"));
    });

    it("finds customers by email and by id, with the record and when Kajabi last changed it", async () => {
      const a: KajabiCustomerSeed = { kajabi_customer_id: ctx.unique("k-a"), email: email("ka"), data: { n: 1 }, updated_at_kajabi: "2024-01-01T00:00:00+00:00" };
      const b: KajabiCustomerSeed = { kajabi_customer_id: ctx.unique("k-b"), email: email("kb"), data: { n: 2 }, updated_at_kajabi: "2025-01-01T00:00:00+00:00" };
      const c: KajabiCustomerSeed = { kajabi_customer_id: ctx.unique("k-c"), email: email("kc") };
      await ctx.seed({ kajabiCustomers: [c, b, a] });
      const refs = (cs: KajabiCustomerSeed[]) =>
        [...cs].sort((x, y) => (x.kajabi_customer_id < y.kajabi_customer_id ? -1 : 1)).map((x) => ({ kajabi_customer_id: x.kajabi_customer_id, email: x.email }));

      expect(await ctx.repo().kajabiCustomers({ emails: [a.email, b.email, "nobody@example.test", a.email] })).toEqual(refs([a, b]));
      expect(await ctx.repo().kajabiCustomers({ emails: [] })).toEqual([]);
      expect(await ctx.repo().kajabiCustomers({ customerIds: [c.kajabi_customer_id, a.kajabi_customer_id, ctx.unique("missing")] })).toEqual(refs([a, c]));
      expect(await ctx.repo().kajabiCustomers({ customerIds: [] })).toEqual([]);
      const profiles = await ctx.repo().kajabiCustomerProfilesByEmail([a.email, b.email]);
      expect(profiles.map((p) => p.data)).toEqual([{ n: 1 }, { n: 2 }]);
      expect(profiles.map((p) => at(p.updated_at_kajabi!))).toEqual([at("2024-01-01T00:00:00Z"), at("2025-01-01T00:00:00Z")]);

      const ids = [a, b, c].map((x) => x.kajabi_customer_id);
      expect(mine(await ctx.repo().kajabiCustomers(), (r) => r.kajabi_customer_id, ids)).toEqual(refs([a, b, c]));
      expect(mine(await ctx.repo().kajabiCustomerRows(), (r) => r.kajabi_customer_id, ids).map((r) => r.email)).toEqual(refs([a, b, c]).map((r) => r.email));
    });

    it("looks customers up past one chunk of ids and emails", async () => {
      const customers: KajabiCustomerSeed[] = Array.from({ length: 250 }, (_, i) => ({
        kajabi_customer_id: ctx.unique(`bulk-${i}`),
        email: email(`bulk-${i}`),
      }));
      await ctx.seed({ kajabiCustomers: customers });

      expect(await ctx.repo().kajabiCustomers({ customerIds: customers.map((c) => c.kajabi_customer_id) })).toHaveLength(250);
      expect(await ctx.repo().kajabiCustomers({ emails: customers.map((c) => c.email) })).toHaveLength(250);
      expect(await ctx.repo().kajabiCustomerProfilesByEmail(customers.map((c) => c.email))).toHaveLength(250);
    });

    it("reads offers by name and by id, their names and the full rows", async () => {
      const a: KajabiOfferSeed = { kajabi_offer_id: ctx.unique("o-a"), name: `${ctx.unique("Zeta")} Membership`, data: { attributes: { subscription: true } }, trial_period_days: 7 };
      const b: KajabiOfferSeed = { kajabi_offer_id: ctx.unique("o-b"), name: `${ctx.unique("Alpha")} Program`, trial_period_days: null };
      const c: KajabiOfferSeed = { kajabi_offer_id: ctx.unique("o-c"), name: null };
      await ctx.seed({ kajabiOffers: [a, b, c] });

      expect(await ctx.repo().kajabiOffersByName([a.name!, "No such offer"])).toEqual([{ kajabi_offer_id: a.kajabi_offer_id, name: a.name }]);
      expect(await ctx.repo().kajabiOffersByName([])).toEqual([]);
      expect(await ctx.repo().kajabiOffersByIds([a.kajabi_offer_id, c.kajabi_offer_id, ctx.unique("missing")])).toEqual(
        [a, c]
          .sort((x, y) => (x.kajabi_offer_id < y.kajabi_offer_id ? -1 : 1))
          .map((o) => ({ kajabi_offer_id: o.kajabi_offer_id, name: o.name ?? null, data: o.data ?? {}, trial_period_days: o.trial_period_days ?? null }))
      );
      expect(await ctx.repo().kajabiOffersByIds([])).toEqual([]);
      const names = (await ctx.repo().kajabiOfferNames()).filter((n) => n === a.name || n === b.name);
      expect(names).toEqual([b.name, a.name]);
      expect((await ctx.repo().kajabiOfferNames()).every((n) => !!n)).toBe(true);
      const rows = mine(await ctx.repo().kajabiOfferRows(), (r) => r.kajabi_offer_id, [a, b, c].map((o) => o.kajabi_offer_id));
      expect(rows).toHaveLength(3);
      expect(rows.find((r) => r.kajabi_offer_id === a.kajabi_offer_id)?.trial_period_days).toBe(7);
    });

    it("reads purchases by offer, creation time, customer and status", async () => {
      const offerA = ctx.unique("offer-a");
      const offerB = ctx.unique("offer-b");
      const cust1 = ctx.unique("cust-1");
      const cust2 = ctx.unique("cust-2");
      const purchase = (label: string, extra: Partial<KajabiPurchaseSeed>): KajabiPurchaseSeed => ({ kajabi_purchase_id: ctx.unique(label), ...extra });
      const p1 = purchase("p1", { kajabi_offer_id: offerA, kajabi_customer_id: cust1, status: "active", created_at_kajabi: "2024-03-01T00:00:00+00:00", data: { x: 1 } });
      const p2 = purchase("p2", { kajabi_offer_id: offerA, kajabi_customer_id: cust2, status: "canceled", created_at_kajabi: "2024-01-01T00:00:00+00:00", deactivated_at: "2024-02-01T00:00:00+00:00" });
      const p3 = purchase("p3", { kajabi_offer_id: offerB, kajabi_customer_id: cust1, status: "active", created_at_kajabi: "2025-01-01T00:00:00+00:00" });
      const p4 = purchase("p4", { kajabi_offer_id: offerB, kajabi_customer_id: cust2, status: "active", created_at_kajabi: null });
      await ctx.seed({ kajabiPurchases: [p1, p2, p3, p4] });
      const idsOf = (rows: { kajabi_purchase_id: string }[]) => rows.map((r) => r.kajabi_purchase_id);
      const sorted = (...ps: KajabiPurchaseSeed[]) => ps.map((p) => p.kajabi_purchase_id).sort();

      expect(idsOf(await ctx.repo().kajabiPurchaseRows({ offerIds: [offerA] }))).toEqual(sorted(p1, p2));
      expect(idsOf(await ctx.repo().kajabiPurchaseRows({ offerIds: [offerA, offerB], stillActive: true }))).toEqual(sorted(p1, p3, p4));
      expect(await ctx.repo().kajabiPurchaseRows({ offerIds: [] })).toEqual([]);
      expect((await ctx.repo().kajabiPurchaseRows({ offerIds: [offerA] })).find((r) => r.kajabi_purchase_id === p1.kajabi_purchase_id)?.data).toEqual({ x: 1 });
      expect(idsOf(mine(await ctx.repo().kajabiPurchaseRows(), (r) => r.kajabi_purchase_id, sorted(p1, p2, p3, p4)))).toEqual(sorted(p1, p2, p3, p4));

      expect(idsOf(await ctx.repo().kajabiPurchases({ offerIds: [offerB] }))).toEqual(sorted(p3, p4));
      // `created_at >= x` does not match a purchase with no creation time.
      expect(idsOf(await ctx.repo().kajabiPurchases({ offerIds: [offerA, offerB], createdSince: "2024-03-01T00:00:00Z" }))).toEqual(sorted(p1, p3));
      expect(await ctx.repo().kajabiPurchases({ offerIds: [] })).toEqual([]);
      const summary = (await ctx.repo().kajabiPurchases({ offerIds: [offerA] })).find((r) => r.kajabi_purchase_id === p2.kajabi_purchase_id)!;
      expect(summary).toMatchObject({ kajabi_customer_id: cust2, kajabi_offer_id: offerA, status: "canceled" });
      expect(summary).not.toHaveProperty("data");
      expect(at(summary.deactivated_at!)).toBe(at("2024-02-01T00:00:00Z"));
      expect(mine(await ctx.repo().kajabiPurchases(), (r) => r.kajabi_purchase_id, sorted(p1, p2, p3, p4))).toHaveLength(4);

      // Oldest first, a purchase with no creation time last.
      expect(idsOf(await ctx.repo().kajabiPurchasesByCustomers([cust1, cust2, ctx.unique("none")]))).toEqual([p2, p1, p3, p4].map((p) => p.kajabi_purchase_id));
      expect(await ctx.repo().kajabiPurchasesByCustomers([])).toEqual([]);
    });

    it("lists the customers with an active purchase", async () => {
      const [c1, c2, c3] = [ctx.unique("c1"), ctx.unique("c2"), ctx.unique("c3")];
      await ctx.seed({
        kajabiPurchases: [
          { kajabi_purchase_id: ctx.unique("a"), kajabi_customer_id: c1, status: "active" },
          { kajabi_purchase_id: ctx.unique("b"), kajabi_customer_id: c1, status: "active" },
          { kajabi_purchase_id: ctx.unique("c"), kajabi_customer_id: c2, status: "canceled" },
          { kajabi_purchase_id: ctx.unique("d"), kajabi_customer_id: null, status: "active" },
        ],
      });

      expect([...(await ctx.repo().activeKajabiPurchaseCustomerIds([c1, c2, c3]))]).toEqual([c1]);
      expect(await ctx.repo().activeKajabiPurchaseCustomerIds([])).toEqual(new Set());
      const all = await ctx.repo().activeKajabiPurchaseCustomerIds();
      expect(all.has(c1)).toBe(true);
      expect(all.has(c2)).toBe(false);
    });

    it("reads Stripe customers, with the record or filtered by email", async () => {
      const a: StripeCustomerSeed = { stripe_customer_id: ctx.unique("cus-a"), email: email("sa"), name: "Ada Example", created_at_stripe: "2024-01-01T00:00:00+00:00", data: { name: "Ada Example" } };
      const b: StripeCustomerSeed = { stripe_customer_id: ctx.unique("cus-b"), email: null };
      await ctx.seed({ stripeCustomers: [b, a] });
      const ids = [a.stripe_customer_id, b.stripe_customer_id];

      expect(mine(await ctx.repo().stripeCustomers(), (r) => r.stripe_customer_id, ids)).toEqual([
        { stripe_customer_id: a.stripe_customer_id, email: a.email, name: "Ada Example", created_at_stripe: "2024-01-01T00:00:00+00:00" },
        { stripe_customer_id: b.stripe_customer_id, email: null, name: null, created_at_stripe: null },
      ].sort((x, y) => (x.stripe_customer_id < y.stripe_customer_id ? -1 : 1)));
      expect(await ctx.repo().stripeCustomers({ emails: [a.email!, "nobody@example.test"] })).toEqual([{ stripe_customer_id: a.stripe_customer_id, email: a.email, name: "Ada Example", created_at_stripe: "2024-01-01T00:00:00+00:00" }]);
      expect(await ctx.repo().stripeCustomers({ emails: [] })).toEqual([]);
      // By Stripe customer id, a customer without an email included; with both filters, either one matches, each customer once.
      expect(await ctx.repo().stripeCustomers({ ids: [b.stripe_customer_id, ctx.unique("cus-none")] })).toEqual([{ stripe_customer_id: b.stripe_customer_id, email: null, name: null, created_at_stripe: null }]);
      expect((await ctx.repo().stripeCustomers({ ids: [a.stripe_customer_id, b.stripe_customer_id], emails: [a.email!] })).map((r) => r.stripe_customer_id)).toEqual([...ids].sort());
      expect(await ctx.repo().stripeCustomers({ ids: [] })).toEqual([]);
      const withData = mine(await ctx.repo().stripeCustomersWithData(), (r) => r.stripe_customer_id, ids);
      expect(withData.find((r) => r.stripe_customer_id === a.stripe_customer_id)).toEqual({ stripe_customer_id: a.stripe_customer_id, email: a.email, data: { name: "Ada Example" } });
    });

    it("finds Stripe products by name", async () => {
      const a: StripeProductSeed = { stripe_product_id: ctx.unique("prod-a"), name: ctx.unique("Membership A") };
      const b: StripeProductSeed = { stripe_product_id: ctx.unique("prod-b"), name: ctx.unique("Retreat") };
      await ctx.seed({ stripeProducts: [b, a] });

      expect(await ctx.repo().stripeProductsByName([a.name, "No such product"])).toEqual([{ stripe_product_id: a.stripe_product_id, name: a.name }]);
      expect((await ctx.repo().stripeProductsByName([a.name, b.name])).map((p) => p.stripe_product_id)).toEqual([a.stripe_product_id, b.stripe_product_id].sort());
      expect(await ctx.repo().stripeProductsByName([])).toEqual([]);
      expect(await ctx.repo().stripeProductsByIds([b.stripe_product_id, "no-such-product"])).toEqual([{ stripe_product_id: b.stripe_product_id, name: b.name }]);
      expect(await ctx.repo().stripeProductsByIds([])).toEqual([]);
    });

    it("reads every Stripe product with its record", async () => {
      const a: StripeProductSeed = { stripe_product_id: ctx.unique("prod-a"), name: ctx.unique("Retreat Balance"), active: false, data: { default_price: "price_1" } };
      await ctx.seed({ stripeProducts: [a] });

      const found = (await ctx.repo().stripeProductRows()).find((p) => p.stripe_product_id === a.stripe_product_id);
      expect(found).toEqual({ stripe_product_id: a.stripe_product_id, name: a.name, active: false, data: { default_price: "price_1" } });
    });

    it("reads Stripe subscriptions by status and by customer", async () => {
      const [cus1, cus2] = [ctx.unique("cus1"), ctx.unique("cus2")];
      const sub = (label: string, customer: string, extra: Partial<StripeSubscriptionSeed> = {}): StripeSubscriptionSeed => ({
        stripe_subscription_id: ctx.unique(label),
        stripe_customer_id: customer,
        ...extra,
      });
      const s1 = sub("s1", cus1, { status: "active", created_at_stripe: "2024-01-01T00:00:00+00:00", data: { trial_end: 1 } });
      const s2 = sub("s2", cus1, { status: "canceled", canceled_at: "2024-06-01T00:00:00+00:00", created_at_stripe: "2023-01-01T00:00:00+00:00" });
      const s3 = sub("s3", cus2, { status: "trialing" });
      await ctx.seed({ stripeSubscriptions: [s3, s2, s1] });
      const sortedIds = (...ss: StripeSubscriptionSeed[]) => ss.map((s) => s.stripe_subscription_id).sort();

      expect(await ctx.repo().stripeSubscriptionStatuses(["active", "trialing"], [cus1, cus2])).toEqual([
        { stripe_customer_id: cus1, status: "active" },
        { stripe_customer_id: cus2, status: "trialing" },
      ]);
      expect(await ctx.repo().stripeSubscriptionStatuses(["canceled"], [cus1])).toEqual([{ stripe_customer_id: cus1, status: "canceled" }]);
      expect(await ctx.repo().stripeSubscriptionStatuses(["active"], [])).toEqual([]);
      expect((await ctx.repo().stripeSubscriptionStatuses(["trialing"])).some((s) => s.stripe_customer_id === cus2)).toBe(true);

      const active = (await ctx.repo().stripeSubscriptionsWithStatus("active")).filter((s) => s.stripe_customer_id === cus1);
      expect(active).toHaveLength(1);
      expect(active[0]).toMatchObject({ stripe_subscription_id: s1.stripe_subscription_id, status: "active", data: { trial_end: 1 } });

      const trials = await ctx.repo().stripeSubscriptionsByCustomers([cus1, ctx.unique("none")]);
      expect(trials.map((t) => t.stripe_customer_id)).toEqual([cus1, cus1]);
      expect(new Set(trials.map((t) => (t.canceled_at ? at(t.canceled_at) : null)))).toEqual(new Set([null, at("2024-06-01T00:00:00Z")]));
      expect(await ctx.repo().stripeSubscriptionsByCustomers([])).toEqual([]);

      expect(mine(await ctx.repo().stripeSubscriptionRows(), (r) => r.stripe_subscription_id, sortedIds(s1, s2, s3)).map((r) => r.stripe_subscription_id)).toEqual(sortedIds(s1, s2, s3));
    });

    describe("Stripe invoices and charges", () => {
      const inv = (label: string, customer: string, created: string, extra: Partial<StripeInvoiceSeed> = {}): StripeInvoiceSeed => ({
        stripe_invoice_id: ctx.unique(label),
        stripe_customer_id: customer,
        status: "paid",
        created_at_stripe: created,
        ...extra,
      });

      it("reads invoices oldest first, narrowed by customer and date, and grouped per customer", async () => {
        const [cus1, cus2] = [ctx.unique("cus"), ctx.unique("cus")];
        const a = inv("i-a", cus1, "2026-01-01T00:00:00+00:00", { amount_paid: 2500, paid_at: "2026-01-02T00:00:00+00:00" });
        const b = inv("i-b", cus1, "2026-02-01T00:00:00+00:00", { status: "open", amount_due: 2500, amount_remaining: 2500 });
        const c = inv("i-c", cus2, "2026-03-01T00:00:00+00:00");
        await ctx.seed({ stripeInvoices: [c, b, a] });
        const ids = [a, b, c].map((r) => r.stripe_invoice_id);

        expect((await ctx.repo().stripeInvoices({ customerIds: [cus1, cus2] })).map((r) => r.stripe_invoice_id)).toEqual([a, b, c].map((r) => r.stripe_invoice_id));
        expect(await ctx.repo().stripeInvoices({ customerIds: [] })).toEqual([]);
        expect((await ctx.repo().stripeInvoices({ customerIds: [cus1], createdFrom: "2026-02-01T00:00:00+00:00" })).map((r) => r.stripe_invoice_id)).toEqual([b.stripe_invoice_id]);
        expect((await ctx.repo().stripeInvoices({ customerIds: [cus1, cus2], createdTo: "2026-02-01T00:00:00+00:00" })).map((r) => r.stripe_invoice_id)).toEqual([a.stripe_invoice_id]);
        expect(mine(await ctx.repo().stripeInvoices(), (r) => r.stripe_invoice_id, ids)).toHaveLength(3);

        const first = (await ctx.repo().stripeInvoices({ customerIds: [cus1] }))[0];
        expect(first).toMatchObject({ stripe_invoice_id: a.stripe_invoice_id, status: "paid", amount_paid: 2500, amount_due: 0, paid_at: "2026-01-02T00:00:00+00:00", paid_out_of_band: false });

        const grouped = await ctx.repo().stripeInvoicesByCustomers({ customerIds: [cus1, cus2, ctx.unique("none")] });
        expect([...grouped.keys()].sort()).toEqual([cus1, cus2].sort());
        expect(grouped.get(cus1)!.map((r) => r.stripe_invoice_id)).toEqual([a.stripe_invoice_id, b.stripe_invoice_id]);
      });

      it("reads the invoices of some products, whoever the customer is, oldest first", async () => {
        const [prodA, prodB] = [ctx.unique("prod"), ctx.unique("prod")];
        const a = inv("i-pa", ctx.unique("cus"), "2026-01-01T00:00:00+00:00", { stripe_product_id: prodA });
        const b = inv("i-pb", ctx.unique("cus"), "2026-02-01T00:00:00+00:00", { stripe_product_id: prodB, status: "open", amount_remaining: 15400 });
        const c = inv("i-pc", ctx.unique("cus"), "2026-03-01T00:00:00+00:00", { stripe_product_id: ctx.unique("prod") });
        await ctx.seed({ stripeInvoices: [c, b, a] });

        expect((await ctx.repo().stripeInvoicesForProducts([prodB, prodA])).map((r) => r.stripe_invoice_id)).toEqual([a.stripe_invoice_id, b.stripe_invoice_id]);
        expect((await ctx.repo().stripeInvoicesForProducts([prodB]))[0]).toMatchObject({ status: "open", amount_remaining: 15400 });
        expect(await ctx.repo().stripeInvoicesForProducts([])).toEqual([]);
      });

      it("pages past 1000 invoices", async () => {
        const cus = ctx.unique("cus-many");
        const rows = Array.from({ length: 1050 }, (_, i) => inv(`i-many-${i}`, cus, new Date(Date.UTC(2025, 0, 1) + i * 3600_000).toISOString()));
        await ctx.seed({ stripeInvoices: rows });
        const read = await ctx.repo().stripeInvoices({ customerIds: [cus] });
        expect(read).toHaveLength(1050);
        expect(read[0].stripe_invoice_id).toBe(rows[0].stripe_invoice_id);
        expect(read[1049].stripe_invoice_id).toBe(rows[1049].stripe_invoice_id);
      });

      it("reads the succeeded payments without their raw record, with the metadata, oldest first", async () => {
        const cus = ctx.unique("cus-pay");
        const invoice = inv("i-pay", cus, "2092-02-01T00:00:00+00:00", { stripe_subscription_id: ctx.unique("sub-pay") });
        const ok: StripeChargeSeed = { stripe_charge_id: ctx.unique("c-ok"), stripe_customer_id: cus, stripe_invoice_id: invoice.stripe_invoice_id, created_at_stripe: "2092-02-01T00:00:00+00:00", status: "succeeded", amount: 4700, amount_refunded: 700, data: { metadata: { kjb_offer_id: "offer-1" }, other: "x" } };
        const bare: StripeChargeSeed = { stripe_charge_id: ctx.unique("c-bare"), stripe_customer_id: cus, created_at_stripe: "2092-01-01T00:00:00+00:00", status: "succeeded", amount: 2500, amount_refunded: 0, data: {} };
        const failed: StripeChargeSeed = { stripe_charge_id: ctx.unique("c-failed"), stripe_customer_id: cus, created_at_stripe: "2092-03-01T00:00:00+00:00", status: "failed", amount: 4700 };
        await ctx.seed({ stripeInvoices: [invoice], stripeCharges: [ok, failed, bare] });

        const mine = (await ctx.repo().succeededStripePayments()).filter((p) => p.stripe_customer_id === cus);
        expect(mine.map((p) => p.stripe_charge_id)).toEqual([bare.stripe_charge_id, ok.stripe_charge_id]);
        expect(mine[1]).toEqual({ stripe_charge_id: ok.stripe_charge_id, stripe_customer_id: cus, stripe_invoice_id: invoice.stripe_invoice_id, amount: 4700, amount_refunded: 700, created_at_stripe: expect.any(String), metadata: { kjb_offer_id: "offer-1" } });
        expect(mine[0].metadata).toBeNull();
        expect(mine[0].stripe_invoice_id).toBeNull();
      });

      it("says which subscription each invoice billed, leaving out invoices of no subscription", async () => {
        const cus = ctx.unique("cus-isub");
        const sub = ctx.unique("sub-isub");
        const billed = inv("i-billed", cus, "2092-04-01T00:00:00+00:00", { stripe_subscription_id: sub });
        const oneOff = inv("i-oneoff", cus, "2092-04-02T00:00:00+00:00", { stripe_subscription_id: null });
        await ctx.seed({ stripeInvoices: [billed, oneOff] });

        const read = await ctx.repo().stripeInvoiceSubscriptions();
        expect(read).toContainEqual({ stripe_invoice_id: billed.stripe_invoice_id, stripe_subscription_id: sub });
        expect(read.some((r) => r.stripe_invoice_id === oneOff.stripe_invoice_id)).toBe(false);
      });

      it("reads charges, and says when the newest invoice and charge were created", async () => {
        const cus = ctx.unique("cus-chg");
        const x: StripeChargeSeed = { stripe_charge_id: ctx.unique("c-x"), stripe_customer_id: cus, created_at_stripe: "2091-05-01T00:00:00+00:00", status: "failed", paid: false, failure_code: "card_declined" };
        const y: StripeChargeSeed = { stripe_charge_id: ctx.unique("c-y"), stripe_customer_id: cus, created_at_stripe: "2091-04-01T00:00:00+00:00", amount: 2500, refunded: true, amount_refunded: 2500 };
        const z: StripeChargeSeed = { stripe_charge_id: ctx.unique("c-z"), stripe_customer_id: null, created_at_stripe: "2091-03-01T00:00:00+00:00" };
        const i = inv("i-new", cus, "2091-06-01T00:00:00+00:00");
        // Charges Kajabi made for an offer carry its id in the metadata, whoever the customer is.
        const offer = ctx.unique("offer");
        const k1: StripeChargeSeed = { stripe_charge_id: ctx.unique("c-k1"), stripe_customer_id: ctx.unique("cus-k"), created_at_stripe: "2091-02-01T00:00:00+00:00", data: { metadata: { kjb_offer_id: offer } } };
        const k2: StripeChargeSeed = { stripe_charge_id: ctx.unique("c-k2"), stripe_customer_id: null, created_at_stripe: "2091-01-01T00:00:00+00:00", data: { metadata: { kjb_offer_id: offer } } };
        const k3: StripeChargeSeed = { stripe_charge_id: ctx.unique("c-k3"), stripe_customer_id: ctx.unique("cus-k"), created_at_stripe: "2091-01-15T00:00:00+00:00", data: { metadata: { kjb_offer_id: "another-offer" } } };
        // Kajabi's newer shape (from July 2026): the offer id is `platform_product_ID`, and `platform_order_ID` is not an offer.
        const k4: StripeChargeSeed = { stripe_charge_id: ctx.unique("c-k4"), stripe_customer_id: ctx.unique("cus-k"), created_at_stripe: "2091-01-20T00:00:00+00:00", data: { metadata: { platform_product_ID: offer, platform_order_ID: offer } } };
        const k5: StripeChargeSeed = { stripe_charge_id: ctx.unique("c-k5"), stripe_customer_id: ctx.unique("cus-k"), created_at_stripe: "2091-01-25T00:00:00+00:00", data: { metadata: { platform_product_ID: "another-offer", platform_order_ID: offer } } };
        await ctx.seed({ stripeCharges: [x, y, z, k1, k2, k3, k4, k5], stripeInvoices: [i] });

        expect((await ctx.repo().stripeCharges({ customerIds: [cus] })).map((r) => r.stripe_charge_id)).toEqual([y.stripe_charge_id, x.stripe_charge_id]);
        expect(await ctx.repo().stripeCharges({ customerIds: [] })).toEqual([]);
        expect((await ctx.repo().stripeCharges({ customerIds: [cus], createdFrom: "2091-05-01T00:00:00+00:00" })).map((r) => r.stripe_charge_id)).toEqual([x.stripe_charge_id]);
        expect((await ctx.repo().stripeCharges({ createdTo: "2091-04-01T00:00:00+00:00" })).map((r) => r.stripe_charge_id)).toContain(z.stripe_charge_id);
        expect((await ctx.repo().stripeCharges({ customerIds: [cus] }))[1]).toMatchObject({ failure_code: "card_declined", paid: false, status: "failed" });
        expect((await ctx.repo().stripeCharges({ customerIds: [cus] }))[0]).toMatchObject({ refunded: true, amount_refunded: 2500, amount: 2500 });

        expect((await ctx.repo().stripeChargesForKajabiOffers([offer])).map((r) => r.stripe_charge_id)).toEqual([k2.stripe_charge_id, k4.stripe_charge_id, k1.stripe_charge_id]);
        // An id with a quote or comma in it neither breaks the filter nor matches anything.
        expect(await ctx.repo().stripeChargesForKajabiOffers(['we"ird,(id)'])).toEqual([]);
        expect(await ctx.repo().stripeChargesForKajabiOffers([])).toEqual([]);

        expect(await ctx.repo().stripeInvoiceIdsWithStatus(["open", "draft"])).toEqual([]);
        expect((await ctx.repo().stripeInvoiceIdsWithStatus(["paid"])).includes(i.stripe_invoice_id)).toBe(true);
        expect(at((await ctx.repo().newestStripeInvoiceCreatedAt())!)).toBeGreaterThanOrEqual(at("2091-06-01T00:00:00+00:00"));
        expect(at((await ctx.repo().newestStripeChargeCreatedAt())!)).toBeGreaterThanOrEqual(at("2091-05-01T00:00:00+00:00"));
      });

      it("names the subscriptions whose every payment was refunded in full", async () => {
        const cus = ctx.unique("cus-ref");
        const [refunded, partly, keptOne, unpaid] = ["sub-ref", "sub-part", "sub-kept", "sub-unpaid"].map((l) => ctx.unique(l));
        const paid = (label: string, subscription: string): StripeInvoiceSeed => ({
          ...inv(label, cus, "2092-01-01T00:00:00+00:00", { amount_paid: 4700 }),
          stripe_subscription_id: subscription,
        });
        const charge = (invoice: StripeInvoiceSeed, extra: Partial<StripeChargeSeed>): StripeChargeSeed => ({
          stripe_charge_id: ctx.unique("c-ref"),
          stripe_customer_id: cus,
          stripe_invoice_id: invoice.stripe_invoice_id,
          amount: 4700,
          ...extra,
        });
        const refundedInvoice = paid("i-ref", refunded);
        const partlyInvoice = paid("i-part", partly);
        const keptFirst = paid("i-kept-1", keptOne);
        const keptSecond = paid("i-kept-2", keptOne);
        const unpaidInvoice = { ...inv("i-unpaid", cus, "2092-01-01T00:00:00+00:00"), stripe_subscription_id: unpaid };
        await ctx.seed({
          stripeInvoices: [refundedInvoice, partlyInvoice, keptFirst, keptSecond, unpaidInvoice],
          stripeCharges: [
            charge(refundedInvoice, { refunded: true, amount_refunded: 4700 }),
            charge(partlyInvoice, { refunded: false, amount_refunded: 1000 }),
            charge(keptFirst, { refunded: true, amount_refunded: 4700 }),
            charge(keptSecond, { refunded: false, amount_refunded: 0 }),
            charge(unpaidInvoice, { refunded: true, amount_refunded: 4700 }),
          ],
        });

        const result = await ctx.repo().fullyRefundedStripeSubscriptionIds();
        expect(result.has(refunded)).toBe(true);
        // Only part of it came back, one payment of two was kept, and one was never paid.
        expect(result.has(partly)).toBe(false);
        expect(result.has(keptOne)).toBe(false);
        expect(result.has(unpaid)).toBe(false);
      });
    });

    describe("the imports' writes", () => {
      const NOW = "2026-10-01T00:00:00.000Z";
      const LATER = "2026-10-02T00:00:00.000Z";
      const one = async (table: BillingTable, column: string, value: string) => {
        const rows = await ctx.stored(table, column, [value]);
        expect(rows).toHaveLength(1);
        return rows[0];
      };

      it("adds Kajabi contacts, and replaces the same contact when imported again", async () => {
        const id = ctx.unique("w-contact");
        const row = { kajabi_contact_id: id, email: email("w1"), name: "Ada Example", data: { v: 1 }, imported_at: NOW };
        try {
          await ctx.repo().upsertKajabiContacts([row]);
          expect(await one("kajabi_contacts", "kajabi_contact_id", id)).toMatchObject({ email: row.email, name: "Ada Example", data: { v: 1 } });

          await ctx.repo().upsertKajabiContacts([{ ...row, name: "Ada E", data: { v: 2 }, imported_at: LATER }]);
          expect(await one("kajabi_contacts", "kajabi_contact_id", id)).toMatchObject({ name: "Ada E", data: { v: 2 } });
          await ctx.repo().upsertKajabiContacts([]);
        } finally {
          await ctx.removeStored("kajabi_contacts", "kajabi_contact_id", [id]);
        }
      });

      it("finds contacts by email whatever its case, and removes one from the Bronze copy", async () => {
        const [a, b] = [ctx.unique("w-find-a"), ctx.unique("w-find-b")];
        const address = email("w-find");
        try {
          await ctx.repo().upsertKajabiContacts([
            { kajabi_contact_id: a, email: address, name: "Ada Example", data: {}, imported_at: NOW },
            { kajabi_contact_id: b, email: email("w-other"), data: {}, imported_at: NOW },
          ]);
          expect(await ctx.repo().kajabiContactsByEmail(address.toUpperCase())).toEqual([{ kajabi_contact_id: a, email: address, name: "Ada Example" }]);
          expect(await ctx.repo().kajabiContactsByEmail(email("w-nobody"))).toEqual([]);

          await ctx.repo().deleteKajabiContact(a);
          expect(await ctx.stored("kajabi_contacts", "kajabi_contact_id", [a, b])).toHaveLength(1);
          expect(await ctx.repo().kajabiContactsByEmail(address)).toEqual([]);
        } finally {
          await ctx.removeStored("kajabi_contacts", "kajabi_contact_id", [a, b]);
        }
      });

      it("writes past one chunk of contacts without duplicating them on a second run", async () => {
        const rows = Array.from({ length: 1100 }, (_, i) => ({ kajabi_contact_id: ctx.unique(`w-many-${i}`), email: email(`w-many-${i}`), data: {}, imported_at: NOW }));
        const ids = rows.map((r) => r.kajabi_contact_id);
        try {
          await ctx.repo().upsertKajabiContacts(rows);
          await ctx.repo().upsertKajabiContacts(rows);
          expect((await ctx.stored("kajabi_contacts", "kajabi_contact_id", ids)).length).toBe(1100);
        } finally {
          await ctx.removeStored("kajabi_contacts", "kajabi_contact_id", ids);
        }
      });

      it("changes a contact's email, and leaves other contacts alone", async () => {
        const [a, b] = [ctx.unique("w-email-a"), ctx.unique("w-email-b")];
        const [emailA, emailB] = [email("w-ea"), email("w-eb")];
        try {
          await ctx.repo().upsertKajabiContacts([
            { kajabi_contact_id: a, email: emailA, data: {} },
            { kajabi_contact_id: b, email: emailB, data: {} },
          ]);

          await ctx.repo().setKajabiContactEmail(a, "new@example.test");

          expect(await one("kajabi_contacts", "kajabi_contact_id", a)).toMatchObject({ email: "new@example.test" });
          expect(await one("kajabi_contacts", "kajabi_contact_id", b)).toMatchObject({ email: emailB });
        } finally {
          await ctx.removeStored("kajabi_contacts", "kajabi_contact_id", [a, b]);
        }
      });

      it("adds and replaces Kajabi customers, purchases and offers", async () => {
        const customer = { kajabi_customer_id: ctx.unique("w-cust"), email: email("w-c"), data: { v: 1 }, imported_at: NOW };
        const purchase = { kajabi_purchase_id: ctx.unique("w-pur"), kajabi_customer_id: customer.kajabi_customer_id, status: "active", amount_in_cents: 100, data: {}, imported_at: NOW };
        const offer = { kajabi_offer_id: ctx.unique("w-off"), name: "Membership", trial_period_days: 7, data: {}, imported_at: NOW };
        try {
          await ctx.repo().upsertKajabiCustomers([customer]);
          await ctx.repo().upsertKajabiPurchases([purchase]);
          await ctx.repo().upsertKajabiOffers([offer]);
          await ctx.repo().upsertKajabiCustomers([{ ...customer, data: { v: 2 } }]);
          await ctx.repo().upsertKajabiPurchases([{ ...purchase, status: "canceled" }]);
          await ctx.repo().upsertKajabiOffers([{ ...offer, name: "Renamed", trial_period_days: null }]);

          expect(await one("kajabi_customers", "kajabi_customer_id", customer.kajabi_customer_id)).toMatchObject({ data: { v: 2 } });
          expect(await one("kajabi_purchases", "kajabi_purchase_id", purchase.kajabi_purchase_id)).toMatchObject({ status: "canceled", amount_in_cents: 100 });
          expect(await one("kajabi_offers", "kajabi_offer_id", offer.kajabi_offer_id)).toMatchObject({ name: "Renamed", trial_period_days: null });
          // The reads see what the writes stored.
          expect(await ctx.repo().kajabiCustomers({ customerIds: [customer.kajabi_customer_id] })).toEqual([{ kajabi_customer_id: customer.kajabi_customer_id, email: customer.email }]);
        } finally {
          await ctx.removeStored("kajabi_customers", "kajabi_customer_id", [customer.kajabi_customer_id]);
          await ctx.removeStored("kajabi_purchases", "kajabi_purchase_id", [purchase.kajabi_purchase_id]);
          await ctx.removeStored("kajabi_offers", "kajabi_offer_id", [offer.kajabi_offer_id]);
        }
      });

      it("adds one snapshot row per member of a members export, each import on top of the last", async () => {
        const address = email("w-member");
        try {
          await ctx.repo().insertKajabiMembers([{ email: address, data: { Name: "Ada Example" }, imported_at: NOW }]);
          await ctx.repo().insertKajabiMembers([{ email: address, data: { Name: "Ada Example" }, imported_at: LATER }]);
          await ctx.repo().insertKajabiMembers([]);

          expect(await ctx.stored("kajabi_members", "email", [address])).toHaveLength(2);
        } finally {
          await ctx.removeStored("kajabi_members", "email", [address]);
        }
      });

      it("adds and replaces Stripe customers, products and subscriptions", async () => {
        const customer = { stripe_customer_id: ctx.unique("w-cus"), email: email("w-s"), name: "Ada Example", data: {}, imported_at: NOW };
        const product = { stripe_product_id: ctx.unique("w-prod"), name: "Membership", active: true, data: {}, imported_at: NOW };
        const subscription = { stripe_subscription_id: ctx.unique("w-sub"), stripe_customer_id: customer.stripe_customer_id, status: "trialing", data: {}, imported_at: NOW };
        try {
          await ctx.repo().upsertStripeCustomers([customer]);
          await ctx.repo().upsertStripeProducts([product]);
          await ctx.repo().upsertStripeSubscriptions([subscription]);
          await ctx.repo().upsertStripeCustomers([{ ...customer, name: "Ada E" }]);
          await ctx.repo().upsertStripeProducts([{ ...product, active: false }]);
          await ctx.repo().upsertStripeSubscriptions([{ ...subscription, status: "active" }]);

          expect(await one("stripe_customers", "stripe_customer_id", customer.stripe_customer_id)).toMatchObject({ name: "Ada E" });
          expect(await one("stripe_products", "stripe_product_id", product.stripe_product_id)).toMatchObject({ active: false });
          expect(await one("stripe_subscriptions", "stripe_subscription_id", subscription.stripe_subscription_id)).toMatchObject({ status: "active" });
          expect(await ctx.repo().stripeSubscriptionStatuses(["active"], [customer.stripe_customer_id])).toEqual([{ stripe_customer_id: customer.stripe_customer_id, status: "active" }]);
        } finally {
          await ctx.removeStored("stripe_customers", "stripe_customer_id", [customer.stripe_customer_id]);
          await ctx.removeStored("stripe_products", "stripe_product_id", [product.stripe_product_id]);
          await ctx.removeStored("stripe_subscriptions", "stripe_subscription_id", [subscription.stripe_subscription_id]);
        }
      });

      it("adds Stripe invoices and charges, and replaces the same one when imported again", async () => {
        const invoice = {
          stripe_invoice_id: ctx.unique("w-inv"),
          stripe_customer_id: ctx.unique("w-cus"),
          status: "open",
          amount_due: 2500,
          created_at_stripe: "2026-09-01T00:00:00+00:00",
          imported_at: NOW,
        };
        const charge = { stripe_charge_id: ctx.unique("w-chg"), stripe_invoice_id: invoice.stripe_invoice_id, status: "failed", paid: false, failure_code: "card_declined", created_at_stripe: "2026-09-01T00:00:00+00:00" };
        try {
          await ctx.repo().upsertStripeInvoices([invoice]);
          await ctx.repo().upsertStripeCharges([charge]);
          await ctx.repo().upsertStripeInvoices([{ ...invoice, status: "paid", amount_paid: 2500, amount_remaining: 0, paid_at: "2026-09-03T00:00:00+00:00" }]);
          await ctx.repo().upsertStripeCharges([{ ...charge, status: "succeeded", paid: true, failure_code: null }]);
          await ctx.repo().upsertStripeInvoices([]);

          expect(await one("stripe_invoices", "stripe_invoice_id", invoice.stripe_invoice_id)).toMatchObject({ status: "paid", amount_paid: 2500, amount_remaining: 0 });
          expect(await one("stripe_charges", "stripe_charge_id", charge.stripe_charge_id)).toMatchObject({ status: "succeeded", paid: true, failure_code: null });
        } finally {
          await ctx.removeStored("stripe_invoices", "stripe_invoice_id", [invoice.stripe_invoice_id]);
          await ctx.removeStored("stripe_charges", "stripe_charge_id", [charge.stripe_charge_id]);
        }
      });

      it("keeps one subscription export row per subscription and import time, and says how many it wrote", async () => {
        const id = ctx.unique("w-ksub");
        const row = { kajabi_subscription_id: id, customer_email: email("w-h"), status: "Active", imported_at: NOW, data: { v: 1 } };
        try {
          expect(await ctx.repo().upsertSubscriptionHistory([row])).toBe(1);
          // The same export again changes nothing; a later export adds a snapshot.
          expect(await ctx.repo().upsertSubscriptionHistory([{ ...row, status: "Canceled" }])).toBe(1);
          expect(await ctx.repo().upsertSubscriptionHistory([{ ...row, imported_at: LATER }])).toBe(1);
          expect(await ctx.repo().upsertSubscriptionHistory([])).toBe(0);

          const rows = await ctx.stored("subscription_history", "kajabi_subscription_id", [id]);
          expect(rows).toHaveLength(2);
          expect(rows.map((r) => r.status).sort()).toEqual(["Active", "Canceled"]);
        } finally {
          await ctx.removeStored("subscription_history", "kajabi_subscription_id", [id]);
        }
      });
    });
  });
}
