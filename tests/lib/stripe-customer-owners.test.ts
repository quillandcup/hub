import { describe, expect, it } from "vitest";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos } from "@/lib/data/repos";
import { ownersOfStripeCustomers } from "@/lib/stripe-customer-owners";

const ADA = "mbr_AAAAAAAAAAA1";
const BEA = "mbr_AAAAAAAAAAA2";
const CAL = "mbr_AAAAAAAAAAA3";

const repos = () =>
  createInMemoryRepos(
    new InMemoryDataset({
      members: [
        { id: ADA, name: "Ada Example", email: "ada@example.test", status: "active", stripeCustomerId: "cus_ada" },
        { id: BEA, name: "Bea Example", email: "bea@example.test", status: "active" },
        { id: CAL, name: "Cal Example", email: "cal@example.test", status: "active", stripeCustomerId: "cus_cal" },
      ],
      stripeCustomers: [
        { stripe_customer_id: "cus_ada", email: "bea@example.test" },
        { stripe_customer_id: "cus_bea2", email: "Bea@Example.test" },
        { stripe_customer_id: "cus_bea_old", email: "bea.old@example.test" },
        { stripe_customer_id: "cus_stranger", email: "stranger@example.test" },
        { stripe_customer_id: "cus_blank", email: null },
      ],
      emailAliases: [
        { id: "ema_AAAAAAAAAAA1", memberId: BEA, alias_email: "bea.old@example.test", canonical_email: "bea@example.test", active: true },
        { id: "ema_AAAAAAAAAAA2", memberId: CAL, alias_email: "stranger@example.test", canonical_email: "cal@example.test", active: false },
      ],
    } as never)
  );

describe("ownersOfStripeCustomers", () => {
  it("gives a linked customer to its member, even when its email is another member's", async () => {
    expect(await ownersOfStripeCustomers(repos(), ["cus_ada", "cus_cal"])).toEqual(new Map([["cus_ada", ADA], ["cus_cal", CAL]]));
  });

  it("gives an unlinked customer to the member with its email, whatever its case, and through an active alias", async () => {
    expect(await ownersOfStripeCustomers(repos(), ["cus_bea2", "cus_bea_old"])).toEqual(new Map([["cus_bea2", BEA], ["cus_bea_old", BEA]]));
  });

  it("gives no one a customer whose email is no member's (an inactive alias does not count), one with no email, or one not imported", async () => {
    expect(await ownersOfStripeCustomers(repos(), ["cus_stranger", "cus_blank", "cus_missing", ""])).toEqual(new Map());
  });

  it("reads nothing for no customers", async () => {
    expect(await ownersOfStripeCustomers(repos(), [])).toEqual(new Map());
  });
});
