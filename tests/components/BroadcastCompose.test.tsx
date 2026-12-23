// @vitest-environment jsdom
import { useEffect, type MutableRefObject } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { BroadcastEditorHandle, RenderResult } from "@/components/email-editor/BroadcastEditor";
import type { AudienceSummary } from "@/app/(admin)/admin/email/actions";
import type { CompatCheck } from "@/lib/email-compat/types";

const editor = vi.hoisted(() => ({ result: null as unknown, empty: false, mounted: [] as unknown[], lastRenderOptions: undefined as unknown }));
const actions = vi.hoisted(() => ({
  saveBroadcast: vi.fn(),
  previewBroadcast: vi.fn(),
  sendTestBroadcastToMe: vi.fn(),
  getBroadcastAudience: vi.fn(),
  sendBroadcast: vi.fn(),
  previewBroadcastCheck: vi.fn(),
  setInboxTick: vi.fn(),
}));
const layoutActions = vi.hoisted(() => ({
  saveEmailLayout: vi.fn(),
  renameEmailLayout: vi.fn(),
  deleteEmailLayout: vi.fn(),
}));

// The editor needs a real browser; it has its own test. Here it is a stand-in with the same handle. `onChange` is what a keystroke calls.
vi.mock("next/dynamic", () => ({
  default: () =>
    function StubEditor({ handleRef, initialContent, onChange }: { handleRef: MutableRefObject<BroadcastEditorHandle | null>; initialContent: unknown; onChange: () => void }) {
      useEffect(() => {
        editor.mounted.push(initialContent);
        handleRef.current = {
          render: async (options) => {
            editor.lastRenderOptions = options;
            return editor.result as RenderResult;
          },
          content: () => ({ type: "doc", content: [{ type: "container", content: [{ type: "paragraph", content: [{ type: "text", text: "What is on screen" }] }] }] }),
          isEmpty: () => editor.empty,
        };
      }, [handleRef, initialContent]);
      return (
        <div data-testid="editor">
          <button type="button" onClick={onChange}>
            type a word
          </button>
        </div>
      );
    },
}));
vi.mock("@/app/(admin)/admin/email/actions", () => actions);
vi.mock("@/app/(admin)/admin/email/layout-actions", () => layoutActions);

import BroadcastCompose from "@/app/(admin)/admin/email/BroadcastCompose";

const RENDERED: RenderResult = { ok: true, json: { type: "doc" }, html: "<p>Hi</p>", text: "Hi" };
const CLEAR: CompatCheck = { hash: "h", checkedAt: "2026-12-28T15:00:00.000Z", dataVersion: "caniemail 2.0.2, data of 2026-05-13", errors: 0, warnings: 0, issues: [] };
const BROKEN: CompatCheck = {
  ...CLEAR,
  errors: 1,
  issues: [{ id: "rule:layout-flex-grid", severity: "error", source: "rule", title: "A flexbox or grid layout", detail: "Outlook ignores it.", clients: ["Outlook for Windows (classic)"], fix: "Use the Columns block." }],
};
const AUDIENCE: AudienceSummary = {
  total: 183,
  eligible: 83,
  excluded: { no_valid_email: 1, kajabi_unsubscribed: 10, kajabi_unknown: 0, marketing_off: 4, bounced_or_complained: 5, already_sent: 80 },
  sentLast24h: 17,
  capRemaining: 83,
  batchSize: 83,
  consentAsOf: "Dec 27, 2026, 11:15 PM",
};

const APP_URL = "https://hub.example.com";
const TEAM_LAYOUT = { id: "blay_AAAAAAAAAA01", name: "Monthly letter", description: "Our usual note", content: { type: "doc", content: [{ type: "container", content: [{ type: "paragraph" }] }] } };

/** A saved draft opens in the editor at once; a new email starts at the layout picker, so this chooses the plain letter unless told not to. */
const setup = (broadcast: Parameters<typeof BroadcastCompose>[0]["broadcast"] = null, { choose = true, savedLayouts = [] as (typeof TEAM_LAYOUT)[] } = {}) => {
  const view = render(<BroadcastCompose broadcast={broadcast} appUrl={APP_URL} savedLayouts={savedLayouts} dailyCap={100} />);
  if (!broadcast && choose) fireEvent.click(screen.getByRole("button", { name: "Use this layout: Plain letter" }));
  return view;
};
const fill = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.type(screen.getByLabelText(/^Subject/), "We saved you a seat");
  await user.type(screen.getByLabelText(/^Preview text/), "Come back any time");
};

beforeEach(() => {
  vi.clearAllMocks();
  editor.result = RENDERED;
  editor.empty = false;
  editor.mounted = [];
  editor.lastRenderOptions = undefined;
  layoutActions.saveEmailLayout.mockResolvedValue({ layout: { id: "blay_AAAAAAAAAA02", name: "Our offer", description: "For the spring", } });
  layoutActions.renameEmailLayout.mockResolvedValue({ layout: { id: TEAM_LAYOUT.id, name: "Renamed", description: "Our usual note" } });
  layoutActions.deleteEmailLayout.mockResolvedValue({ ok: true });
  actions.saveBroadcast.mockResolvedValue({ id: "bcast_AAAAAAAAAA01", check: CLEAR });
  actions.previewBroadcast.mockResolvedValue({ subject: "We saved you a seat", html: "<p>Preview body</p>" });
  actions.sendTestBroadcastToMe.mockResolvedValue({ sentTo: "staff@example.com", check: CLEAR });
  actions.previewBroadcastCheck.mockResolvedValue({ check: CLEAR });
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
    setup({ id: "bcast_AAAAAAAAAA09", subject: "Old", preheader: "", content: { type: "doc" }, sentCount: 0, compatCheck: null, compatChecklist: [] });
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

const mountedText = (index: number) => JSON.stringify(editor.mounted[index]);
const SAVED_DRAFT = { id: "bcast_AAAAAAAAAA09", subject: "Old", preheader: "", content: { type: "doc", content: [{ type: "container", content: [{ type: "paragraph", content: [{ type: "text", text: "Saved words" }] }] }] }, sentCount: 0, compatCheck: null, compatChecklist: [] };

describe("starting a new email from a layout", () => {
  it("opens at the picker: the six starter layouts and the team's own, with no editor and nothing to save yet", () => {
    setup(null, { choose: false, savedLayouts: [TEAM_LAYOUT] });
    expect(screen.getByRole("heading", { name: "Start with a layout" })).toBeInTheDocument();
    for (const name of ["Plain letter", "Announcement", "Story", "Offer", "Two columns", "Win-back note", "Monthly letter"]) {
      expect(screen.getByRole("button", { name: `Use this layout: ${name}` }), name).toBeInTheDocument();
    }
    expect(screen.queryByTestId("editor")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Save draft/ })).not.toBeInTheDocument();
    // Only the one with columns says it has not been checked in mail apps.
    expect(screen.getAllByText("Not checked in mail apps yet")).toHaveLength(1);
  });

  it("starts the editor with the chosen layout's document, and shows the Layouts and Save as layout controls", () => {
    setup(null, { choose: false });
    fireEvent.click(screen.getByRole("button", { name: "Use this layout: Announcement" }));
    expect(screen.getByTestId("editor")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Start with a layout" })).not.toBeInTheDocument();
    expect(mountedText(0)).toContain("Big news, in a few words");
    expect(mountedText(0)).toContain(`${APP_URL}/email-layouts/sample-picture.png`);
    expect(screen.getByRole("button", { name: /Layouts/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Save as layout/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Save draft/ })).toBeInTheDocument();
  });

  it("starts from a team layout, as it was saved", () => {
    setup(null, { choose: false, savedLayouts: [TEAM_LAYOUT] });
    fireEvent.click(screen.getByRole("button", { name: "Use this layout: Monthly letter" }));
    expect(editor.mounted[0]).toEqual(TEAM_LAYOUT.content);
  });

  it("can start with an empty email", () => {
    setup(null, { choose: false });
    fireEvent.click(screen.getByRole("button", { name: "Or start with an empty email" }));
    expect(screen.getByTestId("editor")).toBeInTheDocument();
    expect(mountedText(0)).toBe(JSON.stringify({ type: "doc", content: [{ type: "container", content: [{ type: "paragraph" }] }] }));
  });

  it("opens a saved draft in the editor at once, without asking for a layout", () => {
    setup(SAVED_DRAFT);
    expect(screen.queryByRole("heading", { name: "Start with a layout" })).not.toBeInTheDocument();
    expect(editor.mounted[0]).toEqual(SAVED_DRAFT.content);
  });

  it("says to choose a layout first when sending is tried before one is chosen", async () => {
    const user = userEvent.setup();
    setup(null, { choose: false });
    await user.click(screen.getByRole("button", { name: /Send to former members/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Choose a layout to start from first.");
    expect(actions.saveBroadcast).not.toHaveBeenCalled();
  });

  it("lets a draft hold the sample picture but not a preview, a test or a send", async () => {
    const user = userEvent.setup();
    setup();
    await user.click(screen.getByRole("button", { name: /Save draft/ }));
    await waitFor(() => expect(editor.lastRenderOptions).toMatchObject({ allowSamplePictures: true }));
    await user.click(screen.getByRole("button", { name: /Preview/ }));
    await waitFor(() => expect(editor.lastRenderOptions).toMatchObject({ allowSamplePictures: false }));
    await user.click(screen.getByRole("button", { name: /Send a test to me/ }));
    await waitFor(() => expect(editor.lastRenderOptions).toMatchObject({ allowSamplePictures: false }));
  });
});

describe("applying a layout to an email that is already started", () => {
  const openPicker = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(screen.getByRole("button", { name: /Layouts/ }));
    return screen.getByRole("dialog", { name: "Layouts" });
  };

  it("replaces an untouched new email without asking", async () => {
    const user = userEvent.setup();
    setup();
    const dialog = await openPicker(user);
    await user.click(within(dialog).getByRole("button", { name: "Use this layout: Offer" }));
    expect(screen.queryByText("Replace the email?")).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Layouts" })).not.toBeInTheDocument();
    expect(editor.mounted).toHaveLength(2);
    expect(mountedText(1)).toContain("A little something for you");
  });

  it("asks first when words were typed, and keeps the email when asked to cancel", async () => {
    const user = userEvent.setup();
    setup();
    await user.click(screen.getByRole("button", { name: "type a word" }));
    const dialog = await openPicker(user);
    await user.click(within(dialog).getByRole("button", { name: "Use this layout: Offer" }));

    expect(await screen.findByText("Replace the email?")).toBeInTheDocument();
    expect(screen.getByText(/replaced by the layout/)).toHaveTextContent("Offer");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByText("Replace the email?")).not.toBeInTheDocument();
    expect(editor.mounted).toHaveLength(1);
  });

  it("replaces the body when confirmed, keeps the subject and preview text, and treats the new body as untouched", async () => {
    const user = userEvent.setup();
    setup();
    await fill(user);
    await user.click(screen.getByRole("button", { name: "type a word" }));
    let dialog = await openPicker(user);
    await user.click(within(dialog).getByRole("button", { name: "Use this layout: Story" }));
    await user.click(await screen.findByRole("button", { name: "Use this layout" }));

    await waitFor(() => expect(editor.mounted).toHaveLength(2));
    expect(mountedText(1)).toContain("A title that sounds like a story");
    expect(screen.queryByText("Replace the email?")).not.toBeInTheDocument();
    expect(screen.getByLabelText(/^Subject/)).toHaveValue("We saved you a seat");
    expect(screen.getByLabelText(/^Preview text/)).toHaveValue("Come back any time");

    // Nothing typed since, so the next one goes in without a question.
    dialog = await openPicker(user);
    await user.click(within(dialog).getByRole("button", { name: "Use this layout: Win-back note" }));
    expect(screen.queryByText("Replace the email?")).not.toBeInTheDocument();
    expect(editor.mounted).toHaveLength(3);
  });

  it("asks for a saved draft even when nothing was typed this time, but not when the draft is empty", async () => {
    const user = userEvent.setup();
    setup(SAVED_DRAFT);
    let dialog = await openPicker(user);
    await user.click(within(dialog).getByRole("button", { name: "Use this layout: Offer" }));
    expect(await screen.findByText("Replace the email?")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    editor.empty = true;
    dialog = screen.getByRole("dialog", { name: "Layouts" });
    await user.click(within(dialog).getByRole("button", { name: "Use this layout: Offer" }));
    expect(screen.queryByText("Replace the email?")).not.toBeInTheDocument();
    expect(editor.mounted).toHaveLength(2);
  });
});

describe("the team's own layouts", () => {
  it("saves the email on screen as a layout from its name and description, and lists it with the others", async () => {
    const user = userEvent.setup();
    setup();
    await user.click(screen.getByRole("button", { name: /Save as layout/ }));
    const dialog = screen.getByRole("dialog", { name: "Save as layout" });
    expect(within(dialog).getByText(/not the subject, not who it is sent to/)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Save layout" })).toBeDisabled();
    await user.type(within(dialog).getByLabelText(/^Name/), "  Our offer ");
    await user.type(within(dialog).getByLabelText(/^What it is for/), "For the spring");
    await user.click(within(dialog).getByRole("button", { name: "Save layout" }));

    await waitFor(() => expect(layoutActions.saveEmailLayout).toHaveBeenCalledTimes(1));
    // Only the document goes with the name: no subject, no preview text, no html.
    expect(layoutActions.saveEmailLayout.mock.calls[0][0]).toEqual({
      name: "  Our offer ",
      description: "For the spring",
      content: expect.objectContaining({ type: "doc" }),
    });
    expect(await screen.findByRole("status")).toHaveTextContent("Saved the layout “Our offer”");
    expect(screen.queryByRole("dialog", { name: "Save as layout" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Layouts/ }));
    expect(within(screen.getByRole("dialog", { name: "Layouts" })).getByRole("button", { name: "Use this layout: Our offer" })).toBeInTheDocument();
  });

  it("keeps the dialog open with the reason when saving is refused, and refuses an empty email", async () => {
    const user = userEvent.setup();
    layoutActions.saveEmailLayout.mockResolvedValue({ error: "Saving the layout failed. Try again." });
    setup();
    await user.click(screen.getByRole("button", { name: /Save as layout/ }));
    const dialog = screen.getByRole("dialog", { name: "Save as layout" });
    await user.type(within(dialog).getByLabelText(/^Name/), "Our offer");
    await user.click(within(dialog).getByRole("button", { name: "Save layout" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Saving the layout failed.");

    editor.empty = true;
    await user.click(within(dialog).getByRole("button", { name: "Save layout" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Write something in the email first.");
    expect(layoutActions.saveEmailLayout).toHaveBeenCalledTimes(1);
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog", { name: "Save as layout" })).not.toBeInTheDocument();
  });

  it("shows rename and delete only on the team's layouts", async () => {
    setup(null, { choose: false, savedLayouts: [TEAM_LAYOUT] });
    expect(screen.getByRole("button", { name: "Rename Monthly letter" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete layout" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Rename Plain letter" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Delete layout" })).toHaveLength(1);
  });

  it("renames a layout and shows the new name", async () => {
    const user = userEvent.setup();
    setup(null, { choose: false, savedLayouts: [TEAM_LAYOUT] });
    await user.click(screen.getByRole("button", { name: "Rename Monthly letter" }));
    const dialog = screen.getByRole("dialog", { name: "Rename layout" });
    const name = within(dialog).getByLabelText(/^Name/);
    expect(name).toHaveValue("Monthly letter");
    await user.clear(name);
    await user.type(name, "Renamed");
    await user.click(within(dialog).getByRole("button", { name: "Rename" }));
    await waitFor(() => expect(layoutActions.renameEmailLayout).toHaveBeenCalledWith(TEAM_LAYOUT.id, { name: "Renamed", description: "Our usual note" }));
    expect(await screen.findByRole("button", { name: "Use this layout: Renamed" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Use this layout: Monthly letter" })).not.toBeInTheDocument();
  });

  it("asks before deleting a layout, says what happens to emails already written, and removes it", async () => {
    const user = userEvent.setup();
    setup(null, { choose: false, savedLayouts: [TEAM_LAYOUT] });
    await user.click(screen.getByRole("button", { name: "Delete layout" }));
    expect(await screen.findByText("Delete layout?")).toBeInTheDocument();
    expect(screen.getByText(/“Monthly letter” will be deleted/)).toBeInTheDocument();
    expect(layoutActions.deleteEmailLayout).not.toHaveBeenCalled();
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete layout" }));

    await waitFor(() => expect(layoutActions.deleteEmailLayout).toHaveBeenCalledWith(TEAM_LAYOUT.id));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Use this layout: Monthly letter" })).not.toBeInTheDocument());
    expect(screen.getByRole("status")).toHaveTextContent("Emails already written from it are not changed.");
  });

  it("keeps the layout and says why when deleting fails", async () => {
    const user = userEvent.setup();
    layoutActions.deleteEmailLayout.mockResolvedValue({ error: "That layout no longer exists." });
    setup(null, { choose: false, savedLayouts: [TEAM_LAYOUT] });
    await user.click(screen.getByRole("button", { name: "Delete layout" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Delete layout" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("That layout no longer exists.");
    expect(screen.getByRole("button", { name: "Use this layout: Monthly letter" })).toBeInTheDocument();
  });

  it("shows what the last save found when a draft opens, and holds the real send back while it has problems", async () => {
    const user = userEvent.setup();
    setup({ id: "bcast_AAAAAAAAAA09", subject: "Old", preheader: "", content: { type: "doc" }, sentCount: 0, compatCheck: BROKEN, compatChecklist: [] });
    expect(screen.getByRole("region", { name: "Check compatibility" })).toHaveTextContent("A flexbox or grid layout");
    expect(screen.getByRole("button", { name: /Send to former members/ })).toBeDisabled();
    expect(screen.getByText(/to send this to everyone. A test to yourself still works/)).toBeInTheDocument();
    // A test to yourself is never held back.
    await user.click(screen.getByRole("button", { name: /Send a test to me/ }));
    expect(actions.sendTestBroadcastToMe).toHaveBeenCalled();
  });

  it("saving is never blocked by problems, and says how many there are", async () => {
    const user = userEvent.setup();
    actions.saveBroadcast.mockResolvedValue({ id: "bcast_AAAAAAAAAA01", check: BROKEN });
    setup();
    await user.click(screen.getByRole("button", { name: /Save draft/ }));
    await waitFor(() => expect(document.body.textContent).toContain('Saved. 1 problem to fix before it can be sent to everyone'));
    expect(screen.getByRole("button", { name: /Send to former members/ })).toBeDisabled();
  });

  it("the confirmation names the real inboxes not looked at yet, without blocking", async () => {
    const user = userEvent.setup();
    setup({ id: "bcast_AAAAAAAAAA09", subject: "Old", preheader: "", content: { type: "doc" }, sentCount: 0, compatCheck: CLEAR, compatChecklist: [{ id: "gmail-web", by: "ada@example.com", at: "2026-12-28T15:00:00.000Z" }] });
    await user.click(screen.getByRole("button", { name: /Send to former members/ }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Not looked at in a real inbox yet");
    expect(dialog).toHaveTextContent("Outlook for Windows");
    expect(dialog).not.toHaveTextContent("Gmail on the web, light and dark");
    expect(dialog).toHaveTextContent("This does not stop the send");
  });

  it("the preview shows at a phone width and in dark mode on request", async () => {
    const user = userEvent.setup();
    setup();
    await fill(user);
    await user.click(screen.getByRole("button", { name: /Preview/ }));
    const frame = await screen.findByTitle("Email preview");
    await user.click(screen.getByRole("button", { name: "Phone" }));
    expect(frame).toHaveStyle({ width: "375px" });
    await user.click(screen.getByRole("button", { name: "Dark, colors flipped" }));
    expect(frame.getAttribute("srcdoc")).toContain("invert(1)");
    expect(screen.getByText(/Simulation/)).toBeInTheDocument();
  });
});
