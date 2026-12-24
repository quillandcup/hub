/**
 * Emphasis inside a Heading's text (docs/product/LANDING_PAGES.md, "Heading emphasis"). The heading stays a plain string: an author puts
 * `*word*` around a word for italics and `**word**` for bold, and the block draws it as `<em>` and `<strong>`. Nothing is ever turned into HTML
 * text: the parser only splits the string into pieces and the block renders each as a React element, so no markup, link or script can come
 * out of a heading. A `\*` is a literal asterisk, and a lone or unmatched `*` stays as it is, so a heading written before this existed
 * (a footnote star, "5* hotels") reads the same.
 */

export type HeadingPiece = string | { tag: "em" | "strong"; children: HeadingPiece[] };

const MAX_DEPTH = 4;
const isSpace = (c: string | undefined) => c === undefined || /\s/.test(c);

/**
 * The index where the closing mark of an emphasis begins, for an emphasis of `mark` asterisks (1 italic, 2 bold, 3 both) whose words start at
 * `from`; -1 when there is none. A closing mark follows a word, not a space; a run of asterisks longer than the mark closes with its last
 * ones (`**a *b***` is bold around "a" and an italic "b"), and an italic stretch skips the runs of two or more inside it, which are bold of their own.
 */
function closeOf(text: string, from: number, mark: 1 | 2 | 3): number {
  for (let i = from; i < text.length; i++) {
    if (text[i] === "\\") {
      i++;
    } else if (text[i] === "*") {
      let run = 1;
      while (text[i + run] === "*") run++;
      if (i > from && !isSpace(text[i - 1]) && (mark === 1 ? run === 1 : run >= mark)) return i + run - mark;
      i += run - 1;
    }
  }
  return -1;
}

function parse(text: string, depth: number): HeadingPiece[] {
  const out: HeadingPiece[] = [];
  let plain = "";
  const flush = () => {
    if (plain) out.push(plain);
    plain = "";
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "\\" && (text[i + 1] === "*" || text[i + 1] === "\\")) {
      plain += text[i + 1];
      i++;
      continue;
    }
    if (c === "*") {
      let run = 1;
      while (text[i + run] === "*") run++;
      // Three or more asterisks open bold and italic together when a run of three closes them, else bold with the italic starting inside, else italic.
      let done = false;
      for (const mark of (run >= 3 ? [3, 2, 1] : [run]) as (1 | 2 | 3)[]) {
        const start = i + mark;
        const end = depth < MAX_DEPTH && !isSpace(text[start]) ? closeOf(text, start, mark) : -1;
        if (end <= start) continue;
        flush();
        const inner = parse(text.slice(start, end), depth + 1);
        out.push(mark === 1 ? { tag: "em", children: inner } : mark === 2 ? { tag: "strong", children: inner } : { tag: "strong", children: [{ tag: "em", children: inner }] });
        i = end + mark - 1;
        done = true;
        break;
      }
      if (!done) {
        plain += text.slice(i, i + run);
        i += run - 1;
      }
      continue;
    }
    plain += c;
  }
  flush();
  return out;
}

/** A heading's text as plain pieces and emphasised ones. */
export function headingPieces(text: string): HeadingPiece[] {
  return parse(text, 0);
}

const flat = (pieces: HeadingPiece[]): string => pieces.map((p) => (typeof p === "string" ? p : flat(p.children))).join("");

/** The heading as words only (the marks removed), for a title, a check message or a summary. */
export function plainHeading(text: string): string {
  return flat(headingPieces(text));
}

/** Plain words made safe to put in a heading's text: a literal `*` or `\` is escaped, so it is not read as emphasis. */
export const escapeHeading = (text: string) => text.replace(/[\\*]/g, (c) => `\\${c}`);
