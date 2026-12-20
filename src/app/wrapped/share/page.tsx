import type { Metadata } from "next";
import { APP_URL, SITE_URL } from "@/lib/config";
import { SHARE_TOKEN_PARAM, shareImagePath, shareLines, sharePagePath, shareText, type ShareCard } from "@/lib/wrapped-share";
import { verifyShareToken } from "@/lib/wrapped-share-token";

type Props = PageProps<"/wrapped/share">;

const GENERIC_TITLE = "A year of writing at Quill & Cup";
const GENERIC_TEXT = "Writing together, one prickle at a time.";

async function cardOf(searchParams: Props["searchParams"]): Promise<{ card: ShareCard | null; token: string | undefined }> {
  const raw = (await searchParams)[SHARE_TOKEN_PARAM];
  const token = Array.isArray(raw) ? raw[0] : raw;
  const card = verifyShareToken(token);
  return { card, token: card ? token : undefined };
}

/**
 * A shared year-in-review card, for anyone who holds the address (docs/product/WRAPPED.md, "Sharing"). No sign-in and no lookup:
 * everything on it comes from the signed token in the address, which only the Hub issues for the numbers a member ticked, so the page
 * can show nothing more. A missing or invalid token is the generic card, not an error page. It says "a member", never a name, and
 * search engines are asked to skip it. The picture is an absolute address on this site, which is what the networks need.
 */
export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const { card, token } = await cardOf(searchParams);
  const title = card ? `My ${card.year} at Quill & Cup` : GENERIC_TITLE;
  const description = card ? shareText(card) : GENERIC_TEXT;
  const image = { url: `${APP_URL}${shareImagePath(token)}`, width: 1200, height: 630, alt: description };
  return {
    title,
    description,
    robots: { index: false, follow: false },
    openGraph: { type: "website", siteName: "Quill & Cup", url: `${APP_URL}${sharePagePath(token)}`, title, description, images: [image] },
    twitter: { card: "summary_large_image", title, description, images: [{ url: image.url, alt: description }] },
  };
}

export default async function SharedWrappedPage({ searchParams }: Props) {
  const { card, token } = await cardOf(searchParams);
  const text = card ? shareText(card) : GENERIC_TEXT;
  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col items-center justify-center gap-6 px-6 py-12 text-center">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={shareImagePath(token)} alt={text} width={1200} height={630} className="w-full rounded-2xl shadow-lg" />
      <h1 className="text-2xl font-bold">{card ? `A member's ${card.year} at Quill & Cup` : GENERIC_TITLE}</h1>
      {card ? (
        <ul className="text-lg text-slate-700 dark:text-slate-300">
          {shareLines(card).map((line) => (
            <li key={line.label}>
              <strong>{line.value}</strong> {line.label}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-lg text-slate-700 dark:text-slate-300">{GENERIC_TEXT}</p>
      )}
      <a href={SITE_URL} className="font-semibold text-plum-700 underline dark:text-plum-300">
        Find out about Quill &amp; Cup
      </a>
    </main>
  );
}
