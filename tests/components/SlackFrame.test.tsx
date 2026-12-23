// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import SlackFrame from "@/app/(admin-bare)/admin/gallery/frame/[entry]/SlackFrame";
import SlackWindow from "@/app/(admin-bare)/admin/gallery/frame/[entry]/SlackWindow";

const blocks = [{ type: "section", text: { type: "mrkdwn", text: "*Sprint Prickle* starts soon." } }];

describe("SlackFrame", () => {
  it("is a direct message in a window on a computer, with the message drawn once in the browser", () => {
    render(<SlackFrame blocks={blocks} name="Billie" logo="data:," sentAt="2026-12-22T15:00:00.000Z" theme="light" phone={false} />);
    expect(screen.getByText("Direct message")).toBeInTheDocument();
    expect(screen.getByText("Sprint Prickle")).toBeInTheDocument();
    expect(screen.queryByText("Message Billie")).toBeNull();
  });

  it("is the app's screen on a phone, in the dark colours when asked", () => {
    const { container } = render(<SlackFrame blocks={blocks} name="Billie" logo="data:," sentAt="2026-12-22T15:00:00.000Z" theme="dark" phone />);
    expect(screen.getByText("App")).toBeInTheDocument();
    expect(screen.getByText("Message Billie")).toBeInTheDocument();
    expect(container.firstElementChild!.className).toContain("bg-[#1a1d21]");
  });
});

describe("SlackWindow", () => {
  it("holds anything: a title, a subtitle and the content, in either size", () => {
    const { rerender } = render(
      <SlackWindow title="# general" subtitle="Channel" theme="light" phone={false}>
        <p>content</p>
      </SlackWindow>,
    );
    expect(screen.getByText("# general")).toBeInTheDocument();
    expect(screen.getByText("content")).toBeInTheDocument();
    rerender(
      <SlackWindow title="# general" subtitle="Channel" theme="light" phone>
        <p>content</p>
      </SlackWindow>,
    );
    expect(screen.getByText("Message # general")).toBeInTheDocument();
  });
});

describe("SlackFrame as the app's Home tab", () => {
  it("has the Home, Messages and About tabs and no message box, on a computer and a phone", () => {
    const { unmount } = render(<SlackFrame blocks={blocks} name="Billie" logo="data:," sentAt="2026-12-22T15:00:00.000Z" theme="light" phone={false} home />);
    expect(screen.getByText("Messages")).toBeInTheDocument();
    expect(screen.queryByText("Direct message")).toBeNull();
    unmount();
    render(<SlackFrame blocks={blocks} name="Billie" logo="data:," sentAt="2026-12-22T15:00:00.000Z" theme="dark" phone home />);
    expect(screen.getByText("About")).toBeInTheDocument();
    expect(screen.queryByText("Message Billie")).toBeNull();
  });
});
