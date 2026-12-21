import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { clock } from "@/lib/clock";
import { createRepos } from "@/lib/data/repos";
import { effectiveMemberHasFeature, getUserFeaturePreviews } from "@/lib/features.server";
import { getEffectiveIdentity } from "@/lib/sudo";
import { createClient } from "@/lib/supabase/server";
import { buildSlides, wrappedYears } from "@/lib/wrapped";
import { loadWrapped } from "@/lib/wrapped-data";
import { availableShareStats } from "@/lib/wrapped-share";
import { signAllCards } from "@/lib/wrapped-share-token";
import WrappedView from "./WrappedView";

/** The year in a `/wrapped/<year>` address: four digits and a year the Hub has (`wrappedYears`), else null. */
export function parseWrappedYear(segment: string, now: Date): number | null {
  if (!/^\d{4}$/.test(segment)) return null;
  const year = Number(segment);
  return wrappedYears(now).includes(year) ? year : null;
}

/**
 * Your year in review (docs/product/WRAPPED.md): the effective member's own year, behind the `wrapped` flag (a member without it, or
 * a sudo of one, gets a 404, as if the page did not exist). It reads only that member's rows, and nothing on it is shared: the card
 * on the last slide is drawn from the numbers the member ticks. A year the Hub does not have is a 404 too.
 */
export default async function WrappedPage({ yearSegment }: { yearSegment: string }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const identity = await getEffectiveIdentity(user);
  if (!identity) redirect("/admin");
  if (!(await effectiveMemberHasFeature("wrapped", identity, await getUserFeaturePreviews(user.id)))) notFound();

  const now = new Date(clock.now());
  const year = parseWrappedYear(yearSegment, now);
  if (year === null) notFound();

  const loaded = await loadWrapped(createRepos(await createClient()), identity.memberId, year, now);
  if (!loaded) notFound();
  const slides = buildSlides(loaded.wrapped, loaded.name);
  // Every card the member could pick is signed here, on the server; the browser only gets the finished tokens, never the secret.
  const available = availableShareStats(loaded.wrapped);
  // Only a book that is public on the Bookshelf may be ticked; its id goes into the signed link (never its title), and the title is
  // looked up when the card is drawn.
  const cards = signAllCards(year, available, loaded.shareBooks.filter((b) => b.isPublic).map((b) => b.id), loaded.fullName);

  return <WrappedView years={wrappedYears(now)} year={year} slides={slides} available={available} cards={cards} shareBooks={loaded.shareBooks} />;
}
