"use client";

import { useContext, useEffect, useRef, useState } from "react";
import { emphasisedText } from "./emphasis";
import { TestimonialRowContext } from "./testimonial-row-context";

export type TestimonialCardProps = {
  /** The portrait's address (already sized by its preset), or nothing. */
  photo: string | null | undefined;
  alt: string;
  quote: string;
  name: string;
  detail: string;
  /** The editor's drag handle, put on the card's root element. */
  dragRef?: (el: Element | null) => void;
};

/** What the photo looks like in the card and in the dialog. */
const PHOTO = "rounded-full object-cover";

/**
 * One Testimonial card (docs/product/LANDING_PAGES.md, "Testimonials"). In the grid it is as it always was: the quote shown whole.
 * In the scrolling row the quote is clipped to a few lines with CSS (`line-clamp`, the whole text stays in the page for screen readers
 * and search engines), so every card is the same height and the row stays compact. When a quote really is longer than its box, a
 * "Read the full story" button opens the whole card in a dialog; it never grows in place, so the row does not resize or the page jump.
 * Whether a quote overflows is measured in the browser, so the button needs script and is not drawn before it runs.
 */
export default function TestimonialCard({ photo, alt, quote, name, detail, dragRef }: TestimonialCardProps) {
  const inRow = useContext(TestimonialRowContext);
  const text = useRef<HTMLQuoteElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const [overflowing, setOverflowing] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const el = text.current;
    if (!inRow || !el) return;
    const measure = () => setOverflowing(el.scrollHeight > el.clientHeight + 1);
    measure();
    // The box changes size with the card's width; the text changes shape when the page's font arrives.
    let observer: ResizeObserver | undefined;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(measure);
      observer.observe(el);
    }
    let live = true;
    void document.fonts?.ready?.then(() => live && measure());
    return () => {
      live = false;
      observer?.disconnect();
    };
  }, [inRow, quote]);

  // Focus goes back to the button that opened the dialog.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !open) opener.current?.focus();
    wasOpen.current = open;
  }, [open]);

  const body = (
    <>
      {photo && (
        // eslint-disable-next-line @next/next/no-img-element -- served by the media route, already sized by its preset
        <img src={photo} alt={alt} loading="lazy" decoding="async" className={`mb-3 h-20 w-20 ${PHOTO}`} />
      )}
      <blockquote
        ref={text}
        // Clipped by lines, not by cutting the string. Fewer lines where the card is wide, because a wide card holds more words per line.
        className={`whitespace-pre-line ${inRow ? "line-clamp-[14] @cards:line-clamp-[12] @columns:line-clamp-[10]" : ""}`}
      >
        “{emphasisedText(quote)}”
      </blockquote>
      {inRow && (overflowing || open) && (
        <button
          ref={opener}
          type="button"
          aria-haspopup="dialog"
          // Starts with what is on the button, then whose story, for someone who hears a list of buttons.
          aria-label={name ? `Read the full story from ${name}` : undefined}
          onClick={() => setOpen(true)}
          className="mt-2 self-start rounded text-sm font-semibold text-accent-ink underline underline-offset-2 hover:no-underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          Read the full story
        </button>
      )}
      {(name || detail) && (
        <figcaption className="mt-auto pt-3 text-sm">
          <span className="font-semibold">{name}</span>
          {detail && <span className="block text-ink-muted">{detail}</span>}
        </figcaption>
      )}
    </>
  );

  return (
    <figure ref={dragRef} className={`rounded-xl border-t-4 border-accent bg-tile p-5 text-ink shadow-sm ${inRow ? "flex flex-col" : ""}`}>
      {/* First, so the caption stays the figure's last child. It is drawn in the top layer, not here. */}
      {open && <StoryDialog photo={photo} alt={alt} quote={quote} name={name} detail={detail} onClose={() => setOpen(false)} />}
      {body}
    </figure>
  );
}

/**
 * The whole card in a native modal `<dialog>` (`showModal`): the browser keeps Tab inside, makes the page behind inert, closes on Escape
 * and draws the backdrop in its top layer, so no scroller or container around the row can clip or hold it. We add the Close button, a click
 * on the backdrop, no scrolling of the page behind, and a name for it. Focus goes back to the opening button in the card.
 */
function StoryDialog({ photo, alt, quote, name, detail, onClose }: Omit<TestimonialCardProps, "dragRef"> & { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const pressedOnBackdrop = useRef(false);

  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (typeof el.showModal === "function") el.showModal();
    else el.setAttribute("open", "");
    // The browser focuses the first control by itself; say so where it does not.
    el.querySelector("button")?.focus();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  return (
    <dialog
      ref={dialog}
      aria-label={name ? `Testimonial from ${name}` : "Testimonial"}
      // Escape: let the browser's own close run through our state, so the dialog is removed and focus goes back.
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      // A click on the backdrop is a click on the dialog element itself (the box inside covers the rest). One that starts in the text and ends outside is a selection, not a close.
      onMouseDown={(event) => {
        pressedOnBackdrop.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        if (pressedOnBackdrop.current && event.target === event.currentTarget) onClose();
        pressedOnBackdrop.current = false;
      }}
      className="m-auto w-[min(40rem,calc(100vw-2rem))] max-w-none overflow-hidden rounded-xl bg-tile p-0 text-ink shadow-2xl backdrop:bg-black/60"
    >
      <div className="max-h-[85vh] overflow-y-auto p-6">
        <div className="flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-11 items-center rounded-full border border-current px-4 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
          >
            Close
          </button>
        </div>
        <figure>
          {photo && (
            // eslint-disable-next-line @next/next/no-img-element -- served by the media route, already sized by its preset
            <img src={photo} alt={alt} decoding="async" className={`mb-4 h-24 w-24 ${PHOTO}`} />
          )}
          <blockquote className="whitespace-pre-line text-lg leading-relaxed">“{emphasisedText(quote)}”</blockquote>
          {(name || detail) && (
            <figcaption className="mt-4 text-sm">
              <span className="font-semibold">{name}</span>
              {detail && <span className="block text-ink-muted">{detail}</span>}
            </figcaption>
          )}
        </figure>
      </div>
    </dialog>
  );
}
