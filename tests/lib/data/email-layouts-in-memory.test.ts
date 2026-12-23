import { InMemoryDataset } from "@/lib/data/in-memory";
import { InMemoryEmailLayoutRepository } from "@/lib/data/email-layouts";
import { defineEmailLayoutContract } from "@/tests/helpers/email-layout-contract";

defineEmailLayoutContract("InMemoryEmailLayoutRepository", () => {
  const data = new InMemoryDataset();
  let n = 0;
  return {
    repo: () => new InMemoryEmailLayoutRepository(data),
    userId: "user-staff",
    unique: (label) => `${label} ${++n}`,
  };
});
