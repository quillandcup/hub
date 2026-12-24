import { MODELS_BY_CLASS } from "@/app/(admin)/admin/pages/[slug]/devices";
import { defaultOptionValues } from "./entry-types";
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
  /** The name of the chosen phone or tablet model (`devices.ts`); the first of its class when missing. Not used on a desktop. */
  model?: string;
  /** The entry's extra controls (`GalleryEntry.options`) by their id: the choice made, else what the device starts on. */
  options: Record<string, string>;
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** The viewer's starting state from the address, so a link opens the same entry, persona, step, colour scheme, device and options; anything unknown falls back to the first. */
export function initialViewState(params: Record<string, string | string[] | undefined>): GalleryViewState {
  const entry = galleryEntry(one(params.entry)) ?? GALLERY_ENTRIES[0];
  const persona = entry?.personas.find((p) => p.id === one(params.persona)) ?? entry?.personas[0];
  const step = Number(one(params.step));
  const theme = one(params.theme);
  const rawDevice = one(params.device);
  const device: GalleryDevice = rawDevice === "tablet" || rawDevice === "phone" ? rawDevice : "desktop";
  const options = defaultOptionValues(entry?.options);
  for (const option of entry?.options ?? []) {
    const chosen = option.choices.find((c) => c.id === one(params[option.id]));
    if (chosen) options[option.id] = chosen.id;
  }
  const model = device === "desktop" ? undefined : MODELS_BY_CLASS[device].find((m) => m.name === one(params.model))?.name;
  return {
    entry: entry?.id ?? "",
    persona: persona?.id ?? "",
    step: persona && Number.isInteger(step) && step >= 0 && step < persona.steps.length ? String(step) : "0",
    theme: theme === "light" || theme === "dark" ? theme : null,
    device,
    ...(model ? { model } : {}),
    options,
  };
}

/**
 * The address of the chrome-less page the frame shows: the component alone, with the persona, step, colour scheme, device, model and the
 * entry's options in the query. The device and the model are there for a frame that draws itself differently on them (Slack's phone
 * app, a push's lock screen); the frame's width is the iframe's own.
 */
export function frameUrl(state: { entry: string; persona: string; step: string; theme: GalleryTheme; device?: GalleryDevice; model?: string; options?: Record<string, string> }): string {
  const query = new URLSearchParams({ persona: state.persona, step: state.step, theme: state.theme, ...(state.device ? { device: state.device } : {}), ...(state.model ? { model: state.model } : {}), ...state.options });
  return `/admin/gallery/frame/${state.entry}?${query}`;
}
