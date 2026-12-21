import type { ReactNode } from "react";
import { WRAPPED_CARD_HEDGIE } from "@/lib/wrapped-card-art";
import { BESIDE_WIDTH, cardLayout, rowColumn, tileStyle, type CardLayout } from "@/lib/wrapped-card-layout";
import { titleLines, type ShareBookView } from "@/lib/wrapped-share-books";
import { shareLines, type ShareCard } from "@/lib/wrapped-share";

/**
 * What the shared year-in-review picture shows (`src/app/api/wrapped/card/route.ts` draws it with `next/og`), in the same family as
 * the slides (docs/product/WRAPPED.md, "How the slides look"): a deep berry gradient with soft rose and gold shapes, numbers in gold,
 * the brand and the mascot. Satori, which draws it, takes only flexbox and inline styles (`gap` works), so this is not the app's
 * Tailwind and the colors are the brand palette's hex values (`config/tailwind.ts`: plum, rose, gold, cream).
 * Whole numbers and fixed words, and the public books the member ticked (up to 3: the cover, or a cover-shaped panel with the
 * title when there is none): no name, no other text. Which arrangement follows how many books and numbers there are
 * (`src/lib/wrapped-card-layout.ts`). A card that is not a signed one (`card` null) is the generic picture: the brand and a line,
 * no numbers. Built-in font, no emoji (the default emoji set is fetched from a CDN while drawing), and the mascot is inlined
 * (`wrapped-card-art.ts`), so nothing is fetched.
 */
const GOLD = "#ffd34d";
const CREAM = "#f4ece8";
const BACKGROUND = "linear-gradient(135deg, #3a1628 0%, #613048 55%, #8b3e64 100%)";

type Line = { value: string; label: string };

function Backdrop({ padding, direction = "row", children }: { padding: string; direction?: "row" | "column"; children: ReactNode }) {
  return (
    <div style={{ position: "relative", width: "100%", height: "100%", display: "flex", flexDirection: direction, padding, background: BACKGROUND, color: "#ffffff", overflow: "hidden" }}>
      <div style={{ position: "absolute", top: -170, right: -130, width: 520, height: 520, borderRadius: 260, background: "rgba(213,138,153,0.28)", display: "flex" }} />
      <div style={{ position: "absolute", bottom: -200, left: -140, width: 460, height: 460, borderRadius: 230, background: "rgba(255,211,77,0.12)", display: "flex" }} />
      {children}
    </div>
  );
}

function Heading({ title, size, marginTop }: { title: string; size: number; marginTop: number }) {
  return (
    <div style={{ display: "flex", flexDirection: "column" }}>
      <div style={{ display: "flex", alignItems: "center" }}>
        <div style={{ display: "flex", width: 56, height: 4, borderRadius: 2, background: GOLD, marginRight: 20 }} />
        <div style={{ display: "flex", fontSize: 30, letterSpacing: 6, textTransform: "uppercase", color: GOLD, fontWeight: 700 }}>Quill & Cup</div>
      </div>
      <div style={{ display: "flex", fontSize: size, fontWeight: 700, marginTop, color: CREAM }}>{title}</div>
    </div>
  );
}

function Mascot({ size, border }: { size: number; border: number }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={WRAPPED_CARD_HEDGIE} alt="" width={size} height={size} style={{ width: size, height: size, borderRadius: size / 2, border: `${border}px solid ${GOLD}`, objectFit: "cover" }} />
  );
}

function Tile({ line, style, goldValue }: { line: Line; style: ReturnType<typeof tileStyle>; goldValue?: boolean }) {
  return (
    <div style={{ display: "flex", alignItems: "center", padding: style.padding, borderRadius: 20, background: "rgba(255,255,255,0.13)", border: "2px solid rgba(255,211,77,0.45)" }}>
      <div style={{ display: "flex", fontSize: style.value, fontWeight: 800, lineHeight: 1.1, color: goldValue ? GOLD : "#ffffff", marginRight: 10 }}>{line.value}</div>
      <div style={{ display: "flex", fontSize: style.label, color: CREAM }}>{line.label}</div>
    </div>
  );
}

/** One div per line: Satori puts the lines of a title in a column only when they are the column's own children (not through a component). */
const lineDivs = (lines: string[]) =>
  lines.map((line, i) => (
    <div key={i} style={{ display: "flex", whiteSpace: "nowrap" }}>
      {line}
    </div>
  ));

/** A book's cover with a gold edge and a soft shadow, or, with no cover, a panel of the same shape carrying the title. */
function Cover({ book, layout }: { book: ShareBookView; layout: CardLayout }) {
  const { w, h } = layout.cover;
  const frame = { width: w, height: h, borderRadius: 8, border: "3px solid rgba(255,211,77,0.7)", boxShadow: "0 14px 30px rgba(20,4,12,0.55)" };
  if (book.cover) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={book.cover} alt="" width={w} height={h} style={{ ...frame, objectFit: "cover" }} />;
  }
  const t = layout.panelTitle;
  return (
    <div style={{ ...frame, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: "0 14px", background: "linear-gradient(160deg, #8b3e64 0%, #3a1628 100%)", overflow: "hidden" }}>
      <div style={{ display: "flex", width: Math.round(w * 0.3), height: 4, borderRadius: 2, background: GOLD, marginBottom: 16 }} />
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center", fontSize: t.size, fontWeight: 800, lineHeight: 1.15, color: "#ffffff" }}>
        {lineDivs(titleLines(book.title, t.perLine, t.lines))}
      </div>
      <div style={{ display: "flex", width: Math.round(w * 0.3), height: 4, borderRadius: 2, background: GOLD, marginTop: 16 }} />
    </div>
  );
}

const Label = ({ children }: { children: string }) => (
  <div style={{ display: "flex", fontSize: 22, letterSpacing: 5, textTransform: "uppercase", color: GOLD, fontWeight: 700 }}>{children}</div>
);

/** A title under its cover; none for a book whose panel already carries it. */
function Caption({ book, layout, align }: { book: ShareBookView; layout: CardLayout; align: "center" | "flex-start" }) {
  if (!book.cover) return null;
  const t = layout.title;
  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: align, textAlign: align === "center" ? "center" : "left", fontSize: t.size, fontWeight: 800, lineHeight: 1.12, color: "#ffffff" }}>
      {lineDivs(titleLines(book.title, t.perLine, t.lines))}
    </div>
  );
}

/**
 * `bookViews` are the public books the member ticked, already looked up and made drawable (`shareBooks`,
 * `src/lib/wrapped-share-books.ts`); none is the numbers-only card.
 */
export function WrappedCardImage({ card, books: bookViews = [] }: { card: ShareCard | null; books?: readonly ShareBookView[] }) {
  const lines: Line[] = card ? shareLines(card) : [];
  const books = card ? bookViews.slice(0, 3) : [];
  const layout = cardLayout(books.length, lines.length);
  if (layout.kind === "numbers") return <NumbersCard card={card} lines={lines} />;
  const title = `My ${card!.year}`;

  if (layout.kind === "book" || layout.kind === "book-only") {
    const book = books[0];
    const { w } = layout.cover;
    const only = layout.kind === "book-only";
    const [hero, ...tiles] = lines;
    const ts = tileStyle(tiles.length, "book");
    const art = (
      <div style={{ display: "flex", position: "relative" }}>
        <Cover book={book} layout={layout} />
        <div style={{ position: "absolute", top: -34, right: -34, display: "flex" }}>
          <Mascot size={88} border={5} />
        </div>
      </div>
    );
    if (only) {
      // No cover: the panel already carries the title, so the cover alone is centred with its label.
      return (
        <Backdrop padding="48px 64px" direction="column">
          <Heading title={title} size={44} marginTop={8} />
          <div style={{ display: "flex", flex: 1, alignItems: "center", justifyContent: "center" }}>
            <div style={{ display: "flex", marginRight: book.cover ? 64 : 0 }}>{art}</div>
            {book.cover ? (
              <div style={{ display: "flex", flexDirection: "column", width: BESIDE_WIDTH }}>
                <Label>My book</Label>
                <div style={{ display: "flex", flexDirection: "column", marginTop: 12, fontSize: layout.title.size, fontWeight: 800, lineHeight: 1.1, color: "#ffffff" }}>
                  {lineDivs(titleLines(book.title, layout.title.perLine, layout.title.lines))}
                </div>
              </div>
            ) : (
              <div style={{ display: "flex", marginLeft: 40 }}>
                <Label>My book</Label>
              </div>
            )}
          </div>
        </Backdrop>
      );
    }
    return (
      <Backdrop padding="48px 64px">
        <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", flex: 1 }}>
          <Heading title={title} size={44} marginTop={8} />
          <div style={{ display: "flex", flexDirection: "column" }}>
            <div style={{ display: "flex", fontSize: tiles.length === 0 ? 160 : 120, fontWeight: 800, lineHeight: 1, color: GOLD }}>{hero.value}</div>
            <div style={{ display: "flex", fontSize: 36, fontWeight: 700, color: CREAM, marginTop: 6 }}>{hero.label}</div>
          </div>
          {tiles.length > 0 ? (
            <div style={{ display: "flex", flexWrap: "wrap", gap: ts.gap, width: 640 }}>
              {tiles.map((line) => (
                <Tile key={line.label} line={line} style={ts} />
              ))}
            </div>
          ) : (
            <div style={{ display: "flex" }} />
          )}
        </div>
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", width: w + 110, marginLeft: 24 }}>
          {art}
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", marginTop: 20, width: w + 110 }}>
            <Label>My book</Label>
            <div style={{ display: "flex", marginTop: 8 }}>
              <Caption book={book} layout={layout} align="center" />
            </div>
          </div>
        </div>
      </Backdrop>
    );
  }

  // Two or three books: the covers in a row, the numbers stacked beside them (or nothing, and the row is centred).
  const ts = tileStyle(lines.length, "row");
  const column = layout.cover.w + 40;
  return (
    <Backdrop padding="44px 64px">
      <div style={{ position: "absolute", top: 28, right: 40, display: "flex" }}>
        <Mascot size={72} border={4} />
      </div>
      {layout.kind === "row" ? (
        <div style={{ display: "flex", flexDirection: "column", width: 340, marginRight: 30 }}>
          <Heading title={title} size={44} marginTop={8} />
          <div style={{ display: "flex", flexDirection: "column", gap: ts.gap, marginTop: 22, alignItems: "flex-start" }}>
            {lines.map((line, i) => (
              <Tile key={line.label} line={line} style={ts} goldValue={i === 0} />
            ))}
          </div>
        </div>
      ) : null}
      <div style={{ display: "flex", flexDirection: "column", flex: 1, alignItems: layout.kind === "row" ? "center" : "stretch" }}>
        {layout.kind === "row-only" ? <Heading title={title} size={44} marginTop={8} /> : null}
        <div style={{ display: "flex", flexDirection: "column", flex: 1, justifyContent: "center", alignItems: "center" }}>
          <Label>My books</Label>
          <div style={{ display: "flex", marginTop: 16 }}>
            {books.map((book, i) => (
              <div key={i} style={{ display: "flex", flexDirection: "column", alignItems: "center", width: column }}>
                <Cover book={book} layout={layout} />
                <div style={{ display: "flex", marginTop: 14 }}>
                  <Caption book={book} layout={layout} align="center" />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </Backdrop>
  );
}

/** No books: the first number big on the left (a signed card) and the mascot on the right; the generic card has the brand and a line. */
function NumbersCard({ card, lines }: { card: ShareCard | null; lines: Line[] }) {
  const [hero, ...tiles] = lines;
  // The more numbers, the smaller each, so six still fit.
  const crowded = tiles.length > 2;
  const ts = tileStyle(tiles.length, "numbers");
  return (
    <Backdrop padding="56px 64px">
      <div style={{ position: "absolute", top: 70, left: 640, width: 16, height: 16, borderRadius: 8, background: GOLD, display: "flex" }} />
      <div style={{ position: "absolute", top: 150, left: 700, width: 9, height: 9, borderRadius: 5, background: GOLD, display: "flex" }} />
      <div style={{ position: "absolute", bottom: 90, right: 70, width: 12, height: 12, borderRadius: 6, background: GOLD, display: "flex" }} />

      <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", flex: 1 }}>
        <Heading title={card ? `My ${card.year}` : "A year of writing"} size={56} marginTop={18} />

        {hero ? (
          <div style={{ display: "flex", flexDirection: "column" }}>
            <div style={{ display: "flex", fontSize: crowded ? 150 : 200, fontWeight: 800, lineHeight: 1, color: GOLD }}>{hero.value}</div>
            <div style={{ display: "flex", fontSize: crowded ? 38 : 46, fontWeight: 700, color: CREAM, marginTop: 4 }}>{hero.label}</div>
          </div>
        ) : (
          <div style={{ display: "flex", fontSize: 104, fontWeight: 800, lineHeight: 1.05, color: GOLD }}>Writing together</div>
        )}

        {tiles.length > 0 && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: ts.gap, marginTop: 14 }}>
            {tiles.map((line) => (
              <div key={line.label} style={{ display: "flex", flexDirection: "column", padding: ts.padding, borderRadius: 20, background: "rgba(255,255,255,0.13)", border: "2px solid rgba(255,211,77,0.45)" }}>
                <div style={{ display: "flex", fontSize: ts.value, fontWeight: 800, lineHeight: 1.1 }}>{line.value}</div>
                <div style={{ display: "flex", fontSize: ts.label, color: CREAM }}>{line.label}</div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", width: 330, marginLeft: 24 }}>
        <Mascot size={290} border={8} />
        <div style={{ display: "flex", fontSize: 26, color: CREAM, marginTop: 26, textAlign: "center" }}>Writing together, one prickle at a time</div>
      </div>
    </Backdrop>
  );
}

/** The size of the square picture Instagram takes (`?shape=square`): the wide card, whole, between two bands of the card's own background. */
export const SQUARE_SIZE = 1200;

/**
 * The same card for Instagram, which shows a post as a square first and crops a wide picture to its middle. The wide card is drawn
 * unchanged at full width, centered, with the brand's gradient above and below it, so the square crop loses nothing.
 */
export function WrappedSquareCardImage({ card, books }: { card: ShareCard | null; books?: readonly ShareBookView[] }) {
  return (
    <div style={{ position: "relative", width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "center", background: BACKGROUND }}>
      <div style={{ position: "absolute", top: 120, left: 90, width: 18, height: 18, borderRadius: 9, background: GOLD, display: "flex" }} />
      <div style={{ position: "absolute", top: 210, right: 150, width: 10, height: 10, borderRadius: 5, background: GOLD, display: "flex" }} />
      <div style={{ position: "absolute", bottom: 130, left: 170, width: 12, height: 12, borderRadius: 6, background: GOLD, display: "flex" }} />
      <div style={{ position: "absolute", bottom: 200, right: 90, width: 16, height: 16, borderRadius: 8, background: GOLD, display: "flex" }} />
      <div style={{ display: "flex", width: SQUARE_SIZE, height: 630, borderTop: "3px solid rgba(255,211,77,0.55)", borderBottom: "3px solid rgba(255,211,77,0.55)" }}>
        <WrappedCardImage card={card} books={books} />
      </div>
    </div>
  );
}
