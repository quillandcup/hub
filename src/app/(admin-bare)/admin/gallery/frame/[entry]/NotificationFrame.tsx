import { notFound } from "next/navigation";
import appConfig from "@/config/app";
import { SLACK_BOT_NAME } from "@/lib/config";

const APP_NAME = appConfig.appName;
import { NOTIFICATION_FIXTURES } from "@/content/gallery/notifications";
import { GALLERY_CHANNEL_VIEWS, pushPlatform } from "@/lib/gallery/notification-channels";
import { emailView, inAppView, pushView, slackBotLogo, slackView } from "@/lib/gallery/notification-views";
import type { GalleryDevice, GalleryTheme } from "@/lib/gallery/view-state";
import type { NotificationKindId } from "@/lib/notifications/registry";
import FrameInert from "../FrameInert";
import InAppFrame from "./InAppFrame";
import SlackFrame from "./SlackFrame";

/**
 * A notification kind as one channel shows it (`GALLERY_CHANNEL_VIEWS[step]`), drawn from the kind's committed message by the channel's
 * own code (`src/lib/gallery/notification-views.ts`). Nothing here reads the database or the clock. The group's label is "<step> of
 * <steps>", as the Wrapped story's is, so the page checks can tell which view they are on.
 */
export default async function NotificationFrame({
  kind,
  variant,
  step,
  theme,
  device,
  platform,
  nonce,
}: {
  kind: NotificationKindId;
  variant: string | undefined;
  step: number;
  theme: GalleryTheme;
  /** Slack is drawn as its phone app on a phone and as a window otherwise; email and In the Hub fill the frame's width up to their own size. */
  device: GalleryDevice;
  /** Where a push is shown (`GALLERY_PUSH_PLATFORMS`); the first when missing or unknown. */
  platform: string | undefined;
  /** The request's style nonce (`NONCE_HEADER`): the email's own `<style>` carries it, as the page's policy allows nothing else. */
  nonce?: string;
}) {
  const fixture = NOTIFICATION_FIXTURES.find((f) => f.kind === kind);
  const chosen = fixture?.variants.find((v) => v.id === variant) ?? fixture?.variants[0];
  if (!fixture || !chosen) notFound();
  const index = Number.isInteger(step) && step >= 0 && step < GALLERY_CHANNEL_VIEWS.length ? step : 0;
  const view = GALLERY_CHANNEL_VIEWS[index];
  const message = chosen.message as Parameters<typeof emailView>[1];

  let body;
  if (view.id === "email") {
    const email = await emailView(kind, message, nonce);
    body = (
      <div className="w-[720px] max-w-full overflow-hidden rounded-[10px] border border-slate-300 bg-white text-slate-800">
        <div className="border-b border-slate-200 bg-slate-50 px-[22px] py-4">
          <h2 className="mb-2 text-lg font-bold">{email.subject}</h2>
          <p className="my-0.5 text-[13px] text-slate-600">
            <b>From</b> {email.from}
          </p>
          <p className="my-0.5 text-[13px] text-slate-600">
            <b>To</b> you
          </p>
        </div>
        <iframe srcDoc={email.html} title="Email" className="block h-[70vh] min-h-[32rem] w-full border-0" />
      </div>
    );
  } else if (view.id === "slack") {
    body = <SlackFrame blocks={slackView(message).blocks} name={SLACK_BOT_NAME} logo={slackBotLogo()} sentAt={fixture.sentAt} theme={theme} phone={device === "phone"} />;
  } else if (view.id === "in-app") {
    const { notification, now } = inAppView(kind, message, fixture.sentAt);
    body = <InAppFrame notification={notification} now={now.toISOString()} />;
  } else {
    const push = pushView(kind, message, fixture.sentAt);
    const chosenPlatform = pushPlatform(platform);
    const computer = chosenPlatform.id === "computer";
    const dark = theme === "dark";
    body = (
      <div
        className={`relative overflow-hidden ${computer ? "w-[560px] rounded-[10px] px-[22px] pb-20 pt-[22px]" : "w-[380px] rounded-[36px] px-3.5 pb-[150px] pt-[70px]"} max-w-full ${
          dark ? "bg-gradient-to-br from-[#20243a] to-[#0d0f1a]" : "bg-gradient-to-br from-[#b9c8f0] to-[#e8d3ee]"
        }`}
      >
        {!computer && <p className="mb-6 text-center text-6xl font-extralight leading-none text-white">10:42</p>}
        <div className={`flex gap-3 rounded-2xl px-4 py-3.5 shadow-xl ${dark ? "bg-[#2c2e34]/95 text-[#f2f3f5]" : "bg-white/95 text-[#1c1c1e]"}`}>
          <div aria-hidden="true" className="flex h-10 w-10 flex-none items-center justify-center rounded-[9px] bg-plum-600 text-xl font-bold text-white">
            {APP_NAME.slice(0, 1)}
          </div>
          <div className="min-w-0">
            <div className="mb-0.5 text-xs opacity-65">{APP_NAME} · now</div>
            <div className="text-[15px] font-semibold">{push.title}</div>
            <div className="mt-0.5 text-sm opacity-90 [overflow-wrap:anywhere]">{push.body}</div>
          </div>
        </div>
        <p className="absolute inset-x-0 bottom-3 text-center text-xs text-white/70">Browser push on {chosenPlatform.description}</p>
      </div>
    );
  }

  return (
    <FrameInert className="flex min-h-dvh justify-center bg-slate-200 p-6 dark:bg-slate-950">
      <div role="group" aria-label={`${index + 1} of ${GALLERY_CHANNEL_VIEWS.length}`} className="flex w-full flex-col items-center gap-3">
        <p className="text-sm font-semibold text-slate-700 dark:text-slate-300">{view.label}</p>
        {body}
      </div>
    </FrameInert>
  );
}
