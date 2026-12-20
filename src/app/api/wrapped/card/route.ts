import { createElement } from "react";
import { ImageResponse } from "next/og";
import { NextRequest } from "next/server";
import { WrappedCardImage } from "@/lib/wrapped-card-image";
import { SHARE_TOKEN_PARAM } from "@/lib/wrapped-share";
import { verifyShareToken } from "@/lib/wrapped-share-token";

/**
 * The picture of a shared year-in-review card (docs/product/WRAPPED.md, "Sharing"), for anyone who holds the address: no sign-in, and
 * nothing looked up. It is drawn from the signed token in the address alone (`verifyShareToken`), so it can show only numbers the Hub
 * issued, which are only what the member ticked. A missing, old or tampered token is the generic card, never an error: a link pasted
 * somewhere still gets a picture. Next's built-in font and no emoji, so nothing is fetched while drawing. A card is a pure function of
 * its address, so browsers and the CDN may keep it for a day.
 */
export async function GET(request: NextRequest) {
  const card = verifyShareToken(request.nextUrl.searchParams.get(SHARE_TOKEN_PARAM));
  return new ImageResponse(createElement(WrappedCardImage, { card }), {
    width: 1200,
    height: 630,
    headers: { "Cache-Control": "public, max-age=86400, s-maxage=86400" },
  });
}
