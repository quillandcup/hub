"use server";

import { joinAt, loadPrickleJoinSettings, type PrickleJoin } from "@/lib/prickle-join";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/auth";
import { getEffectiveIdentity } from "@/lib/sudo";
import {
  EMPTY_CHECKIN,
  validateCheckin,
  WEB_FREQUENT_EMOTIONS,
  withHalf,
  type CheckinInput,
  type Emotion,
} from "@/lib/prickle-checkins";
import { resolveAnsweredCheckinNotifications } from "@/lib/prickle-checkin-dms";
import { answeredHalves, closeCheckinDmsAfterResponse } from "@/lib/prickle-checkin-dm-close";
import { prickleTitle as nameOfPrickle } from "@/lib/domain/prickle";
import { createRepos } from "@/lib/data/repos";
import { getUserTimezonePreference } from "@/lib/timezone";
import { ORG_TIMEZONE } from "@/lib/config";
import { localDateOf } from "@/lib/prickle-writing";
import { isNoCheckoutPhase, progressMeasureFor, progressQuestion, type WritingMeasure } from "@/lib/writing-projects";

import { withAction } from "@/lib/analytics/server";
export type SaveCheckinResult = { success: true } | { error: string };

/**
 * The effective member's check-in for a prickle, or null if they haven't made one. Works in sudo:
 * admins can read every check-in (migration 20261003000000), so an admin browsing as a member
 * sees that member's answers.
 */
export async function getMyCheckin(prickleId: string): Promise<CheckinInput | null> {
  const user = await getCurrentUser();
  if (!user) return null;
  const identity = await getEffectiveIdentity(user);
  if (!identity) return null;

  const supabase = await createClient();
  // A failed read shows as no check-in, like before; the page still renders.
  return createRepos(supabase)
    .prickleActivity.checkinOf(identity.memberId, prickleId)
    .catch((error) => {
      console.error("[prickle-checkins] Loading check-in failed", { prickleId, error });
      return null;
    });
}

/** Every check-in the effective member has saved, by prickle id (paginated: it grows with every prickle). */
export async function getMyCheckins(): Promise<Record<string, CheckinInput>> {
  const user = await getCurrentUser();
  if (!user) return {};
  const identity = await getEffectiveIdentity(user);
  if (!identity) return {};

  const supabase = await createClient();
  const checkins = await createRepos(supabase)
    .prickleActivity.checkinsOf(identity.memberId)
    .catch((error) => {
      console.error("[prickle-checkins] Loading check-ins failed", error);
      return new Map<string, CheckinInput>();
    });
  return Object.fromEntries(checkins);
}

/** The effective member's most named feelings, most used first, for the feeling picker. A failed read shows none. */
export async function getMyFrequentEmotions(): Promise<Emotion[]> {
  const user = await getCurrentUser();
  if (!user) return [];
  const identity = await getEffectiveIdentity(user);
  if (!identity) return [];

  const supabase = await createClient();
  return createRepos(supabase)
    .prickleActivity.frequentEmotions([identity.memberId], WEB_FREQUENT_EMOTIONS)
    .then((byMember) => byMember.get(identity.memberId) ?? [])
    .catch((error) => {
      console.error("[prickle-checkins] Loading frequent feelings failed", error);
      return [];
    });
}

/** One project the check-out asks "how much did you get done?" about. */
export interface CheckoutProject {
  id: string;
  title: string;
  /** Complete, published or hibernating (NO_CHECKOUT_PHASES): the check-out folds these away. */
  finished: boolean;
  measure: WritingMeasure;
  /** e.g. "How many words did you write on The Hedgehog's Journey during Monday Progress Prickle with Jenn P?" */
  question: string;
  /** What's already logged against this prickle for the project, e.g. "+500 Words". Nothing is asked again; a single "add N" entry in the project's measure can be changed here. */
  logged: { id: string; amount: number; measure: WritingMeasure; mode: "delta" | "set_total" }[];
}

export interface CheckModalData {
  prickleTitle: string;
  /** The prickle's local date, for the progress entries the check-out logs. */
  entryDate: string;
  hasStarted: boolean;
  /** Whether the member has an active writing goal; without one the check-out shows a tip to set one. */
  hasGoals: boolean;
  checkin: CheckinInput | null;
  /** The member's most named feelings, most used first (the picker's "Frequently used"). */
  frequentEmotions: Emotion[];
  /** False in sudo: an admin sees the answers but nothing is saved on the member's behalf. */
  canEdit: boolean;
  /** The Zoom room's link and passcode (src/lib/prickle-join.ts), when configured. */
  join: PrickleJoin | null;
  projects: CheckoutProject[];
}

/** Recent entries scanned for the measure a project was last logged in (no pagination needed: it's a recency hint). */
const RECENT_ENTRIES = 50;

/**
 * Everything the check-in / check-out modal shows for one prickle: the saved answers and, for the
 * check-out, a progress question per project (worded for the measure it's tracked in). Null if the
 * prickle doesn't exist or there's no member record.
 */
export async function getCheckModalData(prickleId: string): Promise<CheckModalData | null> {
  const user = await getCurrentUser();
  if (!user || typeof prickleId !== "string" || !prickleId) return null;
  const identity = await getEffectiveIdentity(user);
  if (!identity) return null;

  const supabase = await createClient();
  const memberId = identity.memberId;
  const repos = createRepos(supabase);
  const [prickle, checkin, frequentEmotions, projectRows, goalRows, recentRows, loggedRows, tzPref] = await Promise.all([
    repos.prickles.byId(prickleId),
    getMyCheckin(prickleId),
    getMyFrequentEmotions(),
    repos.writing.activeProjects(memberId),
    repos.writing.activeGoalMeasures(memberId),
    repos.writing.recentEntryMeasures(memberId, RECENT_ENTRIES),
    repos.writing.prickleEntries(memberId, prickleId),
    getUserTimezonePreference(),
  ]);
  if (!prickle) return null;

  const timeZone = tzPref === "browser" ? ORG_TIMEZONE : tzPref;
  const prickleTitle = nameOfPrickle(prickle);
  const byProject = <T extends { project_id: string }>(rows: T[] | null) => {
    const map = new Map<string, T[]>();
    for (const row of rows ?? []) map.set(row.project_id, [...(map.get(row.project_id) ?? []), row]);
    return map;
  };
  const goals = byProject(goalRows as { project_id: string; measure: WritingMeasure }[]);
  const recent = byProject(recentRows as { project_id: string; measure: WritingMeasure }[]);
  const logged = byProject(loggedRows as { id: string; project_id: string; measure: WritingMeasure; mode: "delta" | "set_total"; amount: number }[]);

  const projects = projectRows.map((p) => {
    const measure = progressMeasureFor(
      (goals.get(p.id) ?? []).map((g) => g.measure),
      (recent.get(p.id) ?? []).map((e) => e.measure)
    );
    return {
      id: p.id as string,
      title: p.title as string,
      finished: isNoCheckoutPhase(p.phase),
      measure,
      question: progressQuestion(measure, p.title, prickleTitle),
      logged: (logged.get(p.id) ?? []).map((e) => ({ id: e.id, amount: Number(e.amount), measure: e.measure, mode: e.mode })),
    };
  });

  return {
    prickleTitle,
    entryDate: localDateOf(prickle.startTime, timeZone),
    hasStarted: new Date(prickle.startTime).getTime() <= Date.now(),
    hasGoals: goalRows.length > 0,
    checkin,
    frequentEmotions,
    canEdit: !identity.isSudo,
    join: joinAt(await loadPrickleJoinSettings(createRepos(supabase)), prickle.startTime),
    projects,
  };
}

/**
 * The check-in for a prickle as the Log Progress modal needs it: the saved answers (if any) and
 * whether the member may change them -- not in sudo, where saveCheckin refuses.
 */
export async function getCheckinForLogging(
  prickleId: string
): Promise<{ checkin: CheckinInput | null; canEdit: boolean; frequentEmotions: Emotion[] }> {
  const user = await getCurrentUser();
  if (!user) return { checkin: null, canEdit: false, frequentEmotions: [] };
  const identity = await getEffectiveIdentity(user);
  if (!identity) return { checkin: null, canEdit: false, frequentEmotions: [] };
  const [checkin, frequentEmotions] = await Promise.all([getMyCheckin(prickleId), getMyFrequentEmotions()]);
  return { checkin, canEdit: !identity.isSudo, frequentEmotions };
}

/**
 * Save (or, when every answer is cleared, soft-delete) the signed-in member's check-in for a prickle.
 * Refused in sudo: a check-in is the member's own answers, so nobody records them on someone's
 * behalf (RLS also keeps writes owner-only, resolving the member from the session).
 */
async function saveCheckinImpl(prickleId: string, input: CheckinInput): Promise<SaveCheckinResult> {
  const user = await getCurrentUser();
  if (!user) return { error: "Not authenticated" };
  const identity = await getEffectiveIdentity(user);
  if (!identity) return { error: "No member record" };
  if (identity.isSudo) return { error: "Check-ins aren't available in sudo mode." };

  if (typeof prickleId !== "string" || !prickleId) return { error: "Invalid prickle" };
  const validationError = validateCheckin(input);
  if (validationError) return { error: validationError };

  const supabase = await createClient();
  const error = await createRepos(supabase)
    .prickleActivity.saveCheckin(identity.memberId, prickleId, input, "web")
    .then(() => null, (e: unknown) => e);
  if (error) {
    console.error("[prickle-checkins] Saving check-in failed", { member: identity.memberId, prickleId, error });
    return { error: "Couldn't save your check-in — please try again." };
  }
  await resolveAnsweredCheckinNotifications(createRepos(supabase), identity.memberId, prickleId, input);
  // The same for the Slack DM: collapsed to the closed note and marked read, once the response is out.
  closeCheckinDmsAfterResponse({ memberId: identity.memberId, prickleId, halves: answeredHalves(input) });

  revalidateCheckinPages(prickleId);
  return { success: true };
}

/** Which half of the check-in a modal edits. */
export type CheckinHalf = "checkin" | "checkout";

/**
 * Saves one half of the check-in (check-in: mood, feeling and intention; check-out: got what they
 * came for, mood and feeling), merged into what's saved now so the other half, answered meanwhile in Slack or another
 * tab, isn't overwritten.
 */
async function saveCheckinHalfImpl(
  prickleId: string,
  half: CheckinHalf,
  answers: Partial<CheckinInput>
): Promise<SaveCheckinResult> {
  if (half !== "checkin" && half !== "checkout") return { error: "Invalid check-in" };
  const latest = (await getMyCheckin(prickleId)) ?? EMPTY_CHECKIN;
  return saveCheckinImpl(prickleId, withHalf(latest, half, answers ?? {}));
}

/** The check-in/out modal lives on My Prickles' history tab; the prickle page shows a summary. */
function revalidateCheckinPages(prickleId: string) {
  revalidatePath("/my-prickles", "layout");
  revalidatePath(`/prickles/${prickleId}`);
}

// Usage analytics: each action records whether it worked (src/lib/analytics/server.ts).
export async function saveCheckinHalf(...args: Parameters<typeof saveCheckinHalfImpl>): ReturnType<typeof saveCheckinHalfImpl> {
  return withAction("checkin_half_saved", () => saveCheckinHalfImpl(...args));
}

// Usage analytics: each action records whether it worked (src/lib/analytics/server.ts).
export async function saveCheckin(...args: Parameters<typeof saveCheckinImpl>): ReturnType<typeof saveCheckinImpl> {
  return withAction("checkin_saved", () => saveCheckinImpl(...args));
}
