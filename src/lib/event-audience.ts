import { audienceChainError } from "@/lib/audience-rules";

// Who an event is for and how people join it (events.announced_publicly, guests_allowed,
// registration, capacity, selection). Shared by the admin forms, the create/update
// routes and the member event page, so they agree on the values and the wording.

export const REGISTRATION_MODES = ["none", "signup", "application"] as const;
export type RegistrationMode = (typeof REGISTRATION_MODES)[number];

/** Whether people have to sign up or apply (the event takes sign-ups or has tickets): every mode but "none". */
export function registersPeople(registration: string | null | undefined): boolean {
  return registration === "signup" || registration === "application";
}

/**
 * Whether the admin event page says nothing is linked to show payments: a sign-up or application event with no linked
 * Kajabi offer and no linked Stripe product. A `null` count means not loaded yet, so the line never flashes.
 */
export function showNoPaymentsLinkedNotice(registration: string | null | undefined, offerCount: number | null, stripeProductCount: number | null): boolean {
  return registersPeople(registration) && offerCount === 0 && stripeProductCount === 0;
}

export const SELECTION_MODES = ["first_come", "selected"] as const;
export type SelectionMode = (typeof SELECTION_MODES)[number];

export const REGISTRATION_LABELS: Record<RegistrationMode, string> = {
  none: "No sign-up needed",
  signup: "Sign up",
  application: "Apply",
};

export const SELECTION_LABELS: Record<SelectionMode, string> = {
  first_come: "First come, first served",
  selected: "The hosts choose",
};

/** The audience fields of an event row. */
export interface EventAudience {
  announced_publicly: boolean;
  guests_allowed: boolean;
  registration: RegistrationMode;
  capacity: number | null;
  selection: SelectionMode;
}

/**
 * The audience as a form holds it: the guest speakers sit beside it because they are not a column of the event
 * (they are the prickle's guest speaker, or a Hub session's).
 */
export type EventAudienceForm = EventAudience & { speakers: string | null };

export const DEFAULT_AUDIENCE: EventAudience = {
  announced_publicly: false,
  guests_allowed: false,
  registration: "none",
  capacity: null,
  selection: "first_come",
};

export type AudienceParse = { ok: true; fields: Partial<EventAudience> } | { ok: false; error: string };

/**
 * The audience fields present in a request body, checked (`current` is what the event has now, for an update). A field the body leaves out is left
 * out of the result (so an update changes only what it names); an invalid one is an error.
 */
export function parseEventAudience(
  body: Record<string, unknown>,
  current: Pick<EventAudience, "announced_publicly" | "guests_allowed"> = DEFAULT_AUDIENCE,
): AudienceParse {
  const fields: Partial<EventAudience> = {};

  for (const key of ["announced_publicly", "guests_allowed"] as const) {
    if (body[key] === undefined) continue;
    if (typeof body[key] !== "boolean") return { ok: false, error: `${key} must be a boolean` };
    fields[key] = body[key];
  }
  if (body.registration !== undefined) {
    if (!(REGISTRATION_MODES as readonly unknown[]).includes(body.registration)) {
      return { ok: false, error: `registration must be one of: ${REGISTRATION_MODES.join(", ")}` };
    }
    fields.registration = body.registration as RegistrationMode;
  }
  if (body.selection !== undefined) {
    if (!(SELECTION_MODES as readonly unknown[]).includes(body.selection)) {
      return { ok: false, error: `selection must be one of: ${SELECTION_MODES.join(", ")}` };
    }
    fields.selection = body.selection as SelectionMode;
  }
  if (body.capacity !== undefined) {
    if (body.capacity !== null && (!Number.isInteger(body.capacity) || (body.capacity as number) <= 0)) {
      return { ok: false, error: "capacity must be a positive whole number, or empty for no limit" };
    }
    fields.capacity = body.capacity as number | null;
  }
  // Guests only at something announced publicly: checked against the flags the event will have, so an update
  // that names only one of them is judged with the other as it is now.
  const rule = audienceChainError({
    listed: true,
    publicly: fields.announced_publicly ?? current.announced_publicly,
    guests: fields.guests_allowed ?? current.guests_allowed,
  });
  if (rule) return { ok: false, error: rule };
  return { ok: true, fields };
}

/** What a member is told about joining, as short phrases: "Guests welcome", "Apply", "12 places". */
export function audienceSummary(event: {
  guests_allowed: boolean;
  registration: string;
  capacity: number | null;
  selection: string;
  /** Places still free, when known (an event that sells tickets): "Sold out!" or "3 of 12 places left" replaces "12 places". */
  spotsLeft?: number | null;
}): string[] {
  const parts: string[] = [];
  if (event.guests_allowed) parts.push("Guests welcome");
  if (event.registration === "signup") parts.push("Sign-up required");
  if (event.registration === "application") parts.push("Application required");
  if (event.capacity !== null) {
    if (event.spotsLeft === undefined || event.spotsLeft === null) parts.push(`${event.capacity} ${event.capacity === 1 ? "place" : "places"}`);
    else if (event.spotsLeft <= 0) parts.push("Sold out!");
    else parts.push(`${event.spotsLeft} of ${event.capacity} ${event.capacity === 1 ? "place" : "places"} left`);
    const selection = SELECTION_LABELS[event.selection as SelectionMode];
    if (event.registration !== "none" && selection) parts.push(selection);
  }
  return parts;
}

/**
 * The guest speakers in a request body, trimmed (empty is null); `value` is undefined when the body leaves them out.
 * Not part of `parseEventAudience`: they live on the prickle (or Hub session) the event stands on, not on the event.
 */
export function parseGuestSpeakers(body: Record<string, unknown>): { ok: true; value: string | null | undefined } | { ok: false; error: string } {
  if (body.speakers === undefined) return { ok: true, value: undefined };
  if (body.speakers !== null && typeof body.speakers !== "string") return { ok: false, error: "speakers must be text" };
  return { ok: true, value: typeof body.speakers === "string" && body.speakers.trim() ? body.speakers.trim() : null };
}
