import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos } from "@/lib/data/repos";
import { eventSeed } from "@/tests/helpers/event-fixtures";

// The admin event page shows a buyer of a linked Stripe product as Purchased. Their invoices are service
// role only, so the route must read them with the service repositories: through the signed-in admin's
// client the read is refused, and every attendee used to show as "Not recorded".

const EVENT = "evt_AAAAAAAAAAA1";
const ADA = "mbr_AAAAAAAAAAA1";
const BO = "mbr_AAAAAAAAAAA2";

vi.mock("@/lib/supabase/api-auth", () => ({
  requireApiPermission: async () => ({ user: { id: "admin" }, supabase: {} }),
}));

const full = createInMemoryRepos(
  new InMemoryDataset({
    ...eventSeed([{ id: EVENT, title: "Example Retreat", slug: "example-retreat" }]),
    members: [
      { id: ADA, name: "Ada Example", email: "ada@example.com", stripeCustomerId: "cus_ada" },
      { id: BO, name: "Bo Example", email: "bo@example.com", stripeCustomerId: "cus_bo" },
    ],
    eventStripeProducts: [{ event_id: EVENT, stripe_product_id: "prod_balance" }],
    stripeInvoices: [
      {
        stripe_invoice_id: "in_1",
        stripe_customer_id: "cus_ada",
        stripe_product_id: "prod_balance",
        stripe_charge_id: null,
        status: "open",
        amount_due: 15400,
        amount_paid: 0,
        amount_remaining: 15400,
        created_at_stripe: "2099-01-05T15:00:00Z",
      },
    ],
    eventAttendees: [
      { id: "a1", event_id: EVENT, member_id: ADA, created_at: "2097-01-01T00:00:00Z", ticket_source: null },
      { id: "a2", event_id: EVENT, member_id: BO, created_at: "2097-01-02T00:00:00Z", ticket_source: null },
    ],
  } as never),
);

/** What a signed-in admin's client gets: everything but the service-role-only Stripe invoices. */
const userRepos = {
  ...full,
  billing: {
    ...full.billing,
    stripeInvoicesForProducts: async () => {
      throw new Error("permission denied for table stripe_invoices");
    },
  },
};

vi.mock("@/lib/data/repos", async () => ({
  ...(await vi.importActual<typeof import("@/lib/data/repos")>("@/lib/data/repos")),
  createRepos: () => userRepos,
}));
vi.mock("@/lib/data/server", () => ({ getServiceRepos: () => full }));

import { GET } from "@/app/api/admin/events/[id]/route";

describe("GET /api/admin/events/[id] attendees who bought a linked Stripe product", () => {
  it("marks them as purchased although the signed-in client cannot read Stripe invoices", async () => {
    const res = await GET(new NextRequest(`http://localhost/api/admin/events/${EVENT}`), { params: Promise.resolve({ id: EVENT }) });
    const body = await res.json();

    expect(body.attendees.map((a: { memberName: string; purchasedInKajabi: boolean }) => [a.memberName, a.purchasedInKajabi])).toEqual([
      ["Ada Example", true],
      ["Bo Example", false],
    ]);
    // Ada has an open balance invoice dated 2099, so it is not due yet: on track. Bo has nothing.
    expect(body.attendees[0].payment).toMatchObject({ kind: "on_track" });
    expect(body.attendees[1].payment).toBeNull();
  });
});
