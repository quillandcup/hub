"use client";

import { useState, useSyncExternalStore, type MouseEvent } from "react";
import Icon from "@/components/Icon";
import Tooltip from "@/components/Tooltip";
import { SocialMark } from "@/components/landing/social-marks";
import { SHARE_NETWORKS, SHARE_NETWORK_LABELS, absoluteShareUrl, linkedinComposeUrl, shareIntentUrl, xComposeUrl, type ShareNetwork } from "@/lib/share-links";

/**
 * THE way to offer "share this" (docs/architecture/SHARING.md): a row of round buttons for the device's own share sheet (where there is
 * one), Copy link, and each network's share screen. Give it the address to share, the words to go with it and, when there is one, a
 * picture:
 *
 *   <ShareButtons url="/s/abc" text="I finished my first draft!" image={{ src: "/api/card.png", fileName: "my-year.png" }} />
 *
 * - `url` is a path or a full address; a path is made full with this site's address. Only what you pass is shared: the component reads
 *   nothing of its own, so the page decides what may leave the Hub.
 * - The device's share sheet takes the picture along when the device can send files, and then sends it without the link (apps such as
 *   Messages would show both); without a picture, or on a device that can't send files, it sends the link.
 * - Facebook, X, LinkedIn, Bluesky and Threads open
 *   their own share screen in a new tab with the link filled in.
 * - Instagram has no address that takes a link or a text, so with a picture its button saves the picture and copies the text (without
 *   the link: a link in a caption can't be tapped), and says so. `instagramImage` is the picture to save for it when it needs another shape.
 * - Facebook and LinkedIn take only the link, so their buttons also copy the text, for the member to paste into the post. X takes a text but
 *   no picture, so with a picture its button also copies the picture, to paste into the post.
 * - Each control is a button or link with its own name (`aria-label`) and a Tooltip; what happened ("Link copied") is announced.
 */
export type ShareImage = { src: string; fileName: string };

export type ShareButtonsProps = {
  /** What to share: a path on this site or a full address. */
  url: string;
  /** The words that go with the link. */
  text: string;
  /** The same words without emoji, for the network whose share address garbles them (Threads); `text` when not given. */
  plainText?: string;
  /** A short title for the share sheet (used by email and some apps). */
  title?: string;
  /** A picture to go with it: sent by the device's share sheet, and saved for Instagram. */
  image?: ShareImage;
  /** The picture Instagram saves, when it should be another shape than `image` (Instagram crops a wide picture to a square at first). */
  instagramImage?: ShareImage;
  /** Which networks to show; all by default. Instagram shows only when there is an image. */
  networks?: readonly (ShareNetwork | "instagram")[];
  className?: string;
};

const DEFAULT_NETWORKS: readonly (ShareNetwork | "instagram")[] = ["instagram", ...SHARE_NETWORKS];

const subscribeToTouch = (onChange: () => void) => {
  const query = window.matchMedia("(hover: none)");
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
};
const isTouch = () => typeof window.matchMedia === "function" && window.matchMedia("(hover: none)").matches;
const noopSubscribe = () => () => {};
const canShare = () => typeof navigator !== "undefined" && typeof navigator.share === "function";
const currentOrigin = () => window.location.origin;

const BUTTON = "inline-flex h-10 w-10 items-center justify-center rounded-full border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-plum-600 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700";

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

async function fetchImage(image: ShareImage): Promise<Blob | null> {
  try {
    const res = await fetch(image.src);
    return res.ok ? await res.blob() : null;
  } catch {
    return null;
  }
}

/** Puts a picture on the clipboard as a PNG. The picture is asked for inside the click, so the browser still counts it as the member's own action. */
async function copyImage(image: ShareImage): Promise<boolean> {
  try {
    const png = fetchImage(image).then((blob) => {
      if (!blob) throw new Error("no picture");
      return blob;
    });
    png.catch(() => undefined);
    await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
    return true;
  } catch {
    return false;
  }
}

/** Opens an address in a small window beside the Hub on a wide screen. False on a phone or when the browser blocks the window. */
function openBesideHub(href: string): boolean {
  if (window.innerWidth < 768) return false;
  const popup = window.open(href, "share", "popup,width=640,height=720");
  if (!popup) return false;
  popup.opener = null;
  return true;
}

function saveBlob(blob: Blob, fileName: string) {
  const href = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = href;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(href);
}

/** What a network's button puts on the clipboard for the member to paste (it takes no text, or no picture), or null when nothing needs pasting. */
function carried(network: ShareNetwork | "instagram", hasImage: boolean): string | null {
  if (network === "linkedin" && hasImage) return "Copies the picture: paste it with ⌘V (Ctrl+V on Windows).";
  if (network === "facebook" || network === "linkedin") return "Copies your text: paste it with ⌘V (Ctrl+V on Windows).";
  if (network === "x" && hasImage) return "Copies the picture: paste it with ⌘V (Ctrl+V on Windows).";
  return null;
}

export default function ShareButtons({ url, text, plainText, title, image, instagramImage, networks = DEFAULT_NETWORKS, className }: ShareButtonsProps) {
  const nativeShare = useSyncExternalStore(noopSubscribe, canShare, () => false);
  const touch = useSyncExternalStore(typeof window !== "undefined" && typeof window.matchMedia === "function" ? subscribeToTouch : noopSubscribe, isTouch, () => false);
  const origin = useSyncExternalStore(noopSubscribe, currentOrigin, () => "");
  const [status, setStatus] = useState<string | null>(null);
  const full = origin ? absoluteShareUrl(url, origin) : null;

  async function share() {
    if (!full) return;
    try {
      const blob = image ? await fetchImage(image) : null;
      const file = blob ? new File([blob], image!.fileName, { type: blob.type || "image/png" }) : null;
      // With the picture the link is left out: apps like Messages show both, and the link then repeats what the picture already shows.
      const payload = file && navigator.canShare?.({ files: [file] }) ? { title, text, files: [file] } : { title, text, url: full };
      await navigator.share(payload);
    } catch (e) {
      // Closing the share sheet is not a failure.
      if (e instanceof DOMException && e.name === "AbortError") return;
      setStatus("Couldn't open sharing on this device. Copy the link instead.");
    }
  }

  async function copyLink() {
    if (!full) return;
    setStatus((await copyText(full)) ? "Link copied." : "Couldn't copy. Select the address in your browser's address bar instead.");
  }

  async function instagram() {
    // Instagram has no address that starts a post, so on a wide screen its home page opens beside the Hub, where Create is one click away.
    openBesideHub("https://www.instagram.com/");
    const picture = instagramImage ?? image;
    if (!full || !picture) return;
    const [blob, copied] = await Promise.all([fetchImage(picture), copyText(text.trim())]);
    if (blob) saveBlob(blob, picture.fileName);
    if (blob && copied) setStatus("Picture saved and text copied. In Instagram, click Create, add the picture and paste the text.");
    else if (blob) setStatus("Picture saved. Open Instagram and add it to a post or story.");
    else if (copied) setStatus("Text copied, but the picture couldn't be saved. Open Instagram and paste the text.");
    else setStatus("Couldn't save the picture or copy the text.");
  }

  /** Facebook and LinkedIn take no text, X no picture: the button's own tab opens as usual, and what it can't carry goes on the clipboard. */
  async function carry(network: ShareNetwork, event: MouseEvent<HTMLAnchorElement>, href: string | undefined) {
    // A small window beside the Hub, not a new tab that hides it: the member keeps seeing what was copied while they paste it.
    // Without a window (a phone, a blocked pop-up) the link opens as usual.
    const pastesPicture = (network === "x" || network === "linkedin") && image;
    if (href && openBesideHub(href)) event.preventDefault();
    if (pastesPicture && image) {
      const copied = await copyImage(image);
      setStatus(copied ? `Picture copied. Click in your ${SHARE_NETWORK_LABELS[network]} post and press ⌘V (Ctrl+V on Windows) to add it.` : null);
    } else if (network === "facebook" || network === "linkedin") {
      const copied = await copyText(text.trim());
      setStatus(copied ? `Text copied. Click in your ${SHARE_NETWORK_LABELS[network]} post and press ⌘V (Ctrl+V on Windows) to paste it.` : null);
    }
  }

  /** Where a network's button goes: its share screen, or for LinkedIn with a picture its post box with the words in it. */
  const hrefFor = (network: ShareNetwork) => {
    if (!full) return undefined;
    // With a picture that is pasted in, the link to the card would only repeat it (and turn into a small preview), so neither goes in the post.
    if (network === "linkedin" && image) return linkedinComposeUrl(text);
    if (network === "x" && image) return xComposeUrl(text);
    return shareIntentUrl(network, { url: full, text: intentText(network) });
  };

  const intentText = (network: ShareNetwork) => (network === "threads" ? (plainText ?? text) : text);
  const visible = networks.filter((n) => n !== "instagram" || image);
  // Said before anything is clicked, since the share window can take the member's eyes away from the message that follows a click.
  // Where there is a pointer, the buttons' tooltips say what they copy; on a touch screen there is no hover, so one line says it up front.
  const copiesSomething = visible.some((n) => n !== "instagram" && carried(n, Boolean(image)) !== null);
  const hint = touch && copiesSomething ? "Some networks can't take everything from a link, so their buttons copy the rest for you. Tap in your post and choose Paste." : null;

  return (
    <div className={className}>
      <ul className="flex flex-wrap items-center gap-2" aria-label="Share">
        {nativeShare && (
          <li>
            <Tooltip content="Share with another app">
              <button type="button" onClick={share} disabled={!full} aria-label="Share with another app" className={BUTTON}>
                <Icon name="share" className="h-5 w-5" />
              </button>
            </Tooltip>
          </li>
        )}
        <li>
          <Tooltip content="Copy link">
            <button type="button" onClick={copyLink} disabled={!full} aria-label="Copy link" className={BUTTON}>
              <Icon name="link" className="h-5 w-5" />
            </button>
          </Tooltip>
        </li>
        {visible.map((network) => {
          const label = SHARE_NETWORK_LABELS[network];
          if (network === "instagram") {
            return (
              <li key={network}>
                <Tooltip content="Save the picture and copy the text, for Instagram">
                  <button type="button" onClick={instagram} disabled={!full} aria-label="Instagram: save the picture and copy the text" className={BUTTON}>
                    <SocialMark network="instagram" look="dark" className="h-5 w-5 dark:invert" />
                  </button>
                </Tooltip>
              </li>
            );
          }
          return (
            <li key={network}>
              <Tooltip content={carried(network, Boolean(image)) ? `Share on ${label}. ${carried(network, true)}` : `Share on ${label}`}>
                <a
                  href={hrefFor(network)}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`Share on ${label} (opens in a new tab)`}
                  aria-disabled={!full}
                  onClick={(event) => void carry(network, event, hrefFor(network))}
                  className={BUTTON}
                >
                  <SocialMark network={network} look="dark" className="h-5 w-5 dark:invert" />
                </a>
              </Tooltip>
            </li>
          );
        })}
      </ul>
      {hint && <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">{hint}</p>}
      {/* Always in the page so it is announced; given a box only when there is something to say, so it can't be missed under the buttons. */}
      <p
        role="status"
        className={status ? "mt-3 rounded-lg border border-plum-300 bg-plum-50 px-3 py-2 text-sm font-semibold text-plum-900 dark:border-plum-700 dark:bg-plum-950 dark:text-plum-100" : "mt-2 min-h-5 text-sm"}
      >
        {status}
      </p>
    </div>
  );
}
