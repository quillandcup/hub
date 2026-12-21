/**
 * The contract between the Demo gallery's Wrapped fixtures and the real Wrapped code. A fixture is what `WrappedStory` is given for
 * one invented member; this takes each persona's raw rows through the same calls the member's page makes (`computeWrapped`,
 * `buildSlides`, `availableShareStats`) and fails when the committed file says anything else. So when a slide's wording, a
 * threshold or a prop changes, the gallery cannot quietly keep showing the old screen: run `pnpm gallery:fixtures` and review the diff.
 * (The seeded demo stack could extend this to the loaded data, `loadWrapped`; docs/TODO.md, "Demo gallery".)
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { WRAPPED_FIXTURES } from "@/content/gallery/wrapped";
import { WRAPPED_FIXTURE_DIR, fixtureModule, wrappedFixtureFiles } from "@/lib/gallery/wrapped-files";
import { buildWrappedFixture } from "@/lib/gallery/wrapped-fixture";
import { GALLERY_NOW, WRAPPED_PERSONAS } from "@/lib/gallery/wrapped-personas";
import { buildSlides, computeWrapped } from "@/lib/wrapped";
import { chosenCard, shareText } from "@/lib/wrapped-share";

const dir = path.resolve(__dirname, "../..", WRAPPED_FIXTURE_DIR);

describe("the Wrapped fixtures match what the real pipeline produces", () => {
  it.each(WRAPPED_PERSONAS.map((p) => [p.id, p] as const))("%s: the props equal the committed fixture", (id, persona) => {
    const committed = WRAPPED_FIXTURES.find((f) => f.id === id);
    expect(committed, `no fixture for ${id}: run pnpm gallery:fixtures`).toBeDefined();
    // Through JSON, as the committed file is: an `undefined` field is left out there.
    expect(JSON.parse(JSON.stringify(buildWrappedFixture(persona)))).toEqual(committed);
  });

  it.each(WRAPPED_PERSONAS.map((p) => [p.id] as const))("%s: the committed file is exactly what the command writes", (id) => {
    const persona = WRAPPED_PERSONAS.find((p) => p.id === id)!;
    expect(readFileSync(path.join(dir, `${id}.ts`), "utf8")).toBe(fixtureModule(buildWrappedFixture(persona)));
  });

  it("has a file per persona and the index, and no file of a persona that was removed", () => {
    expect(readdirSync(dir).sort()).toEqual(Object.keys(wrappedFixtureFiles()).sort());
    expect(readFileSync(path.join(dir, "index.ts"), "utf8")).toBe(wrappedFixtureFiles()["index.ts"]);
    expect(WRAPPED_FIXTURES.map((f) => f.id)).toEqual(WRAPPED_PERSONAS.map((p) => p.id));
  });

  it("pins every persona to the same day, so a render never depends on the clock", () => {
    for (const f of WRAPPED_FIXTURES) expect(f.now).toBe(GALLERY_NOW.toISOString());
    expect(existsSync(path.resolve(__dirname, "../../scripts/gallery-fixtures.ts"))).toBe(true);
  });
});

describe("the personas show the states they are named for", () => {
  const kinds = (id: string) => WRAPPED_FIXTURES.find((f) => f.id === id)!.props.slides.map((s) => s.kind);
  const wrapped = (id: string) => computeWrapped(WRAPPED_PERSONAS.find((p) => p.id === id)!.input);

  it("big year: hundreds of prickles, a streak, hosting, books, awards, retreats, a program", () => {
    const w = wrapped("big-year");
    expect(w.prickles!.count).toBeGreaterThan(200);
    expect(w.streakWeeks).toBeGreaterThanOrEqual(50);
    expect(w.hosted).toBeGreaterThan(0);
    expect(w.books).toHaveLength(3);
    expect(w.awards!.length).toBeGreaterThanOrEqual(3);
    expect(w.programs?.length).toBeGreaterThan(0);
    expect(kinds("big-year")).toEqual(expect.arrayContaining(["prickles", "streak", "hosting", "writing", "published", "retreats", "badges", "awards", "share"]));
  });

  it("one prickle counts one, with no streak", () => {
    const w = wrapped("one-prickle");
    expect(w.prickles).toEqual({ count: 1, days: 1 });
    expect(w.streakWeeks).toBeNull();
  });

  it("quiet year has no highlights, only the fallback and the tenure", () => {
    expect(kinds("quiet-year")).toContain("quiet");
    expect(kinds("quiet-year")).not.toContain("prickles");
  });

  it("one book has one published book and offers it on the share step", () => {
    expect(wrapped("one-book").books).toHaveLength(1);
    const f = WRAPPED_FIXTURES.find((x) => x.id === "one-book")!;
    expect(f.props.shareBooks.filter((b) => b.isPublic)).toHaveLength(1);
  });

  it("five awards puts a name too long for a line among the ones the slide lists first", () => {
    const w = wrapped("five-awards");
    expect(w.awards).toHaveLength(5);
    const long = w.awards!.find((a) => a.length > 100)!;
    const slide = buildSlides(w, "Eve").find((s) => s.kind === "awards")!;
    expect(slide.titles!.items.map((i) => i.text).some((t) => t.length > 40 && long.startsWith(t.slice(0, 40)))).toBe(true);
  });

  it("the share text of a persona is built from invented numbers only", () => {
    const f = WRAPPED_FIXTURES.find((x) => x.id === "big-year")!;
    expect(shareText(chosenCard(f.props.year, f.props.available, ["prickles"]))).toMatch(/^My 2026 at Quill & Cup: \d+ prickles\.$/);
  });
});
