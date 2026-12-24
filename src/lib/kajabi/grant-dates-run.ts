import { countProductsText, datedEntries, readGrantDate, type ProductsTextCounts } from "@/lib/kajabi/grant-date";

/**
 * The loop behind `npm run courses:content -- --course <id> --grant-dates`: for each contact that still needs a grant
 * day, read the text of its Products tab (the browser part is injected, so this is testable with fixtures), find the line
 * for the course's product and keep its day. A contact whose line is missing or listed with different days is reported,
 * never guessed. Nothing here names a person: contacts are Kajabi ids, and only counts are formatted.
 */

/** The Kajabi login ended: the loop stops and what it has read so far is still sent. */
export class GrantDatesSessionExpiredError extends Error {}

/** What the browser read of one contact's page. */
export interface ProductsRead {
  text: string;
  /** The Products tab was found and clicked. */
  tabClicked: boolean;
}

/** Why a contact's line was not found, as counts only: never a product name. */
export interface GrantDatesDiagnostic extends ProductsTextCounts {
  contactId: string;
  tabClicked: boolean;
}

export interface GrantDatesCapture {
  /** One day per contact, as `YYYY-MM-DD`. */
  dates: { contactId: string; grantedOn: string }[];
  /** The Products tab has no line for the course's product. */
  notFound: string[];
  /** The product is listed with different days. */
  ambiguous: string[];
  /** For each contact with no line or different days: what its page held (counts only). */
  diagnostics: GrantDatesDiagnostic[];
  /** The page or tab could not be read (the reason is in `failures`, never the page text). */
  failed: string[];
  failures: string[];
  /** The login expired before every contact was read. */
  stoppedEarly: boolean;
  /** Contacts not read because the run stopped early. */
  unread: number;
}

export async function captureGrantDates(input: {
  title: string;
  contactIds: string[];
  /** The visible text of the contact's Products tab. Throws `GrantDatesSessionExpiredError` when logged out, any other error for an unreadable page. */
  readProductsText: (contactId: string) => Promise<ProductsRead | string>;
  log?: (line: string) => void;
}): Promise<GrantDatesCapture> {
  const out: GrantDatesCapture = { dates: [], notFound: [], ambiguous: [], diagnostics: [], failed: [], failures: [], stoppedEarly: false, unread: 0 };
  let done = 0;
  for (const contactId of input.contactIds) {
    try {
      const got = await input.readProductsText(contactId);
      const page = typeof got === "string" ? { text: got, tabClicked: true } : got;
      const read = readGrantDate(page.text, input.title);
      if (read.kind === "found") out.dates.push({ contactId, grantedOn: read.date });
      else {
        (read.kind === "ambiguous" ? out.ambiguous : out.notFound).push(contactId);
        out.diagnostics.push({ contactId, tabClicked: page.tabClicked, ...countProductsText(page.text, input.title) });
      }
    } catch (error) {
      if (error instanceof GrantDatesSessionExpiredError) {
        out.stoppedEarly = true;
        out.unread = input.contactIds.length - done;
        break;
      }
      out.failed.push(contactId);
      out.failures.push(error instanceof Error ? error.message : String(error));
    }
    done++;
    if (done % 10 === 0) input.log?.(`  read ${done} of ${input.contactIds.length} contacts`);
  }
  return out;
}

export interface GrantedOnTotals {
  dryRun: boolean;
  received: number;
  set: number;
  changed: number;
  unchanged: number;
  rejected: { invalidDate: number; notLiveHolder: number; conflicting: number };
  rows: number;
}

/** The counts the run prints (no names, no emails; ids only for the contacts that need a person to look). */
export function formatGrantDatesTotals(apply: boolean, capture: GrantDatesCapture, sent: GrantedOnTotals | null): string {
  const lines = [
    `${apply ? "Grant dates" : "Dry run, grant dates"}: ${capture.dates.length} read, ${capture.notFound.length} with no line for the course's product, ` +
      `${capture.ambiguous.length} listed with different days, ${capture.failed.length} unreadable${capture.stoppedEarly ? `, ${capture.unread} not read (the Kajabi login expired)` : ""}.`,
  ];
  if (sent) {
    const r = sent.rejected;
    lines.push(
      `${apply ? "Written" : "Would write"}: ${sent.set} new, ${sent.changed} changed from a different stored day, ${sent.unchanged} already that day ` +
        `(${sent.rows} holder rows); refused: ${r.invalidDate} not a sane day, ${r.notLiveHolder} not a live holder, ${r.conflicting} conflicting.`
    );
  }
  if (capture.notFound.length > 0) lines.push(`No line for the product (kept as first seen): ${capture.notFound.join(", ")}`);
  for (const d of capture.diagnostics) {
    lines.push(
      `  contact ${d.contactId}: Products tab ${d.tabClicked ? "found and clicked" : "NOT found"}, ${d.datedLines} lines like "<product> on <date>", ` +
        `${d.distinctTitles} distinct products, course title among them: ${d.titleFound ? "yes" : "no"}, page text ${d.textLength} characters`
    );
  }
  if (capture.ambiguous.length > 0) lines.push(`Listed with different days (kept as first seen): ${capture.ambiguous.join(", ")}`);
  if (capture.failed.length > 0) lines.push(`Unreadable (${[...new Set(capture.failures)].join("; ")}): ${capture.failed.join(", ")}`);
  return lines.join("\n");
}

/**
 * Reads the page text until it holds an entry like "<product> on <Month D, YYYY>" or the time is up (the tab's lines appear a
 * moment after the click), and returns the last text read. `sleep` and `now` are injected so a test does not wait.
 */
export async function readWhenListed(
  readText: () => Promise<string>,
  options: { timeoutMs: number; everyMs: number; sleep: (ms: number) => Promise<void>; now: () => number }
): Promise<string> {
  const end = options.now() + options.timeoutMs;
  let text = "";
  do {
    await options.sleep(options.everyMs);
    text = await readText();
  } while (datedEntries(text).length === 0 && options.now() < end);
  return text;
}
