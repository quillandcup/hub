// @vitest-environment jsdom
import { createRef, type MutableRefObject } from "react";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BroadcastEditorHandle } from "@/components/email-editor/BroadcastEditor";
import type { CompatCheck } from "@/lib/email-compat/types";

const actions = vi.hoisted(() => ({ previewBroadcastCheck: vi.fn(), setInboxTick: vi.fn() }));
vi.mock("@/app/(admin)/admin/email/actions", () => actions);

import CompatibilityPanel from "@/components/email-editor/CompatibilityPanel";
import { PREVIEW_THEMES, PREVIEW_WIDTHS, previewHtml } from "@/lib/email-compat/preview";

const CLEAR: CompatCheck = { hash: "h", checkedAt: "2026-12-28T15:00:00.000Z", dataVersion: "caniemail 2.0.2, data of 2026-05-13", errors: 0, warnings: 0, issues: [] };
const WITH_ISSUES: CompatCheck = {
  ...CLEAR,
  errors: 1,
  warnings: 1,
  issues: [
    { id: "rule:image-alt", severity: "error", source: "rule", title: "A picture has no description", detail: "The reader sees an empty box.", clients: ["Gmail", "Outlook"], where: "tea.png", fix: "Click the picture and say what it shows." },
    { id: "rule:subject-caps", severity: "warning", source: "rule", title: "The subject is in capital letters", detail: "It reads as shouting.", clients: [] },
  ],
};

const handle = (result: unknown): MutableRefObject<BroadcastEditorHandle | null> => {
  const ref = createRef<BroadcastEditorHandle | null>() as MutableRefObject<BroadcastEditorHandle | null>;
  ref.current = { render: async () => result as never, content: () => ({ type: "doc" }), isEmpty: () => false };
  return ref;
};

const setup = (props: Partial<Parameters<typeof CompatibilityPanel>[0]> = {}) => {
  const onErrors = vi.fn();
  const onTicks = vi.fn();
  const utils = render(
    <CompatibilityPanel
      editor={handle({ ok: true, json: {}, html: "<p>Hi</p>", text: "Hi" })}
      subject="We saved you a seat"
      preheader="A short note"
      changes={0}
      saved={null}
      broadcastId="bcast_AAAAAAAAAA01"
      ticks={[]}
      onTicks={onTicks}
      onErrors={onErrors}
      {...props}
    />,
  );
  return { ...utils, onErrors, onTicks };
};

beforeEach(() => {
  vi.clearAllMocks();
  actions.previewBroadcastCheck.mockResolvedValue({ check: CLEAR });
});
afterEach(() => vi.useRealTimers());

describe("the saved result", () => {
  it("says it has not checked yet when there is nothing", () => {
    setup();
    expect(screen.getByText(/Not checked yet/)).toBeInTheDocument();
  });

  it("lists problems before warnings in plain words with the apps affected, where, and what to do", () => {
    const { onErrors } = setup({ saved: WITH_ISSUES });
    expect(screen.getByText("1 problem, 1 warning.")).toBeInTheDocument();
    const items = screen.getAllByRole("listitem").filter((li) => li.textContent?.match(/Problem|Warning/));
    expect(items[0]).toHaveTextContent("A picture has no description");
    expect(items[0]).toHaveTextContent("Affects: Gmail, Outlook.");
    expect(items[0]).toHaveTextContent("Near: “tea.png”");
    expect(items[0]).toHaveTextContent("What to do: Click the picture and say what it shows.");
    expect(items[1]).toHaveTextContent("Warning");
    expect(onErrors).toHaveBeenLastCalledWith(1);
  });

  it("says all clear, and states that Outlook for Windows cannot be imitated", () => {
    const { onErrors } = setup({ saved: CLEAR });
    expect(screen.getByText("All clear: nothing to fix.")).toBeInTheDocument();
    expect(screen.getByText(/nothing free can imitate it/)).toBeInTheDocument();
    expect(screen.getByText(/caniemail 2.0.2, data of 2026-05-13/)).toBeInTheDocument();
    expect(onErrors).toHaveBeenLastCalledWith(0);
  });
});

describe("checking while writing", () => {
  it("waits for a pause in writing, checks the rendered email, and shows the result", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    actions.previewBroadcastCheck.mockResolvedValue({ check: WITH_ISSUES });
    const { rerender, onErrors } = setup();
    const again = (changes: number) =>
      rerender(<CompatibilityPanel editor={handle({ ok: true, json: {}, html: "<p>Hi</p>", text: "Hi" })} subject="We saved you a seat" preheader="A short note" changes={changes} saved={null} broadcastId="b" ticks={[]} onTicks={vi.fn()} onErrors={onErrors} />);

    again(1);
    again(2);
    await act(async () => void (await vi.advanceTimersByTimeAsync(500)));
    expect(actions.previewBroadcastCheck).not.toHaveBeenCalled();
    await act(async () => void (await vi.advanceTimersByTimeAsync(1500)));
    expect(actions.previewBroadcastCheck).toHaveBeenCalledTimes(1);
    expect(actions.previewBroadcastCheck).toHaveBeenCalledWith({ subject: "We saved you a seat", preheader: "A short note", html: "<p>Hi</p>", text: "Hi" });
    expect(screen.getByText("1 problem, 1 warning.")).toBeInTheDocument();
    expect(onErrors).toHaveBeenLastCalledWith(1);
  });

  it("says why it cannot check when the editor refuses (a picture with no description), and keeps what it had", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    setup({ saved: CLEAR, changes: 1, editor: handle({ ok: false, error: "Describe the picture: click it and fill in what it shows." }) });
    await act(async () => void (await vi.advanceTimersByTimeAsync(2000)));
    expect(screen.getByText(/Describe the picture/)).toBeInTheDocument();
    expect(actions.previewBroadcastCheck).not.toHaveBeenCalled();
    expect(screen.getByText("All clear: nothing to fix.")).toBeInTheDocument();
  });

  it("shows the server's reason, and a calm line if the check itself fails", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    actions.previewBroadcastCheck.mockResolvedValueOnce({ error: "The email is too long to check." });
    const { unmount } = setup({ changes: 1 });
    await act(async () => void (await vi.advanceTimersByTimeAsync(2000)));
    expect(screen.getByText("The email is too long to check.")).toBeInTheDocument();
    unmount();

    actions.previewBroadcastCheck.mockRejectedValueOnce(new Error("network"));
    setup({ changes: 1 });
    await act(async () => void (await vi.advanceTimersByTimeAsync(2000)));
    expect(screen.getByText(/Could not check just now/)).toBeInTheDocument();
  });
});

describe("the real-inbox checklist", () => {
  it("ticks an app, saves it with the server and tells the page", async () => {
    const user = userEvent.setup();
    actions.setInboxTick.mockResolvedValue({ ticks: [{ id: "gmail-web", by: "ada@example.com", at: "2026-12-28T15:00:00.000Z" }] });
    const { onTicks } = setup({ saved: CLEAR });
    await user.click(screen.getByRole("checkbox", { name: /Gmail on the web/ }));
    expect(actions.setInboxTick).toHaveBeenCalledWith("bcast_AAAAAAAAAA01", "gmail-web", true);
    expect(onTicks).toHaveBeenCalledWith([{ id: "gmail-web", by: "ada@example.com", at: "2026-12-28T15:00:00.000Z" }]);
  });

  it("shows who ticked and when, in Eastern time", () => {
    setup({ saved: CLEAR, ticks: [{ id: "apple-mail-mac", by: "ada@example.com", at: "2026-12-28T15:00:00.000Z" }] });
    expect(screen.getByRole("checkbox", { name: /Apple Mail on Mac/ })).toBeChecked();
    expect(screen.getByText(/Checked by ada@example.com, Dec 28, 2026, 10:00 AM/)).toBeInTheDocument();
  });

  it("cannot tick before the draft is saved, and shows the server's reason on failure", async () => {
    const user = userEvent.setup();
    const { unmount } = setup({ broadcastId: null });
    expect(screen.getByRole("checkbox", { name: /Gmail on the web/ })).toBeDisabled();
    expect(screen.getByText("Save the draft to start ticking.")).toBeInTheDocument();
    unmount();

    actions.setInboxTick.mockResolvedValue({ error: "Could not save that. Try again." });
    setup();
    await user.click(screen.getByRole("checkbox", { name: /Outlook for Windows/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not save that.");
  });
});

describe("the preview in dark mode", () => {
  const html = "<html><head><style>@media (prefers-color-scheme: dark){p{color:#eee}}</style></head><body><p>Hi</p></body></html>";
  it("shows the light email in light, whatever the viewer's own setting is", () => {
    const light = previewHtml(html, "light");
    expect(light).toContain("@media not all{p{color:#eee}}");
    expect(light).not.toContain("prefers-color-scheme");
    expect(previewHtml("<p>No dark rules</p>", "light")).toBe("<p>No dark rules</p>");
  });
  it("switches on the email's own dark styles", () => {
    const dark = previewHtml(html, "own-dark");
    expect(dark).toContain("@media all{p{color:#eee}}");
    expect(dark).not.toContain("prefers-color-scheme");
  });
  it("imitates apps that flip colors, putting pictures back", () => {
    const flipped = previewHtml(html, "inverted");
    expect(flipped).toContain("filter:invert(1) hue-rotate(180deg)");
    expect(flipped).toContain("@media not all");
  });
  it("labels each simulation, and has a desktop and a phone width", () => {
    expect(PREVIEW_THEMES.filter((t) => t.id !== "light").every((t) => t.note.startsWith("Simulation"))).toBe(true);
    expect(PREVIEW_WIDTHS.phone.px).toBe(375);
    expect(PREVIEW_WIDTHS.desktop.px).toBe(800);
  });
});
