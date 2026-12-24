// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import SlackFrame from "@/app/(admin-bare)/admin/gallery/frame/[entry]/SlackFrame";
import { APP_URL } from "@/lib/config";
import { sameOriginImages } from "@/lib/gallery/slack-blocks";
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

describe("SlackFrame with an image and a button", () => {
  it("draws the image with its alt text and the button as a link", () => {
    const rich = [
      ...blocks,
      { type: "image", image_url: "https://hub.example.com/penned/gift.gif", alt_text: "A gift envelope opening" },
      { type: "actions", elements: [{ type: "button", text: { type: "plain_text", text: "Open your gift" }, url: "https://hub.example.com/penned/2026", style: "primary" }] },
    ];
    render(<SlackFrame blocks={rich} name="Billie" logo="data:," sentAt="2026-12-22T15:00:00.000Z" theme="light" phone={false} />);
    expect(screen.getByAltText("A gift envelope opening")).toHaveAttribute("src", "https://hub.example.com/penned/gift.gif");
    const button = screen.getByText("Open your gift").closest("a,button");
    expect(button).not.toBeNull();
  });
});

describe("SlackFrame page checks", () => {
  it("draws a picture of this app from its path, so the page's own origin serves it, and names the picture button", () => {
    const rich = [{ type: "image", image_url: `${APP_URL}/penned/gift.gif`, alt_text: "A gift", title: { type: "plain_text", text: "Gift" } }];
    const { container } = render(<SlackFrame blocks={rich} name="Billie" logo="data:," sentAt="2026-12-22T15:00:00.000Z" theme="light" phone={false} />);
    expect(screen.getByAltText("A gift")).toHaveAttribute("src", "/penned/gift.gif");
    expect(container.querySelectorAll("button").length).toBeGreaterThan(0);
    const unnamed = [...container.querySelectorAll("button")].filter((b) => !b.textContent?.trim() && !b.getAttribute("aria-label"));
    expect(unnamed).toEqual([]);
  });
});

describe("sameOriginImages", () => {
  it("rewrites only addresses on the app's own origin, anywhere in the blocks, and keeps the query", () => {
    const blocks = [
      { type: "image", image_url: `${APP_URL}/a.gif?v=2`, alt_text: "a" },
      { type: "section", accessory: { type: "image", image_url: "https://other.example.com/b.png" } },
      { type: "image", image_url: "not a url" },
    ];
    expect(sameOriginImages(blocks)).toEqual([
      { type: "image", image_url: "/a.gif?v=2", alt_text: "a" },
      { type: "section", accessory: { type: "image", image_url: "https://other.example.com/b.png" } },
      { type: "image", image_url: "not a url" },
    ]);
    expect(sameOriginImages("text")).toBe("text");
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
