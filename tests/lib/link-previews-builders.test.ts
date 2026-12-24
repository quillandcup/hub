/**
 * The builders every page with its own link preview calls from `generateMetadata` (or its `metadata` export), and the Demo gallery
 * calls too (`src/lib/link-previews/`). Each is pure: data in, Open Graph and Twitter fields out.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { APP_URL, PUBLIC_PAGES_URL } from "@/lib/config";
import { SITE_SHARE_IMAGE, SITE_DESCRIPTION, siteShareImage, siteShareMetadata } from "@/lib/link-previews/site";
import { publicBookshelfMetadata } from "@/lib/link-previews/bookshelf";
import { coursePreviewMetadata, lessonPreviewMetadata } from "@/lib/link-previews/course";
import { landingPageMetadata } from "@/lib/link-previews/landing";
import { PENNED_FIND_OUT, PENNED_GENERIC_TEXT, PENNED_GENERIC_TITLE, pennedShareMetadata } from "@/lib/link-previews/penned";
import { PUBLIC_BOOKSHELF_DESCRIPTION, PUBLIC_BOOKSHELF_TITLE, publicBookshelfUrl } from "@/lib/public-bookshelf";
import { shareText, shareTitle, type ShareCard } from "@/lib/penned-share";

const card: ShareCard = { year: 2026, stats: { prickles: 142, streak: 12 }, name: "Ada Example" };

describe("siteShareMetadata", () => {
  it("is the description, the website type and the large Twitter card every page starts from", () => {
    expect(siteShareMetadata()).toEqual({ description: SITE_DESCRIPTION, openGraph: { type: "website" }, twitter: { card: "summary_large_image" } });
  });

  it("names no site name: its ampersand shows literally in Slack's iPhone app", () => {
    expect(siteShareMetadata().openGraph).not.toHaveProperty("siteName");
  });

  it("describes the picture, and says the same in the alt file Next writes as og:image:alt", () => {
    expect(SITE_SHARE_IMAGE.alt.length).toBeGreaterThan(20);
    expect(readFileSync(path.resolve(__dirname, "../../src/app/opengraph-image.alt.txt"), "utf8")).toBe(SITE_SHARE_IMAGE.alt);
    expect(siteShareImage()).toEqual({ url: SITE_SHARE_IMAGE.path, width: 1200, height: 630, alt: SITE_SHARE_IMAGE.alt });
  });

  it("names a picture that is the 1200 x 630 file the app serves", async () => {
    const file = readFileSync(path.resolve(__dirname, "../../src/app", SITE_SHARE_IMAGE.path.slice(1)));
    const { width, height } = await sharp(file).metadata();
    expect({ width, height }).toEqual({ width: SITE_SHARE_IMAGE.width, height: SITE_SHARE_IMAGE.height });
  });
});

describe("pennedShareMetadata", () => {
  const urls = { pageUrl: `${APP_URL}/penned/share?c=t`, imageUrl: `${APP_URL}/api/penned/card?c=t` };

  it("titles a card with the member's name and the year, and points to the community", () => {
    const m = pennedShareMetadata({ card, titles: [], ...urls });
    expect(m.title).toBe(shareTitle(card));
    expect(m.description).toBe(PENNED_FIND_OUT);
    expect(m.robots).toEqual({ index: false, follow: false });
    expect(m.openGraph).not.toHaveProperty("siteName");
    expect(m.openGraph).toMatchObject({ type: "website", url: urls.pageUrl, title: shareTitle(card), description: PENNED_FIND_OUT });
    expect(m.twitter).toMatchObject({ card: "summary_large_image", title: shareTitle(card), description: PENNED_FIND_OUT });
  });

  it("describes the picture for people who cannot see it, with the books when it has them", () => {
    const m = pennedShareMetadata({ card, titles: ["The Lighthouse Bakery Murders"], ...urls });
    const image = (m.openGraph as { images: { url: string; width: number; height: number; alt: string }[] }).images[0];
    expect(image).toEqual({ url: urls.imageUrl, width: 1200, height: 630, alt: shareText(card, ["The Lighthouse Bakery Murders"]) });
    expect((m.twitter as { images: { url: string; alt: string }[] }).images).toEqual([{ url: urls.imageUrl, alt: image.alt }]);
  });

  it("is the generic card without a card (no or a bad token)", () => {
    const m = pennedShareMetadata({ card: null, titles: [], ...urls });
    expect(m.title).toBe(PENNED_GENERIC_TITLE);
    expect(m.description).toBe(PENNED_GENERIC_TEXT);
    expect((m.openGraph as { images: { alt: string }[] }).images[0].alt).toBe(PENNED_GENERIC_TEXT);
  });
});

describe("coursePreviewMetadata", () => {
  const course = { slug: "plot-it-out", title: "Plot It Out", excerpt: "Six weeks to a plot you can write from.", thumbnailSrc: "/api/media/med_1/event_hero", thumbnailSize: { width: 1280, height: 720 } };

  it("is the large card with the thumbnail's address on this site and its size", () => {
    const m = coursePreviewMetadata(course);
    expect(m.title).toBe("Plot It Out");
    expect(m.description).toBe(course.excerpt);
    expect(m.robots).toEqual({ index: false, follow: false });
    expect(m.openGraph).toMatchObject({ type: "website", url: `${APP_URL}/courses/plot-it-out`, images: [{ url: `${APP_URL}/api/media/med_1/event_hero`, alt: "Plot It Out", width: 1280, height: 720 }] });
    expect(m.twitter).toMatchObject({ card: "summary_large_image", images: [`${APP_URL}/api/media/med_1/event_hero`] });
  });

  it("keeps an absolute thumbnail address as it is, and leaves the size out when unknown", () => {
    const m = coursePreviewMetadata({ ...course, thumbnailSrc: "https://cdn.example.com/t.jpg", thumbnailSize: null });
    expect((m.openGraph as { images: unknown[] }).images).toEqual([{ url: "https://cdn.example.com/t.jpg", alt: "Plot It Out" }]);
  });

  it("is the small card with no picture, and says it needs a sign-in when there is no excerpt", () => {
    const m = coursePreviewMetadata({ ...course, excerpt: null, thumbnailSrc: null, thumbnailSize: null });
    expect(m.description).toBe("Plot It Out, a course for Quill & Cup members. Sign in to open it.");
    expect((m.openGraph as { images?: unknown }).images).toBeUndefined();
    expect(m.twitter).toMatchObject({ card: "summary", images: undefined });
  });
});

describe("lessonPreviewMetadata", () => {
  const lesson = { courseSlug: "plot-it-out", courseTitle: "Plot It Out", title: "Your first beat", excerpt: "Start with the moment everything changes.", thumbnailSrc: "/api/media/med_2/event_hero", thumbnailSize: null };

  it("is an article titled by the lesson in its course, with the lesson's address", () => {
    const m = lessonPreviewMetadata(lesson, "les_1");
    expect(m.title).toBe("Your first beat · Plot It Out");
    expect(m.openGraph).toMatchObject({ type: "article", url: `${APP_URL}/courses/plot-it-out/lessons/les_1`, images: [{ url: `${APP_URL}/api/media/med_2/event_hero`, alt: "Your first beat" }] });
    expect(m.twitter).toMatchObject({ card: "summary_large_image" });
  });

  it("is the small card with a sign-in line when it has no picture or excerpt", () => {
    const m = lessonPreviewMetadata({ ...lesson, excerpt: null, thumbnailSrc: null }, "les_1");
    expect(m.description).toBe("A lesson in Plot It Out. Sign in to watch.");
    expect(m.twitter).toMatchObject({ card: "summary", images: undefined });
  });
});

describe("landingPageMetadata", () => {
  const page = { slug: "spring-sprint", title: "Spring Sprint", seoTitle: null, seoDescription: "Thirty days of showing up." };

  it("uses the page's title for the card when staff wrote no search title, and the canonical address", () => {
    const m = landingPageMetadata(page, { imageUrl: null, faviconSrc: null });
    expect(m.title).toBe("Spring Sprint");
    expect(m.alternates).toEqual({ canonical: `${PUBLIC_PAGES_URL}/p/spring-sprint` });
    expect(m.openGraph).toMatchObject({ title: "Spring Sprint", description: "Thirty days of showing up.", type: "website", url: `${PUBLIC_PAGES_URL}/p/spring-sprint`, images: undefined });
    expect(m.twitter).toMatchObject({ card: "summary", images: undefined });
    expect(m).not.toHaveProperty("icons");
  });

  it("prefers the search title, and is the large card with the social image and the favicon of the page", () => {
    const imageUrl = `${APP_URL}/api/media/med_3/event_hero`;
    const m = landingPageMetadata({ ...page, seoTitle: "Join the Spring Sprint" }, { imageUrl, faviconSrc: "/api/media/med_4/thumb" });
    expect(m.title).toBe("Join the Spring Sprint");
    expect(m.icons).toEqual({ icon: "/api/media/med_4/thumb" });
    expect(m.openGraph).toMatchObject({ title: "Join the Spring Sprint", images: [{ url: imageUrl, width: 1600, height: 900, alt: "Join the Spring Sprint" }] });
    expect(m.twitter).toMatchObject({ card: "summary_large_image", images: [imageUrl] });
  });

  it("carries no description at all when staff wrote none", () => {
    const m = landingPageMetadata({ ...page, seoDescription: null }, { imageUrl: null, faviconSrc: null });
    expect(m.description).toBeUndefined();
    expect((m.openGraph as { description?: string }).description).toBeUndefined();
  });
});

describe("publicBookshelfMetadata", () => {
  it("is an indexed large card canonical at the Bookshelf's own address, with the site's picture named again (its openGraph replaces the site's)", () => {
    const m = publicBookshelfMetadata();
    expect(m.title).toBe(PUBLIC_BOOKSHELF_TITLE);
    expect(m.description).toBe(PUBLIC_BOOKSHELF_DESCRIPTION);
    expect(m.alternates).toEqual({ canonical: publicBookshelfUrl() });
    expect(m.robots).toEqual({ index: true, follow: true });
    expect(m.openGraph).toEqual({ title: PUBLIC_BOOKSHELF_TITLE, description: PUBLIC_BOOKSHELF_DESCRIPTION, type: "website", url: publicBookshelfUrl(), images: [siteShareImage()] });
    expect(m.twitter).toEqual({ card: "summary_large_image", title: PUBLIC_BOOKSHELF_TITLE, description: PUBLIC_BOOKSHELF_DESCRIPTION });
  });
});
