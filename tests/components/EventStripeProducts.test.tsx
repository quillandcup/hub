// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom/vitest";

vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
}));

import EventStripeProducts from "@/app/(admin)/admin/events/[slug]/EventStripeProducts";
import EventKajabiTickets from "@/app/(admin)/admin/events/[slug]/EventKajabiTickets";

const EVENT = "evt_AAAAAAAAAAA1";
const BALANCE = { stripeProductId: "prod_balance", name: "Summer Retreat Balance", detail: "prod_balance" };
const PLAN = { stripeProductId: "prod_plan", name: "Summer Payment Plan - Private Room", detail: "prod_plan", otherEvents: [{ title: "Winter Retreat" }] };
const OLD = { stripeProductId: "prod_old", name: "Old Workshop", detail: "archived · prod_old" };

let calls: { url: string; method: string; body: unknown }[];
let linked: (typeof BALANCE)[];
let available: (typeof BALANCE & { otherEvents?: { title: string }[] })[];
let failNext: string | null;
let matches: unknown;

beforeEach(() => {
  calls = [];
  linked = [BALANCE];
  available = [PLAN, OLD];
  failNext = null;
  matches = { offersLinked: false };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (failNext && method !== "GET") return { ok: false, json: async () => ({ error: failNext }) } as Response;
      if (url.endsWith("/stripe-products") && method === "GET") return { ok: true, json: async () => ({ linked, available }) } as Response;
      if (url.endsWith("/offers") && method === "GET") return { ok: true, json: async () => ({ linked: [], available: [] }) } as Response;
      if (url.includes("/kajabi-matches")) return { ok: true, json: async () => matches } as Response;
      return { ok: true, json: async () => ({ success: true }) } as Response;
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Stripe products on an event", () => {
  it("lists the linked products and reports how many", async () => {
    const onLinkedCount = vi.fn();
    render(<EventStripeProducts eventId={EVENT} onLinkedCount={onLinkedCount} onChanged={vi.fn()} />);
    expect(await screen.findByText("Summer Retreat Balance")).toBeInTheDocument();
    expect(onLinkedCount).toHaveBeenCalledWith(1);
    expect(screen.getByRole("option", { name: /Summer Payment Plan - Private Room \(prod_plan\) - also linked to Winter Retreat/ })).toBeInTheDocument();
  });

  it("searches by name and links the chosen product", async () => {
    const onChanged = vi.fn();
    render(<EventStripeProducts eventId={EVENT} onLinkedCount={vi.fn()} onChanged={onChanged} />);
    await screen.findByText("Summer Retreat Balance");

    await userEvent.type(screen.getByRole("textbox", { name: "Search Stripe products" }), "payment plan");
    expect(screen.queryByRole("option", { name: /Old Workshop/ })).not.toBeInTheDocument();
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Stripe product to link" }), "prod_plan");
    linked = [BALANCE, PLAN];
    available = [OLD];
    await userEvent.click(screen.getByRole("button", { name: "Link product" }));

    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(calls.find((c) => c.method === "POST")).toEqual({ url: `/api/admin/events/${EVENT}/stripe-products`, method: "POST", body: { stripeProductId: "prod_plan" } });
    expect(await screen.findByText("Summer Payment Plan - Private Room")).toBeInTheDocument();
  });

  it("unlinks a product", async () => {
    render(<EventStripeProducts eventId={EVENT} onLinkedCount={vi.fn()} onChanged={vi.fn()} />);
    await screen.findByText("Summer Retreat Balance");
    linked = [];
    await userEvent.click(screen.getByRole("button", { name: "Unlink Summer Retreat Balance" }));
    await waitFor(() => expect(screen.queryByText("Summer Retreat Balance")).not.toBeInTheDocument());
    expect(calls.find((c) => c.method === "DELETE")?.url).toBe(`/api/admin/events/${EVENT}/stripe-products/prod_balance`);
  });

  it("shows why a link was refused", async () => {
    render(<EventStripeProducts eventId={EVENT} onLinkedCount={vi.fn()} onChanged={vi.fn()} />);
    await screen.findByText("Summer Retreat Balance");
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Stripe product to link" }), "prod_plan");
    failNext = "Kajabi made this Stripe product for one of its offers. Link the Kajabi offer instead.";
    await userEvent.click(screen.getByRole("button", { name: "Link product" }));
    expect(await screen.findByText(/Link the Kajabi offer instead/)).toBeInTheDocument();
  });

  it("says so when there is nothing to link, and shows a load failure", async () => {
    available = [];
    linked = [];
    render(<EventStripeProducts eventId={EVENT} onLinkedCount={vi.fn()} onChanged={vi.fn()} />);
    expect(await screen.findByRole("option", { name: "No Stripe-only products" })).toBeInTheDocument();
    cleanup();

    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, json: async () => ({}) }) as unknown as Response));
    render(<EventStripeProducts eventId={EVENT} onLinkedCount={vi.fn()} onChanged={vi.fn()} />);
    expect(await screen.findByText("Failed to load the Stripe products")).toBeInTheDocument();
  });

  it("in the tickets panel: offers the search with only a product linked, and shows what attendees paid and still owe", async () => {
    matches = {
      offersLinked: true,
      attendeePayments: [
        { member_id: "mbr_AAAAAAAAAAA1", member_name: "Ada Example", stripe: { charged_cents: 25000, refunded_cents: 0, owed_cents: 61600 } },
        { member_id: "mbr_AAAAAAAAAAA2", member_name: "Bo Example", stripe: { charged_cents: 86600, refunded_cents: 0, owed_cents: 0 } },
      ],
      multiTicketBuyers: [],
      passedOn: [],
      notAttending: [],
      movedAway: [],
      buyers: [],
      unmatched: [],
      attendeesWithoutTicket: [],
    };
    render(<EventKajabiTickets eventId={EVENT} onAttendeesChanged={vi.fn()} />);
    expect(await screen.findByText("What attendees paid in Stripe (2)")).toBeInTheDocument();
    expect(screen.getByText("$250 paid · $616 still owed")).toBeInTheDocument();
    expect(screen.getByText("$866 paid")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Find Kajabi matches" })).toBeInTheDocument();
  });
});
