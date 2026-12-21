import type { Metadata } from "next";
import { cache } from "react";
import { APP_URL, SITE_URL } from "@/lib/config";
import { SHARE_TOKEN_PARAM, shareImagePath, sharePagePath, shareText, shareTitle, type ShareCard } from "@/lib/wrapped-share";
import { shareTitles } from "@/lib/wrapped-share-books";
import { verifyShareToken } from "@/lib/wrapped-share-token";

type Props = PageProps<"/wrapped/share">;

const GENERIC_TITLE = "A year of writing at Quill & Cup";
const GENERIC_TEXT = "Writing together, one prickle at a time.";
/** What the link preview and the page say under the title: the numbers are in the picture, so the words only point to the community. */
const FIND_OUT = "Find out about Quill & Cup";

/**
 * The card a token describes, with the titles of its books that are public right now. A failed lookup is no titles, never an error
 * page. A card of books alone whose books are all gone has nothing left, and is the generic card.
 */
type Shown = { card: ShareCard | null; token: string | undefined; titles: string[] };

// Once per request: the metadata and the page both ask, and the books are read once.
const load = cache(async (token: string | undefined): Promise<Shown> => {
  const card = verifyShareToken(token);
  if (!card) return { card: null, token: undefined, titles: [] };
  const titles = await shareTitles(card).catch((error) => {
    console.error("Couldn't look up the books on a shared card:", error instanceof Error ? error.message : error);
    return [];
  });
  if (Object.keys(card.stats).length === 0 && titles.length === 0) return { card: null, token: undefined, titles: [] };
  return { card, token, titles };
});

async function cardOf(searchParams: Props["searchParams"]): Promise<Shown> {
  const raw = (await searchParams)[SHARE_TOKEN_PARAM];
  return load(Array.isArray(raw) ? raw[0] : raw);
}

/**
 * A shared year-in-review card, for anyone who holds the address (docs/product/WRAPPED.md, "Sharing"). No sign-in: everything on it
 * comes from the signed token in the address, which only the Hub issues for the numbers and books a member ticked, plus the titles of
 * those books that are public on the Bookshelf when the page is drawn (`shareTitles`). A missing or invalid token is the generic card,
 * not an error page. It carries the name the member's page signed into it, and search engines are asked to skip it. The picture is an absolute address on
 * this site, which is what the networks need.
 */
export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const { card, token, titles } = await cardOf(searchParams);
  const title = card ? shareTitle(card) : GENERIC_TITLE;
  const description = card ? FIND_OUT : GENERIC_TEXT;
  // The picture's description is for people who can't see it, so it does say what is on it.
  const alt = card ? shareText(card, titles) : GENERIC_TEXT;
  const image = { url: `${APP_URL}${shareImagePath(token)}`, width: 1200, height: 630, alt };
  return {
    title,
    description,
    robots: { index: false, follow: false },
    openGraph: { type: "website", siteName: "Quill & Cup", url: `${APP_URL}${sharePagePath(token)}`, title, description, images: [image] },
    twitter: { card: "summary_large_image", title, description, images: [{ url: image.url, alt }] },
  };
}

export default async function SharedWrappedPage({ searchParams }: Props) {
  const { card, token, titles } = await cardOf(searchParams);
  const text = card ? shareText(card, titles) : GENERIC_TEXT;
  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col items-center justify-center gap-6 px-6 py-12 text-center">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={shareImagePath(token)} alt={text} width={1200} height={630} className="w-full rounded-2xl shadow-lg" />
      <h1 className="text-2xl font-bold">{card ? shareTitle(card) : GENERIC_TITLE}</h1>
      {!card && <p className="text-lg text-slate-700 dark:text-slate-300">{GENERIC_TEXT}</p>}
      <a href={SITE_URL} className="font-semibold text-plum-700 underline dark:text-plum-300">
        Find out about Quill &amp; Cup
      </a>
    </main>
  );
}
