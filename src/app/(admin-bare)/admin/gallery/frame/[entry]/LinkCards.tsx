import type { ReactNode } from "react";
import type { CardContent, CardPicture } from "@/lib/gallery/link-preview-layout";
import type { GalleryTheme } from "@/lib/gallery/view-state";
import SlackWindow from "./SlackWindow";

/**
 * How each platform draws a shared link, from the tags (`CardContent`): drawings for the Demo gallery, plausible and not the apps' own
 * rendering (the caption under each says so, `src/lib/gallery/link-preview-platforms.ts`). Text is cut by CSS the way a card cuts it, so a
 * long title or description shows how it ends. The pictures are plain `img`s of the gallery's own routes.
 */

/** A picture the card shows: `cover` crops it to the card's shape, as the platforms do. */
function Pic({ picture, className }: { picture: CardPicture; className: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={picture.src} alt="" className={className} />;
}

const NAME = "Maya Example";

/** A pasted link in a Slack channel, with the card Slack unfurls under it. */
export function SlackLink({ card, url, theme, phone }: { card: CardContent; url: string; theme: GalleryTheme; phone: boolean }) {
  const dark = theme === "dark";
  const pic = card.picture;
  return (
    <SlackWindow title="# prickle-times" subtitle="Channel" theme={theme} phone={phone}>
      <div className="flex gap-2.5">
        <span aria-hidden="true" className="flex h-9 w-9 flex-none items-center justify-center rounded-md bg-[#7c3a8c] text-sm font-bold text-white">
          M
        </span>
        <div className="min-w-0">
          <p className="font-bold">
            {NAME} <small className={`ml-1 font-normal ${dark ? "text-[#ababad]" : "text-[#616061]"}`}>10:42 AM</small>
          </p>
          <p className={`break-all ${dark ? "text-[#1d9bd1]" : "text-[#1264a3]"}`}>{url}</p>
          <div className={`mt-1.5 flex max-w-[28rem] gap-3 border-l-4 pl-3 ${dark ? "border-[#4a4d52]" : "border-[#dddddd]"}`}>
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-bold">{card.siteName ?? card.host}</p>
              <p className={`font-bold [overflow-wrap:anywhere] ${dark ? "text-[#1d9bd1]" : "text-[#1264a3]"}`}>{card.title}</p>
              {card.description && <p className="mt-0.5 line-clamp-5 [overflow-wrap:anywhere]">{card.description}</p>}
              {pic?.large && <Pic picture={pic} className="mt-2 aspect-[1.91/1] w-full max-w-[22.5rem] rounded-lg object-cover" />}
            </div>
            {pic && !pic.large && <Pic picture={pic} className="h-20 w-20 flex-none rounded-md object-cover" />}
          </div>
        </div>
      </div>
    </SlackWindow>
  );
}

function Screen({ theme, children, label }: { theme: GalleryTheme; children: ReactNode; label: string }) {
  return (
    <div role="region" aria-label={label} className={`w-[390px] max-w-full rounded-[2rem] border-8 border-[#101114] p-4 ${theme === "dark" ? "bg-black text-white" : "bg-white text-[#1c1c1e]"}`}>
      {children}
    </div>
  );
}

/** iMessage: a rounded card with the picture, the title and the domain. */
export function IMessageCard({ card, theme }: { card: CardContent; theme: GalleryTheme }) {
  const dark = theme === "dark";
  const pic = card.picture;
  return (
    <Screen theme={theme} label="Messages">
      <div className={`ml-auto w-[300px] max-w-full overflow-hidden rounded-[1.1rem] ${dark ? "bg-[#26262a]" : "bg-[#e9e9eb]"}`}>
        {pic && <Pic picture={pic} className={pic.large ? "aspect-[1.91/1] w-full object-cover" : "h-40 w-full object-cover"} />}
        <div className="px-3 py-2">
          <p className="line-clamp-2 text-[15px] font-semibold [overflow-wrap:anywhere]">{card.title}</p>
          <p className={`text-[13px] ${dark ? "text-[#98989f]" : "text-[#58585c]"}`}>{card.host}</p>
        </div>
      </div>
    </Screen>
  );
}

/** Instagram in a direct message: a link card in a received bubble. */
export function InstagramDm({ card, theme }: { card: CardContent; theme: GalleryTheme }) {
  const dark = theme === "dark";
  const pic = card.picture;
  return (
    <Screen theme={theme} label="Instagram direct message">
      <p className={`mb-3 border-b pb-2 text-sm font-semibold ${dark ? "border-[#262626]" : "border-[#dbdbdb]"}`}>ada.example</p>
      <div className={`w-[270px] max-w-full overflow-hidden rounded-3xl ${dark ? "bg-[#262626]" : "bg-[#efefef]"}`}>
        {pic && <Pic picture={pic} className={pic.large ? "aspect-[1.91/1] w-full object-cover" : "h-36 w-full object-cover"} />}
        <div className="px-3.5 py-2.5">
          <p className="line-clamp-2 text-sm font-semibold [overflow-wrap:anywhere]">{card.title}</p>
          <p className={`text-xs ${dark ? "text-[#a8a8a8]" : "text-[#666666]"}`}>{card.host}</p>
        </div>
      </div>
    </Screen>
  );
}

/** An Instagram Story with a link sticker, and what a tap on it shows. */
export function InstagramStory({ card, theme }: { card: CardContent; theme: GalleryTheme }) {
  const pic = card.picture;
  return (
    <div role="region" aria-label="Instagram Story with a link sticker" className="relative flex h-[34rem] w-[19.5rem] max-w-full flex-col justify-between overflow-hidden rounded-[2rem] border-8 border-[#101114] bg-gradient-to-br from-[#833ab4] via-[#fd1d1d] to-[#fcb045] p-4 text-white">
      <p className="text-xs font-semibold">ada.example · now</p>
      <div className="mx-auto rounded-xl bg-white px-4 py-2 text-sm font-semibold text-[#1c1c1e] shadow-lg">
        <span aria-hidden="true">&#128279;</span> {card.host}
      </div>
      <div className={`rounded-2xl p-3 ${theme === "dark" ? "bg-[#262626] text-white" : "bg-white text-[#1c1c1e]"}`}>
        <p className="mb-1.5 text-[11px] opacity-70">When tapped. Frozen when the Story was published.</p>
        <div className="flex gap-2.5">
          {pic && <Pic picture={pic} className="h-14 w-14 flex-none rounded-lg object-cover" />}
          <div className="min-w-0">
            <p className="line-clamp-2 text-sm font-semibold [overflow-wrap:anywhere]">{card.title}</p>
            <p className="text-xs opacity-70">{card.host}</p>
          </div>
        </div>
      </div>
    </div>
  );
}

/** A feed or Reels caption: the address is plain text, not tappable, and nothing unfurls. */
export function InstagramCaption({ url, theme }: { url: string; theme: GalleryTheme }) {
  const dark = theme === "dark";
  return (
    <Screen theme={theme} label="Instagram post">
      <div className={`mb-3 flex aspect-square w-full items-center justify-center rounded-lg text-sm ${dark ? "bg-[#262626] text-[#a8a8a8]" : "bg-[#efefef] text-[#666666]"}`}>Post or Reel</div>
      <p className="text-sm">
        <b>ada.example</b> The new sprint starts Monday. Come write with us: <span className="[overflow-wrap:anywhere]">{url}</span>
      </p>
      <p className={`mt-2 text-xs ${dark ? "text-[#a8a8a8]" : "text-[#666666]"}`}>Plain text: not tappable, no preview.</p>
    </Screen>
  );
}

/**
 * The 3:4 picture the year card's Instagram button saves, whole, and what a 4:5 feed crop (50 px off the top and the foot of the
 * 1200 x 1600) and a 1:1 crop of its centre keep: the same picture cut by CSS (`object-cover` on a 4:5 and a 1:1 box centres it, which trims exactly 50 px and 200 px off each end), so the cut is what the picture really loses.
 */
export function InstagramPostPicture({ src, theme }: { src: string; theme: GalleryTheme }) {
  const dark = theme === "dark";
  const frame = (label: string, shape: string, className: string) => (
    <figure key={label} className="flex min-w-0 flex-col items-center gap-1">
      <div className={`w-full max-w-48 overflow-hidden rounded-md border ${dark ? "border-[#3e4042]" : "border-[#ced0d4]"} ${shape}`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt="" className={className} />
      </div>
      <figcaption className="text-center text-xs">{label}</figcaption>
    </figure>
  );
  return (
    <div className="grid w-full max-w-[38rem] grid-cols-3 items-start gap-2 sm:gap-4">
      {frame("3:4 (grid, composer)", "aspect-[3/4]", "h-full w-full object-cover")}
      {frame("4:5 (feed post)", "aspect-[4/5]", "h-full w-full object-cover")}
      {frame("1:1 (centre square)", "aspect-square", "h-full w-full object-cover")}
    </div>
  );
}

/** The large-image card of Facebook, Messenger and WhatsApp (Open Graph). */
export function FacebookCard({ card, theme }: { card: CardContent; theme: GalleryTheme }) {
  const dark = theme === "dark";
  const pic = card.picture;
  return (
    <div className={`w-[30rem] max-w-full overflow-hidden rounded-lg border ${dark ? "border-[#3e4042] bg-[#242526] text-[#e4e6eb]" : "border-[#ced0d4] bg-[#f0f2f5] text-[#050505]"} ${pic && !pic.large ? "flex" : ""}`}>
      {pic && <Pic picture={pic} className={pic.large ? "aspect-[1.91/1] w-full object-cover" : "h-28 w-28 flex-none object-cover"} />}
      <div className="min-w-0 px-3 py-2.5">
        <p className={`text-xs uppercase ${dark ? "text-[#b0b3b8]" : "text-[#65676b]"}`}>{card.host}</p>
        <p className="line-clamp-2 text-base font-semibold [overflow-wrap:anywhere]">{card.title}</p>
        {card.description && <p className={`line-clamp-2 text-sm [overflow-wrap:anywhere] ${dark ? "text-[#b0b3b8]" : "text-[#65676b]"}`}>{card.description}</p>}
      </div>
    </div>
  );
}

/** LinkedIn: a large picture, the title and the domain. */
export function LinkedInCard({ card, theme }: { card: CardContent; theme: GalleryTheme }) {
  const dark = theme === "dark";
  const pic = card.picture;
  return (
    <div className={`w-[30rem] max-w-full overflow-hidden rounded-lg border ${dark ? "border-[#38434f] bg-[#1b1f23] text-[#ffffffe6]" : "border-[#e0dfdc] bg-white text-[#000000e6]"}`}>
      {pic && <Pic picture={pic} className="aspect-[1.91/1] w-full object-cover" />}
      <div className={`px-3 py-2.5 ${dark ? "bg-[#38434f]/40" : "bg-[#edf3f8]"}`}>
        <p className="line-clamp-2 text-sm font-semibold [overflow-wrap:anywhere]">{card.title}</p>
        <p className={`text-xs ${dark ? "text-[#ffffff99]" : "text-[#00000099]"}`}>{card.host}</p>
      </div>
    </div>
  );
}

/** X: the card the page's `twitter:card` names, with Twitter's own title, description and picture. */
export function XCard({ card, picture, kind, theme }: { card: CardContent; picture: CardPicture | null; kind: "summary" | "summary_large_image"; theme: GalleryTheme }) {
  const dark = theme === "dark";
  const border = dark ? "border-[#2f3336] bg-black text-[#e7e9ea]" : "border-[#cfd9de] bg-white text-[#0f1419]";
  const muted = dark ? "text-[#8b98a5]" : "text-[#536471]";
  const large = kind === "summary_large_image";
  return (
    <div className={`w-[30rem] max-w-full overflow-hidden rounded-2xl border ${border} ${!large ? "flex" : ""}`}>
      {picture && <Pic picture={picture} className={large ? "aspect-[2/1] w-full object-cover" : "aspect-square w-[7.8rem] flex-none object-cover"} />}
      <div className="min-w-0 px-3 py-2.5">
        <p className={`text-[13px] ${muted}`}>{card.host}</p>
        <p className="line-clamp-2 text-[15px] [overflow-wrap:anywhere]">{card.title}</p>
        {card.description && <p className={`line-clamp-2 text-[13px] [overflow-wrap:anywhere] ${muted}`}>{card.description}</p>}
      </div>
    </div>
  );
}
