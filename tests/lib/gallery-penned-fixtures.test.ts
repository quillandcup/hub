/**
 * The contract between the Demo gallery's Penned fixtures and the real Penned code. A fixture is what `PennedStory` is given for
 * one invented member; this takes each persona's raw rows through the same calls the member's page makes (`computePenned`,
 * `buildSlides`, `availableShareStats`) and fails when the committed file says anything else. So when a slide's wording, a
 * threshold or a prop changes, the gallery cannot quietly keep showing the old screen: run `pnpm gallery:fixtures` and review the diff.
 * (The seeded demo stack could extend this to the loaded data, `loadPenned`; docs/TODO.md, "Demo gallery".)
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { PENNED_FIXTURES } from "@/content/gallery/penned";
import { PENNED_FIXTURE_DIR, fixtureModule, pennedFixtureFiles } from "@/lib/gallery/penned-files";
import { buildPennedFixture } from "@/lib/gallery/penned-fixture";
import { GALLERY_NOW, PENNED_PERSONAS } from "@/lib/gallery/penned-personas";
import { buildSlides, computePenned } from "@/lib/penned";
import { chosenCard, shareText } from "@/lib/penned-share";

const dir = path.resolve(__dirname, "../..", PENNED_FIXTURE_DIR);

describe("the Penned fixtures match what the real pipeline produces", () => {
  it.each(PENNED_PERSONAS.map((p) => [p.id, p] as const))("%s: the props equal the committed fixture", (id, persona) => {
    const committed = PENNED_FIXTURES.find((f) => f.id === id);
    expect(committed, `no fixture for ${id}: run pnpm gallery:fixtures`).toBeDefined();
    // Through JSON, as the committed file is: an `undefined` field is left out there.
    expect(JSON.parse(JSON.stringify(buildPennedFixture(persona)))).toEqual(committed);
  });

  it.each(PENNED_PERSONAS.map((p) => [p.id] as const))("%s: the committed file is exactly what the command writes", (id) => {
    const persona = PENNED_PERSONAS.find((p) => p.id === id)!;
    expect(readFileSync(path.join(dir, `${id}.ts`), "utf8")).toBe(fixtureModule(buildPennedFixture(persona)));
  });

  it("has a file per persona and the index, and no file of a persona that was removed", () => {
    expect(readdirSync(dir).sort()).toEqual(Object.keys(pennedFixtureFiles()).sort());
    expect(readFileSync(path.join(dir, "index.ts"), "utf8")).toBe(pennedFixtureFiles()["index.ts"]);
    expect(PENNED_FIXTURES.map((f) => f.id)).toEqual(PENNED_PERSONAS.map((p) => p.id));
  });

  it("pins every persona to the same day, so a render never depends on the clock", () => {
    for (const f of PENNED_FIXTURES) expect(f.now).toBe(GALLERY_NOW.toISOString());
    expect(existsSync(path.resolve(__dirname, "../../scripts/gallery-fixtures.ts"))).toBe(true);
  });
});

describe("the personas show the states they are named for", () => {
  const kinds = (id: string) => PENNED_FIXTURES.find((f) => f.id === id)!.props.slides.map((s) => s.kind);
  const penned = (id: string) => computePenned(PENNED_PERSONAS.find((p) => p.id === id)!.input);

  it("big year: hundreds of prickles, a streak, hosting, books, awards, retreats, a program", () => {
    const w = penned("big-year");
    expect(w.prickles!.count).toBeGreaterThan(200);
    expect(w.streakWeeks).toBeGreaterThanOrEqual(50);
    expect(w.hosted).toBeGreaterThan(0);
    expect(w.books).toHaveLength(3);
    expect(w.awards!.length).toBeGreaterThanOrEqual(3);
    expect(w.programs?.length).toBeGreaterThan(0);
    expect(kinds("big-year")).toEqual(expect.arrayContaining(["prickles", "streak", "hosting", "writing", "published", "retreats", "badges", "awards", "share"]));
  });

  it("one prickle counts one, with no streak", () => {
    const w = penned("one-prickle");
    expect(w.prickles).toEqual({ count: 1, days: 1 });
    expect(w.streakWeeks).toBeNull();
  });

  it("quiet year has no highlights, only the fallback and the tenure", () => {
    expect(kinds("quiet-year")).toContain("quiet");
    expect(kinds("quiet-year")).not.toContain("prickles");
  });

  it("one book has one published book and offers it on the share step", () => {
    expect(penned("one-book").books).toHaveLength(1);
    const f = PENNED_FIXTURES.find((x) => x.id === "one-book")!;
    expect(f.props.shareBooks.filter((b) => b.isPublic)).toHaveLength(1);
  });

  it("five awards puts a name too long for a line among the ones the slide lists first", () => {
    const w = penned("five-awards");
    expect(w.awards).toHaveLength(5);
    const long = w.awards!.find((a) => a.name.length > 100)!.name;
    const slide = buildSlides(w, "Eve").find((s) => s.kind === "awards")!;
    expect(slide.titles!.items.map((i) => i.text).some((t) => t.length > 40 && long.startsWith(t.slice(0, 40)))).toBe(true);
    // The persona also carries a long placement and a long work, so the detail line is cut too, with the whole line kept for screen readers.
    expect(slide.titles!.items.some((i) => i.detail?.includes("\u2026") && i.fullDetail)).toBe(true);
  });

  it("the share text of a persona is built from invented numbers only", () => {
    const f = PENNED_FIXTURES.find((x) => x.id === "big-year")!;
    expect(shareText(chosenCard(f.props.year, f.props.available, ["prickles"]))).toMatch(/^My 2026 at Quill & Cup: \d+ prickles\.$/);
  });
});
