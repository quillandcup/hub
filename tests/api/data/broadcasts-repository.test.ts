import { afterAll, beforeAll } from "vitest";
import type { Db } from "@/lib/data/db";
import { SupabaseBroadcastRepository } from "@/lib/data/broadcasts";
import { defineBroadcastContract } from "@/tests/helpers/broadcast-contract";
import { getTestSupabaseAdminClient } from "@/tests/helpers/supabase";

const db = getTestSupabaseAdminClient() as unknown as Db;
const admin = getTestSupabaseAdminClient();
const RUN = `${Date.now()}`;
let staff: string;
let counter = 0;
const memberIds: string[] = [];

beforeAll(async () => {
  const user = await admin.auth.admin.createUser({ email: `${RUN}-broadcast-staff@example.com`, email_confirm: true });
  if (user.error || !user.data.user) throw new Error(user.error?.message ?? "no user");
  staff = user.data.user.id;
});

// The broadcasts this file saves stay (nothing deletes one: no role has the grant, on purpose) and are named with the run id; the members it made go.
afterAll(async () => {
  if (memberIds.length) await db.from("members").delete().in("id", memberIds);
  if (staff) await admin.auth.admin.deleteUser(staff);
});

defineBroadcastContract("SupabaseBroadcastRepository", () => ({
  repo: () => new SupabaseBroadcastRepository(db),
  get userId() {
    return staff;
  },
  unique: (label) => `${label} ${RUN}-${++counter}`,
  seedMembers: async (members) => {
    // `kajabi_subscribed` is a column another change added; the insert is untyped so this file does not depend on the generated types.
    const rows = members.map((m, i) => ({
      name: `Broadcast ${i} ${RUN}-${++counter}`,
      email: m.email ?? `${RUN}-${counter}-noaddress@example.com`,
      joined_at: "2026-01-01",
      status: m.status,
      kajabi_subscribed: m.kajabiSubscribed,
    }));
    const { data, error } = await db
      .from("members")
      .insert(rows as never)
      .select("id, email");
    if (error) throw new Error(error.message);
    const created = (data ?? []) as unknown as { id: string; email: string }[];
    memberIds.push(...created.map((m) => m.id));
    // A member with no address is stored with a placeholder: the column is NOT NULL, and a blank one is what "no address" is.
    const noAddress = created.filter((m) => m.email.endsWith("-noaddress@example.com")).map((m) => m.id);
    if (noAddress.length) {
      const { error: blankError } = await db.from("members").update({ email: "" }).in("id", noAddress);
      if (blankError) throw new Error(blankError.message);
    }
    return members.map((_, i) => created.find((m) => m.email === rows[i].email)!.id);
  },
}));
