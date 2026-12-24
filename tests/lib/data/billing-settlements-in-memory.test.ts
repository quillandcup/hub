import { describe, expect, it } from "vitest";
import { InMemoryBillingSettlementRepository } from "@/lib/data/billing-settlements";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { defineBillingSettlementContract } from "@/tests/helpers/billing-settlement-contract";

const MEMBERS: [string, string] = ["mbr_AAAAAAAAAAA1", "mbr_AAAAAAAAAAA2"];
let run = 0;

defineBillingSettlementContract("InMemoryBillingSettlementRepository", () => {
  const data = new InMemoryDataset({ members: MEMBERS.map((id, i) => ({ id, name: `Member ${i + 1} Example` })) });
  return { repo: () => new InMemoryBillingSettlementRepository(data), members: MEMBERS, staff: "user-1", keyPrefix: `run${++run}` };
});

describe("InMemoryBillingSettlementRepository", () => {
  it("refuses a link for a member that does not exist, like the foreign key", async () => {
    const repo = new InMemoryBillingSettlementRepository(new InMemoryDataset({ members: [] }));
    await expect(repo.addAll([{ memberId: "mbr_AAAAAAAAAAA9", settlingInvoiceId: "in_1", settledInvoiceId: "in_2", settlingAmountCents: 100, settledAmountCents: 100, confirmedBy: null }])).rejects.toThrow(/foreign key/);
  });
});
