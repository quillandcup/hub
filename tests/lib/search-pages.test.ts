import { describe, it, expect, vi } from "vitest";
import type { FeatureKey } from "@/lib/features";
import { matchPages } from "@/lib/search/pages";
import { SEARCH_KINDS, kindHonors, parseUniversal } from "@/lib/search/syntax";
import { universalSearch } from "@/lib/search/universal";

vi.mock("@/lib/host-vibes", () => ({ getHostVibeTypes: vi.fn() }));
import { getHostVibeTypes } from "@/lib/host-vibes";

const member = { isActingAsAdmin: false, features: [] as FeatureKey[] };
const titles = (words: string[], opts = member) => matchPages(words, opts).map((p) => p.title);

describe("matchPages", () => {
  it("finds a page by title, section or keyword", () => {
    expect(titles(["streaks"])).toContain("Streaks");
    expect(titles(["settings"])).toContain("Profile");
    expect(titles(["logout"])).toContain("Account");
  });

  it("requires every word and ranks title matches first", () => {
    expect(matchPages(["notification", "settings"], member).map((p) => p.href)).toEqual(["/settings/notifications"]);
    expect(matchPages(["notifications"], member).map((p) => p.href)).toContain("/notifications");
  });

  it("hides admin pages from members and pages whose feature is off", () => {
    expect(titles(["work queue"])).toEqual([]);
    expect(titles(["health"], { isActingAsAdmin: true, features: [] })).toContain("Health Check");
    expect(titles(["health"])).toEqual([]);
    expect(titles(["big sisters"])).not.toContain("Big Sisters");
    expect(titles(["big sisters"], { isActingAsAdmin: false, features: ["big_sisters"] })).toContain("Big Sisters");
  });
});

describe("universalSearch pages kind", () => {
  const ctx = { supabase: {} as never, viewerMemberId: null, isActingAsAdmin: false, chatChannels: [], features: [] };

  it("returns page hits without touching the database", async () => {
    const [group] = await universalSearch(ctx, parseUniversal("in:pages streaks"));
    expect(group.kind).toBe("pages");
    expect(group.hits[0]).toMatchObject({ title: "Streaks", href: "/streaks" });
  });

  it("hides unavailable Hosting settings but keeps the host signup page", async () => {
    vi.mocked(getHostVibeTypes).mockResolvedValue(new Map());
    const [group] = await universalSearch({ ...ctx, features: ["hosting"], viewerMemberId: "sudo-member" }, parseUniversal("in:pages hosting"));
    expect(getHostVibeTypes).toHaveBeenCalledWith(ctx.supabase, "sudo-member");
    expect(group.hits.map((h) => h.href)).toEqual(["/my-prickles/hosting"]);
  });

  it("shows Hosting settings and its section for eligible hosts", async () => {
    vi.mocked(getHostVibeTypes).mockResolvedValue(new Map([["type-a", "Writing"]]));
    const [group] = await universalSearch({ ...ctx, features: ["hosting"], viewerMemberId: "member" }, parseUniversal("in:pages hosting"));
    expect(group.hits.map((h) => h.href)).toEqual(expect.arrayContaining([
      "/settings/hosting", "/settings/hosting#prickle-vibe",
    ]));
  });

  it("hides every Hosting page until the hosting preview is on", async () => {
    vi.mocked(getHostVibeTypes).mockResolvedValue(new Map([["type-a", "Writing"]]));
    const [group] = await universalSearch({ ...ctx, viewerMemberId: "member" }, parseUniversal("in:pages hosting"));
    expect(group.hits).toEqual([]);
  });

  it("hides Hosting settings for a viewer without a member record", async () => {
    const [group] = await universalSearch(ctx, parseUniversal("in:pages vibe"));
    expect(group.hits).toEqual([]);
  });

  it("returns nothing when a filter pages can't honor is set", async () => {
    const [group] = await universalSearch(ctx, parseUniversal("in:pages streaks after:2026"));
    expect(group.hits).toEqual([]);
  });
});

describe("tab pages", () => {
  const found = (word: string) => matchPages([word], member).map((p) => `${p.title} / ${p.section} / ${p.href}`);

  it("lists a tabbed page's first tab under the page, like the other tabs", () => {
    expect(found("upcoming")).toEqual(["Upcoming / My Prickles / /my-prickles"]);
    expect(found("projects")).toEqual(["Projects / My Writing / /projects"]);
    expect(found("account")[0]).toBe("Account / Settings / /settings");
  });
});

describe("settings tab keywords", () => {
  const settingsFor = (query: string[]) => matchPages(query, member).filter((p) => p.section === "Settings").map((p) => p.title);

  it("finds the tab whose form has the field", () => {
    expect(settingsFor(["instagram"])).toEqual(["Profile"]);
    expect(settingsFor(["twitter"])).toEqual(["Profile"]);
    expect(settingsFor(["pen", "name"])).toEqual(["Identity"]);
    expect(settingsFor(["email"])).toEqual(expect.arrayContaining(["Account", "Identity", "Notifications"]));
  });
});

describe("settings sections in search", () => {
  const rows = (query: string[], opts = member) => matchPages(query, opts).map((p) => `${p.title} / ${p.section} / ${p.href}`);

  it("finds a section under its tab, linked to its anchor", () => {
    expect(rows(["pen", "name"])).toContain("Pen names and Zoom/Slack names / Settings · Identity / /settings/identity#identity-pen-names");
    expect(rows(["instagram"])).toContain("Instagram / Settings · Profile / /settings/profile#profile-instagram");
  });

  it("still finds the tab itself by its keywords", () => {
    expect(rows(["instagram"])).toContain("Profile / Settings / /settings/profile");
  });

  it("finds notification kinds one by one", () => {
    expect(rows(["check-ins"]).some((r) => r.includes("/settings/notifications#notification-prickle_checkin"))).toBe(true);
  });

  it("shows the Previews tab only to admins", () => {
    expect(rows(["previews"]).filter((r) => r.includes("/settings/previews"))).toEqual([]);
    expect(rows(["previews"], { isActingAsAdmin: true, features: [] })).toContain("Previews / Settings / /settings/previews");
  });
});

describe("kindHonors", () => {
  const honors = (input: string) => SEARCH_KINDS.filter((k) => kindHonors(k, parseUniversal(input)));

  it("drops kinds that have nothing to apply a filter to", () => {
    expect(honors("from:me")).toEqual(["prickles", "projects", "books", "awards", "events", "chat"]);
    expect(honors("after:2026")).toEqual(["prickles", "books", "awards", "events", "chat"]);
    expect(honors("email:@example.org")).toEqual(["members"]);
    expect(honors("has:link")).toEqual(["chat"]);
  });

  it("keeps every kind for plain words", () => {
    expect(honors("cody")).toEqual([...SEARCH_KINDS]);
  });
});
