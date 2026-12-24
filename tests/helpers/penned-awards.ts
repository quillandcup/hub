import { InMemoryAwardRepository } from "@/lib/data/awards";
import { InMemoryDataset } from "@/lib/data/in-memory";
import type { Visibility } from "@/lib/writing-visibility";

const MEMBER = "mbr_AAAAAAAAAAA1";

export interface FakeAward {
  name: string;
  placement?: string;
  work?: string;
  visibility?: Visibility;
  deleted?: boolean;
}

/** Real in-memory awards (the members' own repository over a dataset), for tests of the share card's award lookup. `ids` are in the order given. */
export async function pennedAwardSources(awards: FakeAward[]): Promise<{ awards: InMemoryAwardRepository; ids: string[] }> {
  const data = new InMemoryDataset({ members: [{ id: MEMBER, name: "Ada Example", displayName: "Ada E." }] });
  const repo = new InMemoryAwardRepository(data);
  const ids: string[] = [];
  for (const [i, award] of awards.entries()) {
    await repo.add({ member_id: MEMBER, award_name: award.name, work_title: award.work ?? "A Fake Work", ...(award.placement ? { category: award.placement } : {}), award_date: `2026-0${(i % 9) + 1}-10`, ...(award.visibility ? { visibility: award.visibility } : {}) });
    const row = data.awards[data.awards.length - 1];
    if (award.deleted) row.deleted_at = "2026-11-01T00:00:00Z";
    ids.push(row.id);
  }
  return { awards: repo, ids };
}
