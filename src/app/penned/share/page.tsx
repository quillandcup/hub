import type { Metadata } from "next";
import { cache } from "react";
import { APP_URL, SITE_URL } from "@/lib/config";
import { SHARE_TOKEN_PARAM, shareImagePath, sharePagePath, shareText, shareTitle, type ShareCard } from "@/lib/penned-share";
import { shareAwardNames } from "@/lib/penned-share-awards";
import { shareTitles } from "@/lib/penned-share-books";
import { verifyShareToken } from "@/lib/penned-share-token";
import { PENNED_GENERIC_TEXT, PENNED_GENERIC_TITLE, pennedShareMetadata } from "@/lib/link-previews/penned";

type Props = PageProps<"/penned/share">;

const GENERIC_TITLE = PENNED_GENERIC_TITLE;
const GENERIC_TEXT = PENNED_GENERIC_TEXT;

/**
 * The card a token describes, with the titles of its books and the names of its awards that are public right now. A failed lookup is
 * no titles or names, never an error page. A card of books and awards alone whose books and awards are all gone has nothing left, and
 * is the generic card.
 */
type Shown = { card: ShareCard | null; token: string | undefined; titles: string[]; awards: string[] };

// Once per request: the metadata and the page both ask, and the books are read once.
const load = cache(async (token: string | undefined): Promise<Shown> => {
  const card = verifyShareToken(token);
  if (!card) return { card: null, token: undefined, titles: [], awards: [] };
  const [titles, awards] = await Promise.all([
    shareTitles(card).catch((error) => {
      console.error("Couldn't look up the books on a shared card:", error instanceof Error ? error.message : error);
      return [] as string[];
    }),
    shareAwardNames(card).catch((error) => {
      console.error("Couldn't look up the awards on a shared card:", error instanceof Error ? error.message : error);
      return [] as string[];
    }),
  ]);
  if (Object.keys(card.stats).length === 0 && titles.length === 0 && awards.length === 0) return { card: null, token: undefined, titles: [], awards: [] };
  return { card, token, titles, awards };
});

async function cardOf(searchParams: Props["searchParams"]): Promise<Shown> {
  const raw = (await searchParams)[SHARE_TOKEN_PARAM];
  return load(Array.isArray(raw) ? raw[0] : raw);
}

/**
 * A shared year-in-review card, for anyone who holds the address (docs/product/PENNED.md, "Sharing"). No sign-in: everything on it
 * comes from the signed token in the address, which only the Hub issues for the numbers and books a member ticked, plus the titles of
 * those books that are public on the Bookshelf when the page is drawn (`shareTitles`), and the names of its public awards (`shareAwardNames`). A missing or invalid token is the generic card,
 * not an error page. It carries the name the member's page signed into it, and search engines are asked to skip it. The picture is an absolute address on
 * this site, which is what the networks need.
 */
export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const { card, token, titles, awards } = await cardOf(searchParams);
  return pennedShareMetadata({ card, titles, awards, pageUrl: `${APP_URL}${sharePagePath(token)}`, imageUrl: `${APP_URL}${shareImagePath(token)}` });
}

export default async function SharedPennedPage({ searchParams }: Props) {
  const { card, token, titles, awards } = await cardOf(searchParams);
  const text = card ? shareText(card, titles, awards) : GENERIC_TEXT;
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
