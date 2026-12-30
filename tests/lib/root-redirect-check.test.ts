import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it, expect, vi } from "vitest";
import { APP_URL, KAJABI_COURSES_URL, ROOT_HOST, SITE_ALIAS_HOSTS, SITE_URL } from "@/lib/config";
import { HUB_ONLY_SEGMENTS, INFRASTRUCTURE_SEGMENTS, ROOT_SERVED_SEGMENTS, decideRoute, firstSegment } from "@/lib/root-routing";
import { aliasTargets, expectedFor, methodSample, formatTable, parseArgs, parseUrlList, rowOk, sameLocation, type Row } from "@/scripts/root-redirect-check";

// The state after the cutover (config/app.ts publicSiteLive true); the state before it is in the "not live" tests (tests/lib/public-site-flag.test.ts lists them).
vi.mock("@/lib/config", () => import("@/tests/helpers/public-site").then((m) => m.liveConfigModule()));

const LIST = path.resolve(__dirname, "../../scripts/data/redirect-check-urls.txt");

describe("parseUrlList", () => {
  it("reads path and expectation, skipping comments and blank lines", () => {
    expect(parseUrlList("# c\n\n/a?x=1 kajabi\n  /b   hub  \n")).toEqual([
      { path: "/a?x=1", expect: "kajabi" },
      { path: "/b", expect: "hub" },
    ]);
  });

  it("reads a retired address and where it moved to", () => {
    expect(parseUrlList("/old moved=/new")).toEqual([{ path: "/old", expect: "moved", to: "/new" }]);
    expect(() => parseUrlList("/old moved")).toThrow(/Line 1/);
    expect(() => parseUrlList("/old kajabi=/new")).toThrow(/Line 1/);
    expect(expectedFor({ path: "/old?a=1", expect: "moved", to: "/new" })).toEqual({ status: 308, location: `${SITE_URL}/new?a=1` });
  });

  it("names the line it cannot read", () => {
    expect(() => parseUrlList("/a kajabi\nnope kajabi")).toThrow(/Line 2/);
    expect(() => parseUrlList("/a sideways")).toThrow(/Line 1/);
    expect(() => parseUrlList("/a")).toThrow(/Line 1/);
  });
});

describe("expectedFor", () => {
  it("builds the outcomes from the configured hosts", () => {
    expect(expectedFor({ path: "/Offers/X/?c=1", expect: "kajabi" })).toEqual({ status: 307, location: `${KAJABI_COURSES_URL}/Offers/X/?c=1` });
    expect(expectedFor({ path: "/dashboard", expect: "hub" })).toEqual({ status: 307, location: `${APP_URL}/dashboard` });
    expect(expectedFor({ path: "/login?a=1&b=2", expect: "login" })).toEqual({ status: 307, location: `${APP_URL}/login?a=1&b=2` });
    expect(expectedFor({ path: "/privacy-policy?a=1", expect: "privacy" })).toEqual({ status: 308, location: `${SITE_URL}/privacy?a=1` });
    expect(expectedFor({ path: "/privacy-policy", expect: "privacy" })).toEqual({ status: 308, location: `${SITE_URL}/privacy` });
    expect(expectedFor({ path: "/privacy", expect: "serve" })).toEqual({ status: 200, location: null });
    expect(expectedFor({ path: "/.well-known/example", expect: "missing" })).toEqual({ status: 404, location: null });
  });

  it("accepts either safe outcome for a path that starts with two slashes, and nothing else", () => {
    const expected = expectedFor({ path: "//evil.example?a=1", expect: "slashes" });
    expect(expected).toEqual({ status: 307, location: `${KAJABI_COURSES_URL}//evil.example?a=1`, or: { status: 308, location: "/evil.example?a=1" } });
    const row = (actual: Row["actual"]): Row => ({ path: "//evil.example?a=1", expected, actual });
    expect(rowOk(row({ status: 308, location: "/evil.example?a=1" }))).toBe(true);
    expect(rowOk(row({ status: 307, location: `${KAJABI_COURSES_URL}//evil.example?a=1` }))).toBe(true);
    expect(rowOk(row({ status: 308, location: "//evil.example" }))).toBe(false);
    expect(rowOk(row({ status: 307, location: "https://evil.example/" }))).toBe(false);
    expect(expectedFor({ path: "/\\evil.example", expect: "alias" }).or).toEqual({ status: 308, location: "/evil.example" });
    expect(expectedFor({ path: "/a", expect: "alias" }).or).toBeUndefined();
  });

  it("expects an alias host to send every path and query to the root host", () => {
    expect(expectedFor({ path: "/Offers/X/?c=1", expect: "alias" })).toEqual({ status: 307, location: `${SITE_URL}/Offers/X/?c=1` });
  });
});

describe("aliasTargets", () => {
  it("asks each configured alias host at its own address when checking the real site", () => {
    const protocol = new URL(SITE_URL).protocol;
    expect(aliasTargets(SITE_URL, null, ["a.example", "b.example"])).toEqual([
      { base: `${protocol}//a.example`, host: null },
      { base: `${protocol}//b.example`, host: null },
    ]);
  });

  it("sends the alias as the Host header when checking another base", () => {
    expect(aliasTargets("http://localhost:3000", SITE_URL, ["a.example"])).toEqual([{ base: "http://localhost:3000", host: "a.example" }]);
    expect(aliasTargets("http://localhost:3000", null, ["a.example"])).toEqual([{ base: "http://localhost:3000", host: "a.example" }]);
  });

  it("has nothing to check when no alias host is configured", () => {
    expect(aliasTargets(SITE_URL, null, [])).toEqual([]);
  });

  it("follows the config", () => {
    expect(aliasTargets("http://localhost:3000", null).map((t) => t.host)).toEqual([...SITE_ALIAS_HOSTS]);
  });
});

describe("methodSample", () => {
  it("picks a few redirecting entries, never one the root host serves itself", () => {
    const sample = methodSample(parseUrlList("/ serve\n/a kajabi\n/b kajabi\n/c kajabi\n/d hub\n/e login\n/f missing"));
    expect(sample.map((e) => e.path)).toEqual(["/a", "/b", "/d", "/e"]);
  });
});

describe("the committed list", () => {
  const entries = parseUrlList(readFileSync(LIST, "utf8"));

  it("covers the Kajabi path shapes with deep links and query strings", () => {
    const paths = entries.map((e) => e.path);
    for (const shape of ["/", "/login", "/library", "/products/quill-cup-membership", "/products/the-ready-writer", "/products/the-ready-writer/categories/2160891046", "/waitlist", "/free-trial", "/hedgie-books", "/blog", "/about", "/offers/ExAmPlE/checkout", "/pages/example-landing-page", "/blog/example-post", "/resource_redirect/landing_pages/123"]) {
      expect(paths).toContain(shape);
    }
    expect(paths.some((p) => p.includes("utm_source=instagram&utm_medium=social"))).toBe(true);
    expect(paths.some((p) => p.includes("coupon=EXAMPLE20"))).toBe(true);
    expect(paths.some((p) => /%[0-9A-F]{2}/.test(p))).toBe(true);
  });

  it("never sends a hostile or odd path to a host other than the Kajabi host", () => {
    const hostile = entries.filter((e) => /evil|%5C|%2F|\\|^\/\/|^\/a{50}/.test(e.path));
    expect(hostile.length).toBeGreaterThanOrEqual(6);
    for (const entry of hostile) {
      const [pathname, ...q] = entry.path.split("?");
      const decision = decideRoute({ host: ROOT_HOST, method: "GET", pathname, search: q.length ? `?${q.join("?")}` : "" });
      if (decision.action === "redirect") expect(new URL(decision.location).origin, entry.path).toBe(new URL(KAJABI_COURSES_URL).origin);
    }
  });

  it("holds no Kajabi page that the Hub also serves, and lists the www-style alias expectations only through the config", () => {
    for (const entry of entries.filter((e) => e.expect === "kajabi")) {
      const segment = firstSegment(entry.path.split("?")[0]);
      expect([...ROOT_SERVED_SEGMENTS, ...INFRASTRUCTURE_SEGMENTS, ...HUB_ONLY_SEGMENTS], entry.path).not.toContain(segment);
    }
    expect(entries.some((e) => e.expect === ("alias" as never))).toBe(false);
  });

  it("agrees with the routing logic for every entry, on each alias host too (none when none is configured)", () => {
    for (const alias of SITE_ALIAS_HOSTS) {
      for (const entry of entries) {
        const [pathname, ...q] = entry.path.split("?");
        const decision = decideRoute({ host: alias, method: "GET", pathname, search: q.length ? `?${q.join("?")}` : "" });
        const expected = expectedFor({ ...entry, expect: "alias" });
        expect(decision, `${alias}${entry.path}`).toEqual({ action: "redirect", location: expected.location, status: expected.status });
      }
    }
  });

  it("agrees with the routing logic for every entry (the list and the code say the same)", () => {
    for (const entry of entries) {
      const [pathname, ...q] = entry.path.split("?");
      const decision = decideRoute({ host: ROOT_HOST, method: "GET", pathname, search: q.length ? `?${q.join("?")}` : "" });
      const expected = expectedFor(entry);
      if (expected.location === null) expect(decision.action, entry.path).toBe("pass");
      else expect(decision, entry.path).toEqual({ action: "redirect", location: expected.location, status: expected.status });
    }
  });
});

describe("results", () => {
  const ok: Row = { path: "/a", expected: { status: 307, location: "https://x.example/a" }, actual: { status: 307, location: "https://x.example/a" } };
  const wrongStatus: Row = { ...ok, path: "/b", actual: { status: 308, location: "https://x.example/a" } };
  const wrongPlace: Row = { ...ok, path: "/c", actual: { status: 307, location: "https://y.example/a" } };
  const failed: Row = { ...ok, path: "/d", actual: { error: "fetch failed" } };

  it("compares status and location", () => {
    expect([ok, wrongStatus, wrongPlace, failed].map(rowOk)).toEqual([true, false, false, false]);
  });

  it("prints a table that says which differ", () => {
    const table = formatTable([ok, wrongStatus, failed]);
    expect(table).toContain("ok");
    expect(table).toContain("MISMATCH  |  /b  |  expected 307 -> https://x.example/a  |  actual 308 -> https://x.example/a");
    expect(table).toContain("ERROR fetch failed");
    expect(table).toContain("2 of 3 URLs do not behave as expected.");
    expect(formatTable([ok])).toContain("All 1 URLs behave as expected.");
  });
});

describe("sameLocation", () => {
  it("reads the query as parameters, since Next rewrites its spelling, but the path exactly", () => {
    expect(sameLocation("https://x.example/a?n=a%20b&e=%2f", "https://x.example/a?n=a+b&e=%2F")).toBe(true);
    expect(sameLocation("https://x.example/a?n=1", "https://x.example/a?n=2")).toBe(false);
    expect(sameLocation("https://x.example/A", "https://x.example/a")).toBe(false);
    expect(sameLocation("https://x.example/a/", "https://x.example/a")).toBe(false);
    expect(sameLocation("https://x.example/a", "https://y.example/a")).toBe(false);
    expect(sameLocation(null, null)).toBe(true);
    expect(sameLocation(null, "https://x.example/")).toBe(false);
    expect(sameLocation("not a url", "not a url")).toBe(true);
  });
});

describe("parseArgs", () => {
  it("turns the extra methods on with --methods", () => {
    expect(parseArgs(["--methods"], "list.txt").methods).toBe(true);
  });

  it("defaults to the public site and the committed list", () => {
    expect(parseArgs([], "list.txt")).toEqual({ base: SITE_URL, file: "list.txt", host: null, methods: false });
  });

  it("takes a base URL, a list and a Host header", () => {
    expect(parseArgs(["https://preview.example/", "--file", "x.txt", "--host", "quillandcup.test"], "list.txt")).toEqual({ base: "https://preview.example", file: "x.txt", host: "quillandcup.test", methods: false });
  });
});
