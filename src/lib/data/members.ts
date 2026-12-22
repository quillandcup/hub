import { chunk, fetchAllRows } from "@/lib/supabase/paginate";
import { compareText } from "./query";
import type { Db, Update } from "./db";
import type { InMemoryDataset, MemberSeed } from "./in-memory";

/** Ids per `.in(...)` filter, so the request URL stays under the length limit even with long ids. */
const ID_CHUNK_SIZE = 100;

/** Who a member is, enough to match them against external names and emails and to greet them. */
export type MemberIdentity = { id: string; name: string; displayName: string | null; email: string };

/** A member's record, without the profile and raw-import columns. */
export type Member = MemberIdentity & {
  status: string;
  source: string;
  /** The Supabase Auth user this member signs in as; null until they have an account. */
  userId: string | null;
  staffRole: string | null;
  /** The contact id in Kajabi, if the member has one. */
  kajabiId: string | null;
  stripeCustomerId: string | null;
  /** Profile photo URL, if they have one. */
  photoUrl: string | null;
  joinedAt: string;
  firstJoinedAt: string | null;
  mostRecentJoinedAt: string | null;
};

/** What a member keeps about themselves: the profile and identity settings columns. */
export type MemberProfile = {
  id: string;
  name: string;
  displayName: string | null;
  email: string;
  kajabiId: string | null;
  bio: string | null;
  instagramUrl: string | null;
  facebookUrl: string | null;
  twitterUrl: string | null;
  birthdayMonth: number | null;
  birthdayDay: number | null;
  /** Set once the member has used their one self-service name change. */
  selfServiceNameChangedAt: string | null;
};

/** What the admin member page shows about a member; not the whole row (no raw import payload). */
export type AdminMember = {
  id: string;
  name: string;
  displayName: string | null;
  email: string;
  status: string;
  kajabiId: string | null;
  stripeCustomerId: string | null;
  firstJoinedAt: string | null;
  mostRecentJoinedAt: string | null;
  totalActiveMonths: number;
};

/** A member's marketing-email consent as Kajabi last reported it. Only `subscribed === true` is consent; null is unknown. */
export type MemberMarketingConsent = { id: string; email: string; status: string; subscribed: boolean | null; syncedAt: string | null };

/** Which members a search matches; all given conditions must hold. Results are ordered by name. */
export type MemberSearch = {
  /** Each word must appear, in any case, in the name, the display name, an active name alias or the email. */
  words?: string[];
  /** The email, ignoring case, is exactly this. */
  emailEquals?: string;
  /** The email contains this, in any case. */
  emailContains?: string;
  status?: string;
  limit?: number;
  offset?: number;
};

/** A search result: the member, and the alias that made it match when nothing shown for them (name, display name, email) did. */
export type MemberSearchHit = Member & { matchedAlias: string | null };

/** The alias that explains a match: for a word that none of the member's visible fields contain, the alias that did. */
function explainByAlias(member: Member, words: string[], aliasFor: (word: string) => string | undefined): string | null {
  const visible = [member.name, member.displayName ?? "", member.email].map((t) => t.toLowerCase());
  for (const word of words) {
    const clean = neutralize(word).toLowerCase();
    if (!clean || visible.some((t) => t.includes(clean))) continue;
    const alias = aliasFor(word);
    if (alias) return alias;
  }
  return null;
}

/** A member found by a Kajabi tag, with what outreach shows of them. */
export type TaggedMember = { id: string; name: string; displayName: string | null; email: string; photoUrl: string | null; instagramUrl: string | null; status: string };

/** A member with the tenure figures the work queue celebrates. */
export type TenureMember = {
  id: string;
  name: string;
  displayName: string | null;
  email: string;
  firstJoinedAt: string | null;
  mostRecentJoinedAt: string | null;
  totalActiveMonths: number;
  /** Dated cancel/resubscribe gaps between membership stints (hiatus windows are separate); null = not computed yet. */
  inactivePeriods: { start: string; end: string | null }[] | null;
};

/** The columns a new member row needs; the rest take the database defaults. */
export type NewMember = { name: string; email: string; joinedAt: string; status: string; source: "kajabi" | "staff" };

/** The outcome of changing an email: another member may already have it. */
export type EmailChange = { ok: true } | { ok: false; reason: "taken" };

/** External ids a merge copies onto the member that is kept; only the ones given are written. */
export type ExternalIds = { kajabiId?: string; stripeCustomerId?: string; userId?: string };

/** Rows of one table that point at a member (`table.column = member id`), for the merge dialog. */
export type OwnedRowCount = { table: string; column: string; count: number };

/**
 * Everything the app asks of `members`. Scans are paginated here (a members table past 1000 rows
 * is silently truncated by a bare select), and lookups by id or auth user are chunked.
 */
export interface MemberRepository {
  /** Every member's identity (optionally one status), ordered by id. For matching and rosters. */
  identities(options?: { status?: string }): Promise<MemberIdentity[]>;
  /**
   * Every member (optionally one status), paginated, ordered by id or by name. For admin lists and
   * reports; use `identities` when only the name and email are needed.
   */
  list(options?: { status?: string; orderBy?: "id" | "name" }): Promise<Member[]>;
  /**
   * Every member's Kajabi marketing-email consent (optionally one status), paginated, ordered by id. Treat anything
   * but `subscribed === true` as "do not send": null means unknown (no Kajabi contact, or never synced).
   */
  marketingConsent(options?: { status?: string }): Promise<MemberMarketingConsent[]>;
  /** The members tagged with this Kajabi tag whose status is one of these, ordered by name then id. Paginated. */
  withKajabiTag(tag: string, statuses: string[]): Promise<TaggedMember[]>;
  /** The members whose status is one of these, with their tenure, ordered by id. Paginated. */
  tenureOf(statuses: string[]): Promise<TenureMember[]>;
  /** The Instagram URL of every member who has one (any status), ordered by id. For keeping people we already have out of prospecting. */
  instagramUrls(): Promise<string[]>;
  /** How many members there are in total. */
  count(): Promise<number>;
  /** The members whose email is one of these (exact, as stored), in no particular order. */
  byEmails(emails: string[]): Promise<Member[]>;
  /** The members whose Stripe customer is one of these. Chunked. */
  byStripeCustomerIds(stripeCustomerIds: string[]): Promise<Member[]>;
  byId(id: string): Promise<Member | null>;
  /** The members that exist among these ids, in no particular order. */
  byIds(ids: string[]): Promise<Member[]>;
  /** The member who signs in as this Supabase Auth user. */
  byUserId(userId: string): Promise<Member | null>;
  /** The member linked to this Kajabi contact id, or null. */
  byKajabiId(kajabiId: string): Promise<Member | null>;
  /** The member's profile and identity-settings columns. */
  profile(id: string): Promise<MemberProfile | null>;
  /** The columns the admin member page shows, or null if there is no such member. */
  adminView(id: string): Promise<AdminMember | null>;
  /** Members matching the search, by name (then id). */
  search(query: MemberSearch): Promise<MemberSearchHit[]>;
  /** When Kajabi processing last touched a Kajabi member's row, or null if there are none. */
  lastKajabiProcessedAt(): Promise<string | null>;
  /** How many members of this status have no Stripe customer id. */
  countWithoutStripeCustomer(status: string): Promise<number>;
  /** The member with exactly this email (case-sensitive, as stored), if any. */
  byEmail(email: string): Promise<Member | null>;
  /** Auth user id -> member id, for the auth users that have a member. */
  idsByUserId(userIds: string[]): Promise<Map<string, string>>;
  /** Member id -> auth user id (null: no account yet), for the members that exist. */
  userIdsByMemberId(memberIds: string[]): Promise<Map<string, string | null>>;
  /** How many members have this status. */
  countByStatus(status: string): Promise<number>;
  /** How many members there are with each status (statuses nobody has are absent). */
  countsByStatus(): Promise<Map<string, number>>;

  /** Adds a member and returns their id. */
  create(member: NewMember): Promise<string>;
  /** Removes a member. Everything that still points at them cascades away or is nulled. */
  delete(id: string): Promise<void>;
  /** Drops a member's derived stats (`member_metrics`, `member_engagement`), which are recomputed for whoever remains (a merge). */
  deleteDerivedStats(id: string): Promise<void>;
  /**
   * How many rows each table that references `members` holds for this member (zero counts and the
   * derived stats left out), sorted by table then column. Admin only: the database function checks the caller.
   * The twin counts only the tables its dataset has (name and email aliases).
   */
  ownedRowCounts(id: string): Promise<OwnedRowCount[]>;
  /**
   * Sets the real name, in one write with `displayName` when given (an admin rename that keeps the old
   * name as the display name). `selfService` also stamps the member's one self-service change. False if
   * there is no such member.
   */
  setName(id: string, name: string, options?: { selfService?: boolean; displayName?: string }): Promise<boolean>;
  /** Sets the display name, or clears it with null. False if there is no such member. */
  setDisplayName(id: string, displayName: string | null): Promise<boolean>;
  /** Clears the display name only if it is currently `name`. */
  clearDisplayNameIfEquals(id: string, name: string): Promise<void>;
  /** Sets the birthday, or clears it with nulls. False if there is no such member. */
  setBirthday(id: string, month: number | null, day: number | null): Promise<boolean>;
  /** Changes the email; reports `taken` when another member has it. */
  setEmail(id: string, email: string): Promise<EmailChange>;
  /** Sets the status and stamps `updated_at`. */
  setStatus(id: string, status: string): Promise<void>;
  /** Sets the team role (`staff_role`), or clears it with null, and stamps `updated_at`. A member with one is on the team: always active, left out of member counts. */
  setStaffRole(id: string, role: string | null): Promise<void>;
  /** Links the member to an auth user; with `onlyIfUnlinked`, leaves a member who already has an account alone. */
  linkAuthUser(memberId: string, userId: string, options?: { onlyIfUnlinked?: boolean }): Promise<void>;
  /** Links the member with exactly this email to an auth user, if they have no account yet. */
  linkAuthUserByEmail(email: string, userId: string): Promise<void>;
  /** Detaches whichever member signs in as this auth user. */
  unlinkAuthUser(userId: string): Promise<void>;
  /** Copies the given external ids onto the member. */
  setExternalIds(id: string, ids: ExternalIds): Promise<void>;
  /** Every member who has a profile photo address, as (id, address), in id order. Paginated past 1000. */
  withPhotos(): Promise<{ id: string; photoUrl: string }[]>;
  /** Points the member's photo at `to`, only while it is still `from`; false when it had changed (or the member is gone). */
  setPhotoUrlIf(id: string, from: string, to: string): Promise<boolean>;
  /** Sets the member's photo address, whatever it was (the member changed or removed their photo; null shows initials until processing finds one). */
  setPhotoUrl(id: string, to: string | null): Promise<void>;
}

const IDENTITY_COLUMNS = "id, name, display_name, email";
const MEMBER_COLUMNS = `${IDENTITY_COLUMNS}, status, source, user_id, staff_role, kajabi_id, stripe_customer_id, photo_url, joined_at, first_joined_at, most_recent_joined_at`;

type IdentityRow = { id: string; name: string; display_name: string | null; email: string };
type MemberRow = IdentityRow & {
  status: string;
  source: string;
  user_id: string | null;
  staff_role: string | null;
  kajabi_id: string | null;
  stripe_customer_id: string | null;
  photo_url: string | null;
  joined_at: string;
  first_joined_at: string | null;
  most_recent_joined_at: string | null;
};

const toIdentity = (row: IdentityRow): MemberIdentity => ({
  id: row.id,
  name: row.name,
  displayName: row.display_name,
  email: row.email,
});

const toMember = (row: MemberRow): Member => ({
  ...toIdentity(row),
  status: row.status,
  source: row.source,
  userId: row.user_id,
  staffRole: row.staff_role,
  kajabiId: row.kajabi_id,
  stripeCustomerId: row.stripe_customer_id,
  photoUrl: row.photo_url,
  joinedAt: row.joined_at,
  firstJoinedAt: row.first_joined_at,
  mostRecentJoinedAt: row.most_recent_joined_at,
});

const PROFILE_COLUMNS =
  "id, name, display_name, email, kajabi_id, bio, instagram_url, facebook_url, twitter_url, birthday_month, birthday_day, self_service_name_changed_at";
type ProfileRow = IdentityRow & {
  kajabi_id: string | null;
  bio: string | null;
  instagram_url: string | null;
  facebook_url: string | null;
  twitter_url: string | null;
  birthday_month: number | null;
  birthday_day: number | null;
  self_service_name_changed_at: string | null;
};

const toProfile = (row: ProfileRow): MemberProfile => ({
  ...toIdentity(row),
  kajabiId: row.kajabi_id,
  bio: row.bio,
  instagramUrl: row.instagram_url,
  facebookUrl: row.facebook_url,
  twitterUrl: row.twitter_url,
  birthdayMonth: row.birthday_month,
  birthdayDay: row.birthday_day,
  selfServiceNameChangedAt: row.self_service_name_changed_at,
});

/** A typed word with the characters that mean something to PostgREST's filter syntax or to LIKE turned into spaces. */
/** Most members one word can match through aliases; a word this common is not narrowing anything anyway. */
const ALIAS_MATCH_LIMIT = 200;

const neutralize = (word: string) => word.replace(/[\\%_,()"]/g, " ").trim();
/** Text for ILIKE to match literally: its own wildcards escaped. */
const escapeLike = (text: string) => text.replace(/[\\%_]/g, (c) => `\\${c}`);

export class SupabaseMemberRepository implements MemberRepository {
  constructor(private readonly db: Db) {}

  async identities({ status }: { status?: string } = {}): Promise<MemberIdentity[]> {
    const rows = await fetchAllRows<IdentityRow>((from, to) => {
      let query = this.db.from("members").select(IDENTITY_COLUMNS);
      if (status !== undefined) query = query.eq("status", status);
      return query.order("id").range(from, to);
    });
    return rows.map(toIdentity);
  }

  async list({ status, orderBy = "id" }: { status?: string; orderBy?: "id" | "name" } = {}): Promise<Member[]> {
    const rows = await fetchAllRows<MemberRow>((from, to) => {
      let query = this.db.from("members").select(MEMBER_COLUMNS);
      if (status !== undefined) query = query.eq("status", status);
      // `id` last so paging has a total order even when names repeat.
      return (orderBy === "name" ? query.order("name").order("id") : query.order("id")).range(from, to);
    });
    return rows.map(toMember);
  }

  async marketingConsent({ status }: { status?: string } = {}): Promise<MemberMarketingConsent[]> {
    const rows = await fetchAllRows<{ id: string; email: string; status: string; kajabi_subscribed: boolean | null; kajabi_subscribed_synced_at: string | null }>((from, to) => {
      let query = this.db.from("members").select("id, email, status, kajabi_subscribed, kajabi_subscribed_synced_at");
      if (status !== undefined) query = query.eq("status", status);
      return query.order("id").range(from, to);
    });
    return rows.map((r) => ({ id: r.id, email: r.email, status: r.status, subscribed: r.kajabi_subscribed, syncedAt: r.kajabi_subscribed_synced_at }));
  }

  async withKajabiTag(tag: string, statuses: string[]): Promise<TaggedMember[]> {
    type Row = { id: string; name: string; display_name: string | null; email: string; photo_url: string | null; instagram_url: string | null; status: string };
    const rows = await fetchAllRows<Row>(
      (from, to) =>
        this.db
          .from("members")
          .select("id, name, display_name, email, photo_url, instagram_url, status")
          .contains("kajabi_tags", [tag])
          .in("status", statuses)
          .order("name")
          .order("id")
          .range(from, to),
    );
    return rows.map((r) => ({ id: r.id, name: r.name, displayName: r.display_name, email: r.email, photoUrl: r.photo_url, instagramUrl: r.instagram_url, status: r.status }));
  }

  async tenureOf(statuses: string[]): Promise<TenureMember[]> {
    type Row = {
      id: string;
      name: string;
      display_name: string | null;
      email: string;
      first_joined_at: string | null;
      most_recent_joined_at: string | null;
      total_active_months: number;
      inactive_periods: unknown;
    };
    const rows = await fetchAllRows<Row>(
      (from, to) =>
        this.db
          .from("members")
          .select("id, name, display_name, email, first_joined_at, most_recent_joined_at, total_active_months, inactive_periods")
          .in("status", statuses)
          .order("id")
          .range(from, to),
    );
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      displayName: r.display_name,
      email: r.email,
      firstJoinedAt: r.first_joined_at,
      mostRecentJoinedAt: r.most_recent_joined_at,
      totalActiveMonths: r.total_active_months,
      inactivePeriods: Array.isArray(r.inactive_periods) ? (r.inactive_periods as TenureMember["inactivePeriods"]) : null,
    }));
  }

  async instagramUrls(): Promise<string[]> {
    const rows = await fetchAllRows<{ instagram_url: string | null }>((from, to) =>
      this.db.from("members").select("instagram_url").not("instagram_url", "is", null).order("id").range(from, to),
    );
    return rows.flatMap((r) => (r.instagram_url ? [r.instagram_url] : []));
  }

  async count(): Promise<number> {
    const { count, error } = await this.db.from("members").select("id", { count: "exact", head: true });
    if (error) throw new Error(error.message);
    return count ?? 0;
  }

  async byEmails(emails: string[]): Promise<Member[]> {
    const found: Member[] = [];
    for (const emailChunk of chunk(emails, ID_CHUNK_SIZE)) {
      const rows = await fetchAllRows<MemberRow>(
        (from, to) =>
          this.db.from("members").select(MEMBER_COLUMNS).in("email", emailChunk).order("id").range(from, to),
      );
      found.push(...rows.map(toMember));
    }
    return found;
  }

  async byStripeCustomerIds(stripeCustomerIds: string[]): Promise<Member[]> {
    const found: Member[] = [];
    for (const part of chunk(stripeCustomerIds, ID_CHUNK_SIZE)) {
      const rows = await fetchAllRows<MemberRow>((from, to) => this.db.from("members").select(MEMBER_COLUMNS).in("stripe_customer_id", part).order("id").range(from, to));
      found.push(...rows.map(toMember));
    }
    return found;
  }

  async profile(id: string): Promise<MemberProfile | null> {
    const { data, error } = await this.db.from("members").select(PROFILE_COLUMNS).eq("id", id).maybeSingle();
    if (error) throw new Error(error.message);
    return data ? toProfile(data) : null;
  }

  async adminView(id: string): Promise<AdminMember | null> {
    const { data, error } = await this.db
      .from("members")
      .select("id, name, display_name, email, status, kajabi_id, stripe_customer_id, first_joined_at, most_recent_joined_at, total_active_months")
      .eq("id", id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return null;
    return {
      id: data.id,
      name: data.name,
      displayName: data.display_name,
      email: data.email,
      status: data.status,
      kajabiId: data.kajabi_id,
      stripeCustomerId: data.stripe_customer_id,
      firstJoinedAt: data.first_joined_at,
      mostRecentJoinedAt: data.most_recent_joined_at,
      totalActiveMonths: data.total_active_months,
    };
  }

  async search({ words = [], emailEquals, emailContains, status, limit, offset = 0 }: MemberSearch): Promise<MemberSearchHit[]> {
    const aliasHits = new Map<string, Map<string, string>>();
    let query = this.db.from("members").select(MEMBER_COLUMNS);
    for (const word of words) {
      const clean = neutralize(word);
      if (!clean) continue;
      // A member's own active aliases (nicknames, pen names, the names Zoom and Slack know them by) count as their name.
      const { data: aliased, error: aliasError } = await this.db
        .from("member_name_aliases")
        .select("member_id, alias")
        .eq("active", true)
        .ilike("alias", `%${clean}%`)
        .limit(ALIAS_MATCH_LIMIT);
      if (aliasError) throw new Error(aliasError.message);
      aliasHits.set(word, new Map((aliased ?? []).map((a) => [a.member_id, a.alias])));
      const byAlias = [...aliasHits.get(word)!.keys()];
      const matches = [`name.ilike."%${clean}%"`, `display_name.ilike."%${clean}%"`, `email.ilike."%${clean}%"`];
      if (byAlias.length > 0) matches.push(`id.in.(${byAlias.join(",")})`);
      query = query.or(matches.join(","));
    }
    if (emailEquals !== undefined) query = query.ilike("email", escapeLike(emailEquals));
    if (emailContains !== undefined) query = query.ilike("email", `%${escapeLike(emailContains)}%`);
    if (status !== undefined) query = query.eq("status", status);
    query = query.order("name").order("id");
    if (limit !== undefined) query = query.range(offset, offset + limit - 1);
    const { data, error } = await query;
    if (error) throw new Error(error.message);
    return ((data ?? [])).map(toMember).map((m) => ({
      ...m,
      matchedAlias: explainByAlias(m, words, (word) => aliasHits.get(word)?.get(m.id)),
    }));
  }

  async lastKajabiProcessedAt(): Promise<string | null> {
    const { data, error } = await this.db
      .from("members")
      .select("updated_at")
      .not("kajabi_id", "is", null)
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data?.updated_at ?? null;
  }

  async countWithoutStripeCustomer(status: string): Promise<number> {
    const { count, error } = await this.db
      .from("members")
      .select("id", { count: "exact", head: true })
      .eq("status", status)
      .is("stripe_customer_id", null);
    if (error) throw new Error(error.message);
    return count ?? 0;
  }

  async byId(id: string): Promise<Member | null> {
    const { data, error } = await this.db.from("members").select(MEMBER_COLUMNS).eq("id", id).maybeSingle();
    if (error) throw new Error(error.message);
    return data ? toMember(data) : null;
  }

  async byIds(ids: string[]): Promise<Member[]> {
    const found: Member[] = [];
    for (const idChunk of chunk(ids, ID_CHUNK_SIZE)) {
      const rows = await fetchAllRows<MemberRow>(
        (from, to) =>
          this.db.from("members").select(MEMBER_COLUMNS).in("id", idChunk).order("id").range(from, to),
      );
      found.push(...rows.map(toMember));
    }
    return found;
  }

  async byUserId(userId: string): Promise<Member | null> {
    const { data, error } = await this.db.from("members").select(MEMBER_COLUMNS).eq("user_id", userId).maybeSingle();
    if (error) throw new Error(error.message);
    return data ? toMember(data) : null;
  }

  async byKajabiId(kajabiId: string): Promise<Member | null> {
    const { data, error } = await this.db.from("members").select(MEMBER_COLUMNS).eq("kajabi_id", kajabiId).order("id").limit(1);
    if (error) throw new Error(error.message);
    return data?.[0] ? toMember(data[0]) : null;
  }

  async byEmail(email: string): Promise<Member | null> {
    const { data, error } = await this.db.from("members").select(MEMBER_COLUMNS).eq("email", email).maybeSingle();
    if (error) throw new Error(error.message);
    return data ? toMember(data) : null;
  }

  async idsByUserId(userIds: string[]): Promise<Map<string, string>> {
    const ids = new Map<string, string>();
    for (const userChunk of chunk(userIds, ID_CHUNK_SIZE)) {
      const rows = await fetchAllRows<{ id: string; user_id: string | null }>(
        (from, to) =>
          this.db.from("members").select("id, user_id").in("user_id", userChunk).order("id").range(from, to),
      );
      for (const row of rows) if (row.user_id) ids.set(row.user_id, row.id);
    }
    return ids;
  }

  async userIdsByMemberId(memberIds: string[]): Promise<Map<string, string | null>> {
    const userIds = new Map<string, string | null>();
    for (const idChunk of chunk(memberIds, ID_CHUNK_SIZE)) {
      const rows = await fetchAllRows<{ id: string; user_id: string | null }>(
        (from, to) =>
          this.db.from("members").select("id, user_id").in("id", idChunk).order("id").range(from, to),
      );
      for (const row of rows) userIds.set(row.id, row.user_id);
    }
    return userIds;
  }

  async countsByStatus(): Promise<Map<string, number>> {
    const rows = await fetchAllRows<{ status: string }>(
      (from, to) => this.db.from("members").select("status").order("id").range(from, to),
    );
    const counts = new Map<string, number>();
    for (const row of rows) counts.set(row.status, (counts.get(row.status) ?? 0) + 1);
    return counts;
  }

  async countByStatus(status: string): Promise<number> {
    const { count, error } = await this.db.from("members").select("id", { count: "exact", head: true }).eq("status", status);
    if (error) throw new Error(error.message);
    return count ?? 0;
  }

  async create(member: NewMember): Promise<string> {
    const { data, error } = await this.db
      .from("members")
      .insert({ name: member.name, email: member.email, joined_at: member.joinedAt, status: member.status, source: member.source })
      .select("id")
      .single();
    if (error || !data) throw new Error(error?.message ?? "Couldn't create the member");
    return data.id;
  }

  private async write(id: string, patch: Update<"members">): Promise<boolean> {
    const { data, error } = await this.db.from("members").update(patch).eq("id", id).select("id");
    if (error) throw new Error(error.message);
    return (data ?? []).length > 0;
  }

  async delete(id: string): Promise<void> {
    const { error } = await this.db.from("members").delete().eq("id", id);
    if (error) throw new Error(error.message);
  }

  async deleteDerivedStats(id: string): Promise<void> {
    const [metrics, engagement] = await Promise.all([
      this.db.from("member_metrics").delete().eq("member_id", id),
      this.db.from("member_engagement").delete().eq("member_id", id),
    ]);
    const failed = metrics.error ?? engagement.error;
    if (failed) throw new Error(failed.message);
  }

  async ownedRowCounts(id: string): Promise<OwnedRowCount[]> {
    const { data, error } = await this.db.rpc("member_owned_row_counts", { p_member_id: id });
    if (error) throw new Error(error.message);
    return (data ?? []).map((r) => ({ table: r.table_name, column: r.column_name, count: Number(r.row_count) }));
  }

  setName(id: string, name: string, { selfService = false, displayName }: { selfService?: boolean; displayName?: string } = {}) {
    const patch: Update<"members"> = { name };
    if (selfService) patch.self_service_name_changed_at = new Date().toISOString();
    if (displayName !== undefined) patch.display_name = displayName;
    return this.write(id, patch);
  }

  setDisplayName(id: string, displayName: string | null) {
    return this.write(id, { display_name: displayName });
  }

  async clearDisplayNameIfEquals(id: string, name: string): Promise<void> {
    const { error } = await this.db.from("members").update({ display_name: null }).eq("id", id).eq("display_name", name);
    if (error) throw new Error(error.message);
  }

  setBirthday(id: string, month: number | null, day: number | null) {
    return this.write(id, { birthday_month: month, birthday_day: day });
  }

  async setEmail(id: string, email: string): Promise<EmailChange> {
    const { error } = await this.db.from("members").update({ email }).eq("id", id);
    if (error?.code === "23505") return { ok: false, reason: "taken" };
    if (error) throw new Error(error.message);
    return { ok: true };
  }

  async setStatus(id: string, status: string): Promise<void> {
    const { error } = await this.db.from("members").update({ status, updated_at: new Date().toISOString() }).eq("id", id);
    if (error) throw new Error(error.message);
  }

  async setStaffRole(id: string, role: string | null): Promise<void> {
    const { error } = await this.db.from("members").update({ staff_role: role, updated_at: new Date().toISOString() }).eq("id", id);
    if (error) throw new Error(error.message);
  }

  async linkAuthUser(memberId: string, userId: string, { onlyIfUnlinked = false }: { onlyIfUnlinked?: boolean } = {}): Promise<void> {
    let query = this.db.from("members").update({ user_id: userId }).eq("id", memberId);
    if (onlyIfUnlinked) query = query.is("user_id", null);
    const { error } = await query;
    if (error) throw new Error(error.message);
  }

  async linkAuthUserByEmail(email: string, userId: string): Promise<void> {
    const { error } = await this.db.from("members").update({ user_id: userId }).eq("email", email).is("user_id", null);
    if (error) throw new Error(error.message);
  }

  async unlinkAuthUser(userId: string): Promise<void> {
    const { error } = await this.db.from("members").update({ user_id: null }).eq("user_id", userId);
    if (error) throw new Error(error.message);
  }

  async withPhotos() {
    const rows = await fetchAllRows<{ id: string; photo_url: string | null }>((from, to) =>
      this.db.from("members").select("id, photo_url").not("photo_url", "is", null).order("id").range(from, to),
    );
    return rows.flatMap((r) => (r.photo_url ? [{ id: r.id, photoUrl: r.photo_url }] : []));
  }

  async setPhotoUrlIf(id: string, from: string, to: string) {
    const { data, error } = await this.db.from("members").update({ photo_url: to }).eq("id", id).eq("photo_url", from).select("id");
    if (error) throw new Error(error.message);
    return (data ?? []).length > 0;
  }

  async setPhotoUrl(id: string, to: string | null) {
    const { error } = await this.db.from("members").update({ photo_url: to }).eq("id", id);
    if (error) throw new Error(error.message);
  }

  async setExternalIds(id: string, ids: ExternalIds): Promise<void> {
    const patch: Update<"members"> = {};
    if (ids.kajabiId !== undefined) patch.kajabi_id = ids.kajabiId;
    if (ids.stripeCustomerId !== undefined) patch.stripe_customer_id = ids.stripeCustomerId;
    if (ids.userId !== undefined) patch.user_id = ids.userId;
    if (Object.keys(patch).length === 0) return;
    const { error } = await this.db.from("members").update(patch).eq("id", id);
    if (error) throw new Error(error.message);
  }
}

function fromSeed(seed: MemberSeed): Member {
  return {
    id: seed.id,
    name: seed.name,
    displayName: seed.displayName ?? null,
    email: seed.email ?? "",
    status: seed.status ?? "active",
    source: seed.source ?? "kajabi",
    userId: seed.userId ?? null,
    staffRole: seed.staffRole ?? null,
    kajabiId: seed.kajabiId ?? null,
    stripeCustomerId: seed.stripeCustomerId ?? null,
    photoUrl: seed.photoUrl ?? null,
    joinedAt: seed.joinedAt ?? "2026-01-01",
    firstJoinedAt: seed.firstJoinedAt ?? null,
    mostRecentJoinedAt: seed.mostRecentJoinedAt ?? null,
  };
}

/** In-memory twin over an `InMemoryDataset`. */
export class InMemoryMemberRepository implements MemberRepository {
  constructor(private readonly data: InMemoryDataset) {}

  private all(): Member[] {
    return this.data.members.map(fromSeed);
  }

  async identities({ status }: { status?: string } = {}) {
    return this.all()
      .filter((m) => status === undefined || m.status === status)
      .sort((a, b) => a.id.localeCompare(b.id))
      .map(({ id, name, displayName, email }) => ({ id, name, displayName, email }));
  }

  async list({ status, orderBy = "id" }: { status?: string; orderBy?: "id" | "name" } = {}) {
    return this.all()
      .filter((m) => status === undefined || m.status === status)
      .sort((a, b) => (orderBy === "name" ? a.name.localeCompare(b.name) : 0) || a.id.localeCompare(b.id));
  }

  async marketingConsent({ status }: { status?: string } = {}) {
    return this.data.members
      .filter((m) => status === undefined || (m.status ?? "active") === status)
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((m) => ({ id: m.id, email: m.email ?? "", status: m.status ?? "active", subscribed: m.kajabiSubscribed ?? null, syncedAt: m.kajabiSubscribedSyncedAt ?? null }));
  }

  async withKajabiTag(tag: string, statuses: string[]) {
    return this.data.members
      .filter((m) => (m.kajabiTags ?? []).includes(tag) && statuses.includes(m.status ?? "active"))
      .sort((a, b) => compareText(a.name, b.name) || compareText(a.id, b.id))
      .map((m) => ({ id: m.id, name: m.name, displayName: m.displayName ?? null, email: m.email ?? "", photoUrl: m.photoUrl ?? null, instagramUrl: m.instagramUrl ?? null, status: m.status ?? "active" }));
  }

  async tenureOf(statuses: string[]) {
    const seeds = new Map(this.data.members.map((m) => [m.id, m]));
    return this.all()
      .filter((m) => statuses.includes(m.status))
      .sort((a, b) => compareText(a.id, b.id))
      .map((m) => ({
        id: m.id,
        name: m.name,
        displayName: m.displayName,
        email: m.email,
        firstJoinedAt: m.firstJoinedAt,
        mostRecentJoinedAt: m.mostRecentJoinedAt,
        totalActiveMonths: seeds.get(m.id)?.totalActiveMonths ?? 0,
        inactivePeriods: seeds.get(m.id)?.inactivePeriods ?? null,
      }));
  }

  async instagramUrls() {
    return [...this.data.members]
      .sort((a, b) => a.id.localeCompare(b.id))
      .flatMap((m) => (m.instagramUrl ? [m.instagramUrl] : []));
  }

  async count() {
    return this.data.members.length;
  }

  async profile(id: string) {
    const m = this.data.members.find((x) => x.id === id);
    if (!m) return null;
    return {
      id: m.id,
      name: m.name,
      displayName: m.displayName ?? null,
      email: m.email ?? "",
      kajabiId: m.kajabiId ?? null,
      bio: m.bio ?? null,
      instagramUrl: m.instagramUrl ?? null,
      facebookUrl: m.facebookUrl ?? null,
      twitterUrl: m.twitterUrl ?? null,
      birthdayMonth: m.birthdayMonth ?? null,
      birthdayDay: m.birthdayDay ?? null,
      selfServiceNameChangedAt: m.selfServiceNameChangedAt ?? null,
    };
  }

  async adminView(id: string): Promise<AdminMember | null> {
    const m = this.all().find((x) => x.id === id);
    if (!m) return null;
    const seed = this.data.members.find((x) => x.id === id)!;
    return {
      id: m.id,
      name: m.name,
      displayName: m.displayName,
      email: m.email,
      status: m.status,
      kajabiId: m.kajabiId,
      stripeCustomerId: m.stripeCustomerId,
      firstJoinedAt: m.firstJoinedAt,
      mostRecentJoinedAt: m.mostRecentJoinedAt,
      totalActiveMonths: seed.totalActiveMonths ?? 0,
    };
  }

  async search({ words = [], emailEquals, emailContains, status, limit, offset = 0 }: MemberSearch) {
    const aliasesOf = (id: string) => this.data.nameAliases.filter((a) => a.member_id === id && a.active).map((a) => a.alias);
    const matches = (text: string, word: string) => text.toLowerCase().includes(neutralize(word).toLowerCase());
    const found = this.all()
      .filter((m) => words.every((w) => !neutralize(w) || matches(m.name, w) || matches(m.displayName ?? "", w) || matches(m.email, w) || aliasesOf(m.id).some((a) => matches(a, w))))
      .filter((m) => emailEquals === undefined || m.email.toLowerCase() === emailEquals.toLowerCase())
      .filter((m) => emailContains === undefined || m.email.toLowerCase().includes(emailContains.toLowerCase()))
      .filter((m) => status === undefined || m.status === status)
      .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    const page = limit === undefined ? found : found.slice(offset, offset + limit);
    return page.map((m) => ({
      ...m,
      matchedAlias: explainByAlias(m, words, (word) => aliasesOf(m.id).find((a) => matches(a, word))),
    }));
  }

  async lastKajabiProcessedAt() {
    const times = this.data.members.filter((m) => m.kajabiId).map((m) => m.updatedAt).filter((t): t is string => !!t);
    if (times.length === 0) return null;
    return times.reduce((latest, t) => (new Date(t) > new Date(latest) ? t : latest));
  }

  async countWithoutStripeCustomer(status: string) {
    return this.all().filter((m) => m.status === status && m.stripeCustomerId === null).length;
  }

  async byEmails(emails: string[]) {
    const wanted = new Set(emails);
    return this.all().filter((m) => wanted.has(m.email));
  }

  async byStripeCustomerIds(stripeCustomerIds: string[]) {
    const wanted = new Set(stripeCustomerIds);
    return this.all().filter((m) => m.stripeCustomerId !== null && wanted.has(m.stripeCustomerId));
  }

  async byId(id: string) {
    return this.all().find((m) => m.id === id) ?? null;
  }

  async byIds(ids: string[]) {
    const wanted = new Set(ids);
    return this.all().filter((m) => wanted.has(m.id));
  }

  async byUserId(userId: string) {
    return this.all().find((m) => m.userId === userId) ?? null;
  }

  async byKajabiId(kajabiId: string) {
    return this.all().find((m) => m.kajabiId === kajabiId) ?? null;
  }

  async byEmail(email: string) {
    return this.all().find((m) => m.email === email) ?? null;
  }

  async idsByUserId(userIds: string[]) {
    const wanted = new Set(userIds);
    const ids = new Map<string, string>();
    for (const m of this.all()) if (m.userId && wanted.has(m.userId)) ids.set(m.userId, m.id);
    return ids;
  }

  async userIdsByMemberId(memberIds: string[]) {
    const wanted = new Set(memberIds);
    return new Map(this.all().filter((m) => wanted.has(m.id)).map((m) => [m.id, m.userId] as const));
  }

  async countByStatus(status: string) {
    return this.all().filter((m) => m.status === status).length;
  }

  async countsByStatus() {
    const counts = new Map<string, number>();
    for (const m of this.all()) counts.set(m.status, (counts.get(m.status) ?? 0) + 1);
    return counts;
  }

  async create(member: NewMember) {
    const id = `mbr_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
    this.data.members.push({ id, name: member.name, email: member.email, joinedAt: member.joinedAt, status: member.status, source: member.source });
    return id;
  }

  private find(id: string) {
    return this.data.members.find((m) => m.id === id);
  }

  async delete(id: string) {
    this.data.members = this.data.members.filter((m) => m.id !== id);
  }

  async deleteDerivedStats(id: string) {
    this.data.memberMetrics = this.data.memberMetrics.filter((r) => r.member_id !== id);
    this.data.memberEngagement = this.data.memberEngagement.filter((r) => r.member_id !== id);
  }

  async ownedRowCounts(id: string): Promise<OwnedRowCount[]> {
    const counts: OwnedRowCount[] = [
      { table: "member_email_aliases", column: "member_id", count: this.data.emailAliases.filter((r) => r.memberId === id).length },
      { table: "member_name_aliases", column: "member_id", count: this.data.nameAliases.filter((r) => r.member_id === id).length },
    ];
    return counts.filter((c) => c.count > 0);
  }

  async setName(id: string, name: string, { selfService = false, displayName }: { selfService?: boolean; displayName?: string } = {}) {
    const m = this.find(id);
    if (!m) return false;
    m.name = name;
    if (displayName !== undefined) m.displayName = displayName;
    if (selfService) m.selfServiceNameChangedAt = new Date().toISOString();
    return true;
  }

  async setDisplayName(id: string, displayName: string | null) {
    const m = this.find(id);
    if (!m) return false;
    m.displayName = displayName;
    return true;
  }

  async clearDisplayNameIfEquals(id: string, name: string) {
    const m = this.find(id);
    if (m && m.displayName === name) m.displayName = null;
  }

  async setBirthday(id: string, month: number | null, day: number | null) {
    const m = this.find(id);
    if (!m) return false;
    m.birthdayMonth = month;
    m.birthdayDay = day;
    return true;
  }

  async setEmail(id: string, email: string): Promise<EmailChange> {
    if (this.data.members.some((m) => m.id !== id && m.email === email)) return { ok: false, reason: "taken" };
    const m = this.find(id);
    if (m) m.email = email;
    return { ok: true };
  }

  async setStatus(id: string, status: string) {
    const m = this.find(id);
    if (!m) return;
    m.status = status;
    m.updatedAt = new Date().toISOString();
  }

  async setStaffRole(id: string, role: string | null) {
    const m = this.find(id);
    if (!m) return;
    m.staffRole = role;
    m.updatedAt = new Date().toISOString();
  }

  async linkAuthUser(memberId: string, userId: string, { onlyIfUnlinked = false }: { onlyIfUnlinked?: boolean } = {}) {
    const m = this.find(memberId);
    if (m && (!onlyIfUnlinked || !m.userId)) m.userId = userId;
  }

  async linkAuthUserByEmail(email: string, userId: string) {
    for (const m of this.data.members) if (m.email === email && !m.userId) m.userId = userId;
  }

  async unlinkAuthUser(userId: string) {
    for (const m of this.data.members) if (m.userId === userId) m.userId = null;
  }

  async setExternalIds(id: string, ids: ExternalIds) {
    const m = this.find(id);
    if (!m) return;
    if (ids.kajabiId !== undefined) m.kajabiId = ids.kajabiId;
    if (ids.stripeCustomerId !== undefined) m.stripeCustomerId = ids.stripeCustomerId;
    if (ids.userId !== undefined) m.userId = ids.userId;
  }

  async withPhotos() {
    return [...this.data.members]
      .sort((a, b) => a.id.localeCompare(b.id))
      .flatMap((m) => (m.photoUrl ? [{ id: m.id, photoUrl: m.photoUrl }] : []));
  }

  async setPhotoUrlIf(id: string, from: string, to: string) {
    const m = this.find(id);
    if (!m || m.photoUrl !== from) return false;
    m.photoUrl = to;
    return true;
  }

  async setPhotoUrl(id: string, to: string | null) {
    const m = this.find(id);
    if (m) m.photoUrl = to;
  }
}
