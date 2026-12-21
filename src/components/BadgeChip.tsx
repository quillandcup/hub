import Link from "next/link";
import type { EarnedBadge } from "@/lib/badges";
import Tooltip from "@/components/Tooltip";

const CATEGORY_STYLES: Record<string, string> = {
  milestone: "bg-amber-50 dark:bg-amber-900/20 border-amber-200 dark:border-amber-800",
  community: "bg-mist-50 dark:bg-mist-900/20 border-mist-200 dark:border-mist-800",
  course: "bg-plum-50 dark:bg-plum-900/20 border-plum-200 dark:border-plum-800",
  retreat: "bg-emerald-50 dark:bg-emerald-900/20 border-emerald-200 dark:border-emerald-800",
  special: "bg-rose-50 dark:bg-rose-900/20 border-rose-200 dark:border-rose-800",
};

/** The same chips in their light colors only, for a card that brings its own background and looks the same on a light or dark page (Wrapped). */
const CATEGORY_STYLES_LIGHT: Record<string, string> = {
  milestone: "bg-amber-50 border-amber-200",
  community: "bg-mist-50 border-mist-200",
  course: "bg-plum-50 border-plum-200",
  retreat: "bg-emerald-50 border-emerald-200",
  special: "bg-rose-50 border-rose-200",
};

/** The look of a badge chip, by the badge's category: the one look every badge has in the app. `light` pins the light colors. */
export function badgeChipClass(category: string, { light = false }: { light?: boolean } = {}): string {
  const styles = light ? CATEGORY_STYLES_LIGHT : CATEGORY_STYLES;
  return `flex items-center gap-2 px-3 py-2 rounded-lg border ${styles[category] ?? styles.community}`;
}

/** `href` makes the chip a link, e.g. a retreat badge to its event page. */
export default function BadgeChip({ badge, href }: { badge: EarnedBadge; href?: string | null }) {
  const title = [badge.badgeType.description, badge.occurrences > 1 ? `Awarded ${badge.occurrences} times` : null]
    .filter(Boolean)
    .join(" — ");

  const className = badgeChipClass(badge.badgeType.category);
  const content = (
    <>
      <span className="text-xl leading-none">{badge.badgeType.icon}</span>
      <span className="text-sm font-medium text-slate-800 dark:text-slate-200">{badge.levelName}</span>
    </>
  );

  if (href) {
    return (
      <Link data-track="badge-chip-open" href={href} className={`${className} hover:shadow-sm hover:brightness-95 transition`} title={title || undefined}>
        {content}
      </Link>
    );
  }

  return (
    <Tooltip content={title || undefined}>
      <div className={className}>
        {content}
      </div>
    </Tooltip>
  );
}
