import { WRAPPED_CARD_HEDGIE } from "@/lib/wrapped-card-art";
import { shareLines, type ShareCard } from "@/lib/wrapped-share";

/**
 * What the shared year-in-review picture shows (`src/app/api/wrapped/card/route.ts` draws it with `next/og`), in the same family as
 * the slides (docs/product/WRAPPED.md, "How the slides look"): a deep berry gradient with soft rose and gold shapes, the first number
 * big in gold, the others as tiles, the brand and the mascot. Satori, which draws it, takes only flexbox and inline styles, so this
 * is not the app's Tailwind and the colors are the brand palette's hex values (`config/tailwind.ts`: plum, rose, gold, cream).
 * Whole numbers and fixed words only: no name, no title. A card that is not a signed one (`card` null) is the generic picture: the
 * brand and a line, no numbers. Built-in font, no emoji (the default emoji set is fetched from a CDN while drawing), and the mascot
 * is inlined (`wrapped-card-art.ts`), so nothing is fetched.
 */
const GOLD = "#ffd34d";
const CREAM = "#f4ece8";

export function WrappedCardImage({ card }: { card: ShareCard | null }) {
  const lines = card ? shareLines(card) : [];
  const [hero, ...tiles] = lines;
  // The more numbers, the smaller each, so six still fit.
  const crowded = tiles.length > 2;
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
          <div style={{ display: "flex", fontSize: 56, fontWeight: 700, marginTop: 18, color: CREAM }}>{card ? `My ${card.year}` : "A year of writing"}</div>
        </div>

        {hero ? (
          <div style={{ display: "flex", flexDirection: "column" }}>
            <div style={{ display: "flex", fontSize: crowded ? 150 : 200, fontWeight: 800, lineHeight: 1, color: GOLD }}>{hero.value}</div>
            <div style={{ display: "flex", fontSize: crowded ? 38 : 46, fontWeight: 700, color: CREAM, marginTop: 4 }}>{hero.label}</div>
          </div>
        ) : (
          <div style={{ display: "flex", fontSize: 104, fontWeight: 800, lineHeight: 1.05, color: GOLD }}>Writing together</div>
        )}

        <div style={{ display: "flex", flexWrap: "wrap", marginTop: 14 }}>
          {tiles.map((line) => (
            <div
              key={line.label}
              style={{ display: "flex", flexDirection: "column", padding: crowded ? "10px 22px" : "14px 30px", marginRight: 16, marginTop: 8, borderRadius: 24, background: "rgba(255,255,255,0.13)", border: "2px solid rgba(255,211,77,0.45)" }}
            >
              <div style={{ display: "flex", fontSize: crowded ? 40 : 54, fontWeight: 800, lineHeight: 1.1 }}>{line.value}</div>
              <div style={{ display: "flex", fontSize: crowded ? 22 : 26, color: CREAM }}>{line.label}</div>
            </div>
          ))}
        </div>
      </div>

      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", width: 330, marginLeft: 24 }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={WRAPPED_CARD_HEDGIE} alt="" width={290} height={290} style={{ width: 290, height: 290, borderRadius: 145, border: "8px solid #ffd34d", objectFit: "cover" }} />
        <div style={{ display: "flex", fontSize: 26, color: CREAM, marginTop: 26, textAlign: "center" }}>Writing together, one prickle at a time</div>
      </div>
    </div>
  );
}
