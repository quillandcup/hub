import { beforeEach, describe, expect, it, vi } from "vitest";
import { InMemoryDataset, type MemberSeed } from "@/lib/data/in-memory";
import { createInMemoryRepos } from "@/lib/data/repos";
import { BROADCAST, APP_URL } from "@/lib/config";
import { parseUnsubscribeToken } from "@/lib/email-unsubscribe";
import { broadcastDedupKey, MARKETING_KIND, renderBroadcastEmail, resolveAudience, runBroadcast, sendTestBroadcast, TEST_MEMBER_ID } from "@/lib/email-broadcasts";
import { useFakeClock } from "@/tests/helpers/fake-clock";

const sendEmail = vi.fn();
vi.mock("@/lib/email", () => ({ sendEmail: (params: unknown) => sendEmail(params) }));

const NOW = new Date("2026-12-28T15:00:00Z");
const BROADCAST_ROW = { id: "bcast_AAAAAAAAAA01", subject: "We saved you a seat", html: "<html><body><p>Hello &amp; welcome</p></body></html>", text: "Hello & welcome" };

describe("email broadcasts", () => {
const clock = useFakeClock(() => NOW.getTime());

let dataset: InMemoryDataset;
const repos = () => createInMemoryRepos(dataset);

const former = (id: string, extra: Partial<MemberSeed> = {}): MemberSeed => ({
  id,
  name: `Member ${id}`,
  email: `${id}@example.com`,
  status: "cancelled",
  kajabiSubscribed: true,
  ...extra,
});

/** `count` subscribed former members, ids m01, m02, ... */
const crowd = (count: number) => Array.from({ length: count }, (_, i) => former(`m${String(i + 1).padStart(2, "0")}`));

beforeEach(() => {
  sendEmail.mockReset();
  sendEmail.mockResolvedValue(undefined);
  dataset = new InMemoryDataset({ members: [] });
});

describe("the audience", () => {
  it("is the former members who are subscribed in Kajabi, have not turned it off, and have a working address", async () => {
    dataset.members.push(former("ok1"), former("ok2"));
    const audience = await resolveAudience(repos(), BROADCAST_ROW.id);
    expect(audience.eligible.map((m) => m.id)).toEqual(["ok1", "ok2"]);
    expect(audience.total).toBe(2);
  });

  it("leaves out current members and anyone who is not cancelled", async () => {
    dataset.members.push(former("ok"), former("act", { status: "active" }), former("lead", { status: "lead" }), former("hiatus", { status: "hiatus" }));
    expect((await resolveAudience(repos(), BROADCAST_ROW.id)).eligible.map((m) => m.id)).toEqual(["ok"]);
  });

  it("requires Kajabi consent to be true: unsubscribed and not-yet-known are both left out, and counted apart", async () => {
    dataset.members.push(former("yes"), former("no", { kajabiSubscribed: false }), former("unknown", { kajabiSubscribed: null }), former("absent", { kajabiSubscribed: undefined }));
    const audience = await resolveAudience(repos(), BROADCAST_ROW.id);
    expect(audience.eligible.map((m) => m.id)).toEqual(["yes"]);
    expect(audience.excluded).toMatchObject({ kajabi_unsubscribed: 1, kajabi_unknown: 2 });
  });

  it("leaves out anyone who turned off news and offers, by the settings page or the unsubscribe link", async () => {
    dataset.members.push(former("on"), former("off"), former("explicit-on"));
    dataset.notificationPreferences.push(
      { memberId: "off", kind: MARKETING_KIND, channel: "email", enabled: false },
      { memberId: "explicit-on", kind: MARKETING_KIND, channel: "email", enabled: true },
      // Another kind or channel does not count.
      { memberId: "on", kind: "changelog_digest", channel: "email", enabled: false },
      { memberId: "on", kind: MARKETING_KIND, channel: "slack", enabled: false },
    );
    const audience = await resolveAudience(repos(), BROADCAST_ROW.id);
    expect(audience.eligible.map((m) => m.id)).toEqual(["explicit-on", "on"]);
    expect(audience.excluded.marketing_off).toBe(1);
  });

  it("leaves out an address that bounced for good or complained, whatever its case, but not one that bounced for a while", async () => {
    dataset.members.push(
      former("hard", { email: "Hard@Example.com" }),
      former("spam"),
      former("soft"),
      former("fine"),
    );
    await repos().resendEvents.record([
      { event_id: "e1", event_type: "email.bounced", email_id: "r1", occurred_at: "2026-12-01T00:00:00Z", recipients: ["hard@example.com"], bounce_type: "Permanent", raw_payload: {} },
      { event_id: "e2", event_type: "email.complained", email_id: "r2", occurred_at: "2026-12-01T00:00:00Z", recipients: ["spam@example.com"], raw_payload: {} },
      { event_id: "e3", event_type: "email.bounced", email_id: "r3", occurred_at: "2026-12-01T00:00:00Z", recipients: ["soft@example.com"], bounce_type: "Transient", raw_payload: {} },
    ]);
    const audience = await resolveAudience(repos(), BROADCAST_ROW.id);
    expect(audience.eligible.map((m) => m.id)).toEqual(["fine", "soft"]);
    expect(audience.excluded.bounced_or_complained).toBe(2);
  });

  it("leaves out someone with no usable address", async () => {
    dataset.members.push(former("ok"), former("bad", { email: "not an address" }));
    const audience = await resolveAudience(repos(), BROADCAST_ROW.id);
    expect(audience.eligible.map((m) => m.id)).toEqual(["ok"]);
    expect(audience.excluded.no_valid_email).toBe(1);
  });

  it("leaves out those already sent this broadcast, but not those sent another", async () => {
    dataset.members.push(former("sent"), former("other"), former("new"));
    await repos().notificationLog.claim({ memberId: "sent" }, MARKETING_KIND, broadcastDedupKey(BROADCAST_ROW.id), NOW);
    await repos().notificationLog.claim({ memberId: "other" }, MARKETING_KIND, broadcastDedupKey("bcast_BBBBBBBBBB02"), NOW);
    const audience = await resolveAudience(repos(), BROADCAST_ROW.id);
    expect(audience.eligible.map((m) => m.id)).toEqual(["new", "other"]);
    expect(audience.excluded.already_sent).toBe(1);
  });

  it("counts each person under one reason, so the counts and the audience add up to the former members", async () => {
    dataset.members.push(former("a", { kajabiSubscribed: false }), former("b", { kajabiSubscribed: null }), former("c"), former("d", { email: "nope" }));
    dataset.notificationPreferences.push({ memberId: "c", kind: MARKETING_KIND, channel: "email", enabled: false });
    const audience = await resolveAudience(repos(), BROADCAST_ROW.id);
    const excluded = Object.values(audience.excluded).reduce((a, b) => a + b, 0);
    expect(audience.eligible.length + excluded).toBe(audience.total);
    expect(audience.total).toBe(4);
  });
});

describe("the email each person gets", () => {
  it("puts that person's own signed unsubscribe link and our postal address in the HTML and the plain text, before the page closes", () => {
    const email = renderBroadcastEmail(BROADCAST_ROW, "mbr_AAAAAAAAAA01");
    const href = /href="([^"]*unsubscribe[^"]*)"/.exec(email.html)?.[1].replace(/&amp;/g, "&");
    expect(href).toBeDefined();
    const token = new URL(href!).searchParams.get("t");
    expect(parseUnsubscribeToken(token)).toEqual({ memberId: "mbr_AAAAAAAAAA01", kind: MARKETING_KIND });
    expect(href!.startsWith(APP_URL)).toBe(true);
    expect(email.html).toContain(process.env.POSTAL_ADDRESS);
    expect(email.html.indexOf("Unsubscribe from these emails")).toBeLessThan(email.html.indexOf("</body>"));
    expect(email.text).toContain(href);
    expect(email.text).toContain(process.env.POSTAL_ADDRESS);
    expect(email.text.startsWith("Hello & welcome")).toBe(true);
  });

  it("carries the one-click unsubscribe headers (RFC 8058) with a link for the same person and kind", () => {
    const { headers } = renderBroadcastEmail(BROADCAST_ROW, "mbr_AAAAAAAAAA01");
    const link = /^<(.+)>$/.exec(headers["List-Unsubscribe"])![1];
    expect(parseUnsubscribeToken(new URL(link).searchParams.get("t"))).toEqual({ memberId: "mbr_AAAAAAAAAA01", kind: MARKETING_KIND });
    expect(headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
  });

  it("keeps the editor's HTML as it is, and adds the footer at the end when the HTML has no closing body tag", () => {
    const email = renderBroadcastEmail({ ...BROADCAST_ROW, html: "<p>Just a fragment</p>" }, "m1");
    expect(email.html.startsWith("<p>Just a fragment</p><div")).toBe(true);
    expect(renderBroadcastEmail(BROADCAST_ROW, "m1").html).toContain("<p>Hello &amp; welcome</p>");
  });

  it("escapes the postal address, so what is typed in config can't break the page", () => {
    const original = process.env.POSTAL_ADDRESS;
    process.env.POSTAL_ADDRESS = `Example <b>Press</b> & "Sons"`;
    try {
      const html = renderBroadcastEmail(BROADCAST_ROW, "m1").html;
      expect(html).toContain("Example &lt;b&gt;Press&lt;/b&gt; &amp; &quot;Sons&quot;");
      expect(html).not.toContain("<b>Press</b>");
    } finally {
      process.env.POSTAL_ADDRESS = original;
    }
  });

  it("fails rather than send without the postal address", () => {
    const original = process.env.POSTAL_ADDRESS;
    delete process.env.POSTAL_ADDRESS;
    try {
      expect(() => renderBroadcastEmail(BROADCAST_ROW, "m1")).toThrow(/POSTAL_ADDRESS/);
    } finally {
      process.env.POSTAL_ADDRESS = original;
    }
  });
});

describe("a dry run", () => {
  it("is the default: it says who would get it and sends and claims nothing", async () => {
    dataset.members.push(...crowd(3));
    const result = await runBroadcast(repos(), BROADCAST_ROW);
    expect(result).toMatchObject({ mode: "dry-run", batchSize: 3, sent: 0, failed: 0 });
    expect(sendEmail).not.toHaveBeenCalled();
    expect(dataset.notificationLog).toHaveLength(0);
  });
});

describe("a real send", () => {
  it("emails each person once, with their own link, tagged as marketing, and claims them", async () => {
    dataset.members.push(...crowd(2));
    const result = await runBroadcast(repos(), BROADCAST_ROW, { mode: "send" });
    expect(result).toMatchObject({ sent: 2, failed: 0, stoppedBecause: null });
    expect(sendEmail).toHaveBeenCalledTimes(2);
    expect(sendEmail.mock.calls[0][0]).toMatchObject({
      to: "m01@example.com",
      subject: BROADCAST_ROW.subject,
      tags: { kind: MARKETING_KIND, member: "m01", broadcast: BROADCAST_ROW.id },
    });
    const links = sendEmail.mock.calls.map(([params]) => parseUnsubscribeToken(new URL(/<(.+)>/.exec(params.headers["List-Unsubscribe"])![1]).searchParams.get("t"))?.memberId);
    expect(links).toEqual(["m01", "m02"]);
    expect(dataset.notificationLog.map((r) => r.recipient)).toEqual(["m01", "m02"]);
  });

  it("never sends twice: a second run, with everyone already sent, sends nothing", async () => {
    dataset.members.push(...crowd(3));
    await runBroadcast(repos(), BROADCAST_ROW, { mode: "send" });
    sendEmail.mockClear();
    const again = await runBroadcast(repos(), BROADCAST_ROW, { mode: "send" });
    expect(again).toMatchObject({ sent: 0, batchSize: 0 });
    expect(again.audience.excluded.already_sent).toBe(3);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("does not send to someone another run claimed in between (two runs at once)", async () => {
    dataset.members.push(...crowd(2));
    await repos().notificationLog.claim({ memberId: "m01" }, MARKETING_KIND, broadcastDedupKey(BROADCAST_ROW.id), NOW);
    // The audience was read before that claim, as a concurrent run would have it.
    const stale = createInMemoryRepos(dataset);
    const original = stale.notificationLog.sentKeys.bind(stale.notificationLog);
    stale.notificationLog.sentKeys = async (kind, to) => {
      const sent = await original(kind, to);
      sent.delete("m01");
      return sent;
    };
    const result = await runBroadcast(stale, BROADCAST_ROW, { mode: "send" });
    expect(result.sent).toBe(1);
    expect(sendEmail.mock.calls.map(([p]) => p.to)).toEqual(["m02@example.com"]);
  });

  it("resumes where it stopped: a limit sends part, and the next run sends only the rest", async () => {
    dataset.members.push(...crowd(5));
    const first = await runBroadcast(repos(), BROADCAST_ROW, { mode: "send", limit: 2 });
    expect(first).toMatchObject({ sent: 2, batchSize: 2 });
    const second = await runBroadcast(repos(), BROADCAST_ROW, { mode: "send" });
    expect(second.sent).toBe(3);
    const addresses = sendEmail.mock.calls.map(([p]) => p.to);
    expect(addresses).toEqual(["m01", "m02", "m03", "m04", "m05"].map((id) => `${id}@example.com`));
    expect(new Set(addresses).size).toBe(5);
  });

  it("gives the claim back when a send fails, so a later run tries that person again", async () => {
    dataset.members.push(...crowd(3));
    sendEmail.mockRejectedValueOnce(new Error("Resend responded 500")).mockResolvedValue(undefined);
    const first = await runBroadcast(repos(), BROADCAST_ROW, { mode: "send" });
    expect(first).toMatchObject({ sent: 2, failed: 1 });
    expect(dataset.notificationLog.map((r) => r.recipient).sort()).toEqual(["m02", "m03"]);
    const second = await runBroadcast(repos(), BROADCAST_ROW, { mode: "send" });
    expect(second.sent).toBe(1);
    expect(sendEmail.mock.calls.at(-1)![0].to).toBe("m01@example.com");
  });

  it("stops after three failures in a row, with the reason, instead of working through everyone", async () => {
    dataset.members.push(...crowd(10));
    sendEmail.mockRejectedValue(new Error("RESEND_API_KEY is not configured"));
    const result = await runBroadcast(repos(), BROADCAST_ROW, { mode: "send" });
    expect(result).toMatchObject({ sent: 0, failed: 3, stoppedBecause: "RESEND_API_KEY is not configured" });
    expect(sendEmail).toHaveBeenCalledTimes(3);
    expect(dataset.notificationLog).toHaveLength(0);
  });

  it("pauses between sends to stay under the provider's rate limit", async () => {
    dataset.members.push(...crowd(3));
    await runBroadcast(repos(), BROADCAST_ROW, { mode: "send" });
    expect(clock.clock.slept).toBe(3 * BROADCAST.sendPauseMs);
  });
});

describe("the daily cap", () => {
  it("keeps a run within what is left of today's limit, counting every marketing email of the last 24 hours", async () => {
    dataset.members.push(...crowd(BROADCAST.dailySendCap + 20));
    const result = await runBroadcast(repos(), BROADCAST_ROW, { mode: "send" });
    expect(result.sent).toBe(BROADCAST.dailySendCap);
    expect(result.capRemaining).toBe(BROADCAST.dailySendCap);

    // Right after, nothing is left; the 20 who remain wait.
    const blocked = await runBroadcast(repos(), BROADCAST_ROW, { mode: "send" });
    expect(blocked).toMatchObject({ sent: 0, capRemaining: 0, batchSize: 0, sentLast24h: BROADCAST.dailySendCap });
    expect(blocked.audience.eligible).toHaveLength(20);

    // A day later the limit is open again, and the rest go.
    clock.clock.advance(24 * 60 * 60 * 1000 + 1000);
    const nextDay = await runBroadcast(repos(), BROADCAST_ROW, { mode: "send", now: new Date(clock.clock.now()) });
    expect(nextDay.sent).toBe(20);
  });

  it("counts other marketing emails too, and lets a smaller limit win over the cap", async () => {
    dataset.members.push(...crowd(10));
    for (let i = 0; i < BROADCAST.dailySendCap - 4; i++) await repos().notificationLog.claim({ memberId: `elsewhere${i}` }, MARKETING_KIND, "broadcast:other", NOW);
    expect((await runBroadcast(repos(), BROADCAST_ROW)).batchSize).toBe(4);
    expect((await runBroadcast(repos(), BROADCAST_ROW, { limit: 2 })).batchSize).toBe(2);
  });
});

describe("a test send", () => {
  it("goes to the one address, marked as a test, tagged as a test, and claims nobody", async () => {
    await sendTestBroadcast(BROADCAST_ROW, "staff@example.com");
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const params = sendEmail.mock.calls[0][0];
    expect(params).toMatchObject({ to: "staff@example.com", subject: `[Test] ${BROADCAST_ROW.subject}`, tags: { kind: MARKETING_KIND, test: "true" } });
    expect(params.tags).not.toHaveProperty("member");
    expect(dataset.notificationLog).toHaveLength(0);
  });

  it("carries a link that unsubscribes nobody real", async () => {
    await sendTestBroadcast(BROADCAST_ROW, "staff@example.com");
    const link = /<(.+)>/.exec(sendEmail.mock.calls[0][0].headers["List-Unsubscribe"])![1];
    expect(parseUnsubscribeToken(new URL(link).searchParams.get("t"))?.memberId).toBe(TEST_MEMBER_ID);
  });
});
});
