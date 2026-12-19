// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom/vitest";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

import ZoomLinkPin from "@/app/(admin)/admin/prickles/[id]/ZoomLinkPin";

const onPin = vi.fn();
const onUnpin = vi.fn();
const items = [{ zoomMeetingId: "87101234567" }];

beforeEach(() => {
  refresh.mockClear();
  onPin.mockReset().mockResolvedValue({ success: true, changed: true });
  onUnpin.mockReset().mockResolvedValue({ success: true, changed: true });
});

describe("ZoomLinkPin", () => {
  it("explains that nothing is pinned and any meeting at the same time counts", () => {
    render(<ZoomLinkPin items={[]} onPin={onPin} onUnpin={onUnpin} />);

    expect(screen.getByRole("heading", { name: "Zoom link for this prickle" })).toBeInTheDocument();
    expect(screen.getByText(/any Zoom meeting running at the same time counts as attendance/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Delete Zoom link/ })).not.toBeInTheDocument();
  });

  it("lists a pinned link as Zoom shows its meeting id", () => {
    render(<ZoomLinkPin items={items} onPin={onPin} onUnpin={onUnpin} />);

    expect(screen.getByText("871 0123 4567")).toBeInTheDocument();
    expect(screen.getByText(/Only meetings on the pinned links count/)).toBeInTheDocument();
  });

  it("pins what was pasted, clears the box, says it was rebuilt and refreshes the page", async () => {
    render(<ZoomLinkPin items={[]} onPin={onPin} onUnpin={onUnpin} />);

    const pin = screen.getByRole("button", { name: "Pin link" });
    expect(pin).toBeDisabled();
    await userEvent.type(screen.getByLabelText("Zoom link or meeting ID"), "https://us06web.zoom.us/j/87101234567?pwd=x");
    await userEvent.click(pin);

    await waitFor(() => expect(onPin).toHaveBeenCalledWith("https://us06web.zoom.us/j/87101234567?pwd=x"));
    expect(await screen.findByText("Pinned. Attendance for this prickle was rebuilt.")).toBeInTheDocument();
    expect(screen.getByLabelText("Zoom link or meeting ID")).toHaveValue("");
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("says when it was already pinned", async () => {
    onPin.mockResolvedValue({ success: true, changed: false });
    render(<ZoomLinkPin items={items} onPin={onPin} onUnpin={onUnpin} />);

    await userEvent.type(screen.getByLabelText("Zoom link or meeting ID"), "87101234567{enter}");

    expect(await screen.findByText("Nothing changed.")).toBeInTheDocument();
  });

  it("shows the reason and keeps what was typed when the pin is refused", async () => {
    onPin.mockResolvedValue({ error: "That doesn't look like a Zoom link or meeting ID." });
    render(<ZoomLinkPin items={[]} onPin={onPin} onUnpin={onUnpin} />);

    await userEvent.type(screen.getByLabelText("Zoom link or meeting ID"), "my room");
    await userEvent.click(screen.getByRole("button", { name: "Pin link" }));

    expect(await screen.findByText("That doesn't look like a Zoom link or meeting ID.")).toBeInTheDocument();
    expect(screen.getByLabelText("Zoom link or meeting ID")).toHaveValue("my room");
    expect(refresh).not.toHaveBeenCalled();
  });

  it("says when the link was saved but attendance was not rebuilt", async () => {
    onPin.mockResolvedValue({ success: true, changed: true, reprocessError: "timed out" });
    render(<ZoomLinkPin items={[]} onPin={onPin} onUnpin={onUnpin} />);

    await userEvent.type(screen.getByLabelText("Zoom link or meeting ID"), "87101234567");
    await userEvent.click(screen.getByRole("button", { name: "Pin link" }));

    expect(await screen.findByText(/Saved, but attendance wasn't rebuilt \(timed out\)/)).toBeInTheDocument();
  });

  it("shows a failure the action throws", async () => {
    onPin.mockRejectedValue(new Error("network down"));
    render(<ZoomLinkPin items={[]} onPin={onPin} onUnpin={onUnpin} />);

    await userEvent.type(screen.getByLabelText("Zoom link or meeting ID"), "87101234567");
    await userEvent.click(screen.getByRole("button", { name: "Pin link" }));

    expect(await screen.findByText("network down")).toBeInTheDocument();
  });

  it("asks before removing a link, and removes it only when confirmed", async () => {
    render(<ZoomLinkPin items={items} onPin={onPin} onUnpin={onUnpin} />);

    await userEvent.click(screen.getByRole("button", { name: "Delete Zoom link" }));
    expect(await screen.findByText("Delete Zoom link?")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onUnpin).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Delete Zoom link" }));
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Delete Zoom link" }));

    await waitFor(() => expect(onUnpin).toHaveBeenCalledWith("87101234567"));
    expect(await screen.findByText("Removed. Attendance for this prickle was rebuilt.")).toBeInTheDocument();
    expect(refresh).toHaveBeenCalled();
  });
});
