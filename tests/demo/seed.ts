/**
 * Seeds the demo community into the demo stack (`pnpm demo:stack up` first) and runs the app's own processing,
 * so Silver is built the way production builds it. Needs the demo app running: `pnpm demo:app`.
 *
 *   pnpm demo:seed
 *
 * Inputs are written (auth users, members, calendar events, Zoom attendance, the join link) and the app's own
 * `/api/process/calendar` and `/api/process/attendance` make the prickles and who attended them. Members are
 * written directly for now: production derives them from Kajabi imports (see docs/TODO.md, "Reproducible demo
 * and help docs"). Safe to run again.
 */
import { createClient } from "@supabase/supabase-js";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { ORG_TIMEZONE } from "@/lib/config";
import type { Db } from "@/lib/data/db";
import { COMMUNITY } from "@/lib/data/profiles/community";
import { loadProfile } from "@/lib/data/seed-loader";
import { buildDataset } from "@/lib/data/seed-profile";
import { zonedTimeToUtc } from "@/lib/prickle-schedules";
import { loadDemoEnv } from "./env";
import { ATTENDANCE_RATE, DEMO_JOIN, DEMO_PASSWORD, FILLER_MEMBERS, PERSONAS, demoEvents } from "./personas";
import { SHOWCASE_DAYS_BACK, busyFrom, showcaseEvents, targetAttendance } from "./showcase-events";
import { hostPool, showcaseCast } from "./showcase-cast";
import { announceDemoEvents, clearOutsidePhotos, seedBillingInputs, seedMemberHistory, seedShowcaseBadges, seedShowcaseFlags } from "./showcase-seed";
import { seedShowcaseWriting } from "./showcase-writing";
import { seedShowcaseCourse } from "./showcase-courses";
import { DEMO_TOPIC_PREFIX, attendanceRows } from "./attendance";
import { DEMO_EVENTS, eventCalendarRows, seedEventDetails, seedKajabiContact, withFormattedDescription } from "./rest-seed";
import { addLivePrickleToCalendar, liveCalendarEvent, seedLiveRoom, withLapsedStreak } from "./live-seed";
import { seedChat, seedChatVideoShare } from "./chat-seed";
import { seedCourses } from "./courses-seed";
import { seedAliases, seedBooks, seedCheckinHistory, seedGuestSpeaker, seedNewcomerTour, seedProfileLinks, seedWritingGoals } from "./member-content-seed";
import { giveRoles } from "../helpers/user-roles";

/** Today's date in the org's timezone as YYYY-MM-DD, plus a number of days. */
export function orgDate(offsetDays: number, now: Date = new Date()): string {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: ORG_TIMEZONE }).format(now);
  const [y, m, d] = today.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + offsetDays)).toISOString().slice(0, 10);
}

/** Bronze to Silver members through the app's own route (service role authorizes it). Waits a moment after, since the route reprocesses attendance in the background when members changed. */
async function processMembers(env: ReturnType<typeof loadDemoEnv>) {
  const res = await fetch(`${env.appUrl}/api/process/members`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${env.serviceRoleKey}` }, body: "{}" }).catch((e) => {
    throw new Error(`Could not reach the demo app at ${env.appUrl}: start it with \`pnpm demo:app\` (${e.message})`);
  });
  if (!res.ok) throw new Error(`/api/process/members ${res.status}: ${await res.text()}`);
  console.log("Members:", await res.json());
  await new Promise((resolve) => setTimeout(resolve, 6000));
}

export async function seed(now: Date = new Date()) {
  const env = loadDemoEnv();
  const admin = createClient(env.supabaseUrl, env.serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });

  // Accounts: one auth user per persona, with the profile role the app checks.
  const { data: existing } = await admin.auth.admin.listUsers({ perPage: 1000 });
  const userIdByEmail = new Map((existing?.users ?? []).map((u) => [u.email ?? "", u.id]));
  for (const p of PERSONAS) {
    let id = userIdByEmail.get(p.email);
    if (!id) {
      const { data, error } = await admin.auth.admin.createUser({ email: p.email, password: DEMO_PASSWORD, email_confirm: true });
      if (error || !data.user) throw new Error(`createUser ${p.key}: ${error?.message}`);
      id = data.user.id;
      userIdByEmail.set(p.email, id);
    }
    // A zone already chosen, so the "Change time zone?" prompt stays out of screenshots.
    // nav_mode back to its default (null): a scene that changed the saved sidebar mode must not leave it for the next screenshot.
    const { error: profileError } = await admin.from("user_profiles").upsert({ id, email: p.email, timezone_preference: ORG_TIMEZONE, nav_mode: null });
    if (profileError) throw new Error(`user_profiles ${p.key}: ${profileError.message}`);
    await giveRoles(admin, id, p.role);
  }

  // The community comes from the typed profile (src/lib/data/profiles/community.ts) through the same loader `pnpm seed:local` uses:
  // its members (staff are members too, so the member pages open for the admin; bios, join dates, accounts linked), badges,
  // notifications and Big Sister matches. Prickles and attendance are left out on purpose: the demo derives them from the Bronze
  // calendar and Zoom rows below with the app's own processing, the way production does.
  const dataset = buildDataset(COMMUNITY, now, { timeZone: ORG_TIMEZONE });
  const db = admin as unknown as Db;

  // Members an older seed wrote by hand (example.com, no profile marker) are replaced by the profile's: remove them first,
  // along with any leftovers of a cast that was renamed. Everything hanging off them is seeded again below.
  const { data: demoMembers, error: demoMembersError } = await admin.from("members").select("id, kajabi_id, raw_payload").like("email", "%@example.com");
  if (demoMembersError) throw new Error(`members: ${demoMembersError.message}`);
  // Members the showcase seed made through the Kajabi processing carry a demo Kajabi id and are kept (their ids stay put between runs).
  const unmarked = (demoMembers ?? [])
    .filter((m) => typeof (m.raw_payload as { seed_profile?: unknown } | null)?.seed_profile !== "string" && !String(m.kajabi_id ?? "").startsWith("demo-"))
    .map((m) => m.id as string);
  if (unmarked.length > 0) {
    const { error } = await admin.from("members").delete().in("id", unmarked);
    if (error) throw new Error(`members cleanup: ${error.message}`);
  }
  const loaded = await loadProfile(db, dataset, { profile: COMMUNITY.name, userIdByEmail, include: ["badges", "notifications", "mentorships"] });
  console.log("Community:", loaded);

  // The Getting started tour is for new members; the demo members have put it away so it doesn't cover the page.
  // The newcomer persona keeps it: its tour is in progress (seedNewcomerTour below).
  const newcomerEmail = PERSONAS.find((p) => p.key === "newcomer")?.email ?? "";
  const { data: seeded, error: seededError } = await admin.from("members").select("id").in("email", dataset.members.map((m) => m.email as string).filter((e) => e !== newcomerEmail));
  if (seededError) throw new Error(`members: ${seededError.message}`);
  const dismissedAt = now.toISOString();
  const { error: onboardingError } = await admin
    .from("member_onboarding")
    .upsert((seeded ?? []).map((m) => ({ member_id: m.id, dismissed_at: dismissedAt })), { onConflict: "member_id" });
  if (onboardingError) throw new Error(`member_onboarding: ${onboardingError.message}`);

  // What the member writes: the demo member's projects and a few weeks of progress, so My Writing and the streaks
  // read as lived-in. Replaced on every run (external ids start with "demo-").
  const memberEmail = PERSONAS.find((p) => p.key === "member")?.email;
  const { data: memberRow } = await admin.from("members").select("id").eq("email", memberEmail ?? "").single();
  const memberId = memberRow?.id;
  if (memberId) {
    // An active commitment (Progress Prickles, Mondays and Wednesdays at 9) so Commitments isn't empty. Replaced each run.
    const { error: commitWipeError } = await admin.from("prickle_commitments").delete().eq("member_id", memberId);
    if (commitWipeError) throw new Error(`prickle_commitments clear: ${commitWipeError.message}`);
    const { data: progressType } = await admin.from("prickle_types").select("id").eq("name", "Progress Prickle").maybeSingle();
    if (progressType) {
      const { data: commitment, error: commitError } = await admin
        .from("prickle_commitments")
        .insert({ member_id: memberId, start_date: orgDate(-7, now), weeks: 4, status: "active" })
        .select("id")
        .single();
      if (commitError || !commitment) throw new Error(`prickle_commitments: ${commitError?.message}`);
      const { error: slotError } = await admin.from("prickle_commitment_slots").insert(
        [1, 3].map((day_of_week) => ({ commitment_id: commitment.id, type_id: progressType.id, day_of_week, start_time_local: "09:00", timezone: ORG_TIMEZONE })),
      );
      if (slotError) throw new Error(`prickle_commitment_slots: ${slotError.message}`);
    }

    // Prickles the member added to their calendar by hand (the recording does it), so each run starts with none.
    const { error: feedError } = await admin.from("calendar_feed_items").delete().eq("member_id", memberId);
    if (feedError) throw new Error(`calendar_feed_items clear: ${feedError.message}`);
    const { error: wipeError } = await admin.from("writing_projects").delete().eq("member_id", memberId).like("external_id", "demo-%");
    if (wipeError) throw new Error(`writing_projects clear: ${wipeError.message}`);
    const projects = [
      { external_id: "demo-lighthouse", title: "The Lighthouse Bakery Murders", phase: "drafting", description: "A cozy mystery about a baker who finds a body in the proofing room.", show_on_profile: true },
      { external_id: "demo-tide", title: "Tide Tables (short story)", phase: "revising", description: "A quiet story about two sisters and a very old tide chart.", show_on_profile: true },
      { external_id: "demo-seed", title: "Seed Notes", phase: "planning", description: "Ideas for the next book, collected a line at a time.", show_on_profile: false },
      { external_id: "demo-marmalade", title: "The Marmalade Affair (set aside)", phase: "hibernating", description: "A first novel, put in a drawer until the right idea comes back.", show_on_profile: false },
    ];
    const { data: created, error: projectError } = await admin.from("writing_projects").insert(projects.map((p) => ({ ...p, member_id: memberId }))).select("id, external_id");
    if (projectError) throw new Error(`writing_projects: ${projectError.message}`);
    const projectId = (key: string) => created?.find((p) => p.external_id === key)?.id;
    const words = [820, 0, 640, 1100, 450, 0, 930, 760, 0, 1250, 520, 880, 0, 700, 960, 610, 0, 1040, 780, 890];
    const entries = words.flatMap((amount, i) => {
      if (amount === 0) return [];
      const lighthouse = projectId("demo-lighthouse");
      return lighthouse
        ? [{ member_id: memberId, project_id: lighthouse, entry_date: orgDate(-(words.length - i), now), measure: "words", mode: "delta", amount, tags: [] as string[] }]
        : [];
    });
    const tide = projectId("demo-tide");
    await seedWritingGoals(admin, memberId, now);
    await seedCheckinHistory(admin, memberId, now);
    if (tide) {
      for (const [daysAgo, amount] of [[12, 3], [9, 2], [5, 4], [2, 3]] as const) {
        entries.push({ member_id: memberId, project_id: tide, entry_date: orgDate(-daysAgo, now), measure: "pages", mode: "delta", amount, tags: [] });
      }
    }
    const { error: entriesError } = await admin.from("writing_progress_entries").insert(entries);
    if (entriesError) throw new Error(`writing_progress_entries: ${entriesError.message}`);
  }

  // Books with covers, alternate names, the demo member's profile links, and the newcomer's tour.
  await seedBooks(admin, now);
  await seedAliases(admin);
  if (memberEmail) {
    await seedProfileLinks(admin, memberEmail);
    await seedKajabiContact(admin, memberEmail, "demo-kajabi-maya", { instagram: "maya.writes.example", facebook: "maya.writes.example", x: "maya_writes_example" });
  }
  if (newcomerEmail) await seedNewcomerTour(admin, newcomerEmail);

  // The showcase community (docs/product/DEMO_AND_HELP.md, "Showcase seed"): Kajabi and Stripe copies, then the app's own
  // member processing; hiatuses, a program cohort and outreach on top of the processed members, then processing again so
  // status follows them; badges, flags and the showcase member's writing.
  await seedBillingInputs(admin, now);
  await processMembers(env);
  await seedMemberHistory(admin, now);
  await processMembers(env);
  await clearOutsidePhotos(admin);
  await seedShowcaseFlags(admin);
  await seedShowcaseBadges(admin, now);
  await seedShowcaseWriting(admin, now);

  // Hosting for members (the Hosting tab in My Prickles) is behind a feature flag that is off by default.
  const { error: hostingFlagError } = await admin.from("feature_flags").upsert({ feature_key: "hosting", enabled_globally: true }, { onConflict: "feature_key" });
  if (hostingFlagError) throw new Error(`feature_flags: ${hostingFlagError.message}`);

  // Link previews in Hub Chat are behind a flag (on for everyone in production).
  const { error: previewFlagError } = await admin.from("feature_flags").upsert({ feature_key: "chat_link_previews", enabled_globally: true }, { onConflict: "feature_key" });
  if (previewFlagError) throw new Error(`feature_flags: ${previewFlagError.message}`);

  // Chat: the features on, and a few days of conversation in four channels.
  await seedChat(admin, now, env.supabaseUrl);

  // Courses: the feature on, three invented ones in different states, and the demo member's progress.
  if (memberId) await seedCourses(admin, memberId, now);
  await seedShowcaseCourse(admin, now);

  // Chat videos (behind a feature flag that decides who can share): on for the demo, and one craft-talk message shares a lesson's video.
  const { error: chatVideosFlagError } = await admin.from("feature_flags").upsert({ feature_key: "chat_videos", enabled_globally: true }, { onConflict: "feature_key" });
  if (chatVideosFlagError) throw new Error(`feature_flags: ${chatVideosFlagError.message}`);
  await seedChatVideoShare(admin);

  // The Zoom room members see under "On air" (append-only: add only when the demo's isn't the latest).
  const { data: latest } = await admin.from("prickle_join_settings").select("join_url").order("effective_from", { ascending: false }).limit(1);
  if (latest?.[0]?.join_url !== DEMO_JOIN.url) {
    const { error } = await admin.from("prickle_join_settings").insert({
      join_url: DEMO_JOIN.url,
      meeting_id: DEMO_JOIN.meetingId,
      passcode: DEMO_JOIN.passcode,
      effective_from: new Date(now.getTime() - 365 * 86_400_000).toISOString(),
    });
    if (error) throw new Error(`prickle_join_settings: ${error.message}`);
  }

  // The calendar, as the importer would have stored it.
  const weekdayOfToday = new Date(`${orgDate(0, now)}T12:00:00Z`).getUTCDay();
  const cast = showcaseCast();
  const events = showcaseEvents(weekdayOfToday, demoEvents(weekdayOfToday), COMMUNITY.weeklyPattern, hostPool(cast), busyFrom(DEMO_EVENTS)).map((e) => {
    const start = zonedTimeToUtc(orgDate(e.dayOffset, now), e.startLocal, ORG_TIMEZONE);
    return {
      google_event_id: `demo-${e.key}`,
      summary: e.summary,
      start_time: start.toISOString(),
      end_time: new Date(start.getTime() + e.minutes * 60_000).toISOString(),
      raw_data: { demo: true },
    };
  });
  // The prickle running right now (see live-seed.ts): changes on every run, so it stays out of the weekly pattern.
  events.push(liveCalendarEvent(now));
  // The weekly prickles (one with a formatted description) and the invented Events items, which get no attendance.
  const eventItems = eventCalendarRows(now, orgDate);
  const weeklyRows = withFormattedDescription(events.map((e) => ({ ...e, description: null as string | null })), now);
  const { error: eventsError } = await admin.schema("bronze").from("calendar_events").upsert([...weeklyRows, ...eventItems], { onConflict: "google_event_id" });
  if (eventsError) throw new Error(`calendar_events: ${eventsError.message}`);
  // Demo events this seed no longer defines (an older cast, a changed pattern) go; processing then drops their prickles.
  const keep = new Set([...events, ...eventItems].map((e) => e.google_event_id));
  const { data: stale } = await admin.schema("bronze").from("calendar_events").select("google_event_id").like("google_event_id", "demo-%");
  const gone = (stale ?? []).map((e) => e.google_event_id).filter((id) => !keep.has(id));
  // In chunks: a changed pattern can leave a thousand ids, more than a request address holds.
  for (let i = 0; i < gone.length; i += 100) {
    const { error } = await admin.schema("bronze").from("calendar_events").delete().in("google_event_id", gone.slice(i, i + 100));
    if (error) throw new Error(`calendar_events cleanup: ${error.message}`);
  }

  // Bronze -> Silver with the real route (service role authorizes it, as in the API tests).
  const res = await fetch(`${env.appUrl}/api/process/calendar`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${env.serviceRoleKey}` },
    body: JSON.stringify({ fromDate: orgDate(-SHOWCASE_DAYS_BACK - 7, now), toDate: orgDate(45, now) }),
  }).catch((e) => {
    throw new Error(`Could not reach the demo app at ${env.appUrl}: start it with \`pnpm demo:app\` (${e.message})`);
  });
  if (!res.ok) throw new Error(`/api/process/calendar ${res.status}: ${await res.text()}`);
  console.log("Seeded:", await res.json());
  await seedGuestSpeaker(admin, now);
  await seedEventDetails(admin);
  await announceDemoEvents(admin);

  // Who came to the prickles that have ended: Zoom's record (Bronze), replaced on every run, then the real
  // attendance processing. The prickles must exist first, so this runs after the calendar is processed.
  const joinedAt = (daysAgo: number) => new Date(now.getTime() - daysAgo * 86_400_000);
  const people = [
    ...PERSONAS.filter((p) => p.joinedDaysAgo !== null).map((p) => ({ name: p.name, email: p.email, joinedAt: joinedAt(p.joinedDaysAgo ?? 0), rate: ATTENDANCE_RATE[p.email] ?? 0.5 })),
    ...FILLER_MEMBERS.map((f) => ({ name: f.name, email: f.email, joinedAt: joinedAt(f.joinedDaysAgo), rate: f.rate })),
    ...cast.filter((m) => m.rate > 0).map((m) => ({ name: m.name, email: m.email, joinedAt: joinedAt(m.joinedDaysAgo), rate: m.rate })),
  ];
  const slots = events.map((e) => ({ key: e.google_event_id.slice("demo-".length), summary: e.summary, start: new Date(e.start_time), end: new Date(e.end_time) }));
  const zoom = admin.schema("bronze").from("zoom_attendees");
  const { error: clearError } = await zoom.delete().like("topic", `${DEMO_TOPIC_PREFIX}%`);
  if (clearError) throw new Error(`zoom_attendees clear: ${clearError.message}`);
  const demoMember = PERSONAS.find((p) => p.key === "member");
  const meetingId = DEMO_JOIN.meetingId.replace(/\s/g, "");
  // How many come to each prickle is decided (`targetAttendance`): most draw 3 to 6, Educational ones 10 to 20, the night ones 1 to 3. Who comes is drawn by
  // weight, so regulars come more often than the rest, and a member who has hiatus or has drifted away (a tiny rate) comes to none.
  // The demo member is a regular of her few weeks, so her attendance history and streaks have something in them.
  const weighted = people.map((p) => ({ ...p, rate: p.rate < 0.05 ? 0 : p.email === demoMember?.email ? 2.5 : 1 + p.rate * 0.3 }));
  const generated = attendanceRows(slots, weighted, now, meetingId, undefined, (slot) => targetAttendance(slot.key, slot.summary) ?? undefined);
  const rows = demoMember ? withLapsedStreak(generated, slots, demoMember, now) : generated;
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await admin.schema("bronze").from("zoom_attendees").insert(rows.slice(i, i + 500));
    if (error) throw new Error(`zoom_attendees: ${error.message}`);
  }
  const attendance = await fetch(`${env.appUrl}/api/process/attendance`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${env.serviceRoleKey}` },
    body: JSON.stringify({ fromDate: orgDate(-SHOWCASE_DAYS_BACK - 7, now), toDate: orgDate(1, now) }),
  });
  if (!attendance.ok) throw new Error(`/api/process/attendance ${attendance.status}: ${await attendance.text()}`);
  // Live states: the room is lit, and the running prickle is on the demo member's calendar so check-in is offered.
  await seedLiveRoom(admin, now);
  if (memberId) await addLivePrickleToCalendar(admin, memberId);
  console.log(`Attendance: ${rows.length} Zoom rows processed`, await attendance.json());
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  seed().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
