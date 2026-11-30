import { createRepos } from "@/lib/data/repos";
import { checkStripeProductLink, kajabiBackedProductIds } from "@/lib/event-stripe-products";
import { requireApiPermission } from "@/lib/supabase/api-auth";
import { NextRequest, NextResponse } from "next/server";

// The Stripe-only products that sell this event: balances and payment plans staff made in Stripe,
// never in Kajabi. Linking one lets the event page find its buyers and what each still owes.
// Products Kajabi made for its offers are never offered or accepted: link the Kajabi offer instead.

/** The linked products with their names, and every other Stripe-only product an admin could link. */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiPermission(request, "events.manage");
  if (!auth.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (auth.forbidden) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const { id } = await params;

  const repos = createRepos(auth.supabase);
  try {
    const [products, subscriptions, offerNames, linked, events] = await Promise.all([
      repos.billing.stripeProductRows(),
      repos.billing.stripeSubscriptionRows(),
      repos.billing.kajabiOfferNames(),
      repos.events.linkedStripeProducts(),
      repos.events.listWithPhotoCounts(),
    ]);
    const kajabis = kajabiBackedProductIds(products, subscriptions, offerNames);
    const titleOf = new Map(events.map((e) => [e.id, e.title]));
    const here = new Set(linked.filter((l) => l.event_id === id).map((l) => l.stripe_product_id));
    const rows = products
      // A linked product stays listed even if it now looks like Kajabi's, so it can be unlinked.
      .filter((p) => here.has(p.stripe_product_id) || !kajabis.has(p.stripe_product_id))
      .map((p) => ({
        stripeProductId: p.stripe_product_id,
        name: p.name,
        detail: p.active === false ? `archived · ${p.stripe_product_id}` : p.stripe_product_id,
        linked: here.has(p.stripe_product_id),
        otherEvents: linked.filter((l) => l.stripe_product_id === p.stripe_product_id && l.event_id !== id).map((l) => ({ title: titleOf.get(l.event_id) ?? "another event" })),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
    return NextResponse.json({
      linked: rows.filter((p) => p.linked),
      available: rows.filter((p) => !p.linked),
    });
  } catch (error) {
    console.error("Error loading event Stripe products:", error);
    return NextResponse.json({ error: "Failed to load the Stripe products" }, { status: 500 });
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiPermission(request, "events.manage");
  if (!auth.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (auth.forbidden) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const { id } = await params;

  const body = await request.json().catch(() => undefined);
  const productId = body && typeof body === "object" ? (body as { stripeProductId?: unknown }).stripeProductId : undefined;
  if (typeof productId !== "string" || !productId.trim()) {
    return NextResponse.json({ error: "Missing required field: stripeProductId" }, { status: 400 });
  }

  const repos = createRepos(auth.supabase);
  try {
    if (!(await repos.events.byId(id))) return NextResponse.json({ error: "Event not found" }, { status: 404 });
    const check = await checkStripeProductLink(repos, id, productId);
    if (!check.ok) return NextResponse.json({ error: check.error }, { status: check.status });
    const createdBy = auth.user.id !== "service-role" && auth.user.id !== "cron" ? auth.user.id : null;
    await repos.events.linkStripeProduct(id, productId, createdBy);
    return NextResponse.json({ success: true }, { status: 201 });
  } catch (error) {
    console.error("Error linking event Stripe product:", error);
    return NextResponse.json({ error: "Failed to link the Stripe product" }, { status: 500 });
  }
}
