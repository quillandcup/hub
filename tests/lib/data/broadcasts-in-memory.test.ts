import { InMemoryDataset } from "@/lib/data/in-memory";
import { InMemoryBroadcastRepository } from "@/lib/data/broadcasts";
import { defineBroadcastContract } from "@/tests/helpers/broadcast-contract";

defineBroadcastContract("InMemoryBroadcastRepository", () => {
  const data = new InMemoryDataset();
  let n = 0;
  return {
    repo: () => new InMemoryBroadcastRepository(data),
    userId: "user-staff",
    unique: (label) => `${label} ${++n}`,
    seedMembers: async (members) =>
      members.map((m, i) => {
        const id = `mbr_${String(++n).padStart(12, "A")}`;
        data.members.push({ id, name: `Member ${i}`, email: m.email, status: m.status, kajabiSubscribed: m.kajabiSubscribed });
        return id;
      }),
  };
});
