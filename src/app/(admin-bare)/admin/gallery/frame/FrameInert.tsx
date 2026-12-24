"use client";

import type { ReactNode } from "react";

/**
 * Keeps a gallery frame to looking: a link in a drawn message (a button in Slack, "Open" in a banner) carries its real address, and
 * following it would load the live Hub inside the frame. Clicks on links and on the page's own controls do nothing.
 */
export default function FrameInert({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={className}
      onClickCapture={(e) => {
        if ((e.target as HTMLElement).closest("a")) e.preventDefault();
      }}
    >
      {children}
    </div>
  );
}
