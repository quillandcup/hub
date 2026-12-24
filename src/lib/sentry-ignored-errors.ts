/**
 * Browser errors raised by the visitor's own browser extensions or in-app browsers, never by our code: the
 * extension's `runtime.sendMessage` is rejected inside the page with no frame of ours in the stack (HUB-Y, DuckDuckGo
 * on iOS). Kept narrow on purpose: only this exact message is dropped, so a real error of ours is never hidden.
 */
export const IGNORED_BROWSER_ERRORS: RegExp[] = [/^Invalid call to runtime\.sendMessage\(\)\. Tab not found\.?$/];

/**
 * A fetch the browser dropped itself: the page was left or backgrounded mid-request, the phone lost signal, or an
 * RSC stream was cut (Safari "Load failed", Chrome "network error" and "Failed to fetch", "Error in input stream").
 * No frame of ours is at fault and no member is affected (HUB-5, HUB-7, HUB-T, HUB-D, HUB-2D: zero users each), so
 * the page-crash report keeps them in Sentry but does not post them to #hub-alerts. Exact messages only.
 */
const TRANSIENT_FETCH_ERRORS: RegExp[] = [/^(TypeError: )?(Load failed|network error|Failed to fetch|Error in input stream)\.?$/i];

export function isTransientFetchError(message: string): boolean {
  const text = message.replace(/\s+/g, " ").trim();
  return TRANSIENT_FETCH_ERRORS.some((re) => re.test(text));
}
