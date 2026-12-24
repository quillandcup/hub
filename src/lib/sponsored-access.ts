/**
 * Sponsored access: who paid for a member's access when the member did not (`sponsored_access`, docs/architecture/
 * BILLING_RECONCILIATION.md, "Sponsored access"). "Comped" means Quill & Cup paid; "gifted" means another member did, and
 * names them. A row is either a membership period (from `startsOn`, to `endsOn` or open-ended) or one purchase (a Kajabi
 * purchase, or an event the member attends with no purchase). Plain module: the form, the server actions and the billing
 * reconciliation share these rules.
 */

/** What a row covers. Membership is a period; the rest are one purchase each. */
export const SUPPORTED_COVERS = ["membership", "event", "course", "program"] as const;
export type SponsoredCovers = (typeof SUPPORTED_COVERS)[number];

/** Every kind the database accepts: who paid. `scholarship` is reserved for the scholarship fund and not offered yet (docs/TODO.md, "Scholarship fund"). */
export const SPONSOR_KINDS = ["comped", "gifted", "scholarship"] as const;
export type SponsorKind = (typeof SPONSOR_KINDS)[number];
/** The kinds staff can pick today. */
export const OFFERED_SPONSOR_KINDS = ["comped", "gifted"] as const satisfies readonly SponsorKind[];

export const SPONSOR_KIND_LABELS: Record<SponsorKind, string> = {
  comped: "Comped (Quill & Cup)",
  gifted: "Gifted (by a member)",
  scholarship: "Scholarship",
};

export const COVERS_LABELS: Record<SponsoredCovers, string> = {
  membership: "Membership",
  event: "Event",
  course: "Course",
  program: "Program",
};

export const IN_EXCHANGE_FOR_MAX = 300;
export const SUPPORTED_NOTE_MAX = 1000;

export interface SponsoredAccess {
  id: string;
  memberId: string;
  covers: SponsoredCovers;
  /** Eastern days, YYYY-MM-DD, both inclusive. A membership period always has `startsOn`; a null `endsOn` is open-ended. */
  startsOn: string | null;
  endsOn: string | null;
  kajabiPurchaseId: string | null;
  eventId: string | null;
  kind: SponsorKind;
  giverMemberId: string | null;
  inExchangeFor: string | null;
  note: string | null;
  createdBy: string | null;
  createdAt: string;
}

/** What staff enter. */
export interface SponsoredAccessInput {
  covers: SponsoredCovers;
  startsOn: string | null;
  endsOn: string | null;
  kajabiPurchaseId: string | null;
  eventId: string | null;
  kind: SponsorKind;
  giverMemberId: string | null;
  inExchangeFor: string | null;
  note: string | null;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const isDay = (value: string) => DAY.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);
const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null);

export const isSponsorKind = (value: unknown): value is SponsorKind => (SPONSOR_KINDS as readonly unknown[]).includes(value);
export const isSponsoredCovers = (value: unknown): value is SponsoredCovers => (SUPPORTED_COVERS as readonly unknown[]).includes(value);

/** Trims what came from a form or a request into an input, keeping what does not apply to the kind of row out of it (a purchase has no dates, a membership period no purchase). */
export function cleanSponsoredInput(raw: Partial<Record<keyof SponsoredAccessInput, unknown>> | null | undefined): SponsoredAccessInput {
  const covers = isSponsoredCovers(raw?.covers) ? raw.covers : "membership";
  const kind = isSponsorKind(raw?.kind) ? raw.kind : "comped";
  const membership = covers === "membership";
  return {
    covers,
    startsOn: membership ? text(raw?.startsOn) : null,
    endsOn: membership ? text(raw?.endsOn) : null,
    kajabiPurchaseId: membership ? null : text(raw?.kajabiPurchaseId),
    eventId: covers === "event" ? text(raw?.eventId) : null,
    kind,
    giverMemberId: kind === "gifted" ? text(raw?.giverMemberId) : null,
    inExchangeFor: text(raw?.inExchangeFor),
    note: text(raw?.note),
  };
}

/** Why an input can't be saved for this member, in a sentence for staff, or null when it can. */
export function sponsoredInputError(input: SponsoredAccessInput, memberId: string): string | null {
  if (!isSponsoredCovers(input.covers)) return "Choose what it covers.";
  if (!(OFFERED_SPONSOR_KINDS as readonly string[]).includes(input.kind)) return "Choose who paid: comped or gifted.";
  if (input.covers === "membership") {
    if (!input.startsOn || !isDay(input.startsOn)) return "Choose the first day it covers.";
    if (input.endsOn && !isDay(input.endsOn)) return "The last day is not a date.";
    if (input.endsOn && input.endsOn < input.startsOn) return "The last day can't be before the first.";
  } else if (!input.kajabiPurchaseId && !input.eventId) {
    return "Choose the purchase it covers.";
  }
  if (input.kind === "gifted") {
    if (!input.giverMemberId) return "Choose the member who gave it.";
    if (input.giverMemberId === memberId) return "The giver has to be someone else.";
  }
  if (input.inExchangeFor && input.inExchangeFor.length > IN_EXCHANGE_FOR_MAX) return `Keep "in exchange for" under ${IN_EXCHANGE_FOR_MAX} characters.`;
  if (input.note && input.note.length > SUPPORTED_NOTE_MAX) return `Keep the note under ${SUPPORTED_NOTE_MAX} characters.`;
  return null;
}

/** Whether an Eastern day falls in a membership period (both ends inclusive; no end is open). */
export function periodTouches(day: string, period: Pick<SponsoredAccess, "startsOn" | "endsOn">): boolean {
  return period.startsOn !== null && day >= period.startsOn && (period.endsOn === null || day <= period.endsOn);
}

/** The period's dates for a person: "2026-06-01 to 2026-08-31", or "from 2026-06-01, open-ended". */
export function periodText(period: Pick<SponsoredAccess, "startsOn" | "endsOn">): string {
  if (!period.startsOn) return "";
  return period.endsOn ? `${period.startsOn} to ${period.endsOn}` : `from ${period.startsOn}, open-ended`;
}

/**
 * Who paid, in a few words for a reconciliation reason: "Comped through 2027-05-31, in exchange for hosting the spring
 * retreat", "Gifted by Ada Example, open-ended", "Comped" for a purchase. `giverName` is the giver's display name
 * (getMemberDisplayName), or null when unknown.
 */
export function sponsorPhrase(s: Pick<SponsoredAccess, "covers" | "kind" | "endsOn" | "inExchangeFor">, giverName: string | null): string {
  const who = s.kind === "gifted" ? `Gifted by ${giverName ?? "a member"}` : s.kind === "scholarship" ? "Scholarship" : "Comped";
  const until = s.covers !== "membership" ? "" : s.endsOn ? ` through ${s.endsOn}` : ", open-ended";
  const exchange = s.inExchangeFor ? `, in exchange for ${s.inExchangeFor}` : "";
  return `${who}${until}${exchange}`;
}

/** A purchase of the member's that a row can cover, as the form offers it: from their billing schedules. */
export interface SponsorablePurchase {
  covers: Exclude<SponsoredCovers, "membership">;
  kajabiPurchaseId: string | null;
  eventId: string | null;
  /** "Fall Retreat, bought 2026-03-05". */
  label: string;
}

/** The schedules' shape this module reads (type only, so the module stays plain). */
interface ScheduleLike {
  purchaseType: string;
  label: string;
  event?: { id: string } | undefined;
  purchase?: { purchaseId: string | null; day: string | null; offerName: string } | undefined;
}

/**
 * The event, course and program purchases of a member's billing schedules, once each: a Kajabi purchase by its id, an
 * event attended with no purchase by the event. Oldest first.
 */
export function sponsorablePurchases(schedules: readonly ScheduleLike[]): SponsorablePurchase[] {
  const out = new Map<string, { purchase: SponsorablePurchase; day: string }>();
  for (const s of schedules) {
    if (s.purchaseType !== "event" && s.purchaseType !== "course" && s.purchaseType !== "program") continue;
    const covers = s.purchaseType;
    const purchaseId = s.purchase?.purchaseId ?? null;
    const eventId = covers === "event" ? (s.event?.id ?? null) : null;
    if (!purchaseId && !eventId) continue;
    const key = purchaseId ? `p:${purchaseId}` : `e:${eventId}`;
    if (out.has(key)) continue;
    const day = s.purchase?.day ?? "";
    out.set(key, { purchase: { covers, kajabiPurchaseId: purchaseId, eventId, label: `${s.label}${purchaseId ? (day ? `, bought ${day}` : "") : ", no purchase on record"}` }, day });
  }
  return [...out.values()].sort((a, b) => a.day.localeCompare(b.day) || a.purchase.label.localeCompare(b.purchase.label)).map((entry) => entry.purchase);
}

/**
 * The purchases a row can cover, plus the events no schedule of the member names: comped or gifted tickets of an event they
 * have no purchase for (a ticket given in the Kajabi admin, or one that is only on the attendee list). Newest event first, after
 * the purchases; an event already in `purchases` is not repeated.
 */
export function withEventChoices(purchases: SponsorablePurchase[], events: readonly { id: string; title: string; starts_at: string }[]): SponsorablePurchase[] {
  const known = new Set(purchases.flatMap((p) => (p.eventId ? [p.eventId] : [])));
  const extra = events
    .filter((e) => !known.has(e.id))
    .sort((a, b) => b.starts_at.localeCompare(a.starts_at) || a.title.localeCompare(b.title))
    .map((e): SponsorablePurchase => ({ covers: "event", kajabiPurchaseId: null, eventId: e.id, label: `${e.title}, ${e.starts_at.slice(0, 10)}, no purchase on record` }));
  return [...purchases, ...extra];
}

/** A row as the member's page shows it: the giver's display name, and the purchase it covers in words. */
export interface SponsoredAccessView extends SponsoredAccess {
  giverName: string | null;
  /** The purchase's label, or null for a membership period (or a purchase no longer in the member's schedules). */
  purchaseLabel: string | null;
}
