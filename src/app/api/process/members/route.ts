import { createRepos } from "@/lib/data/repos";
import { syncAuthAccess } from "@/lib/auth-provisioning";
import { sendWelcomes } from "@/lib/welcome-notify";
import { requireApiPermission } from "@/lib/supabase/api-auth";
import { createServiceRoleClient } from "@/lib/supabase/service";
import { isMembershipOffer } from "@/lib/membership";
import { buildMembershipStints, fetchStripeTrialInfoByEmail, isRealMembershipStint } from "@/lib/kajabi/membership-history";
import { computeMemberTenure, computeActiveDays, computeTotalActiveMonths, computeInactiveGaps, type ActiveWindow, type HiatusWindow } from "@/lib/member-tenure";
import { buildMembersRunAliasMap, partitionEmailConflicts, resolveEmail as resolveEmailShared } from "@/lib/email-aliases";
import { toKajabiPhotoUrl } from "@/lib/member-avatar";
import { slackPhotoUrl } from "@/lib/slack-avatar-url";
import { memberPhotoPublicUrl, photoUrlFor } from "@/lib/member-photo";
import { NextRequest, NextResponse, after } from "next/server";
import { triggerAttendanceReprocessing } from "@/lib/processing/trigger";
import type { SupabaseClient } from "@supabase/supabase-js";
import { INSTAGRAM_CUSTOM_FIELD_HANDLE, resolveInstagramUrl, toSocialUrl } from "@/lib/kajabi/profile-fields";
import { applyProfileOverride, type ProfileOverride } from "@/lib/member-profile-overrides";
import { pickStripeCustomerByEmail } from "@/lib/stripe-customer-link";
import { attendanceMatchInputsChanged } from "@/lib/processing/attendance";
import { directStripeWindowsByCustomer, isLiveDirectStripeMembership, sponsoredMembershipWindows } from "@/lib/membership-coverage";
import { grantedWindowsByEmail, isLiveGrant, membershipOfferIds } from "@/lib/granted-membership";
import { coverageToday, membershipProductIds } from "@/lib/membership-coverage-loader";
import { kajabiConsentOf, mergeKajabiConsent } from "@/lib/kajabi/consent";
import { loginTeamByEmail, TEAM_ONLY_ROLE } from "@/lib/team-roles";

// toSocialUrl, the "Instagram Handle" custom-field handle, and the Instagram
// precedence (custom field first, socials.instagram as fallback) live in
// src/lib/kajabi/profile-fields.ts, shared with the member self-service profile editor.

// Extend timeout — member processing itself is fast (~10s), but we kick off
// background attendance reprocessing via after() which needs the remainder.
export const maxDuration = 300;

/**
 * Process Bronze layer data into Silver layer (members)
 *
 * NEW ARCHITECTURE: Follows medallion pattern
 *
 * Bronze sources:
 * 1. kajabi_contacts - All people in Kajabi (raw)
 * 2. kajabi_customers - People who made purchases (raw)
 * 3. kajabi_purchases - Purchase/subscription records (raw)
 * 4. kajabi_offers - Offer/product definitions (raw)
 * 5. staff - Team members
 *
 * This endpoint:
 * 1. Reads latest Bronze data (contacts, purchases, offers)
 * 2. Joins them to determine member status and trial flag
 * 3. Applies business logic
 * 4. Regenerates members table (UPSERT pattern to preserve UUIDs)
 */
// Bronze reads (billing, Slack users) page past Supabase's default 1000-row cap inside their
// repositories in src/lib/data/. See .claude/rules/api-routes-and-queries.md "Database Query Limits".

export async function POST(request: NextRequest) {
  const auth = await requireApiPermission(request, "data.pipeline.run");
  if (!auth.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (auth.forbidden) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const { supabase } = auth;

  try {
    // STEP 1: Load Bronze data + Local data.
    // kajabi_contacts, kajabi_customers, kajabi_purchases, kajabi_offers, and
    // stripe_customers can each exceed Supabase's default 1000-row cap, so
    // they're paginated in parallel loops (inside the repositories).
    // staff is a small Local-layer table and is not expected to approach that limit;
    // the email aliases are paginated by their repository.
    const [
      contacts,
      customers,
      purchases,
      offers,
      slackUsers,
      staffMembers,
      emailAliases,
      stripeCustomers,
      stripeSubscriptions,
      existingMembers,
      hiatusHistory,
      joinDateOverrides,
      profileOverrides,
      enrollmentWindows,
      sponsoredRows,
      membershipStripeProductIds,
      accountProfiles,
      rolesByUser,
    ] = await Promise.all([
      createRepos(supabase).billing.kajabiContactRows() as Promise<any[]>,
      createRepos(supabase).billing.kajabiCustomerRows() as Promise<any[]>,
      createRepos(supabase).billing.kajabiPurchaseRows() as Promise<any[]>,
      createRepos(supabase).billing.kajabiOfferRows() as Promise<any[]>,
      createRepos(supabase).slackUsers.list(),
      createRepos(supabase).staff.all(),
      createRepos(supabase).aliases.emailOwners(),
      createRepos(supabase).billing.stripeCustomers(),
      createRepos(supabase).billing.stripeSubscriptionRows(),
      createRepos(supabase).members.list().then((rows) => rows.map((m) => ({ id: m.id, email: m.email, kajabi_id: m.kajabiId, name: m.name, userId: m.userId }))),
      createRepos(supabase).memberStatus.allHiatuses(),
      createRepos(supabase).memberStatus.joinDateOverrides(),
      createRepos(supabase).memberStatus.profileOverrides(),
      createRepos(supabase).programs.membershipEnrollmentWindows(),
      createRepos(supabase).sponsoredAccess.all(),
      membershipProductIds(createRepos(supabase)),
      // Accounts and their roles are read with the service role: a caller that may run the pipeline but not read roles must not make everyone look role-less (which would take team status away).
      createRepos(createServiceRoleClient()).profiles.all(),
      createRepos(createServiceRoleClient()).profiles.allRoles(),
    ]);

    // Holders of the membership offers in Kajabi: membership staff granted leaves no purchase, so this is the only place
    // it shows (src/lib/granted-membership.ts).
    const grantMembershipOfferIds = membershipOfferIds(offers ?? []);
    const grantHolders = grantMembershipOfferIds.size > 0 ? await createRepos(supabase).kajabiCourses.offerHolders([...grantMembershipOfferIds]) : [];

    // Email alias resolution. Aliases point at a member (member_id); each
    // resolves to the email that member will have after this run — their
    // Kajabi contact's current email — not members.email, which is last
    // run's. See buildMembersRunAliasMap.
    const { aliasMap, runEmailByMemberId } = buildMembersRunAliasMap({
      aliases: emailAliases,
      members: existingMembers || [],
      contacts: contacts || [],
    });

    function resolveEmail(email: string): string {
      return resolveEmailShared(email, aliasMap);
    }

    // Stripe subscriptions' real trial-conversion dates, keyed by canonical
    // email — see src/lib/kajabi/membership-history.ts for why this matters
    // (Kajabi's created_at_kajabi is when a trial *started*, not when it
    // converted to a real transaction) and why it's keyed by email rather
    // than Kajabi customer ID (survives Kajabi-side contact merges).
    // Stripe invoices and charges are service role only (no admin grant), so this read uses the
    // service role; the caller was verified as an admin by requireApiPermission above.
    const stripeTrialInfoByEmail = await fetchStripeTrialInfoByEmail(
      createRepos(createServiceRoleClient()),
      Array.from(aliasMap, ([alias_email, canonical_email]) => ({ alias_email, canonical_email }))
    );

    console.log('[DEBUG] Bronze sources:', {
      contacts_count: contacts?.length || 0,
      customers_count: customers?.length || 0,
      purchases_count: purchases?.length || 0,
      offers_count: offers?.length || 0,
      slack_users_count: slackUsers?.length || 0,
      staff_count: staffMembers?.length || 0,
      email_aliases_count: emailAliases.length,
      stripe_customers_count: stripeCustomers?.length || 0,
      existing_members_count: existingMembers?.length || 0,
      hiatus_history_count: hiatusHistory?.length || 0,
      join_date_overrides_count: joinDateOverrides?.length || 0,
      profile_overrides_count: profileOverrides?.length || 0,
      enrollment_windows_count: enrollmentWindows.length,
      sponsored_access_count: sponsoredRows.length,
    });

    // STEP 2: Build lookup maps

    // Hiatus windows for tenure calculations (src/lib/member-tenure.ts): resolve
    // member_hiatus_history.member_id (our internal UUID) to the email this
    // run's tenure computation is keyed by: the member's email after this
    // run, so a member whose Kajabi email just changed keeps their hiatus,
    // join-date and profile overrides.
    const emailByMemberId = new Map<string, string>();
    for (const [memberId, email] of runEmailByMemberId) {
      emailByMemberId.set(memberId, resolveEmail(email));
    }
    const hiatusWindowsByEmail = new Map<string, HiatusWindow[]>();
    for (const hiatus of hiatusHistory || []) {
      const email = emailByMemberId.get(hiatus.member_id);
      if (!email) continue;
      const windows = hiatusWindowsByEmail.get(email) ?? [];
      windows.push({ startsAt: hiatus.start_date, endsAt: hiatus.end_date });
      hiatusWindowsByEmail.set(email, windows);
    }

    // Active coverage that no Kajabi stint backs, for the dated gaps (computeInactiveGaps) and tenure:
    // program cohort windows, sponsored access membership periods and membership subscriptions made
    // directly in Stripe (src/lib/membership-coverage.ts), the same notion of "active" as the admin
    // membership timeline. Keyed by the member's email after this run, like hiatus windows.
    const otherCoverageByEmail = new Map<string, ActiveWindow[]>();
    const addCoverage = (memberId: string, window: ActiveWindow) => {
      const email = emailByMemberId.get(memberId);
      if (!email) return;
      const windows = otherCoverageByEmail.get(email) ?? [];
      windows.push(window);
      otherCoverageByEmail.set(email, windows);
    };
    for (const enrollment of enrollmentWindows) {
      addCoverage(enrollment.memberId, { start: enrollment.startsAt, end: enrollment.expiresAt });
    }
    for (const row of sponsoredRows) {
      for (const window of sponsoredMembershipWindows([row])) addCoverage(row.memberId, window);
    }
    // A membership subscription made directly in Stripe (no Kajabi purchase behind it): its windows
    // are coverage, and a live one that is not paused makes its member active below. Matched to the
    // member by the Stripe customer's email (through the aliases), so another member's customer
    // never counts.
    const directWindowsByCustomer = directStripeWindowsByCustomer(stripeSubscriptions ?? [], membershipStripeProductIds, coverageToday());
    const customerEmailById = new Map<string, string>();
    for (const c of stripeCustomers ?? []) if (c.email) customerEmailById.set(c.stripe_customer_id, resolveEmail(c.email));
    for (const [customerId, windows] of directWindowsByCustomer) {
      const email = customerEmailById.get(customerId);
      if (!email) continue;
      otherCoverageByEmail.set(email, [...(otherCoverageByEmail.get(email) ?? []), ...windows]);
    }
    const liveDirectStripeEmails = new Set<string>();
    for (const sub of stripeSubscriptions ?? []) {
      const email = customerEmailById.get(sub.stripe_customer_id);
      if (email && isLiveDirectStripeMembership(sub, membershipStripeProductIds)) liveDirectStripeEmails.add(email);
    }

    // Legacy join-date corrections (member_join_date_overrides — see that
    // migration's comment): resolved to email the same way as hiatus windows
    // above, so they survive re-running this reprocess.
    const joinDateOverrideByEmail = new Map<string, string>();
    for (const override of joinDateOverrides || []) {
      const email = emailByMemberId.get(override.member_id);
      if (!email) continue;
      joinDateOverrideByEmail.set(email, override.first_joined_at);
    }

    // Member-edited bio / Facebook / X (member_profile_overrides, Local layer —
    // Settings > Profile). Matched by kajabi_id first (survives a Kajabi email
    // change, same key reprocess_members_atomic matches on), then by email for
    // staff-only members. Applied in STEP 5.6 via applyProfileOverride.
    const kajabiIdByMemberId = new Map<string, string>();
    for (const m of existingMembers || []) {
      if (m.kajabi_id) kajabiIdByMemberId.set(m.id, m.kajabi_id);
    }
    const profileOverrideByKajabiId = new Map<string, ProfileOverride>();
    const profileOverrideByEmail = new Map<string, ProfileOverride>();
    for (const override of profileOverrides || []) {
      const kajabiId = kajabiIdByMemberId.get(override.member_id);
      if (kajabiId) profileOverrideByKajabiId.set(kajabiId, override);
      const email = emailByMemberId.get(override.member_id);
      if (email) profileOverrideByEmail.set(email, override);
    }

    // Offer lookup by ID
    const offerMap = new Map<string, any>();
    if (offers && offers.length > 0) {
      for (const offer of offers) {
        offerMap.set(offer.kajabi_offer_id, offer);
      }
    }

    // Customer lookup by ID (for joining purchases → customer email)
    const customerMap = new Map<string, any>();
    if (customers && customers.length > 0) {
      for (const customer of customers) {
        customerMap.set(customer.kajabi_customer_id, customer);
      }
    }

    // Profile field lookup: email → customer (for avatar, bio, socials)
    const customerByEmail = new Map<string, any>();
    if (customers && customers.length > 0) {
      for (const customer of customers) {
        const email = resolveEmail(customer.email);
        const existing = customerByEmail.get(email);
        if (!existing || customer.updated_at_kajabi > existing.updated_at_kajabi) {
          customerByEmail.set(email, customer);
        }
      }
    }

    // Slack photo lookup: email → Slack profile image URL (avatar fallback,
    // ahead of Gravatar, for members who never uploaded a Kajabi avatar)
    const slackImageByEmail = new Map<string, string>();
    if (slackUsers && slackUsers.length > 0) {
      for (const slackUser of slackUsers) {
        const photo = slackPhotoUrl(supabase, slackUser);
        if (slackUser.email && photo) {
          slackImageByEmail.set(resolveEmail(slackUser.email), photo);
        }
      }
    }

    // Stripe customer ID lookup: email → stripe_customer_id. Several customers can share one email;
    // the one with a live subscription wins (src/lib/stripe-customer-link.ts), not the last one read.
    const stripeIdByEmail = pickStripeCustomerByEmail(stripeCustomers ?? [], stripeSubscriptions ?? [], resolveEmail);

    // Purchases by email (join via customer)
    const purchasesByEmail = new Map<string, any[]>();
    if (purchases && purchases.length > 0) {
      for (const purchase of purchases) {
        const customer = customerMap.get(purchase.kajabi_customer_id);
        if (customer?.email) {
          const email = resolveEmail(customer.email);
          if (!purchasesByEmail.has(email)) {
            purchasesByEmail.set(email, []);
          }
          purchasesByEmail.get(email)!.push(purchase);
        }
      }
    }

    // Membership granted in the Kajabi admin: a holder of a membership offer with no purchase of it is a member from
    // the grant day (a window like sponsored access); a live one makes its member active below, a revoked one only
    // leaves the dated window behind. Matched to the member through the contact's address and the aliases.
    const grantContactEmail = new Map<string, string>();
    for (const c of contacts ?? []) if (c.email) grantContactEmail.set(c.kajabi_contact_id, resolveEmail(c.email));
    const boughtOffersByEmail = new Map<string, Set<string>>();
    for (const [email, list] of purchasesByEmail) boughtOffersByEmail.set(email, new Set(list.map((p) => p.kajabi_offer_id).filter(Boolean)));
    const grantedByEmail = grantedWindowsByEmail(grantHolders, grantMembershipOfferIds, (id) => grantContactEmail.get(id) ?? null, boughtOffersByEmail);
    const liveGrantedEmails = new Set<string>();
    for (const [email, windows] of grantedByEmail) {
      otherCoverageByEmail.set(email, [...(otherCoverageByEmail.get(email) ?? []), ...windows]);
      if (windows.some(isLiveGrant)) liveGrantedEmails.add(email);
    }

    // STEP 3: Process Kajabi contacts into members
    const kajabiMembers = [];

    if (contacts && contacts.length > 0) {
      for (const contact of contacts) {
        const email = resolveEmail(contact.email);
        const contactPurchases = purchasesByEmail.get(email) || [];

        // Find active SUBSCRIPTION purchase (Quill & Cup Membership product)
        // Active = has an active purchase for a subscription offer
        const activePurchase = contactPurchases.find(p => {
          if (p.status !== 'active') return false;
          const offer = offerMap.get(p.kajabi_offer_id);
          // Check if offer is a subscription (data.attributes.subscription === true)
          return offer?.data?.attributes?.subscription === true;
        });

        let plan: string | null = null;

        if (activePurchase) {
          const offer = offerMap.get(activePurchase.kajabi_offer_id);
          if (offer) {
            // Determine plan from offer name
            const offerName = offer.name || '';
            if (isMembershipOffer(offerName)) {
              plan = 'Membership';
            } else if (offerName) {
              plan = 'Other';
            }
          }
        }

        // Determine member status.
        // Once a purchase survives past its trial window (or never had one), it
        // counts as a real subscription — cancelling after that always means
        // "cancelled", never falls back to "lead". A purchase cancelled *during*
        // its trial window never converted, so it doesn't count toward
        // "cancelled" — that person is still a "lead".
        let status: "lead" | "active" | "on_hiatus" | "cancelled";
        if (activePurchase || liveDirectStripeEmails.has(email) || liveGrantedEmails.has(email)) {
          // A live membership paid directly in Stripe, or granted in the Kajabi admin, counts as much as Kajabi's
          // (hiatus still wins, in the SQL).
          status = "active";
        } else {
          // A grant staff later revoked was a membership too: "cancelled", not "lead".
          const hadRealSubscription = grantedByEmail.has(email) || contactPurchases.some(p =>
            isRealMembershipStint(p, offerMap.get(p.kajabi_offer_id), email, stripeTrialInfoByEmail)
          );
          status = hadRealSubscription ? "cancelled" : "lead";
        }

        // Skip if missing required fields
        if (!contact.created_at_kajabi) {
          console.warn(`Skipping contact ${email}: missing created_at`);
          continue;
        }

        // Use email as name fallback
        const name = contact.name || email;
        if (!contact.name) {
          console.warn(`Contact ${email}: using email as name (no name in Kajabi)`);
        }

        const customer = customerByEmail.get(email);
        const attrs = customer?.data?.attributes;

        const now = new Date();
        const stints = buildMembershipStints(contactPurchases, offerMap, email, stripeTrialInfoByEmail);
        const tenure = computeMemberTenure(stints, hiatusWindowsByEmail.get(email) ?? [], now, otherCoverageByEmail.get(email) ?? []);

        // A legacy join-date override always wins over the computed value —
        // it exists specifically because Kajabi has no record of the true
        // date. If tenure didn't independently detect a rejoin (most-recent
        // still equals the un-overridden first-joined), pull most-recent
        // forward too — they've been continuously active since the real
        // join date, not just since Kajabi's earliest record of them.
        const joinDateOverride = joinDateOverrideByEmail.get(email);
        const firstJoinedAt = joinDateOverride ?? tenure.firstJoinedAt;
        const mostRecentJoinedAt =
          joinDateOverride && tenure.mostRecentJoinedAt === tenure.firstJoinedAt
            ? joinDateOverride
            : tenure.mostRecentJoinedAt;

        // total_active_months: the union of the Kajabi stints, membership-program, sponsored access and
        // direct Stripe coverage and, with a join-date override, everything since the override, minus
        // hiatus (computeTotalActiveMonths). Time two sources cover counts once. The SQL step in
        // reprocess_members_atomic only keeps this from going below the longest membership-program window.
        const totalActiveMonths = computeTotalActiveMonths(
          stints,
          otherCoverageByEmail.get(email) ?? [],
          hiatusWindowsByEmail.get(email) ?? [],
          joinDateOverride ?? null,
          now
        );

        kajabiMembers.push({
          email,
          _originalEmail: contact.email.toLowerCase(),
          name,
          joined_at: contact.created_at_kajabi.split('T')[0],
          first_joined_at: firstJoinedAt,
          most_recent_joined_at: mostRecentJoinedAt,
          total_active_months: totalActiveMonths,
          // Dated cancel/resubscribe gaps (hiatus windows are read live, not stored). Measured from
          // the effective first-joined date, so a join-date override leaves no gaps before it.
          inactive_periods: computeInactiveGaps(stints, firstJoinedAt, otherCoverageByEmail.get(email) ?? []),
          status,
          plan,
          source: 'kajabi',
          staff_role: null,
          user_id: null,
          kajabi_id: contact.kajabi_contact_id,
          stripe_customer_id: stripeIdByEmail.get(email) ?? null,
          photo_url: toKajabiPhotoUrl(attrs?.avatar, email, slackImageByEmail.get(email)),
          bio: attrs?.public_bio || null,
          instagram_url: resolveInstagramUrl(
            contact.data?.attributes?.[INSTAGRAM_CUSTOM_FIELD_HANDLE],
            attrs?.socials?.instagram
          ),
          facebook_url: toSocialUrl("https://facebook.com", attrs?.socials?.facebook),
          twitter_url: toSocialUrl("https://x.com", attrs?.socials?.twitter),
          kajabi_tags: Array.isArray(contact.data?.tags) ? contact.data.tags : [],
          ...kajabiConsentOf(contact),
        });
      }
    }

    // STEP 4: Build staff lookup map
    const staffByEmail = new Map<string, any>();
    if (staffMembers && staffMembers.length > 0) {
      for (const staff of staffMembers) {
        staffByEmail.set(resolveEmail(staff.email), staff);
      }
    }

    // STEP 4b: The team through a staff login role (admin, assistant, community manager, conversion
    // specialist). A login role is enough to be on the team; a staff row is not required. The staff row,
    // when there is one, still supplies the name and hire date; the role is always derived from the login roles (src/lib/team-roles.ts).
    const loginTeamByEmailMap = loginTeamByEmail({
      members: existingMembers || [],
      profiles: accountProfiles,
      rolesByUser,
      runEmailByMemberId,
      resolveEmail,
    });

    // STEP 5: Dedupe Kajabi contacts down to one canonical member per email.
    // Must happen BEFORE the staff merge below — a staff member who also has
    // a stray alias Kajabi contact (e.g. an old personal email that got
    // merged into their real account) produces two entries here for the same
    // canonical email, and merging staff data per-contact (rather than once,
    // after dedup) meant whichever contact happened to win the collision
    // could be the one that never got the staff merge, silently dropping
    // staff_role/status='active' for that person.
    const membersByEmail = new Map<string, any>();

    for (const member of kajabiMembers) {
      const existing = membersByEmail.get(member.email);
      if (existing) {
        // A merged member is subscribed only if every contact behind them is: one unsubscribed contact means no marketing email.
        const consent = mergeKajabiConsent(existing, member);
        Object.assign(existing, consent);
        Object.assign(member, consent);
        // Two Kajabi contacts resolved to the same canonical email (merged member).
        // Prefer the contact whose original email IS the canonical email — that's the
        // primary. The alias contact's data (name, kajabi_id, etc.) must not overwrite it.
        const existingIsCanonical = existing._originalEmail === member.email;
        const incomingIsCanonical = member._originalEmail === member.email;
        if (existingIsCanonical && !incomingIsCanonical) {
          // Keep existing primary; skip this alias contact
          continue;
        }
      }

      membersByEmail.set(member.email, member);
    }

    // STEP 5.5: Merge staff metadata into the deduped members.
    // Staff members are always active — they work for the company regardless of subscription status.
    for (const [email, member] of membersByEmail) {
      const staff = staffByEmail.get(email);
      const loginTeam = loginTeamByEmailMap.get(email);
      if (!staff && !loginTeam) continue;
      loginTeamByEmailMap.delete(email);
      if (!staff) {
        // Team through a login role only: no hire date to merge.
        member.staff_role = loginTeam!.role;
        member.status = 'active';
        member.inactive_periods = [];
        continue;
      }

      member.staff_role = loginTeam?.role ?? TEAM_ONLY_ROLE; // derived from the login roles; the staff row's own role column is not read
      member.status = 'active'; // Staff are always active
      member.inactive_periods = []; // ...so a lapsed Kajabi purchase is not a gap in their time (hiatus is still read live)
      // Use staff hire date if earlier than Kajabi joined_at
      if (staff.hire_date && staff.hire_date < member.joined_at) {
        member.joined_at = staff.hire_date;
      }
      if (staff.hire_date && (!member.first_joined_at || staff.hire_date < member.first_joined_at)) {
        member.first_joined_at = staff.hire_date;
        if (!member.most_recent_joined_at) member.most_recent_joined_at = staff.hire_date;
      }
      // Mark as processed
      staffByEmail.delete(email);
    }

    // Add staff members who have NO Kajabi record — always active
    for (const [email, staff] of staffByEmail) {
      const loginTeam = loginTeamByEmailMap.get(email);
      loginTeamByEmailMap.delete(email);
      const staffJoinedAt = staff.hire_date || '2020-01-01';
      const staffHiatusWindows = hiatusWindowsByEmail.get(email) ?? [];
      const now = new Date();
      membersByEmail.set(email, {
        email,
        name: staff.name,
        joined_at: staffJoinedAt,
        first_joined_at: staffJoinedAt,
        most_recent_joined_at: staffJoinedAt,
        total_active_months: Math.floor(
          computeActiveDays(staffJoinedAt, now.toISOString(), staffHiatusWindows, now) / 30
        ),
        inactive_periods: [],
        status: 'active' as const,
        plan: null,
        source: 'staff',
        staff_role: loginTeam?.role ?? TEAM_ONLY_ROLE,
        kajabi_id: null,
        stripe_customer_id: null,
        photo_url: null,
        bio: null,
        instagram_url: null,
        facebook_url: null,
        twitter_url: null,
        kajabi_tags: [],
      });
    }

    // Team through a login role, with no Kajabi record and no staff row: still a member of the team, always active.
    for (const [email, loginTeam] of loginTeamByEmailMap) {
      if (membersByEmail.has(email)) continue;
      const joinedAt = '2020-01-01';
      membersByEmail.set(email, {
        email,
        name: loginTeam.name,
        joined_at: joinedAt,
        first_joined_at: joinedAt,
        most_recent_joined_at: joinedAt,
        total_active_months: Math.floor(computeActiveDays(joinedAt, new Date().toISOString(), hiatusWindowsByEmail.get(email) ?? [], new Date()) / 30),
        inactive_periods: [],
        status: 'active' as const,
        plan: null,
        source: 'staff',
        staff_role: loginTeam.role,
        kajabi_id: null,
        stripe_customer_id: null,
        photo_url: null,
        bio: null,
        instagram_url: null,
        facebook_url: null,
        twitter_url: null,
        kajabi_tags: [],
      });
    }

    // STEP 5.6: Member-edited profile fields (three states per field, see
    // src/lib/member-profile-overrides.ts): never set (NULL) keeps the Kajabi value
    // above, a Hub value replaces it, and a field the member cleared ('') is
    // emptied — no Kajabi fallback.
    for (const [email, member] of membersByEmail) {
      const override =
        (member.kajabi_id && profileOverrideByKajabiId.get(member.kajabi_id)) || profileOverrideByEmail.get(email);
      if (override) {
        Object.assign(member, applyProfileOverride(member, override));
        // A photo of their own (our storage) outlasts the Kajabi, Slack and Gravatar address built above.
        member.photo_url = photoUrlFor(member.photo_url, override, (path) => memberPhotoPublicUrl(supabase, path));
      }
    }

    // A row whose email another member already has would fail the whole
    // run on members_email_key; hold it back and report it instead.
    const { rows: allMembers, conflicts: emailConflicts } = partitionEmailConflicts(
      Array.from(membersByEmail.values()),
      existingMembers || []
    );
    for (const conflict of emailConflicts) {
      console.error(
        `Skipping Kajabi contact ${conflict.kajabi_id}: email ${conflict.email} already belongs to member ${conflict.conflicting_member_id} (updating ${conflict.member_ids.join(", ")}). Merge the two members.`
      );
    }

    // NOTE: We deliberately do NOT early-return when allMembers is empty
    // (e.g. Kajabi/staff Bronze sources are both empty). reprocess_members_atomic's
    // Local-data steps (sponsored access, hiatus, program-cohort —
    // Steps 4-4d) run directly against the existing `members` table and don't
    // depend on new_data containing anything; Steps 1-3 simply become no-ops
    // when new_data is []. An early return here used to skip the RPC call
    // entirely, which silently skipped those steps too — a hiatus or
    // sponsored access period could never take effect in a run where Bronze happened to
    // be empty (this is exactly what the reprocessability tests for
    // member_hiatus_history/sponsored_access/program cohorts exercise:
    // no Kajabi contact, so nothing but those steps should touch status).

    const staffCount = allMembers.filter(m => m.staff_role !== null).length;
    const staffWithPurchases = allMembers.filter(m => m.staff_role !== null && m.status === 'active').length;
    console.log(`Combined sources: ${kajabiMembers.length} Kajabi members, ${staffCount} staff (${staffWithPurchases} with active purchases) = ${allMembers.length} unique members`);

    // STEP 6: UPSERT to Silver layer (preserves UUIDs for existing members)
    console.log("Upserting members to Silver layer (preserving UUIDs)...");

    const { error: upsertError } = await supabase.rpc('reprocess_members_atomic', {
      new_data: allMembers,
    });

    if (upsertError) {
      console.error("Error upserting members:", upsertError);
      throw upsertError;
    }

    // STEP 6.5: Keep staff.member_id in sync with the just-reprocessed
    // members table. Staff<->member matching itself still goes through
    // resolveEmail() (staffByEmail, above) — this just persists the result
    // as a real FK so other code (e.g. the admin Users page) can join on an
    // id instead of re-deriving the relationship by email every time.
    const freshMembers = (await createRepos(supabase).members.identities()).map(({ id, email, name }) => ({ id, email, name }));
    if (staffMembers && staffMembers.length > 0) {
      const memberIdByEmail = new Map(freshMembers.map((m: any) => [resolveEmail(m.email), m.id]));
      const staffUpdates: { id: string; member_id: string | null }[] = [];
      for (const staff of staffMembers) {
        const matchedId = memberIdByEmail.get(resolveEmail(staff.email)) ?? null;
        if (staff.member_id !== matchedId) {
          staffUpdates.push({ id: staff.id, member_id: matchedId });
        }
      }
      if (staffUpdates.length > 0) {
        await createRepos(supabase).staff.linkMembers(staffUpdates);
      }
    }

    // After the response is sent, reprocess attendance for the last 90 days.
    // This ensures any newly-added or newly-matchable members get their historical
    // Zoom attendance records created — making "matched → no attendance record" impossible.
    // Skipped when no member's id, name or email changed: attendance matching
    // reads nothing else from members, so the rebuild would rewrite the same rows.
    // (Every Slack import reprocesses members, so this used to run nightly.)
    if (attendanceMatchInputsChanged(existingMembers || [], freshMembers)) {
      const reprocessTo = new Date();
      const reprocessFrom = new Date(reprocessTo);
      reprocessFrom.setDate(reprocessFrom.getDate() - 90);
      after(async () => {
        try {
          await triggerAttendanceReprocessing({ from: reprocessFrom, to: reprocessTo });
        } catch (err) {
          console.error('Background attendance reprocessing failed after member change:', err);
        }
      });
    } else {
      console.log('No member id/name/email changed; skipping attendance reprocessing');
    }

    // Counted from the members table after reprocess_members_atomic, so hiatus,
    // sponsored access and program-cohort enrollments (applied inside the RPC)
    // are reflected -- the in-memory allMembers list is before those steps.
    const statuses = ["active", "on_hiatus", "cancelled", "lead"] as const;
    const statusCounts = await createRepos(supabase).members.countsByStatus();
    const statusBreakdown: Record<(typeof statuses)[number], number> = {
      active: statusCounts.get("active") ?? 0,
      on_hiatus: statusCounts.get("on_hiatus") ?? 0,
      cancelled: statusCounts.get("cancelled") ?? 0,
      lead: statusCounts.get("lead") ?? 0,
    };

    // Keep each login in step with the new statuses (a member on hiatus is banned, an active one is open): the
    // safety net behind recomputeMemberStatus. A failure here must not fail the reprocess.
    let accessSync: Awaited<ReturnType<typeof syncAuthAccess>> | null = null;
    try {
      accessSync = await syncAuthAccess(createRepos(createServiceRoleClient()), { apply: true });
    } catch (syncError) {
      console.error("Could not sync sign-in access after the member reprocess:", syncError instanceof Error ? syncError.message : syncError);
    }

    // Welcome the members who just joined (dry run unless the welcome_email flag is on for them). Never fails the reprocess.
    let welcome: Awaited<ReturnType<typeof sendWelcomes>> | null = null;
    try {
      welcome = await sendWelcomes(createRepos(createServiceRoleClient()));
    } catch (welcomeError) {
      console.error("Could not send the welcome emails after the member reprocess:", welcomeError instanceof Error ? welcomeError.message : welcomeError);
    }

    return NextResponse.json({
      success: true,
      processed: allMembers.length,
      emailConflicts,
      statusBreakdown,
      accessSync,
      welcome,
    });
  } catch (error: any) {
    console.error("Error processing members:", error);
    return NextResponse.json(
      { error: error.message || "Failed to process members" },
      { status: 500 }
    );
  }
}
