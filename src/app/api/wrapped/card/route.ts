import { createElement } from "react";
import { ImageResponse } from "next/og";
import { NextRequest } from "next/server";
import { SQUARE_SIZE, WrappedCardImage, WrappedSquareCardImage } from "@/lib/wrapped-card-image";
import { SHARE_TOKEN_PARAM } from "@/lib/wrapped-share";
import { shareBooks, type ShareBookView } from "@/lib/wrapped-share-books";
import { verifyShareToken } from "@/lib/wrapped-share-token";

/** A card of numbers only is a function of its address; one with books also depends on whether they are public and on their covers. */
const NUMBERS_CACHE = "public, max-age=86400, s-maxage=86400";
const BOOKS_CACHE = "public, max-age=3600, s-maxage=3600";

/**
 * The picture of a shared year-in-review card (docs/product/WRAPPED.md, "Sharing"), for anyone who holds the address: no sign-in.
 * It is drawn from the signed token in the address (`verifyShareToken`), so it can show only numbers and book ids the Hub issued, which
 * are only what the member ticked: the token holds book ids, and when the picture is asked for the titles and covers are looked up, only for
 * books that are public on the Bookshelf (`shareBooks`). A book that is not public, or a lookup that fails, leaves the book out; a
 * cover that cannot be loaded leaves the title alone. A missing, old or tampered token is the generic card, never an error: a link
 * pasted somewhere still gets a picture. Next's built-in font and no emoji, so nothing is fetched while drawing. Numbers alone may be
 * kept for a day by browsers and the CDN; a card with books for an hour, so a book made private or a changed cover is gone within it.
 */
export async function GET(request: NextRequest) {
  const card = verifyShareToken(request.nextUrl.searchParams.get(SHARE_TOKEN_PARAM));
  const wanted = (card?.bookIds?.length ?? 0) > 0;
  let books: ShareBookView[] = [];
  if (wanted) {
    try {
      books = await shareBooks(card);
    } catch (error) {
      // Whatever goes wrong with the books, the picture is still drawn, with the numbers.
      console.error("Couldn't look up the books on a shared card:", error instanceof Error ? error.message : error);
    }
  }
  // A card of books alone whose books are no longer public has nothing left to show: it is the generic one.
  const shown = card && Object.keys(card.stats).length === 0 && books.length === 0 ? null : card;
  // `?shape=square` is the same card on a square, for Instagram (which crops a wide picture); it is not part of the signed token.
  const square = request.nextUrl.searchParams.get("shape") === "square";
  return new ImageResponse(createElement(square ? WrappedSquareCardImage : WrappedCardImage, { card: shown, books }), {
    width: 1200,
    height: square ? SQUARE_SIZE : 630,
    headers: { "Cache-Control": wanted ? BOOKS_CACHE : NUMBERS_CACHE },
  });
}
