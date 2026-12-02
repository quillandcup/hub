// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom/vitest";
import type { AckView } from "@/lib/billing-acknowledgements";

const nav = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: nav.refresh }) }));
const actions = vi.hoisted(() => ({ acknowledge: vi.fn(), revoke: vi.fn() }));
vi.mock("@/app/(admin)/admin/hygiene/reconciliation/actions", () => ({ acknowledgeBillingRow: actions.acknowledge, revokeBillingAcknowledgement: actions.revoke }));

import BillingAcknowledge from "@/components/BillingAcknowledge";

const KEY = "mbr_AAAAAAAAAAA1:event:evt_1:kp_1:1";
const view = (extra: Partial<AckView> = {}): AckView => ({ reason: "comp", note: "Seed launch, promised", by: "dana@example.test", day: "2026-05-30", statusAtAck: "missing_payment", amountCentsAtAck: 69700, state: "applies", ...extra });

beforeEach(() => {
  actions.acknowledge.mockResolvedValue({ ok: true });
  actions.revoke.mockResolvedValue({ ok: true });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const renderControl = (props: Partial<Parameters<typeof BillingAcknowledge>[0]> = {}) =>
  render(<BillingAcknowledge rowKey={KEY} label="Ada: Seed Launch (Missing payment)" ack={null} canAcknowledge {...props} />);

describe("BillingAcknowledge", () => {
  it("shows nothing for a row nobody marked to someone who cannot mark", () => {
    const { container } = renderControl({ canAcknowledge: false });
    expect(container).toBeEmptyDOMElement();
  });

  it("shows the decision as a dismissal, with who and when and the note, but no controls, to someone who cannot dismiss", () => {
    renderControl({ ack: view({ reason: "other" }), canAcknowledge: false });
    expect(screen.getByTestId("ack-summary")).toHaveTextContent("Dismissed By dana@example.test on 2026-05-30.");
    expect(screen.getByText("Seed launch, promised")).toBeInTheDocument();
    expect(screen.queryByText(/before reasons were dropped/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("shows a mark made with an old reason as dismissed, with the old reason kept as history", () => {
    renderControl({ ack: view({ reason: "comp" }), canAcknowledge: false });
    expect(screen.getByTestId("ack-summary")).toHaveTextContent("Dismissed By dana@example.test on 2026-05-30.");
    expect(screen.getByText("Marked as complimentary before reasons were dropped.")).toBeInTheDocument();
    expect(screen.queryByText("Complimentary")).not.toBeInTheDocument();
  });

  it("asks for a note only, no reason, and points to Sponsored access for what someone else paid", async () => {
    const user = userEvent.setup();
    const onChanged = vi.fn();
    renderControl({ onChanged });
    await user.click(screen.getByRole("button", { name: "Dismiss…" }));
    const dialog = screen.getByRole("dialog", { name: "Dismiss this row" });
    expect(within(dialog).queryByRole("combobox")).not.toBeInTheDocument();
    expect(within(dialog).getByText(/Sponsored access/)).toHaveTextContent(/comp, a gift or a scholarship/);
    expect(within(dialog).getByText(/hiatus or a program/)).toBeInTheDocument();
    await user.type(within(dialog).getByRole("textbox", { name: /Note \(required\)/ }), "Looked at Stripe, nothing fits");
    await user.click(within(dialog).getByRole("button", { name: /^Dismiss/ }));

    expect(actions.acknowledge).toHaveBeenCalledWith({ rowKey: KEY, note: "Looked at Stripe, nothing fits" });
    expect(nav.refresh).toHaveBeenCalledTimes(1);
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("will not send an empty or blank note, and says why, keeping the form open", async () => {
    const user = userEvent.setup();
    renderControl();
    await user.click(screen.getByRole("button", { name: "Dismiss…" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: /^Dismiss/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Add a note saying why nothing fits.");
    await user.type(screen.getByRole("textbox", { name: /Note/ }), "   ");
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: /^Dismiss/ }));
    expect(screen.getByRole("alert")).toHaveTextContent("Add a note saying why nothing fits.");
    expect(actions.acknowledge).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("submits with Ctrl+Enter from the note", async () => {
    const user = userEvent.setup();
    renderControl();
    await user.click(screen.getByRole("button", { name: "Dismiss…" }));
    await user.type(screen.getByRole("textbox", { name: /Note/ }), "Volunteer");
    await user.keyboard("{Control>}{Enter}{/Control}");
    expect(actions.acknowledge).toHaveBeenCalledWith({ rowKey: KEY, note: "Volunteer" });
  });

  it("keeps the form open and shows the reason when the server refuses", async () => {
    const user = userEvent.setup();
    const onChanged = vi.fn();
    actions.acknowledge.mockResolvedValue({ ok: false, error: "Couldn't save." });
    renderControl({ onChanged });
    await user.click(screen.getByRole("button", { name: "Dismiss…" }));
    await user.type(screen.getByRole("textbox", { name: /Note/ }), "Because");
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: /^Dismiss/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't save.");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(onChanged).not.toHaveBeenCalled();
    expect(nav.refresh).not.toHaveBeenCalled();
  });

  it("closes the form on Cancel without saving", async () => {
    const user = userEvent.setup();
    renderControl();
    await user.click(screen.getByRole("button", { name: "Dismiss…" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(actions.acknowledge).not.toHaveBeenCalled();
  });

  it("undoes in one click, with no confirmation, and refreshes", async () => {
    const user = userEvent.setup();
    const onChanged = vi.fn();
    renderControl({ ack: view(), onChanged });
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(actions.revoke).toHaveBeenCalledWith({ rowKey: KEY });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(nav.refresh).toHaveBeenCalledTimes(1);
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it("shows why an undo failed", async () => {
    const user = userEvent.setup();
    actions.revoke.mockResolvedValue({ ok: false, error: "Couldn't undo." });
    renderControl({ ack: view() });
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't undo.");
  });

  it("says the row changed since it was dismissed, and still lets it be dismissed again or undone", () => {
    renderControl({ ack: view({ state: "changed" }) });
    expect(screen.getByText("Was dismissed on 2026-05-30, but it has changed since.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Dismiss again…" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Undo" })).toBeInTheDocument();
  });
});
