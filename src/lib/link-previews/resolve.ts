import type { Metadata } from "next";
import { parsePagePreview, type PagePreview } from "@/lib/chat/link-preview-html";
import { APP_URL } from "@/lib/config";
import { DEFAULT_TITLE, TITLE_TEMPLATE } from "@/lib/page-title";
import { SITE_SHARE_IMAGE, siteShareMetadata } from "./site";

/**
 * From a page's `Metadata` to the tags a link unfurler reads, the way Next turns it into the page's head. The Demo gallery draws a shared
 * link from this, and the pages' own builders (`src/lib/link-previews/*.ts`) are what it is given, so the cards show what the page serves.
 *
 * It follows Next's own merge (`node_modules/next/dist/lib/metadata/metadata-resolution-primitives.js`, Next 16), which is not public API:
 * - the page's keys replace the root layout's one by one, an `openGraph` or a `twitter` as a whole, and a key that is present but
 *   undefined (`description: undefined`) replaces with nothing;
 * - the root's picture (`src/app/opengraph-image.jpg`) is added to the root's `openGraph` and goes away when a page sets its own `openGraph`;
 * - a title goes through the layout's template (`%s | Hedgie Hub`), except the ones the page gives to `openGraph` or `twitter` itself;
 * - the Twitter card takes what it lacks (title, description, picture) from `openGraph`, and either takes a missing title or description
 *   from the page's.
 * `tests/lib/link-previews-resolve.test.ts` pins these; the head of the real login page and the Bookshelf, read with the dev server, matched it
 * when this was written. A Next upgrade that changes the merge is for that test and the gallery's nightly scene to find.
 */

export interface ShareImage {
  url: string;
  width?: number;
  height?: number;
  alt?: string;
}

export interface ResolvedHead {
  /** The `<title>` of the page (through the layout's template). */
  title: string;
  description: string | null;
  canonical: string | null;
  robots: string | null;
  og: { type: string | null; title: string | null; description: string | null; url: string | null; siteName: string | null; images: ShareImage[] };
  twitter: { card: "summary" | "summary_large_image"; title: string | null; description: string | null; images: ShareImage[] };
}

type Loose = Record<string, unknown>;

const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);

/** A title as Next resolves it: a plain string goes through the template, `{ absolute }` (the only other form the app uses) does not; `null` for none. */
function titleOf(v: unknown, template: string | null): string | null {
  if (typeof v === "string") return template ? template.replace(/%s/g, v) : v;
  const o = v as { absolute?: string } | null | undefined;
  return o && typeof o === "object" && typeof o.absolute === "string" ? o.absolute : null;
}

function absoluteUrl(value: unknown): string | null {
  const raw = value instanceof URL ? value.href : typeof value === "string" ? value : null;
  if (!raw) return null;
  try {
    return new URL(raw, APP_URL).href;
  } catch {
    return null;
  }
}

/** Pictures as Next resolves them: one or several, as a string, an address or a descriptor. */
function imagesOf(value: unknown): ShareImage[] {
  if (value === undefined || value === null) return [];
  return (Array.isArray(value) ? value : [value]).flatMap((item): ShareImage[] => {
    const d = (typeof item === "string" || item instanceof URL ? { url: item } : item) as { url?: unknown; width?: unknown; height?: unknown; alt?: unknown } | null;
    const url = absoluteUrl(d?.url);
    if (!url) return [];
    return [{ url, ...(typeof d?.width === "number" ? { width: d.width } : {}), ...(typeof d?.height === "number" ? { height: d.height } : {}), ...(typeof d?.alt === "string" ? { alt: d.alt } : {}) }];
  });
}

const has = (o: object | null | undefined, key: string) => !!o && Object.prototype.hasOwnProperty.call(o, key);

/** The head of a page with this metadata, merged over the site's (`siteShareMetadata`, the layout's title and the root picture). */
export function resolvePageHead(page: Metadata, { inheritSite = true }: { inheritSite?: boolean } = {}): ResolvedHead {
  // `inheritSite: false` is for a page of another site (what the chat's link cards read): nothing of the Hub's layout applies to it.
  const site = (inheritSite ? siteShareMetadata() : {}) as Loose;
  const own = page as Loose;
  const siteImage = !inheritSite ? undefined : [{ url: SITE_SHARE_IMAGE.path, width: SITE_SHARE_IMAGE.width, height: SITE_SHARE_IMAGE.height }];

  const title = titleOf(has(own, "title") ? own.title : inheritSite ? DEFAULT_TITLE : null, has(own, "title") && inheritSite ? TITLE_TEMPLATE : null) ?? (inheritSite ? DEFAULT_TITLE : "");
  const description = text(has(own, "description") ? own.description : site.description);

  // The root's own picture goes on the root's openGraph; a page that sets openGraph replaces all of it.
  const rawOg = (has(own, "openGraph") ? own.openGraph : { ...(site.openGraph as Loose), images: siteImage }) as Loose | null | undefined;
  const rawTw = (has(own, "twitter") ? own.twitter : site.twitter) as Loose | null | undefined;
  const ogImages = imagesOf(rawOg?.images);

  // What Twitter lacks it takes from openGraph, and what either lacks, from the page.
  const ogTitle = text(titleOf(rawOg?.title, null)) ?? title;
  const ogDescription = text(rawOg?.description) ?? description;
  const twTitle = text(titleOf(rawTw?.title, null)) ?? (rawOg ? ogTitle : title);
  const twDescription = text(rawTw?.description) ?? (rawOg ? ogDescription : description);
  const twImages = has(rawTw, "images") && rawTw?.images ? imagesOf(rawTw.images) : ogImages;
  const card = rawTw?.card === "summary" || rawTw?.card === "summary_large_image" ? rawTw.card : twImages.length > 0 ? "summary_large_image" : "summary";

  const robots = own.robots as { index?: boolean; follow?: boolean } | string | null | undefined;
  const alternates = own.alternates as { canonical?: unknown } | undefined;
  return {
    title,
    description,
    canonical: absoluteUrl(alternates?.canonical),
    robots: typeof robots === "string" ? robots : robots ? `${robots.index === false ? "noindex" : "index"}, ${robots.follow === false ? "nofollow" : "follow"}` : null,
    og: {
      type: text(rawOg?.type),
      title: ogTitle,
      description: ogDescription,
      url: absoluteUrl(rawOg?.url),
      siteName: text(rawOg?.siteName),
      images: ogImages,
    },
    twitter: { card, title: twTitle, description: twDescription, images: twImages },
  };
}

/** React's escapes, which is what Next writes the tags with. */
const escapeText = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/'/g, "&#x27;");
const escapeAttr = (v: string) => escapeText(v).replace(/"/g, "&quot;");

/**
 * The tags of the head a link unfurler looks at, in the order Next writes them (title, description, Open Graph, Twitter), with the
 * escapes Next gives them (`&` as `&amp;`), as one string of HTML a reader can parse.
 */
export function headHtml(head: ResolvedHead): string {
  const tags: string[] = [`<title>${escapeText(head.title)}</title>`];
  const meta = (attr: "name" | "property", key: string, content: string | number | null | undefined) => {
    if (content !== null && content !== undefined && content !== "") tags.push(`<meta ${attr}="${key}" content="${escapeAttr(String(content))}"/>`);
  };
  meta("name", "description", head.description);
  meta("name", "robots", head.robots);
  if (head.canonical) tags.push(`<link rel="canonical" href="${escapeAttr(head.canonical)}"/>`);
  meta("property", "og:title", head.og.title);
  meta("property", "og:description", head.og.description);
  meta("property", "og:url", head.og.url);
  meta("property", "og:site_name", head.og.siteName);
  for (const image of head.og.images) {
    meta("property", "og:image", image.url);
    meta("property", "og:image:width", image.width);
    meta("property", "og:image:height", image.height);
    meta("property", "og:image:alt", image.alt);
  }
  meta("property", "og:type", head.og.type);
  meta("name", "twitter:card", head.twitter.card);
  meta("name", "twitter:title", head.twitter.title);
  meta("name", "twitter:description", head.twitter.description);
  for (const image of head.twitter.images) {
    meta("name", "twitter:image", image.url);
    meta("name", "twitter:image:alt", image.alt);
  }
  return `<head>${tags.join("")}</head>`;
}

/** What a shared link is drawn from: the head, and what the Hub's own reader (the one behind the cards in chat) makes of it. */
export interface ShareView {
  /** The address that was pasted, absolute. */
  pageUrl: string;
  host: string;
  head: ResolvedHead;
  /** The head read the way the Hub reads a page it previews (`parsePagePreview`): the first of Open Graph, Twitter and the plain tags. The picture is an https address or null. */
  read: PagePreview;
  /** The first Open Graph picture with its declared size and description, or null. */
  image: ShareImage | null;
}

/**
 * The Hub's reader takes only https pictures. Its own address is https where it runs (production, previews); a local or demo stack serves
 * http, which would drop every picture the gallery names, so the reading sees the app's own address as https.
 */
function secureOwnOrigin(html: string): string {
  const own = new URL(APP_URL);
  return own.protocol === "http:" ? html.split(own.origin).join(`https://${own.host}`) : html;
}

/** The view of a page's metadata for a link to `pageUrl`. */
export function shareView(page: Metadata, pageUrl: string, options: { inheritSite?: boolean } = {}): ShareView {
  const head = resolvePageHead(page, options);
  return {
    pageUrl,
    host: new URL(pageUrl).host,
    head,
    read: parsePagePreview(secureOwnOrigin(headHtml(head)), pageUrl),
    image: head.og.images[0] ?? head.twitter.images[0] ?? null,
  };
}
