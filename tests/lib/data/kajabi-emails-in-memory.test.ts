import { InMemoryDataset } from "@/lib/data/in-memory";
import { InMemoryKajabiEmailRepository } from "@/lib/data/kajabi-emails";
import { defineKajabiEmailContract } from "@/tests/helpers/kajabi-email-contract";

defineKajabiEmailContract("InMemoryKajabiEmailRepository", () => {
  const data = new InMemoryDataset();
  let n = 0;
  return {
    repo: () => new InMemoryKajabiEmailRepository(data),
    unique: (label) => `${label}-${++n}`,
    clear: async () => {
      data.kajabiEmailBroadcasts = [];
      data.kajabiEmailEvents = [];
    },
  };
});
