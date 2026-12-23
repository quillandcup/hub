import { createHash } from "node:crypto";
import { buildContext, RULES } from "./rules";
import { LINTER_VERSION, lintForClients } from "./linter";
import { checkStructure } from "./structure";
import type { CheckInput, CompatCheck, CompatIssue, CompatLimits, FooterExpectations } from "./types";

export { CHECKED_CLIENTS, CLIENT_LABELS } from "./clients";
export { LINTER_VERSION } from "./linter";
export type { CheckInput, CompatCheck, CompatIssue, CompatLimits, FooterExpectations, Severity } from "./types";

/** What a stored result was computed from: the written parts plus the versions of the checks, so a new linter version makes every old result stale. */
export function contentHash(parts: { subject: string; preheader: string; html: string; text: string }): string {
  return createHash("sha256").update(JSON.stringify([LINTER_VERSION, parts.subject, parts.preheader, parts.html, parts.text])).digest("hex");
}

const order = (a: CompatIssue, b: CompatIssue) => (a.severity === b.severity ? 0 : a.severity === "error" ? -1 : 1);

/**
 * Runs everything on the email as one person receives it (`input` is the final render: the editor's HTML and text with the footer
 * added): the mail-app support table, our own rules and the markup check. Pure and offline: the support data is bundled.
 * `hash` is the hash of what was written (`contentHash`), kept on the result so a later send knows whether it is still current.
 */
export async function checkEmail(input: CheckInput, { footer, limits, hash, now }: { footer: FooterExpectations; limits: CompatLimits; hash: string; now: Date }): Promise<CompatCheck> {
  const ctx = buildContext(input, limits, footer);
  const issues = [...RULES.flatMap((rule) => rule(ctx)), ...lintForClients(input.html), ...(await checkStructure(input.html))].sort(order);
  return {
    hash,
    checkedAt: now.toISOString(),
    dataVersion: LINTER_VERSION,
    errors: issues.filter((i) => i.severity === "error").length,
    warnings: issues.filter((i) => i.severity === "warning").length,
    issues,
  };
}
