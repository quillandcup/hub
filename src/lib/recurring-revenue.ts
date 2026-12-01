/**
 * Gross and net churn, in members and in dollars, per Eastern month and over the 12 complete months before this one.
 * Pure: the loader (`src/lib/revenue-metrics-loader.ts`) turns Stripe payments and program cohorts into each person's
 * paid membership periods and program value. Architecture notes: docs/architecture/REVENUE_INSIGHT.md, "Gross and net churn".
 *
 * Members: gross churn is the members who left over those active on the 1st; net churn takes off those who came back.
 * New members are growth, not netted.
 *
 * Dollars, on a person's monthly recurring value: while the timeline has her active, the price per month of each
 * membership subscription she paid for the period covering the instant, plus, while a cohort of a program that includes
 * membership covers her, the program's full price (paid in full or by plan, missed instalments included, less
 * refunds) spread evenly over the cohort's whole months: accrual, not cash. On hiatus or gone she is
 * worth nothing; comped, or paused with nothing paid, nothing either. Payment plans for retreats and courses are not
 * recurring revenue and are not counted. Between the 1st of one month and the next, each person's change in value is
 * exactly one of: new, reactivation (back from hiatus or came back), expansion, contraction (including going on
 * hiatus), or lost (left), so start + new + expansion + reactivation − lost − contraction = end, always.
 */
import { easternMonth, monthStartMs, shiftMonth, stateAt, stretchesOf, type MemberState, type MembershipMovement, type PersonTimeline } from "@/lib/membership-movement";

const DAY_MS = 24 * 60 * 60 * 1000;
/** The average length of a month, to turn billing intervals and cohorts into months. */
export const AVERAGE_MONTH_MS = 30.4375 * DAY_MS;

/** A membership subscription counts as paid for from a payment until the period it paid for ends. */
export interface PaidPeriod {
  subscriptionId: string;
  /** Instants (ms): the payment, and the end of the period it paid for (with a grace for card retries). */
  start: number;
  end: number;
  /** The subscription's price per month, after a lasting discount. */
  monthlyCents: number;
}

/**
 * A cohort of a program that includes membership, and what it is worth for the person: the program's full price
 * (a payment plan's every instalment, paid yet or not), less refunds.
 */
export interface ProgramCohortValue {
  start: number;
  end: number;
  valueCents: number;
}

/** What one person's recurring value is made of. */
export interface RecurringSources {
  paidPeriods: readonly PaidPeriod[];
  programs: readonly ProgramCohortValue[];
}

/**
 * How many months a cohort runs, by whole months: its length rounded (183 days is 6), at least one. A cohort that
 * starts or ends mid-month is not cut into part-months: each of its months is an equal share of the price.
 */
export const cohortMonths = (start: number, end: number) => Math.max(1, Math.round((end - start) / AVERAGE_MONTH_MS));

/**
 * A person's monthly recurring value in cents at an instant. Nothing unless she is active. Each membership
 * subscription paid for at that instant counts its monthly price once; each program cohort covering it counts the
 * program's full price over its months (spread over the time the service is delivered, not cash received).
 */
export function recurringValueAt(state: MemberState, sources: RecurringSources | undefined, at: number): number {
  if (state !== "active" || !sources) return 0;
  const programs = sources.programs.filter((p) => p.start <= at && at < p.end).reduce((sum, p) => sum + p.valueCents / cohortMonths(p.start, p.end), 0);
  const subscriptions = new Map<string, number>();
  for (const p of sources.paidPeriods) if (p.start <= at && at < p.end) subscriptions.set(p.subscriptionId, p.monthlyCents);
  return Math.round(programs + [...subscriptions.values()].reduce((sum, cents) => sum + cents, 0));
}

/** The dollar movement over a stretch of time. */
export interface DollarMovement {
  /** Recurring value at the start and the end. */
  startCents: number;
  endCents: number;
  /** First recurring value of a person who never had one before. */
  newCents: number;
  /** More from someone already paying (an upgrade to a program, a comp ending). */
  expansionCents: number;
  /** Back from hiatus, or came back after leaving. */
  reactivationCents: number;
  /** What the people who left were worth. */
  lostCents: number;
  /** Less from someone still a member: went on hiatus, or pays less. */
  contractionCents: number;
  /** (lost + contraction) / start, or null with nothing at the start. */
  grossRate: number | null;
  /** (lost + contraction − expansion − reactivation) / start; negative when growth from members outgrew losses. */
  netRate: number | null;
}

export interface DollarMonth extends DollarMovement {
  /** `YYYY-MM`, an Eastern calendar month. */
  month: string;
  /** Still running: the end is now. */
  partial: boolean;
}

export interface DollarChurn {
  /** The current month first, then the complete months before it. */
  months: DollarMonth[];
  /** The 12 complete months before the current one: from the 1st of the oldest to the 1st of this month. */
  trailing: DollarMovement & { from: string; to: string };
}

const rates = (m: Omit<DollarMovement, "grossRate" | "netRate">): DollarMovement => ({
  ...m,
  grossRate: m.startCents > 0 ? (m.lostCents + m.contractionCents) / m.startCents : null,
  netRate: m.startCents > 0 ? (m.lostCents + m.contractionCents - m.expansionCents - m.reactivationCents) / m.startCents : null,
});

/** Each month's dollar movement (the current month first, to now) and the trailing 12 complete months. Staff are left out. */
export function computeDollarChurn(input: { people: readonly PersonTimeline[]; sources: ReadonlyMap<string, RecurringSources>; nowMs: number }): DollarChurn {
  const { nowMs, sources } = input;
  const people = input.people
    .filter((p) => !p.staff)
    .map((p) => {
      const own = sources.get(p.memberId);
      const firstPaid = Math.min(...(own?.paidPeriods.map((x) => x.start) ?? []), ...(own?.programs.filter((x) => x.valueCents > 0).map((x) => x.start) ?? []));
      const stretches = stretchesOf(p.segments);
      return { stretches, sources: own, firstPaid, memberSince: stretches[0]?.start ?? Infinity };
    });
  const current = easternMonth(nowMs);

  const months: DollarMonth[] = Array.from({ length: 13 }, (_, i) => {
    const month = shiftMonth(current, i);
    const from = monthStartMs(month);
    const to = i === 0 ? nowMs : monthStartMs(shiftMonth(current, i - 1));
    const m = { startCents: 0, endCents: 0, newCents: 0, expansionCents: 0, reactivationCents: 0, lostCents: 0, contractionCents: 0 };
    for (const p of people) {
      const s0 = stateAt(p.stretches, from);
      const s1 = stateAt(p.stretches, to);
      const v0 = recurringValueAt(s0, p.sources, from);
      const v1 = recurringValueAt(s1, p.sources, to);
      m.startCents += v0;
      m.endCents += v1;
      if (v1 > v0) {
        if (v0 > 0) m.expansionCents += v1 - v0;
        else if (s0 === "hiatus") m.reactivationCents += v1;
        // Gone on the 1st: came back if she was a member before, else new.
        else if (s0 === "gone") m[p.memberSince < from ? "reactivationCents" : "newCents"] += v1;
        // Active on the 1st but worth nothing (a trial, a comp): her first payment is new, a later one expansion.
        else m[p.firstPaid >= from ? "newCents" : "expansionCents"] += v1;
      } else if (v1 < v0) {
        if (s1 === "gone") m.lostCents += v0;
        else m.contractionCents += v0 - v1;
      }
    }
    return { month, partial: i === 0, ...rates(m) };
  });

  const complete = months.slice(1);
  const sum = (key: "newCents" | "expansionCents" | "reactivationCents" | "lostCents" | "contractionCents") => complete.reduce((n, m) => n + m[key], 0);
  return {
    months,
    trailing: {
      from: complete[complete.length - 1].month,
      to: complete[0].month,
      ...rates({
        startCents: complete[complete.length - 1].startCents,
        endCents: complete[0].endCents,
        newCents: sum("newCents"),
        expansionCents: sum("expansionCents"),
        reactivationCents: sum("reactivationCents"),
        lostCents: sum("lostCents"),
        contractionCents: sum("contractionCents"),
      }),
    },
  };
}

/** Member churn over a stretch of time, counts beside the rates. */
export interface MemberChurn {
  /** Active on the 1st of the first month (the denominator). */
  activeAtStart: number;
  left: number;
  cameBack: number;
  /** New members: growth, shown apart and not netted. */
  joined: number;
  /** left / activeAtStart, or null with nobody active. */
  grossRate: number | null;
  /** (left − cameBack) / activeAtStart; negative when more came back than left. */
  netRate: number | null;
}

export interface MemberChurnMonth extends MemberChurn {
  month: string;
  partial: boolean;
}

const memberRates = (activeAtStart: number, left: number, cameBack: number, joined: number): MemberChurn => ({
  activeAtStart,
  left,
  cameBack,
  joined,
  grossRate: activeAtStart > 0 ? left / activeAtStart : null,
  netRate: activeAtStart > 0 ? (left - cameBack) / activeAtStart : null,
});

/** Gross and net member churn per month and over the 12 complete months, from the month-by-month movement. */
export function computeMemberChurn(movement: MembershipMovement): { months: MemberChurnMonth[]; trailing: MemberChurn & { from: string; to: string } } {
  const months = movement.months.map((m) => ({ month: m.month, partial: m.partial, ...memberRates(m.activeAtStart, m.churned, m.cameBack, m.joined) }));
  const complete = months.slice(1, 13);
  const total = (key: "left" | "cameBack" | "joined") => complete.reduce((n, m) => n + m[key], 0);
  return {
    months,
    trailing: {
      from: complete[complete.length - 1].month,
      to: complete[0].month,
      ...memberRates(complete[complete.length - 1].activeAtStart, total("left"), total("cameBack"), total("joined")),
    },
  };
}
