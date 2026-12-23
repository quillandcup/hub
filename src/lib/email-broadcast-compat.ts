import { BROADCAST, postalAddress } from "@/lib/config";
import { clock } from "@/lib/clock";
import type { Broadcast } from "@/lib/data/broadcasts";
import { renderBroadcastEmail, TEST_MEMBER_ID } from "@/lib/email-broadcasts";
import { unsubscribePageUrl } from "@/lib/email-unsubscribe";
import { checkEmail, contentHash, type CompatCheck } from "@/lib/email-compat";

/**
 * The compatibility check applied to a broadcast (docs/product/EMAIL_BROADCASTS.md, "Compatibility check"). It runs on the email as one
 * person receives it: the editor's HTML and text with the unsubscribe link and the postal address the server adds, so a missing footer
 * is caught here and not by a reader. The result is saved on the draft with the hash of what it was computed from; a send looks at the
 * hash and re-runs the check only when the draft changed since.
 */

type Written = Pick<Broadcast, "subject" | "preheader" | "html" | "text">;

export const broadcastContentHash = (b: Written) => contentHash(b);

/** The check for what is written, on the final render. A render that cannot be built (the footer's settings are missing) is itself an error. */
export async function checkBroadcast(b: Written, now = new Date(clock.now())): Promise<CompatCheck> {
  const hash = broadcastContentHash(b);
  try {
    const rendered = renderBroadcastEmail(b, TEST_MEMBER_ID);
    return await checkEmail(
      { subject: b.subject, preheader: b.preheader, html: rendered.html, text: rendered.text },
      { footer: { unsubscribeUrlPrefix: unsubscribePageUrl("").split("?")[0], postalAddress: postalAddress() }, limits: BROADCAST.compat, hash, now },
    );
  } catch (error) {
    console.error("[broadcast] Compatibility check could not render the email", error);
    return {
      hash,
      checkedAt: now.toISOString(),
      dataVersion: "",
      errors: 1,
      warnings: 0,
      issues: [{ id: "rule:render-failed", severity: "error", source: "rule", title: "The email could not be put together", detail: "The footer (unsubscribe link and postal address) could not be added, so nothing can be sent.", clients: [] }],
    };
  }
}

/** The stored result when it is for this very content, else a fresh one (and whether it is new, so the caller can save it). */
export async function currentCheck(b: Written & { compatCheck: CompatCheck | null }): Promise<{ check: CompatCheck; fresh: boolean }> {
  if (b.compatCheck && b.compatCheck.hash === broadcastContentHash(b)) return { check: b.compatCheck, fresh: false };
  return { check: await checkBroadcast(b), fresh: true };
}
