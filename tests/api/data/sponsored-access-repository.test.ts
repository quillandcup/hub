import { afterAll, beforeAll, beforeEach } from "vitest";
import type { Db } from "@/lib/data/db";
import { SupabaseSponsoredAccessRepository } from "@/lib/data/sponsored-access";
import { defineSponsoredAccessContract } from "@/tests/helpers/sponsored-access-contract";
import { getTestSupabaseAdminClient } from "@/tests/helpers/supabase";

const db = getTestSupabaseAdminClient() as unknown as Db;
const admin = getTestSupabaseAdminClient();
const RUN = `${Date.now()}`;
const created: string[] = [];
let members: [string, string, string];
let staff: string;
let eventId: string;
let prickleId: string;
let counter = 0;

beforeAll(async () => {
  const user = await admin.auth.admin.createUser({ email: `${RUN}-spon-staff@example.com`, email_confirm: true });
  if (user.error || !user.data.user) throw new Error(user.error?.message ?? "no user");
  staff = user.data.user.id;
  const type = await db.from("prickle_types").select("id").eq("normalized_name", "event").single();
  if (type.error) throw new Error(type.error.message);
  const prickle = await db
    .from("prickles")
    .insert({ source: "calendar", type_id: type.data.id, title: `Sponsored Retreat ${RUN}`, start_time: "2097-03-01T10:00:00Z", end_time: "2097-03-02T10:00:00Z" })
    .select("id")
    .single();
  if (prickle.error) throw new Error(prickle.error.message);
  prickleId = prickle.data.id;
  const event = await db.from("community_events").insert({ prickle_id: prickleId, slug: `sponsored-retreat-${RUN}`, event_type: "other" }).select("id").single();
  if (event.error) throw new Error(event.error.message);
  eventId = event.data.id;
});

// Three fresh members for every test, so each starts with no sponsored access.
beforeEach(async () => {
  const n = ++counter;
  const people = await db
    .from("members")
    .insert(["ada", "bea", "cy"].map((p) => ({ name: `Spon ${p} ${RUN} ${n}`, email: `${RUN}-${n}-spon-${p}@example.com`, joined_at: "2026-01-01", status: "active" })))
    .select("id, email");
  if (people.error) throw new Error(people.error.message);
  const byName = (p: string) => people.data.find((m) => m.email === `${RUN}-${n}-spon-${p}@example.com`)!.id;
  members = [byName("ada"), byName("bea"), byName("cy")];
  created.push(...members);
});

// The members take their rows with them (ON DELETE CASCADE), then the event, its prickle and the account.
afterAll(async () => {
  await db.from("members").delete().in("id", created);
  if (eventId) await db.from("community_events").delete().eq("id", eventId);
  if (prickleId) await db.from("prickles").delete().eq("id", prickleId);
  if (staff) await admin.auth.admin.deleteUser(staff);
});

defineSponsoredAccessContract("SupabaseSponsoredAccessRepository", () => ({
  repo: () => new SupabaseSponsoredAccessRepository(db),
  get members() {
    return members;
  },
  get staff() {
    return staff;
  },
  get eventId() {
    return eventId;
  },
}));
