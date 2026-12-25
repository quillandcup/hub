// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import { SessionExpiryWatcher } from "@/components/SessionExpiryWatcher";

const reload = vi.fn();
let baseFetch: ReturnType<typeof vi.fn>;
let realFetch: typeof window.fetch;
let realLocation: Location;

function setLocation(path: string) {
  const [pathname, query] = path.split("?");
  Object.defineProperty(window, "location", {
    configurable: true,
    value: { origin: "http://localhost:3000", pathname, search: query ? `?${query}` : "", hash: "", reload },
  });
}

beforeEach(() => {
  reload.mockReset();
  window.sessionStorage.clear();
  realFetch = window.fetch;
  realLocation = window.location;
  baseFetch = vi.fn();
  window.fetch = baseFetch as unknown as typeof window.fetch;
});

afterEach(() => {
  window.fetch = realFetch;
  Object.defineProperty(window, "location", { configurable: true, value: realLocation });
});

const response = (status: number, extra: Partial<{ redirected: boolean; url: string }> = {}) =>
  ({ status, redirected: extra.redirected ?? false, url: extra.url ?? "" }) as unknown as Response;

describe("SessionExpiryWatcher", () => {
  it("reloads the page when an API call answers 401", async () => {
    setLocation("/projects/p1?tab=notes");
    baseFetch.mockResolvedValue(response(401));
    render(<SessionExpiryWatcher />);
    await window.fetch("/api/projects");
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("reloads when a server action is redirected to /login", async () => {
    setLocation("/projects");
    baseFetch.mockResolvedValue(response(200, { redirected: true, url: "http://localhost:3000/login" }));
    render(<SessionExpiryWatcher />);
    await window.fetch("/projects", { method: "POST", headers: { "next-action": "abc" } });
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("does nothing for a healthy response", async () => {
    setLocation("/projects");
    baseFetch.mockResolvedValue(response(200));
    render(<SessionExpiryWatcher />);
    await window.fetch("/api/projects");
    expect(reload).not.toHaveBeenCalled();
  });

  it("does not reload from a sign-in page (nothing safe to come back to)", async () => {
    setLocation("/login");
    baseFetch.mockResolvedValue(response(401));
    render(<SessionExpiryWatcher />);
    await window.fetch("/api/projects");
    expect(reload).not.toHaveBeenCalled();
  });

  it("reloads once, not in a loop, when the 401 keeps coming back", async () => {
    setLocation("/projects");
    baseFetch.mockResolvedValue(response(401));
    render(<SessionExpiryWatcher />);
    await window.fetch("/api/projects");
    await window.fetch("/api/projects");
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("does not reload again right after a reload that ended on the same page", async () => {
    setLocation("/projects");
    baseFetch.mockResolvedValue(response(401));
    const first = render(<SessionExpiryWatcher />);
    await window.fetch("/api/projects");
    first.unmount();
    window.fetch = baseFetch as unknown as typeof window.fetch;
    render(<SessionExpiryWatcher />);
    await window.fetch("/api/projects");
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("puts the original fetch back on unmount", () => {
    const view = render(<SessionExpiryWatcher />);
    expect(window.fetch).not.toBe(baseFetch);
    view.unmount();
    expect(window.fetch).toBe(baseFetch);
  });
});
