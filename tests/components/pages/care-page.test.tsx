// @vitest-environment jsdom
/**
 * Hedgie Care (src/app/(admin)/admin/care): staff only, what needs her reply first on the Active tab, closed and lapsed
 * engagements under Earlier, and the controls that call the server actions. Data comes from the in-memory repository; the actions are stubbed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos } from "@/lib/data/repos";
import { withdrawCommunityManagerFeatures } from "../../helpers/community-manager-permissions";
import { ADMIN_USER, MEMBER_USER, expectRedirect, renderServerRoute, resetServerPageMocks, signInAs } from "@/tests/helpers/server-page";

// The page's own search params are the address bar's, so the owner filter can be read from and written to the URL.
vi.mock("next/navigation", async () => ({
  ...(await import("@/tests/helpers/server-page")).nextNavigationModule,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
// The service-role client is only handed to createRepos, which this file replaces.
vi.mock("@/lib/supabase/service", () => ({ createServiceRoleClient: () => ({}) }));
vi.mock("@/lib/auth", () => import("@/tests/helpers/server-page").then((m) => m.authModule));
vi.mock("@/lib/supabase/server", () => import("@/tests/helpers/server-page").then((m) => m.supabaseServerModule));
const preview = vi.hoisted(() => ({ role: null as string | null }));
vi.mock("@/lib/staff-preview.server", () => ({ getStaffPreviewRole: async () => preview.role }));

let dataset: InMemoryDataset;
vi.mock("@/lib/data/repos", async () => ({
  ...(await vi.importActual<typeof import("@/lib/data/repos")>("@/lib/data/repos")),
  createRepos: () => createInMemoryRepos(dataset),
}));

const track = vi.hoisted(() => vi.fn());
vi.mock("@/lib/analytics/client", () => ({ track }));

const actions = vi.hoisted(() => ({
  startEngagement: vi.fn(),
  changeEngagementStart: vi.fn(),
  logCareMessage: vi.fn(),
  updateEngagement: vi.fn(),
  closeEngagement: vi.fn(),
  renewEngagement: vi.fn(),
  proposeCareHandover: vi.fn(),
  acceptCareHandover: vi.fn(),
  declineCareHandover: vi.fn(),
  cancelCareHandover: vi.fn(),
  claimCarePlan: vi.fn(),
  takeOverCarePlan: vi.fn(),
  dismissCareTakeoverNotice: vi.fn(),
  loadPreviousCareOwner: vi.fn(),
  deleteEngagement: vi.fn(),
  getEngagementResults: vi.fn(),
  getCareMessages: vi.fn(),
  loadCarePlanActivity: vi.fn(),
  searchCareMembers: vi.fn(),
}));
vi.mock("@/app/(admin)/admin/care/actions", () => actions);

import CareIndex from "@/app/(admin)/admin/care/page";
import CareEarlierPage from "@/app/(admin)/admin/care/earlier/page";
import { SLACK_DM_SCOPES } from "@/lib/slack-connect";
import { formatDateOnly } from "@/lib/formatters";
import { tooltipText, tooltipTexts } from "@/tests/helpers/tooltip";

const CM_USER = { id: "user-community-manager", email: "cm@example.test" };
const activePage = (searchParams: Record<string, string> = {}) => CareIndex({ searchParams: Promise.resolve(searchParams) } as never);
const earlierPage = (searchParams: Record<string, string> = {}) => CareEarlierPage({ searchParams: Promise.resolve(searchParams) } as never);

const NOW = Date.parse("2026-03-20T12:00:00.000Z");
const ago = (days: number) => new Date(NOW - days * 86_400_000).toISOString();

const row = (id: string, member: string, over: Record<string, unknown> = {}) => ({
  id,
  member_id: member,
  opened_by: null,
  owned_by: CM_USER.id,
  reason: "check_in",
  opened_at: ago(10),
  period_ends_on: "2026-04-10",
  renewed_from: null,
  closed_at: null,
  ended_how: null,
  last_staff_message_at: ago(2),
  last_member_message_at: null,
  follow_up_on: null,
  handover_to: null,
  handover_by: null,
  handover_at: null,
  taken_from: null,
  taken_by: null,
  taken_at: null,
  taken_seen_at: null,
  next_step: null,
  notes: null,
  deleted_at: null,
  created_at: ago(10),
  updated_at: ago(10),
  ...over,
});

const ADA = "mbr_AAAAAAAAAAA1";
const BO = "mbr_AAAAAAAAAAA2";
const CY = "mbr_AAAAAAAAAAA3";
const DI = "mbr_AAAAAAAAAAA4";
const EV = "mbr_AAAAAAAAAAA5";

function seed() {
  dataset = new InMemoryDataset({
    members: [
      { id: ADA, name: "Ada Example", displayName: "Ada E.", email: "ada@example.test" },
      { id: BO, name: "Bo Example", email: "bo@example.test" },
      { id: CY, name: "Cy Example", email: "cy@example.test" },
      { id: DI, name: "Di Example", email: "di@example.test" },
      { id: EV, name: "Ev Example", email: "ev@example.test" },
      { id: "mbr_AAAAAAAAAAA8", name: "Cam Manager", email: "cam@example.test", userId: CM_USER.id },
      { id: "mbr_AAAAAAAAAAA9", name: "Abe Admin", email: "abe@example.test", userId: ADMIN_USER.id },
    ],
    userProfiles: [
      { id: ADMIN_USER.id, email: ADMIN_USER.email!, role: "admin" },
      { id: MEMBER_USER.id, email: MEMBER_USER.email!, role: "member" },
      { id: CM_USER.id, email: CM_USER.email, role: "community_manager" },
    ],
  });
  dataset.careEngagements.push(
    row("care_AAAAAAAAAAA1", BO, { last_staff_message_at: ago(2), owned_by: ADMIN_USER.id }), // waiting on them
    row("care_AAAAAAAAAAA2", ADA, { last_staff_message_at: ago(5), last_member_message_at: ago(1), next_step: "Ask about chapter two", follow_up_on: "2026-03-19", notes: "Mentioned her draft." }), // needs a reply, follow-up overdue
    row("care_AAAAAAAAAAA3", CY, { opened_at: ago(60), last_staff_message_at: ago(40) }), // gone quiet
    row("care_AAAAAAAAAAA4", CY, { closed_at: ago(3), ended_how: "back_in_community" }), // closed lately
    row("care_AAAAAAAAAAA5", BO, { closed_at: ago(90), ended_how: "no_reply" }), // closed long ago
    row("care_AAAAAAAAAAA6", BO, { deleted_at: ago(1) }), // removed: not listed
    row("care_AAAAAAAAAAA7", DI, { period_ends_on: "2026-03-15", last_staff_message_at: ago(8) }), // period over, inside the grace: review due
    row("care_AAAAAAAAAAA8", EV, { owned_by: ADMIN_USER.id, period_ends_on: "2026-02-01", opened_at: ago(60), last_staff_message_at: ago(55) }), // lapsed
  );
}

const RESULTS = (() => {
  const window = (name: "before" | "during" | "after", state: "complete" | "so_far" | "not_yet") => ({ name, from: "2026-02-01T05:00:00.000Z", to: "2026-03-01T05:00:00.000Z", state });
  const counts = (n: number) => ({ pricklesAttended: n, slackMessages: n + 1, firstPrickle: n === 2, firstSlackPost: false, peopleConnected: n + 2, programsStarted: n === 2 ? ["Example Program, 6 months"] : [] });
  return {
    windows: {
      before: { window: window("before", "complete"), counts: counts(1) },
      during: { window: window("during", "so_far"), counts: counts(2) },
      after: { window: window("after", "not_yet"), counts: null },
    },
    retention: {
      checkpoints: [
        { days: 60, at: "2026-05-31T04:00:00.000Z", state: "complete", membership: "on_hiatus", programs: ["Example Program, 6 months"] },
        { days: 90, at: "2026-06-30T04:00:00.000Z", state: "complete", membership: "member", programs: [] },
        { days: 180, at: "2026-09-28T04:00:00.000Z", state: "not_yet", membership: null, programs: null },
      ],
      firstLapse: { status: "on_hiatus", at: "2026-04-01T04:00:00.000Z", daysAfterStart: 31 },
    },
  };
})();

// Pinned "now" for the page (src/lib/clock reads Date) and for the browser's own timing of a close.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  resetServerPageMocks();
  preview.role = null;
  Object.values(actions).forEach((fn) => fn.mockReset());
  actions.startEngagement.mockResolvedValue({ success: true });
  actions.changeEngagementStart.mockResolvedValue({ success: true });
  actions.logCareMessage.mockResolvedValue({ success: true });
  actions.updateEngagement.mockResolvedValue({ success: true });
  actions.closeEngagement.mockResolvedValue({ success: true });
  actions.renewEngagement.mockResolvedValue({ success: true });
  for (const fn of [actions.proposeCareHandover, actions.acceptCareHandover, actions.declineCareHandover, actions.cancelCareHandover, actions.claimCarePlan, actions.takeOverCarePlan, actions.dismissCareTakeoverNotice]) fn.mockResolvedValue({ success: true });
  actions.loadPreviousCareOwner.mockResolvedValue({ name: null });
  actions.getEngagementResults.mockResolvedValue({ results: RESULTS });
  actions.deleteEngagement.mockResolvedValue({ success: true });
  actions.searchCareMembers.mockResolvedValue([{ id: BO, name: "Bo Example", detail: "bo@example.test" }]);
  track.mockClear();
  seed();
});
afterEach(() => {
  vi.useRealTimers();
  window.history.replaceState(null, "", "/");
});

// The owner chips are list items too; a card is the one with a link to the member.
const cards = () => screen.getAllByRole("listitem").filter((li) => li.querySelector("a[href^='/admin/members/']"));

describe("the Active tab", () => {
  it("lists what needs her reply first, then review due, gone quiet and waiting, and nothing that has ended", async () => {
    signInAs(CM_USER);
    await renderServerRoute(activePage, undefined as never);

    expect(screen.getByRole("heading", { name: "Hedgie Care" })).toBeInTheDocument();
    const names = cards().map((c) => within(c).getAllByRole("link")[0].textContent);
    expect(names).toEqual(["Ada E.", "Di Example", "Cy Example", "Bo Example"]);
    expect(within(cards()[0]).getByText("Needs your reply")).toBeInTheDocument();
    expect(within(cards()[1]).getByText("Review due")).toBeInTheDocument();
    expect(within(cards()[2]).getByText("Gone quiet")).toBeInTheDocument();
    expect(within(cards()[3]).getByText("Waiting on them")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Active (4)" })).toHaveAttribute("aria-selected", "true");
  });

  it("shows the display name first with the legal name beside it, and links to the member", async () => {
    signInAs(CM_USER);
    await renderServerRoute(activePage, undefined as never);

    const ada = cards()[0];
    expect(within(ada).getByRole("link", { name: "Ada E." })).toHaveAttribute("href", `/admin/members/${ADA}`);
    expect(within(ada).getByText("Ada Example")).toBeInTheDocument();
    expect(within(cards()[3]).queryByText("Bo Example", { selector: "span" })).not.toBeInTheDocument();
  });

  it("says where each one stands: who wrote last and how long ago, the period, the follow-up, the next step, the note", async () => {
    signInAs(CM_USER);
    await renderServerRoute(activePage, undefined as never);

    const ada = cards()[0];
    expect(within(ada).getByText(/Last message: they wrote yesterday/)).toBeInTheDocument();
    expect(within(ada).getByText(/Care plan ends/)).toBeInTheDocument();
    expect(within(ada).getByText("Follow up due")).toBeInTheDocument();
    expect(within(ada).getByText(/· Follow up \w+/)).toBeInTheDocument();
    expect(within(ada).getByText("Next: Ask about chapter two")).toBeInTheDocument();
    expect(within(ada).getByText("Mentioned her draft.")).toBeInTheDocument();
    expect(within(ada).getByText("A check-in · first plan")).toBeInTheDocument();
    expect(within(ada).getByText("Owner: Cam Manager")).toBeInTheDocument();
    expect(within(cards()[3]).getByText("Owner: Abe Admin")).toBeInTheDocument();
    expect(within(cards()[3]).getByText(/Last message: you wrote 2 days ago/)).toBeInTheDocument();
    expect(within(cards()[1]).getByText("The care plan is over. Renew it to keep going, or close it.")).toBeInTheDocument();
    expect(within(cards()[1]).getByText(/Care plan ended/)).toBeInTheDocument();
  });

  it("narrows the list by status", async () => {
    signInAs(CM_USER);
    await renderServerRoute(activePage, undefined as never);
    const user = userEvent.setup();

    expect(screen.getByRole("button", { name: "All (4)" })).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: "Needs your reply (1)" }));
    expect(cards()).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Review due (1)" }));
    expect(within(cards()[0]).getByText("Review due")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Gone quiet (1)" }));
    expect(within(cards()[0]).getByText("Gone quiet")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "All (4)" }));
    expect(cards()).toHaveLength(4);
  });

  it("explains an empty list, and an empty status", async () => {
    dataset.careEngagements.length = 0;
    signInAs(CM_USER);
    await renderServerRoute(activePage, undefined as never);
    expect(screen.getByText("Nothing active. Start a care plan above.")).toBeInTheDocument();

    await userEvent.setup().click(screen.getByRole("button", { name: "Waiting on them (0)" }));
    expect(screen.queryByText("Nothing here.")).not.toBeInTheDocument();
  });

  it("says nothing here for a status with none", async () => {
    dataset.careEngagements.splice(0, dataset.careEngagements.length, row("care_AAAAAAAAAAA1", BO));
    signInAs(CM_USER);
    await renderServerRoute(activePage, undefined as never);
    await userEvent.setup().click(screen.getByRole("button", { name: "Review due (0)" }));
    expect(screen.getByText("Nothing here.")).toBeInTheDocument();
  });

  it("opens for an admin, and for an admin previewing the community manager", async () => {
    signInAs(ADMIN_USER);
    await renderServerRoute(activePage, undefined as never);
    expect(screen.getByRole("button", { name: "Start a care plan" })).toBeInTheDocument();
  });

  it("puts the start button on the Active tab only, not on Earlier", async () => {
    signInAs(CM_USER);
    await renderServerRoute(earlierPage, undefined as never);
    expect(screen.queryByRole("button", { name: "Start a care plan" })).not.toBeInTheDocument();
  });

  it("has two tabs: there is no Your DMs tab, since a DM is tracked because a care plan exists", async () => {
    signInAs(CM_USER);
    await renderServerRoute(activePage, undefined as never);
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["Active (4)", "Earlier (1 lapsed)"]);
    expect(screen.queryByText(/Stop tracking this DM/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Read this DM again/)).not.toBeInTheDocument();
  });

  it("sends a signed-out visitor to /login and a member to /no-access", async () => {
    signInAs(null);
    await expectRedirect(activePage, undefined as never, "/login");
    signInAs(MEMBER_USER);
    await expectRedirect(activePage, undefined as never, "/no-access");
    signInAs(MEMBER_USER);
    await expectRedirect(earlierPage, undefined as never, "/no-access");
  });

  it("redirects an old ?tab=earlier link to the Earlier path", async () => {
    signInAs(CM_USER);
    await expectRedirect(() => CareIndex({ searchParams: Promise.resolve({ tab: "earlier" }) } as never), undefined as never, "/admin/care/earlier");
  });

  describe("without the write feature", () => {
    let restore = () => {};
    beforeEach(() => {
      restore = withdrawCommunityManagerFeatures();
    });
    afterEach(() => restore());

    it("shows the list with no form and no controls", async () => {
      signInAs(CM_USER);
      await renderServerRoute(activePage, undefined as never);
      expect(cards()).toHaveLength(4);
      expect(screen.queryByRole("button", { name: "Start a care plan" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "They replied" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Renew" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Results" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Messages" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Remove" })).not.toBeInTheDocument();
    });
  });
});

describe("an admin previewing as an assistant", () => {
  it("keeps the plan controls but not Messages or Activity during this plan, which the privacy page keeps from an assistant", async () => {
    preview.role = "assistant";
    signInAs(ADMIN_USER);
    await renderServerRoute(activePage, undefined as never);
    const card = cards()[0];
    expect(within(card).getByRole("button", { name: "Results" })).toBeInTheDocument();
    expect(within(card).queryByRole("button", { name: "Messages" })).not.toBeInTheDocument();
    expect(within(card).queryByRole("button", { name: "Activity during this plan" })).not.toBeInTheDocument();
  });

  it("still offers both to the admin themselves", async () => {
    signInAs(ADMIN_USER);
    await renderServerRoute(activePage, undefined as never);
    const card = cards()[0];
    expect(within(card).getByRole("button", { name: "Messages" })).toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "Activity during this plan" })).toBeInTheDocument();
  });
});

describe("the Earlier tab", () => {
  it("lists closed and lapsed engagements, the one that ended most recently first, and leaves out removed ones", async () => {
    signInAs(CM_USER);
    await renderServerRoute(earlierPage, undefined as never);

    expect(screen.getByRole("tab", { name: "Earlier (1 lapsed)" })).toHaveAttribute("aria-selected", "true");
    expect(cards()).toHaveLength(3);
    expect(within(cards()[0]).getByText("Closed")).toBeInTheDocument();
    expect(within(cards()[0]).getByText(/Back in the community, closed 3 days ago/)).toBeInTheDocument();
    expect(within(cards()[1]).getByText("Lapsed")).toBeInTheDocument();
    expect(within(cards()[2]).getByText(/No reply, closed 90 days ago/)).toBeInTheDocument();
  });

  it("offers no reply buttons, renewing or closing on one that has ended, but still results and edit", async () => {
    signInAs(CM_USER);
    await renderServerRoute(earlierPage, undefined as never);
    const closed = cards()[0];
    expect(within(closed).queryByRole("button", { name: "They replied" })).not.toBeInTheDocument();
    expect(within(closed).queryByRole("button", { name: "Renew" })).not.toBeInTheDocument();
    expect(within(closed).queryByRole("button", { name: "Close" })).not.toBeInTheDocument();
    expect(within(closed).getByRole("button", { name: "Edit" })).toBeInTheDocument();
    expect(within(closed).getByRole("button", { name: "Results" })).toBeInTheDocument();
  });

  it("lets her renew a lapsed one: it is still open", async () => {
    signInAs(CM_USER);
    await renderServerRoute(earlierPage, undefined as never);
    expect(within(cards()[1]).getByRole("button", { name: "Renew" })).toBeInTheDocument();
  });

  it("explains an empty tab", async () => {
    dataset.careEngagements.length = 0;
    signInAs(CM_USER);
    await renderServerRoute(earlierPage, undefined as never);
    expect(screen.getByText("Nothing has ended yet.")).toBeInTheDocument();
  });

  it("pages a long list", async () => {
    for (let i = 0; i < 25; i++) {
      dataset.careEngagements.push(row(`care_BBBBBBBBB${String(i).padStart(3, "1")}`, BO, { closed_at: ago(100 + i), ended_how: "no_reply" }));
    }
    signInAs(CM_USER);
    await renderServerRoute(earlierPage, undefined as never);
    expect(cards()).toHaveLength(20);
    expect(screen.getByText(/of 28 care plans/)).toBeInTheDocument();
  });
});

describe("the controls", () => {
  const open = async () => {
    signInAs(CM_USER);
    await renderServerRoute(activePage, undefined as never);
    return userEvent.setup();
  };

  it("logs that they replied or that she did, and reports it", async () => {
    const user = await open();
    const ada = cards()[0];

    await user.click(within(ada).getByRole("button", { name: "They replied" }));
    await user.click(within(ada).getByRole("button", { name: "I replied" }));

    expect(actions.logCareMessage).toHaveBeenNthCalledWith(1, "care_AAAAAAAAAAA2", "member");
    expect(actions.logCareMessage).toHaveBeenNthCalledWith(2, "care_AAAAAAAAAAA2", "staff");
    await waitFor(() => expect(track).toHaveBeenCalledWith("care_message_logged", { direction: "staff" }));
    expect(track).toHaveBeenCalledWith("care_message_logged", { direction: "member" });
  });

  it("shows an error from the server and does not report it", async () => {
    actions.logCareMessage.mockResolvedValue({ error: "That care plan is closed or gone." });
    const user = await open();

    await user.click(within(cards()[0]).getByRole("button", { name: "They replied" }));

    expect(await within(cards()[0]).findByRole("alert")).toHaveTextContent("That care plan is closed or gone.");
    expect(track).not.toHaveBeenCalled();
  });

  it("asks why before renewing, shows the results at that moment, then renews with the reason and reports it", async () => {
    const user = await open();
    const ada = cards()[0];

    await user.click(within(ada).getByRole("button", { name: "Renew" }));
    expect((await within(ada).findAllByRole("table")).length).toBe(2); // the measured results, loaded for the decision
    expect(actions.getEngagementResults).toHaveBeenCalledWith("care_AAAAAAAAAAA2");
    expect(actions.renewEngagement).not.toHaveBeenCalled();

    await user.click(within(ada).getByRole("button", { name: "Renew this care plan" }));
    expect(within(ada).getByRole("alert")).toHaveTextContent("Say why you are renewing");
    expect(actions.renewEngagement).not.toHaveBeenCalled();

    await user.type(within(ada).getByLabelText("Why renew? What will you do next?"), "A writing sprint in April");
    await user.click(within(ada).getByRole("button", { name: "Renew this care plan" }));

    expect(actions.renewEngagement).toHaveBeenCalledWith("care_AAAAAAAAAAA2", "A writing sprint in April");
    await waitFor(() => expect(track).toHaveBeenCalledWith("care_engagement_renewed", { days_open: 10 }));
  });

  it("shows why a renewal was refused and does not report it", async () => {
    actions.renewEngagement.mockResolvedValue({ error: "That care plan is already renewed, closed or gone. Refresh the list." });
    const user = await open();
    const ada = cards()[0];

    await user.click(within(ada).getByRole("button", { name: "Renew" }));
    await user.type(within(ada).getByLabelText("Why renew? What will you do next?"), "A plan");
    await user.click(within(ada).getByRole("button", { name: "Renew this care plan" }));

    expect(await within(ada).findByRole("alert")).toHaveTextContent("already renewed");
    expect(track).not.toHaveBeenCalled();
  });

  it("renews one whose period is over, from the Active tab (review due) and from Earlier (lapsed)", async () => {
    signInAs(CM_USER);
    await renderServerRoute(activePage, undefined as never);
    const user = userEvent.setup();
    const reviewDue = cards()[1];
    expect(within(reviewDue).getByText("Review due")).toBeInTheDocument();
    await user.click(within(reviewDue).getByRole("button", { name: "Renew" }));
    expect(within(reviewDue).getByLabelText("Why renew? What will you do next?")).toBeInTheDocument();
  });

  it("edits the reason, follow-up, next step and note", async () => {
    const user = await open();
    const ada = cards()[0];

    await user.click(within(ada).getByRole("button", { name: "Edit" }));
    await user.selectOptions(within(ada).getByLabelText("Why you are reaching out"), "encouragement");
    const next = within(ada).getByLabelText("Next step");
    await user.clear(next);
    await user.type(next, "Send a note");
    const note = within(ada).getByLabelText("Note");
    await user.clear(note);
    await user.click(within(ada).getByRole("button", { name: "Save" }));

    expect(actions.updateEngagement).toHaveBeenCalledWith("care_AAAAAAAAAAA2", { reason: "encouragement", notes: "", nextStep: "Send a note", followUpOn: "2026-03-19" });
    await waitFor(() => expect(within(cards()[0]).queryByLabelText("Next step")).not.toBeInTheDocument());
  });

  it("closes with how it ended, each ending explained, the results beside them, and never offers 'renewed'", async () => {
    const user = await open();
    const ada = cards()[0];

    await user.click(within(ada).getByRole("button", { name: "Close" }));
    expect((await within(ada).findAllByRole("table")).length).toBe(2);
    await user.click(within(ada).getByRole("button", { name: "Close this care plan" }));
    expect(within(ada).getByRole("alert")).toHaveTextContent("Pick how it ended.");
    expect(actions.closeEngagement).not.toHaveBeenCalled();

    const labels = within(ada).getAllByRole("radio").map((r) => r.closest("label")?.textContent ?? "");
    expect(labels).toHaveLength(5);
    expect(labels.join(" ")).not.toContain("Renewed");
    expect(labels[0]).toMatch(/^Left the community.*no longer a member/);
    expect(labels[1]).toMatch(/^Handed to someone else.*not yours/);
    expect(labels[2]).toMatch(/^No reply.*never answered/);
    expect(labels[3]).toMatch(/^Back in the community.*took part again/);
    expect(labels[4]).toMatch(/^Ran its course.*later check-in date/);
    expect(within(ada).getByText(/If it is still alive and you know what comes next, renew it instead/)).toBeInTheDocument();

    await user.click(within(ada).getByRole("radio", { name: /Back in the community/ }));
    await user.click(within(ada).getByRole("button", { name: "Close this care plan" }));

    expect(actions.closeEngagement).toHaveBeenCalledWith("care_AAAAAAAAAAA2", "back_in_community");
    await waitFor(() => expect(track).toHaveBeenCalledWith("care_engagement_closed", { ended_how: "back_in_community", days_open: 10 }));
  });

  it("removes an engagement only after she confirms", async () => {
    const user = await open();
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);

    await user.click(within(cards()[0]).getByRole("button", { name: "Remove" }));
    expect(actions.deleteEngagement).not.toHaveBeenCalled();
    await user.click(within(cards()[0]).getByRole("button", { name: "Remove" }));
    expect(actions.deleteEngagement).toHaveBeenCalledWith("care_AAAAAAAAAAA2");
    confirm.mockRestore();
  });

  it("closes the edit panel when Edit is pressed again", async () => {
    const user = await open();
    const ada = cards()[0];
    await user.click(within(ada).getByRole("button", { name: "Edit" }));
    expect(within(ada).getByLabelText("Next step")).toBeInTheDocument();
    await user.click(within(ada).getByRole("button", { name: "Edit" }));
    expect(within(ada).queryByLabelText("Next step")).not.toBeInTheDocument();
  });
});

describe("activity during this plan", () => {
  const page = (over: Record<string, unknown> = {}) => ({
    items: [
      { id: "act_1", occurredAt: "2026-03-18T15:00:00.000Z", label: "Posted in #writing", care: false },
      { id: "act_2", occurredAt: "2026-03-10T15:00:00.000Z", label: "Cam Manager started a care plan", care: true },
    ],
    total: 2,
    page: 1,
    pageSize: 25,
    fromIso: "2026-03-10T15:00:00.000Z",
    toIso: "2026-03-20T12:00:00.000Z",
    open: true,
    ...over,
  });

  it("opens under the plan on request, newest first, with its window and no message text, and tells the tracking plan once", async () => {
    actions.loadCarePlanActivity.mockResolvedValue(page());
    signInAs(CM_USER);
    await renderServerRoute(activePage, undefined as never);
    const user = userEvent.setup();
    const ada = cards()[0];

    expect(actions.loadCarePlanActivity).not.toHaveBeenCalled();
    await user.click(within(ada).getByRole("button", { name: "Activity during this plan" }));

    const list = (await within(ada).findByText("Posted in #writing")).closest("ul")!;
    const rows = within(list).getAllByRole("listitem");
    expect(rows.map((r) => r.textContent)).toEqual([expect.stringContaining("Posted in #writing"), expect.stringContaining("Cam Manager started a care plan")]);
    expect(actions.loadCarePlanActivity).toHaveBeenCalledWith("care_AAAAAAAAAAA2", 1);
    expect(within(ada).getByText(/until now: 2 things\. Messages show where and when, never what was said\./)).toBeInTheDocument();
    expect(track).toHaveBeenCalledWith("care_activity_opened", { plan_open: true, rows: 2 });
    expect(track).toHaveBeenCalledTimes(1);

    // Closing and reopening the panel asks again, and a Results panel is not opened by it.
    await user.click(within(ada).getByRole("button", { name: "Activity during this plan" }));
    expect(within(ada).queryByText("Posted in #writing")).not.toBeInTheDocument();
    expect(within(ada).queryAllByRole("table")).toHaveLength(0);
  });

  it("shows older rows a page at a time, never the same row twice, and hides the button when there are no more", async () => {
    actions.loadCarePlanActivity
      .mockResolvedValueOnce(page({ total: 3, items: [{ id: "act_1", occurredAt: "2026-03-18T15:00:00.000Z", label: "Posted in #writing", care: false }, { id: "act_2", occurredAt: "2026-03-17T15:00:00.000Z", label: "Attended Morning Writing", care: false }] }))
      .mockResolvedValueOnce(page({ total: 3, page: 2, items: [{ id: "act_2", occurredAt: "2026-03-17T15:00:00.000Z", label: "Attended Morning Writing", care: false }, { id: "act_3", occurredAt: "2026-03-10T15:00:00.000Z", label: "Cam Manager started a care plan", care: true }] }));
    signInAs(CM_USER);
    await renderServerRoute(activePage, undefined as never);
    const user = userEvent.setup();
    const ada = cards()[0];
    await user.click(within(ada).getByRole("button", { name: "Activity during this plan" }));
    await user.click(await within(ada).findByRole("button", { name: "Show older" }));

    await waitFor(() => expect(within(ada).getAllByRole("listitem")).toHaveLength(3));
    expect(actions.loadCarePlanActivity).toHaveBeenLastCalledWith("care_AAAAAAAAAAA2", 2);
    expect(within(ada).queryByRole("button", { name: "Show older" })).not.toBeInTheDocument();
    expect(track).toHaveBeenCalledTimes(1); // only the first page counts as opening it
  });

  it("says so when there is nothing, says where an earlier plan's window ended, and shows the error when it can't load", async () => {
    actions.loadCarePlanActivity.mockResolvedValue(page({ items: [], total: 0, open: false, fromIso: "2026-03-01T17:00:00.000Z", toIso: "2026-03-05T17:00:00.000Z" }));
    signInAs(CM_USER);
    await renderServerRoute(activePage, undefined as never);
    const user = userEvent.setup();
    await user.click(within(cards()[0]).getByRole("button", { name: "Activity during this plan" }));
    expect(await within(cards()[0]).findByText("Nothing yet in the Hub during this care plan.")).toBeInTheDocument();
    expect(within(cards()[0]).getByText(/3\/1\/2026 to 3\/5\/2026: 0 things/)).toBeInTheDocument();

    actions.loadCarePlanActivity.mockResolvedValue({ error: "Couldn't load the activity." });
    await user.click(within(cards()[0]).getByRole("button", { name: "Activity during this plan" }));
    await user.click(within(cards()[0]).getByRole("button", { name: "Activity during this plan" }));
    expect(await within(cards()[0]).findByRole("alert")).toHaveTextContent("Couldn't load the activity.");
  });

  it("is on closed plans too, each asking for its own window by its own id", async () => {
    actions.loadCarePlanActivity.mockResolvedValue(page({ open: false }));
    signInAs(CM_USER);
    await renderServerRoute(earlierPage, undefined as never);
    const closed = within(screen.getAllByRole("listitem").find((li) => li.textContent?.includes("Cy Example"))!);
    await userEvent.setup().click(closed.getAllByRole("button", { name: "Activity during this plan" })[0]);
    await waitFor(() => expect(actions.loadCarePlanActivity).toHaveBeenCalledWith(expect.stringMatching(/^care_/), 1));
  });
});

describe("the results", () => {
  it("loads on request, shows the windows with membership and programs and the honest limits, and loads once", async () => {
    signInAs(CM_USER);
    await renderServerRoute(activePage, undefined as never);
    const user = userEvent.setup();
    const ada = cards()[0];

    expect(actions.getEngagementResults).not.toHaveBeenCalled();
    await user.click(within(ada).getByRole("button", { name: "Results" }));

    expect(await within(ada).findAllByRole("table")).toHaveLength(2);
    expect(actions.getEngagementResults).toHaveBeenCalledWith("care_AAAAAAAAAAA2");
    const [windows, staying] = within(ada).getAllByRole("table");
    const rows = within(windows).getAllByRole("row");
    expect(rows).toHaveLength(4); // header and three windows
    expect(within(rows[1]).getByText("Before")).toBeInTheDocument();
    expect(within(rows[1]).getAllByText("None")).toHaveLength(2); // no firsts in the window, and no programs started
    expect(within(rows[2]).getByText(/so far/)).toBeInTheDocument();
    expect(within(rows[2]).getByText("first prickle")).toBeInTheDocument();
    expect(within(rows[2]).getByText("Example Program, 6 months")).toBeInTheDocument();
    expect(within(rows[3]).getByText("Not yet")).toBeInTheDocument();

    // How they stayed: three distinct states at each checkpoint, "Not yet" for one that has not passed.
    const checkpoints = within(staying).getAllByRole("row");
    expect(checkpoints).toHaveLength(4);
    expect(within(checkpoints[1]).getByText("60 days after the care plan")).toBeInTheDocument();
    expect(within(checkpoints[1]).getByText("On hiatus")).toBeInTheDocument();
    expect(within(checkpoints[1]).getByText("Example Program, 6 months")).toBeInTheDocument();
    expect(within(checkpoints[2]).getByText("Active")).toBeInTheDocument();
    expect(within(checkpoints[3]).getByText("Not yet")).toBeInTheDocument();
    expect(within(ada).getByText(/First went on hiatus: 31 days after it started/)).toBeInTheDocument();
    expect(within(ada).getByText(/even if they came back/)).toBeInTheDocument();
    expect(within(ada).getByText(/read each one as a story, not a score/)).toBeInTheDocument();
    expect(within(ada).getByText(/do not show the outreach caused it/)).toBeInTheDocument();

    await user.click(within(ada).getByRole("button", { name: "Results" }));
    expect(within(ada).queryAllByRole("table")).toHaveLength(0);
    await user.click(within(ada).getByRole("button", { name: "Results" }));
    expect(within(ada).getAllByRole("table")).toHaveLength(2);
    expect(actions.getEngagementResults).toHaveBeenCalledTimes(1);
  });

  it("shows the error when they can't be counted", async () => {
    actions.getEngagementResults.mockResolvedValue({ error: "Couldn't work out the results." });
    signInAs(CM_USER);
    await renderServerRoute(activePage, undefined as never);

    await userEvent.setup().click(within(cards()[0]).getByRole("button", { name: "Results" }));

    expect(await within(cards()[0]).findByRole("alert")).toHaveTextContent("Couldn't work out the results.");
    expect(within(cards()[0]).queryAllByRole("table")).toHaveLength(0);
  });
});

describe("the messages in a member's care plans", () => {
  const PLAN_NEW = { id: "care_AAAAAAAAAAA2", openedAt: "2026-03-10T10:00:00.000Z", closedAt: null, ownerName: "Cam Example" };
  const PLAN_OLD = { id: "care_AAAAAAAAAAB9", openedAt: "2026-02-01T10:00:00.000Z", closedAt: "2026-02-20T10:00:00.000Z", ownerName: "Olly Example" };
  const message = (key: string, planId: string, at: string, over: Record<string, unknown> = {}) => ({ key, planId, at, fromMember: false, author: "Cam Example", text: key, hasFiles: false, ...over });

  it("opens from the Messages button, shows the full text grouped by plan with who and when, and says it is on record", async () => {
    const long = `${"a very long message ".repeat(30)}end`;
    actions.getCareMessages.mockResolvedValue({
      page: {
        plans: [PLAN_NEW, PLAN_OLD],
        messages: [message("newest", PLAN_NEW.id, "2026-03-11T15:00:00.000Z", { fromMember: true, author: "Ada E.", text: "Thanks!\nSecond line", hasFiles: true }), message("long", PLAN_NEW.id, "2026-03-10T15:00:00.000Z", { text: long }), message("earlier", PLAN_OLD.id, "2026-02-02T15:00:00.000Z")],
        olderBefore: null,
        tracked: true,
      },
    });
    signInAs(CM_USER);
    await renderServerRoute(activePage, undefined as never);
    const user = userEvent.setup();
    const ada = cards()[0];

    expect(actions.getCareMessages).not.toHaveBeenCalled();
    await user.click(within(ada).getByRole("button", { name: "Messages" }));

    expect(await within(ada).findByText(/Everything sent in the DM\(s\) tracked for this member/)).toBeInTheDocument();
    expect(within(ada).getByText(/recorded in the audit log, without the messages/)).toBeInTheDocument();
    expect(actions.getCareMessages).toHaveBeenCalledWith(ada.querySelector("a[href^='/admin/members/']")!.getAttribute("href")!.split("/").pop(), null);
    const headings = within(ada).getAllByRole("heading", { level: 4 }).map((h) => h.textContent);
    expect(headings[0]).toMatch(/^Care plan started .*, still open, owner Cam Example$/);
    expect(headings[1]).toMatch(/closed .*, owner Olly Example$/);
    expect(within(ada).getByText(long)).toBeInTheDocument();
    expect(within(ada).getByText(/Thanks!\s*Second line/)).toBeInTheDocument();
    expect(within(ada).getByText("(with a file)")).toBeInTheDocument();
    expect(within(ada.querySelector("section")!).getByText("Ada E.")).toBeInTheDocument();
    expect(within(ada).queryByRole("button", { name: "Older messages" })).not.toBeInTheDocument();
  });

  it("loads older messages a page at a time, adding them to the plans without repeating one", async () => {
    actions.getCareMessages
      .mockResolvedValueOnce({ page: { plans: [PLAN_NEW, PLAN_OLD], messages: [message("m2", PLAN_NEW.id, "2026-03-11T15:00:00.000Z")], olderBefore: "2026-03-11T15:00:00.000Z", tracked: true } })
      .mockResolvedValueOnce({ page: { plans: [PLAN_NEW, PLAN_OLD], messages: [message("m2", PLAN_NEW.id, "2026-03-11T15:00:00.000Z"), message("m1", PLAN_OLD.id, "2026-02-02T15:00:00.000Z")], olderBefore: null, tracked: true } });
    signInAs(CM_USER);
    await renderServerRoute(activePage, undefined as never);
    const user = userEvent.setup();
    const ada = cards()[0];
    await user.click(within(ada).getByRole("button", { name: "Messages" }));
    expect(await within(ada).findByText("m2")).toBeInTheDocument();
    expect(within(ada).queryByText("m1")).not.toBeInTheDocument();

    await user.click(within(ada).getByRole("button", { name: "Older messages" }));

    expect(await within(ada).findByText("m1")).toBeInTheDocument();
    expect(within(ada).getAllByText("m2")).toHaveLength(1);
    expect(actions.getCareMessages).toHaveBeenLastCalledWith(expect.any(String), "2026-03-11T15:00:00.000Z");
    expect(within(ada).queryByRole("button", { name: "Older messages" })).not.toBeInTheDocument();
  });

  it("says when no DM is tracked for the member's plans, when a plan had no messages, and shows an error instead of text", async () => {
    signInAs(CM_USER);
    await renderServerRoute(activePage, undefined as never);
    const user = userEvent.setup();
    const ada = cards()[0];

    actions.getCareMessages.mockResolvedValueOnce({ page: { plans: [PLAN_NEW], messages: [], olderBefore: null, tracked: false } });
    await user.click(within(ada).getByRole("button", { name: "Messages" }));
    expect(await within(ada).findByText(/No DM with this member is tracked for their care plans/)).toBeInTheDocument();
    await user.click(within(ada).getByRole("button", { name: "Messages" }));

    actions.getCareMessages.mockResolvedValueOnce({ page: { plans: [PLAN_NEW], messages: [], olderBefore: null, tracked: true } });
    await user.click(within(ada).getByRole("button", { name: "Messages" }));
    expect(await within(ada).findByText(/No messages were sent in the tracked DMs during these care plans/)).toBeInTheDocument();
    await user.click(within(ada).getByRole("button", { name: "Messages" }));

    actions.getCareMessages.mockResolvedValueOnce({ error: "Couldn't record that you opened these messages, so they are not shown. Try again." });
    await user.click(within(ada).getByRole("button", { name: "Messages" }));
    expect(await within(ada).findByRole("alert")).toHaveTextContent(/so they are not shown/);
  });
});

describe("starting a care plan", () => {
  const openPage = async () => {
    signInAs(CM_USER);
    await renderServerRoute(activePage, undefined as never);
    return userEvent.setup();
  };
  // The form is in a dialog behind a button at the top of the Active tab.
  const open = async () => {
    const user = await openPage();
    await user.click(screen.getByRole("button", { name: "Start a care plan" }));
    return user;
  };
  const fillBo = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.type(screen.getByRole("combobox", { name: "Member" }), "bo");
    await user.click(await screen.findByRole("option", { name: /Bo Example/ }));
    await user.click(screen.getByRole("radio", { name: /A welcome/ }));
  };

  it("keeps the form out of the way until the button opens it, in a labelled dialog that takes focus", async () => {
    const user = await openPage();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Note")).not.toBeInTheDocument();
    const button = screen.getByRole("button", { name: "Start a care plan" });
    expect(button).toHaveAttribute("data-track", "care-start-open");
    // The button sits above the care plans, not below them.
    expect(button.compareDocumentPosition(cards()[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    await user.click(button);
    const dialog = screen.getByRole("dialog", { name: "Start a care plan" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
    expect(within(dialog).getByRole("button", { name: "Start plan" })).toHaveAttribute("data-track", "care-start");
  });

  it("closes on Escape or the close button without saving, and gives focus back to the button", async () => {
    const user = await open();
    await user.type(screen.getByLabelText("Note"), "Half written");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start a care plan" })).toHaveFocus();

    await user.click(screen.getByRole("button", { name: "Start a care plan" }));
    expect(screen.getByLabelText("Note")).toHaveValue("");
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(actions.startEngagement).not.toHaveBeenCalled();
  });

  it("can't be closed while a start is on its way", async () => {
    let finish: (v: { success: true }) => void = () => {};
    actions.startEngagement.mockReturnValue(new Promise((r) => (finish = r)));
    const user = await open();
    await fillBo(user);
    await user.click(screen.getByRole("button", { name: "Start plan" }));
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    finish({ success: true });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("explains each reason in a line, so two people pick the same one", async () => {
    await open();
    const radios = screen.getAllByRole("radio", { name: /.+/ }).filter((r) => (r as HTMLInputElement).name === "care-reason");
    expect(radios).toHaveLength(6);
    expect(screen.getByText("You are saying hello to someone you have not spoken with yet.")).toBeInTheDocument();
    expect(screen.getByText("You are asking how their writing is going.")).toBeInTheDocument();
  });

  describe("the form asks nothing about where, or who wrote first", () => {
    it("has no channel selector and no 'They wrote to me first' tick: a care plan belongs to the member, and a tracked DM or the log buttons say who spoke", async () => {
      await open();
      expect(screen.queryByLabelText("Where")).not.toBeInTheDocument();
      expect(screen.queryByLabelText("They wrote to me first")).not.toBeInTheDocument();
      expect(screen.queryByText(/tells who wrote first/)).not.toBeInTheDocument();
      expect(screen.getByLabelText("When did this start?")).toBeInTheDocument();
      expect(screen.getByLabelText("Follow up on")).toBeInTheDocument();
      expect(screen.getByLabelText("Note")).toBeInTheDocument();
    });
  });

  it("calls the start button for what it does, not the heading's words", async () => {
    await open();
    expect(screen.getByRole("heading", { name: "Start a care plan" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start plan" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Start care plan" })).not.toBeInTheDocument();
  });

  it("says who cared for the member before, when it is someone else, and nothing when it is no one", async () => {
    actions.loadPreviousCareOwner.mockResolvedValueOnce({ name: "Olly Example" });
    const user = await open();
    expect(screen.queryByText(/Previously cared for by/)).not.toBeInTheDocument();

    await user.type(screen.getByRole("combobox", { name: "Member" }), "bo");
    await user.click(await screen.findByRole("option", { name: /Bo Example/ }));

    expect(await screen.findByText("Previously cared for by Olly Example.")).toBeInTheDocument();
    expect(actions.loadPreviousCareOwner).toHaveBeenCalledWith(BO);
    expect(within(screen.getByRole("dialog")).queryByText(/hand over|accept/i)).not.toBeInTheDocument(); // information only: the plan will be hers
  });

  it("says nothing about a previous owner when there is none", async () => {
    const user = await open();
    await user.type(screen.getByRole("combobox", { name: "Member" }), "bo");
    await user.click(await screen.findByRole("option", { name: /Bo Example/ }));
    await waitFor(() => expect(actions.loadPreviousCareOwner).toHaveBeenCalledWith(BO));
    expect(screen.queryByText(/Previously cared for by/)).not.toBeInTheDocument();
  });

  it("says nothing, and still lets her start, when the lookup fails", async () => {
    actions.loadPreviousCareOwner.mockRejectedValueOnce(new Error("offline"));
    const user = await open();
    await fillBo(user);
    await waitFor(() => expect(actions.loadPreviousCareOwner).toHaveBeenCalled());
    expect(screen.queryByText(/Previously cared for by/)).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Start plan" }));
    expect(actions.startEngagement).toHaveBeenCalled();
  });

  it("asks for a member first, then a reason", async () => {
    const user = await open();

    await user.click(screen.getByRole("button", { name: "Start plan" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Pick a member.");
    expect(screen.getByRole("dialog")).toBeInTheDocument(); // a validation error keeps it open
    expect(actions.startEngagement).not.toHaveBeenCalled();
  });

  it("finds a member, starts the care plan with what was filled in, closes the dialog and opens empty next time", async () => {
    const user = await open();

    await user.type(screen.getByRole("combobox", { name: "Member" }), "bo");
    await user.click(await screen.findByRole("option", { name: /Bo Example/ }));
    await user.click(screen.getByRole("radio", { name: /A welcome/ }));
    await user.type(screen.getByLabelText("Note"), "Joined last week");
    await user.click(screen.getByRole("button", { name: "Start plan" }));

    expect(actions.startEngagement).toHaveBeenCalledWith({ memberId: BO, startedOn: "2026-03-20", reason: "welcome", notes: "Joined last week", followUpOn: "" });
    await waitFor(() => expect(track).toHaveBeenCalledWith("care_engagement_started", { reason: "welcome", backdated: false }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "Start a care plan" }));
    expect(screen.getByLabelText("Note")).toHaveValue("");
    expect(screen.getByRole("radio", { name: /A welcome/ })).not.toBeChecked();
  });

  it("asks when it started, today by default and never after today, and sends the day she picks", async () => {
    const user = await open();
    const when = screen.getByLabelText("When did this start?");
    expect(when).toHaveValue("2026-03-20"); // the Eastern day of the pinned clock
    expect(when).toHaveAttribute("max", "2026-03-20");

    await user.type(screen.getByRole("combobox", { name: "Member" }), "bo");
    await user.click(await screen.findByRole("option", { name: /Bo Example/ }));
    await user.click(screen.getByRole("radio", { name: /A welcome/ }));
    fireEvent.change(when, { target: { value: "2026-03-13" } });
    await user.click(screen.getByRole("button", { name: "Start plan" }));

    expect(actions.startEngagement).toHaveBeenCalledWith(expect.objectContaining({ memberId: BO, startedOn: "2026-03-13" }));
    await waitFor(() => expect(track).toHaveBeenCalledWith("care_engagement_started", { reason: "welcome", backdated: true }));
    // After starting, the dialog closes and the day is today again for the next one.
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "Start a care plan" }));
    expect(screen.getByLabelText("When did this start?")).toHaveValue("2026-03-20");
  });

  it("will not start without a day", async () => {
    const user = await open();
    await user.type(screen.getByRole("combobox", { name: "Member" }), "bo");
    await user.click(await screen.findByRole("option", { name: /Bo Example/ }));
    await user.click(screen.getByRole("radio", { name: /A welcome/ }));
    fireEvent.change(screen.getByLabelText("When did this start?"), { target: { value: "" } });
    await user.click(screen.getByRole("button", { name: "Start plan" }));

    expect(screen.getByRole("alert")).toHaveTextContent("Pick the day it started.");
    expect(actions.startEngagement).not.toHaveBeenCalled();
  });

  it("keeps what was typed and says why when the server refuses", async () => {
    actions.startEngagement.mockResolvedValue({ error: "There is already an open care plan with them. Log a message there, or renew it." });
    const user = await open();

    await user.type(screen.getByRole("combobox", { name: "Member" }), "bo");
    await user.click(await screen.findByRole("option", { name: /Bo Example/ }));
    await user.click(screen.getByRole("radio", { name: /An introduction/ }));
    await user.type(screen.getByLabelText("Note"), "Hi there");
    await user.click(screen.getByRole("button", { name: "Start plan" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("already an open care plan");
    expect(screen.getByLabelText("Note")).toHaveValue("Hi there");
    expect(screen.getByRole("dialog", { name: "Start a care plan" })).toBeInTheDocument();
    expect(track).not.toHaveBeenCalled();
  });
});

describe("what is overdue", () => {
  it("shows the lapsed and review due counts and whose they are, to anyone who opens the page", async () => {
    signInAs(CM_USER);
    await renderServerRoute(activePage, undefined as never);

    const overdue = screen.getByRole("region", { name: "Overdue" });
    expect(within(overdue).getByRole("link", { name: "Lapsed: 1" })).toHaveAttribute("href", "/admin/care/earlier");
    expect(within(overdue).getByRole("link", { name: "Review due: 1" })).toHaveAttribute("href", "/admin/care");
    const rows = within(within(overdue).getByRole("table")).getAllByRole("row");
    expect(rows).toHaveLength(3); // header, the owner of the lapsed one first, then the owner of the review due one
    expect(within(rows[1]).getByText("Abe Admin")).toBeInTheDocument();
    expect(within(rows[2]).getByText("Cam Manager")).toBeInTheDocument();
  });

  it("says nothing is overdue, with no table, when nothing is", async () => {
    dataset.careEngagements.length = 0;
    signInAs(ADMIN_USER);
    await renderServerRoute(activePage, undefined as never);
    const overdue = screen.getByRole("region", { name: "Overdue" });
    expect(within(overdue).getByText("Nothing is overdue.")).toBeInTheDocument();
    expect(within(overdue).queryByRole("table")).not.toBeInTheDocument();
  });

  it("marks a lapsed engagement and offers it a renewal from Earlier, and narrows Earlier to lapsed or closed", async () => {
    signInAs(CM_USER);
    await renderServerRoute(earlierPage, undefined as never);
    const user = userEvent.setup();

    expect(screen.getByRole("button", { name: "All (3)" })).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: "Lapsed (1)" }));
    expect(cards()).toHaveLength(1);
    expect(within(cards()[0]).getByText("Lapsed")).toBeInTheDocument();
    expect(within(cards()[0]).getByText(/nobody renewed or closed it/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Closed (2)" }));
    expect(cards()).toHaveLength(2);
  });
});

describe("the owner filter", () => {
  it("narrows to Mine and back to Everyone, counts shown beside each owner's avatar, and writes the choice to the address", async () => {
    signInAs(CM_USER);
    await renderServerRoute(activePage, undefined as never);
    const user = userEvent.setup();

    expect(cards()).toHaveLength(4);
    await user.click(screen.getByRole("button", { name: "Mine" }));
    expect(cards().map((c) => within(c).getAllByRole("link")[0].textContent)).toEqual(["Ada E.", "Di Example", "Cy Example"]);
    expect(window.location.search).toBe("?owner=me");
    expect(screen.getByRole("button", { name: "All (3)" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Everyone" }));
    expect(cards()).toHaveLength(4);
    expect(window.location.search).toBe("");
  });

  it("shows one avatar chip per owner with their count, and a click filters to them and a second click clears it", async () => {
    signInAs(CM_USER);
    await renderServerRoute(activePage, undefined as never);
    const user = userEvent.setup();

    const owners = within(screen.getByRole("list", { name: "Owners" }));
    expect(owners.getAllByRole("button")).toHaveLength(2);
    await user.click(owners.getByRole("button", { name: "Abe Admin, 1" }));
    expect(cards()).toHaveLength(1);
    expect(within(cards()[0]).getByText("Owner: Abe Admin")).toBeInTheDocument();
    expect(window.location.search).toBe(`?owner=${ADMIN_USER.id}`);
    expect(owners.getByRole("button", { name: "Abe Admin, 1" })).toHaveAttribute("aria-pressed", "true");

    await user.click(owners.getByRole("button", { name: "Abe Admin, 1" }));
    expect(cards()).toHaveLength(4);
  });

  it("finds an owner by name in the search, and clears with the search emptied", async () => {
    signInAs(CM_USER);
    await renderServerRoute(activePage, undefined as never);
    const user = userEvent.setup();

    await user.type(screen.getByRole("combobox", { name: "Find an owner" }), "abe");
    await user.click(await screen.findByRole("option", { name: /Abe Admin/ }));
    expect(cards()).toHaveLength(1);
    expect(window.location.search).toBe(`?owner=${ADMIN_USER.id}`);
  });

  it("starts from the owner in the address, so a reload or a shared link lands on it", async () => {
    window.history.replaceState(null, "", `/admin/care?owner=${CM_USER.id}`);
    signInAs(CM_USER);
    await renderServerRoute(activePage, undefined as never);
    expect(cards()).toHaveLength(3);
    expect(screen.getByRole("button", { name: "Cam Manager, 3" })).toHaveAttribute("aria-pressed", "true");
  });

  it("can show the engagements nobody owns", async () => {
    dataset.careEngagements[0].owned_by = null;
    signInAs(CM_USER);
    await renderServerRoute(activePage, undefined as never);
    const user = userEvent.setup();

    await user.click(within(screen.getByRole("list", { name: "Owners" })).getByRole("button", { name: "Unassigned, 1" }));
    expect(cards()).toHaveLength(1);
    expect(within(cards()[0]).getByText("Owner: Unassigned")).toBeInTheDocument();
    expect(window.location.search).toBe("?owner=unassigned");
  });

  it("filters Earlier on its own, the same way", async () => {
    signInAs(CM_USER);
    await renderServerRoute(earlierPage, undefined as never);
    const user = userEvent.setup();

    expect(cards()).toHaveLength(3);
    await user.click(screen.getByRole("button", { name: "Mine" }));
    expect(cards()).toHaveLength(2); // the lapsed one is Abe's
  });
});

describe("an admin takes a plan over, and the previous owner is told", () => {
  const open = async (user: Parameters<typeof signInAs>[0] = CM_USER) => {
    signInAs(user);
    await renderServerRoute(activePage, undefined as never);
    return userEvent.setup();
  };
  const planOf = (name: string) => cards().find((c) => within(c).queryByText(name))!;

  it("offers an admin Take over on an open plan someone else owns, and on no other", async () => {
    await open(ADMIN_USER);

    expect(within(planOf("Ada E.")).getByRole("button", { name: "Take over" })).toBeInTheDocument(); // Cam's
    expect(within(planOf("Cy Example")).getByRole("button", { name: "Take over" })).toBeInTheDocument(); // Cam's
    expect(within(planOf("Bo Example")).queryByRole("button", { name: "Take over" })).not.toBeInTheDocument(); // already hers
  });

  it("offers it on no closed plan, which keeps its owner", async () => {
    signInAs(ADMIN_USER);
    await renderServerRoute(earlierPage, undefined as never);

    expect(screen.queryByRole("button", { name: "Take over" })).not.toBeInTheDocument();
  });

  it("offers it to no community manager: they hand over, and the receiver accepts", async () => {
    await open(CM_USER);

    expect(screen.queryByRole("button", { name: "Take over" })).not.toBeInTheDocument();
    expect(within(planOf("Bo Example")).queryByRole("button", { name: "Take over" })).not.toBeInTheDocument(); // an admin's plan
  });

  it("asks first, naming who it is taken from and that they will see a notice, then takes it", async () => {
    const user = await open(ADMIN_USER);
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const ada = planOf("Ada E.");

    await user.click(within(ada).getByRole("button", { name: "Take over" }));
    expect(confirm).toHaveBeenCalledWith("Take this care plan over from Cam Manager? They will see a notice on their page.");
    expect(actions.takeOverCarePlan).not.toHaveBeenCalled();

    confirm.mockReturnValue(true);
    await user.click(within(ada).getByRole("button", { name: "Take over" }));
    expect(actions.takeOverCarePlan).toHaveBeenCalledWith("care_AAAAAAAAAAA2");
    expect(track).toHaveBeenCalledWith("care_plan_taken_over", {});
    confirm.mockRestore();
  });

  it("shows why it was refused, and does not count it", async () => {
    actions.takeOverCarePlan.mockResolvedValue({ error: "You already own this care plan." });
    const user = await open(ADMIN_USER);
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);

    await user.click(within(planOf("Ada E.")).getByRole("button", { name: "Take over" }));

    expect(await within(planOf("Ada E.")).findByRole("alert")).toHaveTextContent("You already own this care plan.");
    expect(track).not.toHaveBeenCalledWith("care_plan_taken_over", {});
    confirm.mockRestore();
  });

  it("keeps Take this care plan for a plan nobody owns, with no Take over beside it", async () => {
    dataset.careEngagements.find((c) => c.id === "care_AAAAAAAAAAA2")!.owned_by = null;
    await open(ADMIN_USER);

    const ada = planOf("Ada E.");
    expect(within(ada).getByRole("button", { name: "Take this care plan" })).toBeInTheDocument();
    expect(within(ada).queryByRole("button", { name: "Take over" })).not.toBeInTheDocument();
  });

  describe("the notice for the previous owner", () => {
    const tookOver = (over: Record<string, unknown> = {}) =>
      Object.assign(dataset.careEngagements.find((c) => c.id === "care_AAAAAAAAAAA2")!, { owned_by: ADMIN_USER.id, taken_from: CM_USER.id, taken_by: ADMIN_USER.id, taken_at: ago(1), taken_seen_at: null, ...over });

    it("says who took which member's care plan and when, with Dismiss, next to where hand-overs are answered", async () => {
      tookOver();
      const user = await open(CM_USER);
      const section = screen.getByRole("region", { name: "Taken over" });

      expect(within(section).getByText(/Abe Admin took over/)).toHaveTextContent(`Abe Admin took over Ada E.'s care plan on ${formatDateOnly("2026-03-19")}.`);
      expect(within(section).getByRole("link", { name: "Ada E." })).toHaveAttribute("href", `/admin/members/${ADA}`);

      await user.click(within(section).getByRole("button", { name: "Dismiss" }));
      expect(actions.dismissCareTakeoverNotice).toHaveBeenCalledWith("care_AAAAAAAAAAA2");
      expect(track).toHaveBeenCalledWith("care_takeover_notice_dismissed", {});
    });

    it("is shown on the Earlier tab too, to the previous owner only, and not once dismissed", async () => {
      tookOver();
      signInAs(CM_USER);
      await renderServerRoute(earlierPage, undefined as never);
      expect(screen.getByRole("region", { name: "Taken over" })).toBeInTheDocument();
      cleanup();

      await open(ADMIN_USER); // the one who took it
      expect(screen.queryByRole("region", { name: "Taken over" })).not.toBeInTheDocument();
      cleanup();

      tookOver({ taken_seen_at: ago(0) });
      await open(CM_USER);
      expect(screen.queryByRole("region", { name: "Taken over" })).not.toBeInTheDocument();
    });

    it("says an admin when the account that took it is gone, and shows why a dismissal was refused", async () => {
      tookOver({ taken_by: null });
      actions.dismissCareTakeoverNotice.mockResolvedValue({ error: "That notice is already gone." });
      const user = await open(CM_USER);
      const section = screen.getByRole("region", { name: "Taken over" });
      expect(within(section).getByText(/An admin took over/)).toBeInTheDocument();

      await user.click(within(section).getByRole("button", { name: "Dismiss" }));

      expect(await within(section).findByRole("alert")).toHaveTextContent("That notice is already gone.");
      expect(track).not.toHaveBeenCalledWith("care_takeover_notice_dismissed", {});
    });
  });
});

describe("handing a care plan over: it takes two", () => {
  const OWNER_B = ADMIN_USER.id;
  const adaCard = () => cards()[0]; // Ada's, owned by Cam (the community manager)
  const open = async (user: Parameters<typeof signInAs>[0] = CM_USER) => {
    signInAs(user);
    await renderServerRoute(activePage, undefined as never);
    return userEvent.setup();
  };

  it("offers the plan to the one picked and refreshes: it only offers, nothing is reassigned", async () => {
    const user = await open();
    const ada = adaCard();

    await user.click(within(ada).getByRole("button", { name: "Hand over to…" }));
    expect(within(ada).getByText(/They are asked to accept it. The care plan stays yours until they do./)).toBeInTheDocument();
    await user.click(within(ada).getByRole("combobox", { name: "Hand it over to" }));
    await user.click(await screen.findByRole("option", { name: /Abe Admin/ }));

    expect(actions.proposeCareHandover).toHaveBeenCalledWith("care_AAAAAAAAAAA2", OWNER_B);
    expect(track).toHaveBeenCalledWith("care_handover_proposed", {});
    expect(screen.queryByRole("button", { name: "Reassign" })).not.toBeInTheDocument();
  });

  it("shows the refusal from the server and reports nothing", async () => {
    actions.proposeCareHandover.mockResolvedValue({ error: "Pick someone on the team who looks after care plans." });
    const user = await open();
    const ada = adaCard();

    await user.click(within(ada).getByRole("button", { name: "Hand over to…" }));
    await user.click(within(ada).getByRole("combobox", { name: "Hand it over to" }));
    await user.click(await screen.findByRole("option", { name: /Abe Admin/ }));

    expect(await within(ada).findByRole("alert")).toHaveTextContent("Pick someone on the team who looks after care plans.");
    expect(track).not.toHaveBeenCalledWith("care_handover_proposed", {});
  });

  it("does not offer the current owner, or herself", async () => {
    const user = await open();
    const ada = adaCard(); // Cam's

    await user.click(within(ada).getByRole("button", { name: "Hand over to…" }));
    await user.click(within(ada).getByRole("combobox", { name: "Hand it over to" }));
    expect(await screen.findByRole("option", { name: /Abe Admin/ })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /Cam Manager/ })).not.toBeInTheDocument();
    expect(actions.proposeCareHandover).not.toHaveBeenCalled();
  });

  it("is offered on a plan she owns and not on a colleague's, unless an admin is acting for them", async () => {
    await open();
    const bo = cards().find((c) => within(c).queryByText("Bo Example"))!; // Abe's plan
    expect(within(bo).queryByRole("button", { name: "Hand over to…" })).not.toBeInTheDocument();
    cleanup();

    await open(ADMIN_USER);
    const boAdmin = cards().find((c) => within(c).queryByText("Bo Example"))!;
    const adaAdmin = cards().find((c) => within(c).queryByText("Ada E."))!; // Cam's plan: an admin may offer it for her
    expect(within(boAdmin).getByRole("button", { name: "Hand over to…" })).toBeInTheDocument();
    expect(within(adaAdmin).getByRole("button", { name: "Hand over to…" })).toBeInTheDocument();
  });

  describe("while an offer waits", () => {
    beforeEach(() => {
      Object.assign(dataset.careEngagements.find((c) => c.id === "care_AAAAAAAAAAA2")!, { handover_to: ADMIN_USER.id, handover_by: CM_USER.id, handover_at: ago(1) });
    });

    it("says on the proposer's plan who it is waiting for, keeps the owner, and offers Cancel instead of another hand-over", async () => {
      const user = await open();
      const ada = adaCard();

      expect(within(ada).getByText(/Waiting for Abe Admin to accept/)).toBeInTheDocument();
      expect(within(ada).getByText("Owner: Cam Manager")).toBeInTheDocument();
      expect(within(ada).queryByRole("button", { name: "Hand over to…" })).not.toBeInTheDocument();

      await user.click(within(ada).getByRole("button", { name: "Cancel" }));
      expect(actions.cancelCareHandover).toHaveBeenCalledWith("care_AAAAAAAAAAA2");
      expect(track).toHaveBeenCalledWith("care_handover_cancelled", {});
    });

    it("shows the receiver a Waiting for you section with the member, who it is from, and Accept and Decline", async () => {
      const user = await open(ADMIN_USER);
      const section = screen.getByRole("region", { name: "Waiting for you" });

      expect(within(section).getByRole("link", { name: "Ada E." })).toHaveAttribute("href", `/admin/members/${ADA}`);
      expect(within(section).getByText("From Cam Manager")).toBeInTheDocument();

      await user.click(within(section).getByRole("button", { name: "Accept" }));
      expect(actions.acceptCareHandover).toHaveBeenCalledWith("care_AAAAAAAAAAA2");
      expect(track).toHaveBeenCalledWith("care_handover_accepted", {});
      await user.click(within(section).getByRole("button", { name: "Decline" }));
      expect(actions.declineCareHandover).toHaveBeenCalledWith("care_AAAAAAAAAAA2");
      expect(track).toHaveBeenCalledWith("care_handover_declined", {});
    });

    it("tells the receiver, on the plan itself, that it is offered to them, with the answer left to the section at the top", async () => {
      await open(ADMIN_USER);
      const ada = within(screen.getByRole("region", { name: "Active care plans" })).getAllByRole("listitem").find((c) => within(c).queryByText("Owner: Cam Manager"))!;
      expect(within(ada).getByText(/Offered to you by Cam Manager/)).toBeInTheDocument();
      expect(within(ada).queryByRole("button", { name: "Cancel" })).toBeInTheDocument(); // an admin may take any offer back
      expect(within(ada).queryByRole("button", { name: "Accept" })).not.toBeInTheDocument(); // answering is at the top of the page
    });

    it("shows the same section on the Earlier tab, and nothing to anyone it is not for", async () => {
      signInAs(ADMIN_USER);
      await renderServerRoute(earlierPage, undefined as never);
      expect(screen.getByRole("region", { name: "Waiting for you" })).toBeInTheDocument();
      cleanup();

      await open(CM_USER);
      expect(screen.queryByRole("region", { name: "Waiting for you" })).not.toBeInTheDocument();
    });

    it("shows why an answer was refused", async () => {
      actions.acceptCareHandover.mockResolvedValue({ error: "That hand-over is no longer waiting. Refresh the list." });
      const user = await open(ADMIN_USER);

      await user.click(within(screen.getByRole("region", { name: "Waiting for you" })).getByRole("button", { name: "Accept" }));

      expect(await screen.findByRole("alert")).toHaveTextContent("no longer waiting");
      expect(track).not.toHaveBeenCalledWith("care_handover_accepted", {});
    });

    it("says who offered it when that is not the owner, and no one when the plan has none", async () => {
      const plan = dataset.careEngagements.find((c) => c.id === "care_AAAAAAAAAAA2")!;
      plan.handover_by = ADMIN_USER.id;
      await open(ADMIN_USER);
      expect(within(screen.getByRole("region", { name: "Waiting for you" })).getByText("From Cam Manager · offered by Abe Admin")).toBeInTheDocument();
      cleanup();

      plan.owned_by = null;
      plan.handover_by = null;
      await open(ADMIN_USER);
      expect(within(screen.getByRole("region", { name: "Waiting for you" })).getByText(/No one holds it now/)).toBeInTheDocument();
    });
  });

  it("lets a staff member take a plan nobody owns", async () => {
    dataset.careEngagements.find((c) => c.id === "care_AAAAAAAAAAA2")!.owned_by = null;
    const user = await open();
    const ada = adaCard();

    expect(within(ada).getByText("Owner: Unassigned")).toBeInTheDocument();
    expect(within(ada).queryByRole("button", { name: "Hand over to…" })).not.toBeInTheDocument(); // offering one nobody owns is for admins
    await user.click(within(ada).getByRole("button", { name: "Take this care plan" }));
    expect(actions.claimCarePlan).toHaveBeenCalledWith("care_AAAAAAAAAAA2");
    expect(track).toHaveBeenCalledWith("care_plan_claimed", {});
  });

  it("shows nothing about hand-overs without the write feature", async () => {
    const restore = withdrawCommunityManagerFeatures();
    try {
      Object.assign(dataset.careEngagements.find((c) => c.id === "care_AAAAAAAAAAA2")!, { handover_to: CM_USER.id, handover_by: ADMIN_USER.id, handover_at: ago(1) });
      await open();
      expect(screen.queryByRole("region", { name: "Waiting for you" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Hand over to…" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Cancel" })).not.toBeInTheDocument();
    } finally {
      restore();
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Slack DMs (docs/product/HEDGIE_CARE.md, "Slack DMs fill it in")
// ---------------------------------------------------------------------------------------------------------------------

const CM_MEMBER = "mbr_AAAAAAAAAAA8";
const STAFF_MEMBER = "mbr_AAAAAAAAAAB1";
const U = { cm: "U0CM00001", ada: "U0ADA0001", bo: "U0BO00001", staff: "U0STAFF01", other: "U0OTHER01" };
const D = { ada: "D0ADA0001", bo: "D0BO00001", staff: "D0STAFF01", others: "D0OTHERS1" };
const SECRET_TEXT = "a sentence nobody should read here";
const dmMessage = (channel_id: string, user_id: string, occurred_at: string) => ({ channel_id, message_ts: `${Date.parse(occurred_at) / 1000}.000100`, user_id, occurred_at, text: SECRET_TEXT });
const inChannel = (channel_id: string, ...users: string[]) => users.map((user_id) => ({ channel_id, user_id, left_at: null, imported_at: ago(30) }));

/** The seeded world plus Slack: Cam (the community manager) connected with DM permissions, DMs with Ada, Bo and a staff member, and one between Ada and Bo. */
function seedSlack({ bridge = true, connection = "ok" }: { bridge?: boolean; connection?: "ok" | "none" | "no_scopes" } = {}) {
  dataset.members.push({ ...dataset.members[0], id: STAFF_MEMBER, name: "Sam Staffer", displayName: null, email: "sam@example.test", userId: null });
  dataset.staff.push({ id: "staff_AAAAAAAAAAA1", email: "sam@example.test", name: "Sam Staffer", member_id: STAFF_MEMBER, hire_date: null, notes: null, created_at: null, updated_at: null });
  dataset.chatSlackAuthors.push(
    { slack_user_id: U.cm, member_id: CM_MEMBER },
    { slack_user_id: U.ada, member_id: ADA },
    { slack_user_id: U.bo, member_id: BO },
    { slack_user_id: U.staff, member_id: STAFF_MEMBER }
  );
  if (connection !== "none") {
    dataset.slackConnections.push({
      member_id: CM_MEMBER,
      slack_user_id: U.cm,
      team_id: null,
      scopes: connection === "ok" ? [...SLACK_DM_SCOPES] : ["chat:write"],
      connected_at: ago(30),
      revoked_at: null,
      access_secret_id: null,
      refresh_secret_id: null,
      expires_at: null,
      dms_completed_at: null, dms_pulled_at: null,
      read_pulled_at: null,
    });
  }
  dataset.slackChannels.push(...[D.ada, D.bo, D.staff, D.others].map((channel_id) => ({ channel_id, name: "", is_im: true, is_private: true })));
  dataset.slackChannelMembers.push(...inChannel(D.ada, U.cm, U.ada), ...inChannel(D.bo, U.bo, U.cm), ...inChannel(D.staff, U.cm, U.staff), ...inChannel(D.others, U.ada, U.bo));
  dataset.slackMessages.push(
    dmMessage(D.ada, U.ada, ago(1)),
    dmMessage(D.ada, U.cm, ago(3)),
    dmMessage(D.bo, U.cm, ago(6)),
    dmMessage(D.staff, U.staff, ago(0.5)),
    dmMessage(D.others, U.bo, ago(0.2))
  );
  if (bridge) dataset.featureFlags.push({ feature_key: "slack_dm_bridge", enabled_globally: true, created_at: ago(30), updated_at: ago(30) });
}

describe("one member's care plans (?member=)", () => {
  it("shows only that member's care plans on the Active tab, says so with a way back, and leaves the tab counts alone", async () => {
    signInAs(CM_USER);
    await renderServerRoute(() => activePage({ member: BO }), undefined as never);

    expect(cards().map((c) => within(c).getAllByRole("link")[0].textContent)).toEqual(["Bo Example"]);
    expect(screen.getByText("Showing Bo Example's care plans.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Show everyone" })).toHaveAttribute("href", "/admin/care");
    expect(screen.getByRole("tab", { name: "Active (4)" })).toBeInTheDocument();
  });

  it("does the same on the Earlier tab, and says so when the member has no care plan at all", async () => {
    signInAs(CM_USER);
    const first = await renderServerRoute(() => earlierPage({ member: EV }), undefined as never);
    expect(cards().map((c) => within(c).getAllByRole("link")[0].textContent)).toEqual(["Ev Example"]);
    expect(screen.getByRole("link", { name: "Show everyone" })).toHaveAttribute("href", "/admin/care/earlier");
    first.unmount();

    await renderServerRoute(() => earlierPage({ member: "mbr_ZZZZZZZZZZZZ" }), undefined as never);
    expect(screen.getByText("That member has no care plans.")).toBeInTheDocument();
  });

  it("ignores a value that is not a member id, and a list of them", async () => {
    signInAs(CM_USER);
    const first = await renderServerRoute(() => activePage({ member: "care_AAAAAAAAAAA1" }), undefined as never);
    expect(cards()).toHaveLength(4);
    expect(screen.queryByRole("link", { name: "Show everyone" })).not.toBeInTheDocument();
    first.unmount();

    await renderServerRoute(() => activePage({ member: [BO, ADA] as never }), undefined as never);
    expect(cards()).toHaveLength(4);
  });
});

describe("Slack DMs on the engagement list", () => {
  it("fills in who spoke last from a tracked DM when she opens the page, and the status follows", async () => {
    seedSlack();
    dataset.careTrackedDms.push({ id: "caredm_AAAAAAAAAAA1", tracked_by: CM_USER.id, slack_channel_id: D.ada, member_id: ADA, created_at: ago(2), deleted_at: null });
    // Ada's engagement is on Slack DM, opened 10 days ago; she wrote 3 days ago, Ada yesterday.
    dataset.careEngagements.splice(0, dataset.careEngagements.length, row("care_AAAAAAAAAAA1", ADA, { period_ends_on: "2026-04-10", last_staff_message_at: ago(10) }));
    signInAs(CM_USER);
    await renderServerRoute(activePage, undefined as never);

    const card = cards()[0];
    expect(within(card).getByText("Needs your reply")).toBeInTheDocument();
    expect(within(card).getByText(/Last message: they wrote yesterday/)).toBeInTheDocument();
    expect(within(card).getByText("from Slack")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Needs your reply (1)" })).toBeInTheDocument();
  });

  it("tracks her DM with the member of a care plan she holds when she opens the page, and fills it in, whatever the plan is about", async () => {
    seedSlack();
    dataset.careEngagements.splice(0, dataset.careEngagements.length, row("care_AAAAAAAAAAA1", ADA, { reason: "writing_check_in", last_staff_message_at: ago(10) }));
    signInAs(CM_USER);
    await renderServerRoute(activePage, undefined as never);

    expect(dataset.careTrackedDms.map((d) => [d.tracked_by, d.slack_channel_id, d.member_id])).toEqual([[CM_USER.id, D.ada, ADA]]);
    const card = cards()[0];
    expect(within(card).getByText("from Slack")).toBeInTheDocument();
    expect(within(card).getByText("Needs your reply")).toBeInTheDocument();
  });

  it("tracks her DM again when an earlier row of hers was soft deleted: a care plan is the reason, there is no choice to respect", async () => {
    seedSlack();
    dataset.careTrackedDms.push({ id: "caredm_AAAAAAAAAAA1", tracked_by: CM_USER.id, slack_channel_id: D.ada, member_id: ADA, created_at: ago(20), deleted_at: ago(5) });
    dataset.careEngagements.splice(0, dataset.careEngagements.length, row("care_AAAAAAAAAAA1", ADA, { last_staff_message_at: ago(10) }));
    signInAs(CM_USER);
    await renderServerRoute(activePage, undefined as never);

    const card = cards()[0];
    expect(within(card).getByText("Needs your reply")).toBeInTheDocument();
    expect(within(card).getByText("from Slack")).toBeInTheDocument();
    expect(dataset.careTrackedDms.filter((d) => d.deleted_at === null).map((d) => d.slack_channel_id)).toEqual([D.ada]);
  });

  it("shows the hint only on her own open care plans with a member whose DM she tracks", async () => {
    seedSlack();
    dataset.careTrackedDms.push({ id: "caredm_AAAAAAAAAAA1", tracked_by: CM_USER.id, slack_channel_id: D.ada, member_id: ADA, created_at: ago(2), deleted_at: null });
    dataset.careEngagements.splice(
      0,
      dataset.careEngagements.length,
      row("care_AAAAAAAAAAA1", CY, {}), // she has no DM with them
      row("care_AAAAAAAAAAA2", ADA, { owned_by: ADMIN_USER.id }), // her tracked DM, but someone else's plan
      row("care_AAAAAAAAAAA3", ADA, { closed_at: ago(3), ended_how: "no_reply" }) // closed: no longer filled in
    );
    signInAs(CM_USER);
    await renderServerRoute(activePage, undefined as never);

    expect(screen.queryAllByText("from Slack")).toHaveLength(0);
  });

  describe("when her own DM is not there to fill a plan in", () => {
    const CONNECT = "/api/oauth/slack/start?next=%2Fadmin%2Fcare";
    const only = (...plans: ReturnType<typeof row>[]) => dataset.careEngagements.splice(0, dataset.careEngagements.length, ...plans);
    afterEach(() => window.localStorage.clear());

    it("says to connect Slack, on her own open plans only, with the existing connect link back to Hedgie Care, and one calm banner on the Active tab", async () => {
      seedSlack({ connection: "none" });
      only(row("care_AAAAAAAAAAA1", ADA), row("care_AAAAAAAAAAA2", CY, { owned_by: ADMIN_USER.id }), row("care_AAAAAAAAAAA3", BO, { closed_at: ago(2), ended_how: "no_reply" }));
      signInAs(CM_USER);
      await renderServerRoute(activePage, undefined as never);

      const links = screen.getAllByRole("link", { name: "Connect Slack" });
      expect(links).toHaveLength(2); // the banner, and her one plan
      for (const link of links) expect(link).toHaveAttribute("href", CONNECT);
      const ada = cards().find((c) => within(c).queryByText("Ada E."))!;
      expect(within(ada).getByRole("link", { name: "Connect Slack" })).toBeInTheDocument();
      expect(ada).toHaveTextContent("so your DM with them fills in.");
      const cy = cards().find((c) => within(c).queryByText("Cy Example"))!;
      expect(within(cy).queryByRole("link", { name: "Connect Slack" })).not.toBeInTheDocument(); // someone else's plan
      expect(screen.getAllByRole("status").filter((el) => el.textContent?.includes("Connect Slack so your DM with each member"))).toHaveLength(1);
    });

    it("lets her dismiss the banner and keeps the note on the plan", async () => {
      seedSlack({ connection: "none" });
      only(row("care_AAAAAAAAAAA1", ADA));
      signInAs(CM_USER);
      await renderServerRoute(activePage, undefined as never);
      const user = userEvent.setup();

      await user.click(await screen.findByRole("button", { name: "Not now" }));

      expect(screen.queryByText(/Connect Slack so your DM with each member/)).not.toBeInTheDocument();
      expect(within(cards()[0]).getByRole("link", { name: "Connect Slack" })).toBeInTheDocument();
    });

    it("has no banner on the Earlier tab, and none when she holds no open plan", async () => {
      seedSlack({ connection: "none" });
      only(row("care_AAAAAAAAAAA1", ADA, { closed_at: ago(2), ended_how: "no_reply" }), row("care_AAAAAAAAAAA2", CY, { owned_by: ADMIN_USER.id }));
      signInAs(CM_USER);
      await renderServerRoute(activePage, undefined as never);
      expect(screen.queryByText(/Connect Slack so your DM with each member/)).not.toBeInTheDocument();
      expect(screen.queryByRole("link", { name: "Connect Slack" })).not.toBeInTheDocument();
      cleanup();

      only(row("care_AAAAAAAAAAA1", ADA, { period_ends_on: "2026-02-01", last_staff_message_at: ago(55) })); // lapsed: on Earlier
      await renderServerRoute(earlierPage, undefined as never);
      expect(screen.queryByText(/Connect Slack so your DM with each member/)).not.toBeInTheDocument();
    });

    it("asks to connect when the bridge is off for her: the same one calm message", async () => {
      seedSlack({ bridge: false });
      only(row("care_AAAAAAAAAAA1", CY, { last_staff_message_at: ago(1) }));
      signInAs(CM_USER);
      await renderServerRoute(activePage, undefined as never);
      expect(screen.getAllByRole("link", { name: "Connect Slack" })).toHaveLength(2);
    });

    it("asks to connect when the connection lacks the DM permissions", async () => {
      seedSlack({ connection: "no_scopes" });
      only(row("care_AAAAAAAAAAA1", CY));
      signInAs(CM_USER);
      await renderServerRoute(activePage, undefined as never);
      expect(screen.getAllByRole("link", { name: "Connect Slack" })).toHaveLength(2);
    });

    it("says only that there is no DM with them yet, quietly, when Slack is connected and she has none with that member: no link, no banner", async () => {
      seedSlack();
      only(row("care_AAAAAAAAAAA1", CY));
      signInAs(CM_USER);
      await renderServerRoute(activePage, undefined as never);

      expect(within(cards()[0]).getByText("No DM with them yet.")).toBeInTheDocument();
      expect(screen.queryByRole("link", { name: "Connect Slack" })).not.toBeInTheDocument();
      expect(screen.queryByText(/Connect Slack so your DM with each member/)).not.toBeInTheDocument();
    });

    it("says nothing when the DM is tracked and fills the plan in", async () => {
      seedSlack();
      only(row("care_AAAAAAAAAAA1", ADA));
      signInAs(CM_USER);
      await renderServerRoute(activePage, undefined as never);

      expect(within(cards()[0]).getByText("from Slack")).toBeInTheDocument();
      expect(screen.queryByText("No DM with them yet.")).not.toBeInTheDocument();
      expect(screen.queryByRole("link", { name: "Connect Slack" })).not.toBeInTheDocument();
    });

    it("offers nothing to connect for an account with no member profile (there is no Slack account to connect), and does not stop the page when the connection can't be read", async () => {
      dataset.members.find((m) => m.userId === CM_USER.id)!.userId = null;
      only(row("care_AAAAAAAAAAA1", ADA));
      signInAs(CM_USER);
      await renderServerRoute(activePage, undefined as never);
      expect(screen.queryByRole("link", { name: "Connect Slack" })).not.toBeInTheDocument();
      expect(screen.queryByText("No DM with them yet.")).not.toBeInTheDocument();
      cleanup();

      dataset.members.find((m) => m.id === "mbr_AAAAAAAAAAA8")!.userId = CM_USER.id;
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      Object.defineProperty(dataset, "slackConnections", { get: () => { throw new Error("slack is down"); }, set: () => {}, configurable: true });
      await renderServerRoute(activePage, undefined as never);
      expect(cards()).toHaveLength(1);
      expect(log).toHaveBeenCalledWith("[care] reading her Slack connection failed:", "slack is down");
    });
  });

  describe("the reply buttons", () => {
    const REPLY_BUTTONS = ["They replied", "I replied"];

    it("hides They replied and I replied on a care plan whose DM she tracks, and says why, but keeps the rest", async () => {
      seedSlack();
      dataset.careTrackedDms.push({ id: "caredm_AAAAAAAAAAA1", tracked_by: CM_USER.id, slack_channel_id: D.ada, member_id: ADA, created_at: ago(2), deleted_at: null });
      dataset.careEngagements.splice(0, dataset.careEngagements.length, row("care_AAAAAAAAAAA1", ADA, { last_staff_message_at: ago(10) }));
      signInAs(CM_USER);
      await renderServerRoute(activePage, undefined as never);

      const card = cards()[0];
      for (const name of REPLY_BUTTONS) expect(within(card).queryByRole("button", { name })).not.toBeInTheDocument();
      expect(within(card).getByText("Filled in from your Slack DM")).toBeInTheDocument();
      expect(within(card).getByText("from Slack")).toBeInTheDocument();
      expect(within(card).getByText(/Last message: they wrote yesterday/)).toBeInTheDocument();
      for (const name of ["Renew", "Close", "Results", "Activity during this plan", "Hand over to…", "Edit", "Change start date", "Remove"]) {
        expect(within(card).getByRole("button", { name })).toBeInTheDocument();
      }
    });

    it("keeps them where no DM of hers fills the plan: a member she has no DM with, and a plan someone else holds", async () => {
      seedSlack();
      dataset.careTrackedDms.push({ id: "caredm_AAAAAAAAAAA1", tracked_by: CM_USER.id, slack_channel_id: D.ada, member_id: ADA, created_at: ago(2), deleted_at: null });
      dataset.careEngagements.splice(
        0,
        dataset.careEngagements.length,
        row("care_AAAAAAAAAAA2", CY, {}), // no DM with them
        row("care_AAAAAAAAAAA3", ADA, { owned_by: ADMIN_USER.id }) // her tracked DM, but someone else's care plan
      );
      signInAs(CM_USER);
      await renderServerRoute(activePage, undefined as never);

      expect(cards()).toHaveLength(2);
      for (const card of cards()) {
        for (const name of REPLY_BUTTONS) expect(within(card).getByRole("button", { name })).toBeInTheDocument();
        expect(within(card).queryByText("Filled in from your Slack DM")).not.toBeInTheDocument();
      }
    });

    it("still logs a reply by hand where the buttons are shown", async () => {
      dataset.careEngagements.splice(0, dataset.careEngagements.length, row("care_AAAAAAAAAAA1", ADA));
      signInAs(CM_USER);
      await renderServerRoute(activePage, undefined as never);
      await userEvent.setup().click(within(cards()[0]).getByRole("button", { name: "They replied" }));
      expect(actions.logCareMessage).toHaveBeenCalledWith("care_AAAAAAAAAAA1", "member");
    });
  });

  it("says in one line what Renew and Close do on an open care plan, and not on a closed one", async () => {
    dataset.careEngagements.splice(0, dataset.careEngagements.length, row("care_AAAAAAAAAAA1", ADA), row("care_AAAAAAAAAAA2", BO, { closed_at: ago(3), ended_how: "no_reply" }));
    signInAs(CM_USER);
    await renderServerRoute(activePage, undefined as never);
    const open = cards().find((c) => within(c).queryByRole("button", { name: "Renew" }));
    expect(open).toBeDefined();
    expect(within(open!).getByText("Renew starts a new care plan for them. Close ends this one and asks how it ended.")).toBeInTheDocument();
  });

  it("marks a plan whose member cancelled, with the close dialog ready on 'Left the community', and one on hiatus as a break", async () => {
    dataset.members.find((m) => m.id === ADA)!.status = "cancelled";
    dataset.members.find((m) => m.id === BO)!.status = "on_hiatus";
    dataset.careEngagements.splice(0, dataset.careEngagements.length, row("care_AAAAAAAAAAA1", ADA, { period_ends_on: "2026-03-01" }), row("care_AAAAAAAAAAA2", BO, { period_ends_on: "2026-03-01" }));
    signInAs(CM_USER);
    await renderServerRoute(activePage, undefined as never);
    const [left, paused] = cards();
    expect(within(left).getByText("Member cancelled")).toBeInTheDocument();
    expect(within(left).queryByText("Review due")).not.toBeInTheDocument();
    expect(within(left).getByText(/This member has cancelled/)).toBeInTheDocument();
    expect(within(paused).getByText("On hiatus")).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(within(left).getByRole("button", { name: "Close" }));
    await user.click(await within(left).findByRole("button", { name: "Close this care plan" }));
    expect(actions.closeEngagement).toHaveBeenCalledWith("care_AAAAAAAAAAA1", "left_community");
  });

  it("does not stop the page opening when reading her tracked DMs fails", async () => {
    seedSlack();
    dataset.careTrackedDms.push({ id: "caredm_AAAAAAAAAAA1", tracked_by: CM_USER.id, slack_channel_id: D.ada, member_id: ADA, created_at: ago(2), deleted_at: null });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const original = dataset.slackMessages;
    Object.defineProperty(dataset, "slackMessages", {
      get: () => {
        throw new Error("bronze is down");
      },
      set: () => {},
    });
    signInAs(CM_USER);
    await renderServerRoute(activePage, undefined as never);
    Object.defineProperty(dataset, "slackMessages", { value: original, writable: true, configurable: true });

    expect(cards().length).toBeGreaterThan(0);
    expect(log).toHaveBeenCalledWith("[care] filling in from tracked DMs failed:", "bronze is down");
  });
});


describe("changing when a care plan started", () => {
  const adaCard = () => cards()[0]; // Ada's Email care plan: started 10 days ago (2026-03-10 in Eastern time)

  it("shows the day it started next to the day it ends", async () => {
    signInAs(CM_USER);
    await renderServerRoute(activePage, undefined as never);
    expect(within(adaCard()).getByText(/· Started 3\/10\/2026/)).toBeInTheDocument();
  });

  it("opens a date with today as its limit, saves the day she picks, and reports how far it moved", async () => {
    signInAs(CM_USER);
    await renderServerRoute(activePage, undefined as never);
    const user = userEvent.setup();

    await user.click(within(adaCard()).getByRole("button", { name: "Change start date" }));
    const date = within(adaCard()).getByLabelText("When did this start?");
    expect(date).toHaveValue("2026-03-10");
    expect(date).toHaveAttribute("max", "2026-03-20");
    expect(within(adaCard()).getByText(/The care plan stays the same length, so its last day moves with the start/)).toBeInTheDocument();
    fireEvent.change(date, { target: { value: "2026-03-05" } });
    await user.click(within(adaCard()).getByRole("button", { name: "Save start date" }));

    expect(actions.changeEngagementStart).toHaveBeenCalledWith("care_AAAAAAAAAAA2", "2026-03-05");
    await waitFor(() => expect(track).toHaveBeenCalledWith("care_start_date_changed", { days_moved: 5 }));
    await waitFor(() => expect(within(adaCard()).queryByLabelText("When did this start?")).not.toBeInTheDocument());
  });

  it("says why the server refused and keeps the panel open, without reporting a change", async () => {
    actions.changeEngagementStart.mockResolvedValue({ error: "The start can't be before the care plan this one follows on from, which started on 3/5/2026." });
    signInAs(CM_USER);
    await renderServerRoute(activePage, undefined as never);
    const user = userEvent.setup();

    await user.click(within(adaCard()).getByRole("button", { name: "Change start date" }));
    fireEvent.change(within(adaCard()).getByLabelText("When did this start?"), { target: { value: "2026-03-01" } });
    await user.click(within(adaCard()).getByRole("button", { name: "Save start date" }));

    expect(await within(adaCard()).findByRole("alert")).toHaveTextContent("The start can't be before the care plan this one follows on from");
    expect(track).not.toHaveBeenCalled();
  });

  it("will not save without a day, and is not offered to someone who cannot write", async () => {
    signInAs(CM_USER);
    await renderServerRoute(activePage, undefined as never);
    const user = userEvent.setup();
    await user.click(within(adaCard()).getByRole("button", { name: "Change start date" }));
    fireEvent.change(within(adaCard()).getByLabelText("When did this start?"), { target: { value: "" } });
    await user.click(within(adaCard()).getByRole("button", { name: "Save start date" }));
    expect(within(adaCard()).getByRole("alert")).toHaveTextContent("Pick the day it started.");
    expect(actions.changeEngagementStart).not.toHaveBeenCalled();
  });

  it("mentions the tracked DM only when one fills in the plan, and the order of a renewal only for a renewal", async () => {
    seedSlack();
    dataset.careEngagements.splice(0, dataset.careEngagements.length, row("care_AAAAAAAAAAA1", ADA, { renewed_from: "care_AAAAAAAAAAA0" }), row("care_AAAAAAAAAAA2", CY));
    signInAs(CM_USER);
    await renderServerRoute(activePage, undefined as never);
    const user = userEvent.setup();

    const [renewal, plain] = cards();
    await user.click(within(renewal).getByRole("button", { name: "Change start date" }));
    expect(within(renewal).getByText(/Your Slack DM with them is used for who wrote last from that day on/)).toBeInTheDocument();
    expect(within(renewal).getByText(/The start can't be before the care plan this one follows on from/)).toBeInTheDocument();
    await user.click(within(plain).getByRole("button", { name: "Change start date" }));
    expect(within(plain).queryByText(/Your Slack DM with them/)).not.toBeInTheDocument();
    expect(within(plain).queryByText(/continues/)).not.toBeInTheDocument();
  });
});

describe("the engagement score and last time in the community", () => {
  const activity = (member: string, type: string, at: string, points: number, over: Record<string, unknown> = {}) => ({
    id: `act_${type}_${at}_${member}`.slice(0, 40),
    member_id: member,
    activity_type: type,
    activity_category: "event",
    title: type,
    occurred_at: at,
    source: "slack",
    related_id: null,
    description: null,
    engagement_value: points,
    actor_kind: "member",
    actor_user_id: null,
    acting_as_member_id: null,
    duration_minutes: null,
    prickle_id: null,
    data: null,
    created_at: at,
    ...over,
  });

  it("shows the score when the care plan started and now, with its tier, and when they last took part and in what", async () => {
    dataset.activities.push(
      activity(ADA, "slack_message", ago(20), 4), // inside the 30 days before it started, and before now
      activity(ADA, "prickle_attended", ago(3), 10),
      activity(ADA, "slack_reaction", ago(1), 2),
      activity(ADA, "hedgie_hub_login", ago(0.1), 1), // a login scores a point but is not taking part
      activity(ADA, "care_started", ago(0.05), 0, { actor_kind: "staff", source: "care" }) // staff: neither
    );
    signInAs(CM_USER);
    await renderServerRoute(activePage, undefined as never);

    const ada = cards()[0];
    expect(ada.textContent).toContain("Engagement score: 4 (At risk) when the care plan started, 17 (Active) now");
    expect(ada.textContent).toContain("Last in the community: 3/19/2026, a Slack reaction (yesterday)");
  });

  it("keeps the DM line apart from both and names them differently", async () => {
    signInAs(CM_USER);
    await renderServerRoute(activePage, undefined as never);

    const ada = cards()[0];
    expect(within(ada).getByText(/Last message: they wrote yesterday/)).toBeInTheDocument();
    expect(ada.textContent).toContain("Last in the community: none recorded");
    expect(ada.textContent).toContain("Engagement score: 0 (At risk) when the care plan started, 0 (At risk) now");
  });

  it("says what each one counts, as a tooltip on the row and in full in the results", async () => {
    signInAs(CM_USER);
    await renderServerRoute(activePage, undefined as never);
    const user = userEvent.setup();
    const ada = cards()[0];

    expect(tooltipText(within(ada).getByText("Engagement score"))).toContain("never more than 100. A prickle is worth 10");
    expect(tooltipText(within(ada).getByText("Last in the community"))).toContain("Not signing in, and nothing staff or the Hub did");
    expect(within(ada).queryByText(/Under 10 is at risk, 10 to 49 is active, 50 or more is highly engaged/)).not.toBeInTheDocument();

    await user.click(within(ada).getByRole("button", { name: "Results" }));
    expect(await within(ada).findByText(/Under 10 is at risk, 10 to 49 is active, 50 or more is highly engaged/)).toBeInTheDocument();
    expect(within(ada).getAllByText(/Engagement score/).length).toBeGreaterThan(1);
  });

  it("still opens the page when the score cannot be worked out", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    Object.defineProperty(dataset, "activities", { get: () => { throw new Error("log is down"); }, set: () => {}, configurable: true });
    signInAs(CM_USER);
    await renderServerRoute(activePage, undefined as never);

    expect(cards()[0].textContent).toContain("Engagement score: not available");
    expect(cards()[0].textContent).toContain("Last in the community: not available");
    expect(log).toHaveBeenCalledWith("[care] working out scores failed:", "log is down");
    expect(log).toHaveBeenCalledWith("[care] reading last participation failed:", "log is down");
  });
});

describe("Open the DM", () => {
  const CHANNEL = "chn_AAAAAAAAAAA1";
  const trackAda = () => {
    dataset.careTrackedDms.push({ id: "caredm_AAAAAAAAAAA1", tracked_by: CM_USER.id, slack_channel_id: D.ada, member_id: ADA, created_at: ago(2), deleted_at: null });
    dataset.careEngagements.splice(0, dataset.careEngagements.length, row("care_AAAAAAAAAAA1", ADA));
  };
  afterEach(() => vi.unstubAllEnvs());

  it("opens the DM in Hub Chat on the care plan when she is in it there", async () => {
    seedSlack();
    trackAda();
    dataset.chatChannels.push({ id: CHANNEL, slack_channel_id: D.ada, kind: "dm", visibility: "private" });
    dataset.chatChannelMembers.push({ channel_id: CHANNEL, member_id: CM_MEMBER, source: "slack", left_at: null });
    signInAs(CM_USER);
    await renderServerRoute(activePage, undefined as never);

    expect(within(cards()[0]).getByRole("link", { name: "Open the DM" })).toHaveAttribute("href", `/chat/${CHANNEL}`);
  });

  it("opens it in Slack when the Hub does not have it for her, naming the workspace only when it is configured", async () => {
    seedSlack();
    trackAda();
    vi.stubEnv("SLACK_TEAM_ID", "T0TEST");
    signInAs(CM_USER);
    await renderServerRoute(activePage, undefined as never);

    const link = within(cards()[0]).getByRole("link", { name: "Open the DM" });
    expect(link).toHaveAttribute("href", `https://slack.com/app_redirect?channel=${D.ada}&team=T0TEST`);
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("names no workspace when none is configured, and never puts text from the DM in the link", async () => {
    seedSlack();
    trackAda();
    vi.stubEnv("SLACK_TEAM_ID", "");
    signInAs(CM_USER);
    await renderServerRoute(activePage, undefined as never);

    const link = within(cards()[0]).getByRole("link", { name: "Open the DM" });
    expect(link).toHaveAttribute("href", `https://slack.com/app_redirect?channel=${D.ada}`);
    expect(document.body.innerHTML).not.toContain(SECRET_TEXT);
  });

  it("is only on a care plan she owns with a member whose DM she tracks", async () => {
    seedSlack();
    dataset.careEngagements.splice(
      0,
      dataset.careEngagements.length,
      row("care_AAAAAAAAAAA1", CY, {}), // no DM with them
      row("care_AAAAAAAAAAA3", ADA, { owned_by: ADMIN_USER.id }) // someone else's
    );
    signInAs(CM_USER);
    await renderServerRoute(activePage, undefined as never);

    expect(screen.queryAllByRole("link", { name: "Open the DM" })).toHaveLength(0);
  });

  it("is also on a closed care plan of a tracked DM", async () => {
    seedSlack();
    trackAda();
    dataset.careEngagements[0].closed_at = ago(1);
    dataset.careEngagements[0].ended_how = "ran_its_course";
    signInAs(CM_USER);
    await renderServerRoute(earlierPage, undefined as never);

    expect(within(cards()[0]).getByRole("link", { name: "Open the DM" })).toBeInTheDocument();
  });

  it("does not stop the page opening when finding the links fails", async () => {
    seedSlack();
    trackAda();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    Object.defineProperty(dataset, "chatChannels", { get: () => { throw new Error("chat is down"); }, set: () => {}, configurable: true });
    signInAs(CM_USER);
    await renderServerRoute(activePage, undefined as never);

    expect(cards().length).toBeGreaterThan(0);
    expect(within(cards()[0]).queryByRole("link", { name: "Open the DM" })).not.toBeInTheDocument();
    expect(log).toHaveBeenCalledWith("[care] resolving DM links failed:", "chat is down");
  });
});
