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

/** One choice of an option control. */
export interface GalleryOptionChoice {
  id: string;
  label: string;
}

type OptionDevice = "desktop" | "tablet" | "phone";

/**
 * A control an entry declares besides the persona and the step ("Platform" for a push notification). It has its own query parameter
 * (`id`), is shown only while the chosen step is one of `shownOnSteps` (all steps when omitted), and may follow the device pill:
 * choosing a device sets the choice `defaultByDevice` names for it, which the person can still change afterwards.
 */
export interface GalleryOption {
  /** The query parameter, in the viewer's address and the frame's. */
  id: string;
  label: string;
  choices: GalleryOptionChoice[];
  /** The step labels (of the persona's `steps`) the control is shown on; every step when omitted. */
  shownOnSteps?: string[];
  /** The choice a device starts on; a device that is not listed leaves the choice as it is (the first choice to begin with). */
  defaultByDevice?: Partial<Record<OptionDevice, string>>;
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
  /** Extra controls this entry has, each its own query parameter. */
  options?: GalleryOption[];
  personas: GalleryPersona[];
}

/** Whether an option control is shown on the step with this label. */
export function optionShownOn(option: GalleryOption, stepLabel: string | undefined): boolean {
  return !option.shownOnSteps || (stepLabel !== undefined && option.shownOnSteps.includes(stepLabel));
}

/** The choices of an entry's options when nothing is chosen yet: what the device starts on, else the first. */
export function defaultOptionValues(options: readonly GalleryOption[] | undefined, device: OptionDevice): Record<string, string> {
  return Object.fromEntries((options ?? []).map((o) => [o.id, o.defaultByDevice?.[device] ?? o.choices[0].id]));
}

/** The choices after the device changed: an option that follows the device takes the device's choice, the others stay. */
export function optionValuesForDevice(options: readonly GalleryOption[] | undefined, current: Record<string, string>, device: OptionDevice): Record<string, string> {
  return Object.fromEntries((options ?? []).map((o) => [o.id, o.defaultByDevice?.[device] ?? current[o.id] ?? o.choices[0].id]));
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

/** The index of the step with the label `from` names in `to`, for keeping the same step when the entry or persona changes; "0" when `to` has no step by that label. */
export function carryStep(from: string | undefined, to: readonly string[]): string {
  const i = from === undefined ? -1 : to.indexOf(from);
  return String(Math.max(0, i));
}

/** The option choices after moving to another entry: a choice the new entry also offers (same option, same choice) is kept; the rest start on what the device starts on. */
export function carryOptions(current: Record<string, string>, to: readonly GalleryOption[] | undefined, device: OptionDevice): Record<string, string> {
  const defaults = defaultOptionValues(to, device);
  for (const o of to ?? []) {
    if (o.choices.some((c) => c.id === current[o.id])) defaults[o.id] = current[o.id];
  }
  return defaults;
}
