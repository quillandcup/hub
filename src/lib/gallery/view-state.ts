import { GALLERY_ENTRIES, galleryEntry } from "./registry";

export type GalleryTheme = "light" | "dark";
export type GalleryDevice = "desktop" | "tablet" | "phone";

export interface GalleryViewState {
  entry: string;
  persona: string;
  /** The index of the step to start on ("0" is the first). */
  step: string;
  /** Null until someone picks one: the viewer then follows the colour scheme the staff area is in. */
  theme: GalleryTheme | null;
  device: GalleryDevice;
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** The viewer's starting state from the address, so a link opens the same entry, persona, step, colour scheme and device; anything unknown falls back to the first. */
export function initialViewState(params: Record<string, string | string[] | undefined>): GalleryViewState {
  const entry = galleryEntry(one(params.entry)) ?? GALLERY_ENTRIES[0];
  const persona = entry?.personas.find((p) => p.id === one(params.persona)) ?? entry?.personas[0];
  const step = Number(one(params.step));
  const theme = one(params.theme);
  const device = one(params.device);
  return {
    entry: entry?.id ?? "",
    persona: persona?.id ?? "",
    step: persona && Number.isInteger(step) && step >= 0 && step < persona.steps.length ? String(step) : "0",
    theme: theme === "light" || theme === "dark" ? theme : null,
    device: device === "tablet" || device === "phone" ? device : "desktop",
  };
}

/** The address of the chrome-less page the frame shows: the component alone, with the persona, step and colour scheme in the query. */
export function frameUrl(state: { entry: string; persona: string; step: string; theme: GalleryTheme }): string {
  const query = new URLSearchParams({ persona: state.persona, step: state.step, theme: state.theme });
  return `/admin/gallery/frame/${state.entry}?${query}`;
}
