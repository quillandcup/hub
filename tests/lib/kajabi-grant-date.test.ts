import { describe, expect, it } from "vitest";
import { countProductsText, isoDate, normalizeTitle, parseKajabiDate, readGrantDate } from "@/lib/kajabi/grant-date";
import { captureGrantDates, formatGrantDatesTotals, GrantDatesSessionExpiredError, readWhenListed } from "@/lib/kajabi/grant-dates-run";

// Invented Products tab text; the real page is not available to tests.

describe("normalizeTitle", () => {
  it("ignores case, spacing, non-breaking spaces, curly quotes and edge punctuation", () => {
    expect(normalizeTitle("  The   Ready Writer ")).toBe("the ready writer");
    expect(normalizeTitle("• The Ready Writer:")).toBe("the ready writer");
    expect(normalizeTitle("Writer’s Block")).toBe("writer's block");
    expect(normalizeTitle("")).toBe("");
  });
});

describe("isoDate and parseKajabiDate", () => {
  it("accepts real calendar days only", () => {
    expect(isoDate(2026, 10, 31)).toBe("2026-10-31");
    expect(isoDate(2026, 2, 30)).toBeNull();
    expect(isoDate(2027, 2, 29)).toBeNull();
    expect(isoDate(2028, 2, 29)).toBe("2028-02-29");
  });
  it("reads the month spellings Kajabi might print", () => {
    const cases: [string, string][] = [
      ["October 31, 2026", "2026-10-31"],
      ["Oct 31, 2026", "2026-10-31"],
      ["Oct. 5 2026", "2026-10-05"],
      ["SEPT 9, 2026", "2026-09-09"],
      ["Sep 9, 2026", "2026-09-09"],
      ["may 11, 2026", "2026-05-11"],
      ["January 1st, 2027", "2027-01-01"],
      ["Dec 22nd, 2026", "2026-12-22"],
    ];
    for (const [text, iso] of cases) expect(parseKajabiDate(text)).toBe(iso);
    expect(parseKajabiDate("Octember 5, 2026")).toBeNull();
    expect(parseKajabiDate("February 30, 2026")).toBeNull();
    expect(parseKajabiDate("5 October 2026")).toBeNull();
  });
});

describe("readGrantDate", () => {
  const title = "The Ready Writer";

  it("finds the line for the product, whatever the case and spacing of the title", () => {
    expect(readGrantDate("The Ready Writer on October 31, 2026", title)).toEqual({ kind: "found", date: "2026-10-31" });
    expect(readGrantDate("the   ready writer on Oct 31, 2026", title)).toEqual({ kind: "found", date: "2026-10-31" });
    expect(readGrantDate("THE READY WRITER on October 31, 2026", "the ready writer")).toEqual({ kind: "found", date: "2026-10-31" });
    expect(readGrantDate("The Ready Writer on October 31, 2026", title)).toEqual({ kind: "found", date: "2026-10-31" });
  });

  it("picks the right line among several products and ignores the text around", () => {
    const page = [
      "Ada Example",
      "Overview   Products   Activity",
      "Self Editing Academy on May 11, 2026",
      "The Ready Writer on October 31, 2026  Access date",
      "Another Course on March 3, 2026",
      "Granted by admin",
    ].join("\n");
    expect(readGrantDate(page, title)).toEqual({ kind: "found", date: "2026-10-31" });
    expect(readGrantDate(page, "Self Editing Academy")).toEqual({ kind: "found", date: "2026-05-11" });
    expect(readGrantDate(page, "another course")).toEqual({ kind: "found", date: "2026-03-03" });
  });

  it("reports a product that is not listed, and never reads a different one", () => {
    expect(readGrantDate("Self Editing Academy on May 11, 2026", title)).toEqual({ kind: "not_found" });
    expect(readGrantDate("", title)).toEqual({ kind: "not_found" });
    expect(readGrantDate("The Ready Writer on October 31, 2026", "")).toEqual({ kind: "not_found" });
    // a longer name that merely ends with the title is another product
    expect(readGrantDate("Advanced The Ready Writer on October 31, 2026", title)).toEqual({ kind: "not_found" });
    // the product with no date on its line (a purchase without one) is not a date
    expect(readGrantDate("The Ready Writer\nFree", title)).toEqual({ kind: "not_found" });
    // not a real day
    expect(readGrantDate("The Ready Writer on February 30, 2026", title)).toEqual({ kind: "not_found" });
  });

  it("reports two lines with different days as ambiguous, and the same day twice as one answer", () => {
    const two = "The Ready Writer on October 31, 2026\nThe Ready Writer on January 2, 2027";
    expect(readGrantDate(two, title)).toEqual({ kind: "ambiguous", dates: ["2026-10-31", "2027-01-02"] });
    const same = "The Ready Writer on October 31, 2026\nThe Ready Writer on Oct 31, 2026";
    expect(readGrantDate(same, title)).toEqual({ kind: "found", date: "2026-10-31" });
  });

  it("copes with a title that contains the word on, and with Windows line ends", () => {
    expect(readGrantDate("Writing on Purpose on May 2, 2026\r\nOther on May 3, 2026", "Writing on Purpose")).toEqual({ kind: "found", date: "2026-05-02" });
  });
});

describe("captureGrantDates", () => {
  const pages: Record<string, string | Error> = {
    "c-1": "The Ready Writer on October 31, 2026",
    "c-2": "Self Editing Academy on May 11, 2026",
    "c-3": "The Ready Writer on October 31, 2026\nThe Ready Writer on November 2, 2026",
    "c-4": new Error("no Products tab on the contact page"),
    "c-5": "The Ready Writer on Nov 3, 2026",
  };
  const read = async (id: string) => {
    const p = pages[id];
    if (p instanceof Error) throw p;
    return p;
  };

  it("sorts every contact into read, no line, ambiguous or unreadable, never guessing", async () => {
    const out = await captureGrantDates({ title: "The Ready Writer", contactIds: ["c-1", "c-2", "c-3", "c-4", "c-5"], readProductsText: read });
    expect(out.dates).toEqual([
      { contactId: "c-1", grantedOn: "2026-10-31" },
      { contactId: "c-5", grantedOn: "2026-11-03" },
    ]);
    expect(out).toMatchObject({ notFound: ["c-2"], ambiguous: ["c-3"], failed: ["c-4"], failures: ["no Products tab on the contact page"], stoppedEarly: false, unread: 0 });
    const text = formatGrantDatesTotals(false, out, null);
    expect(text).toContain("Dry run, grant dates: 2 read, 1 with no line");
    expect(text).toContain("No line for the product (kept as first seen): c-2");
    expect(text).toContain("Listed with different days (kept as first seen): c-3");
    expect(text).toContain("Unreadable (no Products tab on the contact page): c-4");
  });

  it("stops when the login expires and keeps what it read", async () => {
    const out = await captureGrantDates({
      title: "The Ready Writer",
      contactIds: ["c-1", "c-5", "c-1"],
      readProductsText: async (id) => {
        if (id === "c-5") throw new GrantDatesSessionExpiredError("expired");
        return read(id);
      },
    });
    expect(out.dates).toHaveLength(1);
    expect(out).toMatchObject({ stoppedEarly: true, unread: 2 });
    expect(formatGrantDatesTotals(true, out, null)).toContain("2 not read (the Kajabi login expired)");
  });

  it("reports progress every ten contacts and formats what the Hub counted", async () => {
    const lines: string[] = [];
    const ids = Array.from({ length: 10 }, () => "c-1");
    const out = await captureGrantDates({ title: "The Ready Writer", contactIds: ids, readProductsText: read, log: (l) => lines.push(l) });
    expect(lines).toEqual(["  read 10 of 10 contacts"]);
    const text = formatGrantDatesTotals(true, out, {
      dryRun: false,
      received: 10,
      set: 7,
      changed: 1,
      unchanged: 1,
      rejected: { invalidDate: 1, notLiveHolder: 0, conflicting: 0 },
      rows: 8,
    });
    expect(text).toContain("Written: 7 new, 1 changed from a different stored day, 1 already that day (8 holder rows); refused: 1 not a sane day");
  });
});

// The shape Kajabi's contact page really has: elements whose text is a tab, the line, a tab and a newline, then the edit control's label.
describe("the real Products tab text", () => {
  const row = (text: string) => `\t${text}\t\nedit\n`;
  const nav = "Contacts\nProducts\nLifecycle\nInfo\nProducts\nPurchases\nNotes\n";

  it("finds the line through tabs and the trailing edit label", () => {
    expect(readGrantDate(nav + row("The Ready Writer on October 31, 2026"), "The Ready Writer")).toEqual({ kind: "found", date: "2026-10-31" });
  });

  it("counts a wrapper and its child, which repeat the same line, as one", () => {
    const text = `${row("The Ready Writer on October 31, 2026")}${row("The Ready Writer on October 31, 2026")}\t\tThe Ready Writer on October 31, 2026\t\nedit\n`;
    expect(readGrantDate(text, "The Ready Writer")).toEqual({ kind: "found", date: "2026-10-31" });
    // flattened onto one line: still one product each, and the edit label is not part of the next name
    const flat = "\tThe Ready Writer on October 31, 2026\t edit \tThe Ready Writer on October 31, 2026\t edit\n";
    expect(readGrantDate(flat, "The Ready Writer")).toEqual({ kind: "found", date: "2026-10-31" });
  });

  it("picks the course among several products, including names with digits and a hyphen and a zero-padded day", () => {
    const text = nav + row("Self Editing Academy on May 11, 2026") + row("Hedgie-a-Thon 2026 on May 08, 2026") + row("The Ready Writer on October 31, 2026");
    expect(readGrantDate(text, "The Ready Writer")).toEqual({ kind: "found", date: "2026-10-31" });
    expect(readGrantDate(text, "Hedgie-a-Thon 2026")).toEqual({ kind: "found", date: "2026-05-08" });
    expect(readGrantDate(text, "Self Editing Academy")).toEqual({ kind: "found", date: "2026-05-11" });
    expect(readGrantDate("Hedgie-a-Thon 2026 on May 08, 2026", "Hedgie-a-Thon")).toEqual({ kind: "not_found" });
  });

  it("normalises non-breaking spaces and tabs inside the line", () => {
    expect(readGrantDate("\tThe Ready\tWriter on October 31, 2026\t\nedit", "The Ready Writer")).toEqual({ kind: "found", date: "2026-10-31" });
  });

  it("counts, never names, what a page without the line holds", () => {
    const text = nav + row("Self Editing Academy on May 11, 2026") + row("Self Editing Academy on May 11, 2026") + row("Hedgie-a-Thon 2026 on May 08, 2026");
    expect(countProductsText(text, "The Ready Writer")).toEqual({ datedLines: 3, distinctTitles: 2, titleFound: false, textLength: text.length });
    expect(countProductsText(text, "Hedgie-a-Thon 2026")).toMatchObject({ titleFound: true });
    expect(countProductsText("", "The Ready Writer")).toEqual({ datedLines: 0, distinctTitles: 0, titleFound: false, textLength: 0 });
  });

  it("the capture prints counts-only diagnostics for a contact with no line, and the tab state", async () => {
    const pages: Record<string, { text: string; tabClicked: boolean }> = {
      "c-1": { text: nav + row("Self Editing Academy on May 11, 2026") + row("Hedgie-a-Thon 2026 on May 08, 2026"), tabClicked: true },
      "c-2": { text: nav, tabClicked: false },
      "c-3": { text: row("The Ready Writer on October 31, 2026"), tabClicked: true },
    };
    const out = await captureGrantDates({ title: "The Ready Writer", contactIds: ["c-1", "c-2", "c-3"], readProductsText: async (id) => pages[id] });
    expect(out.dates).toEqual([{ contactId: "c-3", grantedOn: "2026-10-31" }]);
    expect(out.diagnostics).toEqual([
      { contactId: "c-1", tabClicked: true, datedLines: 2, distinctTitles: 2, titleFound: false, textLength: pages["c-1"].text.length },
      { contactId: "c-2", tabClicked: false, datedLines: 0, distinctTitles: 0, titleFound: false, textLength: nav.length },
    ]);
    const text = formatGrantDatesTotals(false, out, null);
    expect(text).toContain(`contact c-1: Products tab found and clicked, 2 lines like "<product> on <date>", 2 distinct products, course title among them: no, page text ${pages["c-1"].text.length} characters`);
    expect(text).toContain("contact c-2: Products tab NOT found, 0 lines");
    expect(text).not.toMatch(/Self Editing|Hedgie/);
  });

  it("waits for the lines to appear after the click, then reads them; gives up with the last text when they never do", async () => {
    let t = 0;
    const clock = { sleep: async (ms: number) => void (t += ms), now: () => t };
    const frames = [nav, nav + "Loading\n", nav + row("Self Editing Academy on May 11, 2026") + row("The Ready Writer on October 31, 2026")];
    let reads = 0;
    const text = await readWhenListed(async () => frames[Math.min(reads++, frames.length - 1)], { timeoutMs: 10_000, everyMs: 500, ...clock });
    expect(reads).toBe(3);
    expect(t).toBe(1500);
    expect(readGrantDate(text, "The Ready Writer")).toEqual({ kind: "found", date: "2026-10-31" });

    t = 0;
    let never = 0;
    const empty = await readWhenListed(async () => (never++, nav), { timeoutMs: 10_000, everyMs: 500, ...clock });
    expect(empty).toBe(nav);
    expect(t).toBe(10_000);
    expect(readGrantDate(empty, "The Ready Writer")).toEqual({ kind: "not_found" });
  });
});
