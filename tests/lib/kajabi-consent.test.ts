import { describe, it, expect } from "vitest";
import { kajabiConsentOf, mergeKajabiConsent } from "@/lib/kajabi/consent";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { InMemoryMemberRepository } from "@/lib/data/members";

describe("kajabiConsentOf", () => {
  it("reads subscribed true and false from the raw contact", () => {
    expect(kajabiConsentOf({ data: { attributes: { subscribed: true } } })).toEqual({ kajabi_subscribed: true });
    expect(kajabiConsentOf({ data: { attributes: { subscribed: false } } })).toEqual({ kajabi_subscribed: false });
  });

  it("is unknown, never true, when the flag is missing or not a boolean", () => {
    const unknown = { kajabi_subscribed: null };
    expect(kajabiConsentOf({ data: {} })).toEqual(unknown);
    expect(kajabiConsentOf({ data: null })).toEqual(unknown);
    expect(kajabiConsentOf({})).toEqual(unknown);
    expect(kajabiConsentOf({ data: { attributes: { subscribed: "true" } } })).toEqual(unknown);
  });
});

describe("mergeKajabiConsent", () => {
  const c = (s: boolean | null) => ({ kajabi_subscribed: s });

  it("is false when either contact is unsubscribed", () => {
    expect(mergeKajabiConsent(c(true), c(false))).toEqual(c(false));
    expect(mergeKajabiConsent(c(false), c(null))).toEqual(c(false));
  });

  it("is true only when both are true", () => {
    expect(mergeKajabiConsent(c(true), c(true))).toEqual(c(true));
  });

  it("is unknown when one is unknown and none is false", () => {
    expect(mergeKajabiConsent(c(true), c(null))).toEqual(c(null));
  });
});

describe("MemberRepository.marketingConsent", () => {
  it("returns consent by status and leaves unknown as null", async () => {
    const data = new InMemoryDataset();
    data.members.push(
      { id: "mbr_a", name: "Ada Example", email: "ada@example.com", status: "cancelled", kajabiSubscribed: true },
      { id: "mbr_b", name: "Bo Example", email: "bo@example.com", status: "cancelled", kajabiSubscribed: false },
      { id: "mbr_c", name: "Cy Example", email: "cy@example.com", status: "cancelled" },
      { id: "mbr_d", name: "Di Example", email: "di@example.com", status: "active", kajabiSubscribed: true },
    );
    const rows = await new InMemoryMemberRepository(data).marketingConsent({ status: "cancelled" });
    expect(rows.map((r) => [r.id, r.subscribed])).toEqual([["mbr_a", true], ["mbr_b", false], ["mbr_c", null]]);
  });
});
