import Link from "next/link";

/**
 * Links to each year's own page (`/penned/<year>`), the current one marked. Shown only when there is more than one year to choose
 * from (docs/product/PENNED.md, "Routes"). Looks like the app's segmented control (`PillFilter`), but the years are real links.
 */
export default function PennedYearSwitcher({ years, current }: { years: number[]; current: number }) {
  if (years.length < 2) return null;
  return (
    <nav aria-label="Choose a year" className="mt-3 inline-flex overflow-hidden rounded-lg border border-slate-300 text-sm dark:border-slate-600">
      {years.map((y, i) => (
        <Link
          key={y}
          href={`/penned/${y}`}
          aria-current={y === current ? "page" : undefined}
          className={`px-3 py-1 transition-colors ${i > 0 ? "border-l border-slate-300 dark:border-slate-600" : ""} ${
            y === current ? "bg-plum-600 text-white" : "bg-white text-slate-600 hover:bg-slate-50 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
          }`}
        >
          {y}
        </Link>
      ))}
    </nav>
  );
}
