import { describe, expect, it } from "vitest";
import { APP_URL } from "@/lib/config";
import { GALLERY_IMAGE_PATH, PENNED_PICTURE_SAMPLES, PLACEHOLDER_IMAGES, galleryImageUrl, galleryPicture, gallerySrc, pennedPictureName, pennedPortraitName, siteImageUrl } from "@/lib/gallery/link-preview-images";
import { chatCardFor } from "@/lib/gallery/link-preview-chat";
import { LARGE_RATIO_MIN, cardContent, cardPicture } from "@/lib/gallery/link-preview-layout";
import { shareView } from "@/lib/link-previews/resolve";

describe("gallery pictures", () => {
  it("names each stand-in and each year-card sample, and nothing else", () => {
    for (const name of Object.keys(PLACEHOLDER_IMAGES)) expect(galleryPicture(name)).toEqual({ kind: "placeholder", name });
    for (const sample of PENNED_PICTURE_SAMPLES) expect(galleryPicture(pennedPictureName(sample.id))).toEqual({ kind: "penned", sample });
    for (const sample of PENNED_PICTURE_SAMPLES) expect(galleryPicture(pennedPortraitName(sample.id))).toEqual({ kind: "penned", sample, portrait: true });
    expect(galleryPicture("nothing")).toBeNull();
    expect(galleryPicture("penned-nothing")).toBeNull();
    expect(galleryPicture("penned-portrait-nothing")).toBeNull();
  });

  it("gives a picture an absolute address on the app, and the frame loads it by its path", () => {
    expect(galleryImageUrl("social-wide")).toBe(`${APP_URL}${GALLERY_IMAGE_PATH}/social-wide`);
    expect(gallerySrc(galleryImageUrl("social-wide"))).toBe(`${GALLERY_IMAGE_PATH}/social-wide`);
    expect(gallerySrc(siteImageUrl())).toBe("/opengraph-image.jpg");
    expect(gallerySrc(`${APP_URL}/a.png?v=2`)).toBe("/a.png?v=2");
  });

  it("loads nothing from another site, and nothing that is not an address", () => {
    expect(gallerySrc("https://cdn.example.com/a.png")).toBeNull();
    expect(gallerySrc("not a url")).toBeNull();
    expect(gallerySrc(null)).toBeNull();
    expect(gallerySrc(undefined)).toBeNull();
  });
});

describe("cardPicture and cardContent", () => {
  const wide = shareView({ title: "T", description: "D", openGraph: { siteName: "S", images: [{ url: galleryImageUrl("social-wide"), width: 1200, height: 630, alt: "alt" }] } }, `${APP_URL}/x`);

  it("takes the picture's declared size and says it is large when it is wide", () => {
    expect(cardPicture(wide, "og")).toEqual({ src: `${GALLERY_IMAGE_PATH}/social-wide`, alt: "alt", ratio: 1200 / 630, large: true });
    expect(cardContent(wide)).toMatchObject({ host: new URL(APP_URL).host, siteName: "S", title: "T | Hedgie Hub", description: "D" });
  });

  it("uses a sample's hint when no size is declared, and a squarer picture is small", () => {
    const view = shareView({ openGraph: { images: [galleryImageUrl("portrait")] } }, `${APP_URL}/x`);
    expect(cardPicture(view, "og")).toMatchObject({ ratio: null, large: true });
    expect(cardPicture(view, "og", { width: 600, height: 600 })).toMatchObject({ ratio: 1, large: false });
    expect(1.9).toBeGreaterThan(LARGE_RATIO_MIN);
  });

  it("is null without a picture or with one the gallery cannot load, and reads the Twitter picture for X", () => {
    expect(cardPicture(shareView({ openGraph: null, twitter: {} }, `${APP_URL}/x`), "og")).toBeNull();
    expect(cardPicture(shareView({ openGraph: { images: ["https://cdn.example.com/a.png"] } }, `${APP_URL}/x`), "og")).toBeNull();
    const view = shareView({ openGraph: { images: [galleryImageUrl("social-wide")] }, twitter: { images: [galleryImageUrl("portrait")] } }, `${APP_URL}/x`);
    expect(cardPicture(view, "twitter")!.src).toBe(`${GALLERY_IMAGE_PATH}/portrait`);
  });

  it("falls back to the host for a title when the page has none", () => {
    const view = shareView({ title: { absolute: "" } }, "https://notes.example.com/a", { inheritSite: false });
    expect(cardContent(view).title).toBe("notes.example.com");
  });
});

describe("chatCardFor", () => {
  const url = "https://notes.example.com/plotting";

  it("makes the chat's own card from what the reader found, with the picture on the gallery's route", () => {
    const view = shareView({ title: { absolute: "Plotting" }, description: "How.", openGraph: { siteName: "Notes", images: [galleryImageUrl("social-wide")] } }, url, { inheritSite: false });
    expect(chatCardFor(view)).toMatchObject({ kind: "card", hubPreview: true, title: "Plotting", text: "How.", serviceName: "Notes", titleLink: url, imageUrl: `${GALLERY_IMAGE_PATH}/social-wide` });
  });

  it("is the picture alone for a link straight to a picture, and nothing when the page says nothing", () => {
    const picture = shareView({ openGraph: { images: [galleryImageUrl("social-wide")] } }, url, { inheritSite: false });
    expect(chatCardFor(picture, { pictureOnly: true })).toMatchObject({ imageUrl: `${GALLERY_IMAGE_PATH}/social-wide`, title: null });
    expect(chatCardFor(shareView({}, url, { inheritSite: false }), {})).toBeNull();
    expect(chatCardFor(shareView({ title: { absolute: "T" } }, url, { inheritSite: false }))).toMatchObject({ imageUrl: null });
  });
});
