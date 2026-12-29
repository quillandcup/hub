"use server";

import { after } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { findNameAliasConflict, MEMBER_NAME_ALIAS_CONFLICT_MESSAGES } from "@/lib/name-alias-conflict";
import { getCurrentUser } from "@/lib/auth";
import { getEffectiveIdentity } from "@/lib/sudo";
import { triggerReprocessing } from "@/lib/processing/trigger";
import { createKajabiClient } from "@/lib/kajabi/client";
import { revalidatePath } from "next/cache";
import { APP_URL, SUPPORT_EMAIL } from "@/lib/config";
import { clock } from "@/lib/clock";
import { storeNextPath } from "@/lib/next-path-cookie";
import { createServiceRoleClient } from "@/lib/supabase/service";
import { changePrimaryEmail, normalizeEmail } from "@/lib/member-email";
import { sendVerificationEmail } from "@/lib/email-verification";
import { sendPrimaryEmailChangedNotice } from "@/lib/email-change-notice";
import { createRepos } from "@/lib/data/repos";
import { DISPOSABLE_EMAIL_MESSAGE, isDisposableEmail } from "@/lib/disposable-email";

import { withAction } from "@/lib/analytics/server";
export interface NameAliasRow {
  id: string;
  alias: string;
  source: string;
  active: boolean;
  createdAt: string | null;
  /** Allowed on the member's public writer profile as a pen name (docs/product/WRITER_PROFILES.md). */
  isPublic: boolean;
}

export interface EmailAliasRow {
  id: string;
  aliasEmail: string;
  source: string;
  active: boolean;
  createdAt: string | null;
  /** Set once they opened the link we sent to this address; only then can it become the primary email. */
  verifiedAt: string | null;
}

export interface IdentitySettings {
  realName: string;
  /** Pen name staff chose as the community-facing name, or null when the real name is shown. */
  displayName: string | null;
  primaryEmail: string;
  birthdayMonth: number | null;
  birthdayDay: number | null;
  nameAliases: NameAliasRow[];
  emailAliases: EmailAliasRow[];
  /** Heuristic only — nothing links a specific alias to the attendance it
   * produced, so this just flags "you have history, be careful" rather than
   * "this specific alias is load-bearing". See migration
   * 20260831170000_add_alias_self_service.sql. */
  hasAttendanceHistory: boolean;
  /** True once the member has used their one self-service legal-name change. */
  nameChangeLocked: boolean;
}

type IdentityContext =
  | { error: string }
  | {
      supabase: Awaited<ReturnType<typeof createClient>>;
      effectiveIdentity: NonNullable<Awaited<ReturnType<typeof getEffectiveIdentity>>>;
    };

async function requireIdentity(): Promise<IdentityContext> {
  const supabase = await createClient();
  const user = await getCurrentUser();
  if (!user) return { error: "Not authenticated" };

  const effectiveIdentity = await getEffectiveIdentity(user, { allowCourseOnly: true });
  if (!effectiveIdentity) return { error: "No member record" };

  return { supabase, effectiveIdentity };
}

export async function getIdentitySettings(): Promise<IdentitySettings | { error: string }> {
  const ctx = await requireIdentity();
  if ("error" in ctx) return ctx;
  const { supabase, effectiveIdentity } = ctx;

  const [memberResult, nameAliasResult, emailAliasResult, attendanceCount] = await Promise.all([
    createRepos(supabase).members.profile(effectiveIdentity.memberId),
    createRepos(supabase).aliases.namesOf(effectiveIdentity.memberId),
    createRepos(supabase).aliases.emailsOf(effectiveIdentity.memberId),
    createRepos(supabase).attendance.countForMember(effectiveIdentity.memberId),
  ]);

  return {
    realName: memberResult?.name ?? effectiveIdentity.memberName,
    displayName: memberResult?.displayName ?? null,
    primaryEmail: memberResult?.email ?? effectiveIdentity.memberEmail,
    birthdayMonth: memberResult?.birthdayMonth ?? null,
    birthdayDay: memberResult?.birthdayDay ?? null,
    nameAliases: nameAliasResult,
    emailAliases: emailAliasResult.map((row) => ({
      id: row.id,
      aliasEmail: row.alias_email,
      source: row.source,
      active: row.active,
      createdAt: row.createdAt,
      verifiedAt: row.verifiedAt,
    })),
    hasAttendanceHistory: attendanceCount > 0,
    nameChangeLocked: memberResult?.selfServiceNameChangedAt != null,
  };
}

async function updateRealNameImpl(name: string): Promise<{ success: true } | { error: string }> {
  const ctx = await requireIdentity();
  if ("error" in ctx) return ctx;
  const { supabase, effectiveIdentity } = ctx;

  const trimmed = name.trim();
  if (!trimmed) return { error: "Name can't be empty" };
  if (trimmed.length > 200) return { error: "Name is too long" };

  const current = await createRepos(supabase).members.profile(effectiveIdentity.memberId);

  if (!current) return { error: "Couldn't load your member record" };

  if (current.selfServiceNameChangedAt != null) {
    return {
      error: `You've already used your one name change. Email ${SUPPORT_EMAIL} to update it further.`,
    };
  }

  // A no-op save shouldn't burn the one allowed change.
  if (trimmed === current.name) return { success: true };

  if (current.kajabiId) {
    try {
      await createKajabiClient().updateContact(current.kajabiId, { name: trimmed });
    } catch (err) {
      return { error: err instanceof Error ? err.message : "Couldn't update your name in Kajabi" };
    }
  }

  const failure = await memberWriteError(createRepos(supabase).members.setName(effectiveIdentity.memberId, trimmed, { selfService: true }), "Couldn't update your name");
  if (failure) return { error: failure };

  revalidatePath("/settings", "layout");
  revalidatePath(`/members/${effectiveIdentity.memberId}`);
  return { success: true };
}

async function setDisplayNameImpl(alias: string | null): Promise<{ success: true } | { error: string }> {
  const ctx = await requireIdentity();
  if ("error" in ctx) return ctx;
  const { supabase, effectiveIdentity } = ctx;

  if (alias !== null) {
    const row = await createRepos(supabase).aliases.findName(effectiveIdentity.memberId, alias);
    if (!row?.active) return { error: "Pick one of your active names" };
  }

  const failure = await memberWriteError(createRepos(supabase).members.setDisplayName(effectiveIdentity.memberId, alias), "Couldn't update your display name");
  if (failure) return { error: failure };

  revalidatePath("/settings", "layout");
  revalidatePath(`/members/${effectiveIdentity.memberId}`);
  return { success: true };
}

/**
 * Display name typed by hand: makes sure it's one of the member's active pen names (adding it; a
 * deactivated one is for support to turn back on), then chooses it. Typing the Real Name just clears the display name.
 */
async function setCustomDisplayNameImpl(name: string): Promise<{ success: true } | { error: string }> {
  const ctx = await requireIdentity();
  if ("error" in ctx) return ctx;
  const { supabase, effectiveIdentity } = ctx;

  const trimmed = name.trim();
  if (!trimmed) return { error: "Enter a name first" };
  if (trimmed.length > 200) return { error: "That name is too long" };

  const member = await createRepos(supabase).members.byId(effectiveIdentity.memberId);
  if (trimmed === (member?.name ?? effectiveIdentity.memberName)) return setDisplayNameImpl(null);

  const existing = await createRepos(supabase).aliases.findName(effectiveIdentity.memberId, trimmed);

  if (!existing) {
    const added = await addNameAliasImpl(trimmed);
    if ("error" in added) return added;
  } else if (!existing.active) {
    // Members can't switch a name back on (an admin does, through support): it stops matching attendance
    // when it is off, so turning it on again changes what the next reprocess attributes to them.
    return { error: MEMBER_NAME_ALIAS_CONFLICT_MESSAGES.own_inactive };
  }

  return setDisplayNameImpl(trimmed);
}

/** The message to show when a write to the member's own row failed or matched no row; null when it saved. */
async function memberWriteError(write: Promise<boolean>, fallback: string): Promise<string | null> {
  try {
    return (await write) ? null : fallback;
  } catch (err) {
    return (err as Error).message || fallback;
  }
}

const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

async function updateBirthdayImpl(
  month: number | null,
  day: number | null
): Promise<{ success: true } | { error: string }> {
  const ctx = await requireIdentity();
  if ("error" in ctx) return ctx;
  const { supabase, effectiveIdentity } = ctx;

  if ((month === null) !== (day === null)) {
    return { error: "Enter both a month and a day, or leave both blank" };
  }
  if (month !== null && day !== null) {
    if (!Number.isInteger(month) || month < 1 || month > 12) {
      return { error: "That's not a valid month" };
    }
    if (!Number.isInteger(day) || day < 1 || day > DAYS_IN_MONTH[month - 1]) {
      return { error: "That's not a valid day for that month" };
    }
  }

  const failure = await memberWriteError(createRepos(supabase).members.setBirthday(effectiveIdentity.memberId, month, day), "Couldn't update your birthday");
  if (failure) return { error: failure };

  revalidatePath("/settings", "layout");
  return { success: true };
}

async function addNameAliasImpl(alias: string): Promise<{ success: true } | { error: string }> {
  const ctx = await requireIdentity();
  if ("error" in ctx) return ctx;
  const { supabase, effectiveIdentity } = ctx;

  const trimmed = alias.trim();
  if (!trimmed) return { error: "Enter a name first" };
  if (trimmed.length > 200) return { error: "That name is too long" };

  // Members can't read each other's names, so the check runs as the service role (src/lib/name-alias-conflict.ts).
  const checked = await findNameAliasConflict(effectiveIdentity.memberId, trimmed);
  if ("error" in checked) return { error: checked.error };
  if (checked.conflict) return { error: MEMBER_NAME_ALIAS_CONFLICT_MESSAGES[checked.conflict.kind] };

  let added: boolean;
  try {
    added = await createRepos(supabase).aliases.addName(effectiveIdentity.memberId, trimmed, "member");
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Couldn't add that name" };
  }
  // Two members adding the same text at once: the check above passed for both.
  if (!added) return { error: MEMBER_NAME_ALIAS_CONFLICT_MESSAGES.other_alias };

  // Backfill matching over the recent window so attendance under this name
  // shows up without waiting for the next scheduled reprocess. Runs after
  // the response is sent so the member isn't stuck waiting on it.
  after(() => triggerReprocessing("member_name_aliases", "local"));

  revalidatePath("/settings", "layout");
  return { success: true };
}

/**
 * Allows one of the member's own names on their public writer profile as a pen name (docs/product/WRITER_PROFILES.md), or stops
 * allowing it. Only a name they added themselves can be shown: a name matched from Zoom or Slack never is. Turning it off
 * also takes it off the page if the page was using it.
 */
async function setNameAliasPublicImpl(aliasId: string, isPublic: boolean): Promise<{ success: true } | { error: string }> {
  const ctx = await requireIdentity();
  if ("error" in ctx) return ctx;
  const { supabase, effectiveIdentity } = ctx;

  const repos = createRepos(supabase);
  let changed: boolean;
  try {
    changed = await repos.aliases.setNamePublic(effectiveIdentity.memberId, aliasId, isPublic);
    if (changed && !isPublic) {
      const page = await repos.writerProfiles.ofMember(effectiveIdentity.memberId);
      if (page?.publicNameAliasId === aliasId) await repos.writerProfiles.update(effectiveIdentity.memberId, { publicNameAliasId: null });
    }
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Couldn't save that" };
  }
  if (!changed) return { error: "Only a name you added yourself can be shown on your page." };

  revalidatePath("/settings", "layout");
  return { success: true };
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function addEmailAliasImpl(email: string): Promise<{ success: true; verificationSent: boolean } | { error: string }> {
  const ctx = await requireIdentity();
  if ("error" in ctx) return ctx;
  const { supabase, effectiveIdentity } = ctx;

  const trimmed = email.trim().toLowerCase();
  if (!trimmed) return { error: "Enter an email first" };
  if (!EMAIL_RE.test(trimmed)) return { error: "Enter a valid email address" };
  if (isDisposableEmail(trimmed)) return { error: DISPOSABLE_EMAIL_MESSAGE };
  if (trimmed === effectiveIdentity.memberEmail.toLowerCase()) {
    return { error: "That's already your primary email" };
  }

  let added: boolean;
  try {
    added = await createRepos(supabase).aliases.addEmail(effectiveIdentity.memberId, trimmed, "manual");
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Couldn't add that email" };
  }
  if (!added) {
    return {
      error: "That email is already registered as an alias, possibly for another member — ask an admin for help.",
    };
  }

  after(() => triggerReprocessing("member_email_aliases", "local"));

  // Prove the address is theirs, so it can become the primary email. The alias already counts for matching.
  const created = await createRepos(supabase).aliases.findEmail(trimmed);
  const verification = created
    ? await sendVerificationEmail(createRepos(createServiceRoleClient()), effectiveIdentity.memberId, created.id)
    : ({ ok: false, error: "Couldn't send the email." } as const);

  revalidatePath("/settings", "layout");
  return { success: true, verificationSent: verification.ok };
}

/** Sends the link again, to an address of theirs that isn't confirmed yet. */
async function resendEmailVerificationImpl(aliasId: string): Promise<{ success: true } | { error: string }> {
  const ctx = await requireIdentity();
  if ("error" in ctx) return ctx;
  const { effectiveIdentity } = ctx;
  // In sudo this is an admin looking at a member: nothing is sent to the member's addresses on their behalf.
  if (effectiveIdentity.isSudo) return { error: "Switch back to your own account to do this." };

  const sent = await sendVerificationEmail(createRepos(createServiceRoleClient()), effectiveIdentity.memberId, aliasId);
  return sent.ok ? { success: true } : { error: sent.error };
}

/** How recently the member must have signed in (a link or a code, not just an open session) to switch their primary email. */
const REAUTH_WINDOW_MS = 10 * 60_000;

async function hasRecentSignIn(supabase: Awaited<ReturnType<typeof createClient>>): Promise<boolean> {
  // The user record, not the token: only it carries when they last signed in (.claude/rules/member-identity.md, "Auth lookups in server code").
  const { data } = await supabase.auth.getUser();
  const lastSignInAt = data.user?.last_sign_in_at;
  return Boolean(lastSignInAt) && clock.now() - Date.parse(lastSignInAt!) <= REAUTH_WINDOW_MS;
}

/** Whether they have signed in recently enough to switch their primary email; the page asks after they come back from the email link. */
export async function loadRecentSignIn(): Promise<{ recent: boolean }> {
  const ctx = await requireIdentity();
  if ("error" in ctx || ctx.effectiveIdentity.isSudo) return { recent: false };
  return { recent: await hasRecentSignIn(ctx.supabase) };
}

/**
 * Emails a fresh sign-in (a link and a code) to the address they sign in with, so a session someone else
 * left open can't switch the primary email without access to that inbox. Only ever the signed-in account's own address.
 */
async function sendReauthCodeImpl(): Promise<{ success: true; sentTo: string } | { error: string }> {
  const ctx = await requireIdentity();
  if ("error" in ctx) return ctx;
  if (ctx.effectiveIdentity.isSudo) return { error: "Switch back to your own account to do this." };
  const user = await getCurrentUser();
  if (!user?.email) return { error: "Not authenticated" };

  // The email's link goes to /auth/confirm (the address must carry no query: the template appends the token), so where to
  // come back to rides in the remembered-page cookie, which that route reads after signing in.
  await storeNextPath("/settings/identity");
  const { error } = await ctx.supabase.auth.signInWithOtp({
    email: user.email,
    options: { shouldCreateUser: false, emailRedirectTo: `${APP_URL}/auth/confirm` },
  });
  if (error) {
    return { error: error.code === "over_email_send_rate_limit" ? "We just sent one. Check your inbox (and spam), or try again in a minute." : "Couldn't send the code. Try again in a minute." };
  }
  return { success: true, sentTo: user.email };
}

/** The code from that email. Signs the member in again (their own account: the address is the signed-in user's, never typed). */
async function verifyReauthCodeImpl(code: string): Promise<{ success: true } | { error: string }> {
  const ctx = await requireIdentity();
  if ("error" in ctx) return ctx;
  if (ctx.effectiveIdentity.isSudo) return { error: "Switch back to your own account to do this." };
  const user = await getCurrentUser();
  if (!user?.email) return { error: "Not authenticated" };

  const token = code.replace(/\s+/g, "");
  if (!/^\d{6,8}$/.test(token)) return { error: "Enter the code from the email, digits only." };

  const { error } = await ctx.supabase.auth.verifyOtp({ email: user.email, token, type: "email" });
  if (error) return { error: "That code didn't work. It may have expired or been replaced by a newer email. Send a new one." };
  return { success: true };
}

/**
 * Switches the primary email (and the address they sign in with) to one of their own confirmed
 * addresses. The old primary stays on as a confirmed alias. `src/lib/member-email.ts` does the moving.
 */
async function makeEmailPrimaryImpl(aliasId: string): Promise<{ success: true } | { error: string } | { needsReauth: true }> {
  const ctx = await requireIdentity();
  if ("error" in ctx) return ctx;
  const { effectiveIdentity } = ctx;
  // In sudo the signed-in account is the admin's, and the member's email is theirs to change.
  if (effectiveIdentity.isSudo) return { error: "Switch back to your own account to do this." };
  // An open session isn't enough: they must have signed in again lately (the page asks for a code, then retries).
  if (!(await hasRecentSignIn(ctx.supabase))) return { needsReauth: true };

  // Service role from here: the checks below are the authorization, and the alias writes need it (verification is server-only).
  const service = createServiceRoleClient();
  const repos = createRepos(service);
  const [alias, member] = await Promise.all([repos.aliases.emailById(aliasId), repos.members.byId(effectiveIdentity.memberId)]);
  if (!alias || alias.memberId !== effectiveIdentity.memberId || !member) return { error: "That email isn't on your account." };
  if (!alias.verifiedAt) return { error: "Confirm that email first: open the link we sent to it." };
  if (!alias.active) return { error: "That email is turned off. Ask support to turn it back on." };

  const address = normalizeEmail(alias.aliasEmail);
  if (!address) return { error: "That isn't a valid email address." };

  const result = await changePrimaryEmail({
    repos,
    service,
    member: { id: member.id, email: member.email, kajabiId: member.kajabiId, userId: member.userId },
    address,
  });
  if (!result.ok) return { error: result.status === 409 ? `That email can't be used right now. Email ${SUPPORT_EMAIL} for help.` : result.error };

  after(() => triggerReprocessing("member_email_aliases", "local"));
  // Never silent: the old address hears about it too, in case this was someone else in the member's session.
  after(() => sendPrimaryEmailChangedNotice(member.id, member.email, address, "member"));
  revalidatePath("/settings", "layout");
  revalidatePath(`/members/${effectiveIdentity.memberId}`);
  return { success: true };
}

// Usage analytics: each action records whether it worked (src/lib/analytics/server.ts).
export async function updateRealName(...args: Parameters<typeof updateRealNameImpl>): ReturnType<typeof updateRealNameImpl> {
  return withAction("real_name_changed", () => updateRealNameImpl(...args));
}

export async function setCustomDisplayName(...args: Parameters<typeof setCustomDisplayNameImpl>): ReturnType<typeof setCustomDisplayNameImpl> {
  return withAction("display_name_changed", () => setCustomDisplayNameImpl(...args));
}

export async function updateBirthday(...args: Parameters<typeof updateBirthdayImpl>): ReturnType<typeof updateBirthdayImpl> {
  return withAction("birthday_saved", () => updateBirthdayImpl(...args));
}

export async function resendEmailVerification(...args: Parameters<typeof resendEmailVerificationImpl>): ReturnType<typeof resendEmailVerificationImpl> {
  return withAction("email_verification_sent", () => resendEmailVerificationImpl(...args));
}

export async function makeEmailPrimary(...args: Parameters<typeof makeEmailPrimaryImpl>): ReturnType<typeof makeEmailPrimaryImpl> {
  // Asking for a sign-in first is not a switch: only a result with `success` counts as one.
  return withAction("email_made_primary", () => makeEmailPrimaryImpl(...args), (result) => ({ ok: "success" in result }));
}

export async function sendReauthCode(...args: Parameters<typeof sendReauthCodeImpl>): ReturnType<typeof sendReauthCodeImpl> {
  return withAction("reauth_code_sent", () => sendReauthCodeImpl(...args));
}

export async function verifyReauthCode(...args: Parameters<typeof verifyReauthCodeImpl>): ReturnType<typeof verifyReauthCodeImpl> {
  return withAction("reauth_code_verified", () => verifyReauthCodeImpl(...args));
}

export async function addEmailAlias(...args: Parameters<typeof addEmailAliasImpl>): ReturnType<typeof addEmailAliasImpl> {
  return withAction("email_alias_added", () => addEmailAliasImpl(...args));
}

// Usage analytics: each action records whether it worked (src/lib/analytics/server.ts).
export async function setDisplayName(...args: Parameters<typeof setDisplayNameImpl>): ReturnType<typeof setDisplayNameImpl> {
  return withAction("display_name_changed", () => setDisplayNameImpl(...args));
}

export async function setNameAliasPublic(...args: Parameters<typeof setNameAliasPublicImpl>): ReturnType<typeof setNameAliasPublicImpl> {
  return withAction("name_alias_public_set", () => setNameAliasPublicImpl(...args));
}

export async function addNameAlias(...args: Parameters<typeof addNameAliasImpl>): ReturnType<typeof addNameAliasImpl> {
  return withAction("name_alias_added", () => addNameAliasImpl(...args));
}
