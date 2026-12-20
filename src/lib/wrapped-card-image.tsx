import { shareLines, type ShareCard } from "@/lib/wrapped-share";

/**
 * What the shared year-in-review picture shows (`src/app/api/wrapped/card/route.ts` draws it with `next/og`). Satori, which draws it,
 * takes only flexbox and inline styles, so this is not the app's Tailwind. Whole numbers and fixed words only: no name, no title.
 * A card that is not a signed one (`card` null) is the generic picture: the brand and a line, no numbers.
 * Plum is the brand's `plum-600` and `plum-100`. No emoji: the default emoji set is fetched from a CDN while drawing.
 */
export function WrappedCardImage({ card }: { card: ShareCard | null }) {
  const lines = card ? shareLines(card) : [];
  return (
    <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", padding: 72, background: "#a64d79", color: "#ffffff" }}>
      <div style={{ display: "flex", flexDirection: "column" }}>
        <div style={{ display: "flex", fontSize: 36, letterSpacing: 4, textTransform: "uppercase", color: "#f4e5ed" }}>Quill & Cup</div>
        <div style={{ display: "flex", fontSize: 84, fontWeight: 700, marginTop: 12 }}>{card ? `My ${card.year}` : "A year of writing"}</div>
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 40 }}>
        {lines.length === 0 && <div style={{ display: "flex", fontSize: 56, fontWeight: 700 }}>Writing together</div>}
        {lines.map((line) => (
          <div key={line.label} style={{ display: "flex", flexDirection: "column" }}>
            <div style={{ display: "flex", fontSize: lines.length > 3 ? 96 : 128, fontWeight: 800, lineHeight: 1 }}>{line.value}</div>
            <div style={{ display: "flex", fontSize: 36, color: "#f4e5ed", marginTop: 8 }}>{line.label}</div>
          </div>
        ))}
      </div>
      <div style={{ display: "flex", fontSize: 30, color: "#f4e5ed" }}>Writing together, one prickle at a time</div>
    </div>
  );
}
