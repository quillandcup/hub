import { afterAll } from "vitest";
import type { Db } from "@/lib/data/db";
import { SupabaseKajabiEmailRepository } from "@/lib/data/kajabi-emails";
import { defineKajabiEmailContract } from "@/tests/helpers/kajabi-email-contract";
import { getTestSupabaseAdminClient } from "@/tests/helpers/supabase";

const db = getTestSupabaseAdminClient() as unknown as Db;
const RUN = `kjemailtest${Date.now()}`;
let counter = 0;

const clear = async () => {
  const events = await db.schema("bronze").from("kajabi_email_events").delete().like("broadcast_kajabi_id", `%${RUN}%`);
  if (events.error) throw new Error(events.error.message);
  const broadcasts = await db.schema("bronze").from("kajabi_email_broadcasts").delete().like("kajabi_id", `%${RUN}%`);
  if (broadcasts.error) throw new Error(broadcasts.error.message);
};

afterAll(clear);

defineKajabiEmailContract("SupabaseKajabiEmailRepository", () => ({
  repo: () => new SupabaseKajabiEmailRepository(db),
  unique: (label) => `${label}-${RUN}-${++counter}`,
  clear,
}));
