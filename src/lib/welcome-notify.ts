import { APP_URL, WELCOME_WINDOW_DAYS } from "@/lib/config";
import { syncAuthAccess } from "@/lib/auth-provisioning";
import { clock } from "@/lib/clock";
import type { ChannelId, OutboundMessage } from "@/lib/channels";
import type { Repos } from "@/lib/data/repos";
import type { FeatureKey } from "@/lib/features";
import { createNotifier } from "@/lib/notifications/notify";
import { chunk } from "@/lib/supabase/paginate";

/** The notification kind (src/lib/notifications/registry.ts); the `notification_log` kind is the same id. */
export const WELCOME_KIND = "welcome" as const;
/** Who gets the welcome for real; for everyone else the run only logs what it would do (see `liveMemberIds`). */
export const WELCOME_FLAG = "welcome_email" satisfies FeatureKey;
/** One welcome per member, ever. */
const WELCOME_DEDUP_KEY = "welcome";

const BATCH = 10;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The welcome a new member gets: what the Hub is, how to sign in, and three things to try first. The same for every member (no names,
 * so it is safe to log). The sign-in steps describe the sign-in page: an email address, then the code or link it emails.
 * DRAFT copy: the owner approves it before the flag goes on for anyone.
 */
export function welcomeMessage(): OutboundMessage {
  return {
    title: "Welcome to Hedgie Hub",
    text:
      "Hedgie Hub is where the Quill & Cup writing community keeps your prickles (our group writing sessions), your projects and goals, and the other members. " +
      "To sign in, enter your email address on the sign-in page, then use the code or the link we email you. " +
      "Three good first things: put a prickle on your calendar, add a project and a goal under Writing, and look through Members to find fellow writers.",
    url: `${APP_URL}/login`,
    linkLabel: "Sign in",
  };
}

export interface WelcomeResult {
  /** Active, non-staff members with an address who joined within the window. */
  eligible: number;
  /** Members welcomed on at least one channel. */
  sent: number;
  /** Members who would have been welcomed, in dry run (nothing was created, claimed or sent). */
  dryRun: number;
  /** Members welcomed on an earlier run. */
  alreadySent: number;
  /** Members who turned the welcome off on every channel: not claimed. */
  unreachable: number;
  /** Members whose login could not be made ready, so nothing was sent. Ids only. */
  loginFailed: string[];
  /** Members the message reached on no channel (the claim was given back). */
  notDelivered: number;
  /** Members a channel they get it on did not deliver to, by channel. */
  channelFailures: Partial<Record<ChannelId, number>>;
}

/** Whether the member's first join falls inside the window ending now. Dates (YYYY-MM-DD) count from the start of that day, UTC. */
export function joinedRecently(joinedAt: string | null | undefined, now: Date, windowDays: number): boolean {
  if (!joinedAt) return false;
  const joined = Date.parse(joinedAt);
  if (Number.isNaN(joined)) return false;
  return now.getTime() - joined <= windowDays * DAY_MS;
}

/**
 * Who the welcome is live for. A new member has no Hub account yet, so a flag's per-user preview cannot apply: it is on for everyone when
 * switched on globally, otherwise for members in a segment linked to the flag (segments work on members, not accounts).
 */
async function liveMemberIds(repos: Repos, memberIds: string[]): Promise<Set<string>> {
  if (memberIds.length === 0) return new Set();
  if (await repos.featureFlags.isGloballyEnabled(WELCOME_FLAG)) return new Set(memberIds);
  const links = await repos.featureFlags.segmentLinks(WELCOME_FLAG);
  if (links.length === 0) return new Set();
  return new Set(await repos.segments.memberIdsInSegments(links.map((l) => l.segmentId), memberIds));
}

/** Makes sure the member has an open login (created without any Supabase email), so the sign-in the message describes works. */
async function ensureLogin(repos: Repos, memberId: string): Promise<boolean> {
  try {
    const report = await syncAuthAccess(repos, { apply: true, memberId, createForActive: true, now: new Date(clock.now()) });
    return report.considered === 1 && report.failed === 0 && report.noAuthUser === 0 && report.staff === 0;
  } catch (error) {
    console.error("[welcome] could not prepare the login of member %s:", memberId, error instanceof Error ? error.message : error);
    return false;
  }
}

/**
 * One pass of the welcome (docs/product/WELCOME_EMAIL.md): every active member who is not staff, has an address, and first joined within
 * `WELCOME_WINDOW_DAYS` is welcomed once. The window is what stops the first run welcoming the whole community. For a member it is live
 * for: their login is made ready first (the message tells them to sign in), then the claim is taken in `notification_log`, then it is sent;
 * a claim that reached nobody is given back. For everyone else it is a dry run: it logs the member id, kind, why, channels and message, and
 * creates no login and writes no claim, so switching it on later starts from a clean slate. Safe to run twice.
 */
export async function sendWelcomes(repos: Repos, { now = new Date(clock.now()) }: { now?: Date } = {}): Promise<WelcomeResult> {
  const result: WelcomeResult = { eligible: 0, sent: 0, dryRun: 0, alreadySent: 0, unreachable: 0, loginFailed: [], notDelivered: 0, channelFailures: {} };
  const [active, adminUserIds] = await Promise.all([repos.members.list({ status: "active" }), repos.profiles.adminIds().then((ids) => new Set(ids))]);
  const candidates = active.filter(
    (m) =>
      m.email.trim() !== "" &&
      m.staffRole === null &&
      !(m.userId !== null && adminUserIds.has(m.userId)) &&
      joinedRecently(m.firstJoinedAt ?? m.joinedAt, now, WELCOME_WINDOW_DAYS)
  );
  result.eligible = candidates.length;
  if (candidates.length === 0) return result;

  const memberIds = candidates.map((m) => m.id);
  const [live, sent, notifier] = await Promise.all([
    liveMemberIds(repos, memberIds),
    repos.notificationLog.sentKeys(WELCOME_KIND, memberIds.map((memberId) => ({ memberId }))),
    createNotifier(repos, WELCOME_KIND, memberIds),
  ]);
  const message = welcomeMessage();

  const welcome = async (memberId: string) => {
    if (sent.get(memberId)?.has(WELCOME_DEDUP_KEY)) {
      result.alreadySent++;
      return;
    }
    // Opted out everywhere: no claim, so turning a channel back on still welcomes them.
    if (!notifier.canReach(memberId)) {
      result.unreachable++;
      return;
    }
    if (!live.has(memberId)) {
      console.info("[welcome] dry run: member %s, %s (new member, joined within %d days), channels [%s]: %s", memberId, WELCOME_KIND, WELCOME_WINDOW_DAYS, notifier.channelsFor(memberId).join(", "), message.text);
      result.dryRun++;
      return;
    }
    if (!(await ensureLogin(repos, memberId))) {
      result.loginFailed.push(memberId);
      return;
    }
    if (!(await repos.notificationLog.claim({ memberId }, WELCOME_KIND, WELCOME_DEDUP_KEY, now))) {
      result.alreadySent++;
      return;
    }
    const wanted = notifier.channelsFor(memberId);
    const delivered = await notifier.send(memberId, message);
    for (const channel of wanted.filter((c) => !delivered.includes(c))) result.channelFailures[channel] = (result.channelFailures[channel] ?? 0) + 1;
    if (delivered.length > 0) {
      result.sent++;
      return;
    }
    // Reached nobody: give the claim back so the next run tries again.
    result.notDelivered++;
    await repos.notificationLog.release({ memberId }, WELCOME_KIND, WELCOME_DEDUP_KEY);
  };

  for (const batch of chunk(memberIds, BATCH)) await Promise.all(batch.map(welcome));
  return result;
}
