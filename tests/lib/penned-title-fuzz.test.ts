import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { fitTitle, titleLines } from "@/lib/penned-share-books";

// A card title is broken on spaces and never in the middle of a word: every word on a line is a whole word of the title, except the one
// ending in an ellipsis, which is the start of a word (cut at the end of its line, its rest dropped, never carried to the next line).

const WORDS = ["Extraordinarily", "Misunderstood", "Adventures", "of", "the", "Hedgehog", "Supercalifragilisticexpialidocious", "A", "Ada", "Floccinaucinihilipilification", "Quill", "Cup"];
const word = fc.oneof(fc.constantFrom(...WORDS), fc.stringMatching(/^[A-Za-z]{1,40}$/));
const title = fc.array(word, { minLength: 1, maxLength: 14 }).map((ws) => ws.join(" "));

/** Whether every word of every line is a whole input word, or the ellipsised start of one. */
function noWordIsSplit(input: string, lines: string[]) {
  const whole = new Set(input.split(/\s+/));
  for (const line of lines) {
    const words = line.split(" ");
    words.forEach((w, i) => {
      const last = i === words.length - 1;
      if (last && w.endsWith("…")) {
        const start = w.slice(0, -1);
        expect([...whole].some((x) => x.startsWith(start)), `"${w}" in "${line}" starts no word of "${input}"`).toBe(true);
      } else {
        expect(whole.has(w), `"${w}" in "${line}" is not a whole word of "${input}"`).toBe(true);
      }
    });
  }
}

describe("titleLines and fitTitle never split a word", () => {
  it("titleLines: every line is whole words, or the start of one ending in an ellipsis", () => {
    fc.assert(
      fc.property(title, fc.integer({ min: 4, max: 40 }), fc.integer({ min: 1, max: 6 }), (text, perLine, maxLines) => {
        const lines = titleLines(text, perLine, maxLines);
        expect(lines.length).toBeLessThanOrEqual(maxLines);
        noWordIsSplit(text, lines);
      }),
      { numRuns: 400 },
    );
  });

  it("fitTitle: the same at any size, never below the minimum and never above the size given", () => {
    fc.assert(
      fc.property(title, fc.integer({ min: 20, max: 120 }), fc.integer({ min: 4, max: 30 }), fc.integer({ min: 1, max: 6 }), (text, size, perLine, lines) => {
        const fit = fitTitle(text, { size, perLine, lines });
        expect(fit.size).toBeLessThanOrEqual(size);
        expect(fit.size).toBeGreaterThanOrEqual(Math.round(size * 0.55));
        expect(fit.lines.length).toBeLessThanOrEqual(lines);
        noWordIsSplit(text, fit.lines);
      }),
      { numRuns: 400 },
    );
  });

  it("fitTitle: when the longest word can fit at some size it is drawn whole, with no ellipsis inside it", () => {
    fc.assert(
      fc.property(fc.stringMatching(/^[A-Za-z]{1,30}$/), fc.integer({ min: 40, max: 120 }), (w, size) => {
        const perLine = 12;
        const fit = fitTitle(w, { size, perLine, lines: 3 });
        // At the minimum share a line holds perLine / 0.55 characters.
        if (w.length <= Math.floor((perLine * size) / Math.round(size * 0.55))) expect(fit.lines).toEqual([w]);
      }),
      { numRuns: 300 },
    );
  });
});
