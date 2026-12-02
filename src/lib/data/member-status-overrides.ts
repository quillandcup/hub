import { fetchAllRows } from "@/lib/supabase/paginate";
import { byKeyThenId } from "./query";
import { VISIBILITY_COLUMN, defaultProfileVisibilities, type WebItem } from "@/lib/profile-visibility";
import type { Visibility } from "@/lib/writing-visibility";
import type { Db, Insert, Row, Update } from "./db";
import type { InMemoryDataset } from "./in-memory";

/** A stretch of hiatus (`member_hiatus_history`). An open end date means it has not ended. */
export type HiatusRow = Row<"member_hiatus_history">;
export type NewHiatus = Insert<"member_hiatus_history">;
export type HiatusPatch = Update<"member_hiatus_history">;
/** What a membership timeline needs of a hiatus. */
export type HiatusWindow = Pick<HiatusRow, "id" | "start_date" | "end_date" | "reason" | "notes">;
/** A hiatus with its member, for scans over every member. */
export type HiatusOfMember = Pick<HiatusRow, "id" | "member_id" | "start_date" | "end_date">;

/** A legacy correction of when a member first joined (`member_join_date_overrides`). */
export type JoinDateOverrideRow = Row<"member_join_date_overrides">;
export type JoinDateOverride = Pick<JoinDateOverrideRow, "member_id" | "first_joined_at">;

/**
 * Profile fields a member edits in the Hub (`member_profile_overrides`), each with three states:
 * null (never set, follow Kajabi), "" (cleared) or a value.
 */
export type ProfileOverrideFields = Pick<Row<"member_profile_overrides">, "bio" | "instagram_url" | "facebook_url" | "twitter_url" | "photo_path">;
export type ProfileOverrideStoredRow = Row<"member_profile_overrides">;
export type ProfileOverrideRow = ProfileOverrideFields & Pick<ProfileOverrideStoredRow, "member_id">;

const HIATUS_WINDOW_COLUMNS = "id, start_date, end_date, reason, notes";
const PROFILE_COLUMNS = "member_id, bio, instagram_url, facebook_url, twitter_url, photo_path";


/** Ordered by a text key, then by id (see `byKeyThenId`). */
const byKey = <T extends { id: string }>(key: (row: T) => string, descending = false) => byKeyThenId(key, (row: T) => row.id, descending);

/**
 * What the Hub stores by hand about a member's status and profile: hiatus windows, legacy join-date
 * corrections and the profile fields the member edits (`member_hiatus_history`,
 * `member_join_date_overrides`, `member_profile_overrides`). Membership someone else paid for is
 * sponsored access (`src/lib/data/sponsored-access.ts`); the old status overrides are retired. Local data: these tables are the source of truth, not reprocessed;
 * the members processing reads them to derive `members.status` and the tenure fields. Every method
 * throws on a database error; scans are paginated.
 */
export interface MemberStatusRepository {
  // --- hiatus ---
  /** A member's hiatus windows, latest start first. */
  hiatusesOf(memberId: string): Promise<HiatusWindow[]>;
  /** One hiatus, or null when there is none. */
  hiatusById(id: string): Promise<HiatusRow | null>;
  /** Every member's hiatus windows, ordered by id. Paginated. */
  allHiatuses(): Promise<HiatusOfMember[]>;
  /** The members on hiatus on this day (YYYY-MM-DD): it began by then and has no end or ends on or after it. Paginated. */
  memberIdsOnHiatus(day: string): Promise<Set<string>>;
  createHiatus(hiatus: NewHiatus): Promise<HiatusRow>;
  /** Changes a hiatus and returns it. Throws when there is no such hiatus. */
  updateHiatus(id: string, patch: HiatusPatch): Promise<HiatusRow>;
  deleteHiatus(id: string): Promise<void>;

  /** Moves every hiatus of one member to another (a member merge). */
  reassignHiatuses(fromMemberId: string, toMemberId: string): Promise<void>;

  // --- join dates ---
  /** Every legacy join-date correction, ordered by member. Paginated. */
  joinDateOverrides(): Promise<JoinDateOverride[]>;

  // --- profile overrides ---
  /** What a member has set in the Hub, or null when they never saved anything. */
  profileOverrideOf(memberId: string): Promise<ProfileOverrideFields | null>;
  /** Every member's profile overrides, ordered by member. Paginated. */
  profileOverrides(): Promise<ProfileOverrideRow[]>;
  /** Saves the given fields (and who saved them), keeping the ones not given. Creates the member's row when there is none. */
  saveProfileOverride(memberId: string, fields: Partial<ProfileOverrideFields>, updatedBy: string | null): Promise<void>;

  /**
   * A member merge: the kept member keeps every value they have; each field they lack (null) is filled from the
   * duplicate, with that field's visibility. A kept member with no row gets the duplicate's fields and visibilities.
   * The photo is not moved: its file sits in the duplicate's own folder (the table's check ties `photo_path` to the
   * member), so it needs a storage copy first (docs/TODO.md, "Member merge drops most of a member's data").
   * The duplicate's row is left for the member delete to cascade. Must run before that delete.
   */
  moveProfileOverride(fromMemberId: string, toMemberId: string): Promise<void>;

  // --- who can see each profile item ---
  /** The level of each web item (bio, photo, Instagram, Facebook, X); community for any the member never changed. */
  profileVisibilitiesOf(memberId: string): Promise<Record<WebItem, Visibility>>;
  /** Sets one item's level (and who set it), keeping everything else on the row. Creates the member's row when there is none. */
  saveProfileVisibility(memberId: string, item: WebItem, level: Visibility, updatedBy: string | null): Promise<void>;
}

export class SupabaseMemberStatusRepository implements MemberStatusRepository {
  constructor(private readonly db: Db) {}

  async hiatusesOf(memberId: string) {
    const { data, error } = await this.db
      .from("member_hiatus_history")
      .select(HIATUS_WINDOW_COLUMNS)
      .eq("member_id", memberId)
      .order("start_date", { ascending: false })
      .order("id");
    if (error) throw new Error(error.message);
    return data ?? [];
  }

  async hiatusById(id: string) {
    const { data, error } = await this.db.from("member_hiatus_history").select("*").eq("id", id).maybeSingle();
    if (error) throw new Error(error.message);
    return data;
  }

  async allHiatuses() {
    return fetchAllRows<HiatusOfMember>(
      (from, to) => this.db.from("member_hiatus_history").select("id, member_id, start_date, end_date").order("id").range(from, to),
    );
  }

  async memberIdsOnHiatus(day: string) {
    const rows = await fetchAllRows<Pick<HiatusRow, "member_id">>(
      (from, to) =>
        this.db
          .from("member_hiatus_history")
          .select("member_id")
          .lte("start_date", day)
          .or(`end_date.is.null,end_date.gte.${day}`)
          .order("id")
          .range(from, to),
    );
    return new Set(rows.map((r) => r.member_id));
  }

  async createHiatus(hiatus: NewHiatus) {
    const { data, error } = await this.db.from("member_hiatus_history").insert(hiatus).select("*").single();
    if (error) throw new Error(error.message);
    return data;
  }

  async updateHiatus(id: string, patch: HiatusPatch) {
    const { data, error } = await this.db.from("member_hiatus_history").update(patch).eq("id", id).select("*").single();
    if (error) throw new Error(error.message);
    return data;
  }

  async deleteHiatus(id: string) {
    const { error } = await this.db.from("member_hiatus_history").delete().eq("id", id);
    if (error) throw new Error(error.message);
  }

  async reassignHiatuses(fromMemberId: string, toMemberId: string) {
    const { error } = await this.db.from("member_hiatus_history").update({ member_id: toMemberId }).eq("member_id", fromMemberId);
    if (error) throw new Error(error.message);
  }

  async joinDateOverrides() {
    return fetchAllRows<JoinDateOverride>(
      (from, to) => this.db.from("member_join_date_overrides").select("member_id, first_joined_at").order("member_id").range(from, to),
    );
  }

  async profileOverrideOf(memberId: string) {
    const { data, error } = await this.db
      .from("member_profile_overrides")
      .select("bio, instagram_url, facebook_url, twitter_url, photo_path")
      .eq("member_id", memberId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data;
  }

  async profileOverrides() {
    return fetchAllRows<ProfileOverrideRow>(
      (from, to) => this.db.from("member_profile_overrides").select(PROFILE_COLUMNS).order("member_id").range(from, to),
    );
  }

  async saveProfileOverride(memberId: string, fields: Partial<ProfileOverrideFields>, updatedBy: string | null) {
    const { error } = await this.db
      .from("member_profile_overrides")
      .upsert({ member_id: memberId, ...fields, updated_by: updatedBy }, { onConflict: "member_id" });
    if (error) throw new Error(error.message);
  }

  async profileVisibilitiesOf(memberId: string) {
    const { data, error } = await this.db
      .from("member_profile_overrides")
      .select("bio_visibility, photo_visibility, instagram_visibility, facebook_visibility, twitter_visibility")
      .eq("member_id", memberId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return {
      bio: (data?.bio_visibility ?? "community") as Visibility,
      photo: (data?.photo_visibility ?? "community") as Visibility,
      instagram: (data?.instagram_visibility ?? "community") as Visibility,
      facebook: (data?.facebook_visibility ?? "community") as Visibility,
      x: (data?.twitter_visibility ?? "community") as Visibility,
    };
  }

  async moveProfileOverride(fromMemberId: string, toMemberId: string) {
    const { data, error } = await this.db.from("member_profile_overrides").select("*").in("member_id", [fromMemberId, toMemberId]);
    if (error) throw new Error(error.message);
    const duplicate = data?.find((r) => r.member_id === fromMemberId);
    if (!duplicate) return;
    const kept = data?.find((r) => r.member_id === toMemberId);
    if (!kept) {
      const { error: insertError } = await this.db.from("member_profile_overrides").insert(profileRowWithoutPhoto(duplicate, toMemberId));
      if (insertError) throw new Error(insertError.message);
      return;
    }
    const fill = profileFillFrom(kept, duplicate);
    if (Object.keys(fill).length === 0) return;
    const { error: fillError } = await this.db.from("member_profile_overrides").update(fill).eq("member_id", toMemberId);
    if (fillError) throw new Error(fillError.message);
  }

  async saveProfileVisibility(memberId: string, item: WebItem, level: Visibility, updatedBy: string | null) {
    const column: Partial<Record<(typeof VISIBILITY_COLUMN)[WebItem], Visibility>> = { [VISIBILITY_COLUMN[item]]: level };
    const { error } = await this.db
      .from("member_profile_overrides")
      .upsert({ member_id: memberId, ...column, updated_by: updatedBy }, { onConflict: "member_id" });
    if (error) throw new Error(error.message);
  }
}

/** The fields a merge can move, each with the column that says who sees it; they move together. The photo is not one of them. */
const MOVABLE_FIELDS = [
  ["bio", "bio_visibility"],
  ["instagram_url", "instagram_visibility"],
  ["facebook_url", "facebook_visibility"],
  ["twitter_url", "twitter_visibility"],
] as const;

/** What a merge writes onto the kept member's row from the duplicate's: its null fields that the duplicate has, each with its visibility. */
function profileFillFrom(kept: ProfileOverrideStoredRow, duplicate: ProfileOverrideStoredRow): Partial<ProfileOverrideStoredRow> {
  const patch: Record<string, unknown> = {};
  for (const [field, visibility] of MOVABLE_FIELDS) {
    if (kept[field] === null && duplicate[field] !== null) {
      patch[field] = duplicate[field];
      patch[visibility] = duplicate[visibility];
    }
  }
  return patch as Partial<ProfileOverrideStoredRow>;
}

/** The duplicate's row as the kept member's when they have none: every field and level but the photo file. */
function profileRowWithoutPhoto(duplicate: ProfileOverrideStoredRow, memberId: string): ProfileOverrideStoredRow {
  return { ...duplicate, member_id: memberId, photo_path: null };
}

/** In-memory twin over an `InMemoryDataset`. */
export class InMemoryMemberStatusRepository implements MemberStatusRepository {
  constructor(private readonly data: InMemoryDataset) {}

  private now() {
    return new Date().toISOString();
  }

  private memberExists(id: string | null | undefined) {
    return id == null || this.data.members.some((m) => m.id === id);
  }

  async hiatusesOf(memberId: string) {
    return this.data.memberHiatuses
      .filter((h) => h.member_id === memberId)
      .sort(byKey((h) => h.start_date, true))
      .map(({ id, start_date, end_date, reason, notes }) => ({ id, start_date, end_date, reason, notes }));
  }

  async hiatusById(id: string) {
    const row = this.data.memberHiatuses.find((h) => h.id === id);
    return row ? { ...row } : null;
  }

  async allHiatuses() {
    return [...this.data.memberHiatuses].sort(byKey((h) => h.id)).map(({ id, member_id, start_date, end_date }) => ({ id, member_id, start_date, end_date }));
  }

  async memberIdsOnHiatus(day: string) {
    return new Set(this.data.memberHiatuses.filter((h) => h.start_date <= day && (h.end_date === null || h.end_date >= day)).map((h) => h.member_id));
  }

  async createHiatus(hiatus: NewHiatus) {
    if (!this.memberExists(hiatus.member_id)) throw new Error("violates foreign key constraint on member_id");
    const row: HiatusRow = { id: crypto.randomUUID(), created_at: this.now(), updated_at: this.now(), created_by: null, end_date: null, notes: null, reason: null, ...hiatus };
    this.data.memberHiatuses.push(row);
    return { ...row };
  }

  async updateHiatus(id: string, patch: HiatusPatch) {
    const row = this.data.memberHiatuses.find((h) => h.id === id);
    if (!row) throw new Error("JSON object requested, multiple (or no) rows returned");
    Object.assign(row, patch, { updated_at: this.now() });
    return { ...row };
  }

  async deleteHiatus(id: string) {
    this.data.memberHiatuses = this.data.memberHiatuses.filter((h) => h.id !== id);
  }

  async reassignHiatuses(fromMemberId: string, toMemberId: string) {
    for (const h of this.data.memberHiatuses) if (h.member_id === fromMemberId) h.member_id = toMemberId;
  }

  async joinDateOverrides() {
    return [...this.data.memberJoinDateOverrides].sort((a, b) => (a.member_id < b.member_id ? -1 : a.member_id > b.member_id ? 1 : 0)).map(({ member_id, first_joined_at }) => ({ member_id, first_joined_at }));
  }

  async profileOverrideOf(memberId: string) {
    const row = this.data.memberProfileOverrides.find((p) => p.member_id === memberId);
    return row ? { bio: row.bio, instagram_url: row.instagram_url, facebook_url: row.facebook_url, twitter_url: row.twitter_url, photo_path: row.photo_path } : null;
  }

  async profileOverrides() {
    return [...this.data.memberProfileOverrides]
      .sort((a, b) => (a.member_id < b.member_id ? -1 : a.member_id > b.member_id ? 1 : 0))
      .map(({ member_id, bio, instagram_url, facebook_url, twitter_url, photo_path }) => ({ member_id, bio, instagram_url, facebook_url, twitter_url, photo_path }));
  }

  async saveProfileOverride(memberId: string, fields: Partial<ProfileOverrideFields>, updatedBy: string | null) {
    if (!this.memberExists(memberId)) throw new Error("violates foreign key constraint on member_id");
    const existing = this.data.memberProfileOverrides.find((p) => p.member_id === memberId);
    if (existing) {
      Object.assign(existing, stripUndefined(fields), { updated_by: updatedBy, updated_at: this.now() });
      return;
    }
    this.data.memberProfileOverrides.push({
      member_id: memberId,
      bio: null,
      instagram_url: null,
      facebook_url: null,
      twitter_url: null,
      photo_path: null,
      bio_visibility: "community",
      photo_visibility: "community",
      instagram_visibility: "community",
      facebook_visibility: "community",
      twitter_visibility: "community",
      created_at: this.now(),
      updated_at: this.now(),
      ...stripUndefined(fields),
      updated_by: updatedBy,
    });
  }

  async profileVisibilitiesOf(memberId: string) {
    const row = this.data.memberProfileOverrides.find((p) => p.member_id === memberId);
    const { bio, photo, instagram, facebook, x } = defaultProfileVisibilities();
    return {
      bio: (row?.bio_visibility as Visibility | undefined) ?? bio,
      photo: (row?.photo_visibility as Visibility | undefined) ?? photo,
      instagram: (row?.instagram_visibility as Visibility | undefined) ?? instagram,
      facebook: (row?.facebook_visibility as Visibility | undefined) ?? facebook,
      x: (row?.twitter_visibility as Visibility | undefined) ?? x,
    };
  }

  async moveProfileOverride(fromMemberId: string, toMemberId: string) {
    const duplicate = this.data.memberProfileOverrides.find((p) => p.member_id === fromMemberId);
    if (!duplicate) return;
    const kept = this.data.memberProfileOverrides.find((p) => p.member_id === toMemberId);
    if (!kept) {
      this.data.memberProfileOverrides.push(profileRowWithoutPhoto(duplicate, toMemberId));
      return;
    }
    const fill = profileFillFrom(kept, duplicate);
    if (Object.keys(fill).length > 0) Object.assign(kept, fill, { updated_at: this.now() });
  }

  async saveProfileVisibility(memberId: string, item: WebItem, level: Visibility, updatedBy: string | null) {
    await this.saveProfileOverride(memberId, {}, updatedBy);
    const row = this.data.memberProfileOverrides.find((p) => p.member_id === memberId)!;
    row[VISIBILITY_COLUMN[item]] = level;
    row.updated_at = this.now();
  }
}

/** PostgREST leaves out a key whose value is undefined; so does the twin. */
function stripUndefined<T extends object>(value: T): Partial<T> {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as Partial<T>;
}
