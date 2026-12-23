"use server";

import { postingCaller } from "@/lib/chat/caller";
import { createServiceRoleClient } from "@/lib/supabase/service";
import { chatTransport } from "@/lib/chat/transports";
import type { OpenConversationResult } from "@/lib/chat/transport";
import { isId } from "@/lib/ids";
import { withAction } from "@/lib/analytics/server";
import { createRepos } from "@/lib/data/repos";
import { memberSearchItem } from "@/lib/member-search-item";

export type StartDmResult = { ok: true; channelId: string } | { ok: false; error: string };

const SLACK_DM_ERRORS: Record<Exclude<OpenConversationResult, { ok: true }>["reason"], string> = {
  not_production: "Slack direct messages only work on the live Hub.",
  not_connected: "Reconnect Slack in Settings to message people.",
  unknown_person: "They haven't connected Slack to the Hub yet, so there's no Slack direct message to open.",
  refused: "Slack wouldn't open that conversation. Try again in a moment.",
};

/**
 * The signed-in member opens their direct message with another member: their Slack DM, opened with their own token
 * (find-or-create in Slack, so the history is the same in both places). The other person sees it in their chat.
 */
async function startDirectMessageImpl(memberId: string): Promise<StartDmResult> {
  if (!isId(memberId, "mbr")) return { ok: false, error: "Something went wrong." };
  const caller = await postingCaller();
  if (!caller) return { ok: false, error: "Direct messages aren't available to you yet." };
  if (memberId === caller.identity.memberId) return { ok: false, error: "You can't message that person." };

  const opened = await chatTransport().openDirectConversation(createServiceRoleClient(), caller.identity.memberId, memberId);
  return opened.ok ? { ok: true, channelId: opened.channelId } : { ok: false, error: SLACK_DM_ERRORS[opened.reason] };
}

// Usage analytics: each action records whether it worked (src/lib/analytics/server.ts).
export async function startDirectMessage(memberId: string): Promise<StartDmResult> {
  return withAction("chat_dm_started", () => startDirectMessageImpl(memberId));
}

const DM_CANDIDATE_LIMIT = 8;

/** A person the picker offers: the name they are known by, and their legal name when it differs (both are searched). */
export interface DmCandidate {
  id: string;
  name: string;
  detail: string | null;
}

/**
 * Members the signed-in member can start a direct message with, found by what they typed (display or legal
 * name). Same gate as the picker: not in sudo, and with a way to message at all. Leaves out the caller and
 * anyone who is not active or has no Hub login (no one to read it); names only, from the directory every member can read.
 */
export async function searchDmCandidates(query: string): Promise<DmCandidate[]> {
  const text = query.trim().slice(0, 40);
  if (!text) return [];
  const caller = await postingCaller();
  if (!caller) return [];
  const repos = createRepos(createServiceRoleClient());
  const matches = (await repos.directory.matching(text, 40)).filter((m) => m.id !== caller.identity.memberId);
  if (matches.length === 0) return [];
  const ids = matches.map((m) => m.id);
  const [members, accounts] = await Promise.all([repos.members.byIds(ids), repos.members.userIdsByMemberId(ids)]);
  const active = new Set(members.filter((m) => m.status === "active").map((m) => m.id));
  return matches
    .filter((m) => active.has(m.id) && accounts.get(m.id))
    .slice(0, DM_CANDIDATE_LIMIT)
    .map((m) => memberSearchItem({ id: m.id, name: m.name, displayName: m.display_name }));
}
