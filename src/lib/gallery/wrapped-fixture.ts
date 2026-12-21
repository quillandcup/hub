import type { ComponentProps } from "react";
import type WrappedStory from "@/app/(member)/wrapped/WrappedStory";
import { buildSlides, computeWrapped, type WrappedInput } from "@/lib/wrapped";
import { availableShareStats, type ShareBook } from "@/lib/wrapped-share";

/**
 * What the Wrapped story is given, less what cannot be fixed in a file: `cards` holds Hub-signed share links (they need the
 * signing secret, which a fixture never has), and `initialIndex` is a viewer control.
 */
export type WrappedStoryFixtureProps = Pick<ComponentProps<typeof WrappedStory>, "year" | "slides" | "available"> & { shareBooks: ShareBook[] };

/** One persona of the Demo gallery: the member's year as the story gets it, with the day the page is pinned to. */
export interface WrappedFixture {
  id: string;
  label: string;
  /** One plain sentence on what this persona is there to show. */
  description: string;
  /** The pinned "now" (an instant): the year's progress and tenure are measured to it, not to the server's clock. */
  now: string;
  props: WrappedStoryFixtureProps;
}

/** A persona before the pipeline runs: what the database would give the Wrapped code for one invented member. */
export interface WrappedPersona {
  id: string;
  label: string;
  description: string;
  /** The first name the story greets. */
  name: string;
  /** The member's own books as the share step offers them (a title is only offered when it is public). */
  shareBooks: ShareBook[];
  input: WrappedInput;
}

/**
 * The persona through the real pipeline (`computeWrapped`, then `buildSlides` and `availableShareStats`, the same calls
 * `WrappedPage` makes), so a fixture is never written by hand. `pnpm gallery:fixtures` writes the result to
 * `src/content/gallery/wrapped/`, and `tests/lib/gallery-wrapped-fixtures.test.ts` fails when the committed files differ from it.
 */
export function buildWrappedFixture(persona: WrappedPersona): WrappedFixture {
  const wrapped = computeWrapped(persona.input);
  return {
    id: persona.id,
    label: persona.label,
    description: persona.description,
    now: persona.input.now.toISOString(),
    props: { year: persona.input.year, slides: buildSlides(wrapped, persona.name), available: availableShareStats(wrapped), shareBooks: persona.shareBooks },
  };
}
