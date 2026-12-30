import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos } from "@/lib/data/repos";

// The check-out DM's progress answer (a number typed into a Slack input): saved as an entry on the
// matched member's own project, with the same engagement row as logging it in the Hub.

let dataset = new InMemoryDataset();
let repos = createInMemoryRepos(dataset);
vi.mock("@/lib/data/repos", async () => ({
  ...(await vi.importActual<typeof import("@/lib/data/repos")>("@/lib/data/repos")),
  createRepos: () => repos,
}));
vi.mock("@/lib/slack-signature", () => ({ verifySlackSignature: () => ({ valid: true }) }));
const resolveMember = vi.fn();
vi.mock("@/lib/slack-member-ids", () => ({ resolveMemberIdForSlackUser: (...args: unknown[]) => resolveMember(...args) }));
vi.mock("@/lib/slack-bot-token", () => ({ getSlackBotToken: async () => null }));
vi.mock("@/lib/supabase/service", () => ({ createServiceRoleClient: () => ({}) }));

import { handleDmInteraction } from "@/lib/prickle-dm-interactions";
import { buildCheckoutBlocks, SUBMIT_ACTION_ID } from "@/lib/prickle-checkin-dms";
import { POST } from "@/app/api/webhooks/slack/interactions/route";

const ADA = "mbr_AAAAAAAAAAA1";
const FERN = "mbr_AAAAAAAAAAA2";
const project = (id: string, member: string) => ({
  id, member_id: member, title: "Novel", description: null, cover_asset_id: null, cover_url: null, external_id: null, phase: "drafting", show_on_profile: false, archived_at: null, created_at: "2026-01-01T00:00:00Z",
});

function answer(projectId: string, amount = "250") {
  const action = { action_id: "writing_quick_log", block_id: `quick_log:prkl_AAAAAAAAAAA1:${projectId}:words`, value: amount };
  const body = new URLSearchParams({ payload: JSON.stringify({ type: "block_actions", user: { id: "U_ADA" }, actions: [action] }) }).toString();
  return POST(new NextRequest("http://localhost/api/webhooks/slack/interactions", { method: "POST", body, headers: { "content-type": "application/x-www-form-urlencoded" } }));
}

beforeEach(() => {
  vi.clearAllMocks();
  dataset = new InMemoryDataset({ writingProjects: [project("wprj_1", ADA), project("wprj_2", FERN)] });
  repos = createInMemoryRepos(dataset);
  resolveMember.mockResolvedValue(ADA);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("writing quick log from a Slack DM", () => {
  it("saves the number as an entry on the member's project, and records the activity", async () => {
    const res = await answer("wprj_1");

    expect(res.status).toBe(200);
    expect(dataset.writingEntries.map((e) => [e.member_id, e.project_id, e.measure, e.mode, e.amount, e.prickle_id])).toEqual([[ADA, "wprj_1", "words", "delta", 250, "prkl_AAAAAAAAAAA1"]]);
    expect(dataset.activities).toEqual([expect.objectContaining({ member_id: ADA, activity_type: "writing_progress_logged", related_id: dataset.writingEntries[0].id })]);
  });

  // Evening Eastern is already the next day in UTC; the entry belongs to the prickle's own day.
  it.each([
    ["an evening prickle in winter", "2026-12-22T00:23:00Z", "2026-12-21"],
    ["an evening prickle in summer", "2026-07-02T01:30:00Z", "2026-07-01"],
    ["the night DST ends", "2026-11-02T03:30:00Z", "2026-11-01"],
    ["a morning prickle", "2026-12-21T15:00:00Z", "2026-12-21"],
  ])("dates the entry by the prickle's Eastern day: %s", async (_name, startTime, expected) => {
    dataset.prickles.push({ id: "prkl_AAAAAAAAAAA1", typeId: "prty_AAAAAAAAAAA1", hostId: null, title: null, startTime, endTime: startTime, source: "calendar", calendarEventId: null } as never);

    await answer("wprj_1");

    expect(dataset.writingEntries.map((e) => e.entry_date)).toEqual([expected]);
  });

  it("falls back to today's Eastern date when the prickle can't be found", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-22T01:30:00Z"));
    try {
      await answer("wprj_1");
    } finally {
      vi.useRealTimers();
    }

    expect(dataset.writingEntries.map((e) => e.entry_date)).toEqual(["2026-12-21"]);
  });

  it("writes nothing to a project that isn't the matched member's", async () => {
    await answer("wprj_2");

    expect(dataset.writingEntries).toEqual([]);
    expect(dataset.activities).toEqual([]);
  });

  it("writes nothing when the ownership check itself fails", async () => {
    vi.spyOn(repos.writing, "ownsProject").mockRejectedValue(new Error("db down"));

    await answer("wprj_1");

    expect(dataset.writingEntries).toEqual([]);
  });

  it("records no activity when the entry can't be saved", async () => {
    vi.spyOn(repos.writing, "addEntry").mockRejectedValue(new Error("db down"));

    const res = await answer("wprj_1");

    expect(res.status).toBe(200);
    expect(dataset.activities).toEqual([]);
  });
});

describe("a number typed in the check-out DM's progress box but not entered", () => {
  const PRICKLE = "prkl_AAAAAAAAAAA1";
  const BOX = `quick_log:${PRICKLE}:wprj_1:words`;
  const typed = (value: string | null) => ({ [BOX]: { writing_quick_log: { type: "number_input", value } } });

  function press(inputValues: unknown, blocks = buildCheckoutBlocks(PRICKLE, "Progress Prickle", null, [{ projectId: "wprj_1", projectTitle: "Novel", measure: "words" }])) {
    const update = vi.fn(async () => {});
    const scale = blocks.find((b) => b.block_id === `prickle_checkin:${PRICKLE}:pleasant_after`);
    const action = { action_id: scale.elements[0].action_id, block_id: scale.block_id, value: "4" };
    const submit = { action_id: SUBMIT_ACTION_ID, value: `checkout:${PRICKLE}` };
    return {
      update,
      answer: () => handleDmInteraction({ repos, memberId: ADA, action, blocks, text: "t", inputValues, update }),
      submit: () => handleDmInteraction({ repos, memberId: ADA, action: submit, blocks, text: "t", inputValues, update }),
    };
  }
  const sentBlocks = (update: ReturnType<typeof vi.fn>) => (update.mock.calls[0] as unknown as [{ blocks: any[] }])[0].blocks;

  beforeEach(() => {
    dataset.prickles.push({ id: PRICKLE, typeId: "prty_AAAAAAAAAAA1", hostId: null, title: null, startTime: "2026-12-21T23:30:00Z", endTime: "2026-12-22T00:30:00Z", source: "calendar", calendarEventId: null } as never);
  });

  it("is saved when another question is answered, and the box stays showing the number", async () => {
    const { answer, update } = press(typed("1164"));

    await answer();

    expect(dataset.writingEntries.map((e) => [e.amount, e.measure, e.prickle_id, e.entry_date])).toEqual([[1164, "words", PRICKLE, "2026-12-21"]]);
    const blocks = sentBlocks(update);
    const box = blocks.find((b) => b.type === "input");
    expect(box.element.initial_value).toBe("1164");
    expect(JSON.stringify(box.label)).toContain("Logged 1164 words");
  });

  it("is not logged again by a later answer", async () => {
    const first = press(typed("1164"));
    await first.answer();
    const later = press(typed("1164"), sentBlocks(first.update));

    await later.answer();

    expect(dataset.writingEntries).toHaveLength(1);
  });

  it("changes the same entry when the number is typed again and Enter pressed, and the box shows the new number", async () => {
    const first = press(typed("1164"));
    await first.answer();
    const entryId = dataset.writingEntries[0].id;
    const update = vi.fn(async () => {});
    const action = { action_id: "writing_quick_log", block_id: BOX, value: "1200" };

    await handleDmInteraction({ repos, memberId: ADA, action, blocks: sentBlocks(first.update), text: "t", update });

    expect(dataset.writingEntries.map((e) => [e.id, e.amount])).toEqual([[entryId, 1200]]);
    expect(dataset.activities).toHaveLength(1);
    const box = sentBlocks(update).find((b) => b.type === "input");
    expect(box.element.initial_value).toBe("1200");
    expect(JSON.stringify(box.label)).toContain("Logged 1200 words");
  });

  it("leaves another project's or measure's entry for the same prickle alone", async () => {
    dataset.writingEntries.push({ id: "wpe_other", member_id: ADA, project_id: "wprj_1", measure: "chapters", mode: "delta", amount: 2, entry_date: "2026-12-21", prickle_id: PRICKLE, note: null, tags: [], created_at: "2026-12-21T23:50:00Z", deleted_at: null } as never);

    await press(typed("1164")).answer();

    expect(dataset.writingEntries.map((e) => [e.measure, e.amount])).toEqual([["chapters", 2], ["words", 1164]]);
  });

  it("keeps the box and the entry as they were when the change can't be saved", async () => {
    const first = press(typed("1164"));
    await first.answer();
    vi.spyOn(repos.writing, "updateEntry").mockRejectedValue(new Error("db down"));
    const update = vi.fn(async () => {});

    await handleDmInteraction({ repos, memberId: ADA, action: { action_id: "writing_quick_log", block_id: BOX, value: "1200" }, blocks: sentBlocks(first.update), text: "t", update });

    expect(dataset.writingEntries.map((e) => e.amount)).toEqual([1164]);
    expect(update).not.toHaveBeenCalled();
  });

  it("is saved when the check-out is submitted", async () => {
    await press(typed("300")).submit();

    expect(dataset.writingEntries.map((e) => e.amount)).toEqual([300]);
  });

  it.each([["nothing typed", typed(null)], ["a zero", typed("0")], ["not a number", typed("abc")], ["no state", undefined]])("is not logged for %s", async (_name, values) => {
    const { answer, update } = press(values);

    await answer();

    expect(dataset.writingEntries).toEqual([]);
    expect(sentBlocks(update).some((b) => b.type === "input")).toBe(true);
  });

  it("keeps the box when the entry can't be saved", async () => {
    vi.spyOn(repos.writing, "addEntry").mockRejectedValue(new Error("db down"));
    const { answer, update } = press(typed("1164"));

    await answer();

    expect(sentBlocks(update).some((b) => b.type === "input")).toBe(true);
  });
});
