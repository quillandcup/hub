"use server";

import { revalidatePath } from "next/cache";
import { requireActionPermission } from "@/lib/admin-auth";
import { withAction } from "@/lib/analytics/server";
import { clock } from "@/lib/clock";
import { easternDay } from "@/lib/billing-reconciliation";
import { getRepos } from "@/lib/data/server";
import { isId } from "@/lib/ids";
import { recomputeMemberStatus } from "@/lib/member-status";
import type { Repos } from "@/lib/data/repos";
import { cleanSponsoredInput, sponsoredInputError, type SponsoredAccessInput } from "@/lib/sponsored-access";

export type SponsoredAccessResult = { ok: true; id?: string } | { ok: false; error: string };

const RECONCILIATION = "/admin/hygiene/reconciliation";
const memberPath = (memberId: string) => `/admin/members/${memberId}`;

const SAVE_FAILED = "Couldn't save. Try again.";

/** A sponsored access id (Tier 2, `spon_`: never in a URL, so not in `ID_PREFIXES`). */
const isSponsoredId = (id: unknown): id is string => typeof id === "string" && /^spon_[1-9A-HJ-NP-Za-km-z]{12}$/.test(id);

const today = () => easternDay(new Date(clock.now()).toISOString());

/** The input, checked the same way the form checks it, plus what only the server knows: the giver exists. */
async function validated(memberId: string, raw: unknown): Promise<{ input: SponsoredAccessInput } | { error: string }> {
  const input = cleanSponsoredInput(raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null);
  const problem = sponsoredInputError(input, memberId);
  if (problem) return { error: problem };
  if (input.giverMemberId) {
    if (!isId(input.giverMemberId, "mbr")) return { error: "Choose the member who gave it." };
    const [giver] = await (await getRepos()).members.byIds([input.giverMemberId]);
    if (!giver) return { error: "The giver is not a member any more. Choose them again." };
  }
  return { input };
}

/**
 * After a write: a membership period makes its member active (src/lib/membership-coverage.ts), so the cached
 * `members.status` is recomputed at once rather than at the next members reprocess. A failure there is logged, not
 * reported: the row is saved, and the reprocess corrects the status.
 */
const refresh = async (repos: Repos, memberId: string) => {
  try {
    await recomputeMemberStatus(repos, memberId);
  } catch (error) {
    console.error("[sponsored-access] status recompute failed:", error instanceof Error ? error.message : error);
  }
  revalidatePath(memberPath(memberId), "layout");
  revalidatePath(RECONCILIATION, "layout");
};

async function addImpl(userId: string, memberId: string, raw: unknown): Promise<SponsoredAccessResult> {
  if (!isId(memberId, "mbr")) return { ok: false, error: "Member not found." };
  try {
    const repos = await getRepos();
    if (!(await repos.members.byId(memberId))) return { ok: false, error: "Member not found." };
    const checked = await validated(memberId, raw);
    if ("error" in checked) return { ok: false, error: checked.error };
    const id = await repos.sponsoredAccess.add(memberId, checked.input, userId);
    await refresh(repos, memberId);
    return { ok: true, id };
  } catch (error) {
    console.error("[sponsored-access] add failed:", error instanceof Error ? error.message : error);
    return { ok: false, error: SAVE_FAILED };
  }
}

async function updateImpl(id: string, raw: unknown): Promise<SponsoredAccessResult> {
  if (!isSponsoredId(id)) return { ok: false, error: "Not found. Reload the page." };
  try {
    const repos = await getRepos();
    const existing = await repos.sponsoredAccess.byId(id);
    if (!existing) return { ok: false, error: "Not found. Reload the page." };
    const checked = await validated(existing.memberId, raw);
    if ("error" in checked) return { ok: false, error: checked.error };
    await repos.sponsoredAccess.update(id, checked.input);
    await refresh(repos, existing.memberId);
    return { ok: true, id };
  } catch (error) {
    console.error("[sponsored-access] update failed:", error instanceof Error ? error.message : error);
    return { ok: false, error: SAVE_FAILED };
  }
}

async function endImpl(id: string): Promise<SponsoredAccessResult> {
  if (!isSponsoredId(id)) return { ok: false, error: "Not found. Reload the page." };
  try {
    const repos = await getRepos();
    const existing = await repos.sponsoredAccess.byId(id);
    if (!existing) return { ok: false, error: "Not found. Reload the page." };
    if (existing.covers !== "membership" || !existing.startsOn) return { ok: false, error: "Only a membership period can be ended." };
    const day = today();
    if (existing.startsOn > day) return { ok: false, error: "It hasn't started yet. Delete it instead." };
    if (existing.endsOn !== null && existing.endsOn <= day) return { ok: false, error: `It already ended on ${existing.endsOn}.` };
    await repos.sponsoredAccess.end(id, day);
    await refresh(repos, existing.memberId);
    return { ok: true, id };
  } catch (error) {
    console.error("[sponsored-access] end failed:", error instanceof Error ? error.message : error);
    return { ok: false, error: "Couldn't end it. Try again." };
  }
}

async function deleteImpl(id: string): Promise<SponsoredAccessResult> {
  if (!isSponsoredId(id)) return { ok: false, error: "Not found. Reload the page." };
  try {
    const repos = await getRepos();
    const existing = await repos.sponsoredAccess.byId(id);
    if (!existing) return { ok: true };
    await repos.sponsoredAccess.remove(id);
    // A comped or gifted ticket the attendee row still holds from before tickets moved here would come back as the fallback.
    if (existing.covers === "event" && existing.eventId && existing.kind !== "scholarship") await repos.events.clearLegacySponsoredTicket(existing.eventId, existing.memberId);
    await refresh(repos, existing.memberId);
    return { ok: true };
  } catch (error) {
    console.error("[sponsored-access] delete failed:", error instanceof Error ? error.message : error);
    return { ok: false, error: "Couldn't delete it. Try again." };
  }
}

// Usage analytics: each action records whether it worked (src/lib/analytics/server.ts). Every write goes through the
// signed-in person's own client, so the Activity Log names them (the table is admin only by row-level security).
// Docs: docs/architecture/BILLING_RECONCILIATION.md, "Sponsored access".

/** Records who paid for a member's access: a membership period or one purchase, complimentary or a gift from another member. */
export async function addSponsoredAccess(memberId: string, input: Partial<SponsoredAccessInput>): Promise<SponsoredAccessResult> {
  const auth = await requireActionPermission("members.sponsored_access.write");
  if (!auth.ok) return { ok: false, error: auth.error };
  return withAction("sponsored_access_added", () => addImpl(auth.user.id, memberId, input));
}

/** Changes what was recorded (dates, who paid, the giver, what it was in exchange for, the note). */
export async function updateSponsoredAccess(id: string, input: Partial<SponsoredAccessInput>): Promise<SponsoredAccessResult> {
  const auth = await requireActionPermission("members.sponsored_access.write");
  if (!auth.ok) return { ok: false, error: auth.error };
  return withAction("sponsored_access_changed", () => updateImpl(id, input));
}

/** Ends a membership period today (Eastern): from tomorrow the member pays again. */
export async function endSponsoredAccess(id: string): Promise<SponsoredAccessResult> {
  const auth = await requireActionPermission("members.sponsored_access.write");
  if (!auth.ok) return { ok: false, error: auth.error };
  return withAction("sponsored_access_ended", () => endImpl(id));
}

/** Deletes a row recorded by mistake. Nothing to delete is not an error. */
export async function deleteSponsoredAccess(id: string): Promise<SponsoredAccessResult> {
  const auth = await requireActionPermission("members.sponsored_access.write");
  if (!auth.ok) return { ok: false, error: auth.error };
  return withAction("sponsored_access_deleted", () => deleteImpl(id));
}
