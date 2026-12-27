// The pure parts of scripts/check-root-redirects.ts: reading the arguments and the URL list, working out what each URL should
// answer from the config (never from repeated literals), comparing it with what came back, and printing the table.
import { APP_URL, KAJABI_COURSES_URL, SITE_ALIAS_HOSTS, SITE_URL } from "../src/lib/config";

export type Expectation = "kajabi" | "hub" | "login" | "privacy" | "serve" | "missing" | "alias" | "slashes" | "moved";

export interface CheckEntry {
  /** Path and query, as requested. */
  path: string;
  expect: Expectation;
  /** For `moved`: the path on the public site's root host it was moved to. */
  to?: string;
}

export interface Expected {
  status: number;
  /** null: no Location header expected. */
  location: string | null;
  /** Another outcome that is just as safe (see the `slashes` expectation). */
  or?: { status: number; location: string | null };
}

export interface Actual {
  status: number;
  location: string | null;
}

export interface CheckHosts {
  appUrl: string;
  kajabiUrl: string;
  siteUrl: string;
}

export const DEFAULT_HOSTS: CheckHosts = { appUrl: APP_URL, kajabiUrl: KAJABI_COURSES_URL, siteUrl: SITE_URL };

const EXPECTATIONS: readonly Expectation[] = ["kajabi", "hub", "login", "privacy", "serve", "missing", "alias", "slashes", "moved"];

/** `[base] [--file <list>] [--host <name>] [--methods]`: the base URL defaults to the public site (config/app.ts `siteUrl`). */
export function parseArgs(argv: string[], defaultFile: string): { base: string; file: string; host: string | null; methods: boolean } {
  let base = SITE_URL;
  let file = defaultFile;
  let host: string | null = null;
  let methods = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--file") file = argv[++i];
    else if (argv[i] === "--host") host = argv[++i];
    else if (argv[i] === "--methods") methods = true;
    else base = argv[i].replace(/\/+$/, "");
  }
  return { base, file, host, methods };
}

/** One entry per non-comment line: `<path> <expectation>`. Throws on a line it can't read, naming the line number. */
export function parseUrlList(text: string): CheckEntry[] {
  const entries: CheckEntry[] = [];
  text.split("\n").forEach((raw, index) => {
    const line = raw.trim();
    if (!line || line.startsWith("#")) return;
    const parts = line.split(/\s+/);
    const [path, word] = parts;
    // `moved=/new-path`: a retired address that now answers 308 to /new-path on the root host.
    const [expect, to] = (word ?? "").split("=");
    const movedOk = expect !== "moved" || Boolean(to?.startsWith("/"));
    if (parts.length !== 2 || !path.startsWith("/") || !EXPECTATIONS.includes(expect as Expectation) || !movedOk || (expect !== "moved" && to !== undefined)) {
      throw new Error(`Line ${index + 1}: expected "<path starting with /> <${EXPECTATIONS.join("|")}>" (moved=/new-path for moved), got "${line}"`);
    }
    entries.push(expect === "moved" ? { path, expect: "moved", to } : { path, expect: expect as Expectation });
  });
  return entries;
}

/** The address of `path` on `base`, written the way a Location header is (the URL parser's form). */
function onHost(base: string, path: string): string {
  return new URL(`${new URL(base).origin}${path}`).href;
}

/** What the root host should answer for an entry, from the configured hosts. */
export function expectedFor(entry: CheckEntry, hosts: CheckHosts = DEFAULT_HOSTS): Expected {
  switch (entry.expect) {
    case "kajabi":
      return { status: 307, location: onHost(hosts.kajabiUrl, entry.path) };
    case "hub":
      return { status: 307, location: onHost(hosts.appUrl, entry.path) };
    case "login": {
      const query = entry.path.includes("?") ? `?${entry.path.split("?").slice(1).join("?")}` : "";
      return { status: 307, location: onHost(hosts.appUrl, `/login${query}`) };
    }
    case "privacy": {
      const query = entry.path.includes("?") ? `?${entry.path.split("?").slice(1).join("?")}` : "";
      return { status: 308, location: onHost(hosts.siteUrl, `/privacy${query}`) };
    }
    case "moved": {
      const query = entry.path.includes("?") ? `?${entry.path.split("?").slice(1).join("?")}` : "";
      return { status: 308, location: onHost(hosts.siteUrl, `${entry.to}${query}`) };
    }
    case "serve":
      return { status: 200, location: null };
    case "missing":
      return { status: 404, location: null };
    case "slashes": {
      // A path that starts with two slashes (or a backslash) never reaches the proxy as sent: Next first sends it, on the same host, to
      // the path with one slash (a relative 308), and that is then a Kajabi address. Where the platform does not do that first, the
      // proxy answers the 307 itself and keeps the path as a path. Either way the visitor stays on our hosts.
      const query = entry.path.includes("?") ? `?${entry.path.split("?").slice(1).join("?")}` : "";
      const bare = `/${entry.path.split("?")[0].replace(/^[/\\]+/, "")}${query}`;
      return { status: 307, location: onHost(hosts.kajabiUrl, entry.path), or: { status: 308, location: bare } };
    }
    case "alias": {
      const location = onHost(hosts.siteUrl, entry.path);
      // The same first step as `slashes`: Next may answer a doubled leading slash itself before the proxy sees it.
      if (/^\/[/\\]/.test(entry.path)) return { status: 307, location, or: { status: 308, location: `/${entry.path.replace(/^[/\\]+/, "")}` } };
      return { status: 307, location };
    }
  }
}

/**
 * Where and how to ask for each alias host of the public site (config `siteAliasHosts`; none when the list is empty, then the
 * alias pass is skipped). Against the real site the alias host is the address itself; against another base (a deployment, a local
 * server) the same base is used and the alias is sent as the Host header.
 */
export function aliasTargets(base: string, host: string | null, aliasHosts: readonly string[] = SITE_ALIAS_HOSTS, siteUrl: string = SITE_URL): { base: string; host: string | null }[] {
  const real = host === null && base === siteUrl;
  return aliasHosts.map((alias) => (real ? { base: `${new URL(siteUrl).protocol}//${alias}`, host: null } : { base, host: alias }));
}

/** A few entries that redirect, to also ask with HEAD and with an empty POST (the proxy answers every method alike: a 307 keeps it). */
export function methodSample(entries: readonly CheckEntry[], perExpectation = 2): CheckEntry[] {
  const sample: CheckEntry[] = [];
  for (const kind of ["kajabi", "hub", "login"] as const) sample.push(...entries.filter((e) => e.expect === kind).slice(0, perExpectation));
  return sample;
}

export interface Row {
  path: string;
  expected: Expected;
  actual: Actual | { error: string };
}

/**
 * Two Locations are the same when scheme, host and path match exactly and the query holds the same parameters. Next hands the proxy
 * a re-written query ("%20" arrives as "+", "%2f" as "%2F"): the same parameters, so the comparison reads them rather than the text.
 */
export function sameLocation(a: string | null, b: string | null): boolean {
  if (a === null || b === null) return a === b;
  try {
    const x = new URL(a);
    const y = new URL(b);
    return x.origin === y.origin && x.pathname === y.pathname && JSON.stringify([...x.searchParams]) === JSON.stringify([...y.searchParams]);
  } catch {
    return a === b;
  }
}

export function rowOk(row: Row): boolean {
  if ("error" in row.actual) return false;
  const { actual } = row;
  const matches = (e: { status: number; location: string | null }) => e.status === actual.status && sameLocation(e.location, actual.location);
  return matches(row.expected) || (row.expected.or !== undefined && matches(row.expected.or));
}

const show = (value: Expected | Actual | { error: string }): string =>
  "error" in value ? `ERROR ${value.error}` : `${value.status}${value.location ? ` -> ${value.location}` : ""}${"or" in value && value.or ? ` (or ${show(value.or)})` : ""}`;

/** A plain-text table: one line per URL, "ok" or "MISMATCH", the expected and (when different) the actual outcome. */
export function formatTable(rows: readonly Row[]): string {
  const lines = rows.map((row) => {
    const ok = rowOk(row);
    return [ok ? "ok      " : "MISMATCH", row.path, `expected ${show(row.expected)}`, ok ? "" : `actual ${show(row.actual)}`].filter(Boolean).join("  |  ");
  });
  const bad = rows.filter((row) => !rowOk(row)).length;
  lines.push("", bad === 0 ? `All ${rows.length} URLs behave as expected.` : `${bad} of ${rows.length} URLs do not behave as expected.`);
  return lines.join("\n");
}
