import { requireApiPermission } from "@/lib/supabase/api-auth";
import { createServiceRoleClient } from "@/lib/supabase/service";
import { createKajabiClient } from "@/lib/kajabi/client";
import { importOfferHolders } from "@/lib/courses/offer-holders";
import { createRepos } from "@/lib/data/repos";
import { NextRequest, NextResponse } from "next/server";

export const maxDuration = 300;

/**
 * Who holds each course's offers in Kajabi, bought or granted (docs/product/COURSES.md, "Access").
 *
 * Kajabi's purchases list leaves out an offer staff granted; `GET /v1/contacts?filter[has_offer_id]=`
 * returns every holder. This reads them for every live course offer (about 20 requests) into
 * `bronze.kajabi_offer_holders`. It also runs as a step of the Kajabi sync.
 *
 * Body: `{ "dryRun": true }` (the default when the body is empty or has no `dryRun`) fetches from
 * Kajabi and returns COUNTS ONLY (per offer and per course: holders, how many hold only by grant,
 * matched to members, kept with no member yet, ambiguous, removed on request, and per timed course how many
 * grant-only holders still lack a real grant day, `grantOnlyWithoutDate`; see `./granted-on`) and stores nothing.
 * `{ "dryRun": false }` stores. Storing changes who can open a course only on the next
 * `/api/process/courses` run (or the Kajabi sync, which does both).
 *
 * Idempotent: unchanged rows are not rewritten; a holder missing from a fully successful fetch of an
 * offer is soft-deleted (revoked in Kajabi); a failed offer changes nothing and is reported.
 */
export async function POST(request: NextRequest) {
  const auth = await requireApiPermission(request, "data.pipeline.run");
  if (!auth.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (auth.forbidden) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const text = await request.text();
  let body: unknown = {};
  if (text.trim() !== "") {
    try {
      body = JSON.parse(text);
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }
  }
  const dryRun = (body as { dryRun?: unknown } | null)?.dryRun !== false;

  try {
    const summary = await importOfferHolders(createRepos(createServiceRoleClient()), createKajabiClient(), { dryRun });
    return NextResponse.json({ success: true, ...summary });
  } catch (error: any) {
    console.error("Offer holders import failed:", error);
    return NextResponse.json({ error: error.message || "Offer holders import failed" }, { status: 500 });
  }
}
