import { execFileSync } from "node:child_process";
import { createClient } from "@supabase/supabase-js";
import { ORG_TIMEZONE } from "@/lib/config";
import { loadDemoEnv } from "./env";
import { YEAR_PROGRESS_PREFIX, yearProgressEntries } from "./year-progress";
import { persona } from "./personas";
import { LIVE_MEETING_UUID, seedLiveRoom } from "./live-seed";

/**
 * The demo stack's database as a scene's setup step sees it (service role, local only, from tests/demo/.env.demo).
 * Scenes that change something (commit to prickles, request a slot) put the persona back first, so a run
 * starts from the same state every time and the matrix can repeat it for each size and theme.
 */
function admin() {
  const env = loadDemoEnv();
  return createClient(env.supabaseUrl, env.serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function memberIdFor(personaKey: string): Promise<string> {
  const { data, error } = await admin().from("members").select("id").eq("email", persona(personaKey).email).single();
  if (error || !data) throw new Error(`No member for ${personaKey}: run \`pnpm demo:seed\` (${error?.message})`);
  return data.id;
}

/** Put the persona's saved sidebar mode back to the default (null), for a scene that changes it. */
export async function resetNavMode(personaKey: string) {
  const { error } = await admin().from("user_profiles").update({ nav_mode: null }).eq("email", persona(personaKey).email);
  if (error) throw new Error(`reset nav mode: ${error.message}`);
}

/** Remove the persona's prickle commitments. */
export async function resetCommitments(personaKey: string) {
  const { error } = await admin().from("prickle_commitments").delete().eq("member_id", await memberIdFor(personaKey));
  if (error) throw new Error(`reset commitments: ${error.message}`);
}

/** Empty the Zoom room the On air light reads (the live participants of tests/demo/live-seed.ts), for a scene that shows the empty state. */
export async function emptyLiveRoom() {
  const { error } = await admin().schema("bronze").from("zoom_participant_events").delete().eq("meeting_uuid", LIVE_MEETING_UUID);
  if (error) throw new Error(`empty live room: ${error.message}`);
}

/** Put the people back in the room (what pnpm demo:seed lays down), so the shared demo is left as found. */
export async function restoreLiveRoom() {
  await seedLiveRoom(admin(), new Date());
}

/** The demo stack's Postgres, for what the REST API cannot reach (the auth schema). By the stack's convention it is the API port plus one. */
function demoDbUrl(): string {
  const port = Number(new URL(loadDemoEnv().supabaseUrl).port) + 1;
  return `postgresql://postgres:postgres@127.0.0.1:${port}/postgres?sslmode=disable`;
}

function runSql(sql: string) {
  execFileSync("supabase", ["db", "query", "--db-url", demoDbUrl(), sql], { stdio: "pipe" });
}

/**
 * Give the persona's signed-in sessions browser details and places, as real ones have: the newest (the one the scene signed
 * in with) is Chrome on a Mac, the next an iPhone, the rest Firefox on Windows, each with a city in the access log.
 * Replaces the access events it wrote before.
 */
export async function giveSessionsDevices(personaKey: string) {
  const email = persona(personaKey).email.replace(/'/g, "''");
  const ranked = `SELECT s.id, s.user_id, row_number() OVER (ORDER BY COALESCE(s.refreshed_at, s.updated_at, s.created_at) DESC) AS rn
    FROM auth.sessions s WHERE s.user_id = (SELECT id FROM auth.users WHERE email = '${email}')`;
  runSql(`WITH r AS (${ranked}) UPDATE auth.sessions a SET user_agent = CASE r.rn
    WHEN 1 THEN 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36'
    WHEN 2 THEN 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.7 Mobile/15E148 Safari/604.1'
    ELSE 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:126.0) Gecko/20100101 Firefox/126.0' END
    FROM r WHERE a.id = r.id`);
  runSql(`DELETE FROM public.access_events WHERE path = '/demo-devices'`);
  runSql(`WITH r AS (${ranked}) INSERT INTO public.access_events (user_id, path, is_page, session_id, city, country)
    SELECT r.user_id, '/demo-devices', true, r.id, CASE r.rn WHEN 1 THEN 'Portland' WHEN 2 THEN 'Seattle' ELSE 'Denver' END, 'US' FROM r`);
}

/** The ids a scene needs to open the demo quiz's pages as staff (`DEMO_QUIZ_LESSON`, tests/demo/courses-seed.ts): the course, the lesson and the quiz. */
export async function demoQuizIds(): Promise<{ courseId: string; lessonId: string; quizId: string }> {
  const { data, error } = await admin().from("course_lessons").select("id, course_id, quizzes(id)").eq("source_key", "demo-current-quiz").single();
  const quiz = (data?.quizzes as unknown as { id: string } | { id: string }[] | null) ?? null;
  const quizId = Array.isArray(quiz) ? quiz[0]?.id : quiz?.id;
  if (error || !data || !quizId) throw new Error(`No demo quiz: run \`pnpm demo:seed\` (${error?.message})`);
  return { courseId: data.course_id as string, lessonId: data.id as string, quizId };
}

/** The member a scene signed in as, by persona. */
export async function demoMemberId(personaKey: string): Promise<string> {
  return memberIdFor(personaKey);
}

/**
 * Put the persona's quiz state back as the seed has it: no attempts at the demo quiz (and the files they uploaded), and the lesson not
 * completed, for a scene that takes the quiz as them.
 */
export async function resetQuizAttempts(personaKey: string) {
  const db = admin();
  const memberId = await memberIdFor(personaKey);
  const { lessonId, quizId } = await demoQuizIds();
  const { data: attempts, error } = await db.from("quiz_attempts").select("id").eq("quiz_id", quizId).eq("member_id", memberId);
  if (error) throw new Error(`quiz attempts: ${error.message}`);
  const ids = (attempts ?? []).map((a) => a.id as string);
  if (ids.length > 0) {
    const { data: files } = await db.from("quiz_attempt_answers").select("file_path").in("attempt_id", ids).not("file_path", "is", null);
    const paths = (files ?? []).map((f) => f.file_path as string);
    if (paths.length > 0) await db.storage.from("quiz-answer-files").remove(paths);
    const removed = await db.from("quiz_attempts").delete().in("id", ids);
    if (removed.error) throw new Error(`reset quiz attempts: ${removed.error.message}`);
  }
  const progress = await db.from("lesson_progress").delete().eq("member_id", memberId).eq("lesson_id", lessonId);
  if (progress.error) throw new Error(`reset quiz progress: ${progress.error.message}`);
}

/** A demo member's id by email (for the people who never sign in, so have no persona), to open their page as staff. */
export async function demoMemberIdByEmail(email: string): Promise<string> {
  const { data, error } = await admin().from("members").select("id").eq("email", email).single();
  if (error || !data) throw new Error(`No demo member ${email}: run \`pnpm demo:seed\` (${error?.message})`);
  return data.id;
}

/** Take the persona's second sign-in step away again (`sessionCookies(key, { twoStep: true })` adds one), so the demo admin is left as it was found. */
export async function removeTwoStep(personaKey: string) {
  const email = persona(personaKey).email.replace(/'/g, "''");
  runSql(`DELETE FROM auth.mfa_factors WHERE user_id = (SELECT id FROM auth.users WHERE email = '${email}')`);
}

/** The next upcoming prickle of a type (by its title's start), for a scene that opens a prickle's own page. */
export async function upcomingPrickleId(typeName: string): Promise<string> {
  const db = admin();
  const { data: type, error: typeError } = await db.from("prickle_types").select("id").eq("name", typeName).single();
  if (typeError || !type) throw new Error(`No prickle type ${typeName}: ${typeError?.message}`);
  const { data, error } = await db.from("prickles").select("id").eq("type_id", type.id).gt("start_time", new Date().toISOString()).order("start_time").limit(1);
  if (error || !data?.[0]) throw new Error(`No upcoming ${typeName}: run \`pnpm demo:seed\` (${error?.message})`);
  return data[0].id as string;
}

/** A lesson's video as the seed writes it: still being prepared, nothing to play (the lesson picture's usual state). */
const VIDEO_PREPARING = { status: "preparing", mux_playback_id: null, duration_seconds: 240 } as const;

/**
 * Makes the lesson's video a ready one with this Mux playback id, for a picture of the real player (the newsletter scene), or
 * puts it back as being prepared when `playback` is null. The id is a secret in practice (it is a signed video's address), so it
 * comes from the environment and is written only to the local demo stack, never to a file.
 */
export async function setLessonVideo(lessonSourceKey: string, playback: { playbackId: string; seconds: number } | null) {
  const db = admin();
  const { data: lesson, error } = await db.from("course_lessons").select("video_id").eq("source_key", lessonSourceKey).single();
  if (error || !lesson?.video_id) throw new Error(`No lesson ${lessonSourceKey} with a video: run \`pnpm demo:seed\` (${error?.message})`);
  const change = playback ? { status: "ready", mux_playback_id: playback.playbackId, duration_seconds: playback.seconds } : VIDEO_PREPARING;
  const { error: updateError } = await db.from("videos").update(change).eq("id", lesson.video_id);
  if (updateError) throw new Error(`lesson video: ${updateError.message}`);
}

/**
 * Gives the persona's project (by its seed `external_id`) a year of progress, four entries a month for the months before
 * today, so its Stats chart has bars in every month. Replaces what an earlier call added, so a run is repeatable.
 */
export async function giveProjectYearProgress(personaKey: string, projectExternalId: string) {
  const db = admin();
  const memberId = await memberIdFor(personaKey);
  const { data: project, error } = await db.from("writing_projects").select("id").eq("member_id", memberId).eq("external_id", projectExternalId).single();
  if (error || !project) throw new Error(`No project ${projectExternalId} for ${personaKey}: run \`pnpm demo:seed\` (${error?.message})`);
  const { error: wipe } = await db.from("writing_progress_entries").delete().eq("project_id", project.id).like("external_id", `${YEAR_PROGRESS_PREFIX}%`);
  if (wipe) throw new Error(`clear year progress: ${wipe.message}`);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: ORG_TIMEZONE }).format(new Date());
  const rows = yearProgressEntries(Number(today.slice(0, 4)), today).map((e) => ({
    member_id: memberId, project_id: project.id, entry_date: e.entry_date, measure: "words", mode: "delta", amount: e.amount, tags: [] as string[], external_id: e.external_id,
  }));
  const { error: insertError } = await db.from("writing_progress_entries").insert(rows);
  if (insertError) throw new Error(`year progress: ${insertError.message}`);
}
