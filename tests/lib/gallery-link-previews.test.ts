/**
 * The Link previews group of the Demo gallery, and its drift test: a page that sets Open Graph or Twitter tags, or draws a share picture,
 * must be a surface of `LINK_PREVIEW_SURFACES` (with a gallery entry, and calling the builder the gallery calls), or be listed in
 * `NOT_A_LINK_PREVIEW` with a reason. Like the notification kinds, a new one fails here until it is shown.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { APP_URL } from "@/lib/config";
import { LINK_PREVIEW_EMBEDS, LINK_PREVIEW_SURFACES, NOT_A_LINK_PREVIEW } from "@/lib/gallery/link-preview-surfaces";
import { LINK_PREVIEW_DEFS, LINK_PREVIEW_GALLERY_ENTRIES, LINK_PREVIEW_NOW, LINK_PREVIEW_SECTION, linkPreviewDef, linkPreviewSample } from "@/lib/gallery/link-preview-samples";
import { PAGE_PLATFORM_IDS, SHARE_PLATFORMS, platformById } from "@/lib/gallery/link-preview-platforms";
import { GALLERY_ENTRIES, galleryEntry } from "@/lib/gallery/registry";
import { shareView } from "@/lib/link-previews/resolve";

const ROOT = path.resolve(__dirname, "../..");
const read = (file: string) => readFileSync(path.join(ROOT, file), "utf8");

function filesUnder(dir: string): string[] {
  return readdirSync(path.join(ROOT, dir)).flatMap((name) => {
    const rel = `${dir}/${name}`;
    return statSync(path.join(ROOT, rel)).isDirectory() ? filesUnder(rel) : [rel];
  });
}

/** What makes a file under `src/app` a maker of link previews: Open Graph or Twitter tags of its own, a drawn picture, or a builder. */
const RAW = /\bopenGraph\b|ImageResponse|\btwitter\s*:\s*\{/;
const BUILDER_IMPORT = /from "@\/lib\/(link-previews\/|writer-profile-seo")/;
const PICTURE_FILE = /(^|\/)(opengraph|twitter)-image\.[a-z]+$/;

const APP_FILES = filesUnder("src/app");

describe("every page that makes link previews is in the gallery", () => {
  const listed = new Set<string>([
    ...Object.values(LINK_PREVIEW_SURFACES).flatMap((s) => [s.appFile, ...("pictureFiles" in s ? s.pictureFiles : [])]),
    ...Object.keys(NOT_A_LINK_PREVIEW),
  ]);

  it("lists each file under src/app that sets the tags, draws a share picture or imports a builder, or says why not", () => {
    const makers = APP_FILES.filter((f) => PICTURE_FILE.test(f) || (/\.tsx?$/.test(f) && (RAW.test(read(f)) || BUILDER_IMPORT.test(read(f)))));
    const missing = makers.filter((f) => !listed.has(f));
    expect(missing, `a page makes link previews but has no gallery entry: add it to LINK_PREVIEW_SURFACES (src/lib/gallery/link-preview-surfaces.ts), or to NOT_A_LINK_PREVIEW with a reason`).toEqual([]);
  });

  it("has no stale exemption: each one names a file that exists, still makes link previews, and has a reason", () => {
    for (const [file, reason] of Object.entries(NOT_A_LINK_PREVIEW)) {
      expect(existsSync(path.join(ROOT, file)), `${file} is listed in NOT_A_LINK_PREVIEW but is gone`).toBe(true);
      expect(RAW.test(read(file)) || BUILDER_IMPORT.test(read(file)), `${file} no longer makes link previews: take it off NOT_A_LINK_PREVIEW`).toBe(true);
      expect(reason.length, `${file} needs a reason`).toBeGreaterThan(20);
    }
  });

  it("sends no exemption for a page that is a surface", () => {
    for (const s of Object.values(LINK_PREVIEW_SURFACES)) expect(NOT_A_LINK_PREVIEW[s.appFile], s.appFile).toBeUndefined();
  });
});

describe("each page calls the builder the gallery calls", () => {
  for (const [id, surface] of Object.entries(LINK_PREVIEW_SURFACES)) {
    it(`${id}: ${surface.appFile} imports and calls ${surface.builder.name} from ${surface.builderModule}`, () => {
      const source = read(surface.appFile);
      expect(surface.builder.name, "the builder has a name").not.toBe("");
      const importLine = source.split("\n").find((line) => line.startsWith("import ") && line.includes(`from "${surface.builderModule}"`));
      expect(importLine, `${surface.appFile} imports from ${surface.builderModule}`).toBeDefined();
      expect(importLine).toContain(surface.builder.name);
      expect(source).toContain(`${surface.builder.name}(`);
    });

    it(`${id}: sets no Open Graph or Twitter tags of its own`, () => {
      expect(read(surface.appFile)).not.toMatch(/\bopenGraph\s*:|\btwitter\s*:\s*\{/);
    });

    it(`${id}: its picture files exist, and its entry is in the gallery`, () => {
      for (const file of "pictureFiles" in surface ? surface.pictureFiles : []) expect(existsSync(path.join(ROOT, file)), file).toBe(true);
      expect(galleryEntry(surface.entry), surface.entry).toBeDefined();
      expect(linkPreviewDef(surface.entry), surface.entry).toBeDefined();
    });
  }

  it("the embeds' frames render the real components", () => {
    const frame = read("src/app/(admin-bare)/admin/gallery/frame/[entry]/LinkPreviewFrame.tsx");
    for (const embed of LINK_PREVIEW_EMBEDS) {
      expect(frame, embed.entry).toContain(`from "${embed.component}"`);
      expect(frame, embed.entry).toContain(`<${embed.componentName} `);
      expect(existsSync(path.join(ROOT, `src${embed.component.slice(1)}.tsx`)), embed.component).toBe(true);
      expect(galleryEntry(embed.entry), embed.entry).toBeDefined();
    }
  });
});

describe("the entries", () => {
  it("are in the registry, in one folder, one for each surface and embed and nothing else", () => {
    const ids = [...Object.values(LINK_PREVIEW_SURFACES).map((s) => s.entry), ...LINK_PREVIEW_EMBEDS.map((e) => e.entry)];
    expect(LINK_PREVIEW_GALLERY_ENTRIES.map((e) => e.id).sort()).toEqual([...ids].sort());
    for (const entry of LINK_PREVIEW_GALLERY_ENTRIES) {
      expect(GALLERY_ENTRIES).toContain(entry);
      expect(entry.section).toBe(LINK_PREVIEW_SECTION);
      expect(entry.id).toMatch(/^link-preview-[a-z-]+$/);
    }
    expect(new Set(GALLERY_ENTRIES.map((e) => e.id)).size, "entry ids are unique").toBe(GALLERY_ENTRIES.length);
  });

  it("offer a platform step for each place a page is shared, and only the chat for the embeds", () => {
    for (const def of LINK_PREVIEW_DEFS) {
      const labels = def.platforms.map((id) => platformById(id)!.label);
      for (const persona of def.entry.personas) {
        expect(persona.steps).toEqual(labels);
        expect(persona.now).toBe(LINK_PREVIEW_NOW);
      }
      expect(def.entry.stepLabel).toBe("Where it is shared");
      const embed = LINK_PREVIEW_EMBEDS.some((e) => e.entry === def.entry.id);
      // Only the year card has a picture for the Instagram post (the 3:4 portrait its Share step saves), as the step after the page platforms.
      const pages = def.entry.id === "link-preview-penned" ? [...PAGE_PLATFORM_IDS, "instagram-post"] : PAGE_PLATFORM_IDS;
      expect(def.platforms, def.entry.id).toEqual(embed || def.entry.id === "link-preview-chat-site" ? ["chat"] : pages);
    }
  });

  it("has Instagram, iMessage, Facebook, LinkedIn, Slack and X among the platforms, Instagram first of its kind, and calls the Instagram facts approximate", () => {
    const ids = SHARE_PLATFORMS.map((p) => p.id);
    for (const id of ["slack", "imessage", "instagram-dm", "instagram-story", "instagram-caption", "facebook", "linkedin", "x", "chat"]) expect(ids).toContain(id);
    expect(ids.indexOf("x"), "X is the last of the social ones").toBeGreaterThan(ids.indexOf("instagram-dm"));
    for (const id of ["instagram-dm", "instagram-story", "instagram-caption"] as const) {
      expect(platformById(id)!.caption).toContain("third-party guide, not Meta's documentation");
      expect(platformById(id)!.fidelity).toBe("approximation");
    }
    expect(platformById("chat")!.fidelity).toBe("real");
    expect(SHARE_PLATFORMS.filter((p) => p.fidelity === "real").map((p) => p.id)).toEqual(["chat"]);
    expect(platformById("instagram-caption")!.caption).toContain("not tappable");
    expect(platformById("instagram-story")!.caption).toContain("frozen");
    expect(platformById("instagram-dm")!.caption).toContain("first megabyte");
  });

  it("have versions with unique ids and plain descriptions, and hold no real address or person", () => {
    for (const def of LINK_PREVIEW_DEFS) {
      expect(def.samples.length, def.entry.id).toBeGreaterThan(0);
      expect(new Set(def.samples.map((s) => s.id)).size, `${def.entry.id} version ids`).toBe(def.samples.length);
      expect(def.entry.personas.map((p) => p.id)).toEqual(def.samples.map((s) => s.id));
    }
    const text = JSON.stringify(LINK_PREVIEW_DEFS.flatMap((d) => d.samples));
    expect(text).not.toMatch(/@(?!example\.)[a-z0-9-]+\.[a-z]{2,}/i);
    expect(text).not.toMatch(/[A-Za-z0-9_-]{30,}\.[A-Za-z0-9_-]{30,}/);
  });

  it("falls back to the first version for one that is not there", () => {
    const def = linkPreviewDef("link-preview-course")!;
    expect(linkPreviewSample(def, "nope")).toBe(def.samples[0]);
    expect(linkPreviewSample(def, "no-thumbnail").id).toBe("no-thumbnail");
    expect(linkPreviewDef("penned")).toBeUndefined();
  });
});

describe("the samples are what the builders make", () => {
  const view = (entry: string, persona: string) => {
    const sample = linkPreviewSample(linkPreviewDef(entry)!, persona);
    if (sample.kind !== "page") throw new Error("not a page");
    return shareView(sample.metadata, sample.pageUrl);
  };

  it("a link to a signed-in page is the sign-in page with the site's picture, as a large card", () => {
    const v = view("link-preview-site", "login");
    expect(v.head.title).toBe("Login | Hedgie Hub");
    expect(v.head.twitter.card).toBe("summary_large_image");
    expect(v.head.og.images[0].url).toBe(`${APP_URL}/opengraph-image.jpg`);
  });

  it("the public Bookshelf carries the site's picture, with its size and description, as a large card", () => {
    const v = view("link-preview-bookshelf", "default");
    expect(v.image).toMatchObject({ url: `${APP_URL}/opengraph-image.jpg`, width: 1200, height: 630 });
    expect(v.image?.alt).toBeTruthy();
    expect(v.head.twitter.card).toBe("summary_large_image");
  });

  it("every picture the page types declare has a description and a size", () => {
    for (const [entry, persona] of [["link-preview-site", "login"], ["link-preview-bookshelf", "default"], ["link-preview-landing", "full"], ["link-preview-course", "thumbnail"], ["link-preview-lesson", "thumbnail"], ["link-preview-penned", "books"]] as const) {
      const image = view(entry, persona).head.og.images[0];
      expect(image.alt, `${entry} alt`).toBeTruthy();
      expect(image.width && image.height, `${entry} size`).toBeTruthy();
    }
  });

  it("the year card names no site name, as the layout does", () => {
    expect(view("link-preview-penned", "books").head.og.siteName).toBeNull();
  });

  it("a writer's square photo is the small card with the photo", () => {
    const v = view("link-preview-writer", "photo");
    expect(v.head.twitter.card).toBe("summary");
    expect(v.image).not.toBeNull();
  });

  it("a landing page with no description has none (Next drops the site's), and one with no image is the small card", () => {
    expect(view("link-preview-landing", "no-description").head.description).toBeNull();
    expect(view("link-preview-landing", "no-image").head.twitter.card).toBe("summary");
    expect(view("link-preview-landing", "full").head.twitter.card).toBe("summary_large_image");
    expect(view("link-preview-landing", "no-seo-title").head.og.title).toBe("Spring Sprint");
  });

  it("the year card's picture is the card's own route, and its description says what is on it", () => {
    const v = view("link-preview-penned", "books");
    expect(v.head.og.images[0].url).toBe(`${APP_URL}/admin/gallery/image/penned-books`);
    expect(v.head.og.images[0].alt).toContain("The Lighthouse Bakery Murders");
    expect(view("link-preview-penned", "generic").head.og.title).toBe("Quill & Cup Penned: a year of writing");
  });

  it("a course without a thumbnail or an excerpt, a lesson and a writer without a photo are the small cards with their fallbacks", () => {
    expect(view("link-preview-course", "no-thumbnail").head.twitter.card).toBe("summary");
    expect(view("link-preview-course", "no-excerpt").head.description).toContain("Sign in to open it.");
    expect(view("link-preview-lesson", "no-excerpt").head.description).toContain("Sign in to watch.");
    expect(view("link-preview-writer", "no-photo").head.twitter.card).toBe("summary");
    expect(view("link-preview-writer", "no-bio").head.description).toContain("is a writer in the Quill & Cup community");
    expect(view("link-preview-writer", "long-bio").head.description!.length).toBeLessThanOrEqual(155);
  });

  it("pictures are on the app's own address, so the gallery loads them itself", () => {
    for (const def of LINK_PREVIEW_DEFS) {
      for (const sample of def.samples) {
        if (sample.kind === "hub-link") continue;
        const v = shareView(sample.metadata, sample.pageUrl, { inheritSite: sample.kind === "page" });
        for (const image of [...v.head.og.images, ...v.head.twitter.images]) expect(new URL(image.url).host, `${def.entry.id}/${sample.id}`).toBe(new URL(APP_URL).host);
      }
    }
  });
});
