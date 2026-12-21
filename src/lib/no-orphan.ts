/** A last word this long is a fair last line on its own, so it is left alone. */
export const ORPHAN_WORD_MAX = 9;

const NBSP = " ";

/**
 * Text with its last two words joined by a non-breaking space, so a paragraph never ends with one short word alone on its last line
 * ("... because of / it."). Done when the text is drawn, never in the stored text, so tests, screen readers and notifications keep the
 * plain string. Left as it is when there are fewer than two words, when the last two are already joined, or when the last word is
 * long enough (more than `ORPHAN_WORD_MAX` letters) to stand alone.
 */
export function noOrphan(text: string): string {
  const trimmedEnd = text.replace(/\s+$/, "");
  const trailing = text.slice(trimmedEnd.length);
  const match = /^([\s\S]*?\S)[ \t\r\n]+(\S+)$/.exec(trimmedEnd);
  if (!match) return text;
  const [, head, last] = match;
  if (Array.from(last).length > ORPHAN_WORD_MAX) return text;
  return `${head}${NBSP}${last}${trailing}`;
}
