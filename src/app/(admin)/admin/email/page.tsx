import type { Metadata } from "next";
import Link from "next/link";
import { requirePermission } from "@/lib/admin-auth";
import { BROADCAST, APP_URL } from "@/lib/config";
import { createRepos } from "@/lib/data/repos";
import { createClient } from "@/lib/supabase/server";
import BroadcastCompose from "./BroadcastCompose";

export const metadata: Metadata = { title: "Email" };

// A real send emails up to the daily cap one by one (about half a second each) inside one action.
export const maxDuration = 300;

export default async function EmailPage({ searchParams }: PageProps<"/admin/email">) {
  await requirePermission("email.send");
  const params = await searchParams;
  const id = typeof params.id === "string" ? params.id : null;

  const repos = createRepos(await createClient());
  const [list, broadcast, savedLayouts] = await Promise.all([repos.broadcasts.list(), id ? repos.broadcasts.byId(id) : Promise.resolve(null), repos.emailLayouts.list()]);

  return (
    <div className="mx-auto max-w-4xl space-y-6 p-6">
      <header>
        <h1 className="text-2xl font-semibold">Email</h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
          Write one email and send it to former members who are still subscribed. Send yourself a test first; the audience panel shows who would get it and who is left out, as counts.
        </p>
      </header>

      <nav aria-label="Saved emails" className="text-sm">
        <ul className="flex flex-wrap items-center gap-3">
          <li>
            <Link href="/admin/email" className="font-medium underline">
              New email
            </Link>
          </li>
          {list.map((item) => (
            <li key={item.id}>
              <Link href={`/admin/email?id=${item.id}`} className={item.id === broadcast?.id ? "font-semibold underline" : "underline"}>
                {item.subject}
              </Link>
              {item.sentCount > 0 && <span className="text-slate-600 dark:text-slate-300"> ({item.sentCount} sent)</span>}
            </li>
          ))}
        </ul>
      </nav>

      <BroadcastCompose
        // A different email is a fresh editor.
        key={broadcast?.id ?? "new"}
        broadcast={broadcast && { id: broadcast.id, subject: broadcast.subject, preheader: broadcast.preheader, content: broadcast.content, sentCount: broadcast.sentCount, compatCheck: broadcast.compatCheck, compatChecklist: broadcast.compatChecklist }}
        appUrl={APP_URL}
        savedLayouts={savedLayouts.map((layout) => ({ id: layout.id, name: layout.name, description: layout.description, content: layout.content }))}
        dailyCap={BROADCAST.dailySendCap}
      />
    </div>
  );
}
