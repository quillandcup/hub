import { describe, expect, it } from "vitest";
import { APP_URL } from "@/lib/config";
import { CRAWLER_READ_BYTES, HEAVY_BLOCK_BYTES, linkChecks, ogTagsEarly } from "@/lib/link-previews/checks";
import { headHtml, shareView } from "@/lib/link-previews/resolve";
import { publicBookshelfMetadata } from "@/lib/link-previews/bookshelf";
import type { Metadata } from "next";

const check = (metadata: Metadata, id: string) => {
  const view = shareView(metadata, `${APP_URL}/x`);
  return linkChecks(view, headHtml(view.head)).find((c) => c.id === id);
};
const og = (image: { url: string; width?: number; height?: number; alt?: string } | null): Metadata => ({
  title: "T",
  description: "D",
  openGraph: { title: "T", description: "D", url: `${APP_URL}/x`, images: image ? [image] : undefined },
  twitter: { card: "summary_large_image" },
});

describe("linkChecks", () => {
  it("passes a page with every tag and a large picture of the right shape", () => {
    const view = shareView(og({ url: `${APP_URL}/a.png`, width: 1200, height: 630, alt: "x" }), `${APP_URL}/x`);
    const checks = linkChecks(view, headHtml(view.head));
    expect(checks.filter((c) => !c.ok)).toEqual([]);
    expect(checks.map((c) => c.id)).toEqual(["og-title", "og-description", "og-url", "og-image", "og-image-alt", "og-image-size", "og-image-shape", "twitter-card", "tags-early"]);
  });

  it("says when there is no picture, and that a large Twitter card needs one", () => {
    expect(check(og(null), "og-image")).toMatchObject({ ok: false });
    expect(check(og(null), "twitter-card")).toMatchObject({ ok: false, detail: "A large Twitter card without a picture." });
    expect(check(publicBookshelfMetadata(), "twitter-card")).toMatchObject({ ok: true });
  });

  it("flags a picture that is too small or the wrong shape, and one that is not an address a crawler can fetch", () => {
    expect(check(og({ url: `${APP_URL}/a.png`, width: 300, height: 157 }), "og-image-size")).toMatchObject({ ok: false });
    expect(check(og({ url: `${APP_URL}/a.png`, width: 1200, height: 1200 }), "og-image-shape")).toMatchObject({ ok: false });
    expect(check(og({ url: "http://cdn.example.com/a.png", width: 1200, height: 630 }), "og-image")).toMatchObject({ ok: false });
    expect(check(og({ url: "https://cdn.example.com/a.png", width: 1200, height: 630 }), "og-image")).toMatchObject({ ok: true });
  });

  it("checks that a picture on the small card is close to a square, as a writer's photo is", () => {
    const small = (width: number, height: number): Metadata => ({ ...og({ url: `${APP_URL}/a.png`, width, height, alt: "x" }), twitter: { card: "summary" } });
    expect(check(small(600, 600), "twitter-summary-shape")).toMatchObject({ ok: true });
    expect(check(small(1200, 630), "twitter-summary-shape")).toMatchObject({ ok: false });
    expect(check(og({ url: `${APP_URL}/a.png`, width: 1200, height: 630 }), "twitter-summary-shape")).toBeUndefined();
    expect(check({ ...og({ url: `${APP_URL}/a.png` }), twitter: { card: "summary" } }, "twitter-summary-shape")).toBeUndefined();
  });

  it("does not judge a picture whose size is not declared, and notes a missing description or title", () => {
    expect(check(og({ url: `${APP_URL}/a.png` }), "og-image-size")).toMatchObject({ ok: true });
    expect(check({ title: "T", openGraph: { title: "T" }, description: undefined }, "og-description")).toMatchObject({ ok: false });
    expect(check({ openGraph: { url: `${APP_URL}/x` } }, "og-title")).toMatchObject({ ok: true });
  });

  it("notes a missing og:url and one that is not absolute", () => {
    expect(check({ title: "T", openGraph: {} }, "og-url")).toMatchObject({ ok: true, detail: expect.stringContaining("No og:url") });
    expect(check({ title: "T", openGraph: { url: "http://other.example.com/x" } }, "og-url")).toMatchObject({ ok: false });
  });
});

describe("ogTagsEarly", () => {
  const tag = (n: number) => `<meta property="og:title" content="${"x".repeat(n)}"/>`;

  it("is fine for a head whose tags come first", () => {
    expect(ogTagsEarly(`<head><title>T</title>${tag(5)}<style>${"a".repeat(HEAVY_BLOCK_BYTES + 1)}</style></head>`)).toMatchObject({ ok: true });
  });

  it("fails a page with no Open Graph tags", () => {
    expect(ogTagsEarly("<head><title>T</title></head>")).toMatchObject({ ok: false, detail: "The page has no Open Graph tags." });
  });

  it("fails when a large script or style comes before the tags", () => {
    expect(ogTagsEarly(`<head><script>${"a".repeat(HEAVY_BLOCK_BYTES + 1)}</script>${tag(5)}</head>`)).toMatchObject({ ok: false, detail: expect.stringContaining("script block") });
    expect(ogTagsEarly(`<head><style>${"a".repeat(10)}</style>${tag(5)}</head>`)).toMatchObject({ ok: true });
  });

  it("fails when the tags end past what a crawler reads", () => {
    const result = ogTagsEarly(`<head>${"<!-- -->".repeat(CRAWLER_READ_BYTES / 8)}${tag(5)}</head>`);
    expect(result.ok).toBe(false);
    expect(result.detail).toContain("past the first");
  });
});
