import type { Rich } from "@/lib/trust-text";

/**
 * The shape of a legal page's text (`src/content/terms.ts`, `src/content/code-of-conduct.ts`): plain paragraphs, small
 * headings and lists, in the owner's own wording. The pages render it with `src/components/trust/LegalDocument.tsx`.
 * Unlike Privacy, Security and Compliance, nothing in the code backs these sentences: they are the rules the owner set, so
 * a change of wording is the owner's decision, and the page's "Effective" date moves with it.
 */
export type LegalBlock =
  | { kind: "p"; text: Rich }
  /** A bold lead-in on a line of its own, such as "Changes in Fees" inside the Fees section. */
  | { kind: "subheading"; text: string }
  | { kind: "list"; ordered?: boolean; items: readonly Rich[] };

export interface LegalSection {
  id: string;
  /** Null for the opening text, which has no heading of its own. */
  title: string | null;
  blocks: readonly LegalBlock[];
}
