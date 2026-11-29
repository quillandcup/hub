/**
 * The showcase seed: what makes the demo community look lived in for the admin screens and for a long-standing
 * member (a hundred members, a showcase member with a long history, outreach leads, hosting and badges). All of it
 * is invented, replaced on every run, and written as inputs: Kajabi and Stripe copies (Bronze), hiatuses, program
 * cohorts, outreach and badges (Local). The app's own `/api/process/members`, `/calendar` and `/attendance` then
 * build members, status, membership history, prickles and attendance, the way production does.
 *
 * Where the demo cannot derive something it is said in docs/product/DEMO_AND_HELP.md ("Showcase seed").
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { ORG_TIMEZONE } from "@/lib/config";
import { COMMUNITY } from "@/lib/data/profiles/community";
import { zonedTimeToUtc } from "@/lib/prickle-schedules";
import { hash01 } from "./attendance";
import { OUTREACH_TOUCHES_TODAY, showcaseCast, type ShowcaseMember } from "./showcase-cast";
import {
  SHOWCASE_MEMBER_EMAIL,
  SHOWCASE_TIMELINE,
  kajabiInputs,
  kajabiRows,
  stripeRows,
} from "./showcase-rows";
import { orgDate } from "./seed";

type Admin = SupabaseClient;

/** The Stripe customer of the showcase member. */
const SHOWCASE_STRIPE_CUSTOMER = "cus_demoshowcase";

/** Rows go in chunks, since a hundred members and a year of invoices are more than one request likes. */
async function insertChunked(table: { insert: (rows: never[]) => PromiseLike<{ error: { message: string } | null }> }, rows: Record<string, unknown>[], label: string) {
  for (let i = 0; i < rows.length; i += 400) {
    const { error } = await table.insert(rows.slice(i, i + 400) as never[]);
    if (error) throw new Error(`${label}: ${error.message}`);
  }
}

/** Clears and writes the Kajabi and Stripe copies the demo's members come from. */
export async function seedBillingInputs(admin: Admin, now: Date) {
  const cast = showcaseCast();
  const rows = kajabiRows(kajabiInputs(cast), now);
  const bronze = admin.schema("bronze");

  // Replace what an earlier run wrote (ids start with "demo-"; the demo member's contact and customer are written elsewhere).
  const clear = async (table: string, column: string, like: string) => {
    const { error } = await bronze.from(table).delete().like(column, like);
    if (error) throw new Error(`${table} clear: ${error.message}`);
  };
  await clear("kajabi_purchases", "kajabi_purchase_id", "demo-purchase-%");
  await clear("kajabi_customers", "kajabi_customer_id", "demo-customer-%");
  await clear("kajabi_contacts", "kajabi_contact_id", "demo-contact-%");
  await clear("stripe_charges", "stripe_charge_id", "ch_demo%");
  await clear("stripe_invoices", "stripe_invoice_id", "in_demo%");
  await clear("stripe_subscriptions", "stripe_subscription_id", "sub_demo%");
  await clear("stripe_customers", "stripe_customer_id", "cus_demo%");
  await clear("stripe_products", "stripe_product_id", "prod_demo%");

  const { error: offerError } = await bronze.from("kajabi_offers").upsert(rows.offers as never[], { onConflict: "kajabi_offer_id" });
  if (offerError) throw new Error(`kajabi_offers: ${offerError.message}`);
  await insertChunked(bronze.from("kajabi_contacts"), rows.contacts, "kajabi_contacts");
  await insertChunked(bronze.from("kajabi_customers"), rows.customers, "kajabi_customers");
  await insertChunked(bronze.from("kajabi_purchases"), rows.purchases, "kajabi_purchases");

  // The showcase member's billing: both memberships, the program's instalments, a declined card that worked on a retry, a partial refund.
  const billing = stripeRows(
    {
      customerId: SHOWCASE_STRIPE_CUSTOMER,
      email: SHOWCASE_MEMBER_EMAIL,
      name: COMMUNITY.people.find((p) => p.email === SHOWCASE_MEMBER_EMAIL)?.name ?? "",
      stints: [SHOWCASE_TIMELINE.firstStint, SHOWCASE_TIMELINE.secondStint],
      pausedDaysAgo: [[SHOWCASE_TIMELINE.hiatus.startedDaysAgo, SHOWCASE_TIMELINE.hiatus.endedDaysAgo]],
      oneOffs: [
        { daysAgo: SHOWCASE_TIMELINE.cohort.startsDaysAgo, cents: 45_000, description: `${SHOWCASE_TIMELINE.cohort.program}, instalment 1 of 2` },
        { daysAgo: SHOWCASE_TIMELINE.cohort.startsDaysAgo - 90, cents: 45_000, description: `${SHOWCASE_TIMELINE.cohort.program}, instalment 2 of 2` },
      ],
      failedThenPaidIndex: 14,
      partlyRefundedIndex: 3,
      refundedCents: 1000,
    },
    now,
  );
  const { error: productError } = await bronze.from("stripe_products").insert(billing.product as never);
  if (productError) throw new Error(`stripe_products: ${productError.message}`);
  const { error: customerError } = await bronze.from("stripe_customers").insert(billing.customer as never);
  if (customerError) throw new Error(`stripe_customers: ${customerError.message}`);
  await insertChunked(bronze.from("stripe_subscriptions"), billing.subscriptions, "stripe_subscriptions");
  await insertChunked(bronze.from("stripe_invoices"), billing.invoices, "stripe_invoices");
  await insertChunked(bronze.from("stripe_charges"), billing.charges, "stripe_charges");
}

/** Member ids by email, for the demo's `@example.com` members. */
async function memberIdsByEmail(admin: Admin): Promise<Map<string, string>> {
  const { data, error } = await admin.from("members").select("id, email").like("email", "%@example.com");
  if (error) throw new Error(`members: ${error.message}`);
  return new Map((data ?? []).map((m) => [m.email as string, m.id as string]));
}

/**
 * Local rows that sit on top of the processed members, written between two runs of `/api/process/members` (the second applies
 * them): hiatuses, the showcase member's program cohort, outreach ratings and touches. Replaces its own rows.
 */
export async function seedMemberHistory(admin: Admin, now: Date) {
  const ids = await memberIdsByEmail(admin);
  const cast = showcaseCast();
  const memberId = (email: string) => {
    const id = ids.get(email);
    if (!id) throw new Error(`No member for ${email}: run the members processing first`);
    return id;
  };

  // Hiatuses: the cast's, and the showcase member's.
  const showcaseId = memberId(SHOWCASE_MEMBER_EMAIL);
  const hiatusOwners = [showcaseId, ...cast.filter((m) => m.hiatus).map((m) => memberId(m.email))];
  const { error: hiatusClear } = await admin.from("member_hiatus_history").delete().in("member_id", hiatusOwners);
  if (hiatusClear) throw new Error(`member_hiatus_history clear: ${hiatusClear.message}`);
  const hiatuses = [
    {
      member_id: showcaseId,
      start_date: orgDate(-SHOWCASE_TIMELINE.hiatus.startedDaysAgo, now),
      end_date: orgDate(-SHOWCASE_TIMELINE.hiatus.endedDaysAgo, now),
      reason: SHOWCASE_TIMELINE.hiatus.reason,
    },
    ...cast
      .filter((m) => m.hiatus)
      .map((m) => ({
        member_id: memberId(m.email),
        start_date: orgDate(-(m.hiatus?.startedDaysAgo ?? 0), now),
        end_date: m.hiatus?.endsInDays === null || m.hiatus?.endsInDays === undefined ? null : orgDate(m.hiatus.endsInDays, now),
        reason: ["Busy season at work", "Family time", "Taking a break to recharge", "Moving house"][Math.floor(hash01(`${m.key}|reason`) * 4)],
      })),
  ];
  const { error: hiatusError } = await admin.from("member_hiatus_history").insert(hiatuses);
  if (hiatusError) throw new Error(`member_hiatus_history: ${hiatusError.message}`);

  // The showcase member's program cohort (membership included), between her two memberships.
  const { cohort } = SHOWCASE_TIMELINE;
  const { data: program, error: programError } = await admin
    .from("programs")
    .upsert({ name: cohort.program, slug: "finish-your-draft", description: "Six months to a finished draft, with a cohort.", includes_membership: true }, { onConflict: "slug" })
    .select("id")
    .single();
  if (programError || !program) throw new Error(`programs: ${programError?.message}`);
  const { error: cohortClear } = await admin.from("program_cohorts").delete().eq("program_id", program.id);
  if (cohortClear) throw new Error(`program_cohorts clear: ${cohortClear.message}`);
  const { data: cohortRow, error: cohortError } = await admin
    .from("program_cohorts")
    .insert({ program_id: program.id, name: cohort.name, starts_at: orgDate(-cohort.startsDaysAgo, now), expires_at: orgDate(-cohort.endsDaysAgo, now) })
    .select("id")
    .single();
  if (cohortError || !cohortRow) throw new Error(`program_cohorts: ${cohortError?.message}`);
  const { error: enrolError } = await admin.from("member_program_enrollments").insert({ member_id: showcaseId, cohort_id: cohortRow.id });
  if (enrolError) throw new Error(`member_program_enrollments: ${enrolError.message}`);

  // Outreach: how warm each lead is and when the team reached out; a few touches are today's.
  const leads = cast.filter((m) => m.outreach);
  const leadIds = leads.map((m) => memberId(m.email));
  for (const table of ["outreach_touches", "outreach_leads"] as const) {
    const { error } = await admin.from(table).delete().in("member_id", leadIds);
    if (error) throw new Error(`${table} clear: ${error.message}`);
  }
  const rated = leads.filter((m) => m.outreach?.status !== "cold");
  const { error: leadError } = await admin.from("outreach_leads").insert(rated.map((m) => ({ member_id: memberId(m.email), status: m.outreach?.status })));
  if (leadError) throw new Error(`outreach_leads: ${leadError.message}`);
  const dayStart = zonedTimeToUtc(orgDate(0, now), "00:00", ORG_TIMEZONE).getTime();
  const touches = leads.flatMap((m, i) => {
    const past = (m.outreach?.touchedDaysAgo ?? []).map((daysAgo) => new Date(now.getTime() - daysAgo * 86_400_000 - 3_600_000 * (1 + (i % 6))).toISOString());
    // The first few leads were also reached today (never earlier than this morning).
    const today = i < OUTREACH_TOUCHES_TODAY ? [new Date(Math.max(dayStart + 60_000, now.getTime() - (i + 1) * 17 * 60_000)).toISOString()] : [];
    return [...past, ...today].map((touched_at) => ({ member_id: memberId(m.email), touched_at }));
  });
  const { error: touchError } = await admin.from("outreach_touches").insert(touches);
  if (touchError) throw new Error(`outreach_touches: ${touchError.message}`);
}

/** Staff features that are previews in production and that the showcase screens need switched on. */
export async function seedShowcaseFlags(admin: Admin) {
  const rows = ["work_queue", "hedgieversaries", "big_sisters", "program_cohorts"].map((feature_key) => ({ feature_key, enabled_globally: true }));
  const { error } = await admin.from("feature_flags").upsert(rows, { onConflict: "feature_key" });
  if (error) throw new Error(`feature_flags: ${error.message}`);
}

/** Demo members never load an outside picture (the Gravatar address processing builds for an example.com address). */
export async function clearOutsidePhotos(admin: Admin) {
  const { error } = await admin.from("members").update({ photo_url: null }).like("email", "%@example.com").not("photo_url", "is", null);
  if (error) throw new Error(`members photo_url: ${error.message}`);
}

interface BadgeAward {
  key: string;
  daysAgo: number;
  note?: string;
}

/** Badge types of our own, beside the ones the migrations carry. */
const SHOWCASE_BADGE_TYPES = [
  { key: "sc_night_owl", name: "Night Owl", icon: "🦉", category: "community", description: "Wrote in more than ten late-evening prickles." },
  { key: "sc_streak_keeper", name: "Streak Keeper", icon: "🔥", category: "milestone", description: "Twelve weeks in a row." },
];

/** What the showcase member and a few others have been awarded (by hand: the automatic ones come from the numbers). */
const AWARDS: Record<string, BadgeAward[]> = {
  [SHOWCASE_MEMBER_EMAIL]: [
    { key: "founding_hedgie", daysAgo: 790 },
    { key: "program_180", daysAgo: 360, note: "Finished the Spring cohort" },
    { key: "self_editing_academy", daysAgo: 250 },
    { key: "arkansas_2024_retreat", daysAgo: 700 },
    { key: "colorado_cabin_2024_retreat", daysAgo: 430 },
    { key: "arkansas_2025_retreat", daysAgo: 300 },
    { key: "colorado_cabin_2025_retreat", daysAgo: 120 },
    { key: "fall_2025_virtual_retreat", daysAgo: 60 },
    { key: "finisher", daysAgo: 345, note: "THE END, one very long weekend" },
    { key: "sc_night_owl", daysAgo: 200 },
    { key: "sc_streak_keeper", daysAgo: 45 },
  ],
  "julia.sample@example.com": [{ key: "sc_streak_keeper", daysAgo: 30 }, { key: "arkansas_2025_retreat", daysAgo: 300 }],
  "willa.placeholder@example.com": [{ key: "founding_hedgie", daysAgo: 500 }, { key: "finisher", daysAgo: 90 }],
  "rosa.demo@example.com": [{ key: "sc_night_owl", daysAgo: 40 }],
};

/** Replaces the showcase badge awards (the profile's own two badges are left alone). */
export async function seedShowcaseBadges(admin: Admin, now: Date) {
  const { error: typeError } = await admin.from("badge_types").upsert(
    SHOWCASE_BADGE_TYPES.map((t) => ({ ...t, has_levels: false, is_automatic: false })),
    { onConflict: "key" },
  );
  if (typeError) throw new Error(`badge_types: ${typeError.message}`);
  const { data: types, error: typesError } = await admin.from("badge_types").select("id, key");
  if (typesError) throw new Error(`badge_types: ${typesError.message}`);
  const typeId = new Map((types ?? []).map((t) => [t.key as string, t.id as string]));
  const ids = await memberIdsByEmail(admin);
  const awardedKeys = [...new Set(Object.values(AWARDS).flatMap((a) => a.map((b) => b.key)))];
  const owners = Object.keys(AWARDS).flatMap((email) => (ids.has(email) ? [ids.get(email)!] : []));
  const { error: clearError } = await admin.from("member_badges").delete().in("member_id", owners).in("badge_type_id", awardedKeys.flatMap((k) => (typeId.has(k) ? [typeId.get(k)!] : [])));
  if (clearError) throw new Error(`member_badges clear: ${clearError.message}`);
  const rows = Object.entries(AWARDS).flatMap(([email, awards]) =>
    awards.flatMap((a) => {
      const member_id = ids.get(email);
      const badge_type_id = typeId.get(a.key);
      return member_id && badge_type_id ? [{ member_id, badge_type_id, occurred_at: orgDate(-a.daysAgo, now), note: a.note ?? null }] : [];
    }),
  );
  const { error } = await admin.from("member_badges").insert(rows);
  if (error) throw new Error(`member_badges: ${error.message}`);
}

/** The demo's upcoming events are announced to the public, with their pictures, so the home page's "Coming up" shows them live. */
export async function announceDemoEvents(admin: Admin) {
  const { data: events, error } = await admin.from("community_events").update({ announced_publicly: true }).is("deleted_at", null).select("image_id");
  if (error) throw new Error(`community_events: ${error.message}`);
  const images = (events ?? []).flatMap((e) => (e.image_id ? [e.image_id as string] : []));
  if (images.length === 0) return;
  const { error: mediaError } = await admin.from("media_assets").update({ is_public: true }).in("id", images);
  if (mediaError) throw new Error(`media_assets: ${mediaError.message}`);
}
