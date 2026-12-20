import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "@/app/api/wrapped/card/route";

const get = (query: string) => GET(new NextRequest(`http://localhost/api/wrapped/card?${query}`));

describe("GET /api/wrapped/card", () => {
  it("draws a PNG from the numbers in the address, with no sign-in", async () => {
    const res = await get("y=2026&prickles=142&streak=12");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("cache-control")).toContain("public");
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect([...bytes.slice(1, 4)]).toEqual([0x50, 0x4e, 0x47]);
  });

  it("refuses an address that is not a card, and draws nothing", async () => {
    for (const query of ["", "y=2026", "y=2026&prickles=abc", "y=1999&prickles=3", "y=2026&prickles=0", "y=2026&name=Ada"]) {
      const res = await get(query);
      expect(res.status, query).toBe(404);
      expect(res.headers.get("content-type")).not.toBe("image/png");
    }
  });
});
