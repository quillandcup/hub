import { HtmlValidate } from "html-validate/browser";
import type { CompatIssue } from "./types";

/**
 * The markup check: `html-validate` (MIT) with a configuration for email. Email is built from tables and old attributes
 * (`align`, `bgcolor`, `cellpadding`, `width` on cells), so the rules that dislike those are off; what stays is what breaks
 * rendering in more than one app: tags that are never closed or closed in the wrong order, a link inside a link, a block
 * inside a paragraph, a repeated attribute or id, an image with no address.
 *
 * The browser build is used on purpose: it reads no files, so the check is the same on a laptop, in CI and on the server.
 */
const validator = new HtmlValidate({
  root: true,
  extends: [],
  rules: {
    "close-order": "error",
    "element-permitted-content": "error",
    "element-permitted-parent": "error",
    "element-permitted-order": "error",
    "element-required-attributes": "error",
    "no-dup-attr": "error",
    "no-dup-id": "error",
    "unrecognized-char-ref": "error",
  },
});

const WORDS: Record<string, { title: string; detail: string }> = {
  "close-order": { title: "A piece of the email is not closed properly", detail: "Mail apps repair broken markup in different ways, so the email may look different in each." },
  "element-permitted-content": { title: "Something is placed where it does not belong", detail: "For example a link inside a link, or a block inside a paragraph. Mail apps may rearrange it." },
  "element-permitted-parent": { title: "Something is placed where it does not belong", detail: "Mail apps may rearrange it." },
  "element-permitted-order": { title: "Parts of a table are in the wrong order", detail: "Mail apps may rearrange them." },
  "element-required-attributes": { title: "A piece of the email is missing a required part", detail: "For example a picture with no address. Mail apps may leave it out." },
  "no-dup-attr": { title: "A setting is written twice on the same piece", detail: "Mail apps may pick a different one." },
  "no-dup-id": { title: "Two pieces share the same name", detail: "Mail apps may link to the wrong one." },
  "unrecognized-char-ref": { title: "A character is written in a way mail apps may not understand", detail: "It may show as odd text." },
};

/** Structural problems in the final html, as warnings (the layout still renders, but not the same everywhere). One issue per kind, with a count. */
export async function checkStructure(html: string): Promise<CompatIssue[]> {
  const report = await validator.validateString(html);
  const found = new Map<string, number>();
  for (const message of report.results[0]?.messages ?? []) {
    if (message.ruleId) found.set(message.ruleId, (found.get(message.ruleId) ?? 0) + 1);
  }
  return [...found]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([rule, count]) => {
      const words = WORDS[rule] ?? { title: "Odd markup", detail: "Mail apps may show it differently." };
      return {
        id: `structure:${rule}`,
        severity: "warning" as const,
        source: "structure" as const,
        title: words.title,
        detail: `${words.detail}${count > 1 ? ` Found ${count} times.` : ""}`,
        clients: [],
      };
    });
}
