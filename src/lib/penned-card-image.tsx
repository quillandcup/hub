import type { ReactNode } from "react";
import { PENNED_CARD_HEDGIE } from "@/lib/penned-card-art";
import { AWARD_BAND, BESIDE_WIDTH, CARD_MAX_AWARDS, PORTRAIT, PORTRAIT_CONTENT, SIDE_CAPTION_EXTRA, awardBandStyle, awardStackStyle, cardLayout, packTiles, portraitAwardBand, portraitAwardStack, portraitLayout, rowColumn, tileStyle, type CardLayout } from "@/lib/penned-card-layout";
import { fitTitle, type ShareBookView } from "@/lib/penned-share-books";
import { shareLines, type ShareAwardView, type ShareCard } from "@/lib/penned-share";
import { awardText } from "@/lib/penned-card-awards";
import { CARD_BACKGROUND, CARD_BAND_FILL, CARD_CREAM, CARD_GOLD, CARD_GOLD_GLOW, CARD_PANEL_STOPS, CARD_ROSE_GLOW, CARD_TILE_FILL, CARD_WHITE, cardRgba } from "@/lib/penned-card-colors";

/**
 * What the shared year-in-review picture shows (`src/app/api/penned/card/route.ts` draws it with `next/og`), in the same family as
 * the slides (docs/product/PENNED.md, "How the slides look"): a deep berry gradient with soft rose and gold shapes, numbers in gold,
 * the brand and the mascot. Satori, which draws it, takes only flexbox and inline styles (`gap` works), so this is not the app's
 * Tailwind and the colors are the brand palette's hex values (`config/tailwind.ts`: plum, rose, gold, cream).
 * Whole numbers and fixed words, the public books the member ticked (up to 3: the cover, or a cover-shaped panel with the
 * title when there is none) and the names of their public awards of the year (up to 3, a gold medal drawn with plain shapes beside
 * each, in a band along the foot of the card, or stacked large when awards are all there is): no name, no other text. Which arrangement follows how many books and numbers there are
 * (`src/lib/penned-card-layout.ts`). A card that is not a signed one (`card` null) is the generic picture: the brand and a line,
 * no numbers. Built-in font, no emoji (the default emoji set is fetched from a CDN while drawing), and the mascot is inlined
 * (`penned-card-art.ts`), so nothing is fetched.
 */
const GOLD = CARD_GOLD;
const CREAM = CARD_CREAM;
const BACKGROUND = CARD_BACKGROUND;

type Line = { value: string; label: string };

function Backdrop({ padding, direction = "row", band = 0, awards = [], children }: { padding: string; direction?: "row" | "column"; band?: number; awards?: readonly ShareAwardView[]; children: ReactNode }) {
  return (
    <div style={{ position: "relative", width: "100%", height: "100%", display: "flex", flexDirection: direction, padding, ...(band > 0 ? { paddingBottom: band } : {}), background: BACKGROUND, color: CARD_WHITE, overflow: "hidden" }}>
      <div style={{ position: "absolute", top: -170, right: -130, width: 520, height: 520, borderRadius: 260, background: cardRgba(CARD_ROSE_GLOW), display: "flex" }} />
      <div style={{ position: "absolute", bottom: -200, left: -140, width: 460, height: 460, borderRadius: 230, background: cardRgba(CARD_GOLD_GLOW), display: "flex" }} />
      {children}
      {band > 0 && awards.length > 0 ? <AwardBand names={awards} /> : null}
    </div>
  );
}

/** A gold medal on two rose ribbon tails, drawn with plain shapes (nothing fetched, no emoji). */
function Medal({ size }: { size: number }) {
  const tail = Math.round(size * 0.22);
  return (
    <div style={{ position: "relative", display: "flex", width: size, height: size + tail, flexShrink: 0 }}>
      <div style={{ position: "absolute", bottom: 0, left: Math.round(size * 0.18), width: tail, height: tail * 2, background: "#d58a99", transform: "rotate(12deg)", display: "flex" }} />
      <div style={{ position: "absolute", bottom: 0, right: Math.round(size * 0.18), width: tail, height: tail * 2, background: "#b8607a", transform: "rotate(-12deg)", display: "flex" }} />
      <div style={{ position: "absolute", top: 0, left: 0, width: size, height: size, borderRadius: size / 2, background: "linear-gradient(135deg, #ffe58a 0%, #e0a822 100%)", border: "3px solid #fff3c4", display: "flex", alignItems: "center", justifyContent: "center" }}>
        <div style={{ display: "flex", width: Math.round(size * 0.58), height: Math.round(size * 0.58), borderRadius: size, border: "3px solid rgba(122,72,0,0.55)" }} />
      </div>
    </div>
  );
}

/** The awards in a band along the foot of the card: a column each, the medal then the name (cut to two lines). */
function AwardBand({ names }: { names: readonly ShareAwardView[] }) {
  const style = awardBandStyle(names.length);
  return (
    <div style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: AWARD_BAND.height, display: "flex", alignItems: "center", padding: "0 64px", background: cardRgba(CARD_BAND_FILL), borderTop: "2px solid rgba(255,211,77,0.6)" }}>
      {names.map((name, i) => (
        <div key={i} style={{ display: "flex", alignItems: "center", flex: 1, marginLeft: i === 0 ? 0 : 24, minWidth: 0 }}>
          <div style={{ display: "flex", marginRight: 14 }}>
            <Medal size={44} />
          </div>
          <AwardLines award={name} style={style} color={CREAM} lineHeight={1.12} />
        </div>
      ))}
    </div>
  );
}

/** An award's text: the name over its lines, and under it, smaller, the placement and work when the room allows (`awardText`). */
function AwardLines({ award, style, color, lineHeight, maxWidth }: { award: ShareAwardView; style: Parameters<typeof awardText>[1]; color: string; lineHeight: number; maxWidth?: number }) {
  const text = awardText(award, style);
  return (
    <div style={{ display: "flex", flexDirection: "column", overflow: "hidden", ...(maxWidth ? { maxWidth } : { flex: 1, minWidth: 0 }) }}>
      <div style={{ display: "flex", flexDirection: "column", fontSize: style.size, fontWeight: 800, lineHeight, color }}>{lineDivs(text.name)}</div>
      {text.detail ? <div style={{ display: "flex", whiteSpace: "nowrap", fontSize: style.detailSize, fontWeight: 600, color: GOLD, marginTop: 4 }}>{text.detail}</div> : null}
    </div>
  );
}

/** The awards stacked and large, when they are the whole card: a medal, then the name over up to three lines. */
function AwardStack({ names }: { names: readonly ShareAwardView[] }) {
  const style = awardStackStyle(names.length);
  return (
    <div style={{ display: "flex", flexDirection: "column", justifyContent: "center", flex: 1 }}>
      <div style={{ display: "flex", fontSize: 24, letterSpacing: 6, textTransform: "uppercase", color: GOLD, fontWeight: 700 }}>I won</div>
      {names.map((name, i) => (
        <div key={i} style={{ display: "flex", alignItems: "center", marginTop: 30 }}>
          <div style={{ display: "flex", marginRight: 24 }}>
            <Medal size={style.medal} />
          </div>
          <AwardLines award={name} style={style} color={CARD_WHITE} lineHeight={1.1} />
        </div>
      ))}
    </div>
  );
}

function Heading({ title, size, marginTop, center }: { title: string; size: number; marginTop: number; center?: boolean }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", ...(center ? { alignItems: "center" } : {}) }}>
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
    <img src={PENNED_CARD_HEDGIE} alt="" width={size} height={size} style={{ width: size, height: size, borderRadius: size / 2, border: `${border}px solid ${GOLD}`, objectFit: "cover" }} />
  );
}

function Tile({ line, style, goldValue }: { line: Line; style: ReturnType<typeof tileStyle>; goldValue?: boolean }) {
  return (
    <div style={{ display: "flex", alignItems: "center", padding: style.padding, borderRadius: 20, background: cardRgba(CARD_TILE_FILL), border: "2px solid rgba(255,211,77,0.45)" }}>
      <div style={{ display: "flex", fontSize: style.value, fontWeight: 800, lineHeight: 1.1, color: goldValue ? GOLD : CARD_WHITE, marginRight: 10 }}>{line.value}</div>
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
function Cover({ book, layout }: { book: ShareBookView; layout: Pick<CardLayout, "cover" | "panelTitle"> }) {
  const { w, h } = layout.cover;
  const frame = { width: w, height: h, borderRadius: 8, border: "3px solid rgba(255,211,77,0.7)", boxShadow: "0 14px 30px rgba(20,4,12,0.55)" };
  if (book.cover) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={book.cover} alt="" width={w} height={h} style={{ ...frame, objectFit: "cover" }} />;
  }
  const t = layout.panelTitle;
  const panelFit = fitTitle(book.title, t);
  return (
    <div style={{ ...frame, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: "0 14px", background: `linear-gradient(160deg, ${CARD_PANEL_STOPS[0]} 0%, ${CARD_PANEL_STOPS[1]} 100%)`, overflow: "hidden" }}>
      <div style={{ display: "flex", width: Math.round(w * 0.3), height: 4, borderRadius: 2, background: GOLD, marginBottom: 16 }} />
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center", fontSize: panelFit.size, fontWeight: 800, lineHeight: 1.15, color: CARD_WHITE }}>
        {lineDivs(panelFit.lines)}
      </div>
      <div style={{ display: "flex", width: Math.round(w * 0.3), height: 4, borderRadius: 2, background: GOLD, marginTop: 16 }} />
    </div>
  );
}

const Label = ({ children }: { children: string }) => (
  <div style={{ display: "flex", fontSize: 22, letterSpacing: 5, textTransform: "uppercase", color: GOLD, fontWeight: 700 }}>{children}</div>
);

/** A title under its cover; none for a book whose panel already carries it. */
function Caption({ book, layout, align }: { book: ShareBookView; layout: Pick<CardLayout, "title">; align: "center" | "flex-start" }) {
  if (!book.cover) return null;
  const t = layout.title;
  const fit = fitTitle(book.title, t);
  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: align, textAlign: align === "center" ? "center" : "left", fontSize: fit.size, fontWeight: 800, lineHeight: 1.12, color: CARD_WHITE }}>
      {lineDivs(fit.lines)}
    </div>
  );
}

/** The card takes an award as its drawable name alone (a gallery sample) or with its placement and work. */
const awardViews = (awards: readonly (string | ShareAwardView)[]): ShareAwardView[] => awards.map((a) => (typeof a === "string" ? { name: a, placement: "", work: "" } : a));

/**
 * `bookViews` are the public books the member ticked, already looked up and made drawable (`shareBooks`,
 * `src/lib/penned-share-books.ts`); none is the numbers-only card.
 */
export function PennedCardImage({ card, books: bookViews = [], awards: awardNames = [] }: { card: ShareCard | null; books?: readonly ShareBookView[]; awards?: readonly (string | ShareAwardView)[] }) {
  const lines: Line[] = card ? shareLines(card) : [];
  const books = card ? bookViews.slice(0, 3) : [];
  const awards = card ? awardViews(awardNames).slice(0, CARD_MAX_AWARDS) : [];
  const layout = cardLayout(books.length, lines.length, awards.length);
  if (layout.kind === "awards-only") return <AwardsCard card={card!} awards={awards} />;
  if (layout.kind === "numbers") return <NumbersCard card={card} lines={lines} awards={awards} band={layout.band} />;
  const title = `My ${card!.year}`;

  if (layout.kind === "book" || layout.kind === "book-only") {
    const book = books[0];
    const { w } = layout.cover;
    const only = layout.kind === "book-only";
    const besideFit = fitTitle(book.title, layout.title);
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
        <Backdrop padding="48px 64px" direction="column" band={layout.band} awards={awards}>
          <Heading title={title} size={44} marginTop={8} />
          <div style={{ display: "flex", flex: 1, alignItems: "center", justifyContent: "center" }}>
            <div style={{ display: "flex", marginRight: book.cover ? 64 : 0 }}>{art}</div>
            {book.cover ? (
              <div style={{ display: "flex", flexDirection: "column", width: BESIDE_WIDTH }}>
                <Label>My book</Label>
                <div style={{ display: "flex", flexDirection: "column", marginTop: 12, fontSize: besideFit.size, fontWeight: 800, lineHeight: 1.1, color: CARD_WHITE }}>
                  {lineDivs(besideFit.lines)}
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
      <Backdrop padding="48px 64px" band={layout.band} awards={awards}>
        <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", flex: 1 }}>
          <Heading title={title} size={44} marginTop={8} />
          <div style={{ display: "flex", flexDirection: "column" }}>
            <div style={{ display: "flex", fontSize: tiles.length === 0 ? 160 : layout.band > 0 ? 100 : 120, fontWeight: 800, lineHeight: 1, color: GOLD }}>{hero.value}</div>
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
    <Backdrop padding="44px 64px" band={layout.band} awards={awards}>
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
function NumbersCard({ card, lines, awards = [], band = 0 }: { card: ShareCard | null; lines: Line[]; awards?: readonly ShareAwardView[]; band?: number }) {
  const [hero, ...tiles] = lines;
  // The more numbers, the smaller each, so six still fit. With awards along the foot there is less height: everything is a step smaller.
  const withAwards = awards.length > 0;
  const crowded = tiles.length > 2;
  const ts = tileStyle(tiles.length, "numbers", withAwards);
  return (
    <Backdrop padding={withAwards ? "44px 64px" : "56px 64px"} band={band} awards={awards}>
      <div style={{ position: "absolute", top: 70, left: 640, width: 16, height: 16, borderRadius: 8, background: GOLD, display: "flex" }} />
      <div style={{ position: "absolute", top: 150, left: 700, width: 9, height: 9, borderRadius: 5, background: GOLD, display: "flex" }} />
      <div style={{ position: "absolute", bottom: withAwards ? 150 : 90, right: 70, width: 12, height: 12, borderRadius: 6, background: GOLD, display: "flex" }} />

      <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", flex: 1 }}>
        <Heading title={card ? `My ${card.year}` : "A year of writing"} size={56} marginTop={18} />

        {hero ? (
          <div style={{ display: "flex", flexDirection: "column" }}>
            <div style={{ display: "flex", fontSize: withAwards ? (crowded ? 112 : 140) : crowded ? 150 : 200, fontWeight: 800, lineHeight: 1, color: GOLD }}>{hero.value}</div>
            <div style={{ display: "flex", fontSize: withAwards ? 34 : crowded ? 38 : 46, fontWeight: 700, color: CREAM, marginTop: 4 }}>{hero.label}</div>
          </div>
        ) : (
          <div style={{ display: "flex", fontSize: 104, fontWeight: 800, lineHeight: 1.05, color: GOLD }}>Writing together</div>
        )}

        {tiles.length > 0 && withAwards && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: ts.gap, marginTop: 10 }}>
            {tiles.map((line) => (
              <Tile key={line.label} line={line} style={ts} />
            ))}
          </div>
        )}
        {tiles.length > 0 && !withAwards && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: ts.gap, marginTop: 14 }}>
            {tiles.map((line) => (
              <div key={line.label} style={{ display: "flex", flexDirection: "column", padding: ts.padding, borderRadius: 20, background: cardRgba(CARD_TILE_FILL), border: "2px solid rgba(255,211,77,0.45)" }}>
                <div style={{ display: "flex", fontSize: ts.value, fontWeight: 800, lineHeight: 1.1 }}>{line.value}</div>
                <div style={{ display: "flex", fontSize: ts.label, color: CREAM }}>{line.label}</div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", width: 330, marginLeft: 24 }}>
        <Mascot size={withAwards ? 230 : 290} border={8} />
        <div style={{ display: "flex", fontSize: withAwards ? 22 : 26, color: CREAM, marginTop: withAwards ? 18 : 26, textAlign: "center" }}>Writing together, one prickle at a time</div>
      </div>
    </Backdrop>
  );
}

/** Awards and nothing else (no numbers, no books): the awards stacked and large on the left, the mascot on the right. */
function AwardsCard({ card, awards }: { card: ShareCard; awards: readonly ShareAwardView[] }) {
  return (
    <Backdrop padding="56px 64px">
      <div style={{ position: "absolute", top: 70, left: 760, width: 16, height: 16, borderRadius: 8, background: GOLD, display: "flex" }} />
      <div style={{ position: "absolute", bottom: 90, right: 70, width: 12, height: 12, borderRadius: 6, background: GOLD, display: "flex" }} />
      <div style={{ display: "flex", flexDirection: "column", flex: 1 }}>
        <Heading title={`My ${card.year}`} size={56} marginTop={18} />
        <AwardStack names={awards} />
      </div>
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", width: 330, marginLeft: 24 }}>
        <Mascot size={290} border={8} />
        <div style={{ display: "flex", fontSize: 26, color: CREAM, marginTop: 26, textAlign: "center" }}>Writing together, one prickle at a time</div>
      </div>
    </Backdrop>
  );
}

/** The brand line over a title: a gold rule, the wordmark, a gold rule. */
function Wordmark() {
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "center" }}>
      <div style={{ display: "flex", width: 56, height: 4, borderRadius: 2, background: GOLD, marginRight: 20 }} />
      <div style={{ display: "flex", fontSize: 30, letterSpacing: 6, textTransform: "uppercase", color: GOLD, fontWeight: 700 }}>Quill & Cup</div>
      <div style={{ display: "flex", width: 56, height: 4, borderRadius: 2, background: GOLD, marginLeft: 20 }} />
    </div>
  );
}

/**
 * The card for Instagram (`?shape=portrait`, 1200 x 1600, 3:4): Instagram's grid and composer show a post as a 3:4 tile, a feed post
 * as 4:5 (50 px off the top and the foot), and a member can pick a centre square 1:1 (200 px off each). So everything that matters (the
 * title, the hero number, the tiles, the covers, the awards) sits in the centre square, y 200 to 1400, and the margins hold what is
 * cheap to lose: the wordmark above, the mascot and the tagline below (the tiles too, on the fullest cards: `layout.spill`). This is a
 * vertical layout of the same family (berry gradient, gold numbers, tiles, gold-edged covers, the awards band, the mascot).
 * What goes where, and how big, is `portraitLayout` (`src/lib/penned-card-layout.ts`).
 */
export function PennedPortraitCardImage({ card, books: bookViews = [], awards: awardNames = [] }: { card: ShareCard | null; books?: readonly ShareBookView[]; awards?: readonly (string | ShareAwardView)[] }) {
  const lines: Line[] = card ? shareLines(card) : [];
  const books = card ? bookViews.slice(0, 3) : [];
  const awards = card ? awardViews(awardNames).slice(0, CARD_MAX_AWARDS) : [];
  const layout = portraitLayout(books.length, lines, awards.length);
  const [hero, ...tiles] = lines;
  const rows = hero ? packTiles(tiles, layout.tile) : [];
  const title = card ? `My ${card.year}` : "A year of writing";
  const bandStyle = portraitAwardBand(awards.length);
  const heroBlock = hero ? (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
      <div style={{ display: "flex", fontSize: layout.heroSize, fontWeight: 800, lineHeight: 1, color: GOLD }}>{hero.value}</div>
      <div style={{ display: "flex", fontSize: layout.kind === "numbers" ? 54 : 46, fontWeight: 700, color: CREAM, marginTop: 8 }}>{hero.label}</div>
    </div>
  ) : null;
  const tileRows = (marginTop: number) => (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: layout.tile.gap, marginTop }}>
      {rows.map((row, i) => (
        <div key={i} style={{ display: "flex", gap: layout.tile.gap, justifyContent: "center" }}>
          {row.map((line) => (
            <Tile key={line.label} line={line} style={layout.tile} />
          ))}
        </div>
      ))}
    </div>
  );
  const tileBlock = rows.length > 0 && !layout.spill && !layout.side ? tileRows(30) : null;
  const sideTiles = (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: layout.tile.gap, marginLeft: 56 }}>
      {tiles.map((line) => (
        <Tile key={line.label} line={line} style={layout.tile} />
      ))}
    </div>
  );

  return (
    <Backdrop padding={`${PORTRAIT.top}px ${PORTRAIT.marginX}px ${PORTRAIT.bottom}px`} direction="column">
      <div style={{ position: "absolute", top: 360, right: 36, width: 14, height: 14, borderRadius: 7, background: GOLD, display: "flex" }} />
      <div style={{ position: "absolute", top: 900, left: 30, width: 10, height: 10, borderRadius: 5, background: GOLD, display: "flex" }} />
      <div style={{ position: "absolute", top: 1250, right: 40, width: 12, height: 12, borderRadius: 6, background: GOLD, display: "flex" }} />
      {/* The top margin: only the wordmark, which a square crop may lose. */}
      <div style={{ position: "absolute", top: PORTRAIT.wordmarkTop, left: 0, right: 0, display: "flex", justifyContent: "center" }}>
        <Wordmark />
      </div>
      <div style={{ display: "flex", justifyContent: "center", fontSize: 92, fontWeight: 700, color: CREAM }}>{title}</div>
      <div style={{ display: "flex", flexDirection: "column", flex: 1, paddingTop: 20, paddingBottom: layout.band > 0 ? layout.band + 30 : 0 }}>
        {layout.kind === "generic" ? (
          <div style={{ display: "flex", flexDirection: "column", flex: 1, alignItems: "center", justifyContent: "center" }}>
            <Mascot size={layout.mascot} border={10} />
            <div style={{ display: "flex", fontSize: 96, fontWeight: 800, lineHeight: 1.05, color: GOLD, marginTop: 56 }}>Writing together</div>
          </div>
        ) : null}
        {layout.kind === "awards-only" ? <PortraitAwardStack names={awards} /> : null}
        {layout.kind === "numbers" ? (
          <div style={{ display: "flex", flexDirection: "column", flex: 1, justifyContent: "center" }}>
            {heroBlock}
            {rows.length > 0 ? tileRows(80) : null}
          </div>
        ) : null}
        {layout.kind === "books" ? (
          <div style={{ display: "flex", flexDirection: "column", flex: 1 }}>
            {heroBlock}
            {tileBlock}
            <div style={{ display: "flex", flex: 1, flexDirection: "column", alignItems: "center", justifyContent: "center", marginTop: hero ? 20 : 0 }}>
              <Label>{books.length > 1 ? "My books" : "My book"}</Label>
              <div style={{ display: "flex", marginTop: 16, gap: books.length > 1 ? 30 : 0, alignItems: "center" }}>
                {books.map((book, i) => (
                  <div key={i} style={{ display: "flex", flexDirection: "column", alignItems: "center", ...(layout.side ? { width: layout.cover.w + SIDE_CAPTION_EXTRA } : books.length === 1 ? {} : { width: Math.floor((PORTRAIT_CONTENT - 30 * (books.length - 1)) / books.length) }) }}>
                    <Cover book={book} layout={layout} />
                    <div style={{ display: "flex", marginTop: 14 }}>
                      <Caption book={book} layout={layout} align="center" />
                    </div>
                  </div>
                ))}
                {layout.side ? sideTiles : null}
              </div>
            </div>
          </div>
        ) : null}
      </div>
      {layout.band > 0 ? (
        <div style={{ position: "absolute", left: PORTRAIT.marginX, right: PORTRAIT.marginX, bottom: PORTRAIT.bottom, height: layout.band, display: "flex", flexDirection: "column", justifyContent: "center", padding: "0 28px", background: cardRgba(CARD_BAND_FILL), border: "2px solid rgba(255,211,77,0.6)", borderRadius: 24 }}>
          {awards.map((name, i) => (
            <div key={i} style={{ display: "flex", alignItems: "center", height: bandStyle.rowHeight }}>
              <div style={{ display: "flex", marginRight: 20 }}>
                <Medal size={bandStyle.medal} />
              </div>
              <AwardLines award={name} style={bandStyle} color={CREAM} lineHeight={1.12} />
            </div>
          ))}
        </div>
      ) : null}
      {/* The foot margin: the mascot and the tagline (the tiles instead, on the fullest cards), which a square crop may lose. */}
      <div style={{ position: "absolute", top: PORTRAIT.footerTop, left: PORTRAIT.marginX, right: PORTRAIT.marginX, height: PORTRAIT.footerHeight, display: "flex", alignItems: "center", justifyContent: "center" }}>
        {layout.spill ? (
          tileRows(0)
        ) : layout.kind === "generic" ? (
          <div style={{ display: "flex", fontSize: 40, color: CREAM }}>One prickle at a time</div>
        ) : (
          <div style={{ display: "flex", alignItems: "center" }}>
            <Mascot size={104} border={5} />
            <div style={{ display: "flex", fontSize: 34, color: CREAM, marginLeft: 28 }}>Writing together, one prickle at a time</div>
          </div>
        )}
      </div>
    </Backdrop>
  );
}

/** Awards that are the whole portrait card: "I won" and the awards large and stacked, spread over the centre square. */
function PortraitAwardStack({ names }: { names: readonly ShareAwardView[] }) {
  const style = portraitAwardStack(names.length);
  return (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, alignItems: "center", justifyContent: "space-around" }}>
      <div style={{ display: "flex", fontSize: 32, letterSpacing: 6, textTransform: "uppercase", color: GOLD, fontWeight: 700 }}>I won</div>
      {names.map((name, i) => (
        <div key={i} style={{ display: "flex", alignItems: "center" }}>
          <div style={{ display: "flex", marginRight: 30 }}>
            <Medal size={style.medal} />
          </div>
          <AwardLines award={name} style={style} color={CARD_WHITE} lineHeight={1.1} maxWidth={PORTRAIT_CONTENT - style.medal - 30} />
        </div>
      ))}
    </div>
  );
}
