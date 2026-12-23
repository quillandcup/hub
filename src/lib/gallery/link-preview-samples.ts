import type { Metadata } from "next";
import { APP_URL } from "@/lib/config";
import type { HubCard } from "@/lib/chat/hub-link-card";
import type { HubLink } from "@/lib/chat/hub-links";
import type { PublicWriterProfile } from "@/lib/data/writer-profiles";
import type { GalleryEntry } from "./entry-types";
import { GALLERY_IMAGE_PATH, PENNED_PICTURE_SAMPLES, galleryImageUrl, pennedPictureName } from "./link-preview-images";
import { PAGE_PLATFORM_IDS, platformById, type SharePlatform } from "./link-preview-platforms";
import { LINK_PREVIEW_SURFACES as S } from "./link-preview-surfaces";

/**
 * The samples of the Link previews entries: for each page type, the inputs its builder takes for a few invented pages (a long title, no
 * picture, no description, ...), run through the same builder the page calls (`LINK_PREVIEW_SURFACES`). Nothing here reads the database
 * or the clock. A sample is what the viewer calls a persona; the platforms are its steps (`link-preview-platforms.ts`).
 */

/** The day the gallery says these are drawn as of. */
export const LINK_PREVIEW_NOW = "2026-12-22T15:00:00.000Z";

export const LINK_PREVIEW_SECTION = "Link previews and embeds";

interface SampleBase {
  id: string;
  label: string;
  description: string;
}

/** A page that serves tags: its metadata (from the page's own builder) and the address someone pastes. */
export interface PageSample extends SampleBase {
  kind: "page";
  pageUrl: string;
  metadata: Metadata;
  /** The size of the picture where the metadata does not declare one, so the cards can decide how to place it. */
  imageSize?: { width: number; height: number };
}

/** Another site's page, as the Hub's chat reads it for a card (no layout of ours applies to it). */
export interface SitePageSample extends SampleBase {
  kind: "site";
  pageUrl: string;
  metadata: Metadata;
  /** A link straight to a picture: the card is the picture alone. */
  pictureOnly?: boolean;
}

export interface HubLinkSample extends SampleBase {
  kind: "hub-link";
  link: HubLink;
  card: HubCard;
}

export type LinkPreviewSample = PageSample | SitePageSample | HubLinkSample;

export interface LinkPreviewSurfaceDef {
  entry: GalleryEntry;
  samples: readonly LinkPreviewSample[];
  platforms: readonly SharePlatform["id"][];
}

const page = (id: string, label: string, description: string, pageUrl: string, metadata: Metadata, imageSize?: PageSample["imageSize"]): PageSample => ({ kind: "page", id, label, description, pageUrl, metadata, imageSize });

// ---- the site's own defaults -------------------------------------------------------------------------------------------

const SITE: LinkPreviewSample[] = [
  page("login", "Any page that needs a sign-in", "A link to the dashboard, a prickle, a member, a chat message or any other signed-in page: the crawler is not signed in, so it is sent to the sign-in page and shows that.", `${APP_URL}/login`, { title: "Login" }),
  page("no-title", "A page with no title", "A page that sets neither a title nor a description: the site's own.", `${APP_URL}/`, {}),
];

// ---- the shared year card ----------------------------------------------------------------------------------------------

const PENNED_NOTES: Record<string, { label: string; description: string }> = {
  real: { label: "A book, numbers and an award", description: "A member with one book, several numbers and an award with its placement and work (the case the Instagram picture was designed around)." },
  numbers: { label: "Numbers only", description: "A member's card with six numbers ticked and their name." },
  books: { label: "Two books", description: "A card of two public books alone; the titles are in the picture's description." },
  long: { label: "Long name, titles and awards", description: "A name at the longest a card carries, three long titles and three awards with long names, placements and works." },
  "no-name": { label: "No name", description: "A card that carries no name: \"My 2026 at Quill & Cup\"." },
  generic: { label: "No or a bad token", description: "The generic card a link without a valid token gets, never an error." },
};

const PENNED: LinkPreviewSample[] = PENNED_PICTURE_SAMPLES.map((p) => {
  const titles = p.books.map((b) => b.title);
  const awards = (p.awards ?? []).map((a) => a.name);
  const metadata = S.penned.builder({ card: p.card, titles, awards, pageUrl: `${APP_URL}/penned/share?c=sample`, imageUrl: galleryImageUrl(pennedPictureName(p.id)) });
  return page(p.id, PENNED_NOTES[p.id].label, `${PENNED_NOTES[p.id].description} The picture is the real card, drawn from invented numbers (the token in the address is a placeholder).`, `${APP_URL}/penned/share?c=sample`, metadata);
});

// ---- landing pages -----------------------------------------------------------------------------------------------------

const LANDING_PAGE = { slug: "spring-sprint", title: "Spring Sprint" };
const LONG_TITLE = "Join the Spring Sprint: thirty days of writing together, one prickle at a time, with a room full of people who show up for each other";
const LONG_TEXT = "Thirty days, one prickle a day, and a room full of writers who show up for each other. Bring the draft you keep meaning to finish, a mug of something warm and whatever words you have, and leave each day with more on the page than you came with. No experience needed.";
const social = { imageUrl: galleryImageUrl("social-wide"), faviconSrc: null };

const LANDING: LinkPreviewSample[] = [
  page("full", "Title, description and picture", "A page with a search title, a description and a social image: the large card.", `${APP_URL}/p/spring-sprint`, S.landing.builder({ ...LANDING_PAGE, seoTitle: "Join the Spring Sprint", seoDescription: "Thirty days, one prickle a day, and a room full of writers who show up for each other." }, social), { width: 1200, height: 630 }),
  page("no-seo-title", "No search title", "Staff wrote no search title, so the page's own title is the card's.", `${APP_URL}/p/spring-sprint`, S.landing.builder({ ...LANDING_PAGE, seoTitle: null, seoDescription: "Thirty days of showing up." }, social), { width: 1200, height: 630 }),
  page("no-image", "No social image", "No picture chosen: the small card, text only.", `${APP_URL}/p/spring-sprint`, S.landing.builder({ ...LANDING_PAGE, seoTitle: "Join the Spring Sprint", seoDescription: "Thirty days of showing up." }, { imageUrl: null, faviconSrc: null })),
  page("no-description", "No description", "Staff wrote no description: Next drops the site's, so the card has only a title and a picture.", `${APP_URL}/p/spring-sprint`, S.landing.builder({ ...LANDING_PAGE, seoTitle: "Join the Spring Sprint", seoDescription: null }, social), { width: 1200, height: 630 }),
  page("long", "Long title and description", "A title and a description far longer than any card shows: how each platform cuts them.", `${APP_URL}/p/spring-sprint`, S.landing.builder({ ...LANDING_PAGE, seoTitle: LONG_TITLE, seoDescription: LONG_TEXT }, social), { width: 1200, height: 630 }),
];

// ---- courses and lessons -----------------------------------------------------------------------------------------------

const COURSE = { slug: "plot-it-out", title: "Plot It Out", excerpt: "Six weeks to a plot you can write from, with a worksheet for every week.", thumbnailSrc: `${GALLERY_IMAGE_PATH}/course-thumb`, thumbnailSize: { width: 1280, height: 720 } };

const COURSES: LinkPreviewSample[] = [
  page("thumbnail", "With a thumbnail", "A public course with a cover and an excerpt: the large card.", `${APP_URL}/courses/plot-it-out`, S.course.builder(COURSE)),
  page("no-thumbnail", "No thumbnail", "A course with no cover: the small card.", `${APP_URL}/courses/plot-it-out`, S.course.builder({ ...COURSE, thumbnailSrc: null, thumbnailSize: null })),
  page("no-excerpt", "No excerpt", "No excerpt written: the sentence that says it needs a sign-in.", `${APP_URL}/courses/plot-it-out`, S.course.builder({ ...COURSE, excerpt: null })),
  page("long", "Long title", "A very long course title and excerpt.", `${APP_URL}/courses/plot-it-out`, S.course.builder({ ...COURSE, title: "Plot It Out: A Patient, Step By Step Course In Building A Mystery From The Last Page Back To The First", excerpt: LONG_TEXT })),
];

const LESSON = { courseSlug: "plot-it-out", courseTitle: "Plot It Out", title: "Your first beat", excerpt: "Start with the moment everything changes, and work out from there.", thumbnailSrc: `${GALLERY_IMAGE_PATH}/lesson-thumb`, thumbnailSize: { width: 1280, height: 720 } };
const LESSON_URL = `${APP_URL}/courses/plot-it-out/lessons/les_sample`;

const LESSONS: LinkPreviewSample[] = [
  page("thumbnail", "With a thumbnail", "A public lesson with a thumbnail and a teaser: the large card, titled by the lesson in its course.", LESSON_URL, S.lesson.builder(LESSON, "les_sample")),
  page("no-thumbnail", "No thumbnail", "A lesson with no thumbnail: the small card.", LESSON_URL, S.lesson.builder({ ...LESSON, thumbnailSrc: null, thumbnailSize: null }, "les_sample")),
  page("no-excerpt", "No excerpt", "No teaser: the line that says to sign in to watch.", LESSON_URL, S.lesson.builder({ ...LESSON, excerpt: null }, "les_sample")),
  page("long", "Long titles", "A long lesson title in a long course title.", LESSON_URL, S.lesson.builder({ ...LESSON, courseTitle: "Plot It Out: A Patient, Step By Step Course In Building A Mystery", title: "How to find the one beat that every other scene in the book depends on", excerpt: LONG_TEXT }, "les_sample")),
];

// ---- writer profiles ------------------------------------------------------------------------------------------------------

const WRITER: PublicWriterProfile = {
  handle: "ada-example",
  name: "Ada Example",
  photoUrl: galleryImageUrl("portrait"),
  bio: "I write cozy mysteries set in a seaside bakery, one prickle at a time. Two books out, a third on the way.",
  links: { instagram: null, facebook: null, x: null },
  publishedAt: "2026-06-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
};
const writerSample = (id: string, label: string, description: string, profile: PublicWriterProfile, indexed = true) =>
  page(id, label, description, `${APP_URL}/w/${profile.handle}`, S.writer.builder(profile, { indexed }), { width: 600, height: 600 });

const WRITERS: LinkPreviewSample[] = [
  writerSample("photo", "With a photo and a bio", "A public writer profile with the member's photo: a square picture, so the page asks for the small card, which shows a square whole.", WRITER),
  writerSample("no-photo", "No photo", "No public photo: a text card.", { ...WRITER, photoUrl: null }),
  writerSample("long-bio", "Long bio", "A bio cut at a word to fit the description.", { ...WRITER, bio: `${WRITER.bio} ${LONG_TEXT} ${LONG_TEXT}` }),
  writerSample("no-bio", "No bio", "No public bio: a plain sentence says they are a writer in the community.", { ...WRITER, bio: null }),
  writerSample("long-name", "Long name", "A very long name.", { ...WRITER, name: "Wilhelmina Featherstonehaugh-Pennington the Third of Quillsbury" }),
];

// ---- the public Bookshelf ----------------------------------------------------------------------------------------------

const BOOKSHELF: LinkPreviewSample[] = [
  page("default", "The public Bookshelf", "An indexed page whose own Open Graph replaces the site's whole, so the site's picture does not carry over: a shared Bookshelf link has no picture.", `${APP_URL}/bookshelf`, S.bookshelf.builder()),
];

// ---- other sites' links in chat ---------------------------------------------------------------------------------------

const site = (id: string, label: string, description: string, metadata: Metadata, pictureOnly = false): SitePageSample => ({ kind: "site", id, label, description, pageUrl: "https://notes.example.com/plotting-in-six-weeks", metadata, pictureOnly });
const SITE_PICTURE = { url: galleryImageUrl("social-wide"), width: 1200, height: 630 };

const CHAT_SITES: LinkPreviewSample[] = [
  site("full", "Title, text and picture", "A page of another site with a title, a description, a site name and a picture.", { title: { absolute: "How I plotted a novel in six weeks" }, description: "A candid look at the outline, the false starts and the spreadsheet that saved the draft.", openGraph: { siteName: "Ada's Writing Notes", images: [SITE_PICTURE] } }),
  site("no-picture", "No picture", "The same page with no picture: the card is text.", { title: { absolute: "How I plotted a novel in six weeks" }, description: "A candid look at the outline, the false starts and the spreadsheet that saved the draft.", openGraph: { siteName: "Ada's Writing Notes" } }),
  site("title-only", "Title only", "A page with a title and nothing else: the domain stands in for the site name.", { title: { absolute: "How I plotted a novel in six weeks" } }),
  site("long", "Long title and text", "A title and a description longer than a card holds.", { title: { absolute: LONG_TITLE }, description: LONG_TEXT, openGraph: { siteName: "Ada's Writing Notes", images: [SITE_PICTURE] } }),
  site("picture", "A link straight to a picture", "An address that is itself a picture: the card is the picture alone.", { openGraph: { images: [SITE_PICTURE] } }, true),
];

// ---- Hub links in chat -------------------------------------------------------------------------------------------------

const hub = (id: string, label: string, description: string, link: HubLink, card: HubCard): HubLinkSample => ({ kind: "hub-link", id, label, description, link, card });
const CHANNEL = "chn_AAAAAAAAAAA1";

const HUB_LINKS: LinkPreviewSample[] = [
  hub("message", "A message", "A link to one chat message: who wrote it, when, where, and the start of it.", { kind: "message", channelId: CHANNEL, messageId: "msg_AAAAAAAAAAA1" }, { state: "message", authorName: "Fern Quillsby", authorPhotoUrl: null, postedAt: "2026-12-22T14:30:00.000Z", text: "Anyone up for a sprint at 3? I'm on chapter nine and it is fighting me.", channelName: "general" }),
  hub("long-message", "A long message", "A message longer than the card holds: four lines, then it is cut.", { kind: "message", channelId: CHANNEL, messageId: "msg_AAAAAAAAAAA2" }, { state: "message", authorName: "Fern Quillsby", authorPhotoUrl: null, postedAt: "2026-12-22T14:30:00.000Z", text: `${LONG_TEXT} ${LONG_TEXT}`, channelName: "general" }),
  hub("prickle", "A prickle", "A link to a prickle: its title and when it starts.", { kind: "prickle", prickleId: "prkl_AAAAAAAAAAA1" }, { state: "prickle", title: "Progress Prickle w/Hazel Hosting", startTime: "2026-12-23T14:00:00.000Z" }),
  hub("member", "A member", "A link to a member's profile.", { kind: "member", memberId: "mbr_AAAAAAAAAAA1" }, { state: "member", name: "Nell Newcomer", photoUrl: null }),
  hub("stub", "Not for this reader", "A link the reader may not see, or one that is gone: it says only that it is a link to the Hub.", { kind: "member", memberId: "mbr_AAAAAAAAAAA2" }, { state: "stub" }),
];

// ---- the entries -------------------------------------------------------------------------------------------------------

const KEYWORDS = ["link", "preview", "unfurl", "open graph", "embed", "slack", "instagram", "imessage", "facebook", "linkedin", "twitter"];
const PAGE_NOTE = "Drawings of what each platform shows from the page's tags, not the apps' own rendering (the caption under each says how far to trust it); Hub chat is the real component. The tags come from the page's own builder.";

const personasOf = (samples: readonly LinkPreviewSample[], steps: string[]) => samples.map((s) => ({ id: s.id, label: s.label, description: s.description, now: LINK_PREVIEW_NOW, steps }));
const labelsOf = (ids: readonly SharePlatform["id"][]) => ids.map((id) => platformById(id)!.label);

function pageDef(key: keyof typeof S, title: string, keywords: string[], samples: LinkPreviewSample[], note = PAGE_NOTE, platforms: readonly SharePlatform["id"][] = PAGE_PLATFORM_IDS): LinkPreviewSurfaceDef {
  return {
    entry: { id: S[key].entry, section: LINK_PREVIEW_SECTION, title, keywords: [...KEYWORDS, ...keywords], personaLabel: "Version", stepLabel: "Where it is shared", note, personas: personasOf(samples, labelsOf(platforms)) },
    samples,
    platforms,
  };
}

export const LINK_PREVIEW_DEFS: readonly LinkPreviewSurfaceDef[] = [
  pageDef("site", "Any Hub page (the sign-in page)", ["login", "default", "site", "dashboard"], SITE, `${PAGE_NOTE} Most Hub links are to pages that need a sign-in, so this is what most pasted links look like.`),
  pageDef("penned", "Shared year in review", ["penned", "year"], PENNED, `${PAGE_NOTE} The picture is the real card (the renderer behind /api/penned/card), drawn from invented numbers. The last step is the 3:4 portrait the Instagram button saves, with what a 4:5 and a 1:1 crop of it keep.`, [...PAGE_PLATFORM_IDS, "instagram-post"]),
  pageDef("landing", "Landing page", ["page", "landing", "seo", "social image"], LANDING),
  pageDef("course", "Course preview", ["course", "thumbnail"], COURSES),
  pageDef("lesson", "Lesson preview", ["lesson", "course", "thumbnail"], LESSONS),
  pageDef("writer", "Writer profile", ["writer", "profile", "author", "bio", "photo"], WRITERS),
  pageDef("bookshelf", "Public Bookshelf", ["bookshelf", "books"], BOOKSHELF, `${PAGE_NOTE} This page has no share picture: its own Open Graph replaces the site's.`),
  {
    entry: {
      id: "link-preview-chat-site",
      section: LINK_PREVIEW_SECTION,
      title: "A link to another site, in chat",
      keywords: [...KEYWORDS, "chat", "hub chat", "message", "slack"],
      personaLabel: "Page",
      stepLabel: "Where it is shared",
      note: "A message written in the Hub gets a card the Hub makes itself, from the tags of the page it links to (Slack makes none for them). The card is the real chat component given what the Hub's own reader makes of the invented page's tags; in the app its picture is fetched by the Hub, never loaded from the other site.",
      personas: personasOf(CHAT_SITES, [platformById("chat")!.label]),
    },
    samples: CHAT_SITES,
    platforms: ["chat"],
  },
  {
    entry: {
      id: "link-preview-hub-link",
      section: LINK_PREVIEW_SECTION,
      title: "A link to a Hub message, prickle or member, in chat",
      keywords: [...KEYWORDS, "chat", "hub link", "message", "prickle", "member", "quote"],
      personaLabel: "Target",
      stepLabel: "Where it is shared",
      note: "The real HubLinkCard. In the app it asks the server what this reader may see (a message, a prickle or a member the reader may not see is the plain \"Link to the Hub\" card); here it is given the answer.",
      personas: personasOf(HUB_LINKS, [platformById("chat")!.label]),
    },
    samples: HUB_LINKS,
    platforms: ["chat"],
  },
];

export const LINK_PREVIEW_GALLERY_ENTRIES: readonly GalleryEntry[] = LINK_PREVIEW_DEFS.map((d) => d.entry);

/** The definition of an entry id, or undefined for any other entry. */
export const linkPreviewDef = (entryId: string): LinkPreviewSurfaceDef | undefined => LINK_PREVIEW_DEFS.find((d) => d.entry.id === entryId);

/** The sample the frame draws: the one asked for, else the first. */
export function linkPreviewSample(def: LinkPreviewSurfaceDef, persona: string | undefined): LinkPreviewSample {
  return def.samples.find((s) => s.id === persona) ?? def.samples[0];
}
