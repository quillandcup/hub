import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { APP_URL, SITE_URL } from "@/lib/config";
import { parseShareQuery, shareImagePath, shareLines, shareText } from "@/lib/wrapped-share";

type Props = PageProps<"/wrapped/share">;

/**
 * A shared year-in-review card, for anyone who holds the address (docs/product/WRAPPED.md, "Sharing"). No sign-in and no lookup:
 * everything on it comes from the whole numbers in the address, which the member chose to put there, so the page can show nothing
 * more. It says "shared by a member", never a name, and search engines are asked to skip it.
 */
export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const card = parseShareQuery(await searchParams);
  if (!card) return { title: "Not found", robots: { index: false } };
  const title = `My ${card.year} at Quill & Cup`;
  const image = `${APP_URL}${shareImagePath(card)}`;
  return {
    title,
    description: shareText(card),
    robots: { index: false, follow: false },
    openGraph: { title, description: shareText(card), images: [{ url: image, width: 1200, height: 630, alt: shareText(card) }] },
    twitter: { card: "summary_large_image", title, description: shareText(card), images: [image] },
  };
}

export default async function SharedWrappedPage({ searchParams }: Props) {
  const card = parseShareQuery(await searchParams);
  if (!card) notFound();
  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col items-center justify-center gap-6 px-6 py-12 text-center">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={shareImagePath(card)} alt={shareText(card)} width={1200} height={630} className="w-full rounded-2xl shadow-lg" />
      <h1 className="text-2xl font-bold">A member&apos;s {card.year} at Quill &amp; Cup</h1>
      <ul className="text-lg text-slate-700 dark:text-slate-300">
        {shareLines(card).map((line) => (
          <li key={line.label}>
            <strong>{line.value}</strong> {line.label}
          </li>
        ))}
      </ul>
      <a href={SITE_URL} className="font-semibold text-plum-700 underline dark:text-plum-300">
        Find out about Quill &amp; Cup
      </a>
    </main>
  );
}
