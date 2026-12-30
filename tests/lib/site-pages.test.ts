import fs from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import { SETTINGS_SECTIONS } from "@/app/(member)/settings/sections";
import { NOTIFICATION_KINDS } from "@/lib/notifications/registry";
import { SITE_PAGES, navGroups, pageEnabled, ADMIN_NAV_GROUPS, MEMBER_NAV_GROUPS } from "@/lib/site-pages";

/**
 * src/lib/site-pages.ts feeds the sidebars and universal search. This fails when a static page route
 * is in neither the registry nor EXCLUDED below, and when a registry entry points at a page that
 * no longer exists, so adding or removing a page forces the decision. Dynamic routes ([id]) are
 * records, not destinations, and are skipped.
 */
const EXCLUDED: Record<string, string> = {
  "/admin/insights/resubscriptions": "the old address of Breaks & Returns, kept only to redirect old links",
  "/search": "the search results page itself",
  "/penned": "the year in review, behind the penned flag; members reach it from the notification, not the sidebar or search (docs/product/PENNED.md)",
  "/writer-profile/preview": "the member-only preview of their public writer profile, reached from Settings, Profile (a link, never in search)",
  "/chat/search": "chat's own search page, reached from chat",
  "/admin/search": "the search results page itself",
  "/admin/badges/new": "a create form, reached from Badges",
  "/admin/courses/new": "the course builder's blank form, reached from Courses",
  "/admin/pages/new": "a create form, reached from Pages",
  "/admin/pages/templates": "the Templates tab of Pages (a path-based tab)",
  "/admin/pages/landing": "the Landing tab of Pages (a path-based tab)",
  "/admin/pages/design": "the Design tab of Pages (a path-based tab)",
  "/admin/data/prickle-types/new": "a create form, reached from Prickle Types",
  "/admin/data/import/testing": "developer test harness, reached from Import Data",
  "/admin/segments": "redirects to Previews, kept so old links and bookmarks work",
  "/admin/hygiene/reconciliation/subscriptions": "the Subscriptions tab of Reconciliation (a path-based tab)",
  "/admin/hygiene/reconciliation/payment-plans": "the Payment plans tab of Reconciliation (a path-based tab)",
  "/admin/hygiene/reconciliation/members": "the Members tab of Reconciliation (a path-based tab)",
  "/admin/hygiene/billing-reconciliation": "redirects to the Billing tab of Reconciliation, kept so old links and bookmarks work",
  "/admin/player-spike": "temporary Video.js v10 player spike (docs/product/COURSES.md), reached by URL; delete with the real lesson player",
};

const ROOT = path.resolve(__dirname, "../../src/app");

function routes(dir: string, prefix = ""): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    if (entry.isDirectory()) {
      const group = /^\(.*\)$/.test(entry.name);
      out.push(...routes(path.join(dir, entry.name), group ? prefix : `${prefix}/${entry.name}`));
    } else if (entry.name === "page.tsx") {
      out.push(prefix || "/");
    }
  }
  return out;
}

const staticRoutes = [...routes("(member)"), ...routes("(admin)"), ...routes("privacy", "/privacy"), ...routes("compliance", "/compliance"), ...routes("security", "/security"), ...routes("terms", "/terms"), ...routes("code-of-conduct", "/code-of-conduct"), ...routes("help", "/help")].filter((r) => !r.includes("["));
const pathOf = (href: string) => href.split(/[?#]/)[0];

describe("site pages registry", () => {
  it("lists every static member and admin page, or excludes it with a reason", () => {
    const listed = new Set(SITE_PAGES.map((p) => pathOf(p.href)));
    const missing = staticRoutes.filter((r) => !listed.has(r) && !(r in EXCLUDED));
    expect(missing, `add to src/lib/site-pages.ts (or EXCLUDED here, with a reason): ${missing.join(", ")}`).toEqual([]);
  });

  it("points only at pages that exist", () => {
    // A page made in the page builder lives in the database, so there is no route to find.
    const stale = SITE_PAGES.filter((p) => !p.builtPage && !staticRoutes.includes(pathOf(p.href))).map((p) => p.href);
    expect(stale).toEqual([]);
  });

  it("keeps EXCLUDED honest", () => {
    const listed = new Set(SITE_PAGES.map((p) => pathOf(p.href)));
    const stale = Object.keys(EXCLUDED).filter((r) => !staticRoutes.includes(r) || listed.has(r));
    expect(stale).toEqual([]);
  });

  it("has no duplicate destinations", () => {
    const keys = SITE_PAGES.map((p) => `${p.audience}:${p.href}:${p.title}`);
    expect(keys.filter((k, i) => keys.indexOf(k) !== i)).toEqual([]);
  });

  it("puts every sidebar page in a known group", () => {
    const known = { member: new Set<string>(MEMBER_NAV_GROUPS), admin: new Set(ADMIN_NAV_GROUPS.map((g) => g.name)) };
    const orphans = SITE_PAGES.filter((p) => p.nav && !known[p.audience].has(p.section)).map((p) => p.href);
    expect(orphans).toEqual([]);
  });

  it("hides sidebar links whose feature is off", () => {
    const links = (features: Parameters<typeof navGroups>[1]) => navGroups("member", features).flatMap((g) => g.items.map((p) => p.href));
    expect(links([])).not.toContain("/big-sisters");
    expect(links(["big_sisters"])).toContain("/big-sisters");
  });

  it("links the verified service providers page, a members-only page-builder page, from Explore, with a short name for the sidebar", () => {
    const page = SITE_PAGES.find((p) => p.href === "/verified-service-providers")!;
    expect(page.section).toBe("Explore");
    expect(page.builtPage).toBe(true);
    expect(page.title.length).toBeLessThanOrEqual(18);
    expect(page.keywords).toContain("verified");
    expect(pageEnabled(page, [])).toBe(true);
    expect(navGroups("member", []).find((g) => g.name === "Explore")?.items.map((p) => p.href)).toContain("/verified-service-providers");
  });

  it("lists the privacy page for every member", () => {
    const privacy = SITE_PAGES.find((p) => p.href === "/privacy")!;
    expect(pageEnabled(privacy, [])).toBe(true);
  });

  it("names My Burrow pages without a My prefix and still finds them by it", () => {
    const burrow = navGroups("member", []).find((g) => g.name === "My Burrow")?.items;
    expect(burrow?.map((p) => p.title)).toEqual(["Writing", "Prickles", "Courses", "Streaks"]);
    expect(burrow?.find((p) => p.href === "/projects")?.keywords).toContain("my writing");
    expect(burrow?.find((p) => p.href === "/my-prickles")?.keywords).toContain("my prickles");
  });

  it("keeps things to do in Community and things to browse in Explore", () => {
    const hrefs = (name: string) =>
      navGroups("member", ["big_sisters"]).find((g) => g.name === name)?.items.map((p) => p.href);
    expect(hrefs("Community")).toEqual(["/big-sisters", "/chat", "/wheel-of-wonder"]);
    expect(hrefs("Explore")).toEqual(["/members", "/bookshelf", "/events", "/verified-service-providers"]);
    expect(SITE_PAGES.find((p) => p.href === "/bookshelf")?.title).toBe("Book Shelf");
  });
});

describe("settings sections", () => {
  const settingsDir = path.join(ROOT, "(member)/settings");
  const files = [
    ...fs.readdirSync(settingsDir).filter((f) => f.endsWith(".tsx")).map((f) => path.join(settingsDir, f)),
    path.resolve(ROOT, "../components/HostVibePanel.tsx"),
    path.resolve(ROOT, "../components/mfa/MfaPanel.tsx"),
  ];
  const source = files.map((f) => fs.readFileSync(f, "utf8")).join("\n");
  const ids = new Set([...source.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));

  /** The tab's own heading, which the tab label already finds. */
  const TAB_HEADINGS = new Set(["Profile", "Notifications", "Feature Previews"]);

  it("anchors every listed section in a panel", () => {
    const gone = SETTINGS_SECTIONS.filter((s) => !ids.has(s.id)).map((s) => s.id);
    expect(gone, "section ids that no panel renders; fix src/lib/site-pages via src/app/(member)/settings/sections.ts").toEqual([]);
  });

  it("lists every section heading a panel renders", () => {
    const listed = new Set(SETTINGS_SECTIONS.map((s) => s.id));
    const unlisted: string[] = [];
    for (const m of source.matchAll(/<h[23]\b([^>]*)>\s*([^<{]+?)\s*</g)) {
      const text = m[2].replace(/&amp;/g, "&");
      const id = /\bid="([^"]+)"/.exec(m[1])?.[1];
      if (TAB_HEADINGS.has(text) || text === "Settings") continue;
      if (!id || !listed.has(id)) unlisted.push(text);
    }
    expect(unlisted, "add these headings (with an id) to src/app/(member)/settings/sections.ts").toEqual([]);
  });

  it("anchors every notification kind's row", () => {
    expect(fs.readFileSync(path.join(settingsDir, "NotificationsPanel.tsx"), "utf8")).toContain("id={`notification-${kind.id}`}");
    const rows = SITE_PAGES.filter((p) => p.href.includes("#notification-")).length;
    expect(rows).toBe(NOTIFICATION_KINDS.length);
  });
});

describe("milestones in search", () => {
  const entries = SITE_PAGES.filter((p) => p.title === "Your milestones" || p.title === "Other works");

  it("points at My Writing, where the milestones are, not at Settings", () => {
    expect(entries.map((p) => p.href).sort()).toEqual(["/projects#other-works", "/projects#your-milestones"]);
    expect(SETTINGS_SECTIONS.some((s) => s.id === "your-milestones")).toBe(false);
  });

  it("anchors both entries in the components My Writing renders", () => {
    const source = fs.readFileSync(path.resolve(ROOT, "../components/writing/Milestones.tsx"), "utf8");
    for (const p of entries) expect(source).toContain(`id="${p.href.split("#")[1]}"`);
  });
});
