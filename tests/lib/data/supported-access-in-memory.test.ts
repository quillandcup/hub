import { InMemorySupportedAccessRepository } from "@/lib/data/supported-access";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { defineSupportedAccessContract } from "@/tests/helpers/supported-access-contract";

const MEMBERS: [string, string, string] = ["mbr_AAAAAAAAAAA1", "mbr_AAAAAAAAAAA2", "mbr_AAAAAAAAAAA3"];

defineSupportedAccessContract("InMemorySupportedAccessRepository", () => {
  const data = new InMemoryDataset({ members: MEMBERS.map((id, i) => ({ id, name: `Member ${i + 1} Example` })) } as never);
  return { repo: () => new InMemorySupportedAccessRepository(data), members: MEMBERS, staff: "00000000-0000-4000-a000-000000000001", eventId: "evt_AAAAAAAAAAA1" };
});
