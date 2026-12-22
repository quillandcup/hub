import { previewToCard } from "@/lib/chat/link-preview-cards";
import type { CardUnfurl } from "@/lib/chat/unfurls";
import type { LinkPreview } from "@/lib/data/chat-link-previews";
import type { ShareView } from "@/lib/link-previews/resolve";
import { gallerySrc } from "./link-preview-images";

/**
 * The card Hub chat draws for a page: what the Hub's own reader made of the tags (`view.read`, `parsePagePreview`) stored as a
 * preview and turned into the card the chat knows (`previewToCard`), the code a message written in the Hub goes through. Null when the
 * reader found nothing to show (no title and no description), which is when chat draws no card. The picture is the gallery's own route
 * (in the app the Hub fetches it and serves it from `/api/chat/unfurl-image`).
 */
export function chatCardFor(view: ShareView, options: { pictureOnly?: boolean } = {}): CardUnfurl | null {
  const preview: LinkPreview = {
    messageId: "msg_gallery",
    fetchedAt: "2026-12-22T15:00:00.000Z",
    url: view.pageUrl,
    position: 0,
    finalUrl: view.pageUrl,
    kind: options.pictureOnly ? "image" : "link",
    status: "ok",
    title: view.read.title,
    description: view.read.description,
    siteName: view.read.siteName,
    imageUrl: view.read.imageUrl,
  };
  const card = previewToCard(preview);
  return card ? { ...card, imageUrl: gallerySrc(card.imageUrl) } : null;
}
