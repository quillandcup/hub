import { describe, expect, it } from "vitest";
import {
  captureBroadcast,
  EmailSessionExpiredError,
  listSentBroadcasts,
  parseClickReport,
  parseLinkReport,
  parsePreviewPage,
  parseRecipientPage,
  readClicks,
  readRecipients,
  type AdminSession,
} from "@/lib/kajabi/email-broadcasts-fetch";

const row = (contact: string, name: string, email: string, actions: string, when: string) => `
  <pds-table-row id="shared">
    <pds-table-cell><a href="/admin/contacts/${contact}">${name}</a></pds-table-cell>
    <pds-table-cell><a href="/admin/contacts/${contact}">${email}</a></pds-table-cell>
    <pds-table-cell>${actions}</pds-table-cell>
    <pds-table-cell>${when}</pds-table-cell>
  </pds-table-row>`;
const table = (rows: string[]) => `<html><body><script>var x = "ghost@example.com";</script><pds-table><pds-table-head>
  <pds-table-head-cell>Name</pds-table-head-cell><pds-table-head-cell>Email</pds-table-head-cell>
  <pds-table-head-cell>Actions</pds-table-head-cell><pds-table-head-cell>Last Activity</pds-table-head-cell>
  </pds-table-head><pds-table-body>${rows.join("")}</pds-table-body></pds-table></body></html>`;

describe("parsePreviewPage", () => {
  it("reads the subject and the preview text that follow their labels", () => {
    const html = `<body><script>Subject: ignore me</script><div><b>To:</b><span>ada@example.com</span><b>Subject:</b><span> A fake subject </span>
      <b>Preview Text:</b><span>A fake preview</span></div></body>`;
    expect(parsePreviewPage(html)).toEqual({ subject: "A fake subject", previewText: "A fake preview" });
  });

  it("answers null for a label with no value, one that is missing, and a value that is the next label", () => {
    expect(parsePreviewPage("<body><b>Subject:</b><b>Preview Text:</b></body>")).toEqual({ subject: null, previewText: null });
    expect(parsePreviewPage("<body><p>nothing</p></body>")).toEqual({ subject: null, previewText: null });
  });
});

describe("parseRecipientPage", () => {
  it("reads each row's contact id, address, actions and last activity, by their column heads, ignoring text in scripts", () => {
    const rows = parseRecipientPage(
      table([row("11", "Ada Example", "ada@example.com", "", "Dec 15, 2026 9:20 AM"), row("12", "Bo Example", "bo@example.com", "Opened Clicked", "Dec 15, 2026 10:15 AM")]),
    );
    expect(rows).toEqual([
      { contactId: "11", email: "ada@example.com", actions: [], lastActivity: "Dec 15, 2026 9:20 AM" },
      { contactId: "12", email: "bo@example.com", actions: ["opened", "clicked"], lastActivity: "Dec 15, 2026 10:15 AM" },
    ]);
  });

  it("finds columns that moved, and skips a row with no address", () => {
    const html = `<pds-table-head-cell>Last Activity</pds-table-head-cell><pds-table-head-cell>Email</pds-table-head-cell><pds-table-head-cell>Actions</pds-table-head-cell>
      <pds-table-row><pds-table-cell>Dec 15, 2026 9:20 AM</pds-table-cell><pds-table-cell>ada@example.com</pds-table-cell><pds-table-cell>Bounced</pds-table-cell></pds-table-row>
      <pds-table-row><pds-table-cell>Dec 15, 2026 9:20 AM</pds-table-cell><pds-table-cell>(deleted contact)</pds-table-cell><pds-table-cell></pds-table-cell></pds-table-row>`;
    expect(parseRecipientPage(html)).toEqual([{ contactId: null, email: "ada@example.com", actions: ["bounced"], lastActivity: "Dec 15, 2026 9:20 AM" }]);
  });

  it("answers no rows for a page without a table", () => {
    expect(parseRecipientPage("<html><body>Nothing here</body></html>")).toEqual([]);
  });
});

describe("click reports", () => {
  it("reads the links and, per link, who clicked and when, with the cursor", () => {
    expect(parseClickReport({ reports: [{ url: "https://example.com/a", total_clicks: 3 }, { total_clicks: 1 }], page_after: null })).toEqual({ urls: ["https://example.com/a"], pageAfter: null });
    expect(parseClickReport(null)).toEqual({ urls: [], pageAfter: null });
    expect(
      parseLinkReport({ url: "x", contacts: [{ id: 13, name: "Cy", email: "cy@example.com", dateClicked: "Dec 15, 2026 at  4:27PM", clicks: 2 }, { id: 14, email: null }], page_after: "abc" }, "https://example.com/a"),
    ).toEqual({ clicks: [{ url: "https://example.com/a", email: "cy@example.com", contactId: "13", dateClicked: "Dec 15, 2026 at  4:27PM", clicks: 2 }], pageAfter: "abc" });
    expect(parseLinkReport(undefined, "u")).toEqual({ clicks: [], pageAfter: null });
  });
});

/** A session over canned answers by path prefix; records every path asked. */
function fakeSession(answers: Array<[string, (path: string) => { status: number; json?: unknown; text?: string }]>): AdminSession & { asked: string[] } {
  const asked: string[] = [];
  const answer = (path: string) => {
    asked.push(path);
    const found = answers.find(([prefix]) => path.startsWith(prefix));
    if (!found) throw new Error(`unexpected request ${path}`);
    return found[1](path);
  };
  return {
    siteId: "77",
    asked,
    async getJson(path) {
      const r = answer(path);
      return { status: r.status, json: r.json ?? null };
    },
    async getHtml(path) {
      const r = answer(path);
      return { status: r.status, text: r.text ?? "" };
    },
  };
}

describe("listSentBroadcasts", () => {
  it("walks every page of the list, takes the stats for each page, and survives a stats failure", async () => {
    const listPage = (page: number, ids: number[]) => ({
      page,
      total_pages: 2,
      email_campaigns: ids.map((id) => ({ email_campaign_id: id + 9000, emailable_type: "EmailBroadcast", emailable_id: id, title: `T${id}`, status: "sent", description: "Sent December 15, 2026 09:12 AM" })),
    });
    const session = fakeSession([
      ["/api/v1/admin/email_campaigns/stats", (path) => (path.includes("9003") ? { status: 500 } : { status: 200, json: [{ email_campaign_id: 9001, stats: { send_count: 5 } }] })],
      ["/api/v1/admin/email_campaigns?", (path) => ({ status: 200, json: path.includes("page=1") ? listPage(1, [1, 2]) : listPage(2, [3]) })],
    ]);
    const { items, stats } = await listSentBroadcasts(session);
    expect(items.map((i) => i.kajabiId)).toEqual(["1", "2", "3"]);
    expect(stats.get("9001")).toEqual({ send_count: 5 });
    expect(session.asked[0]).toContain("by_emailable_type=EmailBroadcast");
    expect(session.asked[0]).toContain("status=sent");
    expect(session.asked.every((p) => p.includes("site_id=77"))).toBe(true);
  });

  it("says the login expired on a 401 and fails on any other error status", async () => {
    await expect(listSentBroadcasts(fakeSession([["/api", () => ({ status: 401 })]]))).rejects.toBeInstanceOf(EmailSessionExpiredError);
    await expect(listSentBroadcasts(fakeSession([["/api", () => ({ status: 500 })]]))).rejects.toThrow("Kajabi answered 500");
  });
});

describe("readRecipients", () => {
  it("reads pages until one comes back empty", async () => {
    const pages: Record<string, string> = {
      "1": table([row("11", "A", "a@example.com", "", "Dec 15, 2026 9:20 AM")]),
      "2": table([row("12", "B", "b@example.com", "Opened", "Dec 15, 2026 9:21 AM")]),
      "3": table([]),
    };
    const session = fakeSession([["/admin/email_broadcasts/5/report", (path) => ({ status: 200, text: pages[/page=(\d+)/.exec(path)![1]] })]]);
    expect((await readRecipients(session, "5")).map((r) => r.email)).toEqual(["a@example.com", "b@example.com"]);
    expect(session.asked).toHaveLength(3);
  });

  it("fails rather than returning a partial list when a page errors", async () => {
    const session = fakeSession([["/admin/email_broadcasts/5/report", (path) => (path.includes("page=2") ? { status: 502 } : { status: 200, text: table([row("11", "A", "a@example.com", "", "Dec 15, 2026 9:20 AM")]) })]]);
    await expect(readRecipients(session, "5")).rejects.toThrow("Kajabi answered 502");
  });
});

describe("readClicks", () => {
  it("reads each link's clickers, following the cursor, and asks nothing when there are no links", async () => {
    const session = fakeSession([
      ["/api/admin/email_campaigns/click_report", () => ({ status: 200, json: { reports: [{ url: "https://example.com/a", total_clicks: 2 }], page_after: null } })],
      [
        "/api/admin/email_campaigns/link_report",
        (path) =>
          path.includes("page_after=next")
            ? { status: 200, json: { contacts: [{ id: 2, email: "b@example.com", dateClicked: "Dec 15, 2026 at  5:00PM", clicks: 1 }], page_after: null } }
            : { status: 200, json: { contacts: [{ id: 1, email: "a@example.com", dateClicked: "Dec 15, 2026 at  4:00PM", clicks: 1 }], page_after: "next" } },
      ],
    ]);
    const clicks = await readClicks(session, "5");
    expect(clicks.map((c) => c.email)).toEqual(["a@example.com", "b@example.com"]);
    expect(session.asked.some((p) => p.includes("emailable_type=EmailBroadcast") && p.includes("emailable_id=5"))).toBe(true);

    const none = fakeSession([["/api/admin/email_campaigns/click_report", () => ({ status: 200, json: { reports: [], page_after: null } })]]);
    expect(await readClicks(none, "5")).toEqual([]);
    expect(none.asked).toHaveLength(1);
  });
});

describe("captureBroadcast", () => {
  const item = { kajabiId: "5", campaignId: "9005", title: "T", status: "sent", sentLabel: "Sent December 15, 2026 09:12 AM" };
  const answers = (clicked: boolean, mail = "<html><body><p>Hi</p></body></html>"): Array<[string, (path: string) => { status: number; json?: unknown; text?: string }]> => [
    ["/admin/email_broadcasts/5/preview.mail", () => ({ status: 200, text: mail })],
    ["/admin/email_broadcasts/5/preview", () => ({ status: 200, text: "<body><b>Subject:</b><i>A fake subject</i></body>" })],
    ["/admin/email_broadcasts/5/report", (path) => ({ status: 200, text: path.includes("page=1") ? table([row("11", "A", "a@example.com", clicked ? "Opened Clicked" : "", "Dec 15, 2026 9:20 AM")]) : table([]) })],
    ["/api/admin/email_campaigns/click_report", () => ({ status: 200, json: { reports: [], page_after: null } })],
  ];

  it("puts the preview, the body, the recipients and the clicks of one broadcast together", async () => {
    const session = fakeSession(answers(true));
    const capture = await captureBroadcast(session, item, { send_count: 1 }, { events: true });
    expect(capture).toMatchObject({ preview: { subject: "A fake subject", previewText: null }, bodyHtml: "<html><body><p>Hi</p></body></html>", eventsComplete: true, stats: { send_count: 1 } });
    expect(capture.recipients).toHaveLength(1);
    expect(session.asked.some((p) => p.includes("click_report"))).toBe(true);
  });

  it("skips the recipients and clicks without events, and asks for clicks only when someone clicked", async () => {
    const session = fakeSession(answers(false));
    const without = await captureBroadcast(session, item, null, { events: false });
    expect(without).toMatchObject({ recipients: [], clicks: [], eventsComplete: false });
    expect(session.asked.some((p) => p.includes("/report"))).toBe(false);

    const quiet = fakeSession(answers(false));
    await captureBroadcast(quiet, item, { clicked_count: 0 }, { events: true });
    expect(quiet.asked.some((p) => p.includes("click_report"))).toBe(false);
    const counted = fakeSession(answers(false));
    await captureBroadcast(counted, item, { clicked_count: 2 }, { events: true });
    expect(counted.asked.some((p) => p.includes("click_report"))).toBe(true);
  });

  it("stores no body for an empty mail document, and fails when the preview page is refused", async () => {
    const empty = fakeSession(answers(false, "  "));
    expect((await captureBroadcast(empty, item, null, { events: false })).bodyHtml).toBeNull();
    const refused = fakeSession([["/admin/email_broadcasts/5/preview", () => ({ status: 403 })]]);
    await expect(captureBroadcast(refused, item, null, { events: false })).rejects.toBeInstanceOf(EmailSessionExpiredError);
  });
});
