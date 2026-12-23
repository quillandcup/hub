import type { Metadata } from "next";
import type { ReactNode } from "react";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import PennedView from "@/app/(member)/penned/PennedView";
import { PENNED_FIXTURES } from "@/content/gallery/penned";
import { requirePermission } from "@/lib/admin-auth";
import { NONCE_HEADER } from "@/lib/csp";
import { galleryEntry } from "@/lib/gallery/registry";
import { pushStyleFor } from "@/app/(admin)/admin/pages/[slug]/devices";
import { authEmailOfEntry } from "@/lib/gallery/auth-emails";
import { IN_APP_SURFACE_PARAM, MODEL_PARAM } from "@/lib/gallery/notification-channels";
import { linkPreviewDef } from "@/lib/gallery/link-preview-samples";
import { notificationKindOfEntry } from "@/lib/gallery/notification-entries";
import { SLACK_HOME_ENTRY_ID, SLACK_HOME_NOW } from "@/lib/gallery/slack-home";
import { slackHomeBlocks } from "@/lib/gallery/slack-home-blocks";
import { SLACK_BOT_NAME } from "@/lib/config";
import { slackBotLogo } from "@/lib/gallery/notification-views";
import FrameInert from "../FrameInert";
import FrameTheme from "../FrameTheme";
import AuthEmailFrame from "./AuthEmailFrame";
import LinkPreviewFrame from "./LinkPreviewFrame";
import NotificationFrame from "./NotificationFrame";
import SlackFrame from "./SlackFrame";

export const metadata: Metadata = { title: "Demo gallery frame", robots: { index: false } };

/**
 * One renderer per gallery entry (the Notifications entries share `NotificationFrame`, one per kind, the Supabase Auth emails
 * `AuthEmailFrame`, one per template, and the Link previews entries `LinkPreviewFrame`) (`src/lib/gallery/registry.ts`): the real component, given a persona's committed props. Nothing
 * here reads the database or the clock, so the frame looks the same whenever it is opened. `step` is the index of the step to start on.
 */
const RENDERERS: Record<string, (persona: string | undefined, step: number, look: { theme: "light" | "dark"; phone: boolean }) => ReactNode | null> = {
  penned: (persona, step) => {
    const fixture = PENNED_FIXTURES.find((f) => f.id === persona) ?? PENNED_FIXTURES[0];
    if (!fixture) return null;
    // `cards` is empty on purpose: share links are signed with a secret the gallery does not hold, so the share step shows its "not available" state.
    return <PennedView years={[fixture.props.year]} {...fixture.props} cards={{}} initialIndex={step} />;
  },
  // The Slack app's Home tab: the app's own blocks in the Slack frame, one view (a persona is the member's situation).
  [SLACK_HOME_ENTRY_ID]: (persona, _step, { theme, phone }) => (
    <FrameInert className="flex min-h-dvh justify-center bg-slate-200 p-6 dark:bg-slate-950">
      <div role="group" aria-label="1 of 1" className="flex w-full flex-col items-center gap-3">
        <p className="text-sm font-semibold text-slate-700 dark:text-slate-300">Home tab</p>
        <div data-frame className="max-w-full">
          <SlackFrame blocks={slackHomeBlocks(persona)} name={SLACK_BOT_NAME} logo={slackBotLogo()} sentAt={SLACK_HOME_NOW} theme={theme} phone={phone} home />
        </div>
      </div>
    </FrameInert>
  ),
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
  const authEmail = galleryEntry(entry) ? authEmailOfEntry(entry) : undefined;
  const linkPreview = galleryEntry(entry) ? linkPreviewDef(entry) : undefined;
  const render = galleryEntry(entry) && !kind && !authEmail && !linkPreview ? RENDERERS[entry] : undefined;
  const device = query.device === "phone" || query.device === "tablet" ? query.device : "desktop";
  const pushStyle = pushStyleFor(device, query[MODEL_PARAM]);
  const node = kind ? (
    <NotificationFrame kind={kind} variant={query.persona} step={step} theme={theme} device={device} pushStyle={pushStyle} surface={query[IN_APP_SURFACE_PARAM]} nonce={nonce} />
  ) : authEmail ? (
    <AuthEmailFrame id={authEmail.id} nonce={nonce} />
  ) : linkPreview ? (
    <LinkPreviewFrame entry={entry} persona={query.persona} step={step} theme={theme} device={device} />
  ) : (
    render?.(query.persona, step, { theme, phone: device === "phone" })
  );
  if (!node) notFound();
  return (
    <>
      <FrameTheme theme={theme} />
      {node}
    </>
  );
}
