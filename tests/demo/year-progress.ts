/**
 * Invented writing progress spread over the months of one year, for a changelog scene that needs a project with bars in
 * several months (the project Stats chart, by month). Local demo stack only; the amounts are made up and vary by month.
 */
export const YEAR_PROGRESS_PREFIX = "demo-year-";

const WORDS_BY_MONTH = [4200, 2600, 5100, 3300, 6200, 1800, 2900, 4700, 3800, 5600, 2400, 3100];
const DAYS = [4, 12, 20, 27];

export interface YearProgressEntry {
  external_id: string;
  entry_date: string;
  amount: number;
}

/** Entries for the months of `year` before `todayIso` (YYYY-MM-DD): four a month, adding up to that month's words. */
export function yearProgressEntries(year: number, todayIso: string): YearProgressEntry[] {
  const entries: YearProgressEntry[] = [];
  WORDS_BY_MONTH.forEach((monthWords, monthIndex) => {
    const month = String(monthIndex + 1).padStart(2, "0");
    DAYS.forEach((day, i) => {
      const entryDate = `${year}-${month}-${String(day).padStart(2, "0")}`;
      if (entryDate >= todayIso) return;
      const weight = [0.3, 0.2, 0.3, 0.2][i];
      entries.push({ external_id: `${YEAR_PROGRESS_PREFIX}${year}-${month}-${i}`, entry_date: entryDate, amount: Math.round((monthWords * weight) / 10) * 10 });
    });
  });
  return entries;
}
