// @vitest-environment jsdom
import { useEffect, type MutableRefObject } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { BroadcastEditorHandle, RenderResult } from "@/components/email-editor/BroadcastEditor";
import type { AudienceSummary } from "@/app/(admin)/admin/email/actions";

const editor = vi.hoisted(() => ({ result: null as unknown }));
const actions = vi.hoisted(() => ({
  saveBroadcast: vi.fn(),
  previewBroadcast: vi.fn(),
  sendTestBroadcastToMe: vi.fn(),
  getBroadcastAudience: vi.fn(),
  sendBroadcast: vi.fn(),
}));

// The editor needs a real browser; it has its own test. Here it is a stand-in with the same handle.
vi.mock("next/dynamic", () => ({
  default: () =>
    function StubEditor({ handleRef }: { handleRef: MutableRefObject<BroadcastEditorHandle | null> }) {
      useEffect(() => {
        handleRef.current = { render: async () => editor.result as RenderResult };
      }, [handleRef]);
      return <div data-testid="editor" />;
    },
}));
vi.mock("@/app/(admin)/admin/email/actions", () => actions);

import BroadcastCompose from "@/app/(admin)/admin/email/BroadcastCompose";

const RENDERED: RenderResult = { ok: true, json: { type: "doc" }, html: "<p>Hi</p>", text: "Hi" };
const AUDIENCE: AudienceSummary = {
  total: 183,
  eligible: 83,
  excluded: { no_valid_email: 1, kajabi_unsubscribed: 10, kajabi_unknown: 0, marketing_off: 4, bounced_or_complained: 5, already_sent: 80 },
  sentLast24h: 17,
  capRemaining: 83,
  batchSize: 83,
  consentAsOf: "Dec 27, 2026, 11:15 PM",
};

const setup = (broadcast: Parameters<typeof BroadcastCompose>[0]["broadcast"] = null) =>
  render(<BroadcastCompose broadcast={broadcast} starterHtml="<p>Start</p>" dailyCap={100} />);
const fill = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.type(screen.getByLabelText(/^Subject/), "We saved you a seat");
  await user.type(screen.getByLabelText(/^Preview text/), "Come back any time");
};

beforeEach(() => {
  vi.clearAllMocks();
  editor.result = RENDERED;
  actions.saveBroadcast.mockResolvedValue({ id: "bcast_AAAAAAAAAA01" });
  actions.previewBroadcast.mockResolvedValue({ subject: "We saved you a seat", html: "<p>Preview body</p>" });
  actions.sendTestBroadcastToMe.mockResolvedValue({ sentTo: "staff@example.com" });
  actions.getBroadcastAudience.mockResolvedValue(AUDIENCE);
  actions.sendBroadcast.mockResolvedValue({ sent: 83, failed: 0, remaining: 0, stoppedBecause: null });
  window.history.replaceState(null, "", "/admin/email");
});

describe("the compose screen", () => {
  it("saves what the editor rendered with the subject and preview text, and keeps the address in step", async () => {
    const user = userEvent.setup();
    setup();
    await fill(user);
    await user.click(screen.getByRole("button", { name: /Save draft/ }));

    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Saved."));
    expect(actions.saveBroadcast).toHaveBeenCalledWith(null, { subject: "We saved you a seat", preheader: "Come back any time", content: { type: "doc" }, html: "<p>Hi</p>", text: "Hi" });
    expect(window.location.search).toBe("?id=bcast_AAAAAAAAAA01");
  });

  it("saves over the same email the second time", async () => {
    const user = userEvent.setup();
    setup({ id: "bcast_AAAAAAAAAA09", subject: "Old", preheader: "", content: { type: "doc" }, sentCount: 0 });
    await user.click(screen.getByRole("button", { name: /Save draft/ }));
    await waitFor(() => expect(actions.saveBroadcast).toHaveBeenCalledWith("bcast_AAAAAAAAAA09", expect.objectContaining({ subject: "Old" })));
  });

  it("says what is wrong, and saves nothing, when the editor refuses (a picture with no description)", async () => {
    const user = userEvent.setup();
    editor.result = { ok: false, error: "Describe the picture: click it and fill in what it shows." };
    setup();
    await user.click(screen.getByRole("button", { name: /Save draft/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Describe the picture");
    expect(actions.saveBroadcast).not.toHaveBeenCalled();
  });

  it("shows the server's reason when saving is refused", async () => {
    const user = userEvent.setup();
    actions.saveBroadcast.mockResolvedValue({ error: "Give the email a subject." });
    setup();
    await user.click(screen.getByRole("button", { name: /Save draft/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Give the email a subject.");
  });

  it("previews the saved email in a sandboxed frame that can run nothing", async () => {
    const user = userEvent.setup();
    setup();
    await fill(user);
    await user.click(screen.getByRole("button", { name: /Preview/ }));

    const frame = await screen.findByTitle("Email preview");
    expect(frame).toHaveAttribute("sandbox", "");
    expect(frame).toHaveAttribute("srcdoc", "<p>Preview body</p>");
    expect(actions.previewBroadcast).toHaveBeenCalledWith("bcast_AAAAAAAAAA01");
  });

  it("sends a test to the signed-in person and says where, and to check it in the real mail apps", async () => {
    const user = userEvent.setup();
    setup();
    await user.click(screen.getByRole("button", { name: /Send a test to me/ }));
    expect(await screen.findByRole("status")).toHaveTextContent("Test sent to staff@example.com. Open it in Gmail, Apple Mail and Outlook");
  });

  it("shows the audience as counts, with each reason a person is left out", async () => {
    const user = userEvent.setup();
    setup();
    await user.click(screen.getByRole("button", { name: "Check who would get it" }));
    expect(await screen.findByText("Would get it")).toBeInTheDocument();
    const text = document.body.textContent ?? "";
    expect(text).toContain("183");
    expect(text).toContain("Left out: Unsubscribed in Kajabi10");
    expect(text).toContain("Left out: Turned off news and offers in the Hub4");
    expect(text).toContain("Left out: Already sent this email80");
    expect(text).toContain("Sent in the last 24 hours17");
    expect(text).toContain("Kajabi contacts last imported" + "Dec 27, 2026, 11:15 PM");
    expect(text).toContain("run the Kajabi import before sending");
    expect(actions.sendBroadcast).not.toHaveBeenCalled();
  });

  it("asks before sending, states the number and that it cannot be undone, and sends only after the number is typed", async () => {
    const user = userEvent.setup();
    setup();
    await fill(user);
    await user.click(screen.getByRole("button", { name: /Send to former members/ }));

    const dialog = await screen.findByText("Send this email to 83 people?");
    expect(dialog).toBeInTheDocument();
    expect(screen.getByText(/It can.t be undone/)).toBeInTheDocument();
    expect(actions.sendBroadcast).not.toHaveBeenCalled();

    const confirm = screen.getByRole("button", { name: "Send email" });
    expect(confirm).toBeDisabled();
    await user.type(screen.getByRole("textbox", { name: /83/ }), "83");
    await user.click(confirm);

    await waitFor(() => expect(actions.sendBroadcast).toHaveBeenCalledWith("bcast_AAAAAAAAAA01", 83, undefined));
    expect(await screen.findByRole("status")).toHaveTextContent("Sent to 83 people. 0 left to send");
  });

  it("passes the 'send at most' number on, and offers nothing to confirm when nothing can go", async () => {
    const user = userEvent.setup();
    setup();
    await user.type(screen.getByLabelText(/Send at most/), "10");
    actions.getBroadcastAudience.mockResolvedValue({ ...AUDIENCE, batchSize: 10 });
    await user.click(screen.getByRole("button", { name: /Send to former members/ }));
    await user.type(await screen.findByRole("textbox", { name: /10/ }), "10");
    await user.click(screen.getByRole("button", { name: "Send email" }));
    await waitFor(() => expect(actions.sendBroadcast).toHaveBeenCalledWith("bcast_AAAAAAAAAA01", 10, 10));
  });

  it("says today's limit is used up instead of opening the confirmation", async () => {
    const user = userEvent.setup();
    actions.getBroadcastAudience.mockResolvedValue({ ...AUDIENCE, batchSize: 0, capRemaining: 0 });
    setup();
    await user.click(screen.getByRole("button", { name: /Send to former members/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Today's sending limit is used up");
    expect(screen.queryByText(/Send this email to/)).not.toBeInTheDocument();
  });

  it("says there is nobody to send to when the audience is empty", async () => {
    const user = userEvent.setup();
    actions.getBroadcastAudience.mockResolvedValue({ ...AUDIENCE, batchSize: 0, eligible: 0 });
    setup();
    await user.click(screen.getByRole("button", { name: /Send to former members/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("There is nobody to send to right now.");
  });

  it("keeps the confirmation open with the reason when the send is refused (the audience changed)", async () => {
    const user = userEvent.setup();
    actions.sendBroadcast.mockResolvedValue({ error: "The audience changed: this would now send to 80, not 83." });
    setup();
    await user.click(screen.getByRole("button", { name: /Send to former members/ }));
    await user.type(await screen.findByRole("textbox", { name: /83/ }), "83");
    await user.click(screen.getByRole("button", { name: "Send email" }));
    expect(await screen.findByText(/The audience changed/)).toBeInTheDocument();
    expect(screen.getByText("Send this email to 83 people?")).toBeInTheDocument();
  });

  it("reports failures and a run that stopped", async () => {
    const user = userEvent.setup();
    actions.sendBroadcast.mockResolvedValue({ sent: 10, failed: 3, remaining: 73, stoppedBecause: "RESEND_API_KEY is not configured" });
    setup();
    await user.click(screen.getByRole("button", { name: /Send to former members/ }));
    await user.type(await screen.findByRole("textbox", { name: /83/ }), "83");
    await user.click(screen.getByRole("button", { name: "Send email" }));
    const notice = await screen.findByRole("alert");
    expect(notice).toHaveTextContent("Sent to 10 people; 3 failed and the run stopped (RESEND_API_KEY is not configured). 73 left to send");
  });

  it("keeps password managers out of the subject, preview text and limit fields", () => {
    setup();
    for (const field of [screen.getByLabelText(/^Subject/), screen.getByLabelText(/^Preview text/), screen.getByLabelText(/^Send at most/)]) {
      expect(field).toHaveAttribute("autocomplete", "off");
      expect(field).toHaveAttribute("data-1p-ignore");
      expect(field).toHaveAttribute("data-lpignore", "true");
      expect(field).toHaveAttribute("data-form-type", "other");
    }
  });

  it("stacks the limit's label, field and hint instead of running them together", () => {
    setup();
    const label = screen.getByLabelText(/^Send at most/).closest("label")!;
    expect(label).toHaveClass("flex", "flex-col");
    expect(label).toHaveTextContent("Leave empty to send as many as");
  });
});
