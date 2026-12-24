import { NextRequest, NextResponse } from "next/server";
import { createRepos } from "@/lib/data/repos";
import { projectKajabiEmails } from "@/lib/kajabi-email-timeline";
import { requireApiPermission } from "@/lib/supabase/api-auth";
import { createServiceRoleClient } from "@/lib/supabase/service";

export const maxDuration = 300;

/**
 * Bronze Kajabi email events -> member timeline rows (docs/product/KAJABI_EMAIL_IMPORT.md). Body: `{ "broadcast": "1234", "dryRun": true }`;
 * `broadcast` is a Kajabi broadcast id (omit it for every stored broadcast); `dryRun` counts without writing. The answer is
 * counts only: never a subject, a name or an address.
 *
 * Reprocessable: a broadcast's rows are deleted and written again from Bronze, so running it twice, or after a member
 * appears, converges. A recipient with no member yet stays in Bronze. The import itself (reading Kajabi's admin) is
 * `pnpm emails:kajabi`; this only projects what it stored. The caller is checked, then the writes use the service role.
 */
export async function POST(request: NextRequest) {
  const auth = await requireApiPermission(request, "data.pipeline.run");
  if (!auth.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (auth.forbidden) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const body = await request.json().catch(() => undefined);
  if (body === undefined) return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });

  const broadcast = typeof body?.broadcast === "string" && body.broadcast ? body.broadcast : undefined;
  if (broadcast !== undefined && !/^\d+$/.test(broadcast)) return NextResponse.json({ error: "broadcast must be a Kajabi broadcast id (digits only)" }, { status: 400 });
  const dryRun = body?.dryRun === true;

  try {
    const repos = createRepos(createServiceRoleClient());
    const ids = broadcast ? [broadcast] : await repos.kajabiEmails.liveBroadcastIds();
    const result = await projectKajabiEmails(repos, ids, { dryRun });
    return NextResponse.json({ success: true, dryRun, ...result });
  } catch (error) {
    console.error("Kajabi email projection failed:", error);
    return NextResponse.json({ error: error instanceof Error ? error.message : "Processing failed" }, { status: 500 });
  }
}
