"use client";

import { usePathname } from "next/navigation";
import AnnouncementBar from "./AnnouncementBar";

/**
 * "Your year, Penned is ready" across the member area (docs/product/PENNED.md, "Announcement bar"). The layout decides who gets it
 * (the flag, not in sudo, before `pennedBarUntil`); here it hides itself on the Penned pages, which the bar is about, and a member
 * who closes it does not see it again on that device (one key per year, so next year's shows).
 */
export default function PennedBar({ year }: { year: number }) {
  const pathname = usePathname();
  if (pathname === "/penned" || pathname?.startsWith("/penned/")) return null;
  return (
    <AnnouncementBar
      tone="notice"
      aria-label="Penned"
      action={{ label: "Open Penned", track: "penned-bar-open", href: `/penned/${year}` }}
      dismiss={{ dismissKey: `penned-bar-dismissed-${year}`, scope: "device", label: "Dismiss", track: "penned-bar-dismiss" }}
    >
      <span>Your {year}, Penned is ready. Take a look back at your year.</span>
    </AnnouncementBar>
  );
}
