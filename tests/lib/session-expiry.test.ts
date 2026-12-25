import { describe, expect, it } from "vitest";
import { RELOAD_GUARD_KEY, RELOAD_GUARD_MS, claimReload, currentLocation, isSessionExpiredResponse } from "@/lib/session-expiry";

const ORIGIN = "https://hub.example.test";
const req = (url: string, headers: Record<string, string> = {}) => ({ url, headers: new Headers(headers) });
const res = (status: number, extra: { redirected?: boolean; url?: string } = {}) => ({ status, redirected: extra.redirected ?? false, url: extra.url ?? "" });

describe("isSessionExpiredResponse", () => {
  it("is true for a 401 from one of our API routes", () => {
    expect(isSessionExpiredResponse(req("/api/projects"), res(401), ORIGIN)).toBe(true);
    expect(isSessionExpiredResponse(req(`${ORIGIN}/api/projects`), res(401), ORIGIN)).toBe(true);
  });

  it("ignores other statuses and non-API paths", () => {
    expect(isSessionExpiredResponse(req("/api/projects"), res(403), ORIGIN)).toBe(false);
    expect(isSessionExpiredResponse(req("/api/projects"), res(200), ORIGIN)).toBe(false);
    expect(isSessionExpiredResponse(req("/dashboard"), res(401), ORIGIN)).toBe(false);
  });

  it("ignores reporting routes that can run signed out", () => {
    expect(isSessionExpiredResponse(req("/api/track/events"), res(401), ORIGIN)).toBe(false);
    expect(isSessionExpiredResponse(req("/api/client-errors"), res(401), ORIGIN)).toBe(false);
  });

  it("ignores other origins", () => {
    expect(isSessionExpiredResponse(req("https://evil.example.test/api/x"), res(401), ORIGIN)).toBe(false);
  });

  it("is true for a server action the proxy sent to /login", () => {
    const login = res(200, { redirected: true, url: `${ORIGIN}/login` });
    expect(isSessionExpiredResponse(req("/projects", { "next-action": "abc" }), login, ORIGIN)).toBe(true);
  });

  it("is false for a redirect that is not a server action, or does not end at /login", () => {
    const login = res(200, { redirected: true, url: `${ORIGIN}/login` });
    expect(isSessionExpiredResponse(req("/projects"), login, ORIGIN)).toBe(false);
    const elsewhere = res(200, { redirected: true, url: `${ORIGIN}/projects/1` });
    expect(isSessionExpiredResponse(req("/projects", { "next-action": "abc" }), elsewhere, ORIGIN)).toBe(false);
    const foreign = res(200, { redirected: true, url: "https://evil.example.test/login" });
    expect(isSessionExpiredResponse(req("/projects", { "next-action": "abc" }), foreign, ORIGIN)).toBe(false);
  });

  it("is false for an unparseable request or response url", () => {
    expect(isSessionExpiredResponse(req("http://[bad"), res(401), ORIGIN)).toBe(false);
    expect(isSessionExpiredResponse(req("/projects", { "next-action": "abc" }), res(200, { redirected: true, url: "http://[bad" }), ORIGIN)).toBe(false);
  });
});

describe("currentLocation", () => {
  it("returns the path, query and hash of an ordinary page", () => {
    expect(currentLocation({ pathname: "/projects/p1", search: "?tab=notes", hash: "#top" })).toBe("/projects/p1?tab=notes#top");
  });

  it("returns null for the sign-in pages and for unsafe paths", () => {
    expect(currentLocation({ pathname: "/login", search: "", hash: "" })).toBeNull();
    expect(currentLocation({ pathname: "/auth/callback", search: "", hash: "" })).toBeNull();
    expect(currentLocation({ pathname: "//evil.example.test", search: "", hash: "" })).toBeNull();
    expect(currentLocation({ pathname: "/\\evil", search: "", hash: "" })).toBeNull();
  });
});

describe("claimReload", () => {
  const store = () => {
    const data = new Map<string, string>();
    return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
  };

  it("allows the first reload and blocks another within the window", () => {
    const s = store();
    expect(claimReload(s, 1_000_000)).toBe(true);
    expect(s.getItem(RELOAD_GUARD_KEY)).toBe("1000000");
    expect(claimReload(s, 1_000_000 + RELOAD_GUARD_MS - 1)).toBe(false);
    expect(claimReload(s, 1_000_000 + RELOAD_GUARD_MS)).toBe(true);
  });

  it("still allows a reload when storage throws", () => {
    const broken = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    };
    expect(claimReload(broken, 5)).toBe(true);
  });
});
