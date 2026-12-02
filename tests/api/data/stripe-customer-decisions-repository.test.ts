import { afterAll, beforeAll } from "vitest";
import type { Db } from "@/lib/data/db";
import { SupabaseStripeCustomerDecisionRepository } from "@/lib/data/stripe-customer-decisions";
import { defineStripeCustomerDecisionContract } from "@/tests/helpers/stripe-customer-decision-contract";
import { getTestSupabaseAdminClient } from "@/tests/helpers/supabase";

const db = getTestSupabaseAdminClient() as unknown as Db;
const admin = getTestSupabaseAdminClient();
const RUN = `${Date.now()}`;
let members: [string, string];
let staff: string;
let counter = 0;

beforeAll(async () => {
  const people = await db
    .from("members")
    .insert(["ada", "bea"].map((n) => ({ name: `Scd ${n} ${RUN}`, email: `${RUN}-scd-${n}@example.com`, joined_at: "2026-01-01", status: "active" })))
    .select("id, email");
  if (people.error) throw new Error(people.error.message);
  const byName = (n: string) => people.data.find((p) => p.email === `${RUN}-scd-${n}@example.com`)!.id;
  members = [byName("ada"), byName("bea")];
  const user = await admin.auth.admin.createUser({ email: `${RUN}-scd-staff@example.com`, email_confirm: true });
  if (user.error || !user.data.user) throw new Error(user.error?.message ?? "no user");
  staff = user.data.user.id;
});

// The member decisions go with the members (the foreign key cascades); the not-a-member rows by this run's customer ids.
afterAll(async () => {
  await db.from("stripe_customer_decisions").delete().like("stripe_customer_id", `cus_TEST${RUN}%`);
  await db.from("members").delete().in("id", members ?? []);
  if (staff) await admin.auth.admin.deleteUser(staff);
});

defineStripeCustomerDecisionContract("SupabaseStripeCustomerDecisionRepository", () => ({
  repo: () => new SupabaseStripeCustomerDecisionRepository(db),
  get members() {
    return members;
  },
  get staff() {
    return staff;
  },
  prefix: `${RUN}x${++counter}`,
}));
