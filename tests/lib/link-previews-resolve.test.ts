/**
 * `resolvePageHead` and `headHtml` turn a page's `Metadata` into the head Next serves. The expectations marked "as served" are what the
 * dev server's `/login` and `/bookshelf` actually returned (Next 16.5) when this was written; they keep the gallery honest about Next's merge.
 */
import { describe, expect, it } from "vitest";
import { APP_URL } from "@/lib/config";
import { publicBookshelfMetadata } from "@/lib/link-previews/bookshelf";
import { landingPageMetadata } from "@/lib/link-previews/landing";
import { pennedShareMetadata } from "@/lib/link-previews/penned";
import { headHtml, resolvePageHead, shareView } from "@/lib/link-previews/resolve";
import { SITE_DESCRIPTION, SITE_SHARE_IMAGE } from "@/lib/link-previews/site";
import { DEFAULT_TITLE } from "@/lib/page-title";
import { writerProfileMetadata } from "@/lib/writer-profile-seo";
import type { PublicWriterProfile } from "@/lib/data/writer-profiles";

const siteImage = { url: `${APP_URL}${SITE_SHARE_IMAGE.path}`, width: 1200, height: 630, alt: SITE_SHARE_IMAGE.alt };

describe("a page that sets only a title (the login page, as served)", () => {
  const head = resolvePageHead({ title: "Login" });

  it("takes the title through the template and the site's description", () => {
    expect(head.title).toBe("Login | Hedgie Hub");
    expect(head.description).toBe(SITE_DESCRIPTION);
  });

  it("shares the site's picture, with the templated title, as a large card", () => {
    expect(head.og).toMatchObject({ type: "website", title: "Login | Hedgie Hub", description: SITE_DESCRIPTION, images: [siteImage] });
    expect(head.twitter).toEqual({ card: "summary_large_image", title: "Login | Hedgie Hub", description: SITE_DESCRIPTION, images: [siteImage] });
  });
});

it("a page with no title is the site's own title, not run through the template", () => {
  expect(resolvePageHead({}).title).toBe(DEFAULT_TITLE);
});

describe("a page that sets openGraph without images", () => {
  it("loses the site's picture, because its openGraph replaces the site's whole", () => {
    const bare = resolvePageHead({ title: "T", openGraph: { title: "T" } });
    expect(bare.og.images).toEqual([]);
    expect(bare.twitter.images).toEqual([]);
  });
});

describe("the Bookshelf, as served", () => {
  const head = resolvePageHead(publicBookshelfMetadata());

  it("names the site's picture again, so a shared link has it, with its size and description", () => {
    expect(head.og.images).toEqual([siteImage]);
    expect(head.twitter.images).toEqual([siteImage]);
    expect(head.twitter.card).toBe("summary_large_image");
  });

  it("keeps its own untemplated title for the card, and the template for the tab", () => {
    expect(head.title).toBe("The Hedgie Bookshelf | Hedgie Hub");
    expect(head.og.title).toBe("The Hedgie Bookshelf");
    expect(head.twitter.title).toBe("The Hedgie Bookshelf");
  });

  it("writes the tags as Next does", () => {
    const html = headHtml(head);
    expect(html).toContain('<meta property="og:type" content="website"/>');
    expect(html).toContain('<meta name="twitter:card" content="summary_large_image"/>');
    expect(html).toContain('<meta property="og:image:alt"');
    expect(html).toContain('<link rel="canonical"');
  });
});

describe("the generic shared year card (as served at /penned/share)", () => {
  it("writes the same tags, in the same order, as Next did for the page", () => {
    const head = resolvePageHead(pennedShareMetadata({ card: null, titles: [], pageUrl: `${APP_URL}/penned/share`, imageUrl: `${APP_URL}/api/penned/card` }));
    expect(headHtml(head)).toBe(
      [
        "<head>",
        "<title>Quill &amp; Cup Penned: a year of writing | Hedgie Hub</title>",
        '<meta name="description" content="Writing together, one prickle at a time."/>',
        '<meta name="robots" content="noindex, nofollow"/>',
        '<meta property="og:title" content="Quill &amp; Cup Penned: a year of writing"/>',
        '<meta property="og:description" content="Writing together, one prickle at a time."/>',
        `<meta property="og:url" content="${APP_URL}/penned/share"/>`,
        `<meta property="og:image" content="${APP_URL}/api/penned/card"/>`,
        '<meta property="og:image:width" content="1200"/>',
        '<meta property="og:image:height" content="630"/>',
        '<meta property="og:image:alt" content="Writing together, one prickle at a time."/>',
        '<meta property="og:type" content="website"/>',
        '<meta name="twitter:card" content="summary_large_image"/>',
        '<meta name="twitter:title" content="Quill &amp; Cup Penned: a year of writing"/>',
        '<meta name="twitter:description" content="Writing together, one prickle at a time."/>',
        `<meta name="twitter:image" content="${APP_URL}/api/penned/card"/>`,
        '<meta name="twitter:image:alt" content="Writing together, one prickle at a time."/>',
        "</head>",
      ].join(""),
    );
  });
});

describe("a page whose description key is present but undefined (a landing page with none)", () => {
  it("has no description: the key replaces the site's with nothing", () => {
    const head = resolvePageHead(landingPageMetadata({ slug: "x", title: "X", seoTitle: null, seoDescription: null }, { imageUrl: null, faviconSrc: null }));
    expect(head.description).toBeNull();
    expect(head.og.description).toBeNull();
    expect(headHtml(head)).not.toContain('content="undefined"');
    expect(headHtml(head)).not.toContain('name="description"');
  });
});

describe("Twitter takes what it lacks from Open Graph", () => {
  it("title, description and pictures, and chooses the large card when there is a picture", () => {
    const head = resolvePageHead({
      title: "T",
      description: "D",
      openGraph: { title: "OG title", description: "OG description", images: [{ url: "/a.png", width: 10, height: 5, alt: "alt" }] },
      twitter: {},
    });
    expect(head.twitter).toEqual({
      card: "summary_large_image",
      title: "OG title",
      description: "OG description",
      images: [{ url: `${APP_URL}/a.png`, width: 10, height: 5, alt: "alt" }],
    });
  });

  it("keeps a Twitter card the page names, and one that sets its own pictures", () => {
    const head = resolvePageHead({ openGraph: { images: ["/og.png"] }, twitter: { card: "summary", images: [{ url: "/tw.png", alt: "x" }] } });
    expect(head.twitter.card).toBe("summary");
    expect(head.twitter.images).toEqual([{ url: `${APP_URL}/tw.png`, alt: "x" }]);
  });

  it("falls back to the page's title and description when it has no openGraph at all, and a plain card without a picture", () => {
    const head = resolvePageHead({ title: "T", description: "D", openGraph: null, twitter: {} });
    expect(head.og.title).toBe("T | Hedgie Hub");
    expect(head.twitter).toMatchObject({ card: "summary", title: "T | Hedgie Hub", description: "D" });
  });
});

describe("what a title can be", () => {
  it("an absolute title skips the template", () => {
    expect(resolvePageHead({ title: { absolute: "Whole" } }).title).toBe("Whole");
  });
});

describe("pictures and robots", () => {
  it("takes a picture as a string, an address or a descriptor, makes it absolute, and drops one that is not an address", () => {
    const head = resolvePageHead({ openGraph: { images: ["/a.png", new URL("https://cdn.example.com/b.png"), { url: "https://cdn.example.com/c.png" }] } });
    expect(head.og.images.map((i) => i.url)).toEqual([`${APP_URL}/a.png`, "https://cdn.example.com/b.png", "https://cdn.example.com/c.png"]);
    expect(resolvePageHead({ openGraph: { images: ["http://[bad"] } }).og.images).toEqual([]);
    expect(resolvePageHead({ openGraph: { images: 5 as unknown as string } }).og.images).toEqual([]);
  });

  it("writes robots as Next does, from an object or a string", () => {
    expect(resolvePageHead({ robots: { index: false, follow: false } }).robots).toBe("noindex, nofollow");
    expect(resolvePageHead({ robots: { index: true, follow: true } }).robots).toBe("index, follow");
    expect(resolvePageHead({ robots: "noarchive" }).robots).toBe("noarchive");
    expect(resolvePageHead({}).robots).toBeNull();
  });

  it("escapes the way the page does, so the card's reader decodes it once", () => {
    const html = headHtml(resolvePageHead({ title: "Fish & Chips", description: `She said "it's <b>"` }));
    expect(html).toContain("<title>Fish &amp; Chips | Hedgie Hub</title>");
    expect(html).toContain('content="She said &quot;it&#x27;s &lt;b&gt;&quot;"');
  });
});

describe("shareView", () => {
  const profile: PublicWriterProfile = { handle: "ada", name: "Ada Example", photoUrl: "https://cdn.example.com/ada.jpg", bio: "Writes cozy mysteries.", links: { instagram: null, facebook: null, x: null }, publishedAt: null, updatedAt: "2026-12-01T00:00:00Z" };

  it("reads a page the way the Hub reads a link it previews", () => {
    const view = shareView(writerProfileMetadata(profile, { indexed: true }), `${APP_URL}/w/ada`);
    expect(view.host).toBe(new URL(APP_URL).host);
    expect(view.read).toEqual({ title: "Ada Example", description: "Writes cozy mysteries.", siteName: null, imageUrl: "https://cdn.example.com/ada.jpg" });
    expect(view.image).toEqual({ url: "https://cdn.example.com/ada.jpg" });
    expect(view.head.og.type).toBe("profile");
  });

  it("has no picture for a page without one", () => {
    const view = shareView(writerProfileMetadata({ ...profile, photoUrl: null }, { indexed: false }), `${APP_URL}/w/ada`);
    expect(view.image).toBeNull();
    expect(view.read.imageUrl).toBeNull();
    expect(view.head.robots).toBe("noindex, nofollow");
  });
});

describe("a page of another site (inheritSite: false)", () => {
  it("has nothing of the Hub's layout: no template, no site description, no site picture", () => {
    const head = resolvePageHead({ title: "Notes" }, { inheritSite: false });
    expect(head.title).toBe("Notes");
    expect(head.description).toBeNull();
    expect(head.og.images).toEqual([]);
    expect(resolvePageHead({}, { inheritSite: false }).title).toBe("");
  });

  it("reads the app's own address as https when it is served over http, so a local stack still shows pictures", () => {
    const view = shareView({ openGraph: { images: [`${APP_URL}/a.png`] } }, "https://notes.example.com/a", { inheritSite: false });
    expect(view.read.imageUrl).toBe(new URL(`${APP_URL}/a.png`).href.replace(/^http:/, "https:"));
  });
});
