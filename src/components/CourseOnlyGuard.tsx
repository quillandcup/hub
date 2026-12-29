"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { COURSE_ONLY_HOME, courseOnlyMayOpen } from "@/lib/course-only";

/**
 * The member layout sends a course-only person away from a page they may not open when the page is loaded (src/app/(member)/layout.tsx),
 * but a layout does not run again on a move between pages inside the app. This catches that move and sends them to their courses.
 * It only moves them; what each page, action and route refuses is the identity's job (`getEffectiveIdentity`, src/lib/sudo.ts).
 */
export default function CourseOnlyGuard({ memberId }: { memberId: string }) {
  const pathname = usePathname();
  const router = useRouter();
  const allowed = courseOnlyMayOpen(pathname, memberId);

  useEffect(() => {
    if (!allowed) router.replace(COURSE_ONLY_HOME);
  }, [allowed, router]);

  return null;
}
