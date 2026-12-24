import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import HubLinkCard from "@/components/chat/HubLinkCard";
import MemberAvatar from "@/app/(member)/members/[id]/MemberAvatar";
import MessageUnfurls from "@/components/chat/MessageUnfurls";
import type { ChatTextContext } from "@/components/chat/ChatText";
import { hubLinkPath } from "@/lib/chat/hub-links";
import { APP_URL, ORG_TIMEZONE } from "@/lib/config";
import { chatCardFor } from "@/lib/gallery/link-preview-chat";
import { GALLERY_IMAGE_PATH, pennedPortraitName } from "@/lib/gallery/link-preview-images";
import { cardContent, cardPicture } from "@/lib/gallery/link-preview-layout";
import { platformById } from "@/lib/gallery/link-preview-platforms";
import { linkPreviewDef, linkPreviewSample, type LinkPreviewSample } from "@/lib/gallery/link-preview-samples";
import type { GalleryDevice, GalleryTheme } from "@/lib/gallery/view-state";
import { linkChecks } from "@/lib/link-previews/checks";
import { headHtml, shareView, type ShareView } from "@/lib/link-previews/resolve";
import FrameInert from "../FrameInert";
import { FacebookCard, IMessageCard, InstagramCaption, InstagramDm, InstagramPostPicture, InstagramStory, LinkedInCard, SlackLink, XCard } from "./LinkCards";

const NO_NAMES: ChatTextContext = { userNames: {}, userMembers: {}, channelIds: {}, channelNames: {}, customEmoji: {} };

/** A message in Hub chat with the cards under it: the real `MessageUnfurls`, in a plain stand-in for the conversation around it. */
function ChatMessage({ url, children }: { url: string; children: ReactNode }) {
  return (
    <div className="w-[36rem] max-w-full rounded-lg border border-slate-300 bg-white p-4 text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
      <div className="flex items-start gap-3">
        <MemberAvatar name="Maya Example" photoUrl={null} size={36} />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold">
            Maya Example <span className="ml-1 text-xs font-normal text-slate-600 dark:text-slate-400">10:42 AM</span>
          </p>
          <p className="break-all text-sm text-plum-700 dark:text-plum-300">{url}</p>
          {children}
        </div>
      </div>
    </div>
  );
}

function PageCards({ view, step, sample, theme, phone }: { view: ShareView; step: string; sample: LinkPreviewSample & { kind: "page" | "site" }; theme: GalleryTheme; phone: boolean }) {
  const hint = sample.kind === "page" ? sample.imageSize : undefined;
  const card = cardContent(view, hint);
  switch (step) {
    case "slack":
      return <SlackLink card={card} url={view.pageUrl} theme={theme} phone={phone} />;
    case "imessage":
      return <IMessageCard card={card} theme={theme} />;
    case "instagram-dm":
      return <InstagramDm card={card} theme={theme} />;
    case "instagram-story":
      return <InstagramStory card={card} theme={theme} />;
    case "instagram-caption":
      return <InstagramCaption url={view.pageUrl} theme={theme} />;
    case "instagram-post":
      return <InstagramPostPicture src={`${GALLERY_IMAGE_PATH}/${pennedPortraitName(sample.id)}`} theme={theme} />;
    case "facebook":
      return <FacebookCard card={card} theme={theme} />;
    case "linkedin":
      return <LinkedInCard card={card} theme={theme} />;
    case "x":
      return <XCard card={card} picture={cardPicture(view, "twitter", hint)} kind={view.head.twitter.card} theme={theme} />;
    default: {
      const unfurl = chatCardFor(view, { pictureOnly: sample.kind === "site" && sample.pictureOnly });
      return (
        <ChatMessage url={view.pageUrl}>
          {unfurl ? <MessageUnfurls unfurls={[unfurl]} ctx={NO_NAMES} permalink={null} /> : <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">The Hub found nothing to show for this page, so chat draws no card.</p>}
        </ChatMessage>
      );
    }
  }
}

/**
 * A link-preview entry of the Demo gallery (`src/lib/gallery/link-preview-samples.ts`) as one platform shows it: the sample's tags come
 * from the page type's own builder, are resolved the way Next writes the head (`shareView`), and are drawn by the platform's card (a drawing,
 * `LinkCards.tsx`) or by the real chat components. Under the card: how far to trust it, and the checks on the tags. Nothing here reads the
 * database or the clock.
 */
export default function LinkPreviewFrame({ entry, persona, step, theme, device }: { entry: string; persona: string | undefined; step: number; theme: GalleryTheme; device: GalleryDevice }) {
  const def = linkPreviewDef(entry);
  if (!def) notFound();
  const sample = linkPreviewSample(def, persona);
  const index = Number.isInteger(step) && step >= 0 && step < def.platforms.length ? step : 0;
  const platform = platformById(def.platforms[index])!;

  let body: ReactNode;
  let checks: ReactNode = null;
  if (sample.kind === "hub-link") {
    const url = `${APP_URL}${hubLinkPath(sample.link)}`;
    body = (
      <ChatMessage url={url}>
        <HubLinkCard unfurl={{ kind: "hub", url, link: sample.link }} preview={sample.card} timeZone={ORG_TIMEZONE} />
      </ChatMessage>
    );
  } else {
    // Another site's page has none of our layout around it.
    const view = shareView(sample.metadata, sample.pageUrl, { inheritSite: sample.kind === "page" });
    body = <PageCards view={view} step={platform.id} sample={sample} theme={theme} phone={device === "phone"} />;
    checks = sample.kind === "page" ? <Checks view={view} /> : null;
  }

  return (
    <FrameInert className="flex min-h-dvh justify-center bg-slate-200 p-6 dark:bg-slate-950">
      <div role="group" aria-label={`${index + 1} of ${def.platforms.length}`} className="flex w-full max-w-[44rem] flex-col items-center gap-3">
        <p className="text-sm font-semibold text-slate-700 dark:text-slate-300">
          {platform.label} <span className="ml-1 rounded bg-slate-300 px-1.5 py-0.5 text-xs font-medium text-slate-800 dark:bg-slate-700 dark:text-slate-100">{platform.fidelity === "real" ? "Real component" : "Approximation"}</span>
        </p>
        {/* `data-frame` is what the demo scenes screenshot (tests/demo/scenes/changelog/link-previews.spec.ts): the card alone. */}
        <div data-frame className="flex max-w-full justify-center">
          {body}
        </div>
        {sample.kind !== "hub-link" && <p className="max-w-[30rem] text-xs text-slate-700 dark:text-slate-300">{platform.caption}</p>}
        {checks}
      </div>
    </FrameInert>
  );
}

/** The checks on the page's tags (`linkChecks`): what a crawler needs to be there, and a picture shaped for the cards. */
function Checks({ view }: { view: ShareView }) {
  const results = linkChecks(view, headHtml(view.head));
  return (
    <section aria-label="Checks on the tags" className="w-full max-w-[30rem] rounded-lg border border-slate-300 bg-white p-3 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">
      <h2 className="mb-1 text-sm font-semibold">Checks on the tags</h2>
      <ul className="space-y-0.5">
        {results.map((c) => (
          <li key={c.id}>
            <span className={c.ok ? "font-semibold text-emerald-800 dark:text-emerald-300" : "font-semibold text-red-800 dark:text-red-300"}>{c.ok ? "OK" : "Check"}</span> {c.detail}
          </li>
        ))}
      </ul>
    </section>
  );
}
