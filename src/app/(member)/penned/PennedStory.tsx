"use client";

import Link from "next/link";
import { useLayoutEffect, useState, type CSSProperties, type KeyboardEvent } from "react";
import { badgeChipClass } from "@/components/BadgeChip";
import { InfoTip } from "@/components/InfoTip";
import ShareButtons from "@/components/ShareButtons";
import { noOrphan } from "@/lib/no-orphan";
import { DEFAULT_SHARE_FIELDS, MAX_OFFERED_BOOKS, MAX_SHARE_AWARDS, MAX_SHARE_BOOKS, SHARE_FIELDS, chosenCard, shareCardKey, shareImagePath, shareMessageText, sharePagePath, shareInstagramImagePath, shareFieldDisplay, shareText, publicShareAwards, type ShareAward, type ShareBook, type ShareField } from "@/lib/penned-share";
import { sentenceList, type Slide, type SlideBadges, type SlideChart, type SlideTitles } from "@/lib/penned";
import { THEMES, type PennedTheme } from "./penned-themes";

/**
 * One height for every card but the share step, so no slide is taller or shorter than the next and the card's top never slides under
 * the page header: as tall as the window leaves under the headers and above the Back and Next row (18rem of chrome), never shorter than
 * the fullest slide needs and never taller than 44rem. Content is sized to fit it (nothing scrolls inside); the share step is exempt
 * because it holds a list, a picture and buttons, so it takes what it needs and the page scrolls.
 */
export const CARD_HEIGHT = "h-[clamp(37rem,calc(100svh-18rem),44rem)]";

const BUTTON =
  "inline-flex min-h-11 min-w-24 items-center justify-center rounded-full px-5 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-plum-600 disabled:opacity-40";

/** Each part of a slide comes in a beat after the one before it (a CSS variable read by the `penned-*` animations). */
const delay = (ms: number): CSSProperties => ({ "--d": `${ms}ms` }) as CSSProperties;

/** Whether this visitor asked their device for less motion. Where that cannot be asked (no `matchMedia`), the answer is yes: show the end state. */
function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return true;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

const COUNT_UP_MS = 1100;

/**
 * A whole number counted up from zero to `target` when the slide opens. The final number is what the server draws and what is shown
 * under reduced motion, so nothing depends on the animation; leaving the slide stops it, so it is never left half-run.
 */
function useCountUp(target: number | null, enabled: boolean): number | null {
  const [shown, setShown] = useState(target);
  useLayoutEffect(() => {
    if (target === null || !enabled || prefersReducedMotion()) return;
    let frame = 0;
    let startedAt: number | null = null;
    setShown(0);
    const tick = (now: number) => {
      startedAt ??= now;
      const t = Math.min(1, (now - startedAt) / COUNT_UP_MS);
      setShown(Math.round(target * (1 - Math.pow(1 - t, 3))));
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target, enabled]);
  return shown;
}

const whole = (big: string) => (/^\d[\d,]*$/.test(big) ? Number(big.replace(/,/g, "")) : null);

/** The big figure, set as large as its length allows in the card's width (a container unit, so it follows the card, not the window). */
function Hero({ slide, theme }: { slide: Slide; theme: PennedTheme }) {
  const big = slide.big as string;
  const target = whole(big);
  // A year is not a count: it should not run up from zero.
  const shown = useCountUp(target, slide.kind !== "intro");
  const text = target !== null && shown !== null && shown !== target ? shown.toLocaleString("en-US") : big;
  // A slide that also carries a chart shares the card's fixed height with it, so its figure is set smaller, with its unit beside it.
  const compact = slide.chart !== undefined && slide.unit !== undefined;
  const size = `min(${compact ? 6 : 8}rem, ${(84 / (Math.max(big.length, 2) * 0.62)).toFixed(1)}cqw)`;
  const figure = (
    <p className={`font-display font-black leading-[1.05] tracking-tight lining-nums ${theme.hero}`} style={{ fontSize: size }} data-hero="">
      <span aria-hidden="true">{text}</span>
      <span className="sr-only">{big}</span>
    </p>
  );
  if (compact) {
    return (
      <div className="penned-pop mt-3 flex items-end gap-3" style={delay(120)}>
        {figure}
        <p className="pb-2 text-lg font-semibold leading-tight">{slide.unit}</p>
      </div>
    );
  }
  return (
    <div className="penned-pop mt-5" style={delay(120)}>
      {figure}
      {slide.unit && <p className="mt-2 text-lg font-semibold">{slide.unit}</p>}
    </div>
  );
}

/** The type size of each step of a title-led slide (`SlideTitles.step`): a rem ceiling and a share of the card's width, so it follows the card. */
const TITLE_SIZES: Record<SlideTitles["step"], string> = {
  4: "min(4.25rem, 16cqw)",
  3: "min(3.25rem, 12cqw)",
  2: "min(2.5rem, 9.5cqw)",
  1: "min(2rem, 8cqw)",
};

/**
 * A book's cover at book proportions (never stretched: a fixed 2:3 box, the picture covers it), rounded, softly shadowed, with a thin
 * gold edge. A cover that does not load is taken out of the row, so the title stands alone and no broken-image icon shows.
 */
function BookCover({ src, title, large }: { src: string; title: string; large: boolean }) {
  const [broken, setBroken] = useState(false);
  if (broken) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={`Cover of ${title}`}
      width={large ? 192 : 64}
      height={large ? 288 : 96}
      loading="lazy"
      onError={() => setBroken(true)}
      data-cover=""
      className={`aspect-[2/3] w-auto rounded-md border border-gold/70 bg-white/20 object-cover shadow-lg shadow-black/25 ${large ? "min-h-0 max-h-72 flex-1" : "h-full max-h-24"}`}
    />
  );
}

/**
 * Names as the hero (the awards, the published books): one per line in the display serif, at most two lines each with an ellipsis, then
 * "and N more". A name that was cut is read out in full to screen readers, as is every name behind "and N more".
 */
function Titles({ titles, theme }: { titles: SlideTitles; theme: PennedTheme }) {
  // A book with its cover shares the row with it, so its title is smaller: one step for either. A lone book is a centred hero: a big cover with its title beneath.
  const covered = titles.items.some((i) => i.cover);
  const lone = titles.items.length === 1;
  const fontSize = TITLE_SIZES[covered ? (Math.max(1, titles.step - 1) as SlideTitles["step"]) : titles.step];
  return (
    <div className={`penned-pop mt-4 flex flex-col ${covered ? "min-h-0 flex-1" : ""}`} style={delay(120)} data-titles="">
      <ul className={`flex flex-col ${covered ? "min-h-0 flex-1" : ""} gap-3`}>
        {titles.items.map((item, index) => {
          const name = (
            <span className={`min-w-0 ${lone && item.cover ? "line-clamp-3 w-full flex-none text-center" : lone && item.mark ? "line-clamp-3 flex-1" : "line-clamp-2 flex-1"} font-display font-black leading-[1.08] tracking-tight [overflow-wrap:anywhere] ${theme.hero}`} style={{ fontSize }}>
              {item.fullText ? (
                <>
                  <span aria-hidden="true">{item.text}</span>
                  <span className="sr-only">{item.fullText}</span>
                </>
              ) : (
                item.text
              )}
            </span>
          );
          if (item.mark || item.detail) {
            // An award: the trophy, the name, and under it the placement, the work and the month, in the Hub's own words for it.
            return (
              <li key={index} className="flex items-start gap-3" data-award-row="">
                {item.mark && (
                  <span aria-hidden="true" className="shrink-0 leading-none" style={{ fontSize: `calc(${fontSize} * 0.6)` }}>
                    {item.mark}
                  </span>
                )}
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  {name}
                  {item.detail && (
                    <p className={`line-clamp-2 text-sm font-semibold leading-snug [overflow-wrap:anywhere]`}>
                      {item.fullDetail ? (
                        <>
                          <span aria-hidden="true">{item.detail}</span>
                          <span className="sr-only">{item.fullDetail}</span>
                        </>
                      ) : (
                        item.detail
                      )}
                    </p>
                  )}
                </div>
              </li>
            );
          }
          if (!item.cover) return <li key={item.text} className="flex">{name}</li>;
          const cover = <BookCover src={item.cover} title={item.fullText ?? item.text} large={lone} />;
          return (
            <li key={item.text} className={`flex min-h-0 flex-1 items-center gap-3 ${lone ? "flex-col" : ""}`} data-book-row="">
              {cover}
              {name}
            </li>
          );
        })}
      </ul>
      {titles.more.length > 0 && (
        <p className="mt-3 font-display text-2xl font-bold">
          <span aria-hidden="true">and {titles.more.length.toLocaleString("en-US")} more</span>
          <span className="sr-only">and {sentenceList(titles.more, titles.more.length)}</span>
        </p>
      )}
    </div>
  );
}

/**
 * Badges as the hero (the retreats slide): the badge chips the app draws everywhere (`badgeChipClass`, in its light colors because the
 * card brings its own background), wrapped, then "and N more". A name that was cut is read out in full to screen readers, as is
 * every name behind "and N more".
 */
function Badges({ badges }: { badges: SlideBadges }) {
  return (
    <div className="penned-pop mt-4" style={delay(120)} data-badges="">
      <ul className="flex flex-wrap gap-1.5">
        {badges.items.map((item) => (
          <li key={`${item.category}:${item.name}`} className={`${badgeChipClass(item.category, { light: true })} max-w-full`}>
            <span className="text-xl leading-none" aria-hidden="true">
              {item.icon}
            </span>
            <span className="min-w-0 text-sm font-medium text-slate-800 [overflow-wrap:anywhere]">
              {item.fullName ? (
                <>
                  <span aria-hidden="true">{item.name}</span>
                  <span className="sr-only">{item.fullName}</span>
                </>
              ) : (
                item.name
              )}
            </span>
          </li>
        ))}
      </ul>
      {badges.more.length > 0 && (
        <p className="mt-2 font-display text-xl font-bold">
          <span aria-hidden="true">and {badges.more.length.toLocaleString("en-US")} more</span>
          <span className="sr-only">and {sentenceList(badges.more, badges.more.length)}</span>
        </p>
      )}
    </div>
  );
}

function Chart({ chart, theme }: { chart: SlideChart; theme: PennedTheme }) {
  if (chart.kind === "weekdays") {
    const max = Math.max(1, ...chart.days.map((d) => d.count));
    return (
      <figure className="mt-6">
        <div role="img" aria-label={chart.alt} className="grid grid-cols-7 items-end gap-2">
          {chart.days.map((d, i) => (
            <div key={d.label} className="flex flex-col items-center" aria-hidden="true">
              <span className={`mb-1 text-sm tabular-nums ${d.favorite ? "font-extrabold" : "font-medium"}`}>{d.count}</span>
              <div className="flex h-24 w-full items-end">
                <div
                  className={`penned-grow w-full rounded-t-lg ${d.favorite ? theme.barHi : theme.bar} ${d.favorite ? "ring-2 ring-current ring-offset-2 ring-offset-transparent" : ""}`}
                  style={{ height: `${Math.max(6, (d.count / max) * 100)}%`, ...delay(250 + i * 70) }}
                />
              </div>
              <span className={`mt-1.5 text-xs ${d.favorite ? "font-extrabold underline decoration-2 underline-offset-4" : "font-medium"}`}>{d.label}</span>
            </div>
          ))}
        </div>
        <figcaption className="mt-3 text-sm opacity-90">{chart.caption}</figcaption>
      </figure>
    );
  }
  return (
    <figure className="mt-6">
      <div role="img" aria-label={chart.alt} className="grid grid-cols-[repeat(13,minmax(0,1fr))] gap-1.5">
        {chart.cells.map((c, i) => (
          <span key={i} aria-hidden="true" className="flex aspect-square items-center justify-center">
            <span
              className={`penned-pop block rounded-full ${c === 2 ? `h-full w-full ${theme.barHi}` : c === 1 ? `h-3/5 w-3/5 ${theme.bar}` : "h-2/5 w-2/5 border border-current opacity-50"}`}
              style={delay(300 + i * 18)}
            />
          </span>
        ))}
      </div>
      <figcaption className="mt-3 text-sm opacity-90">{chart.caption}</figcaption>
    </figure>
  );
}

/** Big soft shapes, a few sparkles and a little paper grain, behind the words. Decoration only. */
function Backdrop({ theme }: { theme: PennedTheme }) {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
      <div className={`penned-float absolute -right-24 -top-24 h-80 w-80 rounded-full ${theme.shapeA}`} />
      <div className={`absolute -bottom-28 -left-24 h-72 w-72 rounded-full ${theme.shapeB}`} />
      <div className={`absolute -bottom-12 -right-10 h-44 w-44 rounded-full border-2 border-current opacity-20`} />
      <span className={`penned-sparkle penned-twinkle absolute right-8 top-9 h-6 w-6 ${theme.sparkle}`} style={delay(0)} />
      <span className={`penned-sparkle penned-twinkle absolute right-20 top-10 h-3 w-3 ${theme.sparkle}`} style={delay(700)} />
      <span className={`penned-sparkle penned-twinkle absolute bottom-2 left-6 h-4 w-4 ${theme.sparkle}`} style={delay(1300)} />
      <div className="penned-grain absolute inset-0" />
    </div>
  );
}

/** One slide's words, art and chart. Mounted afresh for each slide (`key`), so every animation and count starts at the top. */
function SlideBody({ slide, theme }: { slide: Slide; theme: PennedTheme }) {
  const { art } = slide;
  // A slide that carries a list or a chart as well as its words sets them a size smaller, so all of it fits the card's one height.
  const dense = Boolean(slide.titles || slide.badges || slide.chart);
  return (
    <>
      {art?.frame === "banner" && (
        <div className="relative -mx-0 h-40 w-full [mask-image:linear-gradient(to_bottom,black_65%,transparent)]">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={art.src} alt={art.alt} className="h-full w-full object-cover object-[50%_35%]" />
        </div>
      )}
      <div className={`relative flex min-h-0 flex-1 flex-col justify-center px-7 ${art?.frame === "banner" ? "pt-2" : "pt-11"} ${art?.frame === "arch" ? "pb-4" : "pb-6"}`}>
        {art?.frame === "round" && (
          <div className="penned-pop mb-4" style={delay(0)}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={art.src} alt={art.alt} width={80} height={80} className={`h-20 w-20 rounded-full border-4 border-gold object-cover shadow-lg`} />
          </div>
        )}
        <p className={`penned-rise flex items-center gap-3 text-sm font-bold uppercase tracking-[0.18em] ${theme.eyebrow}`} style={delay(0)}>
          <span className={`h-0.5 w-8 shrink-0 rounded-full ${theme.rule}`} aria-hidden="true" />
          {slide.eyebrow}
        </p>
        {slide.big && <Hero slide={slide} theme={theme} />}
        {slide.titles && <Titles titles={slide.titles} theme={theme} />}
        {slide.badges && <Badges badges={slide.badges} />}
        <h2 className={`penned-rise font-display font-bold leading-tight [text-wrap:balance] ${dense ? "mt-3 text-2xl" : "mt-4 text-3xl"}`} style={delay(260)}>
          {noOrphan(slide.headline)}
        </h2>
        <p className={`penned-rise leading-snug [text-wrap:pretty] ${slide.badges ? "mt-2 text-sm" : dense ? "mt-2 text-base" : "mt-3 text-lg"}`} style={delay(400)}>
          {noOrphan(slide.text)}
        </p>
        {slide.chart && <Chart chart={slide.chart} theme={theme} />}
      </div>
      {art?.frame === "arch" && (
        <div className="penned-rise relative mx-auto aspect-[4/5] w-[44%] overflow-hidden rounded-t-full border-4 border-b-0 border-gold shadow-xl" style={delay(520)}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={art.src} alt={art.alt} className="h-full w-full object-cover" />
        </div>
      )}
    </>
  );
}

/**
 * The year in review as a story (docs/product/PENNED.md): one slide at a time, in its own colors, moved by tapping the card's left
 * or right side, the Back and Next buttons, the arrow keys (with the story focused) or Home and End. Nothing here moves by itself.
 * Motion (the count-up, the words rising in, the drifting shapes) runs only for visitors who have not asked their device for less;
 * the rest see the finished slide at once. The last slide lets the member pick which of their own numbers go on a card; the card is
 * drawn from those numbers alone (`src/lib/penned-share.ts`), and nothing is shared until they use one of the share buttons.
 */
export default function PennedStory({
  year,
  slides,
  available,
  cards,
  shareBooks = [],
  shareAwards = [],
  initialIndex = 0,
}: {
  year: number;
  slides: Slide[];
  available: Partial<Record<ShareField, number>>;
  /** The Hub-signed token of each card the member could pick, by `shareFieldsKey`. Empty when links cannot be signed here. */
  cards: Record<string, string>;
  /** The member's own books of the year; a tick is offered only for a public one (the first few: `MAX_OFFERED_BOOKS`), and a note says how many are not. */
  shareBooks?: readonly ShareBook[];
  /**
   * The member's own awards of the year, latest first. They are not ticked: the public ones (up to `MAX_SHARE_AWARDS`) are on every
   * card, already signed into it, and the member chooses by each award's visibility. Names here are only for the sentence and the post.
   */
  shareAwards?: readonly ShareAward[];
  /** The slide to open on; the first unless a test or a link says otherwise. */
  initialIndex?: number;
}) {
  const [index, setIndex] = useState(() => Math.min(Math.max(0, initialIndex), Math.max(0, slides.length - 1)));
  const [chosen, setChosen] = useState<ShareField[]>(() => DEFAULT_SHARE_FIELDS.filter((f) => available[f] !== undefined));
  const offeredBooks = shareBooks.filter((b) => b.isPublic).slice(0, MAX_OFFERED_BOOKS);
  // Published books are what a member is here for, and they are public already: the first few start ticked, and the member can untick.
  const [chosenBooks, setChosenBooks] = useState<string[]>(() => offeredBooks.slice(0, MAX_SHARE_BOOKS).map((b) => b.id));
  const notPublic = shareBooks.filter((b) => !b.isPublic).length;
  const cardAwards = publicShareAwards(shareAwards);
  const awardNames = cardAwards.map((a) => a.name);
  const slide = slides[index];
  const theme = THEMES[slide.tone];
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

  // The ticked books, in the order they are offered (the order the links were signed in).
  const pickedBooks = offeredBooks.filter((b) => chosenBooks.includes(b.id));
  const numbersCard = chosenCard(year, available, chosen);
  const card = pickedBooks.length > 0 ? { ...numbersCard, bookIds: pickedBooks.map((b) => b.id) } : numbersCard;
  const hasCard = Object.keys(card.stats).length > 0 || pickedBooks.length > 0 || cardAwards.length > 0;
  const token = cards[shareCardKey(Object.keys(card.stats) as ShareField[], card.bookIds)];
  const titles = pickedBooks.map((b) => b.title);
  const canShare = Object.keys(cards).length > 0;

  return (
    <section
      aria-roledescription="carousel"
      aria-label={`Your ${year}, Penned`}
      tabIndex={0}
      onKeyDown={onKeyDown}
      className="mx-auto w-full max-w-md rounded-[2rem] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-plum-600 sm:max-w-lg"
    >
      <div className="@container">
        <div
          role="group"
          aria-roledescription="slide"
          aria-label={`${index + 1} of ${slides.length}`}
          aria-live="polite"
          data-tone={slide.tone}
          className={`relative isolate flex flex-col overflow-hidden ${slide.kind === "share" ? "" : CARD_HEIGHT} rounded-[2rem] pb-[env(safe-area-inset-bottom)] shadow-xl ${theme.bg} ${theme.text}`}
        >
          <Backdrop theme={theme} />

          {/* Over a photo along the top the bar goes white, on a soft dark band, so it reads on any picture. */}
          {slide.art?.frame === "banner" && <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-16 bg-gradient-to-b from-black/45 to-transparent" />}
          <ol className={`absolute inset-x-5 top-4 z-raised flex gap-1 ${slide.art?.frame === "banner" ? "text-white" : ""}`} aria-hidden="true">
            {slides.map((s, i) => (
              <li key={`${s.kind}-${i}`} className={`h-1 flex-1 rounded-full bg-current motion-safe:transition-opacity ${i <= index ? "opacity-100" : "opacity-25"}`} />
            ))}
          </ol>

          {slide.kind !== "share" && (
            <>
              <button type="button" tabIndex={-1} aria-hidden="true" onClick={() => go(index - 1)} className="absolute inset-y-0 left-0 z-raised w-[30%] cursor-w-resize" data-tap="back" />
              <button type="button" tabIndex={-1} aria-hidden="true" onClick={() => go(index + 1)} className="absolute inset-y-0 right-0 z-raised w-[70%] cursor-e-resize" data-tap="next" />
            </>
          )}

          <div key={index} className="relative flex min-h-0 flex-1 flex-col">
            <SlideBody slide={slide} theme={theme} />

            {slide.kind === "share" && (
              <div className="relative mx-7 mb-8 rounded-2xl bg-white p-4 text-left text-slate-900 shadow-lg dark:bg-slate-900 dark:text-slate-100">
                <fieldset>
                  <legend className="text-sm font-semibold">What goes on your card</legend>
                  <div className="mt-2 flex flex-col gap-2">
                    {SHARE_FIELDS.filter((f) => available[f] !== undefined).map((field) => {
                      const shown = shareFieldDisplay(field, available[field] ?? 0);
                      return (
                      <label key={field} className="flex min-h-9 items-center gap-3 text-sm">
                        <input
                          type="checkbox"
                          checked={chosen.includes(field)}
                          onChange={(e) => setChosen((cur) => (e.target.checked ? [...cur, field] : cur.filter((f) => f !== field)))}
                          className="h-5 w-5 rounded border-slate-400 text-plum-600 focus:ring-plum-600"
                        />
                        <span>
                          {shown.choice}: <strong>{shown.count.toLocaleString("en-US")}</strong>
                        </span>
                      </label>
                      );
                    })}
                  </div>
                </fieldset>
                {(offeredBooks.length > 0 || notPublic > 0) && (
                  <fieldset className="mt-3">
                    <legend className="text-sm font-semibold">
                      <span className="inline-flex items-center gap-2">
                        <span>Books you published (up to {MAX_SHARE_BOOKS}, with their covers)</span>
                        <InfoTip label="Missing a book?" interactive align="right">
                          Only books that are public on the Hedgie Bookshelf can go on your card, so a book that is missing is set to private or members only. Open{" "}
                          <Link href="/projects/books" className="underline">
                            My Books
                          </Link>
                          , change its visibility to public (the globe), then come back here.
                        </InfoTip>
                      </span>
                    </legend>
                    <div className="mt-2 flex flex-col gap-2">
                      {offeredBooks.map((book) => {
                        const ticked = chosenBooks.includes(book.id);
                        return (
                          <label key={book.id} className="flex min-h-9 items-center gap-3 text-sm">
                            <input
                              type="checkbox"
                              checked={ticked}
                              disabled={!ticked && chosenBooks.length >= MAX_SHARE_BOOKS}
                              onChange={(e) => setChosenBooks((cur) => (e.target.checked ? [...cur, book.id] : cur.filter((id) => id !== book.id)))}
                              className="h-5 w-5 rounded border-slate-400 text-plum-600 focus:ring-plum-600 disabled:opacity-40"
                            />
                            <span>{book.title}</span>
                          </label>
                        );
                      })}
                    </div>
                    {notPublic > 0 && <p className="mt-2 text-sm text-slate-700 dark:text-slate-300">Books you have not made public on the Bookshelf are not listed.</p>}
                  </fieldset>
                )}
                {shareAwards.length > 0 && (
                  <div className="mt-3 flex items-start gap-2 text-sm text-slate-700 dark:text-slate-300">
                    <p>
                      {cardAwards.length > 0 ? (
                        <>
                          Your public awards from {year} go on your card too (up to {MAX_SHARE_AWARDS}, now {sentenceList(awardNames, MAX_SHARE_AWARDS)}), and you choose them in{" "}
                        </>
                      ) : (
                        <>None of your awards from {year} are public, so none go on your card. You can make one public in </>
                      )}
                      <Link href="/projects/awards" className="underline">
                        My Awards
                      </Link>
                      .
                    </p>
                    <InfoTip label="Missing an award?" interactive align="right">
                      Only awards set to public can go on your card, so an award that is missing is set to private or members only. Open{" "}
                      <Link href="/projects/awards" className="underline">
                        My Awards
                      </Link>
                      , change its visibility to public (the globe), then come back here. The {MAX_SHARE_AWARDS} most recent public ones are used.
                    </InfoTip>
                  </div>
                )}
                {!canShare ? (
                  <p className="mt-3 text-sm text-slate-700 dark:text-slate-300">Sharing a card is not available right now. Your year is still here for you.</p>
                ) : hasCard && token ? (
                  <>
                    {/* The card is the real picture that gets shared, drawn from the ticked numbers and books only. */}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={shareImagePath(token)} alt={`Your card: ${shareText(card, titles, awardNames)}`} width={1200} height={630} className="mt-4 w-full rounded-lg border border-slate-200 dark:border-slate-700" />
                    <ShareButtons
                      className="mt-4"
                      url={sharePagePath(token)}
                      text={shareMessageText(card, titles, false, awardNames)}
                      plainText={shareMessageText(card, titles, true, awardNames)}
                      title={`My ${year} at Quill & Cup`}
                      image={{ src: shareImagePath(token), fileName: `my-${year}-at-quill-and-cup.png` }}
                      instagramImage={{ src: shareInstagramImagePath(token), fileName: `my-${year}-at-quill-and-cup-instagram.png` }}
                    />
                  </>
                ) : (
                  <p className="mt-3 text-sm text-slate-700 dark:text-slate-300">Tick something to see your card. Nothing is shared until you use a share button.</p>
                )}
              </div>
            )}
          </div>
        </div>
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
