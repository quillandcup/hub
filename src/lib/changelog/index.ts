import { CHANGELOG_AUDIENCES, CHANGELOG_CATEGORIES, CHANGELOG_ENTRIES, type ChangelogAudience, type ChangelogCategory, type ChangelogEntry } from "@/content/changelog";

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function isChangelogSlug(value: string): boolean {
  return SLUG.test(value);
}

/** The path of an entry, rebuilt from the validated slug under a fixed prefix; null for anything else. */
export function changelogEntryPath(slug: string): string | null {
  const match = SLUG.exec(slug);
  return match ? `/changelog/${match[0]}` : null;
}

/** The month key of the group that holds entries not released yet. */
export const HELD_GROUP = "held";

/** Whether an entry is held back: not released, so for the admin Changelog only. */
export function isHeld(entry: ChangelogEntry): boolean {
  return entry.held === true;
}

/** Every entry, whatever its audience (product, staff, engineering): held ones first, then newest first; entries of the same day keep the order they were written in (later in the file is newer). */
export function listChangelog(entries: readonly ChangelogEntry[] = CHANGELOG_ENTRIES): ChangelogEntry[] {
  return entries
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => Number(isHeld(b.entry)) - Number(isHeld(a.entry)) || (b.entry.date ?? "").localeCompare(a.entry.date ?? "") || b.index - a.index)
    .map(({ entry }) => entry);
}

/**
 * What members see (the pages, the digest, the announcements post): the released product entries, newest first. An allowlist on
 * purpose: staff and engineering entries (and any audience added later) are for the admin Changelog and can never reach a member,
 * and neither can a held entry, which is not released yet.
 */
export function listProductChangelog(entries: readonly ChangelogEntry[] = CHANGELOG_ENTRIES): ChangelogEntry[] {
  return listChangelog(entries).filter((e) => e.audience === "product" && !isHeld(e));
}

/** The `?show=` filter: one category, or "major" (the entries marked major, whatever their category). */
export type ChangelogShow = ChangelogCategory | "major";

/** The `?show=` filter on the changelog pages: a category or "major", or null (everything) for no value or one that is neither. */
export function parseCategoryFilter(value: string | string[] | undefined): ChangelogShow | null {
  const one = Array.isArray(value) ? value[0] : value;
  if (one === "major") return "major";
  return one !== undefined && Object.hasOwn(CHANGELOG_CATEGORIES, one) ? (one as ChangelogCategory) : null;
}

/** Entries of one category (or only the major ones), or all of them for null. */
export function filterByCategory(entries: readonly ChangelogEntry[], show: ChangelogShow | null): ChangelogEntry[] {
  if (show === "major") return entries.filter((e) => e.major === true);
  return show ? entries.filter((e) => e.category === show) : [...entries];
}

/** The `?for=` filter on the admin changelog: one audience, or null for all of them. */
export function parseAudienceFilter(value: string | string[] | undefined): ChangelogAudience | null {
  const one = Array.isArray(value) ? value[0] : value;
  return one !== undefined && Object.hasOwn(CHANGELOG_AUDIENCES, one) ? (one as ChangelogAudience) : null;
}

/** Entries of one audience, or all of them for null. */
export function filterByAudience(entries: readonly ChangelogEntry[], audience: ChangelogAudience | null): ChangelogEntry[] {
  return audience ? entries.filter((e) => e.audience === audience) : [...entries];
}

/**
 * The entries that contain every word of the query (any case) in their title, summary or text. An empty query is no filter.
 * Plain words, not a syntax: what a person types into a search box.
 */
export function searchChangelog(entries: readonly ChangelogEntry[], query: string | string[] | undefined): ChangelogEntry[] {
  const q = (Array.isArray(query) ? query[0] : query) ?? "";
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...entries];
  return entries.filter((e) => {
    const text = `${e.title} ${e.summary} ${e.body}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

/** Any entry by slug, whatever its audience (the admin pages show them all), or null. */
export function findAnyChangelogEntry(slug: string, entries: readonly ChangelogEntry[] = CHANGELOG_ENTRIES): ChangelogEntry | null {
  return entries.find((e) => e.slug === slug) ?? null;
}

/** Entries grouped by month, newest first, each group labelled "November 2026" (their order within it is kept). Held entries have no month: they form a first group labelled "Held". */
export function groupByMonth(entries: readonly ChangelogEntry[]): { month: string; label: string; entries: ChangelogEntry[] }[] {
  const groups = new Map<string, ChangelogEntry[]>();
  for (const e of entries) {
    const key = isHeld(e) || !e.date ? HELD_GROUP : e.date.slice(0, 7);
    groups.set(key, [...(groups.get(key) ?? []), e]);
  }
  return [...groups].map(([month, list]) => {
    if (month === HELD_GROUP) return { month, label: "Held (not released yet)", entries: list };
    const [y, m] = month.split("-").map(Number);
    const label = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, 1)));
    return { month, label, entries: list };
  });
}

/** A released product entry by slug, or null: a staff, engineering or held entry has no member page, so its slug is a 404 like any unknown one. */
export function findChangelogEntry(slug: string, entries: readonly ChangelogEntry[] = CHANGELOG_ENTRIES): ChangelogEntry | null {
  return entries.find((e) => e.slug === slug && e.audience === "product" && !isHeld(e)) ?? null;
}

/** Product entries that shipped after `since` (a YYYY-MM-DD day, exclusive); all of them when null. Newest first. */
export function changelogSince(since: string | null, entries: readonly ChangelogEntry[] = CHANGELOG_ENTRIES): ChangelogEntry[] {
  return listProductChangelog(entries).filter((e) => since === null || (e.date ?? "") > since);
}

/** Whether an image path belongs to the entry's own folder in public/changelog/, with no way to climb out of it. */
export function isChangelogImagePath(slug: string, src: string): boolean {
  return new RegExp(`^/changelog/${slug}/[a-z0-9][a-z0-9-]*\\.(png|jpe?g|webp|gif)$`).test(src);
}

/** Everything wrong with a set of entries, for the test that guards the file; empty when it is fine. */
export function validateChangelog(entries: readonly ChangelogEntry[] = CHANGELOG_ENTRIES): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const e of entries) {
    const where = `"${e.slug}"`;
    if (!SLUG.test(e.slug)) problems.push(`${where}: slug must be lowercase words and hyphens`);
    if (seen.has(e.slug)) problems.push(`${where}: duplicate slug`);
    seen.add(e.slug);
    if (e.held) {
      if (e.date) problems.push(`${where}: a held entry has no date until it is released (the date is the day the feature went on for everyone)`);
    } else if (!e.date || !DATE.test(e.date) || Number.isNaN(Date.parse(e.date))) problems.push(`${where}: date must be YYYY-MM-DD`);
    if (!(e.category in CHANGELOG_CATEGORIES)) problems.push(`${where}: unknown category`);
    if (!(e.audience in CHANGELOG_AUDIENCES)) problems.push(`${where}: unknown audience`);
    if (e.major && e.audience !== "product") problems.push(`${where}: only a product entry can be major`);
    // An engineering entry has no screenshots (a staff entry may: it is shown on the admin Changelog only).
    if (e.audience === "engineering" && (e.image || /!\[[^\]]*\]\(/.test(e.body))) problems.push(`${where}: an engineering entry has no screenshots`);
    if (!e.title.trim()) problems.push(`${where}: empty title`);
    if (!e.summary.trim()) problems.push(`${where}: empty summary`);
    if (/[*_`#\[\]]/.test(e.summary)) problems.push(`${where}: summary is plain text, no markdown`);
    if (!e.body.trim()) problems.push(`${where}: empty body`);
    if (e.image && !isChangelogImagePath(e.slug, e.image.src)) problems.push(`${where}: image must be /changelog/${e.slug}/<file>`);
    if (e.image && !e.image.alt.trim()) problems.push(`${where}: image needs alt text`);
    if (e.audience !== "engineering") for (const m of e.body.matchAll(/!\[[^\]]*\]\(([^)]*)\)/g)) {
      if (!isChangelogImagePath(e.slug, m[1])) problems.push(`${where}: body image ${m[1]} must be /changelog/${e.slug}/<file>`);
    }
  }
  return problems;
}
