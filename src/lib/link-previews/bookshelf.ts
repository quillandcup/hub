import type { Metadata } from "next";
import { siteShareImage } from "@/lib/link-previews/site";
import { PUBLIC_BOOKSHELF_DESCRIPTION, PUBLIC_BOOKSHELF_TITLE, publicBookshelfUrl } from "@/lib/public-bookshelf";

/**
 * The head of the public Hedgie Bookshelf (`/public-bookshelf`, answered at `/bookshelf`): indexed, canonical at `/bookshelf`, and a
 * large card. It sets its own `openGraph`, which Next replaces as a whole, so the site's picture does not carry over by itself: it is
 * named again here (`siteShareImage`, with its size and description). The page's `metadata` and the Demo gallery both use this.
 */
export function publicBookshelfMetadata(): Metadata {
  return {
    title: PUBLIC_BOOKSHELF_TITLE,
    description: PUBLIC_BOOKSHELF_DESCRIPTION,
    alternates: { canonical: publicBookshelfUrl() },
    openGraph: { title: PUBLIC_BOOKSHELF_TITLE, description: PUBLIC_BOOKSHELF_DESCRIPTION, type: "website", url: publicBookshelfUrl(), images: [siteShareImage()] },
    twitter: { card: "summary_large_image", title: PUBLIC_BOOKSHELF_TITLE, description: PUBLIC_BOOKSHELF_DESCRIPTION },
    robots: { index: true, follow: true },
  };
}
