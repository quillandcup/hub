import { describe, expect, it } from "vitest";
import { COMMUNITY } from "@/lib/data/profiles/community";
import { attendanceRows, type PrickleSlot } from "@/tests/demo/attendance";
import { demoEvents } from "@/tests/demo/personas";
import { DRIFTED_RATE, IDEAL_HEDGIE_TAG, OUTREACH_TOUCHES_TODAY, SHOWCASE_COUNTS, SHOWCASE_TOTAL, hostPool, kindAt, showcaseCast } from "@/tests/demo/showcase-cast";
import { CLOCK_SLOTS, SHOWCASE_DAYS_BACK, busyFrom, clockHost, clockKey, isClockKey, hourOfKey, showcaseEvents, targetAttendance, POPULAR_HOST, PEAK_SHARE } from "@/tests/demo/showcase-events";
import { otherProgress, roundGoal, scatter, showcaseProgress, wordsThrough } from "@/tests/demo/showcase-progress";
import {
  BILLING_INTERVAL_DAYS,
  MEMBERSHIP_OFFER,
  SHOWCASE_MEMBER_EMAIL,
  SHOWCASE_TIMELINE,
  daysAgoIso,
  invoiceDays,
  kajabiInputs,
  kajabiRows,
  stintsFor,
  stripeRows,
  type BillingSpec,
} from "@/tests/demo/showcase-rows";
import { COMMENTS } from "@/tests/demo/showcase-courses";

const NOW = new Date("2026-11-29T15:00:00Z");

describe("the showcase cast", () => {
  const cast = showcaseCast();

  it("is the same every time and as big as its counts say", () => {
    expect(showcaseCast()).toEqual(cast);
    expect(cast).toHaveLength(SHOWCASE_TOTAL);
    for (const kind of Object.keys(SHOWCASE_COUNTS) as (keyof typeof SHOWCASE_COUNTS)[]) {
      expect(cast.filter((m) => m.kind === kind)).toHaveLength(SHOWCASE_COUNTS[kind]);
    }
  });

  it("invents everyone: unique example.com addresses and names, none shared with the demo profile", () => {
    const emails = cast.map((m) => m.email);
    expect(new Set(emails).size).toBe(emails.length);
    expect(new Set(cast.map((m) => m.name)).size).toBe(cast.length);
    expect(emails.every((e) => /^[a-z.]+@example\.com$/.test(e))).toBe(true);
    const profile = new Set(COMMUNITY.people.flatMap((p) => [p.email, p.name]));
    expect(cast.some((m) => profile.has(m.email) || profile.has(m.name))).toBe(false);
  });

  it("walks the kinds in order and refuses an index past the end", () => {
    expect(kindAt(0)).toBe("active");
    expect(kindAt(SHOWCASE_TOTAL - 1)).toBe("lead");
    expect(() => kindAt(SHOWCASE_TOTAL)).toThrow(/No showcase member/);
  });

  it("gives every active member a join date and a rate skewed low, newcomers included", () => {
    const active = cast.filter((m) => m.kind === "active");
    expect(active.every((m) => m.joinedDaysAgo > 0 && (m.rate === DRIFTED_RATE || (m.rate >= 0.06 && m.rate <= 0.32)))).toBe(true);
    expect(active.filter((m) => m.joinedDaysAgo <= 35).length).toBeGreaterThan(3);
    // Someone who left and came back, with a gap that is real (the first stint ended before the second began).
    const back = active.filter((m) => m.resubscribed);
    expect(back.length).toBeGreaterThan(0);
    for (const m of back) {
      expect(m.resubscribed!.firstEndedDaysAgo).toBeLessThan(m.joinedDaysAgo);
      expect(m.resubscribed!.backDaysAgo).toBeLessThan(m.resubscribed!.firstEndedDaysAgo);
    }
  });

  it("has hiatuses that end soon, far off, never, and already (the welcome-back list)", () => {
    const ends = cast.filter((m) => m.kind === "hiatus").map((m) => m.hiatus!.endsInDays);
    expect(ends).toEqual([6, 17, 25, null]);
    expect(cast.filter((m) => m.kind === "returned").every((m) => (m.hiatus!.endsInDays ?? 1) < 0)).toBe(true);
  });

  it("makes leads for outreach: tagged, with a handle, a rating and touches, and the cold ones sometimes untouched", () => {
    const leads = cast.filter((m) => m.kind === "lead");
    const tagged = leads.filter((m) => m.tags.includes(IDEAL_HEDGIE_TAG));
    expect(tagged.length).toBeGreaterThan(OUTREACH_TOUCHES_TODAY);
    expect(tagged.every((m) => m.outreach && m.instagram?.endsWith(".writes"))).toBe(true);
    const status = (s: string) => tagged.filter((m) => m.outreach?.status === s).length;
    expect(status("hot")).toBe(3);
    expect(status("warm")).toBe(7);
    expect(status("cold")).toBe(tagged.length - 10);
    expect(tagged.filter((m) => m.outreach?.status === "cold" && m.outreach.touchedDaysAgo.length === 0).length).toBeGreaterThan(0);
    // Touches are listed soonest first.
    for (const m of tagged) expect([...m.outreach!.touchedDaysAgo].sort((a, b) => a - b)).toEqual(m.outreach!.touchedDaysAgo);
    expect(leads.filter((m) => !m.tags.length && m.outreach)).toHaveLength(0);
  });

  it("lets former members be reached too, with a handle", () => {
    const former = cast.filter((m) => m.kind === "cancelled");
    expect(former.every((m) => m.endedDaysAgo !== undefined && m.joinedDaysAgo > m.endedDaysAgo && m.instagram)).toBe(true);
  });
});

describe("the Kajabi rows", () => {
  it("makes a stint per membership: running, ended, or two with a gap, and none for a lead", () => {
    expect(stintsFor({ kind: "lead", joinedDaysAgo: 30 })).toEqual([]);
    expect(stintsFor({ kind: "active", joinedDaysAgo: 30 })).toEqual([{ startDaysAgo: 30, endDaysAgo: null }]);
    expect(stintsFor({ kind: "cancelled", joinedDaysAgo: 400, endedDaysAgo: 90 })).toEqual([{ startDaysAgo: 400, endDaysAgo: 90 }]);
    expect(stintsFor({ kind: "active", joinedDaysAgo: 500, resubscribed: { firstEndedDaysAgo: 300, backDaysAgo: 240 } })).toEqual([
      { startDaysAgo: 500, endDaysAgo: 300 },
      { startDaysAgo: 240, endDaysAgo: null },
    ]);
  });

  const input = (over: object = {}) => ({ key: "a", name: "Ada Example", email: "ada@example.com", bio: "Hi", tags: ["Ideal Hedgie"], createdDaysAgo: 10, stints: [], ...over });

  it("writes a contact for everyone, and a customer and purchases only for people who subscribed", () => {
    const rows = kajabiRows([input({ instagram: "ada.writes" }), input({ key: "b", email: "b@example.com", stints: [{ startDaysAgo: 100, endDaysAgo: 40 }, { startDaysAgo: 20, endDaysAgo: null }] })], NOW);
    expect(rows.offers).toHaveLength(1);
    expect(rows.contacts).toHaveLength(2);
    expect(rows.customers.map((c) => c.email)).toEqual(["b@example.com"]);
    expect(rows.purchases.map((p) => [p.kajabi_purchase_id, p.status, p.deactivated_at === null])).toEqual([
      ["demo-purchase-b-1", "canceled", false],
      ["demo-purchase-b-2", "active", true],
    ]);
    expect(rows.contacts[0].data).toMatchObject({ tags: ["Ideal Hedgie"], attributes: { custom_1: "ada.writes" } });
    expect(rows.purchases.every((p) => p.kajabi_offer_id === MEMBERSHIP_OFFER.id && p.effective_start_at === p.created_at_kajabi)).toBe(true);
  });

  it("writes only the purchases for a member whose contact and customer exist already, under their ids", () => {
    const rows = kajabiRows([input({ purchasesOnly: true, contactId: "c1", customerId: "k1", stints: [{ startDaysAgo: 5, endDaysAgo: null }] })], NOW);
    expect(rows.contacts).toEqual([]);
    expect(rows.customers).toEqual([]);
    expect(rows.purchases[0]).toMatchObject({ kajabi_customer_id: "k1" });
  });

  it("builds the inputs of the whole demo: the admin is staff and has none, the demo member only purchases, the showcase member has two stints", () => {
    const inputs = kajabiInputs(showcaseCast());
    const admin = COMMUNITY.people.find((p) => p.role === "admin")!;
    expect(inputs.some((i) => i.email === admin.email)).toBe(false);
    expect(inputs).toHaveLength(COMMUNITY.people.length - 1 + SHOWCASE_TOTAL);
    expect(inputs.find((i) => i.email === "maya.example@example.com")).toMatchObject({ purchasesOnly: true, contactId: "demo-kajabi-maya" });
    const showcase = inputs.find((i) => i.email === SHOWCASE_MEMBER_EMAIL)!;
    expect(showcase.stints).toEqual([SHOWCASE_TIMELINE.firstStint, SHOWCASE_TIMELINE.secondStint]);
    expect(showcase.createdDaysAgo).toBe(SHOWCASE_TIMELINE.contactDaysAgo);
  });

  it("keeps the showcase timeline in order: stint, gap, cohort, gap, stint, hiatus inside the second stint", () => {
    const t = SHOWCASE_TIMELINE;
    expect(t.contactDaysAgo).toBeGreaterThan(t.firstStint.startDaysAgo);
    expect(t.firstStint.endDaysAgo).toBeGreaterThan(t.cohort.startsDaysAgo);
    expect(t.cohort.endsDaysAgo).toBeGreaterThan(t.secondStint.startDaysAgo);
    expect(t.hiatus.startedDaysAgo).toBeLessThan(t.secondStint.startDaysAgo);
    expect(t.hiatus.endedDaysAgo).toBeGreaterThan(0);
  });
});

describe("the Stripe billing", () => {
  it("makes an invoice a month apart, none after the stint ends, and none inside a paused span", () => {
    const stint = { startDaysAgo: 100, endDaysAgo: null };
    expect(invoiceDays(stint, [])).toEqual([100, 70, 40, 10]);
    expect(invoiceDays({ startDaysAgo: 100, endDaysAgo: 40 }, [])).toEqual([100, 70]);
    expect(invoiceDays(stint, [[75, 65]])).toEqual([100, 40, 10]);
    expect(invoiceDays({ startDaysAgo: 5, endDaysAgo: 5 }, [])).toEqual([]);
    expect(BILLING_INTERVAL_DAYS).toBe(30);
  });

  const spec = (over: Partial<BillingSpec> = {}): BillingSpec => ({
    customerId: "cus_x",
    email: "a@example.com",
    name: "Ada",
    stints: [{ startDaysAgo: 150, endDaysAgo: 60 }, { startDaysAgo: 40, endDaysAgo: null }],
    pausedDaysAgo: [],
    oneOffs: [{ daysAgo: 55, cents: 45_000, description: "A program" }],
    failedThenPaidIndex: 1,
    partlyRefundedIndex: 0,
    refundedCents: 1000,
    ...over,
  });

  it("bills each stint, retries one invoice after a declined card, refunds part of another and takes one-off payments", () => {
    const rows = stripeRows(spec(), NOW);
    expect(rows.subscriptions.map((s) => [s.status, s.canceled_at === null])).toEqual([["canceled", false], ["active", true]]);
    // 150, 120, 90 in the first stint; 40, 10 in the second.
    expect(rows.invoices).toHaveLength(5);
    expect(rows.invoices.map((i) => i.billing_reason)).toEqual(["subscription_create", "subscription_cycle", "subscription_cycle", "subscription_create", "subscription_cycle"]);
    expect(rows.invoices[1]).toMatchObject({ attempt_count: 2 });
    expect(rows.invoices[0]).toMatchObject({ attempt_count: 1 });
    const declined = rows.charges.filter((c) => c.status === "failed");
    expect(declined).toHaveLength(1);
    expect(declined[0]).toMatchObject({ failure_code: "card_declined", stripe_invoice_id: rows.invoices[1].stripe_invoice_id });
    expect(rows.charges.find((c) => c.amount_refunded === 1000)).toMatchObject({ stripe_invoice_id: rows.invoices[0].stripe_invoice_id });
    const oneOff = rows.charges.filter((c) => c.stripe_invoice_id === null);
    expect(oneOff).toHaveLength(1);
    expect(oneOff[0]).toMatchObject({ amount: 45_000, description: "A program" });
    // The paid retry lands three days after the invoice.
    const retried = rows.invoices[1];
    expect(new Date(retried.paid_at as string).getTime() - new Date(retried.created_at_stripe as string).getTime()).toBe(3 * 86_400_000);
  });

  it("matches a Kajabi stint by the same start instant, so the history lines up", () => {
    const s = spec({ stints: [{ startDaysAgo: 150, endDaysAgo: null }], oneOffs: [], failedThenPaidIndex: -1, partlyRefundedIndex: -1 });
    const rows = stripeRows(s, NOW);
    const kajabi = kajabiRows([{ key: "a", name: "Ada", email: "a@example.com", bio: "", tags: [], createdDaysAgo: 160, stints: s.stints }], NOW);
    expect(rows.subscriptions[0].created_at_stripe).toBe(kajabi.purchases[0].created_at_kajabi);
    expect(rows.charges.every((c) => c.status === "succeeded")).toBe(true);
    expect(rows.customer).toMatchObject({ stripe_customer_id: "cus_x", email: "a@example.com" });
    expect(daysAgoIso(NOW, 1)).toBe("2026-11-28T15:00:00.000Z");
  });

  it("never uses an id that looks like a real Stripe object's", () => {
    const rows = stripeRows(spec(), NOW);
    const ids = [...rows.invoices.map((i) => i.stripe_invoice_id), ...rows.charges.map((c) => c.stripe_charge_id), ...rows.subscriptions.map((s) => s.stripe_subscription_id)] as string[];
    expect(ids.every((id) => /^(in|ch|sub)_demo/.test(id))).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("the showcase calendar", () => {
  const weekday = 0; // a Sunday
  const base = demoEvents(weekday);
  const events = showcaseEvents(weekday, base, COMMUNITY.weeklyPattern);
  const progress = events.filter((e) => e.summary.startsWith("Progress Prickle"));

  it("reaches back three months, has unique keys and keeps every base event unless a past host changed", () => {
    expect(Math.min(...events.map((e) => e.dayOffset))).toBe(-SHOWCASE_DAYS_BACK);
    expect(new Set(events.map((e) => e.key)).size).toBe(events.length);
    const keys = new Set(events.map((e) => e.key));
    expect(base.every((b) => keys.has(b.key))).toBe(true);
    expect(events.filter((e) => e.dayOffset >= 0).length).toBeGreaterThan(base.filter((b) => b.dayOffset >= 0).length - 1);
  });

  it("varies the Progress Prickle's hosts and slots in the past, and keeps the upcoming regulars", () => {
    const hostOfEvent = (e: { summary: string }) => e.summary.split(" w/")[1];
    const pastHosts = new Set(progress.filter((e) => e.dayOffset < 0).map(hostOfEvent));
    expect(pastHosts.size).toBeGreaterThanOrEqual(6);
    const slots = new Set(progress.map((e) => `${(((weekday + e.dayOffset) % 7) + 7) % 7}-${e.startLocal}`));
    expect(slots.size).toBe(5);
    const upcomingMondays = progress.filter((e) => e.dayOffset >= 0 && e.startLocal === "09:00");
    expect(new Set(upcomingMondays.map(hostOfEvent))).toEqual(new Set(["Hazel Hosting"]));
  });

  it("leaves other prickle types alone", () => {
    const sprint = events.filter((e) => e.summary.startsWith("Sprint"));
    expect(sprint.every((e) => /^Sprint Prickle w\/(Julia Sample|Hazel Hosting)$/.test(e.summary))).toBe(true);
  });

  const full = showcaseEvents(weekday, base, COMMUNITY.weeklyPattern, hostPool());

  it("decides how many people each prickle draws, in the bands the calendar's shading shows", () => {
    const counts = full.map((e) => targetAttendance(e.key, e.summary)).filter((n): n is number => n !== null);
    expect(counts).toHaveLength(full.length);
    const share = (test: (n: number) => boolean) => counts.filter(test).length / counts.length;
    // Light steps (1 to 6) are most blocks, 7 to 10 a few, 11 and over are the Educational ones and a rare peak.
    expect(share((n) => n <= 6)).toBeGreaterThan(0.75);
    expect(share((n) => n >= 7 && n <= 10)).toBeGreaterThan(0.01);
    expect(share((n) => n >= 11)).toBeLessThan(0.15);
    expect(Math.max(...counts)).toBeLessThanOrEqual(20);
    expect(Math.min(...counts)).toBeGreaterThanOrEqual(1);
  });

  it("draws 10 to 20 to an Educational prickle, 1 to 3 overnight, and a Progress Prickle's peak only for the most popular host and rarely", () => {
    const edu = full.filter((e) => e.summary.startsWith("Educational"));
    expect(edu.length).toBeGreaterThan(20);
    for (const e of edu) expect(targetAttendance(e.key, e.summary)).toBeGreaterThanOrEqual(10), expect(targetAttendance(e.key, e.summary)).toBeLessThanOrEqual(20);
    const night = full.filter((e) => [0, 1, 23].includes(Number(e.startLocal.slice(0, 2))));
    expect(night.length).toBeGreaterThan(10);
    expect(night.every((e) => (targetAttendance(e.key, e.summary) ?? 0) <= 4)).toBe(true);
    const progress = full.filter((e) => e.summary.startsWith("Progress"));
    const peaks = progress.filter((e) => (targetAttendance(e.key, e.summary) ?? 0) >= 11);
    expect(peaks.length).toBeGreaterThan(0);
    expect(peaks.every((e) => e.summary.endsWith(`w/${POPULAR_HOST}`))).toBe(true);
    expect(peaks.length / progress.filter((e) => e.summary.endsWith(`w/${POPULAR_HOST}`)).length).toBeLessThan(PEAK_SHARE * 2.5);
    // A day in the middle of the busy hours beats one in the small hours.
    expect(targetAttendance("dc-3-0900", "Open Table w/Nobody") ?? 0).toBeGreaterThan(targetAttendance("dc-3-0100", "Open Table w/Nobody") ?? 99);
  });

  it("reads the hour of a calendar key, and knows nothing of any other", () => {
    expect(hourOfKey("d-3-0930")).toBe(9);
    expect(hourOfKey("dc12-2300")).toBe(23);
    expect(hourOfKey("demo-live")).toBeNull();
    expect(targetAttendance("live-now", "Progress Prickle w/Hazel Hosting")).toBeNull();
  });

  it("draws exactly as many as it is told to, the host first, by weight, and the same people every time", () => {
    const slot: PrickleSlot = { key: "d-3-0900", summary: "Progress Prickle w/Hazel Hosting", start: new Date("2026-11-01T14:00:00Z"), end: new Date("2026-11-01T15:00:00Z") };
    const joined = new Date("2025-01-01");
    const people = [
      { name: "Hazel Hosting", email: "h@example.com", joinedAt: joined, rate: 0.1 },
      ...Array.from({ length: 40 }, (_, i) => ({ name: `P${i}`, email: `p${i}@example.com`, joinedAt: joined, rate: i < 5 ? 0 : i < 10 ? 1000 : 1 })),
      { name: "Late Joiner", email: "late@example.com", joinedAt: new Date("2026-12-01"), rate: 50 },
    ];
    const who = (n: number) => attendanceRows([slot], people, NOW, "1", undefined, () => n).map((r) => r.email);
    expect(new Set(who(6)).size).toBe(6);
    expect(who(6)).toContain("h@example.com");
    expect(new Set(who(1))).toEqual(new Set(["h@example.com"]));
    expect(who(6)).toEqual(who(6));
    // Nobody with no weight, and nobody who had not joined, ever comes; heavy weights come first.
    const many = new Set(who(35));
    expect([...many].some((e) => ["p0", "p1", "p2", "p3", "p4"].some((p) => e === `${p}@example.com`))).toBe(false);
    expect(many.has("late@example.com")).toBe(false);
    expect(new Set(who(6).filter((e) => e.startsWith("p"))).size).toBe(5);
    const heavy = who(6).filter((e) => /^p([5-9])@/.test(e)).length;
    expect(heavy).toBeGreaterThanOrEqual(4);
    // A prickle with no target keeps the chance-based crowd.
    expect(new Set(attendanceRows([slot], people, NOW, "1", () => 0).map((r) => r.email))).toEqual(new Set(["h@example.com"]));
  });
});

describe("the round-the-clock calendar", () => {
  const weekday = 0;
  const base = demoEvents(weekday);
  const pool = hostPool();
  const events = showcaseEvents(weekday, base, COMMUNITY.weeklyPattern, pool);
  const clock = events.filter((e) => isClockKey(e.key));
  const weekdayOf = (offset: number) => (((weekday + offset) % 7) + 7) % 7;
  const hourOf = (e: { startLocal: string }) => Number(e.startLocal.slice(0, 2));

  it("starts prickles in most hours of the day and leaves a few empty, so the clock tells a true story", () => {
    const hours = new Set(events.map(hourOf));
    expect([...hours].sort((a, b) => a - b)).toEqual(Array.from({ length: 24 }, (_, h) => h).filter((h) => ![2, 3, 4].includes(h)));
    expect(CLOCK_SLOTS.every((s) => s.weekdays.every((d) => d >= 0 && d <= 6))).toBe(true);
  });

  it("covers every hour on some days and not all: coverage by hour is a spread, not a solid block", () => {
    const days = new Set(events.map((e) => e.dayOffset));
    const coverage = (h: number) => new Set(events.filter((e) => hourOf(e) === h).map((e) => e.dayOffset)).size / days.size;
    expect(coverage(6)).toBeGreaterThan(0.8);
    expect(coverage(1)).toBeLessThan(0.35);
    expect(coverage(1)).toBeGreaterThan(0);
    const spread = new Set(Array.from({ length: 24 }, (_, h) => Math.round(coverage(h) * 5)));
    expect(spread.size).toBeGreaterThanOrEqual(4);
  });

  it("never puts two prickles on top of each other, and gives each a host from the pool or the regular schedule", () => {
    for (const offset of new Set(events.map((e) => e.dayOffset))) {
      const day = events.filter((e) => e.dayOffset === offset).map((e) => [hourOf(e) * 60 + Number(e.startLocal.slice(3)), e.minutes]);
      day.sort((a, b) => a[0] - b[0]);
      for (let i = 1; i < day.length; i++) expect(day[i][0]).toBeGreaterThanOrEqual(day[i - 1][0] + day[i - 1][1]);
    }
    expect(new Set(events.map((e) => e.key)).size).toBe(events.length);
    expect(clock.every((e) => pool.includes(e.summary.split(" w/")[1]))).toBe(true);
  });

  it("makes each slot's hosts take turns, three at a time, and wraps the pool", () => {
    expect([0, 1, 2, 3].map((w) => clockHost(["a", "b", "c", "d"], 0, w))).toEqual(["a", "b", "c", "a"]);
    expect(clockHost(["a", "b", "c", "d"], 1, 0)).toBe("d");
    expect(clockHost(["a", "b", "c", "d"], 0, -1)).toBe("c");
    expect(new Set(clock.filter((e) => e.startLocal === "20:00").map((e) => e.summary.split(" w/")[1])).size).toBeGreaterThanOrEqual(3);
  });

  it("keeps clear of an Events item: a day it holds whole gets none, an hour it holds gets none", () => {
    const offset = -10;
    const day = weekdayOf(offset);
    const blocked = showcaseEvents(weekday, base, COMMUNITY.weeklyPattern, pool, busyFrom([{ dayOffset: offset, startLocal: "00:00", days: 1 }]));
    expect(blocked.filter((e) => isClockKey(e.key) && e.dayOffset === offset)).toHaveLength(0);
    expect(clock.filter((e) => e.dayOffset === offset).length).toBeGreaterThan(0);
    expect(busyFrom([{ dayOffset: 3, startLocal: "14:00" }, { dayOffset: 5, startLocal: "00:00", days: 2 }])).toEqual([
      { dayOffset: 3, startLocal: "14:00", minutes: 60 },
      { dayOffset: 5, startLocal: "00:00", minutes: 1440 },
      { dayOffset: 6, startLocal: "00:00", minutes: 1440 },
    ]);
    expect(day).toBeGreaterThanOrEqual(0);
  });

  it("keeps the showcase cast's hosts to people who come often, and a share of members who have drifted away", () => {
    const cast = showcaseCast();
    expect(hostPool(cast, 3)).toHaveLength(3);
    expect(hostPool(cast).every((name) => !COMMUNITY.people.some((p) => p.name === name))).toBe(true);
    const drifted = cast.filter((m) => m.kind === "active" && m.rate === DRIFTED_RATE);
    const active = cast.filter((m) => m.kind === "active");
    expect(drifted.length / active.length).toBeGreaterThan(0.05);
    expect(drifted.length / active.length).toBeLessThan(0.2);
    expect(hostPool(cast).some((name) => drifted.some((m) => m.name === name))).toBe(false);
  });
});

describe("the showcase progress", () => {
  it("scatters neighbouring keys, stays in [0, 1) and repeats", () => {
    expect(scatter("a|1")).toBe(scatter("a|1"));
    const values = Array.from({ length: 40 }, (_, i) => scatter(`k|${i}`));
    expect(values.every((v) => v >= 0 && v < 1)).toBe(true);
    // Not a smooth ramp: neighbours go both up and down.
    const ups = values.slice(1).filter((v, i) => v > values[i]).length;
    expect(ups).toBeGreaterThan(10);
    expect(ups).toBeLessThan(30);
  });

  it("logs most days with rests, in a believable range", () => {
    const progress = showcaseProgress();
    expect(progress.length).toBeGreaterThan(35);
    expect(progress.length).toBeLessThan(70);
    expect(progress.every((p) => p.amount >= 250 && p.amount <= 1250 && p.daysAgo >= 1 && p.daysAgo <= 70)).toBe(true);
    expect(new Set(progress.map((p) => p.daysAgo)).size).toBe(progress.length);
    expect(showcaseProgress(0)).toEqual([]);
  });

  it("adds words up to a day, and rounds goals the way a person would", () => {
    const p = [{ daysAgo: 10, amount: 100 }, { daysAgo: 5, amount: 200 }, { daysAgo: 1, amount: 400 }];
    expect(wordsThrough(p, 5)).toBe(300);
    expect(wordsThrough(p, 0)).toBe(700);
    expect(wordsThrough(p, 11)).toBe(0);
    expect(roundGoal(26_480, "down")).toBe(26_000);
    expect(roundGoal(26_480, "up")).toBe(27_000);
    expect(roundGoal(27_000, "up")).toBe(27_000);
  });

  it("gives the other members a few entries each inside the last thirty days", () => {
    const entries = otherProgress("ada");
    expect(entries).toHaveLength(8);
    expect(entries.every((e) => e.daysAgo >= 1 && e.daysAgo <= 30 && e.amount >= 200 && e.amount <= 1300)).toBe(true);
    expect(otherProgress("ada", 3)).toHaveLength(3);
  });
});

describe("the lesson conversation", () => {
  it("is written by people of the demo profile, and every reply follows the comment it answers", () => {
    const emails = new Set(COMMUNITY.people.map((p) => p.email));
    expect(COMMENTS.every((c) => emails.has(c.by))).toBe(true);
    const seen = new Set<string>();
    for (const c of COMMENTS) {
      if (c.replyTo) expect(seen.has(c.replyTo)).toBe(true);
      seen.add(c.key);
    }
    expect(COMMENTS.filter((c) => c.staff).every((c) => COMMUNITY.people.find((p) => p.email === c.by)?.role === "admin")).toBe(true);
  });
});
