import { describe, expect, it } from "vitest";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos } from "@/lib/data/repos";
import { loginTeamByEmail, loginTeamRole, syncTeamRole, teamRoleOf, TEAM_ONLY_ROLE } from "@/lib/team-roles";

const ADA = "mbr_AAAAAAAAAAA1";
const ADA_USER = "11111111-1111-4111-8111-111111111111";
const STAFF_ROW = { id: "staff_AAAAAAAAAAA1", email: "ada@example.test", name: "Ada Example", role: "owner", member_id: ADA, hire_date: "2024-01-01", notes: null, created_at: null, updated_at: null };

describe("teamRoleOf", () => {
  it("is the primary login role in words, whatever order they are held in", () => {
    expect(loginTeamRole(["conversion_specialist"])).toBe("conversion specialist");
    expect(teamRoleOf(false, ["conversion_specialist", "community_manager"])).toBe("community manager");
    expect(teamRoleOf(true, ["conversion_specialist", "admin"])).toBe("admin");
  });

  it("keeps a roster-only person on the team, and anyone else off it", () => {
    expect(teamRoleOf(true, [])).toBe(TEAM_ONLY_ROLE);
    expect(teamRoleOf(true, ["member"])).toBe(TEAM_ONLY_ROLE);
    expect(teamRoleOf(false, [])).toBeNull();
    expect(teamRoleOf(false, ["member", "owner"])).toBeNull();
  });
});

describe("loginTeamByEmail", () => {
  const resolveEmail = (e: string) => (e === "old@example.test" ? "ada@example.test" : e);
  const base = {
    members: [{ id: ADA, email: "ada@example.test", name: "Ada Example", userId: ADA_USER }],
    profiles: [{ id: ADA_USER, email: "ada-login@example.test" }],
    resolveEmail,
  };

  it("finds a member with a conversion specialist login and no staff row", () => {
    const team = loginTeamByEmail({ ...base, rolesByUser: new Map([[ADA_USER, ["conversion_specialist" as const]]]) });
    expect(team.get("ada@example.test")).toEqual({ role: "conversion specialist", name: "Ada Example" });
  });

  it("ignores accounts that hold no staff role (a revoked role is simply absent)", () => {
    expect(loginTeamByEmail({ ...base, rolesByUser: new Map() }).size).toBe(0);
    expect(loginTeamByEmail({ ...base, rolesByUser: new Map([[ADA_USER, []]]) }).size).toBe(0);
  });

  it("uses the email the member will have after the run, through the aliases", () => {
    const team = loginTeamByEmail({ ...base, members: [{ ...base.members[0], email: "old@example.test" }], rolesByUser: new Map([[ADA_USER, ["assistant" as const]]]) });
    expect([...team.keys()]).toEqual(["ada@example.test"]);
  });

  it("returns an account with a role but no member under its profile email", () => {
    const team = loginTeamByEmail({ ...base, members: [], rolesByUser: new Map([[ADA_USER, ["admin" as const]]]) });
    expect(team.get("ada-login@example.test")).toEqual({ role: "admin", name: "ada-login" });
  });

  it("gives two accounts of one person the higher role", () => {
    const team = loginTeamByEmail({
      ...base,
      members: [],
      profiles: [{ id: "a", email: "old@example.test" }, { id: "b", email: "ada@example.test" }],
      rolesByUser: new Map([["a", ["conversion_specialist" as const]], ["b", ["admin" as const]]]),
    });
    expect(team.get("ada@example.test")?.role).toBe("admin");
  });
});

describe("syncTeamRole", () => {
  const setup = (init: { roles?: string[]; staff?: boolean; staffRole?: string | null; status?: string } = {}) =>
    createInMemoryRepos(
      new InMemoryDataset({
        members: [{ id: ADA, name: "Ada Example", email: "ada@example.test", userId: ADA_USER, status: init.status ?? "lead", staffRole: init.staffRole ?? null }],
        userProfiles: [{ id: ADA_USER, email: "ada@example.test" }],
        userRoles: (init.roles ?? []).map((role) => ({ user_id: ADA_USER, role })),
        staff: init.staff ? [STAFF_ROW] : [],
      }),
    );

  it("makes a member with a login role and no staff row team and active, at once", async () => {
    const repos = setup({ roles: ["conversion_specialist"] });
    expect(await syncTeamRole(repos, ADA)).toBe("conversion specialist");
    expect(await repos.members.byId(ADA)).toMatchObject({ staffRole: "conversion specialist", status: "active" });
  });

  it("takes team status away when the last role is revoked, leaving the real status", async () => {
    const repos = setup({ roles: ["conversion_specialist"] });
    await syncTeamRole(repos, ADA);
    await repos.profiles.setRoles(ADA_USER, []);
    expect(await syncTeamRole(repos, ADA)).toBeNull();
    expect(await repos.members.byId(ADA)).toMatchObject({ staffRole: null, status: "lead" });
  });

  it("follows the primary role when several are held, and when one of them goes", async () => {
    const repos = setup({ roles: ["conversion_specialist", "assistant"] });
    expect(await syncTeamRole(repos, ADA)).toBe("assistant");
    await repos.profiles.setRoles(ADA_USER, ["conversion_specialist"]);
    expect(await syncTeamRole(repos, ADA)).toBe("conversion specialist");
  });

  it("keeps someone on the staff roster on the team without a login role, and never reads the roster's own role", async () => {
    const repos = setup({ staff: true });
    expect(await syncTeamRole(repos, ADA)).toBe(TEAM_ONLY_ROLE);
    expect(await repos.members.byId(ADA)).toMatchObject({ staffRole: TEAM_ONLY_ROLE, status: "active" });
  });

  it("gives a person on the roster with a login role the login role, and keeps them on the team when it is revoked", async () => {
    const repos = setup({ staff: true, roles: ["community_manager"] });
    expect(await syncTeamRole(repos, ADA)).toBe("community manager");
    await repos.profiles.setRoles(ADA_USER, []);
    expect(await syncTeamRole(repos, ADA)).toBe(TEAM_ONLY_ROLE);
  });

  it("matches a roster row by email when it is not linked yet", async () => {
    const repos = createInMemoryRepos(
      new InMemoryDataset({ members: [{ id: ADA, name: "Ada Example", email: "ADA@example.test" }], staff: [{ ...STAFF_ROW, member_id: null }] }),
    );
    expect(await syncTeamRole(repos, ADA)).toBe(TEAM_ONLY_ROLE);
  });

  it("answers undefined for a member that does not exist", async () => {
    expect(await syncTeamRole(setup(), "mbr_AAAAAAAAAAA9")).toBeUndefined();
  });
});
