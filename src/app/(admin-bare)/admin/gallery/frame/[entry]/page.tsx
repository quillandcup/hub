import type { Metadata } from "next";
import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import WrappedView from "@/app/(member)/wrapped/WrappedView";
import { WRAPPED_FIXTURES } from "@/content/gallery/wrapped";
import { requirePermission } from "@/lib/admin-auth";
import { galleryEntry } from "@/lib/gallery/registry";
import FrameTheme from "../FrameTheme";

export const metadata: Metadata = { title: "Demo gallery frame", robots: { index: false } };

/**
 * One renderer per gallery entry (`src/lib/gallery/registry.ts`): the real component, given a persona's committed props. Nothing
 * here reads the database or the clock, so the frame looks the same whenever it is opened. `step` is the index of the step to start on.
 */
const RENDERERS: Record<string, (persona: string | undefined, step: number) => ReactNode | null> = {
  wrapped: (persona, step) => {
    const fixture = WRAPPED_FIXTURES.find((f) => f.id === persona) ?? WRAPPED_FIXTURES[0];
    if (!fixture) return null;
    // `cards` is empty on purpose: share links are signed with a secret the gallery does not hold, so the share step shows its "not available" state.
    return <WrappedView years={[fixture.props.year]} {...fixture.props} cards={{}} initialIndex={step} />;
  },
};

/** The component alone, without the staff area's header and sidebar: the gallery shows this in a frame of the chosen size so its own width and height queries apply. */
export default async function GalleryFramePage({ params, searchParams }: { params: Promise<{ entry: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  await requirePermission("gallery.read");
  const { entry } = await params;
  const query = await searchParams;
  const render = galleryEntry(entry) ? RENDERERS[entry] : undefined;
  const node = render?.(query.persona, Number(query.step) || 0);
  if (!node) notFound();
  return (
    <>
      <FrameTheme theme={query.theme === "dark" ? "dark" : "light"} />
      {node}
    </>
  );
}
