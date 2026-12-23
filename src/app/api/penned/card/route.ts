import { createElement } from "react";
import { ImageResponse } from "next/og";
import { NextRequest } from "next/server";
import { PennedCardImage, PennedPortraitCardImage } from "@/lib/penned-card-image";
import { PORTRAIT } from "@/lib/penned-card-layout";
import { SHARE_TOKEN_PARAM, type ShareAwardView } from "@/lib/penned-share";
import { shareAwards } from "@/lib/penned-share-awards";
import { shareBooks, type ShareBookView } from "@/lib/penned-share-books";
import { verifyShareToken } from "@/lib/penned-share-token";

/** A card of numbers only is a function of its address; one with books or awards also depends on whether they are public (and, for books, on their covers). */
const NUMBERS_CACHE = "public, max-age=86400, s-maxage=86400";
const LOOKUP_CACHE = "public, max-age=3600, s-maxage=3600";

/**
 * The picture of a shared year-in-review card (docs/product/PENNED.md, "Sharing"), for anyone who holds the address: no sign-in.
 * It is drawn from the signed token in the address (`verifyShareToken`), so it can show only numbers and book ids the Hub issued, which
 * are only what the member ticked: the token holds book ids, and when the picture is asked for the titles and covers are looked up, only for
 * books that are public on the Bookshelf (`shareBooks`). A book that is not public, or a lookup that fails, leaves the book out; a
 * cover that cannot be loaded leaves the title alone. Awards work the same way: the token holds award ids, and the names are looked up
 * when the picture is drawn, only for awards that are public and not deleted then (`shareAwards`); one made private since is gone. A missing, old or tampered token is the generic card, never an error: a link
 * pasted somewhere still gets a picture. Next's built-in font and no emoji, so nothing is fetched while drawing. Numbers alone may be
 * kept for a day by browsers and the CDN; a card with books or awards for an hour, so a book or an award made private or a changed cover is gone within it.
 */
export async function GET(request: NextRequest) {
  const card = verifyShareToken(request.nextUrl.searchParams.get(SHARE_TOKEN_PARAM));
  const wanted = (card?.bookIds?.length ?? 0) > 0 || (card?.awardIds?.length ?? 0) > 0;
  let books: ShareBookView[] = [];
  if (wanted) {
    try {
      books = await shareBooks(card);
    } catch (error) {
      // Whatever goes wrong with the books, the picture is still drawn, with the numbers.
      console.error("Couldn't look up the books on a shared card:", error instanceof Error ? error.message : error);
    }
  }
  let awards: ShareAwardView[] = [];
  if ((card?.awardIds?.length ?? 0) > 0) {
    try {
      awards = await shareAwards(card);
    } catch (error) {
      // Likewise: no awards, and the picture is still drawn.
      console.error("Couldn't look up the awards on a shared card:", error instanceof Error ? error.message : error);
    }
  }
  // A card of books and awards alone whose books and awards are no longer public has nothing left to show: it is the generic one.
  const shown = card && Object.keys(card.stats).length === 0 && books.length === 0 && awards.length === 0 ? null : card;
  // `?shape=portrait` is a vertical 3:4 card made for Instagram's grid and composer, not the wide card cropped; it is not part of the signed token.
  const portrait = request.nextUrl.searchParams.get("shape") === "portrait";
  return new ImageResponse(createElement(portrait ? PennedPortraitCardImage : PennedCardImage, { card: shown, books, awards }), {
    width: PORTRAIT.width,
    height: portrait ? PORTRAIT.height : 630,
    headers: { "Cache-Control": wanted ? LOOKUP_CACHE : NUMBERS_CACHE },
  });
}
