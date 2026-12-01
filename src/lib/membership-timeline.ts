// Reconciles a member's overlapping data sources (Kajabi membership stints,
// hiatuses, program-cohort enrollments, and the membership no Kajabi stint
// backs: supported access periods and membership subscriptions made directly
// in Stripe, src/lib/membership-coverage.ts) into a single flat,
// chronological, non-overlapping sequence of "what was true" segments.
//
// Why this exists: hiatuses happen *during* membership stints, not
// sequentially with them — a member can go on hiatus in the middle of an
// active subscription, resume, then cancel later. Treating each source as
// its own list of rows (as the UI previously did) produces a merged view
// where a hiatus row and the stint it interrupted sit side by side with no
// indication that one is nested inside the other, and "gap"/"active"
// captions computed within one source's own sequence get attached to
// visually-adjacent rows from a *different* source. Sweeping across all
// sources by time and assigning one state to every instant fixes both: each
// resulting segment has an unambiguous start/end and a single duration
// meaning (how long that exact state held), and adjacent segments are
// always truly adjacent in time.
//
// State priority at any instant (highest wins, mirrors reprocess_members_atomic):
//   1. hiatus            — a member on hiatus is not counted active, full stop
//   2. active            — a real Kajabi stint, OR other coverage (supported
//                           access, a direct Stripe membership), OR a
//                           program-cohort enrollment
//   3. gap                — none of the above cover this instant
//
// Date handling: hiatus, program-cohort and other-coverage dates are all
// calendar days with no real time-of-day, so they're parsed with `dayStart`
// (parseDateOnly by default) to avoid `new Date("2026-07-21")`'s UTC-midnight
// parsing rendering as the previous day in timezones behind UTC. Membership
// stints are TIMESTAMPTZ — real instants (actual Kajabi purchase
// timestamps) — so they're parsed as-is.

import { parseDateOnly } from "@/lib/member-tenure";
import type { CoverageWindow } from "@/lib/membership-coverage";

export type TimelineSegmentState = "active" | "hiatus" | "gap";

export interface MembershipStintInput {
  created_at_kajabi: string;
  derived_end_at: string | null;
}

export interface HiatusInput {
  id: string;
  start_date: string;
  end_date: string | null;
  reason: string | null;
  notes: string | null;
}

export interface ProgramEnrollmentInput {
  starts_at: string;
  expires_at: string | null;
  reason: string | null; // program name
}

export interface TimelineSegment {
  state: TimelineSegmentState;
  startDate: Date;
  endDate: Date | null; // null = ongoing (open-ended)
  reasonTags: string[]; // e.g. ["Membership"], ["Membership", "180 Program"], ["Comped"]
  hiatus?: { id: string; reason: string | null; notes: string | null };
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

type CoverageKind = "membership" | "hiatus" | "other" | "program";

interface Coverage {
  start: number;
  end: number | null; // null = open-ended
  kind: CoverageKind;
  label: string;
  hiatusId?: string;
  hiatusReason?: string | null;
  hiatusNotes?: string | null;
}

function coversInstant(c: Coverage, instant: number): boolean {
  return c.start <= instant && (c.end === null || c.end > instant);
}

function sameTags(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((t, i) => t === b[i]);
}

/**
 * `otherCoverage` is the membership no Kajabi stint backs (`src/lib/membership-coverage.ts`); each window's `end` is the
 * first day it does not cover. `dayStart` turns a day (a hiatus, a cohort, a coverage window) into the instant its day begins. The default is
 * midnight in the host's zone, which is what the member page renders; a caller that counts by Eastern day (the
 * Revenue & Churn page) passes Eastern midnight so the result doesn't depend on the server's zone.
 */
export function buildMembershipTimeline(
  membershipHistory: MembershipStintInput[],
  hiatusHistory: HiatusInput[],
  programOverrides: ProgramEnrollmentInput[] = [],
  otherCoverage: readonly CoverageWindow[] = [],
  { dayStart = parseDateOnly }: { dayStart?: (dateOnly: string) => Date } = {}
): TimelineSegment[] {
  const coverages: Coverage[] = [];

  for (const m of membershipHistory) {
    coverages.push({
      start: new Date(m.created_at_kajabi).getTime(),
      end: m.derived_end_at ? new Date(m.derived_end_at).getTime() : null,
      kind: "membership",
      label: "Membership",
    });
  }

  for (const h of hiatusHistory) {
    coverages.push({
      start: dayStart(h.start_date).getTime(),
      end: h.end_date ? dayStart(h.end_date).getTime() : null,
      kind: "hiatus",
      label: h.reason ?? "",
      hiatusId: h.id,
      hiatusReason: h.reason,
      hiatusNotes: h.notes,
    });
  }

  for (const p of programOverrides) {
    coverages.push({
      start: dayStart(p.starts_at).getTime(),
      end: p.expires_at ? dayStart(p.expires_at).getTime() : null,
      kind: "program",
      label: p.reason ?? "Program",
    });
  }

  for (const w of otherCoverage) {
    coverages.push({
      start: dayStart(w.start).getTime(),
      end: w.end ? dayStart(w.end).getTime() : null,
      kind: "other",
      label: w.label,
    });
  }

  if (coverages.length === 0) return [];

  const points = new Set<number>();
  for (const c of coverages) {
    points.add(c.start);
    if (c.end !== null) points.add(c.end);
  }
  const boundaries = [...points].sort((a, b) => a - b);

  const rawSegments: TimelineSegment[] = [];
  for (let i = 0; i < boundaries.length; i++) {
    const start = boundaries[i];
    const end = i + 1 < boundaries.length ? boundaries[i + 1] : null;
    if (end !== null && end <= start) continue;

    const probe = start; // half-open interval [start, end) — start is always covered by anything spanning this slice
    const hiatusCov = coverages.find((c) => c.kind === "hiatus" && coversInstant(c, probe));
    const membershipCovs = coverages.filter((c) => c.kind === "membership" && coversInstant(c, probe));
    const otherCovs = coverages.filter((c) => c.kind === "other" && coversInstant(c, probe));
    const programCovs = coverages.filter((c) => c.kind === "program" && coversInstant(c, probe));

    let state: TimelineSegmentState;
    const reasonTags: string[] = [];
    let hiatus: TimelineSegment["hiatus"];

    if (hiatusCov) {
      state = "hiatus";
      hiatus = { id: hiatusCov.hiatusId!, reason: hiatusCov.hiatusReason ?? null, notes: hiatusCov.hiatusNotes ?? null };
    } else if (membershipCovs.length > 0 || otherCovs.length > 0 || programCovs.length > 0) {
      state = "active";
      // A Kajabi stint is the primary reason; other coverage and programs follow it.
      if (membershipCovs.length > 0) reasonTags.push("Membership");
      for (const o of otherCovs) if (!reasonTags.includes(o.label)) reasonTags.push(o.label);
      for (const p of programCovs) reasonTags.push(p.label);
    } else {
      state = "gap";
    }

    rawSegments.push({
      state,
      startDate: new Date(start),
      endDate: end === null ? null : new Date(end),
      reasonTags,
      hiatus,
    });
  }

  const merged: TimelineSegment[] = [];
  for (const seg of rawSegments) {
    const prev = merged[merged.length - 1];
    if (
      prev &&
      prev.endDate !== null &&
      seg.startDate.getTime() === prev.endDate.getTime() &&
      prev.state === seg.state &&
      sameTags(prev.reasonTags, seg.reasonTags) &&
      (prev.hiatus?.id ?? null) === (seg.hiatus?.id ?? null)
    ) {
      prev.endDate = seg.endDate;
    } else {
      merged.push({ ...seg });
    }
  }

  // Drop a gap shorter than a day. A hiatus ends on a calendar date (local midnight) while a Kajabi
  // stint starts at a real time of day, so a hiatus that ends the day a membership begins leaves the
  // few hours between them as a "not a member, 0 days" row. That is the two kinds of date meeting,
  // not time spent away (the stored gaps in computeInactiveGaps are whole dates and never see it).
  for (let i = merged.length - 1; i >= 0; i--) {
    const seg = merged[i];
    if (seg.state === "gap" && seg.endDate !== null && seg.endDate.getTime() - seg.startDate.getTime() < MS_PER_DAY) {
      merged.splice(i, 1);
    }
  }

  // Drop a trailing open-ended gap: once every known source has lapsed with
  // nothing left covering "now", the member simply isn't currently active —
  // that's already obvious from the last real segment's end date, so an
  // infinite "gap, so far" row would just be noise on every lapsed member's
  // timeline.
  const last = merged[merged.length - 1];
  if (last && last.state === "gap" && last.endDate === null) merged.pop();

  return merged.sort((a, b) => b.startDate.getTime() - a.startDate.getTime());
}
