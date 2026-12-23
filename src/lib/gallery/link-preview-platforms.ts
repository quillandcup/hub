/**
 * Where a shared link is seen, as the Link previews entries of the Demo gallery offer it: the steps ("Where it is shared"). Each says how
 * far to trust the drawing, in the caption under the card. Only the Hub's own chat card is the real component; every other card is a
 * plausible drawing of what the platform shows from the page's tags, never that platform's own rendering.
 */
export type LinkFidelity = "real" | "approximation";

export interface SharePlatform {
  id: "slack" | "imessage" | "instagram-dm" | "instagram-story" | "instagram-caption" | "facebook" | "linkedin" | "x" | "chat" | "instagram-post";
  label: string;
  fidelity: LinkFidelity;
  /** The line under the card: what it shows and how much of it is checked. */
  caption: string;
}

const INSTAGRAM_SOURCE = "From a third-party guide, not Meta's documentation, and not checked in the app.";

export const SHARE_PLATFORMS: readonly SharePlatform[] = [
  {
    id: "slack",
    label: "Slack",
    fidelity: "approximation",
    caption: "Approximation. A bar, the site name (the domain when the page names none), the title, the description and the picture. Whether the picture sits below or small beside the text is guessed from its shape; Slack's own layout is not checked.",
  },
  {
    id: "imessage",
    label: "iMessage",
    fidelity: "approximation",
    caption: "Approximation. The picture, title and domain in a rounded card; Apple's own rendering and which tags it reads are not checked.",
  },
  {
    id: "instagram-dm",
    label: "Instagram DM",
    fidelity: "approximation",
    caption: `Approximation. ${INSTAGRAM_SOURCE} A direct message shows a link card built from the Open Graph tags. Reportedly the crawler reads only the first megabyte of HTML (the checks below test that), and some addresses still show as plain text.`,
  },
  {
    id: "instagram-story",
    label: "Instagram Story link sticker",
    fidelity: "approximation",
    caption: `Approximation. ${INSTAGRAM_SOURCE} A link sticker shows the page's title (and picture), and its preview is frozen when the Story is published: changing the page's tags afterwards does not change a Story already up.`,
  },
  {
    id: "instagram-caption",
    label: "Instagram caption",
    fidelity: "approximation",
    caption: `${INSTAGRAM_SOURCE} A link in a feed post or Reels caption is plain text: not tappable, and no preview is made. Shown so nobody expects the tags to do anything there.`,
  },
  {
    id: "facebook",
    label: "Facebook, Messenger and WhatsApp",
    fidelity: "approximation",
    caption: "Approximation of the large-image card these share (Open Graph): the picture cropped to about 1.91:1, the domain, the title and the description. Each app's own look differs and is not checked.",
  },
  {
    id: "linkedin",
    label: "LinkedIn",
    fidelity: "approximation",
    caption: "Approximation. A large picture with the title and the domain below it; LinkedIn's own look is not checked.",
  },
  {
    id: "x",
    label: "X",
    fidelity: "approximation",
    caption: "Approximation. The card the page's twitter:card names: a large picture with the text below it, or a small square picture beside the text. X's own look is not checked.",
  },
  {
    id: "chat",
    label: "Hub chat",
    fidelity: "real",
    caption: "The real chat card (MessageUnfurls), given what the Hub's own reader makes of the tags. In the app its picture is fetched by the Hub and served from /api/chat/unfurl-image, and the Hub never reads its own pages (Slack's card for a Hub link is what chat mirrors); here the picture loads from the gallery.",
  },
  {
    id: "instagram-post",
    label: "Instagram post (the picture the Share step saves)",
    fidelity: "approximation",
    caption: "The picture is the real one: the 3:4 portrait the Instagram button saves, drawn by the card renderer from invented numbers. Next to it, what a feed post (4:5, 50 px off the top and the foot) and a centre square (1:1, 200 px off each) would keep of it: the card keeps its title, numbers, covers and awards inside the square, and only the wordmark, the mascot and the tagline sit in the margins. The crops are drawn by cutting the picture, not by Instagram, whose own cropping is not checked.",
  },
];

/** The platform steps of an entry about a page: every platform that shows a link (the Instagram post picture is not one, and only the year card offers it). */
export const PAGE_PLATFORM_IDS = SHARE_PLATFORMS.map((p) => p.id).filter((id) => id !== "instagram-post");

export const platformById = (id: string): SharePlatform | undefined => SHARE_PLATFORMS.find((p) => p.id === id);
