// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom/vitest";

const nav = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: nav.refresh }) }));
const actions = vi.hoisted(() => ({ add: vi.fn(), update: vi.fn(), end: vi.fn(), remove: vi.fn() }));
vi.mock("@/app/(admin)/admin/members/[id]/sponsored-access-actions", () => ({
  addSponsoredAccess: actions.add,
  updateSponsoredAccess: actions.update,
  endSponsoredAccess: actions.end,
  deleteSponsoredAccess: actions.remove,
}));

import SponsoredAccessForm from "@/components/SponsoredAccessForm";
import SponsoredAccessPanel, { coversText, paidByText } from "@/components/SponsoredAccessPanel";
import CoverWithSponsorship from "@/components/CoverWithSponsorship";
import type { SponsorablePurchase, SponsoredAccessView } from "@/lib/sponsored-access";

const ADA = "mbr_AAAAAAAAAAA1";
const BEA = "mbr_AAAAAAAAAAA2";
const MEMBERS = [
  { id: ADA, name: "Ada Example", displayName: "Ada E.", email: "ada@example.test" },
  { id: BEA, name: "Bea Example", displayName: "Bea E.", email: "bea@example.test" },
];
const PURCHASES: SponsorablePurchase[] = [
  { covers: "event", kajabiPurchaseId: "kp_1", eventId: "evt_AAAAAAAAAAA1", label: "Spring Retreat, bought 2026-02-01" },
  { covers: "course", kajabiPurchaseId: "kp_2", eventId: null, label: "Craft Course, bought 2026-04-01" },
];

const view = (extra: Partial<SponsoredAccessView> = {}): SponsoredAccessView => ({
  id: "spon_AAAAAAAAAAA1",
  memberId: ADA,
  covers: "membership",
  startsOn: "2026-03-01",
  endsOn: null,
  kajabiPurchaseId: null,
  eventId: null,
  sponsor: "quill_and_cup",
  giverMemberId: null,
  inExchangeFor: "hosting the spring retreat",
  note: "Agreed by phone",
  createdBy: null,
  createdAt: "2026-03-01T00:00:00Z",
  giverName: null,
  purchaseLabel: null,
  ...extra,
});

beforeEach(() => {
  for (const fn of Object.values(actions)) fn.mockResolvedValue({ ok: true });
  vi.stubGlobal("fetch", vi.fn(async () => ({ json: async () => ({ members: MEMBERS }) })));
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

const renderForm = (props: Partial<Parameters<typeof SponsoredAccessForm>[0]> = {}) => {
  const onSaved = vi.fn();
  const onCancel = vi.fn();
  render(<SponsoredAccessForm memberId={ADA} memberName="Ada E." purchases={PURCHASES} onSaved={onSaved} onCancel={onCancel} {...props} />);
  return { onSaved, onCancel };
};

describe("SponsoredAccessForm", () => {
  it("records a complimentary membership period with what it was in exchange for", async () => {
    const { onSaved } = renderForm();
    expect(screen.getByText(/For/)).toHaveTextContent("For Ada E.. The billing reconciliation expects no payment for what this covers.");
    await userEvent.type(screen.getByLabelText("First day covered"), "2026-03-01");
    await userEvent.type(screen.getByLabelText("In exchange for"), "hosting the spring retreat");
    await userEvent.click(screen.getByRole("button", { name: /Save/ }));
    expect(actions.add).toHaveBeenCalledWith(ADA, {
      covers: "membership",
      startsOn: "2026-03-01",
      endsOn: null,
      kajabiPurchaseId: null,
      eventId: null,
      sponsor: "quill_and_cup",
      giverMemberId: null,
      inExchangeFor: "hosting the spring retreat",
      note: null,
    });
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
  });

  it("asks for the first day before it saves anything", async () => {
    renderForm();
    await userEvent.click(screen.getByRole("button", { name: /Save/ }));
    expect(screen.getByRole("alert")).toHaveTextContent("Choose the first day it covers.");
    expect(actions.add).not.toHaveBeenCalled();
  });

  it("requires the giver of a gift, picked with the member picker (never the member themself), and then saves it", async () => {
    const { onSaved } = renderForm({ prefill: { covers: "membership", startsOn: "2026-03-01" } });
    await userEvent.selectOptions(screen.getByLabelText("Who paid"), "member");
    await userEvent.click(screen.getByRole("button", { name: /Save/ }));
    expect(screen.getByRole("alert")).toHaveTextContent("Choose the member who gave it.");
    expect(actions.add).not.toHaveBeenCalled();

    await userEvent.type(screen.getByPlaceholderText("Search for the member who gave it..."), "E.");
    expect(within(screen.getByRole("listbox")).getAllByRole("option").map((o) => o.textContent)).toEqual([expect.stringContaining("Bea E.")]);
    await userEvent.click(within(screen.getByRole("listbox")).getByRole("option", { name: /Bea E\./ }));
    await userEvent.click(screen.getByRole("button", { name: /Save/ }));
    expect(actions.add).toHaveBeenCalledWith(ADA, expect.objectContaining({ sponsor: "member", giverMemberId: BEA, startsOn: "2026-03-01" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(fetch).toHaveBeenCalledWith("/api/members");
  });

  it("covers one of the member's purchases, with no dates", async () => {
    renderForm();
    await userEvent.selectOptions(screen.getByLabelText("What it covers"), "Course: Craft Course, bought 2026-04-01");
    expect(screen.queryByLabelText("First day covered")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Save/ }));
    expect(actions.add).toHaveBeenCalledWith(ADA, expect.objectContaining({ covers: "course", kajabiPurchaseId: "kp_2", eventId: null, startsOn: null, endsOn: null }));
  });

  it("starts from a prefilled purchase", () => {
    renderForm({ prefill: { covers: "event", kajabiPurchaseId: "kp_1", eventId: "evt_AAAAAAAAAAA1" } });
    expect(screen.getByLabelText("What it covers")).toHaveDisplayValue("Event: Spring Retreat, bought 2026-02-01");
  });

  it("refuses a last day before the first", async () => {
    renderForm({ prefill: { covers: "membership", startsOn: "2026-03-01" } });
    await userEvent.type(screen.getByLabelText("Last day covered"), "2026-02-01");
    await userEvent.click(screen.getByRole("button", { name: /Save/ }));
    expect(screen.getByRole("alert")).toHaveTextContent("The last day can't be before the first.");
  });

  it("changes an existing row with the update action, and shows the server's refusal", async () => {
    actions.update.mockResolvedValue({ ok: false, error: "Couldn't save. Try again." });
    const { onSaved } = renderForm({ existing: view({ sponsor: "member", giverMemberId: BEA, giverName: "Bea E." }) });
    expect(screen.getByLabelText("Who paid")).toHaveValue("member");
    expect(screen.getByText("Bea E.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Save/ }));
    expect(actions.update).toHaveBeenCalledWith("spon_AAAAAAAAAAA1", expect.objectContaining({ startsOn: "2026-03-01", giverMemberId: BEA, note: "Agreed by phone" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't save. Try again.");
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("cancels", async () => {
    const { onCancel } = renderForm();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalled();
  });
});

describe("SponsoredAccessPanel", () => {
  const rows = [
    view(),
    view({ id: "spon_AAAAAAAAAAA2", startsOn: "2025-01-01", endsOn: "2025-03-31", sponsor: "member", giverMemberId: BEA, giverName: "Bea E.", inExchangeFor: null, note: null }),
    view({ id: "spon_AAAAAAAAAAA3", covers: "course", startsOn: null, kajabiPurchaseId: "kp_2", purchaseLabel: "Craft Course, bought 2026-04-01", inExchangeFor: null, note: null }),
  ];

  it("lists what is covered and who paid, read-only for who may not write", () => {
    render(<SponsoredAccessPanel memberId={ADA} rows={rows} today="2026-05-20" />);
    const items = screen.getAllByRole("listitem");
    expect(items[0]).toHaveTextContent("Membership, from 2026-03-01, open-endedCurrentComplimentary (Quill & Cup), in exchange for hosting the spring retreatAgreed by phone");
    expect(items[1]).toHaveTextContent("Membership, 2025-01-01 to 2025-03-31Gift from Bea E.");
    expect(items[1]).not.toHaveTextContent("Current");
    expect(items[2]).toHaveTextContent("Course: Craft Course, bought 2026-04-01");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("says when nothing is recorded", () => {
    render(<SponsoredAccessPanel memberId={ADA} rows={[]} today="2026-05-20" canEdit />);
    expect(screen.getByText("Nothing recorded. The member pays for their own access.")).toBeInTheDocument();
  });

  it("adds one in a dialog and reads the tab again", async () => {
    const onChanged = vi.fn();
    render(<SponsoredAccessPanel memberId={ADA} memberName="Ada E." rows={[]} today="2026-05-20" canEdit onChanged={onChanged} />);
    await userEvent.click(screen.getByRole("button", { name: "Add sponsored access" }));
    const dialog = screen.getByRole("dialog", { name: "Add sponsored access" });
    await userEvent.type(within(dialog).getByLabelText("First day covered"), "2026-05-01");
    await userEvent.click(within(dialog).getByRole("button", { name: /Save/ }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(nav.refresh).toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("edits one in a dialog", async () => {
    render(<SponsoredAccessPanel memberId={ADA} rows={rows} today="2026-05-20" canEdit />);
    await userEvent.click(screen.getByRole("button", { name: "Edit Membership, from 2026-03-01, open-ended" }));
    expect(screen.getByRole("dialog", { name: "Change sponsored access" })).toBeInTheDocument();
    expect(screen.getByLabelText("First day covered")).toHaveValue("2026-03-01");
  });

  it("ends a current period today, and offers it only on a current one", async () => {
    const onChanged = vi.fn();
    render(<SponsoredAccessPanel memberId={ADA} rows={rows} today="2026-05-20" canEdit onChanged={onChanged} />);
    expect(screen.getAllByRole("button", { name: /^End / })).toHaveLength(1);
    await userEvent.click(screen.getByRole("button", { name: "End Membership, from 2026-03-01, open-ended today" }));
    expect(actions.end).toHaveBeenCalledWith("spon_AAAAAAAAAAA1");
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it("shows why ending failed", async () => {
    actions.end.mockResolvedValue({ ok: false, error: "It already ended on 2026-05-20." });
    render(<SponsoredAccessPanel memberId={ADA} rows={rows} today="2026-05-20" canEdit />);
    await userEvent.click(screen.getByRole("button", { name: /^End / }));
    expect(await screen.findByRole("alert")).toHaveTextContent("It already ended on 2026-05-20.");
  });

  it("asks before deleting, then deletes", async () => {
    const onChanged = vi.fn();
    render(<SponsoredAccessPanel memberId={ADA} rows={rows} today="2026-05-20" canEdit onChanged={onChanged} />);
    await userEvent.click(screen.getByRole("button", { name: "Delete Membership, 2025-01-01 to 2025-03-31" }));
    const dialog = screen.getByRole("dialog", { name: "Delete this sponsored access?" });
    expect(dialog).toHaveTextContent("Membership, 2025-01-01 to 2025-03-31 (Gift from Bea E.). The billing reconciliation will expect the member to pay for it again. This can't be undone");
    expect(actions.remove).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    expect(actions.remove).toHaveBeenCalledWith("spon_AAAAAAAAAAA2");
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it("keeps the confirmation open with the reason when deleting fails", async () => {
    actions.remove.mockResolvedValue({ ok: false, error: "Couldn't delete it. Try again." });
    render(<SponsoredAccessPanel memberId={ADA} rows={rows} today="2026-05-20" canEdit />);
    await userEvent.click(screen.getByRole("button", { name: "Delete Membership, 2025-01-01 to 2025-03-31" }));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete" }));
    expect(await within(screen.getByRole("dialog")).findByText("Couldn't delete it. Try again.")).toBeInTheDocument();
  });

  it("words what is covered and who paid", () => {
    expect(coversText(view({ covers: "event", startsOn: null, eventId: "evt_1" }))).toBe("Event: an event with no purchase on record");
    expect(coversText(view({ covers: "program", startsOn: null, kajabiPurchaseId: "kp_9" }))).toBe("Program: Kajabi purchase kp_9");
    expect(paidByText(view({ sponsor: "member" }))).toBe("Gift from a member who is no longer on record");
    expect(paidByText(view({ sponsor: "scholarship" }))).toBe("Scholarship");
  });
});

describe("CoverWithSponsorship", () => {
  it("opens the form prefilled with the row's first unpaid day, open-ended, and saves it", async () => {
    const onSaved = vi.fn();
    render(<CoverWithSponsorship memberId={ADA} memberName="Ada E." prefill={{ covers: "membership", startsOn: "2026-03-09", endsOn: null }} onSaved={onSaved} />);
    await userEvent.click(screen.getByRole("button", { name: "Cover with a sponsored period…" }));
    const dialog = screen.getByRole("dialog", { name: "Add sponsored access" });
    expect(within(dialog).getByLabelText("First day covered")).toHaveValue("2026-03-09");
    expect(within(dialog).getByLabelText("Last day covered")).toHaveValue("");
    await userEvent.click(within(dialog).getByRole("button", { name: /Save/ }));
    expect(actions.add).toHaveBeenCalledWith(ADA, expect.objectContaining({ covers: "membership", startsOn: "2026-03-09", endsOn: null }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(nav.refresh).toHaveBeenCalled();
  });

  it("closes without saving on Cancel", async () => {
    render(<CoverWithSponsorship memberId={ADA} memberName="Ada E." prefill={{ covers: "membership", startsOn: "2026-03-09" }} />);
    await userEvent.click(screen.getByRole("button", { name: "Cover with a sponsored period…" }));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(actions.add).not.toHaveBeenCalled();
  });
});
