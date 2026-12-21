import type { Metadata } from "next";
import { requirePermission } from "@/lib/admin-auth";
import { GALLERY_ENTRIES } from "@/lib/gallery/registry";
import { initialViewState } from "@/lib/gallery/view-state";
import GalleryViewer from "./GalleryViewer";

export const metadata: Metadata = { title: "Demo gallery" };

/**
 * Staff look at screens drawn from invented data, in every variation, without running anything. The component is the real one,
 * fed a committed fixture (`src/content/gallery/`) that the real pipeline produced; the page only chooses and frames it. It is a
 * workspace, not a page: it fills the area under the staff header with no padding or heading of its own (the viewer's toolbar has
 * the title), so the preview gets the room. docs/product/DEMO_AND_HELP.md, "The Demo gallery".
 */
export default async function GalleryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requirePermission("gallery.read");
  return (
    <div className="h-full min-h-0">
      <GalleryViewer entries={GALLERY_ENTRIES} initial={initialViewState(await searchParams)} />
    </div>
  );
}
