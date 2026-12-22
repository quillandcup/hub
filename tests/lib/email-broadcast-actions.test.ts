import { beforeEach, describe, expect, it, vi } from "vitest";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos } from "@/lib/data/repos";
import { BROADCAST } from "@/lib/config";
import { MARKETING_KIND, broadcastDedupKey } from "@/lib/email-broadcasts";
import { useFakeClock } from "@/tests/helpers/fake-clock";

const auth = vi.hoisted(() => ({ result: null as unknown }));
const sendEmail = vi.hoisted(() => vi.fn());
let dataset: InMemoryDataset;

vi.mock("@/lib/admin-auth", () => ({ requireActionPermission: vi.fn(async () => auth.result) }));
vi.mock("@/lib/analytics/server", () => ({ withAction: async (_action: string, run: () => Promise<unknown>) => run() }));
vi.mock("@/lib/data/repos", async () => ({
  ...(await vi.importActual<typeof import("@/lib/data/repos")>("@/lib/data/repos")),
  createRepos: () => createInMemoryRepos(dataset),
}));
vi.mock("@/lib/supabase/service", () => ({ createServiceRoleClient: () => ({}) }));
vi.mock("@/lib/email", () => ({ sendEmail }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { getBroadcastAudience, previewBroadcast, saveBroadcast, sendBroadcast, sendTestBroadcastToMe } from "@/app/(admin)/admin/email/actions";
import { requireActionPermission } from "@/lib/admin-auth";

const STAFF = { ok: true, user: { id: "user-staff", email: "staff@example.com" }, supabase: {}, role: "conversion_specialist" };
const FIELDS = {
  subject: "  We saved you a seat  ",
  preheader: "Come back any time",
  content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Hello" }] }] },
  html: "<html><body><p>Hello</p></body></html>",
  text: "Hello",
};

describe("broadcast actions", () => {
useFakeClock(() => new Date("2026-12-28T15:00:00Z").getTime());

beforeEach(() => {
  auth.result = STAFF;
  sendEmail.mockReset();
  sendEmail.mockResolvedValue(undefined);
  vi.mocked(requireActionPermission).mockClear();
  dataset = new InMemoryDataset({
    members: Array.from({ length: 3 }, (_, i) => ({ id: `m${i + 1}`, name: `Member ${i + 1}`, email: `m${i + 1}@example.com`, status: "cancelled", kajabiSubscribed: true })),
  });
});

const saved = async () => {
  const result = await saveBroadcast(null, FIELDS);
  if ("error" in result) throw new Error(result.error);
  return result.id;
};

describe("every action needs email.send", () => {
  it.each([
    ["saveBroadcast", () => saveBroadcast(null, FIELDS)],
    ["previewBroadcast", () => previewBroadcast("bcast_x")],
    ["sendTestBroadcastToMe", () => sendTestBroadcastToMe("bcast_x")],
    ["getBroadcastAudience", () => getBroadcastAudience(null)],
    ["sendBroadcast", () => sendBroadcast("bcast_x", 1)],
  ])("%s refuses a person without it, and does nothing", async (_name, call) => {
    auth.result = { ok: false, error: "Not authorized" };
    expect(await call()).toEqual({ error: "Not authorized" });
    expect(requireActionPermission).toHaveBeenCalledWith("email.send");
    expect(sendEmail).not.toHaveBeenCalled();
    expect(dataset.emailBroadcasts).toHaveLength(0);
  });
});

describe("saving a draft", () => {
  it("creates it, then replaces it on the next save, trimming the subject", async () => {
    const id = await saved();
    expect(dataset.emailBroadcasts).toMatchObject([{ id, subject: "We saved you a seat", preheader: "Come back any time", created_by: "user-staff" }]);
    expect(await saveBroadcast(id, { ...FIELDS, text: "Changed" })).toEqual({ id });
    expect(dataset.emailBroadcasts).toHaveLength(1);
    expect(dataset.emailBroadcasts[0].text).toBe("Changed");
  });

  it.each([
    ["no subject", { subject: "   " }, "subject"],
    ["a very long subject", { subject: "x".repeat(201) }, "200"],
    ["a very long preview text", { preheader: "x".repeat(301) }, "300"],
    ["nothing written", { html: " ", text: " " }, "Write something"],
    ["an email too long to send", { html: "x".repeat(1_000_001) }, "too long"],
    ["no document", { content: null as never }, "no content"],
    ["a script", { html: "<p>Hi</p><script>alert(1)</script>" }, "not allowed"],
    ["a javascript: link", { html: '<a href="javascript:alert(1)">x</a>' }, "not allowed"],
  ])("refuses %s, and saves nothing", async (_label, change, message) => {
    const result = await saveBroadcast(null, { ...FIELDS, ...change });
    expect(result).toMatchObject({ error: expect.stringContaining(message) });
    expect(dataset.emailBroadcasts).toHaveLength(0);
  });

  it("says so when the draft it was asked to replace is gone", async () => {
    expect(await saveBroadcast("bcast_gone", FIELDS)).toEqual({ error: "That email no longer exists." });
  });

  it("reports a failed save without the database's message", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    dataset.emailBroadcasts = undefined as never;
    expect(await saveBroadcast(null, FIELDS)).toEqual({ error: "Saving failed. Try again." });
    error.mockRestore();
  });
});

describe("previewing and testing", () => {
  it("previews the saved email with a footer, and says when there is none", async () => {
    const id = await saved();
    const preview = await previewBroadcast(id);
    expect(preview).toMatchObject({ subject: "We saved you a seat", html: expect.stringContaining("Unsubscribe from these emails") });
    expect(await previewBroadcast("bcast_gone")).toEqual({ error: "That email no longer exists." });
  });

  it("sends a test only to the signed-in person's own address", async () => {
    const id = await saved();
    expect(await sendTestBroadcastToMe(id)).toEqual({ sentTo: "staff@example.com" });
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendEmail.mock.calls[0][0]).toMatchObject({ to: "staff@example.com", subject: "[Test] We saved you a seat" });
    expect(dataset.notificationLog).toHaveLength(0);
  });

  it("refuses a test when the account has no address, the email is gone, or the sender fails", async () => {
    const id = await saved();
    auth.result = { ...STAFF, user: { id: "user-staff", email: null } };
    expect(await sendTestBroadcastToMe(id)).toEqual({ error: "Your account has no email address." });
    auth.result = STAFF;
    expect(await sendTestBroadcastToMe("bcast_gone")).toEqual({ error: "That email no longer exists." });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    sendEmail.mockRejectedValueOnce(new Error("Resend responded 403: secret detail"));
    const failed = await sendTestBroadcastToMe(id);
    expect(failed).toMatchObject({ error: expect.stringContaining("test email could not be sent") });
    expect(JSON.stringify(failed)).not.toContain("secret detail");
    error.mockRestore();
  });
});

describe("the audience", () => {
  it("answers counts only, never who", async () => {
    dataset.members.push({ id: "m4", name: "Member 4", email: "m4@example.com", status: "cancelled", kajabiSubscribed: false });
    const summary = await getBroadcastAudience(null);
    expect(summary).toMatchObject({ total: 4, eligible: 3, batchSize: 3, capRemaining: BROADCAST.dailySendCap, excluded: { kajabi_unsubscribed: 1 } });
    expect(JSON.stringify(summary)).not.toContain("example.com");
    expect(summary).toMatchObject({ consentAsOf: null });
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("says when the Kajabi contacts were last imported, in Eastern time, so staff can tell stale consent", async () => {
    dataset.kajabiContacts.push({ kajabi_contact_id: "k1", email: "k1@example.com", name: "K", imported_at: "2026-12-28T04:15:00Z" } as never);
    expect(await getBroadcastAudience(null)).toMatchObject({ consentAsOf: "Dec 27, 2026, 11:15 PM" });
  });

  it("applies the per-run limit", async () => {
    expect(await getBroadcastAudience(null, 2)).toMatchObject({ batchSize: 2 });
  });

  it("reports a failure plainly", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    dataset.members = undefined as never;
    expect(await getBroadcastAudience(null)).toEqual({ error: "Could not work out who would get this. Try again." });
    error.mockRestore();
  });
});

describe("the real send", () => {
  it("sends to the number that was confirmed, records the run and answers what is left", async () => {
    const id = await saved();
    const result = await sendBroadcast(id, 3);
    expect(result).toEqual({ sent: 3, failed: 0, remaining: 0, stoppedBecause: null });
    expect(sendEmail).toHaveBeenCalledTimes(3);
    expect(dataset.emailBroadcasts[0]).toMatchObject({ sent_count: 3, last_sent_by: "user-staff" });
  });

  it("sends nothing when the audience changed since the person confirmed", async () => {
    const id = await saved();
    expect(await sendBroadcast(id, 2)).toEqual({ error: expect.stringContaining("The audience changed: this would now send to 3, not 2.") });
    expect(sendEmail).not.toHaveBeenCalled();
    expect(dataset.emailBroadcasts[0].sent_count).toBe(0);
    expect(dataset.notificationLog).toHaveLength(0);
  });

  it("sends nothing when there is nobody, or the email was never saved", async () => {
    const id = await saved();
    dataset.members.length = 0;
    expect(await sendBroadcast(id, 0)).toEqual({ error: "There is nobody to send to right now." });
    expect(await sendBroadcast("bcast_gone", 3)).toEqual({ error: "Save the email before sending it." });
  });

  it("never sends the same person twice when it is run again", async () => {
    const id = await saved();
    await sendBroadcast(id, 3);
    sendEmail.mockClear();
    expect(await sendBroadcast(id, 3)).toMatchObject({ error: expect.any(String) });
    expect(sendEmail).not.toHaveBeenCalled();
    expect(dataset.notificationLog.filter((r) => r.kind === MARKETING_KIND && r.dedupKey === broadcastDedupKey(id))).toHaveLength(3);
  });

  it("continues with whoever is left after a limited run, and counts both runs", async () => {
    const id = await saved();
    expect(await sendBroadcast(id, 2, 2)).toMatchObject({ sent: 2, remaining: 1 });
    expect(await sendBroadcast(id, 1)).toMatchObject({ sent: 1, remaining: 0 });
    expect(dataset.emailBroadcasts[0].sent_count).toBe(3);
  });

  it("does not record a run that sent nobody, and says when it stopped", async () => {
    const id = await saved();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    sendEmail.mockRejectedValue(new Error("RESEND_API_KEY is not configured"));
    expect(await sendBroadcast(id, 3)).toMatchObject({ sent: 0, failed: 3, stoppedBecause: "RESEND_API_KEY is not configured" });
    expect(dataset.emailBroadcasts[0]).toMatchObject({ sent_count: 0, last_sent_at: null });
    error.mockRestore();
  });

  it("answers an error that says nobody is sent twice when the run itself breaks", async () => {
    const id = await saved();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    dataset.members = undefined as never;
    expect(await sendBroadcast(id, 3)).toEqual({ error: expect.stringContaining("nobody is sent twice") });
    error.mockRestore();
  });
});
});
