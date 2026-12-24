"use server";

import { createClient } from "@/lib/supabase/server";
import { createRepos } from "@/lib/data/repos";
import { getCurrentUser } from "@/lib/auth";
import { getEffectiveIdentity } from "@/lib/sudo";
import { revalidatePath } from "next/cache";
import { safeUrl } from "@/lib/url";
import { validateAwardInput } from "@/lib/awardValidation";
import { celebrateNewAward } from "@/lib/slack";

import { isVisibility, type Visibility } from "@/lib/writing-visibility";
import { actionOutcome, withAction } from "@/lib/analytics/server";
export interface AwardInput {
  /** Who can see it; left out, a new award is public (like a book) and an edited one keeps its level. */
  visibility?: Visibility;
  awardName: string;
  category?: string;
  workTitle: string;
  bookId?: string | null;
  projectId?: string | null;
  awardDate: string;
  url?: string;
  notes?: string;
}

export interface MyAwardRow {
  id: string;
  awardName: string;
  category: string | null;
  workTitle: string;
  bookId: string | null;
  projectId: string | null;
  awardDate: string;
  url: string | null;
  notes: string | null;
  visibility: Visibility;
}

type IdentityContext =
  | { error: string }
  | {
      supabase: Awaited<ReturnType<typeof createClient>>;
      effectiveIdentity: NonNullable<Awaited<ReturnType<typeof getEffectiveIdentity>>>;
    };

/**
 * The stored fields of an award from what the member typed. The level is the member's own choice: staff acting as the
 * member (sudo) can add or fix an award but never change who sees it, so it is left out for them.
 */
function awardFields(input: AwardInput, isSudo: boolean) {
  return {
    ...(input.visibility && !isSudo ? { visibility: input.visibility } : {}),
    award_name: input.awardName.trim(),
    category: input.category?.trim() || null,
    work_title: input.workTitle.trim(),
    book_id: input.bookId || null,
    project_id: input.projectId || null,
    award_date: input.awardDate,
    url: safeUrl(input.url),
    notes: input.notes?.trim() || null,
  };
}

async function requireIdentity(): Promise<IdentityContext> {
  const supabase = await createClient();
  const user = await getCurrentUser();
  if (!user) return { error: "Not authenticated" };

  const effectiveIdentity = await getEffectiveIdentity(user);
  if (!effectiveIdentity) return { error: "No member record" };

  return { supabase, effectiveIdentity };
}

/** The acting member's own awards, for the "My Awards" panel on the Projects page. */
export async function getMyAwards(): Promise<MyAwardRow[]> {
  const ctx = await requireIdentity();
  if ("error" in ctx) return [];
  const { supabase, effectiveIdentity } = ctx;

  const awards = await createRepos(supabase).awards.ofMember(effectiveIdentity.memberId, effectiveIdentity.memberId);

  return awards.map((row) => ({
    id: row.id,
    awardName: row.award_name,
    category: row.category,
    workTitle: row.work_title,
    bookId: row.book_id,
    projectId: row.project_id,
    awardDate: row.award_date,
    url: row.url,
    notes: row.notes,
    visibility: row.visibility,
  }));
}

async function addAwardImpl(input: AwardInput): Promise<{ success: true } | { error: string }> {
  const ctx = await requireIdentity();
  if ("error" in ctx) return ctx;
  const { supabase, effectiveIdentity } = ctx;

  const validationError = validateAwardInput(input);
  if (validationError) return { error: validationError };

  try {
    await createRepos(supabase).awards.add({ member_id: effectiveIdentity.memberId, ...awardFields(input, effectiveIdentity.isSudo) });
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }

  // Fire-and-forget: a Slack outage must never block the win from being recorded.
  celebrateNewAward({
    awardName: input.awardName.trim(),
    workTitle: input.workTitle.trim(),
    memberId: effectiveIdentity.memberId,
    memberName: effectiveIdentity.memberDisplayName ?? effectiveIdentity.memberName,
    url: safeUrl(input.url),
  }).catch((err) => console.error("New award Slack notification failed:", err));

  revalidatePath("/projects", "layout");
  revalidatePath("/awards");
  return { success: true };
}

async function updateAwardImpl(
  awardId: string,
  input: AwardInput
): Promise<{ success: true } | { error: string }> {
  const ctx = await requireIdentity();
  if ("error" in ctx) return ctx;
  const { supabase, effectiveIdentity } = ctx;

  const validationError = validateAwardInput(input);
  if (validationError) return { error: validationError };

  // RLS scopes this to the acting member's own rows (or an admin's, during sudo) -- a zero-row
  // result means the id didn't belong to them, not a silent no-op.
  try {
    if (!(await createRepos(supabase).awards.update(awardId, awardFields(input, effectiveIdentity.isSudo)))) return { error: "Award not found" };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }

  revalidatePath("/projects", "layout");
  revalidatePath("/awards");
  return { success: true };
}

/**
 * A member sets who can see one of their awards: only them, other members, or everyone (the author says it may be published).
 * Saved the moment they click the lock, house or globe, like a book's level. Never in sudo (staff acting as the member can
 * look, not change what the member shares), and only the member's own live award. "No change" writes nothing.
 */
async function setAwardVisibilityImpl(awardId: string, level: string): Promise<{ success: true } | { error: string }> {
  const ctx = await requireIdentity();
  if ("error" in ctx) return ctx;
  const { supabase, effectiveIdentity } = ctx;
  if (effectiveIdentity.isSudo) return { error: "Only the member can change who sees their award." };
  if (!awardId) return { error: "Award not found" };
  if (!isVisibility(level)) return { error: "That choice is not available." };

  try {
    const awards = createRepos(supabase).awards;
    // Only the acting member's own awards are listed here, so someone else's is "not found", never a silent write.
    const award = (await awards.ofMember(effectiveIdentity.memberId, effectiveIdentity.memberId)).find((a) => a.id === awardId);
    if (!award) return { error: "Award not found" };
    if (award.visibility === level) return { success: true };
    const { id: _id, ...fields } = award;
    if (!(await awards.update(awardId, { ...fields, visibility: level }))) return { error: "Award not found" };
  } catch (error) {
    console.error("awards.setVisibility failed", error instanceof Error ? error.message : String(error));
    return { error: "We couldn't save that. Please try again in a moment." };
  }

  revalidatePath("/projects", "layout");
  revalidatePath("/awards");
  revalidatePath(`/members/${effectiveIdentity.memberId}`);
  return { success: true };
}

async function deleteAwardImpl(awardId: string): Promise<{ success: true } | { error: string }> {
  const ctx = await requireIdentity();
  if ("error" in ctx) return ctx;
  const { supabase } = ctx;

  // Soft delete: the row stays until the member asks us to remove it (/privacy).
  try {
    if (!(await createRepos(supabase).awards.remove(awardId))) return { error: "Award not found" };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }

  revalidatePath("/projects", "layout");
  revalidatePath("/awards");
  return { success: true };
}

// Usage analytics: each action records whether it worked (src/lib/analytics/server.ts).
export async function addAward(...args: Parameters<typeof addAwardImpl>): ReturnType<typeof addAwardImpl> {
  return withAction("award_added", () => addAwardImpl(...args));
}

export async function updateAward(...args: Parameters<typeof updateAwardImpl>): ReturnType<typeof updateAwardImpl> {
  return withAction("award_edited", () => updateAwardImpl(...args));
}

export async function deleteAward(...args: Parameters<typeof deleteAwardImpl>): ReturnType<typeof deleteAwardImpl> {
  return withAction("award_deleted", () => deleteAwardImpl(...args));
}

// Whether it worked, and the level chosen (a fixed word, never anything the member wrote).
export async function setAwardVisibility(...args: Parameters<typeof setAwardVisibilityImpl>): ReturnType<typeof setAwardVisibilityImpl> {
  return withAction("award_visibility_set", () => setAwardVisibilityImpl(...args), (result) => ({
    ...actionOutcome(result),
    detail: isVisibility(args[1]) ? args[1] : undefined,
  }));
}
