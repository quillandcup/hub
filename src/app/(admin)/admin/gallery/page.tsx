import type { Metadata } from "next";
import { requirePermission } from "@/lib/admin-auth";
import { GALLERY_ENTRIES } from "@/lib/gallery/registry";
import { initialViewState } from "@/lib/gallery/view-state";
import GalleryViewer from "./GalleryViewer";

export const metadata: Metadata = { title: "Demo gallery" };

/**
 * Staff look at screens drawn from invented data, in every variation, without running anything. The component is the real one,
 * fed a committed fixture (`src/content/gallery/`) that the real pipeline produced; the page only chooses and frames it.
 * docs/product/DEMO_AND_HELP.md, "The Demo gallery".
 */
export default async function GalleryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requirePermission("gallery.read");
  return (
    <div className="container mx-auto px-6 py-8">
      <h1 className="mb-1 text-2xl font-bold">Demo gallery</h1>
      <p className="mb-6 text-sm text-slate-600 dark:text-slate-300">
        What members see, in each state, colour scheme and device size. Everything here is invented data; nothing is read from the community.
      </p>
      <GalleryViewer entries={GALLERY_ENTRIES} initial={initialViewState(await searchParams)} />
    </div>
  );
}
