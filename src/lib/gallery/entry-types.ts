/** What an entry of the Demo gallery is, and how the search box finds one. Light on purpose: the viewer (a client component) imports it, and must not pull in the fixtures. */

/** One variation of an entry the viewer can open: a persona (one invented member's data, or one version of a message), with the steps it can start on. */
export interface GalleryPersona {
  id: string;
  label: string;
  description: string;
  /** The pinned day the persona is drawn as of (an instant); the viewer shows it, since it is not the server's clock. */
  now: string;
  /** What the "Start on" control offers, in order (a slide of the story, a step of a flow, a channel). Empty when the entry has no steps. */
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
  /** What the persona list is called in the viewer ("Persona" when it is a member, "Version" when it is a message). */
  personaLabel?: string;
  /** What the steps are called in the viewer ("Start on" for a story's slides, "Channel" for a message). */
  stepLabel?: string;
  /** A line under the frame about what the frame cannot show, so a missing piece reads as a known limit. */
  note?: string;
  personas: GalleryPersona[];
}

/** The entries whose title, section, keywords or persona names contain every word of `query` (case does not matter); all of them for an empty query. */
export function filterGalleryEntries(entries: readonly GalleryEntry[], query: string): GalleryEntry[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...entries];
  return entries.filter((e) => {
    const haystack = [e.title, e.section, ...e.keywords, ...e.personas.map((p) => p.label)].join(" ").toLowerCase();
    return words.every((w) => haystack.includes(w));
  });
}
