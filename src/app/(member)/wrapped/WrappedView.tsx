import type { ComponentProps } from "react";
import WrappedStory from "./WrappedStory";
import WrappedYearSwitcher from "./WrappedYearSwitcher";

/**
 * The page around the story: the title, the privacy line and the year switcher, then the story itself. The member's page
 * (`WrappedPage`) and the staff Demo gallery (`/admin/gallery`) both render it, so what staff look at is the member's page
 * with the member's props swapped for a fixture's.
 */
export default function WrappedView({ years, ...story }: ComponentProps<typeof WrappedStory> & { years: number[] }) {
  return (
    <div className="min-h-screen bg-canvas dark:bg-slate-950">
      <header className="border-b border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="container mx-auto px-6 py-4">
          <h1 className="text-2xl font-bold">Your {story.year} in review</h1>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">Only you can see this page. Nothing is shared unless you choose it on the last slide.</p>
          <WrappedYearSwitcher years={years} current={story.year} />
        </div>
      </header>
      <main className="container mx-auto px-4 py-4 sm:px-6 sm:py-8">
        <WrappedStory {...story} />
      </main>
    </div>
  );
}
