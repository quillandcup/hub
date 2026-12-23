import { publicBookshelfMetadata } from "@/lib/link-previews/bookshelf";
import { coursePreviewMetadata, lessonPreviewMetadata } from "@/lib/link-previews/course";
import { landingPageMetadata } from "@/lib/link-previews/landing";
import { pennedShareMetadata } from "@/lib/link-previews/penned";
import { siteShareMetadata } from "@/lib/link-previews/site";
import { writerProfileMetadata } from "@/lib/writer-profile-seo";

/**
 * Every page of the app that builds its own link-preview tags, and the Demo gallery entry that draws it. Each is a pair: the page
 * (`appFile`) calls `builder`, and the gallery's samples (`link-preview-samples.ts`) call the same function by way of this table, so
 * what the gallery shows is what the page serves. `tests/lib/gallery-link-previews.test.ts` is the drift test: it fails for a page
 * under `src/app` that sets Open Graph or Twitter tags, or draws a share picture, and is neither here nor in `NOT_A_LINK_PREVIEW` with a
 * reason, and for a page that does not call the builder named here.
 *
 * Adding a page type: build its tags in a function in `src/lib/link-previews/`, call it from the page, add it here, and add samples
 * and an entry in `link-preview-samples.ts`.
 */
export interface LinkPreviewSurface {
  /** The gallery entry that draws it. */
  entry: string;
  /** The page (or layout) that serves the tags, from the repository root. It calls `builder` and sets no `openGraph` or `twitter` of its own. */
  appFile: string;
  /** The module the builder is imported from, as the page writes it. */
  builderModule: string;
  /** The builder: data in, `Metadata` out. Its `name` is what the page is checked for. */
  builder: (...args: never[]) => unknown;
  /** Other files that draw this page's share picture (a route that renders it, or a file Next serves), from the repository root. */
  pictureFiles?: readonly string[];
}

export const LINK_PREVIEW_SURFACES = {
  site: { entry: "link-preview-site", appFile: "src/app/layout.tsx", builderModule: "@/lib/link-previews/site", builder: siteShareMetadata, pictureFiles: ["src/app/opengraph-image.jpg"] },
  penned: { entry: "link-preview-penned", appFile: "src/app/penned/share/page.tsx", builderModule: "@/lib/link-previews/penned", builder: pennedShareMetadata, pictureFiles: ["src/app/api/penned/card/route.ts"] },
  landing: { entry: "link-preview-landing", appFile: "src/app/p/[slug]/page.tsx", builderModule: "@/lib/link-previews/landing", builder: landingPageMetadata },
  course: { entry: "link-preview-course", appFile: "src/app/course-preview/[slug]/page.tsx", builderModule: "@/lib/link-previews/course", builder: coursePreviewMetadata },
  lesson: { entry: "link-preview-lesson", appFile: "src/app/lesson-preview/[slug]/[lessonId]/page.tsx", builderModule: "@/lib/link-previews/course", builder: lessonPreviewMetadata },
  writer: { entry: "link-preview-writer", appFile: "src/app/w/[handle]/page.tsx", builderModule: "@/lib/writer-profile-seo", builder: writerProfileMetadata },
  bookshelf: { entry: "link-preview-bookshelf", appFile: "src/app/public-bookshelf/page.tsx", builderModule: "@/lib/link-previews/bookshelf", builder: publicBookshelfMetadata },
} as const satisfies Record<string, LinkPreviewSurface>;

/** The in-app embeds of chat: not pages that serve tags, but what the Hub draws from them (and from Hub links). */
export interface LinkPreviewEmbed {
  entry: string;
  /** The component the entry draws, as the frame imports it. */
  component: string;
  /** The default export's name, which the frame must render. */
  componentName: string;
}

export const LINK_PREVIEW_EMBEDS: readonly LinkPreviewEmbed[] = [
  { entry: "link-preview-chat-site", component: "@/components/chat/MessageUnfurls", componentName: "MessageUnfurls" },
  { entry: "link-preview-hub-link", component: "@/components/chat/HubLinkCard", componentName: "HubLinkCard" },
];

/**
 * Files under `src/app` that mention Open Graph, Twitter cards or `ImageResponse`, or import a link-preview builder, and are not a page
 * type of the table above, with why. The drift test fails on a file that is in neither place, and on an entry here that no longer matches
 * anything (so the list only shrinks).
 */
export const NOT_A_LINK_PREVIEW: Record<string, string> = {
  "src/app/(admin-bare)/admin/gallery/image/[name]/route.tsx": "Draws the gallery's own sample pictures (the stand-ins and the shared year card from invented numbers); it is not served to anyone outside staff.",
  "src/app/(admin-bare)/admin/gallery/frame/[entry]/LinkPreviewFrame.tsx": "The gallery frame that draws the samples; it reads the tags through the resolver and serves none of its own.",
};
