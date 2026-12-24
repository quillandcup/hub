import { APP_URL } from "@/lib/config";
import type { ShareAwardView, ShareCard } from "@/lib/penned-share";
import type { ShareBookView } from "@/lib/penned-share-books";
import { SITE_SHARE_IMAGE } from "@/lib/link-previews/site";

/**
 * The pictures the Link previews gallery entries share. A link preview carries an address for its picture; in the gallery that
 * address is a route that needs staff access (`/admin/gallery/image/<name>`, `src/app/(admin-bare)/admin/gallery/image/[name]/route.tsx`),
 * so the sample metadata reads like a real page's and the frames can load what it names.
 *
 * - `penned-*` is the shared year card, drawn by the real renderer (`PennedCardImage`, the one `/api/penned/card` uses) from invented numbers.
 * - the rest are plain stand-ins for a picture a member or staff would upload (a social image, a course thumbnail, a photo), labelled as
 *   samples: the Hub does not draw those, it serves the uploaded file.
 * - the site's own picture is the real file `src/app/opengraph-image.jpg`, served by Next at `SITE_SHARE_IMAGE.path`.
 */

export const GALLERY_IMAGE_PATH = "/admin/gallery/image";

export type PlaceholderName = "social-wide" | "course-thumb" | "lesson-thumb" | "portrait";

/** Stand-in pictures: their size is what the sample metadata declares, where it declares one. */
export const PLACEHOLDER_IMAGES: Record<PlaceholderName, { width: number; height: number; label: string }> = {
  "social-wide": { width: 1200, height: 630, label: "Social image" },
  "course-thumb": { width: 1280, height: 720, label: "Course thumbnail" },
  "lesson-thumb": { width: 1280, height: 720, label: "Lesson thumbnail" },
  portrait: { width: 600, height: 600, label: "Profile photo" },
};

/** One shared year card the route can draw: the numbers on it, the public books with their (absent) covers and the public awards. */
export interface PennedPictureSample {
  id: string;
  card: ShareCard | null;
  books: ShareBookView[];
  awards?: ShareAwardView[];
}

export const PENNED_PICTURE_SAMPLES: readonly PennedPictureSample[] = [
  { id: "numbers", card: { year: 2026, name: "Ada Example", stats: { prickles: 142, streak: 12, hosted: 18, words: 54300, badges: 29, finished: 2 } }, books: [] },
  { id: "books", card: { year: 2026, name: "Ada Example", stats: {}, bookIds: ["book_sample_1", "book_sample_2"] }, books: [{ title: "The Lighthouse Bakery Murders", cover: null }, { title: "A Quiet Sort of Mischief", cover: null }] },
  { id: "long", card: { year: 2026, name: "Wilhelmina Featherstonehaugh", stats: { prickles: 1204, streak: 52, words: 412000 }, bookIds: ["book_sample_1", "book_sample_2", "book_sample_3"] }, books: [{ title: "The Extraordinarily Long Title of a Very Patient Mystery", cover: null }, { title: "Second Helpings", cover: null }, { title: "Last Orders at the Lighthouse Bakery", cover: null }], awards: [
    { name: "Seaside Cozy Mystery Society Award for Outstanding Debut", placement: "Honorable Mention in a Category With a Very Long Name", work: "The Extraordinarily Long Title of a Very Patient Mystery" },
    { name: "Golden Whisk", placement: "Winner", work: "Second Helpings" },
    { name: "Reader's Pick of the Year for Warm and Gently Funny Fiction", placement: "Finalist", work: "Last Orders at the Lighthouse Bakery" },
  ] },
  { id: "real", card: { year: 2026, name: "Ada Example", stats: { prickles: 276, streak: 51, hosted: 95, words: 69412, badges: 33 }, bookIds: ["book_sample_1"] }, books: [{ title: "Safe in Sound", cover: null }], awards: [{ name: "Military Writers Society of America", placement: "Finalist", work: "Whispers of War" }] },
  { id: "no-name", card: { year: 2026, stats: { prickles: 3, streak: 1 } }, books: [] },
  { id: "generic", card: null, books: [] },
];

/** The name a picture is asked for by: a stand-in's, or `penned-<sample>`. */
export const pennedPictureName = (id: string) => `penned-${id}`;

/** The name of a sample's Instagram picture (the 3:4 portrait the share step saves): `penned-portrait-<sample>`. */
export const pennedPortraitName = (id: string) => `penned-portrait-${id}`;

export type GalleryPicture = { kind: "placeholder"; name: PlaceholderName } | { kind: "penned"; sample: PennedPictureSample; portrait?: boolean };

/** What a name stands for, or null for one the gallery does not draw. */
export function galleryPicture(name: string): GalleryPicture | null {
  if (name in PLACEHOLDER_IMAGES) return { kind: "placeholder", name: name as PlaceholderName };
  const sample = PENNED_PICTURE_SAMPLES.find((s) => pennedPictureName(s.id) === name);
  if (sample) return { kind: "penned", sample };
  const portrait = PENNED_PICTURE_SAMPLES.find((s) => pennedPortraitName(s.id) === name);
  return portrait ? { kind: "penned", sample: portrait, portrait: true } : null;
}

/** The address a sample's metadata gives its picture: absolute, as a real page's is. */
export const galleryImageUrl = (name: string) => `${APP_URL}${GALLERY_IMAGE_PATH}/${name}`;

/** The site's own picture, as a page that shares nothing more has it (the file Next serves). */
export const siteImageUrl = () => `${APP_URL}${SITE_SHARE_IMAGE.path}`;

/**
 * Where the frame loads a picture the metadata names from: its path on this site when it is on the app's own address (the gallery's
 * pictures and the site's file, which an `http` local address would not let the Hub's chat card read), else null, since the gallery
 * never loads anything from another site.
 */
export function gallerySrc(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const picture = new URL(url);
    return picture.host === new URL(APP_URL).host ? `${picture.pathname}${picture.search}` : null;
  } catch {
    return null;
  }
}
