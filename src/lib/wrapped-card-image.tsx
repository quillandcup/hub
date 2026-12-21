import { WRAPPED_CARD_HEDGIE } from "@/lib/wrapped-card-art";
import { titleLines, type ShareBookView } from "@/lib/wrapped-share-books";
import { shareLines, type ShareCard } from "@/lib/wrapped-share";

/**
 * What the shared year-in-review picture shows (`src/app/api/wrapped/card/route.ts` draws it with `next/og`), in the same family as
 * the slides (docs/product/WRAPPED.md, "How the slides look"): a deep berry gradient with soft rose and gold shapes, the first number
 * big in gold, the others as tiles, the brand and the mascot. Satori, which draws it, takes only flexbox and inline styles, so this
 * is not the app's Tailwind and the colors are the brand palette's hex values (`config/tailwind.ts`: plum, rose, gold, cream).
 * Whole numbers and fixed words, and the titles of the member's public books when they ticked any (up to 3, in the display style):
 * no name, no other text. A card that is not a signed one (`card` null) is the generic picture: the
 * brand and a line, no numbers. Built-in font, no emoji (the default emoji set is fetched from a CDN while drawing), and the mascot
 * is inlined (`wrapped-card-art.ts`), so nothing is fetched.
 */
const GOLD = "#ffd34d";
const CREAM = "#f4ece8";

/** Titles under "My books": the size and the width in characters of a line follow how many there are, so three of two lines each still fit. */
const BOOK_STYLE = { 1: { size: 40, perLine: 34 }, 2: { size: 36, perLine: 38 }, 3: { size: 32, perLine: 42 } } as const;

/**
 * `bookViews` are the public books the member ticked, already looked up and made drawable (`shareBooks`,
 * `src/lib/wrapped-share-books.ts`); none is the numbers-only card. Each title is cut to two lines. When any book has a cover the
 * picture is the covers layout (`CoversCard`); otherwise the titles are listed under the numbers, about 40 characters a line.
 */
export function WrappedCardImage({ card, books: bookViews = [] }: { card: ShareCard | null; books?: readonly ShareBookView[] }) {
  const lines = card ? shareLines(card) : [];
  const [hero, ...tiles] = lines;
  const picked = card ? bookViews.slice(0, 3) : [];
  if (card && picked.some((b) => b.cover)) return <CoversCard card={card} books={picked} tiles={lines} />;
  const books = picked.map((b) => b.title);
  const withBooks = books.length > 0;
  const bookStyle = BOOK_STYLE[Math.max(1, books.length) as 1 | 2 | 3];
  // The more numbers (or the books beside them), the smaller each, so six still fit.
  const crowded = tiles.length > 2 || (withBooks && tiles.length > 0);
  return (
    <div
      style={{
        position: "relative",
        width: "100%",
        height: "100%",
        display: "flex",
        padding: "56px 64px",
        background: "linear-gradient(135deg, #3a1628 0%, #613048 55%, #8b3e64 100%)",
        color: "#ffffff",
        overflow: "hidden",
      }}
    >
      <div style={{ position: "absolute", top: -170, right: -130, width: 520, height: 520, borderRadius: 260, background: "rgba(213,138,153,0.28)", display: "flex" }} />
      <div style={{ position: "absolute", bottom: -200, left: -140, width: 460, height: 460, borderRadius: 230, background: "rgba(255,211,77,0.12)", display: "flex" }} />
      <div style={{ position: "absolute", top: 70, left: 640, width: 16, height: 16, borderRadius: 8, background: GOLD, display: "flex" }} />
      <div style={{ position: "absolute", top: 150, left: 700, width: 9, height: 9, borderRadius: 5, background: GOLD, display: "flex" }} />
      <div style={{ position: "absolute", bottom: 90, right: 70, width: 12, height: 12, borderRadius: 6, background: GOLD, display: "flex" }} />

      <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", flex: 1 }}>
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ display: "flex", alignItems: "center" }}>
            <div style={{ display: "flex", width: 56, height: 4, borderRadius: 2, background: GOLD, marginRight: 20 }} />
            <div style={{ display: "flex", fontSize: 30, letterSpacing: 6, textTransform: "uppercase", color: GOLD, fontWeight: 700 }}>Quill & Cup</div>
          </div>
          <div style={{ display: "flex", fontSize: withBooks ? 44 : 56, fontWeight: 700, marginTop: withBooks ? 10 : 18, color: CREAM }}>{card ? `My ${card.year}` : "A year of writing"}</div>
        </div>

        {hero ? (
          <div style={{ display: "flex", flexDirection: "column" }}>
            <div style={{ display: "flex", fontSize: withBooks ? 96 : crowded ? 150 : 200, fontWeight: 800, lineHeight: 1, color: GOLD }}>{hero.value}</div>
            <div style={{ display: "flex", fontSize: withBooks ? 32 : crowded ? 38 : 46, fontWeight: 700, color: CREAM, marginTop: 4 }}>{hero.label}</div>
          </div>
        ) : withBooks ? null : (
          <div style={{ display: "flex", fontSize: 104, fontWeight: 800, lineHeight: 1.05, color: GOLD }}>Writing together</div>
        )}

        {tiles.length > 0 && (
          <div style={{ display: "flex", flexWrap: "wrap", marginTop: withBooks ? 0 : 14 }}>
            {tiles.map((line) => (
              <div
                key={line.label}
                style={{ display: "flex", flexDirection: "column", padding: withBooks ? "6px 18px" : crowded ? "10px 22px" : "14px 30px", marginRight: 14, marginTop: 6, borderRadius: 20, background: "rgba(255,255,255,0.13)", border: "2px solid rgba(255,211,77,0.45)" }}
              >
                <div style={{ display: "flex", fontSize: withBooks ? 32 : crowded ? 40 : 54, fontWeight: 800, lineHeight: 1.1 }}>{line.value}</div>
                <div style={{ display: "flex", fontSize: withBooks ? 20 : crowded ? 22 : 26, color: CREAM }}>{line.label}</div>
              </div>
            ))}
          </div>
        )}

        {withBooks && (
          <div style={{ display: "flex", flexDirection: "column", marginTop: hero ? 10 : 0 }}>
            <div style={{ display: "flex", fontSize: 24, letterSpacing: 5, textTransform: "uppercase", color: GOLD, fontWeight: 700 }}>{books.length === 1 ? "My book" : "My books"}</div>
            {books.map((title, i) => (
              <div key={i} style={{ display: "flex", flexDirection: "column", marginTop: 8, fontSize: bookStyle.size, fontWeight: 800, lineHeight: 1.1, color: "#ffffff" }}>
                {titleLines(title, bookStyle.perLine, 2).map((line, j) => (
                  <div key={j} style={{ display: "flex" }}>
                    {line}
                  </div>
                ))}
              </div>
            ))}
          </div>
        )}
      </div>

      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", width: withBooks ? 220 : 330, marginLeft: 24 }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={WRAPPED_CARD_HEDGIE}
          alt=""
          width={withBooks ? 190 : 290}
          height={withBooks ? 190 : 290}
          style={{ width: withBooks ? 190 : 290, height: withBooks ? 190 : 290, borderRadius: withBooks ? 95 : 145, border: "8px solid #ffd34d", objectFit: "cover" }}
        />
        <div style={{ display: "flex", fontSize: withBooks ? 20 : 26, color: CREAM, marginTop: withBooks ? 18 : 26, textAlign: "center" }}>Writing together, one prickle at a time</div>
      </div>
    </div>
  );
}

/** Per number of books: how big the cover is (2:3), the title's size and width in characters, and whether the title sits beside the cover. */
const COVER_STYLE = {
  1: { w: 210, h: 315, size: 44, perLine: 34, beside: true },
  2: { w: 190, h: 285, size: 30, perLine: 30, beside: false },
  3: { w: 200, h: 300, size: 26, perLine: 22, beside: false },
} as const;

function Placeholder({ w, h }: { w: number; h: number }) {
  return (
    <div style={{ display: "flex", width: w, height: h, borderRadius: 8, background: "linear-gradient(160deg, #8b3e64 0%, #3a1628 100%)", border: "3px solid rgba(255,211,77,0.55)", alignItems: "center", justifyContent: "center" }}>
      <div style={{ display: "flex", width: w * 0.4, height: 4, background: GOLD }} />
    </div>
  );
}

/**
 * The card when at least one book has a cover: covers at book proportions side by side with their titles, the numbers as one quiet row
 * of tiles above them. The mascot column gives way to a small round mascot beside the heading, so three covers fit the 1200 by 630.
 * A book with no cover shows a plain placeholder in the same place.
 */
function CoversCard({ card, books, tiles }: { card: ShareCard; books: readonly ShareBookView[]; tiles: { value: string; label: string }[] }) {
  // With more than four numbers they take a second row, and the covers give that height back.
  const base = COVER_STYLE[books.length as 1 | 2 | 3];
  const h = tiles.length > 4 ? base.h - 65 : books.length === 3 ? 262 : base.h;
  const style = { ...base, h, w: Math.round((h * 2) / 3) };
  return (
    <div
      style={{
        position: "relative",
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        padding: "44px 64px",
        background: "linear-gradient(135deg, #3a1628 0%, #613048 55%, #8b3e64 100%)",
        color: "#ffffff",
        overflow: "hidden",
      }}
    >
      <div style={{ position: "absolute", top: -170, right: -130, width: 520, height: 520, borderRadius: 260, background: "rgba(213,138,153,0.28)", display: "flex" }} />
      <div style={{ position: "absolute", bottom: -200, left: -140, width: 460, height: 460, borderRadius: 230, background: "rgba(255,211,77,0.12)", display: "flex" }} />
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ display: "flex", alignItems: "center" }}>
            <div style={{ display: "flex", width: 56, height: 4, borderRadius: 2, background: GOLD, marginRight: 20 }} />
            <div style={{ display: "flex", fontSize: 28, letterSpacing: 6, textTransform: "uppercase", color: GOLD, fontWeight: 700 }}>Quill & Cup</div>
          </div>
          <div style={{ display: "flex", fontSize: 44, fontWeight: 700, marginTop: 8, color: CREAM }}>{`My ${card.year}`}</div>
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={WRAPPED_CARD_HEDGIE} alt="" width={96} height={96} style={{ width: 96, height: 96, borderRadius: 48, border: "5px solid #ffd34d", objectFit: "cover" }} />
      </div>
      {tiles.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", marginTop: 10 }}>
          {tiles.map((line) => (
            <div key={line.label} style={{ display: "flex", alignItems: "center", padding: "4px 18px", marginRight: 12, borderRadius: 18, background: "rgba(255,255,255,0.13)", border: "2px solid rgba(255,211,77,0.45)" }}>
              <div style={{ display: "flex", fontSize: 32, fontWeight: 800, color: GOLD, marginRight: 10 }}>{line.value}</div>
              <div style={{ display: "flex", fontSize: 22, color: CREAM }}>{line.label}</div>
            </div>
          ))}
        </div>
      )}

      <div style={{ display: "flex", flex: 1, alignItems: style.beside ? "center" : "flex-start", justifyContent: style.beside ? "flex-start" : "space-between", marginTop: 20 }}>
        {books.map((book, i) => (
          <div key={i} style={{ display: "flex", flexDirection: style.beside ? "row" : "column", alignItems: style.beside ? "center" : "flex-start", width: style.beside ? "100%" : books.length === 2 ? 480 : 330 }}>
            {book.cover ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={book.cover} alt="" width={style.w} height={style.h} style={{ width: style.w, height: style.h, borderRadius: 8, border: "3px solid rgba(255,211,77,0.55)", objectFit: "cover" }} />
            ) : (
              <Placeholder w={style.w} h={style.h} />
            )}
            <div style={{ display: "flex", flexDirection: "column", marginTop: style.beside ? 0 : 12, marginLeft: style.beside ? 36 : 0, fontSize: style.size, fontWeight: 800, lineHeight: 1.12, color: "#ffffff" }}>
              <div style={{ display: "flex", fontSize: 20, letterSpacing: 4, textTransform: "uppercase", color: GOLD, marginBottom: 4 }}>{books.length === 1 ? "My book" : `Book ${i + 1}`}</div>
              {titleLines(book.title, style.perLine, 2).map((line, j) => (
                <div key={j} style={{ display: "flex" }}>
                  {line}
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
