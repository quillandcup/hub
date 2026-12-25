"use client";

import { useEffect } from "react";
import { claimReload, currentLocation, isSessionExpiredResponse } from "@/lib/session-expiry";

/**
 * Notices a signed-out session while a page is open (an API call answers 401, or a server action is sent to /login) and
 * reloads the page, so the proxy sends the member to sign in with this page remembered. Renders nothing. The mechanism and
 * its limits are in src/lib/session-expiry.ts.
 */
export function SessionExpiryWatcher() {
  useEffect(() => {
    const originalFetch = window.fetch;
    let reloading = false;

    window.fetch = async function patchedFetch(input: RequestInfo | URL, init?: RequestInit) {
      const response = await originalFetch.call(this, input, init);
      if (reloading) return response;
      try {
        const url = input instanceof Request ? input.url : input.toString();
        const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
        const request = { url, headers };
        if (isSessionExpiredResponse(request, response, window.location.origin)) {
          // Only worth reloading if the address is one we could come back to; the proxy decides the rest.
          if (currentLocation(window.location) && claimReload(window.sessionStorage, Date.now())) {
            reloading = true;
            window.location.reload();
          }
        }
      } catch {
        // Never let the watcher break a request.
      }
      return response;
    };

    return () => {
      window.fetch = originalFetch;
    };
  }, []);

  return null;
}
