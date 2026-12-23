import { getServiceRepos } from "@/lib/data/server";
import type { AwardRepository } from "@/lib/data/awards";
import { MAX_SHARE_AWARDS, type ShareCard } from "@/lib/penned-share";
import { drawableTitle } from "@/lib/penned-share-books";

/**
 * The awards on a shared year-in-review card (docs/architecture/SHARING.md, "Signed links"). The signed link carries award ids, never
 * names; the share page and the card picture call this when they are drawn, so an award's name shows only while the award is public
 * at that moment: an award its member made private or community level since, deleted or lost is dropped without a word, and a card
 * left with nothing is the numbers (or books) alone. Names come through the awards repository's own method with the service role (the
 * readers are not signed in), the same way the books' titles do (`src/lib/penned-share-books.ts`).
 */
export type ShareAwardSource = Pick<AwardRepository, "publicCardAwards">;

/**
 * The names of the public awards of a card, in the order they were signed in (latest first), as plain text the card can draw
 * (`drawableTitle`: characters the built-in font cannot draw are removed, and an award with nothing left is not shown). Empty for no
 * card or a card with no awards. Throws when the lookup fails: callers treat that as no awards, never an error page.
 */
export async function shareAwardNames(card: ShareCard | null, awards?: ShareAwardSource): Promise<string[]> {
  const ids = card?.awardIds ?? [];
  if (ids.length === 0) return [];
  const found = new Map((await (awards ?? getServiceRepos().awards).publicCardAwards(ids.slice(0, MAX_SHARE_AWARDS))).map((a) => [a.id, a.award_name]));
  return ids.flatMap((id) => {
    const name = drawableTitle(found.get(id) ?? "");
    return name ? [name] : [];
  });
}
