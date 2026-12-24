import { afterAll, beforeAll } from "vitest";
import type { Db } from "@/lib/data/db";
import { SupabaseEmailLayoutRepository } from "@/lib/data/email-layouts";
import { defineEmailLayoutContract } from "@/tests/helpers/email-layout-contract";
import { getTestSupabaseAdminClient } from "@/tests/helpers/supabase";

const db = getTestSupabaseAdminClient() as unknown as Db;
const admin = getTestSupabaseAdminClient();
const RUN = `${Date.now()}`;
let staff: string;
let counter = 0;

beforeAll(async () => {
  const user = await admin.auth.admin.createUser({ email: `${RUN}-layout-staff@example.com`, email_confirm: true });
  if (user.error || !user.data.user) throw new Error(user.error?.message ?? "no user");
  staff = user.data.user.id;
});

// Layouts this file saved that a test did not delete are named with the run id; they go with the staff user's row (created_by is set null) and are removed here.
afterAll(async () => {
  await db.from("email_layouts").delete().like("name", `%${RUN}%`);
  if (staff) await admin.auth.admin.deleteUser(staff);
});

defineEmailLayoutContract("SupabaseEmailLayoutRepository", () => ({
  repo: () => new SupabaseEmailLayoutRepository(db),
  get userId() {
    return staff;
  },
  unique: (label) => `${label} ${RUN}-${++counter}`,
}));
