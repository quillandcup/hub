import type { NewActivity } from "@/lib/data/activities";
import type { KajabiEmailBroadcastSummary, KajabiEmailEventRow } from "@/lib/data/kajabi-emails";
import type { Repos } from "@/lib/data/repos";
import { chunk } from "@/lib/supabase/paginate";

/**
 * Kajabi email broadcasts onto the member timeline (docs/product/KAJABI_EMAIL_IMPORT.md).
 *
 * Bronze (`bronze.kajabi_email_events`) keeps what the import read from Kajabi's admin. Silver is `member_activities` rows
 * with `source = "kajabi"`, `related_id = "email_broadcast:<Kajabi id>"`, rebuilt one broadcast at a time: delete that
 * broadcast's rows, insert what its events say now, so a re-run, a later import and a manual reprocess converge. A recipient
 * with no member stays in Bronze and is projected on the next run after the member exists. Same shape as the Resend
 * rows (`src/lib/email-events.ts`): communication, system, engagement value 0 (a tracking pixel must not move a score).
 *
 * Only the subject goes on a row, never the body. An event Kajabi gave no time for says so in its description and carries
 * `data.time_approximate = true`.
 */

export const KAJABI_EMAIL_ACTIVITY_SOURCE = "kajabi";
export const kajabiEmailRelatedId = (broadcastId: string) => `email_broadcast:${broadcastId}`;

const BATCH = 20;
const INSERT_CHUNK = 500;
const SUBJECT_FALLBACK = "(no subject)";
const APPROXIMATE_NOTE = "Time approximate: Kajabi gave no exact time for this";

type EmailActivity = Omit<NewActivity, "memberId">;

/** The timeline rows of ONE recipient of ONE broadcast, from their events. Delivery is a field of the "sent" row, not a row. */
export function kajabiEmailActivities(broadcast: KajabiEmailBroadcastSummary, events: KajabiEmailEventRow[]): EmailActivity[] {
  if (events.length === 0) return [];
  const subject = broadcast.subject?.trim() || broadcast.title?.trim() || SUBJECT_FALLBACK;
  const base = {
    category: "communication",
    source: KAJABI_EMAIL_ACTIVITY_SOURCE,
    relatedId: kajabiEmailRelatedId(broadcast.kajabi_id),
    engagementValue: 0,
    actorKind: "system",
  };
  const common = { broadcast_id: broadcast.kajabi_id, subject, via: "kajabi" };
  const describe = (event: KajabiEmailEventRow, text: string | null) =>
    [text, event.time_approximate ? APPROXIMATE_NOTE : null].filter(Boolean).join(". ") || null;
  const ofType = (type: string) => events.filter((e) => e.event_type === type).sort((a, b) => (a.occurred_at < b.occurred_at ? -1 : a.occurred_at > b.occurred_at ? 1 : 0));

  const rows: EmailActivity[] = [];
  const sent = ofType("sent")[0];
  if (sent) {
    const delivered = ofType("delivered")[0];
    rows.push({
      ...base,
      type: "email_sent",
      title: `Email sent: ${subject}`,
      description: describe(sent, "Sent from Kajabi"),
      occurredAt: sent.occurred_at,
      data: { ...common, delivered: Boolean(delivered), time_approximate: sent.time_approximate },
    });
  }
  const opened = ofType("opened")[0];
  if (opened) {
    rows.push({
      ...base,
      type: "email_opened",
      title: `Opened: ${subject}`,
      description: describe(opened, null),
      occurredAt: opened.occurred_at,
      data: { ...common, time_approximate: opened.time_approximate },
    });
  }
  for (const click of ofType("clicked")) {
    rows.push({
      ...base,
      type: "email_clicked",
      title: `Clicked a link in: ${subject}`,
      description: describe(click, click.link || null),
      occurredAt: click.occurred_at,
      data: { ...common, link: click.link || null, click_count: click.click_count, time_approximate: click.time_approximate },
    });
  }
  const bounced = ofType("bounced")[0];
  if (bounced) {
    rows.push({
      ...base,
      type: "email_bounced",
      title: `Bounced: ${subject}`,
      description: describe(bounced, null),
      occurredAt: bounced.occurred_at,
      data: { ...common, time_approximate: bounced.time_approximate },
    });
  }
  const unsubscribed = ofType("unsubscribed")[0];
  if (unsubscribed) {
    rows.push({
      ...base,
      type: "email_unsubscribed",
      title: `Unsubscribed from: ${subject}`,
      description: describe(unsubscribed, null),
      occurredAt: unsubscribed.occurred_at,
      data: { ...common, time_approximate: unsubscribed.time_approximate },
    });
  }
  return rows;
}

export interface KajabiEmailProjection {
  broadcasts: number;
  /** Timeline rows written. */
  rows: number;
  /** Distinct addresses whose events had no member (kept in Bronze). */
  unmatchedAddresses: number;
}

/**
 * Rebuilds the timeline rows of these broadcasts from Bronze: their old rows go, the rows their events say now are
 * written. Members are found by address, as members' stored (lower-cased) ones. Counts only.
 */
export async function projectKajabiEmails(
  repos: Pick<Repos, "members" | "kajabiEmails" | "activities">,
  broadcastIds: string[],
  { dryRun = false }: { dryRun?: boolean } = {},
): Promise<KajabiEmailProjection> {
  const unique = [...new Set(broadcastIds)];
  const result: KajabiEmailProjection = { broadcasts: unique.length, rows: 0, unmatchedAddresses: 0 };
  const unmatched = new Set<string>();

  for (const ids of chunk(unique, BATCH)) {
    const [events, summaries] = await Promise.all([repos.kajabiEmails.liveEvents(ids), repos.kajabiEmails.summaries(ids)]);
    const members = await repos.members.byEmails([...new Set(events.map((e) => e.email))]);
    const memberByEmail = new Map(members.map((m) => [m.email.toLowerCase(), m.id]));
    const summaryById = new Map(summaries.map((s) => [s.kajabi_id, s]));

    const rows: NewActivity[] = [];
    const byBroadcastAndEmail = new Map<string, KajabiEmailEventRow[]>();
    for (const event of events) {
      const key = `${event.broadcast_kajabi_id}\u0000${event.email}`;
      byBroadcastAndEmail.set(key, [...(byBroadcastAndEmail.get(key) ?? []), event]);
    }
    for (const group of byBroadcastAndEmail.values()) {
      const { broadcast_kajabi_id: broadcastId, email } = group[0];
      const memberId = memberByEmail.get(email);
      const summary = summaryById.get(broadcastId);
      if (!memberId) {
        unmatched.add(email);
        continue;
      }
      if (!summary) continue;
      for (const row of kajabiEmailActivities(summary, group)) rows.push({ ...row, memberId });
    }

    result.rows += rows.length;
    if (dryRun) continue;
    await repos.activities.removeForMany(KAJABI_EMAIL_ACTIVITY_SOURCE, ids.map(kajabiEmailRelatedId));
    for (const part of chunk(rows, INSERT_CHUNK)) await repos.activities.recordMany(part);
  }
  result.unmatchedAddresses = unmatched.size;
  return result;
}
