"use client";

import { useEffect, useState, type SyntheticEvent } from "react";

const PREFIX = "hub:fold:";

/**
 * Open/closed state for a `<details>` that this browser remembers (localStorage, so per browser, not per account).
 * The first render uses `defaultOpen`, like the server's; the saved choice is applied right after. Storage off
 * (private mode): it just isn't remembered.
 *
 *     const fold = useRememberedOpen("other-works", true);
 *     <details open={fold.open} onToggle={fold.onToggle}>
 */
export function useRememberedOpen(key: string, defaultOpen: boolean) {
  const [open, setOpen] = useState(defaultOpen);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(PREFIX + key);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- a client-only saved value, applied after hydration
      if (saved === "open" || saved === "closed") setOpen(saved === "open");
    } catch {
      // Storage unavailable: keep the default.
    }
  }, [key]);

  const onToggle = (e: SyntheticEvent<HTMLDetailsElement>) => {
    const next = e.currentTarget.open;
    setOpen(next);
    try {
      localStorage.setItem(PREFIX + key, next ? "open" : "closed");
    } catch {
      // Not remembered.
    }
  };

  return { open, onToggle };
}
