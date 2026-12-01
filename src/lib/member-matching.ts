/**
 * Centralized member matching logic for Zoom attendance processing
 *
 * This module provides a single source of truth for matching Zoom attendee
 * names to canonical member records.
 */

import { stringSimilarity, tokenize } from './text-similarity';

export interface Member {
  id: string;
  name: string;
  email: string;
}

export type { MemberAlias, MemberEmailAlias } from "@/lib/data/aliases";
import type { MemberAlias, MemberEmailAlias } from "@/lib/data/aliases";

export interface MatchResult {
  member_id: string;
  confidence: 'high' | 'medium' | 'low';
  method: 'email' | 'alias' | 'normalized_name';
}

export interface AmbiguousMatch {
  reason: 'ambiguous';
  candidates: Member[];
  attempted_name: string;
  attempted_email: string | null;
}

/**
 * Normalizes a name for fuzzy matching
 * - Converts to lowercase
 * - Removes non-alphanumeric characters (except spaces)
 * - Collapses multiple spaces
 * - Trims whitespace
 */
export function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The key aliases are compared by: lowercase, periods and apostrophes dropped ("J.K." is "jk", "O'Brien"
 * is "obrien"), any other punctuation a space ("Mary-Ann" is "mary ann"), spaces collapsed. Text with
 * no Latin letters (a name in another script) compares as its lowercased self. The same rule as
 * `public.name_alias_key`, which the add-alias conflict check uses, so "Ada C" and "Ada C." are one alias
 * to both the matcher and the check. Keep the two in step.
 */
export function aliasKey(name: string): string {
  const key = name
    .toLowerCase()
    .replace(/['\u2019.]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return key || name.trim().toLowerCase();
}

/**
 * Matches a name (and optional email) to a member record
 *
 * Matching rules (in priority order):
 * 1. Email exact match (if email provided and skipEmail=false) - HIGHEST confidence
 * 1.5. Email alias match (for merged members whose old email is now an alias)
 * 2. Alias match (case, punctuation and spacing ignored, a hyphen counting as a space; two members with the same alias is ambiguous) - HIGH confidence
 * 3. First name + last initial (e.g., "Katie P" → "Member 22") - HIGH confidence
 * 4. First name only (if unambiguous) - HIGH confidence
 * 5. Normalized name match - HIGH confidence
 *
 * @param attendeeName - The name to match (from Zoom, calendar, etc.)
 * @param attendeeEmail - Optional email address
 * @param members - Array of all members
 * @param aliases - Array of all name aliases
 * @param emailAliases - Array of email aliases (e.g., from merged members)
 * @param skipEmail - If true, skip email matching (useful when email is org account, not person)
 * @returns MatchResult if unique match found, AmbiguousMatch if multiple candidates, null if no match
 */
export function matchAttendeeToMember(
  attendeeName: string,
  attendeeEmail: string | null,
  members: Member[],
  aliases: MemberAlias[],
  emailAliases: MemberEmailAlias[] = [],
  skipEmail = false
): MatchResult | AmbiguousMatch | null {
  // Build lookup maps for O(1) matching
  const membersByEmail = new Map<string, Member>();
  const membersByNormalizedName = new Map<string, Member>();
  const aliasToMembers = new Map<string, Member[]>();

  // Index members by email and normalized name
  for (const member of members) {
    membersByEmail.set(member.email.toLowerCase(), member);
    membersByNormalizedName.set(normalizeName(member.name), member);
  }

  // Index aliases by aliasKey: aliases are disambiguation rules and should be flexible
  const membersById = new Map(members.map(m => [m.id, m]));
  for (const alias of aliases) {
    const member = membersById.get(alias.member_id);
    if (!member) continue;
    const key = aliasKey(alias.alias);
    const owners = aliasToMembers.get(key) ?? [];
    if (!owners.includes(member)) owners.push(member);
    aliasToMembers.set(key, owners);
  }

  // Index email aliases: alias_email → member (for merged members)
  const membersByEmailAlias = new Map<string, Member>();
  for (const emailAlias of emailAliases) {
    const member = membersByEmail.get(emailAlias.canonical_email.toLowerCase());
    if (member) {
      membersByEmailAlias.set(emailAlias.alias_email.toLowerCase(), member);
    }
  }

  // Rule 1: Try email match first (if not skipped and email provided)
  if (!skipEmail && attendeeEmail) {
    const member = membersByEmail.get(attendeeEmail.toLowerCase());
    if (member) {
      return {
        member_id: member.id,
        confidence: 'high',
        method: 'email'
      };
    }
  }

  // Rule 1.5: Try email alias match (handles merged members whose old email is now an alias)
  if (!skipEmail && attendeeEmail) {
    const member = membersByEmailAlias.get(attendeeEmail.toLowerCase());
    if (member) {
      return {
        member_id: member.id,
        confidence: 'high',
        method: 'email'
      };
    }
  }

  // Rule 2: Try alias match (case, punctuation and spacing ignored). Two members holding the same
  // alias is ambiguous; picking one would hand one of them the other's attendance or hosting.
  const aliasOwners = aliasToMembers.get(aliasKey(attendeeName));
  if (aliasOwners?.length === 1) {
    return {
      member_id: aliasOwners[0].id,
      confidence: 'high',
      method: 'alias'
    };
  }
  if (aliasOwners && aliasOwners.length > 1) {
    return {
      reason: 'ambiguous',
      candidates: aliasOwners,
      attempted_name: attendeeName,
      attempted_email: attendeeEmail,
    };
  }

  // Rule 3: Try first name + last initial pattern (e.g., "Katie P" → "Member 22")
  const nameInitialPattern = attendeeName.match(/^([A-Za-z]+)\s+([A-Za-z])\.?$/);
  if (nameInitialPattern) {
    const firstName = nameInitialPattern[1].toLowerCase();
    const lastInitial = nameInitialPattern[2].toLowerCase();

    // Find members where first name matches and last name starts with initial
    const candidates = members.filter(m => {
      const nameParts = m.name.toLowerCase().split(/\s+/);
      if (nameParts.length < 2) return false;
      const memberFirstName = nameParts[0];
      const memberLastName = nameParts[nameParts.length - 1];
      return memberFirstName === firstName && memberLastName.startsWith(lastInitial);
    });

    // Only use if exactly one match (unambiguous)
    if (candidates.length === 1) {
      return {
        member_id: candidates[0].id,
        confidence: 'high',
        method: 'normalized_name' // Using normalized_name method for now
      };
    } else if (candidates.length > 1) {
      // Multiple matches - ambiguous
      return {
        reason: 'ambiguous',
        candidates,
        attempted_name: attendeeName,
        attempted_email: attendeeEmail,
      };
    }
  }

  // Rule 4: Try first name only match (if unambiguous)
  if (attendeeName.split(/\s+/).length === 1) {
    // Single word - try matching by first name only
    const firstName = attendeeName.toLowerCase();
    const candidates = members.filter(m => {
      const nameParts = m.name.toLowerCase().split(/\s+/);
      return nameParts[0] === firstName;
    });

    // Only use if exactly one match (unambiguous)
    if (candidates.length === 1) {
      return {
        member_id: candidates[0].id,
        confidence: 'high',
        method: 'normalized_name' // Using normalized_name method for now
      };
    } else if (candidates.length > 1) {
      // Multiple matches - ambiguous
      return {
        reason: 'ambiguous',
        candidates,
        attempted_name: attendeeName,
        attempted_email: attendeeEmail,
      };
    }
  }

  // Rule 5: Try normalized full name match (fallback)
  const normalized = normalizeName(attendeeName);
  const member = membersByNormalizedName.get(normalized);
  if (member) {
    return {
      member_id: member.id,
      confidence: 'high',
      method: 'normalized_name'
    };
  }

  return null;
}

export interface MemberSuggestion {
  member: Member;
  score: number;
}

/**
 * Suggests likely member matches for a name/email that didn't match exactly
 * (e.g. for data hygiene UIs where the operator needs candidates to pick from).
 *
 * Whole-name similarity alone penalizes the common case where the input is
 * just a first name or nickname ("Annelies") and the candidate has a long full
 * name ("Annelies Brouwer Terpstra/Ann Fernby") — the length mismatch swamps the
 * edit distance even though one name's tokens are an exact match. So this
 * also scores at the token level and takes the best of the two views.
 *
 * Not used by attendance/calendar processing — that pipeline requires exact
 * matches via matchAttendeeToMember and treats ambiguity as unmatched.
 */
export function suggestMemberMatches(
  name: string,
  email: string | null,
  members: Member[],
  limit = 3
): MemberSuggestion[] {
  const normalizedInput = normalizeName(name);
  const inputTokens = tokenize(name);
  const emailLocalPart = email ? email.split('@')[0].toLowerCase() : null;

  const scored: MemberSuggestion[] = [];

  for (const member of members) {
    // Exact normalized-name matches are handled by the primary matcher upstream
    // (matchAttendeeToMember / matchSlackUsersToMembers) and would never reach
    // an "unmatched" state — skip so suggestions only ever cover real ambiguity.
    if (normalizedInput && normalizedInput === normalizeName(member.name)) continue;

    const memberTokens = tokenize(member.name);

    // View 1: whole-name similarity (favors two similarly-shaped full names)
    let score = name ? stringSimilarity(normalizedInput, normalizeName(member.name)) : 0;

    // View 2: best matching token pair (favors a first-name/nickname input
    // matching one token inside a longer full name)
    for (const it of inputTokens) {
      for (const mt of memberTokens) {
        const tokenScore = it === mt ? 1 : stringSimilarity(it, mt);
        if (tokenScore > score) score = tokenScore;
      }
    }

    // Substring containment, mirroring the plain substring search the operator
    // sees when typing into the manual member search box. Both sides must
    // meet the length floor — otherwise a degenerate short member name (e.g.
    // a real but malformed single-letter name) trivially matches as a
    // "substring" of almost any input just by sharing one letter.
    const normalizedMember = normalizeName(member.name);
    if (normalizedInput.length >= 3 && normalizedMember.length >= 3) {
      if (
        normalizedMember.includes(normalizedInput) ||
        normalizedInput.includes(normalizedMember)
      ) {
        score = Math.max(score, 0.9);
      }
    }

    if (emailLocalPart) {
      const memberLocalPart = member.email.split('@')[0].toLowerCase();
      if (emailLocalPart === memberLocalPart) {
        score = Math.max(score, 0.95);
      } else if (
        memberLocalPart.includes(emailLocalPart) ||
        emailLocalPart.includes(memberLocalPart)
      ) {
        score = Math.max(score, 0.6);
      }
    }

    if (score >= 0.65) {
      scored.push({ member, score: Math.min(score, 1) });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit);
}

/**
 * Batch match multiple attendees to members
 * Returns both matches and unmatched attendees for reporting
 */
export function batchMatchAttendees(
  attendees: Array<{ name: string; email: string | null }>,
  members: Member[],
  aliases: MemberAlias[],
  emailAliases: MemberEmailAlias[] = []
): {
  matches: Array<{ name: string; email: string | null; match: MatchResult }>;
  unmatched: Array<{ name: string; email: string | null }>;
} {
  const matches: Array<{ name: string; email: string | null; match: MatchResult }> = [];
  const unmatched: Array<{ name: string; email: string | null }> = [];

  for (const attendee of attendees) {
    const match = matchAttendeeToMember(attendee.name, attendee.email, members, aliases, emailAliases);
    if (match && 'member_id' in match) {
      matches.push({ ...attendee, match });
    } else {
      unmatched.push(attendee);
    }
  }

  return { matches, unmatched };
}
