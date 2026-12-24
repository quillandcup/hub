import { describe, expect, it, vi } from "vitest";
import { shareAwardNames, shareAwards } from "@/lib/penned-share-awards";
import type { ShareCard } from "@/lib/penned-share";
import { pennedAwardSources } from "@/tests/helpers/penned-awards";

const card = (...awardIds: string[]): ShareCard => ({ year: 2026, stats: { prickles: 5 }, awardIds });

describe("shareAwardNames", () => {
  it("gives the names of the public awards, in the order they were signed in", async () => {
    const s = await pennedAwardSources([{ name: "First Fake Prize" }, { name: "Second Fake Prize" }]);
    expect(await shareAwardNames(card(s.ids[1], s.ids[0]), s.awards)).toEqual(["Second Fake Prize", "First Fake Prize"]);
  });

  it("drops, silently, an award that is private, at community level, deleted or not there", async () => {
    const s = await pennedAwardSources([{ name: "Public Fake" }, { name: "Private Fake", visibility: "private" }, { name: "Community Fake", visibility: "community" }, { name: "Deleted Fake", deleted: true }]);
    expect(await shareAwardNames(card(...s.ids, "99999999-9999-4999-8999-999999999999"), s.awards)).toEqual(["Public Fake"]);
    expect(await shareAwardNames(card(s.ids[1], s.ids[2], s.ids[3]), s.awards)).toEqual([]);
  });

  it("looks nothing up for a card with no awards, or no card", async () => {
    const publicCardAwards = vi.fn(async () => []);
    expect(await shareAwardNames({ year: 2026, stats: { prickles: 1 } }, { publicCardAwards })).toEqual([]);
    expect(await shareAwardNames(null, { publicCardAwards })).toEqual([]);
    expect(publicCardAwards).not.toHaveBeenCalled();
  });

  it("asks for no more than three", async () => {
    const publicCardAwards = vi.fn(async () => []);
    const ids = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222", "33333333-3333-4333-8333-333333333333", "44444444-4444-4444-8444-444444444444"];
    await shareAwardNames(card(...ids), { publicCardAwards });
    expect(publicCardAwards).toHaveBeenCalledWith(ids.slice(0, 3));
  });

  it("makes a name plain text the built-in font can draw: emoji and other scripts removed, whitespace made single, nothing left means not shown", async () => {
    const s = await pennedAwardSources([{ name: "Golden \u{1F3C6}  Quill\n Award" }, { name: "\u{1F3C6}\u{1F3C6}" }, { name: "<b>Bold</b> & \"Quoted\"" }]);
    expect(await shareAwardNames(card(...s.ids), s.awards)).toEqual(["Golden Quill Award", "<b>Bold</b> & \"Quoted\""]);
    const other = await pennedAwardSources([{ name: "漢字" }]);
    expect(await shareAwardNames(card(...other.ids), other.awards)).toEqual([]);
  });

  it("lets a failed lookup throw, for the caller to turn into no awards", async () => {
    await expect(
      shareAwardNames(card("11111111-1111-4111-8111-111111111111"), {
        publicCardAwards: async () => {
          throw new Error("database is down");
        },
      }),
    ).rejects.toThrow("database is down");
  });
});

describe("shareAwards", () => {
  it("gives the name, placement and work of each public award, in the order signed in, the placement as typed", async () => {
    const s = await pennedAwardSources([{ name: "First Fake Prize", placement: "Finalist", work: "A Fake Work" }, { name: "Second Fake Prize", placement: "winner (fiction)" }]);
    expect(await shareAwards(card(s.ids[1], s.ids[0]), s.awards)).toEqual([
      { name: "Second Fake Prize", placement: "winner (fiction)", work: "A Fake Work" },
      { name: "First Fake Prize", placement: "Finalist", work: "A Fake Work" },
    ]);
  });

  it("leaves the placement empty when there is none, and cleans and clips both like a title", async () => {
    const s = await pennedAwardSources([{ name: "Plain Fake Prize" }, { name: "Odd Fake Prize", placement: "Fina\u{1F3C6}list  \n of all", work: "x".repeat(200) }]);
    const [plain, odd] = await shareAwards(card(...s.ids), s.awards);
    expect(plain.placement).toBe("");
    expect(odd.placement).toBe("Finalist of all");
    expect(odd.work.length).toBeLessThanOrEqual(80);
    expect(odd.work.endsWith("…")).toBe(true);
  });

  it("drops an award that is not public or has no drawable name, like the names do", async () => {
    const s = await pennedAwardSources([{ name: "Public Fake", placement: "Finalist" }, { name: "Private Fake", visibility: "private", placement: "Winner" }, { name: "\u{1F3C6}" }]);
    expect(await shareAwards(card(...s.ids), s.awards)).toEqual([{ name: "Public Fake", placement: "Finalist", work: "A Fake Work" }]);
    expect(await shareAwards(null, s.awards)).toEqual([]);
  });
});
