/**
 * The showcase course lesson: the first lesson of the current course gets a download and a short conversation, so a
 * picture of it shows text, a download and comments together. The video there is still being prepared (the demo has
 * no video service), and the page says so: nothing is faked. Written after `seedCourses`, which replaces the course on
 * every run; the comments go with it.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { DEMO_COURSE_SOURCE_PREFIX } from "./courses-seed";

type Admin = SupabaseClient;

/** The lesson the pictures use: the first of the current course (`welcome` in tests/demo/courses-seed.ts). */
export const SHOWCASE_LESSON_KEY = `${DEMO_COURSE_SOURCE_PREFIX}current-welcome`;

interface Comment {
  key: string;
  by: string;
  body: string;
  /** Hours before now it was posted. */
  hoursAgo: number;
  /** The key of the comment it answers. */
  replyTo?: string;
  staff?: boolean;
}

/** A short thread, in the voice of the community. Authors are people of the demo profile. */
export const COMMENTS: Comment[] = [
  { key: "a", by: "willa.placeholder@example.com", hoursAgo: 52, body: "Just started today. The planner is already printed and stuck to my wall. Is anyone else doing the four-week version in December?" },
  { key: "b", by: "hazel.hosting@example.com", hoursAgo: 49, replyTo: "a", body: "Welcome! A few of us are. Come to the Wednesday 9 AM Progress Prickle and we will compare notes." },
  { key: "c", by: "aria.fictional@example.com", hoursAgo: 30, body: "The idea of one small goal a day is the first thing that has ever worked for me. Three hundred words, and I finished a chapter this week." },
  { key: "d", by: "amelia.admin@example.com", hoursAgo: 28, replyTo: "c", staff: true, body: "That is wonderful to hear, Aria. Share it in the chat when you type the last line of the chapter!" },
  { key: "e", by: "rosa.demo@example.com", hoursAgo: 6, body: "Could the planner have a page for a series bible? I am plotting three books at once." },
];

export async function seedShowcaseCourse(admin: Admin, now: Date) {
  const { error: flagError } = await admin.from("feature_flags").upsert({ feature_key: "lesson_comments", enabled_globally: true }, { onConflict: "feature_key" });
  if (flagError) throw new Error(`feature_flags: ${flagError.message}`);

  const { data: lesson, error: lessonError } = await admin.from("course_lessons").select("id").eq("source_key", SHOWCASE_LESSON_KEY).single();
  if (lessonError || !lesson) throw new Error(`No lesson ${SHOWCASE_LESSON_KEY}: ${lessonError?.message}`);

  // A planner to download, like the second lesson's.
  const { error: fileClear } = await admin.from("course_lesson_files").delete().eq("lesson_id", lesson.id);
  if (fileClear) throw new Error(`course_lesson_files clear: ${fileClear.message}`);
  const { error: fileError } = await admin.from("course_lesson_files").insert({
    lesson_id: lesson.id,
    source_key: `${SHOWCASE_LESSON_KEY}-file`,
    filename: "welcome-checklist.pdf",
    content_type: "application/pdf",
    size_bytes: 96_256,
    storage_path: "demo/welcome-checklist.pdf",
  });
  if (fileError) throw new Error(`course_lesson_files: ${fileError.message}`);

  const emails = [...new Set(COMMENTS.map((c) => c.by))];
  const { data: members, error: membersError } = await admin.from("members").select("id, email").in("email", emails);
  if (membersError) throw new Error(`members: ${membersError.message}`);
  const idOf = new Map((members ?? []).map((m) => [m.email as string, m.id as string]));

  const { error: wipe } = await admin.from("lesson_comments").delete().eq("lesson_id", lesson.id);
  if (wipe) throw new Error(`lesson_comments clear: ${wipe.message}`);
  // Parents first, so a reply can name its parent's id.
  const written = new Map<string, string>();
  for (const comment of [...COMMENTS].sort((a, b) => Number(!!a.replyTo) - Number(!!b.replyTo))) {
    const memberId = idOf.get(comment.by);
    if (!memberId) throw new Error(`No member ${comment.by} for the lesson comments`);
    const { data, error } = await admin
      .from("lesson_comments")
      .insert({
        lesson_id: lesson.id,
        member_id: memberId,
        parent_id: comment.replyTo ? (written.get(comment.replyTo) ?? null) : null,
        body: comment.body,
        is_staff_reply: comment.staff ?? false,
        created_at: new Date(now.getTime() - comment.hoursAgo * 3_600_000).toISOString(),
      })
      .select("id")
      .single();
    if (error || !data) throw new Error(`lesson_comments: ${error?.message}`);
    written.set(comment.key, data.id as string);
  }
}
