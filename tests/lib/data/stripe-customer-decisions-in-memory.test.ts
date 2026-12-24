import { InMemoryStripeCustomerDecisionRepository } from "@/lib/data/stripe-customer-decisions";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { defineStripeCustomerDecisionContract } from "@/tests/helpers/stripe-customer-decision-contract";

const MEMBERS: [string, string] = ["mbr_AAAAAAAAAAA1", "mbr_AAAAAAAAAAA2"];
let run = 0;

defineStripeCustomerDecisionContract("InMemoryStripeCustomerDecisionRepository", () => {
  const data = new InMemoryDataset({ members: MEMBERS.map((id, i) => ({ id, name: `Member ${i + 1} Example` })) });
  return { repo: () => new InMemoryStripeCustomerDecisionRepository(data), members: MEMBERS, staff: "user-1", prefix: `r${++run}` };
});
