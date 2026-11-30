"use client";

import { useCallback, useEffect, useState } from "react";

export interface StripeProductRow {
  stripeProductId: string;
  name: string;
  /** The Stripe id, and "archived" when the product is no longer active. */
  detail: string;
  /** Other events the product is linked to. */
  otherEvents?: { title: string }[];
}

/**
 * The Stripe-only products that sell an event: balances and payment plans staff made in the Stripe
 * Dashboard, which Kajabi never saw. Only those are offered; a product Kajabi made is reached through
 * its Kajabi offer above. `onLinkedCount` hears how many are linked after every load; `onChanged` runs
 * after a link or an unlink, so the ticket matches can be refreshed.
 */
export default function EventStripeProducts({ eventId, onLinkedCount, onChanged }: { eventId: string; onLinkedCount: (count: number) => void; onChanged: () => void }) {
  const [linked, setLinked] = useState<StripeProductRow[]>([]);
  const [available, setAvailable] = useState<StripeProductRow[]>([]);
  const [filter, setFilter] = useState("");
  const [choice, setChoice] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/admin/events/${eventId}/stripe-products`);
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || "Failed to load the Stripe products");
      const nowLinked: StripeProductRow[] = body.linked ?? [];
      setLinked(nowLinked);
      setAvailable(body.available ?? []);
      onLinkedCount(nowLinked.length);
    } catch (err: any) {
      setError(err.message);
    }
  }, [eventId, onLinkedCount]);

  useEffect(() => {
    load();
  }, [load]);

  const call = async (run: () => Promise<Response>, failure: string) => {
    setBusy(true);
    setError(null);
    try {
      const res = await run();
      if (!res.ok) throw new Error((await res.json()).error || failure);
      await load();
      onChanged();
      return true;
    } catch (err: any) {
      setError(err.message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const link = async () => {
    if (!choice) return;
    const ok = await call(
      () => fetch(`/api/admin/events/${eventId}/stripe-products`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ stripeProductId: choice }) }),
      "Failed to link the Stripe product"
    );
    if (ok) setChoice("");
  };

  const unlink = (productId: string) =>
    call(() => fetch(`/api/admin/events/${eventId}/stripe-products/${encodeURIComponent(productId)}`, { method: "DELETE" }), "Failed to unlink the Stripe product");

  const wanted = filter.trim().toLowerCase();
  const shown = available.filter((p) => `${p.name} ${p.detail}`.toLowerCase().includes(wanted)).slice(0, 100);

  return (
    <div className="mb-3">
      <h3 className="text-sm font-semibold mb-1">Stripe products</h3>
      <p className="text-xs text-gray-600 dark:text-slate-400 mb-2">
        Balances and payment plans made in Stripe, not sold through Kajabi. Their buyers count as ticket buyers, and open invoices show as still owed.
      </p>
      {error && <p className="text-sm text-red-600 mb-2">{error}</p>}
      {linked.length > 0 && (
        <ul className="mb-2 divide-y divide-gray-200 dark:divide-slate-800">
          {linked.map((product) => (
            <li key={product.stripeProductId} className="py-1.5 text-sm flex items-center justify-between gap-3">
              <span>
                {product.name}
                <span className="ml-2 text-xs text-gray-500 dark:text-slate-400">{product.detail}</span>
              </span>
              <button
                type="button"
                onClick={() => unlink(product.stripeProductId)}
                disabled={busy}
                aria-label={`Unlink ${product.name}`}
                className="shrink-0 text-xs text-red-600 dark:text-red-400 hover:underline disabled:opacity-50"
              >
                Unlink
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-end gap-2">
        <input
          type="text"
          aria-label="Search Stripe products"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Search Stripe products (e.g. Retreat Balance)"
          className="px-2 py-1.5 border border-gray-300 dark:border-slate-700 rounded text-sm bg-white dark:bg-slate-900 w-72"
        />
        <select
          aria-label="Stripe product to link"
          value={choice}
          onChange={(e) => setChoice(e.target.value)}
          className="px-2 py-1.5 border border-gray-300 dark:border-slate-700 rounded text-sm bg-white dark:bg-slate-900 w-full max-w-md min-w-0"
        >
          <option value="">{available.length === 0 ? "No Stripe-only products" : "Choose a Stripe product…"}</option>
          {shown.map((product) => (
            <option key={product.stripeProductId} value={product.stripeProductId}>
              {product.name} ({product.detail}){product.otherEvents && product.otherEvents.length > 0 ? ` - also linked to ${product.otherEvents.map((e) => e.title).join(", ")}` : ""}
            </option>
          ))}
        </select>
        <button type="button" onClick={link} disabled={busy || !choice} className="px-3 py-1.5 bg-plum-600 text-white rounded hover:bg-plum-700 text-sm disabled:opacity-50">
          Link product
        </button>
      </div>
    </div>
  );
}
