import { describe, expect, it } from "vitest";
import { InMemoryDataset } from "@/lib/data/in-memory";
import type { NewKajabiEmailEvent } from "@/lib/data/kajabi-emails";
import { createInMemoryRepos } from "@/lib/data/repos";
import { KAJABI_EMAIL_ACTIVITY_SOURCE, kajabiEmailActivities, kajabiEmailRelatedId, projectKajabiEmails } from "@/lib/kajabi-email-timeline";

const ADA = "mbr_AAAAAAAAAAA1";
const BO = "mbr_AAAAAAAAAAA2";

const setup = () => {
  const dataset = new InMemoryDataset({
    members: [
      { id: ADA, name: "Ada Example", email: "ada@example.com" },
      { id: BO, name: "Bo Example", email: "bo@example.com" },
    ],
  });
  return { dataset, repos: createInMemoryRepos(dataset) };
};
const rowsOf = (dataset: InMemoryDataset) => dataset.activities.filter((a) => a.source === KAJABI_EMAIL_ACTIVITY_SOURCE);
const event = (broadcast: string, email: string, type: string, at: string, extra: Partial<NewKajabiEmailEvent> = {}): NewKajabiEmailEvent => ({
  broadcast_kajabi_id: broadcast,
  email,
  event_type: type,
  occurred_at: at,
  content_hash: "h",
  ...extra,
});
const seed = async (repos: ReturnType<typeof setup>["repos"], id = "1001") => {
  await repos.kajabiEmails.saveBroadcasts([{ kajabi_id: id, status: "sent", subject: "A fake subject", sent_at: "2097-01-01T10:00:00Z", content_hash: "b", body_html: "<p>SECRET BODY</p>" }]);
  await repos.kajabiEmails.saveEvents([
    event(id, "ada@example.com", "sent", "2097-01-01T10:00:00Z"),
    event(id, "ada@example.com", "delivered", "2097-01-01T10:00:00Z", { time_approximate: true }),
    event(id, "ada@example.com", "opened", "2097-01-01T10:05:00Z", { time_approximate: true }),
    event(id, "ada@example.com", "clicked", "2097-01-01T10:06:00Z", { link: "https://example.com/a", click_count: 2 }),
    event(id, "bo@example.com", "sent", "2097-01-01T10:00:00Z"),
    event(id, "bo@example.com", "bounced", "2097-01-01T10:01:00Z"),
    event(id, "bo@example.com", "unsubscribed", "2097-01-02T10:01:00Z"),
    event(id, "nobody@example.com", "sent", "2097-01-01T10:00:00Z"),
  ]);
};

describe("kajabiEmailActivities", () => {
  const summary = { kajabi_id: "1001", title: "Internal name", subject: "A fake subject", sent_at: null };
  const ev = (type: string, extra: Record<string, unknown> = {}) => ({
    broadcast_kajabi_id: "1001",
    email: "ada@example.com",
    kajabi_contact_id: null,
    event_type: type,
    link: "",
    occurred_at: "2097-01-01T10:00:00Z",
    time_approximate: false,
    click_count: null,
    captured_at: "2097-01-01T10:00:00Z",
    content_hash: "h",
    deleted_at: null,
    ...extra,
  });

  it("writes one row per fact, with delivery on the sent row, engagement 0 and the subject only", () => {
    const rows = kajabiEmailActivities(summary, [ev("sent"), ev("delivered", { time_approximate: true }), ev("opened"), ev("clicked", { link: "https://example.com/a" }), ev("clicked", { link: "https://example.com/b", occurred_at: "2097-01-01T11:00:00Z" })]);
    expect(rows.map((r) => r.type)).toEqual(["email_sent", "email_opened", "email_clicked", "email_clicked"]);
    expect(rows[0]).toMatchObject({ title: "Email sent: A fake subject", category: "communication", source: "kajabi", relatedId: "email_broadcast:1001", engagementValue: 0, actorKind: "system" });
    expect(rows[0].data).toMatchObject({ delivered: true, via: "kajabi" });
    expect(rows[3].description).toBe("https://example.com/b");
    expect(JSON.stringify(rows)).not.toContain("BODY");
  });

  it("says an approximate time in the description and in data, and nothing when the time is exact", () => {
    const [exact, approximate] = [kajabiEmailActivities(summary, [ev("opened")])[0], kajabiEmailActivities(summary, [ev("opened", { time_approximate: true })])[0]];
    expect(exact.description).toBeNull();
    expect((exact.data as { time_approximate: boolean }).time_approximate).toBe(false);
    expect(approximate.description).toMatch(/Time approximate/);
    expect((approximate.data as { time_approximate: boolean }).time_approximate).toBe(true);
  });

  it("has bounced and unsubscribed rows, falls back to the internal name and then to a placeholder, and has none without events", () => {
    expect(kajabiEmailActivities(summary, [ev("bounced"), ev("unsubscribed")]).map((r) => r.type)).toEqual(["email_bounced", "email_unsubscribed"]);
    expect(kajabiEmailActivities({ ...summary, subject: null }, [ev("sent")])[0].title).toBe("Email sent: Internal name");
    expect(kajabiEmailActivities({ ...summary, subject: " ", title: null }, [ev("sent")])[0].title).toBe("Email sent: (no subject)");
    expect(kajabiEmailActivities(summary, [])).toEqual([]);
  });
});

describe("projectKajabiEmails", () => {
  it("writes the timeline rows of the members it can match, and counts the addresses it cannot", async () => {
    const { dataset, repos } = setup();
    await seed(repos);
    const result = await projectKajabiEmails(repos, ["1001"]);
    expect(result).toEqual({ broadcasts: 1, rows: 6, unmatchedAddresses: 1 });
    expect(rowsOf(dataset).map((a) => `${a.member_id === ADA ? "ada" : "bo"}:${a.activity_type}`).sort()).toEqual([
      "ada:email_clicked",
      "ada:email_opened",
      "ada:email_sent",
      "bo:email_bounced",
      "bo:email_sent",
      "bo:email_unsubscribed",
    ]);
    expect(rowsOf(dataset).every((a) => a.related_id === kajabiEmailRelatedId("1001") && a.engagement_value === 0)).toBe(true);
  });

  it("converges: a second run, and a run after Bronze changed, leave exactly what Bronze says", async () => {
    const { dataset, repos } = setup();
    await seed(repos);
    await projectKajabiEmails(repos, ["1001"]);
    const first = JSON.stringify(rowsOf(dataset).map((a) => [a.member_id, a.activity_type, a.occurred_at, a.title, a.description]).sort());
    await projectKajabiEmails(repos, ["1001"]);
    expect(JSON.stringify(rowsOf(dataset).map((a) => [a.member_id, a.activity_type, a.occurred_at, a.title, a.description]).sort())).toBe(first);

    await repos.kajabiEmails.softDeleteEvents([{ broadcast_kajabi_id: "1001", email: "ada@example.com", event_type: "opened", link: "" }], "2097-02-01T00:00:00Z");
    await projectKajabiEmails(repos, ["1001"]);
    expect(rowsOf(dataset).filter((a) => a.activity_type === "email_opened")).toHaveLength(0);
    expect(rowsOf(dataset)).toHaveLength(5);
  });

  it("projects an address once its member exists, without touching other sources' rows or other broadcasts", async () => {
    const { dataset, repos } = setup();
    await seed(repos);
    await seed(repos, "1002");
    await repos.activities.record({ memberId: ADA, type: "email_sent", category: "communication", title: "Email sent: Resend one", occurredAt: "2097-01-01T09:00:00Z", source: "resend", relatedId: "em_1" });
    await projectKajabiEmails(repos, ["1001", "1002"]);
    const before = rowsOf(dataset).length;

    dataset.members.push({ ...dataset.members[0], id: "mbr_AAAAAAAAAAA3", email: "nobody@example.com", name: "No Body" });
    await projectKajabiEmails(repos, ["1001"]);
    expect(rowsOf(dataset)).toHaveLength(before + 1);
    expect(dataset.activities.filter((a) => a.source === "resend")).toHaveLength(1);
    expect(rowsOf(dataset).filter((a) => a.related_id === kajabiEmailRelatedId("1002"))).toHaveLength(6);
  });

  it("writes nothing on a dry run, but counts what it would", async () => {
    const { dataset, repos } = setup();
    await seed(repos);
    expect(await projectKajabiEmails(repos, ["1001"], { dryRun: true })).toMatchObject({ rows: 6 });
    expect(rowsOf(dataset)).toHaveLength(0);
  });

  it("does nothing for no broadcasts, and handles more than one batch of broadcasts and a broadcast with no events", async () => {
    const { dataset, repos } = setup();
    expect(await projectKajabiEmails(repos, [])).toEqual({ broadcasts: 0, rows: 0, unmatchedAddresses: 0 });
    const ids = Array.from({ length: 45 }, (_, i) => String(2000 + i));
    for (const id of ids) await seed(repos, id);
    await repos.kajabiEmails.saveBroadcasts([{ kajabi_id: "3000", status: "sent", content_hash: "x" }]);
    expect((await projectKajabiEmails(repos, [...ids, "3000"])).rows).toBe(45 * 6);
    expect(rowsOf(dataset)).toHaveLength(45 * 6);
  });
});
