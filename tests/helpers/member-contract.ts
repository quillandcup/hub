import { createRepos } from "@/lib/data/repos";
import { describe, it, expect, beforeEach } from "vitest";
import type { MemberRepository } from "@/lib/data/members";

/** A seeded member; `user` points at one of the context's two auth users. */
export type MemberSeedRecord = {
  name: string;
  kajabiId?: string;
  displayName?: string;
  status?: string;
  user?: 0 | 1;
  staffRole?: string;
  firstJoinedAt?: string;
  stripeCustomerId?: string;
  bio?: string;
  instagramUrl?: string;
  photoUrl?: string;
  birthday?: [month: number, day: number];
  totalActiveMonths?: number;
  /** Dated cancel/resubscribe gaps (members.inactive_periods). */
  inactivePeriods?: { start: string; end: string | null }[];
  /** Kajabi tags on the contact. */
  kajabiTags?: string[];
  /** Name aliases (nicknames, pen names); a Supabase run suffixes them, since an alias is unique across members. */
  aliases?: { alias: string; active?: boolean }[];
};

export type MemberContractContext = {
  repo: () => MemberRepository;
  /** Two Supabase Auth users a seeded member can sign in as, and an auth user id no member has. */
  authUserIds: readonly [string, string];
  unusedUserId: string;
  /** Replace the context's members with these; returns their ids in order. */
  seed: (members: MemberSeedRecord[]) => Promise<string[]>;
  /** The email a seeded member was given, by id. */
  emailOf: (id: string) => string;
};

/** Behavior every `MemberRepository` must have; run against the in-memory twin (unit) and Supabase (db). */
export function defineMemberContract(name: string, setup: () => MemberContractContext) {
  describe(`${name} (MemberRepository contract)`, () => {
    let ctx: MemberContractContext;
    beforeEach(() => {
      ctx = setup();
    });

    it("lists the Instagram URL of every member who has one", async () => {
      await ctx.seed([
        { name: "Insta One", instagramUrl: "https://instagram.com/contract.insta.one" },
        { name: "No Insta" },
        { name: "Insta Two", status: "cancelled", instagramUrl: "https://instagram.com/contract.insta.two" },
      ]);

      expect(await ctx.repo().instagramUrls()).toEqual(
        expect.arrayContaining(["https://instagram.com/contract.insta.one", "https://instagram.com/contract.insta.two"]),
      );
    });

    it("lists the members who have a photo, and moves a photo only while it is still the one given", async () => {
      const [ada, , gale] = await ctx.seed([
        { name: "Photo One", photoUrl: "https://photos.example.test/one.png" },
        { name: "No Photo" },
        { name: "Photo Two", status: "cancelled", photoUrl: "https://photos.example.test/two.png" },
      ]);

      const withPhotos = await ctx.repo().withPhotos();
      expect(withPhotos).toEqual(
        expect.arrayContaining([
          { id: ada, photoUrl: "https://photos.example.test/one.png" },
          { id: gale, photoUrl: "https://photos.example.test/two.png" },
        ]),
      );

      expect(await ctx.repo().setPhotoUrlIf(ada, "https://photos.example.test/one.png", "https://ours.example.test/one.webp")).toBe(true);
      expect((await ctx.repo().byId(ada))?.photoUrl).toBe("https://ours.example.test/one.webp");
      // Already moved (or changed by the member meanwhile): the guess about the old value is stale, nothing changes.
      expect(await ctx.repo().setPhotoUrlIf(ada, "https://photos.example.test/one.png", "https://ours.example.test/other.webp")).toBe(false);
      expect((await ctx.repo().byId(ada))?.photoUrl).toBe("https://ours.example.test/one.webp");

      // Whatever it was, a member's own change sets it, and null takes it away.
      await ctx.repo().setPhotoUrl(ada, "https://ours.example.test/newer.webp");
      expect((await ctx.repo().byId(ada))?.photoUrl).toBe("https://ours.example.test/newer.webp");
      await ctx.repo().setPhotoUrl(ada, null);
      expect((await ctx.repo().byId(ada))?.photoUrl).toBeNull();
      expect((await ctx.repo().byId(gale))?.photoUrl).toBe("https://photos.example.test/two.png");
    });

    it("lists members' identities in a stable order, optionally one status", async () => {
      const [ada, fern, gale] = await ctx.seed([
        { name: "Ada Example", displayName: "Penny Quill" },
        { name: "Fern Example", status: "cancelled" },
        { name: "Gale Example" },
      ]);
      const ours = new Set([ada, fern, gale]);

      const everyone = (await ctx.repo().identities()).filter((m) => ours.has(m.id));
      const active = (await ctx.repo().identities({ status: "active" })).filter((m) => ours.has(m.id));

      // Which order is the database's collation; what paging needs is that it is the same every time.
      expect(everyone.map((m) => m.id).sort()).toEqual([ada, fern, gale].sort());
      const again = (await ctx.repo().identities()).filter((m) => ours.has(m.id));
      expect(again.map((m) => m.id)).toEqual(everyone.map((m) => m.id));
      expect(everyone.find((m) => m.id === ada)).toEqual({
        id: ada,
        name: "Ada Example",
        displayName: "Penny Quill",
        email: ctx.emailOf(ada),
      });
      expect(everyone.find((m) => m.id === fern)?.displayName).toBeNull();
      expect(active.map((m) => m.id).sort()).toEqual([ada, gale].sort());
    });

    it("lists full member records by id or by name, optionally one status, in a stable order", async () => {
      const [zed, amy, bea] = await ctx.seed([
        { name: "Zed Example", kajabiId: "kaj-1" },
        { name: "Amy Example", status: "cancelled" },
        { name: "Bea Example" },
      ]);
      const ours = new Set([zed, amy, bea]);
      const mine = async (options?: Parameters<ReturnType<typeof ctx.repo>["list"]>[0]) =>
        (await ctx.repo().list(options)).filter((m) => ours.has(m.id));

      const byName = await mine({ orderBy: "name" });
      const byId = await mine();
      const active = await mine({ status: "active", orderBy: "name" });

      expect(byName.map((m) => m.name)).toEqual(["Amy Example", "Bea Example", "Zed Example"]);
      expect(byId.map((m) => m.id).sort()).toEqual([zed, amy, bea].sort());
      expect((await mine()).map((m) => m.id)).toEqual(byId.map((m) => m.id));
      expect(active.map((m) => m.name)).toEqual(["Bea Example", "Zed Example"]);
      expect(byName.find((m) => m.id === zed)?.kajabiId).toMatch(/^kaj-1/);
      expect(byName.find((m) => m.id === amy)?.kajabiId).toBeNull();
      expect(byName.find((m) => m.id === zed)).toMatchObject({ status: "active", stripeCustomerId: null });
    });

    it("finds members by email, and counts them all", async () => {
      const [ada, fern] = await ctx.seed([{ name: "Ada Example" }, { name: "Fern Example" }, { name: "Gale Example" }]);

      const found = await ctx.repo().byEmails([ctx.emailOf(ada), ctx.emailOf(fern), "nobody@example.test"]);

      expect(found.map((m) => m.id).sort()).toEqual([ada, fern].sort());
      expect(await ctx.repo().byEmails([])).toEqual([]);
      expect(await ctx.repo().count()).toBeGreaterThanOrEqual(3);
    });

    it("finds members by their Stripe customer", async () => {
      const [ada] = await ctx.seed([{ name: "Ada Example", stripeCustomerId: "cus_ada" }, { name: "Fern Example" }]);
      // A Supabase run makes the customer id unique, so read back what was stored.
      const cusAda = (await ctx.repo().byId(ada))!.stripeCustomerId!;

      expect((await ctx.repo().byStripeCustomerIds([cusAda, "cus_nobody"])).map((m) => m.id)).toEqual([ada]);
      expect(await ctx.repo().byStripeCustomerIds([])).toEqual([]);
    });

    it("pages through more than a thousand members", async () => {
      const ids = await ctx.seed(Array.from({ length: 1050 }, (_, i) => ({ name: `Bulk Member ${i}` })));

      const found = new Set((await ctx.repo().identities()).map((m) => m.id));

      expect(ids.every((id) => found.has(id))).toBe(true);
    });

    it("finds a member's record by id, and null for one that doesn't exist", async () => {
      const [ada] = await ctx.seed([{ name: "Ada Example", status: "on_hiatus", user: 0, staffRole: "admin", firstJoinedAt: "2025-03-04" }]);

      expect(await ctx.repo().byId(ada)).toMatchObject({
        id: ada,
        name: "Ada Example",
        displayName: null,
        email: ctx.emailOf(ada),
        status: "on_hiatus",
        userId: ctx.authUserIds[0],
        staffRole: "admin",
      });
      expect((await ctx.repo().byId(ada))?.firstJoinedAt).toMatch(/^2025-03-04/);
      expect(await ctx.repo().byId("mbr_ZZZZZZZZZZZZ")).toBeNull();
    });

    it("returns only the members that exist among the ids asked for", async () => {
      const [ada, , gale] = await ctx.seed([{ name: "Ada Example" }, { name: "Fern Example" }, { name: "Gale Example" }]);

      const found = await ctx.repo().byIds([ada, gale, "mbr_ZZZZZZZZZZZZ"]);

      expect(found.map((m) => m.id).sort()).toEqual([ada, gale].sort());
      expect(await ctx.repo().byIds([])).toEqual([]);
    });

    it("finds the member who signs in as an auth user", async () => {
      const [, fern] = await ctx.seed([{ name: "Ada Example" }, { name: "Fern Example", user: 1 }]);

      expect((await ctx.repo().byUserId(ctx.authUserIds[1]))?.id).toBe(fern);
      expect(await ctx.repo().byUserId(ctx.unusedUserId)).toBeNull();
    });

    it("finds the member linked to a Kajabi contact", async () => {
      const [ada, fern] = await ctx.seed([{ name: "Ada Example" }, { name: "Fern Example", kajabiId: "kaj-link" }]);
      const kajabiId = (await ctx.repo().byIds([fern]))[0].kajabiId!;

      expect((await ctx.repo().byKajabiId(kajabiId))?.id).toBe(fern);
      expect(await ctx.repo().byKajabiId(`${kajabiId}-none`)).toBeNull();
      expect(ada).not.toBe(fern);
    });

    it("reads a member's profile and identity settings", async () => {
      const [ada, fern] = await ctx.seed([
        { name: "Ada Example", displayName: "Penny Quill", kajabiId: "kaj-9", bio: "Writes at dawn.", instagramUrl: "https://instagram.com/ada", birthday: [3, 14] },
        { name: "Fern Example" },
      ]);

      const profile = await ctx.repo().profile(ada);

      expect(profile).toMatchObject({
        id: ada,
        name: "Ada Example",
        displayName: "Penny Quill",
        email: ctx.emailOf(ada),
        bio: "Writes at dawn.",
        instagramUrl: "https://instagram.com/ada",
        facebookUrl: null,
        twitterUrl: null,
        birthdayMonth: 3,
        birthdayDay: 14,
        selfServiceNameChangedAt: null,
      });
      expect(profile?.kajabiId).toMatch(/^kaj-9/);
      expect(await ctx.repo().profile(fern)).toMatchObject({ bio: null, birthdayMonth: null, birthdayDay: null });
      expect(await ctx.repo().profile("mbr_ZZZZZZZZZZZZ")).toBeNull();
    });

    it("searches names and emails: every word, any case, with wildcards typed as plain characters", async () => {
      const [ada, fern, gale] = await ctx.seed([
        { name: "Zyxel Ada Quill" },
        { name: "Zyxel Fqzvern Moss", status: "cancelled" },
        { name: "Zyxel Gale Qzvhalf%" },
      ]);
      const ours = new Set([ada, fern, gale]);
      const found = async (query: Parameters<ReturnType<typeof ctx.repo>["search"]>[0]) =>
        (await ctx.repo().search(query)).filter((m) => ours.has(m.id)).map((m) => m.id);

      expect(await found({ words: ["zyxel"] })).toEqual([ada, fern, gale]); // by name
      expect(await found({ words: ["ZYXEL", "fqzvern"] })).toEqual([fern]); // every word
      expect(await found({ words: ["zyxel", "nobody"] })).toEqual([]);
      expect(await found({ words: ["zyxel"], status: "active" })).toEqual([ada, gale]);
      // Letters only: a digit token like "100" also occurs in the run-stamped emails a Supabase run gives its members.
      expect(await found({ words: ["qzvhalf%"] })).toEqual([gale]);
      expect(await found({ words: ["z_xel"] })).toEqual([]); // _ is not a wildcard
      expect(await found({ words: [ctx.emailOf(ada).toUpperCase()] })).toEqual([ada]); // by email, any case
    });

    it("searches display names as well as legal names", async () => {
      const [ada, fern] = await ctx.seed([
        { name: "Zyxel Ada Quill", displayName: "Penny Zyxelpen" },
        { name: "Zyxel Fern Moss" },
      ]);
      const found = async (word: string) => (await ctx.repo().search({ words: [word] })).map((m) => m.id).filter((id) => [ada, fern].includes(id));

      expect(await found("zyxelpen")).toEqual([ada]); // display name only
      expect(await found("PENNY")).toEqual([ada]);
      expect(await found("quill")).toEqual([ada]); // legal name still works
      expect(await found("zyxel")).toEqual([ada, fern]);
    });

    it("searches a member's active aliases, and not a switched-off one", async () => {
      const [ada, fern] = await ctx.seed([
        { name: "Zyxel Ada Quill", aliases: [{ alias: "Qzvnick Byron" }, { alias: "Qzvretired Name", active: false }] },
        { name: "Zyxel Fern Moss" },
      ]);
      const found = async (...words: string[]) => (await ctx.repo().search({ words })).map((m) => m.id).filter((id) => [ada, fern].includes(id));

      expect(await found("qzvnick")).toEqual([ada]);
      expect(await found("QZVNICK", "zyxel")).toEqual([ada]); // every word: alias for one, legal name for the other
      expect(await found("qzvnick", "fern")).toEqual([]);
      expect(await found("qzvretired")).toEqual([]);
    });

    it("says which alias made a member match, only when nothing shown for them did", async () => {
      const [ada] = await ctx.seed([{ name: "Zyxel Ada Quill", aliases: [{ alias: "Qzvnick Byron" }] }]);
      const hit = async (...words: string[]) => (await ctx.repo().search({ words })).find((m) => m.id === ada);

      expect((await hit("qzvnick"))?.matchedAlias).toMatch(/^Qzvnick Byron/);
      expect((await hit("qzvnick", "zyxel"))?.matchedAlias).toMatch(/^Qzvnick Byron/);
      expect((await hit("zyxel"))?.matchedAlias).toBeNull(); // the name matched
      expect((await hit("byron", "ada"))?.matchedAlias).toMatch(/^Qzvnick Byron/);
    });

    it("matches an email exactly or by what it contains, ignoring case", async () => {
      const [ada, fern] = await ctx.seed([{ name: "Ada Example" }, { name: "Fern Example" }]);
      const found = async (query: Parameters<ReturnType<typeof ctx.repo>["search"]>[0]) =>
        (await ctx.repo().search(query)).map((m) => m.id).filter((id) => [ada, fern].includes(id));

      expect(await found({ emailEquals: ctx.emailOf(ada).toUpperCase() })).toEqual([ada]);
      expect(await found({ emailEquals: ctx.emailOf(ada).slice(0, -3) })).toEqual([]); // not a prefix match
      expect(await found({ emailContains: ctx.emailOf(fern).slice(2, -2).toUpperCase() })).toEqual([fern]);
    });

    it("pages a search by name", async () => {
      const ids = await ctx.seed([{ name: "Qwv Cleo" }, { name: "Qwv Abe" }, { name: "Qwv Bea" }]);

      const first = await ctx.repo().search({ words: ["qwv"], limit: 2 });
      const rest = await ctx.repo().search({ words: ["qwv"], limit: 2, offset: 2 });

      expect(first.map((m) => m.name)).toEqual(["Qwv Abe", "Qwv Bea"]);
      expect(rest.map((m) => m.name)).toEqual(["Qwv Cleo"]);
      expect(ids).toHaveLength(3);
    });

    it("says when Kajabi processing last touched a Kajabi member", async () => {
      const startedAt = Date.now() - 60_000;
      await ctx.seed([{ name: "Ada Example", kajabiId: "kaj-1" }]);

      const last = await ctx.repo().lastKajabiProcessedAt();

      expect(last).not.toBeNull();
      expect(new Date(last!).getTime()).toBeGreaterThanOrEqual(startedAt);
    });

    it("counts members of a status with no Stripe customer", async () => {
      await ctx.seed([]);
      const before = await ctx.repo().countWithoutStripeCustomer("on_hiatus");

      await ctx.seed([
        { name: "Ada Example", status: "on_hiatus" },
        { name: "Fern Example", status: "on_hiatus", stripeCustomerId: "cus_1" },
        { name: "Gale Example" },
      ]);

      expect(await ctx.repo().countWithoutStripeCustomer("on_hiatus")).toBe(before + 1);
    });

    it("finds a member by exact email", async () => {
      const [ada] = await ctx.seed([{ name: "Ada Example" }, { name: "Fern Example" }]);

      expect((await ctx.repo().byEmail(ctx.emailOf(ada)))?.id).toBe(ada);
      expect(await ctx.repo().byEmail("nobody@example.test")).toBeNull();
    });

    it("maps auth users to members and members to auth users, with null for no account", async () => {
      const [ada, fern, gale] = await ctx.seed([
        { name: "Ada Example", user: 0 },
        { name: "Fern Example", user: 1 },
        { name: "Gale Example" },
      ]);

      const byUser = await ctx.repo().idsByUserId([...ctx.authUserIds, ctx.unusedUserId]);
      const byMember = await ctx.repo().userIdsByMemberId([ada, fern, gale, "mbr_ZZZZZZZZZZZZ"]);

      expect(byUser).toEqual(new Map([[ctx.authUserIds[0], ada], [ctx.authUserIds[1], fern]]));
      expect(byMember).toEqual(new Map<string, string | null>([[ada, ctx.authUserIds[0]], [fern, ctx.authUserIds[1]], [gale, null]]));
      expect(await ctx.repo().idsByUserId([])).toEqual(new Map());
    });

    it("counts members for every status at once", async () => {
      await ctx.seed([]);
      const before = await ctx.repo().countsByStatus();

      await ctx.seed([{ name: "Ada Example", status: "on_hiatus" }, { name: "Fern Example", status: "on_hiatus" }, { name: "Gale Example" }]);
      const after = await ctx.repo().countsByStatus();

      expect(after.get("on_hiatus")).toBe((before.get("on_hiatus") ?? 0) + 2);
      expect(after.get("active")).toBe((before.get("active") ?? 0) + 1);
    });

    it("counts members by status", async () => {
      await ctx.seed([]);
      const before = await ctx.repo().countByStatus("on_hiatus");

      await ctx.seed([{ name: "Ada Example", status: "on_hiatus" }, { name: "Fern Example", status: "on_hiatus" }, { name: "Gale Example" }]);

      expect(await ctx.repo().countByStatus("on_hiatus")).toBe(before + 2);
    });

    it("creates a member and deletes one", async () => {
      await ctx.seed([]);
      const email = `new-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.test`;

      const id = await ctx.repo().create({ name: "Hope Example", email, joinedAt: "2026-02-03", status: "cancelled", source: "kajabi" });

      expect(await ctx.repo().byId(id)).toMatchObject({ id, name: "Hope Example", email, status: "cancelled", source: "kajabi" });
      await ctx.repo().deleteDerivedStats(id); // a member with no stats: nothing to drop
      await ctx.repo().delete(id);
      expect(await ctx.repo().byId(id)).toBeNull();
    });

    it("counts the rows a member owns per table, leaving out empty tables and derived stats", async () => {
      const [ada, fern] = await ctx.seed([
        { name: "Ada Example", aliases: [{ alias: "Penny Quill" }, { alias: "Ada Q", active: false }] },
        { name: "Fern Example" },
      ]);

      const counts = await ctx.repo().ownedRowCounts(ada);

      expect(counts).toContainEqual({ table: "member_name_aliases", column: "member_id", count: 2 });
      expect(counts.every((c) => c.count > 0)).toBe(true);
      expect(counts.map((c) => c.table)).not.toContain("member_metrics");
      expect(counts.map((c) => c.table)).not.toContain("member_directory");
      expect((await ctx.repo().ownedRowCounts(fern)).map((c) => c.table)).not.toContain("member_name_aliases");
    });

    it("sets names, stamping the self-service change only when asked", async () => {
      const [ada] = await ctx.seed([{ name: "Ada Example", displayName: "Penny Quill" }]);

      expect(await ctx.repo().setName(ada, "Ada Renamed")).toBe(true);
      expect((await ctx.repo().profile(ada))?.selfServiceNameChangedAt).toBeNull();
      expect(await ctx.repo().setName(ada, "Ada Selfmade", { selfService: true })).toBe(true);
      expect(await ctx.repo().profile(ada)).toMatchObject({ name: "Ada Selfmade", displayName: "Penny Quill" });
      expect((await ctx.repo().profile(ada))?.selfServiceNameChangedAt).not.toBeNull();
      expect(await ctx.repo().setName(ada, "Ada Final", { displayName: "Ada Selfmade" })).toBe(true);
      expect(await ctx.repo().byId(ada)).toMatchObject({ name: "Ada Final", displayName: "Ada Selfmade" });
      expect(await ctx.repo().setName("mbr_ZZZZZZZZZZZZ", "Nobody")).toBe(false);
    });

    it("sets and clears display names, clearing by name only when it matches", async () => {
      const [ada] = await ctx.seed([{ name: "Ada Example" }]);

      expect(await ctx.repo().setDisplayName(ada, "Penny Quill")).toBe(true);
      await ctx.repo().clearDisplayNameIfEquals(ada, "Someone Else");
      expect((await ctx.repo().byId(ada))?.displayName).toBe("Penny Quill");
      await ctx.repo().clearDisplayNameIfEquals(ada, "Penny Quill");
      expect((await ctx.repo().byId(ada))?.displayName).toBeNull();
      await ctx.repo().setDisplayName(ada, "Penny Quill");
      expect(await ctx.repo().setDisplayName(ada, null)).toBe(true);
      expect((await ctx.repo().byId(ada))?.displayName).toBeNull();
      expect(await ctx.repo().setDisplayName("mbr_ZZZZZZZZZZZZ", "X")).toBe(false);
    });

    it("sets a birthday", async () => {
      const [ada] = await ctx.seed([{ name: "Ada Example" }]);

      expect(await ctx.repo().setBirthday(ada, 7, 21)).toBe(true);
      expect(await ctx.repo().profile(ada)).toMatchObject({ birthdayMonth: 7, birthdayDay: 21 });
      expect(await ctx.repo().setBirthday("mbr_ZZZZZZZZZZZZ", 7, 21)).toBe(false);
    });

    it("changes an email unless another member has it", async () => {
      const [ada, fern] = await ctx.seed([{ name: "Ada Example" }, { name: "Fern Example" }]);
      const fresh = `fresh-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.test`;

      expect(await ctx.repo().setEmail(ada, fresh)).toEqual({ ok: true });
      expect((await ctx.repo().byId(ada))?.email).toBe(fresh);
      expect(await ctx.repo().setEmail(fern, fresh)).toEqual({ ok: false, reason: "taken" });
      expect((await ctx.repo().byId(fern))?.email).toBe(ctx.emailOf(fern));
    });

    it("sets a status", async () => {
      const [ada] = await ctx.seed([{ name: "Ada Example" }]);

      await ctx.repo().setStatus(ada, "cancelled");

      expect((await ctx.repo().byId(ada))?.status).toBe("cancelled");
    });

    it("links and unlinks auth users", async () => {
      const [ada, fern, gale] = await ctx.seed([
        { name: "Ada Example" },
        { name: "Fern Example", user: 1 },
        { name: "Gale Example" },
      ]);

      await ctx.repo().linkAuthUser(ada, ctx.authUserIds[0], { onlyIfUnlinked: true });
      expect((await ctx.repo().byId(ada))?.userId).toBe(ctx.authUserIds[0]);
      await ctx.repo().unlinkAuthUser(ctx.authUserIds[0]);
      expect((await ctx.repo().byId(ada))?.userId).toBeNull();

      await ctx.repo().linkAuthUser(fern, ctx.authUserIds[0], { onlyIfUnlinked: true });
      expect((await ctx.repo().byId(fern))?.userId).toBe(ctx.authUserIds[1]); // already linked: left alone

      await ctx.repo().linkAuthUserByEmail(ctx.emailOf(gale), ctx.authUserIds[0]);
      expect((await ctx.repo().byId(gale))?.userId).toBe(ctx.authUserIds[0]);
      await ctx.repo().linkAuthUserByEmail(ctx.emailOf(fern), ctx.authUserIds[0]); // has an account: left alone
      expect((await ctx.repo().byId(fern))?.userId).toBe(ctx.authUserIds[1]);
    });

    it("sets and clears the team role, leaving other members alone", async () => {
      const [ada, bo] = await ctx.seed([{ name: "Ada Example" }, { name: "Bo Example", staffRole: "owner" }]);

      await ctx.repo().setStaffRole(ada, "conversion specialist");
      expect((await ctx.repo().byId(ada))?.staffRole).toBe("conversion specialist");
      expect((await ctx.repo().byId(bo))?.staffRole).toBe("owner");

      await ctx.repo().setStaffRole(ada, null);
      expect((await ctx.repo().byId(ada))?.staffRole).toBeNull();
    });

    it("copies external ids onto a member, only the ones given", async () => {
      const [ada] = await ctx.seed([{ name: "Ada Example", kajabiId: "kaj-keep" }]);
      const before = await ctx.repo().byId(ada);

      await ctx.repo().setExternalIds(ada, {});
      await ctx.repo().setExternalIds(ada, { stripeCustomerId: "cus_merged", userId: ctx.authUserIds[1] });

      expect(await ctx.repo().byId(ada)).toMatchObject({ kajabiId: before?.kajabiId, stripeCustomerId: "cus_merged", userId: ctx.authUserIds[1] });
    });

    it("reads what the admin member page shows, and null for no such member", async () => {
      const [ada] = await ctx.seed([
        { name: "Ada Example", displayName: "Penny Quill", status: "on_hiatus", kajabiId: "kaj-3", stripeCustomerId: "cus_3", firstJoinedAt: "2025-03-04", totalActiveMonths: 7 },
      ]);

      const view = await ctx.repo().adminView(ada);

      expect(view).toMatchObject({
        id: ada,
        name: "Ada Example",
        displayName: "Penny Quill",
        email: ctx.emailOf(ada),
        status: "on_hiatus",
        mostRecentJoinedAt: null,
        totalActiveMonths: 7,
      });
      expect(view?.kajabiId).toMatch(/^kaj-3/);
      expect(view?.stripeCustomerId).toMatch(/^cus_3/);
      expect(view?.firstJoinedAt).toMatch(/^2025-03-04/);
      expect(await ctx.repo().adminView("mbr_ZZZZZZZZZZZZ")).toBeNull();
    });

    it("finds the members with a Kajabi tag and one of the statuses, by name, and gives their tenure by status", async () => {
      const tag = `Contract Tag ${Math.random().toString(36).slice(2, 8)}`;
      const [bea, ada, cy, dee, eli] = await ctx.seed([
        { name: "Bea Example", kajabiTags: [tag, "Other"], status: "lead", instagramUrl: "https://instagram.com/bea.example" },
        { name: "Ada Example", displayName: "Penny Quill", kajabiTags: [tag], status: "cancelled" },
        { name: "Cy Example", kajabiTags: [tag], status: "active" },
        { name: "Dee Example", kajabiTags: ["Other"], status: "lead" },
        { name: "Eli Example", status: "on_hiatus", firstJoinedAt: "2025-03-04", totalActiveMonths: 9, inactivePeriods: [{ start: "2025-05-01", end: "2025-06-15" }] },
      ]);

      const tagged = await ctx.repo().withKajabiTag(tag, ["lead", "cancelled"]);
      expect(tagged.map((m) => m.id)).toEqual([ada, bea]);
      expect(tagged[0]).toMatchObject({ name: "Ada Example", displayName: "Penny Quill", email: ctx.emailOf(ada), photoUrl: null, instagramUrl: null, status: "cancelled" });
      expect(tagged[1]).toMatchObject({ instagramUrl: "https://instagram.com/bea.example", status: "lead" });
      expect((await ctx.repo().withKajabiTag(tag, ["active"])).map((m) => m.id)).toEqual([cy]);
      expect(await ctx.repo().withKajabiTag(`${tag} nope`, ["lead", "cancelled", "active"])).toEqual([]);
      expect(dee).toBeDefined();

      const tenure = (await ctx.repo().tenureOf(["on_hiatus"])).filter((m) => m.id === eli);
      expect(tenure).toHaveLength(1);
      expect(tenure[0]).toMatchObject({ id: eli, name: "Eli Example", displayName: null, email: ctx.emailOf(eli), mostRecentJoinedAt: null, totalActiveMonths: 9, inactivePeriods: [{ start: "2025-05-01", end: "2025-06-15" }] });
      const neverComputed = (await ctx.repo().tenureOf(["active"])).find((m) => m.id === cy);
      expect(neverComputed?.inactivePeriods).toBeNull();
      expect(tenure[0].firstJoinedAt).toMatch(/^2025-03-04/);
      const both = (await ctx.repo().tenureOf(["on_hiatus", "active"])).map((m) => m.id);
      expect(both).toEqual(expect.arrayContaining([eli, cy]));
      expect(both).not.toContain(ada);
    });
  });
}
