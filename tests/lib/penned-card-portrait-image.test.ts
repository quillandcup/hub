import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { ImageResponse } from "next/og";
import { PennedPortraitCardImage } from "@/lib/penned-card-image";
import { PORTRAIT } from "@/lib/penned-card-layout";
import type { ShareCard } from "@/lib/penned-share";

const cover = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="60"><rect width="40" height="60" fill="#2a6f6a"/></svg>').toString("base64")}`;
const award = { name: "Example Writers Society", placement: "Finalist", work: "A Book Title" };
const card = (stats: ShareCard["stats"]) => ({ year: 2026, stats }) as ShareCard;
const ALL = { prickles: 276, streak: 51, hosted: 95, words: 69412, badges: 4, finished: 2 };

async function draw(props: { card: ShareCard | null; books?: { title: string; cover?: string }[]; awards?: (typeof award)[] }) {
  const res = new ImageResponse(createElement(PennedPortraitCardImage as never, props), { width: PORTRAIT.width, height: PORTRAIT.height });
  const bytes = new Uint8Array(await res.arrayBuffer());
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20), size: bytes.byteLength };
}

describe("the portrait card draws every arrangement at 1200 by 1600", () => {
  it.each([
    ["generic", { card: null }],
    ["numbers only", { card: card({ prickles: 142, streak: 12 }) }],
    ["awards only", { card: card({}), awards: [award, award] }],
    ["one book with numbers beside it and an award", { card: card(ALL), books: [{ title: "Safe in Sound", cover }], awards: [award] }],
    ["one book without a cover and no numbers", { card: card({}), books: [{ title: "No Cover" }] }],
    ["two books, a few numbers", { card: card({ prickles: 12 }), books: [{ title: "One", cover }, { title: "Two", cover }] }],
    ["the fullest card: three books, six numbers, three awards (the tiles go to the foot margin)", { card: card(ALL), books: [{ title: "One", cover }, { title: "A Very Long Title About Quiet Rivers", cover }, { title: "Three" }], awards: [award, award, award] }],
  ])("%s", async (_name, props) => {
    const png = await draw(props as Parameters<typeof draw>[0]);
    expect([png.width, png.height]).toEqual([1200, 1600]);
    expect(png.size).toBeGreaterThan(1000);
  });
});
