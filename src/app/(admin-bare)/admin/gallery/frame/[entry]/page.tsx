import type { Metadata } from "next";
import type { ReactNode } from "react";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import WrappedView from "@/app/(member)/wrapped/WrappedView";
import { WRAPPED_FIXTURES } from "@/content/gallery/wrapped";
import { requirePermission } from "@/lib/admin-auth";
import { NONCE_HEADER } from "@/lib/csp";
import { galleryEntry } from "@/lib/gallery/registry";
import { PUSH_PLATFORM_PARAM } from "@/lib/gallery/notification-channels";
import { notificationKindOfEntry } from "@/lib/gallery/notification-entries";
import FrameTheme from "../FrameTheme";
import NotificationFrame from "./NotificationFrame";

export const metadata: Metadata = { title: "Demo gallery frame", robots: { index: false } };

/**
 * One renderer per gallery entry (the Notifications entries share `NotificationFrame`, one per kind) (`src/lib/gallery/registry.ts`): the real component, given a persona's committed props. Nothing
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
  const nonce = (await headers()).get(NONCE_HEADER) ?? undefined;
  const theme = query.theme === "dark" ? "dark" : "light";
  const step = Number(query.step) || 0;
  const kind = galleryEntry(entry) ? notificationKindOfEntry(entry) : undefined;
  // A notification entry is the kind's message in one channel (async, since the email is rendered here); the others are one component each.
  const render = galleryEntry(entry) && !kind ? RENDERERS[entry] : undefined;
  const device = query.device === "phone" || query.device === "tablet" ? query.device : "desktop";
  const node = kind ? <NotificationFrame kind={kind} variant={query.persona} step={step} theme={theme} device={device} platform={query[PUSH_PLATFORM_PARAM]} nonce={nonce} /> : render?.(query.persona, step);
  if (!node) notFound();
  return (
    <>
      <FrameTheme theme={theme} />
      {node}
    </>
  );
}
