import { createElement } from "react";
import { ImageResponse } from "next/og";
import { NextRequest } from "next/server";
import { WrappedCardImage } from "@/lib/wrapped-card-image";
import { parseShareQuery } from "@/lib/wrapped-share";

/**
 * The picture of a shared year-in-review card (docs/product/WRAPPED.md, "Sharing"), for anyone who holds the address: no sign-in, and
 * nothing looked up. It is drawn from the whole numbers in the address alone (`parseShareQuery` refuses anything else), so it can
 * show nothing but what the member ticked. Next's built-in font and no emoji, so nothing is fetched while drawing.
 */
export async function GET(request: NextRequest) {
  const card = parseShareQuery(request.nextUrl.searchParams);
  if (!card) return new Response("Not found", { status: 404 });
  return new ImageResponse(createElement(WrappedCardImage, { card }), {
    width: 1200,
    height: 630,
    headers: { "Cache-Control": "public, max-age=86400, s-maxage=86400" },
  });
}
