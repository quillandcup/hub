import { randomInt } from "@/lib/random-int";
import { chunk, fetchAllRows } from "@/lib/supabase/paginate";
import { byKeyThenId, compareText, inChunks, must, upsertInChunks } from "./query";
import type { Db, Insert, Row, Update } from "./db";
import type { InMemoryDataset } from "./in-memory";
import { itemState, planFullTree, visibilityFromPublishing, type Visibility } from "@/lib/courses/visibility";

/** A course (`courses`): imported from Kajabi (`source = 'kajabi'`, a draft until published) or owned by the Hub (`source = 'hub'`). */
export type CourseRecord = Row<"courses">;
export type ModuleRecord = Row<"course_modules">;
/** A lesson without its text (`body_html` is large: `lessonBody` reads it for the one lesson that needs it). */
export type LessonRecord = Omit<Row<"course_lessons">, "body_html">;
export type LessonFileRecord = Row<"course_lesson_files">;
export type VideoRecord = Row<"videos">;

export type NewCourse = Insert<"courses">;
export type CoursePatch = Update<"courses">;
export type NewModule = Insert<"course_modules">;
export type NewLesson = Insert<"course_lessons">;
export type NewLessonFile = Insert<"course_lesson_files">;
export type NewVideo = Insert<"videos">;
export type VideoPatch = Update<"videos">;
/** A source media id that is the same recording as an existing video and shares its Mux asset (`video_aliases`). */
export type VideoAliasRecord = Row<"video_aliases">;
export type NewVideoAlias = Insert<"video_aliases">;
export type TextTrackRecord = Row<"video_text_tracks">;
export type NewTextTrack = Insert<"video_text_tracks">;

/** Which courses to read: a course's origin, whether it is a draft, and a set of ids. Omitted = no restriction. */
export type CourseFilter = { source?: string; isDraft?: boolean; ids?: string[] };
/** Which modules or lessons to read: hidden ones (Kajabi drafts) only when asked, and one origin only when given. */
export type StructureFilter = { includeHidden?: boolean; source?: string };
/** The four places a course shows a picture: its cover, its banner, a module's poster and a lesson's thumbnail. */
export type CourseImageKind = "course" | "hero" | "module" | "lesson";
/** The outline's two kinds of item. */
export type OutlineKind = "module" | "lesson";

/** What members have on a course (see {@link CourseRepository.memberDataOf}). */
export type MemberData = { access: number; grants: number; progress: number; comments: number; chatVideos: number };

/** A refused write, with the database's error code (23505 unique, 23503 foreign key, 42501 policy) for callers that tell the person why. */
export class CourseWriteError extends Error {
  constructor(
    message: string,
    readonly code?: string
  ) {
    super(message);
    this.name = "CourseWriteError";
  }
}
/** A failed request has an empty message; name that, so a log line says more than "CourseWriteError". */
const writeError = (error: { message: string; code?: string }) => new CourseWriteError(error.message || "request failed with no message", error.code);

const ID_CHUNK = 200;
const WRITE_CHUNK = 500;
const LESSON_COLUMNS =
  "id, course_id, module_id, title, position, state, publishing_option, excerpt, duration_seconds, video_id, thumbnail_url, thumbnail_asset_id, thumbnail_source, source, source_key, created_at, updated_at" as const;

/**
 * Courses, their modules and lessons, lesson downloads and the Mux videos (`courses`, `course_modules`,
 * `course_lessons`, `course_lesson_files`, `videos`). The curriculum is Silver: Kajabi-sourced rows are
 * upserted on their source key with orphans removed by `/api/process/courses`, Hub-sourced rows are
 * written by the course editor and never reprocessed; `videos` is Local. Reads paginate past 1000 rows in
 * a stable order (id), chunk id lists, and throw the database's message on an error. A lookup that finds
 * no row returns null: the caller picks the user-facing message. Which rows a caller may read or write is
 * the client's: a member's or admin's client runs under row-level security, the service role sees everything.
 */
export interface CourseRepository {
  // --- courses ---
  courseById(id: string): Promise<CourseRecord | null>;
  /** A course by its address; `isDraft` / `source` narrow it (a member's lookup passes `isDraft: false`). */
  courseBySlug(slug: string, filter?: { source?: string; isDraft?: boolean }): Promise<CourseRecord | null>;
  /**
   * The current address of the course an old address redirects to (a published or once-published Hub course that was renamed),
   * or null when the address isn't an old one. The database keeps these (a trigger on `courses`): there is no write here.
   */
  redirectedAddress(address: string): Promise<string | null>;
  /** The old addresses of a course that redirect to it, by address. */
  oldAddressesOf(courseId: string): Promise<string[]>;
  /** A course by where it came from (a Kajabi course by its Kajabi id), or null. */
  courseBySource(source: string, sourceKey: string): Promise<CourseRecord | null>;
  /** Courses matching the filter, by slug. Paginated; `ids` chunked. */
  courses(filter?: CourseFilter): Promise<CourseRecord[]>;
  /** Adds a course and returns it. Throws a {@link CourseWriteError} (23505 when the address is taken). */
  createCourse(course: NewCourse): Promise<CourseRecord>;
  /** Adds courses, in chunks. */
  createCourses(courses: NewCourse[]): Promise<void>;
  /** Changes a course and returns it, or null when no course matches (`only.source` narrows the match). Throws a {@link CourseWriteError} (23505 when the address is taken). */
  updateCourse(id: string, patch: CoursePatch, only?: { source?: string }): Promise<CourseRecord | null>;

  // --- modules and lessons ---
  /** The modules of these courses, by id. Hidden ones (Kajabi drafts) are left out unless `includeHidden`. */
  modulesOf(courseIds: string[], filter?: StructureFilter): Promise<ModuleRecord[]>;
  /** The lessons of these courses (no text), by id. Hidden ones are left out unless `includeHidden`. */
  lessonsOf(courseIds: string[], filter?: StructureFilter): Promise<LessonRecord[]>;
  lessonById(id: string): Promise<LessonRecord | null>;
  /** A lesson's text and video link, or null for an unknown id. */
  lessonBody(id: string): Promise<{ body_html: string | null; video_id: string | null } | null>;
  /** The lessons among these ids that are open (not "coming soon", not hidden). */
  openLessons(ids: string[]): Promise<LessonRecord[]>;
  /** Adds or updates modules on (source, source key), in chunks; a column the row leaves out keeps its value. Returns each source key's module id. */
  upsertModules(rows: NewModule[]): Promise<Map<string, string>>;
  /** Adds or updates lessons on (source, source key), in chunks; a column the row leaves out keeps its value. Returns each source key's lesson id. */
  upsertLessons(rows: NewLesson[]): Promise<Map<string, string>>;
  /** Removes modules (their submodules and lessons go with them), in chunks small enough for the URL. */
  deleteModules(ids: string[]): Promise<void>;
  /** Removes lessons (their downloads and members' progress go with them), in chunks. */
  deleteLessons(ids: string[]): Promise<void>;

  // --- the editor's outline writes (Hub-owned courses) ---
  /** The position after the last sibling: of a course's modules under `parentId` (null = top level) or of the lessons in a module (null = in no module). */
  nextPosition(kind: OutlineKind, courseId: string, parentId: string | null): Promise<number>;
  /** Adds a module and returns its id. Throws a {@link CourseWriteError}. */
  addModule(mod: NewModule): Promise<string>;
  /** Adds a lesson and returns its id. Throws a {@link CourseWriteError}. */
  addLesson(lesson: NewLesson): Promise<string>;
  /** Renames a Hub-owned module or lesson of the course. False when none matches. */
  renameItem(kind: OutlineKind, target: { id: string; courseId: string }, title: string): Promise<boolean>;
  /**
   * Sets the text of a Hub-owned lesson of the course (already sanitized; null clears it) and its one-line teaser.
   * False when none matches. Throws a {@link CourseWriteError}.
   */
  setLessonText(target: { id: string; courseId: string }, text: { body_html: string | null; excerpt: string | null }): Promise<boolean>;
  /**
   * Sets the thumbnail of a Hub-owned lesson of the course to a library image (null: none), and forgets the link it was
   * copied from, so a cleared thumbnail doesn't fall back to a Kajabi picture. False when none matches. Throws a {@link CourseWriteError}.
   */
  setLessonThumbnail(target: { id: string; courseId: string }, assetId: string | null): Promise<boolean>;
  /** The lessons of a module and its submodules, or the one lesson. */
  lessonIdsUnder(kind: OutlineKind, id: string): Promise<string[]>;
  /** Deletes a Hub-owned module or lesson of the course. False when none matches. */
  deleteItem(kind: OutlineKind, target: { id: string; courseId: string }): Promise<boolean>;
  /** A draft copy of the module (with its submodules and lessons) or lesson, at the end of its siblings; returns the copy's id. Throws a {@link CourseWriteError} (`not_found`). */
  duplicateItem(kind: OutlineKind, id: string): Promise<string>;
  /** Puts the children of one parent in this order, all or nothing. The list must be exactly the current children. Throws a {@link CourseWriteError} (`stale_order`, `not_editable`). */
  reorderChildren(order: { courseId: string; kind: OutlineKind; parentId: string | null; ids: string[] }): Promise<void>;
  /**
   * Moves a Hub-owned lesson to the end of another module of its course (null: out of every module) and works the states out
   * again. Throws a {@link CourseWriteError} (`not_found`, `not_editable`, `module_not_found` for a module of another course or none).
   */
  moveLesson(lessonId: string, moduleId: string | null): Promise<void>;
  /**
   * Sets a Hub-owned module's or lesson's own setting (draft, published or locked); its state, and that of what is
   * under it, follow. Throws a {@link CourseWriteError} (`unsupported_status`, `not_found`, `not_editable`).
   */
  setItemStatus(kind: OutlineKind, id: string, option: string): Promise<void>;

  // --- images ---
  /** The library image a course, banner, module or lesson shows, and the item's state (modules and lessons), or null when the item is missing. */
  imageOf(kind: CourseImageKind, id: string): Promise<{ assetId: string | null; state: string | null } | null>;
  /** Records the library image (and the link it was copied from) an item shows; null clears both. */
  setImage(kind: CourseImageKind, id: string, image: { asset: string | null; source: string | null }): Promise<void>;

  // --- downloads and videos ---
  /** A lesson's downloads in order. */
  lessonFiles(lessonId: string): Promise<LessonFileRecord[]>;
  /** The downloads of these lessons, by id. Paginated. */
  filesOfLessons(lessonIds: string[]): Promise<LessonFileRecord[]>;
  /** One download of a lesson, or null. */
  lessonFile(lessonId: string, fileId: string): Promise<LessonFileRecord | null>;
  /** Adds a download or updates the one with the same source key. */
  saveLessonFile(file: NewLessonFile): Promise<void>;
  deleteLessonFile(id: string): Promise<void>;
  /**
   * Whether a stored object is also the download of another row. A duplicated lesson's downloads point at the same stored object as
   * the original's (no second copy in storage), so whoever deletes an object checks this first and keeps it while another row uses it.
   */
  storagePathShared(storagePath: string, exceptFileId: string): Promise<boolean>;
  /** The videos with these ids, by id, in chunks. */
  videosByIds(ids: string[]): Promise<VideoRecord[]>;
  /** The videos of one kind (`kajabi`, `upload`) with these source keys, in chunks. */
  videosBySourceKeys(kind: string, keys: string[]): Promise<VideoRecord[]>;
  /** The videos of kind `kajabi` that have a Mux asset and have not errored: what a new upload could be a copy of. */
  kajabiVideosInMux(): Promise<VideoRecord[]>;
  /** The aliases (media ids without a video of their own) of one kind with these source keys, in chunks. */
  videoAliasesBySourceKeys(kind: string, keys: string[]): Promise<VideoAliasRecord[]>;
  /** Records that a media id shares a video; a media id that already has an alias keeps it, so a repeat changes nothing. */
  createVideoAlias(alias: NewVideoAlias): Promise<void>;
  /** Adds a video and returns its id. */
  createVideo(video: NewVideo): Promise<string>;
  updateVideo(id: string, patch: VideoPatch): Promise<void>;
  /** The videos still "preparing" that have a Mux asset, by id. */
  preparingVideos(): Promise<{ id: string; mux_asset_id: string }[]>;
  /** Updates the video of a Mux asset and returns how many rows that was (0 = no video has that asset yet). */
  updateVideosByAsset(assetId: string, patch: VideoPatch): Promise<number>;
  /** A video's caption, subtitle and transcript tracks, oldest first. */
  textTracksOf(videoId: string): Promise<TextTrackRecord[]>;
  /** One of a video's tracks, or null. */
  textTrack(videoId: string, trackId: string): Promise<TextTrackRecord | null>;
  /** Adds a track and returns its id. */
  addTextTrack(track: NewTextTrack): Promise<string>;
  /** Updates a track (the Mux track id once it is attached, for one). */
  updateTextTrack(id: string, patch: Update<"video_text_tracks">): Promise<void>;
  deleteTextTrack(id: string): Promise<void>;
  /**
   * Points a Hub-owned lesson of the course at a video (null takes it off) and clears the lesson's length, which
   * {@link syncLessonDurations} fills in once the video has one. False when no such lesson matches.
   */
  setLessonVideo(target: { id: string; courseId: string }, videoId: string | null): Promise<boolean>;
  /**
   * Turns a course imported from Kajabi into a Hub-owned one, with its modules and lessons (one way): the Kajabi import skips it
   * from then on. Throws a {@link CourseWriteError} (`not_found`, `not_editable` for a course that is already the Hub's, `too_deep`
   * for modules nested deeper than the editor does).
   */
  takeOverCourse(courseId: string): Promise<void>;
  /**
   * Copies a course (imported or Hub-owned) into a new Hub-owned course and returns its id: a draft (hidden from members) with no
   * Kajabi key and no program, a free address ("<slug>-copy", "-copy-2"...) and the title "<title> (copy)"; every module (submodules
   * too) and lesson (also those in no module) is a draft copy in the same order, sharing the same videos and images. Members'
   * progress, access and grants, the downloads and the Kajabi link are not copied. Throws a {@link CourseWriteError} (`not_found`,
   * `too_deep` for modules nested deeper than the editor does, `not_editable` for a caller who may not).
   */
  duplicateCourse(courseId: string): Promise<string>;
  /**
   * What members have on a course, counted for the delete check: `access` and `grants` are the rows that give someone access (due access
   * too), `progress`, `comments` and `chatVideos` what was left on its lessons (lesson progress, lesson comments, chat messages that share
   * a lesson's video). Zero for an unknown course.
   */
  memberDataOf(courseId: string): Promise<MemberData>;
  /**
   * Deletes a Hub-owned draft course that nobody has access to, with its modules, lessons and download rows (the stored files and the
   * shared videos and images stay) and whatever was left on its lessons (progress, comments, the video link of a chat message, which
   * itself stays), completely or not at all. Throws a {@link CourseWriteError} (`not_found`, `not_deletable` for a course imported from
   * Kajabi, `published`, `has_members` when anyone has or is due access, `not_editable` for a caller who may not).
   */
  deleteCourse(courseId: string): Promise<void>;
  /** Copies the length of the video of this Mux asset onto the Hub-owned lessons that use it (whole seconds). */
  syncLessonDurations(assetId: string): Promise<void>;
  /**
   * The courses a member bought, oldest first: their access rows that come from a purchase (`origin = 'purchase'`), never one granted
   * by staff or held through an offer, with the course title and when the access began. A member in a course twice has one row.
   */
  purchasedBy(memberId: string): Promise<{ courseId: string; title: string; startsAt: string }[]>;
}

const IMAGE_COLUMNS = {
  course: { asset: "thumbnail_asset_id", source: "thumbnail_source" },
  hero: { asset: "hero_asset_id", source: "hero_source" },
  module: { asset: "poster_asset_id", source: "poster_source" },
  lesson: { asset: "thumbnail_asset_id", source: "thumbnail_source" },
} as const;

export class SupabaseCourseRepository implements CourseRepository {
  constructor(private readonly db: Db) {}

  async courseById(id: string) {
    return must(await this.db.from("courses").select("*").eq("id", id).maybeSingle());
  }

  async courseBySlug(slug: string, filter: { source?: string; isDraft?: boolean } = {}) {
    let query = this.db.from("courses").select("*").eq("slug", slug);
    if (filter.source !== undefined) query = query.eq("source", filter.source);
    if (filter.isDraft !== undefined) query = query.eq("is_draft", filter.isDraft);
    return must(await query.maybeSingle());
  }

  async redirectedAddress(address: string) {
    const row = must(await this.db.from("course_address_redirects").select("course:courses(slug)").eq("address", address).maybeSingle());
    return (row?.course as { slug: string } | null)?.slug ?? null;
  }

  async oldAddressesOf(courseId: string) {
    const { data, error } = await this.db.from("course_address_redirects").select("address").eq("course_id", courseId).order("address");
    if (error) throw new Error(error.message);
    return (data ?? []).map((r) => r.address);
  }

  async courseBySource(source: string, sourceKey: string) {
    return must(await this.db.from("courses").select("*").eq("source", source).eq("source_key", sourceKey).maybeSingle());
  }

  async courses(filter: CourseFilter = {}) {
    const read = (ids?: string[]) =>
      fetchAllRows<CourseRecord>((from, to) => {
        let query = this.db.from("courses").select("*");
        if (filter.source !== undefined) query = query.eq("source", filter.source);
        if (filter.isDraft !== undefined) query = query.eq("is_draft", filter.isDraft);
        if (ids) query = query.in("id", ids);
        return query.order("slug").order("id").range(from, to);
      });
    if (!filter.ids) return read();
    const rows = await inChunks(filter.ids, ID_CHUNK, (part) => read(part));
    return rows.sort(byKeyThenId((c) => c.slug, (c) => c.id));
  }

  async createCourse(course: NewCourse) {
    const { data, error } = await this.db.from("courses").insert(course).select("*").single();
    if (error) throw writeError(error);
    return data;
  }

  async createCourses(courses: NewCourse[]) {
    for (const part of chunk(courses, WRITE_CHUNK)) {
      const { error } = await this.db.from("courses").insert(part);
      if (error) throw writeError(error);
    }
  }

  async updateCourse(id: string, patch: CoursePatch, only: { source?: string } = {}) {
    let query = this.db.from("courses").update(patch).eq("id", id);
    if (only.source !== undefined) query = query.eq("source", only.source);
    const { data, error } = await query.select("*");
    if (error) throw writeError(error);
    return data?.[0] ?? null;
  }

  async modulesOf(courseIds: string[], filter: StructureFilter = {}) {
    const rows = await inChunks(courseIds, ID_CHUNK, (part) =>
      fetchAllRows<ModuleRecord>((from, to) => {
        let query = this.db.from("course_modules").select("*").in("course_id", part);
        if (!filter.includeHidden) query = query.neq("state", "hidden");
        if (filter.source !== undefined) query = query.eq("source", filter.source);
        return query.order("id").range(from, to);
      })
    );
    return rows.sort((a, b) => compareText(a.id, b.id));
  }

  async lessonsOf(courseIds: string[], filter: StructureFilter = {}) {
    const rows = await inChunks(courseIds, ID_CHUNK, (part) =>
      fetchAllRows<LessonRecord>((from, to) => {
        let query = this.db.from("course_lessons").select(LESSON_COLUMNS).in("course_id", part);
        if (!filter.includeHidden) query = query.neq("state", "hidden");
        if (filter.source !== undefined) query = query.eq("source", filter.source);
        return query.order("id").range(from, to);
      })
    );
    return rows.sort((a, b) => compareText(a.id, b.id));
  }

  async lessonById(id: string) {
    return must(await this.db.from("course_lessons").select(LESSON_COLUMNS).eq("id", id).maybeSingle()) as LessonRecord | null;
  }

  async lessonBody(id: string) {
    return must(await this.db.from("course_lessons").select("body_html, video_id").eq("id", id).maybeSingle());
  }

  async openLessons(ids: string[]) {
    const rows = await inChunks(ids, ID_CHUNK, async (part) =>
      (must(await this.db.from("course_lessons").select(LESSON_COLUMNS).eq("state", "open").in("id", part)) ?? []) as LessonRecord[]
    );
    return rows.sort((a, b) => compareText(a.id, b.id));
  }

  async upsertModules(rows: NewModule[]) {
    const ids = new Map<string, string>();
    for (const part of chunk(rows, WRITE_CHUNK)) {
      const { data, error } = await this.db.from("course_modules").upsert(part, { onConflict: "source,source_key" }).select("id, source_key");
      if (error) throw new Error(error.message);
      for (const r of data ?? []) if (r.source_key) ids.set(r.source_key, r.id);
    }
    return ids;
  }

  async upsertLessons(rows: NewLesson[]) {
    const ids = new Map<string, string>();
    for (const part of chunk(rows, WRITE_CHUNK)) {
      const { data, error } = await this.db.from("course_lessons").upsert(part, { onConflict: "source,source_key" }).select("id, source_key");
      if (error) throw new Error(error.message);
      for (const r of data ?? []) if (r.source_key) ids.set(r.source_key, r.id);
    }
    return ids;
  }

  async deleteModules(ids: string[]) {
    for (const part of chunk(ids, ID_CHUNK)) {
      const { error } = await this.db.from("course_modules").delete().in("id", part);
      if (error) throw new Error(error.message);
    }
  }

  async deleteLessons(ids: string[]) {
    for (const part of chunk(ids, ID_CHUNK)) {
      const { error } = await this.db.from("course_lessons").delete().in("id", part);
      if (error) throw new Error(error.message);
    }
  }

  async nextPosition(kind: OutlineKind, courseId: string, parentId: string | null) {
    if (kind === "module") {
      const query = this.db.from("course_modules").select("position").eq("course_id", courseId);
      const rows = must(await (parentId ? query.eq("parent_id", parentId) : query.is("parent_id", null)).order("position", { ascending: false }).limit(1));
      return (rows?.[0]?.position ?? 0) + 1;
    }
    const query = this.db.from("course_lessons").select("position").eq("course_id", courseId);
    const rows = must(await (parentId ? query.eq("module_id", parentId) : query.is("module_id", null)).order("position", { ascending: false }).limit(1));
    return (rows?.[0]?.position ?? 0) + 1;
  }

  async addModule(mod: NewModule) {
    const { data, error } = await this.db.from("course_modules").insert(mod).select("id").single();
    if (error) throw writeError(error);
    return data.id;
  }

  async addLesson(lesson: NewLesson) {
    const { data, error } = await this.db.from("course_lessons").insert(lesson).select("id").single();
    if (error) throw writeError(error);
    return data.id;
  }

  async renameItem(kind: OutlineKind, target: { id: string; courseId: string }, title: string) {
    const table = kind === "module" ? "course_modules" : "course_lessons";
    const { data, error } = await this.db.from(table).update({ title }).eq("id", target.id).eq("course_id", target.courseId).eq("source", "hub").select("id");
    if (error) throw writeError(error);
    return (data ?? []).length > 0;
  }

  async setLessonText(target: { id: string; courseId: string }, text: { body_html: string | null; excerpt: string | null }) {
    const { data, error } = await this.db.from("course_lessons").update(text).eq("id", target.id).eq("course_id", target.courseId).eq("source", "hub").select("id");
    if (error) throw writeError(error);
    return (data ?? []).length > 0;
  }

  async setLessonThumbnail(target: { id: string; courseId: string }, assetId: string | null) {
    const { data, error } = await this.db
      .from("course_lessons")
      .update({ thumbnail_asset_id: assetId, thumbnail_source: null, thumbnail_url: null })
      .eq("id", target.id)
      .eq("course_id", target.courseId)
      .eq("source", "hub")
      .select("id");
    if (error) throw writeError(error);
    return (data ?? []).length > 0;
  }

  async lessonIdsUnder(kind: OutlineKind, id: string) {
    if (kind === "lesson") return [id];
    const children = must(await this.db.from("course_modules").select("id").eq("parent_id", id)) ?? [];
    const moduleIds = [id, ...children.map((c) => c.id)];
    const lessons = must(await this.db.from("course_lessons").select("id").in("module_id", moduleIds)) ?? [];
    return lessons.map((l) => l.id);
  }

  async deleteItem(kind: OutlineKind, target: { id: string; courseId: string }) {
    const table = kind === "module" ? "course_modules" : "course_lessons";
    const { data, error } = await this.db.from(table).delete().eq("id", target.id).eq("course_id", target.courseId).eq("source", "hub").select("id");
    if (error) throw writeError(error);
    return (data ?? []).length > 0;
  }

  async duplicateItem(kind: OutlineKind, id: string) {
    const { data, error } = kind === "module" ? await this.db.rpc("duplicate_course_module", { p_module_id: id }) : await this.db.rpc("duplicate_course_lesson", { p_lesson_id: id });
    if (error) throw writeError(error);
    return data as string;
  }

  async moveLesson(lessonId: string, moduleId: string | null) {
    const { error } = await this.db.rpc("move_course_lesson", { p_lesson_id: lessonId, p_module_id: moduleId as string });
    if (error) throw writeError(error);
  }

  async reorderChildren(order: { courseId: string; kind: OutlineKind; parentId: string | null; ids: string[] }) {
    const { error } = await this.db.rpc("reorder_course_children", { p_course_id: order.courseId, p_kind: order.kind, p_parent_id: order.parentId as string, p_ids: order.ids });
    if (error) throw writeError(error);
  }

  async setItemStatus(kind: OutlineKind, id: string, option: string) {
    const { error } = await this.db.rpc("set_course_item_status", { p_kind: kind, p_id: id, p_option: option });
    if (error) throw writeError(error);
  }

  async imageOf(kind: CourseImageKind, id: string) {
    const columns = IMAGE_COLUMNS[kind];
    if (kind === "course" || kind === "hero") {
      const course = await this.courseById(id);
      return course ? { assetId: course[columns.asset as "thumbnail_asset_id" | "hero_asset_id"], state: null } : null;
    }
    if (kind === "module") {
      const mod = must(await this.db.from("course_modules").select("poster_asset_id, state").eq("id", id).maybeSingle());
      return mod ? { assetId: mod.poster_asset_id, state: mod.state } : null;
    }
    const lesson = await this.lessonById(id);
    return lesson ? { assetId: lesson.thumbnail_asset_id, state: lesson.state } : null;
  }

  async setImage(kind: CourseImageKind, id: string, image: { asset: string | null; source: string | null }) {
    const columns = IMAGE_COLUMNS[kind];
    const table = kind === "course" || kind === "hero" ? "courses" : kind === "module" ? "course_modules" : "course_lessons";
    // Computed column names, over three tables' Update types: the payload can't be checked.
    const { error } = await this.db.from(table).update({ [columns.asset]: image.asset, [columns.source]: image.source } as never).eq("id", id);
    if (error) throw new Error(error.message);
  }

  async lessonFiles(lessonId: string) {
    return must(await this.db.from("course_lesson_files").select("*").eq("lesson_id", lessonId).order("position").order("id")) ?? [];
  }

  async filesOfLessons(lessonIds: string[]) {
    const rows = await inChunks(lessonIds, ID_CHUNK, (part) =>
      fetchAllRows<LessonFileRecord>(
        (from, to) => this.db.from("course_lesson_files").select("*").in("lesson_id", part).order("id").range(from, to)
      )
    );
    return rows.sort((a, b) => compareText(a.id, b.id));
  }

  async lessonFile(lessonId: string, fileId: string) {
    return must(await this.db.from("course_lesson_files").select("*").eq("id", fileId).eq("lesson_id", lessonId).maybeSingle());
  }

  async saveLessonFile(file: NewLessonFile) {
    await upsertInChunks(this.db.from("course_lesson_files"), [file], "source_key");
  }

  async storagePathShared(storagePath: string, exceptFileId: string) {
    const { data, error } = await this.db.from("course_lesson_files").select("id").eq("storage_path", storagePath).neq("id", exceptFileId).limit(1);
    if (error) throw new Error(error.message);
    return (data ?? []).length > 0;
  }

  async deleteLessonFile(id: string) {
    const { error } = await this.db.from("course_lesson_files").delete().eq("id", id);
    if (error) throw new Error(error.message);
  }

  async videosByIds(ids: string[]) {
    const rows = await inChunks(ids, ID_CHUNK, async (part) => must(await this.db.from("videos").select("*").in("id", part)) ?? []);
    return rows.sort((a, b) => compareText(a.id, b.id));
  }

  async videosBySourceKeys(kind: string, keys: string[]) {
    const rows = await inChunks(keys, ID_CHUNK, async (part) => must(await this.db.from("videos").select("*").eq("source_kind", kind).in("source_key", part)) ?? []);
    return rows.sort((a, b) => compareText(a.id, b.id));
  }

  async kajabiVideosInMux() {
    return fetchAllRows<VideoRecord>((from, to) =>
      this.db.from("videos").select("*").eq("source_kind", "kajabi").not("mux_asset_id", "is", null).neq("status", "errored").order("id").range(from, to)
    );
  }

  async videoAliasesBySourceKeys(kind: string, keys: string[]) {
    const rows = await inChunks(keys, ID_CHUNK, async (part) => must(await this.db.from("video_aliases").select("*").eq("source_kind", kind).in("source_key", part)) ?? []);
    return rows.sort((a, b) => compareText(a.id, b.id));
  }

  async createVideoAlias(alias: NewVideoAlias) {
    const { error } = await this.db.from("video_aliases").upsert(alias, { onConflict: "source_kind,source_key", ignoreDuplicates: true });
    if (error) throw new Error(error.message);
  }

  async createVideo(video: NewVideo) {
    const { data, error } = await this.db.from("videos").insert(video).select("id").single();
    if (error) throw new Error(error.message);
    return data.id;
  }

  async updateVideo(id: string, patch: VideoPatch) {
    const { error } = await this.db.from("videos").update(patch).eq("id", id);
    if (error) throw new Error(error.message);
  }

  async preparingVideos() {
    const rows = must(await this.db.from("videos").select("id, mux_asset_id").eq("status", "preparing").not("mux_asset_id", "is", null).order("id")) ?? [];
    return rows.flatMap((r) => (r.mux_asset_id ? [{ id: r.id, mux_asset_id: r.mux_asset_id }] : []));
  }

  async updateVideosByAsset(assetId: string, patch: VideoPatch) {
    const { data, error } = await this.db.from("videos").update(patch).eq("mux_asset_id", assetId).select("id");
    if (error) throw new Error(error.message);
    return (data ?? []).length;
  }

  async textTracksOf(videoId: string) {
    return must(await this.db.from("video_text_tracks").select("*").eq("video_id", videoId).order("created_at").order("id")) ?? [];
  }

  async textTrack(videoId: string, trackId: string) {
    return must(await this.db.from("video_text_tracks").select("*").eq("video_id", videoId).eq("id", trackId).maybeSingle());
  }

  async addTextTrack(track: NewTextTrack) {
    const { data, error } = await this.db.from("video_text_tracks").insert(track).select("id").single();
    if (error) throw writeError(error);
    return data.id;
  }

  async updateTextTrack(id: string, patch: Update<"video_text_tracks">) {
    const { error } = await this.db.from("video_text_tracks").update(patch).eq("id", id);
    if (error) throw writeError(error);
  }

  async deleteTextTrack(id: string) {
    const { error } = await this.db.from("video_text_tracks").delete().eq("id", id);
    if (error) throw writeError(error);
  }

  async setLessonVideo(target: { id: string; courseId: string }, videoId: string | null) {
    const { data, error } = await this.db
      .from("course_lessons")
      .update({ video_id: videoId, duration_seconds: null })
      .eq("id", target.id)
      .eq("course_id", target.courseId)
      .eq("source", "hub")
      .select("id");
    if (error) throw writeError(error);
    return (data ?? []).length > 0;
  }

  async takeOverCourse(courseId: string) {
    const { error } = await this.db.rpc("take_over_kajabi_course", { p_course_id: courseId });
    if (error) throw writeError(error);
  }

  async duplicateCourse(courseId: string) {
    const { data, error } = await this.db.rpc("duplicate_course", { p_course_id: courseId });
    if (error) throw writeError(error);
    return data;
  }

  async memberDataOf(courseId: string) {
    // A failed request (no database code: the HTTP call itself failed or came back empty) gets one immediate retry; a SQL error has a code and is thrown at once.
    const count = async (run: () => PromiseLike<{ count: number | null; error: { message: string; code?: string } | null }>) => {
      let { count: n, error } = await run();
      if (error && !error.code) ({ count: n, error } = await run());
      if (error) throw writeError(error);
      return n ?? 0;
    };
    const head = { count: "exact", head: true } as const;
    const [access, grants, progress, comments, chatLinks] = await Promise.all([
      count(() => this.db.from("course_access").select("member_id", head).eq("course_id", courseId)),
      count(() => this.db.from("course_access_grants").select("member_id", head).eq("course_id", courseId)),
      count(() => this.db.from("lesson_progress").select("lesson_id, course_lessons!inner(course_id)", head).eq("course_lessons.course_id", courseId)),
      count(() => this.db.from("lesson_comments").select("id, course_lessons!inner(course_id)", head).eq("course_lessons.course_id", courseId)),
      count(() => this.db.from("chat_message_videos").select("lesson_id, course_lessons!inner(course_id)", head).eq("course_lessons.course_id", courseId)),
    ]);
    return { access, grants, progress, comments, chatVideos: chatLinks };
  }

  async deleteCourse(courseId: string) {
    const { error } = await this.db.rpc("delete_course", { p_course_id: courseId });
    if (error) throw writeError(error);
  }

  async syncLessonDurations(assetId: string) {
    const video = must(await this.db.from("videos").select("id, duration_seconds").eq("mux_asset_id", assetId).maybeSingle());
    if (!video || video.duration_seconds === null) return;
    const { error } = await this.db.from("course_lessons").update({ duration_seconds: Math.round(video.duration_seconds) }).eq("video_id", video.id).eq("source", "hub");
    if (error) throw writeError(error);
  }

  async purchasedBy(memberId: string) {
    const rows = must(await this.db.from("course_access").select("course_id, starts_at, course:courses(title)").eq("member_id", memberId).eq("origin", "purchase").order("starts_at").order("course_id"));
    return (rows ?? []).flatMap((r) => {
      const course = Array.isArray(r.course) ? r.course[0] : r.course;
      return course ? [{ courseId: r.course_id, title: course.title, startsAt: r.starts_at }] : [];
    });
  }
}

const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
/** An id like the database's `new_id(prefix)`, for rows the in-memory twin creates. */
export const newCourseId = (prefix: string) => `${prefix}_${Array.from({ length: 12 }, () => BASE58[randomInt(BASE58.length)]).join("")}`;

const copy = <T extends object>(row: T): T => ({ ...row });
const withoutBody = ({ body_html: _body, ...rest }: Row<"course_lessons">): LessonRecord => rest;
const now = () => new Date().toISOString();

/** A state column as a {@link Visibility}: anything that isn't open or coming soon is hidden. */
const visibility = (state: string | undefined): Visibility => (state === "open" || state === "coming_soon" ? state : "hidden");

const unique = (message: string) => new CourseWriteError(`duplicate key value violates unique constraint: ${message}`, "23505");
/** Applies a patch the way UPDATE does: a column left out (or undefined) keeps its value. */
const apply = <T extends object>(row: T, patch: object) => {
  for (const [key, value] of Object.entries(patch)) if (value !== undefined) (row as Record<string, unknown>)[key] = value;
};

/** In-memory twin over an `InMemoryDataset`. */
export class InMemoryCourseRepository implements CourseRepository {
  constructor(private readonly data: InMemoryDataset) {}

  async courseById(id: string) {
    const course = this.data.courses.find((c) => c.id === id);
    return course ? copy(course) : null;
  }

  async courseBySlug(slug: string, filter: { source?: string; isDraft?: boolean } = {}) {
    const course = this.data.courses.find(
      (c) => c.slug === slug && (filter.source === undefined || c.source === filter.source) && (filter.isDraft === undefined || c.is_draft === filter.isDraft)
    );
    return course ? copy(course) : null;
  }

  async redirectedAddress(address: string) {
    const redirect = this.data.courseAddressRedirects.find((r) => r.address === address);
    return (redirect && this.data.courses.find((c) => c.id === redirect.course_id)?.slug) || null;
  }

  async oldAddressesOf(courseId: string) {
    return this.data.courseAddressRedirects.filter((r) => r.course_id === courseId).map((r) => r.address).sort(compareText);
  }

  async courseBySource(source: string, sourceKey: string) {
    const course = this.data.courses.find((c) => c.source === source && c.source_key === sourceKey);
    return course ? copy(course) : null;
  }

  async courses(filter: CourseFilter = {}) {
    const ids = filter.ids ? new Set(filter.ids) : null;
    return this.data.courses
      .filter((c) => (filter.source === undefined || c.source === filter.source) && (filter.isDraft === undefined || c.is_draft === filter.isDraft) && (!ids || ids.has(c.id)))
      .map(copy)
      .sort(byKeyThenId((c) => c.slug, (c) => c.id));
  }

  private insertCourse(course: NewCourse): CourseRecord {
    if (this.data.courses.some((c) => c.slug === course.slug) || this.data.courseAddressRedirects.some((r) => r.address === course.slug)) throw unique("courses_slug_key");
    if (course.source_key && this.data.courses.some((c) => c.source === (course.source ?? "kajabi") && c.source_key === course.source_key)) throw unique("courses_source_source_key_key");
    const stamp = now();
    const row: CourseRecord = {
      id: newCourseId("crs"),
      access_duration: null,
      created_at: stamp,
      description: null,
      first_published_at: null,
      hero_asset_id: null,
      hero_source: null,
      hero_url: null,
      is_draft: false,
      kind: "evergreen",
      launch_at: null,
      program_id: null,
      source: "kajabi",
      source_key: null,
      thumbnail_asset_id: null,
      thumbnail_source: null,
      thumbnail_url: null,
      updated_at: stamp,
      ...(Object.fromEntries(Object.entries(course).filter(([, v]) => v !== undefined)) as NewCourse),
    } as CourseRecord;
    // As the trigger on `courses` does: the first publication is stamped.
    if (!row.is_draft && !row.first_published_at) row.first_published_at = stamp;
    this.data.courses.push(row);
    return row;
  }

  async createCourse(course: NewCourse) {
    return copy(this.insertCourse(course));
  }

  async createCourses(courses: NewCourse[]) {
    for (const course of courses) this.insertCourse(course);
  }

  async updateCourse(id: string, patch: CoursePatch, only: { source?: string } = {}) {
    const course = this.data.courses.find((c) => c.id === id && (only.source === undefined || c.source === only.source));
    if (!course) return null;
    if (patch.slug !== undefined && this.data.courses.some((c) => c.id !== id && c.slug === patch.slug)) throw unique("courses_slug_key");
    // The twin of the trigger on `courses`: another course's old address isn't free; renaming back clears the redirect;
    // leaving an address with a published or once-published Hub course keeps it working (pointing at the course, so a
    // later rename needs no change here).
    if (patch.slug !== undefined && patch.slug !== course.slug) {
      if (this.data.courseAddressRedirects.some((r) => r.address === patch.slug && r.course_id !== id)) throw unique("courses_slug_key");
      this.data.courseAddressRedirects = this.data.courseAddressRedirects.filter((r) => !(r.course_id === id && r.address === patch.slug));
      if (course.source === "hub" && (course.first_published_at || !course.is_draft)) {
        this.data.courseAddressRedirects.push({ id: newCourseId("cslug"), address: course.slug, course_id: id, created_at: now() });
      }
    }
    apply(course, patch);
    if (!course.is_draft && !course.first_published_at) course.first_published_at = now();
    course.updated_at = now();
    return copy(course);
  }

  async modulesOf(courseIds: string[], filter: StructureFilter = {}) {
    const wanted = new Set(courseIds);
    return this.data.courseModules
      .filter((m) => wanted.has(m.course_id) && (filter.includeHidden || m.state !== "hidden") && (filter.source === undefined || m.source === filter.source))
      .map(copy)
      .sort((a, b) => compareText(a.id, b.id));
  }

  async lessonsOf(courseIds: string[], filter: StructureFilter = {}) {
    const wanted = new Set(courseIds);
    return this.data.courseLessons
      .filter((l) => wanted.has(l.course_id) && (filter.includeHidden || l.state !== "hidden") && (filter.source === undefined || l.source === filter.source))
      .map((l) => withoutBody(l))
      .sort((a, b) => compareText(a.id, b.id));
  }

  async lessonById(id: string) {
    const lesson = this.data.courseLessons.find((l) => l.id === id);
    return lesson ? withoutBody(lesson) : null;
  }

  async lessonBody(id: string) {
    const lesson = this.data.courseLessons.find((l) => l.id === id);
    return lesson ? { body_html: lesson.body_html, video_id: lesson.video_id } : null;
  }

  async openLessons(ids: string[]) {
    const wanted = new Set(ids);
    return this.data.courseLessons
      .filter((l) => wanted.has(l.id) && l.state === "open")
      .map((l) => withoutBody(l))
      .sort((a, b) => compareText(a.id, b.id));
  }

  private newModule(mod: NewModule): Row<"course_modules"> {
    const stamp = now();
    return {
      id: newCourseId("mod"),
      parent_id: null,
      position: 0,
      poster_asset_id: null,
      poster_source: null,
      poster_url: null,
      publishing_option: "draft",
      state: "open",
      source: "kajabi",
      source_key: null,
      created_at: stamp,
      updated_at: stamp,
      ...(Object.fromEntries(Object.entries(mod).filter(([, v]) => v !== undefined)) as NewModule),
    } as Row<"course_modules">;
  }

  private newLesson(lesson: NewLesson): Row<"course_lessons"> {
    const stamp = now();
    return {
      id: newCourseId("les"),
      body_html: null,
      duration_seconds: null,
      excerpt: null,
      module_id: null,
      position: 0,
      publishing_option: "draft",
      source: "kajabi",
      source_key: null,
      state: "open",
      thumbnail_asset_id: null,
      thumbnail_source: null,
      thumbnail_url: null,
      video_id: null,
      created_at: stamp,
      updated_at: stamp,
      ...(Object.fromEntries(Object.entries(lesson).filter(([, v]) => v !== undefined)) as NewLesson),
    } as Row<"course_lessons">;
  }

  async upsertModules(rows: NewModule[]) {
    const ids = new Map<string, string>();
    for (const row of rows) {
      const source = row.source ?? "kajabi";
      const existing = this.data.courseModules.find((m) => m.source === source && m.source_key === row.source_key);
      if (existing) {
        apply(existing, row);
        existing.updated_at = now();
      } else this.data.courseModules.push(this.newModule(row));
      const stored = existing ?? this.data.courseModules[this.data.courseModules.length - 1];
      if (stored.source_key) ids.set(stored.source_key, stored.id);
    }
    return ids;
  }

  async upsertLessons(rows: NewLesson[]) {
    const ids = new Map<string, string>();
    for (const row of rows) {
      const source = row.source ?? "kajabi";
      const existing = this.data.courseLessons.find((l) => l.source === source && l.source_key === row.source_key);
      if (existing) {
        apply(existing, row);
        existing.updated_at = now();
      } else this.data.courseLessons.push(this.newLesson(row));
      const stored = existing ?? this.data.courseLessons[this.data.courseLessons.length - 1];
      if (stored.source_key) ids.set(stored.source_key, stored.id);
    }
    return ids;
  }

  /** What a deleted module takes with it: submodules (their lessons too) and its lessons. */
  private dropModules(ids: string[]) {
    const gone = new Set(ids);
    for (let grew = true; grew; ) {
      grew = false;
      for (const m of this.data.courseModules) if (m.parent_id && gone.has(m.parent_id) && !gone.has(m.id)) (gone.add(m.id), (grew = true));
    }
    this.data.courseModules = this.data.courseModules.filter((m) => !gone.has(m.id));
    this.dropLessons(this.data.courseLessons.filter((l) => l.module_id && gone.has(l.module_id)).map((l) => l.id));
  }

  private dropLessons(ids: string[]) {
    const gone = new Set(ids);
    this.data.courseLessons = this.data.courseLessons.filter((l) => !gone.has(l.id));
    this.data.courseLessonFiles = this.data.courseLessonFiles.filter((f) => !gone.has(f.lesson_id));
    this.data.lessonProgress = this.data.lessonProgress.filter((p) => !gone.has(p.lesson_id));
  }

  async deleteModules(ids: string[]) {
    this.dropModules(ids);
  }

  async deleteLessons(ids: string[]) {
    this.dropLessons(ids);
  }

  async nextPosition(kind: OutlineKind, courseId: string, parentId: string | null) {
    const siblings =
      kind === "module"
        ? this.data.courseModules.filter((m) => m.course_id === courseId && m.parent_id === parentId)
        : this.data.courseLessons.filter((l) => l.course_id === courseId && l.module_id === parentId);
    return Math.max(0, ...siblings.map((s) => s.position)) + 1;
  }

  /** The state of what is above an item: its module's; nothing limits a top-level module or a lesson in no module (the course's availability is `is_draft`). */
  private stateAbove(moduleId: string | null): Visibility {
    if (moduleId) return visibility(this.data.courseModules.find((m) => m.id === moduleId)?.state);
    return "open";
  }

  /** As the database does for a Hub-owned item that is added: its state is what its setting and what is above it give. */
  private settle<T extends { source: string; course_id: string; publishing_option: string | null; state: string }>(row: T, moduleId: string | null): T {
    if (row.source === "hub") row.state = itemState(row.publishing_option, this.stateAbove(moduleId));
    return row;
  }

  /** The states of a Hub-owned course, worked out again from the settings (the database's `recompute_course_states`). */
  private recompute(courseId: string) {
    const course = this.data.courses.find((c) => c.id === courseId);
    if (!course || course.source !== "hub") return;
    const modules = this.data.courseModules.filter((m) => m.course_id === courseId);
    const lessons = this.data.courseLessons.filter((l) => l.course_id === courseId);
    const tree = planFullTree(
      modules.map((m) => ({ kajabiId: m.id, parentKajabiId: m.parent_id, publishingOption: m.publishing_option })),
      lessons.map((l) => ({ kajabiId: l.id, moduleKajabiId: l.module_id, publishingOption: l.publishing_option }))
    );
    for (const m of modules) m.state = tree.modules.get(m.id) ?? "hidden";
    for (const l of lessons) l.state = tree.lessons.get(l.id) ?? "hidden";
  }

  async addModule(mod: NewModule) {
    const row = this.settle(this.newModule(mod), mod.parent_id ?? null);
    this.data.courseModules.push(row);
    return row.id;
  }

  async addLesson(lesson: NewLesson) {
    const row = this.settle(this.newLesson(lesson), lesson.module_id ?? null);
    this.data.courseLessons.push(row);
    return row.id;
  }

  async renameItem(kind: OutlineKind, target: { id: string; courseId: string }, title: string) {
    const rows = kind === "module" ? this.data.courseModules : this.data.courseLessons;
    const item = rows.find((r) => r.id === target.id && r.course_id === target.courseId && r.source === "hub");
    if (!item) return false;
    item.title = title;
    item.updated_at = now();
    return true;
  }

  async setLessonText(target: { id: string; courseId: string }, text: { body_html: string | null; excerpt: string | null }) {
    const lesson = this.data.courseLessons.find((l) => l.id === target.id && l.course_id === target.courseId && l.source === "hub");
    if (!lesson) return false;
    lesson.body_html = text.body_html;
    lesson.excerpt = text.excerpt;
    lesson.updated_at = now();
    return true;
  }

  async setLessonThumbnail(target: { id: string; courseId: string }, assetId: string | null) {
    const lesson = this.data.courseLessons.find((l) => l.id === target.id && l.course_id === target.courseId && l.source === "hub");
    if (!lesson) return false;
    lesson.thumbnail_asset_id = assetId;
    lesson.thumbnail_source = null;
    lesson.thumbnail_url = null;
    lesson.updated_at = now();
    return true;
  }

  async lessonIdsUnder(kind: OutlineKind, id: string) {
    if (kind === "lesson") return [id];
    const moduleIds = new Set([id, ...this.data.courseModules.filter((m) => m.parent_id === id).map((m) => m.id)]);
    return this.data.courseLessons.filter((l) => l.module_id && moduleIds.has(l.module_id)).map((l) => l.id);
  }

  async deleteItem(kind: OutlineKind, target: { id: string; courseId: string }) {
    const rows = kind === "module" ? this.data.courseModules : this.data.courseLessons;
    if (!rows.some((r) => r.id === target.id && r.course_id === target.courseId && r.source === "hub")) return false;
    if (kind === "module") this.dropModules([target.id]);
    else this.dropLessons([target.id]);
    return true;
  }

  async duplicateItem(kind: OutlineKind, id: string) {
    const draftLesson = (l: Row<"course_lessons">, courseId: string, moduleId: string | null, title: string, position: number): string => {
      const row = this.newLesson({
        course_id: courseId,
        module_id: moduleId,
        title,
        position,
        state: "hidden",
        publishing_option: "draft",
        body_html: l.body_html,
        excerpt: l.excerpt,
        thumbnail_url: l.thumbnail_url,
        thumbnail_source: l.thumbnail_source,
        thumbnail_asset_id: l.thumbnail_asset_id,
        video_id: l.video_id,
        duration_seconds: l.duration_seconds,
        source: "hub",
      });
      this.data.courseLessons.push(row);
      this.copyFiles(l.id, row.id);
      return row.id;
    };
    if (kind === "lesson") {
      const src = this.data.courseLessons.find((l) => l.id === id);
      if (!src) throw new CourseWriteError("not_found");
      return draftLesson(src, src.course_id, src.module_id, `${src.title.slice(0, 112)} (copy)`, await this.nextPosition("lesson", src.course_id, src.module_id));
    }
    const src = this.data.courseModules.find((m) => m.id === id);
    if (!src) throw new CourseWriteError("not_found");
    const draftModule = (m: Row<"course_modules">, parentId: string | null, title: string, position: number) => {
      const row = this.newModule({ course_id: m.course_id, parent_id: parentId, title, position, state: "hidden", publishing_option: "draft", poster_url: m.poster_url, poster_source: m.poster_source, poster_asset_id: m.poster_asset_id, source: "hub" });
      this.data.courseModules.push(row);
      return row.id;
    };
    const copyLessons = (fromModule: string, toModule: string) => {
      for (const l of this.data.courseLessons.filter((x) => x.module_id === fromModule)) draftLesson(l, l.course_id, toModule, l.title, l.position);
    };
    const copyId = draftModule(src, src.parent_id, `${src.title.slice(0, 112)} (copy)`, await this.nextPosition("module", src.course_id, src.parent_id));
    copyLessons(id, copyId);
    for (const child of this.data.courseModules.filter((m) => m.parent_id === id && m.id !== copyId).sort((a, b) => a.position - b.position)) {
      copyLessons(child.id, draftModule(child, copyId, child.title, child.position));
    }
    return copyId;
  }

  async moveLesson(lessonId: string, moduleId: string | null) {
    const lesson = this.data.courseLessons.find((l) => l.id === lessonId);
    if (!lesson) throw new CourseWriteError("not_found");
    if (lesson.source !== "hub" || this.data.courses.find((c) => c.id === lesson.course_id)?.source !== "hub") throw new CourseWriteError("not_editable");
    if ((lesson.module_id ?? null) === moduleId) return;
    if (moduleId !== null && !this.data.courseModules.some((m) => m.id === moduleId && m.course_id === lesson.course_id)) throw new CourseWriteError("module_not_found");
    const siblings = this.data.courseLessons.filter((l) => l.course_id === lesson.course_id && (l.module_id ?? null) === moduleId);
    lesson.module_id = moduleId;
    lesson.position = Math.max(0, ...siblings.map((l) => l.position)) + 1;
    lesson.updated_at = now();
    this.recompute(lesson.course_id);
  }

  async reorderChildren(order: { courseId: string; kind: OutlineKind; parentId: string | null; ids: string[] }) {
    if (new Set(order.ids).size !== order.ids.length) throw new CourseWriteError("stale_order");
    const children =
      order.kind === "module"
        ? this.data.courseModules.filter((m) => m.course_id === order.courseId && m.parent_id === order.parentId)
        : this.data.courseLessons.filter((l) => l.course_id === order.courseId && l.module_id === order.parentId);
    const current = children.map((c) => c.id).sort(compareText);
    const wanted = [...order.ids].sort(compareText);
    if (current.length !== wanted.length || current.some((id, i) => id !== wanted[i])) throw new CourseWriteError("stale_order");
    order.ids.forEach((id, i) => {
      const child = children.find((c) => c.id === id)!;
      child.position = i + 1;
    });
  }

  async setItemStatus(kind: OutlineKind, id: string, option: string) {
    if (!["draft", "published", "locked"].includes(option)) throw new CourseWriteError("unsupported_status");
    const item: { course_id: string; source: string; publishing_option: string | null; updated_at: string } | undefined =
      kind === "module" ? this.data.courseModules.find((m) => m.id === id) : this.data.courseLessons.find((l) => l.id === id);
    if (!item) throw new CourseWriteError("not_found");
    if (item.source !== "hub" || this.data.courses.find((c) => c.id === item.course_id)?.source !== "hub") throw new CourseWriteError("not_editable");
    if (item.publishing_option === option) return;
    item.publishing_option = option;
    item.updated_at = now();
    this.recompute(item.course_id);
  }

  async imageOf(kind: CourseImageKind, id: string) {
    if (kind === "course" || kind === "hero") {
      const course = this.data.courses.find((c) => c.id === id);
      return course ? { assetId: kind === "course" ? course.thumbnail_asset_id : course.hero_asset_id, state: null } : null;
    }
    if (kind === "module") {
      const mod = this.data.courseModules.find((m) => m.id === id);
      return mod ? { assetId: mod.poster_asset_id, state: mod.state } : null;
    }
    const lesson = this.data.courseLessons.find((l) => l.id === id);
    return lesson ? { assetId: lesson.thumbnail_asset_id, state: lesson.state } : null;
  }

  async setImage(kind: CourseImageKind, id: string, image: { asset: string | null; source: string | null }) {
    const columns = IMAGE_COLUMNS[kind];
    const rows: Record<string, unknown>[] = kind === "course" || kind === "hero" ? this.data.courses : kind === "module" ? this.data.courseModules : this.data.courseLessons;
    const row = rows.find((r) => r.id === id);
    if (row) Object.assign(row, { [columns.asset]: image.asset, [columns.source]: image.source });
  }

  async lessonFiles(lessonId: string) {
    return this.data.courseLessonFiles
      .filter((f) => f.lesson_id === lessonId)
      .map(copy)
      .sort((a, b) => a.position - b.position || compareText(a.id, b.id));
  }

  async filesOfLessons(lessonIds: string[]) {
    const wanted = new Set(lessonIds);
    return this.data.courseLessonFiles
      .filter((f) => wanted.has(f.lesson_id))
      .map(copy)
      .sort((a, b) => compareText(a.id, b.id));
  }

  async lessonFile(lessonId: string, fileId: string) {
    const file = this.data.courseLessonFiles.find((f) => f.id === fileId && f.lesson_id === lessonId);
    return file ? copy(file) : null;
  }

  async storagePathShared(storagePath: string, exceptFileId: string) {
    return this.data.courseLessonFiles.some((f) => f.storage_path === storagePath && f.id !== exceptFileId);
  }

  /** The downloads of one lesson on another, as the database does: a key of its own ("up-<uuid>", like a download added in the Hub), the same stored object. */
  private copyFiles(fromLesson: string, toLesson: string) {
    for (const f of this.data.courseLessonFiles.filter((x) => x.lesson_id === fromLesson)) {
      this.data.courseLessonFiles.push({ ...f, id: newCourseId("file"), lesson_id: toLesson, source_key: `up-${crypto.randomUUID()}`, created_at: now() });
    }
  }

  async saveLessonFile(file: NewLessonFile) {
    const existing = this.data.courseLessonFiles.find((f) => f.source_key === file.source_key);
    if (existing) return apply(existing, file);
    this.data.courseLessonFiles.push({ id: newCourseId("file"), content_hash: null, content_type: null, created_at: now(), position: 0, size_bytes: null, ...file } as Row<"course_lesson_files">);
  }

  async deleteLessonFile(id: string) {
    this.data.courseLessonFiles = this.data.courseLessonFiles.filter((f) => f.id !== id);
  }

  async videosByIds(ids: string[]) {
    const wanted = new Set(ids);
    return this.data.videos
      .filter((v) => wanted.has(v.id))
      .map(copy)
      .sort((a, b) => compareText(a.id, b.id));
  }

  async videosBySourceKeys(kind: string, keys: string[]) {
    const wanted = new Set(keys);
    return this.data.videos
      .filter((v) => v.source_kind === kind && wanted.has(v.source_key))
      .map(copy)
      .sort((a, b) => compareText(a.id, b.id));
  }

  async kajabiVideosInMux() {
    return this.data.videos
      .filter((v) => v.source_kind === "kajabi" && v.mux_asset_id !== null && v.status !== "errored")
      .map(copy)
      .sort((a, b) => compareText(a.id, b.id));
  }

  async videoAliasesBySourceKeys(kind: string, keys: string[]) {
    const wanted = new Set(keys);
    return this.data.videoAliases
      .filter((a) => a.source_kind === kind && wanted.has(a.source_key))
      .map(copy)
      .sort((a, b) => compareText(a.id, b.id));
  }

  async createVideoAlias(alias: NewVideoAlias) {
    if (this.data.videoAliases.some((a) => a.source_kind === alias.source_kind && a.source_key === alias.source_key)) return;
    this.data.videoAliases.push({ id: newCourseId("vali"), created_at: now(), ...alias });
  }

  async createVideo(video: NewVideo) {
    const stamp = now();
    const row = {
      id: crypto.randomUUID(),
      created_at: stamp,
      duration_seconds: null,
      has_burned_in_captions: false,
      mux_asset_id: null,
      mux_playback_id: null,
      quality: "plus",
      source_fingerprint: null,
      source_sha256: null,
      status: "preparing",
      updated_at: stamp,
      ...video,
    } as Row<"videos">;
    this.data.videos.push(row);
    return row.id;
  }

  async updateVideo(id: string, patch: VideoPatch) {
    const video = this.data.videos.find((v) => v.id === id);
    if (video) {
      apply(video, patch);
      video.updated_at = now();
    }
  }

  async preparingVideos() {
    return this.data.videos
      .flatMap((v) => (v.status === "preparing" && v.mux_asset_id ? [{ id: v.id, mux_asset_id: v.mux_asset_id }] : []))
      .sort((a, b) => compareText(a.id, b.id));
  }

  async updateVideosByAsset(assetId: string, patch: VideoPatch) {
    const matching = this.data.videos.filter((v) => v.mux_asset_id === assetId);
    for (const video of matching) {
      apply(video, patch);
      video.updated_at = now();
    }
    return matching.length;
  }

  async textTracksOf(videoId: string) {
    return this.data.videoTextTracks
      .filter((t) => t.video_id === videoId)
      .map(copy)
      .sort((a, b) => compareText(a.created_at, b.created_at)); // a stable sort: tracks added in the same millisecond keep the order they came in
  }

  async textTrack(videoId: string, trackId: string) {
    const track = this.data.videoTextTracks.find((t) => t.video_id === videoId && t.id === trackId);
    return track ? copy(track) : null;
  }

  async addTextTrack(track: NewTextTrack) {
    if (!this.data.videos.some((v) => v.id === track.video_id)) throw new CourseWriteError("insert or update on table \"video_text_tracks\" violates foreign key constraint", "23503");
    const stamp = now();
    const id = crypto.randomUUID();
    this.data.videoTextTracks.push({ id, created_at: stamp, updated_at: stamp, is_default: false, mux_track_id: null, storage_path: null, ...track } as Row<"video_text_tracks">);
    return id;
  }

  async updateTextTrack(id: string, patch: Update<"video_text_tracks">) {
    const track = this.data.videoTextTracks.find((t) => t.id === id);
    if (!track) return;
    apply(track, patch);
    track.updated_at = now();
  }

  async deleteTextTrack(id: string) {
    this.data.videoTextTracks = this.data.videoTextTracks.filter((t) => t.id !== id);
  }

  async setLessonVideo(target: { id: string; courseId: string }, videoId: string | null) {
    const lesson = this.data.courseLessons.find((l) => l.id === target.id && l.course_id === target.courseId && l.source === "hub");
    if (!lesson) return false;
    lesson.video_id = videoId;
    lesson.duration_seconds = null;
    lesson.updated_at = now();
    return true;
  }

  async takeOverCourse(courseId: string) {
    const course = this.data.courses.find((c) => c.id === courseId);
    if (!course) throw new CourseWriteError("not_found");
    if (course.source !== "kajabi") throw new CourseWriteError("not_editable");
    const modules = this.data.courseModules.filter((m) => m.course_id === courseId);
    const byId = new Map(modules.map((m) => [m.id, m]));
    if (modules.some((m) => m.parent_id && byId.get(m.parent_id)?.parent_id)) throw new CourseWriteError("too_deep");
    // A setting the editor doesn't know becomes a draft, which is what members see already.
    const known = ["draft", "published", "scheduled", "drip", "locked"];
    for (const item of [...modules, ...this.data.courseLessons.filter((l) => l.course_id === courseId)]) {
      if (!item.publishing_option || !known.includes(item.publishing_option)) item.publishing_option = "draft";
      item.source = "hub";
    }
    course.source = "hub";
    course.updated_at = now();
    this.recompute(courseId);
  }

  async duplicateCourse(courseId: string) {
    const src = this.data.courses.find((c) => c.id === courseId);
    if (!src) throw new CourseWriteError("not_found");
    const modules = this.data.courseModules.filter((m) => m.course_id === courseId);
    const byId = new Map(modules.map((m) => [m.id, m]));
    if (modules.some((m) => m.parent_id && byId.get(m.parent_id)?.parent_id)) throw new CourseWriteError("too_deep");

    const base = `${src.slug.slice(0, 60)}-copy`;
    let slug = base;
    for (let n = 2; this.data.courses.some((c) => c.slug === slug) || this.data.courseAddressRedirects.some((r) => r.address === slug); n++) slug = `${base}-${n}`;
    const course = this.insertCourse({
      slug,
      title: `${src.title.slice(0, 112)} (copy)`,
      description: src.description,
      source: "hub",
      source_key: null,
      kind: src.kind,
      program_id: null,
      access_duration: src.access_duration,
      launch_at: src.launch_at,
      is_draft: true,
      thumbnail_url: src.thumbnail_url,
      thumbnail_source: src.thumbnail_source,
      thumbnail_asset_id: src.thumbnail_asset_id,
      hero_url: src.hero_url,
      hero_source: src.hero_source,
      hero_asset_id: src.hero_asset_id,
    } as NewCourse);

    const moduleIds = new Map<string, string>();
    // Top-level modules first, then submodules, as the database does.
    for (const m of [...modules.filter((x) => !x.parent_id), ...modules.filter((x) => x.parent_id)]) {
      const row = this.newModule({
        course_id: course.id,
        parent_id: m.parent_id ? (moduleIds.get(m.parent_id) ?? null) : null,
        title: m.title,
        position: m.position,
        state: "hidden",
        publishing_option: "draft",
        poster_url: m.poster_url,
        poster_source: m.poster_source,
        poster_asset_id: m.poster_asset_id,
        source: "hub",
      });
      this.data.courseModules.push(row);
      moduleIds.set(m.id, row.id);
    }
    for (const l of this.data.courseLessons.filter((x) => x.course_id === courseId)) {
      const lesson = this.newLesson({
          course_id: course.id,
          module_id: l.module_id ? (moduleIds.get(l.module_id) ?? null) : null,
          title: l.title,
          position: l.position,
          state: "hidden",
          publishing_option: "draft",
          body_html: l.body_html,
          excerpt: l.excerpt,
          thumbnail_url: l.thumbnail_url,
          thumbnail_source: l.thumbnail_source,
          thumbnail_asset_id: l.thumbnail_asset_id,
          video_id: l.video_id,
          duration_seconds: l.duration_seconds,
          source: "hub",
        });
      this.data.courseLessons.push(lesson);
      this.copyFiles(l.id, lesson.id);
    }
    return course.id;
  }

  async memberDataOf(courseId: string) {
    const lessons = new Set(this.data.courseLessons.filter((l) => l.course_id === courseId).map((l) => l.id));
    return {
      access: this.data.courseAccess.filter((a) => a.course_id === courseId).length,
      grants: this.data.courseAccessGrants.filter((g) => g.course_id === courseId).length,
      progress: this.data.lessonProgress.filter((p) => lessons.has(p.lesson_id)).length,
      comments: this.data.lessonComments.filter((c) => lessons.has(c.lesson_id)).length,
      chatVideos: this.data.chatMessageVideos.filter((v) => lessons.has(v.lesson_id)).length,
    };
  }

  async deleteCourse(courseId: string) {
    const course = this.data.courses.find((c) => c.id === courseId);
    if (!course) throw new CourseWriteError("not_found");
    if (course.source !== "hub") throw new CourseWriteError("not_deletable");
    if (!course.is_draft) throw new CourseWriteError("published");
    const used = await this.memberDataOf(courseId);
    if (used.access + used.grants > 0) throw new CourseWriteError("has_members");
    const lessons = new Set(this.data.courseLessons.filter((l) => l.course_id === courseId).map((l) => l.id));
    // What was left on the lessons goes with them; a chat message stays, only its video link goes (dropLessons removes progress).
    this.data.lessonComments = this.data.lessonComments.filter((c) => !lessons.has(c.lesson_id));
    this.data.chatMessageVideos = this.data.chatMessageVideos.filter((v) => !lessons.has(v.lesson_id));
    this.dropLessons(this.data.courseLessons.filter((l) => l.course_id === courseId).map((l) => l.id));
    this.data.courseModules = this.data.courseModules.filter((m) => m.course_id !== courseId);
    this.data.courseAddressRedirects = this.data.courseAddressRedirects.filter((r) => r.course_id !== courseId);
    this.data.courses = this.data.courses.filter((c) => c.id !== courseId);
  }

  async syncLessonDurations(assetId: string) {
    const video = this.data.videos.find((v) => v.mux_asset_id === assetId);
    if (!video || video.duration_seconds === null) return;
    for (const lesson of this.data.courseLessons.filter((l) => l.video_id === video.id && l.source === "hub")) lesson.duration_seconds = Math.round(video.duration_seconds);
  }

  async purchasedBy(memberId: string) {
    return this.data.courseAccess
      .filter((a) => a.member_id === memberId && a.origin === "purchase")
      .flatMap((a) => {
        const course = this.data.courses.find((c) => c.id === a.course_id);
        return course ? [{ courseId: a.course_id, title: course.title, startsAt: a.starts_at }] : [];
      })
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.courseId.localeCompare(b.courseId));
  }
}
