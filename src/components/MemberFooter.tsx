"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { SUPPORT_EMAIL } from "@/lib/config";

/**
 * The member area's footer: one quiet line under the page. Deliberately minimal: the public pages (Privacy, Compliance, Security, Terms, Code of Conduct) and a way to reach us.
 * Not in chat, which fills the window like an app and links Privacy from its own sidebar.
 */
export default function MemberFooter() {
  const pathname = usePathname();
  if (pathname === "/chat" || pathname.startsWith("/chat/")) return null;

  const link = "text-slate-600 underline-offset-2 hover:text-plum-700 hover:underline dark:text-slate-400 dark:hover:text-plum-300";
  return (
    <footer className="border-t border-slate-200 px-6 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] text-xs text-slate-600 dark:border-slate-800 dark:text-slate-400">
      <nav aria-label="Footer" className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <Link data-track="footer-privacy" href="/privacy" className={link}>
          Privacy
        </Link>
        <Link data-track="footer-compliance" href="/compliance" className={link}>
          Compliance
        </Link>
        <Link data-track="footer-security" href="/security" className={link}>
          Security
        </Link>
        <Link data-track="footer-terms" href="/terms" className={link}>
          Terms
        </Link>
        <Link data-track="footer-code-of-conduct" href="/code-of-conduct" className={link}>
          Code of Conduct
        </Link>
        <a data-track="footer-contact" href={`mailto:${SUPPORT_EMAIL}`} className={link}>
          Contact us
        </a>
      </nav>
    </footer>
  );
}
