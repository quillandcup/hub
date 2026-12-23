// Argument parsing for scripts/kajabi-email-broadcasts.ts, kept apart so it can be tested without opening a browser.
// Anything it doesn't understand is an error, so a mistyped flag never falls back to reading (and writing) everything.

export interface EmailImportArgs {
  envFile: string;
  /** Without it the run reads and reports, but writes nothing. */
  apply: boolean;
  /** Only the newest N broadcasts. */
  limit: number | null;
  /** Only this broadcast (Kajabi's id). */
  broadcast: string | null;
  /** Leave out the recipients and clicks: the broadcasts only. */
  noEvents: boolean;
  /** Rebuild the member timeline from Bronze and read nothing from Kajabi. */
  projectOnly: boolean;
  concurrency: number;
  headless: boolean;
  /** Browser profile directory, so the Kajabi login survives between runs. */
  profileDir: string | null;
}

export type ParsedEmailImportArgs = ({ ok: true } & EmailImportArgs) | { ok: false; error: string };

export const EMAIL_IMPORT_USAGE = [
  "Usage: pnpm emails:kajabi -- [options]",
  "  --apply         write to the database (default: read and report only)",
  "  --env           env file with the Supabase URL, service role key and KAJABI_SITE_ID (default .env.local); the .env.shared beside it is read too, and the file wins",
  "  --limit         only the newest N sent broadcasts",
  "  --broadcast     only this broadcast (its Kajabi id)",
  "  --no-events     the broadcasts only: skip each one's recipients and clicks",
  "  --project-only  rebuild every member's timeline rows from what Bronze holds and read nothing from Kajabi (with --apply to write)",
  "  --concurrency   broadcasts read at once (default 2, max 4)",
  "  --headless      no browser window (only once the saved login is still valid)",
  "  --profile       browser profile directory (default ~/.hub-kajabi-profile, the one the course content capture uses)",
].join("\n");

const VALUE_FLAGS = ["env", "limit", "broadcast", "concurrency", "profile"] as const;
const BOOLEAN_FLAGS = ["apply", "no-events", "project-only", "headless"] as const;

export function parseEmailImportArgs(argv: readonly string[]): ParsedEmailImportArgs {
  const values: Partial<Record<(typeof VALUE_FLAGS)[number], string>> = {};
  const flags = new Set<string>();

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--") continue;
    const match = /^--([a-z-]+)(?:=(.*))?$/.exec(arg);
    if (!match) return { ok: false, error: `Unexpected argument "${arg}"` };
    const name = match[1];

    if ((BOOLEAN_FLAGS as readonly string[]).includes(name)) {
      if (match[2] !== undefined) return { ok: false, error: `--${name} takes no value` };
      flags.add(name);
      continue;
    }
    if (!(VALUE_FLAGS as readonly string[]).includes(name)) return { ok: false, error: `Unknown option --${name}` };
    const flag = name as (typeof VALUE_FLAGS)[number];
    if (values[flag] !== undefined) return { ok: false, error: `--${flag} given more than once` };
    const value = match[2] !== undefined ? match[2] : argv[++i];
    if (value === undefined || value.startsWith("--") || value === "") return { ok: false, error: `--${flag} needs a value` };
    values[flag] = value;
  }

  if (values.limit !== undefined && values.broadcast !== undefined) return { ok: false, error: "Give --limit or --broadcast, not both" };
  if (flags.has("project-only") && (flags.has("no-events") || values.limit !== undefined || values.broadcast !== undefined)) {
    return { ok: false, error: "--project-only reads nothing from Kajabi; --limit, --broadcast and --no-events do not apply" };
  }

  let limit: number | null = null;
  if (values.limit !== undefined) {
    limit = Number(values.limit);
    if (!Number.isInteger(limit) || limit < 1) return { ok: false, error: "--limit must be a whole number, 1 or more" };
  }
  if (values.broadcast !== undefined && !/^\d+$/.test(values.broadcast)) return { ok: false, error: "--broadcast must be the Kajabi broadcast id (digits only)" };

  let concurrency = 2;
  if (values.concurrency !== undefined) {
    concurrency = Number(values.concurrency);
    if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 4) return { ok: false, error: "--concurrency must be a whole number from 1 to 4" };
  }

  return {
    ok: true,
    envFile: values.env ?? ".env.local",
    apply: flags.has("apply"),
    limit,
    broadcast: values.broadcast ?? null,
    noEvents: flags.has("no-events"),
    projectOnly: flags.has("project-only"),
    concurrency,
    headless: flags.has("headless"),
    profileDir: values.profile ?? null,
  };
}
