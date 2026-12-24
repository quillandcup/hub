/**
 * src/proxy.ts → src/lib/supabase/middleware.ts: the optimistic /admin pre-filter.
 * Anonymous → /login (existing behaviour), signed-in non-admin → /no-access,
 * admin (sudo or not) → through. The secure check behind it is
 * requirePermission() (tests/components/pages/admin-auth.test.tsx).
 *
 * The role comes only from the access token's `app_role` claim (custom access
 * token hook); a missing claim is not-admin. The proxy never reads
 * user_profiles -- every test here asserts that (see afterEach).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: vi.fn(),
}));

// This suite is about who may reach /admin. The staff two-step requirement is switched on in config/app.ts, so pin it off
// here (an admin with no factor would otherwise be sent to the set-up screen in every test); the tests under "the staff
// two-step sign-in" turn it on themselves.
vi.mock("@/lib/config", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/config")>()), STAFF_MFA_REQUIRED_FROM: null }));

const state: {
  user: { id: string; factors?: { factor_type: string; status: string }[] } | null;
  getUserFails: boolean;
  profileTableReads: number;
  /** Claims in the session's access token; null = no session token. */
  tokenClaims: Record<string, unknown> | null;
} = { user: null, getUserFails: false, profileTableReads: 0, tokenClaims: null };

function fakeJwt(claims: Record<string, unknown>): string {
  const b64 = (obj: unknown) => Buffer.from(JSON.stringify(obj)).toString("base64url");
  return `${b64({ alg: "ES256", typ: "JWT" })}.${b64(claims)}.sig`;
}

vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({
    auth: {
      getUser: async () => {
        if (state.getUserFails) throw new Error("timed out");
        return { data: { user: state.user } };
      },
      getSession: async () => ({
        data: { session: state.tokenClaims ? { access_token: fakeJwt(state.tokenClaims) } : null },
      }),
    },
    from: (table: string) => {
      if (table === "user_profiles") state.profileTableReads++;
      const chain = {
        select: () => chain,
        insert: async () => ({}),
        eq: () => chain,
        maybeSingle: async () => ({ data: { role: "admin" }, error: null }),
      };
      return chain;
    },
  }),
}));

import { proxy } from "@/proxy";
import { isAdminPath } from "@/lib/admin-paths";

const ADMIN = { id: "user-admin-bramble" };
const MEMBER = { id: "user-fern" };
const NO_CLAIM = Symbol("no app_role claim");

function request(path: string, cookies: Record<string, string> = {}) {
  const req = new NextRequest(`http://localhost:3000${path}`);
  for (const [name, value] of Object.entries(cookies)) req.cookies.set(name, value);
  return req;
}

/** Sign in with a token whose `app_roles` claim holds the role `appRole` (null: none; NO_CLAIM leaves the claim out; anything else is passed as is). */
function signIn(user: { id: string } | null, appRole: unknown = NO_CLAIM) {
  state.user = user;
  state.tokenClaims = user ? { sub: user.id, role: "authenticated", session_id: "s1" } : null;
  if (user && appRole !== NO_CLAIM) {
    const roles = appRole === null ? [] : typeof appRole === "string" ? [appRole] : appRole;
    state.tokenClaims = { ...state.tokenClaims, app_roles: roles };
  }
}

/** Location path of a redirect, or null when the request passes through. */
async function redirectedTo(path: string, cookies?: Record<string, string>): Promise<string | null> {
  const res = await proxy(request(path, cookies));
  const location = res.headers.get("location");
  return location ? new URL(location).pathname : null;
}

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://localhost:54321";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon";
  state.getUserFails = false;
  state.profileTableReads = 0;
  signIn(null);
});

afterEach(() => {
  // The role is always the token claim: the proxy never queries user_profiles.
  expect(state.profileTableReads).toBe(0);
});

describe("proxy admin guard", () => {
  it.each(["/admin", "/admin/members", "/admin/members/m1"])("sends an anonymous visitor on %s to /login", async (path) => {
    expect(await redirectedTo(path)).toBe("/login");
  });

  it.each(["/admin", "/admin/wheel-of-wonder", "/admin/insights/prickles/weekly"])(
    "sends a member claim on %s to /no-access",
    async (path) => {
      signIn(MEMBER, "member");
      expect(await redirectedTo(path)).toBe("/no-access");
    }
  );

  it.each(["/admin", "/admin/members", "/admin/users", "/admin/changelog", "/admin/a-page-nobody-listed"])("lets an assistant claim through to %s, like an admin's", async (path) => {
    signIn(MEMBER, "assistant");
    expect(await redirectedTo(path)).toBeNull();
  });

  it("drops the admin query string on the /no-access redirect", async () => {
    signIn(MEMBER, "member");
    const res = await proxy(request("/admin/members?search=fern"));
    expect(new URL(res.headers.get("location")!).search).toBe("");
  });

  it("sends a null claim (no user_profiles row when the token was minted) to /no-access", async () => {
    signIn({ id: "user-no-profile" }, null);
    expect(await redirectedTo("/admin")).toBe("/no-access");
  });

  it("treats a token without an app_role claim as not-admin", async () => {
    signIn(ADMIN);
    expect(await redirectedTo("/admin")).toBe("/no-access");
  });

  it("treats a non-string claim as not-admin", async () => {
    signIn(ADMIN, 42);
    expect(await redirectedTo("/admin")).toBe("/no-access");
  });

  it("only trusts app_role, never the reserved role claim", async () => {
    signIn(MEMBER);
    state.tokenClaims = { ...state.tokenClaims, role: "admin" };
    expect(await redirectedTo("/admin")).toBe("/no-access");
  });

  it.each(["/admin", "/admin/members", "/admin/wheel-of-wonder"])("lets an admin claim through to %s", async (path) => {
    signIn(ADMIN, "admin");
    expect(await redirectedTo(path)).toBeNull();
  });

  it("lets an admin in sudo mode through (sudo changes the member identity, not the signed-in admin)", async () => {
    signIn(ADMIN, "admin");
    expect(await redirectedTo("/admin/members", { sudo_as: `${ADMIN.id}:member-fern:deadbeef` })).toBeNull();
  });

  it.each(["/dashboard", "/no-access", "/my-prickles", "/members/m1", "/administrivia", "/admins", "/api/admin/users"])(
    "leaves non-admin path %s alone for a member",
    async (path) => {
      signIn(MEMBER, "member");
      expect(await redirectedTo(path)).toBeNull();
    }
  );

  it("ends at /no-access for a non-admin: /admin redirects there, and /no-access itself passes through", async () => {
    // Member pages send a user with no member record to /admin; the admin side must not send them
    // back to a member page, or the two would bounce forever.
    signIn(MEMBER, "member");
    expect(await redirectedTo("/admin")).toBe("/no-access");
    expect(await redirectedTo("/no-access")).toBeNull();
  });

  it("sends an anonymous visitor on /no-access to /login", async () => {
    expect(await redirectedTo("/no-access")).toBe("/login");
  });

  it("doesn't force /login when the auth check itself fails (existing behaviour)", async () => {
    state.getUserFails = true;
    expect(await redirectedTo("/admin")).toBeNull();
  });
});

describe("proxy community manager and role preview", () => {
  it.each(["/admin", "/admin/at-risk", "/admin/members/m1", "/admin/prickles/p1"])("lets a community manager claim through to %s", async (path) => {
    signIn(MEMBER, "community_manager");
    expect(await redirectedTo(path)).toBeNull();
  });

  it.each(["/admin/users", "/admin/members/network", "/admin/members/m1/identity", "/admin/activity"])("sends a community manager on %s to /no-access", async (path) => {
    signIn(MEMBER, "community_manager");
    expect(await redirectedTo(path)).toBe("/no-access");
  });

  it.each(["/admin", "/admin/pages", "/admin/pages/new", "/admin/pages/some-page", "/admin/pages/some-page/preview", "/admin/outreach", "/admin/outreach/prospects"])("lets a conversion specialist claim through to %s", async (path) => {
    signIn(MEMBER, "conversion_specialist");
    expect(await redirectedTo(path)).toBeNull();
  });

  it.each(["/admin/members", "/admin/members/m1", "/admin/members/network", "/admin/changelog", "/admin/changelog/an-entry", "/admin/users", "/admin/at-risk", "/admin/stats", "/admin/media", "/admin/a-page-nobody-listed"])("sends a conversion specialist on %s to /no-access", async (path) => {
    signIn(MEMBER, "conversion_specialist");
    expect(await redirectedTo(path)).toBe("/no-access");
  });

  it("checks an admin previewing the conversion specialist as that role, and sends them to its home", async () => {
    signIn(ADMIN, "admin");
    const preview = { staff_preview_role: "conversion_specialist" };
    expect(await redirectedTo("/admin/pages", preview)).toBeNull();
    expect(await redirectedTo("/admin/members", preview)).toBe("/admin/pages");
  });

  it("checks an admin previewing the role as that role, and sends them to its home, not /no-access", async () => {
    signIn(ADMIN, "admin");
    const preview = { staff_preview_role: "community_manager" };
    expect(await redirectedTo("/admin/at-risk", preview)).toBeNull();
    expect(await redirectedTo("/admin/users", preview)).toBe("/admin/at-risk");
  });

  it("ignores the preview cookie for anyone who isn't an admin, and an unknown preview value for an admin", async () => {
    signIn(MEMBER, "member");
    expect(await redirectedTo("/admin/at-risk", { staff_preview_role: "community_manager" })).toBe("/no-access");
    signIn(ADMIN, "admin");
    expect(await redirectedTo("/admin/users", { staff_preview_role: "owner" })).toBeNull();
  });
});

describe("remembering where a signed-out visitor was headed", () => {
  it("stores the requested path in an httpOnly cookie and sends them to a bare /login", async () => {
    const res = await proxy(request("/prickles/42?tab=notes"));
    expect(res.headers.get("location")).toBe("http://localhost:3000/login");
    const cookie = res.cookies.get("hub_next");
    expect(cookie?.value).toBe("/prickles/42?tab=notes");
    expect(cookie?.httpOnly).toBe(true);
  });

  it("doesn't remember router prefetches", async () => {
    const req = request("/prickles/42");
    req.headers.set("next-router-prefetch", "1");
    const res = await proxy(req);
    expect(res.cookies.get("hub_next")).toBeUndefined();
  });
});

describe("public pages", () => {
  it.each(["/login", "/unsubscribe", "/privacy", "/compliance", "/security"])("lets an anonymous visitor read %s", async (path) => {
    expect(await redirectedTo(path)).toBeNull();
  });
});

describe("isAdminPath", () => {
  it.each([
    ["/admin", true],
    ["/admin/", true],
    ["/admin/members", true],
    ["/administrivia", false],
    ["/admins", false],
    ["/dashboard/admin", false],
    ["/api/admin/users", false],
  ])("%s → %s", (path, expected) => {
    expect(isAdminPath(path)).toBe(expected);
  });
});

describe("proxy second sign-in step for staff (src/lib/staff-mfa.ts)", () => {
  const TOTP = [{ factor_type: "totp", status: "verified" }];

  /** Sign in as `role` with an access token at level `aal`, an account that has `factors`, and the requirement on or off. */
  function signInStaff(role: string, { aal, factors = [] }: { aal: "aal1" | "aal2"; factors?: { factor_type: string; status: string }[] }) {
    signIn({ id: ADMIN.id, factors } as typeof ADMIN, role);
    state.tokenClaims = { ...state.tokenClaims, aal };
  }
  async function locationOf(path: string) {
    const res = await proxy(request(path));
    const location = res.headers.get("location");
    return location ? new URL(location) : null;
  }

  afterEach(() => vi.useRealTimers());

  it("lets an aal2 admin through", async () => {
    signInStaff("admin", { aal: "aal2", factors: TOTP });
    expect(await redirectedTo("/admin/members")).toBeNull();
  });

  it("sends an aal1 admin who has a factor to the code screen, with where they were going, whether or not the requirement is on", async () => {
    signInStaff("admin", { aal: "aal1", factors: TOTP });
    const location = await locationOf("/admin/members?search=fern");
    expect(location?.pathname).toBe("/mfa");
    expect(location?.searchParams.get("next")).toBe("/admin/members?search=fern");
  });

  it("sends an aal1 community manager who has a factor to the code screen", async () => {
    signInStaff("community_manager", { aal: "aal1", factors: TOTP });
    expect(await redirectedTo("/admin/at-risk")).toBe("/mfa");
  });

  it("does not count an unverified factor (an abandoned set-up)", async () => {
    signInStaff("admin", { aal: "aal1", factors: [{ factor_type: "totp", status: "unverified" }] });
    expect(await redirectedTo("/admin/members")).toBeNull();
  });

  it("lets an admin with no factor through while the requirement is off (pinned off in this suite)", async () => {
    signInStaff("admin", { aal: "aal1" });
    expect(await redirectedTo("/admin/members")).toBeNull();
  });

  it("sends an admin with no factor to the set-up screen once the requirement starts", async () => {
    vi.doMock("@/lib/config", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/config")>()), STAFF_MFA_REQUIRED_FROM: "2027-02-01T00:00:00-05:00" }));
    vi.resetModules();
    try {
      const { proxy: freshProxy } = await import("@/proxy");
      vi.useFakeTimers({ toFake: ["Date"] });
      signInStaff("admin", { aal: "aal1" });
      vi.setSystemTime(new Date("2027-01-31T23:00:00-05:00"));
      expect((await freshProxy(request("/admin/members"))).headers.get("location")).toBeNull();
      vi.setSystemTime(new Date("2027-02-01T00:30:00-05:00"));
      const location = (await freshProxy(request("/admin/members"))).headers.get("location");
      expect(new URL(location!).pathname).toBe("/mfa");
    } finally {
      vi.doUnmock("@/lib/config");
      vi.resetModules();
    }
  });

  it("stops an admin signed in through a Slack link (an aal1 session) at the code screen or the set-up screen, with the requirement as configured", async () => {
    const { appConfig } = await import("@/config/app");
    vi.doMock("@/lib/config", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/config")>()), STAFF_MFA_REQUIRED_FROM: appConfig.staffMfaRequiredFrom }));
    vi.resetModules();
    try {
      const { proxy: freshProxy } = await import("@/proxy");
      for (const factors of [TOTP, undefined]) {
        signInStaff("admin", { aal: "aal1", factors });
        const location = (await freshProxy(request("/admin/members"))).headers.get("location");
        expect(new URL(location!).pathname).toBe("/mfa");
      }
    } finally {
      vi.doUnmock("@/lib/config");
      vi.resetModules();
    }
  });

  it("leaves /mfa itself and a member's pages alone", async () => {
    signInStaff("admin", { aal: "aal1", factors: TOTP });
    expect(await redirectedTo("/mfa")).toBeNull();
    expect(await redirectedTo("/dashboard")).toBeNull();
  });

  it("keeps sudo working for an aal2 admin", async () => {
    signInStaff("admin", { aal: "aal2", factors: TOTP });
    expect(await redirectedTo("/admin/members", { sudo_as: `${ADMIN.id}:member-fern:deadbeef` })).toBeNull();
  });

  it("still sends a member claim to /no-access, not the code screen", async () => {
    signInStaff("member", { aal: "aal1", factors: TOTP });
    expect(await redirectedTo("/admin/members")).toBe("/no-access");
  });
});

describe("proxy admin guard, several roles in the token (app_roles)", () => {
  /** Sign in with a token carrying the hook's `app_roles` array (and the primary `app_role`). */
  function signInWithRoles(roles: unknown, appRole: unknown = NO_CLAIM) {
    signIn(MEMBER, appRole);
    state.tokenClaims = { ...state.tokenClaims, app_roles: roles };
  }

  it("opens a page that any one of the roles opens (the union)", async () => {
    signInWithRoles(["community_manager", "conversion_specialist"], "community_manager");
    expect(await redirectedTo("/admin/at-risk")).toBeNull(); // community manager's
    expect(await redirectedTo("/admin/pages")).toBeNull(); // conversion specialist's
    expect(await redirectedTo("/admin/members/m1/account")).toBe("/no-access"); // neither's
    expect(await redirectedTo("/admin/users")).toBe("/no-access");
  });

  it("keeps a page closed to a single role closed to it, and opens it to the same person with a second role", async () => {
    signIn(MEMBER, "conversion_specialist");
    expect(await redirectedTo("/admin/at-risk")).toBe("/no-access");
    signInWithRoles(["community_manager", "conversion_specialist"], "community_manager");
    expect(await redirectedTo("/admin/at-risk")).toBeNull();
  });

  it("lets an unlisted page through only when the admin or the assistant is among the roles", async () => {
    signInWithRoles(["community_manager", "conversion_specialist"]);
    expect(await redirectedTo("/admin/a-page-nobody-listed")).toBe("/no-access");
    signInWithRoles(["community_manager", "assistant"]);
    expect(await redirectedTo("/admin/a-page-nobody-listed")).toBeNull();
  });

  it("prefers app_roles over app_role, and reads an empty list as no role", async () => {
    signInWithRoles([], "admin");
    expect(await redirectedTo("/admin")).toBe("/no-access");
    signInWithRoles(["admin"], "member");
    expect(await redirectedTo("/admin/users")).toBeNull();
  });

  it("ignores values in app_roles that are not staff roles, and a malformed claim", async () => {
    signInWithRoles(["member", "owner", 7], "member");
    expect(await redirectedTo("/admin")).toBe("/no-access");
    signInWithRoles("admin", "member");
    expect(await redirectedTo("/admin")).toBe("/no-access");
  });

  it("previews one role at a time for someone holding admin, and sends them to that role's home", async () => {
    signInWithRoles(["admin", "community_manager"], "admin");
    expect(await redirectedTo("/admin/users", { staff_preview_role: "conversion_specialist" })).toBe("/admin/pages");
    expect(await redirectedTo("/admin/pages", { staff_preview_role: "conversion_specialist" })).toBeNull();
    expect(await redirectedTo("/admin/users")).toBeNull();
  });

  it("ignores a preview cookie for anyone who does not hold admin", async () => {
    signInWithRoles(["community_manager", "conversion_specialist"], "community_manager");
    expect(await redirectedTo("/admin/at-risk", { staff_preview_role: "conversion_specialist" })).toBeNull();
  });
});
