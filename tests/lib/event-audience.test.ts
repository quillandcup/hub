import { describe, expect, it } from "vitest";
import { audienceSummary, parseEventAudience, parseGuestSpeakers, registersPeople, showNoPaymentsLinkedNotice } from "@/lib/event-audience";

describe("parseEventAudience", () => {
  it("returns only the fields the body names", () => {
    expect(parseEventAudience({ title: "Retreat" })).toEqual({ ok: true, fields: {} });
    expect(parseEventAudience({ announced_publicly: true, guests_allowed: true, capacity: 12, registration: "signup", selection: "selected" })).toEqual({
      ok: true,
      fields: { announced_publicly: true, guests_allowed: true, capacity: 12, registration: "signup", selection: "selected" },
    });
  });

  it("clears the limit with null", () => {
    expect(parseEventAudience({ capacity: null })).toEqual({ ok: true, fields: { capacity: null } });
  });

  it("trims or empties the guest speakers, which are not an event column", () => {
    expect(parseEventAudience({ speakers: "Ada Example" })).toEqual({ ok: true, fields: {} });
    expect(parseGuestSpeakers({ speakers: "  Ada Example  " })).toEqual({ ok: true, value: "Ada Example" });
    expect(parseGuestSpeakers({ speakers: "   " })).toEqual({ ok: true, value: null });
    expect(parseGuestSpeakers({ speakers: null })).toEqual({ ok: true, value: null });
    expect(parseGuestSpeakers({})).toEqual({ ok: true, value: undefined });
    expect(parseGuestSpeakers({ speakers: 42 })).toMatchObject({ ok: false, error: expect.stringContaining("speakers") });
  });

  it.each([
    [{ guests_allowed: "yes" }, "guests_allowed"],
    [{ announced_publicly: 1 }, "announced_publicly"],
    [{ registration: "walk-in" }, "registration"],
    [{ selection: "lottery" }, "selection"],
    [{ capacity: 0 }, "capacity"],
    [{ capacity: -3 }, "capacity"],
    [{ capacity: 2.5 }, "capacity"],
    [{ capacity: "7" }, "capacity"],
  ])("rejects %j", (body, field) => {
    const result = parseEventAudience(body);
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.error).toContain(field);
  });
});

describe("parseEventAudience: guests need an event announced publicly", () => {
  it("refuses guests without public, and public turned off while guests stay", () => {
    expect(parseEventAudience({ guests_allowed: true })).toEqual({ ok: false, error: "Guests can only be allowed at something announced publicly" });
    expect(parseEventAudience({ announced_publicly: false }, { announced_publicly: true, guests_allowed: true })).toMatchObject({ ok: false });
  });

  it("judges what an update names against what the event has now", () => {
    expect(parseEventAudience({ guests_allowed: true }, { announced_publicly: true, guests_allowed: false })).toEqual({ ok: true, fields: { guests_allowed: true } });
    expect(parseEventAudience({ announced_publicly: false, guests_allowed: false }, { announced_publicly: true, guests_allowed: true })).toEqual({
      ok: true,
      fields: { announced_publicly: false, guests_allowed: false },
    });
  });
});

describe("audienceSummary", () => {
  const base = { guests_allowed: false, registration: "none", capacity: null, selection: "first_come" };

  it("is empty for a members-only event with no sign-up and no limit", () => {
    expect(audienceSummary(base)).toEqual([]);
  });

  it("describes sign-up, a limit and how places go", () => {
    expect(audienceSummary({ ...base, registration: "signup", capacity: 1, selection: "first_come" })).toEqual([
      "Sign-up required",
      "1 place",
      "First come, first served",
    ]);
  });

  it("shows places left, or sold out, when the count is known", () => {
    const e = { ...base, registration: "signup", capacity: 5, selection: "first_come" };
    expect(audienceSummary({ ...e, spotsLeft: 3 })).toEqual(["Sign-up required", "3 of 5 places left", "First come, first served"]);
    expect(audienceSummary({ ...e, spotsLeft: 0 })).toEqual(["Sign-up required", "Sold out!", "First come, first served"]);
    expect(audienceSummary({ ...e, spotsLeft: null })[1]).toBe("5 places");
  });

  it("leaves out how places go when nobody registers, or the mode is unknown", () => {
    expect(audienceSummary({ ...base, capacity: 20 })).toEqual(["20 places"]);
    expect(audienceSummary({ ...base, registration: "signup", capacity: 20, selection: "mystery" })).toEqual(["Sign-up required", "20 places"]);
  });
});

describe("showNoPaymentsLinkedNotice", () => {
  it("shows for a sign-up or application event with nothing linked", () => {
    expect(showNoPaymentsLinkedNotice("signup", 0, 0)).toBe(true);
    expect(showNoPaymentsLinkedNotice("application", 0, 0)).toBe(true);
  });

  it("hides for an event nobody registers for, or when anything is linked", () => {
    expect(showNoPaymentsLinkedNotice("none", 0, 0)).toBe(false);
    expect(showNoPaymentsLinkedNotice(undefined, 0, 0)).toBe(false);
    expect(showNoPaymentsLinkedNotice("signup", 1, 0)).toBe(false);
    expect(showNoPaymentsLinkedNotice("signup", 0, 2)).toBe(false);
  });

  it("waits until both counts are loaded", () => {
    expect(showNoPaymentsLinkedNotice("signup", null, 0)).toBe(false);
    expect(showNoPaymentsLinkedNotice("signup", 0, null)).toBe(false);
  });
});

describe("registersPeople", () => {
  it("is every registration mode but none", () => {
    expect(registersPeople("signup")).toBe(true);
    expect(registersPeople("application")).toBe(true);
    expect(registersPeople("none")).toBe(false);
    expect(registersPeople(null)).toBe(false);
  });
});
