import type { Metadata } from "next";
import { PUBLIC_BOOKSHELF_DESCRIPTION, PUBLIC_BOOKSHELF_TITLE, publicBookshelfUrl } from "@/lib/public-bookshelf";

/**
 * The head of the public Hedgie Bookshelf (`/public-bookshelf`, answered at `/bookshelf`): indexed, canonical at `/bookshelf`, and a
 * text card (`summary`). It sets `openGraph` without images, so the site's picture does not carry over (Next replaces `openGraph` as a
 * whole): a shared link to it has no picture. The page's `metadata` and the Demo gallery both use this.
 */
export function publicBookshelfMetadata(): Metadata {
  return {
    title: PUBLIC_BOOKSHELF_TITLE,
    description: PUBLIC_BOOKSHELF_DESCRIPTION,
    alternates: { canonical: publicBookshelfUrl() },
    openGraph: { title: PUBLIC_BOOKSHELF_TITLE, description: PUBLIC_BOOKSHELF_DESCRIPTION, type: "website", url: publicBookshelfUrl() },
    twitter: { card: "summary", title: PUBLIC_BOOKSHELF_TITLE, description: PUBLIC_BOOKSHELF_DESCRIPTION },
    robots: { index: true, follow: true },
  };
}
