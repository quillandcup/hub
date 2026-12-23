import { describe, expect, it } from "vitest";
import { ORG_TIMEZONE } from "@/lib/config";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { InMemoryKajabiEmailRepository } from "@/lib/data/kajabi-emails";
import {
  actionsOf,
  addOutcome,
  emptyTotals,
  formatTotals,
  parseAdminDateTime,
  parseCampaignPage,
  parseStats,
  saveBroadcastCapture,
  stripLinkSecrets,
  toBroadcastRow,
  toEventRows,
  type BroadcastCapture,
} from "@/lib/kajabi/email-broadcasts";

const NOW = new Date("2026-12-22T12:00:00Z");

const capture = (extra: Partial<BroadcastCapture> = {}): BroadcastCapture => ({
  item: { kajabiId: "1001", campaignId: "9001", title: "Internal name", status: "sent", sentLabel: "Sent December 15, 2026 09:12 AM" },
  preview: { subject: "A fake subject", previewText: "A fake preview" },
  bodyHtml: "<p>Hello</p>",
  stats: { send_count: 3 },
  eventsComplete: true,
  recipients: [
    { contactId: "11", email: "Ada@Example.com", actions: [], lastActivity: "Dec 15, 2026 9:20 AM" },
    { contactId: "12", email: "bo@example.com", actions: ["opened"], lastActivity: "Dec 15, 2026 10:15 AM" },
    { contactId: "13", email: "cy@example.com", actions: ["opened", "clicked"], lastActivity: "Dec 15, 2026 4:27 PM" },
    { contactId: "14", email: "di@example.com", actions: ["bounced"], lastActivity: "Dec 15, 2026 9:12 AM" },
    { contactId: "15", email: "ed@example.com", actions: ["opened", "unsubscribed"], lastActivity: "Dec 16, 2026 5:20 AM" },
  ],
  clicks: [{ url: "https://example.com/page?token=secret#x", email: "cy@example.com", contactId: "13", dateClicked: "Dec 15, 2026 at  4:27PM", clicks: 2 }],
  ...extra,
});

const find = (rows: ReturnType<typeof toEventRows>, email: string, type: string) => rows.find((r) => r.email === email && r.event_type === type);

describe("parseCampaignPage", () => {
  it("keeps broadcasts only, with their ids, internal name, status and the sent label", () => {
    const page = parseCampaignPage({
      page: 2,
      total_pages: 44,
      email_campaigns: [
        { id: 5, email_campaign_id: 9001, emailable_type: "EmailBroadcast", emailable_id: 1001, title: "Internal name", status: "sent", description: "Sent December 15, 2026 09:12 AM" },
        { id: 6, email_campaign_id: 9002, emailable_type: "EmailSequence", emailable_id: 2002, title: "A sequence", status: "active", description: "" },
        { emailable_type: "EmailBroadcast" },
        "junk",
      ],
    });
    expect(page).toEqual({
      page: 2,
      totalPages: 44,
      items: [{ kajabiId: "1001", campaignId: "9001", title: "Internal name", status: "sent", sentLabel: "Sent December 15, 2026 09:12 AM" }],
    });
  });

  it("answers an empty page for anything that is not a list", () => {
    expect(parseCampaignPage(null)).toEqual({ page: 1, totalPages: 1, items: [] });
    expect(parseCampaignPage({ email_campaigns: "no" }).items).toEqual([]);
  });
});

describe("parseStats", () => {
  it("maps campaign ids to their counts and ignores campaigns Kajabi has none for", () => {
    const stats = parseStats([
      { email_campaign_id: 1, stats: { send_count: 10 }, display_stats: true },
      { email_campaign_id: 2, stats: null },
    ]);
    expect([...stats.keys()]).toEqual(["1"]);
    expect(parseStats({ data: [] }).size).toBe(0);
    expect(parseStats("x").size).toBe(0);
  });
});

describe("parseAdminDateTime", () => {
  it("reads the admin's formats as wall-clock time in the zone, winter and summer", () => {
    expect(parseAdminDateTime("Dec 15, 2026 9:20 AM", ORG_TIMEZONE)?.toISOString()).toBe("2026-12-15T14:20:00.000Z");
    expect(parseAdminDateTime("Dec 15, 2026 at  4:27PM", ORG_TIMEZONE)?.toISOString()).toBe("2026-12-15T21:27:00.000Z");
    expect(parseAdminDateTime("Sent December 15, 2026 09:12 AM", ORG_TIMEZONE)?.toISOString()).toBe("2026-12-15T14:12:00.000Z");
    expect(parseAdminDateTime("Sent July 4, 2026 12:05 PM", ORG_TIMEZONE)?.toISOString()).toBe("2026-07-04T16:05:00.000Z");
    expect(parseAdminDateTime("Sent Sept 8, 2022 12:05 AM", ORG_TIMEZONE)?.toISOString()).toBe("2022-09-08T04:05:00.000Z");
  });

  it("is right on both sides of the daylight saving changes, whatever the machine's zone", () => {
    // Second Sunday of March 2026 is the 8th: 1:30 AM is still EST, 3:30 AM is EDT.
    expect(parseAdminDateTime("Mar 8, 2026 1:30 AM", ORG_TIMEZONE)?.toISOString()).toBe("2026-03-08T06:30:00.000Z");
    expect(parseAdminDateTime("Mar 8, 2026 3:30 AM", ORG_TIMEZONE)?.toISOString()).toBe("2026-03-08T07:30:00.000Z");
    // First Sunday of November 2026 is the 1st: 11:30 PM the night before is EDT, 9:30 AM is EST.
    expect(parseAdminDateTime("Oct 31, 2026 11:30 PM", ORG_TIMEZONE)?.toISOString()).toBe("2026-11-01T03:30:00.000Z");
    expect(parseAdminDateTime("Nov 1, 2026 9:30 AM", ORG_TIMEZONE)?.toISOString()).toBe("2026-11-01T14:30:00.000Z");
  });

  it("returns null for anything that is not a date and time", () => {
    expect(parseAdminDateTime(null, ORG_TIMEZONE)).toBeNull();
    expect(parseAdminDateTime("", ORG_TIMEZONE)).toBeNull();
    expect(parseAdminDateTime("Sent recently", ORG_TIMEZONE)).toBeNull();
    expect(parseAdminDateTime("Foo 15, 2026 9:20 AM", ORG_TIMEZONE)).toBeNull();
  });
});

describe("small helpers", () => {
  it("reads the action words of a cell", () => {
    expect(actionsOf("Opened Clicked")).toEqual(["opened", "clicked"]);
    expect(actionsOf("Hard Bounced")).toEqual(["bounced"]);
    expect(actionsOf("")).toEqual([]);
    expect(actionsOf(null)).toEqual([]);
  });

  it("strips the query string and fragment of a link, also from text that is not a URL", () => {
    expect(stripLinkSecrets("https://example.com/a/b?token=1#frag")).toBe("https://example.com/a/b");
    expect(stripLinkSecrets("not a url?x=1")).toBe("not a url");
  });
});

describe("toEventRows", () => {
  const rows = toEventRows(capture(), ORG_TIMEZONE);

  it("gives every recipient a sent event at the send time, and a delivered one unless they bounced", () => {
    expect(find(rows, "ada@example.com", "sent")).toMatchObject({ occurred_at: "2026-12-15T14:12:00.000Z", time_approximate: false, kajabi_contact_id: "11", link: "" });
    expect(find(rows, "ada@example.com", "delivered")).toMatchObject({ occurred_at: "2026-12-15T14:12:00.000Z", time_approximate: true });
    expect(find(rows, "di@example.com", "sent")).toBeDefined();
    expect(find(rows, "di@example.com", "delivered")).toBeUndefined();
  });

  it("times an open exactly only when it was the recipient's only activity, otherwise approximately", () => {
    expect(find(rows, "bo@example.com", "opened")).toMatchObject({ occurred_at: "2026-12-15T15:15:00.000Z", time_approximate: false });
    // cy also clicked at 4:27 PM: the open is before it, at the click time (the earliest time Kajabi gives), flagged.
    expect(find(rows, "cy@example.com", "opened")).toMatchObject({ occurred_at: "2026-12-15T21:27:00.000Z", time_approximate: true });
    // ed unsubscribed after opening: the latest activity is the unsubscribe, which is not the only one.
    expect(find(rows, "ed@example.com", "unsubscribed")).toMatchObject({ occurred_at: "2026-12-16T10:20:00.000Z", time_approximate: true });
    expect(find(rows, "di@example.com", "bounced")).toMatchObject({ occurred_at: "2026-12-15T14:12:00.000Z", time_approximate: false });
  });

  it("gives a click its own time, per link, without the link's query string or fragment, and the count", () => {
    expect(find(rows, "cy@example.com", "clicked")).toMatchObject({ link: "https://example.com/page", occurred_at: "2026-12-15T21:27:00.000Z", time_approximate: false, click_count: 2 });
  });

  it("falls back to one approximate click at the latest activity when the link report named nobody", () => {
    const without = toEventRows(capture({ clicks: [] }), ORG_TIMEZONE);
    expect(find(without, "cy@example.com", "clicked")).toMatchObject({ link: "", time_approximate: true, occurred_at: "2026-12-15T21:27:00.000Z" });
  });

  it("lower-cases addresses, folds several rows of one address into one set of events, and skips rows without an address", () => {
    const again = toEventRows(
      capture({
        recipients: [
          { contactId: "11", email: "Ada@Example.com", actions: [], lastActivity: "Dec 15, 2026 9:20 AM" },
          { contactId: "11", email: "ada@example.com", actions: ["opened"], lastActivity: "Dec 15, 2026 1:09 PM" },
          { contactId: null, email: "", actions: [], lastActivity: null },
        ],
        clicks: [],
      }),
      ORG_TIMEZONE,
    );
    expect(again.map((r) => `${r.email}:${r.event_type}`).sort()).toEqual(["ada@example.com:delivered", "ada@example.com:opened", "ada@example.com:sent"]);
    expect(find(again, "ada@example.com", "opened")).toMatchObject({ occurred_at: "2026-12-15T18:09:00.000Z", time_approximate: false });
  });

  it("uses the earliest recipient time, flagged approximate, when the list gave no send time", () => {
    const noLabel = toEventRows(capture({ item: { ...capture().item, sentLabel: null }, clicks: [] }), ORG_TIMEZONE);
    // The earliest activity among all recipients is the bounce at 9:12 AM.
    expect(find(noLabel, "ada@example.com", "sent")).toMatchObject({ occurred_at: "2026-12-15T14:12:00.000Z", time_approximate: true });
    expect(toEventRows(capture({ item: { ...capture().item, sentLabel: null }, recipients: [], clicks: [] }), ORG_TIMEZONE)).toEqual([]);
  });

  it("makes the same rows from the same capture, in the same order, with a hash that follows the content", () => {
    const again = toEventRows(capture(), ORG_TIMEZONE);
    expect(again).toEqual(rows);
    const later = toEventRows(capture({ recipients: [{ contactId: "12", email: "bo@example.com", actions: ["opened"], lastActivity: "Dec 15, 2026 10:16 AM" }], clicks: [] }), ORG_TIMEZONE);
    expect(find(later, "bo@example.com", "opened")!.content_hash).not.toBe(find(rows, "bo@example.com", "opened")!.content_hash);
  });

  it("keeps an event for someone who clicked but is not in the recipient list", () => {
    const only = toEventRows(capture({ recipients: [], clicks: capture().clicks }), ORG_TIMEZONE);
    expect(only.map((r) => r.event_type)).toEqual(["clicked"]);
  });
});

describe("toBroadcastRow", () => {
  it("reads the send time, hashes the body and changes its content hash with the content", () => {
    const row = toBroadcastRow(capture(), NOW, ORG_TIMEZONE);
    expect(row).toMatchObject({ kajabi_id: "1001", campaign_kajabi_id: "9001", subject: "A fake subject", preview_text: "A fake preview", sent_at: "2026-12-15T14:12:00.000Z", status: "sent" });
    expect(row.body_html_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(toBroadcastRow(capture(), new Date("2027-01-01T00:00:00Z"), ORG_TIMEZONE).content_hash).toBe(row.content_hash);
    expect(toBroadcastRow(capture({ bodyHtml: "<p>Changed</p>" }), NOW, ORG_TIMEZONE).content_hash).not.toBe(row.content_hash);
    expect(toBroadcastRow(capture({ bodyHtml: null }), NOW, ORG_TIMEZONE).body_html_hash).toBeNull();
    expect(toBroadcastRow(capture({ item: { ...capture().item, sentLabel: null } }), NOW, ORG_TIMEZONE).sent_at).toBeNull();
  });
});

describe("saveBroadcastCapture", () => {
  const setup = () => {
    const data = new InMemoryDataset();
    return { data, repo: new InMemoryKajabiEmailRepository(data) };
  };

  it("writes a new broadcast and its events, then writes nothing when it runs again with the same content", async () => {
    const { data, repo } = setup();
    const first = await saveBroadcastCapture(repo, capture(), NOW, ORG_TIMEZONE);
    expect(first.broadcast).toBe("inserted");
    expect(first.events).toMatchObject({ added: toEventRows(capture(), ORG_TIMEZONE).length, changed: 0, unchanged: 0, removed: 0 });
    const snapshot = JSON.stringify(data.kajabiEmailEvents) + JSON.stringify(data.kajabiEmailBroadcasts);

    const second = await saveBroadcastCapture(repo, capture(), new Date("2027-01-02T00:00:00Z"), ORG_TIMEZONE);
    expect(second.broadcast).toBe("unchanged");
    expect(second.events).toMatchObject({ added: 0, changed: 0, removed: 0 });
    expect(JSON.stringify(data.kajabiEmailEvents) + JSON.stringify(data.kajabiEmailBroadcasts)).toBe(snapshot);
  });

  it("changes only what changed, marks what Kajabi no longer lists as deleted, and restores it when it returns", async () => {
    const { data, repo } = setup();
    await saveBroadcastCapture(repo, capture(), NOW, ORG_TIMEZONE);
    const smaller = capture({ recipients: capture().recipients.filter((r) => r.email !== "bo@example.com"), preview: { subject: "A new fake subject", previewText: null } });
    const outcome = await saveBroadcastCapture(repo, smaller, NOW, ORG_TIMEZONE);
    expect(outcome.broadcast).toBe("updated");
    expect(outcome.events?.removed).toBe(3);
    expect(data.kajabiEmailEvents.filter((e) => e.email === "bo@example.com").every((e) => e.deleted_at !== null)).toBe(true);
    expect(data.kajabiEmailEvents.filter((e) => e.email !== "bo@example.com").every((e) => e.deleted_at === null)).toBe(true);

    const back = await saveBroadcastCapture(repo, capture(), NOW, ORG_TIMEZONE);
    expect(back.events?.changed).toBe(3);
    expect(data.kajabiEmailEvents.every((e) => e.deleted_at === null)).toBe(true);
  });

  it("writes nothing on a dry run, but reports what it would do", async () => {
    const { data, repo } = setup();
    const outcome = await saveBroadcastCapture(repo, capture(), NOW, ORG_TIMEZONE, { dryRun: true });
    expect(outcome.broadcast).toBe("inserted");
    expect(outcome.events?.added).toBeGreaterThan(0);
    expect(data.kajabiEmailBroadcasts).toEqual([]);
    expect(data.kajabiEmailEvents).toEqual([]);
  });

  it("leaves the stored events alone when the recipients were not read", async () => {
    const { data, repo } = setup();
    await saveBroadcastCapture(repo, capture(), NOW, ORG_TIMEZONE);
    const before = data.kajabiEmailEvents.length;
    const outcome = await saveBroadcastCapture(repo, capture({ recipients: [], clicks: [], eventsComplete: false, stats: { send_count: 4 } }), NOW, ORG_TIMEZONE);
    expect(outcome).toEqual({ broadcast: "updated", events: null });
    expect(data.kajabiEmailEvents).toHaveLength(before);
    expect(data.kajabiEmailEvents.every((e) => e.deleted_at === null)).toBe(true);
  });

  it("restores a broadcast that had been marked deleted", async () => {
    const { data, repo } = setup();
    await saveBroadcastCapture(repo, capture(), NOW, ORG_TIMEZONE);
    await repo.softDeleteBroadcastsExcept([], NOW.toISOString());
    expect(data.kajabiEmailBroadcasts[0].deleted_at).not.toBeNull();
    expect((await saveBroadcastCapture(repo, capture(), NOW, ORG_TIMEZONE)).broadcast).toBe("updated");
    expect(data.kajabiEmailBroadcasts[0].deleted_at).toBeNull();
  });
});

describe("run totals", () => {
  it("adds outcomes and says them in counts only", () => {
    const totals = emptyTotals();
    addOutcome(totals, { broadcast: "inserted", events: { added: 3, changed: 1, unchanged: 0, removed: 2 } });
    addOutcome(totals, { broadcast: "unchanged", events: null });
    totals.broadcasts.failed++;
    expect(formatTotals(totals, false)).toBe("broadcasts: 1 new, 0 updated, 1 unchanged, 1 failed; events: 3 new, 1 changed, 0 unchanged, 2 removed.");
    expect(formatTotals(totals, true)).toMatch(/^Dry run, nothing written\. Would be: broadcasts:/);
  });
});
