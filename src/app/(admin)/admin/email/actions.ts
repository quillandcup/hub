"use server";

import { revalidatePath } from "next/cache";
import { requireActionPermission, type ActionAuth } from "@/lib/admin-auth";
import { withAction } from "@/lib/analytics/server";
import type { Json } from "@/lib/data/database.types";
import type { Broadcast, BroadcastInput } from "@/lib/data/broadcasts";
import { createRepos } from "@/lib/data/repos";
import { checkBroadcast, currentCheck } from "@/lib/email-broadcast-compat";
import { INBOX_CHECKLIST, isChecklistId, toggleTick, type ChecklistTick } from "@/lib/email-compat/checklist";
import type { CompatCheck } from "@/lib/email-compat/types";
import { renderBroadcastEmail, runBroadcast, sendTestBroadcast, TEST_MEMBER_ID, type Audience } from "@/lib/email-broadcasts";
import { clock } from "@/lib/clock";
import { ORG_TIMEZONE } from "@/lib/config";
import { createServiceRoleClient } from "@/lib/supabase/service";

/**
 * Staff actions for marketing email broadcasts (docs/product/EMAIL_BROADCASTS.md). Every one needs `email.send`. The draft is
 * read and written through the person's own client (row-level security, and the Activity Log entry is theirs); the audience and
 * the send use the service role, because they read other members' settings and write the send log.
 */

const MAX_SUBJECT = 200;
const MAX_PREHEADER = 300;
const MAX_HTML = 1_000_000;
const MAX_TEXT = 200_000;

export type BroadcastFields = {
  subject: string;
  preheader: string;
  /** The editor's document. */
  content: Json;
  /** The email the editor rendered from it (unformatted HTML, and the plain-text part). */
  html: string;
  text: string;
};

type Failure = { error: string };
type Auth = Extract<ActionAuth, { ok: true }>;

function validate(fields: BroadcastFields): BroadcastInput | Failure {
  const subject = (fields.subject ?? "").trim();
  const preheader = (fields.preheader ?? "").trim();
  if (!subject) return { error: "Give the email a subject." };
  if (subject.length > MAX_SUBJECT) return { error: `The subject can be at most ${MAX_SUBJECT} characters.` };
  if (preheader.length > MAX_PREHEADER) return { error: `The preview text can be at most ${MAX_PREHEADER} characters.` };
  if (typeof fields.html !== "string" || typeof fields.text !== "string" || !fields.html.trim() || !fields.text.trim()) return { error: "Write something in the email first." };
  if (fields.html.length > MAX_HTML || fields.text.length > MAX_TEXT) return { error: "The email is too long." };
  if (!fields.content || typeof fields.content !== "object") return { error: "The email has no content." };
  // The editor never writes scripts; refuse any that arrive some other way.
  if (/<script|javascript:/i.test(fields.html)) return { error: "The email contains something that is not allowed." };
  return { subject, preheader, content: fields.content, html: fields.html, text: fields.text };
}

// Usage analytics: each action records whether it worked (src/lib/analytics/server.ts).
/**
 * Saves the draft (a new one when `id` is null) and returns its id and the compatibility check of what was saved. The check never
 * blocks a save: a draft may be incomplete, and the result is there to be read.
 */
export async function saveBroadcast(id: string | null, fields: BroadcastFields): Promise<{ id: string; check: CompatCheck } | Failure> {
  const auth = await requireActionPermission("email.send");
  if (!auth.ok) return { error: auth.error };
  return withAction("broadcast_saved", () => saveBroadcastImpl(auth, id, fields));
}

async function saveBroadcastImpl(auth: Auth, id: string | null, fields: BroadcastFields): Promise<{ id: string; check: CompatCheck } | Failure> {
  const input = validate(fields);
  if ("error" in input) return input;

  const repos = createRepos(auth.supabase);
  try {
    const check = await checkBroadcast(input);
    if (id) {
      const saved = await repos.broadcasts.update(id, input, check);
      if (!saved) return { error: "That email no longer exists." };
      revalidatePath("/admin/email");
      return { id: saved.id, check };
    }
    const created = await repos.broadcasts.create(input, auth.user.id, check);
    revalidatePath("/admin/email");
    return { id: created.id, check };
  } catch (error) {
    console.error("[broadcast] Saving failed", error);
    return { error: "Saving failed. Try again." };
  }
}

/**
 * The check on what is on screen, while writing: nothing is saved. It looks at the same final render a send would (the footer
 * included), so the list a writer sees now is the list a send will use.
 */
export async function previewBroadcastCheck(fields: Pick<BroadcastFields, "subject" | "preheader" | "html" | "text">): Promise<{ check: CompatCheck } | Failure> {
  const auth = await requireActionPermission("email.send");
  if (!auth.ok) return { error: auth.error };
  if (typeof fields.html !== "string" || typeof fields.text !== "string" || fields.html.length > MAX_HTML || fields.text.length > MAX_TEXT) return { error: "The email is too long to check." };
  return { check: await checkBroadcast({ subject: String(fields.subject ?? ""), preheader: String(fields.preheader ?? ""), html: fields.html, text: fields.text }) };
}

/** Ticks or unticks one mail app on the real-inbox checklist, as the signed-in person. */
export async function setInboxTick(id: string, item: string, on: boolean): Promise<{ ticks: ChecklistTick[] } | Failure> {
  const auth = await requireActionPermission("email.send");
  if (!auth.ok) return { error: auth.error };
  return withAction("broadcast_inbox_ticked", () => setInboxTickImpl(auth, id, item, on));
}

async function setInboxTickImpl(auth: Auth, id: string, item: string, on: boolean): Promise<{ ticks: ChecklistTick[] } | Failure> {
  if (!isChecklistId(item)) return { error: `Unknown mail app. Choose one of: ${INBOX_CHECKLIST.map((i) => i.label).join("; ")}.` };
  const repos = createRepos(auth.supabase);
  try {
    const broadcast = await repos.broadcasts.byId(id);
    if (!broadcast) return { error: "Save the email first." };
    const by = auth.user.email ?? "someone on the team";
    const ticks = toggleTick(broadcast.compatChecklist, item, on, by, new Date(clock.now()));
    await repos.broadcasts.saveChecklist(id, ticks);
    return { ticks };
  } catch (error) {
    console.error("[broadcast] Saving the checklist failed", error);
    return { error: "Could not save that. Try again." };
  }
}

/** The email as one person receives it (with a stand-in unsubscribe link), for the preview pane. */
export async function previewBroadcast(id: string): Promise<{ subject: string; html: string } | Failure> {
  const auth = await requireActionPermission("email.send");
  if (!auth.ok) return { error: auth.error };
  const broadcast = await createRepos(auth.supabase).broadcasts.byId(id);
  if (!broadcast) return { error: "That email no longer exists." };
  const { subject, html } = renderBroadcastEmail(broadcast, TEST_MEMBER_ID);
  return { subject, html };
}

/** Sends the saved email to the signed-in person's own address, marked "[Test]". Never to anyone else. */
export async function sendTestBroadcastToMe(id: string): Promise<{ sentTo: string; check: CompatCheck } | Failure> {
  const auth = await requireActionPermission("email.send");
  if (!auth.ok) return { error: auth.error };
  return withAction("broadcast_test_sent", () => sendTestImpl(auth, id));
}

async function sendTestImpl(auth: Auth, id: string): Promise<{ sentTo: string; check: CompatCheck } | Failure> {
  const to = auth.user.email;
  if (!to) return { error: "Your account has no email address." };
  const broadcast = await createRepos(auth.supabase).broadcasts.byId(id);
  if (!broadcast) return { error: "That email no longer exists." };
  // A test is for looking at the email, problems included: it is never held back by the check. The check is only brought up to date.
  const check = await refreshedCheck(auth, broadcast);
  try {
    await sendTestBroadcast(broadcast, to);
  } catch (error) {
    console.error("[broadcast] Test send failed", error);
    return { error: "The test email could not be sent. Check the sender setup and try again." };
  }
  return { sentTo: to, check };
}

/** The saved check when it is for this very content; otherwise a fresh one, saved on the draft. */
async function refreshedCheck(auth: Auth, broadcast: Broadcast): Promise<CompatCheck> {
  const { check, fresh } = await currentCheck(broadcast);
  if (fresh) {
    try {
      await createRepos(auth.supabase).broadcasts.saveCompatCheck(broadcast.id, check);
    } catch (error) {
      console.error("[broadcast] Saving the compatibility check failed", error);
    }
  }
  return check;
}

export type AudienceSummary = {
  total: number;
  eligible: number;
  excluded: Audience["excluded"];
  sentLast24h: number;
  capRemaining: number;
  /** What a real run would send now. */
  batchSize: number;
  /** When the Kajabi contacts the consent comes from were last imported (the newest import, in Eastern time), or null if never. Old means the consent below may be out of date. */
  consentAsOf: string | null;
};

const asOf = (iso: string | null) =>
  iso ? new Intl.DateTimeFormat("en-US", { timeZone: ORG_TIMEZONE, dateStyle: "medium", timeStyle: "short" }).format(new Date(iso)) : null;

/** The dry run: who would get it and who is left out and why, as counts only. Sends and claims nothing. */
export async function getBroadcastAudience(id: string | null, limit?: number): Promise<AudienceSummary | Failure> {
  const auth = await requireActionPermission("email.send");
  if (!auth.ok) return { error: auth.error };
  try {
    const repos = createRepos(createServiceRoleClient());
    const [result, importedAt] = await Promise.all([
      runBroadcast(repos, { id: id ?? "unsaved", subject: "", html: "", text: "" }, { mode: "dry-run", limit }),
      repos.billing.lastKajabiContactImportAt(),
    ]);
    return { ...summarize(result), consentAsOf: asOf(importedAt) };
  } catch (error) {
    console.error("[broadcast] Audience failed", error);
    return { error: "Could not work out who would get this. Try again." };
  }
}

const summarize = (result: Awaited<ReturnType<typeof runBroadcast>>): Omit<AudienceSummary, "consentAsOf"> => ({
  total: result.audience.total,
  eligible: result.audience.eligible.length,
  excluded: result.audience.excluded,
  sentLast24h: result.sentLast24h,
  capRemaining: result.capRemaining,
  batchSize: result.batchSize,
});

/**
 * The real send. `expectedCount` is the number the person confirmed: when the audience has changed since (so the batch is a
 * different size), nothing is sent and they are asked to look again. A run sends the next batch (up to the daily cap and
 * `limit`); run it again to continue, anyone already sent is skipped.
 */
export async function sendBroadcast(id: string, expectedCount: number, limit?: number): Promise<SendOutcome | Failure> {
  const auth = await requireActionPermission("email.send");
  if (!auth.ok) return { error: auth.error };
  return withAction("broadcast_sent", () => sendBroadcastImpl(auth, id, expectedCount, limit));
}

export type SendOutcome = { sent: number; failed: number; remaining: number; stoppedBecause: string | null };

async function sendBroadcastImpl(auth: Auth, id: string, expectedCount: number, limit?: number): Promise<SendOutcome | Failure> {
  const userRepos = createRepos(auth.supabase);
  const broadcast = await userRepos.broadcasts.byId(id);
  if (!broadcast) return { error: "Save the email before sending it." };

  // Never trust the screen: the saved email is checked here, and problems that would break it in mail apps stop a real send.
  const check = await refreshedCheck(auth, broadcast);
  if (check.errors > 0) {
    const first = check.issues.find((i) => i.severity === "error");
    return { error: `This email has ${check.errors} ${check.errors === 1 ? "problem" : "problems"} to fix before it can be sent to everyone, for example: ${first?.title ?? "see the compatibility check"}. Open "Check compatibility", fix them and save. A test to yourself still works.` };
  }

  const repos = createRepos(createServiceRoleClient());
  try {
    const plan = await runBroadcast(repos, broadcast, { mode: "dry-run", limit });
    if (plan.batchSize !== expectedCount) return { error: `The audience changed: this would now send to ${plan.batchSize}, not ${expectedCount}. Review it and confirm again.` };
    if (plan.batchSize === 0) return { error: "There is nobody to send to right now." };

    const result = await runBroadcast(repos, broadcast, { mode: "send", limit });
    // One write after the run: the entry in the Activity Log for this send, as the person who did it.
    if (result.sent > 0) await userRepos.broadcasts.recordRun(id, result.sent, auth.user.id, new Date());
    revalidatePath("/admin/email");
    return { sent: result.sent, failed: result.failed, remaining: Math.max(0, result.audience.eligible.length - result.sent), stoppedBecause: result.stoppedBecause };
  } catch (error) {
    console.error("[broadcast] Send failed", error);
    return { error: "The send stopped with an error. Check the audience and run it again: nobody is sent twice." };
  }
}
