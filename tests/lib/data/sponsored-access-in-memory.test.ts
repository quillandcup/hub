import { InMemorySponsoredAccessRepository } from "@/lib/data/sponsored-access";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { defineSponsoredAccessContract } from "@/tests/helpers/sponsored-access-contract";

const MEMBERS: [string, string, string] = ["mbr_AAAAAAAAAAA1", "mbr_AAAAAAAAAAA2", "mbr_AAAAAAAAAAA3"];

defineSponsoredAccessContract("InMemorySponsoredAccessRepository", () => {
  const data = new InMemoryDataset({ members: MEMBERS.map((id, i) => ({ id, name: `Member ${i + 1} Example` })) } as never);
  return { repo: () => new InMemorySponsoredAccessRepository(data), members: MEMBERS, staff: "00000000-0000-4000-a000-000000000001", eventId: "evt_AAAAAAAAAAA1" };
});
