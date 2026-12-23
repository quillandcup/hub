import { describe, expect, it } from "vitest";
import { SHARE_NETWORKS, absoluteShareUrl, linkedinComposeUrl, xComposeUrl, shareIntentUrl, shareMessage } from "@/lib/share-links";

const URL_ = "https://hub.example.com/s/abc?x=1&y=2";
const TEXT = "I finished my draft & loved it";

describe("shareMessage", () => {
  it("puts the link after the text", () => {
    expect(shareMessage(`  ${TEXT} `, URL_)).toBe(`${TEXT} ${URL_}`);
  });
  it("is just the link when there is no text", () => {
    expect(shareMessage("   ", URL_)).toBe(URL_);
  });
});

describe("shareIntentUrl", () => {
  it("encodes the link and the text for every network", () => {
    for (const network of SHARE_NETWORKS) {
      const href = shareIntentUrl(network, { url: URL_, text: TEXT });
      expect(href).toMatch(/^https:\/\//);
      expect(href).not.toContain(" ");
      // The raw ampersand of the link must not leak out as a query separator.
      expect(new URL(href).searchParams.get("y")).toBeNull();
    }
  });

  it("gives Facebook and LinkedIn only the link", () => {
    expect(new URL(shareIntentUrl("facebook", { url: URL_, text: TEXT })).searchParams.get("u")).toBe(URL_);
    expect(new URL(shareIntentUrl("linkedin", { url: URL_, text: TEXT })).searchParams.get("url")).toBe(URL_);
  });

  it("gives X the text and the link apart", () => {
    const params = new URL(shareIntentUrl("x", { url: URL_, text: TEXT })).searchParams;
    expect(params.get("text")).toBe(TEXT);
    expect(params.get("url")).toBe(URL_);
  });

  it("gives Bluesky and Threads one post with the link inside", () => {
    expect(new URL(shareIntentUrl("bluesky", { url: URL_, text: TEXT })).searchParams.get("text")).toBe(`${TEXT} ${URL_}`);
    expect(new URL(shareIntentUrl("threads", { url: URL_, text: "" })).searchParams.get("text")).toBe(URL_);
  });
});

describe("absoluteShareUrl", () => {
  it("makes a path full with the origin", () => {
    expect(absoluteShareUrl("/s/abc", "https://hub.example.com")).toBe("https://hub.example.com/s/abc");
  });
  it("keeps a full address", () => {
    expect(absoluteShareUrl("https://other.example.com/a", "https://hub.example.com")).toBe("https://other.example.com/a");
  });
  it("refuses anything but http and https", () => {
    expect(absoluteShareUrl("javascript:alert(1)", "https://hub.example.com")).toBeNull();
  });
  it("refuses a path when there is no origin yet", () => {
    expect(absoluteShareUrl("/s/abc", "")).toBeNull();
  });
});

describe("linkedinComposeUrl", () => {
  it("opens LinkedIn's post box with the text in it, encoded", () => {
    const url = new URL(linkedinComposeUrl(`  ${TEXT} ${URL_} `));
    expect(url.origin + url.pathname).toBe("https://www.linkedin.com/feed/");
    expect(url.searchParams.get("shareActive")).toBe("true");
    expect(url.searchParams.get("text")).toBe(`${TEXT} ${URL_}`);
  });
});

describe("xComposeUrl", () => {
  it("opens X's post box with the text and no link", () => {
    const url = new URL(xComposeUrl(`  ${TEXT} `));
    expect(url.origin + url.pathname).toBe("https://x.com/intent/post");
    expect(url.searchParams.get("text")).toBe(TEXT);
    expect(url.searchParams.has("url")).toBe(false);
  });
});
