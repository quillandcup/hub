import { createElement } from "react";
import { ImageResponse } from "next/og";
import { NextRequest, NextResponse } from "next/server";
import { galleryPicture, PLACEHOLDER_IMAGES, type PlaceholderName } from "@/lib/gallery/link-preview-images";
import { PennedCardImage, PennedPortraitCardImage } from "@/lib/penned-card-image";
import { PORTRAIT } from "@/lib/penned-card-layout";
import { requireApiPermission } from "@/lib/supabase/api-auth";

/** Staff look at a picture for a few minutes while they pick through the gallery; nothing here is worth keeping longer. */
const CACHE = "private, max-age=300";

const json = (error: string, status: number) => NextResponse.json({ error }, { status, headers: { "Cache-Control": "no-store" } });

/** A plain stand-in for a picture staff or a member would upload, labelled so nobody takes it for one. */
function placeholder(name: PlaceholderName) {
  const { width, height, label } = PLACEHOLDER_IMAGES[name];
  const small = Math.min(width, height) < 700;
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", background: "linear-gradient(135deg, #5b3a6b, #c07a9c)", color: "#fff" }}>
        <div style={{ display: "flex", fontSize: small ? 44 : 72, fontWeight: 700 }}>{label}</div>
        <div style={{ display: "flex", fontSize: small ? 26 : 36, opacity: 0.8, marginTop: 12 }}>{`Sample, ${width} x ${height}`}</div>
      </div>
    ),
    { width, height, headers: { "Cache-Control": CACHE } },
  );
}

/**
 * A picture of the Link previews entries of the Demo gallery (`src/lib/gallery/link-preview-images.ts`): the shared year card drawn by
 * the real card renderer from invented numbers, or a labelled stand-in for an uploaded picture. Staff only (`gallery.read`), like
 * the frame that loads it, and it reads nothing: no database, no member.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ name: string }> }) {
  const auth = await requireApiPermission(request, "gallery.read");
  if (!auth.user) return json("Unauthorized", 401);
  if (auth.forbidden) return json("Forbidden", 403);
  const picture = galleryPicture((await params).name);
  if (!picture) return json("Not found", 404);
  if (picture.kind === "placeholder") return placeholder(picture.name);
  const props = { card: picture.sample.card, books: picture.sample.books, awards: picture.sample.awards };
  if (picture.portrait) return new ImageResponse(createElement(PennedPortraitCardImage, props), { width: PORTRAIT.width, height: PORTRAIT.height, headers: { "Cache-Control": CACHE } });
  return new ImageResponse(createElement(PennedCardImage, props), { width: 1200, height: 630, headers: { "Cache-Control": CACHE } });
}
