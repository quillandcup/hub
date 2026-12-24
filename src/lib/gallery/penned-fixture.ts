import type { ComponentProps } from "react";
import type PennedStory from "@/app/(member)/penned/PennedStory";
import { buildSlides, computePenned, type PennedInput } from "@/lib/penned";
import { availableShareStats, type ShareBook } from "@/lib/penned-share";

/**
 * What the Penned story is given, less what cannot be fixed in a file: `cards` holds Hub-signed share links (they need the
 * signing secret, which a fixture never has), and `initialIndex` is a viewer control.
 */
export type PennedStoryFixtureProps = Pick<ComponentProps<typeof PennedStory>, "year" | "slides" | "available"> & { shareBooks: ShareBook[] };

/** One persona of the Demo gallery: the member's year as the story gets it, with the day the page is pinned to. */
export interface PennedFixture {
  id: string;
  label: string;
  /** One plain sentence on what this persona is there to show. */
  description: string;
  /** The pinned "now" (an instant): the year's progress and tenure are measured to it, not to the server's clock. */
  now: string;
  props: PennedStoryFixtureProps;
}

/** A persona before the pipeline runs: what the database would give the Penned code for one invented member. */
export interface PennedPersona {
  id: string;
  label: string;
  description: string;
  /** The first name the story greets. */
  name: string;
  /** The member's own books as the share step offers them (a title is only offered when it is public). */
  shareBooks: ShareBook[];
  input: PennedInput;
}

/**
 * The persona through the real pipeline (`computePenned`, then `buildSlides` and `availableShareStats`, the same calls
 * `PennedPage` makes), so a fixture is never written by hand. `pnpm gallery:fixtures` writes the result to
 * `src/content/gallery/penned/`, and `tests/lib/gallery-penned-fixtures.test.ts` fails when the committed files differ from it.
 */
export function buildPennedFixture(persona: PennedPersona): PennedFixture {
  const penned = computePenned(persona.input);
  return {
    id: persona.id,
    label: persona.label,
    description: persona.description,
    now: persona.input.now.toISOString(),
    props: { year: persona.input.year, slides: buildSlides(penned, persona.name), available: availableShareStats(penned), shareBooks: persona.shareBooks },
  };
}
