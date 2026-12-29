import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { getEffectiveIdentity } from "@/lib/sudo";
import { createClient } from "@/lib/supabase/server";
import { createRepos } from "@/lib/data/repos";
import MemberLayout from "@/app/(member)/layout";
import AdminLayout from "@/app/(admin)/layout";

/**
 * Hedgie Help is for everyone signed in, so it sits outside the `(member)` group, whose layout sends an admin with
 * no member record (and no sudo) to /admin. A member, or an admin acting as one, gets the member shell. An admin
 * with no member record gets the admin shell (its top bar has the same Help menu), so the Help link doesn't bounce
 * them back. Anyone else without a member record goes to /admin as before, which sends them on to /no-access. The
 * articles and the image route read nothing about the member: they check only that someone is signed in.
 */
export default async function HelpLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  if (await getEffectiveIdentity(user, { allowCourseOnly: true })) return <MemberLayout>{children}</MemberLayout>;

  const isAdmin = await createRepos(await createClient()).profiles.isAdmin(user.id).catch(() => false);
  if (!isAdmin) redirect("/admin");
  return <AdminLayout>{children}</AdminLayout>;
}
