import { WRAPPED_FIXTURES } from "@/content/gallery/wrapped";

/** One variation of an entry the viewer can open: a persona (one invented member's data), with the steps it can start on. */
export interface GalleryPersona {
  id: string;
  label: string;
  description: string;
  /** The pinned day the persona is drawn as of (an instant); the viewer shows it, since it is not the server's clock. */
  now: string;
  /** What the "Start on" control offers, in order (a slide of the story, a step of a flow). Empty when the entry has no steps. */
  steps: string[];
}

/** One thing in the tree: a screen or component with its variations. */
export interface GalleryEntry {
  /** The address part the viewer and the frame use (`/admin/gallery?entry=<id>`); letters, digits and dashes. */
  id: string;
  /** The folder it sits under in the tree. */
  section: string;
  title: string;
  /** What the search box also matches, besides the title, the section and the persona names. */
  keywords: string[];
  /** A line under the frame about what the frame cannot show, so a missing piece reads as a known limit. */
  note?: string;
  personas: GalleryPersona[];
}

const capitalFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * Everything the gallery can show. Adding the next entry is one object here plus one renderer in
 * `src/app/(admin-bare)/admin/gallery/frame/[entry]/page.tsx` (a test fails on an entry without one). The tree, the search, the
 * persona list and the controls all read this.
 */
export const GALLERY_ENTRIES: readonly GalleryEntry[] = [
  {
    id: "wrapped",
    section: "Wrapped",
    title: "Your year in review",
    keywords: ["story", "slides", "share card", "year", "highlights"],
    note: 'The share step shows its "not available" state here: a share card is a picture the Hub signs and draws for a real member, and the gallery holds no signing secret.',
    personas: WRAPPED_FIXTURES.map((f) => ({
      id: f.id,
      label: f.label,
      description: f.description,
      now: f.now,
      steps: f.props.slides.map((s, i) => `${i + 1}. ${capitalFirst(s.kind)}`),
    })),
  },
];

export const galleryEntry = (id: string | undefined): GalleryEntry | undefined => GALLERY_ENTRIES.find((e) => e.id === id);

/** The entries whose title, section, keywords or persona names contain every word of `query` (case does not matter); all of them for an empty query. */
export function filterGalleryEntries(entries: readonly GalleryEntry[], query: string): GalleryEntry[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...entries];
  return entries.filter((e) => {
    const haystack = [e.title, e.section, ...e.keywords, ...e.personas.map((p) => p.label)].join(" ").toLowerCase();
    return words.every((w) => haystack.includes(w));
  });
}
