import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { eventSeed } from "@/tests/helpers/event-fixtures";
import { createInMemoryRepos, type Repos } from "@/lib/data/repos";

// The routes that link Stripe-only products to an event, and the Kajabi offer route's check the other
// way round, over the in-memory repositories.

const auth = vi.hoisted(() => ({ current: { user: { id: "admin" }, supabase: {} } as { user: { id: string } | null; forbidden?: boolean; supabase: object } }));
vi.mock("@/lib/supabase/api-auth", () => ({ requireApiPermission: async () => auth.current }));

const state = vi.hoisted(() => ({ repos: null as unknown }));
vi.mock("@/lib/data/repos", async () => ({
  ...(await vi.importActual<typeof import("@/lib/data/repos")>("@/lib/data/repos")),
  createRepos: () => state.repos,
}));

import { GET as listProducts, POST as linkProduct } from "@/app/api/admin/events/[id]/stripe-products/route";
import { DELETE as unlinkProduct } from "@/app/api/admin/events/[id]/stripe-products/[productId]/route";
import { POST as linkOffer } from "@/app/api/admin/events/[id]/offers/route";

const A = "evt_AAAAAAAAAAA1";
const B = "evt_AAAAAAAAAAA2";

function reset() {
  auth.current = { user: { id: "admin" }, supabase: {} };
  state.repos = createInMemoryRepos(
    new InMemoryDataset({
      ...eventSeed([
        { id: A, title: "Summer Retreat", slug: "summer" },
        { id: B, title: "Winter Retreat", slug: "winter" },
      ]),
      kajabiOffers: [
        { kajabi_offer_id: "o_plan", name: "Summer Payment Plan" },
        { kajabi_offer_id: "o_deposit", name: "Summer Deposit" },
      ],
      stripeProducts: [
        { stripe_product_id: "prod_balance", name: "Summer Balance", active: true, data: {} },
        { stripe_product_id: "prod_old", name: "Old Balance", active: false, data: {} },
        { stripe_product_id: "prod_kajabi", name: "Summer Payment Plan", active: true, data: {} },
      ],
      stripeSubscriptions: [
        { stripe_subscription_id: "sub_k", stripe_customer_id: "cus_1", status: "active", data: { metadata: { kjb_offer_id: "o_plan" }, items: { data: [{ price: { id: "subscription_plan_1", product: "prod_kajabi" } }] } } },
      ],
      eventStripeProducts: [{ event_id: B, stripe_product_id: "prod_old" }],
    } as never),
  );
}

const req = (path: string, init?: ConstructorParameters<typeof NextRequest>[1]) => new NextRequest(`http://localhost${path}`, init);
const list = async (id: string) => (await listProducts(req(`/api/admin/events/${id}/stripe-products`), { params: Promise.resolve({ id }) })).json();
const post = (id: string, body: unknown) =>
  linkProduct(req(`/api/admin/events/${id}/stripe-products`, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }), { params: Promise.resolve({ id }) });
const unlink = (id: string, productId: string) => unlinkProduct(req(`/api/admin/events/${id}/stripe-products/${productId}`, { method: "DELETE" }), { params: Promise.resolve({ id, productId }) });
const postOffer = (id: string, kajabiOfferId: string) =>
  linkOffer(req(`/api/admin/events/${id}/offers`, { method: "POST", body: JSON.stringify({ kajabiOfferId }) }), { params: Promise.resolve({ id }) });

beforeEach(reset);

describe("event Stripe product routes", () => {
  it("offers only the products made in Stripe, says where else one is linked and which are archived", async () => {
    const body = await list(A);
    expect(body.linked).toEqual([]);
    expect(body.available).toEqual([
      { stripeProductId: "prod_old", name: "Old Balance", detail: "archived · prod_old", linked: false, otherEvents: [{ title: "Winter Retreat" }] },
      { stripeProductId: "prod_balance", name: "Summer Balance", detail: "prod_balance", linked: false, otherEvents: [] },
    ]);
  });

  it("links a product, lists it as linked, links it again as a no-op and unlinks it", async () => {
    expect((await post(A, { stripeProductId: "prod_balance" })).status).toBe(201);
    expect((await post(A, { stripeProductId: "prod_balance" })).status).toBe(201);
    expect((await list(A)).linked.map((p: { name: string }) => p.name)).toEqual(["Summer Balance"]);
    expect(await (state.repos as Repos).events.stripeProductIdsOf(A)).toEqual(["prod_balance"]);

    expect((await unlink(A, "prod_balance")).status).toBe(200);
    expect((await unlink(A, "prod_balance")).status).toBe(404);
    expect(await (state.repos as Repos).events.stripeProductIdsOf(A)).toEqual([]);
  });

  it("refuses a product Kajabi made, whatever the picker showed", async () => {
    const res = await post(A, { stripeProductId: "prod_kajabi" });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatch(/Link the Kajabi offer instead/);
    expect(await (state.repos as Repos).events.stripeProductIdsOf(A)).toEqual([]);
  });

  it("refuses a product a linked Kajabi offer already covers", async () => {
    expect((await postOffer(A, "o_plan")).status).toBe(201);
    const res = await post(A, { stripeProductId: "prod_kajabi" });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatch(/Summer Payment Plan.*already covers/);
  });

  it("refuses to link a Kajabi offer whose payments a linked Stripe product already counts", async () => {
    // Bad data: the product got linked before its Kajabi subscription was imported.
    await (state.repos as Repos).events.linkStripeProduct(A, "prod_kajabi", null);
    const res = await postOffer(A, "o_plan");
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatch(/Stripe product "Summer Payment Plan" linked to this event/);
    expect((await postOffer(A, "o_deposit")).status).toBe(201);
  });

  it("answers bad input, an unknown event or product, and keeps people without the permission out", async () => {
    expect((await post(A, {})).status).toBe(400);
    expect((await post(A, "not json")).status).toBe(400);
    expect((await post("evt_AAAAAAAAAAA9", { stripeProductId: "prod_balance" })).status).toBe(404);
    expect((await post(A, { stripeProductId: "prod_nope" })).status).toBe(404);

    auth.current = { user: null, supabase: {} };
    expect((await post(A, { stripeProductId: "prod_balance" })).status).toBe(401);
    expect((await listProducts(req(`/api/admin/events/${A}/stripe-products`), { params: Promise.resolve({ id: A }) })).status).toBe(401);
    expect((await unlink(A, "prod_balance")).status).toBe(401);
    auth.current = { user: { id: "member" }, forbidden: true, supabase: {} };
    expect((await post(A, { stripeProductId: "prod_balance" })).status).toBe(403);
    expect((await listProducts(req(`/api/admin/events/${A}/stripe-products`), { params: Promise.resolve({ id: A }) })).status).toBe(403);
    expect((await unlink(A, "prod_balance")).status).toBe(403);
  });

  it("answers 500 when reading or writing fails", async () => {
    const repos = state.repos as Repos;
    vi.spyOn(repos.billing, "stripeProductRows").mockRejectedValue(new Error("down"));
    vi.spyOn(repos.events, "unlinkStripeProduct").mockRejectedValue(new Error("down"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await listProducts(req(`/api/admin/events/${A}/stripe-products`), { params: Promise.resolve({ id: A }) })).status).toBe(500);
    expect((await post(A, { stripeProductId: "prod_balance" })).status).toBe(500);
    expect((await unlink(A, "prod_balance")).status).toBe(500);
  });
});
