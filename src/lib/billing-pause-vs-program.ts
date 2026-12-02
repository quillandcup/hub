import { PAUSE_VS_PROGRAM } from "@/lib/config";

/**
 * A member in a program that includes membership has the membership subscription paused in Stripe (`pause_collection`) and
 * billing starts again by itself on `resumes_at`. That date should be the day the program ends: earlier and the member is
 * billed while the program still covers the membership, later (or never) and the membership goes unbilled. Pure: the
 * billing reconciliation (`buildMembershipSchedule`) calls it and turns the result into a row. Docs:
 * docs/architecture/BILLING_RECONCILIATION.md, "A pause inside a program".
 *
 * All days are Eastern days as YYYY-MM-DD (a window's instant is cut to its date, as the rest of the reconciliation does).
 * The program's end is the last day the cohort covers, and billing should resume ON that day (the reconciliation's rule for a
 * program window: its last day is the one that resumes billing). A resume date from `earlyToleranceDays` before it to
 * `lateToleranceDays` after it is aligned.
 */

export interface PauseProgramTolerance {
  earlyDays: number;
  lateDays: number;
}

/** The tolerances from config/app.ts (`pauseVsProgram`). */
export const DEFAULT_PAUSE_PROGRAM_TOLERANCE: PauseProgramTolerance = {
  earlyDays: PAUSE_VS_PROGRAM.earlyToleranceDays,
  lateDays: PAUSE_VS_PROGRAM.lateToleranceDays,
};

export const PAUSE_PROGRAM_OUTCOMES = ["aligned", "early", "late", "no_resume", "ended_paused"] as const;
export type PauseProgramOutcome = (typeof PAUSE_PROGRAM_OUTCOMES)[number];

/** A cohort of a program that includes membership; a null end means it has none. */
export interface ProgramSpan {
  startDate: string;
  endDate: string | null;
}

export interface PauseProgramInput {
  /** Today, an Eastern day. */
  today: string;
  /** The member's cohorts of programs that include membership. */
  programs: readonly ProgramSpan[];
  /** The Eastern day each paused membership subscription resumes on, null when Stripe has no resume date. */
  pauses: readonly { resumesOn: string | null }[];
  /** The Eastern day of the member's last payment, null when none: a payment after a program ended means the pause is not about that program. */
  lastPaidDay: string | null;
  /** What the membership lists a month, in cents, when known. */
  monthlyCents: number | null;
  currency?: string;
  tolerance?: PauseProgramTolerance;
}

export interface PauseProgramResult {
  outcome: PauseProgramOutcome;
  /** The last day the program (the chain of cohorts) covers. */
  programEnd: string;
  /** The day the pause ends, null for none. */
  resumesOn: string | null;
  /** Early or late: how many days off. Ended: how many days ago the program ended. Otherwise null. */
  days: number | null;
  /** The day of the first charge the resume date causes, when it comes while the program still covers the membership. */
  firstChargeOn: string | null;
  /** The money at stake in cents: the first early charge, the unbilled days at a thirtieth of the month each, or a month for no date. Null when the price is unknown. */
  amountCents: number | null;
  currency: string;
  /** What is wrong, with the dates. */
  reason: string;
  /** What staff do about it. */
  action: string;
}

const addDays = (day: string, delta: number): string => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
};
const dayDiff = (a: string, b: string): number => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000);
const dateOf = (value: string): string => value.slice(0, 10);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;

/**
 * The stretch of the member's program the pause is about: cohorts that run back to back (the next starts on or before the day
 * after the previous one ends, or overlaps it) are one chain, and the chain's end is when billing should resume. The chain that
 * covers today; else the chain that ended most recently, but only when the member has not paid since it ended (a later pause
 * is not about that program). Cohorts that start later, with a gap, are not part of it. Null when there is none, or its end is open.
 */
export function programChain(programs: readonly ProgramSpan[], today: string, lastPaidDay: string | null): { start: string; end: string } | null {
  const spans = programs
    .map((p) => ({ start: dateOf(p.startDate), end: p.endDate ? dateOf(p.endDate) : null }))
    .sort((a, b) => a.start.localeCompare(b.start));
  const chains: { start: string; end: string | null }[] = [];
  for (const span of spans) {
    const last = chains.at(-1);
    if (last && last.end !== null && span.start <= addDays(last.end, 1)) {
      last.end = span.end === null ? null : span.end > last.end ? span.end : last.end;
    } else if (!(last && last.end === null)) {
      chains.push({ start: span.start, end: span.end });
    }
  }
  const covering = chains.find((c) => c.start <= today && (c.end === null || c.end >= today));
  if (covering) return covering.end === null ? null : { start: covering.start, end: covering.end };
  const ended = chains.filter((c): c is { start: string; end: string } => c.end !== null && c.end < today).sort((a, b) => b.end.localeCompare(a.end))[0];
  return ended && (lastPaidDay === null || lastPaidDay <= ended.end) ? ended : null;
}

/**
 * Compares a paused membership's resume date with the end of the program that covers it. Null when there is nothing to compare
 * (no program covers the member, the program has no end, or no paused subscription). `aligned` is a result too, so the caller
 * can tell "checked, fine" from "not applicable"; only the other outcomes are rows. With several paused subscriptions the first
 * one that is not aligned decides.
 */
export function checkPauseAgainstProgram(input: PauseProgramInput): PauseProgramResult | null {
  if (input.pauses.length === 0) return null;
  const chain = programChain(input.programs, input.today, input.lastPaidDay);
  if (!chain) return null;
  const tolerance = input.tolerance ?? DEFAULT_PAUSE_PROGRAM_TOLERANCE;
  const results = input.pauses.map((pause) => check(chain.end, pause.resumesOn, input, tolerance));
  return results.find((r) => r.outcome !== "aligned") ?? results[0];
}

function check(end: string, resumesOn: string | null, input: PauseProgramInput, tolerance: PauseProgramTolerance): PauseProgramResult {
  const { today, monthlyCents } = input;
  const currency = input.currency ?? "usd";
  const base = { programEnd: end, resumesOn, currency, days: null, firstChargeOn: null, amountCents: null };
  const aligned: PauseProgramResult = { ...base, outcome: "aligned", reason: `Billing resumes ${resumesOn ?? "now"}, lined up with the program ending ${end}.`, action: "" };
  const fix = `Change the resume date in Stripe to ${end}.`;
  const unbilled = (days: number) => (monthlyCents === null ? null : Math.round((monthlyCents * days) / 30));
  const worth = (cents: number | null) => (cents === null ? "" : ` (about ${money(cents)})`);
  const ended = end < today;
  const off = resumesOn === null ? null : dayDiff(resumesOn, end);

  if (resumesOn === null) {
    if (ended) {
      const ago = dayDiff(today, end);
      return {
        ...base,
        outcome: "ended_paused",
        days: ago,
        amountCents: monthlyCents,
        reason: `The program ended ${end} (${plural(ago, "day", "days")} ago) and the membership is still paused in Stripe with no resume date, so it is not being billed.`,
        action: "Resume the subscription in Stripe.",
      };
    }
    return {
      ...base,
      outcome: "no_resume",
      amountCents: monthlyCents,
      reason: `The membership is paused in Stripe with no resume date, but the program ends ${end}: billing never starts again.`,
      action: `Set the resume date in Stripe to ${end}.`,
    };
  }
  if (off !== null && off < 0 && -off > tolerance.earlyDays && !ended) {
    const early = -off;
    return {
      ...base,
      outcome: "early",
      days: early,
      firstChargeOn: resumesOn,
      amountCents: monthlyCents,
      reason: `Billing resumes ${plural(early, "day", "days")} before the program ends (${resumesOn} vs ${end}): the first charge on ${resumesOn}${monthlyCents === null ? "" : ` (${money(monthlyCents)})`} comes while the program still covers the membership.`,
      action: fix,
    };
  }
  if (ended) {
    // The program is over and the subscription is still paused: it should be billing now, unless the resume is a few days away.
    if (resumesOn <= today || (off !== null && off <= tolerance.lateDays)) return aligned;
    const ago = dayDiff(today, end);
    const late = dayDiff(resumesOn, today);
    return {
      ...base,
      outcome: "ended_paused",
      days: ago,
      amountCents: unbilled(dayDiff(resumesOn, end)),
      reason: `The program ended ${end} (${plural(ago, "day", "days")} ago) and the membership is still paused in Stripe until ${resumesOn}, ${plural(late, "more day", "more days")}: ${plural(dayDiff(resumesOn, end), "day", "days")} unbilled in all${worth(unbilled(dayDiff(resumesOn, end)))}.`,
      action: `Resume the subscription in Stripe now, or change the resume date to ${today}.`,
    };
  }
  if (off !== null && off > tolerance.lateDays) {
    const cents = unbilled(off);
    return {
      ...base,
      outcome: "late",
      days: off,
      amountCents: cents,
      reason: `Billing resumes ${plural(off, "day", "days")} after the program ends (${resumesOn} vs ${end}): the membership goes unbilled for ${plural(off, "day", "days")}${worth(cents)}.`,
      action: fix,
    };
  }
  return aligned;
}
