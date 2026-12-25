import { safeNextPath } from "@/lib/safe-next";

/**
 * Session expiry noticed in the browser. A member who left a tab open until the sign-in lapsed finds out the first time the page
 * talks to the server: an API call answers 401, or a server action is redirected to /login by the proxy. Instead of leaving them
 * on a page that fails quietly, we reload the page they are on. The reload is a real page navigation, so the proxy does what it
 * always does for a signed-out visitor (remembers the address in the `hub_next` cookie and sends them to /login), and every
 * sign-in path brings them back. No new way of storing a destination, so no new open-redirect surface: the destination is
 * still validated by `safeNextPath` on the way in (proxy) and out (sign-in). See `.claude/rules/gates-and-return-to.md`.
 *
 * Unsaved input on the page is not kept; docs/TODO.md, "Site-wide Return To Handling".
 */

/** API prefixes whose 401 says nothing about the member's session (fire-and-forget reporting, callable signed out). */
const IGNORED_API_PREFIXES = ["/api/track/", "/api/client-errors"];

/** The address to come back to: path, query and hash of the current page, or null if it is not a safe same-origin path. */
export function currentLocation(loc: { pathname: string; search: string; hash: string }): string | null {
  return safeNextPath(`${loc.pathname}${loc.search}${loc.hash}`);
}

/**
 * Whether a response says the member's session has ended: a 401 from one of our own API routes, or a server action
 * (`next-action` request header) that the proxy redirected to the sign-in page.
 */
export function isSessionExpiredResponse(
  request: { url: string; headers: { get(name: string): string | null } },
  response: { status: number; redirected: boolean; url: string },
  origin: string,
): boolean {
  let requested: URL;
  try {
    requested = new URL(request.url, origin);
  } catch {
    return false;
  }
  if (requested.origin !== origin) return false;

  if (response.status === 401) {
    if (!requested.pathname.startsWith("/api/")) return false;
    return !IGNORED_API_PREFIXES.some((prefix) => requested.pathname.startsWith(prefix));
  }

  if (response.redirected && request.headers.get("next-action")) {
    try {
      const landed = new URL(response.url, origin);
      return landed.origin === origin && landed.pathname === "/login";
    } catch {
      return false;
    }
  }
  return false;
}

/** Reloading twice in this window means the reload didn't end at /login (a 401 that isn't about the session): stop instead of looping. */
export const RELOAD_GUARD_MS = 30_000;
export const RELOAD_GUARD_KEY = "hub_session_expiry_reload";

/** True (and records the time) when a reload is allowed now; false when one already happened within the guard window. */
export function claimReload(storage: Pick<Storage, "getItem" | "setItem">, now: number): boolean {
  try {
    const last = Number(storage.getItem(RELOAD_GUARD_KEY));
    if (Number.isFinite(last) && last > 0 && now - last < RELOAD_GUARD_MS) return false;
    storage.setItem(RELOAD_GUARD_KEY, String(now));
  } catch {
    // Storage unavailable (private mode): a reload is still the right move, once per page load (the caller also latches).
  }
  return true;
}
