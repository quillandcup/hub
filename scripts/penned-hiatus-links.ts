/**
 * Prints a signed Penned card link for each member on hiatus who has something in the year, so a person can send them
 * their year by email (docs/TODO.md, "Penned: an email for members on hiatus, with their year in the email").
 *
 * Usage:
 *   pnpm penned:hiatus-links [--env <file>] [--year <yyyy>]
 *
 * Read-only: it writes nothing to the database or to a file. The output has names and email addresses: keep it in the
 * terminal, and never paste it into a file, a commit, a PR or an issue (the repo is public).
 *
 * The env file (default .env.prod) needs NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and PENNED_SHARE_SECRET.
 * Links are signed with that secret, so only the production one makes links that verify in production.
 * The card holds the same numbers a member could pick when sharing (never a title, and a book or award only if it is public).
 */
import { createClient } from "@supabase/supabase-js";
import type { Database } from "../src/lib/data/database.types";
import { createRepos } from "../src/lib/data/repos";
import { loadLayeredEnv } from "./load-layered-env";

function flag(name: string): string | undefined {
  const at = process.argv.indexOf(name);
  return at >= 0 ? process.argv[at + 1] : undefined;
}

async function main() {
  const envFile = flag("--env") ?? ".env.prod";
  const year = Number(flag("--year") ?? new Date().getFullYear());
  if (!Number.isInteger(year)) throw new Error("--year must be a year, such as 2026");
  loadLayeredEnv(envFile);
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key || !process.env.PENNED_SHARE_SECRET) throw new Error(`${envFile} needs NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and PENNED_SHARE_SECRET`);

  // Imported after the env is loaded: these modules read process.env when they run.
  const { loadPenned } = await import("../src/lib/penned-data");
  const { availableShareStats, chosenCard, cleanShareName, DEFAULT_SHARE_FIELDS, shareLines } = await import("../src/lib/penned-share");
  const { signShareCard } = await import("../src/lib/penned-share-token");
  const { APP_URL } = await import("../src/lib/config");

  const db = createClient<Database>(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const repos = createRepos(db);
  const hiatus = await repos.members.list({ status: "on_hiatus" });
  const { data: consent, error } = await db.from("members").select("id, kajabi_subscribed").in("id", hiatus.map((m) => m.id));
  if (error) throw new Error(error.message);
  const subscribed = new Map((consent ?? []).map((r) => [r.id, r.kajabi_subscribed]));

  console.log(`${hiatus.length} members on hiatus\n`);
  let withCard = 0;
  for (const member of hiatus) {
    const loaded = await loadPenned(repos, member.id, year, new Date());
    const stats = loaded ? availableShareStats(loaded.penned) : {};
    if (!loaded || Object.keys(stats).length === 0) {
      console.log(`- ${member.name}: nothing to show in ${year}, skipped`);
      continue;
    }
    const card = chosenCard(year, stats, DEFAULT_SHARE_FIELDS, cleanShareName(loaded.fullName));
    const token = signShareCard(card);
    if (!token) {
      console.log(`- ${member.name}: could not sign a card`);
      continue;
    }
    withCard++;
    console.log(`- ${loaded.name} <${member.email}> · Kajabi marketing consent: ${subscribed.get(member.id) === true ? "yes" : "NO or unknown"}`);
    console.log(`  card name: ${card.name ?? "(none)"}`);
    console.log(`  says: ${shareLines(card).map((l) => `${l.value} ${l.label}`).join(", ")}`);
    console.log(`  picture: ${APP_URL}/api/penned/card?c=${token}`);
    console.log(`  page:    ${APP_URL}/penned/share?c=${token}\n`);
  }
  console.log(`${withCard} cards`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
