import { describe, it, expect } from "vitest";
import { kajabiConsentOf, mergeKajabiConsent } from "@/lib/kajabi/consent";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { InMemoryMemberRepository } from "@/lib/data/members";

const IMPORTED = "2026-12-22T03:00:00Z";

describe("kajabiConsentOf", () => {
  it("reads subscribed true and false from the raw contact", () => {
    expect(kajabiConsentOf({ imported_at: IMPORTED, data: { attributes: { subscribed: true } } })).toEqual({ kajabi_subscribed: true, kajabi_subscribed_synced_at: IMPORTED });
    expect(kajabiConsentOf({ imported_at: IMPORTED, data: { attributes: { subscribed: false } } })).toEqual({ kajabi_subscribed: false, kajabi_subscribed_synced_at: IMPORTED });
  });

  it("is unknown, never true, when the flag is missing or not a boolean", () => {
    const unknown = { kajabi_subscribed: null, kajabi_subscribed_synced_at: null };
    expect(kajabiConsentOf({ imported_at: IMPORTED, data: {} })).toEqual(unknown);
    expect(kajabiConsentOf({ imported_at: IMPORTED, data: null })).toEqual(unknown);
    expect(kajabiConsentOf({ imported_at: IMPORTED })).toEqual(unknown);
    expect(kajabiConsentOf({ imported_at: IMPORTED, data: { attributes: { subscribed: "true" } } })).toEqual(unknown);
  });
});

describe("mergeKajabiConsent", () => {
  const c = (s: boolean | null, at: string | null) => ({ kajabi_subscribed: s, kajabi_subscribed_synced_at: at });

  it("is false when either contact is unsubscribed", () => {
    expect(mergeKajabiConsent(c(true, "2026-12-01T00:00:00Z"), c(false, IMPORTED)).kajabi_subscribed).toBe(false);
    expect(mergeKajabiConsent(c(false, IMPORTED), c(null, null)).kajabi_subscribed).toBe(false);
  });

  it("is true only when both are true, with the older sync time", () => {
    expect(mergeKajabiConsent(c(true, IMPORTED), c(true, "2026-12-01T00:00:00Z"))).toEqual(c(true, "2026-12-01T00:00:00Z"));
  });

  it("is unknown when one is unknown and none is false", () => {
    expect(mergeKajabiConsent(c(true, IMPORTED), c(null, null))).toEqual(c(null, null));
  });
});

describe("MemberRepository.marketingConsent", () => {
  it("returns consent by status and leaves unknown as null", async () => {
    const data = new InMemoryDataset();
    data.members.push(
      { id: "mbr_a", name: "Ada Example", email: "ada@example.com", status: "cancelled", kajabiSubscribed: true, kajabiSubscribedSyncedAt: IMPORTED },
      { id: "mbr_b", name: "Bo Example", email: "bo@example.com", status: "cancelled", kajabiSubscribed: false, kajabiSubscribedSyncedAt: IMPORTED },
      { id: "mbr_c", name: "Cy Example", email: "cy@example.com", status: "cancelled" },
      { id: "mbr_d", name: "Di Example", email: "di@example.com", status: "active", kajabiSubscribed: true },
    );
    const rows = await new InMemoryMemberRepository(data).marketingConsent({ status: "cancelled" });
    expect(rows.map((r) => [r.id, r.subscribed])).toEqual([["mbr_a", true], ["mbr_b", false], ["mbr_c", null]]);
    expect(rows[0].syncedAt).toBe(IMPORTED);
    expect(rows[2].syncedAt).toBeNull();
  });
});
