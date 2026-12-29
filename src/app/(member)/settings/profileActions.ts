"use server";

import { createRepos } from "@/lib/data/repos";
import { after } from "next/server";
import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { createServiceRoleClient } from "@/lib/supabase/service";
import { getCurrentUser, type AuthUser } from "@/lib/auth";
import { getEffectiveIdentity } from "@/lib/sudo";
import { triggerReprocessing } from "@/lib/processing/trigger";
import { createKajabiClient } from "@/lib/kajabi/client";
import { refreshKajabiContactInBronze } from "@/lib/kajabi/contact-refresh";
import {
  INSTAGRAM_CUSTOM_FIELD_HANDLE,
  parseInstagramInput,
  resolveInstagramUrl,
  toSocialUrl,
} from "@/lib/kajabi/profile-fields";
import { CLEARED, applyProfileOverride, nextOverrideValue, type ProfileFields } from "@/lib/member-profile-overrides";
import { FACEBOOK_BASE_URL, X_BASE_URL, parseBioInput, parseFacebookInput, parseXInput } from "@/lib/social-links";
import { normalizeTopics } from "@/lib/ask-me-about";
import { SUPPORT_EMAIL } from "@/lib/config";
import type { ProfileVisibilities } from "@/lib/profile-visibility";
import { photoSource, type PhotoSource } from "@/lib/members/photo";

import { actionOutcome, withAction } from "@/lib/analytics/server";
/**
 * Member self-service for the public profile shown on /members/[id].
 *
 * Two ownership models, both ending in the normal member processing
 * (/api/process/members) so Silver `members` is never written directly:
 *
 * - Instagram: Kajabi owns it (the contact "Instagram Handle" custom field,
 *   which wins over the member-directory socials.instagram). Edits go
 *   Kajabi → Bronze (targeted single-contact refresh) → Silver.
 * - Bio / Facebook / X: Kajabi's API can't write customer public_bio/socials,
 *   so the Hub owns member edits to these in member_profile_overrides (Local
 *   layer, RLS: own row or admin). Per field: never set (NULL) follows
 *   Kajabi, a Hub value wins, and a field the member cleared ('') shows
 *   nothing. Kajabi's member directory is allowed to drift (product decision).
 *
 * Sudo: allowed — edits apply to the sudo'd member (effective identity), same
 * as the other Settings identity actions. The admin's own session does the
 * override write (RLS is_admin() branch) and is recorded in updated_by.
 * Logged with the acting mode so it's traceable in Vercel logs.
 */

export interface ProfileDetails {
  bio: string | null;
  facebookUrl: string | null;
  twitterUrl: string | null;
}

export interface ProfileSettings {
  memberId: string;
  /** False when the member has no Kajabi contact (e.g. staff-only records) — Instagram isn't editable. */
  kajabiLinked: boolean;
  /**
   * The Instagram link the profile shows, like Facebook / X: the "Instagram Handle" contact
   * custom field, else the member-directory Instagram (socials.instagram), the same fallback
   * member processing uses, and nothing if the member cleared it.
   */
  instagramUrl: string | null;
  /** Bio / Facebook / X as the profile will show them (member override, else Kajabi). */
  details: ProfileDetails;
  /** "Ask me about ..." topics (member_ask_me_about; Hub-only, no Kajabi sync). */
  askMeAbout: string[];
  /** Who can see each item: private, community or public (`src/lib/profile-visibility.ts`); community until the member changes one. */
  visibilities: ProfileVisibilities;
  /** The photo the member has now and where it comes from; `canChange` is false while staff look as the member (sudo). */
  photo: { name: string; url: string | null; source: PhotoSource; canChange: boolean };
  /** A saved change hasn't reached the profile yet (member processing still running). */
  syncPending: boolean;
  /** Listed in other members' "Who's coming" on upcoming prickles they committed to or added to their calendar (no member_roster_opt_outs row). */
  showInRoster: boolean;
}

type ProfileContext =
  | { error: string }
  | {
      user: AuthUser;
      supabase: Awaited<ReturnType<typeof createClient>>;
      service: SupabaseClient;
      effectiveIdentity: NonNullable<Awaited<ReturnType<typeof getEffectiveIdentity>>>;
    };

async function requireIdentity(): Promise<ProfileContext> {
  const supabase = await createClient();
  const user = await getCurrentUser();
  if (!user) return { error: "Not authenticated" };

  const effectiveIdentity = await getEffectiveIdentity(user, { allowCourseOnly: true });
  if (!effectiveIdentity) return { error: "No member record" };

  return { user, supabase, service: createServiceRoleClient(), effectiveIdentity };
}

type Ctx = Exclude<ProfileContext, { error: string }>;

function nonBlank(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

interface KajabiProfileSnapshot {
  instagramHandle: string | null;
  socialsInstagram: string | null;
  /** Kajabi-derived bio/Facebook/X, mapped exactly like /api/process/members. */
  kajabiDetails: ProfileFields;
}

const EMPTY_DETAILS: ProfileFields = { bio: null, instagram_url: null, facebook_url: null, twitter_url: null };

/**
 * Read this member's Kajabi profile state from Bronze. Mirrors how
 * /api/process/members picks the customer (latest updated_at_kajabi across
 * the canonical email and its active aliases). Service role: Bronze and the
 * alias table aren't member-readable; every query is scoped to this member.
 */
async function loadKajabiProfileSnapshot(
  service: SupabaseClient,
  kajabiId: string,
  memberEmail: string
): Promise<KajabiProfileSnapshot> {
  const aliases = await createRepos(service).aliases.activeEmailsFor(memberEmail);
  const emails = [memberEmail, ...aliases].map((e) => e.toLowerCase());

  const billing = createRepos(service).billing;
  const [contactData, customers] = await Promise.all([
    billing.kajabiContactData(kajabiId),
    billing.kajabiCustomerProfilesByEmail(emails),
  ]);
  const contact = contactData as { attributes?: Record<string, string | null | undefined> } | null;

  type CustomerRow = {
    data: {
      attributes?: {
        public_bio?: string | null;
        socials?: { instagram?: string | null; facebook?: string | null; twitter?: string | null } | null;
      };
    } | null;
    updated_at_kajabi: string;
  };
  const latestCustomer = (customers as CustomerRow[]).reduce<CustomerRow | null>(
    (latest, row) => (!latest || row.updated_at_kajabi > latest.updated_at_kajabi ? row : latest),
    null
  );
  const attrs = latestCustomer?.data?.attributes;

  return {
    instagramHandle: nonBlank(contact?.attributes?.[INSTAGRAM_CUSTOM_FIELD_HANDLE]),
    socialsInstagram: nonBlank(attrs?.socials?.instagram),
    kajabiDetails: {
      bio: attrs?.public_bio || null,
      instagram_url: resolveInstagramUrl(
        contact?.attributes?.[INSTAGRAM_CUSTOM_FIELD_HANDLE],
        attrs?.socials?.instagram
      ),
      facebook_url: toSocialUrl(FACEBOOK_BASE_URL, attrs?.socials?.facebook),
      twitter_url: toSocialUrl(X_BASE_URL, attrs?.socials?.twitter),
    },
  };
}

/** The member's own columns, as `{ data, error }` like the other loaders here (a failed read is an error, not "no member"). */
async function loadMember(ctx: Ctx) {
  try {
    const [profile, member] = await Promise.all([
      createRepos(ctx.service).members.profile(ctx.effectiveIdentity.memberId),
      createRepos(ctx.service).members.byId(ctx.effectiveIdentity.memberId),
    ]);
    const data = profile && {
      photo_url: member?.photoUrl ?? null,
      shown_name: member?.displayName?.trim() || member?.name || "",
      email: profile.email,
      kajabi_id: profile.kajabiId,
      bio: profile.bio,
      instagram_url: profile.instagramUrl,
      facebook_url: profile.facebookUrl,
      twitter_url: profile.twitterUrl,
    };
    return { data, error: null };
  } catch (err) {
    return { data: null, error: { message: err instanceof Error ? err.message : "Couldn't load your profile" } };
  }
}

/** Read through the caller's own session, so RLS scopes it to their row (or an admin's sudo target). */
async function loadOverride(ctx: Ctx) {
  try {
    return { data: await createRepos(ctx.supabase).memberStatus.profileOverrideOf(ctx.effectiveIdentity.memberId), error: null };
  } catch (error) {
    return { data: null, error };
  }
}

/** The member's own topics and who can see them (the table, not what others may see: Settings is the owner's, or an admin's in sudo). */
async function loadAskMeAbout(ctx: Ctx) {
  try {
    return { data: await createRepos(ctx.supabase).memberProfile.askMeAboutOf(ctx.effectiveIdentity.memberId), error: null };
  } catch (error) {
    return { data: null, error };
  }
}

async function loadVisibilities(ctx: Ctx) {
  try {
    return { data: await createRepos(ctx.supabase).memberStatus.profileVisibilitiesOf(ctx.effectiveIdentity.memberId), error: null };
  } catch (error) {
    return { data: null, error };
  }
}

async function loadRosterOptOut(ctx: Ctx) {
  try {
    return { data: (await createRepos(ctx.supabase).memberProfile.rosterOptOuts([ctx.effectiveIdentity.memberId])).size > 0, error: null };
  } catch (error) {
    return { data: null, error };
  }
}

function toDetails(fields: ProfileFields): ProfileDetails {
  return { bio: fields.bio, facebookUrl: fields.facebook_url, twitterUrl: fields.twitter_url };
}

export async function getProfileSettings(): Promise<ProfileSettings | { error: string }> {
  const ctx = await requireIdentity();
  if ("error" in ctx) return ctx;
  const memberId = ctx.effectiveIdentity.memberId;

  const [
    { data: member, error },
    { data: override, error: overrideError },
    { data: askRow, error: askError },
    { data: optOut, error: optOutError },
    { data: levels, error: levelsError },
  ] = await Promise.all([
    loadMember(ctx),
    loadOverride(ctx),
    loadAskMeAbout(ctx),
    loadRosterOptOut(ctx),
    loadVisibilities(ctx),
  ]);
  if (error || !member) return { error: error?.message ?? "Couldn't load your profile" };
  if (overrideError || askError || optOutError || levelsError) {
    console.error(
      "[profile] Failed to load profile overrides for member",
      memberId,
      overrideError ?? askError ?? optOutError ?? levelsError
    );
    return { error: "Couldn't load your profile" };
  }

  let snapshot: KajabiProfileSnapshot = { instagramHandle: null, socialsInstagram: null, kajabiDetails: EMPTY_DETAILS };
  if (member.kajabi_id) {
    try {
      snapshot = await loadKajabiProfileSnapshot(ctx.service, member.kajabi_id, member.email);
    } catch (err) {
      console.error("[profile] Failed to load Kajabi Bronze snapshot for member", memberId, err);
      return { error: "Couldn't load your profile" };
    }
  }

  const effective = applyProfileOverride(snapshot.kajabiDetails, override);
  const syncPending =
    effective.instagram_url !== (member.instagram_url ?? null) ||
    effective.bio !== (member.bio ?? null) ||
    effective.facebook_url !== (member.facebook_url ?? null) ||
    effective.twitter_url !== (member.twitter_url ?? null);

  return {
    memberId,
    kajabiLinked: member.kajabi_id != null,
    instagramUrl: effective.instagram_url,
    details: toDetails(effective),
    askMeAbout: askRow?.topics ?? [],
    visibilities: { ...(levels ?? { bio: "community", photo: "community", instagram: "community", facebook: "community", x: "community" }), ask_me_about: askRow?.visibility ?? "community" },
    photo: { name: member.shown_name, url: member.photo_url, source: photoSource(member.photo_url, override?.photo_path), canChange: !ctx.effectiveIdentity.isSudo },
    syncPending,
    showInRoster: !optOut,
  };
}

/** Whether the member shows in other members' "Who's coming" lists (Settings > Preferences), without loading the rest of the profile. */
export async function getRosterSetting(): Promise<{ showInRoster: boolean } | { error: string }> {
  const ctx = await requireIdentity();
  if ("error" in ctx) return ctx;
  const { data, error } = await loadRosterOptOut(ctx);
  if (error) {
    console.error("[profile] Failed to load the roster setting for member", ctx.effectiveIdentity.memberId, error);
    return { error: "Couldn't load this setting" };
  }
  return { showInRoster: !data };
}

/**
 * Whether other members see you in "Who's coming" on an upcoming prickle you committed to or added
 * to your calendar. Saved on its own (not with the rest of the profile form); no reprocessing, it
 * takes effect at once.
 */
async function setRosterVisibilityImpl(show: boolean): Promise<{ success: true } | { error: string }> {
  const ctx = await requireIdentity();
  if ("error" in ctx) return ctx;
  if (typeof show !== "boolean") return { error: "Invalid setting" };
  const { supabase, effectiveIdentity } = ctx;

  try {
    await createRepos(supabase).memberProfile.setRosterVisible(effectiveIdentity.memberId, show);
  } catch (error) {
    console.error("[profile] Saving roster visibility failed for member", effectiveIdentity.memberId, error);
    return { error: "Couldn't save that — please try again." };
  }

  console.log(
    `[profile] Roster visibility set to ${show ? "shown" : "hidden"} for member ${effectiveIdentity.memberId}` +
      (effectiveIdentity.isSudo ? " (by an admin in sudo mode)" : "")
  );
  revalidatePath("/settings", "layout");
  revalidatePath("/prickles", "layout");
  return { success: true };
}

export type UpdateProfileResult = { success: true; syncPending: boolean; warning?: string } | { error: string };

function scheduleMemberReprocess(changedTable: "kajabi_contacts" | "member_profile_overrides", what: string) {
  after(async () => {
    try {
      const layer = changedTable === "kajabi_contacts" ? "bronze" : "local";
      const { processed } = await triggerReprocessing(changedTable, layer);
      const failed = processed.filter((r: { success: boolean }) => !r.success);
      if (failed.length > 0) console.error(`[profile] Member reprocessing after ${what} edit failed:`, failed);
    } catch (err) {
      console.error(`[profile] Member reprocessing after ${what} edit failed:`, err);
    }
  });
}

export interface ProfileDetailsInput {
  bio: string;
  facebook: string;
  x: string;
}

/**
 * Save bio / Facebook / X as member_profile_overrides (three states per field,
 * see src/lib/member-profile-overrides.ts). Per field, compared with what the
 * profile currently shows:
 *   - unchanged        -> stored state kept (a never-set field stays NULL and keeps following Kajabi)
 *   - blanked          -> '' (cleared: the profile shows nothing, no Kajabi fallback)
 *   - any other value  -> stored as the member's own value, even if it equals Kajabi's
 */
async function updateProfileDetailsImpl(input: ProfileDetailsInput): Promise<UpdateProfileResult> {
  const ctx = await requireIdentity();
  if ("error" in ctx) return ctx;
  const { supabase, effectiveIdentity, user } = ctx;

  const bio = parseBioInput(input.bio);
  if ("error" in bio) return bio;
  const facebook = parseFacebookInput(input.facebook);
  if ("error" in facebook) return { error: `Facebook: ${facebook.error}` };
  const x = parseXInput(input.x);
  if ("error" in x) return { error: `X: ${x.error}` };

  const [{ data: member, error: memberError }, { data: existing, error: overrideError }] = await Promise.all([
    loadMember(ctx),
    loadOverride(ctx),
  ]);
  if (memberError || !member) return { error: memberError?.message ?? "Couldn't load your profile" };
  if (overrideError) {
    console.error("[profile] Failed to load profile overrides for member", effectiveIdentity.memberId, overrideError);
    return { error: "Couldn't load your profile" };
  }

  let kajabiDetails = EMPTY_DETAILS;
  if (member.kajabi_id) {
    try {
      kajabiDetails = (await loadKajabiProfileSnapshot(ctx.service, member.kajabi_id, member.email)).kajabiDetails;
    } catch (err) {
      console.error("[profile] Failed to load Kajabi Bronze snapshot for member", effectiveIdentity.memberId, err);
      return { error: "Couldn't load your profile" };
    }
  }

  const current = {
    bio: existing?.bio ?? null,
    instagram_url: existing?.instagram_url ?? null,
    facebook_url: existing?.facebook_url ?? null,
    twitter_url: existing?.twitter_url ?? null,
  };
  const shown = applyProfileOverride(kajabiDetails, current);
  const next = {
    bio: nextOverrideValue(bio.bio, shown.bio, current.bio),
    facebook_url: nextOverrideValue(facebook.url, shown.facebook_url, current.facebook_url),
    twitter_url: nextOverrideValue(x.url, shown.twitter_url, current.twitter_url),
  };

  if (
    next.bio === current.bio &&
    next.facebook_url === current.facebook_url &&
    next.twitter_url === current.twitter_url
  ) {
    return { success: true, syncPending: false };
  }

  try {
    await createRepos(supabase).memberStatus.saveProfileOverride(effectiveIdentity.memberId, next, user.id);
  } catch (error) {
    console.error("[profile] Saving profile overrides failed for member", effectiveIdentity.memberId, error);
    return { error: "Couldn't save your profile — please try again." };
  }

  console.log(
    `[profile] Bio/social overrides updated for member ${effectiveIdentity.memberId}` +
      (effectiveIdentity.isSudo ? " (by an admin in sudo mode)" : "")
  );

  scheduleMemberReprocess("member_profile_overrides", "profile details");
  revalidatePath("/settings", "layout");
  revalidatePath(`/members/${effectiveIdentity.memberId}`);
  return { success: true, syncPending: true };
}

/**
 * Save the "Ask me about ..." topics (the whole list, in the member's order).
 * Hub-only data read straight from member_ask_me_about by the profile and the
 * directory, so no reprocessing: the change shows as soon as it's saved.
 */
async function updateAskMeAboutImpl(input: string[]): Promise<UpdateProfileResult> {
  const ctx = await requireIdentity();
  if ("error" in ctx) return ctx;
  const { supabase, effectiveIdentity, user } = ctx;

  if (!Array.isArray(input) || input.some((t) => typeof t !== "string")) return { error: "Invalid topics" };
  const parsed = normalizeTopics(input);
  if ("error" in parsed) return parsed;

  const { data: existing, error: loadError } = await loadAskMeAbout(ctx);
  if (loadError) {
    console.error("[profile] Failed to load ask-me-about for member", effectiveIdentity.memberId, loadError);
    return { error: "Couldn't load your profile" };
  }
  const current = existing?.topics ?? [];
  if (current.length === parsed.topics.length && current.every((t: string, i: number) => t === parsed.topics[i])) {
    return { success: true, syncPending: false };
  }

  try {
    await createRepos(supabase).memberProfile.saveAskMeAbout(effectiveIdentity.memberId, parsed.topics, user.id);
  } catch (error) {
    console.error("[profile] Saving ask-me-about failed for member", effectiveIdentity.memberId, error);
    return { error: "Couldn't save your topics — please try again." };
  }

  console.log(
    `[profile] Ask-me-about topics updated for member ${effectiveIdentity.memberId}` +
      (effectiveIdentity.isSudo ? " (by an admin in sudo mode)" : "")
  );
  revalidatePath("/settings", "layout");
  revalidatePath("/members");
  revalidatePath(`/members/${effectiveIdentity.memberId}`);
  // Saved and already live -- nothing to wait for.
  return { success: true, syncPending: false };
}

async function updateInstagramHandleImpl(input: string): Promise<UpdateProfileResult> {
  const ctx = await requireIdentity();
  if ("error" in ctx) return ctx;
  const { service, effectiveIdentity } = ctx;

  const parsed = parseInstagramInput(input);
  if ("error" in parsed) return parsed;

  const { data: member, error: memberError } = await loadMember(ctx);
  if (memberError || !member) return { error: memberError?.message ?? "Couldn't load your profile" };
  if (!member.kajabi_id) {
    return {
      error:
        `Your profile isn't linked to a Kajabi account, so it can't be edited here. Email ${SUPPORT_EMAIL} for help.`,
    };
  }

  let snapshot: KajabiProfileSnapshot;
  try {
    snapshot = await loadKajabiProfileSnapshot(service, member.kajabi_id, member.email);
  } catch (err) {
    console.error("[profile] Failed to load Kajabi Bronze snapshot for member", effectiveIdentity.memberId, err);
    return { error: "Couldn't load your profile" };
  }

  const { data: existing, error: overrideError } = await loadOverride(ctx);
  if (overrideError) {
    console.error("[profile] Failed to load profile overrides for member", effectiveIdentity.memberId, overrideError);
    return { error: "Couldn't load your profile" };
  }

  // A handle follows Kajabi (override NULL). Clearing hides the profile link even when Kajabi's
  // member directory still has an Instagram that would otherwise show (override '').
  const storedOverride = existing?.instagram_url ?? null;
  const nextOverride =
    parsed.handle === null && resolveInstagramUrl(null, snapshot.socialsInstagram) ? CLEARED : null;
  const kajabiChanged = (snapshot.instagramHandle?.replace(/^@+/, "") ?? null) !== parsed.handle;
  const overrideChanged = nextOverride !== storedOverride;

  // Unchanged: don't round-trip to Kajabi or kick off a reprocess.
  if (!kajabiChanged && !overrideChanged) return { success: true, syncPending: false };

  const kajabi = createKajabiClient();
  if (kajabiChanged) {
    try {
      await kajabi.updateContact(member.kajabi_id, { [INSTAGRAM_CUSTOM_FIELD_HANDLE]: parsed.handle });
    } catch (err) {
      console.error("[profile] Kajabi updateContact failed for member", effectiveIdentity.memberId, err);
      const detail = err instanceof Error ? err.message : "unknown error";
      return { error: `Couldn't save your Instagram (${detail}). Nothing was changed — please try again.` };
    }
  }

  if (overrideChanged) {
    try {
      await createRepos(ctx.supabase).memberStatus.saveProfileOverride(effectiveIdentity.memberId, { instagram_url: nextOverride }, ctx.user.id);
    } catch (saveError) {
      console.error("[profile] Saving Instagram override failed for member", effectiveIdentity.memberId, saveError);
      return { error: "Couldn't save your Instagram — please try again." };
    }
  }

  console.log(
    `[profile] Instagram updated for member ${effectiveIdentity.memberId}` +
      (effectiveIdentity.isSudo ? " (by an admin in sudo mode)" : "")
  );

  // Kajabi now has the change. Pull just this contact back into Bronze so the
  // member doesn't wait for the next full sync; if that fails, the change is
  // still safe in Kajabi and the next scheduled Kajabi sync will pick it up.
  if (kajabiChanged) {
    try {
      await refreshKajabiContactInBronze(service, kajabi, member.kajabi_id);
    } catch (err) {
      console.error("[profile] Targeted Kajabi Bronze refresh failed for member", effectiveIdentity.memberId, err);
      return {
        success: true,
        syncPending: true,
        // The members reconcile cron (vercel.json) runs a full Kajabi sync nightly.
        warning: "Saved. It may take until tomorrow to show on your profile.",
      };
    }
  }

  scheduleMemberReprocess(kajabiChanged ? "kajabi_contacts" : "member_profile_overrides", "Instagram");
  revalidatePath("/settings", "layout");
  revalidatePath(`/members/${effectiveIdentity.memberId}`);
  return { success: true, syncPending: true };
}

// Usage analytics: each action records whether it worked (src/lib/analytics/server.ts).
export async function setRosterVisibility(...args: Parameters<typeof setRosterVisibilityImpl>): ReturnType<typeof setRosterVisibilityImpl> {
  return withAction("profile_saved", () => setRosterVisibilityImpl(...args), (result) => ({ ...actionOutcome(result), detail: "roster" }));
}

export async function updateProfileDetails(...args: Parameters<typeof updateProfileDetailsImpl>): ReturnType<typeof updateProfileDetailsImpl> {
  // What the member filled in (never what they wrote): bio, Facebook, X.
  const [input] = args;
  const filled = [input?.bio?.trim() && "bio", input?.facebook?.trim() && "fb", input?.x?.trim() && "x"].filter(Boolean).join(",");
  return withAction("profile_saved", () => updateProfileDetailsImpl(...args), (result) => ({ ...actionOutcome(result), detail: filled || "empty" }));
}

export async function updateAskMeAbout(...args: Parameters<typeof updateAskMeAboutImpl>): ReturnType<typeof updateAskMeAboutImpl> {
  return withAction("ask_me_about_saved", () => updateAskMeAboutImpl(...args));
}

export async function updateInstagramHandle(...args: Parameters<typeof updateInstagramHandleImpl>): ReturnType<typeof updateInstagramHandleImpl> {
  return withAction("instagram_handle_saved", () => updateInstagramHandleImpl(...args));
}
