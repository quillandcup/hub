import { notFound } from "next/navigation";
import appConfig from "@/config/app";
import { SLACK_BOT_NAME } from "@/lib/config";

const APP_NAME = appConfig.appName;
import { NOTIFICATION_FIXTURES } from "@/content/gallery/notifications";
import type { PushStyle } from "@/app/(admin)/admin/pages/[slug]/devices";
import { GALLERY_CHANNEL_VIEWS, PUSH_BADGE_BY_STYLE, PUSH_ICON_BY_STYLE, PUSH_STYLE_DESCRIPTION, inAppSurface } from "@/lib/gallery/notification-channels";
import { emailView, inAppView, pushView, slackBotLogo, slackView } from "@/lib/gallery/notification-views";
import type { GalleryDevice, GalleryTheme } from "@/lib/gallery/view-state";
import type { NotificationKindId } from "@/lib/notifications/registry";
import FrameInert from "../FrameInert";
import EmailWindow from "./EmailWindow";
import InAppFrame from "./InAppFrame";
import SlackFrame from "./SlackFrame";

/**
 * A notification kind as one channel shows it (`GALLERY_CHANNEL_VIEWS[step]`), drawn from the kind's committed message by the channel's
 * own code (`src/lib/gallery/notification-views.ts`). Nothing here reads the database or the clock. The group's label is "<step> of
 * <steps>", as the Penned story's is, so the page checks can tell which view they are on.
 */
export default async function NotificationFrame({
  kind,
  variant,
  step,
  theme,
  device,
  pushStyle,
  surface,
  nonce,
}: {
  kind: NotificationKindId;
  variant: string | undefined;
  step: number;
  theme: GalleryTheme;
  /** Slack is drawn as its phone app on a phone and as a window otherwise; email and In the Hub fill the frame's width up to their own size. */
  device: GalleryDevice;
  /** The look of a push (`pushStyleFor`: from the device pill and the model picker). */
  pushStyle: PushStyle;
  /** Where "In the Hub" is shown (`GALLERY_IN_APP_SURFACES`); the bell when missing or unknown. */
  surface?: string;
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
    body = <EmailWindow subject={email.subject} from={email.from} html={email.html} />;
  } else if (view.id === "slack") {
    body = <SlackFrame blocks={slackView(message).blocks} name={SLACK_BOT_NAME} logo={slackBotLogo()} sentAt={fixture.sentAt} theme={theme} phone={device === "phone"} />;
  } else if (view.id === "in-app") {
    const { notification, now } = inAppView(kind, message, fixture.sentAt);
    body = <InAppFrame notification={notification} now={now.toISOString()} surface={inAppSurface(surface)} />;
  } else {
    const push = pushView(kind, message, fixture.sentAt);
    const computer = pushStyle === "computer";
    const android = pushStyle === "android";
    const dark = theme === "dark";
    body = (
      <div
        className={`relative overflow-hidden ${computer ? "w-[560px] rounded-[10px] px-[22px] pb-20 pt-[22px]" : "w-[380px] rounded-[36px] px-3.5 pb-[150px] pt-[70px]"} max-w-full ${
          dark ? "bg-gradient-to-br from-[#20243a] to-[#0d0f1a]" : "bg-gradient-to-br from-[#b9c8f0] to-[#e8d3ee]"
        }`}
      >
        {PUSH_BADGE_BY_STYLE[pushStyle] && (
          <>
            {/* Android draws the badge as a one-colour silhouette in the status bar, in the colour of the bar's other icons. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={PUSH_BADGE_BY_STYLE[pushStyle]} alt="" width={16} height={16} className={`absolute left-6 top-7 h-4 w-4 ${dark ? "" : "brightness-0"}`} />
          </>
        )}
        {!computer && <p className={`mb-6 text-6xl font-extralight leading-none text-white ${android ? "pl-2 text-left" : "text-center"}`}>10:42</p>}
        <div className={`flex gap-3 px-4 py-3.5 shadow-xl ${android ? "rounded-3xl" : "rounded-2xl"} ${dark ? "bg-[#2c2e34]/95 text-[#f2f3f5]" : "bg-white/95 text-[#1c1c1e]"}`}>
          {/* The icon is the one this platform shows (`PUSH_ICON_BY_STYLE`): the payload's `icon`, or on iOS the app's own. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={PUSH_ICON_BY_STYLE[pushStyle]} alt="" width={40} height={40} className={`h-10 w-10 flex-none object-cover ${android ? "rounded-full" : "rounded-[9px]"}`} />
          <div className="min-w-0">
            <div className="mb-0.5 text-xs opacity-65">{APP_NAME} · now</div>
            <div className="text-[15px] font-semibold">{push.title}</div>
            <div className="mt-0.5 text-sm opacity-90 [overflow-wrap:anywhere]">{push.body}</div>
          </div>
        </div>
        <p className="absolute inset-x-0 bottom-3 px-4 text-center text-xs text-white/70">Browser push on {PUSH_STYLE_DESCRIPTION[pushStyle]}</p>
      </div>
    );
  }

  return (
    <FrameInert className="flex min-h-dvh justify-center bg-slate-200 p-6 dark:bg-slate-950">
      <div role="group" aria-label={`${index + 1} of ${GALLERY_CHANNEL_VIEWS.length}`} className="flex w-full flex-col items-center gap-3">
        <p className="text-sm font-semibold text-slate-700 dark:text-slate-300">{view.label}</p>
        {/* `data-frame` is what the demo scenes screenshot (tests/demo/scenes/notification-mockups.spec.ts): the frame alone, without the page around it. */}
        <div data-frame className="max-w-full">
          {body}
        </div>
      </div>
    </FrameInert>
  );
}
