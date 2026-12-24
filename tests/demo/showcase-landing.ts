/**
 * The home page for the newsletter pictures. The owner wants the real home page template with its live widgets;
 * the page lives in production, which is not in this repository and must not be copied into it. So the page's
 * stored JSON is read there by hand (read-only, `verify-against-prod.md`) into a file outside the repository,
 * and this code makes it safe for the fictional demo community before it goes into the demo stack only:
 *
 * - placeholder text in brackets ("[Name]", "[Spots left]") becomes invented text,
 * - links to anywhere but example.com are emptied, and form ids are replaced,
 * - a final scan refuses to write a page that still holds an email address, a link out, or a long number.
 *
 * Nothing here is the page itself. Without the file, the landing screens are skipped.
 */
import { existsSync, readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { loadDemoEnv } from "./env";

/** Where the page's JSON is kept, outside the repository (`NEWSLETTER_HOME_JSON` changes it). */
export const HOME_JSON_PATH = process.env.NEWSLETTER_HOME_JSON ?? "/tmp/newsletter/home-page-raw.json";

const FINISHERS = [
  { name: "Ada Example", kind: "Cozy mystery", dayOne: "A scene written on the back of a receipt.", theEnd: "THE END of a 78,000-word first draft, in eleven months." },
  { name: "Bea Sample", kind: "Memoir", dayOne: "Twenty minutes a day before the school run.", theEnd: "THE END of her memoir, in nine months, with a cover she loves." },
  { name: "Cleo Demo", kind: "Fantasy", dayOne: "Three chapters and a map, abandoned for two years.", theEnd: "THE END of book one, in seven months, then straight into book two." },
];
const EVENTS = [
  { title: "Winter Writing Retreat", when: "Jan 22 to 25 · online", availability: "6 spots left" },
  { title: "Finish Strong Virtual Retreat", when: "Feb 12 to 14 · online", availability: "Spots going fast" },
];
const SESSION = { title: "Bring a scene that is stuck", when: "Tuesday, 7:00 pm ET" };
const HOST = "Hazel Hosting";
const HOSTED = "120";

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/** The number in the path that says which item of a list this is (items.2.props.name: 2), 0 when there is none. */
function itemIndex(path: string[]): number {
  for (let i = path.length - 1; i >= 0; i--) if (/^\d+$/.test(path[i])) return Number(path[i]);
  return 0;
}

/** What an invented line replaces a bracketed placeholder with, by the key it sits under. */
function invent(placeholder: string, path: string[]): string {
  const key = path[path.length - 1];
  const index = itemIndex(path);
  const finisher = FINISHERS[index % FINISHERS.length];
  const inCol2 = path.includes("col2");
  const event = inCol2 ? SESSION : EVENTS[index % EVENTS.length];
  switch (key) {
    case "name":
      return finisher.name;
    case "kind":
      return finisher.kind;
    case "dayOne":
      return finisher.dayOne;
    case "theEnd":
      return finisher.theEnd;
    case "availability":
      return EVENTS[index % EVENTS.length].availability;
    case "title":
      return event.title;
    case "when":
      return inCol2 ? SESSION.when : EVENTS[index % EVENTS.length].when;
    default:
      return placeholder.replace(/\[Host name\]/g, HOST).replace(/\[number\]/g, HOSTED).replace(/\[[^\]]*\]/g, "Example");
  }
}

/** Placeholder words that appear inside a longer sentence ("Hosted by [Host name], who has hosted [number] prickles."). */
function fillInline(text: string): string {
  return text.replace(/\[Host name\]/g, HOST).replace(/\[number\]/g, HOSTED);
}

function walk(value: Json, path: string[]): Json {
  if (typeof value === "string") {
    const key = path[path.length - 1];
    if (/^\[[^\]]*\]$/.test(value)) return invent(value, path);
    if (key === "kajabiFormId") return "demo-form";
    if ((key === "href" || key === "url") && /^https?:\/\//i.test(value) && !/^https:\/\/([a-z0-9-]+\.)?example\.com(\/|$)/i.test(value)) return "";
    return value.includes("[") ? fillInline(value) : value;
  }
  if (Array.isArray(value)) return value.map((v, i) => walk(v, [...path, String(i)]));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, walk(v, [...path, k])]));
  return value;
}

/** The page made safe for the demo: placeholders filled, outside links emptied, form id replaced. */
export function sanitizeHomePage(raw: unknown): Json {
  return walk(raw as Json, []);
}

/** Everything in the page that must not be there: an email address, a link out of example.com, a number as long as an id, a leftover bracket. */
export function leaksIn(value: unknown): string[] {
  const found: string[] = [];
  const visit = (v: Json, path: string[]) => {
    if (typeof v === "string") {
      if (/[^\s@]+@[^\s@]+\.[^\s@]+/.test(v)) found.push(`${path.join(".")}: an email address`);
      if (/https?:\/\/(?!([a-z0-9-]+\.)?example\.com(\/|$))/i.test(v)) found.push(`${path.join(".")}: a link out of example.com`);
      if (/\d{8,}/.test(v)) found.push(`${path.join(".")}: a long number`);
      if (/\[[^\]]*\]/.test(v)) found.push(`${path.join(".")}: a placeholder in brackets`);
    } else if (Array.isArray(v)) v.forEach((x, i) => visit(x, [...path, String(i)]));
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) visit(x, [...path, k]);
  };
  visit(value as Json, []);
  return found;
}

/** The sanitised home page from the file, or null when the file is not there (CI never has it). */
export function homePageFromFile(path: string = HOME_JSON_PATH): Json | null {
  if (!existsSync(path)) return null;
  const clean = sanitizeHomePage(JSON.parse(readFileSync(path, "utf8")));
  const leaks = leaksIn(clean);
  if (leaks.length > 0) throw new Error(`The home page still holds something that must not be shown:\n${leaks.slice(0, 10).join("\n")}`);
  return clean;
}

/** Writes the page into the demo stack as the home page (a draft, published too so the live widgets render as visitors see them). Replaces the page of the same slug. */
export async function seedHomePage(data: Json) {
  const env = loadDemoEnv();
  const admin = createClient(env.supabaseUrl, env.serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error: wipe } = await admin.from("landing_pages").delete().eq("slug", "home");
  if (wipe) throw new Error(`landing_pages clear: ${wipe.message}`);
  const now = new Date().toISOString();
  const { error } = await admin
    .from("landing_pages")
    .insert({ slug: "home", title: "Home", status: "published", kind: "page", page_type: "website", draft_data: data as never, published_data: data as never, first_published_at: now, published_at: now });
  if (error) throw new Error(`landing_pages: ${error.message}`);
}
