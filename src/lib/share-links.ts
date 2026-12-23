/**
 * Where each network takes a share. Pure, so the addresses are tested without a browser. Used by `src/components/ShareButtons.tsx`
 * (docs/architecture/SHARING.md). Instagram is not here on purpose: it has no web address that takes a link or a text, so the
 * component saves the picture and copies the text instead.
 */
export const SHARE_NETWORKS = ["facebook", "x", "linkedin", "bluesky", "threads"] as const;
export type ShareNetwork = (typeof SHARE_NETWORKS)[number];

export const SHARE_NETWORK_LABELS: Record<ShareNetwork | "instagram", string> = {
  facebook: "Facebook",
  x: "X",
  linkedin: "LinkedIn",
  bluesky: "Bluesky",
  threads: "Threads",
  instagram: "Instagram",
};

/** The text and the link as one post, for the networks that take a single text box. */
export function shareMessage(text: string, url: string): string {
  const trimmed = text.trim();
  return trimmed ? `${trimmed} ${url}` : url;
}

/** The address that opens a network's own share screen with the link (and the text, where the network takes one) filled in. */
export function shareIntentUrl(network: ShareNetwork, { url, text }: { url: string; text: string }): string {
  const q = encodeURIComponent;
  switch (network) {
    case "facebook":
      return `https://www.facebook.com/sharer/sharer.php?u=${q(url)}`;
    case "x":
      return `https://x.com/intent/post?text=${q(text.trim())}&url=${q(url)}`;
    case "linkedin":
      return `https://www.linkedin.com/sharing/share-offsite/?url=${q(url)}`;
    case "bluesky":
      return `https://bsky.app/intent/compose?text=${q(shareMessage(text, url))}`;
    case "threads":
      return `https://www.threads.com/intent/post?text=${q(shareMessage(text, url))}`;
  }
}

/**
 * LinkedIn's own post box with the text already in it. Not a documented address (the documented one, `share-offsite`, takes only a
 * link), but the one LinkedIn's own share buttons have long used; used only when a picture goes along, because a link in the box
 * would be shown as a small thumbnail where a pasted picture shows large.
 */
export function linkedinComposeUrl(text: string): string {
  return `https://www.linkedin.com/feed/?shareActive=true&text=${encodeURIComponent(text.trim())}`;
}

/** X's post box with the text in it and no link, for a post that carries its picture by being pasted in. */
export function xComposeUrl(text: string): string {
  return `https://x.com/intent/post?text=${encodeURIComponent(text.trim())}`;
}

/** A path ("/penned") becomes a full address on the given origin; an absolute address is kept. Only http and https are shared. */
export function absoluteShareUrl(url: string, origin: string): string | null {
  try {
    const full = new URL(url, origin);
    return full.protocol === "https:" || full.protocol === "http:" ? full.toString() : null;
  } catch {
    return null;
  }
}
