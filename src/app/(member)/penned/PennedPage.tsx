import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { clock } from "@/lib/clock";
import { createRepos } from "@/lib/data/repos";
import { effectiveMemberHasFeature, getUserFeaturePreviews } from "@/lib/features.server";
import { getEffectiveIdentity } from "@/lib/sudo";
import { createClient } from "@/lib/supabase/server";
import { buildSlides, pennedYears } from "@/lib/penned";
import { loadPenned } from "@/lib/penned-data";
import { availableShareStats, publicShareAwards } from "@/lib/penned-share";
import { signAllCards } from "@/lib/penned-share-token";
import PennedView from "./PennedView";

/** The year in a `/penned/<year>` address: four digits and a year the Hub has (`pennedYears`), else null. */
export function parsePennedYear(segment: string, now: Date): number | null {
  if (!/^\d{4}$/.test(segment)) return null;
  const year = Number(segment);
  return pennedYears(now).includes(year) ? year : null;
}

/**
 * Your year in review (docs/product/PENNED.md): the effective member's own year, behind the `penned` flag (a member without it, or
 * a sudo of one, gets a 404, as if the page did not exist). It reads only that member's rows, and nothing on it is shared: the card
 * on the last slide is drawn from the numbers the member ticks. A year the Hub does not have is a 404 too.
 */
export default async function PennedPage({ yearSegment }: { yearSegment: string }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const identity = await getEffectiveIdentity(user);
  if (!identity) redirect("/admin");
  if (!(await effectiveMemberHasFeature("penned", identity, await getUserFeaturePreviews(user.id)))) notFound();

  const now = new Date(clock.now());
  const year = parsePennedYear(yearSegment, now);
  if (year === null) notFound();

  const loaded = await loadPenned(createRepos(await createClient()), identity.memberId, year, now);
  if (!loaded) notFound();
  const slides = buildSlides(loaded.penned, loaded.name);
  // Every card the member could pick is signed here, on the server; the browser only gets the finished tokens, never the secret.
  const available = availableShareStats(loaded.penned);
  // Only a book that is public on the Bookshelf may be ticked; its id goes into the signed link (never its title), and the title is
  // looked up when the card is drawn.
  // The year's public awards (up to 3) are on every card, so their ids are signed into all of them rather than ticked (the table of
  // cards does not grow); the names are looked up when a card is drawn, only for awards that are still public then.
  const cards = signAllCards(
    year,
    available,
    loaded.shareBooks.filter((b) => b.isPublic).map((b) => b.id),
    loaded.fullName,
    publicShareAwards(loaded.shareAwards).map((a) => a.id),
  );

  return <PennedView years={pennedYears(now)} year={year} slides={slides} available={available} cards={cards} shareBooks={loaded.shareBooks} shareAwards={loaded.shareAwards} />;
}
