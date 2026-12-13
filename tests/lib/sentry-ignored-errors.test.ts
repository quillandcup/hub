import { describe, expect, it } from "vitest";
import { IGNORED_BROWSER_ERRORS, isTransientFetchError } from "@/lib/sentry-ignored-errors";

const ignored = (message: string) => IGNORED_BROWSER_ERRORS.some((re) => re.test(message));

describe("IGNORED_BROWSER_ERRORS", () => {
  it("drops the extension's sendMessage rejection", () => {
    expect(ignored("Invalid call to runtime.sendMessage(). Tab not found.")).toBe(true);
  });

  it("keeps network errors and anything else", () => {
    expect(ignored("TypeError: Failed to fetch")).toBe(false);
    expect(ignored("network error")).toBe(false);
    expect(ignored("Tab not found")).toBe(false);
  });
});

describe("isTransientFetchError", () => {
  it.each(["TypeError: Load failed", "TypeError: network error", "TypeError: Error in input stream", "Failed to fetch", "TypeError: Failed to fetch."])(
    "treats %s as a dropped fetch",
    (m) => expect(isTransientFetchError(m)).toBe(true),
  );

  it("keeps real render errors and messages that only mention a network word", () => {
    expect(isTransientFetchError("TypeError: Cannot read properties of undefined (reading 'id')")).toBe(false);
    expect(isTransientFetchError("Minified React error #418")).toBe(false);
    expect(isTransientFetchError("Load failed for chunk 42")).toBe(false);
  });
});
