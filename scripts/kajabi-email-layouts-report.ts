/**
 * Prints how the team lays out its Kajabi emails, in aggregate, from the broadcasts Bronze holds
 * (docs/product/KAJABI_EMAIL_IMPORT.md): structure counts, the most common block orders, container and image widths, fonts,
 * colors and button styles. Read-only; the report goes to the terminal only and has no email text, name or address in it.
 *
 * Usage: pnpm emails:layouts -- [--env .env.prod] [--top 5]
 */

import { resolve } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { createRepos } from "../src/lib/data/repos";
import { aggregateLayouts, analyzeEmail, formatLayoutReport } from "../src/lib/kajabi/email-layouts";
import { loadLayeredEnv } from "./load-layered-env";

const argv = process.argv.slice(2).filter((a) => a !== "--");
let envFile = ".env.local";
let top = 5;
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === "--env" && argv[i + 1]) envFile = argv[++i];
  else if (argv[i] === "--top" && /^\d+$/.test(argv[i + 1] ?? "")) top = Math.min(20, Math.max(1, Number(argv[++i])));
  else {
    console.error("Usage: pnpm emails:layouts -- [--env .env.prod] [--top 5]");
    process.exit(1);
  }
}

async function main() {
  loadLayeredEnv(resolve(process.cwd(), envFile));
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error(`${envFile} (or the .env.shared beside it) needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.`);
  const repos = createRepos(createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } }));
  const bodies = (await repos.kajabiEmails.liveBodies()).filter((b) => b.body_html);
  if (bodies.length === 0) {
    console.log("No stored broadcasts with a body. Run pnpm emails:kajabi first.");
    return;
  }
  console.log(formatLayoutReport(aggregateLayouts(bodies.map((b) => analyzeEmail(b.body_html!))), { signatures: top }));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
