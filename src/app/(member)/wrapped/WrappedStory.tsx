"use client";

import { useState, type KeyboardEvent } from "react";
import ShareButtons from "@/components/ShareButtons";
import { DEFAULT_SHARE_FIELDS, SHARE_FIELDS, SHARE_FIELD_LABELS, chosenCard, shareFieldsKey, shareImagePath, sharePagePath, shareText, type ShareField } from "@/lib/wrapped-share";
import type { Slide } from "@/lib/wrapped";

const BUTTON =
  "inline-flex min-h-11 min-w-24 items-center justify-center rounded-full px-5 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-plum-600 disabled:opacity-40";

/**
 * The year in review as a story (docs/product/WRAPPED.md): one slide at a time, moved with the Back and Next buttons, the arrow keys
 * (with the story focused) or Home and End. Nothing here moves by itself, and the changes between slides do not animate for anyone who
 * asks their device for less motion. The last slide lets the member pick which of their own numbers go on a card; the card is drawn
 * from those numbers alone (`src/lib/wrapped-share.ts`), and nothing is shared until they use one of the share buttons.
 */
export default function WrappedStory({
  year,
  slides,
  available,
  cards,
}: {
  year: number;
  slides: Slide[];
  available: Partial<Record<ShareField, number>>;
  /** The Hub-signed token of each card the member could pick, by `shareFieldsKey`. Empty when links cannot be signed here. */
  cards: Record<string, string>;
}) {
  const [index, setIndex] = useState(0);
  const [chosen, setChosen] = useState<ShareField[]>(() => DEFAULT_SHARE_FIELDS.filter((f) => available[f] !== undefined));
  const slide = slides[index];
  const last = slides.length - 1;
  const go = (to: number) => setIndex(Math.min(last, Math.max(0, to)));

  function onKeyDown(e: KeyboardEvent<HTMLElement>) {
    // Keys on a checkbox, button or link belong to that control.
    if (e.target !== e.currentTarget) return;
    if (e.key === "ArrowRight") go(index + 1);
    else if (e.key === "ArrowLeft") go(index - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(last);
    else return;
    e.preventDefault();
  }

  const card = chosenCard(year, available, chosen);
  const hasCard = Object.keys(card.stats).length > 0;
  const token = cards[shareFieldsKey(Object.keys(card.stats) as ShareField[])];
  const canShare = Object.keys(cards).length > 0;

  return (
    <section
      aria-roledescription="carousel"
      aria-label={`Your ${year} in review`}
      tabIndex={0}
      onKeyDown={onKeyDown}
      className="mx-auto w-full max-w-md rounded-3xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-plum-600"
    >
      <ol className="mb-3 flex gap-1" aria-hidden="true">
        {slides.map((s, i) => (
          <li key={s.kind} className={`h-1 flex-1 rounded-full motion-safe:transition-colors ${i <= index ? "bg-plum-600 dark:bg-plum-400" : "bg-slate-200 dark:bg-slate-700"}`} />
        ))}
      </ol>

      <div
        role="group"
        aria-roledescription="slide"
        aria-label={`${index + 1} of ${slides.length}`}
        aria-live="polite"
        className="flex min-h-[28rem] flex-col justify-center rounded-3xl bg-plum-600 p-8 text-center text-white shadow-lg dark:bg-plum-800"
      >
        <p className="text-sm font-semibold uppercase tracking-wide text-plum-100">{slide.eyebrow}</p>
        <h2 className="mt-3 text-2xl font-bold leading-tight">{slide.headline}</h2>
        {slide.big && <p className="my-6 break-words text-6xl font-extrabold leading-none">{slide.big}</p>}
        <p className="mt-4 text-lg leading-snug text-plum-50">{slide.text}</p>

        {slide.kind === "share" && (
          <div className="mt-6 rounded-2xl bg-white p-4 text-left text-slate-900 dark:bg-slate-900 dark:text-slate-100">
            <fieldset>
              <legend className="text-sm font-semibold">What goes on your card</legend>
              <div className="mt-2 flex flex-col gap-2">
                {SHARE_FIELDS.filter((f) => available[f] !== undefined).map((field) => (
                  <label key={field} className="flex min-h-9 items-center gap-3 text-sm">
                    <input
                      type="checkbox"
                      checked={chosen.includes(field)}
                      onChange={(e) => setChosen((cur) => (e.target.checked ? [...cur, field] : cur.filter((f) => f !== field)))}
                      className="h-5 w-5 rounded border-slate-400 text-plum-600 focus:ring-plum-600"
                    />
                    <span>
                      {SHARE_FIELD_LABELS[field].choice}: <strong>{available[field]?.toLocaleString("en-US")}</strong>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
            {!canShare ? (
              <p className="mt-3 text-sm text-slate-700 dark:text-slate-300">Sharing a card is not available right now. Your year is still here for you.</p>
            ) : hasCard && token ? (
              <>
                {/* The card is the real picture that gets shared, drawn from the ticked numbers only. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={shareImagePath(token)} alt={`Your card: ${shareText(card)}`} width={1200} height={630} className="mt-4 w-full rounded-lg border border-slate-200 dark:border-slate-700" />
                <ShareButtons
                  className="mt-4"
                  url={sharePagePath(token)}
                  text={shareText(card)}
                  title={`My ${year} at Quill & Cup`}
                  image={{ src: shareImagePath(token), fileName: `my-${year}-at-quill-and-cup.png` }}
                />
              </>
            ) : (
              <p className="mt-3 text-sm text-slate-700 dark:text-slate-300">Tick something to see your card. Until you share it, only you can see it.</p>
            )}
          </div>
        )}
      </div>

      <div className="mt-4 flex items-center justify-between gap-3">
        <button type="button" onClick={() => go(index - 1)} disabled={index === 0} className={`${BUTTON} border border-slate-300 bg-white text-slate-800 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100`}>
          Back
        </button>
        <span className="text-sm text-slate-700 dark:text-slate-300">
          {index + 1} of {slides.length}
        </span>
        <button type="button" onClick={() => go(index + 1)} disabled={index === last} className={`${BUTTON} bg-plum-600 text-white hover:bg-plum-700`}>
          Next
        </button>
      </div>
    </section>
  );
}
