import { PENNED_FIXTURES } from "@/content/gallery/penned";
import type { GalleryEntry } from "./entry-types";
import { AUTH_EMAIL_GALLERY_ENTRIES } from "./auth-emails";
import { LINK_PREVIEW_GALLERY_ENTRIES } from "./link-preview-samples";
import { NOTIFICATION_GALLERY_ENTRIES } from "./notification-entries";
import { SLACK_HOME_GALLERY_ENTRY } from "./slack-home";

export { filterGalleryEntries, type GalleryEntry, type GalleryPersona } from "./entry-types";

const capitalFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * Everything the gallery can show. Adding the next entry is one object here plus one renderer in
 * `src/app/(admin-bare)/admin/gallery/frame/[entry]/page.tsx` (a test fails on an entry without one). The tree, the search, the
 * persona list and the controls all read this.
 */
export const GALLERY_ENTRIES: readonly GalleryEntry[] = [
  {
    id: "penned",
    section: "Penned",
    title: "Your year in review",
    keywords: ["story", "slides", "share card", "year", "highlights"],
    note: 'The share step shows its "not available" state here: a share card is a picture the Hub signs and draws for a real member, and the gallery holds no signing secret.',
    personas: PENNED_FIXTURES.map((f) => ({
      id: f.id,
      label: f.label,
      description: f.description,
      now: f.now,
      steps: f.props.slides.map((s, i) => `${i + 1}. ${capitalFirst(s.kind)}`),
    })),
  },
  ...NOTIFICATION_GALLERY_ENTRIES,
  SLACK_HOME_GALLERY_ENTRY,
  ...AUTH_EMAIL_GALLERY_ENTRIES,
  ...LINK_PREVIEW_GALLERY_ENTRIES,
];

export const galleryEntry = (id: string | undefined): GalleryEntry | undefined => GALLERY_ENTRIES.find((e) => e.id === id);
