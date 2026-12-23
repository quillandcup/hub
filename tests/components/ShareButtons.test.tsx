// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ShareButtons from "@/components/ShareButtons";

const IMAGE = { src: "/card.png", fileName: "my-year.png" };

function setNavigator(props: Record<string, unknown>) {
  for (const [key, value] of Object.entries(props)) Object.defineProperty(navigator, key, { value, configurable: true });
}

beforeEach(() => {
  setNavigator({ share: undefined, canShare: undefined, clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("ShareButtons", () => {
  it("links each network to its own share screen with the full address", () => {
    render(<ShareButtons url="/s/abc" text="Hello" />);
    const x = screen.getByRole("link", { name: /share on x/i });
    expect(x).toHaveAttribute("target", "_blank");
    expect(x).toHaveAttribute("rel", expect.stringContaining("noopener"));
    expect(x.getAttribute("href")).toContain(encodeURIComponent(`${window.location.origin}/s/abc`));
    for (const name of ["Facebook", "LinkedIn", "Bluesky", "Threads"]) expect(screen.getByRole("link", { name: new RegExp(`share on ${name}`, "i") })).toBeInTheDocument();
  });

  it("copies the full link and says so", async () => {
    render(<ShareButtons url="/s/abc" text="Hello" />);
    await userEvent.click(screen.getByRole("button", { name: "Copy link" }));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(`${window.location.origin}/s/abc`);
    expect(screen.getByRole("status")).toHaveTextContent("Link copied.");
  });

  it("says so when the browser refuses to copy", async () => {
    setNavigator({ clipboard: { writeText: vi.fn().mockRejectedValue(new Error("no")) } });
    render(<ShareButtons url="/s/abc" text="Hello" />);
    await userEvent.click(screen.getByRole("button", { name: "Copy link" }));
    expect(screen.getByRole("status")).toHaveTextContent("Couldn't copy");
  });

  it("shows the device share button only where the device has one", () => {
    const { unmount } = render(<ShareButtons url="/s/abc" text="Hello" />);
    expect(screen.queryByRole("button", { name: "Share with another app" })).not.toBeInTheDocument();
    unmount();
    setNavigator({ share: vi.fn() });
    render(<ShareButtons url="/s/abc" text="Hello" />);
    expect(screen.getByRole("button", { name: "Share with another app" })).toBeInTheDocument();
  });

  it("hands the title, text and full link to the device share sheet", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    setNavigator({ share });
    render(<ShareButtons url="/s/abc" text="Hello" title="My year" />);
    await userEvent.click(screen.getByRole("button", { name: "Share with another app" }));
    expect(share).toHaveBeenCalledWith({ title: "My year", text: "Hello", url: `${window.location.origin}/s/abc` });
  });

  it("sends the picture along when the device can send files", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    setNavigator({ share, canShare: vi.fn().mockReturnValue(true) });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, blob: async () => new Blob(["x"], { type: "image/png" }) }));
    render(<ShareButtons url="/s/abc" text="Hello" image={IMAGE} />);
    await userEvent.click(screen.getByRole("button", { name: "Share with another app" }));
    await waitFor(() => expect(share).toHaveBeenCalled());
    const [arg] = share.mock.calls[0];
    expect(arg.files).toHaveLength(1);
    expect(arg.files[0].name).toBe("my-year.png");
    // The picture already shows the card, so the link is not sent along with it.
    expect(arg.url).toBeUndefined();
    expect(arg.text).toBe("Hello");
  });

  it("shares without the picture when the device cannot send files", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    setNavigator({ share, canShare: vi.fn().mockReturnValue(false) });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, blob: async () => new Blob(["x"], { type: "image/png" }) }));
    render(<ShareButtons url="/s/abc" text="Hello" image={IMAGE} />);
    await userEvent.click(screen.getByRole("button", { name: "Share with another app" }));
    await waitFor(() => expect(share).toHaveBeenCalled());
    expect(share.mock.calls[0][0].files).toBeUndefined();
    expect(share.mock.calls[0][0].url).toBe(`${window.location.origin}/s/abc`);
  });

  it("stays quiet when the person closes the share sheet, and explains a real failure", async () => {
    const share = vi.fn().mockRejectedValueOnce(new DOMException("closed", "AbortError")).mockRejectedValueOnce(new Error("broken"));
    setNavigator({ share });
    render(<ShareButtons url="/s/abc" text="Hello" />);
    await userEvent.click(screen.getByRole("button", { name: "Share with another app" }));
    expect(screen.getByRole("status")).toHaveTextContent("");
    await userEvent.click(screen.getByRole("button", { name: "Share with another app" }));
    expect(screen.getByRole("status")).toHaveTextContent("Couldn't open sharing");
  });

  const PNG = { ok: true, blob: async () => new Blob(["x"], { type: "image/png" }) };
  const blobUrls = () => {
    URL.createObjectURL = vi.fn().mockReturnValue("blob:x");
    URL.revokeObjectURL = vi.fn();
  };

  it("offers Instagram only with a picture, and opens three steps with the text copied", async () => {
    const { unmount } = render(<ShareButtons url="/s/abc" text="Hello" />);
    expect(screen.queryByRole("button", { name: /instagram/i })).not.toBeInTheDocument();
    unmount();

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(PNG));
    blobUrls();
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const open = vi.spyOn(window, "open").mockReturnValue({} as Window);
    render(<ShareButtons url="/s/abc" text="Hello" image={IMAGE} />);
    await userEvent.click(screen.getByRole("button", { name: /instagram/i }));
    const steps = await screen.findByRole("group", { name: "Post on Instagram" });
    // A link in an Instagram caption can't be tapped, so the text goes without it.
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith("Hello");
    expect(steps).toHaveTextContent("Your text is copied");
    // Saving is the member's own click on a link, never a download started after waiting (a browser blocks that), and no window covers the message.
    const save = screen.getByRole("link", { name: "Save the picture" });
    expect(save).toHaveAttribute("href", "blob:x");
    expect(save).toHaveAttribute("download", "my-year.png");
    expect(click).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
    const instagram = screen.getByRole("link", { name: /Open Instagram/ });
    expect(instagram).toHaveAttribute("href", "https://www.instagram.com/");
    expect(instagram).toHaveAttribute("target", "_blank");
    expect(steps).toHaveTextContent("Click Create");
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("group", { name: "Post on Instagram" })).not.toBeInTheDocument();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:x");
    click.mockRestore();
  });

  it("saves the picture made for Instagram when there is one", async () => {
    const fetchMock = vi.fn().mockResolvedValue(PNG);
    vi.stubGlobal("fetch", fetchMock);
    blobUrls();
    render(<ShareButtons url="/s/abc" text="Hello" image={IMAGE} instagramImage={{ src: "/square.png", fileName: "square.png" }} />);
    await userEvent.click(screen.getByRole("button", { name: /instagram/i }));
    expect(await screen.findByRole("link", { name: "Save the picture" })).toHaveAttribute("download", "square.png");
    expect(fetchMock).toHaveBeenCalledWith("/square.png");
  });

  it("tells a touch screen up front, in one line, that some buttons copy what the network can't take; a pointer gets it in the tooltips", () => {
    const touch = (matches: boolean) => vi.stubGlobal("matchMedia", (query: string) => ({ matches: matches && query === "(hover: none)", addEventListener: () => {}, removeEventListener: () => {} }));
    touch(false);
    render(<ShareButtons url="/s/abc" text="Hello" image={IMAGE} />);
    expect(screen.queryByText(/copy the rest for you/)).not.toBeInTheDocument();
    cleanup();
    touch(true);
    render(<ShareButtons url="/s/abc" text="Hello" image={IMAGE} />);
    expect(screen.getByText(/copy the rest for you\. Tap in your post and choose Paste/)).toBeInTheDocument();
    cleanup();
    render(<ShareButtons url="/s/abc" text="Hello" networks={["threads"]} />);
    expect(screen.queryByText(/copy the rest for you/)).not.toBeInTheDocument();
  });

  it("copies the text for Facebook and LinkedIn, which take only a link, and says to paste it", async () => {
    render(<ShareButtons url="/s/abc" text="Hello" />);
    await userEvent.click(screen.getByRole("link", { name: /share on facebook/i }));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith("Hello");
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Text copied. Click in your Facebook post and press ⌘V"));
    await userEvent.click(screen.getByRole("link", { name: /share on linkedin/i }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Click in your LinkedIn post and press ⌘V"));
  });

  it("opens Facebook, LinkedIn and X in a small window beside the Hub on a wide screen, so what was copied stays in view", async () => {
    const popup = {} as Window;
    const open = vi.spyOn(window, "open").mockReturnValue(popup);
    render(<ShareButtons url="/s/abc" text="Hello" />);
    await userEvent.click(screen.getByRole("link", { name: /share on facebook/i }));
    expect(open).toHaveBeenCalledWith(expect.stringContaining("facebook.com/sharer"), "share", expect.stringContaining("popup"));
    expect(popup.opener).toBeNull();
    // Threads and Bluesky open the same way, so every network behaves alike.
    await userEvent.click(screen.getByRole("link", { name: /share on threads/i }));
    expect(open).toHaveBeenCalledTimes(2);
    expect(open).toHaveBeenLastCalledWith(expect.stringContaining("threads.com"), "share", expect.stringContaining("popup"));
  });

  it("falls back to the link when the window is blocked, and on a narrow screen", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    render(<ShareButtons url="/s/abc" text="Hello" />);
    await userEvent.click(screen.getByRole("link", { name: /share on facebook/i }));
    expect(open).toHaveBeenCalledTimes(1);
    open.mockClear();
    vi.stubGlobal("innerWidth", 400);
    await userEvent.click(screen.getByRole("link", { name: /share on linkedin/i }));
    expect(open).not.toHaveBeenCalled();
  });

  it("gives Threads the plain text and the others, Bluesky included, the text with its emoji", () => {
    render(<ShareButtons url="/s/abc" text={"Hello \u{1F389}"} plainText="Hello" />);
    const text = (name: RegExp) => new URL(screen.getByRole("link", { name }).getAttribute("href")!).searchParams.get("text");
    expect(text(/share on threads/i)).toContain("Hello ");
    expect(text(/share on threads/i)).not.toContain("\u{1F389}");
    expect(text(/share on bluesky/i)).toContain("\u{1F389}");
    expect(text(/share on x/i)).toBe("Hello \u{1F389}");
  });

  it("gives LinkedIn its post box with the words in it and copies the picture, so it shows large, when there is a picture", async () => {
    const write = vi.fn().mockResolvedValue(undefined);
    setNavigator({ clipboard: { writeText: vi.fn(), write } });
    vi.stubGlobal("ClipboardItem", class { constructor(public items: unknown) {} });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, blob: async () => new Blob(["x"], { type: "image/png" }) }));
    render(<ShareButtons url="/s/abc" text="Hello" image={IMAGE} />);
    const link = screen.getByRole("link", { name: /share on linkedin/i });
    const href = new URL(link.getAttribute("href")!);
    expect(href.pathname).toBe("/feed/");
    expect(href.searchParams.get("shareActive")).toBe("true");
    // The picture is pasted in, so the link to the card is not in the post.
    expect(href.searchParams.get("text")).toBe("Hello");
    await userEvent.click(link);
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Picture copied. Click in your LinkedIn post"));
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("gives X the text without the card's link when the picture is pasted in, and the link when there is no picture", () => {
    const { unmount } = render(<ShareButtons url="/s/abc" text="Hello" image={IMAGE} />);
    const withPicture = new URL(screen.getByRole("link", { name: /share on x/i }).getAttribute("href")!);
    expect(withPicture.searchParams.get("text")).toBe("Hello");
    expect(withPicture.searchParams.get("url")).toBeNull();
    unmount();
    render(<ShareButtons url="/s/abc" text="Hello" />);
    expect(new URL(screen.getByRole("link", { name: /share on x/i }).getAttribute("href")!).searchParams.get("url")).toBe(`${window.location.origin}/s/abc`);
  });

  it("copies the picture for X, which takes no picture, and says to paste it", async () => {
    const write = vi.fn().mockResolvedValue(undefined);
    setNavigator({ clipboard: { writeText: vi.fn(), write } });
    vi.stubGlobal("ClipboardItem", class { constructor(public items: unknown) {} });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, blob: async () => new Blob(["x"], { type: "image/png" }) }));
    render(<ShareButtons url="/s/abc" text="Hello" image={IMAGE} />);
    await userEvent.click(screen.getByRole("link", { name: /share on x/i }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Picture copied. Click in your X post and press ⌘V"));
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("copies nothing for X without a picture, and says so when the picture can't be copied", async () => {
    render(<ShareButtons url="/s/abc" text="Hello" />);
    await userEvent.click(screen.getByRole("link", { name: /share on x/i }));
    expect(screen.getByRole("status")).toHaveTextContent("");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    cleanup();
    render(<ShareButtons url="/s/abc" text="Hello" image={IMAGE} />);
    await userEvent.click(screen.getByRole("link", { name: /share on x/i }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Couldn't copy the picture. You can add it to your X post yourself."));
  });

  it("starts the copy before it opens the window, which takes the focus a clipboard write needs", async () => {
    const order: string[] = [];
    setNavigator({ clipboard: { writeText: vi.fn().mockImplementation(async () => { order.push("copy"); }) } });
    vi.spyOn(window, "open").mockImplementation(() => {
      order.push("open");
      return {} as Window;
    });
    render(<ShareButtons url="/s/abc" text="Hello" />);
    await userEvent.click(screen.getByRole("link", { name: /share on facebook/i }));
    expect(order).toEqual(["copy", "open"]);
  });

  it("says so in the steps when the picture cannot be fetched, and still has the text and the link", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    render(<ShareButtons url="/s/abc" text="Hello" image={IMAGE} />);
    await userEvent.click(screen.getByRole("button", { name: /instagram/i }));
    const steps = await screen.findByRole("group", { name: "Post on Instagram" });
    expect(steps).toHaveTextContent("The picture couldn't be loaded");
    expect(screen.queryByRole("link", { name: "Save the picture" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Open Instagram/ })).toBeInTheDocument();
  });

  it("offers to copy the text again when copying it failed, and says when that fails too", async () => {
    const writeText = vi.fn().mockRejectedValueOnce(new Error("no")).mockResolvedValueOnce(undefined);
    setNavigator({ clipboard: { writeText } });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(PNG));
    blobUrls();
    render(<ShareButtons url="/s/abc" text="Hello" image={IMAGE} />);
    await userEvent.click(screen.getByRole("button", { name: /instagram/i }));
    await userEvent.click(await screen.findByRole("button", { name: "Copy the text" }));
    await waitFor(() => expect(screen.getByRole("group", { name: "Post on Instagram" })).toHaveTextContent("Your text is copied"));
    setNavigator({ clipboard: { writeText: vi.fn().mockRejectedValue(new Error("no")) } });
    cleanup();
    render(<ShareButtons url="/s/abc" text="Hello" image={IMAGE} />);
    await userEvent.click(screen.getByRole("button", { name: /instagram/i }));
    await userEvent.click(await screen.findByRole("button", { name: "Copy the text" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Couldn't copy"));
  });

  it("can be limited to some networks", () => {
    render(<ShareButtons url="/s/abc" text="Hello" networks={["bluesky"]} />);
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(screen.getByRole("link", { name: /bluesky/i })).toBeInTheDocument();
  });

  it("refuses to share a link that is not http or https", async () => {
    render(<ShareButtons url="javascript:alert(1)" text="Hello" />);
    expect(screen.getByRole("button", { name: "Copy link" })).toBeDisabled();
    expect(screen.queryAllByRole("link")).toHaveLength(0);
  });
});
