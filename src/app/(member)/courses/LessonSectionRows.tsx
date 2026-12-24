"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import Icon from "@/components/Icon";

/** What a row needs, nothing more: the section can have hundreds of lessons and this is what reaches the browser. */
export interface SectionRow {
  id: string;
  title: string;
  /** Already checked by `courseImageUrl`, or null. */
  thumbnail: string | null;
  quiz: boolean;
  completed: boolean;
  openable: boolean;
}

/** A section longer than this shows only a window around the current lesson. */
export const WINDOW_THRESHOLD = 12;
export const WINDOW_BEFORE = 2;
export const WINDOW_AFTER = 3;

/** The [start, end) range of rows to show: the current lesson with a few before and after, always a full window (at the ends it slides). */
export function windowRange(total: number, currentIndex: number): [number, number] {
  if (total <= WINDOW_THRESHOLD) return [0, total];
  const size = WINDOW_BEFORE + 1 + WINDOW_AFTER;
  const start = Math.max(0, Math.min(Math.max(currentIndex, 0) - WINDOW_BEFORE, total - size));
  return [start, Math.min(total, start + size)];
}

function Row({ slug, row, number, current }: { slug: string; row: SectionRow; number: number; current: boolean }) {
  const content = (
    <>
      <span aria-hidden="true" className="text-center text-sm text-slate-400">
        {current ? <span className="text-plum-400">▶</span> : number}
      </span>
      {row.thumbnail ? (
        // Decorative (the title is beside it); a plain img so any Kajabi image host works.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={row.thumbnail} alt="" loading="lazy" className="aspect-video w-full rounded object-cover" />
      ) : (
        <span aria-hidden="true" className="aspect-video w-full rounded bg-white/10" />
      )}
      <span className="flex min-w-0 items-center gap-2 text-sm leading-snug">
        <Icon name={row.quiz ? "quiz" : "video"} className="h-3.5 w-3.5 shrink-0 text-slate-400" />
        <span className="sr-only">{row.quiz ? "Quiz: " : "Video: "}</span>
        <span className="min-w-0">{row.title}</span>
        {row.completed && (
          <>
            {" "}
            <span className="sr-only">(completed)</span>
          </>
        )}
      </span>
      {/* A bold check in the Hub's color to the right of a completed lesson (the number stays on the left, as in Kajabi's). */}
      <span aria-hidden="true" className="flex w-5 justify-end text-plum-400">
        {row.completed && (
          <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" data-testid="completed-check">
            <path d="M4 12.5l5.5 5.5L20 6.5" />
          </svg>
        )}
      </span>
    </>
  );
  const layout = "grid grid-cols-[1.25rem_6rem_minmax(0,1fr)_1.25rem] items-center gap-3 px-5 py-3";
  if (!row.openable) return <li data-current={current || undefined} className={`${layout} opacity-50`}>{content}</li>;
  return (
    <li data-current={current || undefined}>
      <Link
        href={`/courses/${slug}/lessons/${row.id}`}
        data-track="lesson-section-list-item"
        aria-current={current ? "page" : undefined}
        className={`${layout} transition hover:bg-white/5 ${current ? "bg-white/10" : ""}`}
      >
        {content}
      </Link>
    </li>
  );
}

/**
 * The numbered rows of the section panel. A long section shows only a window around the current lesson (numbers stay the real
 * positions) with a button to show them all; expanded, the list scrolls inside the panel. Hidden rows aren't rendered, so they
 * are not in the tab order or the accessibility tree.
 *
 * All the rows arrive here (compact: no excerpts, no durations) rather than being fetched on expand; see the PR for why.
 */
export default function LessonSectionRows({ slug, rows, currentLessonId }: { slug: string; rows: SectionRow[]; currentLessonId: string }) {
  const listId = useId();
  const listRef = useRef<HTMLOListElement>(null);
  const [expanded, setExpanded] = useState(false);
  const currentIndex = rows.findIndex((r) => r.id === currentLessonId);
  const long = rows.length > WINDOW_THRESHOLD;
  const [start, end] = expanded ? [0, rows.length] : windowRange(rows.length, currentIndex);

  // On expand, bring the current lesson into view inside the scrolling list (collapsed, it is already in the window).
  useEffect(() => {
    if (!expanded) return;
    // Set the list's own scrollTop: scrollIntoView would also scroll the page and the app shell behind it.
    const list = listRef.current;
    const row = list?.querySelector<HTMLElement>("[data-current]");
    if (!list || !row) return;
    list.scrollTop = Math.max(0, row.offsetTop - (list.clientHeight - row.offsetHeight) / 2);
  }, [expanded]);

  return (
    <>
      {long && (
        <div className="px-5 pb-3">
          <button
            type="button"
            aria-expanded={expanded}
            aria-controls={listId}
            data-track="lesson-section-list-toggle"
            onClick={(e) => {
              // Keep focus on the toggle without letting a focus change scroll the page.
              e.currentTarget.focus({ preventScroll: true });
              setExpanded((x) => !x);
            }}
            className="rounded text-sm font-semibold text-plum-400 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-plum-400"
          >
            {expanded ? "Show fewer lessons" : `Show all ${rows.length} lessons`}
          </button>
        </div>
      )}
      <ol id={listId} ref={listRef} className={expanded ? "relative max-h-96 overflow-y-auto overscroll-contain" : undefined}>
        {rows.slice(start, end).map((row, i) => (
          <Row key={row.id} slug={slug} row={row} number={start + i + 1} current={row.id === currentLessonId} />
        ))}
      </ol>
    </>
  );
}
